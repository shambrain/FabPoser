import { describe, expect, it } from 'vitest';
import { createAnimationScene, type AnimationScene, type ObjectNode, type Rig } from './sceneGraph';
import { attachRigForNode } from './rigTemplates';
import {
  buildImplicitMesh,
  evaluateBoneWorlds,
  evaluateSkeleton,
  getEffectiveMesh,
  normalizeWeightList,
  solveTwoBoneIk,
  wrapNear,
} from './skeletal';

const SHA = 'c'.repeat(64);

function objectNode(
  category: ObjectNode['category'] = 'character',
  bounds: ObjectNode['bounds'] = { x: 50, y: 40, width: 300, height: 400 },
): ObjectNode {
  return {
    id: 'node:subject',
    name: 'Subject',
    category,
    role: 'object',
    parentId: null,
    children: [],
    visible: true,
    locked: false,
    opacity: 1,
    transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
    pivot: { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 },
    depth: 0.5,
    bounds,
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
      operation: 'skeletal test object',
      derivedFrom: ['source'],
    },
    confidence: 0.8,
    validationState: 'unreviewed',
  };
}

function sceneWithRig(
  category: ObjectNode['category'] = 'character',
  templateId: 'humanoid' | 'mechanical-aircraft' | 'creature' | 'prop-pivot' = 'humanoid',
  mode: 'rigid-cutout' | 'hybrid' | 'weighted-mesh' = 'weighted-mesh',
  meshResolution = 3,
): { scene: AnimationScene; rig: Rig; node: ObjectNode } {
  const scene = createAnimationScene({ id: 'scene:skeletal', width: 500, height: 500, sourceSha256: SHA });
  scene.nodes = [objectNode(category)];
  const withRig = attachRigForNode(scene, 'node:subject', { rigId: 'rig:test', templateId, mode, meshResolution });
  return { scene: withRig, rig: withRig.rigs[0], node: withRig.nodes[0] };
}

function poseOf(rig: Rig): Record<string, { x: number; y: number; rotationDeg: number }> {
  return Object.fromEntries(rig.bones.map((bone) => [bone.id, { x: bone.x, y: bone.y, rotationDeg: bone.rotationDeg }]));
}

