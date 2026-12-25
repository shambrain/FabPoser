// Deterministic animation evaluator (v0.10).
// Time is seconds; frame sampling is frame/fps. Evaluation is a pure function of
// (scene, clip, time), with no wall clock, RNG or accumulated state.

import {
  invertMatrix,
  nodeLocalMatrix,
  transformPoint,
  type AnimationClip,
  type AnimationEvent,
  type AnimationScene,
  type AnimationTrack,
  type Keyframe,
  type Matrix2D,
  type NodeTransform,
  type Rect,
} from './sceneGraph';
import { sanitizeOrbit as sanitizeOrbitCamera, type OrbitSettings } from '../renderer/orbitCamera';
import { validateRig } from './rigTemplates';
import { evaluateSkeleton, type BoneWorldTransform, type DeformedMeshVertex, type IkReachResult } from './skeletal';
import type { DeformationMode } from './sceneGraph';

export interface EvaluatedNode {
  id: string;
  visible: boolean;
  opacity: number;
  transform: NodeTransform;
  pivot: { x: number; y: number };
  local: Matrix2D;
  worldMatrix: Matrix2D;
  worldBounds: Rect;
}

export interface EvaluatedBone {
  /** Raw pose value (bind + delta); kept for v0.10-compatible track inspection. */
  x: number;
  y: number;
  rotationDeg: number;
  bindX: number;
  bindY: number;
  bindRotationDeg: number;
  deltaX: number;
  deltaY: number;
  deltaRotationDeg: number;
  worldX: number;
  worldY: number;
  worldRotationDeg: number;
  world: Matrix2D;
  bindWorld: Matrix2D;
  inverseBind: Matrix2D;
  length: number;
  rotationLimits: [number, number] | null;
  translationLimits: [number, number] | null;
}

export interface EvaluatedMesh {
  id: string;
  implicit: boolean;
  deformationMode: DeformationMode;
  vertices: DeformedMeshVertex[];
  triangles: Array<[number, number, number]>;
  bindPose: boolean;
}

export interface EvaluatedRig {
  bones: Record<string, EvaluatedBone>;
  /** Vertex positions before/without skinning (includes mesh tracks); v0.10-compatible. */
  meshVertices: Record<string, { x: number; y: number }>;
  /** Post-skinning node-local vertex positions keyed by vertex id. */
  deformedVertices: Record<string, { x: number; y: number }>;
  /** Effective render mesh (stored or deterministic implicit rigid mesh). */
  mesh: EvaluatedMesh;
  /** Two-bone IK reachability results for active ik-chain constraints. */
  ik: Record<string, IkReachResult>;
}

export interface EvaluatedState {
  /** Requested time in seconds (unclamped). */
  time: number;
  clipId: string | null;
  /** Local sampling time clamped (non-loop) or wrapped (loop) into the clip duration. */
  clipTime: number;
  duration: number;
  frame: number;
  fps: number;
  loop: boolean;
  nodes: Record<string, EvaluatedNode>;
  rigs: Record<string, EvaluatedRig>;
  camera: OrbitSettings;
  /** Events up to the sampled clipTime, sorted by time then id. */
  events: AnimationEvent[];
}

export interface RigPlaybackValidation {
  ok: boolean;
  structuralOk: boolean;
  motionOk: boolean;
  finite: boolean;
  issues: string[];
  warnings: string[];
  changedBoneIds: string[];
  changedNodeIds: string[];
  sampledFrames: number;
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function bezierCoordinate(u: number, p1: number, p2: number): number {
  const inv = 1 - u;
  return 3 * inv * inv * u * p1 + 3 * inv * u * u * p2 + u * u * u;
}

/**
 * CSS-style cubic-bezier(x1,y1,x2,y2) easing for normalized progress 0..1.
 * Solves x(u)=progress monotonically with Newton + bisection fallback.
 */
export function cubicBezierEase(progress: number, bezier: [number, number, number, number]): number {
  const t = clamp(Number.isFinite(progress) ? progress : 0, 0, 1);
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  const x1 = clamp(bezier[0], 0, 1);
  const y1 = Number.isFinite(bezier[1]) ? bezier[1] : 0;
  const x2 = clamp(bezier[2], 0, 1);
  const y2 = Number.isFinite(bezier[3]) ? bezier[3] : 0;
  let u = t;
  for (let i = 0; i < 12; i++) {
    const x = bezierCoordinate(u, x1, x2) - t;
    if (Math.abs(x) < 1e-7) break;
    const inv = 1 - u;
    const dx = 3 * inv * inv * x1 + 6 * inv * u * (x2 - x1) + 3 * u * u * (1 - x2);
    if (Math.abs(dx) < 1e-7) break;
    const next = clamp(u - x / dx, 0, 1);
    if (Math.abs(next - u) < 1e-12) break;
    u = next;
  }
  if (Math.abs(bezierCoordinate(u, x1, x2) - t) > 1e-5) {
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 48; i++) {
      const mid = (lo + hi) / 2;
      const x = bezierCoordinate(mid, x1, x2);
      if (x < t) lo = mid;
      else hi = mid;
    }
    u = (lo + hi) / 2;
  }
  return bezierCoordinate(u, y1, y2);
}

