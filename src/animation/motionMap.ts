// Artist-first Motion Map semantic layer (v0.11).
//
// Motion Profile data is persisted additively inside AnimationScene; these pure
// operations translate semantic handles to the existing two-bone IK rig
// constraints without creating a second animation engine. Every function
// returns a newly sanitized scene and never mutates its input.

import {
  MOTION_PROFILE_SCHEMA,
  MOTION_PROFILE_VERSION,
  invertMatrix,
  sanitizeAnimationScene,
  transformPoint,
  worldMatrix,
  type AnimationScene,
  type MotionHandle,
  type MotionProfile,
  type ObjectNode,
  type Rig,
  type Vec2,
} from './sceneGraph';
import { setIkChainEnabled, setIkTarget } from './rigEditing';
import type { EvaluatedState } from './evaluator';

export interface ResolvedMotionHandle {
  rigId: string;
  handle: MotionHandle;
  /** Effective node-local anchor/target for the handle at the evaluated time. */
  positionLocal: Vec2;
  /** Effective scene/source-pixel position (before the flat camera transform). */
  positionScene: Vec2;
  constraintId: string | null;
  ikReachable: boolean | null;
  ikErrorPx: number | null;
  ikReason: string | null;
}

export interface MotionHandlePointOptions {
  /** Scene/source-pixel position corresponding to the new node-local target. */
  scenePoint?: Vec2;
}

function finite(value: number, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`${label} must be a finite number.`);
  return value;
}

function findContext(
  scene: AnimationScene,
  rigId: string,
  handleId?: string,
): { rig: Rig; node: ObjectNode; profile: MotionProfile; handle?: MotionHandle } {
  const rig = scene.rigs.find((item) => item.id === rigId);
  if (!rig) throw new Error(`Rig "${rigId}" does not exist.`);
  const node = scene.nodes.find((item) => item.id === rig.nodeId);
  if (!node) throw new Error(`Rig "${rigId}" targets missing node "${rig.nodeId}".`);
  const profile = scene.motionProfiles.find((item) => item.rigId === rigId);
  if (!profile) throw new Error(`Rig "${rigId}" has no Motion Profile.`);
  if (handleId === undefined) return { rig, node, profile };
  const handle = profile.handles.find((item) => item.id === handleId);
  if (!handle) throw new Error(`Motion handle "${handleId}" does not exist in profile "${profile.id}".`);
  return { rig, node, profile, handle };
}

function replaceProfile(scene: AnimationScene, nextProfile: MotionProfile): AnimationScene {
  return sanitizeAnimationScene({
    ...scene,
    motionProfiles: scene.motionProfiles.map((profile) => (profile.id === nextProfile.id ? nextProfile : profile)),
  });
}

function findIkConstraint(rig: Rig, handle: MotionHandle): Rig['constraints'][number] | null {
  if (handle.solver !== 'two-bone-ik' || !handle.targetSocketId || !handle.boneId) return null;
  const chain = rig.ikChains.find((item) => item.id === handle.chainId);
  if (!chain || chain.boneIds[0] !== handle.boneId || chain.targetSocketId !== handle.targetSocketId) return null;
  return (
    rig.constraints.find(
      (constraint) =>
        constraint.type === 'ik-chain' && constraint.boneId === handle.boneId && constraint.targetSocketId === handle.targetSocketId,
    ) ?? null
  );
}

function profileSourceSha(scene: AnimationScene, node: ObjectNode): string {
  return scene.provenance?.sourceSha256 ?? node.provenance.sourceSha256;
}

function handleIdFor(role: 'body' | 'head' | 'hand' | 'foot', suffix?: string): string {
  return `mhandle:${role}${suffix ? `.${suffix}` : ''}`;
}

function bodyAnchor(node: ObjectNode, rig: Rig): Vec2 {
  const preferred = ['bone:hips', 'bone:body', 'bone:main-pivot'];
  for (const id of preferred) {
    const bone = rig.bones.find((item) => item.id === id);
    if (bone) return { x: bone.bindX, y: bone.bindY };
  }
  const first = rig.bones[0];
  if (first) return { x: first.bindX, y: first.bindY };
  return { x: node.bounds.x + node.bounds.width / 2, y: node.bounds.y + node.bounds.height / 2 };
}

