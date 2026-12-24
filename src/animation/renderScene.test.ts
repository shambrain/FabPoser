import { describe, expect, it } from 'vitest';
import { createAnimationScene, setSceneCamera, transformPoint, type AnimationScene, type ObjectNode } from './sceneGraph';
import { evaluateAnimation } from './evaluator';
import { cameraMatrixForCanvas, hitTestAnimationScene, isDefaultCameraMatrix, mapScenePointToCanvas } from './renderScene';
import { DEFAULT_ORBIT, ORBIT_LIMITS, type OrbitSettings } from '../renderer/orbitCamera';
import type { AnimationDerivedAsset } from './persistence';

const SHA = 'a'.repeat(64);

function camera(patch: Partial<OrbitSettings> = {}): OrbitSettings {
  return { ...DEFAULT_ORBIT, ...patch };
}

function hitScene(): { scene: AnimationScene; assets: Map<string, AnimationDerivedAsset> } {
  const scene = createAnimationScene({ id: 'scene:camera-test', width: 200, height: 100, sourceSha256: SHA });
  const node: ObjectNode = {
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
    pivot: { x: 0, y: 0 },
    depth: 0.5,
    bounds: { x: 0, y: 0, width: 100, height: 50 },
    sourceAssetId: 'source',
    derivedAssetIds: ['asset:subject'],
    maskAssetId: null,
    depthAssetId: null,
    zIndex: 1,
    rigId: null,
    provenance: {
      kind: 'deterministic-heuristic',
      sourceAssetId: 'source',
      sourceSha256: SHA,
      operation: 'camera render test',
      derivedFrom: ['source'],
    },
    confidence: 0.8,
    validationState: 'approved',
  };
  scene.nodes = [node];
  const data = new Uint8Array(100 * 50 * 4);
  for (let y = 20; y < 30; y++) {
    for (let x = 40; x < 50; x++) data[(y * 100 + x) * 4 + 3] = 255;
  }
  const assets = new Map<string, AnimationDerivedAsset>([
    [
      'asset:subject',
      {
        id: 'asset:subject',
        role: 'rgba',
        width: 100,
        height: 50,
        channels: 4,
        data,
        provenance: node.provenance,
      },
    ],
  ]);
  return { scene, assets };
}

