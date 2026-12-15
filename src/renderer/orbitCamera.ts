// Pure bounded 2.5D camera-orbit math for the Orbitable 2.5D renderer.
// Real perspective camera moving around an explicit pivot; independent of
// AI inference and sharing the same source/depth assets as Tiefling Parallax.

export interface OrbitSettings {
  yawDeg: number;
  pitchDeg: number;
  rollDeg: number;
  fovDeg: number;
  /** Zoom factor: 1 = fit, larger = closer. */
  zoom: number;
  /** Screen-space pan offsets in world units (applied to the pivot). */
  panX: number;
  panY: number;
  targetX: number;
  targetY: number;
  targetZ: number;
  /** Degrees of orbit per CSS pixel of drag. */
  sensitivity: number;
  gapOverlay: boolean;
}

export interface OrbitLimits {
  recommendedYawDeg: number;
  recommendedPitchDeg: number;
  recommendedRollDeg: number;
  hardYawDeg: number;
  hardPitchDeg: number;
  hardRollDeg: number;
  minFovDeg: number;
  maxFovDeg: number;
  minZoom: number;
  maxZoom: number;
}

export const ORBIT_LIMITS: OrbitLimits = {
  recommendedYawDeg: 35,
  recommendedPitchDeg: 25,
  recommendedRollDeg: 10,
  hardYawDeg: 75,
  hardPitchDeg: 60,
  hardRollDeg: 25,
  minFovDeg: 20,
  maxFovDeg: 70,
  minZoom: 0.5,
  maxZoom: 3,
};

