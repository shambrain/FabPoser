import { describe, expect, it } from 'vitest';
import { buildDepthMesh, computeGridSize, MAX_MESH_VERTICES, RENDER_QUALITY_RESOLUTION } from './depthMesh';
import {
  CAMERA_MOVEMENT_DEFAULT,
  computeVertexDisplacement,
  easePointer,
  edgeFactor,
  normalizePointer,
  parallaxTarget,
  POINTER_EASING,
  sanitizeParallaxSettings,
  type ParallaxMathSettings,
} from './tiefling-compat/parallaxMath';
import {
  DEFAULT_ORBIT,
  ORBIT_LIMITS,
  applyOrbitPreset,
  computeCameraPose,
  fitDistance,
  isFrontView,
  orbitByDrag,
  orbitWarnings,
  panByDrag,
  sanitizeOrbit,
  zoomByWheel,
} from './orbitCamera';

const baseParallax: ParallaxMathSettings = {
  cameraMovement: 0.25,
  focusDepth: 0.25,
  sensitivity: 1,
  sensitivityX: 1,
  sensitivityY: 1,
  offsetX: 0,
  offsetY: 0,
  edgePreservation: 0.6,
  meshDepth: 1,
  shaderMode: 'enhanced',
};

function rampDepth(w: number, h: number, fn: (x: number, y: number) => number) {
  const data = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data[y * w + x] = fn(x, y);
  return data;
}

describe('dense depth mesh', () => {
  it('builds a bounded dense grid with typed arrays, UVs, depths and indices', () => {
    const depth = rampDepth(8, 4, (x) => x * 30);
    const mesh = buildDepthMesh({ depth, depthWidth: 8, depthHeight: 4, meshResolution: 8 });
    expect(mesh.gridWidth).toBe(8);
    expect(mesh.gridHeight).toBe(4);
    expect(mesh.vertexCount).toBe(32);
    expect(mesh.triangleCount).toBe(7 * 3 * 2);
    expect(mesh.positions.length).toBe(32 * 3);
    expect(mesh.uvs.length).toBe(32 * 2);
    expect(mesh.depths.length).toBe(32);
    expect(mesh.indices.length).toBe(mesh.triangleCount * 3);
    expect(mesh.aspect).toBe(2);
    // Every index is in bounds.
    for (const i of mesh.indices) expect(i).toBeLessThan(mesh.vertexCount);
    // UV orientation: row 0 is top (v=1, y=+0.5/foreshortening), col 0 is left (u=0, x negative).
    const topLeft = 0;
    expect(mesh.uvs[topLeft * 2]).toBe(0);
    expect(mesh.uvs[topLeft * 2 + 1]).toBe(1);
    expect(mesh.uvs[(mesh.vertexCount - 1) * 2]).toBe(1);
    expect(mesh.uvs[(mesh.vertexCount - 1) * 2 + 1]).toBe(0);
    expect(mesh.depths[topLeft]).toBe(0);
    expect(mesh.depths[7]).toBeCloseTo(210 / 255, 6);
    expect(mesh.positions[topLeft * 3]).toBeLessThan(0);
    expect(mesh.positions[topLeft * 3 + 1]).toBeGreaterThan(0);
    // Near depth maps to positive z and slightly larger XY foreshortening.
    const nearScale = (4 - 210 / 255) / 4;
    expect(mesh.positions[7 * 3]).toBeCloseTo((1 - 0.5) * 2 * nearScale, 5);
    expect(mesh.positions[7 * 3 + 2]).toBeCloseTo(210 / 255, 6);
  });

  it('produces CCW winding viewed from +Z', () => {
    const mesh = buildDepthMesh({ depth: rampDepth(2, 2, () => 128), depthWidth: 2, depthHeight: 2, meshResolution: 2 });
    // First triangle: a (top-left), c (bottom-left), b (top-right)
    const [ia, ic, ib] = [mesh.indices[0], mesh.indices[1], mesh.indices[2]];
    const p = (i: number) => [mesh.positions[i * 3], mesh.positions[i * 3 + 1]] as const;
    const a = p(ia),
      b = p(ib),
      c = p(ic);
    const cross = (c[0] - a[0]) * (b[1] - a[1]) - (c[1] - a[1]) * (b[0] - a[0]);
    expect(cross).toBeGreaterThan(0);
  });

  it('bounds mesh resolution independent of source resolution and rejects mismatched depth', () => {
    const { gridWidth, gridHeight } = computeGridSize(1024, 1024, RENDER_QUALITY_RESOLUTION.high);
    expect(Math.max(gridWidth, gridHeight)).toBeLessThanOrEqual(RENDER_QUALITY_RESOLUTION.high);
    expect(gridWidth * gridHeight).toBeLessThanOrEqual(MAX_MESH_VERTICES);
    const mesh = buildDepthMesh({ depth: rampDepth(1024, 512, () => 100), depthWidth: 1024, depthHeight: 512, meshResolution: 128 });
    expect(mesh.vertexCount).toBeLessThanOrEqual(MAX_MESH_VERTICES);
    expect(() => buildDepthMesh({ depth: new Uint8Array(3), depthWidth: 2, depthHeight: 2, meshResolution: 2 })).toThrow();
    expect(() => buildDepthMesh({ depth: new Uint8Array(4), depthWidth: 0, depthHeight: 2, meshResolution: 2 })).toThrow();
  });

  it('is deterministic for identical inputs', () => {
    const depth = rampDepth(16, 16, (x, y) => (x * 13 + y * 7) & 255);
    const a = buildDepthMesh({ depth, depthWidth: 16, depthHeight: 16, meshResolution: 16 });
    const b = buildDepthMesh({ depth, depthWidth: 16, depthHeight: 16, meshResolution: 16 });
    expect(Array.from(a.positions)).toEqual(Array.from(b.positions));
    expect(Array.from(a.indices)).toEqual(Array.from(b.indices));
  });
});