function sampleTrack(keys: Keyframe[], time: number): number | boolean {
  if (keys.length === 0) throw new Error('Track has no keyframes.');
  if (time <= keys[0].time + 1e-12) return keys[0].value;
  const last = keys[keys.length - 1];
  if (time >= last.time - 1e-12) return last.value;
  let index = 0;
  while (index < keys.length - 1 && keys[index + 1].time <= time + 1e-12) index++;
  const k0 = keys[index];
  const k1 = keys[Math.min(keys.length - 1, index + 1)];
  if (index >= keys.length - 1 || k0.time === k1.time) return k0.value;
  if (typeof k0.value === 'boolean' || typeof k1.value === 'boolean') return k0.value;
  if (k0.interpolation === 'step') return k0.value;
  const segment = (time - k0.time) / (k1.time - k0.time);
  const progress = clamp(segment, 0, 1);
  const v0 = k0.value;
  const v1 = k1.value;
  if (k0.interpolation === 'bezier') {
    const ease = cubicBezierEase(progress, k0.bezier ?? [0.25, 0.1, 0.25, 1]);
    return v0 + (v1 - v0) * ease;
  }
  return v0 + (v1 - v0) * progress;
}

function localMatrixFor(transform: NodeTransform, pivot: { x: number; y: number }): Matrix2D {
  return nodeLocalMatrix({ transform, pivot });
}

