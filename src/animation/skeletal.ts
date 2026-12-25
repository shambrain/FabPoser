// Deterministic 2D skeletal math, linear-blend skinning and two-bone IK (v0.11).
//
// Coordinate space: node-local source pixels (x right, y down). Positive
// rotations are clockwise in that space, matching nodeLocalMatrix/Canvas2D.
// Bone bind coordinates are absolute node-local values; pose values keep the
// v0.10 convention (bind value + delta) so existing projects remain valid.
// All outputs are pure functions of (rig, node, pose, constraints, mesh).

import {
  invertMatrix,
  multiplyMatrices,
  transformPoint,
  type Bone,
  type Matrix2D,
  type ObjectNode,
  type Rig,
  type RigMesh,
  type RigMeshVertex,
  type Vec2,
} from './sceneGraph';

export interface BonePoseValue {
  x: number;
  y: number;
  rotationDeg: number;
}

export interface BoneWorldTransform {
  id: string;
  parentId: string | null;
  bindX: number;
  bindY: number;
  bindRotationDeg: number;
  /** Clamped pose delta from bind, used by world transform. */
  deltaX: number;
  deltaY: number;
  deltaRotationDeg: number;
  /** Runtime world-space (node-local) transform. */
  worldX: number;
  worldY: number;
  worldRotationDeg: number;
  world: Matrix2D;
  bindWorld: Matrix2D;
  inverseBind: Matrix2D;
  length: number;
  /** Combined rotation-limit bounds for this bone when present. */
  rotationLimits: [number, number] | null;
  /** Combined translation-limit bounds for this bone when present. */
  translationLimits: [number, number] | null;
}

export interface EffectiveMeshResult {
  mesh: RigMesh;
  implicit: boolean;
  bindVertices: RigMeshVertex[];
}

export interface DeformedMeshVertex {
  id: string;
  /** Texture coordinate in node-local source space (bind vertex). */
  bindX: number;
  bindY: number;
  /** Deformed node-local position. */
  x: number;
  y: number;
  weights: Array<{ boneId: string; weight: number }>;
}

export interface IkReachResult {
  constraintId: string;
  chainId: string;
  targetSocketId: string | null;
  requested: Vec2;
  clamped: Vec2;
  reachable: boolean;
  errorPx: number;
  /** Present when an active IK constraint references unsupported/missing topology. */
  reason?: string;
}

export interface SkeletalPoseResult {
  bones: Record<string, BoneWorldTransform>;
  boneOrder: string[];
  mesh: RigMesh;
  implicitMesh: boolean;
  deformed: DeformedMeshVertex[];
  deformedById: Record<string, Vec2>;
  bindPose: boolean;
  ikResults: Record<string, IkReachResult>;
}

const EPSILON = 1e-9;
const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
export const IMPLICIT_MESH_RESOLUTION = 9;

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function assertFinite(v: number, label: string): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`${label} must be a finite number.`);
  return v;
}

export function rotateVector(v: Vec2, angleDeg: number): Vec2 {
  const r = angleDeg * DEG_TO_RAD;
  const cos = Math.cos(r);
  const sin = Math.sin(r);
  return { x: v.x * cos - v.y * sin, y: v.x * sin + v.y * cos };
}

export function matrixFromPose(x: number, y: number, rotationDeg: number): Matrix2D {
  assertFinite(x, 'Bone x');
  assertFinite(y, 'Bone y');
  assertFinite(rotationDeg, 'Bone rotation');
  const r = rotationDeg * DEG_TO_RAD;
  const cos = Math.cos(r);
  const sin = Math.sin(r);
  return { a: cos, b: sin, c: -sin, d: cos, e: x, f: y };
}

export function wrapDegrees(angle: number): number {
  let out = ((((angle + 180) % 360) + 360) % 360) - 180;
  if (out === -180 && angle > 0) out = 180;
  return out;
}

/** Wrap an angle delta so it stays closest to the supplied reference angle. */
export function wrapNear(angle: number, reference: number): number {
  return reference + wrapDegrees(angle - reference);
}

function angleDelta(a: number, b: number): number {
  return wrapDegrees(a - b);
}