describe('deterministic animation camera matrix', () => {
  it('default camera is exact identity and maps points unchanged', () => {
    const matrix = cameraMatrixForCanvas(200, 100, DEFAULT_ORBIT);
    expect(matrix).toEqual({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 });
    expect(isDefaultCameraMatrix(matrix)).toBe(true);
    expect(transformPoint(matrix, { x: 37, y: 81 })).toEqual({ x: 37, y: 81 });
    expect(isDefaultCameraMatrix(cameraMatrixForCanvas(200, 100, camera({ panX: 0.1 })))).toBe(false);
  });

  it('pan and target translate content in height-relative canvas pixels', () => {
    const panned = cameraMatrixForCanvas(200, 100, camera({ panX: 0.25, panY: -0.5 }));
    expect(transformPoint(panned, { x: 10, y: 20 })).toEqual({ x: -15, y: 70 });
    const targeted = cameraMatrixForCanvas(200, 100, camera({ targetX: -0.25, targetY: 0.5 }));
    expect(transformPoint(targeted, { x: 10, y: 20 })).toEqual({ x: 35, y: -30 });
  });

  it('zoom, FOV, yaw, pitch and targetZ scale around the canvas centre', () => {
    const expectAxis = (patch: Partial<OrbitSettings>, axis: 'x' | 'y', expected: number) => {
      const m = cameraMatrixForCanvas(200, 100, camera(patch));
      const mapped = transformPoint(m, axis === 'x' ? { x: 110, y: 50 } : { x: 100, y: 60 });
      if (axis === 'x') {
        expect(mapped.x).toBeCloseTo(100 + 10 * expected, 9);
        expect(mapped.y).toBeCloseTo(50, 9);
      } else {
        expect(mapped.x).toBeCloseTo(100, 9);
        expect(mapped.y).toBeCloseTo(50 + 10 * expected, 9);
      }
    };
    expectAxis({ zoom: 2 }, 'x', 2);
    expectAxis({ zoom: 2 }, 'y', 2);
    expectAxis({ yawDeg: 60 }, 'x', 0.5);
    expectAxis({ yawDeg: 60 }, 'y', 1);
    expectAxis({ pitchDeg: 60 }, 'x', 1);
    expectAxis({ pitchDeg: 60 }, 'y', 0.5);
    expectAxis({ targetZ: 2 }, 'x', 2 / 3);
    expectAxis({ targetZ: 2 }, 'y', 2 / 3);
    const expectedFov = Math.tan((DEFAULT_ORBIT.fovDeg * Math.PI) / 360) / Math.tan((60 * Math.PI) / 360);
    expectAxis({ fovDeg: 60 }, 'x', expectedFov);
    expectAxis({ fovDeg: 60 }, 'y', expectedFov);
  });

  it('roll rotates content around the canvas centre within hard roll limits', () => {
    const roll = 25;
    const rotated = cameraMatrixForCanvas(200, 100, camera({ rollDeg: roll }));
    const rad = (roll * Math.PI) / 180;
    const mapped = transformPoint(rotated, { x: 110, y: 50 });
    expect(mapped.x).toBeCloseTo(100 + 10 * Math.cos(rad), 9);
    expect(mapped.y).toBeCloseTo(50 + 10 * Math.sin(rad), 9);
    const centre = transformPoint(rotated, { x: 100, y: 50 });
    expect(centre.x).toBeCloseTo(100, 9);
    expect(centre.y).toBeCloseTo(50, 9);
    // Roll is clamped to the schema's hard limit.
    expect(cameraMatrixForCanvas(200, 100, camera({ rollDeg: 180 }))).toEqual(
      cameraMatrixForCanvas(200, 100, camera({ rollDeg: ORBIT_LIMITS.hardRollDeg })),
    );
  });

  it('clamps out-of-range and non-finite camera values without producing NaN', () => {
    const clamped = cameraMatrixForCanvas(200, 100, camera({ yawDeg: 500, zoom: 999 }));
    const expected = cameraMatrixForCanvas(200, 100, camera({ yawDeg: ORBIT_LIMITS.hardYawDeg, zoom: ORBIT_LIMITS.maxZoom }));
    expect(clamped).toEqual(expected);
    const invalid = camera({ yawDeg: Number.NaN, pitchDeg: Number.POSITIVE_INFINITY, zoom: Number.NaN });
    expect(cameraMatrixForCanvas(200, 100, invalid)).toEqual(cameraMatrixForCanvas(200, 100, DEFAULT_ORBIT));
    for (const value of Object.values(cameraMatrixForCanvas(0, -4, camera({ panX: 99 })))) {
      expect(Number.isFinite(value)).toBe(true);
    }
  });

  it('camera tracks drive evaluated camera matrix and inverse hit-testing', () => {
    const { scene, assets } = hitScene();
    expect(hitTestAnimationScene(scene, evaluateAnimation(scene, null, 0), assets, 45, 25)).toBe('node:subject');
    expect(hitTestAnimationScene(scene, evaluateAnimation(scene, null, 0), assets, 5, 5)).toBeNull();

    const panned = setSceneCamera(scene, { panX: 0.25 });
    const evaluatedPan = evaluateAnimation(panned, null, 0);
    expect(mapScenePointToCanvas(panned, evaluatedPan, { x: 45, y: 25 })).toEqual({ x: 20, y: 25 });
    expect(hitTestAnimationScene(panned, evaluatedPan, assets, 20, 25)).toBe('node:subject');
    expect(hitTestAnimationScene(panned, evaluatedPan, assets, 45, 25)).toBeNull();

    const zoomed = setSceneCamera(scene, { zoom: 0.5 });
    const evaluatedZoom = evaluateAnimation(zoomed, null, 0);
    const mapped = mapScenePointToCanvas(zoomed, evaluatedZoom, { x: 45, y: 25 });
    expect(mapped.x).toBeCloseTo(72.5, 9);
    expect(mapped.y).toBeCloseTo(37.5, 9);
    expect(hitTestAnimationScene(zoomed, evaluatedZoom, assets, mapped.x, mapped.y)).toBe('node:subject');
    expect(hitTestAnimationScene(zoomed, evaluatedZoom, assets, 45, 25)).toBeNull();

    const rolled = setSceneCamera(scene, { rollDeg: 20 });
    const evaluatedRoll = evaluateAnimation(rolled, null, 0);
    const rolledPoint = mapScenePointToCanvas(rolled, evaluatedRoll, { x: 45, y: 25 });
    expect(rolledPoint.x).not.toBeCloseTo(45, 3);
    expect(rolledPoint.y).not.toBeCloseTo(25, 3);
    expect(hitTestAnimationScene(rolled, evaluatedRoll, assets, rolledPoint.x, rolledPoint.y)).toBe('node:subject');
    expect(hitTestAnimationScene(rolled, evaluatedRoll, assets, 45, 25)).toBeNull();

    const withTrack: AnimationScene = {
      ...scene,
      clips: [
        {
          id: 'clip:camera',
          name: 'Camera move',
          duration: 1,
          frameRate: 24,
          loop: false,
          tracks: [
            {
              id: 'track:zoom',
              kind: 'camera',
              targetId: 'scene:camera',
              property: 'zoom',
              keys: [
                { id: 'key:0', time: 0, value: 1, interpolation: 'linear' },
                { id: 'key:1', time: 1, value: 2, interpolation: 'linear' },
              ],
            },
          ],
          events: [],
          provenance: {
            kind: 'manually-repaired',
            sourceAssetId: 'source',
            sourceSha256: SHA,
            operation: 'camera track test',
            derivedFrom: [],
          },
        },
      ],
      selectedClipId: 'clip:camera',
    };
    const evaluatedMid = evaluateAnimation(withTrack, 'clip:camera', 0.5);
    expect(evaluatedMid.camera.zoom).toBeCloseTo(1.5, 9);
    const midPoint = mapScenePointToCanvas(withTrack, evaluatedMid, { x: 45, y: 25 });
    expect(midPoint.x).toBeCloseTo(100 + (45 - 100) * 1.5, 9);
    expect(hitTestAnimationScene(withTrack, evaluatedMid, assets, midPoint.x, midPoint.y)).toBe('node:subject');
    expect(hitTestAnimationScene(withTrack, evaluatedMid, assets, 45, 25)).toBeNull();
    // Reverse seek restores the earlier pose exactly (no accumulated camera state).
    expect(evaluateAnimation(withTrack, 'clip:camera', 0)).toEqual(evaluateAnimation(withTrack, 'clip:camera', 0));
    expect(evaluateAnimation(withTrack, 'clip:camera', 0).camera.zoom).toBe(1);
  });

  it('hit testing follows evaluated deformed skinned triangles instead of bind alpha', () => {
    const { scene, assets } = hitScene();
    const evaluated = evaluateAnimation(scene, null, 0);
    const rigId = 'rig:test';
    const sceneRigged = {
      ...scene,
      nodes: scene.nodes.map((node) => (node.id === 'node:subject' ? { ...node, rigId } : node)),
      rigs: [{ id: rigId, nodeId: 'node:subject' } as unknown as AnimationScene['rigs'][number]],
    };
    const evaluatedRigged = {
      ...evaluated,
      rigs: {
        [rigId]: {
          mesh: {
            id: 'mesh:test',
            implicit: false,
            deformationMode: 'weighted' as const,
            bindPose: false,
            vertices: [
              { id: 'v0', bindX: 40, bindY: 20, x: 140, y: 20, weights: [] },
              { id: 'v1', bindX: 50, bindY: 20, x: 150, y: 20, weights: [] },
              { id: 'v2', bindX: 45, bindY: 30, x: 145, y: 30, weights: [] },
            ],
            triangles: [[0, 1, 2]] as Array<[number, number, number]>,
          },
        },
      },
    } as unknown as typeof evaluated;
    // Deformed triangle now covers (145, 25) and maps back to source pixel (45, 25) alpha=255.
    expect(hitTestAnimationScene(sceneRigged, evaluatedRigged, assets, 145, 25)).toBe('node:subject');
    // The old bind location no longer selects anything; the alpha block moved to x?140..150.
    expect(hitTestAnimationScene(sceneRigged, evaluatedRigged, assets, 45, 25)).toBeNull();
    expect(hitTestAnimationScene(sceneRigged, evaluatedRigged, assets, 148, 22)).toBe('node:subject');
    expect(hitTestAnimationScene(sceneRigged, evaluatedRigged, assets, 151, 25)).toBeNull();
  });

  it('hit testing rejects non-finite coordinates and hidden layers', () => {
    const { scene, assets } = hitScene();
    const evaluated = evaluateAnimation(scene, null, 0);
    expect(hitTestAnimationScene(scene, evaluated, assets, Number.NaN, 25)).toBeNull();
    expect(hitTestAnimationScene(scene, evaluated, assets, 45, Number.POSITIVE_INFINITY)).toBeNull();
    const hidden = { ...scene, nodes: scene.nodes.map((n) => ({ ...n, visible: false })) };
    expect(hitTestAnimationScene(hidden, evaluateAnimation(hidden, null, 0), assets, 45, 25)).toBeNull();
  });
});
