import { describe, expect, it } from 'vitest';
import { buildModelInput, cropDepthToSource, letterboxTransform, normalizeDepthOutput, pickTensorNames } from './preprocess';

function solid(w: number, h: number, r: number, g: number, b: number, a = 255): Uint8Array {
  const out = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    out[i * 4] = r;
    out[i * 4 + 1] = g;
    out[i * 4 + 2] = b;
    out[i * 4 + 3] = a;
  }
  return out;
}

describe('model preprocessing', () => {
  it('letterboxes with aspect preserved and computes exact pad offsets', () => {
    const t = letterboxTransform(200, 100, 64);
    expect(t.scaledWidth).toBe(64);
    expect(t.scaledHeight).toBe(32);
    expect(t.offsetX).toBe(0);
    expect(t.offsetY).toBe(16);
    const p = letterboxTransform(100, 200, 64);
    expect(p.scaledWidth).toBe(32);
    expect(p.scaledHeight).toBe(64);
    expect(p.offsetX).toBe(16);
    expect(p.offsetY).toBe(0);
  });

  it('builds planar RGB float32 CHW normalized 0..1 with edge-replicated padding', () => {
    // left half red, right half blue, 2x1 image into size 4 -> scaled 4x2
    const rgba = new Uint8Array([255, 0, 0, 255, 0, 0, 255, 255]);
    const { tensor, transform } = buildModelInput(rgba, 2, 1, 4);
    expect(transform).toMatchObject({ size: 4, scaledWidth: 4, scaledHeight: 2, offsetX: 0, offsetY: 1 });
    expect(tensor.length).toBe(3 * 16);
    const plane = 16;
    // Top padding row replicates the top scaled row: left pixel red, right pixel blue.
    expect(tensor[0]).toBe(1); // R at x=0
    expect(tensor[plane + 0]).toBe(0); // G
    expect(tensor[2 * plane + 0]).toBe(0); // B
    expect(tensor[3]).toBe(0); // R at x=3 (blue)
    expect(tensor[2 * plane + 3]).toBe(1); // B at x=3
    // All rows equal (single source row replicated vertically).
    for (let y = 0; y < 4; y++) {
      expect(tensor[y * 4 + 0]).toBe(1);
      expect(tensor[y * 4 + 3]).toBe(0);
    }
    // Bounds
    for (const v of tensor) (expect(v).toBeGreaterThanOrEqual(0), expect(v).toBeLessThanOrEqual(1));
  });

  it('rejects invalid buffers and sizes', () => {
    expect(() => buildModelInput(new Uint8Array(3), 1, 1, 32)).toThrow();
    expect(() => buildModelInput(solid(1, 1, 0, 0, 0), 1, 1, 1)).toThrow();
  });
});

describe('depth output normalization', () => {
  it('normalizes [1,H,W] to 0..255', () => {
    const out = normalizeDepthOutput(new Float32Array([0, 1, 2, 3, 4, 5]), [1, 2, 3]);
    expect(out.width).toBe(3);
    expect(out.height).toBe(2);
    expect(Array.from(out.data)).toEqual([0, 51, 102, 153, 204, 255]);
    expect(out.stats.constant).toBe(false);
  });

  it('accepts [1,1,H,W] and [H,W] shapes and validates element counts', () => {
    expect(normalizeDepthOutput(new Float32Array([1, 2, 3, 4]), [1, 1, 2, 2]).width).toBe(2);
    expect(normalizeDepthOutput(new Float32Array([1, 2, 3, 4]), [2, 2]).width).toBe(2);
    expect(() => normalizeDepthOutput(new Float32Array([1, 2]), [1, 3, 3])).toThrow();
    expect(() => normalizeDepthOutput(new Float32Array([1, 2, 3, 4]), [1, 1, 2, 2, 1])).toThrow();
    expect(() => normalizeDepthOutput(new Float32Array([1, 2, 3, 4]), [2])).toThrow();
  });

  it('guards constant maps and NaN/Infinity without crashing', () => {
    const constant = normalizeDepthOutput(new Float32Array([5, 5, 5, 5]), [1, 2, 2]);
    expect(constant.stats.constant).toBe(true);
    expect(Array.from(constant.data)).toEqual([128, 128, 128, 128]);
    const bad = normalizeDepthOutput(new Float32Array([NaN, 0, Infinity, 10, -Infinity, 5]), [1, 2, 3]);
    expect(bad.stats.nonFiniteCount).toBe(3);
    expect(Array.from(bad.data).every((v) => Number.isFinite(v))).toBe(true);
    expect(Math.max(...bad.data)).toBeLessThanOrEqual(255);
    const allBad = normalizeDepthOutput(new Float32Array([NaN, Infinity]), [1, 1, 2]);
    expect(allBad.stats.constant).toBe(true);
    expect(Array.from(allBad.data)).toEqual([128, 128]);
  });

  it('picks model tensor names with expected defaults and fallbacks', () => {
    expect(pickTensorNames(['image'], ['depth'])).toEqual({ inputName: 'image', outputName: 'depth' });
    expect(pickTensorNames(['pixel_values'], ['predicted_depth'])).toEqual({ inputName: 'pixel_values', outputName: 'predicted_depth' });
    expect(pickTensorNames(['x'], ['y'])).toEqual({ inputName: 'x', outputName: 'y' });
    expect(() => pickTensorNames([], ['depth'])).toThrow();
    expect(() => pickTensorNames(['image'], [])).toThrow();
  });
});

describe('inverse letterbox crop', () => {
  it('maps model output smaller than the requested input size (dynamic patch stride)', () => {
    // Input size 8, actual output 4x4 (half), source 4x2 letterboxed to 8x4 at offsetY=2.
    const ow = 4,
      oh = 4;
    const square = new Uint8Array(ow * oh).fill(255);
    for (let y = 1; y < 3; y++) for (let x = 0; x < 4; x++) square[y * ow + x] = x * 70;
    const transform = letterboxTransform(4, 2, 8);
    expect(transform).toMatchObject({ size: 8, scaledWidth: 8, scaledHeight: 4, offsetX: 0, offsetY: 2 });
    const out = cropDepthToSource(square, transform, ow, oh);
    expect(out.length).toBe(8);
    for (let y = 0; y < 2; y++) {
      // Both source rows recover the horizontal gradient (none of the padded 255 rows).
      for (let x = 0; x < 4; x++) {
        expect(out[y * 4 + x]).toBeLessThanOrEqual(210 + 2);
        expect(out[y * 4 + x]).toBeGreaterThanOrEqual(x * 70 - 2);
      }
    }
    expect(out[0]).toBe(out[4]);
    expect(() => cropDepthToSource(square, transform, 3, 3)).toThrow();
  });

  it('maps the fitted square region back to source dimensions without stretching', () => {
    // 4x2 source -> model size 4: scaled 4x2 at offsetY 1. Put x-gradient into square.
    const size = 4;
    const square = new Uint8Array(size * size).fill(255);
    for (let y = 1; y < 3; y++) for (let x = 0; x < 4; x++) square[y * size + x] = x * 60;
    const transform = letterboxTransform(4, 2, size);
    const out = cropDepthToSource(square, transform);
    expect(out.length).toBe(8);
    // Every row should recover the horizontal gradient, not the padded 255 rows.
    for (let y = 0; y < 2; y++) {
      for (let x = 0; x < 4; x++) {
        expect(out[y * 4 + x]).toBeLessThanOrEqual(180 + 2);
        expect(out[y * 4 + x]).toBeGreaterThanOrEqual(x * 60 - 2);
      }
    }
  });
});
