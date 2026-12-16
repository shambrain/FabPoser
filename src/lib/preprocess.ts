// Pure Depth Anything V2 Small (ONNX) preprocessing and output normalization.
// Contract matched to Tiefling's quantized dynamic export:
//   input  "image"  float32 [1,3,H,W], RGB planar, values 0..1
//   output "depth"  float32 [1,H,W] (also accepts [1,1,H,W] or [H,W])
// The input is aspect-preserving (contain) and padded by edge replication to
// the square model size so aspect ratio is never stretched.

export const MODEL_INPUT_SIZES = [256, 384, 512, 768, 1024] as const;

export interface ModelInputTransform {
  size: number;
  scaledWidth: number;
  scaledHeight: number;
  offsetX: number;
  offsetY: number;
  sourceWidth: number;
  sourceHeight: number;
}

export interface ModelInput {
  tensor: Float32Array;
  transform: ModelInputTransform;
}

function bilinearChannel(rgba: Uint8Array, w: number, h: number, fx: number, fy: number, channel: number): number {
  const x0 = Math.max(0, Math.min(w - 1, Math.floor(fx)));
  const y0 = Math.max(0, Math.min(h - 1, Math.floor(fy)));
  const x1 = Math.max(0, Math.min(w - 1, x0 + 1));
  const y1 = Math.max(0, Math.min(h - 1, y0 + 1));
  const tx = Math.max(0, Math.min(1, fx - x0));
  const ty = Math.max(0, Math.min(1, fy - y0));
  const p00 = rgba[(y0 * w + x0) * 4 + channel];
  const p10 = rgba[(y0 * w + x1) * 4 + channel];
  const p01 = rgba[(y1 * w + x0) * 4 + channel];
  const p11 = rgba[(y1 * w + x1) * 4 + channel];
  const top = p00 + (p10 - p00) * tx;
  const bot = p01 + (p11 - p01) * tx;
  return top + (bot - top) * ty;
}

/** Compute the aspect-preserving letterbox transform for a model input size. */
export function letterboxTransform(w: number, h: number, size: number): ModelInputTransform {
  const scale = Math.min(size / w, size / h);
  const scaledWidth = Math.max(1, Math.min(size, Math.round(w * scale)));
  const scaledHeight = Math.max(1, Math.min(size, Math.round(h * scale)));
  const offsetX = Math.floor((size - scaledWidth) / 2);
  const offsetY = Math.floor((size - scaledHeight) / 2);
  return { size, scaledWidth, scaledHeight, offsetX, offsetY, sourceWidth: w, sourceHeight: h };
}

/**
 * Build the planar RGB float tensor. Pixels outside the fitted rectangle are
 * filled by clamped edge sampling (edge replication, no white/black bars).
 */
export function buildModelInput(rgba: Uint8Array, width: number, height: number, size: number): ModelInput {
  if (!Number.isInteger(size) || size < 4 || size > 2048) throw new RangeError('Invalid model input size');
  if (rgba.length !== width * height * 4) throw new RangeError('Source pixel buffer mismatch');
  const t = letterboxTransform(width, height, size);
  const plane = size * size;
  const tensor = new Float32Array(plane * 3);
  const scaleX = width / t.scaledWidth;
  const scaleY = height / t.scaledHeight;
  for (let y = 0; y < size; y++) {
    // Edge replication: clamp to the fitted rectangle, then map back to source px.
    const localY = Math.max(0, Math.min(t.scaledHeight - 1, y - t.offsetY));
    const sy = Math.max(0, Math.min(height - 1, (localY + 0.5) * scaleY - 0.5));
    for (let x = 0; x < size; x++) {
      const localX = Math.max(0, Math.min(t.scaledWidth - 1, x - t.offsetX));
      const sx = Math.max(0, Math.min(width - 1, (localX + 0.5) * scaleX - 0.5));
      const o = y * size + x;
      const r = bilinearChannel(rgba, width, height, sx, sy, 0);
      const g = bilinearChannel(rgba, width, height, sx, sy, 1);
      const b = bilinearChannel(rgba, width, height, sx, sy, 2);
      tensor[o] = r / 255;
      tensor[plane + o] = g / 255;
      tensor[plane * 2 + o] = b / 255;
    }
  }
  return { tensor, transform: t };
}

