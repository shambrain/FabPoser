// Pure rig-editing operations for the v0.11 Animation Lab.
// Every function returns a newly sanitized scene and never mutates its input.

import {
  ID_PATTERN,
  sanitizeAnimationScene,
  type AnimationScene,
  type Bone,
  type ObjectNode,
  type Rig,
  type RigConstraint,
  type RigMesh,
  type RigMeshVertex,
} from './sceneGraph';
import { buildRigMesh, validateRig } from './rigTemplates';
import { normalizeWeightList } from './skeletal';

const DEG_TO_RAD = Math.PI / 180;

function requireFinite(value: number, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`${label} must be a finite number.`);
  return value;
}

function cloneRig(rig: Rig): Rig {
  return {
    ...rig,
    bones: rig.bones.map((b) => ({ ...b })),
    joints: rig.joints.map((j) => ({ ...j })),
    constraints: rig.constraints.map((c) => ({ ...c })),
    ikChains: rig.ikChains.map((c) => ({ ...c, boneIds: [...c.boneIds] })),
    sockets: rig.sockets.map((s) => ({ ...s })),
    pins: rig.pins.map((p) => ({ ...p })),
    attachments: [...rig.attachments],
    bindPose: rig.bindPose.map((p) => ({ ...p })),
    mesh: rig.mesh
      ? {
          ...rig.mesh,
          vertices: rig.mesh.vertices.map((v) => ({ ...v, weights: v.weights.map((w) => ({ ...w })) })),
          triangles: rig.mesh.triangles.map((t) => [...t] as [number, number, number]),
        }
      : null,
  };
}

function findRig(scene: AnimationScene, rigId: string): { rig: Rig; node: ObjectNode } {
  const rig = scene.rigs.find((r) => r.id === rigId);
  if (!rig) throw new Error(`Rig "${rigId}" does not exist.`);
  const node = scene.nodes.find((n) => n.id === rig.nodeId);
  if (!node) throw new Error(`Rig "${rigId}" targets missing node "${rig.nodeId}".`);
  return { rig, node };
}

function withRig(scene: AnimationScene, rigId: string, update: (rig: Rig) => Rig): AnimationScene {
  const rig = scene.rigs.find((r) => r.id === rigId);
  if (!rig) throw new Error(`Rig "${rigId}" does not exist.`);
  const nextRig = update(cloneRig(rig));
  return sanitizeAnimationScene({ ...scene, rigs: scene.rigs.map((r) => (r.id === rigId ? nextRig : r)) });
}

function descendantsOf(rig: Rig, boneId: string): string[] {
  const out: string[] = [];
  let changed = true;
  while (changed) {
    changed = false;
    for (const bone of rig.bones) {
      if (!bone.parentId || !bone.id) continue;
      if (bone.id === boneId || out.includes(bone.id)) continue;
      if (bone.parentId === boneId || out.includes(bone.parentId)) {
        out.push(bone.id);
        changed = true;
      }
    }
  }
  return out;
}

function uniqueConstraintId(rig: Rig, base: string): string {
  let candidate = base.slice(0, 140);
  if (!ID_PATTERN.test(candidate)) candidate = `constraint:${candidate}`.slice(0, 140);
  let counter = 2;
  while (rig.constraints.some((c) => c.id === candidate)) {
    candidate = `${base.slice(0, 130)}-${counter++}`;
  }
  return candidate;
}

function uniqueBoneId(rig: Rig, requested?: string): string {
  if (requested !== undefined) {
    if (!ID_PATTERN.test(requested)) throw new Error('Bone id is invalid.');
    if (rig.bones.some((b) => b.id === requested)) throw new Error(`Bone "${requested}" already exists.`);
    return requested;
  }
  let counter = 1;
  let candidate = `bone:new-${counter}`;
  while (rig.bones.some((b) => b.id === candidate)) candidate = `bone:new-${++counter}`;
  return candidate;
}

function uniqueJointId(rig: Rig, boneId: string): string {
  const suffix = boneId.replace(/^bone:/, '');
  let candidate = `joint:${suffix}`;
  let counter = 2;
  while (rig.joints.some((j) => j.id === candidate)) candidate = `joint:${suffix}-${counter++}`;
  return candidate;
}

