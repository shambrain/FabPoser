import { describe, expect, it } from 'vitest';
import type { ParallaxMathSettings } from './tiefling-compat/parallaxMath';
import {
  composeAnaglyphPixels,
  DEFAULT_STEREO,
  resolveStereoEyeDeltas,
  sanitizeStereoDisplayMode,
  sanitizeStereoSettings,
  sanitizeStereoStrength,
  STEREO_LIMITS,
  STEREO_MODES,
  stereoEyeDeltas,
  stereoEyeTargets,
  stereoOutputDimensions,
  stereoOutputModeLabel,
  stereoSettingsFromParallax,
} from './stereo';

const parallax: ParallaxMathSettings & {
  stereoMode?: 'full' | 'hsbs' | 'fsbs' | 'anaglyph';
  stereoStrength?: number;
  stereoSwapEyes?: boolean;
} = {
  cameraMovement: 0.25,
  focusDepth: 0.25,
  sensitivity: 0.5,
  sensitivityX: 1,
  sensitivityY: 1,
  offsetX: 0,
  offsetY: 0,
  edgePreservation: 0.6,
  meshDepth: 1,
  shaderMode: 'tiefling-compat',
  stereoMode: 'hsbs',
  stereoStrength: 0.04,
  stereoSwapEyes: false,
};

describe('Tiefling-compatible stereo math', () => {
  it('exposes the four upstream modes and safe defaults/limits', () => {
    expect(STEREO_MODES).toEqual(['full', 'hsbs', 'fsbs', 'anaglyph']);
    expect(DEFAULT_STEREO).toEqual({ displayMode: 'full', strength: 0.04, swapEyes: false });
    expect(STEREO_LIMITS.strengthMin).toBe(0);
    expect(STEREO_LIMITS.strengthMax).toBe(0.4);
    expect(sanitizeStereoDisplayMode('hsbs')).toBe('hsbs');
    expect(sanitizeStereoDisplayMode('side-by-side')).toBe('full');
    expect(sanitizeStereoStrength(-1)).toBe(0);
    expect(sanitizeStereoStrength(99)).toBe(0.4);
    expect(sanitizeStereoStrength(NaN)).toBe(0.04);
    expect(sanitizeStereoSettings(null)).toEqual(DEFAULT_STEREO);
    expect(stereoSettingsFromParallax({ ...parallax, stereoMode: 'anaglyph', stereoStrength: 0.2, stereoSwapEyes: true })).toEqual({
      displayMode: 'anaglyph',
      strength: 0.2,
      swapEyes: true,
    });
  });

  it('derives opposing horizontal eye deltas from one eased base state without changing Y', () => {
    const base = { x: 0.3, y: -0.25 };
    const e = stereoEyeDeltas(base, parallax);
    expect(e.left.y).toBe(base.y);
    expect(e.right.y).toBe(base.y);
    // Focus factor at cameraMovement 0.25 is 0.3 + 0.7 * 0.5 = 0.65.
    const expectedOffset = 0.65 * 0.5 * 0.04;
    expect(e.left.x).toBeCloseTo(base.x - expectedOffset, 9);
    expect(e.right.x).toBeCloseTo(base.x + expectedOffset, 9);
    expect(Math.sign(e.right.x - e.left.x)).toBe(1);
    // Equal and opposite around the mono base state.
    expect(e.left.x + e.right.x).toBeCloseTo(2 * base.x, 9);
  });

  it('zero strength equals a mono eye pair, and stronger IPD widens separation monotonically', () => {
    const base = { x: 0.1, y: 0.2 };
    const zero = stereoEyeDeltas(base, { ...parallax, stereoStrength: 0 });
    expect(zero.left).toEqual(base);
    expect(zero.right).toEqual(base);
    const weak = stereoEyeDeltas(base, { ...parallax, stereoStrength: 0.02 });
    const strong = stereoEyeDeltas(base, { ...parallax, stereoStrength: 0.3 });
    expect(strong.right.x - strong.left.x).toBeGreaterThan(weak.right.x - weak.left.x);
  });

  it('eye swap exchanges the presented left/right views exactly', () => {
    const base = { x: 0.3, y: -0.25 };
    const normal = stereoEyeDeltas(base, parallax);
    const swapped = stereoEyeDeltas(base, { ...parallax, stereoSwapEyes: true });
    expect(swapped.left).toEqual(normal.right);
    expect(swapped.right).toEqual(normal.left);
  });

  it('targets are deterministic, finite and honor sensitivity/camera movement scaling', () => {
    const a = stereoEyeTargets(0.7, -0.4, parallax);
    const b = stereoEyeTargets(0.7, -0.4, parallax);
    expect(a).toEqual(b);
    const wide = stereoEyeTargets(0.7, -0.4, { ...parallax, sensitivity: 2 });
    expect(Math.abs(wide.right.x - wide.left.x)).toBeGreaterThan(Math.abs(a.right.x - a.left.x) * 3.5);
    const dirty = stereoEyeTargets(NaN, Infinity, { ...parallax, cameraMovement: NaN, sensitivity: NaN, stereoStrength: NaN });
    expect(Number.isFinite(dirty.left.x)).toBe(true);
    expect(Number.isFinite(dirty.right.x)).toBe(true);
  });

  it('uses cached locked eye states when present and derives them for older snapshots', () => {
    const base = { x: 0.2, y: 0.1 };
    const stored = { left: { x: 0.11, y: 0.1 }, right: { x: 0.29, y: 0.1 } };
    expect(resolveStereoEyeDeltas(base, parallax, stored)).toEqual(stored);
    expect(resolveStereoEyeDeltas(base, parallax, null)).toEqual(stereoEyeDeltas(base, parallax));
    expect(resolveStereoEyeDeltas(base, parallax, { left: { x: NaN, y: 0 }, right: stored.right } as never)).toEqual(
      stereoEyeDeltas(base, parallax),
    );
  });
});