function computeWorldBounds(matrix: Matrix2D, bounds: Rect): Rect {
  const corners = [
    transformPoint(matrix, { x: bounds.x, y: bounds.y }),
    transformPoint(matrix, { x: bounds.x + bounds.width, y: bounds.y }),
    transformPoint(matrix, { x: bounds.x, y: bounds.y + bounds.height }),
    transformPoint(matrix, { x: bounds.x + bounds.width, y: bounds.y + bounds.height }),
  ];
  const xs = corners.map((p) => p.x);
  const ys = corners.map((p) => p.y);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  const maxX = Math.max(...xs);
  const maxY = Math.max(...ys);
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

function multiply(m1: Matrix2D, m2: Matrix2D): Matrix2D {
  return {
    a: m1.a * m2.a + m1.c * m2.b,
    b: m1.b * m2.a + m1.d * m2.b,
    c: m1.a * m2.c + m1.c * m2.d,
    d: m1.b * m2.c + m1.d * m2.d,
    e: m1.a * m2.e + m1.c * m2.f + m1.e,
    f: m1.b * m2.e + m1.d * m2.f + m1.f,
  };
}

function findClip(scene: AnimationScene, clipId: string | null): AnimationClip | null {
  if (clipId === null) return null;
  const found = scene.clips.find((clip) => clip.id === clipId);
  if (!found) throw new Error(`Clip "${clipId}" does not exist.`);
  return found;
}

/**
 * Evaluate a scene at timeSec. Pass clipId=null for base scene values.
 * Loop clips wrap time deterministically; non-loop clips clamp to [0, duration].
 */
export function evaluateAnimation(scene: AnimationScene, clipId: string | null, timeSec: number): EvaluatedState {
  if (typeof timeSec !== 'number' || !Number.isFinite(timeSec)) throw new Error('Evaluation time must be a finite number.');
  const clip = findClip(scene, clipId);
  const duration = clip?.duration ?? 0;
  const fps = clip?.frameRate ?? scene.frameRate;
  const loop = clip?.loop ?? false;
  let clipTime = 0;
  if (clip) {
    if (clip.loop) clipTime = ((timeSec % clip.duration) + clip.duration) % clip.duration;
    else clipTime = clamp(timeSec, 0, clip.duration);
    if (clipTime >= clip.duration && clip.loop) clipTime = 0;
  }
  const nodes: Record<string, EvaluatedNode> = {};
  for (const node of scene.nodes) {
    const transform: NodeTransform = { ...node.transform };
    const pivot = { ...node.pivot };
    const local = localMatrixFor(transform, pivot);
    nodes[node.id] = {
      id: node.id,
      visible: node.visible,
      opacity: node.opacity,
      transform,
      pivot,
      local,
      worldMatrix: local,
      worldBounds: computeWorldBounds(local, node.bounds),
    };
  }
  const rigs: Record<string, EvaluatedRig> = {};
  for (const rig of scene.rigs) {
    const bones: Record<string, EvaluatedBone> = {};
    for (const bone of rig.bones) {
      bones[bone.id] = {
        x: bone.x,
        y: bone.y,
        rotationDeg: bone.rotationDeg,
        bindX: bone.bindX,
        bindY: bone.bindY,
        bindRotationDeg: bone.bindRotationDeg,
        deltaX: 0,
        deltaY: 0,
        deltaRotationDeg: 0,
        worldX: bone.bindX,
        worldY: bone.bindY,
        worldRotationDeg: bone.bindRotationDeg,
        world: { a: 1, b: 0, c: 0, d: 1, e: bone.bindX, f: bone.bindY },
        bindWorld: { a: 1, b: 0, c: 0, d: 1, e: bone.bindX, f: bone.bindY },
        inverseBind: { a: 1, b: 0, c: 0, d: 1, e: -bone.bindX, f: -bone.bindY },
        length: bone.length,
        rotationLimits: null,
        translationLimits: null,
      };
    }
    const meshVertices: Record<string, { x: number; y: number }> = {};
    for (const vertex of rig.mesh?.vertices ?? []) meshVertices[vertex.id] = { x: vertex.x, y: vertex.y };
    rigs[rig.id] = {
      bones,
      meshVertices,
      deformedVertices: {},
      mesh: { id: `mesh:pending:${rig.id}`, implicit: true, deformationMode: 'rigid', vertices: [], triangles: [], bindPose: true },
      ik: {},
    };
  }
  const camera: OrbitSettings = { ...scene.camera };
  const applyTrack = (track: AnimationTrack): void => {
    const value = sampleTrack(track.keys, clipTime);
    if (track.kind === 'camera') {
      if (typeof value !== 'number') throw new Error(`Camera track "${track.id}" must be numeric.`);
      (camera as unknown as Record<string, unknown>)[track.property] = value;
      return;
    }
    if (track.kind === 'transform' || track.kind === 'opacity' || track.kind === 'visibility') {
      const target = nodes[track.targetId];
      if (!target) throw new Error(`Track "${track.id}" targets missing node "${track.targetId}".`);
      if (track.kind === 'transform') {
        if (typeof value !== 'number') throw new Error(`Transform track "${track.id}" must be numeric.`);
        if (
          track.property === 'x' ||
          track.property === 'y' ||
          track.property === 'rotation' ||
          track.property === 'scaleX' ||
          track.property === 'scaleY'
        ) {
          target.transform[track.property] = value;
        }
      } else if (track.kind === 'opacity') {
        if (typeof value !== 'number') throw new Error(`Opacity track "${track.id}" must be numeric.`);
        target.opacity = clamp(value, 0, 1);
      } else {
        if (typeof value !== 'boolean') throw new Error(`Visibility track "${track.id}" must be boolean.`);
        target.visible = value;
      }
      return;
    }
    const rig = rigs[track.targetId];
    if (!rig) throw new Error(`Track "${track.id}" targets missing rig "${track.targetId}".`);
    if (track.kind === 'bone') {
      const match = /^bone:(.+):(rotationDeg|x|y)$/.exec(track.property);
      if (!match) throw new Error(`Bone track "${track.id}" has invalid property "${track.property}".`);
      const boneId = match[1].startsWith('bone:') ? match[1] : `bone:${match[1]}`;
      const bone = rig.bones[boneId];
      if (!bone) throw new Error(`Bone track "${track.id}" targets missing bone "${boneId}".`);
      if (typeof value !== 'number') throw new Error(`Bone track "${track.id}" must be numeric.`);
      if (match[2] === 'rotationDeg') bone.rotationDeg = value;
      else if (match[2] === 'x') bone.x = value;
      else bone.y = value;
      return;
    }
    const match = /^mesh:(.+):(x|y)$/.exec(track.property);
    if (!match) throw new Error(`Mesh track "${track.id}" has invalid property "${track.property}".`);
    const vertex = rig.meshVertices[match[1]];
    if (!vertex) throw new Error(`Mesh track "${track.id}" targets missing vertex "${match[1]}".`);
    if (typeof value !== 'number') throw new Error(`Mesh track "${track.id}" must be numeric.`);
    vertex[match[2] === 'x' ? 'x' : 'y'] = value;
  };
  if (clip) for (const track of clip.tracks) applyTrack(track);
  // Recompute local matrices and world transforms after track evaluation.
  const parentById = new Map(scene.nodes.map((n) => [n.id, n.parentId]));
  const boundsById = new Map(scene.nodes.map((n) => [n.id, n.bounds]));
  const worldCache = new Map<string, Matrix2D>();
  const computeWorld = (id: string, stack: Set<string>): Matrix2D => {
    const cached = worldCache.get(id);
    if (cached) return cached;
    if (stack.has(id)) throw new Error('Scene node parent chain contains a cycle.');
    const node = nodes[id];
    if (!node) throw new Error(`Node "${id}" does not exist.`);
    stack.add(id);
    node.local = localMatrixFor(node.transform, node.pivot);
    const parentId = parentById.get(id) ?? null;
    node.worldMatrix = parentId ? multiply(computeWorld(parentId, stack), node.local) : node.local;
    node.worldBounds = computeWorldBounds(node.worldMatrix, boundsById.get(id) ?? { x: 0, y: 0, width: 0, height: 0 });
    stack.delete(id);
    worldCache.set(id, node.worldMatrix);
    return node.worldMatrix;
  };
  for (const node of scene.nodes) computeWorld(node.id, new Set());
  const sanitizedCamera = sanitizeOrbitCamera(camera);
  // Evaluate final hierarchical skeleton, constraints, IK and weighted skinning
  // after all tracks and node world transforms have been sampled.
  const nodeById = new Map(scene.nodes.map((node) => [node.id, node]));
  for (const rigDef of scene.rigs) {
    const nodeDef = nodeById.get(rigDef.nodeId);
    if (!nodeDef) throw new Error(`Rig "${rigDef.id}" targets missing node "${rigDef.nodeId}".`);
    const evaluatedRig = rigs[rigDef.id];
    const poseValues: Record<string, { x: number; y: number; rotationDeg: number }> = {};
    for (const bone of rigDef.bones) {
      const pose = evaluatedRig.bones[bone.id];
      poseValues[bone.id] = { x: pose.x, y: pose.y, rotationDeg: pose.rotationDeg };
    }
    const overrides: Record<string, { x: number; y: number }> = {};
    for (const vertex of rigDef.mesh?.vertices ?? []) {
      const current = evaluatedRig.meshVertices[vertex.id];
      if (current) overrides[vertex.id] = current;
    }
    // Resolve Stay in Place semantic handles to node-local IK targets using the
    // current evaluated node transform. This keeps planted contacts fixed in
    // scene/source pixels when the character node moves or rotates.
    const profile = scene.motionProfiles.find((item) => item.rigId === rigDef.id);
    let effectiveRigDef = rigDef;
    if (profile && profile.handles.some((handle) => handle.stayInPlace && handle.contactAnchor)) {
      const nodeWorld = nodes[rigDef.nodeId]?.worldMatrix;
      if (nodeWorld) {
        const inverseNode = invertMatrix(nodeWorld);
        const pinnedByConstraint = new Map<string, { x: number; y: number }>();
        for (const handle of profile.handles) {
          if (!handle.stayInPlace || !handle.contactAnchor || !handle.targetSocketId || !handle.boneId) continue;
          const local = transformPoint(inverseNode, handle.contactAnchor);
          const constraint = rigDef.constraints.find(
            (item) => item.type === 'ik-chain' && item.boneId === handle.boneId && item.targetSocketId === handle.targetSocketId,
          );
          if (constraint) pinnedByConstraint.set(constraint.id, local);
        }
        if (pinnedByConstraint.size > 0) {
          effectiveRigDef = {
            ...rigDef,
            constraints: rigDef.constraints.map((constraint) => {
              const pinned = pinnedByConstraint.get(constraint.id);
              return pinned ? { ...constraint, targetX: pinned.x, targetY: pinned.y } : constraint;
            }),
          };
        }
      }
    }
    const skeletal = evaluateSkeleton(effectiveRigDef, nodeDef, poseValues, { vertexOverrides: overrides });
    for (const bone of rigDef.bones) {
      const world = skeletal.bones[bone.id] as BoneWorldTransform | undefined;
      const target = evaluatedRig.bones[bone.id];
      if (!world || !target) continue;
      target.bindX = world.bindX;
      target.bindY = world.bindY;
      target.bindRotationDeg = world.bindRotationDeg;
      target.deltaX = world.deltaX;
      target.deltaY = world.deltaY;
      target.deltaRotationDeg = world.deltaRotationDeg;
      target.worldX = world.worldX;
      target.worldY = world.worldY;
      target.worldRotationDeg = world.worldRotationDeg;
      target.world = world.world;
      target.bindWorld = world.bindWorld;
      target.inverseBind = world.inverseBind;
      target.length = world.length;
      target.rotationLimits = world.rotationLimits;
      target.translationLimits = world.translationLimits;
    }
    const deformedVertices: Record<string, { x: number; y: number }> = {};
    for (const vertex of skeletal.deformed) {
      deformedVertices[vertex.id] = { x: vertex.x, y: vertex.y };
    }
    evaluatedRig.deformedVertices = deformedVertices;
    evaluatedRig.mesh = {
      id: skeletal.mesh.id,
      implicit: skeletal.implicitMesh,
      deformationMode: skeletal.mesh.deformationMode,
      vertices: skeletal.deformed,
      triangles: skeletal.mesh.triangles.map((triangle) => [...triangle] as [number, number, number]),
      bindPose: skeletal.bindPose,
    };
    evaluatedRig.ik = skeletal.ikResults;
  }
  const events = clip
    ? clip.events.filter((event) => event.time <= clipTime + 1e-9).sort((a, b) => a.time - b.time || a.id.localeCompare(b.id))
    : [];
  return {
    time: timeSec,
    clipId: clip?.id ?? null,
    clipTime,
    duration,
    frame: clip ? Math.round(clipTime * clip.frameRate) : 0,
    fps,
    loop,
    nodes,
    rigs,
    camera: sanitizedCamera,
    events,
  };
}

export function evaluateAtFrame(scene: AnimationScene, clipId: string | null, frame: number, fps?: number): EvaluatedState {
  if (typeof frame !== 'number' || !Number.isFinite(frame)) throw new Error('Frame number must be a finite number.');
  const clip = findClip(scene, clipId);
  const rate = fps ?? clip?.frameRate ?? scene.frameRate;
  if (typeof rate !== 'number' || !Number.isFinite(rate) || rate <= 0) throw new Error('Sampling fps must be a positive finite number.');
  const state = evaluateAnimation(scene, clipId, frame / rate);
  return { ...state, frame, fps: rate };
}

function allEvaluatedNumbersFinite(state: EvaluatedState): boolean {
  for (const node of Object.values(state.nodes)) {
    if (
      !Number.isFinite(node.transform.x) ||
      !Number.isFinite(node.transform.y) ||
      !Number.isFinite(node.transform.rotation) ||
      !Number.isFinite(node.transform.scaleX) ||
      !Number.isFinite(node.transform.scaleY) ||
      !Number.isFinite(node.opacity) ||
      !Number.isFinite(node.worldBounds.x) ||
      !Number.isFinite(node.worldBounds.y) ||
      !Number.isFinite(node.worldBounds.width) ||
      !Number.isFinite(node.worldBounds.height)
    ) {
      return false;
    }
  }
  for (const rig of Object.values(state.rigs)) {
    for (const bone of Object.values(rig.bones)) {
      if (!Number.isFinite(bone.x) || !Number.isFinite(bone.y) || !Number.isFinite(bone.rotationDeg)) return false;
      if (
        !Number.isFinite(bone.worldX) ||
        !Number.isFinite(bone.worldY) ||
        !Number.isFinite(bone.worldRotationDeg) ||
        !Number.isFinite(bone.world.a) ||
        !Number.isFinite(bone.world.f)
      ) {
        return false;
      }
    }
    for (const vertex of Object.values(rig.meshVertices)) {
      if (!Number.isFinite(vertex.x) || !Number.isFinite(vertex.y)) return false;
    }
    for (const vertex of rig.mesh.vertices) {
      if (!Number.isFinite(vertex.x) || !Number.isFinite(vertex.y) || !Number.isFinite(vertex.bindX) || !Number.isFinite(vertex.bindY)) {
        return false;
      }
    }
    for (const ik of Object.values(rig.ik)) {
      if (!Number.isFinite(ik.errorPx) || !Number.isFinite(ik.requested.x) || !Number.isFinite(ik.requested.y)) return false;
    }
  }
  const camera = state.camera as unknown as Record<string, unknown>;
  for (const value of Object.values(camera)) {
    if (typeof value === 'number' && !Number.isFinite(value)) return false;
  }
  return true;
}

/**
 * Rig-C-inspired combined gate: structural rig validation AND sampled playback
 * inspection. A structurally valid rig whose clip does not visibly move anything
 * fails motion validation.
 */
export function validateRigPlayback(
  scene: AnimationScene,
  rigId: string,
  clipId: string | null,
  options: { samples?: number } = {},
): RigPlaybackValidation {
  const rig = scene.rigs.find((r) => r.id === rigId);
  const structural = rig ? validateRig(rig, scene) : { ok: false, errors: [`Rig "${rigId}" does not exist.`], warnings: [] };
  const issues: string[] = [...structural.errors];
  const warnings = [...structural.warnings];
  if (!rig) {
    return {
      ok: false,
      structuralOk: false,
      motionOk: false,
      finite: true,
      issues,
      warnings,
      changedBoneIds: [],
      changedNodeIds: [],
      sampledFrames: 0,
    };
  }
  let clip: AnimationClip | null = null;
  try {
    clip = findClip(scene, clipId);
  } catch (err) {
    issues.push(err instanceof Error ? err.message : String(err));
  }
  if (!clip && clipId !== null) {
    return {
      ok: false,
      structuralOk: structural.ok,
      motionOk: false,
      finite: true,
      issues,
      warnings,
      changedBoneIds: [],
      changedNodeIds: [],
      sampledFrames: 0,
    };
  }
  const samples = Math.max(2, Math.min(120, Math.round(options.samples ?? 8)));
  const duration = clip?.duration ?? 0;
  const base = evaluateAnimation(scene, null, 0);
  const changedBones = new Set<string>();
  const changedNodes = new Set<string>();
  let finite = true;
  let stateCount = 0;
  for (let i = 0; i < samples; i++) {
    const time = clip ? (duration * i) / (samples - 1) : 0;
    let state: EvaluatedState;
    try {
      state = evaluateAnimation(scene, clipId, time);
    } catch (err) {
      issues.push(err instanceof Error ? err.message : String(err));
      finite = false;
      continue;
    }
    stateCount++;
    if (!allEvaluatedNumbersFinite(state)) finite = false;
    for (const node of Object.values(state.nodes)) {
      const original = base.nodes[node.id];
      if (!original) continue;
      if (
        node.transform.x !== original.transform.x ||
        node.transform.y !== original.transform.y ||
        node.transform.rotation !== original.transform.rotation ||
        node.transform.scaleX !== original.transform.scaleX ||
        node.transform.scaleY !== original.transform.scaleY ||
        node.opacity !== original.opacity ||
        node.visible !== original.visible
      ) {
        changedNodes.add(node.id);
      }
    }
    const evaluatedRig = state.rigs[rigId];
    if (evaluatedRig) {
      for (const bone of rig.bones) {
        const current = evaluatedRig.bones[bone.id];
        if (current && (current.x !== bone.x || current.y !== bone.y || current.rotationDeg !== bone.rotationDeg)) {
          changedBones.add(bone.id);
        }
      }
    }
  }
  if (!finite) issues.push('Evaluated transforms contain non-finite values.');
  const relevantTracks = clip ? clip.tracks.filter((track) => track.targetId === rigId || track.targetId === rig.nodeId) : [];
  if (clip && relevantTracks.length === 0) {
    issues.push('Clip does not animate this rig or its node.');
  } else if (clip && changedBones.size === 0 && changedNodes.size === 0) {
    issues.push('Clip tracks exist but do not visibly change the rig or node across sampled frames.');
  }
  if (changedBones.size === 0 && clip?.tracks.some((track) => track.kind === 'bone' && track.targetId === rigId)) {
    warnings.push('Bone tracks do not change any bone from its bind value over the sampled frames.');
  }
  const structuralOk = structural.ok;
  const motionOk = issues.length === 0 && finite;
  return {
    ok: structuralOk && motionOk,
    structuralOk,
    motionOk,
    finite,
    issues,
    warnings,
    changedBoneIds: [...changedBones].sort(),
    changedNodeIds: [...changedNodes].sort(),
    sampledFrames: stateCount,
  };
}

export function evaluateCameraPoseAt(scene: AnimationScene, clipId: string | null, timeSec: number): OrbitSettings {
  return evaluateAnimation(scene, clipId, timeSec).camera;
}
