// Deterministic bounded 2.5D turntable poses and isolated capture using the
// existing depth-aware ViewportEngine. This is depth-based camera sampling, not
// true 3D geometry or back-view reconstruction.

import { DEFAULT_ORBIT, ORBIT_LIMITS, sanitizeOrbit, type OrbitSettings } from '../renderer/orbitCamera';
import { ViewportEngine } from '../renderer/ViewportEngine';
import { DEFAULT_PARALLAX, type SourceAsset } from '../state/project';
import type { RawDepth } from '../lib/depth';
import { decodePng } from '../lib/png';

export const TURNTABLE_VIEW_COUNTS = [8, 16, 24, 36] as const;
export type TurntableViewCount = (typeof TURNTABLE_VIEW_COUNTS)[number];
export const TURNTABLE_TRUTH_LABEL = 'Bounded 2.5D depth-rendered camera arc; not true 3D geometry.';
export const TURNTABLE_MAX_VIEWPORT = 1024;
export const TURNTABLE_MIN_VIEWPORT = 64;

export interface TurntableOptions {
  /** Yaw span around front; default recommended ±35°, capped by renderer hard ±75°. */
  spanDeg?: number;
  pitchDeg?: number;
  rollDeg?: number;
  fovDeg?: number;
  zoom?: number;
  gapOverlay?: boolean;
}

export interface TurntablePose {
  index: number;
  yawDeg: number;
  pitchDeg: number;
  rollDeg: number;
  fovDeg: number;
  zoom: number;
  orbit: OrbitSettings;
}

export interface TurntablePlan {
  count: TurntableViewCount;
  spanDeg: number;
  mode: 'bounded-2.5d-arc';
  truthLabel: string;
  poses: TurntablePose[];
}

function finiteOrThrow(value: number, label: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
    throw new Error(`${label} is outside bounds [${min}, ${max}].`);
  }
  return value;
}

