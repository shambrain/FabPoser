import { describe, expect, it } from 'vitest';
import { sha256Hex } from '../lib/sha256';
import { createDefaultScene, type LayerScene } from './editing';
import {
  buildBinaryProject,
  isBinaryProjectBytes,
  parseBinaryProject,
  parseProjectBlob,
  sourceFromBytes,
  PROJECT_BINARY_SCHEMA_VERSION,
  PROJECT_CONTAINER_HEADER_BYTES,
  PROJECT_CONTAINER_MAGIC,
  PROJECT_CONTAINER_VERSION,
  PROJECT_LEGACY_JSON_MAX_BYTES,
  type BinaryProjectBuildState,
} from './projectBinary';
import { DEFAULT_ORBIT, serializeProject } from './project';

const W = 2;
const H = 2;

async function makeState() {
  const sourceBytes = new Uint8Array([137, 80, 78, 71, 1, 2, 3, 4]);
  const sourceSha = await sha256Hex(sourceBytes);
  const derived = new Uint8Array(W * H * 4).fill(180);
  const layerDepth = new Uint8Array([10, 20, 30, 40]);
  const mask = new Uint8Array([255, 128, 64, 0]);
  const rawMask = new Uint8Array([255, 128, 64, 0]);
  const rawLayerDepth = new Uint8Array([5, 6, 7, 8]);
  const depthData = new Uint8Array([1, 2, 3, 4]);
  const workingDepth = new Uint8Array([9, 9, 9, 9]);
  const scene: LayerScene = createDefaultScene();
  scene.layers.push({
    id: 'layer-1',
    name: 'Face',
    kind: 'cutout',
    nodeType: 'semantic-part',
    editRevision: 2,
    sourceAssetId: 'source',
    visible: true,
    locked: false,
    opacity: 0.8,
    mask,
    transform: { x: 3, y: -2, rotation: 5, scale: 1, depthOffset: 0.1 },
    provenance: 'ai-inferred',
    groupId: 'group-1',
    inferred: false,
    derivedRgba: derived,
    layerDepth,
    rawMask,
    rawLayerDepth,
    userCorrected: true,
  });
  scene.groups = [{ id: 'group-1', name: 'See-through Reconstruction', visible: true, locked: false, opacity: 0.9 }];
  const state: BinaryProjectBuildState = {
    name: 'Binary test project',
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
    depthRaw: {
      width: W,
      height: H,
      data: depthData,
      rawFloat: new Float32Array([0.1, 0.2, 0.3, 0.4]),
      confidence: new Uint8Array([1, 2, 3, 4]),
      metadata: {
        source: 'model',
        modelId: 'test-model',
        modelSha256: 'a'.repeat(64),
        provider: 'webgpu',
        durationMs: 12,
        mapSize: 1024,
        colorMapConverted: false,
        note: null,
        family: 'da2',
        precision: 'fp16',
        artifactId: 'test',
        inputSize: 1024,
        inferenceWidth: 1024,
        inferenceHeight: 1024,
        outputWidth: W,
        outputHeight: H,
        tensorInput: 'in',
        tensorOutput: 'out',
        inputDims: [1, 3, 1024, 1024],
        outputDims: [1, 1022, 1022],
        providerNote: null,
        webgpuAttempted: true,
        webgpuFailure: null,
        confidenceAvailable: true,
        timings: null,
        bitDepth: 8,
      },
    },
    rendererMode: 'orbit',
    exactFront: false,
    parallax: {
      cameraMovement: 0.25,
      focusDepth: 0.25,
      sensitivity: 0.5,
      sensitivityX: 1,
      sensitivityY: 1,
      offsetX: 0,
      offsetY: 0,
      edgePreservation: 0.6,
      meshDepth: 1,
      renderQuality: 'high',
      depthMapSize: 1024,
      expansionRadius: 7,
      maskAwareExpansion: true,
      edgeAwareSmoothing: false,
      idleMotion: false,
      depthPreview: 'raw',
      viewZoom: 1,
      stereoMode: 'full',
      stereoStrength: 0.04,
      stereoSwapEyes: false,
      shaderMode: 'tiefling-compat',
    },
    orbit: { ...DEFAULT_ORBIT },
    maskEdited: mask,
    workingDepth,
    scene,
    editorMode: 'layer',
    selectedLayerId: 'layer-1',
    selectedNodeIds: ['layer-1'],
    theme: 'dark',
  };
  return { state, sourceBytes, derived, layerDepth, mask, rawMask, rawLayerDepth, depthData, workingDepth };
}

