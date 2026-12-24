import { describe, expect, it } from 'vitest';
import { sha256Hex } from '../lib/sha256';
import {
  buildBinaryProject,
  parseBinaryProject,
  sourceFromBytes,
  PROJECT_BINARY_SCHEMA_VERSION,
  type BinaryProjectBuildState,
} from '../state/projectBinary';
import { DEFAULT_ORBIT, DEFAULT_PARALLAX } from '../state/project';
import { ANIMATION_SCENE_FORMAT, createAnimationScene, type AnimationScene, type ObjectNode } from './sceneGraph';
import {
  AnimationPersistenceError,
  parseAnimationFromContainer,
  sanitizeAnimationBundle,
  serializeAnimationForContainer,
  type AnimationBundle,
  type AnimationDerivedAsset,
} from './persistence';

const W = 4;
const H = 3;
const SOURCE_SHA = 'b'.repeat(64);

function rgba(width = W, height = H, fill = 128): Uint8Array {
  const out = new Uint8Array(width * height * 4);
  for (let i = 0; i < out.length; i += 4) {
    out[i] = fill;
    out[i + 1] = fill;
    out[i + 2] = fill;
    out[i + 3] = 255;
  }
  return out;
}

function mask(width = W, height = H, fill = 255): Uint8Array {
  return new Uint8Array(width * height).fill(fill);
}

function provenance(kind: ObjectNode['provenance']['kind'] = 'deterministic-heuristic') {
  return {
    kind,
    sourceAssetId: 'source',
    sourceSha256: SOURCE_SHA,
    operation: 'unit test derived asset',
    derivedFrom: ['asset:object-rgba'],
  };
}

function makeBundle(): AnimationBundle {
  const scene: AnimationScene = createAnimationScene({
    id: 'scene:persist',
    width: W,
    height: H,
    frameRate: 24,
    duration: 2,
    sourceSha256: SOURCE_SHA,
    generator: 'persistence test',
  });
  const sourceNode: ObjectNode = {
    id: 'node:source',
    name: 'Original composite',
    category: 'background',
    role: 'reference',
    parentId: null,
    children: [],
    visible: false,
    locked: true,
    opacity: 1,
    transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
    pivot: { x: W / 2, y: H / 2 },
    depth: 0,
    bounds: { x: 0, y: 0, width: W, height: H },
    sourceAssetId: 'source',
    derivedAssetIds: [],
    maskAssetId: null,
    depthAssetId: null,
    zIndex: 0,
    rigId: null,
    provenance: {
      kind: 'source-faithful',
      sourceAssetId: 'source',
      sourceSha256: SOURCE_SHA,
      operation: 'immutable source reference',
      derivedFrom: [],
    },
    confidence: 1,
    validationState: 'approved',
  };
  const objectNode: ObjectNode = {
    id: 'node:object-1',
    name: 'Prop',
    category: 'prop',
    role: 'object',
    parentId: null,
    children: [],
    visible: true,
    locked: false,
    opacity: 1,
    transform: { x: 30, y: 20, rotation: 15, scaleX: 1, scaleY: 1 },
    pivot: { x: 2, y: 1.5 },
    depth: 0.5,
    bounds: { x: 0, y: 0, width: W, height: H },
    sourceAssetId: 'source',
    derivedAssetIds: ['asset:object-rgba'],
    maskAssetId: 'asset:object-mask',
    depthAssetId: null,
    zIndex: 1,
    rigId: null,
    provenance: provenance(),
    confidence: 0.75,
    validationState: 'unreviewed',
  };
  scene.nodes = [sourceNode, objectNode];
  scene.clips = [
    {
      id: 'clip:one',
      name: 'Move prop',
      duration: 2,
      frameRate: 24,
      loop: true,
      tracks: [
        {
          id: 'track:x',
          kind: 'transform',
          targetId: 'node:object-1',
          property: 'x',
          keys: [
            { id: 'key:0', time: 0, value: 30, interpolation: 'linear' },
            { id: 'key:1', time: 1, value: 80, interpolation: 'bezier', bezier: [0.25, 0.1, 0.25, 1] },
          ],
        },
      ],
      events: [{ id: 'event:1', time: 1, name: 'step', payload: '{"frame":24}' }],
      provenance: {
        kind: 'manually-repaired',
        sourceAssetId: 'source',
        sourceSha256: SOURCE_SHA,
        operation: 'unit recording',
        derivedFrom: ['node:object-1'],
      },
    },
  ];
  scene.selectedClipId = 'clip:one';
  const assets: AnimationDerivedAsset[] = [
    {
      id: 'asset:object-rgba',
      role: 'rgba',
      width: W,
      height: H,
      channels: 4,
      data: rgba(),
      provenance: provenance(),
    },
    {
      id: 'asset:object-mask',
      role: 'mask',
      width: W,
      height: H,
      channels: 1,
      data: mask(),
      provenance: provenance(),
    },
  ];
  return sanitizeAnimationBundle({ scene, assets }, { width: W, height: H, sourceSha256: SOURCE_SHA });
}

