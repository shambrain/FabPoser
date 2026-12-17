// Non-destructive manual depth editing. All operations modify a working depth
// buffer only; raw model/imported depth stays immutable in state.
// Convention: bright (255) = near, dark (0) = far.
import { clampRect, type DepthToolSettings } from '../state/editing';
import type { DirtyRect } from './maskEditor';

export function createWorkingDepth(rawData: Uint8Array): Uint8Array {
  return new Uint8Array(rawData);
}

function smooth01(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

function clamp255(v: number): number {
  return Math.max(0, Math.min(255, Math.round(v)));
}

/** Edge-aware 3x3 neighbor average guided by source RGB, depth discontinuity and mask. */
export function edgeAwareNeighborAverage(
  data: Uint8Array,
  sourceRgba: Uint8Array,
  mask: Uint8Array | null,
  width: number,
  height: number,
  x: number,
  y: number,
  options: { colorSigma?: number; depthGate?: number; maskProtect?: boolean } = {},
): number {
  const i = y * width + x;
  const center = data[i];
  const colorSigma = options.colorSigma ?? 28;
  const depthGate = options.depthGate ?? 32;
  const maskProtect = options.maskProtect ?? false;
  const ci = i * 4;
  let sum = 0;
  let wsum = 0;
  for (let dy = -1; dy <= 1; dy++) {
    const yy = y + dy;
    if (yy < 0 || yy >= height) continue;
    for (let dx = -1; dx <= 1; dx++) {
      const xx = x + dx;
      if (xx < 0 || xx >= width) continue;
      if (dx === 0 && dy === 0) continue;
      const j = yy * width + xx;
      const cj = j * 4;
      if (maskProtect && mask && mask[j] < 16) continue;
      const dr = sourceRgba[ci] - sourceRgba[cj];
      const dg = sourceRgba[ci + 1] - sourceRgba[cj + 1];
      const db = sourceRgba[ci + 2] - sourceRgba[cj + 2];
      const da = sourceRgba[ci + 3] - sourceRgba[cj + 3];
      const colorW = Math.exp(-(dr * dr + dg * dg + db * db + da * da) / (2 * colorSigma * colorSigma));
      const dd = Math.abs(data[j] - center);
      // Genuine depth boundaries are protected: neighbors across a jump contribute ~0.
      const depthW = dd <= depthGate ? 1 : Math.exp(-(((dd - depthGate) / 12) ** 2)) * 0.02;
      const wgt = colorW * depthW;
      sum += data[j] * wgt;
      wsum += wgt;
    }
  }
  return wsum > 1e-6 ? sum / wsum : center;
}

function applyDepthPixel(
  data: Uint8Array,
  rawData: Uint8Array | null,
  sourceRgba: Uint8Array,
  mask: Uint8Array | null,
  width: number,
  height: number,
  x: number,
  y: number,
  tool: DepthToolSettings,
  amount: number,
): void {
  if (x < 0 || y < 0 || x >= width || y >= height) return;
  const i = y * width + x;
  const protectWeight = tool.maskProtect && mask ? mask[i] / 255 : 1;
  const a = amount * Math.max(0, Math.min(1, tool.opacity)) * protectWeight;
  if (a <= 0) return;
  const cur = data[i];
  switch (tool.mode) {
    case 'near':
      data[i] = clamp255(cur + (255 - cur) * a * Math.max(0.02, tool.strength) * 2);
      break;
    case 'far':
      data[i] = clamp255(cur - cur * a * Math.max(0.02, tool.strength) * 2);
      break;
    case 'set':
    case 'flatten':
      data[i] = clamp255(cur + (tool.value - cur) * a);
      break;
    case 'erase':
      if (rawData) data[i] = clamp255(cur + (rawData[i] - cur) * a);
      break;
    case 'smooth': {
      const avg = edgeAwareNeighborAverage(data, sourceRgba, mask, width, height, x, y, { depthGate: 32, maskProtect: tool.maskProtect });
      data[i] = clamp255(cur + (avg - cur) * a * Math.max(0.05, tool.strength) * 2);
      break;
    }
    case 'blur': {
      const avg = edgeAwareNeighborAverage(data, sourceRgba, mask, width, height, x, y, { depthGate: 48, maskProtect: tool.maskProtect });
      data[i] = clamp255(cur + (avg - cur) * a * Math.max(0.05, tool.strength) * 2);
      break;
    }
    case 'sharpen': {
      const avg = edgeAwareNeighborAverage(data, sourceRgba, mask, width, height, x, y, { depthGate: 48, maskProtect: tool.maskProtect });
      data[i] = clamp255(cur + (cur - avg) * a * Math.max(0.05, tool.strength) * 3);
      break;
    }
    case 'sample':
      break;
  }
}

/** Apply one brush dab for depth tools. Mutates working depth in place. */
export function stampDepth(
  data: Uint8Array,
  rawData: Uint8Array | null,
  sourceRgba: Uint8Array,
  mask: Uint8Array | null,
  width: number,
  height: number,
  cx: number,
  cy: number,
  tool: DepthToolSettings,
): DirtyRect | null {
  if (tool.mode === 'sample') return null;
  const radius = Math.max(0.5, tool.size / 2);
  const x0 = Math.max(0, Math.floor(cx - radius - 1));
  const y0 = Math.max(0, Math.floor(cy - radius - 1));
  const x1 = Math.min(width - 1, Math.ceil(cx + radius + 1));
  const y1 = Math.min(height - 1, Math.ceil(cy + radius + 1));
  if (x1 < x0 || y1 < y0) return null;
  const hardness = Math.max(0, Math.min(1, tool.hardness));
  const inner = radius * hardness;
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const dx = x + 0.5 - cx;
      const dy = y + 0.5 - cy;
      const dist = Math.hypot(dx, dy);
      if (dist > radius) continue;
      let falloff: number;
      if (hardness >= 1) falloff = Math.max(0, Math.min(1, radius - dist + 0.5));
      else if (dist <= inner) falloff = 1;
      else falloff = smooth01(1 - (dist - inner) / Math.max(1e-6, radius - inner));
      applyDepthPixel(data, rawData, sourceRgba, mask, width, height, x, y, tool, falloff);
    }
  }
  return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/** Interpolated depth stroke; no gaps on fast pointer movement. */