function normalizeVertexWeights(vertex: RigMeshVertex): Array<{ boneId: string; weight: number }> {
  const cleaned = vertex.weights
    .filter((w) => typeof w.weight === 'number' && Number.isFinite(w.weight) && w.weight > 0)
    .map((w) => ({ boneId: w.boneId, weight: w.weight }));
  const sum = cleaned.reduce((total, w) => total + w.weight, 0);
  if (!(sum > 0)) throw new Error(`Mesh vertex "${vertex.id}" has no valid bone influence.`);
  return cleaned.map((w) => ({ boneId: w.boneId, weight: w.weight / sum }));
}

function distanceToBoneSegment(px: number, py: number, bone: Bone): number {
  const origin = { x: bone.bindX, y: bone.bindY };
  const direction = rotateVector({ x: bone.length, y: 0 }, bone.bindRotationDeg);
  const tip = { x: origin.x + direction.x, y: origin.y + direction.y };
  const vx = tip.x - origin.x;
  const vy = tip.y - origin.y;
  const len2 = vx * vx + vy * vy;
  let t = 0;
  if (len2 > EPSILON) t = clamp(((px - origin.x) * vx + (py - origin.y) * vy) / len2, 0, 1);
  const cx = origin.x + vx * t;
  const cy = origin.y + vy * t;
  const dx = px - cx;
  const dy = py - cy;
  return dx * dx + dy * dy;
}

/** Build a deterministic deformation grid when a rig has no stored mesh. */
export function buildImplicitMesh(rig: Rig, node: ObjectNode, resolution = IMPLICIT_MESH_RESOLUTION): RigMesh {
  const res = Number.isFinite(resolution) ? clamp(Math.round(resolution), 2, 16) : IMPLICIT_MESH_RESOLUTION;
  if (rig.bones.length === 0) throw new Error(`Rig "${rig.id}" has no bones for mesh generation.`);
  const bounds = node.bounds;
  const width = Math.max(1, bounds.width);
  const height = Math.max(1, bounds.height);
  const vertices: RigMeshVertex[] = [];
  const indexByCell = new Map<string, number>();
  for (let row = 0; row < res; row++) {
    for (let col = 0; col < res; col++) {
      const x = bounds.x + (col / (res - 1)) * width;
      const y = bounds.y + (row / (res - 1)) * height;
      let best: { bone: Bone; d2: number } | null = null;
      for (const bone of rig.bones) {
        const d2 = distanceToBoneSegment(x, y, bone);
        if (!best || d2 < best.d2 - 1e-12 || (Math.abs(d2 - best.d2) <= 1e-12 && bone.id.localeCompare(best.bone.id) < 0)) {
          best = { bone, d2 };
        }
      }
      if (!best) throw new Error(`Rig "${rig.id}" could not assign an implicit mesh influence.`);
      const index = vertices.length;
      indexByCell.set(`${col},${row}`, index);
      vertices.push({ id: `vertex:${index}`, x, y, weights: [{ boneId: best.bone.id, weight: 1 }] });
    }
  }
  const triangles: Array<[number, number, number]> = [];
  for (let row = 0; row < res - 1; row++) {
    for (let col = 0; col < res - 1; col++) {
      const a = indexByCell.get(`${col},${row}`)!;
      const b = indexByCell.get(`${col + 1},${row}`)!;
      const c = indexByCell.get(`${col},${row + 1}`)!;
      const d = indexByCell.get(`${col + 1},${row + 1}`)!;
      triangles.push([a, b, c], [b, d, c]);
    }
  }
  return { id: `mesh:implicit:${rig.id}`, vertices, triangles, deformationMode: 'rigid' };
}

export function getEffectiveMesh(rig: Rig, node: ObjectNode): EffectiveMeshResult {
  // Rigid-cutout mode renders the deterministic implicit grid; a preserved
  // stored mesh remains available in rig data for non-destructive switching back.
  if (rig.mode !== 'rigid-cutout' && rig.mesh) {
    return {
      mesh: {
        ...rig.mesh,
        vertices: rig.mesh.vertices.map((v) => ({ ...v, weights: v.weights.map((w) => ({ ...w })) })),
        triangles: rig.mesh.triangles.map((t) => [...t] as [number, number, number]),
      },
      implicit: false,
      bindVertices: rig.mesh.vertices,
    };
  }
  const implicit = buildImplicitMesh(rig, node);
  return {
    mesh: implicit,
    implicit: true,
    bindVertices: implicit.vertices,
  };
}

