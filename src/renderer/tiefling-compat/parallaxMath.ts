// Adapted from Tiefling (https://github.com/combatwombat/tiefling, MIT,
// Copyright (c) 2024 Robert Gerlach), revision
// 90095524e6f7b7b806e67a7379054c66d1b64a44, site/public/js/tiefling/tiefling.js
// (TieflingView vertex shader + pointer easing). Modifications: pure testable
// math, explicit Camera Movement (Strafe <-> Rotate) blend, documented edge
// preservation, finite guards, exact JS mirror of the GLSL displacement.

export const CAMERA_MOVEMENT_MIN = 0;
export const CAMERA_MOVEMENT_MAX = 0.5;
export const CAMERA_MOVEMENT_DEFAULT = 0.25;
export const POINTER_EASING = 0.05;

export type ShaderMode = 'tiefling-compat' | 'enhanced';

export interface ParallaxMathSettings {
  /** Upstream "Camera Movement" / focus parameter, 0 (Strafe) .. 0.5 (Rotate). */
  cameraMovement: number;
  /** tiefling-compat = exact upstream shader; enhanced = FabPoser Strafe blend + edge controls. */
  shaderMode?: ShaderMode;
  /** Focus plane depth used by the shader, 0..1 (defaults to cameraMovement). */
  focusDepth: number;
  /** Mouse sensitivity. */
  sensitivity: number;
  sensitivityX: number;
  sensitivityY: number;
  offsetX: number;
  offsetY: number;
  /** 0 = no edge damping, 1 = strong damping toward the image border. */
  edgePreservation: number;
  meshDepth: number;
}

export function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function finite(v: number, fallback = 0): number {
  return Number.isFinite(v) ? v : fallback;
}

/** Map a pointer position inside a viewport rect to normalized coordinates [-1, 1]. */
export function normalizePointer(
  clientX: number,
  clientY: number,
  rect: { left: number; top: number; width: number; height: number },
): { x: number; y: number } {
  if (!(rect.width > 0) || !(rect.height > 0)) return { x: 0, y: 0 };
  const x = clamp(((clientX - rect.left) / rect.width) * 2 - 1, -1, 1);
  const y = clamp(((clientY - rect.top) / rect.height) * 2 - 1, -1, 1);
  return { x: finite(x), y: finite(y) };
}

/**
 * Compute the target shader `mouseDelta` uniform from the normalized pointer.
 * Mirrors upstream: focus-dependent sensitivity factor (0.3 + 0.7 * 2 * focus),
 * X/Y offsets, negated X, and mouseDelta.y = -targetY.
 */
export function parallaxTarget(nx: number, ny: number, p: ParallaxMathSettings): { x: number; y: number } {
  const focus = clamp(finite(p.cameraMovement, CAMERA_MOVEMENT_DEFAULT), CAMERA_MOVEMENT_MIN, CAMERA_MOVEMENT_MAX);
  const focusFactor = 0.3 + 0.7 * 2 * focus;
  const sx = finite(p.sensitivity) * finite(p.sensitivityX, 1);
  const sy = finite(p.sensitivity) * finite(p.sensitivityY, 1);
  const mx = -(finite(nx) + 2 * finite(p.offsetX));
  const my = finite(ny) + 2 * finite(p.offsetY);
  const tx = focusFactor * mx * sx;
  const ty = -focusFactor * my * sy;
  return { x: tx === 0 ? 0 : tx, y: ty === 0 ? 0 : ty };
}

/** One eased interpolation step toward the pointer target. Stable and drift-free. */
export function easePointer(
  current: { x: number; y: number },
  target: { x: number; y: number },
  easing = POINTER_EASING,
): { x: number; y: number } {
  const e = clamp(finite(easing, POINTER_EASING), 0, 1);
  return {
    x: current.x + (target.x - current.x) * e,
    y: current.y + (target.y - current.y) * e,
  };
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge0 === edge1) return x < edge0 ? 0 : 1;
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Edge-preservation factor in [0, 1]: 1 in the interior, damped near image borders. */
export function edgeFactor(u: number, v: number, edgePreservation: number, mode: ShaderMode = 'tiefling-compat'): number {
  if (mode === 'tiefling-compat') {
    // Upstream Tiefling: fixed 0.02 border band, no user edge control.
    const width = 0.02;
    const fu = smoothstep(0, width, u) * smoothstep(0, width, 1 - u);
    const fv = smoothstep(0, width, v) * smoothstep(0, width, 1 - v);
    return fu * fv;
  }
  const e = clamp(finite(edgePreservation), 0, 1);
  if (e <= 0) return 1;
  // Enhanced mode: edgePreservation widens the damped border band up to 25%.
  const width = 0.001 + 0.25 * e;
  const fu = smoothstep(0, width, u) * smoothstep(0, width, 1 - u);
  const fv = smoothstep(0, width, v) * smoothstep(0, width, 1 - v);
  return fu * fv;
}