export function strokeDepth(
  data: Uint8Array,
  rawData: Uint8Array | null,
  sourceRgba: Uint8Array,
  mask: Uint8Array | null,
  width: number,
  height: number,
  from: { x: number; y: number },
  to: { x: number; y: number },
  tool: DepthToolSettings,
): DirtyRect | null {
  if (tool.mode === 'sample') return null;
  const radius = Math.max(0.5, tool.size / 2);
  const spacing = Math.max(1, radius * 0.25);
  const dist = Math.hypot(to.x - from.x, to.y - from.y);
  const steps = Math.max(1, Math.ceil(dist / spacing));
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  for (let s = 1; s <= steps; s++) {
    const t = s / steps;
    const r = stampDepth(data, rawData, sourceRgba, mask, width, height, from.x + (to.x - from.x) * t, from.y + (to.y - from.y) * t, tool);
    if (r) {
      minX = Math.min(minX, r.x);
      minY = Math.min(minY, r.y);
      maxX = Math.max(maxX, r.x + r.w);
      maxY = Math.max(maxY, r.y + r.h);
    }
  }
  if (!Number.isFinite(minX)) return null;
  return clampRect(minX, minY, maxX - minX, maxY - minY, width, height);
}

/** Whole-image edge-aware filter (smooth/sharpen/blur). Returns a new buffer. */
export function filterDepth(
  data: Uint8Array,
  sourceRgba: Uint8Array,
  mask: Uint8Array | null,
  width: number,
  height: number,
  kind: 'smooth' | 'sharpen' | 'blur',
  maskProtect = true,
): Uint8Array {
  const out = new Uint8Array(data);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const protect = maskProtect && mask ? mask[i] / 255 : 1;
      if (protect <= 0.001) continue;
      const cur = data[i];
      const avg = edgeAwareNeighborAverage(data, sourceRgba, mask, width, height, x, y, {
        colorSigma: 28,
        depthGate: kind === 'blur' ? 40 : 28,
        maskProtect,
      });
      let v = cur;
      if (kind === 'smooth' || kind === 'blur') v = cur + (avg - cur) * protect;
      else v = cur + (cur - avg) * protect * 1.6;
      out[i] = clamp255(v);
    }
  }
  return out;
}

/** Re-map contrast/invert over the working depth. */
export function remapDepth(data: Uint8Array, opts: { min: number; max: number; invert: boolean }): Uint8Array {
  const lo = Math.max(0, Math.min(254, Math.round(opts.min)));
  const hi = Math.max(lo + 1, Math.min(255, Math.round(opts.max)));
  const out = new Uint8Array(data.length);
  for (let i = 0; i < data.length; i++) {
    const t = Math.max(0, Math.min(1, (data[i] - lo) / (hi - lo)));
    const v = Math.round(t * 255);
    out[i] = opts.invert ? 255 - v : v;
  }
  return out;
}

/** Region fill: apply an absolute depth to all foreground (mask >= 128) pixels. */
export function regionFillDepth(data: Uint8Array, mask: Uint8Array | null, value: number): Uint8Array {
  const out = new Uint8Array(data);
  const v = clamp255(value);
  if (!mask) {
    out.fill(v);
    return out;
  }
  for (let i = 0; i < out.length; i++) {
    if (mask[i] >= 128) out[i] = clamp255(out[i] + (v - out[i]) * (mask[i] / 255));
  }
  return out;
}

export function sampleDepth(data: Uint8Array, width: number, height: number, x: number, y: number): number | null {
  const px = Math.floor(x),
    py = Math.floor(y);
  if (px < 0 || py < 0 || px >= width || py >= height) return null;
  return data[py * width + px];
}

/** Near/far visualization RGBA: near = warm, far = cool. */
export function depthVisualizationRGBA(data: Uint8Array, width: number, height: number, mode: 'nearfar' | 'edges' | 'depth'): Uint8Array {
  const out = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const d = data[i] / 255;
      const o = i * 4;
      if (mode === 'nearfar') {
        out[o] = clamp255(40 + d * 215);
        out[o + 1] = clamp255(180 - Math.abs(d - 0.5) * 220);
        out[o + 2] = clamp255(230 - d * 210);
      } else if (mode === 'edges') {
        const right = data[y * width + Math.min(width - 1, x + 1)];
        const down = data[Math.min(height - 1, y + 1) * width + x];
        const edge = Math.min(1, (Math.abs(data[i] - right) + Math.abs(data[i] - down)) / 48);
        out[o] = clamp255(30 + edge * 225);
        out[o + 1] = clamp255(40 + d * 80 + edge * 120);
        out[o + 2] = clamp255(50 + d * 140);
      } else {
        const g = clamp255(d * 255);
        out[o] = g;
        out[o + 1] = g;
        out[o + 2] = g;
      }
      out[o + 3] = 255;
    }
  }
  return out;
}