function assertBone(rig: Rig, boneId: string): Bone {
  const bone = rig.bones.find((b) => b.id === boneId);
  if (!bone) throw new Error(`Bone "${boneId}" does not exist.`);
  return bone;
}

function assertNoCycle(rig: Rig, boneId: string, newParentId: string | null): void {
  if (newParentId === null) return;
  if (newParentId === boneId) throw new Error('A bone cannot parent itself.');
  if (!rig.bones.some((b) => b.id === newParentId)) throw new Error(`Parent bone "${newParentId}" does not exist.`);
  const seen = new Set<string>([boneId]);
  let cursor: string | null = newParentId;
  while (cursor) {
    if (seen.has(cursor)) throw new Error('Reparenting would create a bone hierarchy cycle.');
    seen.add(cursor);
    cursor = rig.bones.find((b) => b.id === cursor)?.parentId ?? null;
  }
}

export interface CreateBoneOptions {
  boneId?: string;
  name?: string;
  parentId?: string | null;
  x?: number;
  y?: number;
  rotationDeg?: number;
  length?: number;
}

/** Create a new editable bone (bind and pose initially aligned). */
export function createBone(scene: AnimationScene, rigId: string, options: CreateBoneOptions = {}): AnimationScene {
  const { rig, node } = findRig(scene, rigId);
  if (rig.bones.length >= 256) throw new Error('Rig bone limit reached.');
  const parentId = options.parentId ?? null;
  if (parentId !== null) assertBone(rig, parentId);
  const parent = parentId ? rig.bones.find((b) => b.id === parentId)! : null;
  const bounds = node.bounds;
  const minSide = Math.max(1, Math.min(Math.max(1, bounds.width), Math.max(1, bounds.height)));
  const id = uniqueBoneId(rig, options.boneId);
  let defaultX = bounds.x + bounds.width / 2;
  let defaultY = bounds.y + bounds.height / 2;
  if (parent) {
    defaultX = parent.bindX + Math.cos(parent.bindRotationDeg * DEG_TO_RAD) * Math.max(parent.length, 8);
    defaultY = parent.bindY + Math.sin(parent.bindRotationDeg * DEG_TO_RAD) * Math.max(parent.length, 8);
  }
  const x = options.x === undefined ? defaultX : requireFinite(options.x, 'Bone x');
  const y = options.y === undefined ? defaultY : requireFinite(options.y, 'Bone y');
  const rotationDeg =
    options.rotationDeg === undefined
      ? requireFinite(parent?.bindRotationDeg ?? 0, 'Bone rotation')
      : requireFinite(options.rotationDeg, 'Bone rotation');
  const length = options.length === undefined ? Math.max(8, minSide * 0.1) : requireFinite(options.length, 'Bone length');
  if (length <= 0) throw new Error('Bone length must be positive.');
  const name = (options.name?.trim() || `Bone ${rig.bones.length + 1}`).slice(0, 120);
  const bone: Bone = {
    id,
    name,
    parentId,
    length,
    x,
    y,
    rotationDeg,
    bindX: x,
    bindY: y,
    bindRotationDeg: rotationDeg,
  };
  return withRig(scene, rigId, (next) => {
    next.bones.push(bone);
    next.joints.push({ id: uniqueJointId(next, id), name: `${name} Joint`, x, y, boneId: id });
    return next;
  });
}

/** Reparenting preserves bind geometry and rejects self/descendant/cycles. */
export function reparentBone(scene: AnimationScene, rigId: string, boneId: string, newParentId: string | null): AnimationScene {
  return withRig(scene, rigId, (rig) => {
    assertBone(rig, boneId);
    assertNoCycle(rig, boneId, newParentId);
    return { ...rig, bones: rig.bones.map((bone) => (bone.id === boneId ? { ...bone, parentId: newParentId } : bone)) };
  });
}