function boneRotationLimits(rig: Rig, boneId: string): [number, number] | null {
  let min = -Infinity;
  let max = Infinity;
  let found = false;
  for (const c of rig.constraints) {
    if (c.boneId !== boneId || c.type !== 'rotation-limit') continue;
    if (c.minDeg === undefined || c.maxDeg === undefined) continue;
    if (!Number.isFinite(c.minDeg) || !Number.isFinite(c.maxDeg)) {
      throw new Error(`Constraint "${c.id}" has non-finite rotation bounds.`);
    }
    if (c.minDeg > c.maxDeg) throw new Error(`Constraint "${c.id}" minDeg exceeds maxDeg.`);
    min = Math.max(min, c.minDeg);
    max = Math.min(max, c.maxDeg);
    found = true;
  }
  if (!found) return null;
  if (min > max) throw new Error(`Conflicting rotation limits on bone "${boneId}".`);
  return [min, max];
}

function boneTranslationLimits(rig: Rig, boneId: string): [number, number] | null {
  let min = -Infinity;
  let max = Infinity;
  let found = false;
  for (const c of rig.constraints) {
    if (c.boneId !== boneId || c.type !== 'translation-limit') continue;
    if (c.minValue === undefined || c.maxValue === undefined) continue;
    if (!Number.isFinite(c.minValue) || !Number.isFinite(c.maxValue)) {
      throw new Error(`Constraint "${c.id}" has non-finite translation bounds.`);
    }
    if (c.minValue > c.maxValue) throw new Error(`Constraint "${c.id}" minValue exceeds maxValue.`);
    min = Math.max(min, c.minValue);
    max = Math.min(max, c.maxValue);
    found = true;
  }
  if (!found) return null;
  if (min > max) throw new Error(`Conflicting translation limits on bone "${boneId}".`);
  return [min, max];
}

function clampBoneDelta(rig: Rig, bone: Bone, deltaRotationDeg: number): number {
  const limits = boneRotationLimits(rig, bone.id);
  return limits ? clamp(deltaRotationDeg, limits[0], limits[1]) : deltaRotationDeg;
}

function clampBoneTranslation(rig: Rig, bone: Bone, deltaX: number, deltaY: number): Vec2 {
  const limits = boneTranslationLimits(rig, bone.id);
  if (!limits) return { x: deltaX, y: deltaY };
  return { x: clamp(deltaX, limits[0], limits[1]), y: clamp(deltaY, limits[0], limits[1]) };
}

interface FkResult {
  bones: Record<string, BoneWorldTransform>;
  order: string[];
  clampedRotation: Map<string, number>;
  clampedTranslation: Map<string, Vec2>;
}

