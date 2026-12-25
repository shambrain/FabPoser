import { describe, expect, it } from 'vitest';
import { createAnimationScene, type AnimationClip, type AnimationScene, type ObjectNode } from './sceneGraph';
import { attachRigForNode } from './rigTemplates';
import { evaluateAnimation } from './evaluator';
import {
  createBone,
  moveBoneJoint,
  regenerateProximityWeights,
  removeBone,
  reparentBone,
  resetRigPose,
  setBonePose,
  setBoneRotationLimit,
  setIkChainEnabled,
  setIkTarget,
  setRigMode,
  setVertexWeight,
  normalizeAllRigWeights,
  rebuildRigMesh,
} from './rigEditing';

const SHA = 'd'.repeat(64);

function objectNode(category: ObjectNode['category']): ObjectNode {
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
    pivot: { x: 200, y: 220 },
    depth: 0.5,
    bounds: { x: 50, y: 20, width: 300, height: 400 },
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
      operation: 'rig editing test',
      derivedFrom: ['source'],
    },
    confidence: 0.8,
    validationState: 'unreviewed',
  };
}

function humanoidScene(mode: 'rigid-cutout' | 'weighted-mesh' | 'hybrid' = 'weighted-mesh'): AnimationScene {
  const scene = createAnimationScene({ id: 'scene:rig-edit', width: 500, height: 500, sourceSha256: SHA });
  scene.nodes = [objectNode('character')];
  return attachRigForNode(scene, 'node:subject', { rigId: 'rig:test', templateId: 'humanoid', mode, meshResolution: 3 });
}

