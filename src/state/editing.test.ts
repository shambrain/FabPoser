import { describe, expect, it } from 'vitest';
import {
  editorReducer,
  editCommandBytes,
  historyByteUsage,
  initialEditorState,
  type EditorAction,
  type EditorState,
} from './editorReducer';
import { DEFAULT_PARALLAX, parseProject, serializeProject, type DepthAsset, type SourceAsset } from './project';
import {
  cloneScene,
  createDefaultScene,
  sanitizeScene,
  sceneFromMask,
  serializeScene,
  serializeSceneLegacyV3,
  type EditCommand,
} from './editing';
import { encodePng } from '../lib/png';
import { sha256Hex } from '../lib/sha256';

async function makeSource(alpha = true): Promise<SourceAsset> {
  const w = 4,
    h = 3;
  const rgba = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    rgba[i * 4] = i * 20;
    rgba[i * 4 + 1] = 255 - i * 10;
    rgba[i * 4 + 2] = 100;
    rgba[i * 4 + 3] = alpha ? (i % 2 === 0 ? 255 : 128) : 255;
  }
  const bytes = encodePng(rgba, w, h);
  const sha256 = await sha256Hex(bytes);
  return { name: 'synthetic.png', mime: 'image/png', width: w, height: h, rgba, bytes, sha256, pngExact: true, byteLength: bytes.length };
}

function makeDepth(source: SourceAsset, fill = 100): DepthAsset {
  return {
    width: source.width,
    height: source.height,
    data: new Uint8Array(source.width * source.height).fill(fill),
    metadata: {
      source: 'custom',
      modelId: null,
      modelSha256: null,
      provider: null,
      durationMs: null,
      mapSize: null,
      colorMapConverted: false,
      note: null,
    },
  };
}

function reduce(state: EditorState, ...actions: EditorAction[]): EditorState {
  return actions.reduce(editorReducer, state);
}

function patchCommand(target: 'mask' | 'depth', x: number, beforeVal: number, afterVal: number): EditCommand {
  return {
    kind: 'patch',
    target,
    label: `${target} stroke`,
    patches: [{ x, y: 0, w: 1, h: 1, before: new Uint8Array([beforeVal]), after: new Uint8Array([afterVal]) }],
  };
}