function handOrFootHandle(rig: Rig, role: 'hand' | 'foot', suffix: 'l' | 'r', chainId: string): MotionHandle | null {
  const chain = rig.ikChains.find((item) => item.id === chainId);
  if (!chain || chain.boneIds.length !== 2 || !chain.targetSocketId) return null;
  const socket = rig.sockets.find((item) => item.id === chain.targetSocketId);
  if (!socket) return null;
  const probe: MotionHandle = {
    id: handleIdFor(role, suffix),
    role,
    name: `${suffix === 'l' ? 'Left' : 'Right'} ${role === 'hand' ? 'Hand' : 'Foot'}`,
    anchor: { x: socket.x, y: socket.y },
    solver: 'two-bone-ik',
    boneId: chain.boneIds[0],
    chainId: chain.id,
    targetSocketId: socket.id,
    bendSign: 1,
    stayInPlace: false,
    contactAnchor: null,
    contactSpace: null,
    userCorrected: false,
  };
  const constraint = findIkConstraint(rig, probe);
  if (constraint?.bendSign === -1) probe.bendSign = -1;
  return probe;
}

/** Deterministically generate semantic handles for one rig without mutating it. */
export function generateMotionProfile(scene: AnimationScene, rigId: string): MotionProfile {
  const rig = scene.rigs.find((item) => item.id === rigId);
  if (!rig) throw new Error(`Rig "${rigId}" does not exist.`);
  const node = scene.nodes.find((item) => item.id === rig.nodeId);
  if (!node) throw new Error(`Rig "${rigId}" targets missing node "${rig.nodeId}".`);
  if (node.role === 'reference') throw new Error('Immutable reference node cannot own a Motion Profile.');
  if (scene.motionProfiles.some((profile) => profile.rigId === rigId)) {
    throw new Error(`Rig "${rigId}" already has a Motion Profile.`);
  }
  const sourceSha256 = profileSourceSha(scene, node);
  const handles: MotionHandle[] = [
    {
      id: handleIdFor('body'),
      role: 'body',
      name: 'Body',
      anchor: bodyAnchor(node, rig),
      solver: 'node-transform',
      boneId: null,
      chainId: null,
      targetSocketId: null,
      bendSign: 1,
      stayInPlace: false,
      contactAnchor: null,
      contactSpace: null,
      userCorrected: false,
    },
  ];
  const head = rig.bones.find((bone) => bone.id === 'bone:head');
  if (head) {
    handles.push({
      id: handleIdFor('head'),
      role: 'head',
      name: 'Head',
      anchor: { x: head.bindX, y: head.bindY },
      solver: 'bone-rotation',
      boneId: head.id,
      chainId: null,
      targetSocketId: null,
      bendSign: 1,
      stayInPlace: false,
      contactAnchor: null,
      contactSpace: null,
      userCorrected: false,
    });
  }
  for (const [role, suffix, chainId] of [
    ['hand', 'l', 'ik:arm.l'],
    ['hand', 'r', 'ik:arm.r'],
    ['foot', 'l', 'ik:leg.l'],
    ['foot', 'r', 'ik:leg.r'],
  ] as const) {
    const handle = handOrFootHandle(rig, role, suffix, chainId);
    if (handle && !handles.some((item) => item.id === handle.id)) handles.push(handle);
  }
  return {
    schema: MOTION_PROFILE_SCHEMA,
    version: MOTION_PROFILE_VERSION,
    id: `mprofile:${rig.id.replace(/^rig:/, '')}`.slice(0, 150),
    nodeId: node.id,
    rigId: rig.id,
    sourceAssetId: 'source',
    sourceSha256,
    coordinateSpace: 'object-local-source-pixels-y-down',
    handles,
    provenance: {
      kind: 'deterministic-heuristic',
      sourceAssetId: 'source',
      sourceSha256,
      operation: `Motion Map profile for ${rig.id} (deterministic semantic handles)`,
      derivedFrom: ['source', node.id, rig.id],
    },
  };
}

/** Add a generated Motion Profile for a rig if it does not already have one. */
export function ensureMotionProfile(scene: AnimationScene, rigId: string): AnimationScene {
  if (scene.motionProfiles.some((profile) => profile.rigId === rigId)) return scene;
  const profile = generateMotionProfile(scene, rigId);
  return sanitizeAnimationScene({ ...scene, motionProfiles: [...scene.motionProfiles, profile] });
}

export function motionProfileForRig(scene: AnimationScene, rigId: string): MotionProfile | null {
  return scene.motionProfiles.find((profile) => profile.rigId === rigId) ?? null;
}

export function findMotionHandle(profile: MotionProfile, handleId: string): MotionHandle | null {
  return profile.handles.find((handle) => handle.id === handleId) ?? null;
}

/**
 * Directly move a two-bone-ik semantic handle. Enables the mapped chain if
 * needed, updates the existing solver target and records the user correction
 * on the profile handle. A pinned (Stay in Place) handle moves its contact pin.
 */