/**
 * Exact JS mirror of the Tiefling Parallax vertex displacement (see shaders.ts).
 * Returns the XY offset added to the vertex position in mesh-local units.
 */
export function computeVertexDisplacement(
  depth: number,
  u: number,
  v: number,
  mouseDelta: { x: number; y: number },
  p: ParallaxMathSettings,
): { x: number; y: number } {
  const cameraMovement = clamp(finite(p.cameraMovement, CAMERA_MOVEMENT_DEFAULT), CAMERA_MOVEMENT_MIN, CAMERA_MOVEMENT_MAX);
  const focusDepth = clamp(finite(p.focusDepth, cameraMovement), 0, 1);
  const meshDepth = Number.isFinite(p.meshDepth) && p.meshDepth > 0 ? p.meshDepth : 1;
  const sensitivity = clamp(finite(p.sensitivity), 0, 10);
  const actualDepth = clamp(finite(depth), 0, 1) * meshDepth;
  const focus = focusDepth * meshDepth;
  const delta = actualDepth - focus;
  const balance = clamp(cameraMovement / CAMERA_MOVEMENT_MAX, 0, 1);
  const mdx = finite(mouseDelta.x);
  const mdy = finite(mouseDelta.y);

  // Rotate component: upstream formula (depth pivots around the focus plane).
  const rx = mdx * sensitivity * (1 - cameraMovement) * delta * -1;
  const ry = mdy * sensitivity * (1 - cameraMovement) * delta * 1;
  // Strafe component: horizontal depth-plane slide with a small vertical component.
  const sx = mdx * sensitivity * delta * 1.2;
  const sy = mdy * sensitivity * delta * 0.15;
  const mode: ShaderMode = p.shaderMode === 'enhanced' ? 'enhanced' : 'tiefling-compat';
  // tiefling-compat: exact upstream rotate-only formula. enhanced: Strafe <-> Rotate blend.
  const dx = mode === 'tiefling-compat' ? rx : sx + (rx - sx) * balance;
  const dy = mode === 'tiefling-compat' ? ry : sy + (ry - sy) * balance;
  const ef = edgeFactor(clamp(finite(u), 0, 1), clamp(finite(v), 0, 1), p.edgePreservation, mode);
  const outX = dx * ef;
  const outY = dy * ef;
  return { x: outX === 0 ? 0 : outX, y: outY === 0 ? 0 : outY };
}

/** Clamp a parallax settings object into valid finite ranges. */
export function sanitizeParallaxSettings(p: Partial<ParallaxMathSettings>): ParallaxMathSettings {
  const cameraMovement = clamp(finite(p.cameraMovement as number, CAMERA_MOVEMENT_DEFAULT), CAMERA_MOVEMENT_MIN, CAMERA_MOVEMENT_MAX);
  return {
    cameraMovement,
    focusDepth: clamp(finite(p.focusDepth as number, cameraMovement), 0, 1),
    sensitivity: clamp(finite(p.sensitivity as number, 1), 0, 5),
    sensitivityX: clamp(finite(p.sensitivityX as number, 1), -3, 3),
    sensitivityY: clamp(finite(p.sensitivityY as number, 1), -3, 3),
    offsetX: clamp(finite(p.offsetX as number, 0), -1, 1),
    offsetY: clamp(finite(p.offsetY as number, 0), -1, 1),
    edgePreservation: clamp(finite(p.edgePreservation as number, 0.6), 0, 1),
    meshDepth: clamp(finite(p.meshDepth as number, 1), 0.05, 4),
  };
}