describe('v0.4 editing state and unified history', () => {
  it('initializes mask from source alpha, default locked source layer and opaque mask fallback', async () => {
    const withAlpha = await makeSource(true);
    let s = initialEditorState();
    s = reduce(s, { type: 'SOURCE_LOADED', source: withAlpha });
    expect(s.maskDerivedFromAlpha).toBe(true);
    expect(s.maskEdited!.length).toBe(12);
    expect(s.maskEdited![0]).toBe(255);
    expect(s.maskEdited![1]).toBe(128);
    expect(s.scene.layers).toHaveLength(1);
    expect(s.scene.layers[0]).toMatchObject({
      id: 'source',
      kind: 'source',
      locked: true,
      visible: true,
      opacity: 1,
      provenance: 'source-faithful',
    });
    expect(s.scene.layers[0].nodeType).toBe('source');
    expect(s.editorMode).toBe('camera');

    const opaque = await makeSource(false);
    let o = initialEditorState();
    o = reduce(o, { type: 'SOURCE_LOADED', source: opaque });
    expect([...o.maskEdited!].every((v) => v === 255)).toBe(true);
  });

  it('applies tiled mask patches, stays deterministic across undo/redo and keeps source bytes immutable', async () => {
    const source = await makeSource();
    const sourceBefore = { sha: source.sha256, bytes: new Uint8Array(source.bytes), rgba: new Uint8Array(source.rgba) };
    let s = initialEditorState();
    s = reduce(s, { type: 'SOURCE_LOADED', source });
    const cmd = patchCommand('mask', 1, 128, 250);
    s = reduce(s, { type: 'APPLY_EDIT', command: cmd, now: 10 });
    expect(s.maskEdited![1]).toBe(250);
    expect(s.maskDerivedFromAlpha).toBe(false);
    expect(s.maskEdited![0]).toBe(255);
    expect(s.dirty).toBe(true);

    s = reduce(s, { type: 'UNDO' });
    expect(s.maskEdited![1]).toBe(128);
    s = reduce(s, { type: 'REDO' });
    expect(s.maskEdited![1]).toBe(250);
    s = reduce(s, { type: 'UNDO' }, { type: 'UNDO' });
    expect(s.maskEdited![1]).toBe(128);
    // New edit clears redo future.
    s = reduce(s, { type: 'APPLY_EDIT', command: patchCommand('mask', 2, 255, 10), now: 20 });
    expect(s.history.future).toHaveLength(0);
    expect(s.maskEdited![2]).toBe(10);
    expect(source.sha256).toBe(sourceBefore.sha);
    expect(source.bytes).toEqual(sourceBefore.bytes);
    expect(source.rgba).toEqual(sourceBefore.rgba);
  });

  it('applies whole-buffer mask commands with bounded history entries and reports undo correctly', async () => {
    const source = await makeSource();
    let s = reduce(initialEditorState(), { type: 'SOURCE_LOADED', source });
    const before = new Uint8Array(s.maskEdited!);
    const after = new Uint8Array(before).map((v) => 255 - v);
    const cmd = { kind: 'buffer' as const, target: 'mask' as const, label: 'Invert mask', before, after };
    expect(editCommandBytes(cmd)).toBe(before.length + after.length);
    s = reduce(s, { type: 'APPLY_EDIT', command: cmd });
    expect(s.maskEdited![0]).toBe(0);
    expect(s.maskEdited![1]).toBe(127);
    expect(historyByteUsage(s.history)).toBeGreaterThanOrEqual(24);
    s = reduce(s, { type: 'UNDO' });
    expect(s.maskEdited![0]).toBe(255);
    s = reduce(s, { type: 'REDO' });
    expect(s.maskEdited![0]).toBe(0);
    // Tiled patch commands report only touched tile bytes (much smaller than full images).
    expect(editCommandBytes(patchCommand('mask', 1, 0, 1))).toBe(2);
    expect(editCommandBytes(undefined)).toBe(0);
  });

  it('edits a separate working depth map, seeds from raw when needed and keeps raw immutable', async () => {
    const source = await makeSource();
    const depth = makeDepth(source, 60);
    let s = reduce(initialEditorState(), { type: 'SOURCE_LOADED', source }, { type: 'DEPTH_IMPORTED', depth });
    expect(s.workingDepth).toBeNull();
    s = reduce(s, { type: 'APPLY_EDIT', command: patchCommand('depth', 3, 60, 210), now: 5 });
    expect(s.workingDepth).not.toBeNull();
    expect(s.workingDepth![3]).toBe(210);
    expect(s.depthRaw!.data[3]).toBe(60);
    expect([...s.depthRaw!.data].every((v) => v === 60)).toBe(true);
    s = reduce(s, { type: 'UNDO' });
    expect(s.workingDepth![3]).toBe(60);
    expect(s.depthRaw!.data[3]).toBe(60);
    s = reduce(s, { type: 'REDO' });
    expect(s.workingDepth![3]).toBe(210);
    // Buffer command: revert to raw.
    const before = new Uint8Array(s.workingDepth!);
    const after = new Uint8Array(depth.data);
    s = reduce(s, { type: 'APPLY_EDIT', command: { kind: 'buffer', target: 'depth', label: 'Revert', before, after } });
    expect(s.workingDepth![3]).toBe(60);
    s = reduce(s, { type: 'UNDO' });
    expect(s.workingDepth![3]).toBe(210);
  });

  it('unifies camera and edit history in one deterministic stack (undo/redo ordering)', async () => {
    const source = await makeSource();
    let s = reduce(initialEditorState(), { type: 'SOURCE_LOADED', source });
    s = reduce(s, { type: 'UPDATE_PARALLAX', patch: { sensitivity: 1.4 }, tag: 'sensitivity', now: 1 });
    expect(s.parallax.sensitivity).toBe(1.4);
    s = reduce(s, { type: 'APPLY_EDIT', command: patchCommand('mask', 2, 255, 40), now: 2 });
    expect(s.maskEdited![2]).toBe(40);
    s = reduce(s, { type: 'UNDO' });
    expect(s.maskEdited![2]).toBe(255);
    expect(s.parallax.sensitivity).toBe(1.4);
    s = reduce(s, { type: 'UNDO' });
    expect(s.parallax.sensitivity).toBeCloseTo(DEFAULT_PARALLAX.sensitivity, 6);
    s = reduce(s, { type: 'REDO' });
    expect(s.parallax.sensitivity).toBe(1.4);
    s = reduce(s, { type: 'REDO' });
    expect(s.maskEdited![2]).toBe(40);
    // View lock freezes camera undo but still allows undoing an edit command on top.
    s = reduce(s, {
      type: 'SET_VIEW_LOCK',
      locked: true,
      snapshot: {
        mode: 'tiefling',
        exactFront: false,
        parallax: { ...DEFAULT_PARALLAX },
        orbit: s.orbit,
        pointer: { x: 0, y: 0 },
        time: 0,
      } as never,
    });
    s = reduce(s, { type: 'UNDO' });
    expect(s.maskEdited![2]).toBe(255);
    // Next undo would revert camera but view is locked.
    s = reduce(s, { type: 'UNDO' });
    expect(s.parallax.sensitivity).toBe(1.4);
  });

  it('supports layer scene commands: cutout, select, hide, lock, reorder, group, transforms, depth offset, delete and undo', async () => {
    const source = await makeSource();
    let s = reduce(initialEditorState(), { type: 'SOURCE_LOADED', source });
    const mask = new Uint8Array(source.width * source.height).fill(255);
    mask[4] = 0;
    const built = sceneFromMask({ scene: s.scene, mask, width: source.width, height: source.height, name: 'Hair' });
    s = reduce(s, { type: 'SET_SCENE', scene: built.scene, selectedLayerId: built.selectedId, tag: 'Create cutout' });
    expect(s.scene.layers.map((l) => l.id)).toEqual(['source', 'layer-1']);
    expect(s.selectedLayerId).toBe('layer-1');
    expect(s.scene.layers[1].provenance).toBe('masked-keyed');
    expect(s.scene.layers[1].nodeType).toBe('image-layer');
    const cut = s.scene.layers[1];

    // Rename/transform/hide/lock.
    let next = cloneScene(s.scene);
    next.layers[1].name = 'Face';
    next.layers[1].transform = { x: 12, y: -4, rotation: 15, scale: 1.2, depthOffset: 0.3 };
    next.layers[1].editRevision = 1;
    s = reduce(s, { type: 'SET_SCENE', scene: next, tag: 'Transform + rename' });
    expect(s.scene.layers[1].name).toBe('Face');
    expect(s.scene.layers[1].transform).toEqual({ x: 12, y: -4, rotation: 15, scale: 1.2, depthOffset: 0.3 });
    expect(s.scene.layers[1].editRevision).toBe(1);

    next = cloneScene(s.scene);
    next.layers[1].visible = false;
    s = reduce(s, { type: 'SET_SCENE', scene: next, tag: 'Hide layer' });
    expect(s.scene.layers[1].visible).toBe(false);

    next = cloneScene(s.scene);
    next.layers[1].locked = true;
    s = reduce(s, { type: 'SET_SCENE', scene: next, tag: 'Lock layer' });
    expect(s.scene.layers[1].locked).toBe(true);

    // Duplicate by reference shares source asset id and copies mask/transform.
    next = cloneScene(s.scene);
    const copy = {
      ...next.layers[1],
      id: 'layer-2',
      name: 'Face copy',
      locked: false,
      mask: new Uint8Array(next.layers[1].mask!),
      transform: { ...next.layers[1].transform },
    };
    next.layers.splice(2, 0, copy);
    s = reduce(s, { type: 'SET_SCENE', scene: next, selectedLayerId: 'layer-2', tag: 'Duplicate' });
    expect(s.scene.layers[2].sourceAssetId).toBe('source');
    expect(s.scene.layers[2].mask).not.toBe(cut.mask);

    // Group + hide group + ungroup.
    next = cloneScene(s.scene);
    next.groups = [{ id: 'g1', name: 'Group 1', visible: true, locked: false }];
    next.layers[2].groupId = 'g1';
    s = reduce(s, { type: 'SET_SCENE', scene: next, tag: 'Group' });
    expect(s.scene.layers[2].groupId).toBe('g1');
    next = cloneScene(s.scene);
    next.groups![0].visible = false;
    s = reduce(s, { type: 'SET_SCENE', scene: next, tag: 'Hide group' });
    expect(s.scene.groups![0].visible).toBe(false);
    next = cloneScene(s.scene);
    next.layers[2].groupId = null;
    s = reduce(s, { type: 'SET_SCENE', scene: next, tag: 'Ungroup' });
    expect(s.scene.layers[2].groupId).toBeNull();

    // Reorder bottom→top and delete.
    next = cloneScene(s.scene);
    [next.layers[1], next.layers[2]] = [next.layers[2], next.layers[1]];
    s = reduce(s, { type: 'SET_SCENE', scene: next, tag: 'Reorder' });
    expect(s.scene.layers.map((l) => l.id)).toEqual(['source', 'layer-2', 'layer-1']);
    next = cloneScene(s.scene);
    next.layers = next.layers.filter((l) => l.id !== 'layer-2');
    s = reduce(s, { type: 'SET_SCENE', scene: next, selectedLayerId: 'layer-1', tag: 'Delete layer' });
    expect(s.scene.layers.map((l) => l.id)).toEqual(['source', 'layer-1']);

    // Undo walks back through scene commands deterministically.
    s = reduce(s, { type: 'UNDO' });
    expect(s.scene.layers.map((l) => l.id)).toEqual(['source', 'layer-2', 'layer-1']);
    s = reduce(s, { type: 'UNDO' });
    expect(s.scene.layers.map((l) => l.id)).toEqual(['source', 'layer-1', 'layer-2']);
    s = reduce(s, { type: 'REDO' });
    expect(s.scene.layers.map((l) => l.id)).toEqual(['source', 'layer-2', 'layer-1']);
  });

  it('sanitizes scenes safely: rejects unknown assets, fixes ids and drops dangling groups / bad masks', async () => {
    const source = await makeSource();
    const sanitized = sanitizeScene(
      {
        version: 1,
        groups: [{ id: 'g1', name: 'Grp', visible: false }, { id: 'g1', name: 'dup' }, null],
        layers: [
          { id: 'source', kind: 'source', sourceAssetId: 'source', locked: false },
          { id: 'layer-1', kind: 'cutout', sourceAssetId: 'missing', name: 'Bad ref' },
          {
            id: 'layer-2',
            kind: 'cutout',
            sourceAssetId: 'source',
            maskBase64: 'AAAA',
            groupId: 'g1',
            transform: { x: 99999, rotation: 999, scale: -5 },
          },
          { id: 'layer-2', kind: 'cutout', sourceAssetId: 'source', name: 'Duplicate id' },
          { id: 'layer-3', kind: 'cutout', sourceAssetId: 'source', groupId: 'missing-group' },
        ],
      },
      source.width,
      source.height,
    );
    expect(sanitized.layers.map((l) => l.id)).toEqual(['source', 'layer-2', 'layer-3']);
    expect(sanitized.layers[0].locked).toBe(true);
    expect(sanitized.layers[1].transform).toEqual({ x: 8192, y: 0, rotation: 360, scale: 0.05, depthOffset: 0 });
    expect(sanitized.layers[2].groupId).toBeNull();
    expect(sanitized.groups).toHaveLength(1);
    expect(sanitizeScene(null, source.width, source.height).layers.map((l) => l.id)).toEqual(['source']);
    expect(serializeScene(createDefaultScene())).toMatchObject({ version: 1 });
  });
});

