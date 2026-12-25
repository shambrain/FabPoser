import { describe, expect, it } from 'vitest';
import { createAnimationScene, type ObjectNode } from './sceneGraph';
import { attachRigForNode } from './rigTemplates';
import { evaluateAnimation } from './evaluator';
import { beginRecording, createEmptyClip, finalizeAdditionalTracks, recordBonePoseAt, recordCameraPoseAt } from './recording';
import { resetRigPose, setBonePose, setIkChainEnabled, setIkTarget } from './rigEditing';

const SHA = '1'.repeat(64);

function sceneWithHumanoid() {
  const scene = createAnimationScene({ id: 'scene:record-rig', width: 500, height: 500, sourceSha256: SHA });
  const node: ObjectNode = {
    id: 'node:hero',
    name: 'Hero',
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
    bounds: { x: 80, y: 40, width: 340, height: 420 },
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
      operation: 'rig recording test',
      derivedFrom: ['source'],
    },
    confidence: 0.8,
    validationState: 'unreviewed',
  };
  scene.nodes = [node];
  return attachRigForNode(scene, 'node:hero', {
    rigId: 'rig:hero',
    templateId: 'humanoid',
    mode: 'weighted-mesh',
    meshResolution: 4,
  });
}

describe('bone animation recording and deterministic playback', () => {
  it('records only the manipulated parent bone, propagates to children and deforms the mesh', () => {
    let scene = createEmptyClip(sceneWithHumanoid(), { id: 'clip:bones', name: 'Bone motion', duration: 1, frameRate: 24 }).scene;
    const rig = scene.rigs[0];
    const chest = rig.bones.find((b) => b.id === 'bone:chest')!;
    const head = rig.bones.find((b) => b.id === 'bone:head')!;
    scene = beginRecording(scene, { clipId: 'clip:bones', nodeIds: ['node:hero'] });
    scene = recordBonePoseAt(scene, 'clip:bones', 'rig:hero', 'bone:chest', 0, ['rotationDeg']);
    scene = setBonePose(scene, 'rig:hero', 'bone:chest', { rotationDeg: chest.bindRotationDeg + 30 });
    scene = recordBonePoseAt(scene, 'clip:bones', 'rig:hero', 'bone:chest', 0.5, ['rotationDeg']);
    scene = finalizeAdditionalTracks(scene, 'clip:bones', 1, ['node:hero', 'rig:hero']);
    const clip = scene.clips[0];
    const boneTracks = clip.tracks.filter((t) => t.kind === 'bone');
    expect(boneTracks).toHaveLength(1);
    expect(boneTracks[0].property).toBe('bone:chest:rotationDeg');
    expect(boneTracks[0].keys).toHaveLength(3);
    expect(boneTracks[0].keys[boneTracks[0].keys.length - 1].time).toBeCloseTo(1, 9);
    expect(boneTracks[0].keys[boneTracks[0].keys.length - 1].value).toBeCloseTo(chest.bindRotationDeg + 30, 6);
    expect(clip.tracks.some((t) => t.targetId === 'rig:hero' && t.property.includes('head'))).toBe(false);
    expect(scene.rigs[0].bones.find((b) => b.id === 'bone:head')!.rotationDeg).toBe(head.rotationDeg);

    const at0 = evaluateAnimation(scene, 'clip:bones', 0);
    const atQuarter = evaluateAnimation(scene, 'clip:bones', 0.25);
    const atHalf = evaluateAnimation(scene, 'clip:bones', 0.5);
    const atEnd = evaluateAnimation(scene, 'clip:bones', 1);
    expect(at0.rigs['rig:hero'].bones['bone:chest'].deltaRotationDeg).toBeCloseTo(0, 6);
    expect(atQuarter.rigs['rig:hero'].bones['bone:chest'].deltaRotationDeg).toBeCloseTo(15, 5);
    expect(atHalf.rigs['rig:hero'].bones['bone:chest'].deltaRotationDeg).toBeCloseTo(30, 6);
    expect(atEnd.rigs['rig:hero'].bones['bone:chest'].deltaRotationDeg).toBeCloseTo(30, 6);
    // Child world orientation follows parent even though no child track exists.
    expect(at0.rigs['rig:hero'].bones['bone:head'].worldRotationDeg).toBeCloseTo(head.bindRotationDeg, 5);
    expect(atQuarter.rigs['rig:hero'].bones['bone:head'].worldRotationDeg).toBeCloseTo(head.bindRotationDeg + 15, 5);
    // Mesh visibly deforms between sampled frames and returns to bind at t=0.
    expect(at0.rigs['rig:hero'].mesh.bindPose).toBe(true);
    expect(atQuarter.rigs['rig:hero'].mesh.bindPose).toBe(false);
    expect(atQuarter.rigs['rig:hero'].deformedVertices).not.toEqual(at0.rigs['rig:hero'].deformedVertices);
    expect(atQuarter.rigs['rig:hero'].deformedVertices).not.toEqual(atHalf.rigs['rig:hero'].deformedVertices);
    // Repeated evaluation at the same timestamp is deterministic and non-accumulating.
    const repeated = evaluateAnimation(scene, 'clip:bones', 0.25);
    expect(repeated.rigs['rig:hero'].deformedVertices).toEqual(atQuarter.rigs['rig:hero'].deformedVertices);
    const backToZero = evaluateAnimation(scene, 'clip:bones', 0);
    expect(backToZero.rigs['rig:hero'].deformedVertices).toEqual(at0.rigs['rig:hero'].deformedVertices);
  });

  it('supports step and bezier bone keys and determininistic looping', () => {
    let scene = createEmptyClip(sceneWithHumanoid(), { id: 'clip:interp', name: 'Interp', duration: 1, frameRate: 24, loop: true }).scene;
    const arm = scene.rigs[0].bones.find((b) => b.id === 'bone:upper-arm.l')!;
    scene = beginRecording(scene, { clipId: 'clip:interp', nodeIds: ['node:hero'] });
    scene = recordBonePoseAt(scene, 'clip:interp', 'rig:hero', 'bone:upper-arm.l', 0, ['rotationDeg']);
    scene = setBonePose(scene, 'rig:hero', 'bone:upper-arm.l', { rotationDeg: arm.bindRotationDeg + 40 });
    scene = recordBonePoseAt(scene, 'clip:interp', 'rig:hero', 'bone:upper-arm.l', 0.5, ['rotationDeg']);
    scene = setBonePose(scene, 'rig:hero', 'bone:upper-arm.l', { rotationDeg: arm.bindRotationDeg + 80 });
    scene = recordBonePoseAt(scene, 'clip:interp', 'rig:hero', 'bone:upper-arm.l', 1, ['rotationDeg']);
    scene = {
      ...scene,
      clips: scene.clips.map((clip) => ({
        ...clip,
        loop: true,
        tracks: clip.tracks.map((track) =>
          track.targetId === 'rig:hero' && track.kind === 'bone'
            ? {
                ...track,
                keys: track.keys.map((key, index) =>
                  index === 0
                    ? { ...key, interpolation: 'step' as const }
                    : index === 1
                      ? { ...key, interpolation: 'bezier' as const, bezier: [0.25, 0.1, 0.25, 1] as [number, number, number, number] }
                      : key,
                ),
              }
            : track,
        ),
      })),
    };
    const stepBefore = evaluateAnimation(scene, 'clip:interp', 0.49);
    const stepAt = evaluateAnimation(scene, 'clip:interp', 0.5);
    expect(stepBefore.rigs['rig:hero'].bones['bone:upper-arm.l'].deltaRotationDeg).toBeCloseTo(0, 6);
    expect(stepAt.rigs['rig:hero'].bones['bone:upper-arm.l'].deltaRotationDeg).toBeCloseTo(40, 6);
    const bez = evaluateAnimation(scene, 'clip:interp', 0.75);
    expect(bez.rigs['rig:hero'].bones['bone:upper-arm.l'].deltaRotationDeg).toBeGreaterThan(40);
    expect(bez.rigs['rig:hero'].bones['bone:upper-arm.l'].deltaRotationDeg).toBeLessThan(80);
    const looped = evaluateAnimation(scene, 'clip:interp', 1.25);
    expect(looped.clipTime).toBeCloseTo(0.25, 9);
    expect(looped.rigs['rig:hero'].bones['bone:upper-arm.l'].deltaRotationDeg).toBeCloseTo(0, 6);
  });

  it('records camera tracks and evaluates camera motion independently of character motion', () => {
    let scene = createEmptyClip(sceneWithHumanoid(), { id: 'clip:camera', name: 'Camera', duration: 1, frameRate: 24, loop: false }).scene;
    scene = beginRecording(scene, { clipId: 'clip:camera', nodeIds: ['node:hero'] });
    scene = recordBonePoseAt(scene, 'clip:camera', 'rig:hero', 'bone:head', 0, ['rotationDeg']);
    scene = setBonePose(scene, 'rig:hero', 'bone:head', {
      rotationDeg: scene.rigs[0].bones.find((b) => b.id === 'bone:head')!.bindRotationDeg + 20,
    });
    scene = recordBonePoseAt(scene, 'clip:camera', 'rig:hero', 'bone:head', 1, ['rotationDeg']);
    scene = recordCameraPoseAt(scene, 'clip:camera', 0, { ...scene.camera, panX: 0, panY: 0, zoom: 1, rollDeg: 0 }, [
      'panX',
      'panY',
      'zoom',
      'rollDeg',
    ]);
    scene = recordCameraPoseAt(scene, 'clip:camera', 1, { ...scene.camera, panX: 0.4, panY: -0.2, zoom: 1.5, rollDeg: 8 }, [
      'panX',
      'panY',
      'zoom',
      'rollDeg',
    ]);
    scene = finalizeAdditionalTracks(scene, 'clip:camera', 1, ['node:hero', 'rig:hero', 'scene:camera']);
    const cameraTracks = scene.clips[0].tracks.filter((t) => t.kind === 'camera');
    expect(cameraTracks.map((t) => t.property).sort()).toEqual(['panX', 'panY', 'rollDeg', 'zoom']);
    const at0 = evaluateAnimation(scene, 'clip:camera', 0);
    const mid = evaluateAnimation(scene, 'clip:camera', 0.5);
    const at1 = evaluateAnimation(scene, 'clip:camera', 1);
    expect(at0.camera).toMatchObject({ panX: 0, panY: 0, zoom: 1, rollDeg: 0 });
    expect(mid.camera.panX).toBeCloseTo(0.2, 6);
    expect(mid.camera.panY).toBeCloseTo(-0.1, 6);
    expect(mid.camera.zoom).toBeCloseTo(1.25, 6);
    expect(mid.camera.rollDeg).toBeCloseTo(4, 6);
    expect(at1.camera.zoom).toBeCloseTo(1.5, 6);
    expect(at1.camera.rollDeg).toBeCloseTo(8, 6);
    expect(mid.rigs['rig:hero'].bones['bone:head'].deltaRotationDeg).toBeCloseTo(10, 5);
    expect(at0.rigs['rig:hero'].mesh.bindPose).toBe(true);
    const baseReset = resetRigPose(scene, 'rig:hero');
    const cameraOnly = evaluateAnimation(
      { ...baseReset, clips: [{ ...baseReset.clips[0], tracks: baseReset.clips[0].tracks.filter((t) => t.kind === 'camera') }] },
      'clip:camera',
      0.5,
    );
    expect(cameraOnly.camera.panX).toBeCloseTo(0.2, 6);
    expect(cameraOnly.rigs['rig:hero'].mesh.bindPose).toBe(true);
  });

  it('combines IK constraint posed frame with bone recording state safely', () => {
    let scene = createEmptyClip(sceneWithHumanoid(), { id: 'clip:ik', name: 'IK', duration: 1, frameRate: 24 }).scene;
    scene = setIkChainEnabled(scene, 'rig:hero', 'ik:arm.l', true);
    const socket = scene.rigs[0].sockets.find((s) => s.id === 'socket:hand.l')!;
    scene = setIkTarget(scene, 'rig:hero', 'ik:arm.l', socket.x - 20, socket.y - 50);
    const states = [0, 0.25, 0.5, 1].map((time) => evaluateAnimation(scene, 'clip:ik', time));
    expect(states.every((s) => s.rigs['rig:hero'].ik[Object.keys(s.rigs['rig:hero'].ik)[0]].reachable)).toBe(true);
    expect(states[0].rigs['rig:hero'].deformedVertices).toEqual(states[2].rigs['rig:hero'].deformedVertices);
    expect(states[0].rigs['rig:hero'].mesh.bindPose).toBe(false);
  });
});
