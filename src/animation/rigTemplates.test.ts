import { describe, expect, it } from 'vitest';
import { createAnimationScene, removeRig, type AnimationScene, type ObjectNode, type Rig, type SceneNodeCategory } from './sceneGraph';
import {
  RIG_TEMPLATES,
  attachRigForNode,
  createRigForNode,
  selectRigTemplateForCategory,
  validateRig,
  type RigTemplateId,
} from './rigTemplates';

const SHA = 'd'.repeat(64);

function node(id: string, category: SceneNodeCategory): ObjectNode {
  return {
    id,
    name: id,
    category,
    role: 'object',
    parentId: null,
    children: [],
    visible: true,
    locked: false,
    opacity: 1,
    transform: { x: 10, y: 20, rotation: 0, scaleX: 1, scaleY: 1 },
    pivot: { x: 200, y: 300 },
    depth: 0.5,
    bounds: { x: 100, y: 150, width: 200, height: 300 },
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
      operation: 'test node',
      derivedFrom: ['source'],
    },
    confidence: 0.8,
    validationState: 'unreviewed',
  };
}

function sceneWith(category: SceneNodeCategory, id = 'node:subject'): AnimationScene {
  const scene = createAnimationScene({ id: 'scene:rig', width: 512, height: 512, sourceSha256: SHA });
  scene.nodes = [node(id, category)];
  return scene;
}