describe('Stereo output layout and anaglyph composition', () => {
  it('reports effective combined and per-eye dimensions for each mode', () => {
    expect(stereoOutputDimensions('full', 800, 600)).toMatchObject({
      combinedWidth: 800,
      combinedHeight: 600,
      eyeWidth: 800,
      eyeHeight: 600,
      perEyeWidth: 800,
      perEyeHeight: 600,
    });
    expect(stereoOutputDimensions('hsbs', 800, 600)).toMatchObject({
      combinedWidth: 800,
      combinedHeight: 600,
      eyeWidth: 400,
      eyeHeight: 600,
      perEyeWidth: 400,
      perEyeHeight: 600,
    });
    expect(stereoOutputDimensions('fsbs', 800, 600)).toMatchObject({
      combinedWidth: 1600,
      combinedHeight: 600,
      eyeWidth: 800,
      eyeHeight: 600,
      perEyeWidth: 800,
      perEyeHeight: 600,
    });
    expect(stereoOutputDimensions('anaglyph', 800, 600)).toMatchObject({
      combinedWidth: 800,
      combinedHeight: 600,
      eyeWidth: 800,
      eyeHeight: 600,
      perEyeWidth: 800,
      perEyeHeight: 600,
    });
    // Odd widths floor the per-eye region, never zero/negative.
    expect(stereoOutputDimensions('hsbs', 1, 1).eyeWidth).toBe(1);
    expect(stereoOutputModeLabel('anaglyph')).toContain('anaglyph');
  });

  it('composes anaglyph as left red + right green/blue with union alpha and transparent pixels', () => {
    const left = new Uint8ClampedArray([
      200,
      40,
      30,
      255, // opaque left
      100,
      50,
      25,
      0, // fully transparent left
      128,
      64,
      32,
      128, // partial left
      0,
      0,
      0,
      0, // both transparent
    ]);
    const right = new Uint8ClampedArray([10, 180, 220, 255, 30, 90, 210, 255, 20, 100, 200, 64, 0, 0, 0, 0]);
    const out = composeAnaglyphPixels(left, right);
    expect([...out.subarray(0, 4)]).toEqual([200, 180, 220, 255]);
    expect([...out.subarray(4, 8)]).toEqual([0, 90, 210, 255]);
    expect([...out.subarray(8, 12)]).toEqual([128, 100, 200, 128]);
    expect([...out.subarray(12, 16)]).toEqual([0, 0, 0, 0]);
  });

  it('is deterministic and respects requested pixel count', () => {
    const left = new Uint8ClampedArray(16).fill(255);
    const right = new Uint8ClampedArray(16).fill(64);
    const a = composeAnaglyphPixels(left, right, 8);
    expect(a).toHaveLength(8);
    expect([...a]).toEqual([...composeAnaglyphPixels(left, right, 8)]);
  });
});