function computeForwardKinematics(rig: Rig, pose: Record<string, BonePoseValue>): FkResult {
  const boneById = new Map(rig.bones.map((bone) => [bone.id, bone]));
  const bones: Record<string, BoneWorldTransform> = {};
  const clampedRotation = new Map<string, number>();
  const clampedTranslation = new Map<string, Vec2>();
  const state = new Map<string, 0 | 1 | 2>();
  const order: string[] = [];

  const visit = (bone: Bone): BoneWorldTransform => {
    const existing = bones[bone.id];
    if (existing) return existing;
    if (state.get(bone.id) === 1) throw new Error(`Rig "${rig.id}" bone hierarchy contains a cycle at "${bone.id}".`);
    state.set(bone.id, 1);
    let parent: BoneWorldTransform | null = null;
    const parentBone = bone.parentId ? boneById.get(bone.parentId) : null;
    if (bone.parentId && !parentBone) throw new Error(`Bone "${bone.id}" references missing parent "${bone.parentId}".`);
    if (parentBone) parent = visit(parentBone);
    const bindX = assertFinite(bone.bindX, `Bone "${bone.id}" bindX`);
    const bindY = assertFinite(bone.bindY, `Bone "${bone.id}" bindY`);
    const bindRot = assertFinite(bone.bindRotationDeg, `Bone "${bone.id}" bindRotationDeg`);
    const source = pose[bone.id] ?? { x: bindX, y: bindY, rotationDeg: bindRot };
    const rawX = assertFinite(source.x, `Bone "${bone.id}" x`);
    const rawY = assertFinite(source.y, `Bone "${bone.id}" y`);
    const rawRot = assertFinite(source.rotationDeg, `Bone "${bone.id}" rotationDeg`);
    const rawDeltaRot = rawRot - bindRot;
    const rawDeltaX = rawX - bindX;
    const rawDeltaY = rawY - bindY;
    const deltaRot = clampBoneDelta(rig, bone, rawDeltaRot);
    const delta = clampBoneTranslation(rig, bone, rawDeltaX, rawDeltaY);
    clampedRotation.set(bone.id, deltaRot);
    clampedTranslation.set(bone.id, delta);
    const parentBindRot = parent ? parent.bindRotationDeg : 0;
    const parentBindX = parent ? parent.bindX : 0;
    const parentBindY = parent ? parent.bindY : 0;
    const localBindOffset = rotateVector({ x: bindX - parentBindX, y: bindY - parentBindY }, -parentBindRot);
    const deltaLocal = rotateVector({ x: delta.x, y: delta.y }, -parentBindRot);
    const localRotation = bindRot - parentBindRot + deltaRot;
    const local = matrixFromPose(localBindOffset.x + deltaLocal.x, localBindOffset.y + deltaLocal.y, localRotation);
    const world = parent ? multiplyMatrices(parent.world, local) : local;
    const bindWorld = matrixFromPose(bindX, bindY, bindRot);
    const inverseBind = invertMatrix(bindWorld);
    const worldRotationDeg = Math.atan2(world.b, world.a) * RAD_TO_DEG;
    const rotLimits = boneRotationLimits(rig, bone.id);
    const transLimits = boneTranslationLimits(rig, bone.id);
    const out: BoneWorldTransform = {
      id: bone.id,
      parentId: bone.parentId,
      bindX,
      bindY,
      bindRotationDeg: bindRot,
      deltaX: delta.x,
      deltaY: delta.y,
      deltaRotationDeg: deltaRot,
      worldX: world.e,
      worldY: world.f,
      worldRotationDeg,
      world,
      bindWorld,
      inverseBind,
      length: assertFinite(bone.length, `Bone "${bone.id}" length`),
      rotationLimits: rotLimits,
      translationLimits: transLimits,
    };
    bones[bone.id] = out;
    state.set(bone.id, 2);
    order.push(bone.id);
    return out;
  };

  for (const bone of rig.bones) visit(bone);
  return { bones, order, clampedRotation, clampedTranslation };
}

function ancestorRotationBonus(bones: Record<string, BoneWorldTransform>, boneId: string): number {
  let total = 0;
  const seen = new Set<string>([boneId]);
  let cursor = bones[boneId]?.parentId ?? null;
  while (cursor) {
    if (seen.has(cursor)) throw new Error('Bone hierarchy contains a cycle.');
    seen.add(cursor);
    const parent = bones[cursor];
    if (!parent) throw new Error(`Bone "${cursor}" does not exist.`);
    total += parent.deltaRotationDeg;
    cursor = parent.parentId;
  }
  return total;
}

export interface TwoBoneIkGeometryInput {
  root: Vec2;
  target: Vec2;
  length1: number;
  length2: number;
  /** Positive = counter-clockwise in node-local (y-down means visually clockwise). */
  bendSign?: 1 | -1;
}

export interface TwoBoneIkSolution {
  reachable: boolean;
  clampedTarget: Vec2;
  joint: Vec2;
  end: Vec2;
  angle1Deg: number;
  angle2Deg: number;
  errorPx: number;
  /** Distance after reachability clamping. */
  distance: number;
  rawDistance: number;
  minReach: number;
  maxReach: number;
}

