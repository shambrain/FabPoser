// Depth-map preprocessing and expansion.
// Convention: 0 = far (black), 255 = near (white). Bright = near.
// Raw depth is immutable; expansion and smoothing produce new derived buffers.

export const MAX_EXPANSION_RADIUS = 24;
export const ALPHA_TRANSPARENT_THRESHOLD = 16;

export interface RawDepth {
  width: number;
  height: number;
  data: Uint8Array;
}

// Turbo colormap polynomial approximation (Anton Mikhailov's fitted polynomial,
// used by the Turbo colormap project). Only used to detect and invert
// Turbo-palette color depth maps; grayscale maps bypass it entirely.

/** Build the 256-entry Turbo palette as RGB triples. */
export function buildTurboPalette(): Uint8Array {
  const kRed = [0.13572138, 4.6153926, -42.66032258, 132.13108234, -152.94239396, 59.28637943];
  const kGreen = [0.09140261, 2.19418839, 4.84296658, -14.18503333, 4.27729857, 2.82956604];
  const kBlue = [0.1066733, 12.64194608, -60.58204836, 110.36276771, -89.90310912, 27.34824973];
  const out = new Uint8Array(256 * 3);
  for (let i = 0; i < 256; i++) {
    const x = i / 255;
    const r = kRed.reduce((acc, c, k) => acc + c * x ** k, 0);
    const g = kGreen.reduce((acc, c, k) => acc + c * x ** k, 0);
    const b = kBlue.reduce((acc, c, k) => acc + c * x ** k, 0);
    out[i * 3] = Math.round(Math.min(1, Math.max(0, r)) * 255);
    out[i * 3 + 1] = Math.round(Math.min(1, Math.max(0, g)) * 255);
    out[i * 3 + 2] = Math.round(Math.min(1, Math.max(0, b)) * 255);
  }
  return out;
}

export const TURBO_PALETTE = buildTurboPalette();

/** Returns true when the image is colorful enough to be a palette depth map. */
export function isColorDepthMap(rgba: Uint8Array): boolean {
  const pixels = Math.floor(rgba.length / 4);
  if (pixels === 0) return false;
  const step = Math.max(1, Math.floor(pixels / 2000));
  let sampled = 0;
  let colorful = 0;
  for (let i = 0; i < pixels; i += step) {
    const o = i * 4;
    const r = rgba[o];
    const g = rgba[o + 1];
    const b = rgba[o + 2];
    sampled++;
    if (Math.abs(r - g) > 6 || Math.abs(g - b) > 6 || Math.abs(r - b) > 6) colorful++;
  }
  return sampled > 0 && colorful / sampled > 0.3;
}

const turboCache = new Map<number, number>();

/** Snap an RGB color to the nearest Turbo palette index (0..255). */
export function snapTurboColor(r: number, g: number, b: number): number {
  const key = (r << 16) | (g << 8) | b;
  const cached = turboCache.get(key);
  if (cached !== undefined) return cached;
  let best = Infinity;
  let bestIndex = 0;
  for (let i = 0; i < 256; i++) {
    const dr = r - TURBO_PALETTE[i * 3];
    const dg = g - TURBO_PALETTE[i * 3 + 1];
    const db = b - TURBO_PALETTE[i * 3 + 2];
    const d = dr * dr + dg * dg + db * db;
    if (d < best) {
      best = d;
      bestIndex = i;
    }
  }
  if (turboCache.size < 20000) turboCache.set(key, bestIndex);
  return bestIndex;
}

export interface DepthConversionResult {
  depth: RawDepth;
  colorMapConverted: boolean;
}

/**
 * Convert a decoded depth-map image to an 8-bit scalar depth map.
 * Grayscale maps use their red channel (R=G=B). Color maps are snapped to the
 * nearest Turbo palette index; arbitrary colorful images convert via nearest
 * palette entry and are flagged as color-converted.
 */
export function depthFromRGBA(rgba: Uint8Array, width: number, height: number): DepthConversionResult {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new RangeError('Invalid depth map dimensions');
  }
  if (rgba.length !== width * height * 4) throw new RangeError('Depth pixel buffer mismatch');
  const data = new Uint8Array(width * height);
  const color = isColorDepthMap(rgba);
  if (!color) {
    for (let i = 0; i < width * height; i++) data[i] = rgba[i * 4];
  } else {
    for (let i = 0; i < width * height; i++) {
      const o = i * 4;
      data[i] = snapTurboColor(rgba[o], rgba[o + 1], rgba[o + 2]);
    }
  }
  return { depth: { width, height, data }, colorMapConverted: color };
}

export interface ExpandDepthOptions {
  /** Source RGBA used as alpha mask (same dimensions as depth if provided). */
  sourceRgba?: Uint8Array | null;
  maskAware?: boolean;
  alphaThreshold?: number;
}