/** Rename a bone and its joint for readable hierarchy. */
export function renameBone(scene: AnimationScene, rigId: string, boneId: string, name: string): AnimationScene {
  const clean = name.trim().slice(0, 120);
  if (!clean) throw new Error('Bone name cannot be empty.');
  return withRig(scene, rigId, (rig) => {
    assertBone(rig, boneId);
    return {
      ...rig,
      bones: rig.bones.map((bone) => (bone.id === boneId ? { ...bone, name: clean } : bone)),
      joints: rig.joints.map((joint) => (joint.boneId === boneId ? { ...joint, name: `${clean} Joint` } : joint)),
    };
  });
}

/**
 * Move a bone's joint/pivot. By default descendants and attached sockets/pins
 * move rigidly with it so relative rig geometry stays intact; mesh bind vertices
 * stay unchanged and the bind pose remains visually identical.
 */
export function moveBoneJoint(
  scene: AnimationScene,
  rigId: string,
  boneId: string,
  x: number,
  y: number,
  options: { includeDescendants?: boolean } = {},
): AnimationScene {
  const targetX = requireFinite(x, 'Joint x');
  const targetY = requireFinite(y, 'Joint y');
  return withRig(scene, rigId, (rig) => {
    const bone = assertBone(rig, boneId);
    const moved = new Set<string>([boneId, ...(options.includeDescendants === false ? [] : descendantsOf(rig, boneId))]);
    if (moved.size > 128) throw new Error('Joint move would affect too many bones.');
    const dx = targetX - bone.bindX;
    const dy = targetY - bone.bindY;
    if (Math.abs(dx) < 1e-12 && Math.abs(dy) < 1e-12) return rig;
    return {
      ...rig,
      bones: rig.bones.map((b) =>
        moved.has(b.id)
          ? {
              ...b,
              x: requireFinite(b.x + dx, 'Pose x'),
              y: requireFinite(b.y + dy, 'Pose y'),
              bindX: b.bindX + dx,
              bindY: b.bindY + dy,
            }
          : b,
      ),
      joints: rig.joints.map((j) => (moved.has(j.boneId) ? { ...j, x: j.x + dx, y: j.y + dy } : j)),
      sockets: rig.sockets.map((s) => (s.boneId && moved.has(s.boneId) ? { ...s, x: s.x + dx, y: s.y + dy } : s)),
      pins: rig.pins.map((p) => (p.boneId && moved.has(p.boneId) ? { ...p, x: p.x + dx, y: p.y + dy } : p)),
    };
  });
}

/** Set current pose values for a bone (animated/direct-manipulation pose). */
export function setBonePose(
  scene: AnimationScene,
  rigId: string,
  boneId: string,
  patch: Partial<{ x: number; y: number; rotationDeg: number }>,
): AnimationScene {
  return withRig(scene, rigId, (rig) => {
    assertBone(rig, boneId);
    return {
      ...rig,
      bones: rig.bones.map((bone) => {
        if (bone.id !== boneId) return bone;
        return {
          ...bone,
          x: patch.x === undefined ? bone.x : requireFinite(patch.x, 'Bone x'),
          y: patch.y === undefined ? bone.y : requireFinite(patch.y, 'Bone y'),
          rotationDeg: patch.rotationDeg === undefined ? bone.rotationDeg : requireFinite(patch.rotationDeg, 'Bone rotation'),
        };
      }),
    };
  });
}

/** Reset all bones (or selected bones) to their bind pose and optionally IK targets. */
export function resetRigPose(
  scene: AnimationScene,
  rigId: string,
  options: { boneIds?: string[]; includeIkTargets?: boolean } = {},
): AnimationScene {
  return withRig(scene, rigId, (rig) => {
    const filter = options.boneIds ? new Set(options.boneIds) : null;
    for (const id of options.boneIds ?? []) assertBone(rig, id);
    const socketById = new Map(rig.sockets.map((s) => [s.id, s]));
    return {
      ...rig,
      bones: rig.bones.map((bone) =>
        !filter || filter.has(bone.id) ? { ...bone, x: bone.bindX, y: bone.bindY, rotationDeg: bone.bindRotationDeg } : bone,
      ),
      constraints:
        options.includeIkTargets === false
          ? rig.constraints
          : rig.constraints.map((constraint) => {
              if (constraint.type !== 'ik-chain' || !constraint.targetSocketId) return constraint;
              const socket = socketById.get(constraint.targetSocketId);
              if (!socket) return constraint;
              return { ...constraint, targetX: socket.x, targetY: socket.y };
            }),
    };
  });
}

