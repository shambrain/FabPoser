import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cpus, release, totalmem } from 'node:os';
import { describe, expect, it } from 'vitest';
import { composeScene } from '../lib/compositor';
import { decodePng, encodePng } from '../lib/png';
import { sha256Hex } from '../lib/sha256';
import { DEFAULT_ORBIT } from './project';
import { createDefaultScene, type LayerScene } from './editing';
import { buildBinaryProject, parseBinaryProject, sourceFromBlob, type BinaryProjectBuildState } from './projectBinary';
import { serializeSceneBinary } from './editing';

const W = 3694;
const H = 2320;
const LAYERS = 15;
const reportPath = process.env.FABPOSER_STRESS_REPORT || '';

function patternBytes(length: number, seed: number): Uint8Array {
  const base = new Uint8Array(65536);
  for (let i = 0; i < base.length; i++) base[i] = (i * 31 + seed * 73) & 0xff;
  const out = new Uint8Array(length);
  for (let offset = 0; offset < length; offset += base.length) {
    out.set(base.subarray(0, Math.min(base.length, length - offset)), offset);
  }
  return out;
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

describe.skipIf(process.env.FABPOSER_STRESS_737 === '0')('737 MB representative binary stress', () => {
  it('builds, writes, reopens and verifies a deterministic 3694x2320 15-layer scene', async () => {
    const rssBaseline = process.memoryUsage().rss;
    const sourceRgba = patternBytes(W * H * 4, 3);
    for (let i = 3; i < sourceRgba.length; i += 4) sourceRgba[i] = 255;
    const sourceBytes = encodePng(sourceRgba, W, H);
    const sourceSha = await sha256Hex(sourceBytes);
    const depthData = patternBytes(W * H, 11);
    const maskEdited = patternBytes(W * H, 13);
    const workingDepth = patternBytes(W * H, 17);
    const scene: LayerScene = createDefaultScene();
    scene.groups = [
      { id: 'stress-root', name: 'Stress Reconstruction', visible: true, locked: false, opacity: 1 },
      { id: 'stress-hair', name: 'Hair Group', visible: true, locked: false, opacity: 0.94, parentId: 'stress-root', order: 1 },
      { id: 'stress-face', name: 'Face Group', visible: true, locked: false, opacity: 0.9, parentId: 'stress-root', order: 2 },
    ];
    for (let i = 0; i < LAYERS; i++) {
      const id = `stress-layer-${String(i).padStart(2, '0')}`;
      const groupId = i < 5 ? 'stress-hair' : i >= 5 && i < 10 ? 'stress-face' : 'stress-root';
      const layer = {
        id,
        name: `Layer ${i + 1}`,
        kind: 'cutout' as const,
        nodeType: 'semantic-part' as const,
        editRevision: i === 6 ? 4 : 0,
        sourceAssetId: 'source',
        visible: i !== 12,
        locked: false,
        opacity: i === 6 ? 0.88 : 1,
        mask: null as Uint8Array | null,
        transform: {
          x: i === 6 ? 6 : i === 7 ? -3 : 0,
          y: i === 6 ? -4 : 0,
          rotation: i === 6 ? 1.25 : 0,
          scale: i === 6 ? 1.015 : 1,
          depthOffset: i === 6 ? 0.07 : 0,
        },
        provenance: 'ai-inferred' as const,
        groupId,
        inferred: false,
        derivedRgba: patternBytes(W * H * 4, 100 + i),
        layerDepth: patternBytes(W * H, 200 + i),
        rawMask: undefined as Uint8Array | undefined,
        rawLayerDepth: undefined as Uint8Array | undefined,
        userCorrected: false,
      };
      if (i === 6) {
        const rawMask = patternBytes(W * H, 301);
        const rawLayerDepth = patternBytes(W * H, 302);
        layer.mask = maskEdited.slice();
        layer.rawMask = rawMask;
        layer.rawLayerDepth = rawLayerDepth;
        layer.userCorrected = true;
      }
      if (i === 7) layer.mask = patternBytes(W * H, 303);
      scene.layers.push(layer);
    }
    const state: BinaryProjectBuildState = {
      name: 'v0.9 737 MB representative stress',
      source: {
        name: 'stress-source.png',
        mime: 'image/png',
        width: W,
        height: H,
        rgba: sourceRgba,
        bytes: sourceBytes,
        sha256: sourceSha,
        pngExact: true,
        byteLength: sourceBytes.length,
      },
      depthRaw: {
        width: W,
        height: H,
        data: depthData,
        rawFloat: null,
        confidence: patternBytes(W * H, 19),
        metadata: {
          source: 'model',
          modelId: 'stress-synthetic',
          modelSha256: 'd'.repeat(64),
          provider: 'wasm',
          durationMs: 1,
          mapSize: 1024,
          colorMapConverted: false,
          note: null,
          family: 'da2',
          precision: 'int8-dynamic',
          artifactId: 'stress',
          inputSize: 1024,
          inferenceWidth: 1024,
          inferenceHeight: 1024,
          outputWidth: W,
          outputHeight: H,
          tensorInput: 'in',
          tensorOutput: 'out',
          inputDims: [1, 3, 1024, 1024],
          outputDims: [1, 1, 1024, 1024],
          providerNote: null,
          webgpuAttempted: false,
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
      maskEdited,
      workingDepth,
      scene,
      editorMode: 'layer',
      selectedLayerId: 'stress-layer-06',
      selectedNodeIds: ['stress-layer-06'],
      theme: 'dark',
    };
    const beforeComposite = composeScene({
      scene,
      sourceRgba,
      width: W,
      height: H,
      rawDepth: depthData,
      workingDepth,
      revisionKey: 'stress-before',
    });
    const beforeFrontSha = await sha256Hex(beforeComposite.rgba);

    let peakRss = process.memoryUsage().rss;
    let sampling = true;
    const sampler = setInterval(() => {
      if (sampling) peakRss = Math.max(peakRss, process.memoryUsage().rss);
    }, 25);
    let buildMs = 0;
    let writeMs = 0;
    let readMs = 0;
    let parseMs = 0;
    try {
      const buildStart = performance.now();
      const built = await buildBinaryProject(state);
      buildMs = performance.now() - buildStart;
      const beforeGraphSha = await sha256Hex(new TextEncoder().encode(JSON.stringify(built.manifest.editing.scene)));
      const allBytes = concat(built.parts);
      const outDir = join(process.cwd(), 'tests', 'e2e-output', 'binary-verify');
      mkdirSync(outDir, { recursive: true });
      const filePath = join(outDir, 'stress-3694x2320-15layer.fabposer');
      const writeStart = performance.now();
      writeFileSync(filePath, allBytes);
      writeMs = performance.now() - writeStart;
      expect(statSync(filePath).size).toBe(allBytes.length);
      const readStart = performance.now();
      const diskBytes = new Uint8Array(readFileSync(filePath));
      readMs = performance.now() - readStart;
      const parseStart = performance.now();
      const parsed = await parseBinaryProject(sourceFromBlob(new Blob([diskBytes as unknown as BlobPart])));
      parseMs = performance.now() - parseStart;
      const m = parsed.manifest;
      expect(m.schemaVersion).toBe(5);
      expect(m.source.sha256).toBe(sourceSha);
      expect(m.editing.scene.layers.length).toBeGreaterThanOrEqual(LAYERS);
      const parsedSceneMeta = await serializeSceneBinary(m.editing.scene, async (bytes) => sha256Hex(bytes));
      const afterGraphSha = await sha256Hex(new TextEncoder().encode(JSON.stringify(parsedSceneMeta)));
      expect(afterGraphSha).toBe(beforeGraphSha);
      // Re-decode the reopened embedded source with the exact PNG decoder and compose
      // from those parsed bytes (flat 2D compositor path, not the WebGL viewport).
      const decodedSource = await decodePng(m.source.bytes);
      expect(decodedSource.width).toBe(W);
      expect(decodedSource.height).toBe(H);
      expect(await sha256Hex(decodedSource.rgba)).toBe(await sha256Hex(sourceRgba));
      const afterComposite = composeScene({
        scene: m.editing.scene,
        sourceRgba: decodedSource.rgba,
        width: W,
        height: H,
        rawDepth: m.depth!.data,
        workingDepth: m.editing.workingDepth,
        revisionKey: 'stress-after',
      });
      const afterFrontSha = await sha256Hex(afterComposite.rgba);
      expect(afterFrontSha).toBe(beforeFrontSha);
      const report = {
        kind: 'fabposer-v090-737mb-stress',
        dimensions: [W, H],
        layerCount: m.editing.scene.layers.length,
        assetCount: built.assets.length,
        containerBytes: allBytes.length,
        manifestBytes: built.manifestBytes.length,
        buildMs: Math.round(buildMs),
        fileWriteMs: Math.round(writeMs),
        fileReadMs: Math.round(readMs),
        parseMs: Math.round(parseMs),
        fileWriteCacheAffectedMBps: Number((allBytes.length / Math.max(1, writeMs) / 1000).toFixed(1)),
        fileReadCacheAffectedMBps: Number((allBytes.length / Math.max(1, readMs) / 1000).toFixed(1)),
        ioNote:
          'writeFileSync/readFileSync wall timings on a warm OS page cache; not fsync-durable or cold-disk throughput. CPU time not separately instrumented; SHA-256 verification runs inside build/parse timings.',
        rssBaselineMb: Number((rssBaseline / 1024 / 1024).toFixed(1)),
        peakProcessRssMb: Number((peakRss / 1024 / 1024).toFixed(1)),
        rssNote:
          'Whole Node test-process RSS including test-harness copies (input buffers, concatenated container, parsed assets and composites); not an isolated persistence-pipeline figure.',
        environment: {
          node: process.version,
          platform: process.platform,
          release: release(),
          arch: process.arch,
          cpu: cpus()[0]?.model ?? 'unknown',
          totalMemGb: Number((totalmem() / 1024 / 1024 / 1024).toFixed(1)),
        },
        sourceSha256: sourceSha,
        sceneGraphDigest: beforeGraphSha,
        flatCompositeRgbaSha256: beforeFrontSha,
        compositePath:
          'composeScene flat 2D compositor from reopened source decoded via exact PNG decoder (not WebGL ViewportEngine exact-front export)',
        exactFrontVerified: false,
        containerFile: 'tests/e2e-output/binary-verify/stress-3694x2320-15layer.fabposer',
        containerFileWritten: existsSync(filePath),
      };
      if (reportPath) {
        mkdirSync(join(process.cwd(), 'docs', 'evidence'), { recursive: true });
        writeFileSync(reportPath, JSON.stringify({ ...report, generatedAt: new Date().toISOString() }, null, 2) + '\n');
      }
      console.log('STRESS_737MB', JSON.stringify(report));
      expect(allBytes.length).toBeGreaterThan(680 * 1024 * 1024);
      expect(allBytes.length).toBeLessThan(820 * 1024 * 1024);
    } finally {
      sampling = false;
      clearInterval(sampler);
    }
  }, 600_000);
});