describe('hierarchical skeletal transforms', () => {
  it('evaluates bind pose exactly and propagates parent rotation to descendants', () => {
    const { rig, node } = sceneWithRig('character', 'humanoid', 'weighted-mesh', 3);
    const bind = evaluateSkeleton(rig, node, poseOf(rig));
    expect(bind.bindPose).toBe(true);
    expect(bind.deformed.every((v) => v.x === v.bindX && v.y === v.bindY)).toBe(true);
    for (const bone of rig.bones) {
      const world = bind.bones[bone.id];
      expect(world.worldX).toBeCloseTo(bone.bindX, 9);
      expect(world.worldY).toBeCloseTo(bone.bindY, 9);
      expect(world.worldRotationDeg).toBeCloseTo(bone.bindRotationDeg, 9);
      expect(Number.isFinite(world.inverseBind.a)).toBe(true);
    }

    const pose = poseOf(rig);
    const chest = rig.bones.find((b) => b.id === 'bone:chest')!;
    const neck = rig.bones.find((b) => b.id === 'bone:neck')!;
    const head = rig.bones.find((b) => b.id === 'bone:head')!;
    const hand = rig.bones.find((b) => b.id === 'bone:hand.l')!;
    pose['bone:chest'] = { ...pose['bone:chest'], rotationDeg: chest.bindRotationDeg + 20 };
    const rotated = evaluateSkeleton(rig, node, pose);
    expect(rotated.bindPose).toBe(false);
    expect(rotated.bones['bone:chest'].deltaRotationDeg).toBeCloseTo(20, 6);
    expect(rotated.bones['bone:neck'].worldRotationDeg).toBeCloseTo(neck.bindRotationDeg + 20, 6);
    expect(rotated.bones['bone:head'].worldRotationDeg).toBeCloseTo(head.bindRotationDeg + 20, 6);
    expect(rotated.bones['bone:hand.l'].worldRotationDeg).toBeCloseTo(hand.bindRotationDeg + 20, 6);
    // Descendant positions orbit around the rotated ancestor's origin.
    const origin = { x: bind.bones['bone:chest'].worldX, y: bind.bones['bone:chest'].worldY };
    const before = { x: bind.bones['bone:head'].worldX - origin.x, y: bind.bones['bone:head'].worldY - origin.y };
    const after = { x: rotated.bones['bone:head'].worldX - origin.x, y: rotated.bones['bone:head'].worldY - origin.y };
    expect(Math.hypot(after.x, after.y)).toBeCloseTo(Math.hypot(before.x, before.y), 5);
    expect(Math.hypot(after.x - before.x, after.y - before.y)).toBeGreaterThan(1);
    // Children not keyed are never written separately; evaluation is pure/deterministic.
    const repeated = evaluateSkeleton(rig, node, pose);
    expect(repeated.deformedById).toEqual(rotated.deformedById);
    expect(pose['bone:head']).toEqual({ x: head.x, y: head.y, rotationDeg: head.rotationDeg });
  });

  it('enforces rotation and translation limits and rejects conflicting or non-finite input', () => {
    const { rig, node } = sceneWithRig('character', 'humanoid', 'weighted-mesh', 2);
    const pose = poseOf(rig);
    const head = rig.bones.find((b) => b.id === 'bone:head')!;
    pose['bone:head'] = { ...pose['bone:head'], rotationDeg: head.bindRotationDeg + 90 };
    const clamped = evaluateSkeleton(rig, node, pose);
    expect(clamped.bones['bone:head'].deltaRotationDeg).toBeCloseTo(25, 6);
    expect(clamped.bones['bone:head'].rotationLimits).toEqual([-25, 25]);

    const prop = sceneWithRig('prop', 'prop-pivot', 'rigid-cutout', 3);
    const propPose = poseOf(prop.rig);
    propPose['bone:main-pivot'] = { ...propPose['bone:main-pivot'], x: prop.rig.bones[0].bindX + 500, y: prop.rig.bones[0].bindY - 500 };
    const clampedProp = evaluateSkeleton(prop.rig, prop.node, propPose);
    expect(clampedProp.bones['bone:main-pivot'].deltaX).toBeCloseTo(64, 6);
    expect(clampedProp.bones['bone:main-pivot'].deltaY).toBeCloseTo(-64, 6);

    const conflicting: Rig = {
      ...rig,
      constraints: [...rig.constraints, { id: 'limit:head-conflict', type: 'rotation-limit', boneId: 'bone:head', minDeg: 30, maxDeg: 40 }],
    };
    expect(() => evaluateBoneWorlds(conflicting)).toThrow();
    const badPose = { ...poseOf(rig), 'bone:head': { ...poseOf(rig)['bone:head'], rotationDeg: Number.NaN } };
    expect(() => evaluateSkeleton(rig, node, badPose)).toThrow(/finite/i);
  });

  it('rejects invalid hierarchy and corrupt weights', () => {
    const { rig, node } = sceneWithRig('character', 'humanoid', 'weighted-mesh', 2);
    const badParent = rig.bones.map((b) => (b.id === 'bone:hips' ? { ...b, parentId: 'bone:head' } : b));
    expect(() => evaluateSkeleton({ ...rig, bones: badParent }, node, poseOf(rig))).toThrow(/cycle/i);
    const missingParent = rig.bones.map((b) => (b.id === 'bone:spine' ? { ...b, parentId: 'bone:missing' } : b));
    expect(() => evaluateSkeleton({ ...rig, bones: missingParent }, node, poseOf(rig))).toThrow(/missing parent/i);
    const directCycle: Rig = {
      ...rig,
      bones: rig.bones.map((b) => {
        if (b.id === 'bone:hips') return { ...b, parentId: 'bone:spine' };
        if (b.id === 'bone:spine') return { ...b, parentId: 'bone:hips' };
        return b;
      }),
    };
    expect(() => evaluateSkeleton(directCycle, node, poseOf(rig))).toThrow(/cycle/i);
    const badMesh: Rig = {
      ...rig,
      mesh: {
        ...rig.mesh!,
        vertices: rig.mesh!.vertices.map((v, i) => (i === 0 ? { ...v, weights: [{ boneId: v.weights[0].boneId, weight: 0 }] } : v)),
      },
    };
    expect(() => evaluateSkeleton(badMesh, node, poseOf(rig))).toThrow(/influence|weight/i);
  });
});