function round6(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function makePose(index: number, yawDeg: number, options: TurntableOptions): TurntablePose {
  const orbit = sanitizeOrbit({
    ...DEFAULT_ORBIT,
    yawDeg,
    pitchDeg: options.pitchDeg ?? 0,
    rollDeg: options.rollDeg ?? 0,
    fovDeg: options.fovDeg ?? DEFAULT_ORBIT.fovDeg,
    zoom: options.zoom ?? 1,
    gapOverlay: options.gapOverlay ?? false,
  });
  return {
    index,
    yawDeg: round6(orbit.yawDeg),
    pitchDeg: round6(orbit.pitchDeg),
    rollDeg: round6(orbit.rollDeg),
    fovDeg: round6(orbit.fovDeg),
    zoom: round6(orbit.zoom),
    orbit,
  };
}

export function frontTurntablePose(): TurntablePose {
  return makePose(0, 0, { gapOverlay: false });
}

/**
 * Plan evenly spaced bounded yaw samples from -spanDeg..+spanDeg inclusive.
 * Count must be one of the validated 8/16/24/36 presets.
 */
export function turntablePoses(count: TurntableViewCount, options: TurntableOptions = {}): TurntablePlan {
  if (!(TURNTABLE_VIEW_COUNTS as readonly number[]).includes(count)) {
    throw new Error(`Turntable count must be one of ${TURNTABLE_VIEW_COUNTS.join(', ')}.`);
  }
  const spanDeg = finiteOrThrow(options.spanDeg ?? ORBIT_LIMITS.recommendedYawDeg, 'Turntable yaw span', 1, ORBIT_LIMITS.hardYawDeg);
  finiteOrThrow(options.pitchDeg ?? 0, 'Turntable pitch', -ORBIT_LIMITS.hardPitchDeg, ORBIT_LIMITS.hardPitchDeg);
  finiteOrThrow(options.rollDeg ?? 0, 'Turntable roll', -ORBIT_LIMITS.hardRollDeg, ORBIT_LIMITS.hardRollDeg);
  finiteOrThrow(options.fovDeg ?? DEFAULT_ORBIT.fovDeg, 'Turntable FOV', ORBIT_LIMITS.minFovDeg, ORBIT_LIMITS.maxFovDeg);
  finiteOrThrow(options.zoom ?? 1, 'Turntable zoom', ORBIT_LIMITS.minZoom, ORBIT_LIMITS.maxZoom);
  const poses: TurntablePose[] = [];
  const step = (2 * spanDeg) / (count - 1);
  for (let i = 0; i < count; i++) {
    poses.push(makePose(i, -spanDeg + i * step, options));
  }
  return { count, spanDeg: round6(spanDeg), mode: 'bounded-2.5d-arc', truthLabel: TURNTABLE_TRUTH_LABEL, poses };
}

export interface TurntableCaptureInput {
  source: SourceAsset;
  depth: Pick<RawDepth, 'width' | 'height' | 'data'> | null;
  count: TurntableViewCount;
  viewportSize?: number;
  meshResolution?: number;
  options?: TurntableOptions;
  /** Optional cancellation signal so a newer workspace action can stop a stale capture. */
  signal?: AbortSignal;
  /** Bound on waiting for each rendered frame (default 1500 ms). */
  frameTimeoutMs?: number;
}

export interface TurntableCaptureView {
  pose: TurntablePose;
  blob: Blob;
  truthLabel: string;
}

export interface TurntableFrontCapture {
  blob: Blob;
  exactPixelMatch: boolean;
  width: number;
  height: number;
  mismatchPixels: number;
  note: string;
}

export interface TurntableCaptureResult {
  plan: TurntablePlan;
  views: TurntableCaptureView[];
  front: TurntableFrontCapture;
  truthLabel: string;
  sourceSha256: string;
  depthUsed: boolean;
}

/** Wait for two animation frames (or a timer tick) with timeout and abort support. */
export function waitForRenderedFrame(timeoutMs = 1500, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(new Error('Turntable capture cancelled.'));
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) return Promise.reject(new Error('Rendered-frame timeout must be positive.'));
  return new Promise((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    };
    const finish = (err?: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (err) reject(err);
      else resolve();
    };
    const onAbort = () => finish(new Error('Turntable capture cancelled.'));
    const timer = setTimeout(() => finish(new Error('Turntable renderer timed out waiting for a rendered frame.')), timeoutMs);
    signal?.addEventListener('abort', onAbort, { once: true });
    if (typeof requestAnimationFrame !== 'function') {
      setTimeout(() => finish(), 0);
      return;
    }
    requestAnimationFrame(() => {
      if (settled) return;
      requestAnimationFrame(() => finish());
    });
  });
}

async function compareFrontPng(blob: Blob, source: SourceAsset): Promise<{ exactPixelMatch: boolean; mismatchPixels: number }> {
  try {
    const decoded = await decodePng(new Uint8Array(await blob.arrayBuffer()));
    if (decoded.width !== source.width || decoded.height !== source.height) {
      return { exactPixelMatch: false, mismatchPixels: source.width * source.height };
    }
    let mismatches = 0;
    const a = decoded.rgba;
    const b = source.rgba;
    if (a.length !== b.length) return { exactPixelMatch: false, mismatchPixels: source.width * source.height };
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== b[i]) mismatches++;
    }
    return { exactPixelMatch: mismatches === 0, mismatchPixels: mismatches };
  } catch {
    return { exactPixelMatch: false, mismatchPixels: source.width * source.height };
  }
}

/**
 * Capture the requested arc views plus an exact-front comparison using an
 * isolated offscreen WebGL renderer. All GPU resources/container nodes are
 * released in finally; source/depth assets are never mutated.
 */
