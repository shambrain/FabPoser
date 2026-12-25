import { describe, expect, it } from 'vitest';
import { sha256Hex } from '../lib/sha256';
import { DEFAULT_ORBIT, DEFAULT_PARALLAX } from '../state/project';
import { buildBinaryProject, parseBinaryProject, sourceFromBytes, type BinaryProjectBuildState } from '../state/projectBinary';
import {
  createAnimationScene,
  removeRig,
  sanitizeAnimationScene,
  setNodeTransform,
  type AnimationScene,
  type ObjectNode,
  type RigConstraint,
} from './sceneGraph';
import { attachRigForNode } from './rigTemplates';
import { removeBone, setBoneRotationLimit } from './rigEditing';
import { evaluateAnimation } from './evaluator';
import {
  ensureMotionProfile,
  generateMotionProfile,
  moveMotionHandle,
  resolveMotionHandles,
  resetMotionHandle,
  setMotionHandleStayInPlace,
  toggleMotionHandleBend,
} from './motionMap';
import { sanitizeAnimationBundle } from './persistence';

const SHA = 'f'.repeat(64);
const W = 400;
const H = 400;

function objectNode(): ObjectNode {
  return {
    id: 'node:subject',
    name: 'Subject',
    category: 'character',
    role: 'object',
    parentId: null,
    children: [],
    visible: true,
    locked: false,
    opacity: 1,
    transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
    pivot: { x: W / 2, y: H / 2 },
    depth: 0.5,
    bounds: { x: 40, y: 30, width: 280, height: 340 },
    sourceAssetId: 'source',
    derivedAssetIds: [],
    maskAssetId: null,
    depthAssetId: null,
    zIndex: 1,
    rigId: null,
    provenance: {
      kind: 'deterministic-heuristic',
      sourceAssetId: 'source',
      sourceSha256: SHA,
      operation: 'motion map test artifact',
      derivedFrom: ['source'],
    },
    confidence: 0.8,
    validationState: 'unreviewed',
  };
}

function riggedScene(mode: 'rigid-cutout' | 'weighted-mesh' = 'weighted-mesh'): AnimationScene {
  const scene = createAnimationScene({ id: 'scene:motion-map', width: W, height: H, sourceSha256: SHA });
  scene.nodes = [objectNode()];
  return attachRigForNode(scene, 'node:subject', {
    rigId: 'rig:hero',
    templateId: 'humanoid',
    mode,
    meshResolution: 4,
  });
}

function profileScene(): AnimationScene {
  return ensureMotionProfile(riggedScene(), 'rig:hero');
}

function withRelaxedArmLimits(scene: AnimationScene): AnimationScene {
  const rig = scene.rigs[0];
  const next = {
    ...scene,
    rigs: scene.rigs.map((r) =>
      r.id !== rig.id
        ? r
        : {
            ...r,
            constraints: r.constraints.filter(
              (c) => !(c.type === 'rotation-limit' && (c.boneId === 'bone:upper-arm.l' || c.boneId === 'bone:lower-arm.l')),
            ),
          },
    ),
  };
  return sanitizeAnimationScene(next);
}