/**
 * Remove a bone safely: rejects bones with children, remaps orphaned vertex
 * weights to the parent/first remaining bone, removes dangling constraints/chains
 * and bone tracks, and detaches sockets/pins without deleting the rig.
 */
export function removeBone(scene: AnimationScene, rigId: string, boneId: string): AnimationScene {
  const { rig } = findRig(scene, rigId);
  const bone = assertBone(rig, boneId);
  if (bone.parentId === null && rig.bones.length === 1) throw new Error('A rig must keep at least one bone.');
  const children = rig.bones.filter((b) => b.parentId === boneId);
  if (children.length > 0) {
    throw new Error(`Bone "${boneId}" has child bones (${children.map((c) => c.id).join(', ')}); reparent or remove them first.`);
  }
  const remaining = rig.bones.filter((b) => b.id !== boneId);
  if (remaining.length === 0) throw new Error('A rig must keep at least one bone.');
  const fallbackBone = (bone.parentId && remaining.find((b) => b.id === bone.parentId)?.id) || remaining[0].id;
  const nextRig = cloneRig(rig);
  nextRig.bones = nextRig.bones.filter((b) => b.id !== boneId);
  nextRig.joints = nextRig.joints.filter((j) => j.boneId !== boneId);
  nextRig.ikChains = nextRig.ikChains.filter((chain) => !chain.boneIds.includes(boneId));
  nextRig.constraints = nextRig.constraints.filter((c) => {
    if (c.boneId === boneId || c.targetBoneId === boneId) return false;
    if (c.type !== 'ik-chain') return true;
    // Drop enabled IK constraints whose chain was removed or is no longer valid.
    return nextRig.ikChains.some(
      (chain) =>
        chain.boneIds.length === 2 && chain.boneIds[0] === c.boneId && (chain.targetSocketId ?? null) === (c.targetSocketId ?? null),
    );
  });
  nextRig.sockets = nextRig.sockets.map((s) => (s.boneId === boneId ? { ...s, boneId: null } : s));
  nextRig.pins = nextRig.pins.map((p) => (p.boneId === boneId ? { ...p, boneId: null } : p));
  if (nextRig.mesh) {
    nextRig.mesh = {
      ...nextRig.mesh,
      vertices: nextRig.mesh.vertices.map((vertex) => {
        const filtered = vertex.weights.filter((w) => w.boneId !== boneId);
        const weights = filtered.length > 0 ? normalizeWeightList(filtered, 8) : [{ boneId: fallbackBone, weight: 1 }];
        return { ...vertex, weights };
      }),
    };
  }
  const boneTrackPattern = /^bone:(.+):(rotationDeg|x|y)$/;
  const cleanedClips = scene.clips.map((clip) => ({
    ...clip,
    tracks: clip.tracks.filter((track) => {
      if (track.kind !== 'bone' || track.targetId !== rigId) return true;
      const match = boneTrackPattern.exec(track.property);
      if (!match) return true;
      const resolved = match[1].startsWith('bone:') ? match[1] : `bone:${match[1]}`;
      return resolved !== boneId;
    }),
  }));
  const remainingBoneIds = new Set(nextRig.bones.map((bone) => bone.id));
  const remainingSockets = new Set(nextRig.sockets.map((socket) => socket.id));
  const motionProfiles = scene.motionProfiles.flatMap((profile) => {
    if (profile.rigId !== rigId) return [profile];
    const handles = profile.handles.filter((handle) => {
      if (handle.boneId && !remainingBoneIds.has(handle.boneId)) return false;
      if (handle.targetSocketId && !remainingSockets.has(handle.targetSocketId)) return false;
      if (handle.chainId) {
        const chain = nextRig.ikChains.find((item) => item.id === handle.chainId);
        if (!chain) return false;
        if (handle.solver === 'two-bone-ik') {
          if (chain.boneIds.length !== 2 || chain.boneIds[0] !== handle.boneId || chain.targetSocketId !== handle.targetSocketId) {
            return false;
          }
        }
      }
      return true;
    });
    return handles.length > 0 ? [{ ...profile, handles }] : [];
  });
  return sanitizeAnimationScene({
    ...scene,
    rigs: scene.rigs.map((r) => (r.id === rigId ? nextRig : r)),
    motionProfiles,
    clips: cleanedClips,
  });
}