export interface NormalizedDepth {
  width: number;
  height: number;
  data: Uint8Array;
  stats: {
    min: number;
    max: number;
    constant: boolean;
    nonFiniteCount: number;
  };
}

export class ModelOutputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ModelOutputError';
  }
}

/**
 * Validate and min-max normalize a raw depth tensor into 8-bit grayscale.
 * Non-finite values are replaced safely; constant tensors become mid-gray 128
 * so downstream meshes and shaders stay finite.
 */
export function normalizeDepthOutput(values: ArrayLike<number>, dims: readonly number[]): NormalizedDepth {
  if (!Array.isArray(dims) || dims.length < 2) throw new ModelOutputError('Depth output has invalid rank');
  const validDims = dims.map((d) => Math.trunc(Number(d)));
  if (validDims.some((d) => !Number.isFinite(d) || d <= 0)) throw new ModelOutputError('Depth output has invalid shape');
  const height = validDims[validDims.length - 2];
  const width = validDims[validDims.length - 1];
  const expected = validDims.reduce((a, b) => a * b, 1);
  if (width * height !== expected) throw new ModelOutputError('Depth output has leading dimensions > 1');
  if (values.length < expected) throw new ModelOutputError(`Depth output truncated: expected ${expected}, got ${values.length}`);
  if (width > 2048 || height > 2048) throw new ModelOutputError('Depth output dimensions exceed limit');

  let min = Infinity;
  let max = -Infinity;
  let nonFiniteCount = 0;
  for (let i = 0; i < expected; i++) {
    const v = Number(values[i]);
    if (!Number.isFinite(v)) {
      nonFiniteCount++;
      continue;
    }
    if (v < min) min = v;
    if (v > max) max = v;
  }
  const data = new Uint8Array(width * height);
  if (!Number.isFinite(min) || !Number.isFinite(max)) {
    data.fill(128);
    return { width, height, data, stats: { min: 0, max: 0, constant: true, nonFiniteCount } };
  }
  const range = max - min;
  if (range < 1e-8) {
    data.fill(128);
    return { width, height, data, stats: { min, max, constant: true, nonFiniteCount } };
  }
  const mid = (min + max) / 2;
  for (let i = 0; i < width * height; i++) {
    const raw = Number(values[i]);
    const v = Number.isFinite(raw) ? raw : mid;
    const n = ((v - min) / range) * 255;
    data[i] = Math.max(0, Math.min(255, Math.round(n)));
  }
  return { width, height, data, stats: { min, max, constant: false, nonFiniteCount } };
}

/** Detect the model's input/output tensor names from a session description. */
export function pickTensorNames(
  inputNames: readonly string[],
  outputNames: readonly string[],
  _family?: string,
): { inputName: string; outputName: string } {
  if (inputNames.length === 0) throw new ModelOutputError('ONNX model has no inputs');
  if (outputNames.length === 0) throw new ModelOutputError('ONNX model has no outputs');
  const inputName = inputNames.find((n) => n === 'image') ?? inputNames.find((n) => n === 'pixel_values') ?? inputNames[0];
  const outputName = outputNames.find((n) => n === 'depth') ?? outputNames.find((n) => n === 'predicted_depth') ?? outputNames[0];
  return { inputName, outputName };
}

/**
 * Crop the model output to the fitted letterbox rectangle and resample back to
 * the source dimensions (inverse of letterboxTransform, no aspect stretch).
 *
 * Dynamic ONNX exports may return a tensor smaller than the requested model
 * input (e.g. 252×252 for a 256 input because of the patch stride), so callers
 * pass the actual output dims via outWidth/outHeight.
 */