/** Pure geometric two-bone IK (law of cosines) with reachability clamping. */
export function solveTwoBoneIk(input: TwoBoneIkGeometryInput): TwoBoneIkSolution {
  const root = { x: assertFinite(input.root.x, 'IK root.x'), y: assertFinite(input.root.y, 'IK root.y') };
  const target = { x: assertFinite(input.target.x, 'IK target.x'), y: assertFinite(input.target.y, 'IK target.y') };
  const l1 = assertFinite(input.length1, 'IK length1');
  const l2 = assertFinite(input.length2, 'IK length2');
  if (!(l1 > 0) || !(l2 > 0)) throw new Error('IK bone lengths must be positive.');
  const bendSign: 1 | -1 = input.bendSign === -1 ? -1 : 1;
  const minReach = Math.abs(l1 - l2);
  const maxReach = l1 + l2;
  const dx = target.x - root.x;
  const dy = target.y - root.y;
  const rawDistance = Math.hypot(dx, dy);
  const safeEpsilon = 1e-7;
  const distance = clamp(rawDistance, Math.max(minReach, safeEpsilon), maxReach);
  const direction = rawDistance > safeEpsilon ? { x: dx / rawDistance, y: dy / rawDistance } : { x: 1, y: 0 };
  const clampedTarget = {
    x: root.x + direction.x * distance,
    y: root.y + direction.y * distance,
  };
  const cosAlpha = clamp((l1 * l1 + distance * distance - l2 * l2) / (2 * l1 * distance), -1, 1);
  const alpha = Math.acos(cosAlpha);
  const angleOT = Math.atan2(direction.y, direction.x);
  const angle1 = angleOT + bendSign * alpha;
  const joint = {
    x: root.x + Math.cos(angle1) * l1,
    y: root.y + Math.sin(angle1) * l1,
  };
  const angle2 = Math.atan2(clampedTarget.y - joint.y, clampedTarget.x - joint.x);
  const end = {
    x: joint.x + Math.cos(angle2) * l2,
    y: joint.y + Math.sin(angle2) * l2,
  };
  const errorPx = Math.hypot(end.x - clampedTarget.x, end.y - clampedTarget.y);
  const reachable = Math.abs(clampedTarget.x - target.x) < 1e-4 && Math.abs(clampedTarget.y - target.y) < 1e-4 && errorPx < 1e-4;
  return {
    reachable,
    clampedTarget,
    joint,
    end,
    angle1Deg: angle1 * RAD_TO_DEG,
    angle2Deg: angle2 * RAD_TO_DEG,
    errorPx,
    distance,
    rawDistance,
    minReach,
    maxReach,
  };
}

function boneDeformPoint(bone: BoneWorldTransform, point: Vec2): Vec2 {
  return transformPoint(multiplyMatrices(bone.world, bone.inverseBind), point);
}

function unsupportedIkResult(constraint: Rig['constraints'][number], chainId: string, requested: Vec2, reason: string): IkReachResult {
  return {
    constraintId: constraint.id,
    chainId,
    targetSocketId: constraint.targetSocketId ?? null,
    requested,
    clamped: requested,
    reachable: false,
    errorPx: Number.MAX_VALUE,
    reason,
  };
}

