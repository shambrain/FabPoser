import { describe, expect, it } from 'vitest';
import { createAnimationScene, type AnimationClip, type AnimationScene, type ObjectNode } from './sceneGraph';
import { attachRigForNode } from './rigTemplates';
import { cubicBezierEase, evaluateAnimation, evaluateAtFrame, validateRigPlayback } from './evaluator';

const SHA = 'e'.repeat(64);

function objectNode(id = 'node:object-1'): ObjectNode {
  return {
    id,
    name: 'Subject',
    category: 'character',
    role: 'object',
    parentId: null,
    children: [],
    visible: true,
    locked: false,
    opacity: 0.5,
    transform: { x: 0, y: 5, rotation: 0, scaleX: 1, scaleY: 1 },
    pivot: { x: 100, y: 100 },
    depth: 0.5,
    bounds: { x: 50, y: 50, width: 100, height: 100 },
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

function baseScene(): AnimationScene {
  const scene = createAnimationScene({ id: 'scene:eval', width: 400, height: 400, sourceSha256: SHA });
  scene.nodes = [objectNode()];
  return scene;
}

function clipScene(): AnimationScene {
  const scene = baseScene();
  const clip: AnimationClip = {
    id: 'clip:motion',
    name: 'Motion',
    duration: 1,
    frameRate: 24,
    loop: false,
    tracks: [
      {
        id: 'track:x',
        kind: 'transform',
        targetId: 'node:object-1',
        property: 'x',
        keys: [
          { id: 'k:x0', time: 0, value: 0, interpolation: 'linear' },
          { id: 'k:x1', time: 1, value: 100, interpolation: 'linear' },
        ],
      },
      {
        id: 'track:y',
        kind: 'transform',
        targetId: 'node:object-1',
        property: 'y',
        keys: [
          { id: 'k:y0', time: 0, value: 5, interpolation: 'step' },
          { id: 'k:y1', time: 0.5, value: 15, interpolation: 'step' },
          { id: 'k:y2', time: 1, value: 25, interpolation: 'linear' },
        ],
      },
      {
        id: 'track:rotation',
        kind: 'transform',
        targetId: 'node:object-1',
        property: 'rotation',
        keys: [
          { id: 'k:r0', time: 0, value: 0, interpolation: 'bezier', bezier: [0.25, 0.1, 0.25, 1] },
          { id: 'k:r1', time: 1, value: 90, interpolation: 'linear' },
        ],
      },
      {
        id: 'track:opacity',
        kind: 'opacity',
        targetId: 'node:object-1',
        property: 'opacity',
        keys: [
          { id: 'k:o0', time: 0, value: 0.5, interpolation: 'linear' },
          { id: 'k:o1', time: 1, value: 1, interpolation: 'linear' },
        ],
      },
      {
        id: 'track:visibility',
        kind: 'visibility',
        targetId: 'node:object-1',
        property: 'visible',
        keys: [
          { id: 'k:v0', time: 0, value: true, interpolation: 'step' },
          { id: 'k:v1', time: 0.5, value: false, interpolation: 'step' },
          { id: 'k:v2', time: 1, value: true, interpolation: 'step' },
        ],
      },
      {
        id: 'track:camera',
        kind: 'camera',
        targetId: 'scene:camera',
        property: 'yawDeg',
        keys: [
          { id: 'k:c0', time: 0, value: 0, interpolation: 'linear' },
          { id: 'k:c1', time: 1, value: 30, interpolation: 'linear' },
        ],
      },
    ],
    events: [
      { id: 'event:2', time: 0.75, name: 'second', payload: '{"n":2}' },
      { id: 'event:1', time: 0.25, name: 'first' },
    ],
    provenance: {
      kind: 'manually-repaired',
      sourceAssetId: 'source',
      sourceSha256: SHA,
      operation: 'test clip',
      derivedFrom: ['node:object-1'],
    },
  };
  scene.clips = [clip];
  scene.selectedClipId = 'clip:motion';
  return scene;
}

function approx(actual: number, expected: number, digits = 3) {
  expect(actual).toBeCloseTo(expected, digits);
}

describe('deterministic animation evaluator', () => {
  it('interpolates linear, step and cubic-bezier values deterministically and clamps time', () => {
    const scene = clipScene();
    const before = JSON.stringify(scene);
    const at0 = evaluateAnimation(scene, 'clip:motion', 0);
    approx(at0.nodes['node:object-1'].transform.x, 0);
    expect(at0.nodes['node:object-1'].transform.y).toBe(5);
    expect(at0.nodes['node:object-1'].visible).toBe(true);
    approx(at0.nodes['node:object-1'].opacity, 0.5);
    approx(at0.camera.yawDeg, 0);
    expect(at0.events.map((e) => e.name)).toEqual([]);

    const quarter = evaluateAnimation(scene, 'clip:motion', 0.25);
    approx(quarter.nodes['node:object-1'].transform.x, 25);
    expect(quarter.nodes['node:object-1'].transform.y).toBe(5);
    approx(quarter.nodes['node:object-1'].transform.rotation, cubicBezierEase(0.25, [0.25, 0.1, 0.25, 1]) * 90, 6);
    expect(quarter.events.map((e) => e.name)).toEqual(['first']);

    const half = evaluateAnimation(scene, 'clip:motion', 0.5);
    approx(half.nodes['node:object-1'].transform.x, 50);
    expect(half.nodes['node:object-1'].transform.y).toBe(15);
    approx(half.nodes['node:object-1'].transform.rotation, 0.802403 * 90, 2);
    expect(half.nodes['node:object-1'].visible).toBe(false);
    approx(half.nodes['node:object-1'].opacity, 0.75);
    approx(half.camera.yawDeg, 15);
    expect(half.events.map((e) => e.name)).toEqual(['first']);

    const beforeSwitch = evaluateAnimation(scene, 'clip:motion', 0.49);
    expect(beforeSwitch.nodes['node:object-1'].transform.y).toBe(5);
    expect(beforeSwitch.nodes['node:object-1'].visible).toBe(true);
    const afterSwitch = evaluateAnimation(scene, 'clip:motion', 0.51);
    expect(afterSwitch.nodes['node:object-1'].transform.y).toBe(15);

    const end = evaluateAnimation(scene, 'clip:motion', 1);
    approx(end.nodes['node:object-1'].transform.x, 100);
    expect(end.nodes['node:object-1'].transform.y).toBe(25);
    approx(end.nodes['node:object-1'].transform.rotation, 90);
    expect(end.nodes['node:object-1'].visible).toBe(true);
    approx(end.nodes['node:object-1'].opacity, 1);
    approx(end.camera.yawDeg, 30);
    expect(end.events.map((e) => e.name)).toEqual(['first', 'second']);

    const beyond = evaluateAnimation(scene, 'clip:motion', 5);
    approx(beyond.nodes['node:object-1'].transform.x, 100);
    expect(beyond.clipTime).toBe(1);

    const repeat = evaluateAnimation(scene, 'clip:motion', 0.25);
    expect(repeat).toEqual(quarter);
    // Evaluation is pure: scene keys, transforms and events are unchanged.
    expect(JSON.stringify(scene)).toBe(before);
  });

  it('computes cubic-bezier easing robustly at endpoints and with linear control points', () => {
    const ease = [0.25, 0.1, 0.25, 1] as [number, number, number, number];
    expect(cubicBezierEase(0, ease)).toBe(0);
    expect(cubicBezierEase(1, ease)).toBe(1);
    approx(cubicBezierEase(0.5, ease), 0.802403, 3);
    approx(cubicBezierEase(0.31, [0, 0, 1, 1]), 0.31, 4);
    const monotonic = [0, 0.2, 0.4, 0.6, 0.8, 1].map((t) => cubicBezierEase(t, ease));
    for (let i = 1; i < monotonic.length; i++) expect(monotonic[i]).toBeGreaterThanOrEqual(monotonic[i - 1]);
  });

  it('loops deterministically and samples frames with the clip frame rate', () => {
    const scene = clipScene();
    scene.clips[0].loop = true;
    const wrapped = evaluateAnimation(scene, 'clip:motion', 1.25);
    expect(wrapped.time).toBe(1.25);
    expect(wrapped.clipTime).toBeCloseTo(0.25, 9);
    approx(wrapped.nodes['node:object-1'].transform.x, 25);
    expect(wrapped.events.map((e) => e.name)).toEqual(['first']);
    const negative = evaluateAnimation(scene, 'clip:motion', -0.75);
    expect(negative.clipTime).toBeCloseTo(0.25, 9);
    approx(negative.nodes['node:object-1'].transform.x, 25);

    const frame12 = evaluateAtFrame(scene, 'clip:motion', 12, 24);
    expect(frame12.frame).toBe(12);
    expect(frame12.clipTime).toBeCloseTo(0.5, 9);
    approx(frame12.nodes['node:object-1'].transform.x, 50);
    expect(evaluateAtFrame(scene, 'clip:motion', 12, 24)).toEqual(frame12);
    expect(() => evaluateAnimation(scene, 'clip:missing', 0)).toThrow(/clip/i);
    expect(() => evaluateAnimation(scene, 'clip:motion', Number.NaN)).toThrow(/time/i);
    expect(() => evaluateAtFrame(scene, 'clip:motion', 1, 0)).toThrow(/fps/i);
  });

  it('evaluates bone, mesh and node tracks with world bounds', () => {
    const scene = baseScene();
    const weighted = attachRigForNode(scene, 'node:object-1', {
      rigId: 'rig:character',
      templateId: 'humanoid',
      mode: 'weighted-mesh',
      meshResolution: 2,
    });
    const clip: AnimationClip = {
      id: 'clip:rig',
      name: 'Rig motion',
      duration: 2,
      frameRate: 24,
      loop: false,
      tracks: [
        {
          id: 'track:x',
          kind: 'transform',
          targetId: 'node:object-1',
          property: 'x',
          keys: [
            { id: 'k:x0', time: 0, value: 0, interpolation: 'linear' },
            { id: 'k:x1', time: 2, value: 60, interpolation: 'linear' },
          ],
        },
        {
          id: 'track:bone',
          kind: 'bone',
          targetId: 'rig:character',
          property: 'bone:upper-arm.l:rotationDeg',
          keys: [
            { id: 'k:b0', time: 0, value: 150, interpolation: 'linear' },
            { id: 'k:b1', time: 2, value: 210, interpolation: 'linear' },
          ],
        },
        {
          id: 'track:bone-x',
          kind: 'bone',
          targetId: 'rig:character',
          property: 'bone:head:x',
          keys: [
            { id: 'k:bx0', time: 0, value: 100, interpolation: 'linear' },
            { id: 'k:bx1', time: 2, value: 140, interpolation: 'linear' },
          ],
        },
        {
          id: 'track:mesh',
          kind: 'mesh',
          targetId: 'rig:character',
          property: 'mesh:vertex:0:x',
          keys: [
            { id: 'k:m0', time: 0, value: 100, interpolation: 'linear' },
            { id: 'k:m1', time: 2, value: 140, interpolation: 'linear' },
          ],
        },
      ],
      events: [],
      provenance: {
        kind: 'manually-repaired',
        sourceAssetId: 'source',
        sourceSha256: SHA,
        operation: 'test rig clip',
        derivedFrom: ['rig:character', 'node:object-1'],
      },
    };
    weighted.clips = [clip];
    weighted.selectedClipId = 'clip:rig';
    const evaluated = evaluateAnimation(weighted, 'clip:rig', 1);
    approx(evaluated.nodes['node:object-1'].transform.x, 30);
    approx(evaluated.rigs['rig:character'].bones['bone:upper-arm.l'].rotationDeg, 180);
    approx(evaluated.rigs['rig:character'].bones['bone:head'].x, 120);
    approx(evaluated.rigs['rig:character'].meshVertices['vertex:0'].x, 120);
    const bounds = evaluated.nodes['node:object-1'].worldBounds;
    expect(bounds.width).toBeGreaterThan(0);
    expect(Number.isFinite(bounds.x)).toBe(true);
    expect(evaluated.nodes['node:object-1'].worldMatrix.e).toBeCloseTo(30 - 100 + 100, 6);
  });

  it('validates rig playback structurally and by sampled rendered motion', () => {
    const scene = baseScene();
    let withRig = attachRigForNode(scene, 'node:object-1', { rigId: 'rig:character', templateId: 'humanoid' });
    const clip: AnimationClip = {
      id: 'clip:playback',
      name: 'Playback',
      duration: 1,
      frameRate: 24,
      loop: true,
      tracks: [
        {
          id: 'track:x',
          kind: 'transform',
          targetId: 'node:object-1',
          property: 'x',
          keys: [
            { id: 'k:x0', time: 0, value: 0, interpolation: 'linear' },
            { id: 'k:x1', time: 1, value: 50, interpolation: 'linear' },
          ],
        },
        {
          id: 'track:bone',
          kind: 'bone',
          targetId: 'rig:character',
          property: 'bone:head:rotationDeg',
          keys: [
            { id: 'k:b0', time: 0, value: -90, interpolation: 'linear' },
            { id: 'k:b1', time: 1, value: -60, interpolation: 'linear' },
          ],
        },
      ],
      events: [],
      provenance: {
        kind: 'manually-repaired',
        sourceAssetId: 'source',
        sourceSha256: SHA,
        operation: 'playback test',
        derivedFrom: ['rig:character'],
      },
    };
    withRig = { ...withRig, clips: [clip], selectedClipId: 'clip:playback' };
    const ok = validateRigPlayback(withRig, 'rig:character', 'clip:playback', { samples: 8 });
    expect(ok.ok).toBe(true);
    expect(ok.finite).toBe(true);
    expect(ok.structuralOk).toBe(true);
    expect(ok.motionOk).toBe(true);
    expect(ok.changedBoneIds).toContain('bone:head');
    expect(ok.changedNodeIds).toContain('node:object-1');
    const staticClip: AnimationClip = {
      ...clip,
      tracks: [
        {
          id: 'track:x',
          kind: 'transform',
          targetId: 'node:object-1',
          property: 'x',
          keys: [{ id: 'k:x', time: 0, value: 0, interpolation: 'linear' }],
        },
      ],
    };
    const staticScene = { ...withRig, clips: [staticClip] };
    const still = validateRigPlayback(staticScene, 'rig:character', 'clip:playback', { samples: 4 });
    expect(still.ok).toBe(false);
    expect(still.motionOk).toBe(false);
    expect(still.issues.length).toBeGreaterThan(0);
  });
});
