// Tiefling-compatible stereo presentation math (NOT physically reconstructed
// binocular 3D). Two separately evaluated Tiefling views share the same source
// and depth resources; opposing horizontal pointer offsets replicate the
// upstream dual-view stereo display behavior. Upstream reference:
// https://github.com/combatwombat/tiefling (MIT, Copyright (c) 2024 Robert Gerlach).

import {
  CAMERA_MOVEMENT_DEFAULT,
  CAMERA_MOVEMENT_MAX,
  CAMERA_MOVEMENT_MIN,
  clamp,
  parallaxTarget,
  type ParallaxMathSettings,
} from './tiefling-compat/parallaxMath';

export type StereoDisplayMode = 'full' | 'hsbs' | 'fsbs' | 'anaglyph';
export const STEREO_MODES: readonly StereoDisplayMode[] = ['full', 'hsbs', 'fsbs', 'anaglyph'];

export const STEREO_LIMITS = {
  strengthMin: 0,
  strengthMax: 0.4,
  strengthStep: 0.005,
  defaultStrength: 0.04,
} as const;

export interface StereoSettings {
  displayMode: StereoDisplayMode;
  /** Tiefling-style horizontal eye separation control (0..0.4). */
  strength: number;
  swapEyes: boolean;
}

export const DEFAULT_STEREO: StereoSettings = {
  displayMode: 'full',
  strength: STEREO_LIMITS.defaultStrength,
  swapEyes: false,
};

export interface ParallaxStereoFields {
  stereoMode?: StereoDisplayMode;
  stereoStrength?: number;
  stereoSwapEyes?: boolean;
}

function finite(v: unknown, fallback = 0): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

export function sanitizeStereoDisplayMode(value: unknown): StereoDisplayMode {
  return value === 'hsbs' || value === 'fsbs' || value === 'anaglyph' || value === 'full' ? value : 'full';
}

export function sanitizeStereoStrength(value: unknown): number {
  return clamp(finite(value, STEREO_LIMITS.defaultStrength), STEREO_LIMITS.strengthMin, STEREO_LIMITS.strengthMax);
}

export function sanitizeStereoSettings(input: unknown): StereoSettings {
  const src = typeof input === 'object' && input !== null ? (input as Record<string, unknown>) : {};
  return {
    displayMode: sanitizeStereoDisplayMode(src.displayMode),
    strength: sanitizeStereoStrength(src.strength),
    swapEyes: src.swapEyes === true,
  };
}

export function stereoSettingsFromParallax(p: Partial<ParallaxMathSettings> & ParallaxStereoFields): StereoSettings {
  return {
    displayMode: sanitizeStereoDisplayMode(p.stereoMode),
    strength: sanitizeStereoStrength(p.stereoStrength),
    swapEyes: p.stereoSwapEyes === true,
  };
}

export interface StereoEyePoint {
  x: number;
  y: number;
}

export interface StereoEyeDeltas {
  left: StereoEyePoint;
  right: StereoEyePoint;
}

export type StereoParallax = Pick<ParallaxMathSettings, 'cameraMovement' | 'sensitivity' | 'sensitivityX'> & ParallaxStereoFields;

/**
 * Tiefling-compatible stereo eye offset. The upstream dual-view implementation
 * gives the second view an opposing horizontal pointer offset; we derive both
 * eye shader mouse-delta states from the same eased base state. Positive
 * strength gives the left eye a smaller X delta and the right eye a larger X
 * delta (near vertices shift right in the left eye and left in the right eye
 * for the rotate path). Eye swap reverses which view is presented as left.
 */
export function stereoEyeDeltas(base: StereoEyePoint, p: StereoParallax): StereoEyeDeltas {
  const focus = clamp(finite(p.cameraMovement, CAMERA_MOVEMENT_DEFAULT), CAMERA_MOVEMENT_MIN, CAMERA_MOVEMENT_MAX);
  const focusFactor = 0.3 + 0.7 * 2 * focus;
  const sx = finite(p.sensitivity, 1) * finite(p.sensitivityX, 1);
  const strength = sanitizeStereoStrength(p.stereoStrength);
  const offset = focusFactor * sx * strength;
  const baseX = finite(base.x);
  const baseY = finite(base.y);
  const left: StereoEyePoint = { x: baseX - offset, y: baseY };
  const right: StereoEyePoint = { x: baseX + offset, y: baseY };
  return p.stereoSwapEyes ? { left: right, right: left } : { left, right };
}