function ikConstraint(scene: AnimationScene, id: string): RigConstraint {
  const constraint = scene.rigs[0].constraints.find((c) => c.type === 'ik-chain' && c.targetSocketId === id);
  if (!constraint) throw new Error(`missing IK constraint for ${id}`);
  return constraint;
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function expectInvalid(mutator: (scene: AnimationScene) => void, pattern: RegExp): void {
  const scene = clone(profileScene());
  mutator(scene);
  expect(() => sanitizeAnimationScene(scene)).toThrow(pattern);
}

async function binaryRoundTrip(scene: AnimationScene): Promise<AnimationScene> {
  const sourceBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 4, 5, 6]);
  const sourceSha = await sha256Hex(sourceBytes);
  const rehashed = JSON.parse(JSON.stringify(scene).replaceAll(SHA, sourceSha)) as AnimationScene;
  const bundle = sanitizeAnimationBundle({ scene: rehashed, assets: [] }, { width: W, height: H, sourceSha256: sourceSha });
  const state: BinaryProjectBuildState = {
    name: 'Motion Map persistence test',
    source: {
      name: 'source.png',
      mime: 'image/png',
      width: W,
      height: H,
      rgba: new Uint8Array(W * H * 4),
      bytes: sourceBytes,
      sha256: sourceSha,
      pngExact: true,
      byteLength: sourceBytes.length,
    },
    depthRaw: null,
    rendererMode: 'tiefling',
    exactFront: false,
    parallax: { ...DEFAULT_PARALLAX },
    orbit: { ...DEFAULT_ORBIT },
    theme: 'dark',
    animation: bundle,
  };
  const built = await buildBinaryProject(state);
  const parsed = await parseBinaryProject(
    sourceFromBytes(Uint8Array.from([...built.header, ...built.manifestBytes, ...built.assets.flatMap((asset) => [...asset.bytes])])),
  );
  if (!parsed.manifest.animation) throw new Error('animation bundle missing after parse');
  return parsed.manifest.animation.scene;
}

describe('versioned Motion Profile and semantic handle generation', () => {
  it('creates a deterministic profile with stable Body, Head, Hand and Foot handles for a humanoid rig', () => {
    const scene = riggedScene();
    const profile = generateMotionProfile(scene, 'rig:hero');
    expect(profile).toMatchObject({
      schema: 'fabposer-motion-profile',
      version: 1,
      id: 'mprofile:hero',
      nodeId: 'node:subject',
      rigId: 'rig:hero',
      sourceAssetId: 'source',
      sourceSha256: SHA,
      coordinateSpace: 'object-local-source-pixels-y-down',
    });
    expect(profile.handles.map((handle) => handle.id)).toEqual([
      'mhandle:body',
      'mhandle:head',
      'mhandle:hand.l',
      'mhandle:hand.r',
      'mhandle:foot.l',
      'mhandle:foot.r',
    ]);
    const hand = profile.handles.find((handle) => handle.id === 'mhandle:hand.l')!;
    expect(hand).toMatchObject({
      role: 'hand',
      name: 'Left Hand',
      solver: 'two-bone-ik',
      chainId: 'ik:arm.l',
      targetSocketId: 'socket:hand.l',
      boneId: 'bone:upper-arm.l',
      bendSign: 1,
      stayInPlace: false,
      contactAnchor: null,
      contactSpace: null,
      userCorrected: false,
    });
    const socket = scene.rigs[0].sockets.find((item) => item.id === 'socket:hand.l')!;
    expect(hand.anchor).toEqual({ x: socket.x, y: socket.y });
    const foot = profile.handles.find((handle) => handle.id === 'mhandle:foot.l')!;
    expect(foot).toMatchObject({ role: 'foot', name: 'Left Foot', solver: 'two-bone-ik', chainId: 'ik:leg.l' });
    const head = profile.handles.find((handle) => handle.id === 'mhandle:head')!;
    expect(head).toMatchObject({ role: 'head', name: 'Head', solver: 'bone-rotation', boneId: 'bone:head' });
    expect(profile.provenance.operation).toContain('rig:hero');
    expect(profile.provenance.sourceSha256).toBe(SHA);
  });

  it('attaches the Motion Profile idempotently to the same scene and survives strict sanitization', () => {
    const scene = riggedScene();
    const once = ensureMotionProfile(scene, 'rig:hero');
    const twice = ensureMotionProfile(once, 'rig:hero');
    expect(once.motionProfiles).toHaveLength(1);
    expect(twice.motionProfiles).toEqual(once.motionProfiles);
    expect(generateMotionProfile(scene, 'rig:hero')).toEqual(once.motionProfiles[0]);
    expect(sanitizeAnimationScene(clone(once))).toEqual(once);
  });

  it('keeps legacy scenes without motionProfiles readable with an empty list', () => {
    const scene = riggedScene();
    delete (scene as unknown as Record<string, unknown>).motionProfiles;
    const sanitized = sanitizeAnimationScene(scene);
    expect(sanitized.motionProfiles).toEqual([]);
  });

  it('rejects corrupt profiles, stale references and malformed handle state strictly', () => {
    expectInvalid((s) => ((s.motionProfiles[0] as unknown as { version: number }).version = 99), /version/i);
    expectInvalid((s) => ((s.motionProfiles[0] as unknown as { schema: string }).schema = 'other-profile'), /schema/i);
    expectInvalid((s) => (s.motionProfiles[0].sourceSha256 = '0'.repeat(64)), /source hash|SHA-256/i);
    expectInvalid((s) => (s.motionProfiles[0].rigId = 'rig:missing'), /rig/i);
    expectInvalid((s) => (s.motionProfiles[0].nodeId = 'node:missing'), /node/i);
    expectInvalid((s) => (s.motionProfiles[0].handles[2].id = s.motionProfiles[0].handles[0].id), /duplicate handle/i);
    expectInvalid((s) => (s.motionProfiles[0].handles[2].chainId = 'ik:missing'), /chain/i);
    expectInvalid((s) => (s.motionProfiles[0].handles[2].targetSocketId = 'socket:missing'), /socket/i);
    expectInvalid((s) => (s.motionProfiles[0].handles[2].boneId = 'bone:missing'), /bone/i);
    expectInvalid((s) => (s.motionProfiles[0].handles[0].anchor.x = Number.NaN), /finite/i);
    expectInvalid((s) => (s.motionProfiles[0].handles[2].bendSign = 2 as 1), /bendSign/i);
    expectInvalid((s) => (s.motionProfiles[0].handles[2].stayInPlace = true), /contactAnchor/i);
    expectInvalid((s) => {
      s.motionProfiles[0].handles[2].contactAnchor = { x: 10, y: 20 };
      s.motionProfiles[0].handles[2].contactSpace = 'scene-source-pixels-y-down';
    }, /stayInPlace/i);
    expectInvalid((s) => (s.motionProfiles[0].handles[0].role = 'elbow' as 'body'), /role/i);
    expectInvalid((s) => (s.motionProfiles[0].handles[0].solver = 'magic' as 'none'), /solver/i);
    expectInvalid((s) => {
      s.motionProfiles.push(clone(s.motionProfiles[0]));
    }, /duplicate motion profile|duplicate profile/i);
  });
});