/**
 * Deterministic depth-map expansion: separable square morphological dilation
 * (max filter) with clamped borders. Near/bright depth values spread outward
 * into farther/darker neighbors up to `radius` pixels, reducing stretched
 * outer-edge fragments during parallax.
 *
 * The input buffer is never modified. When maskAware is enabled, pixels whose
 * source alpha is below the threshold neither contribute to nor receive
 * expansion, so transparent background cannot become false foreground.
 */
export function expandDepth(raw: RawDepth, radius: number, options: ExpandDepthOptions = {}): Uint8Array {
  const { width, height, data } = raw;
  if (data.length !== width * height) throw new RangeError('Depth buffer mismatch');
  const r = Math.max(0, Math.min(MAX_EXPANSION_RADIUS, Math.floor(Number.isFinite(radius) ? radius : 0)));
  if (r === 0) return new Uint8Array(data);
  const maskAware = Boolean(options.maskAware && options.sourceRgba);
  const alpha = options.sourceRgba;
  const threshold = options.alphaThreshold ?? ALPHA_TRANSPARENT_THRESHOLD;
  const maskMismatch = maskAware && alpha && alpha.length !== width * height * 4;
  const useMask = Boolean(maskAware && alpha && !maskMismatch);
  const valid = new Uint8Array(width * height);
  if (useMask && alpha) {
    for (let i = 0; i < width * height; i++) valid[i] = alpha[i * 4 + 3] >= threshold ? 1 : 0;
  }

  const horiz = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const idx = row + x;
      if (useMask && !valid[idx]) {
        horiz[idx] = data[idx];
        continue;
      }
      let m = data[idx];
      const x0 = Math.max(0, x - r);
      const x1 = Math.min(width - 1, x + r);
      for (let xx = x0; xx <= x1; xx++) {
        const j = row + xx;
        if (useMask && !valid[j]) continue;
        const v = data[j];
        if (v > m) m = v;
      }
      horiz[idx] = m;
    }
  }
  const out = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, y - r);
    const y1 = Math.min(height - 1, y + r);
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      if (useMask && !valid[idx]) {
        out[idx] = data[idx];
        continue;
      }
      let m = horiz[idx];
      for (let yy = y0; yy <= y1; yy++) {
        const j = yy * width + x;
        if (useMask && !valid[j]) continue;
        const v = horiz[j];
        if (v > m) m = v;
      }
      out[idx] = m;
    }
  }
  return out;
}

/**
 * Optional edge-aware smoothing: 3x3 bilateral-style average where neighbors
 * within `range` of the center value are averaged. Keeps sharp depth steps.
 */
export function smoothDepthEdgeAware(raw: RawDepth, range = 12): Uint8Array {
  const { width, height, data } = raw;
  const out = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const c = data[y * width + x];
      let sum = 0;
      let count = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= height) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= width) continue;
          const v = data[yy * width + xx];
          if (Math.abs(v - c) <= range) {
            sum += v;
            count++;
          }
        }
      }
      out[y * width + x] = count > 0 ? Math.round(sum / count) : c;
    }
  }
  return out;
}

/** Render a depth map to grayscale RGBA for preview canvases. */
export function depthToGrayscaleRGBA(depth: RawDepth): Uint8Array {
  const n = depth.width * depth.height;
  const out = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    const v = depth.data[i];
    out[i * 4] = v;
    out[i * 4 + 1] = v;
    out[i * 4 + 2] = v;
    out[i * 4 + 3] = 255;
  }
  return out;
}

/** Visual difference preview: amber where expansion added depth. */
export function depthDiffRGBA(raw: Uint8Array, expanded: Uint8Array, width: number, height: number): Uint8Array {
  const n = width * height;
  const out = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    const base = raw[i];
    const added = expanded[i] - base;
    const o = i * 4;
    if (added > 0) {
      const t = Math.min(1, added / 128);
      out[o] = 245;
      out[o + 1] = Math.round(165 + 40 * t);
      out[o + 2] = 36;
      out[o + 3] = 255;
    } else {
      const g = Math.round(base * 0.35);
      out[o] = g;
      out[o + 1] = g;
      out[o + 2] = g;
      out[o + 3] = 255;
    }
  }
  return out;
}

export function validateRawDepth(depth: RawDepth): void {
  if (!Number.isInteger(depth.width) || !Number.isInteger(depth.height) || depth.width <= 0 || depth.height <= 0) {
    throw new RangeError('Invalid depth dimensions');
  }
  if (depth.width > 8192 || depth.height > 8192) throw new RangeError('Depth map dimensions exceed limit');
  if (depth.data.length !== depth.width * depth.height) throw new RangeError('Depth data length mismatch');
}