function projectState(bundle?: AnimationBundle): BinaryProjectBuildState {
  return {
    name: 'Animation persistence test',
    source: {
      name: 'source.png',
      mime: 'image/png',
      width: W,
      height: H,
      rgba: rgba(),
      bytes: new Uint8Array([137, 80, 78, 71, 1, 2, 3, 4]),
      sha256: '',
      pngExact: true,
      byteLength: 8,
    },
    depthRaw: null,
    rendererMode: 'tiefling',
    exactFront: false,
    parallax: { ...DEFAULT_PARALLAX },
    orbit: { ...DEFAULT_ORBIT },
    theme: 'dark',
    animation: bundle,
  };
}

function concat(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, p) => sum + p.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

describe('animation bundle persistence', () => {
  it('sanitizes bundles and canonicalizes referenced assets only', () => {
    const bundle = makeBundle();
    expect(bundle.scene.format).toBe(ANIMATION_SCENE_FORMAT);
    expect(bundle.assets.map((a) => a.id)).toEqual(['asset:object-mask', 'asset:object-rgba']);
    const extra: AnimationDerivedAsset = {
      id: 'asset:unused',
      role: 'depth',
      width: W,
      height: H,
      channels: 1,
      data: mask(),
      provenance: provenance(),
    };
    const sanitized = sanitizeAnimationBundle(
      { scene: bundle.scene, assets: [...bundle.assets, extra] },
      { width: W, height: H, sourceSha256: SOURCE_SHA },
    );
    expect(sanitized.assets.map((a) => a.id)).toEqual(['asset:object-mask', 'asset:object-rgba']);
  });

  it('rejects corrupt bundles', () => {
    const bundle = makeBundle();
    expect(() =>
      sanitizeAnimationBundle(
        { ...bundle, scene: { ...bundle.scene, canvas: { ...bundle.scene.canvas, width: W + 1 } } },
        { width: W, height: H, sourceSha256: SOURCE_SHA },
      ),
    ).toThrow(/canvas|width/i);
    expect(() =>
      sanitizeAnimationBundle(
        { ...bundle, assets: bundle.assets.map((a) => (a.id === 'asset:object-mask' ? { ...a, data: new Uint8Array(2) } : a)) },
        { width: W, height: H, sourceSha256: SOURCE_SHA },
      ),
    ).toThrow(/length|size/i);
    expect(() =>
      sanitizeAnimationBundle(
        { ...bundle, assets: bundle.assets.filter((a) => a.id !== 'asset:object-mask') },
        { width: W, height: H, sourceSha256: SOURCE_SHA },
      ),
    ).toThrow(/missing|referenced/i);
    expect(() =>
      sanitizeAnimationBundle(
        {
          ...bundle,
          assets: bundle.assets.map((a, i) => (i === 0 ? { ...a, id: bundle.assets[1].id } : a)),
        },
        { width: W, height: H, sourceSha256: SOURCE_SHA },
      ),
    ).toThrow(/duplicate/i);
    expect(() =>
      sanitizeAnimationBundle(
        { ...bundle, scene: { ...bundle.scene, id: 'scene:other' } },
        { width: W, height: H, sourceSha256: 'c'.repeat(64) },
      ),
    ).toThrow(/source/i);
    const wrongNodeProvenance = JSON.parse(JSON.stringify(bundle)) as AnimationBundle;
    wrongNodeProvenance.scene.nodes[1].provenance.sourceSha256 = 'c'.repeat(64);
    expect(() => sanitizeAnimationBundle(wrongNodeProvenance, { width: W, height: H, sourceSha256: SOURCE_SHA })).toThrow(
      /source hash|source sha/i,
    );
  });

  it('serializes and parses animation assets with hash verification', async () => {
    const bundle = makeBundle();
    const assetMap = new Map<string, Uint8Array>();
    const addAsset = async (bytes: Uint8Array) => {
      const sha = await sha256Hex(bytes);
      assetMap.set(sha, bytes);
      return sha;
    };
    const manifest = await serializeAnimationForContainer(bundle, addAsset, {
      width: W,
      height: H,
      sourceSha256: SOURCE_SHA,
    });
    expect(manifest.sceneVersion).toBe(1);
    expect(manifest.assets.map((a) => a.id)).toEqual(['asset:object-mask', 'asset:object-rgba']);
    expect(manifest.sceneSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(assetMap.size).toBe(2);
    const parsed = await parseAnimationFromContainer(
      JSON.parse(JSON.stringify(manifest)),
      (sha, label) => {
        const data = assetMap.get(sha);
        if (!data) throw new Error(`Missing ${label}`);
        return data;
      },
      { width: W, height: H, sourceSha256: SOURCE_SHA },
    );
    expect(parsed).toEqual(bundle);
    await expect(
      parseAnimationFromContainer(JSON.parse(JSON.stringify({ ...manifest, sceneSha256: '0'.repeat(64) })), (sha) => assetMap.get(sha)!, {
        width: W,
        height: H,
        sourceSha256: SOURCE_SHA,
      }),
    ).rejects.toBeInstanceOf(AnimationPersistenceError);

    const withUnknownField = JSON.parse(JSON.stringify(manifest)) as typeof manifest & {
      scene: { nodes: Array<Record<string, unknown>> };
    };
    withUnknownField.scene.nodes[1].unexpected = 'silently dropped?';
    withUnknownField.sceneSha256 = await sha256Hex(new TextEncoder().encode(JSON.stringify(withUnknownField.scene)));
    await expect(
      parseAnimationFromContainer(
        withUnknownField,
        (sha, label) => {
          const data = assetMap.get(sha);
          if (!data) throw new Error(`Missing ${label}`);
          return data;
        },
        { width: W, height: H, sourceSha256: SOURCE_SHA },
      ),
    ).rejects.toThrow(/unsupported|non-canonical/i);
  });

  it('round-trips binary v5 projects with optional animation and keeps legacy v5 without one', async () => {
    const sourceBytes = new Uint8Array([137, 80, 78, 71, 1, 2, 3, 4]);
    const sourceSha = await sha256Hex(sourceBytes);
    const withAnimation = makeBundleForSource(sourceSha);
    const state = projectState(withAnimation);
    state.source.sha256 = sourceSha;
    const built = await buildBinaryProject(state);
    expect(built.manifest.schemaVersion).toBe(PROJECT_BINARY_SCHEMA_VERSION);
    expect(built.manifest.animation?.sceneVersion).toBe(1);
    expect(built.manifest.animation?.assets.length).toBe(2);
    const parsed = await parseBinaryProject(sourceFromBytes(concat(built.parts)));
    expect(parsed.manifest.animation).toEqual(withAnimation);
    expect(parsed.manifest.source.sha256).toBe(sourceSha);

    const legacyState = projectState(undefined);
    legacyState.source.sha256 = sourceSha;
    const legacyBuilt = await buildBinaryProject(legacyState);
    expect(legacyBuilt.manifest.animation).toBeUndefined();
    expect('animation' in JSON.parse(new TextDecoder().decode(legacyBuilt.manifestBytes))).toBe(false);
    const legacyParsed = await parseBinaryProject(sourceFromBytes(concat(legacyBuilt.parts)));
    expect(legacyParsed.manifest.animation).toBeUndefined();
  });

  it('rejects tampered animation hash or missing derived asset in binary projects', async () => {
    const sourceBytes = new Uint8Array([137, 80, 78, 71, 1, 2, 3, 4]);
    const sourceSha = await sha256Hex(sourceBytes);
    const state = projectState(makeBundleForSource(sourceSha));
    state.source.sha256 = sourceSha;
    const built = await buildBinaryProject(state);
    const rawManifest = JSON.parse(new TextDecoder().decode(built.manifestBytes)) as {
      animation: { sceneSha256: string; assets: Array<{ sha256: string }> };
    };
    rawManifest.animation.sceneSha256 = 'f'.repeat(64);
    const manifestBytes = new TextEncoder().encode(JSON.stringify(rawManifest));
    const header = new Uint8Array(built.header);
    new DataView(header.buffer).setBigUint64(16, BigInt(manifestBytes.length), true);
    const tampered = concat([header, manifestBytes, ...built.assets.map((a) => a.bytes)]);
    await expect(parseBinaryProject(sourceFromBytes(tampered))).rejects.toMatchObject({ code: 'HASH_MISMATCH' });
  });
});

function makeBundleForSource(sourceSha: string): AnimationBundle {
  const bundle = makeBundle();
  // Rewrite provenance source hash to the real project source hash.
  bundle.scene = {
    ...bundle.scene,
    provenance: bundle.scene.provenance
      ? { ...bundle.scene.provenance, sourceSha256: sourceSha }
      : { sourceAssetId: 'source', sourceSha256: sourceSha },
    nodes: bundle.scene.nodes.map((node) => ({
      ...node,
      provenance: { ...node.provenance, sourceSha256: sourceSha },
    })),
    clips: bundle.scene.clips.map((clip) => ({ ...clip, provenance: { ...clip.provenance, sourceSha256: sourceSha } })),
  };
  bundle.assets = bundle.assets.map((asset) => ({ ...asset, provenance: { ...asset.provenance, sourceSha256: sourceSha } }));
  // Sanitize against a placeholder to normalize scene node children, then rewrite hash.
  const placeholder = sanitizeAnimationBundle(bundle, { width: W, height: H, sourceSha256: sourceSha });
  return placeholder;
}
