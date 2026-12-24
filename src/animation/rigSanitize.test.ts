import { describe, expect, it } from 'vitest';
import { sanitizeAnimationScene, createAnimationScene, type AnimationScene, type ObjectNode } from './sceneGraph';
import { attachRigForNode, validateRig } from './rigTemplates';

const SHA = 'e'.repeat(64);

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
    pivot: { x: 250, y: 250 },
    depth: 0.5,
    bounds: { x: 20, y: 20, width: 460, height: 460 },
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
      operation: 'rig sanitize test',
      derivedFrom: ['source'],
    },
    confidence: 0.8,
    validationState: 'approved',
  };
}

function validScene(): AnimationScene {
  const scene = createAnimationScene({ id: 'scene:rig-sanitize', width: 500, height: 500, sourceSha256: SHA });
  scene.nodes = [objectNode()];
  const rigged = attachRigForNode(scene, 'node:subject', {
    rigId: 'rig:test',
    templateId: 'humanoid',
    mode: 'weighted-mesh',
    meshResolution: 3,
  });
  return sanitizeAnimationScene(JSON.parse(JSON.stringify(rigged)));
}

function cloneScene(scene: AnimationScene): AnimationScene {
  return JSON.parse(JSON.stringify(scene)) as AnimationScene;
}

function expectStrictFailure(mutator: (scene: AnimationScene) => void, pattern: RegExp): void {
  const scene = cloneScene(validScene());
  mutator(scene);
  expect(() => sanitizeAnimationScene(scene)).toThrow(pattern);
}

