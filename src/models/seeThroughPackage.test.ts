import { describe, expect, it } from 'vitest';
import { encodePng, encodePngGray } from '../lib/png';
import { createDefaultScene, sanitizeScene, serializeScene, type LayerScene } from '../state/editing';
import {
  SEETHROUGH_MAX_LAYERS,
  SEETHROUGH_MAX_DECODED_BYTES,
  SEETHROUGH_PACKAGE_KIND,
  buildSeeThroughSceneFromPackage,
  estimateSeeThroughDecodedBytes,
  parseSeeThroughPackageManifestJson,
  validateSeeThroughPackageFileNames,
  validateSeeThroughPath,
  type SeeThroughImportSource,
  type SeeThroughNormalizedManifest,
} from './seeThroughPackage';

const W = 2;
const H = 2;
const SHA = 'a'.repeat(64);

function source(): SeeThroughImportSource {
  const rgba = new Uint8Array(W * H * 4);
  rgba.fill(255);
  return { width: W, height: H, sha256: SHA, rgba };
}

function manifest(layers: SeeThroughNormalizedManifest['layers']): SeeThroughNormalizedManifest {
  return {
    schemaVersion: 1,
    kind: SEETHROUGH_PACKAGE_KIND,
    source: { width: W, height: H, sha256: SHA, filename: 'synthetic.png' },
    job: { id: 'job-001', createdAt: '2026-12-19T00:00:00.000Z' },
    upstream: {
      repository: 'https://github.com/shitagaki-lab/see-through',
      revision: 'fc4440db7c076518e313f378e28b1504e9886a95',
      backend: 'local-fixture',
      quantization: 'nf4',
      resolution: 1280,
      depthResolution: 768,
      steps: 30,
      seed: 42,
      modelRevisions: { marigold: 'e53b344b5aa5beec7c141bd5601decaaff0898c9', layerdiff3d: '96f9311ff449dc86cfaba101ce4dfb4fd4958b80' },
    },
    frame: { width: W, height: H },
    alignment: {
      mode: 'source-aligned',
      sourceWidth: W,
      sourceHeight: H,
      inferenceCanvas: 1280,
      padX: Math.floor((Math.max(W, H) - W) / 2),
      padY: Math.floor((Math.max(W, H) - H) / 2),
      scale: Math.max(W, H) / 1280,
    },
    layers,
  };
}

function layerPng(color: [number, number, number, number], alphaAtTopLeft = 255): Uint8Array {
  const rgba = new Uint8Array(W * H * 4);
  for (let i = 0; i < W * H; i++) {
    rgba[i * 4] = color[0];
    rgba[i * 4 + 1] = color[1];
    rgba[i * 4 + 2] = color[2];
    rgba[i * 4 + 3] = i === 0 ? alphaAtTopLeft : color[3];
  }
  return encodePng(rgba, W, H);
}

function filesMap(extra: Record<string, Uint8Array> = {}): Map<string, Uint8Array> {
  return new Map(Object.entries(extra));
}