describe('weighted mesh deformation', () => {
  it('linearly blends bone influences, moves only influenced regions and restores bind pose exactly', () => {
    const { rig, node } = sceneWithRig('character', 'humanoid', 'weighted-mesh', 2);
    expect(rig.mesh).not.toBeNull();
    const base = evaluateSkeleton(rig, node, poseOf(rig));
    expect(base.deformed).toHaveLength(4);
    expect(base.bindPose).toBe(true);

    const pose = poseOf(rig);
    const arm = rig.bones.find((b) => b.id === 'bone:upper-arm.l')!;
    pose['bone:upper-arm.l'] = { ...pose['bone:upper-arm.l'], rotationDeg: arm.bindRotationDeg + 30 };
    const deformed = evaluateSkeleton(rig, node, pose);
    expect(deformed.bindPose).toBe(false);
    expect(deformed.deformed.some((v, i) => v.x !== base.deformed[i].x || v.y !== base.deformed[i].y)).toBe(true);
    for (const vertex of deformed.deformed) expect(Number.isFinite(vertex.x) && Number.isFinite(vertex.y)).toBe(true);
    // Every bone-weighted vertex remains within a plausible bound around its bind position.
    for (let i = 0; i < deformed.deformed.length; i++) {
      expect(Math.hypot(deformed.deformed[i].x - base.deformed[i].x, deformed.deformed[i].y - base.deformed[i].y)).toBeLessThan(400);
    }
    // Re-evaluating bind pose after deformation restores exact positions (no accumulated deformation).
    const restored = evaluateSkeleton(rig, node, poseOf(rig));
    expect(restored.bindPose).toBe(true);
    expect(restored.deformed.map((v) => [v.x, v.y])).toEqual(base.deformed.map((v) => [v.x, v.y]));
  });

  it('computes rigid implicit mesh deformation for rigid-cutout rigs and aircraft/creature templates', () => {
    for (const [category, templateId] of [
      ['prop', 'prop-pivot'],
      ['vehicle', 'mechanical-aircraft'],
      ['creature', 'creature'],
    ] as const) {
      const { rig, node } = sceneWithRig(category, templateId, 'rigid-cutout');
      expect(rig.mesh).toBeNull();
      const effective = getEffectiveMesh(rig, node);
      expect(effective.implicit).toBe(true);
      expect(effective.mesh.vertices.length).toBeGreaterThan(10);
      expect(effective.mesh.triangles.length).toBeGreaterThan(10);
      const implicitAgain = buildImplicitMesh(rig, node);
      expect(implicitAgain).toEqual(effective.mesh);
      for (const vertex of effective.mesh.vertices) {
        expect(vertex.weights).toHaveLength(1);
        expect(vertex.weights[0].weight).toBe(1);
      }
      const bind = evaluateSkeleton(rig, node, poseOf(rig));
      expect(bind.bindPose).toBe(true);
      expect(bind.mesh.vertices).toEqual(effective.mesh.vertices);
      const pose = poseOf(rig);
      const root = rig.bones[0];
      pose[root.id] = { ...pose[root.id], rotationDeg: root.bindRotationDeg + 25 };
      const moved = evaluateSkeleton(rig, node, pose);
      expect(moved.bindPose).toBe(false);
      const movedCount = moved.deformed.filter((v, i) => v.x !== bind.deformed[i].x || v.y !== bind.deformed[i].y).length;
      expect(movedCount).toBeGreaterThan(effective.mesh.vertices.length / 2);
    }
  });

  it('normalizes arbitrary positive weights deterministically with at most 8 influences', () => {
    const normalized = normalizeWeightList([
      { boneId: 'a', weight: 2 },
      { boneId: 'b', weight: 1 },
      { boneId: 'a', weight: 1 },
      { boneId: 'bad', weight: -1 },
      { boneId: 'nan', weight: Number.NaN },
    ]);
    expect(normalized.map((w) => w.boneId)).toEqual(['a', 'b']);
    expect(normalized[0].weight).toBeCloseTo(0.75, 6);
    expect(normalized[1].weight).toBeCloseTo(0.25, 6);
    expect(normalized.reduce((sum, w) => sum + w.weight, 0)).toBeCloseTo(1, 6);
    const many = Array.from({ length: 12 }, (_, i) => ({ boneId: `b${i}`, weight: 1 }));
    expect(normalizeWeightList(many)).toHaveLength(8);
    expect(() => normalizeWeightList([{ boneId: 'a', weight: 0 }])).toThrow(/positive/i);
  });
});

