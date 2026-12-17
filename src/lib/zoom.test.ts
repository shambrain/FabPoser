import { describe, expect, it } from 'vitest';
import { clampZoom, normalizeWheelDelta, wheelZoomFactor, zoomAtPointFromWheel } from './zoom';
import { DEFAULT_PARALLAX, sanitizeParallax } from '../state/project';

describe('wheel zoom math', () => {
  it('zooms in on negative deltaY and out on positive deltaY', () => {
    expect(wheelZoomFactor(-120)).toBeGreaterThan(1);
    expect(wheelZoomFactor(120)).toBeLessThan(1);
    expect(wheelZoomFactor(0)).toBe(1);
    expect(wheelZoomFactor(-120) * wheelZoomFactor(120)).toBeCloseTo(1, 8);
  });

  it('normalizes line/page delta modes and clamps extreme wheel values', () => {
    expect(normalizeWheelDelta(3, 1)).toBe(48);
    expect(normalizeWheelDelta(1, 2, 600)).toBe(600);
    expect(normalizeWheelDelta(1, 2, 900)).toBe(720);
    expect(normalizeWheelDelta(100000, 0)).toBe(720);
    expect(normalizeWheelDelta(-100000, 0)).toBe(-720);
    expect(normalizeWheelDelta(NaN, 0)).toBe(0);
    // A trackpad pinch emits many small deltas: cumulative zoom is smooth, not jumpy.
    let z = 1;
    for (let i = 0; i < 20; i++) z *= wheelZoomFactor(-9);
    expect(z).toBeGreaterThan(1.2);
    expect(z).toBeLessThan(1.45);
  });

  it('clamps zoom bounds and ignores non-finite values', () => {
    expect(clampZoom(100, 0.25, 8)).toBe(8);
    expect(clampZoom(0.01, 0.25, 8)).toBe(0.25);
    expect(clampZoom(NaN, 0.25, 8, 1)).toBe(1);
    expect(zoomAtPointFromWheel(-120, 0, 800, 1, 0.25, 8)).toBeGreaterThan(1);
    expect(zoomAtPointFromWheel(-120, 0, 800, 7.99, 0.25, 8)).toBe(8);
    expect(zoomAtPointFromWheel(120, 0, 800, 0.251, 0.25, 8)).toBe(0.25);
  });

  it('sanitizes persisted camera view zoom with backward-compatible default 1', () => {
    expect(DEFAULT_PARALLAX.viewZoom).toBe(1);
    expect(sanitizeParallax({}).viewZoom).toBe(1);
    expect(sanitizeParallax({ viewZoom: 2.5 }).viewZoom).toBe(2.5);
    expect(sanitizeParallax({ viewZoom: 100 }).viewZoom).toBe(8);
    expect(sanitizeParallax({ viewZoom: 0.001 }).viewZoom).toBe(0.25);
    expect(sanitizeParallax({ viewZoom: 'nope' }).viewZoom).toBe(1);
  });
});