describe('See-through normalized package importer', () => {
  it('imports validated source-aligned semantic layers into one undoable editable scene group', async () => {
    const files = filesMap({
      'manifest.json': new TextEncoder().encode('{}'),
      'layers/face.png': layerPng([255, 0, 0, 255]),
      'layers/face_depth.png': encodePngGray(new Uint8Array([10, 20, 30, 40]), W, H, 8),
      'layers/hair.png': layerPng([0, 0, 255, 255]),
      'layers/hair_mask.png': encodePngGray(new Uint8Array([255, 255, 128, 0]), W, H, 8),
    });
    const m = manifest([
      { tag: 'hair', displayName: 'Back hair', order: 1, rgba: 'layers/hair.png', mask: 'layers/hair_mask.png' },
      { tag: 'face', order: 0, rgba: 'layers/face.png', depth: 'layers/face_depth.png', opacity: 0.8 },
    ]);
    const base = createDefaultScene();
    const before = serializeScene(base);
    const result = await buildSeeThroughSceneFromPackage({ scene: base, source: source(), manifest: m, files });
    expect(result.groupId).toBe('seethrough-root');
    expect(result.layerIds).toEqual(['seethrough-face', 'seethrough-hair']);
    expect(result.layerCount).toBe(2);
    expect(serializeScene(base)).toEqual(before);
    expect(result.scene.layers.find((l) => l.id === 'source')!.locked).toBe(true);
    expect(result.scene.layers.find((l) => l.id === 'source')!.derivedRgba).toBeUndefined();
    const root = result.scene.groups!.find((g) => g.id === 'seethrough-root')!;
    expect(root).toMatchObject({ name: 'See-through Reconstruction', visible: true, locked: false, opacity: 1 });
    const face = result.scene.layers.find((l) => l.id === 'seethrough-face')!;
    expect(face).toMatchObject({
      name: 'Face',
      kind: 'cutout',
      nodeType: 'semantic-part',
      provenance: 'ai-inferred',
      groupId: 'seethrough-root',
      opacity: 0.8,
      locked: false,
      inferred: false,
      visible: true,
    });
    expect(face.derivedRgba!.length).toBe(W * H * 4);
    expect([...face.layerDepth!]).toEqual([10, 20, 30, 40]);
    expect(face.seeThrough).toMatchObject({
      jobId: 'job-001',
      upstreamRevision: 'fc4440db7c076518e313f378e28b1504e9886a95',
      tag: 'face',
      order: 0,
      sourceSha256: SHA,
    });
    expect(face.seeThrough!.modelRevisions).toHaveLength(2);
    expect(face.seeThrough!.assetSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(face.seeThrough!.depthSha256).toMatch(/^[0-9a-f]{64}$/);
    const hair = result.scene.layers.find((l) => l.id === 'seethrough-hair')!;
    expect(hair.name).toBe('Back hair');
    expect([...hair.mask!]).toEqual([255, 255, 128, 0]);
    expect(hair.layerDepth).toBeUndefined();
    // Strict scene sanitize accepts the derived fields and round-trips serialization.
    const serialized = serializeScene(result.scene) as { layers: Array<Record<string, unknown>> };
    expect(serialized.layers.find((l) => l.id === 'seethrough-face')!.derivedRgbaBase64).toBeTypeOf('string');
    const resanitized = sanitizeScene(JSON.parse(JSON.stringify(serialized)), W, H, { strict: true });
    expect([...resanitized.layers.find((l) => l.id === 'seethrough-face')!.layerDepth!]).toEqual([10, 20, 30, 40]);
    expect(resanitized.layers.find((l) => l.id === 'seethrough-face')!.seeThrough!.tag).toBe('face');
  });

  it('imports PSD group hierarchy and rejects manifest asset hashes that do not match downloaded bytes', async () => {
    const faceFiles = {
      'manifest.json': new TextEncoder().encode('{}'),
      'layers/face.png': layerPng([255, 0, 0, 255]),
    };
    const m = manifest([{ tag: 'face', order: 0, rgba: 'layers/face.png', groupId: 'head' }]);
    m.groups = [
      { id: 'body', name: 'Body Group' },
      { id: 'head', name: 'Head Group', parentId: 'body', opacity: 0.8, visible: true },
    ];
    const parsed = parseSeeThroughPackageManifestJson(JSON.stringify(m));
    expect(parsed.groups).toHaveLength(2);
    const result = await buildSeeThroughSceneFromPackage({
      scene: createDefaultScene(),
      source: source(),
      manifest: parsed,
      files: filesMap(faceFiles),
    });
    const face = result.scene.layers.find((l) => l.id === 'seethrough-face')!;
    const root = result.scene.groups!.find((g) => g.id === result.groupId)!;
    const head = result.scene.groups!.find((g) => g.id === face.groupId)!;
    const body = result.scene.groups!.find((g) => g.id === head.parentId)!;
    expect(head.name).toBe('Head Group');
    expect(head.opacity).toBe(0.8);
    expect(body.name).toBe('Body Group');
    expect(body.parentId).toBe(root.id);
    const badCycle = {
      ...m,
      groups: [
        { id: 'a', name: 'A', parentId: 'b' },
        { id: 'b', name: 'B', parentId: 'a' },
      ],
      layers: [{ tag: 'face', order: 0, rgba: 'layers/face.png', groupId: 'a' }],
    };
    expect(() => parseSeeThroughPackageManifestJson(JSON.stringify(badCycle))).toThrow(/cycle/);
    const badHash = manifest([{ tag: 'face', order: 0, rgba: 'layers/face.png', rgbaSha256: 'f'.repeat(64) }]);
    await expect(
      buildSeeThroughSceneFromPackage({ scene: createDefaultScene(), source: source(), manifest: badHash, files: filesMap(faceFiles) }),
    ).rejects.toThrow(/SHA-256 mismatch/);
  });

  it('imports only selected tags and preserves relative order', async () => {
    const files = filesMap({
      'a.png': layerPng([1, 2, 3, 255]),
      'b.png': layerPng([4, 5, 6, 255]),
      'c.png': layerPng([7, 8, 9, 255]),
    });
    const m = manifest([
      { tag: 'a', order: 2, rgba: 'a.png' },
      { tag: 'b', order: 0, rgba: 'b.png' },
      { tag: 'c', order: 1, rgba: 'c.png' },
    ]);
    const result = await buildSeeThroughSceneFromPackage({
      scene: createDefaultScene(),
      source: source(),
      manifest: m,
      files,
      includeTags: ['c', 'a'],
    });
    expect(result.layerIds).toEqual(['seethrough-c', 'seethrough-a']);
    await expect(
      buildSeeThroughSceneFromPackage({ scene: createDefaultScene(), source: source(), manifest: m, files, includeTags: [] }),
    ).rejects.toThrow(/Select at least one/);
    await expect(
      buildSeeThroughSceneFromPackage({ scene: createDefaultScene(), source: source(), manifest: m, files, includeTags: ['missing'] }),
    ).rejects.toThrow(/not in package/);
  });

  it('rejects path traversal, schemes, executables, duplicate tags/orders and malformed manifests', () => {
    for (const bad of ['../evil.png', '/abs.png', 'C:/evil.png', 'https://x/y.png', 'a\\b.png', 'a//b.png', 'a.txt', 'a/./b.png']) {
      expect(() => validateSeeThroughPath(bad)).toThrow();
    }
    expect(validateSeeThroughPath('layers/face-1.png')).toBe('layers/face-1.png');
    expect(() => validateSeeThroughPackageFileNames(['manifest.json', 'layers/face.png'])).not.toThrow();
    for (const bad of ['run.exe', 'evil.py', 'script.js', 'manifest.json/../x.png', '/root.png']) {
      expect(() => validateSeeThroughPackageFileNames([bad])).toThrow();
    }
    expect(() => parseSeeThroughPackageManifestJson('{bad')).toThrow(/valid JSON/);
    expect(() => parseSeeThroughPackageManifestJson('[]')).toThrow(/JSON object/);
    expect(() => parseSeeThroughPackageManifestJson(JSON.stringify({ schemaVersion: 2 }))).toThrow(/schema/);
    expect(() =>
      parseSeeThroughPackageManifestJson(
        JSON.stringify({
          ...manifest([{ tag: 'face', order: 0, rgba: 'a.png' }]),
          layers: [
            { tag: 'face', order: 0, rgba: 'a.png' },
            { tag: 'face', order: 1, rgba: 'b.png' },
          ],
        }),
      ),
    ).toThrow(/duplicate layer tag/i);
    expect(() =>
      parseSeeThroughPackageManifestJson(
        JSON.stringify({
          ...manifest([
            { tag: 'a', order: 0, rgba: 'a.png' },
            { tag: 'b', order: 0, rgba: 'b.png' },
          ]),
        }),
      ),
    ).toThrow(/duplicate drawing order/);
    expect(() =>
      parseSeeThroughPackageManifestJson(
        JSON.stringify({ ...manifest([{ tag: 'a', order: 0, rgba: 'a.png' }]), alignment: { mode: 'inference-canvas' } }),
      ),
    ).toThrow(/source-aligned/);
    const tooMany = Array.from({ length: SEETHROUGH_MAX_LAYERS + 1 }, (_, i) => ({
      tag: `p${i}`,
      order: i,
      rgba: `p${i}.png`,
    }));
    expect(() => parseSeeThroughPackageManifestJson(JSON.stringify({ ...manifest(tooMany) }))).toThrow(/layer limit/);
  });

  it('rejects source mismatch, missing/wrong-dimension/corrupt assets and non-grayscale depth without mutating the scene', async () => {
    const base = createDefaultScene();
    const m = manifest([
      { tag: 'face', order: 0, rgba: 'face.png', depth: 'face_depth.png' },
      { tag: 'hair', order: 1, rgba: 'hair.png' },
    ]);
    const goodFiles = () =>
      filesMap({
        'face.png': layerPng([255, 0, 0, 255]),
        'face_depth.png': encodePngGray(new Uint8Array([1, 2, 3, 4]), W, H, 8),
        'hair.png': layerPng([0, 0, 255, 255]),
      });
    await expect(
      buildSeeThroughSceneFromPackage({ scene: base, source: { ...source(), sha256: 'b'.repeat(64) }, manifest: m, files: goodFiles() }),
    ).rejects.toThrow(/source SHA-256/);
    await expect(
      buildSeeThroughSceneFromPackage({ scene: base, source: { ...source(), width: 3 }, manifest: m, files: goodFiles() }),
    ).rejects.toThrow(/dimensions/);
    const missing = goodFiles();
    missing.delete('face.png');
    await expect(buildSeeThroughSceneFromPackage({ scene: base, source: source(), manifest: m, files: missing })).rejects.toThrow(
      /Missing package asset/,
    );
    const wrongDims = goodFiles();
    wrongDims.set('face.png', encodePng(new Uint8Array(3 * 3 * 4).fill(255), 3, 3));
    await expect(buildSeeThroughSceneFromPackage({ scene: base, source: source(), manifest: m, files: wrongDims })).rejects.toThrow(
      /do not match source/,
    );
    const corrupt = goodFiles();
    corrupt.set('face.png', new Uint8Array([1, 2, 3, 4]));
    await expect(buildSeeThroughSceneFromPackage({ scene: base, source: source(), manifest: m, files: corrupt })).rejects.toThrow(
      /PNG decode failed/,
    );
    const empty = goodFiles();
    empty.set('face.png', layerPng([255, 0, 0, 0], 0));
    await expect(buildSeeThroughSceneFromPackage({ scene: base, source: source(), manifest: m, files: empty })).rejects.toThrow(
      /fully transparent/,
    );
    const nonGray = goodFiles();
    const colorDepth = new Uint8Array(W * H * 4).fill(255);
    colorDepth[0] = 10;
    colorDepth[1] = 200;
    nonGray.set('face_depth.png', encodePng(colorDepth, W, H));
    await expect(buildSeeThroughSceneFromPackage({ scene: base, source: source(), manifest: m, files: nonGray })).rejects.toThrow(
      /opaque grayscale/,
    );
    // Package files must not include an executable even if manifest assets are valid.
    const extraExec = goodFiles();
    extraExec.set('evil.py', new Uint8Array([1]));
    await expect(buildSeeThroughSceneFromPackage({ scene: base, source: source(), manifest: m, files: extraExec })).rejects.toThrow(
      /unexpected file type|executable/,
    );
    // Scene was never mutated.
    expect(base.layers.map((l) => l.id)).toEqual(['source']);
  });

  it('re-import creates a new unique group and never overwrites prior reconstruction layers', async () => {
    const files = filesMap({ 'a.png': layerPng([1, 2, 3, 255]) });
    const m = manifest([{ tag: 'a', order: 0, rgba: 'a.png' }]);
    const first = await buildSeeThroughSceneFromPackage({ scene: createDefaultScene(), source: source(), manifest: m, files });
    const second = await buildSeeThroughSceneFromPackage({ scene: first.scene, source: source(), manifest: m, files });
    expect(second.groupId).not.toBe(first.groupId);
    expect(second.layerIds[0]).not.toBe(first.layerIds[0]);
    expect(second.scene.layers.filter((l) => l.provenance === 'ai-inferred')).toHaveLength(2);
    const scene: LayerScene = second.scene;
    expect(scene.layers.map((l) => l.id)).toEqual(['source', 'seethrough-a', 'seethrough-a-2']);
  });
  it('rejects unpinned upstream/model provenance, ambiguous asset reuse and unreferenced files without touching the scene', async () => {
    const base = createDefaultScene();
    const m = manifest([{ tag: 'face', order: 0, rgba: 'face.png' }]);
    expect(() => parseSeeThroughPackageManifestJson(JSON.stringify({ ...m, upstream: { ...m.upstream, revision: 'main' } }))).toThrow(
      /pinned See-through revision/,
    );
    expect(() =>
      parseSeeThroughPackageManifestJson(JSON.stringify({ ...m, upstream: { ...m.upstream, repository: 'https://example.com/x' } })),
    ).toThrow(/pinned See-through repository/);
    expect(() => parseSeeThroughPackageManifestJson(JSON.stringify({ ...m, upstream: { ...m.upstream, quantization: 'fp8' } }))).toThrow(
      /nf4 or none/,
    );
    expect(() =>
      parseSeeThroughPackageManifestJson(
        JSON.stringify({ ...m, upstream: { ...m.upstream, modelRevisions: { layerdiff3d: '0'.repeat(40), marigold: '1'.repeat(40) } } }),
      ),
    ).toThrow(/model revisions/);
    const reused = filesMap({ 'face.png': layerPng([255, 0, 0, 255]) });
    await expect(
      buildSeeThroughSceneFromPackage({
        scene: base,
        source: source(),
        manifest: manifest([
          { tag: 'face', order: 0, rgba: 'face.png' },
          { tag: 'hair', order: 1, rgba: 'face.png' },
        ]),
        files: reused,
      }),
    ).rejects.toThrow(/reuses asset path/);
    const extra = filesMap({ 'face.png': layerPng([255, 0, 0, 255]), 'unused.png': layerPng([1, 1, 1, 255]) });
    await expect(buildSeeThroughSceneFromPackage({ scene: base, source: source(), manifest: m, files: extra })).rejects.toThrow(
      /unexpected or unreferenced file/,
    );
    expect(base.layers.map((l) => l.id)).toEqual(['source']);
  });

  it('validates an optional source-aligned reconstructed composite asset', async () => {
    const compositeRgba = new Uint8Array(W * H * 4);
    compositeRgba.fill(255);
    const files = filesMap({
      'face.png': layerPng([255, 0, 0, 255]),
      'composite.png': encodePng(compositeRgba, W, H),
    });
    const m = { ...manifest([{ tag: 'face', order: 0, rgba: 'face.png' }]), composite: 'composite.png' };
    const parsed = parseSeeThroughPackageManifestJson(JSON.stringify(m));
    const result = await buildSeeThroughSceneFromPackage({ scene: createDefaultScene(), source: source(), manifest: parsed, files });
    expect(result.layerCount).toBe(1);
    const wrongFiles = filesMap({
      'face.png': layerPng([255, 0, 0, 255]),
      'composite.png': encodePng(new Uint8Array(3 * 3 * 4).fill(255), 3, 3),
    });
    await expect(
      buildSeeThroughSceneFromPackage({ scene: createDefaultScene(), source: source(), manifest: parsed, files: wrongFiles }),
    ).rejects.toThrow(/do not match source/);
  });
  it('rejects misdeclared alignment geometry and oversized decoded layer budgets before allocation', () => {
    const m = manifest([{ tag: 'face', order: 0, rgba: 'face.png' }]);
    expect(() => parseSeeThroughPackageManifestJson(JSON.stringify({ ...m, alignment: { ...m.alignment, padX: 1 } }))).toThrow(/padding/);
    expect(() => parseSeeThroughPackageManifestJson(JSON.stringify({ ...m, alignment: { ...m.alignment, scale: 2 } }))).toThrow(/scale/);
    expect(() => parseSeeThroughPackageManifestJson(JSON.stringify({ ...m, alignment: { ...m.alignment, inferenceCanvas: 512 } }))).toThrow(
      /upstream\.resolution/,
    );
    const scaled = (size: number, layerCount: number, withComposite = true): SeeThroughNormalizedManifest => ({
      ...m,
      source: { width: size, height: size, sha256: SHA },
      frame: { width: size, height: size },
      alignment: {
        mode: 'source-aligned' as const,
        sourceWidth: size,
        sourceHeight: size,
        inferenceCanvas: size,
        padX: 0,
        padY: 0,
        scale: 1,
      },
      upstream: { ...m.upstream, resolution: size },
      composite: withComposite ? 'composite.png' : undefined,
      layers: Array.from({ length: layerCount }, (_, i) => ({
        tag: `part-${i}`,
        order: i,
        rgba: `part-${i}.png`,
        depth: `part-${i}-depth.png`,
      })),
    });
    // Real full-resolution artwork scale (3203x2212, 15 layers) fits the bound;
    // deliberately oversized 4096x4096 x 23 layers is rejected before allocation.
    const realScale = scaled(3203, 15);
    realScale.source.height = 2212;
    realScale.frame.height = 2212;
    realScale.alignment.sourceHeight = 2212;
    expect(estimateSeeThroughDecodedBytes(realScale)).toBeLessThan(SEETHROUGH_MAX_DECODED_BYTES);
    expect(estimateSeeThroughDecodedBytes(scaled(4096, 23))).toBeGreaterThan(SEETHROUGH_MAX_DECODED_BYTES);
    expect(estimateSeeThroughDecodedBytes(m)).toBeLessThan(SEETHROUGH_MAX_DECODED_BYTES);
  });
});