export function moveMotionHandle(
  scene: AnimationScene,
  rigId: string,
  handleId: string,
  localX: number,
  localY: number,
  options: MotionHandlePointOptions = {},
): AnimationScene {
  const x = finite(localX, 'Motion handle x');
  const y = finite(localY, 'Motion handle y');
  const { rig, node, handle } = findContext(scene, rigId, handleId);
  if (!handle || handle.solver !== 'two-bone-ik' || !handle.chainId) {
    throw new Error('Only two-bone IK semantic handles can be dragged as solver targets.');
  }
  const chain = rig.ikChains.find((item) => item.id === handle.chainId);
  if (!chain || chain.boneIds.length !== 2 || !chain.targetSocketId) {
    throw new Error(`Motion handle "${handleId}" does not map to a valid two-bone IK chain.`);
  }
  let next = setIkChainEnabled(scene, rigId, handle.chainId, true);
  next = setIkTarget(next, rigId, handle.chainId, x, y);
  const movedProfile = next.motionProfiles.find((item) => item.rigId === rigId);
  if (!movedProfile) throw new Error(`Rig "${rigId}" has no Motion Profile.`);
  const nextHandles = movedProfile.handles.map((item) => {
    if (item.id !== handleId) return item;
    const scenePoint = handle.stayInPlace ? (options.scenePoint ?? transformPoint(worldMatrix(scene, node.id), { x, y })) : null;
    if (scenePoint) {
      finite(scenePoint.x, 'Contact scene x');
      finite(scenePoint.y, 'Contact scene y');
    }
    return {
      ...item,
      anchor: { x, y },
      userCorrected: true,
      ...(scenePoint ? { contactAnchor: { x: scenePoint.x, y: scenePoint.y } } : {}),
    };
  });
  return replaceProfile(next, { ...movedProfile, handles: nextHandles });
}

/** Flip the contextual preferred bend side for an IK semantic handle. */
export function toggleMotionHandleBend(scene: AnimationScene, rigId: string, handleId: string): AnimationScene {
  const { handle } = findContext(scene, rigId, handleId);
  if (!handle || handle.solver !== 'two-bone-ik' || !handle.chainId) {
    throw new Error('Only two-bone IK semantic handles have a bend direction.');
  }
  const bendSign: 1 | -1 = handle.bendSign === 1 ? -1 : 1;
  let next = setIkChainEnabled(scene, rigId, handle.chainId, true);
  const rigNow = next.rigs.find((rig) => rig.id === rigId);
  const profileNow = next.motionProfiles.find((profile) => profile.rigId === rigId);
  if (!rigNow || !profileNow) throw new Error(`Rig "${rigId}" has no Motion Profile.`);
  const constraint = findIkConstraint(rigNow, { ...handle, bendSign });
  if (!constraint) throw new Error('IK constraint is unavailable for bend direction.');
  next = sanitizeAnimationScene({
    ...next,
    rigs: next.rigs.map((rig) =>
      rig.id !== rigId
        ? rig
        : {
            ...rig,
            constraints: rig.constraints.map((item) => (item.id === constraint.id ? { ...item, bendSign } : item)),
          },
    ),
    motionProfiles: next.motionProfiles.map((profile) =>
      profile.rigId !== rigId
        ? profile
        : {
            ...profile,
            handles: profile.handles.map((item) => (item.id === handleId ? { ...item, bendSign, userCorrected: true } : item)),
          },
    ),
  });
  return next;
}

/**
 * Pin/unpin a handle's target in scene/source pixels. While pinned, evaluation
 * converts the scene anchor through the current inverse node transform every
 * frame, so moving the character preserves the planted contact.
 */
export function setMotionHandleStayInPlace(
  scene: AnimationScene,
  rigId: string,
  handleId: string,
  enabled: boolean,
  options: { localTarget?: Vec2; scenePoint?: Vec2 } = {},
): AnimationScene {
  const { rig, node, handle } = findContext(scene, rigId, handleId);
  if (!handle || handle.solver !== 'two-bone-ik' || !handle.chainId) {
    throw new Error('Stay in Place is supported only for two-bone IK semantic handles.');
  }
  const constraint = findIkConstraint(rig, handle);
  const localTarget = options.localTarget
    ? { x: finite(options.localTarget.x, 'Target local x'), y: finite(options.localTarget.y, 'Target local y') }
    : constraint && Number.isFinite(constraint.targetX) && Number.isFinite(constraint.targetY)
      ? { x: constraint.targetX as number, y: constraint.targetY as number }
      : { x: handle.anchor.x, y: handle.anchor.y };
  if (!findContext(scene, rigId).rig.ikChains.some((chain) => chain.id === handle.chainId)) {
    throw new Error('Stay in Place requires an existing two-bone IK chain.');
  }
  let next = setIkChainEnabled(scene, rigId, handle.chainId, true);
  next = setIkTarget(next, rigId, handle.chainId, localTarget.x, localTarget.y);
  const profileNow = next.motionProfiles.find((profile) => profile.rigId === rigId);
  if (!profileNow) throw new Error(`Rig "${rigId}" has no Motion Profile.`);
  let contactAnchor: Vec2 | null = null;
  let contactSpace: 'scene-source-pixels-y-down' | null = null;
  if (enabled) {
    const scenePoint = options.scenePoint ?? transformPoint(worldMatrix(scene, node.id), localTarget);
    contactAnchor = { x: finite(scenePoint.x, 'Contact scene x'), y: finite(scenePoint.y, 'Contact scene y') };
    contactSpace = 'scene-source-pixels-y-down';
  }
  return replaceProfile(next, {
    ...profileNow,
    handles: profileNow.handles.map((item) =>
      item.id === handleId
        ? {
            ...item,
            anchor: { x: localTarget.x, y: localTarget.y },
            stayInPlace: enabled,
            contactAnchor,
            contactSpace,
            userCorrected: true,
          }
        : item,
    ),
  });
}