describe('corrupt rig and mesh input handling', () => {
  it('accepts a valid rigged weighted-mesh scene and templates pass structural validation', () => {
    const scene = validScene();
    expect(validateRig(scene.rigs[0], scene).ok).toBe(true);
    expect(scene.rigs[0].mesh?.vertices.length).toBe(9);
    expect(scene.rigs[0].mesh?.triangles.length).toBe(8);
  });

  it('rejects non-finite bones, weights, vertex coordinates and IK targets', () => {
    expectStrictFailure((s) => (s.rigs[0].bones[0].x = Number.NaN), /finite/i);
    expectStrictFailure((s) => (s.rigs[0].bones[0].length = Number.POSITIVE_INFINITY), /finite/i);
    expectStrictFailure((s) => (s.rigs[0].mesh!.vertices[0].x = Number.NaN), /finite/i);
    expectStrictFailure((s) => (s.rigs[0].mesh!.vertices[0].weights[0].weight = Number.NaN), /finite/i);
    expectStrictFailure((s) => {
      s.rigs[0].constraints.push({
        id: 'constraint:ik-test',
        type: 'ik-chain',
        boneId: 'bone:upper-arm.l',
        targetSocketId: 'socket:hand.l',
        targetX: Number.POSITIVE_INFINITY,
        targetY: 0,
      });
    }, /finite/i);
  });

  it('rejects invalid weights, duplicate influences, missing bones and bad sums', () => {
    expectStrictFailure((s) => (s.rigs[0].mesh!.vertices[0].weights[0].weight = -0.5), /weight/i);
    expectStrictFailure((s) => (s.rigs[0].mesh!.vertices[0].weights[0].weight = 1.5), /weight/i);
    expectStrictFailure((s) => (s.rigs[0].mesh!.vertices[0].weights = []), /weights/i);
    expectStrictFailure((s) => (s.rigs[0].mesh!.vertices[0].weights[0].weight = 0.1), /sum/i);
    expectStrictFailure((s) => {
      const vertex = s.rigs[0].mesh!.vertices[0];
      vertex.weights = [
        { boneId: 'bone:hips', weight: 0.5 },
        { boneId: 'bone:hips', weight: 0.5 },
      ];
    }, /duplicate bone influence/i);
    expectStrictFailure((s) => {
      s.rigs[0].mesh!.vertices[0].weights = [{ boneId: 'bone:missing', weight: 1 }];
    }, /does not exist/i);
    expectStrictFailure((s) => {
      s.rigs[0].mesh!.vertices[0].weights = Array.from({ length: 9 }, (_, i) => ({
        boneId: s.rigs[0].bones[i % s.rigs[0].bones.length].id,
        weight: 1 / 9,
      }));
    }, /1\.\.8|weights/i);
  });

  it('rejects invalid triangle topology, degenerate triangles and oversized counts', () => {
    expectStrictFailure((s) => (s.rigs[0].mesh!.triangles[0] = [0, 1, 999]), /valid vertex indices/i);
    expectStrictFailure((s) => (s.rigs[0].mesh!.triangles[0] = [0, 0, 1]), /distinct/i);
    expectStrictFailure((s) => ((s.rigs[0].mesh!.triangles as unknown as unknown[])[0] = [0, 1]), /three valid vertex/i);
    expectStrictFailure((s) => {
      const mesh = s.rigs[0].mesh!;
      mesh.vertices[1].x = mesh.vertices[0].x;
      mesh.vertices[1].y = mesh.vertices[0].y;
    }, /zero area/i);
    expectStrictFailure((s) => (s.rigs[0].mesh!.triangles = []), /at least 3 vertices and 1 triangle/i);
    expectStrictFailure((s) => (s.rigs[0].mesh!.vertices = []), /at least one vertex/i);
  });

  it('rejects invalid IK chain topology, oversized chains and missing bones', () => {
    expectStrictFailure((s) => {
      s.rigs[0].ikChains[0].boneIds = ['bone:upper-arm.l', 'bone:missing'];
    }, /does not exist/i);
    expectStrictFailure((s) => {
      s.rigs[0].ikChains[0].boneIds = Array.from({ length: 65 }, (_, i) => `bone:missing-${i}`);
    }, /exceeds 64|does not exist/i);
    expectStrictFailure((s) => {
      s.rigs[0].ikChains[0].targetSocketId = 'socket:missing';
    }, /does not exist/i);
    expectStrictFailure((s) => {
      s.rigs[0].ikChains[0].boneIds = ['bone:h', 'bone:hips'];
    }, /does not exist/i);
  });

  it('validateRig reports malformed geometry without throwing', () => {
    const scene = cloneScene(validScene());
    const rig = scene.rigs[0];
    rig.mesh!.vertices[0].x = Number.NaN;
    rig.mesh!.vertices[1].weights = [
      { boneId: 'bone:hips', weight: 0.5 },
      { boneId: 'bone:hips', weight: 0.5 },
    ];
    rig.mesh!.triangles.push([0, 0, 1]);
    rig.ikChains[0].boneIds = ['bone:hips'];
    const result = validateRig(rig, scene);
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => /invalid coordinates/i.test(e))).toBe(true);
    expect(result.errors.some((e) => /duplicate influence/i.test(e))).toBe(true);
    expect(result.errors.some((e) => /distinct|zero area/i.test(e))).toBe(true);
    expect(result.errors.some((e) => /two-bone/i.test(e))).toBe(true);
  });

  it('lenient repair mode drops unusable entries instead of crashing', () => {
    const scene = cloneScene(validScene());
    scene.rigs[0].mesh!.vertices[0].weights = [{ boneId: 'bone:missing', weight: 1 }];
    const repaired = sanitizeAnimationScene(scene, { strict: false });
    expect(repaired.rigs.length).toBe(1);
    expect(repaired.rigs[0].mesh!.vertices.length).toBe(8);
    // Triangles referencing the dropped vertex are dropped rather than remapped to shifted vertices.
    const repairedMesh = repaired.rigs[0].mesh!;
    expect(repairedMesh.triangles.length).toBeLessThan(8);
    expect(repairedMesh.triangles.every((tri) => tri.every((idx) => idx >= 0 && idx < repairedMesh.vertices.length))).toBe(true);
    expect(validateRig(repaired.rigs[0], repaired).ok).toBe(true);
  });
});
