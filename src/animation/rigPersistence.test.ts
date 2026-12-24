import { describe, expect, it } from 'vitest';
import { sha256Hex } from '../lib/sha256';
import { buildBinaryProject, parseBinaryProject, sourceFromBytes, type BinaryProjectBuildState } from '../state/projectBinary';
import { DEFAULT_ORBIT, DEFAULT_PARALLAX } from '../state/project';
import { createAnimationScene, type AnimationScene, type ObjectNode } from './sceneGraph';
import { attachRigForNode } from './rigTemplates';
import { setBonePose, setIkChainEnabled, setIkTarget } from './rigEditing';
import { beginRecording, finalizeRecording, recordBonePoseAt, recordCameraPoseAt } from './recording';
import { evaluateAnimation } from './evaluator';
import { sanitizeAnimationBundle } from './persistence';

const W = 320;
const H = 320;

function node(): ObjectNode {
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
    bounds: { x: 40, y: 20, width: 240, height: 280 },
    sourceAssetId: 'source',
    derivedAssetIds: [],
    maskAssetId: null,
    depthAssetId: null,
    zIndex: 1,
    rigId: null,
    provenance: {
      kind: 'deterministic-heuristic',
      sourceAssetId: 'source',
      sourceSha256: '',
      operation: 'rig persistence test',
      derivedFrom: ['source'],
    },
    confidence: 0.8,
    validationState: 'approved',
  };
}

async function riggedAnimatedBundle() {
  const sourceBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4]);
  const sourceSha = await sha256Hex(sourceBytes);
  let scene: AnimationScene = createAnimationScene({ id: 'scene:rig-persist', width: W, height: H, sourceSha256: sourceSha });
  const subject = node();
  subject.provenance.sourceSha256 = sourceSha;
  scene.nodes = [subject];
  scene = attachRigForNode(scene, 'node:subject', {
    rigId: 'rig:persist',
    templateId: 'humanoid',
    mode: 'weighted-mesh',
    meshResolution: 4,
  });
  const rig = scene.rigs[0];
  scene.rigs[0] = {
    ...rig,
    provenance: { ...rig.provenance, sourceSha256: sourceSha },
  };
  // Enable two-bone IK + explicit target and move an arm bone.
  scene = setIkChainEnabled(scene, 'rig:persist', 'ik:arm.l', true);
  const targetX = 120;
  const targetY = 140;
  scene = setIkTarget(scene, 'rig:persist', 'ik:arm.l', targetX, targetY);
  const arm = scene.rigs[0].bones.find((b) => b.id === 'bone:upper-arm.l')!;
  scene = setBonePose(scene, 'rig:persist', 'bone:upper-arm.l', { rotationDeg: arm.rotationDeg + 18 });

  let recorded = beginRecording(scene, { clipId: 'clip:rig-persist', nodeIds: ['node:subject'], frameRate: 24 });
  recorded = recordCameraPoseAt(recorded, 'clip:rig-persist', 0, { ...recorded.camera, zoom: 1, panX: 0 }, ['zoom', 'panX']);
  recorded = recordBonePoseAt(recorded, 'clip:rig-persist', 'rig:persist', 'bone:upper-arm.l', 0.6, ['rotationDeg']);
  recorded = recordCameraPoseAt(recorded, 'clip:rig-persist', 0.8, { ...recorded.camera, zoom: 1.4, panX: 0.2 }, ['zoom', 'panX']);
  recorded = finalizeRecording(recorded, 'clip:rig-persist', 0.8, ['node:subject', 'rig:persist', 'scene:camera']);

  const bundle = sanitizeAnimationBundle({ scene: recorded, assets: [] }, { width: W, height: H, sourceSha256: sourceSha });
  return { bundle, sourceBytes, sourceSha };
}

describe('rigged, IK and camera animation persistence', () => {
  it('round-trips weighted mesh, IK target, bone keys and camera tracks through binary v5', async () => {
    const { bundle, sourceBytes, sourceSha } = await riggedAnimatedBundle();
    const before = evaluateAnimation(bundle.scene, 'clip:rig-persist', 0.4);
    expect(before.rigs['rig:persist'].mesh.vertices.length).toBe(16);
    expect(before.rigs['rig:persist'].mesh.bindPose).toBe(false);
    expect(Object.keys(before.rigs['rig:persist'].ik).length).toBeGreaterThan(0);
    expect(before.camera.zoom).toBeCloseTo(1.2, 6);

    const state: BinaryProjectBuildState = {
      name: 'Rig persistence test',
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
    expect(built.manifest.schemaVersion).toBe(5);
    const parsed = await parseBinaryProject(
      sourceFromBytes(Uint8Array.from([...built.header, ...built.manifestBytes, ...built.assets.flatMap((a) => [...a.bytes])])),
    );
    expect(parsed.manifest.source.sha256).toBe(sourceSha);
    expect(parsed.manifest.animation?.scene.rigs[0].mesh?.vertices.length).toBe(16);
    expect(parsed.manifest.animation?.scene.rigs[0].ikChains[0].id).toBe('ik:arm.l');
    const savedScene = parsed.manifest.animation!.scene;
    const constraints = savedScene.rigs[0].constraints.filter((c) => c.type === 'ik-chain');
    expect(constraints.length).toBe(1);
    expect(constraints[0].targetX).toBe(120);
    expect(constraints[0].targetY).toBe(140);
    expect(savedScene.clips[0].tracks.some((t) => t.kind === 'bone')).toBe(true);
    expect(savedScene.clips[0].tracks.some((t) => t.kind === 'camera' && t.property === 'zoom')).toBe(true);

    for (const time of [0, 0.2, 0.4, 0.6, 0.8]) {
      const a = evaluateAnimation(bundle.scene, 'clip:rig-persist', time);
      const b = evaluateAnimation(savedScene, 'clip:rig-persist', time);
      expect(b.camera).toEqual(a.camera);
      expect(b.rigs['rig:persist'].deformedVertices).toEqual(a.rigs['rig:persist'].deformedVertices);
      expect(b.rigs['rig:persist'].ik).toEqual(a.rigs['rig:persist'].ik);
    }
    expect(parsed.manifest.animation).toEqual(bundle);
  });

  it('rejects a binary animation bundle whose saved mesh weights were corrupted', async () => {
    const { bundle, sourceBytes, sourceSha } = await riggedAnimatedBundle();
    const state: BinaryProjectBuildState = {
      name: 'Corrupt rig bundle test',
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
    expect(() =>
      sanitizeAnimationBundle(
        {
          scene: bundle.scene,
          assets: [],
        },
        { width: W, height: H, sourceSha256: sourceSha },
      ),
    ).not.toThrow();
    const corrupted = JSON.parse(JSON.stringify(bundle)) as typeof bundle;
    corrupted.scene.rigs[0].mesh!.vertices[0].weights[0].weight = -2;
    expect(() => sanitizeAnimationBundle(corrupted, { width: W, height: H, sourceSha256: sourceSha })).toThrow(/weight/i);
    // The binary builder still validates via serialization; valid project remains parseable.
    const built = await buildBinaryProject(state);
    expect(built.manifest.animation).toBeDefined();
  });
});