export async function captureTurntablePreviews(input: TurntableCaptureInput): Promise<TurntableCaptureResult> {
  if (!input.source || !(input.source.bytes instanceof Uint8Array)) throw new Error('Turntable capture requires an imported source image.');
  if (!input.depth) {
    throw new Error(
      'Turntable arc capture requires a depth map. Import a depth map or open a project with depth; no 3D views are invented.',
    );
  }
  const viewportSize = input.viewportSize ?? 256;
  if (!Number.isInteger(viewportSize) || viewportSize < TURNTABLE_MIN_VIEWPORT || viewportSize > TURNTABLE_MAX_VIEWPORT) {
    throw new Error(`Turntable viewport size must be an integer in [${TURNTABLE_MIN_VIEWPORT}, ${TURNTABLE_MAX_VIEWPORT}].`);
  }
  const meshResolution = input.meshResolution ?? 512;
  if (!Number.isInteger(meshResolution) || meshResolution < 64 || meshResolution > 2048) {
    throw new Error('Turntable mesh resolution is outside bounds [64, 2048].');
  }
  const plan = turntablePoses(input.count, input.options);
  if (input.frameTimeoutMs !== undefined && (!Number.isFinite(input.frameTimeoutMs) || input.frameTimeoutMs <= 0)) {
    throw new Error('Turntable frame timeout must be a positive number of milliseconds.');
  }
  const frameTimeoutMs = input.frameTimeoutMs ?? 1500;
  if (typeof document === 'undefined') throw new Error('Turntable capture requires a browser DOM.');
  if (input.signal?.aborted) throw new Error('Turntable capture cancelled.');
  const container = document.createElement('div');
  container.dataset.testid = 'turntable-offscreen-engine';
  Object.assign(container.style, {
    position: 'fixed',
    left: '-10000px',
    top: '0',
    width: `${viewportSize}px`,
    height: `${viewportSize}px`,
    overflow: 'hidden',
    pointerEvents: 'none',
    opacity: '0',
  });
  document.body.appendChild(container);
  let engine: ViewportEngine | null = null;
  try {
    engine = new ViewportEngine(container);
    engine.setSource(input.source, input.source.sha256);
    const depth: RawDepth = { width: input.depth.width, height: input.depth.height, data: input.depth.data };
    const meshKey = `turntable:${input.source.sha256}:${input.depth.width}x${input.depth.height}:${input.depth.data.length}:${meshResolution}`;
    engine.setDepth(depth, meshKey, meshResolution, false);
    const baseFrame = {
      mode: 'orbit' as const,
      exactFront: false,
      parallax: { ...DEFAULT_PARALLAX },
      idleMotion: false,
      renderQuality: 'medium' as const,
      expansionRadius: 0,
      meshKey,
    };
    const views: TurntableCaptureView[] = [];
    for (const pose of plan.poses) {
      if (input.signal?.aborted) throw new Error('Turntable capture cancelled.');
      engine.update({ ...baseFrame, orbit: pose.orbit });
      await waitForRenderedFrame(frameTimeoutMs, input.signal);
      const snapshot = engine.captureViewSnapshot();
      if (!snapshot) throw new Error('Turntable renderer could not capture a camera snapshot.');
      const blob = await engine.exportSnapshot(snapshot, {
        width: viewportSize,
        height: viewportSize,
        format: 'png',
        background: { type: 'transparent' },
      });
      if (input.signal?.aborted) throw new Error('Turntable capture cancelled.');
      views.push({ pose, blob, truthLabel: TURNTABLE_TRUTH_LABEL });
    }
    // Exact front comparison at source resolution, using the same renderer.
    if (input.signal?.aborted) throw new Error('Turntable capture cancelled.');
    engine.update({
      ...baseFrame,
      exactFront: true,
      orbit: frontTurntablePose().orbit,
    });
    await waitForRenderedFrame(frameTimeoutMs, input.signal);
    const frontSnapshot = engine.captureViewSnapshot();
    if (!frontSnapshot) throw new Error('Turntable renderer could not capture the exact front snapshot.');
    const frontBlob = await engine.exportSnapshot(frontSnapshot, {
      width: input.source.width,
      height: input.source.height,
      format: 'png',
      background: { type: 'transparent' },
    });
    const comparison = await compareFrontPng(frontBlob, input.source);
    return {
      plan,
      views,
      front: {
        blob: frontBlob,
        ...comparison,
        width: input.source.width,
        height: input.source.height,
        note: comparison.exactPixelMatch
          ? 'Exact front capture matched every decoded source RGBA byte.'
          : 'Exact front capture differed from source bytes; inspect before exporting.',
      },
      truthLabel: TURNTABLE_TRUTH_LABEL,
      sourceSha256: input.source.sha256,
      depthUsed: true,
    };
  } finally {
    engine?.dispose();
    container.remove();
  }
}
