import { describe, expect, it } from 'vitest';
import {
  TURBO_PALETTE,
  depthDiffRGBA,
  depthFromRGBA,
  depthToGrayscaleRGBA,
  expandDepth,
  isColorDepthMap,
  smoothDepthEdgeAware,
  snapTurboColor,
  type RawDepth,
} from './depth';

function rawFrom(w: number, h: number, fn: (x: number, y: number) => number): RawDepth {
  const data = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data[y * w + x] = fn(x, y);
  return { width: w, height: h, data };
}

describe('depth conversion', () => {
  it('uses the red channel for grayscale maps without color conversion', () => {
    const w = 4,
      h = 2;
    const rgba = new Uint8Array(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      rgba[i * 4] = i * 30;
      rgba[i * 4 + 1] = i * 30;
      rgba[i * 4 + 2] = i * 30;
      rgba[i * 4 + 3] = 255;
    }
    const res = depthFromRGBA(rgba, w, h);
    expect(res.colorMapConverted).toBe(false);
    expect(Array.from(res.depth.data)).toEqual([0, 30, 60, 90, 120, 150, 180, 210]);
    expect(isColorDepthMap(rgba)).toBe(false);
  });

  it('detects and inverts Turbo palette color maps', () => {
    const w = 256;
    const h = 1;
    const rgba = new Uint8Array(w * 4);
    for (let i = 0; i < 256; i++) {
      rgba[i * 4] = TURBO_PALETTE[i * 3];
      rgba[i * 4 + 1] = TURBO_PALETTE[i * 3 + 1];
      rgba[i * 4 + 2] = TURBO_PALETTE[i * 3 + 2];
      rgba[i * 4 + 3] = 255;
    }
    expect(isColorDepthMap(rgba)).toBe(true);
    const res = depthFromRGBA(rgba, w, h);
    expect(res.colorMapConverted).toBe(true);
    for (let i = 0; i < 256; i += 17) expect(Math.abs(res.depth.data[i] - i)).toBeLessThanOrEqual(2);
    expect(snapTurboColor(TURBO_PALETTE[0], TURBO_PALETTE[1], TURBO_PALETTE[2])).toBe(0);
    const last = 255 * 3;
    expect(snapTurboColor(TURBO_PALETTE[last], TURBO_PALETTE[last + 1], TURBO_PALETTE[last + 2])).toBe(255);
  });

  it('rejects mismatched buffers', () => {
    expect(() => depthFromRGBA(new Uint8Array(4), 2, 2)).toThrow();
    expect(() => depthFromRGBA(new Uint8Array(0), 0, 2)).toThrow();
  });
});

describe('depth expansion', () => {
  it('returns an independent copy for radius 0 and never mutates raw', () => {
    const raw = rawFrom(3, 3, (x, y) => (x === 1 && y === 1 ? 200 : 10));
    const out = expandDepth(raw, 0);
    expect(Array.from(out)).toEqual(Array.from(raw.data));
    out[0] = 99;
    expect(raw.data[0]).toBe(10);
  });

  it('dilates near/bright depth outward by exactly radius pixels (square/Chebyshev)', () => {
    const raw = rawFrom(9, 9, (x, y) => (x === 4 && y === 4 ? 255 : 0));
    for (const r of [1, 2, 3]) {
      const out = expandDepth(raw, r);
      for (let y = 0; y < 9; y++)
        for (let x = 0; x < 9; x++) {
          const inside = Math.abs(x - 4) <= r && Math.abs(y - 4) <= r;
          expect(out[y * 9 + x]).toBe(inside ? 255 : 0);
        }
    }
    expect(raw.data[4 * 9 + 4]).toBe(255);
  });

  it('clamps at image borders without invalid reads or writes', () => {
    const raw = rawFrom(5, 4, (x, y) => (x === 0 && y === 0 ? 180 : 40));
    const out = expandDepth(raw, 2);
    expect(out[0]).toBe(180);
    expect(out[1 * 5 + 2]).toBe(180);
    expect(out[2 * 5 + 0]).toBe(180);
    expect(out[2 * 5 + 3]).toBe(40);
    expect(out.length).toBe(20);
  });

  it('is deterministic and bounded for constant and extreme radius maps', () => {
    const raw = rawFrom(6, 6, () => 77);
    const a = expandDepth(raw, 5);
    const b = expandDepth(raw, 5);
    expect(Array.from(a)).toEqual(Array.from(b));
    expect(a.every((v) => v === 77)).toBe(true);
    const huge = expandDepth(raw, 99999);
    expect(huge.every((v) => v === 77)).toBe(true);
    expect(
      expandDepth(
        rawFrom(3, 3, () => 0),
        3,
      ).every((v) => v === 0),
    ).toBe(true);
  });

  it('respects the alpha mask so transparent background never becomes foreground', () => {
    const w = 7,
      h = 1;
    // depth bright at x=1, transparent mask at x>=3? Test: bright source inside transparent pixel does not spread.
    const raw = rawFrom(w, h, (x) => (x === 1 ? 255 : x === 4 ? 200 : 20));
    const alpha = new Uint8Array(w * 4);
    for (let x = 0; x < w; x++) alpha[x * 4 + 3] = x === 1 ? 255 : x === 4 ? 0 : 255; // x=4 is transparent
    const out = expandDepth(raw, 2, { sourceRgba: alpha, maskAware: true });
    // Transparent pixel x=4 keeps its original value and never contributes 200 to neighbours.
    expect(out[4]).toBe(200);
    expect(out[5]).toBe(20);
    expect(out[6]).toBe(20);
    // Opaque near pixel x=1 spreads to opaque neighbours within radius 2 (x=2 and x=3).
    expect(out[2]).toBe(255);
    expect(out[3]).toBe(255);
  });

  it('produces finite previews and diff overlays', () => {
    const raw = rawFrom(4, 4, (x) => x * 50);
    const exp = expandDepth(raw, 1);
    const gray = depthToGrayscaleRGBA(raw);
    expect(gray.length).toBe(4 * 4 * 4);
    expect(gray[3]).toBe(255);
    const diff = depthDiffRGBA(raw.data, exp, 4, 4);
    expect(diff.length).toBe(gray.length);
    expect(diff.some((v, i) => i % 4 === 0 && v === 245)).toBe(true);
  });

  it('edge-aware smoothing keeps a sharp step intact', () => {
    const raw = rawFrom(6, 1, (x) => (x < 3 ? 10 : 200));
    const out = smoothDepthEdgeAware(raw, 12);
    expect(Array.from(out)).toEqual([10, 10, 10, 200, 200, 200]);
  });
});