/** Create, update or remove the rotation-limit constraint for one bone. */
export function setBoneRotationLimit(
  scene: AnimationScene,
  rigId: string,
  boneId: string,
  limits: { minDeg: number; maxDeg: number } | null,
): AnimationScene {
  return withRig(scene, rigId, (rig) => {
    assertBone(rig, boneId);
    if (limits === null) {
      return { ...rig, constraints: rig.constraints.filter((c) => !(c.boneId === boneId && c.type === 'rotation-limit')) };
    }
    const minDeg = requireFinite(limits.minDeg, 'Rotation limit min');
    const maxDeg = requireFinite(limits.maxDeg, 'Rotation limit max');
    if (minDeg > maxDeg) throw new Error('Rotation limit minDeg must not exceed maxDeg.');
    if (Math.abs(minDeg) > 360 || Math.abs(maxDeg) > 360) throw new Error('Rotation limits must stay within ±360 degrees.');
    const existing = rig.constraints.find((c) => c.boneId === boneId && c.type === 'rotation-limit');
    if (existing) {
      return {
        ...rig,
        constraints: rig.constraints.map((c) => (c.id === existing.id ? { ...c, minDeg, maxDeg } : c)),
      };
    }
    const constraint: RigConstraint = {
      id: uniqueConstraintId(rig, `limit:${boneId.replace(/^bone:/, '')}`),
      type: 'rotation-limit',
      boneId,
      minDeg,
      maxDeg,
    };
    return { ...rig, constraints: [...rig.constraints, constraint] };
  });
}

export function setBoneTranslationLimit(
  scene: AnimationScene,
  rigId: string,
  boneId: string,
  limits: { minValue: number; maxValue: number } | null,
): AnimationScene {
  return withRig(scene, rigId, (rig) => {
    assertBone(rig, boneId);
    if (limits === null) {
      return { ...rig, constraints: rig.constraints.filter((c) => !(c.boneId === boneId && c.type === 'translation-limit')) };
    }
    const minValue = requireFinite(limits.minValue, 'Translation limit min');
    const maxValue = requireFinite(limits.maxValue, 'Translation limit max');
    if (minValue > maxValue) throw new Error('Translation limit minValue must not exceed maxValue.');
    const existing = rig.constraints.find((c) => c.boneId === boneId && c.type === 'translation-limit');
    if (existing) {
      return {
        ...rig,
        constraints: rig.constraints.map((c) => (c.id === existing.id ? { ...c, minValue, maxValue } : c)),
      };
    }
    return {
      ...rig,
      constraints: [
        ...rig.constraints,
        {
          id: uniqueConstraintId(rig, `translate:${boneId.replace(/^bone:/, '')}`),
          type: 'translation-limit',
          boneId,
          minValue,
          maxValue,
        },
      ],
    };
  });
}

/** Switch deformation mode, creating/rebuilding or removing the stored mesh. */
export function setRigMode(
  scene: AnimationScene,
  rigId: string,
  mode: Rig['mode'],
  options: { meshResolution?: number } = {},
): AnimationScene {
  if (mode !== 'rigid-cutout' && mode !== 'hybrid' && mode !== 'weighted-mesh') throw new Error('Rig mode is invalid.');
  const { node } = findRig(scene, rigId);
  return withRig(scene, rigId, (rig) => {
    const deformationMode: RigMesh['deformationMode'] = mode === 'rigid-cutout' ? 'rigid' : mode === 'hybrid' ? 'hybrid' : 'weighted';
    // Switching to rigid-cutout renders the implicit rigid grid but preserves any
    // stored mesh and manual weights so switching back is non-destructive.
    if (mode === 'rigid-cutout') return { ...rig, mode };
    let mesh = rig.mesh;
    if (!mesh) {
      mesh = buildRigMesh(rigId, node, rig.bones, mode, options.meshResolution ?? 8);
    } else {
      mesh = { ...mesh, deformationMode };
    }
    return { ...rig, mode, mesh };
  });
}

