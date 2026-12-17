// Non-destructive soft-alpha mask editing operations (0 transparent .. 255 opaque).
import { clampRect, type MaskToolSettings } from '../state/editing';

export interface DirtyRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

function smooth01(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

/** Paint or erase one soft brush dab at a source-space point. Mutates data in place. */
export function stampMask(
  data: Uint8Array,
  width: number,
  height: number,
  cx: number,
  cy: number,
  settings: Pick<MaskToolSettings, 'mode' | 'size' | 'hardness' | 'opacity' | 'flow'>,
): DirtyRect | null {
  const radius = Math.max(0.5, settings.size / 2);
  const x0 = Math.max(0, Math.floor(cx - radius - 1));
  const y0 = Math.max(0, Math.floor(cy - radius - 1));
  const x1 = Math.min(width - 1, Math.ceil(cx + radius + 1));
  const y1 = Math.min(height - 1, Math.ceil(cy + radius + 1));
  if (x1 < x0 || y1 < y0) return null;
  const hardness = Math.max(0, Math.min(1, settings.hardness));
  const inner = radius * hardness;
  const opacity = Math.max(0, Math.min(1, settings.opacity));
  const flow = Math.max(0, Math.min(1, settings.flow));
  const amountBase = opacity * flow;
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const dx = x + 0.5 - cx;
      const dy = y + 0.5 - cy;
      const dist = Math.hypot(dx, dy);
      if (dist > radius) continue;
      let falloff = 1;
      if (hardness < 1) {
        if (dist <= inner) falloff = 1;
        else falloff = smooth01(1 - (dist - inner) / Math.max(1e-6, radius - inner));
      } else {
        falloff = Math.max(0, Math.min(1, radius - dist + 0.5));
      }
      const a = amountBase * falloff;
      const i = y * width + x;
      if (settings.mode === 'paint') data[i] = Math.round(data[i] + (255 - data[i]) * a);
      else data[i] = Math.round(data[i] * (1 - a));
    }
  }
  return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/** Paint an interpolated stroke (no gaps on fast mouse movement). Mutates data in place. */
export function strokeMask(
  data: Uint8Array,
  width: number,
  height: number,
  from: { x: number; y: number },
  to: { x: number; y: number },
  settings: Pick<MaskToolSettings, 'mode' | 'size' | 'hardness' | 'opacity' | 'flow'>,
): DirtyRect | null {
  const radius = Math.max(0.5, settings.size / 2);
  const spacing = Math.max(1, radius * 0.2);
  const dist = Math.hypot(to.x - from.x, to.y - from.y);
  const steps = Math.max(1, Math.ceil(dist / spacing));
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  for (let s = 1; s <= steps; s++) {
    const t = s / steps;
    const cx = from.x + (to.x - from.x) * t;
    const cy = from.y + (to.y - from.y) * t;
    const r = stampMask(data, width, height, cx, cy, settings);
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

export function invertMask(data: Uint8Array, width: number, height: number): Uint8Array {
  const out = new Uint8Array(width * height);
  for (let i = 0; i < out.length; i++) out[i] = 255 - data[i];
  return out;
}

export function thresholdMask(data: Uint8Array, width: number, height: number, threshold = 128): Uint8Array {
  const out = new Uint8Array(width * height);
  for (let i = 0; i < out.length; i++) out[i] = data[i] >= threshold ? 255 : 0;
  return out;
}

/** Separable morphological grow (max) or shrink (min) with clamped borders. */
export function morphMask(data: Uint8Array, width: number, height: number, radius: number, mode: 'grow' | 'shrink'): Uint8Array {
  const r = Math.max(0, Math.min(64, Math.floor(radius)));
  if (r === 0) return new Uint8Array(data);
  const pick = mode === 'grow' ? Math.max : Math.min;
  const tmp = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let v = data[y * width + x];
      const x0 = Math.max(0, x - r),
        x1 = Math.min(width - 1, x + r);
      for (let xx = x0; xx <= x1; xx++) v = pick(v, data[y * width + xx]);
      tmp[y * width + x] = v;
    }
  }
  const out = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, y - r),
      y1 = Math.min(height - 1, y + r);
    for (let x = 0; x < width; x++) {
      let v = tmp[y * width + x];
      for (let yy = y0; yy <= y1; yy++) v = pick(v, tmp[yy * width + x]);
      out[y * width + x] = v;
    }
  }
  return out;
}