describe('object-specific rig templates', () => {
  it('maps object categories to specific templates and never forces human anatomy onto others', () => {
    expect(Object.keys(RIG_TEMPLATES).sort()).toEqual(['creature', 'humanoid', 'mechanical-aircraft', 'prop-pivot']);
    expect(selectRigTemplateForCategory('character')).toBe('humanoid');
    expect(selectRigTemplateForCategory('character-part')).toBe('humanoid');
    expect(selectRigTemplateForCategory('vehicle')).toBe('mechanical-aircraft');
    expect(selectRigTemplateForCategory('mechanical-component')).toBe('mechanical-aircraft');
    expect(selectRigTemplateForCategory('creature')).toBe('creature');
    expect(selectRigTemplateForCategory('prop')).toBe('prop-pivot');
    expect(selectRigTemplateForCategory('weapon')).toBe('prop-pivot');
    expect(selectRigTemplateForCategory('background')).toBeNull();
    expect(selectRigTemplateForCategory('generic')).toBeNull();
    expect(selectRigTemplateForCategory('effect')).toBeNull();
    expect(RIG_TEMPLATES.humanoid.compatibleCategories).not.toContain('vehicle');
    expect(RIG_TEMPLATES['mechanical-aircraft'].compatibleCategories).not.toContain('character');
  });

  it('creates distinct humanoid, aircraft, prop and creature rigs with object-specific anatomy', () => {
    const cases: Array<{ category: SceneNodeCategory; template: RigTemplateId; requiredBones: string[] }> = [
      {
        category: 'character',
        template: 'humanoid',
        requiredBones: [
          'head',
          'neck',
          'spine',
          'chest',
          'shoulder.l',
          'upper-arm.l',
          'lower-arm.l',
          'hand.l',
          'hips',
          'upper-leg.l',
          'lower-leg.l',
          'foot.l',
          'face',
          'hair',
          'clothing.top',
        ],
      },
      {
        category: 'vehicle',
        template: 'mechanical-aircraft',
        requiredBones: [
          'body',
          'wing.l',
          'wing.r',
          'aileron.l',
          'elevator',
          'rudder',
          'propeller',
          'wheel.l',
          'wheel.r',
          'door.l',
          'hinge.door.l',
        ],
      },
      { category: 'prop', template: 'prop-pivot', requiredBones: ['main-pivot', 'grip', 'component'] },
      {
        category: 'creature',
        template: 'creature',
        requiredBones: ['body', 'spine', 'head', 'jaw', 'limb.front.l', 'limb.front.r', 'limb.back.l', 'tail', 'wing.l', 'appendage'],
      },
    ];
    for (const testCase of cases) {
      const scene = sceneWith(testCase.category);
      const rig = createRigForNode(scene, 'node:subject', { rigId: `rig:${testCase.template}`, templateId: testCase.template });
      expect(rig.templateId).toBe(testCase.template);
      expect(RIG_TEMPLATES[testCase.template].defaultMode).toBe('rigid-cutout');
      expect(rig.mode).toBe('rigid-cutout');
      expect(rig.mesh).toBeNull();
      const boneIds = rig.bones.map((b) => b.id);
      for (const boneId of testCase.requiredBones) expect(boneIds).toContain(`bone:${boneId}`);
      expect(rig.bindPose.length).toBe(rig.bones.length);
      expect(rig.confidence).toBeGreaterThan(0.5);
      expect(rig.provenance.sourceSha256).toBe(SHA);
      expect(rig.provenance.operation).toContain(testCase.template);
      const result = validateRig(rig, scene);
      expect(result.errors).toEqual([]);
      expect(result.ok).toBe(true);
      // Coordinates stay inside a bounded area around the node bounds.
      for (const joint of rig.joints) {
        expect(joint.x).toBeGreaterThanOrEqual(80);
        expect(joint.x).toBeLessThanOrEqual(320);
        expect(joint.y).toBeGreaterThanOrEqual(140);
        expect(joint.y).toBeLessThanOrEqual(480);
      }
    }
    const humanoid = createRigForNode(sceneWith('character'), 'node:subject', { rigId: 'rig:h', templateId: 'humanoid' });
    expect(humanoid.mesh).toBeNull();
    expect(humanoid.ikChains.length).toBeGreaterThan(0);
    expect(humanoid.constraints.some((c) => c.type === 'rotation-limit')).toBe(true);
    expect(humanoid.sockets.some((s) => /hand/i.test(s.id))).toBe(true);
    const aircraft = createRigForNode(sceneWith('vehicle'), 'node:subject', { rigId: 'rig:a', templateId: 'mechanical-aircraft' });
    expect(aircraft.mesh).toBeNull();
    expect(aircraft.constraints.some((c) => /aileron|elevator|rudder/.test(c.boneId))).toBe(true);
  });

  it('supports rigid cutout, hybrid and weighted mesh rigs with normalized weights', () => {
    for (const mode of ['hybrid', 'weighted-mesh'] as const) {
      const scene = sceneWith('character');
      const rig = createRigForNode(scene, 'node:subject', {
        rigId: `rig:${mode}`,
        templateId: 'humanoid',
        mode,
        meshResolution: 3,
      });
      expect(rig.mode).toBe(mode);
      expect(rig.mesh).not.toBeNull();
      expect(rig.mesh!.vertices.length).toBe(9);
      expect(rig.mesh!.triangles.length).toBe(8);
      for (const vertex of rig.mesh!.vertices) {
        expect(vertex.weights.length).toBeGreaterThan(0);
        const sum = vertex.weights.reduce((total, w) => total + w.weight, 0);
        expect(sum).toBeCloseTo(1, 6);
      }
      expect(validateRig(rig, scene).errors).toEqual([]);
    }
    const bad = createRigForNode(sceneWith('character'), 'node:subject', { rigId: 'rig:bad', templateId: 'humanoid' });
    expect(() => validateRig({ ...bad, mode: 'weighted-mesh', mesh: null }, sceneWith('character'))).not.toThrow();
    const result = validateRig({ ...bad, mode: 'weighted-mesh', mesh: null }, sceneWith('character'));
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => /mesh/i.test(e))).toBe(true);
  });

  it('attaches one rig per node and rejects incompatible categories or duplicate rigs', () => {
    const scene = sceneWith('vehicle');
    const withRig = attachRigForNode(scene, 'node:subject', { rigId: 'rig:aircraft' });
    expect(withRig.rigs.length).toBe(1);
    expect(withRig.nodes[0].rigId).toBe('rig:aircraft');
    expect(() => attachRigForNode(withRig, 'node:subject', { rigId: 'rig:second' })).toThrow(/already has a rig/i);
    expect(() => createRigForNode(sceneWith('vehicle'), 'node:subject', { rigId: 'rig:wrong', templateId: 'humanoid' })).toThrow(
      /incompatible|compatible/i,
    );
    expect(() => createRigForNode(sceneWith('background'), 'node:subject', { rigId: 'rig:none' })).toThrow(/no rig template|compatible/i);
    const removed = removeRig(withRig, 'rig:aircraft');
    expect(removed.rigs).toEqual([]);
    expect(removed.nodes[0].rigId).toBeNull();
  });

  it('detects bone cycles, invalid constraints, IK targets, mesh weights and incompatible templates', () => {
    const scene = sceneWith('character');
    const valid = createRigForNode(scene, 'node:subject', { rigId: 'rig:valid', templateId: 'humanoid' });
    expect(validateRig(valid, scene).ok).toBe(true);

    const cycle: Rig = {
      ...valid,
      bones: valid.bones.map((b, i) => (i === 0 ? { ...b, parentId: valid.bones[1].id } : b)),
    };
    expect(validateRig(cycle, scene).errors.some((e) => /cycle/i.test(e))).toBe(true);

    const missingBoneRef: Rig = {
      ...valid,
      constraints: [{ id: 'c:bad', type: 'rotation-limit', boneId: 'bone:missing', minDeg: -10, maxDeg: 10 }],
    };
    expect(validateRig(missingBoneRef, scene).errors.some((e) => /constraint|missing|does not exist/i.test(e))).toBe(true);

    const badIk: Rig = {
      ...valid,
      ikChains: [{ id: 'ik:bad', name: 'Bad IK', boneIds: ['bone:upper-arm.l'], targetSocketId: 'socket:missing' }],
    };
    expect(validateRig(badIk, scene).errors.some((e) => /ik|socket/i.test(e))).toBe(true);

    const weighted = createRigForNode(scene, 'node:subject', { rigId: 'rig:w', templateId: 'humanoid', mode: 'weighted-mesh' });
    const badWeights: Rig = {
      ...weighted,
      mesh: {
        ...weighted.mesh!,
        vertices: weighted.mesh!.vertices.map((v, i) => (i === 0 ? { ...v, weights: [{ ...v.weights[0], weight: 0.2 }] } : v)),
      },
    };
    expect(validateRig(badWeights, scene).errors.some((e) => /weight/i.test(e))).toBe(true);

    const vehicleScene = sceneWith('vehicle');
    expect(() => createRigForNode(vehicleScene, 'node:subject', { rigId: 'rig:prop', templateId: 'prop-pivot' })).toThrow(
      /incompatible|compatible/i,
    );

    const nonFinite: Rig = {
      ...valid,
      constraints: [
        ...valid.constraints,
        { id: 'c:nan', type: 'rotation-limit', boneId: valid.bones[0].id, minDeg: Number.NaN, maxDeg: 15 },
        {
          id: 'c:inf',
          type: 'translation-limit',
          boneId: valid.bones[0].id,
          minValue: -10,
          maxValue: Number.POSITIVE_INFINITY,
        },
      ],
      sockets: [...valid.sockets, { id: 'socket:nan', name: 'NaN', x: Number.NaN, y: 0, boneId: null }],
      pins: [...valid.pins, { id: 'pin:inf', name: 'Inf', x: 0, y: Number.POSITIVE_INFINITY, boneId: null }],
      joints: valid.joints.map((joint, i) => (i === 0 ? { ...joint, x: Number.NaN } : joint)),
    };
    const nonFiniteResult = validateRig(nonFinite, scene);
    expect(nonFiniteResult.ok).toBe(false);
    expect(nonFiniteResult.errors.some((e) => /non-finite/i.test(e))).toBe(true);
    expect(nonFiniteResult.errors.some((e) => /socket.*invalid coordinates/i.test(e))).toBe(true);
    expect(nonFiniteResult.errors.some((e) => /pin.*invalid coordinates/i.test(e))).toBe(true);
    expect(nonFiniteResult.errors.some((e) => /joint.*invalid/i.test(e))).toBe(true);
    const aircraft = createRigForNode(vehicleScene, 'node:subject', { rigId: 'rig:aircraft', templateId: 'mechanical-aircraft' });
    const incompatible: Rig = { ...aircraft, templateId: 'humanoid' };
    const result = validateRig(incompatible, vehicleScene);
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => /incompatible|compatible/i.test(e))).toBe(true);
  });
});