function applyIkConstraints(
  rig: Rig,
  pose: Record<string, BonePoseValue>,
  fk: FkResult,
): { fk: FkResult; results: Record<string, IkReachResult> } {
  const results: Record<string, IkReachResult> = {};
  const active = rig.constraints.filter((c) => c.type === 'ik-chain' && c.targetSocketId).sort((a, b) => a.id.localeCompare(b.id));
  if (active.length === 0) return { fk, results };
  let currentFk = fk;
  for (const constraint of active) {
    const requestedTarget = {
      x: Number.isFinite(constraint.targetX) ? (constraint.targetX as number) : 0,
      y: Number.isFinite(constraint.targetY) ? (constraint.targetY as number) : 0,
    };
    const socket = rig.sockets.find((s) => s.id === constraint.targetSocketId);
    if (!socket) {
      results[constraint.id] = unsupportedIkResult(constraint, '', requestedTarget, 'target socket does not exist');
      continue;
    }
    const chain = rig.ikChains.find((c) => c.targetSocketId === socket.id && c.boneIds[0] === constraint.boneId && c.boneIds.length === 2);
    if (!chain) {
      results[constraint.id] = unsupportedIkResult(
        constraint,
        '',
        requestedTarget,
        'only two-bone chains whose first bone matches the constraint are supported',
      );
      continue;
    }
    const [firstId, secondId] = chain.boneIds;
    const bone1 = rig.bones.find((b) => b.id === firstId);
    const bone2 = rig.bones.find((b) => b.id === secondId);
    if (!bone1 || !bone2 || bone2.parentId !== bone1.id) {
      results[constraint.id] = unsupportedIkResult(
        constraint,
        chain.id,
        requestedTarget,
        'chain bones must exist in a direct parent-child two-bone hierarchy',
      );
      continue;
    }
    const pose1 = pose[firstId] ?? { x: bone1.bindX, y: bone1.bindY, rotationDeg: bone1.bindRotationDeg };
    const pose2 = pose[secondId] ?? { x: bone2.bindX, y: bone2.bindY, rotationDeg: bone2.bindRotationDeg };
    const boneState1 = currentFk.bones[firstId];
    const boneState2 = currentFk.bones[secondId];
    if (!boneState1 || !boneState2) {
      results[constraint.id] = unsupportedIkResult(constraint, chain.id, requestedTarget, 'chain FK state is unavailable');
      continue;
    }
    const bindVec1 = { x: bone2.bindX - bone1.bindX, y: bone2.bindY - bone1.bindY };
    const socketVec = { x: socket.x - bone2.bindX, y: socket.y - bone2.bindY };
    const l1 = Math.hypot(bindVec1.x, bindVec1.y);
    const l2 = Math.hypot(socketVec.x, socketVec.y);
    if (!(l1 > EPSILON) || !(l2 > EPSILON)) {
      results[constraint.id] = unsupportedIkResult(constraint, chain.id, requestedTarget, 'zero-length IK chain segment');
      continue;
    }
    const requested = {
      x: assertFinite(constraint.targetX ?? socket.x, `IK "${constraint.id}" targetX`),
      y: assertFinite(constraint.targetY ?? socket.y, `IK "${constraint.id}" targetY`),
    };
    const baseAngle1 = Math.atan2(bindVec1.y, bindVec1.x) * RAD_TO_DEG;
    const baseAngle2 = Math.atan2(socketVec.y, socketVec.x) * RAD_TO_DEG;
    const root = { x: boneState1.worldX, y: boneState1.worldY };
    const parentBonus = ancestorRotationBonus(currentFk.bones, firstId);
    const currentDelta1 = pose1.rotationDeg - bone1.bindRotationDeg;
    const currentDelta2 = pose2.rotationDeg - bone2.bindRotationDeg;
    interface Candidate {
      bendSign: 1 | -1;
      geometry: ReturnType<typeof solveTwoBoneIk>;
      allowedDelta1: number;
      allowedDelta2: number;
      violation: number;
      movement: number;
      joint: Vec2;
      end: Vec2;
      reachable: boolean;
      errorPx: number;
    }
    const buildCandidate = (bendSign: 1 | -1): Candidate => {
      const geometry = solveTwoBoneIk({ root, target: requested, length1: l1, length2: l2, bendSign });
      const desiredDelta1 = geometry.angle1Deg - baseAngle1 - parentBonus;
      const allowedDelta1 = clampBoneDelta(rig, bone1, wrapNear(desiredDelta1, currentDelta1));
      const violation1 = Math.abs(angleDelta(wrapNear(desiredDelta1, currentDelta1), allowedDelta1));
      const joint = {
        x: root.x + Math.cos((baseAngle1 + parentBonus + allowedDelta1) * DEG_TO_RAD) * l1,
        y: root.y + Math.sin((baseAngle1 + parentBonus + allowedDelta1) * DEG_TO_RAD) * l1,
      };
      const desiredAngle2 = Math.atan2(geometry.clampedTarget.y - joint.y, geometry.clampedTarget.x - joint.x) * RAD_TO_DEG;
      const desiredDelta2 = desiredAngle2 - baseAngle2 - parentBonus - allowedDelta1;
      const allowedDelta2 = clampBoneDelta(rig, bone2, wrapNear(desiredDelta2, currentDelta2));
      const violation2 = Math.abs(angleDelta(wrapNear(desiredDelta2, currentDelta2), allowedDelta2));
      const end = {
        x: joint.x + Math.cos((baseAngle2 + parentBonus + allowedDelta1 + allowedDelta2) * DEG_TO_RAD) * l2,
        y: joint.y + Math.sin((baseAngle2 + parentBonus + allowedDelta1 + allowedDelta2) * DEG_TO_RAD) * l2,
      };
      const errorPx = Math.hypot(end.x - requested.x, end.y - requested.y);
      const reachable = geometry.reachable && errorPx < 0.05;
      return {
        bendSign,
        geometry,
        allowedDelta1,
        allowedDelta2,
        violation: violation1 + violation2,
        movement: Math.abs(angleDelta(allowedDelta1, currentDelta1)) + Math.abs(angleDelta(allowedDelta2, currentDelta2)),
        joint,
        end,
        reachable,
        errorPx,
      };
    };
    const candidates = [buildCandidate(1), buildCandidate(-1)];
    const preferredBend: 1 | -1 | null = constraint.bendSign === 1 || constraint.bendSign === -1 ? constraint.bendSign : null;
    candidates.sort((a, b) => {
      // An explicit Motion Map bend preference chooses the elbow side whenever
      // both sides reach the target; reachability/limits still win when only
      // one side is physically available.
      if (preferredBend && a.reachable && b.reachable && a.bendSign !== b.bendSign) {
        return a.bendSign === preferredBend ? -1 : 1;
      }
      // Prefer a solution whose constrained deltas meet the target; otherwise
      // prefer minimal limit violation, then minimal movement from current pose.
      const aTarget = a.reachable ? 0 : 1;
      const bTarget = b.reachable ? 0 : 1;
      if (aTarget !== bTarget) return aTarget - bTarget;
      if (Math.abs(a.violation - b.violation) > 1e-6) return a.violation - b.violation;
      if (Math.abs(a.errorPx - b.errorPx) > 1e-6) return a.errorPx - b.errorPx;
      if (Math.abs(a.movement - b.movement) > 1e-6) return a.movement - b.movement;
      return b.bendSign - a.bendSign;
    });
    const chosen = candidates[0];
    pose[firstId] = { ...pose1, rotationDeg: bone1.bindRotationDeg + chosen.allowedDelta1 };
    pose[secondId] = { ...pose2, rotationDeg: bone2.bindRotationDeg + chosen.allowedDelta2 };
    currentFk = computeForwardKinematics(rig, pose);
    // Report the actual effector position using full FK (bone translations and
    // any socket-owning descendant bone), not only the simplified 2-link model.
    const socketOwnerId = socket.boneId && currentFk.bones[socket.boneId] ? socket.boneId : secondId;
    const socketOwner = currentFk.bones[socketOwnerId];
    if (!socketOwner || !currentFk.bones[firstId] || !currentFk.bones[secondId]) {
      results[constraint.id] = unsupportedIkResult(constraint, chain.id, requested, 'chain FK state is unavailable after solving');
      continue;
    }
    const finalEnd = boneDeformPoint(socketOwner, { x: socket.x, y: socket.y });
    const errorPx = Math.hypot(finalEnd.x - requested.x, finalEnd.y - requested.y);
    const reachable = errorPx < 0.05 && !Number.isNaN(chosen.violation);
    results[constraint.id] = {
      constraintId: constraint.id,
      chainId: chain.id,
      targetSocketId: socket.id,
      requested,
      clamped: chosen.geometry.clampedTarget,
      reachable,
      errorPx,
    };
  }
  return { fk: currentFk, results };
}

