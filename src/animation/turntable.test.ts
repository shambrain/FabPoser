import { describe, expect, it, vi } from 'vitest';
import { ORBIT_LIMITS, isFrontView } from '../renderer/orbitCamera';
import {
  TURNTABLE_TRUTH_LABEL,
  TURNTABLE_VIEW_COUNTS,
  frontTurntablePose,
  turntablePoses,
  waitForRenderedFrame,
  type TurntableViewCount,
} from './turntable';

describe('deterministic bounded 2.5D turntable poses', () => {
  it('exposes the required 8/16/24/36 view counts and labels the arc honestly', () => {
    expect(TURNTABLE_VIEW_COUNTS).toEqual([8, 16, 24, 36]);
    expect(TURNTABLE_TRUTH_LABEL).toMatch(/bounded 2\.5D/i);
    expect(TURNTABLE_TRUTH_LABEL).toMatch(/not true 3D|not a true 3D/i);
  });

  it('generates deterministic, evenly spaced, unique poses for every required view count', () => {
    for (const count of TURNAROUND_COUNTS) {
      const first = turntablePoses(count);
      const second = turntablePoses(count);
      expect(first).toEqual(second);
      expect(first.count).toBe(count);
      expect(first.mode).toBe('bounded-2.5d-arc');
      expect(first.truthLabel).toBe(TURNTABLE_TRUTH_LABEL);
      expect(first.poses.length).toBe(count);
      const yaws = first.poses.map((p) => p.yawDeg);
      expect(new Set(yaws).size).toBe(count);
      expect(yaws[0]).toBeCloseTo(-first.spanDeg, 9);
      expect(yaws[yaws.length - 1]).toBeCloseTo(first.spanDeg, 9);
      const step = (2 * first.spanDeg) / (count - 1);
      for (let i = 0; i < count; i++) {
        expect(first.poses[i].index).toBe(i);
        expect(first.poses[i].yawDeg).toBeCloseTo(-first.spanDeg + i * step, 6);
        expect(first.poses[i].pitchDeg).toBe(0);
        expect(first.poses[i].rollDeg).toBe(0);
        expect(first.poses[i].fovDeg).toBeCloseTo(38, 9);
        expect(first.poses[i].zoom).toBe(1);
        expect(first.poses[i].orbit.yawDeg).toBeCloseTo(first.poses[i].yawDeg, 6);
        expect(Math.abs(first.poses[i].yawDeg)).toBeLessThanOrEqual(ORBIT_LIMITS.hardYawDeg);
        expect(Math.abs(first.poses[i].pitchDeg)).toBeLessThanOrEqual(ORBIT_LIMITS.hardPitchDeg);
        expect(Number.isFinite(first.poses[i].orbit.yawDeg)).toBe(true);
      }
    }
  });

  it('keeps the exact front view as a separate pose and allows explicit bounded arc options', () => {
    const front = frontTurntablePose();
    expect(front.index).toBe(0);
    expect(front.yawDeg).toBe(0);
    expect(front.pitchDeg).toBe(0);
    expect(front.rollDeg).toBe(0);
    expect(isFrontView(front.orbit)).toBe(true);
    expect(isFrontView(turntablePoses(8).poses[0].orbit)).toBe(false);

    const wide = turntablePoses(16, { spanDeg: 60, pitchDeg: 8, fovDeg: 42, zoom: 1.2 });
    expect(wide.spanDeg).toBe(60);
    expect(wide.poses[0].yawDeg).toBeCloseTo(-60, 9);
    expect(wide.poses[wide.poses.length - 1].yawDeg).toBeCloseTo(60, 9);
    expect(wide.poses[0].pitchDeg).toBe(8);
    expect(wide.poses[0].fovDeg).toBe(42);
    expect(wide.poses[0].zoom).toBe(1.2);
    expect(wide.poses.every((p) => Math.abs(p.yawDeg) <= ORBIT_LIMITS.hardYawDeg)).toBe(true);
  });

  it('rejects unsupported counts and out-of-bounds arc options', () => {
    expect(() => turntablePoses(12 as TurntableViewCount)).toThrow(/8|16|24|36|count/i);
    expect(() => turntablePoses(8, { spanDeg: 0 })).toThrow(/span|yaw|bounds/i);
    expect(() => turntablePoses(8, { spanDeg: ORBIT_LIMITS.hardYawDeg + 1 })).toThrow(/span|yaw|bounds/i);
    expect(() => turntablePoses(8, { pitchDeg: ORBIT_LIMITS.hardPitchDeg + 1 })).toThrow(/pitch|bounds/i);
    expect(() => turntablePoses(8, { fovDeg: 5 })).toThrow(/fov|bounds/i);
    expect(() => turntablePoses(8, { zoom: 0 })).toThrow(/zoom|bounds/i);
  });

  it('bounds frame waits with timeout and abort so hidden-page capture cannot hang', async () => {
    vi.useFakeTimers();
    const originalRaf = globalThis.requestAnimationFrame;
    try {
      globalThis.requestAnimationFrame = (() => 1) as typeof requestAnimationFrame;
      const stalled = waitForRenderedFrame(100);
      const stalledAssertion = expect(stalled).rejects.toThrow(/timed out/i);
      await vi.advanceTimersByTimeAsync(150);
      await stalledAssertion;

      const controller = new AbortController();
      const aborted = waitForRenderedFrame(5000, controller.signal);
      const abortAssertion = expect(aborted).rejects.toThrow(/cancelled/i);
      controller.abort();
      await abortAssertion;
      await expect(waitForRenderedFrame(100, controller.signal)).rejects.toThrow(/cancelled/i);
    } finally {
      globalThis.requestAnimationFrame = originalRaf;
      vi.useRealTimers();
    }
  });
});

const TURNAROUND_COUNTS: TurntableViewCount[] = [8, 16, 24, 36];
