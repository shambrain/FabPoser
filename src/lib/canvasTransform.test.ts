import { describe, expect, it } from 'vitest';
import { computeImageView, pointerToImage, zoomAtPoint, rectToInts } from './canvasTransform';

describe('canonical canvas/image transform', () => {
  it('maps pointer coordinates to source pixels independent of viewport aspect and zoom/pan', () => {
    // 1000x500 viewport, 512x512 image, zoom 1 fit => scale 500/512, centered horizontally.
    const view = computeImageView(1000, 500, 512, 512, 1, 0, 0);
    expect(view.scale).toBeCloseTo(500 / 512, 6);
    expect(view.offsetX).toBeCloseTo(250, 6);
    expect(view.offsetY).toBeCloseTo(0, 6);
    const center = pointerToImage(500, 250, 1000, 500, 512, 512, 1, 0, 0);
    expect(center.x).toBeCloseTo(256, 4);
    expect(center.y).toBeCloseTo(256, 4);
    expect(center.inside).toBe(true);
    const outside = pointerToImage(10, 10, 1000, 500, 512, 512, 1, 0, 0);
    expect(outside.inside).toBe(false);
  });

  it('is consistent across zoom and pan (same source point stays under cursor)', () => {
    const base = pointerToImage(300, 220, 800, 600, 1024, 768, 1, 0, 0);
    for (const zoom of [0.5, 2, 6]) {
      for (const pan of [
        { panX: 0, panY: 0 },
        { panX: 80, panY: -35 },
      ]) {
        const view = computeImageView(800, 600, 1024, 768, zoom, pan.panX, pan.panY);
        const sx = view.offsetX + base.x * view.scale;
        const sy = view.offsetY + base.y * view.scale;
        const back = pointerToImage(sx, sy, 800, 600, 1024, 768, zoom, pan.panX, pan.panY);
        expect(back.x).toBeCloseTo(base.x, 6);
        expect(back.y).toBeCloseTo(base.y, 6);
      }
    }
  });

  it('zoomAtPoint keeps the source point under the cursor stationary', () => {
    const before = pointerToImage(410, 260, 900, 600, 1200, 900, 1, 0, 0);
    const next = zoomAtPoint(410, 260, 900, 600, 1200, 900, { zoom: 1, panX: 0, panY: 0 }, 2.5);
    expect(next.zoom).toBe(2.5);
    const after = pointerToImage(410, 260, 900, 600, 1200, 900, next.zoom, next.panX, next.panY);
    expect(after.x).toBeCloseTo(before.x, 5);
    expect(after.y).toBeCloseTo(before.y, 5);
  });

  it('handles degenerate viewport/image sizes and clamps zoom', () => {
    const v = computeImageView(0, 0, 0, 0, 9999, NaN, NaN);
    expect(Number.isFinite(v.scale)).toBe(true);
    expect(v.scale).toBeGreaterThan(0);
    const z = zoomAtPoint(0, 0, 100, 100, 10, 10, { zoom: 1, panX: 0, panY: 0 }, 1e9);
    expect(z.zoom).toBe(32);
    expect(rectToInts(1.2, 2.8, 10.1, 4.7)).toEqual({ x: 1, y: 2, w: 11, h: 5 });
  });
});