export const DEFAULT_ORBIT: OrbitSettings = {
  yawDeg: 0,
  pitchDeg: 0,
  rollDeg: 0,
  fovDeg: 38,
  zoom: 1,
  panX: 0,
  panY: 0,
  targetX: 0,
  targetY: 0,
  targetZ: 0,
  sensitivity: 0.25,
  gapOverlay: true,
};

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function finite(v: number, fallback = 0): number {
  return Number.isFinite(v) ? v : fallback;
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

export function sanitizeOrbit(o: Partial<OrbitSettings>): OrbitSettings {
  return {
    yawDeg: clamp(finite(o.yawDeg as number, 0), -ORBIT_LIMITS.hardYawDeg, ORBIT_LIMITS.hardYawDeg),
    pitchDeg: clamp(finite(o.pitchDeg as number, 0), -ORBIT_LIMITS.hardPitchDeg, ORBIT_LIMITS.hardPitchDeg),
    rollDeg: clamp(finite(o.rollDeg as number, 0), -ORBIT_LIMITS.hardRollDeg, ORBIT_LIMITS.hardRollDeg),
    fovDeg: clamp(finite(o.fovDeg as number, 38), ORBIT_LIMITS.minFovDeg, ORBIT_LIMITS.maxFovDeg),
    zoom: clamp(finite(o.zoom as number, 1), ORBIT_LIMITS.minZoom, ORBIT_LIMITS.maxZoom),
    panX: clamp(finite(o.panX as number, 0), -2, 2),
    panY: clamp(finite(o.panY as number, 0), -2, 2),
    targetX: clamp(finite(o.targetX as number, 0), -2, 2),
    targetY: clamp(finite(o.targetY as number, 0), -2, 2),
    targetZ: clamp(finite(o.targetZ as number, 0), -2, 2),
    sensitivity: clamp(finite(o.sensitivity as number, 0.25), 0.05, 1.5),
    gapOverlay: o.gapOverlay !== false,
  };
}

export interface OrbitWarning {
  field: 'yaw' | 'pitch' | 'roll';
  message: string;
}

/** Warnings when the camera is beyond the conservative recommended range. */
export function orbitWarnings(o: OrbitSettings): OrbitWarning[] {
  const warnings: OrbitWarning[] = [];
  if (Math.abs(o.yawDeg) > ORBIT_LIMITS.recommendedYawDeg) {
    warnings.push({
      field: 'yaw',
      message: `Yaw ${round3(o.yawDeg)}° exceeds the recommended ±${ORBIT_LIMITS.recommendedYawDeg}° range; stretched edges dominate.`,
    });
  }
  if (Math.abs(o.pitchDeg) > ORBIT_LIMITS.recommendedPitchDeg) {
    warnings.push({
      field: 'pitch',
      message: `Pitch ${round3(o.pitchDeg)}° exceeds the recommended ±${ORBIT_LIMITS.recommendedPitchDeg}° range; stretched edges dominate.`,
    });
  }
  if (Math.abs(o.rollDeg) > ORBIT_LIMITS.recommendedRollDeg) {
    warnings.push({
      field: 'roll',
      message: `Roll ${round3(o.rollDeg)}° exceeds the recommended ±${ORBIT_LIMITS.recommendedRollDeg}° range.`,
    });
  }
  return warnings;
}

export function isWithinRecommendedRange(o: OrbitSettings): boolean {
  return orbitWarnings(o).length === 0;
}

/** True when the camera is at the exact neutral front view. */
export function isFrontView(o: OrbitSettings): boolean {
  return (
    Math.abs(o.yawDeg) < 1e-6 &&
    Math.abs(o.pitchDeg) < 1e-6 &&
    Math.abs(o.rollDeg) < 1e-6 &&
    Math.abs(o.panX) < 1e-9 &&
    Math.abs(o.panY) < 1e-9 &&
    Math.abs(o.zoom - 1) < 1e-6 &&
    Math.abs(o.fovDeg - DEFAULT_ORBIT.fovDeg) < 1e-6
  );
}

/** Left-drag orbit: dx/dy in CSS pixels, sensitivity in degrees per pixel. */
export function orbitByDrag(o: OrbitSettings, dxPx: number, dyPx: number, sensitivity = 0.25): OrbitSettings {
  const s = clamp(finite(sensitivity, 0.25), 0.01, 2);
  return sanitizeOrbit({
    ...o,
    yawDeg: clamp(o.yawDeg + finite(dxPx) * s, -ORBIT_LIMITS.hardYawDeg, ORBIT_LIMITS.hardYawDeg),
    pitchDeg: clamp(o.pitchDeg + finite(dyPx) * s, -ORBIT_LIMITS.hardPitchDeg, ORBIT_LIMITS.hardPitchDeg),
  });
}

/** Right/middle-drag pan: shifts the pivot in screen-relative world units. */
export function panByDrag(o: OrbitSettings, dxPx: number, dyPx: number, viewportHeight: number, fitDistance: number): OrbitSettings {
  const h = Math.max(1, finite(viewportHeight, 1));
  const worldPerPx = (2 * Math.tan((o.fovDeg * Math.PI) / 360) * fitDistance) / h;
  return sanitizeOrbit({
    ...o,
    targetX: clamp(o.targetX - finite(dxPx) * worldPerPx, -2, 2),
    targetY: clamp(o.targetY + finite(dyPx) * worldPerPx, -2, 2),
  });
}

export function zoomByWheel(o: OrbitSettings, deltaY: number): OrbitSettings {
  const factor = Math.exp(-finite(deltaY) * 0.0015);
  return sanitizeOrbit({ ...o, zoom: clamp(o.zoom * factor, ORBIT_LIMITS.minZoom, ORBIT_LIMITS.maxZoom) });
}

export type OrbitPreset = 'front' | 'three-quarter' | 'left' | 'right' | 'reset';

export function applyOrbitPreset(o: OrbitSettings, preset: OrbitPreset): OrbitSettings {
  switch (preset) {
    case 'front':
    case 'reset':
      return { ...DEFAULT_ORBIT, gapOverlay: o.gapOverlay };
    case 'three-quarter':
      return sanitizeOrbit({ ...o, yawDeg: 24, pitchDeg: 8, rollDeg: 0, zoom: 1, targetX: 0, targetY: 0, targetZ: 0 });
    case 'left':
      return sanitizeOrbit({ ...o, yawDeg: -24, pitchDeg: 0, rollDeg: 0, zoom: 1, targetX: 0, targetY: 0, targetZ: 0 });
    case 'right':
      return sanitizeOrbit({ ...o, yawDeg: 24, pitchDeg: 0, rollDeg: 0, zoom: 1, targetX: 0, targetY: 0, targetZ: 0 });
  }
}

export interface CameraPose {
  position: [number, number, number];
  target: [number, number, number];
  up: [number, number, number];
  fovDeg: number;
  /** Whether the camera transform differs from the neutral front view. */
  moved: boolean;
}

/**
 * Base distance at which a plane of width `imageAspect` (height 1) fits fully
 * inside the viewport for the given FOV and viewport aspect.
 */
export function fitDistance(fovDeg: number, viewportAspect: number, imageAspect: number): number {
  const tanHalf = Math.tan((clamp(fovDeg, 5, 120) * Math.PI) / 360);
  const byHeight = 0.5 / tanHalf;
  const byWidth = imageAspect / (2 * tanHalf * Math.max(1e-4, viewportAspect));
  return Math.max(byHeight, byWidth) * 1.06;
}

/**
 * Deterministic camera pose around the pivot. Yaw rotates around world Y,
 * pitch around the local X axis, roll around the view direction.
 */
export function computeCameraPose(o: OrbitSettings, viewportAspect: number, imageAspect: number): CameraPose {
  const yaw = (o.yawDeg * Math.PI) / 180;
  const pitch = (o.pitchDeg * Math.PI) / 180;
  const roll = (o.rollDeg * Math.PI) / 180;
  const base = fitDistance(o.fovDeg, viewportAspect, imageAspect);
  const distance = base / clamp(o.zoom, ORBIT_LIMITS.minZoom, ORBIT_LIMITS.maxZoom);
  const tx = o.targetX;
  const ty = o.targetY;
  const tz = o.targetZ;
  const cp = Math.cos(pitch);
  const position: [number, number, number] = [
    tx + distance * cp * Math.sin(yaw),
    ty + distance * Math.sin(pitch),
    tz + distance * cp * Math.cos(yaw),
  ];
  // Forward points from camera to target; right = normalize(cross(forward, worldUp)).
  const fx = tx - position[0];
  const fy = ty - position[1];
  const fz = tz - position[2];
  const fl = Math.hypot(fx, fy, fz) || 1;
  const f = [fx / fl, fy / fl, fz / fl];
  // World up (0,1,0); at extreme pitch keep a stable basis by deriving right from yaw.
  const right = [Math.cos(yaw), 0, -Math.sin(yaw)];
  // orthonormalize right against forward (pitch keeps them perpendicular for this rig)
  const rd = right[0] * f[0] + right[1] * f[1] + right[2] * f[2];
  const r = [right[0] - f[0] * rd, right[1] - f[1] * rd, right[2] - f[2] * rd];
  const rl = Math.hypot(r[0], r[1], r[2]) || 1;
  r[0] /= rl;
  r[1] /= rl;
  r[2] /= rl;
  const up0 = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]];
  const cr = Math.cos(roll);
  const sr = Math.sin(roll);
  const up: [number, number, number] = [up0[0] * cr + r[0] * sr, up0[1] * cr + r[1] * sr, up0[2] * cr + r[2] * sr];
  return {
    position,
    target: [tx, ty, tz],
    up,
    fovDeg: o.fovDeg,
    moved: !isFrontView(o),
  };
}