/** Rebuild a stored mesh grid from current bone positions (discards custom weights). */
export function rebuildRigMesh(scene: AnimationScene, rigId: string, resolution = 8): AnimationScene {
  const { node } = findRig(scene, rigId);
  return withRig(scene, rigId, (rig) => {
    if (rig.mode === 'rigid-cutout') throw new Error('Rigid cutout uses an implicit rigid mesh; switch mode to rebuild a stored mesh.');
    return { ...rig, mesh: buildRigMesh(rigId, node, rig.bones, rig.mode, resolution) };
  });
}

function segmentDistance(bone: Bone, x: number, y: number): number {
  const dx = Math.cos(bone.bindRotationDeg * DEG_TO_RAD) * bone.length;
  const dy = Math.sin(bone.bindRotationDeg * DEG_TO_RAD) * bone.length;
  const len2 = dx * dx + dy * dy;
  let t = 0;
  if (len2 > 1e-9) t = Math.max(0, Math.min(1, ((x - bone.bindX) * dx + (y - bone.bindY) * dy) / len2));
  const cx = bone.bindX + dx * t;
  const cy = bone.bindY + dy * t;
  return Math.hypot(x - cx, y - cy);
}

/** Recompute proximity-based blend weights for the current stored mesh vertices. */
export function regenerateProximityWeights(scene: AnimationScene, rigId: string, maxInfluences = 2): AnimationScene {
  return withRig(scene, rigId, (rig) => {
    if (!rig.mesh) throw new Error('Rig has no stored mesh; switch to Hybrid or Weighted mesh first.');
    const influences = Math.max(1, Math.min(4, Math.round(maxInfluences)));
    const vertices = rig.mesh.vertices.map((vertex) => {
      const nearest = rig.bones
        .map((bone) => ({ bone, d: segmentDistance(bone, vertex.x, vertex.y) }))
        .sort((a, b) => a.d - b.d || a.bone.id.localeCompare(b.bone.id))
        .slice(0, Math.min(influences, rig.bones.length));
      const raw = nearest.map((entry) => ({ boneId: entry.bone.id, weight: 1 / Math.max(1e-3, entry.d) ** 2 }));
      return { ...vertex, weights: normalizeWeightList(raw, 8) };
    });
    return { ...rig, mesh: { ...rig.mesh, vertices } };
  });
}

/** Set one bone weight on one mesh vertex; zero removes that influence. */
export function setVertexWeight(scene: AnimationScene, rigId: string, vertexId: string, boneId: string, weight: number): AnimationScene {
  const value = requireFinite(weight, 'Vertex weight');
  if (value < 0 || value > 1) throw new Error('Vertex weight must be between 0 and 1.');
  return withRig(scene, rigId, (rig) => {
    assertBone(rig, boneId);
    if (!rig.mesh) throw new Error('Rig has no stored mesh; switch to Hybrid or Weighted mesh first.');
    const target = rig.mesh.vertices.find((v) => v.id === vertexId);
    if (!target) throw new Error(`Mesh vertex "${vertexId}" does not exist.`);
    const others = target.weights.filter((w) => w.boneId !== boneId);
    if (value === 0) {
      if (others.length === 0) throw new Error('A vertex must keep at least one positive bone influence.');
      const weights = normalizeWeightList(others, 8);
      return withVertexWeights(rig, vertexId, weights);
    }
    const merged = [...others, { boneId, weight: value }];
    if (merged.length > 8) throw new Error('A vertex supports at most 8 bone influences.');
    return withVertexWeights(rig, vertexId, normalizeWeightList(merged, 8));
  });
}

function withVertexWeights(rig: Rig, vertexId: string, weights: RigMeshVertex['weights']): Rig {
  if (!rig.mesh) return rig;
  return {
    ...rig,
    mesh: {
      ...rig.mesh,
      vertices: rig.mesh.vertices.map((v) => (v.id === vertexId ? { ...v, weights } : v)),
    },
  };
}