describe('Tiefling Parallax math', () => {
  it('normalizes pointer coordinates to [-1,1] and clamps outside', () => {
    const rect = { left: 100, top: 50, width: 800, height: 400 };
    expect(normalizePointer(500, 250, rect)).toEqual({ x: 0, y: 0 });
    expect(normalizePointer(100, 50, rect)).toEqual({ x: -1, y: -1 });
    expect(normalizePointer(900, 450, rect)).toEqual({ x: 1, y: 1 });
    expect(normalizePointer(0, 0, rect)).toEqual({ x: -1, y: -1 });
    expect(normalizePointer(500, 250, { left: 0, top: 0, width: 0, height: 0 })).toEqual({ x: 0, y: 0 });
  });

  it('applies upstream camera-movement focus factor, sensitivity and offsets', () => {
    const center = parallaxTarget(0, 0, baseParallax);
    expect(center).toEqual({ x: 0, y: 0 });
    const right = parallaxTarget(1, 0, baseParallax);
    const factor = 0.3 + 0.7 * 2 * 0.25;
    expect(right.x).toBeCloseTo(-factor, 6); // negated X like upstream
    expect(right.y).toBeCloseTo(0, 6);
    const down = parallaxTarget(0, 1, baseParallax);
    expect(down.y).toBeCloseTo(-factor, 6); // mouseDelta.y = -targetY
    const doubled = parallaxTarget(1, 1, { ...baseParallax, sensitivity: 2 });
    expect(doubled.x).toBeCloseTo(right.x * 2, 6);
    const offset = parallaxTarget(0, 0, { ...baseParallax, offsetX: 0.25 });
    expect(offset.x).toBeCloseTo(-factor * 0.5, 6);
    // cameraMovement 0.5 gives full focus factor 1.0
    expect(parallaxTarget(1, 0, { ...baseParallax, cameraMovement: 0.5 }).x).toBeCloseTo(-1, 6);
  });

  it('eases pointer without drift and converges exactly to the target', () => {
    let cur = { x: 0, y: 0 };
    const target = { x: 0.8, y: -0.6 };
    for (let i = 0; i < 400; i++) cur = easePointer(cur, target);
    expect(cur.x).toBeCloseTo(target.x, 6);
    expect(cur.y).toBeCloseTo(target.y, 6);
    // Fixed point: once at target, easing leaves the value unchanged (no drift).
    const atTarget = easePointer(target, target);
    expect(atTarget.x).toBe(target.x);
    expect(atTarget.y).toBe(target.y);
    // Monotonic convergence, no overshoot
    let c2 = { x: 0, y: 0 };
    for (let i = 0; i < 20; i++) {
      const next = easePointer(c2, target);
      expect(next.x).toBeGreaterThanOrEqual(c2.x);
      expect(next.x).toBeLessThanOrEqual(target.x + 1e-12);
      c2 = next;
    }
    expect(POINTER_EASING).toBe(0.05);
  });

  it('keeps the focus plane neutral and moves near/far in opposite directions', () => {
    const mouse = { x: 0.7, y: 0.4 };
    // Focus depth 0.5: neutral at depth 0.5.
    const p = { ...baseParallax, cameraMovement: 0.25, focusDepth: 0.5, edgePreservation: 0 };
    expect(computeVertexDisplacement(0.5, 0.5, 0.5, mouse, p)).toEqual({ x: 0, y: 0 });
    const near = computeVertexDisplacement(0.9, 0.5, 0.5, mouse, p);
    const far = computeVertexDisplacement(0.1, 0.5, 0.5, mouse, p);
    expect(near.x).toBeGreaterThan(0);
    expect(far.x).toBeLessThan(0);
    // Near and far move in opposite directions along both axes.
    expect(Math.sign(near.y)).toBe(-Math.sign(far.y));
    expect(near.x).toBeCloseTo(-far.x * ((0.9 - 0.5) / (0.5 - 0.1)), 6);
    expect(near.y).toBeCloseTo(-far.y * ((0.9 - 0.5) / (0.5 - 0.1)), 6);
  });

  it('produces zero displacement for flat depth and for a neutral pointer', () => {
    const flat = { ...baseParallax, focusDepth: 0.3 };
    for (const [u, v] of [
      [0.1, 0.1],
      [0.5, 0.5],
      [0.9, 0.8],
    ]) {
      expect(computeVertexDisplacement(0.3, u, v, { x: 0.8, y: -0.5 }, flat)).toEqual({ x: 0, y: 0 });
    }
    expect(computeVertexDisplacement(0.95, 0.5, 0.5, { x: 0, y: 0 }, baseParallax)).toEqual({ x: 0, y: 0 });
  });

  it('changes character between Strafe (0) and Rotate (0.5) endpoints', () => {
    const mouse = { x: 0.5, y: 0.5 };
    const strafe = { ...baseParallax, cameraMovement: 0, focusDepth: 0.25, edgePreservation: 0 };
    const rotate = { ...baseParallax, cameraMovement: 0.5, focusDepth: 0.25, edgePreservation: 0 };
    const a = computeVertexDisplacement(0.9, 0.5, 0.5, mouse, strafe);
    const b = computeVertexDisplacement(0.9, 0.5, 0.5, mouse, rotate);
    // Strafe: mostly horizontal, no vertical sign flip; Rotate: includes vertical pivot component.
    expect(a.x).not.toBeCloseTo(0, 3);
    expect(Math.abs(b.y)).toBeGreaterThan(Math.abs(a.y) * 3);
    expect(Math.abs(a.y)).toBeLessThan(Math.abs(a.x) * 0.2);
  });

  it('damps displacement toward edges according to edge preservation', () => {
    expect(edgeFactor(0, 0.5, 0.6, 'enhanced')).toBe(0);
    expect(edgeFactor(1, 0.5, 0.6, 'enhanced')).toBe(0);
    expect(edgeFactor(0.5, 0.5, 0.6)).toBe(1);
    expect(edgeFactor(0.5, 0.5, 0)).toBe(1);
    expect(edgeFactor(0, 0.5, 0, 'enhanced')).toBe(1); // no damping when preservation is 0
    expect(edgeFactor(0, 0.5, 0.6, 'tiefling-compat')).toBe(0); // upstream fixed 0.02 band
    expect(edgeFactor(0.5, 0.5, 0, 'tiefling-compat')).toBe(1);
    const mouse = { x: 0.6, y: 0.3 };
    const center = computeVertexDisplacement(0.9, 0.5, 0.5, mouse, baseParallax);
    const edge = computeVertexDisplacement(0.9, 0.01, 0.01, mouse, baseParallax);
    expect(Math.hypot(edge.x, edge.y)).toBeLessThan(Math.hypot(center.x, center.y) * 0.5);
  });

  it('stays finite for NaN/infinite inputs and clamps settings', () => {
    const dirty = { ...baseParallax, cameraMovement: NaN, focusDepth: Infinity, sensitivity: NaN, meshDepth: -4, edgePreservation: 5 };
    const d = computeVertexDisplacement(NaN, -1, 2, { x: NaN, y: Infinity }, dirty);
    expect(Number.isFinite(d.x)).toBe(true);
    expect(Number.isFinite(d.y)).toBe(true);
    const s = sanitizeParallaxSettings({ cameraMovement: 99, sensitivity: -5, edgePreservation: 4, meshDepth: 0 });
    expect(s.cameraMovement).toBe(0.5);
    expect(s.sensitivity).toBe(0);
    expect(s.edgePreservation).toBe(1);
    expect(s.meshDepth).toBe(0.05);
    expect(CAMERA_MOVEMENT_DEFAULT).toBe(0.25);
  });
});