export interface EvaluateSkeletonOptions {
  /** Optional per-vertex mesh track overrides (vertex id -> x/y) evaluated before skinning. */
  vertexOverrides?: Record<string, Vec2>;
  /** Disable IK solving (structural preview/bind pose reset). */
  applyIk?: boolean;
}

/**
 * Evaluate bone hierarchy, constraints, optional IK and weighted mesh
 * deformation for one rig at a fixed pose. Pure and deterministic.
 */
export function evaluateSkeleton(
  rig: Rig,
  node: ObjectNode,
  poseBones: Record<string, BonePoseValue> = {},
  options: EvaluateSkeletonOptions = {},
): SkeletalPoseResult {
  if (rig.nodeId !== node.id) throw new Error(`Rig "${rig.id}" targets node "${rig.nodeId}", not "${node.id}".`);
  if (rig.bones.length === 0) throw new Error(`Rig "${rig.id}" has no bones.`);
  const pose: Record<string, BonePoseValue> = {};
  for (const bone of rig.bones) {
    const source = poseBones[bone.id];
    pose[bone.id] = source
      ? {
          x: assertFinite(source.x, `Bone "${bone.id}" x`),
          y: assertFinite(source.y, `Bone "${bone.id}" y`),
          rotationDeg: assertFinite(source.rotationDeg, `Bone "${bone.id}" rotationDeg`),
        }
      : { x: bone.bindX, y: bone.bindY, rotationDeg: bone.bindRotationDeg };
  }
  let fk = computeForwardKinematics(rig, pose);
  let ikResults: Record<string, IkReachResult> = {};
  if (options.applyIk !== false) {
    const solved = applyIkConstraints(rig, pose, fk);
    fk = solved.fk;
    ikResults = solved.results;
  }
  const effective = getEffectiveMesh(rig, node);
  const deformed: DeformedMeshVertex[] = [];
  const deformedById: Record<string, Vec2> = {};
  let anyVertexOffset = false;
  let anyBoneMotion = false;
  for (const bone of Object.values(fk.bones)) {
    if (Math.abs(bone.deltaRotationDeg) > EPSILON || Math.abs(bone.deltaX) > EPSILON || Math.abs(bone.deltaY) > EPSILON) {
      anyBoneMotion = true;
      break;
    }
  }
  for (const vertex of effective.mesh.vertices) {
    const bindX = assertFinite(vertex.x, `Mesh vertex "${vertex.id}" x`);
    const bindY = assertFinite(vertex.y, `Mesh vertex "${vertex.id}" y`);
    const override = options.vertexOverrides?.[vertex.id];
    const offset = override
      ? {
          x: assertFinite(override.x, `Mesh vertex "${vertex.id}" override x`) - bindX,
          y: assertFinite(override.y, `Mesh vertex "${vertex.id}" override y`) - bindY,
        }
      : { x: 0, y: 0 };
    if (Math.abs(offset.x) > EPSILON || Math.abs(offset.y) > EPSILON) anyVertexOffset = true;
    const normalized = normalizeVertexWeights(vertex);
    if (!anyBoneMotion) {
      const out = { x: bindX + offset.x, y: bindY + offset.y };
      deformed.push({ id: vertex.id, bindX, bindY, x: out.x, y: out.y, weights: normalized });
      deformedById[vertex.id] = out;
      continue;
    }
    let accX = 0;
    let accY = 0;
    for (const influence of normalized) {
      const bone = fk.bones[influence.boneId];
      if (!bone) throw new Error(`Mesh vertex "${vertex.id}" references missing bone "${influence.boneId}".`);
      const skin = multiplyMatrices(bone.world, bone.inverseBind);
      const point = transformPoint(skin, { x: bindX, y: bindY });
      accX += point.x * influence.weight;
      accY += point.y * influence.weight;
    }
    const out = { x: accX + offset.x, y: accY + offset.y };
    if (!Number.isFinite(out.x) || !Number.isFinite(out.y)) throw new Error(`Deformation produced non-finite vertex "${vertex.id}".`);
    deformed.push({ id: vertex.id, bindX, bindY, x: out.x, y: out.y, weights: normalized });
    deformedById[vertex.id] = out;
  }
  return {
    bones: fk.bones,
    boneOrder: fk.order,
    mesh: effective.mesh,
    implicitMesh: effective.implicit,
    deformed,
    deformedById,
    bindPose: !anyBoneMotion && !anyVertexOffset,
    ikResults,
  };
}

