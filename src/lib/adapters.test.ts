import { describe, expect, it } from 'vitest';
import { buildDa3ModelInput, normalizeDepthFloat, resamplePlaneToSource } from './adapters';

describe('DA3 preprocessing adapter', () => {
  it('builds the 5D [1,1,3,H,W] tensor with ImageNet normalization and channel planarity', () => {
    const rgba = new Uint8Array([255, 0, 128, 255]); // 1x1 RGB(255,0,128)
    const { tensor, dims, size } = buildDa3ModelInput(rgba, 1, 1, 14);
    expect(dims).toEqual([1, 1, 3, 14, 14]);
    expect(size).toBe(14);
    expect(tensor.length).toBe(3 * 14 * 14);
    const plane = 14 * 14;
    // r=1.0 -> (1-0.485)/0.229 ; g=0 -> (0-0.456)/0.224 ; b=128/255 -> (b-0.406)/0.225
    expect(tensor[0]).toBeCloseTo((1 - 0.485) / 0.229, 5);
    expect(tensor[plane]).toBeCloseTo((0 - 0.456) / 0.224, 5);
    expect(tensor[2 * plane + 5]).toBeCloseTo((128 / 255 - 0.406) / 0.225, 5);
  });

  it('resizes the full frame by stretching (no letterbox bars) and rejects non-multiple-of-14 sizes', () => {
    // 2x1 image: left black, right white -> 14x14 square must be half dark/half bright in every row.
    const rgba = new Uint8Array(2 * 4);
    rgba.set([0, 0, 0, 255, 255, 255, 255, 255]);
    const { tensor } = buildDa3ModelInput(rgba, 2, 1, 14);
    expect(tensor[0]).toBeLessThan(0); // left dark
    expect(tensor[13]).toBeGreaterThan(0); // right bright on same row (stretch, not padded)
    expect(() => buildDa3ModelInput(rgba, 2, 1, 500)).toThrow();
    expect(() => buildDa3ModelInput(rgba, 2, 1, 14 * 80)).toThrow();
  });
});

describe('depth float helpers', () => {
  it('normalizes floats to 0..1, guards constants and non-finite values', () => {
    const n = normalizeDepthFloat(new Float32Array([2, 4, 6, 8]), [1, 2, 2]);
    expect(n.width).toBe(2);
    expect(Array.from(n.data).map((v) => Number(v.toFixed(3)))).toEqual([0, 0.333, 0.667, 1]);
    const c = normalizeDepthFloat(new Float32Array([5, 5, 5, 5]), [1, 2, 2]);
    expect(c.constant).toBe(true);
    expect(Array.from(c.data)).toEqual([0.5, 0.5, 0.5, 0.5]);
    const bad = normalizeDepthFloat(new Float32Array([NaN, 0, Infinity, 10]), [1, 2, 2]);
    expect(bad.nonFiniteCount).toBe(2);
    expect(Array.from(bad.data).every((v) => Number.isFinite(v) && v >= 0 && v <= 1.15)).toBe(true);
    expect(() => normalizeDepthFloat(new Float32Array([1, 2]), [1, 3, 3])).toThrow();
  });

  it('resamples planes by full-frame stretch for float and 8-bit data', () => {
    const f = resamplePlaneToSource(new Float32Array([0, 1, 0, 1]), 2, 2, 4, 4, true);
    expect(f.length).toBe(16);
    expect(f[0]).toBeCloseTo(0.0, 5);
    expect(f[3]).toBeCloseTo(1.0, 5);
    expect(f[15]).toBeCloseTo(1.0, 5);
    const b = resamplePlaneToSource(new Uint8Array([10, 20, 30, 40]), 2, 2, 4, 4, false);
    expect(b[0]).toBe(10);
    expect(b[15]).toBe(40);
    expect(() => resamplePlaneToSource(new Float32Array(3), 2, 2, 3, 3, true)).toThrow();
  });
});