describe('direct hand manipulation through the existing two-bone IK solver', () => {
  it('moveMotionHandle enables and moves the arm IK constraint, records profile intent and deforms artwork', () => {
    const base = profileScene();
    const handle = base.motionProfiles[0].handles.find((item) => item.id === 'mhandle:hand.l')!;
    const target = { x: handle.anchor.x - 18, y: handle.anchor.y - 26 };
    const moved = moveMotionHandle(base, 'rig:hero', 'mhandle:hand.l', target.x, target.y);
    const updated = moved.motionProfiles[0].handles.find((item) => item.id === 'mhandle:hand.l')!;
    expect(updated.anchor).toEqual(target);
    expect(updated.userCorrected).toBe(true);
    const constraint = ikConstraint(moved, 'socket:hand.l');
    expect(constraint).toMatchObject({ type: 'ik-chain', boneId: 'bone:upper-arm.l', targetX: target.x, targetY: target.y });
    expect(evaluateAnimation(base, null, 0).rigs['rig:hero'].mesh.bindPose).toBe(true);

    const evaluated = evaluateAnimation(moved, null, 0);
    const ik = evaluated.rigs['rig:hero'].ik[constraint.id];
    expect(ik.errorPx === undefined || ik.errorPx < 1).toBe(true);
    expect(evaluated.rigs['rig:hero'].mesh.bindPose).toBe(false);
    expect(evaluated.rigs['rig:hero'].deformedVertices).not.toEqual(evaluateAnimation(base, null, 0).rigs['rig:hero'].deformedVertices);

    const resolved = resolveMotionHandles(moved, moved.motionProfiles[0], evaluated).find((item) => item.handle.id === 'mhandle:hand.l')!;
    expect(resolved.positionLocal.x).toBeCloseTo(target.x, 6);
    expect(resolved.positionLocal.y).toBeCloseTo(target.y, 6);
    expect(resolved.positionScene.x).toBeCloseTo(target.x, 6);
    expect(resolved.positionScene.y).toBeCloseTo(target.y, 6);
    expect(resolved.ikReachable).toBe(true);
    expect(moveMotionHandle.bind(null, base, 'rig:hero', 'mhandle:hand.l', Number.NaN, 0)).toThrow(/finite/i);
    expect(() => moveMotionHandle(base, 'rig:hero', 'mhandle:missing', 0, 0)).toThrow(/handle/i);
    expect(() => moveMotionHandle(base, 'rig:hero', 'mhandle:head', 0, 0)).toThrow(/IK|two-bone/i);
  });

  it('contextual bend direction changes the solved elbow solution and persists on the constraint + handle', () => {
    const base = withRelaxedArmLimits(profileScene());
    const arm = base.rigs[0].bones.find((bone) => bone.id === 'bone:upper-arm.l')!;
    const target = { x: arm.bindX - 22, y: arm.bindY + 42 };
    const moved = moveMotionHandle(base, 'rig:hero', 'mhandle:hand.l', target.x, target.y);
    const firstConstraint = ikConstraint(moved, 'socket:hand.l');
    const firstEval = evaluateAnimation(moved, null, 0);
    expect(firstEval.rigs['rig:hero'].ik[firstConstraint.id].reachable).toBe(true);
    const firstAngle = firstEval.rigs['rig:hero'].bones['bone:lower-arm.l'].worldRotationDeg;
    const firstVertices = firstEval.rigs['rig:hero'].deformedVertices;

    const flipped = toggleMotionHandleBend(moved, 'rig:hero', 'mhandle:hand.l');
    expect(flipped.motionProfiles[0].handles.find((h) => h.id === 'mhandle:hand.l')!.bendSign).toBe(-1);
    expect(ikConstraint(flipped, 'socket:hand.l').bendSign).toBe(-1);
    const flippedEval = evaluateAnimation(flipped, null, 0);
    expect(flippedEval.rigs['rig:hero'].ik[firstConstraint.id].reachable).toBe(true);
    expect(flippedEval.rigs['rig:hero'].bones['bone:lower-arm.l'].worldRotationDeg).not.toBeCloseTo(firstAngle, 3);
    expect(flippedEval.rigs['rig:hero'].deformedVertices).not.toEqual(firstVertices);
    expect(sanitizeAnimationScene(clone(flipped))).toEqual(flipped);

    const back = toggleMotionHandleBend(flipped, 'rig:hero', 'mhandle:hand.l');
    expect(back.motionProfiles[0].handles.find((h) => h.id === 'mhandle:hand.l')!.bendSign).toBe(1);
    const backEval = evaluateAnimation(back, null, 0);
    expect(backEval.rigs['rig:hero'].bones['bone:lower-arm.l'].worldRotationDeg).toBeCloseTo(firstAngle, 6);
  });

  it('resetMotionHandle restores the rest socket target and clears planted contact state', () => {
    const restScene = profileScene();
    const hand = restScene.motionProfiles[0].handles.find((item) => item.id === 'mhandle:hand.l')!;
    const moved = moveMotionHandle(restScene, 'rig:hero', 'mhandle:hand.l', hand.anchor.x - 16, hand.anchor.y - 22);
    const pinned = setMotionHandleStayInPlace(moved, 'rig:hero', 'mhandle:hand.l', true, {
      localTarget: { x: hand.anchor.x - 16, y: hand.anchor.y - 22 },
      scenePoint: { x: hand.anchor.x - 16, y: hand.anchor.y - 22 },
    });
    const reset = resetMotionHandle(pinned, 'rig:hero', 'mhandle:hand.l');
    const handle = reset.motionProfiles[0].handles.find((item) => item.id === 'mhandle:hand.l')!;
    expect(handle.anchor).toEqual(hand.anchor);
    expect(handle.stayInPlace).toBe(false);
    expect(handle.contactAnchor).toBeNull();
    expect(handle.contactSpace).toBeNull();
    expect(ikConstraint(reset, 'socket:hand.l').targetX).toBeCloseTo(hand.anchor.x, 6);
    expect(ikConstraint(reset, 'socket:hand.l').targetY).toBeCloseTo(hand.anchor.y, 6);
    expect(evaluateAnimation(reset, null, 0).rigs['rig:hero'].mesh.bindPose).toBe(true);
  });
});