/** Apply only FK/constraints (no skinning) for lightweight bone overlays/tests. */
export function evaluateBoneWorlds(
  rig: Rig,
  poseBones: Record<string, BonePoseValue> = {},
): { bones: Record<string, BoneWorldTransform>; order: string[] } {
  const fk = computeForwardKinematics(rig, poseBones);
  return { bones: fk.bones, order: fk.order };
}

export function effectiveRotationDelta(bone: Bone, poseRotationDeg: number): number {
  return poseRotationDeg - bone.bindRotationDeg;
}

/** Normalize arbitrary non-negative weights into a strict sum-to-1 influence list. */
export function normalizeWeightList(
  raw: Array<{ boneId: string; weight: number }>,
  maxInfluences = 8,
): Array<{ boneId: string; weight: number }> {
  const merged = new Map<string, number>();
  for (const item of raw) {
    if (typeof item.weight !== 'number' || !Number.isFinite(item.weight) || item.weight <= 0) continue;
    merged.set(item.boneId, (merged.get(item.boneId) ?? 0) + item.weight);
  }
  const sorted = [...merged.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, maxInfluences);
  const sum = sorted.reduce((total, [, w]) => total + w, 0);
  if (!(sum > 0)) throw new Error('At least one positive bone weight is required.');
  const rounded = sorted.map(([boneId, weight], index) => {
    const value = Math.round((weight / sum) * 1_000_000) / 1_000_000;
    return { boneId, weight: value, index };
  });
  const residual = Math.round((1 - rounded.reduce((total, item) => total + item.weight, 0)) * 1_000_000) / 1_000_000;
  if (rounded.length > 0 && Math.abs(residual) > 0) {
    const target = rounded.slice().sort((a, b) => b.weight - a.weight || a.index - b.index)[0];
    target.weight = Math.round((target.weight + residual) * 1_000_000) / 1_000_000;
  }
  return rounded.map(({ boneId, weight }) => ({ boneId, weight })).filter((item) => item.weight > 0);
}
