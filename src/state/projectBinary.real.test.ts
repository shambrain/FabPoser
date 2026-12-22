import { describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { sha256Hex } from '../lib/sha256';
import { decodePng } from '../lib/png';
import { DEFAULT_ORBIT, parseProject } from './project';
import { buildBinaryProject, parseBinaryProject, sourceFromBlob, type BinaryProjectBuildState } from './projectBinary';
import { createDefaultScene, type LayerScene, type SceneLayer } from './editing';
import { SEETHROUGH_MODEL_REVISIONS, SEETHROUGH_UPSTREAM_REPOSITORY, SEETHROUGH_UPSTREAM_REVISION } from '../models/seeThrough';
import { layerAssetId, layerEffectiveAlpha, layerOriginalAlpha } from './layerEditing';
import type { ParsedProject } from './project';

const root = process.cwd();
const realSaved = join(root, 'tests', 'e2e-output', 'real-inference', 'ui-validation', 'real-reconstruction-saved.fposer');
const redPackage = join(root, 'tests', 'e2e-output', 'real-inference', 'red-suit-512-s30', 'package');
const redSource = join(process.env.TEMP ?? '', 'opencode', 'artwork', 'Red_suit_anime_girl.png');
const reportPath = process.env.FABPOSER_BINARY_REPORT || '';
// Genuinely data-dependent: requires git-ignored local real artifacts (392 MB legacy
// project + real normalized red-suit package + local CC0 source). Auto-runs when the
// artifacts are present; clean checkouts skip with this documented reason. Set
// FABPOSER_REAL_BINARY_TEST=0 to explicitly opt out on a machine that has them.
const artifactsAvailable = existsSync(realSaved) && existsSync(join(redPackage, 'manifest.json')) && existsSync(redSource);
const enabled = artifactsAvailable && process.env.FABPOSER_REAL_BINARY_TEST !== '0';

function concat(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((s, p) => s + p.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

function stateFromParsed(parsed: ParsedProject): BinaryProjectBuildState {
  const m = parsed.manifest;
  return {
    name: m.name,
    source: {
      name: m.source.name,
      mime: m.source.mime,
      width: m.source.width,
      height: m.source.height,
      rgba: new Uint8Array(m.source.width * m.source.height * 4),
      bytes: m.source.bytes,
      sha256: m.source.sha256,
      pngExact: true,
      byteLength: m.source.bytes.length,
    },
    depthRaw: m.depth
      ? {
          width: m.depth.width,
          height: m.depth.height,
          data: m.depth.data,
          rawFloat: m.depth.rawFloat,
          confidence: m.depth.confidence,
          metadata: m.depth.metadata,
        }
      : null,
    rendererMode: m.rendererMode,
    exactFront: m.exactFront,
    parallax: m.parallax,
    orbit: m.orbit,
    exportPrefs: m.exportPrefs,
    maskEdited: m.editing.mask,
    workingDepth: m.editing.workingDepth,
    scene: m.editing.scene,
    editorMode: m.editing.editorMode,
    selectedLayerId: m.editing.selectedLayerId,
    selectedNodeIds: m.editing.selectedNodeIds,
    theme: m.theme,
  };
}

async function assertScenesEqual(a: LayerScene, b: LayerScene) {
  expect(b.layers.length).toBe(a.layers.length);
  expect(b.groups ?? []).toEqual(a.groups ?? []);
  for (let i = 0; i < a.layers.length; i++) {
    const la = a.layers[i];
    const lb = b.layers[i];
    expect(lb.id).toBe(la.id);
    expect(lb.name).toBe(la.name);
    expect(lb.kind).toBe(la.kind);
    expect(lb.nodeType).toBe(la.nodeType);
    expect(lb.provenance).toBe(la.provenance);
    expect(lb.groupId).toBe(la.groupId);
    expect(lb.visible).toBe(la.visible);
    expect(lb.locked).toBe(la.locked);
    expect(lb.opacity).toBe(la.opacity);
    expect(lb.transform).toEqual(la.transform);
    expect(lb.assetRefs).toEqual(la.assetRefs);
    expect(lb.seeThrough).toEqual(la.seeThrough);
    expect(lb.inferred).toBe(la.inferred);
    expect(lb.userCorrected ?? false).toBe(la.userCorrected ?? false);
    const compare = async (label: string, x?: Uint8Array | null, y?: Uint8Array | null) => {
      if (x == null && y == null) return;
      expect(x == null).toBe(y == null);
      expect(await sha256Hex(x!)).toBe(await sha256Hex(y!));
      void label;
    };
    await compare('derivedRgba', la.derivedRgba, lb.derivedRgba);
    await compare('layerDepth', la.layerDepth, lb.layerDepth);
    await compare('mask', la.mask, lb.mask);
    await compare('rawMask', la.rawMask, lb.rawMask);
    await compare('rawLayerDepth', la.rawLayerDepth, lb.rawLayerDepth);
  }
}

describe.skipIf(!enabled)('real-data binary project verification', () => {
  it('migrates the real 392 MB v4 project and reopens it with identical scene/edit state', async () => {
    expect(existsSync(realSaved)).toBe(true);
    const started = Date.now();
    const text = readFileSync(realSaved, 'utf8');
    const legacy = await parseProject(text);
    const legacyMs = Date.now() - started;
    const state = stateFromParsed(legacy);
    const buildStart = Date.now();
    const built = await buildBinaryProject(state);
    const buildMs = Date.now() - buildStart;
    const outDir = join(root, 'tests', 'e2e-output', 'binary-verify');
    mkdirSync(outDir, { recursive: true });
    const outPath = join(outDir, 'real-anime-girl-migrated.fabposer');
    const allBytes = concat(built.parts);
    writeFileSync(outPath, allBytes);
    const parseStart = Date.now();
    const parsed = await parseBinaryProject(sourceFromBlob(new Blob([allBytes as unknown as BlobPart])));
    const parseMs = Date.now() - parseStart;
    const m = parsed.manifest;
    expect(m.schemaVersion).toBe(5);
    expect(m.source.sha256).toBe(legacy.manifest.source.sha256);
    expect(Array.from(m.source.bytes)).toEqual(Array.from(legacy.manifest.source.bytes));
    const hashOrNull = async (x: Uint8Array | null | undefined) => (x ? await sha256Hex(x) : null);
    expect(await hashOrNull(m.editing.mask)).toBe(await hashOrNull(legacy.manifest.editing.mask));
    expect(await hashOrNull(m.editing.workingDepth)).toBe(await hashOrNull(legacy.manifest.editing.workingDepth));
    if (legacy.manifest.depth) {
      expect(m.depth?.sha256).toBe(legacy.manifest.depth.sha256);
      expect(await sha256Hex(m.depth!.data)).toBe(await sha256Hex(legacy.manifest.depth.data));
    }
    await assertScenesEqual(legacy.manifest.editing.scene, m.editing.scene);
    expect(m.editing.editorMode).toBe(legacy.manifest.editing.editorMode);
    expect(m.editing.selectedLayerId).toBe(legacy.manifest.editing.selectedLayerId);
    expect(m.parallax).toEqual(legacy.manifest.parallax);
    expect(m.orbit).toEqual(legacy.manifest.orbit);
    expect(m.exportPrefs).toEqual(legacy.manifest.exportPrefs);
    expect(m.theme).toBe(legacy.manifest.theme);
    const manifestText = new TextDecoder().decode(built.manifestBytes);
    expect(manifestText).not.toMatch(/Base64|base64/);
    const report = {
      kind: 'real-v4-migration',
      legacyJsonBytes: readFileSync(realSaved).length,
      binaryBytes: allBytes.length,
      manifestBytes: built.manifestBytes.length,
      assetCount: built.assets.length,
      legacyParseMs: legacyMs,
      binaryBuildMs: buildMs,
      binaryParseMs: parseMs,
      layers: m.editing.scene.layers.length,
      sourceSha256: m.source.sha256,
      binarySha256: await sha256Hex(allBytes),
    };
    if (reportPath) {
      mkdirSync(join(root, 'docs', 'evidence'), { recursive: true });
      const existing = existsSync(reportPath) ? JSON.parse(readFileSync(reportPath, 'utf8')) : {};
      writeFileSync(reportPath, JSON.stringify({ ...existing, ...report, migration: report }, null, 2));
    }
    console.log('REAL_MIGRATION', JSON.stringify(report));
  }, 600_000);

  it('saves and reopens the 3203x2212 15-layer stress scene without single-string JSON limits', async () => {
    expect(existsSync(join(redPackage, 'manifest.json'))).toBe(true);
    expect(existsSync(redSource)).toBe(true);
    const manifest = JSON.parse(readFileSync(join(redPackage, 'manifest.json'), 'utf8')) as {
      source: { width: number; height: number; sha256: string };
      job?: { id?: string };
      upstream?: {
        backend?: string;
        revision?: string;
        quantization?: string;
        modelRevisions?: Record<string, string>;
      };
      layers: Array<{ tag: string; displayName?: string; order: number; rgba: string; depth?: string }>;
    };
    const width = manifest.source.width;
    const height = manifest.source.height;
    const sourceBytes = new Uint8Array(readFileSync(redSource));
    const sourceSha = await sha256Hex(sourceBytes);
    const scene: LayerScene = createDefaultScene();
    scene.groups = [
      { id: 'seethrough-root', name: 'See-through Reconstruction', visible: true, locked: false, opacity: 1 },
      {
        id: 'seethrough-hair-group',
        name: 'Hair & Headwear',
        visible: true,
        locked: false,
        opacity: 0.92,
        parentId: 'seethrough-root',
        order: 1,
      },
      {
        id: 'seethrough-face-group',
        name: 'Face & Features',
        visible: true,
        locked: false,
        opacity: 0.88,
        parentId: 'seethrough-root',
        order: 2,
      },
    ];
    const hairTags = new Set(['back hair', 'front hair', 'headwear']);
    const faceTags = new Set(['face', 'nose', 'mouth', 'eyewhite', 'irides', 'eyebrow', 'eyelash', 'ears']);
    const expectedLayers: Array<Record<string, unknown>> = [];
    for (const meta of manifest.layers) {
      const rgbaPng = await decodePng(new Uint8Array(readFileSync(join(redPackage, meta.rgba))));
      expect(rgbaPng.width).toBe(width);
      expect(rgbaPng.height).toBe(height);
      let depth = new Uint8Array(width * height);
      if (meta.depth) {
        const dpng = await decodePng(new Uint8Array(readFileSync(join(redPackage, meta.depth))));
        // Grayscale depth PNGs decode through the RGBA path; take the red channel.
        depth = new Uint8Array(width * height);
        for (let i = 0; i < depth.length; i++) depth[i] = dpng.rgba[i * 4];
      }
      const id = `seethrough-${meta.tag.replace(/[^a-zA-Z0-9_-]+/g, '-')}`;
      const groupId = hairTags.has(meta.tag)
        ? 'seethrough-hair-group'
        : faceTags.has(meta.tag)
          ? 'seethrough-face-group'
          : 'seethrough-root';
      const layer: SceneLayer = {
        id,
        name: meta.displayName ?? meta.tag,
        kind: 'cutout',
        nodeType: 'semantic-part',
        editRevision: meta.tag === 'face' ? 3 : 0,
        sourceAssetId: 'source',
        visible: meta.tag !== 'nose',
        locked: false,
        opacity: meta.tag === 'face' ? 0.9 : 1,
        mask: null,
        transform: {
          x: meta.tag === 'face' ? 7 : meta.tag === 'front-hair' ? -2 : 0,
          y: meta.tag === 'face' ? -3 : 0,
          rotation: meta.tag === 'face' ? 1.5 : 0,
          scale: meta.tag === 'face' ? 1.02 : 1,
          depthOffset: meta.tag === 'face' ? 0.08 : 0,
        },
        provenance: 'ai-inferred',
        groupId,
        inferred: false,
        derivedRgba: rgbaPng.rgba,
        layerDepth: depth,
        seeThrough: {
          jobId: manifest.job?.id ?? 'red-suit-512-s30',
          tag: meta.tag,
          displayName: meta.displayName ?? meta.tag,
          order: meta.order,
          sourceSha256: sourceSha,
          upstreamRepository: SEETHROUGH_UPSTREAM_REPOSITORY,
          upstreamRevision: SEETHROUGH_UPSTREAM_REVISION,
          backend: manifest.upstream?.backend ?? 'local',
          quantization: manifest.upstream?.quantization ?? 'nf4',
          resolution: 512,
          depthResolution: 512,
          steps: 30,
          seed: 42,
          modelRevisions: [SEETHROUGH_MODEL_REVISIONS.nf4.layerdiff3d, SEETHROUGH_MODEL_REVISIONS.nf4.marigold],
        },
      };
      if (meta.tag === 'face') {
        // Realistic edited history state: immutable raw mask/depth retained,
        // user-corrected alpha/depth buffers differ, provenance origin remains ai-inferred.
        const rawMask = new Uint8Array(width * height);
        for (let i = 0; i < rawMask.length; i++) rawMask[i] = rgbaPng.rgba[i * 4 + 3];
        const editedMask = rawMask.slice();
        const x0 = Math.floor(width * 0.35);
        const x1 = Math.floor(width * 0.45);
        const y0 = Math.floor(height * 0.35);
        const y1 = Math.floor(height * 0.45);
        for (let y = y0; y < y1; y++) {
          for (let x = x0; x < x1; x++) editedMask[y * width + x] = 0;
        }
        const rawLayerDepth = depth.slice();
        const editedDepth = depth.slice();
        for (let y = y0; y < y1; y++) {
          for (let x = x0; x < x1; x++) editedDepth[y * width + x] = Math.min(255, editedDepth[y * width + x] + 12);
        }
        // Layer-local edits change the editable mask/depth; the derived RGBA image
        // stays the immutable raw layer image while rawMask/rawLayerDepth retain the
        // original alpha/depth buffers.
        layer.mask = editedMask;
        layer.rawMask = rawMask;
        layer.layerDepth = editedDepth;
        layer.rawLayerDepth = rawLayerDepth;
        layer.userCorrected = true;
        const originalAlpha = layerOriginalAlpha(layer, new Uint8Array(0), width, height);
        const effectiveAlpha = layerEffectiveAlpha(layer, new Uint8Array(0), width, height);
        layer.assetRefs = {
          originalImage: { id: layerAssetId(id, 'image:original'), sha256: await sha256Hex(rgbaPng.rgba) },
          originalAlpha: { id: layerAssetId(id, 'alpha:original'), sha256: await sha256Hex(originalAlpha) },
          originalMask: { id: layerAssetId(id, 'mask:original'), sha256: await sha256Hex(rawMask) },
          rawDepth: { id: layerAssetId(id, 'depth:raw'), sha256: await sha256Hex(rawLayerDepth) },
          editedAlpha: { id: layerAssetId(id, 'alpha:edited'), sha256: await sha256Hex(effectiveAlpha) },
          editedDepth: { id: layerAssetId(id, 'depth:edited'), sha256: await sha256Hex(editedDepth) },
          alphaEdited: true,
          depthEdited: true,
          alphaRevision: 2,
          depthRevision: 1,
        };
      }
      scene.layers.push(layer);
      expectedLayers.push({
        id,
        name: layer.name,
        tag: meta.tag,
        groupId,
        visible: layer.visible,
        locked: layer.locked,
        opacity: layer.opacity,
        transform: layer.transform,
        provenance: layer.provenance,
        editRevision: layer.editRevision,
        userCorrected: Boolean(layer.userCorrected),
        derivedRgbaSha256: await sha256Hex(layer.derivedRgba!),
        layerDepthSha256: await sha256Hex(layer.layerDepth!),
        maskSha256: layer.mask ? await sha256Hex(layer.mask) : null,
        rawMaskSha256: layer.rawMask ? await sha256Hex(layer.rawMask) : null,
        rawLayerDepthSha256: layer.rawLayerDepth ? await sha256Hex(layer.rawLayerDepth) : null,
      });
    }
    const globalDepth = new Uint8Array(width * height);
    for (const layer of scene.layers) {
      if (layer.kind !== 'cutout' || !layer.layerDepth || !layer.derivedRgba) continue;
      for (let i = 0; i < globalDepth.length; i++) {
        if (layer.derivedRgba[i * 4 + 3] >= 128) globalDepth[i] = layer.layerDepth[i];
      }
    }
    const state: BinaryProjectBuildState = {
      name: 'Red suit 3203x2212 stress',
      source: {
        name: 'Red_suit_anime_girl.png',
        mime: 'image/png',
        width,
        height,
        rgba: new Uint8Array(0),
        bytes: sourceBytes,
        sha256: sourceSha,
        pngExact: false,
        byteLength: sourceBytes.length,
      },
      depthRaw: {
        width,
        height,
        data: globalDepth,
        rawFloat: null,
        confidence: null,
        metadata: {
          source: 'model',
          modelId: 'seethrough-layer-depth-composite',
          modelSha256: null,
          provider: null,
          durationMs: null,
          mapSize: 512,
          colorMapConverted: false,
          note: 'Composite depth derived from the real See-through layer depth maps for the large-project persistence fixture.',
          family: null,
          precision: 'uint8',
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
      maskEdited: null,
      workingDepth: null,
      scene,
      editorMode: 'layers',
      selectedLayerId: 'source',
      selectedNodeIds: ['source'],
      theme: 'dark',
    };
    const started = Date.now();
    const built = await buildBinaryProject(state);
    const buildMs = Date.now() - started;
    const outDir = join(root, 'tests', 'e2e-output', 'binary-verify');
    mkdirSync(outDir, { recursive: true });
    const outPath = join(outDir, 'large-3203x2212-15layer.fabposer');
    const bytes = concat(built.parts);
    writeFileSync(outPath, bytes);
    writeFileSync(
      join(outDir, 'large-3203x2212-15layer.metadata.json'),
      JSON.stringify(
        {
          kind: 'large-3203x2212-15layer-fixture',
          source: { width, height, bytes: sourceBytes.length, sha256: sourceSha },
          layers: expectedLayers,
          groups: scene.groups,
          binaryBytes: bytes.length,
          binarySha256: await sha256Hex(bytes),
          manifestBytes: built.manifestBytes.length,
          assetCount: built.assets.length,
        },
        null,
        2,
      ) + '\n',
    );
    const parseStart = Date.now();
    const parsed = await parseBinaryProject(sourceFromBlob(new Blob([bytes as unknown as BlobPart])));
    const parseMs = Date.now() - parseStart;
    expect(parsed.manifest.source.sha256).toBe(sourceSha);
    expect(parsed.manifest.editing.scene.layers.length).toBe(manifest.layers.length + 1);
    await assertScenesEqual(scene, parsed.manifest.editing.scene);
    const report = {
      kind: 'stress-3203x2212-15-layers',
      source: { width, height, bytes: sourceBytes.length, sha256: sourceSha },
      layers: manifest.layers.length,
      estimatedOldJsonBytes: 737 * 1024 * 1024,
      binaryBytes: bytes.length,
      manifestBytes: built.manifestBytes.length,
      assetCount: built.assets.length,
      binaryBuildMs: buildMs,
      binaryParseMs: parseMs,
      binarySha256: await sha256Hex(bytes),
      nodeRssBytes: process.memoryUsage().rss,
    };
    if (reportPath) {
      const existing = existsSync(reportPath) ? JSON.parse(readFileSync(reportPath, 'utf8')) : {};
      writeFileSync(reportPath, JSON.stringify({ ...existing, stress: report }, null, 2));
    }
    console.log('STRESS_BINARY', JSON.stringify(report));
  }, 600_000);
});