/** Separable box blur (soft feather) with clamped borders. */
export function featherMask(data: Uint8Array, width: number, height: number, radius: number): Uint8Array {
  const r = Math.max(0, Math.min(64, Math.floor(radius)));
  if (r === 0) return new Uint8Array(data);
  const tmp = new Uint32Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let sum = 0,
        n = 0;
      const x0 = Math.max(0, x - r),
        x1 = Math.min(width - 1, x + r);
      for (let xx = x0; xx <= x1; xx++) {
        sum += data[y * width + xx];
        n++;
      }
      tmp[y * width + x] = Math.round(sum / n);
    }
  }
  const out = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, y - r),
      y1 = Math.min(height - 1, y + r);
    for (let x = 0; x < width; x++) {
      let sum = 0,
        n = 0;
      for (let yy = y0; yy <= y1; yy++) {
        sum += tmp[yy * width + x];
        n++;
      }
      out[y * width + x] = Math.round(sum / n);
    }
  }
  return out;
}

/** Source-RGB-guided edge refinement: smooth mask only where source colors are similar. */
export function edgeRefineMask(mask: Uint8Array, sourceRgba: Uint8Array, width: number, height: number, iterations = 2): Uint8Array {
  let cur = new Uint8Array(mask);
  const sigma2 = 2 * 24 * 24;
  for (let it = 0; it < iterations; it++) {
    const next = new Uint8Array(width * height);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * width + x;
        const ci = i * 4;
        let sum = 0,
          wsum = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const yy = y + dy;
          if (yy < 0 || yy >= height) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const xx = x + dx;
            if (xx < 0 || xx >= width) continue;
            const j = yy * width + xx,
              cj = j * 4;
            const dr = sourceRgba[ci] - sourceRgba[cj];
            const dg = sourceRgba[ci + 1] - sourceRgba[cj + 1];
            const db = sourceRgba[ci + 2] - sourceRgba[cj + 2];
            const da = sourceRgba[ci + 3] - sourceRgba[cj + 3];
            const wgt = Math.exp(-(dr * dr + dg * dg + db * db + da * da) / (2 * sigma2));
            sum += cur[j] * wgt;
            wsum += wgt;
          }
        }
        next[i] = wsum > 0 ? Math.round(sum / wsum) : cur[i];
      }
    }
    cur = next;
  }
  return cur;
}

/** Simple solid-color background keying: pixels close to keyColor become background (0). */
export function keyBackgroundMask(
  sourceRgba: Uint8Array,
  width: number,
  height: number,
  keyColor: [number, number, number],
  tolerance: number,
): Uint8Array {
  const out = new Uint8Array(width * height);
  const tol2 = Math.max(0, tolerance) ** 2;
  for (let i = 0; i < width * height; i++) {
    const o = i * 4;
    const dr = sourceRgba[o] - keyColor[0];
    const dg = sourceRgba[o + 1] - keyColor[1];
    const db = sourceRgba[o + 2] - keyColor[2];
    out[i] = dr * dr + dg * dg + db * db <= tol2 ? 0 : 255;
  }
  return out;
}

export function parseHexColor(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  const n = m ? parseInt(m[1], 16) : 0xffffff;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Tiled patch capture helpers: 64x64 tiles keep history memory bounded. */
export const TILE_SIZE = 64;

export function tilesForRect(rect: DirtyRect): { tx: number; ty: number }[] {
  const out: { tx: number; ty: number }[] = [];
  const tx0 = Math.floor(rect.x / TILE_SIZE),
    tx1 = Math.floor((rect.x + rect.w - 1) / TILE_SIZE);
  const ty0 = Math.floor(rect.y / TILE_SIZE),
    ty1 = Math.floor((rect.y + rect.h - 1) / TILE_SIZE);
  for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) out.push({ tx, ty });
  return out;
}

export function tileBounds(tx: number, ty: number, width: number, height: number): DirtyRect {
  const x = tx * TILE_SIZE,
    y = ty * TILE_SIZE;
  return { x, y, w: Math.min(TILE_SIZE, width - x), h: Math.min(TILE_SIZE, height - y) };
}

export function captureTiles(data: Uint8Array, width: number, height: number, keys: Set<string>): Map<string, Uint8Array> {
  const map = new Map<string, Uint8Array>();
  for (const key of keys) {
    const [tx, ty] = key.split(',').map(Number);
    const b = tileBounds(tx, ty, width, height);
    const patch = new Uint8Array(b.w * b.h);
    for (let row = 0; row < b.h; row++) patch.set(data.subarray((b.y + row) * width + b.x, (b.y + row) * width + b.x + b.w), row * b.w);
    map.set(key, patch);
  }
  return map;
}