function concat(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, p) => sum + p.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

function rebuildContainer(manifest: unknown, assets: Uint8Array[]): Uint8Array {
  const manifestBytes = new TextEncoder().encode(JSON.stringify(manifest));
  const header = new Uint8Array(PROJECT_CONTAINER_HEADER_BYTES);
  for (let i = 0; i < PROJECT_CONTAINER_MAGIC.length; i++) header[i] = PROJECT_CONTAINER_MAGIC.charCodeAt(i);
  const view = new DataView(header.buffer);
  view.setUint32(8, PROJECT_CONTAINER_VERSION, true);
  view.setUint32(12, 0, true);
  view.setBigUint64(16, BigInt(manifestBytes.length), true);
  return concat([header, manifestBytes, ...assets]);
}

describe('binary project container v5', () => {
  it('round-trips scene, assets, edits and metadata without base64 in the manifest', async () => {
    const fixture = await makeState();
    const built = await buildBinaryProject(fixture.state);
    expect(built.manifest.schemaVersion).toBe(PROJECT_BINARY_SCHEMA_VERSION);
    expect(built.manifest.container).toEqual({ format: 'fabposer-binary-container', version: 1 });
    const manifestJson = new TextDecoder().decode(built.manifestBytes);
    expect(manifestJson).not.toContain('Base64');
    expect(manifestJson).not.toContain('base64');
    expect(manifestJson.length).toBeLessThan(100_000);
    expect(built.totalBytes).toBe(built.parts.reduce((s, p) => s + p.length, 0));
    const bytes = concat(built.parts);
    expect(isBinaryProjectBytes(bytes)).toBe(true);

    const parsed = await parseBinaryProject(sourceFromBytes(bytes));
    const m = parsed.manifest;
    expect(m.schemaVersion).toBe(5);
    expect(m.source.sha256).toBe(fixture.state.source.sha256);
    expect(Array.from(m.source.bytes)).toEqual(Array.from(fixture.sourceBytes));
    expect(m.depth?.data && Array.from(m.depth.data)).toEqual(Array.from(fixture.depthData));
    expect(Array.from(m.depth!.rawFloat!)).toHaveLength(4);
    [0.1, 0.2, 0.3, 0.4].forEach((v, i) => expect(m.depth!.rawFloat![i]).toBeCloseTo(v, 6));
    expect(Array.from(m.depth!.confidence!)).toEqual([1, 2, 3, 4]);
    expect(Array.from(m.editing.mask!)).toEqual(Array.from(fixture.mask));
    expect(Array.from(m.editing.workingDepth!)).toEqual(Array.from(fixture.workingDepth));
    const layer = m.editing.scene.layers.find((l) => l.id === 'layer-1')!;
    expect(layer.name).toBe('Face');
    expect(layer.provenance).toBe('ai-inferred');
    expect(layer.userCorrected).toBe(true);
    expect(layer.nodeType).toBe('semantic-part');
    expect(layer.transform).toMatchObject({ x: 3, y: -2, rotation: 5 });
    expect(layer.opacity).toBe(0.8);
    expect(Array.from(layer.derivedRgba!)).toEqual(Array.from(fixture.derived));
    expect(Array.from(layer.layerDepth!)).toEqual(Array.from(fixture.layerDepth));
    expect(Array.from(layer.mask!)).toEqual(Array.from(fixture.mask));
    expect(Array.from(layer.rawMask!)).toEqual(Array.from(fixture.rawMask));
    expect(Array.from(layer.rawLayerDepth!)).toEqual(Array.from(fixture.rawLayerDepth));
    expect(m.editing.editorMode).toBe('layer');
    expect(m.editing.selectedLayerId).toBe('layer-1');
    expect(m.editing.scene.groups?.[0].name).toBe('See-through Reconstruction');
    expect(m.theme).toBe('dark');
    expect(m.rendererMode).toBe('orbit');
  });

  it('deduplicates content-addressed assets across repeated saves', async () => {
    const fixture = await makeState();
    const a = await buildBinaryProject(fixture.state);
    const b = await buildBinaryProject(fixture.state);
    const shasA = a.manifest.assets.map((x) => x.sha256);
    const shasB = b.manifest.assets.map((x) => x.sha256);
    expect(shasA).toEqual(shasB);
    expect(new Set(shasA).size).toBe(shasA.length);
    // mask and rawMask have identical bytes; only one asset is stored for them.
    const maskSha = await sha256Hex(fixture.mask);
    expect(shasA.filter((s) => s === maskSha)).toHaveLength(1);
    expect(a.assets.length).toBe(shasA.length);
  });

  it('rejects scenes on build that the strict reload path would refuse', async () => {
    const fixture = await makeState();
    const scene = fixture.state.scene!;
    const duplicate = scene.layers[1];
    scene.layers.push({ ...duplicate });
    await expect(buildBinaryProject(fixture.state)).rejects.toMatchObject({ code: 'INVALID_ASSET' });

    const fixture2 = await makeState();
    const scene2 = fixture2.state.scene!;
    for (let i = 0; i < 300; i++) {
      scene2.layers.push({
        ...scene2.layers[1],
        id: `extra-${i}`,
      });
    }
    await expect(buildBinaryProject(fixture2.state)).rejects.toMatchObject({ code: 'INVALID_ASSET' });

    const badDepth = await makeState();
    badDepth.state.depthRaw!.width = 3;
    await expect(buildBinaryProject(badDepth.state)).rejects.toMatchObject({ code: 'INVALID_ASSET' });
    const badDepthData = await makeState();
    badDepthData.state.depthRaw!.data = new Uint8Array(3);
    await expect(buildBinaryProject(badDepthData.state)).rejects.toMatchObject({ code: 'INVALID_ASSET' });
    const badMask = await makeState();
    badMask.state.maskEdited = new Uint8Array(3);
    await expect(buildBinaryProject(badMask.state)).rejects.toMatchObject({ code: 'INVALID_ASSET' });
    const badWorking = await makeState();
    badWorking.state.workingDepth = new Uint8Array(3);
    await expect(buildBinaryProject(badWorking.state)).rejects.toMatchObject({ code: 'INVALID_ASSET' });
    const normalizedScene = await makeState();
    normalizedScene.state.scene!.layers[1].name = 'x'.repeat(400);
    await expect(buildBinaryProject(normalizedScene.state)).rejects.toMatchObject({ code: 'INVALID_ASSET' });
  });

  it('opens legacy JSON v4 projects transparently via parseProjectBlob', async () => {
    const fixture = await makeState();
    const legacyText = await serializeProject({
      name: fixture.state.name,
      source: fixture.state.source,
      depthRaw: fixture.state.depthRaw,
      rendererMode: fixture.state.rendererMode,
      exactFront: fixture.state.exactFront,
      parallax: fixture.state.parallax,
      orbit: fixture.state.orbit,
      exportPrefs: fixture.state.exportPrefs,
      maskEdited: fixture.state.maskEdited,
      workingDepth: fixture.state.workingDepth,
      scene: fixture.state.scene,
      editorMode: fixture.state.editorMode,
      selectedLayerId: fixture.state.selectedLayerId,
      selectedNodeIds: fixture.state.selectedNodeIds,
      theme: fixture.state.theme,
    });
    const legacy = await parseProjectBlob(new Blob([legacyText], { type: 'application/json' }));
    expect(legacy.manifest.schemaVersion).toBe(4);
    expect(legacy.manifest.source.sha256).toBe(fixture.state.source.sha256);
    const built = await buildBinaryProject(fixture.state);
    const migrated = await parseProjectBlob(new Blob([concat(built.parts) as unknown as BlobPart]));
    expect(migrated.manifest.schemaVersion).toBe(5);
    expect(migrated.manifest.editing.scene.layers.length).toBe(legacy.manifest.editing.scene.layers.length);
  });

  it('rejects truncated, trailing, hash-tampered, unsupported and scene-tampered containers', async () => {
    const fixture = await makeState();
    const built = await buildBinaryProject(fixture.state);
    const bytes = concat(built.parts);
    await expect(parseBinaryProject(sourceFromBytes(bytes.slice(0, bytes.length - 3)))).rejects.toMatchObject({ code: 'INVALID_ASSET' });
    await expect(parseBinaryProject(sourceFromBytes(concat([bytes, new Uint8Array([1])])))).rejects.toMatchObject({
      code: 'INVALID_ASSET',
    });
    const tampered = bytes.slice();
    tampered[tampered.length - 1] ^= 0xff;
    await expect(parseBinaryProject(sourceFromBytes(tampered))).rejects.toMatchObject({ code: 'HASH_MISMATCH' });

    const future = bytes.slice();
    new DataView(future.buffer).setUint32(8, 99, true);
    await expect(parseBinaryProject(sourceFromBytes(future))).rejects.toMatchObject({ code: 'UNSUPPORTED_VERSION' });

    const badMagic = bytes.slice();
    badMagic[0] = 0;
    await expect(parseBinaryProject(sourceFromBytes(badMagic))).rejects.toMatchObject({ code: 'INVALID_MANIFEST' });

    const manifest = JSON.parse(new TextDecoder().decode(built.manifestBytes));
    const sceneTampered = structuredClone(manifest);
    sceneTampered.editing.scene.layers[1].name = 'Tampered name';
    await expect(
      parseBinaryProject(
        sourceFromBytes(
          rebuildContainer(
            sceneTampered,
            built.assets.map((a) => a.bytes),
          ),
        ),
      ),
    ).rejects.toMatchObject({
      code: 'HASH_MISMATCH',
    });

    const missingAsset = structuredClone(manifest);
    missingAsset.editing.scene.layers[1].derivedRgbaAsset = 'f'.repeat(64);
    await expect(
      parseBinaryProject(
        sourceFromBytes(
          rebuildContainer(
            missingAsset,
            built.assets.map((a) => a.bytes),
          ),
        ),
      ),
    ).rejects.toMatchObject({
      code: 'INVALID_ASSET',
    });

    // Unreferenced payloads are rejected before asset bytes are read into memory.
    const unreferencedManifest = structuredClone(manifest);
    unreferencedManifest.assets.push({ sha256: 'a'.repeat(64), bytes: 1 });
    await expect(
      parseBinaryProject(
        sourceFromBytes(rebuildContainer(unreferencedManifest, [...built.assets.map((a) => a.bytes), new Uint8Array([0])])),
      ),
    ).rejects.toMatchObject({
      code: 'INVALID_MANIFEST',
    });

    const oversizedHeader = bytes.slice();
    new DataView(oversizedHeader.buffer).setBigUint64(16, BigInt(64 * 1024 * 1024), true);
    await expect(parseBinaryProject(sourceFromBytes(oversizedHeader))).rejects.toMatchObject({ code: 'TOO_LARGE' });

    const emptyBlob = await parseProjectBlob(new Blob([])).catch((e) => e);
    expect(emptyBlob).toMatchObject({ code: 'INVALID_JSON' });

    // Legacy JSON inputs are bounded by declared size before any text decode.
    const oversizedLegacy = {
      size: PROJECT_LEGACY_JSON_MAX_BYTES + 1024,
      slice: () => ({
        arrayBuffer: async () => new TextEncoder().encode('{"format":"not-a-binary-header"}').buffer,
      }),
      text: async () => {
        throw new Error('text() must not be called for oversized legacy JSON');
      },
    } as unknown as Blob;
    await expect(parseProjectBlob(oversizedLegacy)).rejects.toMatchObject({ code: 'TOO_LARGE' });
    // Exact configured boundary is accepted by the size gate (then fails normal JSON validation).
    let boundaryError: unknown = null;
    const boundaryLegacy = {
      size: PROJECT_LEGACY_JSON_MAX_BYTES,
      slice: () => ({
        arrayBuffer: async () => new TextEncoder().encode('{"format":"not-a-binary-header"}').buffer,
      }),
      text: async () => '{}',
    } as unknown as Blob;
    try {
      await parseProjectBlob(boundaryLegacy);
    } catch (err) {
      boundaryError = err;
    }
    expect((boundaryError as { code?: string } | null)?.code).not.toBe('TOO_LARGE');
  });

  it('rejects corrupted manifests, duplicate/oversized asset entries, traversal references and compression flags', async () => {
    const fixture = await makeState();
    const built = await buildBinaryProject(fixture.state);
    const manifest = JSON.parse(new TextDecoder().decode(built.manifestBytes));

    // Corrupted manifest JSON (valid header/length, invalid UTF-8 / JSON body).
    const corruptHeader = built.header.slice();
    const badJson = new TextEncoder().encode('{"format":' + ' '.repeat(Math.max(0, built.manifestBytes.length - 10)));
    if (badJson.length !== built.manifestBytes.length) badJson.fill(0x20, badJson.length - 1);
    const corruptContainer = concat([corruptHeader, badJson, ...built.assets.map((a) => a.bytes)]);
    await expect(parseBinaryProject(sourceFromBytes(corruptContainer))).rejects.toMatchObject({ code: 'INVALID_JSON' });

    const invalidUtf8 = new Uint8Array(built.manifestBytes.length).fill(0xff);
    await expect(
      parseBinaryProject(sourceFromBytes(concat([corruptHeader, invalidUtf8, ...built.assets.map((a) => a.bytes)]))),
    ).rejects.toMatchObject({ code: 'INVALID_MANIFEST' });

    // Duplicate asset IDs in the asset table are rejected before decoding payloads.
    const duplicate = structuredClone(manifest);
    duplicate.assets.push({ ...duplicate.assets[0] });
    await expect(
      parseBinaryProject(sourceFromBytes(rebuildContainer(duplicate, [...built.assets.map((a) => a.bytes), new Uint8Array([0])]))),
    ).rejects.toMatchObject({ code: 'INVALID_MANIFEST' });

    // Unsupported compression metadata/flags are rejected (v5 is uncompressed by design).
    const compressed = built.parts.length ? concat(built.parts).slice() : concat([]);
    new DataView(compressed.buffer).setUint32(12, 1, true);
    await expect(parseBinaryProject(sourceFromBytes(compressed))).rejects.toMatchObject({ code: 'INVALID_MANIFEST' });

    // Oversized per-asset descriptor rejected before allocation.
    const oversized = structuredClone(manifest);
    oversized.assets[0].bytes = 128 * 1024 * 1024 + 1;
    await expect(
      parseBinaryProject(
        sourceFromBytes(
          rebuildContainer(
            oversized,
            built.assets.map((a) => a.bytes),
          ),
        ),
      ),
    ).rejects.toMatchObject({ code: 'INVALID_ASSET' });

    // Path-like asset references must be rejected as malformed SHA references, never resolved as filesystem paths.
    const traversal = structuredClone(manifest);
    traversal.editing.scene.layers[1].derivedRgbaAsset = '../outside/secret.png';
    await expect(
      parseBinaryProject(
        sourceFromBytes(
          rebuildContainer(
            traversal,
            built.assets.map((a) => a.bytes),
          ),
        ),
      ),
    ).rejects.toMatchObject({ code: 'INVALID_MANIFEST' });

    // Missing declared asset payload bytes are rejected as truncated before allocating asset buffers.
    const missingPayload = structuredClone(manifest);
    missingPayload.assets.push({ sha256: 'e'.repeat(64), bytes: 4 });
    await expect(
      parseBinaryProject(
        sourceFromBytes(
          rebuildContainer(
            missingPayload,
            built.assets.map((a) => a.bytes),
          ),
        ),
      ),
    ).rejects.toMatchObject({ code: 'INVALID_ASSET' });
  });
});