export function cropDepthToSource(square: Uint8Array, transform: ModelInputTransform, outWidth?: number, outHeight?: number): Uint8Array {
  const { size, scaledWidth, scaledHeight, offsetX, offsetY, sourceWidth, sourceHeight } = transform;
  const ow = outWidth ?? size;
  const oh = outHeight ?? size;
  if (!Number.isInteger(ow) || !Number.isInteger(oh) || ow <= 0 || oh <= 0) throw new RangeError('Invalid depth output dimensions');
  if (square.length !== ow * oh) throw new RangeError('Depth output buffer mismatch');
  const sx = ow / size;
  const sy = oh / size;
  const clampX = (v: number) => Math.max(0, Math.min(ow - 1, v));
  const clampY = (v: number) => Math.max(0, Math.min(oh - 1, v));
  const out = new Uint8Array(sourceWidth * sourceHeight);
  for (let y = 0; y < sourceHeight; y++) {
    // Continuous model-input coordinate of the source pixel center, then an
    // output pixel-center coordinate (output pixel i is centered at i+0.5).
    const vIn = offsetY + ((y + 0.5) / sourceHeight) * scaledHeight;
    const vOut = clampY(vIn * sy - 0.5);
    const y0 = Math.floor(vOut);
    const y1 = Math.min(oh - 1, y0 + 1);
    const wy = vOut - y0;
    for (let x = 0; x < sourceWidth; x++) {
      const uIn = offsetX + ((x + 0.5) / sourceWidth) * scaledWidth;
      const uOut = clampX(uIn * sx - 0.5);
      const x0 = Math.floor(uOut);
      const x1 = Math.min(ow - 1, x0 + 1);
      const wx = uOut - x0;
      const p00 = square[y0 * ow + x0];
      const p10 = square[y0 * ow + x1];
      const p01 = square[y1 * ow + x0];
      const p11 = square[y1 * ow + x1];
      const top = p00 + (p10 - p00) * wx;
      const bot = p01 + (p11 - p01) * wx;
      out[y * sourceWidth + x] = Math.max(0, Math.min(255, Math.round(top + (bot - top) * wy)));
    }
  }
  return out;
}

/** Same inverse-letterbox sampling as cropDepthToSource, preserving float precision. */
export function cropFloatToSource(
  plane: Float32Array,
  transform: ModelInputTransform,
  outWidth?: number,
  outHeight?: number,
): Float32Array {
  const { size, scaledWidth, scaledHeight, offsetX, offsetY, sourceWidth, sourceHeight } = transform;
  const ow = outWidth ?? size;
  const oh = outHeight ?? size;
  if (plane.length !== ow * oh) throw new RangeError('Float plane buffer mismatch');
  const sx = ow / size;
  const sy = oh / size;
  const clampX = (v: number) => Math.max(0, Math.min(ow - 1, v));
  const clampY = (v: number) => Math.max(0, Math.min(oh - 1, v));
  const out = new Float32Array(sourceWidth * sourceHeight);
  for (let y = 0; y < sourceHeight; y++) {
    const vIn = offsetY + ((y + 0.5) / sourceHeight) * scaledHeight;
    const vOut = clampY(vIn * sy - 0.5);
    const y0 = Math.floor(vOut);
    const y1 = Math.min(oh - 1, y0 + 1);
    const wy = vOut - y0;
    for (let x = 0; x < sourceWidth; x++) {
      const uIn = offsetX + ((x + 0.5) / sourceWidth) * scaledWidth;
      const uOut = clampX(uIn * sx - 0.5);
      const x0 = Math.floor(uOut);
      const x1 = Math.min(ow - 1, x0 + 1);
      const wx = uOut - x0;
      const p00 = plane[y0 * ow + x0];
      const p10 = plane[y0 * ow + x1];
      const p01 = plane[y1 * ow + x0];
      const p11 = plane[y1 * ow + x1];
      const top = p00 + (p10 - p00) * wx;
      const bot = p01 + (p11 - p01) * wx;
      out[y * sourceWidth + x] = top + (bot - top) * wy;
    }
  }
  return out;
}