describe('functional rig editing', () => {
  it('creates, renames, reparents and safely removes bones', () => {
    let scene = humanoidScene('weighted-mesh');
    const rig = () => scene.rigs[0];
    const originalBones = rig().bones.length;
    scene = createBone(scene, 'rig:test', { boneId: 'bone:custom', name: 'Custom', parentId: 'bone:hand.l', x: 100, y: 100 });
    expect(rig().bones.some((b) => b.id === 'bone:custom' && b.parentId === 'bone:hand.l')).toBe(true);
    expect(rig().joints.some((j) => j.boneId === 'bone:custom')).toBe(true);
    expect(() => createBone(scene, 'rig:test', { boneId: 'bone:custom' })).toThrow(/already exists/i);
    expect(() => reparentBone(scene, 'rig:test', 'bone:chest', 'bone:custom')).toThrow(/cycle/i);
    expect(() => reparentBone(scene, 'rig:test', 'bone:chest', 'bone:chest')).toThrow(/itself/i);
    scene = reparentBone(scene, 'rig:test', 'bone:custom', null);
    expect(rig().bones.find((b) => b.id === 'bone:custom')?.parentId).toBeNull();
    expect(() => removeBone(scene, 'rig:test', 'bone:chest')).toThrow(/child/i);
    const shown = evaluateAnimation(scene, null, 0);
    expect(shown.rigs['rig:test'].mesh.vertices.length).toBeGreaterThan(0);
    scene = removeBone(scene, 'rig:test', 'bone:custom');
    expect(rig().bones.length).toBe(originalBones);
    expect(rig().joints.some((j) => j.boneId === 'bone:custom')).toBe(false);
    for (const vertex of rig().mesh!.vertices) {
      expect(vertex.weights.reduce((sum, w) => sum + w.weight, 0)).toBeCloseTo(1, 5);
      expect(vertex.weights.some((w) => w.boneId === 'bone:custom')).toBe(false);
    }
  });

  it('moves joint pivots with descendants/sockets while keeping bind pose unchanged', () => {
    let scene = humanoidScene('weighted-mesh');
    const before = scene.rigs[0];
    const evalBefore = evaluateAnimation(scene, null, 0);
    const headBefore = before.bones.find((b) => b.id === 'bone:head')!;
    const faceBefore = before.bones.find((b) => b.id === 'bone:face')!;
    // Moving the head joint moves the face descendant and its socket too.
    scene = moveBoneJoint(scene, 'rig:test', 'bone:head', headBefore.bindX + 15, headBefore.bindY - 10);
    const after = scene.rigs[0];
    const headAfter = after.bones.find((b) => b.id === 'bone:head')!;
    const faceAfter = after.bones.find((b) => b.id === 'bone:face')!;
    expect(headAfter.bindX).toBeCloseTo(headBefore.bindX + 15, 6);
    expect(headAfter.bindY).toBeCloseTo(headBefore.bindY - 10, 6);
    expect(faceAfter.bindX).toBeCloseTo(faceBefore.bindX + 15, 6);
    expect(faceAfter.bindY).toBeCloseTo(faceBefore.bindY - 10, 6);
    const evalAfter = evaluateAnimation(scene, null, 0);
    expect(evalAfter.rigs['rig:test'].mesh.bindPose).toBe(true);
    expect(evalAfter.rigs['rig:test'].deformedVertices).toEqual(evalBefore.rigs['rig:test'].deformedVertices);
  });

  it('sets pose, enforces joint limits, resets bind pose and switches deformation modes', () => {
    let scene = humanoidScene('rigid-cutout');
    expect(scene.rigs[0].mesh).toBeNull();
    scene = setBonePose(scene, 'rig:test', 'bone:head', { rotationDeg: -90 + 60 });
    let evaluated = evaluateAnimation(scene, null, 0);
    expect(evaluated.rigs['rig:test'].bones['bone:head'].deltaRotationDeg).toBeCloseTo(25, 6);
    scene = setBoneRotationLimit(scene, 'rig:test', 'bone:head', { minDeg: -15, maxDeg: 15 });
    evaluated = evaluateAnimation(scene, null, 0);
    expect(evaluated.rigs['rig:test'].bones['bone:head'].deltaRotationDeg).toBeCloseTo(15, 6);
    expect(() => setBoneRotationLimit(scene, 'rig:test', 'bone:head', { minDeg: 20, maxDeg: 10 })).toThrow(/minDeg/i);
    scene = setBoneRotationLimit(scene, 'rig:test', 'bone:head', null);
    expect(scene.rigs[0].constraints.some((c) => c.boneId === 'bone:head' && c.type === 'rotation-limit')).toBe(false);

    scene = setRigMode(scene, 'rig:test', 'weighted-mesh', { meshResolution: 4 });
    expect(scene.rigs[0].mode).toBe('weighted-mesh');
    expect(scene.rigs[0].mesh?.vertices.length).toBe(16);
    expect(scene.rigs[0].mesh?.deformationMode).toBe('weighted');
    scene = setRigMode(scene, 'rig:test', 'hybrid');
    expect(scene.rigs[0].mesh?.deformationMode).toBe('hybrid');
    scene = rebuildRigMesh(scene, 'rig:test', 3);
    expect(scene.rigs[0].mesh?.vertices.length).toBe(9);
    scene = setRigMode(scene, 'rig:test', 'rigid-cutout');
    // Non-destructive: stored mesh/weights are preserved while rigid mode renders the implicit grid.
    expect(scene.rigs[0].mesh?.vertices.length).toBe(9);
    expect(evaluateAnimation(scene, null, 0).rigs['rig:test'].mesh.implicit).toBe(true);
    expect(() => rebuildRigMesh(scene, 'rig:test', 3)).toThrow(/rigid cutout/i);

    scene = setRigMode(scene, 'rig:test', 'weighted-mesh', { meshResolution: 3 });
    expect(evaluateAnimation(scene, null, 0).rigs['rig:test'].mesh.implicit).toBe(false);
    scene = setBonePose(scene, 'rig:test', 'bone:head', { rotationDeg: -60 });
    evaluated = evaluateAnimation(scene, null, 0);
    expect(evaluated.rigs['rig:test'].mesh.bindPose).toBe(false);
    scene = resetRigPose(scene, 'rig:test');
    evaluated = evaluateAnimation(scene, null, 0);
    expect(evaluated.rigs['rig:test'].mesh.bindPose).toBe(true);
    expect(scene.rigs[0].bones.find((b) => b.id === 'bone:head')?.rotationDeg).toBe(-90);
  });

  it('edits, normalizes and regenerates mesh weights with validation', () => {
    let scene = humanoidScene('weighted-mesh');
    const vertex = scene.rigs[0].mesh!.vertices[0];
    const boneIds = scene.rigs[0].bones.slice(0, 3).map((b) => b.id);
    scene = setVertexWeight(scene, 'rig:test', vertex.id, boneIds[0], 0.5);
    const updated = scene.rigs[0].mesh!.vertices.find((v) => v.id === vertex.id)!;
    expect(updated.weights.some((w) => w.boneId === boneIds[0])).toBe(true);
    expect(updated.weights.reduce((sum, w) => sum + w.weight, 0)).toBeCloseTo(1, 5);
    expect(updated.weights.every((w) => w.weight > 0 && w.weight <= 1)).toBe(true);

    scene = setVertexWeight(scene, 'rig:test', vertex.id, boneIds[0], 0);
    expect(scene.rigs[0].mesh!.vertices.find((v) => v.id === vertex.id)!.weights.some((w) => w.boneId === boneIds[0])).toBe(false);
    expect(() => setVertexWeight(scene, 'rig:test', vertex.id, 'bone:missing', 0.5)).toThrow(/does not exist/i);
    expect(() => setVertexWeight(scene, 'rig:test', 'vertex:missing', boneIds[0], 0.5)).toThrow(/vertex/i);
    expect(() => setVertexWeight(scene, 'rig:test', vertex.id, boneIds[0], Number.NaN)).toThrow(/finite/i);
    expect(() => setVertexWeight(scene, 'rig:test', vertex.id, boneIds[0], -1)).toThrow(/between 0 and 1/i);
    for (const boneId of boneIds.slice(1)) scene = setVertexWeight(scene, 'rig:test', vertex.id, boneId, 0.2);
    // Removing the final positive influence is rejected.
    let single = scene;
    const currentWeights = single.rigs[0].mesh!.vertices.find((v) => v.id === vertex.id)!.weights;
    for (const item of currentWeights.slice(0, -1)) single = setVertexWeight(single, 'rig:test', vertex.id, item.boneId, 0);
    expect(() => setVertexWeight(single, 'rig:test', vertex.id, currentWeights[currentWeights.length - 1].boneId, 0)).toThrow(
      /at least one/i,
    );
    // Adding >8 influences is rejected before sanitize.
    let many = scene;
    const extraBones = many.rigs[0].bones.slice(3, 10).map((b) => b.id);
    for (const boneId of extraBones) {
      try {
        many = setVertexWeight(many, 'rig:test', vertex.id, boneId, 0.1);
      } catch {
        // expected once 8 influences are reached
      }
    }
    expect(many.rigs[0].mesh!.vertices.find((v) => v.id === vertex.id)!.weights.length).toBeLessThanOrEqual(8);

    scene = regenerateProximityWeights(scene, 'rig:test', 2);
    expect(scene.rigs[0].mesh!.vertices.every((v) => v.weights.length >= 1 && v.weights.length <= 2)).toBe(true);
    expect(scene.rigs[0].mesh!.vertices.every((v) => Math.abs(v.weights.reduce((s, w) => s + w.weight, 0) - 1) < 1e-5)).toBe(true);
    scene = normalizeAllRigWeights(scene, 'rig:test');
    expect(scene.rigs[0].mesh!.vertices.length).toBe(9);
  });

  it('enables two-bone IK, moves targets, records track cleanup and removes disabled chains', () => {
    let scene = humanoidScene('weighted-mesh');
    scene = setIkChainEnabled(scene, 'rig:test', 'ik:arm.l', true);
    const constraint = scene.rigs[0].constraints.find((c) => c.type === 'ik-chain')!;
    expect(constraint.boneId).toBe('bone:upper-arm.l');
    expect(constraint.targetSocketId).toBe('socket:hand.l');
    expect(constraint.targetX).toBe(scene.rigs[0].sockets.find((s) => s.id === 'socket:hand.l')!.x);
    const socket = scene.rigs[0].sockets.find((s) => s.id === 'socket:hand.l')!;
    scene = setIkTarget(scene, 'rig:test', 'ik:arm.l', socket.x - 20, socket.y - 50);
    const evaluated = evaluateAnimation(scene, null, 0);
    expect(evaluated.rigs['rig:test'].ik[constraint.id].reachable).toBe(true);
    expect(evaluated.rigs['rig:test'].mesh.bindPose).toBe(false);
    scene = resetRigPose(scene, 'rig:test', { includeIkTargets: true });
    expect(evaluateAnimation(scene, null, 0).rigs['rig:test'].mesh.bindPose).toBe(true);
    expect(() => setIkChainEnabled(scene, 'rig:test', 'ik:missing', true)).toThrow(/does not exist/i);
    scene = setIkChainEnabled(scene, 'rig:test', 'ik:arm.l', false);
    expect(scene.rigs[0].constraints.some((c) => c.type === 'ik-chain')).toBe(false);
    expect(() => setIkTarget(scene, 'rig:test', 'ik:arm.l', 0, 0)).toThrow(/not enabled/i);

    // Removing the second bone of an enabled two-bone IK chain also drops its
    // now-orphaned ik-chain constraint after descendants are safely removed.
    let orphan = humanoidScene('weighted-mesh');
    orphan = setIkChainEnabled(orphan, 'rig:test', 'ik:arm.l', true);
    const chainBones = orphan.rigs[0].ikChains.find((c) => c.id === 'ik:arm.l')!.boneIds;
    const descendant = orphan.rigs[0].bones.find((b) => b.parentId === chainBones[1]);
    if (descendant) orphan = removeBone(orphan, 'rig:test', descendant.id);
    orphan = removeBone(orphan, 'rig:test', chainBones[1]);
    expect(orphan.rigs[0].ikChains.some((c) => c.id === 'ik:arm.l')).toBe(false);
    expect(orphan.rigs[0].constraints.some((c) => c.type === 'ik-chain' && c.boneId === chainBones[0])).toBe(false);

    // Remove a bone used by bone tracks + IK chains and verify all references are cleaned.
    const clip: AnimationClip = {
      id: 'clip:test',
      name: 'Test',
      duration: 1,
      frameRate: 24,
      loop: false,
      tracks: [
        {
          id: 'track:hand',
          kind: 'bone',
          targetId: 'rig:test',
          property: 'bone:hand.l:rotationDeg',
          keys: [
            { id: 'k:0', time: 0, value: 100, interpolation: 'linear' },
            { id: 'k:1', time: 1, value: 130, interpolation: 'linear' },
          ],
        },
      ],
      events: [],
      provenance: {
        kind: 'manually-repaired',
        sourceAssetId: 'source',
        sourceSha256: SHA,
        operation: 'test',
        derivedFrom: [],
      },
    };
    scene = { ...scene, clips: [clip] };
    scene = removeBone(scene, 'rig:test', 'bone:hand.l');
    expect(scene.clips[0].tracks.some((t) => t.property.includes('hand.l'))).toBe(false);
    expect(scene.rigs[0].bones.some((b) => b.id === 'bone:hand.l')).toBe(false);
    expect(evaluateAnimation(scene, null, 0).rigs['rig:test'].mesh.vertices.length).toBeGreaterThan(0);
  });
});