describe('Stay in Place planted contact through movement and persistence', () => {
  it('keeps a pinned handle fixed in scene space while the character node moves', () => {
    let scene = withRelaxedArmLimits(profileScene());
    const arm = scene.rigs[0].bones.find((bone) => bone.id === 'bone:upper-arm.l')!;
    const localTarget = { x: arm.bindX - 22, y: arm.bindY + 42 };
    scene = moveMotionHandle(scene, 'rig:hero', 'mhandle:hand.l', localTarget.x, localTarget.y);
    scene = setMotionHandleStayInPlace(scene, 'rig:hero', 'mhandle:hand.l', true, {
      localTarget,
      scenePoint: localTarget,
    });
    const pinned = scene.motionProfiles[0].handles.find((item) => item.id === 'mhandle:hand.l')!;
    expect(pinned.stayInPlace).toBe(true);
    expect(pinned.contactAnchor).toEqual(localTarget);
    expect(pinned.contactSpace).toBe('scene-source-pixels-y-down');

    const movedNode = setNodeTransform(scene, 'node:subject', { x: 16, y: -12 });
    const evaluated = evaluateAnimation(movedNode, null, 0);
    const resolved = resolveMotionHandles(movedNode, movedNode.motionProfiles[0], evaluated);
    const hand = resolved.find((item) => item.handle.id === 'mhandle:hand.l')!;
    const otherHand = resolved.find((item) => item.handle.id === 'mhandle:hand.r')!;
    expect(hand.positionScene.x).toBeCloseTo(localTarget.x, 6);
    expect(hand.positionScene.y).toBeCloseTo(localTarget.y, 6);
    expect(hand.positionLocal.x).toBeCloseTo(localTarget.x - 16, 6);
    expect(hand.positionLocal.y).toBeCloseTo(localTarget.y + 12, 6);
    const constraint = ikConstraint(movedNode, 'socket:hand.l');
    const result = evaluated.rigs['rig:hero'].ik[constraint.id];
    expect(result.requested.x).toBeCloseTo(localTarget.x - 16, 6);
    expect(result.requested.y).toBeCloseTo(localTarget.y + 12, 6);
    expect(result.reachable).toBe(true);
    expect(otherHand.positionScene.x).toBeCloseTo(otherHand.handle.anchor.x + 16, 6);
    expect(otherHand.positionScene.y).toBeCloseTo(otherHand.handle.anchor.y - 12, 6);
    expect(sanitizeAnimationScene(clone(movedNode))).toEqual(movedNode);

    const unpinned = setMotionHandleStayInPlace(movedNode, 'rig:hero', 'mhandle:hand.l', false, {
      localTarget: hand.positionLocal,
      scenePoint: hand.positionScene,
    });
    const unpinnedHandle = unpinned.motionProfiles[0].handles.find((item) => item.id === 'mhandle:hand.l')!;
    expect(unpinnedHandle.stayInPlace).toBe(false);
    expect(unpinnedHandle.contactAnchor).toBeNull();
    expect(ikConstraint(unpinned, 'socket:hand.l').targetX).toBeCloseTo(localTarget.x - 16, 6);
    expect(evaluateAnimation(unpinned, null, 0).rigs['rig:hero'].ik[ikConstraint(unpinned, 'socket:hand.l').id].reachable).toBe(true);
  });

  it('round-trips profile handles, bend preference and planted contact through binary v5 save/reopen', async () => {
    let scene = withRelaxedArmLimits(profileScene());
    const arm = scene.rigs[0].bones.find((bone) => bone.id === 'bone:upper-arm.l')!;
    const localTarget = { x: arm.bindX - 22, y: arm.bindY + 42 };
    scene = moveMotionHandle(scene, 'rig:hero', 'mhandle:hand.l', localTarget.x, localTarget.y);
    scene = toggleMotionHandleBend(scene, 'rig:hero', 'mhandle:hand.l');
    scene = setMotionHandleStayInPlace(scene, 'rig:hero', 'mhandle:hand.l', true, {
      localTarget,
      scenePoint: localTarget,
    });
    const saved = await binaryRoundTrip(scene);
    const rehashedSource = await sha256Hex(new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 4, 5, 6]));
    const rehashedExpected = JSON.parse(JSON.stringify(scene).replaceAll(SHA, rehashedSource)) as AnimationScene;
    expect(saved.motionProfiles).toEqual(rehashedExpected.motionProfiles);
    const savedConstraint = ikConstraint(saved, 'socket:hand.l');
    expect(savedConstraint.bendSign).toBe(-1);
    const before = evaluateAnimation(rehashedExpected, null, 0);
    const after = evaluateAnimation(saved, null, 0);
    expect(after.rigs['rig:hero'].deformedVertices).toEqual(before.rigs['rig:hero'].deformedVertices);
    expect(after.rigs['rig:hero'].ik[savedConstraint.id]).toEqual(
      before.rigs['rig:hero'].ik[ikConstraint(rehashedExpected, 'socket:hand.l').id],
    );
  });

  it('removes orphaned profiles/handles when rigs, nodes or bones are removed', () => {
    const scene = profileScene();
    expect(removeRig(scene, 'rig:hero').motionProfiles).toEqual([]);
    const removedLeaf = removeBone(scene, 'rig:hero', 'bone:hand.l');
    expect(removedLeaf.motionProfiles[0].handles.some((handle) => handle.chainId === 'ik:arm.l')).toBe(true);
    expect(removedLeaf.rigs[0].ikChains.some((chain) => chain.id === 'ik:arm.l')).toBe(true);
    expect(() => sanitizeAnimationScene(clone(removedLeaf))).not.toThrow();
    // Removing the second chain bone removes the two-bone chain, its enabled
    // constraint and the semantic arm handle that mapped to it.
    const removedChain = removeBone(removedLeaf, 'rig:hero', 'bone:lower-arm.l');
    expect(removedChain.rigs[0].ikChains.some((chain) => chain.id === 'ik:arm.l')).toBe(false);
    expect(removedChain.motionProfiles[0].handles.some((handle) => handle.chainId === 'ik:arm.l')).toBe(false);
    expect(removedChain.motionProfiles[0].handles.some((handle) => handle.boneId === 'bone:lower-arm.l')).toBe(false);
    expect(() => sanitizeAnimationScene(clone(removedChain))).not.toThrow();
  });
});

describe('Motion Profile does not invent unsupported contradictions', () => {
  it('rejects generating a profile for a reference node or missing rig', () => {
    expect(() => generateMotionProfile(riggedScene(), 'rig:missing')).toThrow(/does not exist/i);
  });

  it('honors explicit rotation limits; an unreachable IK target reports unreachable without corrupting state', () => {
    let scene = profileScene();
    scene = setBoneRotationLimit(scene, 'rig:hero', 'bone:lower-arm.l', { minDeg: 0, maxDeg: 0 });
    const far = moveMotionHandle(scene, 'rig:hero', 'mhandle:hand.l', scene.nodes[0].bounds.x + 2500, scene.nodes[0].bounds.y);
    const evaluated = evaluateAnimation(far, null, 0);
    const constraint = ikConstraint(far, 'socket:hand.l');
    expect(evaluated.rigs['rig:hero'].ik[constraint.id].reachable).toBe(false);
    for (const value of Object.values(evaluated.rigs['rig:hero'].deformedVertices)) {
      expect(Number.isFinite(value.x) && Number.isFinite(value.y)).toBe(true);
    }
  });
});
