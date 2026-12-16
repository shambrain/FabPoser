// Model-family specific preprocessing/postprocessing adapters.
// Depth Anything V2 (Tiefling export): RGB 0..1, aspect-preserving letterbox,
// NCHW [1,3,H,W]. Depth Anything 3 ONNX community export: ImageNet-normalized
// RGB, fixed square resize (no aspect padding), NCHW [1,1,3,H,W].
import { normalizeDepthOutput } from './preprocess';

export const DA2_MEAN = [0, 0, 0];
export const DA3_MEAN = [0.485, 0.456, 0.406];
export const DA3_STD = [0.229, 0.224, 0.225];

export interface Da3Input {
  tensor: Float32Array;
  size: number;
  dims: [number, number, number, number, number];
}

/** Resize RGBA directly to size×size (bilinear) and build DA3's 5D tensor. */
export function buildDa3ModelInput(rgba: Uint8Array, width: number, height: number, size: number): Da3Input {
  if (!Number.isInteger(size) || size < 14 || size > 1024 || size % 14 !== 0) {
    throw new RangeError(`DA3 input size must be a positive multiple of 14 (got ${size})`);
  }
  if (rgba.length !== width * height * 4) throw new RangeError('Source pixel buffer mismatch');
  const plane = size * size;
  const tensor = new Float32Array(plane * 3);
  const scaleX = width / size;
  const scaleY = height / size;
  for (let y = 0; y < size; y++) {
    const fy = Math.max(0, Math.min(height - 1, (y + 0.5) * scaleY - 0.5));
    const y0 = Math.floor(fy);
    const y1 = Math.min(height - 1, y0 + 1);
    const ty = fy - y0;
    for (let x = 0; x < size; x++) {
      const fx = Math.max(0, Math.min(width - 1, (x + 0.5) * scaleX - 0.5));
      const x0 = Math.floor(fx);
      const x1 = Math.min(width - 1, x0 + 1);
      const tx = fx - x0;
      const o = y * size + x;
      for (let c = 0; c < 3; c++) {
        const p00 = rgba[(y0 * width + x0) * 4 + c];
        const p10 = rgba[(y0 * width + x1) * 4 + c];
        const p01 = rgba[(y1 * width + x0) * 4 + c];
        const p11 = rgba[(y1 * width + x1) * 4 + c];
        const top = p00 + (p10 - p00) * tx;
        const bot = p01 + (p11 - p01) * tx;
        const v = (top + (bot - top) * ty) / 255;
        tensor[c * plane + o] = (v - DA3_MEAN[c]) / DA3_STD[c];
      }
    }
  }
  return { tensor, size, dims: [1, 1, 3, size, size] };
}

/** Normalize a float depth tensor into 0..1 (float) using guarded min/max. */
export function normalizeDepthFloat(
  values: ArrayLike<number>,
  dims: readonly number[],
): { data: Float32Array; width: number; height: number; min: number; max: number; constant: boolean; nonFiniteCount: number } {
  const n = normalizeDepthOutput(values, dims);
  const width = n.width;
  const height = n.height;
  const data = new Float32Array(width * height);
  const min = n.stats.min;
  const max = n.stats.max;
  if (n.stats.constant || !(max > min)) {
    data.fill(0.5);
  } else {
    const mid = (min + max) / 2;
    const range = max - min;
    for (let i = 0; i < values.length && i < data.length; i++) {
      const v = Number(values[i]);
      data[i] = ((Number.isFinite(v) ? v : mid) - min) / range;
    }
  }
  return { data, width, height, min, max, constant: n.stats.constant, nonFiniteCount: n.stats.nonFiniteCount };
}

/**
 * Bilinear resample of a plane from outW×outH to dstW×dstH by stretching the
 * full frame (DA3 uses fixed-square preprocessing, inverse is full-frame resize).
 */
export function resamplePlaneToSource<T extends Float32Array | Uint8Array>(
  values: T,
  outW: number,
  outH: number,
  dstW: number,
  dstH: number,
  isFloat: boolean,
): T {
  if (values.length !== outW * outH) throw new RangeError('Plane buffer mismatch');
  const out = isFloat ? new Float32Array(dstW * dstH) : new Uint8Array(dstW * dstH);
  for (let y = 0; y < dstH; y++) {
    const fy = Math.max(0, Math.min(outH - 1, ((y + 0.5) / dstH) * outH - 0.5));
    const y0 = Math.floor(fy);
    const y1 = Math.min(outH - 1, y0 + 1);
    const ty = fy - y0;
    for (let x = 0; x < dstW; x++) {
      const fx = Math.max(0, Math.min(outW - 1, ((x + 0.5) / dstW) * outW - 0.5));
      const x0 = Math.floor(fx);
      const x1 = Math.min(outW - 1, x0 + 1);
      const tx = fx - x0;
      const p00 = values[y0 * outW + x0];
      const p10 = values[y0 * outW + x1];
      const p01 = values[y1 * outW + x0];
      const p11 = values[y1 * outW + x1];
      const top = p00 + (p10 - p00) * tx;
      const bot = p01 + (p11 - p01) * tx;
      const v = top + (bot - top) * ty;
      (out as Float32Array | Uint8Array)[y * dstW + x] = isFloat ? v : Math.max(0, Math.min(255, Math.round(v)));
    }
  }
  return out as T;
}