describe('Orbitable 2.5D camera math', () => {
  const imageAspect = 1;
  const viewportAspect = 16 / 9;

  it('starts at a real front view with the camera on +Z looking at the pivot', () => {
    const pose = computeCameraPose(DEFAULT_ORBIT, viewportAspect, imageAspect);
    expect(pose.moved).toBe(false);
    expect(pose.position[0]).toBeCloseTo(0, 6);
    expect(pose.position[1]).toBeCloseTo(0, 6);
    expect(pose.position[2]).toBeGreaterThan(0);
    expect(pose.position[2]).toBeCloseTo(fitDistance(DEFAULT_ORBIT.fovDeg, viewportAspect, imageAspect), 6);
    expect(isFrontView(DEFAULT_ORBIT)).toBe(true);
    expect(pose.up[1]).toBeGreaterThan(0.99);
  });

  it('left-drag changes the actual camera transform around the pivot', () => {
    const o = orbitByDrag(DEFAULT_ORBIT, 96, 32, 0.25);
    expect(o.yawDeg).toBeCloseTo(24, 6);
    expect(o.pitchDeg).toBeCloseTo(8, 6);
    const pose = computeCameraPose(o, viewportAspect, imageAspect);
    expect(pose.moved).toBe(true);
    expect(pose.position[0]).toBeGreaterThan(0.1);
    expect(pose.position[1]).toBeGreaterThan(0.01);
    expect(Math.hypot(pose.position[0] - pose.target[0], pose.position[1] - pose.target[1], pose.position[2] - pose.target[2])).toBeCloseTo(
      fitDistance(o.fovDeg, viewportAspect, imageAspect) / o.zoom,
      6,
    );
  });

  it('pan and zoom are independent of orientation and depth data', () => {
    const panned = panByDrag(DEFAULT_ORBIT, 40, -20, 800, 2);
    expect(panned.yawDeg).toBe(0);
    expect(panned.pitchDeg).toBe(0);
    expect(panned.targetX).not.toBe(0);
    expect(panned.targetY).not.toBe(0);
    const pose0 = computeCameraPose(DEFAULT_ORBIT, viewportAspect, imageAspect);
    const poseP = computeCameraPose(panned, viewportAspect, imageAspect);
    expect(poseP.position[0] - poseP.target[0]).toBeCloseTo(pose0.position[0], 6);
    const zoomed = zoomByWheel(DEFAULT_ORBIT, -240);
    expect(zoomed.zoom).toBeGreaterThan(1);
    const poseZ = computeCameraPose(zoomed, viewportAspect, imageAspect);
    expect(poseZ.position[2]).toBeLessThan(pose0.position[2]);
    expect(zoomed.targetX).toBe(0);
  });

  it('obeys hard limits, warns beyond recommended range and is deterministic', () => {
    const extreme = orbitByDrag(DEFAULT_ORBIT, 100000, 100000, 1);
    expect(extreme.yawDeg).toBe(ORBIT_LIMITS.hardYawDeg);
    expect(extreme.pitchDeg).toBe(ORBIT_LIMITS.hardPitchDeg);
    const warnings = orbitWarnings(extreme);
    expect(warnings.map((w) => w.field)).toEqual(['yaw', 'pitch']);
    expect(orbitWarnings(orbitByDrag(DEFAULT_ORBIT, 96, 32, 0.25))).toEqual([]);
    const a = computeCameraPose(applyOrbitPreset(DEFAULT_ORBIT, 'three-quarter'), viewportAspect, imageAspect);
    const b = computeCameraPose(applyOrbitPreset(DEFAULT_ORBIT, 'three-quarter'), viewportAspect, imageAspect);
    expect(a).toEqual(b);
    expect(orbitWarnings(sanitizeOrbit({ yawDeg: 1000 }))).toHaveLength(1);
    expect(sanitizeOrbit({ yawDeg: 1000 }).yawDeg).toBe(ORBIT_LIMITS.hardYawDeg);
  });

  it('provides front/three-quarter/left/right presets with disabled back semantics', () => {
    const tq = applyOrbitPreset(DEFAULT_ORBIT, 'three-quarter');
    expect(tq.yawDeg).toBe(24);
    expect(tq.pitchDeg).toBe(8);
    expect(applyOrbitPreset(tq, 'left').yawDeg).toBe(-24);
    expect(applyOrbitPreset(tq, 'right').yawDeg).toBe(24);
    const reset = applyOrbitPreset(tq, 'reset');
    expect(isFrontView(reset)).toBe(true);
    expect(reset.gapOverlay).toBe(true);
  });

  it('stays finite for invalid values and clamps FOV/zoom/roll', () => {
    const fixed = sanitizeOrbit({ yawDeg: NaN, pitchDeg: Infinity, rollDeg: 999, fovDeg: -10, zoom: 0, targetX: 9 });
    expect(fixed.yawDeg).toBe(0);
    expect(fixed.pitchDeg).toBe(0);
    expect(fixed.rollDeg).toBe(ORBIT_LIMITS.hardRollDeg);
    expect(fixed.fovDeg).toBe(ORBIT_LIMITS.minFovDeg);
    expect(fixed.zoom).toBe(ORBIT_LIMITS.minZoom);
    expect(fixed.targetX).toBe(2);
    const pose = computeCameraPose({ ...DEFAULT_ORBIT, rollDeg: 10 }, viewportAspect, imageAspect);
    expect(pose.up.every((n) => Number.isFinite(n))).toBe(true);
    expect(Math.hypot(...pose.up)).toBeCloseTo(1, 5);
  });
});