/** Reset an IK semantic handle to its rest socket and clear planted contact state. */
export function resetMotionHandle(scene: AnimationScene, rigId: string, handleId: string): AnimationScene {
  const { rig, handle } = findContext(scene, rigId, handleId);
  if (!handle || handle.solver !== 'two-bone-ik' || !handle.chainId || !handle.targetSocketId) {
    throw new Error('Only two-bone IK semantic handles can be reset to their rest socket.');
  }
  const chain = rig.ikChains.find((item) => item.id === handle.chainId);
  const socket = rig.sockets.find((item) => item.id === handle.targetSocketId);
  if (!chain || !socket) throw new Error('Motion handle rest socket mapping is invalid.');
  let next = setIkChainEnabled(scene, rigId, handle.chainId, true);
  next = setIkTarget(next, rigId, handle.chainId, socket.x, socket.y);
  const profileNow = next.motionProfiles.find((item) => item.rigId === rigId);
  if (!profileNow) throw new Error(`Rig "${rigId}" has no Motion Profile.`);
  const rigNow = next.rigs.find((item) => item.id === rigId);
  const constraint = rigNow ? findIkConstraint(rigNow, handle) : null;
  const updated = sanitizeAnimationScene({
    ...next,
    rigs: next.rigs.map((item) =>
      item.id !== rigId
        ? item
        : {
            ...item,
            constraints: item.constraints.map((c) =>
              constraint && c.id === constraint.id ? { ...c, targetX: socket.x, targetY: socket.y, bendSign: 1 as const } : c,
            ),
          },
    ),
    motionProfiles: next.motionProfiles.map((item) =>
      item.rigId !== rigId
        ? item
        : {
            ...item,
            handles: item.handles.map((h) =>
              h.id === handleId
                ? {
                    ...h,
                    anchor: { x: socket.x, y: socket.y },
                    bendSign: 1 as const,
                    stayInPlace: false,
                    contactAnchor: null,
                    contactSpace: null,
                    userCorrected: false,
                  }
                : h,
            ),
          },
    ),
  });
  return updated;
}

/** Resolve all semantic handles for one profile against an evaluated scene. */
export function resolveMotionHandles(scene: AnimationScene, profile: MotionProfile, evaluated: EvaluatedState): ResolvedMotionHandle[] {
  const nodeEval = evaluated.nodes[profile.nodeId];
  const rigEval = evaluated.rigs[profile.rigId];
  const nodeDef = scene.nodes.find((node) => node.id === profile.nodeId);
  if (!nodeEval || !nodeDef) return [];
  const rigDef = scene.rigs.find((rig) => rig.id === profile.rigId);
  const inverseNode = invertMatrix(nodeEval.worldMatrix);
  const resolved: ResolvedMotionHandle[] = [];
  for (const handle of profile.handles) {
    const constraint = rigDef ? findIkConstraint(rigDef, handle) : null;
    let positionLocal: Vec2 = { x: handle.anchor.x, y: handle.anchor.y };
    if (constraint && Number.isFinite(constraint.targetX) && Number.isFinite(constraint.targetY)) {
      positionLocal = { x: constraint.targetX as number, y: constraint.targetY as number };
    }
    let positionScene: Vec2;
    if (handle.stayInPlace && handle.contactAnchor && handle.contactSpace) {
      positionLocal = transformPoint(inverseNode, handle.contactAnchor);
      positionScene = { x: handle.contactAnchor.x, y: handle.contactAnchor.y };
    } else {
      positionScene = transformPoint(nodeEval.worldMatrix, positionLocal);
    }
    const ikResult = constraint && rigEval ? rigEval.ik[constraint.id] : undefined;
    resolved.push({
      rigId: profile.rigId,
      handle,
      positionLocal,
      positionScene,
      constraintId: constraint?.id ?? null,
      ikReachable: ikResult ? ikResult.reachable : null,
      ikErrorPx: ikResult ? ikResult.errorPx : null,
      ikReason: ikResult?.reason ?? null,
    });
  }
  return resolved;
}
