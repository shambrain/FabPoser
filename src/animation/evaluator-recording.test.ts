import { describe, expect, it } from 'vitest';
import { createAnimationScene, setNodeTransform, type AnimationScene, type ObjectNode } from './sceneGraph';
import { evaluateAnimation } from './evaluator';
import { beginRecording, finalizeRecording, recordNodeTransformAt, setKeyframeInterpolation } from './recording';

const SHA = 'f'.repeat(64);

function node(): ObjectNode {
  return {
    id: 'node:prop',
    name: 'Prop',
    category: 'prop',
    role: 'object',
    parentId: null,
    children: [],
    visible: true,
    locked: false,
    opacity: 1,
    transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
    pivot: { x: 50, y: 50 },
    depth: 0.5,
    bounds: { x: 0, y: 0, width: 100, height: 100 },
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
  const scene = createAnimationScene({ id: 'scene:record', width: 200, height: 200, sourceSha256: SHA });
  scene.nodes = [node()];
  return scene;
}

describe('record / stop animation helpers', () => {
  it('records a transform at time zero and finalizes with hold keys for simple playback', () => {
    const base = baseScene();
    const before = JSON.stringify(base);
    let scene = beginRecording(base, { clipId: 'clip:record', name: 'Recorded move', nodeIds: ['node:prop'], frameRate: 24 });
    expect(JSON.stringify(base)).toBe(before);
    expect(scene.clips.length).toBe(1);
    expect(scene.selectedClipId).toBe('clip:record');
    const clip = scene.clips[0];
    expect(clip.name).toBe('Recorded move');
    expect(clip.frameRate).toBe(24);
    expect(clip.tracks.map((t) => t.property).sort()).toEqual(['rotation', 'scaleX', 'scaleY', 'x', 'y']);
    expect(clip.tracks.every((t) => t.keys.length === 1 && t.keys[0].time === 0)).toBe(true);

    scene = setNodeTransform(scene, 'node:prop', { x: 40, rotation: 30 });
    scene = recordNodeTransformAt(scene, 'clip:record', 'node:prop', 0.4);
    scene = finalizeRecording(scene, 'clip:record', 0.8, ['node:prop']);
    const finalized = scene.clips[0];
    expect(finalized.duration).toBeCloseTo(0.8, 9);
    const xTrack = finalized.tracks.find((t) => t.property === 'x')!;
    expect(xTrack.keys.map((k) => k.time)).toEqual([0, 0.4, 0.8]);
    expect(xTrack.keys.map((k) => k.value)).toEqual([0, 40, 40]);
    const rotTrack = finalized.tracks.find((t) => t.property === 'rotation')!;
    expect(rotTrack.keys.map((k) => k.value)).toEqual([0, 30, 30]);

    expect(evaluateAnimation(scene, 'clip:record', 0).nodes['node:prop'].transform.x).toBe(0);
    expect(evaluateAnimation(scene, 'clip:record', 0.2).nodes['node:prop'].transform.x).toBeCloseTo(20, 6);
    expect(evaluateAnimation(scene, 'clip:record', 0.4).nodes['node:prop'].transform.x).toBeCloseTo(40, 6);
    expect(evaluateAnimation(scene, 'clip:record', 0.6).nodes['node:prop'].transform.x).toBeCloseTo(40, 6);
    expect(evaluateAnimation(scene, 'clip:record', 0.2).nodes['node:prop'].transform.rotation).toBeCloseTo(15, 6);
  });

  it('replaces keys at the same time, clamps elapsed duration and supports interpolation edits', () => {
    let scene = beginRecording(baseScene(), { clipId: 'clip:edit', nodeIds: ['node:prop'] });
    scene = setNodeTransform(scene, 'node:prop', { x: 25 });
    scene = recordNodeTransformAt(scene, 'clip:edit', 'node:prop', 0.5);
    scene = setNodeTransform(scene, 'node:prop', { x: 75 });
    scene = recordNodeTransformAt(scene, 'clip:edit', 'node:prop', 0.5);
    const xTrack = scene.clips[0].tracks.find((t) => t.property === 'x')!;
    expect(xTrack.keys.filter((k) => k.time === 0.5).length).toBe(1);
    expect(xTrack.keys.find((k) => k.time === 0.5)!.value).toBe(75);
    scene = finalizeRecording(scene, 'clip:edit', 0.01);
    expect(scene.clips[0].duration).toBeGreaterThanOrEqual(0.1);

    const key = xTrack.keys[0];
    scene = setKeyframeInterpolation(scene, 'clip:edit', xTrack.id, key.id, 'step');
    const edited = scene.clips[0].tracks.find((t) => t.property === 'x')!.keys[0];
    expect(edited.interpolation).toBe('step');
    scene = setKeyframeInterpolation(scene, 'clip:edit', xTrack.id, key.id, 'bezier', [0.25, 0.1, 0.25, 1]);
    expect(scene.clips[0].tracks.find((t) => t.property === 'x')!.keys[0].bezier).toEqual([0.25, 0.1, 0.25, 1]);
    expect(() => setKeyframeInterpolation(scene, 'clip:edit', 'track:missing', key.id, 'step')).toThrow(/track/i);
  });

  it('reuses an existing clip and rejects missing nodes or invalid clip ids', () => {
    let scene = beginRecording(baseScene(), { clipId: 'clip:reuse', nodeIds: ['node:prop'] });
    scene = beginRecording(scene, { clipId: 'clip:reuse', nodeIds: ['node:prop'], name: 'Ignored rename' });
    expect(scene.clips.length).toBe(1);
    expect(scene.clips[0].tracks.length).toBe(5);
    expect(() => beginRecording(baseScene(), { clipId: 'clip:bad', nodeIds: ['node:missing'] })).toThrow(/node/i);
    expect(() => beginRecording(baseScene(), { clipId: 'bad id', nodeIds: ['node:prop'] })).toThrow(/clip/i);
    expect(() => recordNodeTransformAt(baseScene(), 'clip:missing', 'node:prop', 0.2)).toThrow(/clip/i);
    expect(() => finalizeRecording(baseScene(), 'clip:missing', 0.2)).toThrow(/clip/i);
  });
});