describe('Tiefling compatibility path & mesh smoothing (v0.3)', () => {
  it('reproduces the exact upstream rotate-only displacement formula with fixed 0.02 edge band', () => {
    const p = {
      ...baseParallax,
      shaderMode: 'tiefling-compat' as const,
      sensitivity: 0.5,
      cameraMovement: 0.25,
      focusDepth: 0.25,
      edgePreservation: 1,
    };
    const mouse = { x: 0.3, y: -0.2 };
    const d = computeVertexDisplacement(0.9, 0.5, 0.5, mouse, p);
    const delta = 0.9 - 0.25;
    expect(d.x).toBeCloseTo(mouse.x * 0.5 * (1 - 0.25) * delta * -1, 8);
    expect(d.y).toBeCloseTo(mouse.y * 0.5 * (1 - 0.25) * delta * 1, 8);
    // Focus plane stays neutral; near/far opposite.
    expect(computeVertexDisplacement(0.25, 0.5, 0.5, mouse, p)).toEqual({ x: 0, y: 0 });
    // cameraMovement 0 still rotates in compat mode (upstream has no Strafe blend).
    const atZero = computeVertexDisplacement(0.9, 0.5, 0.5, mouse, { ...p, cameraMovement: 0, focusDepth: 0.25 });
    expect(atZero.x).toBeCloseTo(mouse.x * 0.5 * 1 * delta * -1, 8);
    // Fixed 0.02 border band regardless of edgePreservation (upstream edge behavior).
    expect(edgeFactor(0.01, 0.01, 1, 'tiefling-compat')).toBeCloseTo(0.25, 6);
    expect(edgeFactor(0.03, 0.03, 1, 'tiefling-compat')).toBe(1);
    // Enhanced mode with preservation 1 widens the band to 25% and blends Strafe.
    expect(edgeFactor(0.03, 0.5, 1, 'enhanced')).toBeLessThan(0.05);
    expect(edgeFactor(0.5, 0.5, 1, 'enhanced')).toBe(1);
  });

  it('raises high quality to 1024-grid parity while staying in the vertex budget, and applies upstream smoothing only when requested', () => {
    const depth = rampDepth(64, 64, (x) => (x < 32 ? 40 : 220));
    const plain = buildDepthMesh({ depth, depthWidth: 64, depthHeight: 64, meshResolution: 64 });
    const smooth = buildDepthMesh({ depth, depthWidth: 64, depthHeight: 64, meshResolution: 64, tieflingSmoothing: true });
    expect(smooth.vertexCount).toBe(plain.vertexCount);
    expect(Array.from(smooth.depths)).toEqual(Array.from(plain.depths));
    let changed = 0;
    for (let i = 0; i < plain.positions.length; i += 3) {
      if (Math.abs(plain.positions[i + 2] - smooth.positions[i + 2]) > 1e-6) changed++;
    }
    expect(changed).toBeGreaterThan(0);
    // Vertices away from the discontinuity remain untouched.
    const topLeft = 0;
    expect(smooth.positions[topLeft * 3 + 2]).toBeCloseTo(plain.positions[topLeft * 3 + 2], 6);
    const { gridWidth, gridHeight } = computeGridSize(1024, 1024, RENDER_QUALITY_RESOLUTION.high);
    expect(Math.max(gridWidth, gridHeight)).toBe(1024);
    expect(gridWidth * gridHeight).toBeLessThanOrEqual(MAX_MESH_VERTICES);
  });
});
