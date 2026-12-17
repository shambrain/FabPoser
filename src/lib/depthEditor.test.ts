import { describe, expect, it } from 'vitest';
import {
  createWorkingDepth,
  depthVisualizationRGBA,
  edgeAwareNeighborAverage,
  filterDepth,
  regionFillDepth,
  remapDepth,
  sampleDepth,
  stampDepth,
  strokeDepth,
} from './depthEditor';
import { DEFAULT_DEPTH_TOOL } from '../state/editing';

const W = 32;
const H = 32;

function flatSource(w: number, h: number): Uint8Array {
  const rgba = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    rgba[i * 4] = 120;
    rgba[i * 4 + 1] = 120;
    rgba[i * 4 + 2] = 120;
    rgba[i * 4 + 3] = 255;
  }
  return rgba;
}

describe('depth editor', () => {
  it('keeps raw immutable and paints near/far/set/flatten/erase with correct direction', () => {
    const raw = new Uint8Array(W * H).fill(100);
    const rawCopy = new Uint8Array(raw);
    const work = createWorkingDepth(raw);
    const src = flatSource(W, H);
    const tool = { ...DEFAULT_DEPTH_TOOL, size: 10, hardness: 0.8, opacity: 1, strength: 0.5 };

    const rNear = stampDepth(work, raw, src, null, W, H, 16, 16, { ...tool, mode: 'near' });
    expect(rNear).not.toBeNull();
    expect(work[16 * W + 16]).toBeGreaterThan(100);
    const rFar = stampDepth(work, raw, src, null, W, H, 8, 8, { ...tool, mode: 'far' });
    expect(rFar).not.toBeNull();
    expect(work[8 * W + 8]).toBeLessThan(100);
    stampDepth(work, raw, src, null, W, H, 24, 24, { ...tool, mode: 'set', value: 220 });
    expect(work[24 * W + 24]).toBe(220);
    stampDepth(work, raw, src, null, W, H, 24, 24, { ...tool, mode: 'erase' });
    expect(work[24 * W + 24]).toBe(100);
    // Raw untouched.
    expect([...raw].every((v) => v === 100)).toBe(true);
    expect(raw).toEqual(rawCopy);
  });

  it('interpolates strokes, samples values and never paints out of bounds', () => {
    const raw = new Uint8Array(W * H).fill(80);
    const work = createWorkingDepth(raw);
    const src = flatSource(W, H);
    const tool = { ...DEFAULT_DEPTH_TOOL, mode: 'set' as const, value: 200, size: 4, hardness: 1, opacity: 1 };
    const rect = strokeDepth(work, raw, src, null, W, H, { x: 2, y: 16 }, { x: 29, y: 16 }, tool);
    expect(rect).not.toBeNull();
    for (let x = 3; x < 29; x++) expect(work[16 * W + x]).toBe(200);
    expect(sampleDepth(work, W, H, 16, 16)).toBe(200);
    expect(sampleDepth(work, W, H, -1, 0)).toBeNull();
    // Out-of-bounds strokes simply clip.
    expect(() => strokeDepth(work, raw, src, null, W, H, { x: -50, y: -50 }, { x: 100, y: 100 }, tool)).not.toThrow();
  });

  it('filters depth with source-color and depth-discontinuity gating, protecting via mask', () => {
    const src = new Uint8Array(W * H * 4);
    const raw = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        const o = i * 4;
        // Left half has bright red source pixels; right half blue, with a depth jump at x=16.
        src[o] = x < 16 ? 220 : 20;
        src[o + 1] = 40;
        src[o + 2] = x < 16 ? 40 : 220;
        src[o + 3] = 255;
        raw[i] = x < 16 ? 60 : 200;
      }
    }
    // Small single-pixel depth noise inside the left smooth region is reduced.
    raw[8 * W + 8] = 75;
    const avg = edgeAwareNeighborAverage(raw, src, null, W, H, 8, 8, { colorSigma: 28, depthGate: 24 });
    expect(avg).toBeGreaterThan(50);
    expect(avg).toBeLessThan(75);
    const smooth = filterDepth(raw, src, null, W, H, 'smooth', true);
    expect(smooth[8 * W + 8]).toBeLessThan(75);
    // A genuine jump larger than the depth gate is not smoothed across.
    const spiked = new Uint8Array(raw);
    spiked[8 * W + 8] = 200;
    const kept = edgeAwareNeighborAverage(spiked, src, null, W, H, 8, 8, { colorSigma: 28, depthGate: 24 });
    expect(kept).toBeCloseTo(200, 3);
    // Depth boundary at x=16 stays intact (no leakage across the 60→200 jump).
    expect(smooth[8 * W + 15]).toBeLessThan(150);
    expect(smooth[8 * W + 16]).toBeGreaterThan(150);

    // Mask protect: transparent mask regions stay unchanged.
    const mask = new Uint8Array(W * H).fill(255);
    for (let i = 0; i < W * H; i++) if (i % W >= 16) mask[i] = 0;
    const smoothMasked = filterDepth(raw, src, mask, W, H, 'smooth', true);
    expect(smoothMasked[8 * W + 20]).toBe(raw[8 * W + 20]);
    // Brush with mask protect barely changes masked-out pixels.
    const work = createWorkingDepth(raw);
    const stamp = stampDepth(work, raw, src, mask, W, H, 24, 24, {
      ...DEFAULT_DEPTH_TOOL,
      mode: 'set',
      value: 255,
      size: 12,
      hardness: 1,
      opacity: 1,
      maskProtect: true,
    });
    expect(stamp).not.toBeNull();
    expect(work[24 * W + 24]).toBe(raw[24 * W + 24]);
  });

  it('remaps, fills regions, visualizes depth and supports large 2K/4K signatures deterministically', () => {
    const data = new Uint8Array([0, 64, 128, 191, 255]);
    expect([...remapDepth(data, { min: 64, max: 191, invert: false })]).toEqual([0, 0, 129, 255, 255]);
    expect([...remapDepth(new Uint8Array([0, 128, 255]), { min: 0, max: 255, invert: true })]).toEqual([255, 127, 0]);
    const mask = new Uint8Array([0, 128, 255, 16]);
    const filled = regionFillDepth(new Uint8Array([10, 20, 30, 40]), mask, 200);
    expect(filled[0]).toBe(10);
    expect(filled[1]).toBe(110);
    expect(filled[2]).toBe(200);
    const vis = depthVisualizationRGBA(new Uint8Array([0, 128, 255, 64]), 2, 2, 'nearfar');
    expect(vis.length).toBe(16);
    expect(vis[3]).toBe(255);
    const edges = depthVisualizationRGBA(new Uint8Array([0, 255, 0, 255]), 2, 2, 'edges');
    expect(edges.length).toBe(16);

    const raw = new Uint8Array(2048 * 2048);
    for (let i = 0; i < raw.length; i++) raw[i] = (i * 7) & 255;
    const t0 = performance.now();
    const out = filterDepth(raw, flatSource(2048, 2048), null, 2048, 2048, 'blur', false);
    const ms = performance.now() - t0;
    expect(out.length).toBe(raw.length);
    expect(ms).toBeLessThan(60000);
    // 4K allocation/remap correctness (signature test size).
    const big = new Uint8Array(4096 * 4096);
    big[big.length - 1] = 200;
    const remapped = remapDepth(big, { min: 0, max: 255, invert: false });
    expect(remapped.length).toBe(big.length);
    expect(remapped[big.length - 1]).toBe(200);
  });
});