/** Normalize every mesh vertex, rejecting empty/negative influence corruption. */
export function normalizeAllRigWeights(scene: AnimationScene, rigId: string): AnimationScene {
  return withRig(scene, rigId, (rig) => {
    if (!rig.mesh) throw new Error('Rig has no stored mesh; switch to Hybrid or Weighted mesh first.');
    return {
      ...rig,
      mesh: {
        ...rig.mesh,
        vertices: rig.mesh.vertices.map((v) => ({ ...v, weights: normalizeWeightList(v.weights, 8) })),
      },
    };
  });
}

function validateTwoBoneChain(rig: Rig, chainId: string): { first: string; second: string; socketId: string } {
  const chain = rig.ikChains.find((c) => c.id === chainId);
  if (!chain) throw new Error(`IK chain "${chainId}" does not exist.`);
  if (chain.boneIds.length !== 2) throw new Error('Only two-bone IK chains are supported by the v0.11 solver.');
  const [first, second] = chain.boneIds;
  const bone1 = assertBone(rig, first);
  const bone2 = assertBone(rig, second);
  if (bone2.parentId !== bone1.id) throw new Error('Two-bone IK requires the second bone to be a direct child of the first bone.');
  if (!chain.targetSocketId) throw new Error('IK chain has no target socket.');
  const socket = rig.sockets.find((s) => s.id === chain.targetSocketId);
  if (!socket) throw new Error(`IK chain target socket "${chain.targetSocketId}" does not exist.`);
  return { first, second, socketId: socket.id };
}

/** Enable or disable a two-bone IK constraint for a chain. */
export function setIkChainEnabled(scene: AnimationScene, rigId: string, chainId: string, enabled: boolean): AnimationScene {
  return withRig(scene, rigId, (rig) => {
    if (enabled) {
      const { first, socketId } = validateTwoBoneChain(rig, chainId);
      const socket = rig.sockets.find((s) => s.id === socketId)!;
      const existing = rig.constraints.find((c) => c.type === 'ik-chain' && c.boneId === first && c.targetSocketId === socketId);
      if (existing) {
        return {
          ...rig,
          constraints: rig.constraints.map((c) =>
            c.id === existing.id ? { ...c, targetX: c.targetX ?? socket.x, targetY: c.targetY ?? socket.y } : c,
          ),
        };
      }
      return {
        ...rig,
        constraints: [
          ...rig.constraints,
          {
            id: uniqueConstraintId(rig, `constraint:${chainId}`),
            type: 'ik-chain',
            boneId: first,
            targetSocketId: socketId,
            targetX: socket.x,
            targetY: socket.y,
          },
        ],
      };
    }
    const chain = rig.ikChains.find((c) => c.id === chainId);
    if (!chain) throw new Error(`IK chain "${chainId}" does not exist.`);
    return {
      ...rig,
      constraints: rig.constraints.filter(
        (c) => !(c.type === 'ik-chain' && c.boneId === chain.boneIds[0] && c.targetSocketId === chain.targetSocketId),
      ),
    };
  });
}

/** Move an enabled IK target (node-local coordinates). */
export function setIkTarget(scene: AnimationScene, rigId: string, chainId: string, x: number, y: number): AnimationScene {
  const targetX = requireFinite(x, 'IK target x');
  const targetY = requireFinite(y, 'IK target y');
  return withRig(scene, rigId, (rig) => {
    const { first, socketId } = validateTwoBoneChain(rig, chainId);
    const existing = rig.constraints.find((c) => c.type === 'ik-chain' && c.boneId === first && c.targetSocketId === socketId);
    if (!existing) throw new Error(`IK chain "${chainId}" is not enabled.`);
    return {
      ...rig,
      constraints: rig.constraints.map((c) => (c.id === existing.id ? { ...c, targetX, targetY } : c)),
    };
  });
}

export function validateRigForEditing(scene: AnimationScene, rigId: string): ReturnType<typeof validateRig> {
  const rig = scene.rigs.find((r) => r.id === rigId);
  if (!rig) return { ok: false, errors: [`Rig "${rigId}" does not exist.`], warnings: [] };
  return validateRig(rig, scene);
}
