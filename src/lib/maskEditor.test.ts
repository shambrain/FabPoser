import { describe, expect, it } from 'vitest';
import {
  captureTiles,
  edgeRefineMask,
  featherMask,
  invertMask,
  keyBackgroundMask,
  morphMask,
  parseHexColor,
  stampMask,
  strokeMask,
  thresholdMask,
  tileBounds,
  tilesForRect,
  TILE_SIZE,
} from './maskEditor';
import { DEFAULT_MASK_TOOL } from '../state/editing';

const W = 64;
const H = 64;

describe('mask editor kernels', () => {
  it('paints soft alpha with hardness/opacity/flow, erases, and preserves 0..255', () => {
    const data = new Uint8Array(W * H);
    const rect = stampMask(data, W, H, 32, 32, { mode: 'paint', size: 20, hardness: 0.2, opacity: 0.8, flow: 0.5 });
    expect(rect).not.toBeNull();
    const center = data[32 * W + 32];
    expect(center).toBeGreaterThan(50);
    expect(center).toBeLessThan(200);
    // Edge pixel is softer than center.
    const edge = data[32 * W + 2];
    expect(edge).toBeLessThan(data[32 * W + 32]);
    // Alpha stays within byte range.
    for (const v of data) expect(v).toBeGreaterThanOrEqual(0);
    // Erase reduces alpha.
    const before = data[32 * W + 32];
    stampMask(data, W, H, 32, 32, { mode: 'erase', size: 20, hardness: 1, opacity: 1, flow: 1 });
    expect(data[32 * W + 32]).toBeLessThan(before);
    expect(data[32 * W + 32]).toBe(0);
  });

  it('interpolates fast strokes without gaps and clips outside bounds', () => {
    const data = new Uint8Array(W * H);
    const rect = strokeMask(
      data,
      W,
      H,
      { x: 4, y: 10 },
      { x: 60, y: 10 },
      { ...DEFAULT_MASK_TOOL, size: 4, hardness: 1, opacity: 1, flow: 1 },
    );
    expect(rect).not.toBeNull();
    expect(rect!.x).toBeGreaterThanOrEqual(0);
    expect(rect!.x + rect!.w).toBeLessThanOrEqual(W);
    expect(rect!.h).toBeGreaterThanOrEqual(4);
    for (let x = 5; x < 60; x++) expect(data[10 * W + x]).toBeGreaterThan(200);
    // Out-of-bounds stroke is clamped and never writes outside the buffer.
    const clipped = strokeMask(
      data,
      W,
      H,
      { x: -20, y: 50 },
      { x: 100, y: 50 },
      { ...DEFAULT_MASK_TOOL, size: 6, hardness: 1, opacity: 1, flow: 1 },
    );
    expect(clipped).not.toBeNull();
    expect(clipped!.x).toBe(0);
    expect(clipped!.w).toBe(W);
    expect(data.slice(0, 10).every((v) => v === 0)).toBe(true);
  });

  it('supports invert, threshold, grow, shrink, feather and edge refine', () => {
    const data = new Uint8Array(W * H);
    data[20 * W + 20] = 255;
    const inv = invertMask(data, W, H);
    expect(inv[20 * W + 20]).toBe(0);
    expect(inv[0]).toBe(255);

    const bin = new Uint8Array(W * H);
    for (let y = 24; y < 40; y++) for (let x = 24; x < 40; x++) bin[y * W + x] = 255;
    const grown = morphMask(bin, W, H, 2, 'grow');
    expect(grown[22 * W + 22]).toBe(255);
    expect(grown[24 * W + 24]).toBe(255);
    const shrunk = morphMask(grown, W, H, 2, 'shrink');
    expect(shrunk[24 * W + 24]).toBe(255);
    expect(shrunk[22 * W + 22]).toBe(0);
    const feathered = featherMask(bin, W, H, 3);
    expect(feathered[24 * W + 24]).toBeGreaterThan(0);
    expect(feathered[24 * W + 24]).toBeLessThan(255);
    expect(feathered[0]).toBe(0);
    const th = thresholdMask(feathered, W, H, 128);
    expect([...th].every((v) => v === 0 || v === 255)).toBe(true);

    // Edge refinement smooths only within source-color boundaries.
    const rgba = new Uint8Array(W * H * 4);
    for (let i = 0; i < W * H; i++) {
      const x = i % W;
      const c = x < 32 ? 20 : 240;
      rgba[i * 4] = c;
      rgba[i * 4 + 1] = c;
      rgba[i * 4 + 2] = c;
      rgba[i * 4 + 3] = 255;
    }
    const noisy = new Uint8Array(W * H);
    for (let y = 10; y < 40; y++) for (let x = 10; x < 30; x++) noisy[y * W + x] = 255;
    noisy[20 * W + 30] = 255;
    const refined = edgeRefineMask(noisy, rgba, W, H, 1);
    expect(refined[20 * W + 30]).toBeLessThan(noisy[20 * W + 30]); // smooths across dark region? still low weight
    expect(refined[20 * W + 20]).toBe(255);
  });

  it('keys a solid background color with tolerance', () => {
    const rgba = new Uint8Array(16 * 4);
    for (let i = 0; i < 16; i++) {
      rgba[i * 4] = i < 8 ? 250 : 10;
      rgba[i * 4 + 1] = i < 8 ? 250 : 10;
      rgba[i * 4 + 2] = i < 8 ? 250 : 10;
      rgba[i * 4 + 3] = 255;
    }
    const keyed = keyBackgroundMask(rgba, 4, 4, parseHexColor('#ffffff'), 20);
    expect(keyed[0]).toBe(0);
    expect(keyed[8]).toBe(255);
    expect(parseHexColor('nope')).toEqual([255, 255, 255]);
  });

  it('captures tiles for bounded before/after patches (64px tiles)', () => {
    const data = new Uint8Array(200 * 150);
    const keys = new Set(tilesForRect({ x: 60, y: 60, w: 10, h: 10 }).map((t) => `${t.tx},${t.ty}`));
    expect([...keys].sort()).toEqual(['0,0', '0,1', '1,0', '1,1']);
    const tiles = captureTiles(data, 200, 150, keys);
    expect(tiles.size).toBe(4);
    expect(tiles.get('1,1')!.length).toBe(TILE_SIZE * TILE_SIZE);
    const edge = tileBounds(3, 2, 200, 150);
    expect(edge).toEqual({ x: 192, y: 128, w: 8, h: 22 });
  });
});