describe('two-bone IK and constraints', () => {
  it('solves reachable targets, clamps unreachable targets and handles minimum reach', () => {
    const root = { x: 0, y: 0 };
    const reachable = solveTwoBoneIk({ root, target: { x: 80, y: 0 }, length1: 50, length2: 50 });
    expect(reachable.reachable).toBe(true);
    expect(reachable.joint.x).toBeCloseTo(40, 6);
    expect(Math.abs(reachable.joint.y)).toBeCloseTo(30, 6);
    expect(reachable.end.x).toBeCloseTo(80, 6);
    expect(reachable.end.y).toBeCloseTo(0, 6);
    expect(reachable.errorPx).toBeLessThan(1e-6);

    const far = solveTwoBoneIk({ root, target: { x: 300, y: 0 }, length1: 50, length2: 50 });
    expect(far.reachable).toBe(false);
    expect(far.distance).toBeCloseTo(100, 6);
    expect(far.rawDistance).toBeCloseTo(300, 6);
    expect(far.clampedTarget.x).toBeCloseTo(100, 6);
    expect(far.end.x).toBeCloseTo(100, 6);
    expect(far.end.y).toBeCloseTo(0, 6);

    const tooClose = solveTwoBoneIk({ root, target: { x: 5, y: 0 }, length1: 50, length2: 20, bendSign: -1 });
    expect(tooClose.minReach).toBeCloseTo(30, 6);
    expect(tooClose.distance).toBeCloseTo(30, 6);
    expect(tooClose.rawDistance).toBeCloseTo(5, 6);
    const same = solveTwoBoneIk({ root, target: { x: 5, y: 0 }, length1: 50, length2: 20, bendSign: -1 });
    expect(same).toEqual(tooClose);
    expect(Number.isFinite(tooClose.joint.x) && Number.isFinite(tooClose.joint.y)).toBe(true);
    expect(() => solveTwoBoneIk({ root, target: { x: Number.NaN, y: 0 }, length1: 50, length2: 50 })).toThrow(/finite/i);
    expect(() => solveTwoBoneIk({ root, target: { x: 10, y: 0 }, length1: 0, length2: 50 })).toThrow(/positive/i);
  });

  it('drives a humanoid arm toward a moved IK target and preserves bind pose at the rest target', () => {
    const { scene, rig, node } = sceneWithRig('character', 'humanoid', 'weighted-mesh', 3);
    const socket = rig.sockets.find((s) => s.id === 'socket:hand.l')!;
    const chain = rig.ikChains.find((c) => c.id === 'ik:arm.l')!;
    const withIk: Rig = {
      ...rig,
      constraints: [
        ...rig.constraints,
        {
          id: 'constraint:ik:arm.l',
          type: 'ik-chain',
          boneId: chain.boneIds[0],
          targetSocketId: chain.targetSocketId ?? undefined,
          targetX: socket.x,
          targetY: socket.y,
        },
      ],
    };
    const rest = evaluateSkeleton(withIk, node, poseOf(withIk));
    expect(rest.bindPose).toBe(true);
    expect(rest.ikResults['constraint:ik:arm.l'].reachable).toBe(true);

    const target = {
      ...withIk,
      constraints: withIk.constraints.map((c) =>
        c.id === 'constraint:ik:arm.l' ? { ...c, targetX: socket.x - 20, targetY: socket.y - 50 } : c,
      ),
    };
    const posed = poseOf(target);
    poseOf(target);
    // Include base pose from modified IK without overriding bones.
    const originalBones = Object.fromEntries(rig.bones.map((b) => [b.id, { x: b.x, y: b.y, rotationDeg: b.rotationDeg }]));
    const evaluated = evaluateSkeleton(target, node, originalBones);
    expect(evaluated.bindPose).toBe(false);
    const ikResult = evaluated.ikResults['constraint:ik:arm.l'];
    expect(ikResult.reachable).toBe(true);
    expect(ikResult.errorPx).toBeLessThan(0.5);
    expect(ikResult.requested).toEqual({ x: socket.x - 20, y: socket.y - 50 });
    const repeated = evaluateSkeleton(target, node, originalBones);
    expect(repeated.deformedById).toEqual(evaluated.deformedById);
    expect(posed).toEqual(poseOf(target));

    // Requesting the original socket target restores the bind pose without accumulated drift.
    const reset = {
      ...withIk,
      constraints: withIk.constraints.map((c) => (c.id === 'constraint:ik:arm.l' ? { ...c, targetX: socket.x, targetY: socket.y } : c)),
    };
    const restored = evaluateSkeleton(reset, node, originalBones);
    expect(restored.bindPose).toBe(true);
    expect(restored.deformedById).toEqual(evaluateSkeleton(rig, node, originalBones).deformedById);
    void scene;
  });

  it('reports unreachable IK and respects joint limits', () => {
    const { rig, node } = sceneWithRig('character', 'humanoid', 'weighted-mesh', 3);
    const socket = rig.sockets.find((s) => s.id === 'socket:hand.l')!;
    const chain = rig.ikChains.find((c) => c.id === 'ik:arm.l')!;
    const far: Rig = {
      ...rig,
      constraints: [
        ...rig.constraints,
        {
          id: 'constraint:ik:arm.l',
          type: 'ik-chain',
          boneId: chain.boneIds[0],
          targetSocketId: chain.targetSocketId ?? undefined,
          targetX: socket.x + 5000,
          targetY: socket.y - 5000,
        },
      ],
    };
    const evaluated = evaluateSkeleton(far, node, poseOf(far));
    expect(evaluated.ikResults['constraint:ik:arm.l'].reachable).toBe(false);
    expect(evaluated.ikResults['constraint:ik:arm.l'].errorPx).toBeGreaterThan(10);
    for (const vertex of evaluated.deformed) expect(Number.isFinite(vertex.x) && Number.isFinite(vertex.y)).toBe(true);

    const limited: Rig = {
      ...rig,
      constraints: [
        ...rig.constraints.filter((c) => c.boneId !== 'bone:lower-arm.l'),
        { id: 'limit:lower-arm.l', type: 'rotation-limit', boneId: 'bone:lower-arm.l', minDeg: 0, maxDeg: 0 },
        {
          id: 'constraint:ik:arm.l',
          type: 'ik-chain',
          boneId: chain.boneIds[0],
          targetSocketId: chain.targetSocketId ?? undefined,
          targetX: socket.x - 60,
          targetY: socket.y - 80,
        },
      ],
    };
    const limitedResult = evaluateSkeleton(limited, node, poseOf(limited));
    expect(limitedResult.ikResults['constraint:ik:arm.l'].reachable).toBe(false);
    expect(limitedResult.bones['bone:lower-arm.l'].deltaRotationDeg).toBeCloseTo(0, 6);
  });

  it('wraps angles near the reference delta for bounded interpolation stems', () => {
    expect(wrapNear(370, 10)).toBeCloseTo(10, 6);
    expect(wrapNear(-350, 10)).toBeCloseTo(10, 6);
    expect(wrapNear(190, 0)).toBeCloseTo(-170, 6);
  });

  it('reports unsupported active IK constraints explicitly and uses implicit mesh in rigid mode', () => {
    const { rig, node } = sceneWithRig('character', 'humanoid', 'weighted-mesh', 3);
    const unsupported: Rig = {
      ...rig,
      constraints: [
        ...rig.constraints,
        {
          id: 'constraint:ik-unsupported',
          type: 'ik-chain',
          boneId: 'bone:hips',
          targetSocketId: 'socket:hand.l',
          targetX: 100,
          targetY: 120,
        },
      ],
    };
    const result = evaluateSkeleton(unsupported, node, poseOf(rig));
    const entry = result.ikResults['constraint:ik-unsupported'];
    expect(entry).toBeDefined();
    expect(entry.reachable).toBe(false);
    expect(entry.reason).toMatch(/two-bone/i);
    expect(Number.isFinite(entry.errorPx)).toBe(true);

    // Rigid mode with a preserved stored mesh renders the implicit rigid grid.
    const rigid: Rig = { ...rig, mode: 'rigid-cutout' };
    expect(getEffectiveMesh(rigid, node).implicit).toBe(true);
    expect(rigid.mesh).not.toBeNull();
  });
});