/** Resolve cached locked eye states, falling back to deterministic derivation for older snapshots. */
export function resolveStereoEyeDeltas(
  base: StereoEyePoint,
  p: StereoParallax,
  stored: StereoEyeDeltas | null | undefined,
): StereoEyeDeltas {
  if (
    stored &&
    Number.isFinite(stored.left?.x) &&
    Number.isFinite(stored.left?.y) &&
    Number.isFinite(stored.right?.x) &&
    Number.isFinite(stored.right?.y)
  ) {
    return {
      left: { x: stored.left.x, y: stored.left.y },
      right: { x: stored.right.x, y: stored.right.y },
    };
  }
  return stereoEyeDeltas(base, p);
}

export interface StereoOutputDimensions {
  mode: StereoDisplayMode;
  /** Combined output canvas dimensions. */
  combinedWidth: number;
  combinedHeight: number;
  /** Reserved render area used for each eye before layout composition. */
  eyeWidth: number;
  eyeHeight: number;
  /** Final pixel region occupied by one eye in the combined image. */
  perEyeWidth: number;
  perEyeHeight: number;
  note: string;
}

/**
 * Output dimension rules:
 * - full: combined = width × height (single mono eye).
 * - hsbs: combined = width × height; each eye region is width/2 × height and
 *   both views are horizontally compressed to fit the combined output.
 * - fsbs: combined = 2×width × height; each eye is full-resolution width × height.
 * - anaglyph: combined = width × height (both eyes overlaid red/cyan).
 */
export function stereoOutputModeLabel(mode: StereoDisplayMode): string {
  if (mode === 'hsbs') return 'Half Side-by-Side (HSBS)';
  if (mode === 'fsbs') return 'Full Side-by-Side (FSBS)';
  if (mode === 'anaglyph') return 'Red/cyan anaglyph';
  return 'Full (mono)';
}

export function stereoOutputDimensions(mode: StereoDisplayMode, width: number, height: number): StereoOutputDimensions {
  const w = Math.max(1, Math.floor(width));
  const h = Math.max(1, Math.floor(height));
  if (mode === 'hsbs') {
    const eyeW = Math.max(1, Math.floor(w / 2));
    return {
      mode,
      combinedWidth: w,
      combinedHeight: h,
      eyeWidth: eyeW,
      eyeHeight: h,
      perEyeWidth: eyeW,
      perEyeHeight: h,
      note: 'Half Side-by-Side: each eye is horizontally compressed to fit half the combined width.',
    };
  }
  if (mode === 'fsbs') {
    return {
      mode,
      combinedWidth: w * 2,
      combinedHeight: h,
      eyeWidth: w,
      eyeHeight: h,
      perEyeWidth: w,
      perEyeHeight: h,
      note: 'Full Side-by-Side: two full-resolution eye views adjacent at 2× combined width.',
    };
  }
  if (mode === 'anaglyph') {
    return {
      mode,
      combinedWidth: w,
      combinedHeight: h,
      eyeWidth: w,
      eyeHeight: h,
      perEyeWidth: w,
      perEyeHeight: h,
      note: 'Red/cyan anaglyph: left eye red channel, right eye green + blue channels.',
    };
  }
  return {
    mode: 'full',
    combinedWidth: w,
    combinedHeight: h,
    eyeWidth: w,
    eyeHeight: h,
    perEyeWidth: w,
    perEyeHeight: h,
    note: 'Full (mono): single Tiefling view.',
  };
}

/**
 * Pure reference channel composition for red/cyan anaglyph tests (straight RGBA
 * inputs). Red comes from the left eye, green+blue from the right eye; output
 * alpha is max(left alpha, right alpha) and a channel from an eye with zero
 * coverage is zero. The WebGL compositor unpremultiplies both render-target
 * eyes, takes the same straight channels with union alpha, then re-premultiplies
 * for the drawing buffer so canvas/PNG alpha stays consistent.
 */
export function composeAnaglyphPixels(left: ArrayLike<number>, right: ArrayLike<number>, length = left.length): Uint8ClampedArray {
  const out = new Uint8ClampedArray(length);
  for (let i = 0; i + 3 < length; i += 4) {
    const la = finite(left[i + 3], 0);
    const ra = finite(right[i + 3], 0);
    const a = Math.max(la, ra);
    if (a <= 0) continue;
    out[i] = la > 0 ? left[i] : 0;
    out[i + 1] = ra > 0 ? right[i + 1] : 0;
    out[i + 2] = ra > 0 ? right[i + 2] : 0;
    out[i + 3] = a;
  }
  return out;
}

/** Deterministic eye target for tests/documentation without an engine. */
export function stereoEyeTargets(nx: number, ny: number, p: ParallaxMathSettings & ParallaxStereoFields): StereoEyeDeltas {
  const base = parallaxTarget(nx, ny, p);
  return stereoEyeDeltas(base, p);
}