describe('project schema v3 persistence and migration', () => {
  async function buildEditingState() {
    const source = await makeSource();
    const depth = makeDepth(source, 90);
    let s = reduce(initialEditorState(), { type: 'SOURCE_LOADED', source }, { type: 'DEPTH_IMPORTED', depth });
    s = reduce(s, { type: 'APPLY_EDIT', command: patchCommand('mask', 2, 255, 33), now: 1 });
    s = reduce(s, { type: 'APPLY_EDIT', command: patchCommand('depth', 3, 90, 180), now: 2 });
    const mask = new Uint8Array(source.width * source.height).fill(255);
    mask[0] = 10;
    const built = sceneFromMask({ scene: s.scene, mask, width: source.width, height: source.height, name: 'Cutout' });
    built.scene.layers[1].transform = { x: 2, y: 1, rotation: 5, scale: 1.1, depthOffset: 0.2 };
    built.scene.groups = [{ id: 'g1', name: 'Group', visible: true, locked: false }];
    built.scene.layers[1].groupId = 'g1';
    s = reduce(s, { type: 'SET_SCENE', scene: built.scene, selectedLayerId: built.selectedId, tag: 'Cutout' });
    s = reduce(s, { type: 'SET_EDITOR_MODE', mode: 'layers' });
    return s;
  }

  function serializeInput(s: EditorState) {
    return {
      name: 'v3 layered',
      source: s.source!,
      depthRaw: s.depthRaw,
      rendererMode: s.rendererMode,
      exactFront: s.exactFront,
      parallax: s.parallax,
      orbit: s.orbit,
      exportPrefs: s.exportPrefs,
      maskEdited: s.maskEdited,
      workingDepth: s.workingDepth,
      scene: s.scene,
      editorMode: s.editorMode,
      selectedLayerId: s.selectedLayerId,
      theme: s.theme,
    };
  }

  it('round-trips mask, edited depth, scene graph, mode and selection with integrity hashes', async () => {
    const s = await buildEditingState();
    const text = await serializeProject(serializeInput(s));
    const raw = JSON.parse(text);
    expect(raw.schemaVersion).toBe(4);
    expect(raw.editing.maskSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(raw.editing.workingDepthSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(raw.editing.sceneSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(raw.editing.scene.layers).toHaveLength(2);
    expect(raw.editing.scene.groups).toHaveLength(1);
    expect(raw.source.sha256).toBe(s.source!.sha256);
    expect(raw.depth.sha256).toMatch(/^[0-9a-f]{64}$/);

    const parsed = await parseProject(text);
    const m = parsed.manifest;
    expect(m.source.sha256).toBe(s.source!.sha256);
    expect(m.source.bytes).toEqual(s.source!.bytes);
    expect(m.editing.mask).toEqual(s.maskEdited);
    expect(m.editing.workingDepth).toEqual(s.workingDepth);
    expect(m.depth!.data).toEqual(s.depthRaw!.data); // raw depth untouched by working edits
    expect(m.editing.scene.layers.map((l) => l.id)).toEqual(['source', 'layer-1']);
    expect(m.editing.scene.layers[1]).toMatchObject({ name: 'Cutout', groupId: 'g1', provenance: 'masked-keyed' });
    expect(m.editing.scene.layers[1].transform).toEqual({ x: 2, y: 1, rotation: 5, scale: 1.1, depthOffset: 0.2 });
    expect(m.editing.scene.layers[1].mask![0]).toBe(10);
    expect(m.editing.scene.groups).toEqual([{ id: 'g1', name: 'Group', visible: true, locked: false, opacity: 1 }]);
    expect(m.editing.editorMode).toBe('layers');
    expect(m.editing.selectedLayerId).toBe('layer-1');

    // Reducer PROJECT_LOADED restores editing state.
    let re = initialEditorState();
    re = reduce(re, {
      type: 'PROJECT_LOADED',
      source: s.source!,
      depthRaw: s.depthRaw,
      rendererMode: m.rendererMode,
      exactFront: m.exactFront,
      parallax: m.parallax,
      orbit: m.orbit,
      exportPrefs: m.exportPrefs,
      editing: m.editing,
      theme: m.theme,
      name: m.name,
      savedAt: m.savedAt,
    });
    expect(re.editorMode).toBe('layers');
    expect(re.maskEdited).toEqual(s.maskEdited);
    expect(re.workingDepth).toEqual(s.workingDepth);
    expect(re.scene.layers).toHaveLength(2);
    expect(re.selectedLayerId).toBe('layer-1');
    expect(re.dirty).toBe(false);
  });

  it('verifies editing hashes and rejects tampered/missing/mismatched editing data', async () => {
    const s = await buildEditingState();
    const text = await serializeProject(serializeInput(s));

    const tamperedMask = JSON.parse(text);
    const mb = Buffer.from(tamperedMask.editing.maskBase64, 'base64');
    mb[0] ^= 0xff;
    tamperedMask.editing.maskBase64 = mb.toString('base64');
    await expect(parseProject(JSON.stringify(tamperedMask))).rejects.toMatchObject({ code: 'HASH_MISMATCH' });

    const tamperedDepth = JSON.parse(text);
    const db = Buffer.from(tamperedDepth.editing.workingDepthBase64, 'base64');
    db[0] ^= 0xff;
    tamperedDepth.editing.workingDepthBase64 = db.toString('base64');
    await expect(parseProject(JSON.stringify(tamperedDepth))).rejects.toMatchObject({ code: 'HASH_MISMATCH' });

    const tamperedScene = JSON.parse(text);
    tamperedScene.editing.scene.layers[1].transform.x = 99;
    await expect(parseProject(JSON.stringify(tamperedScene))).rejects.toMatchObject({ code: 'HASH_MISMATCH' });

    const tamperedLayerMask = JSON.parse(text);
    tamperedLayerMask.editing.scene.layers[1].maskBase64 = Buffer.from(new Uint8Array(12).fill(7)).toString('base64');
    await expect(parseProject(JSON.stringify(tamperedLayerMask))).rejects.toMatchObject({ code: 'HASH_MISMATCH' });

    const missingSceneHash = JSON.parse(text);
    delete missingSceneHash.editing.sceneSha256;
    await expect(parseProject(JSON.stringify(missingSceneHash))).rejects.toMatchObject({ code: 'INVALID_MANIFEST' });

    const missingHash = JSON.parse(text);
    delete missingHash.editing.maskSha256;
    await expect(parseProject(JSON.stringify(missingHash))).rejects.toMatchObject({ code: 'INVALID_MANIFEST' });

    const badSceneMask = JSON.parse(text);
    badSceneMask.editing.scene.layers[1].maskBase64 = Buffer.from([1, 2, 3]).toString('base64');
    await expect(parseProject(JSON.stringify(badSceneMask))).rejects.toMatchObject({ code: 'INVALID_ASSET' });

    const wrongLen = JSON.parse(text);
    wrongLen.editing.maskBase64 = Buffer.from([1, 2, 3]).toString('base64');
    await expect(parseProject(JSON.stringify(wrongLen))).rejects.toMatchObject({ code: 'INVALID_ASSET' });

    const future = JSON.parse(text);
    future.schemaVersion = 5;
    await expect(parseProject(JSON.stringify(future))).rejects.toMatchObject({ code: 'UNSUPPORTED_VERSION' });
  });

  it('migrates real v2 and v1 fixtures without editing assets to defaults', async () => {
    const s = await buildEditingState();
    const text = await serializeProject(serializeInput(s));

    const v2 = JSON.parse(text);
    v2.schemaVersion = 2;
    delete v2.editing;
    const parsed2 = await parseProject(JSON.stringify(v2));
    expect(parsed2.manifest.schemaMigratedFrom).toBe(2);
    expect(parsed2.manifest.editing.mask).toBeNull();
    expect(parsed2.manifest.editing.workingDepth).toBeNull();
    expect(parsed2.manifest.editing.scene.layers.map((l) => l.id)).toEqual(['source']);
    expect(parsed2.manifest.editing.scene.layers[0].locked).toBe(true);
    expect(parsed2.manifest.source.sha256).toBe(s.source!.sha256);

    const v1 = JSON.parse(text);
    v1.schemaVersion = 1;
    delete v1.editing;
    delete v1.depth.rawFloatBase64;
    delete v1.depth.rawFloatSha256;
    delete v1.depth.confidenceBase64;
    delete v1.depth.confidenceSha256;
    delete v1.exportPrefs;
    v1.depth.metadata = {
      source: 'model',
      modelId: 'da2-vits-fp16',
      modelSha256: 'a'.repeat(64),
      provider: 'webgpu',
      durationMs: 9,
      mapSize: 1024,
      colorMapConverted: false,
      note: null,
    };
    const parsed1 = await parseProject(JSON.stringify(v1));
    expect(parsed1.manifest.schemaMigratedFrom).toBe(1);
    expect(parsed1.manifest.editing.scene.layers).toHaveLength(1);
    expect(parsed1.manifest.depth?.rawFloat).toBeNull();
    expect(parsed1.manifest.exportPrefs.format).toBe('png');
  });
});

describe('project schema v4 group opacity and selection migration', () => {
  function serializeInput(s: EditorState) {
    return {
      name: 'v4 layered',
      source: s.source!,
      depthRaw: s.depthRaw,
      rendererMode: s.rendererMode,
      exactFront: s.exactFront,
      parallax: s.parallax,
      orbit: s.orbit,
      exportPrefs: s.exportPrefs,
      maskEdited: s.maskEdited,
      workingDepth: s.workingDepth,
      scene: s.scene,
      editorMode: s.editorMode,
      selectedLayerId: s.selectedLayerId,
      selectedNodeIds: s.selectedNodeIds,
      theme: s.theme,
    };
  }
  it('round-trips group opacity and multi-selection, and accepts a legacy v3 scene hash', async () => {
    const source = await makeSource();
    let s = reduce(initialEditorState(), { type: 'SOURCE_LOADED', source });
    const mask = new Uint8Array(source.width * source.height).fill(255);
    const built = sceneFromMask({ scene: s.scene, mask, width: source.width, height: source.height, name: 'Cutout' });
    built.scene.groups = [{ id: 'g1', name: 'Hair', visible: true, locked: false, opacity: 0.4 }];
    built.scene.layers[1].groupId = 'g1';
    s = reduce(s, {
      type: 'SET_SCENE',
      scene: built.scene,
      selectedIds: ['g1', 'layer-1'],
      selectedLayerId: 'layer-1',
      tag: 'Cutout',
    });
    const text = await serializeProject(serializeInput(s));
    const raw = JSON.parse(text);
    expect(raw.schemaVersion).toBe(4);
    expect(raw.editing.scene.groups[0].opacity).toBe(0.4);
    expect(raw.editing.selectedNodeIds).toEqual(['g1', 'layer-1']);
    const parsed = await parseProject(text);
    expect(parsed.manifest.editing.scene.groups![0].opacity).toBe(0.4);
    expect(parsed.manifest.editing.selectedNodeIds).toEqual(['g1', 'layer-1']);
    expect(parsed.manifest.editing.selectedLayerId).toBe('layer-1');
    expect(parsed.manifest.schemaMigratedFrom).toBeUndefined();

    // A real v3 project hashed groups without opacity. Its hash must still verify after migration.
    const legacy = JSON.parse(text);
    legacy.schemaVersion = 3;
    legacy.editing.scene.groups[0] = { id: 'g1', name: 'Hair', visible: true, locked: false };
    legacy.editing.selectedLayerId = 'layer-1';
    delete legacy.editing.selectedNodeIds;
    legacy.editing.sceneSha256 = await sha256Hex(
      new TextEncoder().encode(JSON.stringify(serializeSceneLegacyV3(parsed.manifest.editing.scene))),
    );
    const parsedLegacy = await parseProject(JSON.stringify(legacy));
    expect(parsedLegacy.manifest.schemaMigratedFrom).toBe(3);
    expect(parsedLegacy.manifest.editing.scene.groups![0].opacity).toBe(1);
    expect(parsedLegacy.manifest.editing.selectedNodeIds).toEqual(['layer-1']);

    // Malformed persisted group opacity is rejected by strict scene sanitize/load.
    const malformed = JSON.parse(text);
    malformed.editing.scene.groups[0].opacity = 'not-a-number';
    await expect(parseProject(JSON.stringify(malformed))).rejects.toMatchObject({ code: 'INVALID_ASSET' });
  });

  it('restores multi-selection across undo/redo of scene hierarchy commands', async () => {
    const source = await makeSource();
    let s = reduce(initialEditorState(), { type: 'SOURCE_LOADED', source });
    const mask = new Uint8Array(source.width * source.height).fill(255);
    const built = sceneFromMask({ scene: s.scene, mask, width: source.width, height: source.height, name: 'Cutout' });
    s = reduce(s, { type: 'SET_SCENE', scene: built.scene, selectedLayerId: built.selectedId, tag: 'Cutout' });
    s = reduce(s, { type: 'SELECT_NODES', ids: ['source', 'layer-1'], primary: 'layer-1' });
    expect(s.selectedNodeIds).toEqual(['source', 'layer-1']);
    expect(s.selectedLayerId).toBe('layer-1');
    const after = cloneScene(s.scene);
    after.groups = [{ id: 'g1', name: 'Group', visible: true, locked: false, opacity: 0.5 }];
    after.layers[1].groupId = 'g1';
    s = reduce(s, { type: 'SET_SCENE', scene: after, selectedIds: ['g1'], selectedLayerId: 'layer-1', tag: 'Group layer' });
    expect(s.selectedNodeIds).toEqual(['g1']);
    expect(s.selectedLayerId).toBe('layer-1');
    s = reduce(s, { type: 'UNDO' });
    expect(s.selectedNodeIds).toEqual(['source', 'layer-1']);
    expect(s.scene.groups ?? []).toHaveLength(0);
    s = reduce(s, { type: 'REDO' });
    expect(s.selectedNodeIds).toEqual(['g1']);
    expect(s.scene.groups![0].opacity).toBe(0.5);
    expect(s.selectedLayerId).toBe('layer-1');
  });
});

describe('v0.6 derived semantic layers in project schema v4', () => {
  it('round-trips derived pixels, layer depth and See-through provenance with hash verification', async () => {
    const source = await makeSource();
    let s = reduce(initialEditorState(), { type: 'SOURCE_LOADED', source });
    const mask = new Uint8Array(source.width * source.height).fill(255);
    const built = sceneFromMask({ scene: s.scene, mask, width: source.width, height: source.height, name: 'Reconstruction' });
    const scene = cloneScene(built.scene);
    const derivedRgba = new Uint8Array(source.width * source.height * 4);
    for (let i = 0; i < derivedRgba.length; i += 4) {
      derivedRgba[i] = 12;
      derivedRgba[i + 1] = 34;
      derivedRgba[i + 2] = 56;
      derivedRgba[i + 3] = i === 0 ? 0 : 255;
    }
    const layerDepth = new Uint8Array(source.width * source.height).fill(120);
    scene.groups = [{ id: 'seethrough-root', name: 'See-through Reconstruction', visible: true, locked: false, opacity: 1 }];
    scene.layers[1] = {
      ...scene.layers[1],
      id: 'seethrough-face',
      name: 'Face',
      nodeType: 'semantic-part',
      provenance: 'ai-inferred',
      groupId: 'seethrough-root',
      locked: false,
      derivedRgba,
      layerDepth,
      seeThrough: {
        jobId: 'job-001',
        upstreamRepository: 'https://github.com/shitagaki-lab/see-through',
        upstreamRevision: 'fc4440db7c076518e313f378e28b1504e9886a95',
        modelRevisions: ['e53b344b5aa5beec7c141bd5601decaaff0898c9', '96f9311ff449dc86cfaba101ce4dfb4fd4958b80'],
        backend: 'local',
        quantization: 'nf4',
        resolution: 1280,
        depthResolution: 768,
        steps: 30,
        seed: 42,
        sourceSha256: source.sha256,
        tag: 'face',
        displayName: 'Face',
        order: 0,
        assetSha256: 'a'.repeat(64),
        depthSha256: 'b'.repeat(64),
      },
    };
    s = reduce(s, { type: 'SET_SCENE', scene, selectedIds: ['seethrough-root'], selectedLayerId: 'source', tag: 'Import See-through' });
    const text = await serializeProject({
      name: 'v06 derived',
      source,
      depthRaw: s.depthRaw,
      rendererMode: s.rendererMode,
      exactFront: s.exactFront,
      parallax: s.parallax,
      orbit: s.orbit,
      exportPrefs: s.exportPrefs,
      maskEdited: s.maskEdited,
      workingDepth: s.workingDepth,
      scene: s.scene,
      editorMode: s.editorMode,
      selectedLayerId: s.selectedLayerId,
      selectedNodeIds: s.selectedNodeIds,
      theme: s.theme,
    });
    const raw = JSON.parse(text);
    expect(raw.schemaVersion).toBe(4);
    expect(raw.editing.scene.layers[1].derivedRgbaBase64).toBeTruthy();
    expect(raw.editing.scene.layers[1].layerDepthBase64).toBeTruthy();
    const parsed = await parseProject(text);
    const restored = parsed.manifest.editing.scene.layers.find((l) => l.id === 'seethrough-face')!;
    expect(restored.provenance).toBe('ai-inferred');
    expect(restored.nodeType).toBe('semantic-part');
    expect(restored.groupId).toBe('seethrough-root');
    expect(restored.derivedRgba).toEqual(derivedRgba);
    expect(restored.layerDepth).toEqual(layerDepth);
    expect(restored.seeThrough).toMatchObject({ jobId: 'job-001', tag: 'face', order: 0, quantization: 'nf4' });
    expect(restored.seeThrough!.modelRevisions).toEqual([
      'e53b344b5aa5beec7c141bd5601decaaff0898c9',
      '96f9311ff449dc86cfaba101ce4dfb4fd4958b80',
    ]);
    expect(restored.seeThrough!.assetSha256).toBe('a'.repeat(64));
    expect(parsed.manifest.editing.selectedNodeIds).toEqual(['seethrough-root']);
    // Tampered derived bytes fail hash verification.
    const tampered = JSON.parse(text);
    const bytes = Buffer.from(tampered.editing.scene.layers[1].derivedRgbaBase64, 'base64');
    bytes[4] ^= 0xff;
    tampered.editing.scene.layers[1].derivedRgbaBase64 = bytes.toString('base64');
    await expect(parseProject(JSON.stringify(tampered))).rejects.toMatchObject({ code: 'HASH_MISMATCH' });
  });
  it('rejects derived payloads on the immutable source layer and provenance/source hash mismatches', async () => {
    const source = await makeSource();
    const base = createDefaultScene();
    const crafted = JSON.parse(JSON.stringify(serializeScene(base))) as {
      version: 1;
      layers: Array<Record<string, unknown>>;
    };
    // Serialize a crafted source layer with derived pixels directly through strict load.
    crafted.layers[0].derivedRgbaBase64 = Buffer.alloc(source.width * source.height * 4, 255).toString('base64');
    crafted.layers[0].seeThrough = {
      jobId: 'job-001',
      upstreamRepository: 'https://github.com/shitagaki-lab/see-through',
      upstreamRevision: 'fc4440db7c076518e313f378e28b1504e9886a95',
      modelRevisions: ['e53b344b5aa5beec7c141bd5601decaaff0898c9', '96f9311ff449dc86cfaba101ce4dfb4fd4958b80'],
      backend: 'local',
      quantization: 'nf4',
      resolution: 1280,
      depthResolution: 768,
      steps: 30,
      seed: 42,
      sourceSha256: source.sha256,
      tag: 'source',
      displayName: 'Source',
      order: 0,
    };
    expect(() => sanitizeScene(crafted, source.width, source.height, { strict: true })).toThrow(/Immutable source layer/);

    // Hash-valid project whose See-through provenance claims a different source hash is rejected.
    const scene = createDefaultScene();
    scene.groups = [{ id: 'st-root', name: 'See-through Reconstruction', visible: true, locked: false, opacity: 1 }];
    scene.layers.push({
      id: 'st-face',
      name: 'Face',
      kind: 'cutout',
      nodeType: 'semantic-part',
      editRevision: 0,
      sourceAssetId: 'source',
      visible: true,
      locked: false,
      opacity: 1,
      mask: null,
      transform: { x: 0, y: 0, rotation: 0, scale: 1, depthOffset: 0 },
      provenance: 'ai-inferred',
      groupId: 'st-root',
      inferred: false,
      seeThrough: {
        jobId: 'job-001',
        upstreamRepository: 'https://github.com/shitagaki-lab/see-through',
        upstreamRevision: 'fc4440db7c076518e313f378e28b1504e9886a95',
        modelRevisions: ['e53b344b5aa5beec7c141bd5601decaaff0898c9', '96f9311ff449dc86cfaba101ce4dfb4fd4958b80'],
        backend: 'local',
        quantization: 'nf4',
        resolution: 1280,
        depthResolution: 768,
        steps: 30,
        seed: 42,
        sourceSha256: 'f'.repeat(64),
        tag: 'face',
        displayName: 'Face',
        order: 0,
      },
    });
    const baseState = reduce(initialEditorState(), { type: 'SOURCE_LOADED', source });
    const text = await serializeProject({
      name: 'bad provenance',
      source,
      depthRaw: baseState.depthRaw,
      rendererMode: baseState.rendererMode,
      exactFront: baseState.exactFront,
      parallax: baseState.parallax,
      orbit: baseState.orbit,
      exportPrefs: baseState.exportPrefs,
      maskEdited: baseState.maskEdited,
      workingDepth: baseState.workingDepth,
      scene,
      editorMode: 'layers',
      selectedLayerId: 'st-face',
      selectedNodeIds: ['st-face'],
      theme: baseState.theme,
    });
    await expect(parseProject(text)).rejects.toMatchObject({ code: 'INVALID_MANIFEST' });
  });
});
