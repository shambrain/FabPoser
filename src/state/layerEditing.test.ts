import { describe, expect, it } from 'vitest';
import { editorReducer, editCommandBytes, initialEditorState, type EditorState } from './editorReducer';
import { cloneScene, sceneFromMask, type LayerScene, type SceneLayer, type EditPatch } from './editing';
import {
  applyLayerEditToScene,
  buildLayerBufferCommand,
  buildLayerPatchCommand,
  computeLayerAssetRefs,
  layerAlphaBaseMask,
  layerDepthBase,
  layerEffectivelyLocked,
  layerEffectiveAlpha,
  layerLocalToWorld,
  layerOriginalAlpha,
  layerStateAfterBuffer,
  worldToLayerLocal,
} from './layerEditing';
import { parseProject, serializeProject, ProjectFormatError, type SourceAsset } from './project';
import { encodePng } from '../lib/png';
import { sha256Hex } from '../lib/sha256';
import { strokeMask, captureTiles, tilesForRect } from '../lib/maskEditor';
import { composeScene } from '../lib/compositor';
import { computeImageView, pointerToImage } from '../lib/canvasTransform';

async function makeSource(w = 16, h = 16): Promise<SourceAsset> {
  const rgba = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    rgba[i * 4] = 120;
    rgba[i * 4 + 1] = 80;
    rgba[i * 4 + 2] = 200;
    rgba[i * 4 + 3] = i % 7 === 0 ? 0 : 255;
  }
  const bytes = encodePng(rgba, w, h);
  const sha256 = await sha256Hex(bytes);
  return { name: 'synthetic.png', mime: 'image/png', width: w, height: h, rgba, bytes, sha256, pngExact: true, byteLength: bytes.length };
}

function makeSemanticLayer(source: SourceAsset, id = 'seethrough-face'): SceneLayer {
  const n = source.width * source.height;
  const rgba = new Uint8Array(n * 4);
  const depth = new Uint8Array(n);
  const mask = new Uint8Array(n);
  for (let y = 0; y < source.height; y++) {
    for (let x = 0; x < source.width; x++) {
      const i = y * source.width + x;
      depth[i] = 80 + ((x + y) % 8) * 12;
      if (x >= 2 && x < source.width - 2 && y >= 2 && y < source.height - 2) {
        rgba[i * 4] = 240;
        rgba[i * 4 + 1] = 210;
        rgba[i * 4 + 2] = 180;
        rgba[i * 4 + 3] = 255;
        mask[i] = x === 2 || y === 2 ? 180 : 255;
      }
    }
  }
  return {
    id,
    name: 'Face',
    kind: 'cutout',
    nodeType: 'semantic-part',
    editRevision: 0,
    sourceAssetId: 'source',
    visible: true,
    locked: false,
    opacity: 1,
    mask,
    transform: { x: 0, y: 0, rotation: 0, scale: 1, depthOffset: 0 },
    provenance: 'ai-inferred',
    groupId: 'seethrough-root',
    inferred: false,
    derivedRgba: rgba,
    layerDepth: depth,
    seeThrough: {
      jobId: 'job-test',
      upstreamRepository: 'https://github.com/shitagaki-lab/see-through',
      upstreamRevision: 'fc4440db7c076518e313f378e28b1504e9886a95',
      modelRevisions: ['96f9311ff449dc86cfaba101ce4dfb4fd4958b80', 'e53b344b5aa5beec7c141bd5601decaaff0898c9'],
      backend: 'fixture',
      quantization: 'nf4',
      resolution: 1280,
      depthResolution: 768,
      steps: 30,
      seed: 42,
      sourceSha256: source.sha256,
      tag: 'face',
      displayName: 'Face',
      order: 0,
    },
  };
}

async function stateWithLayer(source: SourceAsset): Promise<EditorState> {
  let s = initialEditorState();
  s = editorReducer(s, { type: 'SOURCE_LOADED', source });
  const layer = makeSemanticLayer(source);
  layer.assetRefs = await computeLayerAssetRefs(layer, {
    sourceRgba: source.rgba,
    sourceSha256: source.sha256,
    width: source.width,
    height: source.height,
  });
  const scene: LayerScene = {
    version: 1,
    groups: [{ id: 'seethrough-root', name: 'See-through Reconstruction', visible: true, locked: false, opacity: 1 }],
    layers: [s.scene.layers[0], layer],
  };
  s = editorReducer(s, { type: 'SET_SCENE', scene, selectedLayerId: layer.id, selectedIds: [layer.id], tag: 'Import See-through' });
  // Clear import history so layer edit history starts from committed baseline.
  return { ...s, history: { past: [], future: [], lastTag: null, lastTime: 0 } };
}

function collectPatches(
  before: Uint8Array,
  after: Uint8Array,
  width: number,
  height: number,
  rect: { x: number; y: number; w: number; h: number },
): EditPatch[] {
  const patches: EditPatch[] = [];
  if (width > 128 || height > 128) {
    const keys = tilesForRect(rect);
    const keySet = new Set(keys.map((k) => `${k.tx},${k.ty}`));
    const beforeTiles = captureTiles(before, width, height, keySet);
    const afterTiles = captureTiles(after, width, height, keySet);
    for (const [key, beforeTile] of beforeTiles) {
      const afterTile = afterTiles.get(key)!;
      let changed = false;
      for (let i = 0; i < beforeTile.length; i++) if (beforeTile[i] !== afterTile[i]) changed = true;
      if (!changed) continue;
      const [tx, ty] = key.split(',').map(Number);
      patches.push({
        x: tx * 64,
        y: ty * 64,
        w: Math.min(64, width - tx * 64),
        h: Math.min(64, height - ty * 64),
        before: beforeTile,
        after: afterTile,
      });
    }
    return patches;
  }
  let x0 = width,
    y0 = height,
    x1 = -1,
    y1 = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (before[i] !== after[i]) {
        x0 = Math.min(x0, x);
        y0 = Math.min(y0, y);
        x1 = Math.max(x1, x);
        y1 = Math.max(y1, y);
      }
    }
  }
  if (x1 < x0) return [];
  const w = x1 - x0 + 1;
  const h = y1 - y0 + 1;
  const beforeRect = new Uint8Array(w * h);
  const afterRect = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      beforeRect[y * w + x] = before[(y + y0) * width + x + x0];
      afterRect[y * w + x] = after[(y + y0) * width + x + x0];
    }
  }
  patches.push({ x: x0, y: y0, w, h, before: beforeRect, after: afterRect });
  return patches;
}

describe('v0.6.1 per-layer coordinate mapping', () => {
  it('inverts translate, rotate and scale transforms through local → world → local', () => {
    const layer = makeSemanticLayer({
      width: 100,
      height: 80,
      rgba: new Uint8Array(0),
    } as unknown as SourceAsset);
    layer.transform = { x: 14, y: -9, rotation: 37, scale: 1.75, depthOffset: 0.4 };
    for (const p of [
      { x: 10, y: 12 },
      { x: 50, y: 40 },
      { x: 99, y: 79 },
    ]) {
      const world = layerLocalToWorld(layer, 100, 80, p)!;
      const back = worldToLayerLocal(layer, 100, 80, world)!;
      expect(back.x).toBeCloseTo(p.x, 9);
      expect(back.y).toBeCloseTo(p.y, 9);
    }
  });

  it('handles zoomed/panned editor viewport coordinates before inverting the layer transform', () => {
    const layer = makeSemanticLayer({ width: 64, height: 48, rgba: new Uint8Array(0) } as unknown as SourceAsset);
    layer.transform = { x: -12, y: 22, rotation: -25, scale: 0.8, depthOffset: 0 };
    const view = computeImageView(800, 600, 64, 48, 2.5, 35, -20);
    // Choose a viewport point corresponding to a known local pixel.
    const local = { x: 31.25, y: 17.5 };
    const world = layerLocalToWorld(layer, 64, 48, local)!;
    const viewport = { x: view.offsetX + world.x * view.scale, y: view.offsetY + world.y * view.scale };
    const backView = pointerToImage(viewport.x, viewport.y, 800, 600, 64, 48, 2.5, 35, -20);
    const backLocal = worldToLayerLocal(layer, 64, 48, backView)!;
    expect(backLocal.x).toBeCloseTo(local.x, 9);
    expect(backLocal.y).toBeCloseTo(local.y, 9);
  });

  it('rejects non-invertible or non-finite transforms instead of painting a screen-space rectangle', () => {
    const layer = makeSemanticLayer({ width: 16, height: 16, rgba: new Uint8Array(0) } as unknown as SourceAsset);
    for (const transform of [
      { x: 0, y: 0, rotation: 0, scale: 0, depthOffset: 0 },
      { x: 0, y: 0, rotation: 0, scale: 1e-9, depthOffset: 0 },
      { x: Number.NaN, y: 0, rotation: 0, scale: 1, depthOffset: 0 },
      { x: 0, y: 0, rotation: Infinity, scale: 1, depthOffset: 0 },
    ]) {
      layer.transform = transform;
      expect(worldToLayerLocal(layer, 16, 16, { x: 8, y: 8 })).toBeNull();
    }
  });

  it('paints only the selected layer-local pixels when another part overlaps in screen space', async () => {
    const source = await makeSource(16, 16);
    let s = await stateWithLayer(source);
    const layer = s.scene.layers.find((l) => l.id === 'seethrough-face')!;
    const maskBefore = new Uint8Array(s.maskEdited!);
    // Compute world point for local pixel (3,3), with a transform.
    layer.transform = { x: 4, y: 2, rotation: 20, scale: 1.5, depthOffset: 0 };
    s = editorReducer(s, {
      type: 'SET_SCENE',
      scene: { ...s.scene, layers: [s.scene.layers[0], layer] },
      selectedLayerId: layer.id,
      tag: 'Set transform',
    });
    const working = layerAlphaBaseMask(layer, 16, 16);
    const world = layerLocalToWorld(layer, 16, 16, { x: 3, y: 3 })!;
    const local = worldToLayerLocal(layer, 16, 16, world)!;
    const rect = strokeMask(
      working,
      16,
      16,
      { x: local.x, y: local.y },
      { x: local.x + 0.5, y: local.y },
      {
        mode: 'erase',
        size: 3,
        hardness: 1,
        opacity: 1,
        flow: 1,
      },
    )!;
    expect(working[3 * 16 + 3]).toBeLessThan(255);
    expect(working[10 * 16 + 10]).toBe(255);
    const patches = collectPatches(layer.mask!, working, 16, 16, rect);
    const cmd = await buildLayerPatchCommand({
      layer,
      buffers: { sourceRgba: source.rgba, sourceSha256: source.sha256, width: 16, height: 16 },
      target: 'alpha',
      label: 'Layer alpha erase stroke · Face',
      patches,
      afterBuffer: working,
    });
    const next = editorReducer(s, { type: 'APPLY_EDIT', command: cmd });
    const edited = next.scene.layers.find((l) => l.id === layer.id)!;
    expect(edited.mask![3 * 16 + 3]).toBe(working[3 * 16 + 3]);
    expect(edited.mask![10 * 16 + 10]).toBe(255);
    // Global mask and source pixels are untouched.
    expect(next.maskEdited).toEqual(maskBefore);
    expect(next.scene.layers[0].mask).toBeNull();
    expect(next.scene.layers[1].derivedRgba).toEqual(layer.derivedRgba);
    expect(next.scene.layers[1].provenance).toBe('ai-inferred');
  });
});

describe('v0.6.1 per-layer alpha editing and unified history', () => {
  it('paints/erases layer alpha with bounded tile patches, preserves raw imported mask, and undoes/redoes exactly', async () => {
    const w = 256,
      h = 64;
    const source = await makeSource(w, h);
    let s = await stateWithLayer(source);
    const layer = s.scene.layers.find((l) => l.id === 'seethrough-face')!;
    const originalMask = new Uint8Array(layer.mask!);
    const globalMask = new Uint8Array(s.maskEdited!);
    const working = layerAlphaBaseMask(layer, w, h);
    const rect = strokeMask(
      working,
      w,
      h,
      { x: 12, y: 20 },
      { x: 40, y: 22 },
      {
        mode: 'erase',
        size: 12,
        hardness: 0.5,
        opacity: 0.9,
        flow: 0.8,
      },
    )!;
    const patches = collectPatches(layer.mask!, working, w, h, rect);
    const command = await buildLayerPatchCommand({
      layer,
      buffers: { sourceRgba: source.rgba, sourceSha256: source.sha256, width: w, height: h },
      target: 'alpha',
      label: 'Layer alpha erase stroke · Face',
      patches,
      afterBuffer: working,
    });
    expect(command.kind).toBe('layer-patch');
    expect(command.layerId).toBe(layer.id);
    expect(command.assetId).toBe(`layer:${layer.id}:alpha:edited`);
    expect(command.patches.every((p) => p.w <= 64 && p.h <= 64)).toBe(true);
    expect(command.beforeRefs?.originalMask?.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(command.afterRefs?.editedAlpha?.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(editCommandBytes(command)).toBeLessThan(w * h * 2);
    expect(command.patches.length).toBeLessThan(3);

    const pasted = editorReducer(s, { type: 'APPLY_EDIT', command, now: 100 });
    const edited = pasted.scene.layers.find((l) => l.id === layer.id)!;
    expect(edited.mask).toEqual(working);
    expect(edited.rawMask).toEqual(originalMask);
    expect(edited.provenance).toBe('ai-inferred');
    expect(edited.assetRefs?.alphaEdited).toBe(true);
    expect(edited.assetRefs?.editedAlpha?.sha256).toBe(command.afterRefs?.editedAlpha?.sha256);
    expect(edited.assetRefs?.alphaRevision).toBe(1);
    expect(edited.assetRefs?.originalMask?.sha256).toBe(command.beforeRefs?.originalMask?.sha256);
    expect(pasted.maskEdited).toEqual(globalMask);
    expect(pasted.history.past).toHaveLength(1);
    expect(pasted.history.past[0].edit?.label).toBe('Layer alpha erase stroke · Face');
    expect(layerEffectiveAlpha(edited, source.rgba, w, h)[20 * w + 20]).toBeLessThan(
      layerOriginalAlpha(layer, source.rgba, w, h)[20 * w + 20],
    );

    const undone = editorReducer(pasted, { type: 'UNDO' });
    const back = undone.scene.layers.find((l) => l.id === layer.id)!;
    expect(back.mask).toEqual(originalMask);
    expect(back.rawMask).toBeUndefined();
    expect(back.assetRefs?.alphaEdited).toBe(false);
    expect(back.assetRefs?.editedAlpha ?? null).toBeNull();
    expect(back.editRevision).toBe(0);
    expect(undone.maskEdited).toEqual(globalMask);
    expect(undone.history.future[0]?.bytes ?? 0).toBeGreaterThan(0);

    const redone = editorReducer(undone, { type: 'REDO' });
    const again = redone.scene.layers.find((l) => l.id === layer.id)!;
    expect(again.mask).toEqual(working);
    expect(again.rawMask).toEqual(originalMask);
    expect(again.assetRefs?.editedAlpha?.sha256).toBe(command.afterRefs?.editedAlpha?.sha256);
    expect(redone.history.past[redone.history.past.length - 1]?.bytes ?? 0).toBeGreaterThan(0);
    // Deterministic reducer: undo/redo cycle returns identical rendered composite.
    const comp = (st: EditorState) =>
      composeScene({
        scene: st.scene,
        sourceRgba: source.rgba,
        width: w,
        height: h,
        rawDepth: null,
        workingDepth: null,
        revisionKey: 'x',
      }).rgba;
    expect(comp(redone)).toEqual(comp(pasted));
  });

  it('supports layer alpha filters, import/restore buffer operations, and cancel-without-partial-change semantics', async () => {
    const source = await makeSource(16, 16);
    let s = await stateWithLayer(source);
    const layer = s.scene.layers.find((l) => l.id === 'seethrough-face')!;
    const original = new Uint8Array(layer.mask!);
    const base = layerAlphaBaseMask(layer, 16, 16);
    const inverted = base.map((v) => 255 - v);
    const cmd = await buildLayerBufferCommand({
      layer,
      buffers: { sourceRgba: source.rgba, sourceSha256: source.sha256, width: 16, height: 16 },
      target: 'alpha',
      label: 'Invert layer alpha',
      afterBuffer: inverted,
    });
    expect(cmd.kind).toBe('layer-buffer');
    expect(cmd.before).toEqual(base);
    const edited = editorReducer(s, { type: 'APPLY_EDIT', command: cmd });
    expect(edited.scene.layers[1].rawMask).toEqual(original);
    expect(edited.scene.layers[1].mask).toEqual(inverted);
    // Restore original alpha: afterEdited false, rawMask ref removed, exact original restored.
    const restore = await buildLayerBufferCommand({
      layer: edited.scene.layers[1],
      buffers: { sourceRgba: source.rgba, sourceSha256: source.sha256, width: 16, height: 16 },
      target: 'alpha',
      label: 'Restore original layer alpha',
      afterBuffer: original,
      restore: true,
    });
    const restored = editorReducer(edited, { type: 'APPLY_EDIT', command: restore });
    const rl = restored.scene.layers[1];
    expect(rl.mask).toEqual(original);
    expect(rl.rawMask).toBeUndefined();
    expect(rl.assetRefs?.alphaEdited).toBe(false);
    expect(rl.assetRefs?.editedAlpha ?? null).toBeNull();
    // Undo restore -> edited state; redo restore -> original state.
    const undoRestore = editorReducer(restored, { type: 'UNDO' });
    expect(undoRestore.scene.layers[1].mask).toEqual(inverted);
    expect(undoRestore.scene.layers[1].rawMask).toEqual(original);
    const redoRestore = editorReducer(undoRestore, { type: 'REDO' });
    expect(redoRestore.scene.layers[1].mask).toEqual(original);
    expect(redoRestore.scene.layers[1].rawMask).toBeUndefined();
    // Invalid layer target (source) rejected without any partial mutation.
    const bad = await buildLayerBufferCommand({
      layer: restored.scene.layers[1],
      buffers: { sourceRgba: source.rgba, sourceSha256: source.sha256, width: 16, height: 16 },
      target: 'alpha',
      label: 'bad',
      afterBuffer: inverted,
    });
    const forged = { ...bad, layerId: 'source' };
    expect(applyLayerEditToScene(restored.scene, forged, 'after')).toBeNull();
  });

  it('keeps history payload bounded for many strokes and trims older entries by byte budget', async () => {
    const source = await makeSource(256, 64);
    let s = await stateWithLayer(source);
    const layer = s.scene.layers.find((l) => l.id === 'seethrough-face')!;
    for (let k = 0; k < 4; k++) {
      const cur = s.scene.layers.find((l) => l.id === layer.id)!;
      const base = layerAlphaBaseMask(cur, 256, 64);
      const working = new Uint8Array(base);
      const rect = strokeMask(
        working,
        256,
        64,
        { x: 8 + k * 10, y: 20 },
        { x: 12 + k * 10, y: 22 },
        {
          mode: 'paint',
          size: 6,
          hardness: 0.7,
          opacity: 1,
          flow: 1,
        },
      )!;
      const patches = collectPatches(base, working, 256, 64, rect);
      const cmd = await buildLayerPatchCommand({
        layer: cur,
        buffers: { sourceRgba: source.rgba, sourceSha256: source.sha256, width: 256, height: 64 },
        target: 'alpha',
        label: `Layer alpha paint stroke ${k}`,
        patches,
        afterBuffer: working,
      });
      s = editorReducer(s, { type: 'APPLY_EDIT', command: cmd, now: 1000 + k });
    }
    expect(s.history.past).toHaveLength(4);
    const total = s.history.past.reduce((n, e) => n + (e.bytes ?? 0), 0);
    expect(total).toBeLessThan(256 * 64 * 2);
    expect(s.scene.layers[1].assetRefs?.alphaRevision).toBe(4);
  });
});

describe('v0.6.1 per-layer depth editing', () => {
  it('paints local depth independently of raw depth, scene z-offset and global depth', async () => {
    const source = await makeSource(16, 16);
    let s = await stateWithLayer(source);
    const layer = s.scene.layers.find((l) => l.id === 'seethrough-face')!;
    layer.transform = { ...layer.transform, depthOffset: 0.35 };
    s = editorReducer(s, {
      type: 'SET_SCENE',
      scene: { ...s.scene, layers: [s.scene.layers[0], layer] },
      selectedLayerId: layer.id,
      tag: 'Set offset',
    });
    const before = s.scene.layers[1];
    const rawDepth = new Uint8Array(before.layerDepth!);
    const working = layerDepthBase(before, 16, 16);
    working[5 * 16 + 5] = 245;
    const patches = collectPatches(rawDepth, working, 16, 16, { x: 5, y: 5, w: 1, h: 1 });
    const cmd = await buildLayerPatchCommand({
      layer: before,
      buffers: { sourceRgba: source.rgba, sourceSha256: source.sha256, width: 16, height: 16 },
      target: 'depth',
      label: 'Layer local depth set stroke · Face',
      patches,
      afterBuffer: working,
    });
    expect(cmd.beforeRefs?.rawDepth?.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(cmd.afterRefs?.editedDepth?.sha256).toMatch(/^[0-9a-f]{64}$/);
    const editedState = editorReducer(s, { type: 'APPLY_EDIT', command: cmd });
    const edited = editedState.scene.layers[1];
    expect(edited.rawLayerDepth).toEqual(rawDepth);
    expect(edited.layerDepth).toEqual(working);
    expect(edited.layerDepth![5 * 16 + 5]).toBeGreaterThan(rawDepth[5 * 16 + 5]);
    expect(edited.transform.depthOffset).toBe(0.35);
    expect(editedState.depthRaw).toBeNull();
    expect(editedState.workingDepth).toBeNull();
    expect(edited.assetRefs?.depthEdited).toBe(true);
    expect(edited.assetRefs?.rawDepth?.sha256).toBe(cmd.beforeRefs?.rawDepth?.sha256);
    expect(edited.assetRefs?.editedDepth?.sha256).toBe(cmd.afterRefs?.editedDepth?.sha256);

    const undone = editorReducer(editedState, { type: 'UNDO' });
    expect(undone.scene.layers[1].layerDepth).toEqual(rawDepth);
    expect(undone.scene.layers[1].rawLayerDepth).toBeUndefined();
    const redone = editorReducer(undone, { type: 'REDO' });
    expect(redone.scene.layers[1].layerDepth).toEqual(working);
    expect(redone.scene.layers[1].rawLayerDepth).toEqual(rawDepth);
  });

  it('starts a layer with no imported local depth at neutral 128 and restores to fallback scene depth', async () => {
    const source = await makeSource(8, 8);
    let s = await stateWithLayer(source);
    const orig = s.scene.layers[1];
    const noDepth = { ...orig, layerDepth: null } as SceneLayer;
    const scene: LayerScene = { ...s.scene, layers: [s.scene.layers[0], noDepth] };
    s = editorReducer(s, { type: 'SET_SCENE', scene, selectedLayerId: noDepth.id, tag: 'no depth' });
    const base = layerDepthBase(noDepth, 8, 8);
    expect(Array.from(base)).toEqual(new Array(64).fill(128));
    const edited = layerStateAfterBuffer(
      noDepth,
      'depth',
      base.map((v) => (v > 128 ? v : 200)),
    );
    expect(edited.rawLayerDepth).toBeNull();
    expect(edited.layerDepth![0]).toBe(200);
    const restored = layerStateAfterBuffer(edited, 'depth', base, { restore: true });
    expect(restored.layerDepth ?? null).toBeNull();
    expect(restored.rawLayerDepth).toBeUndefined();
  });
});

describe('v0.6.1 groups, nested locks, save/reopen hashes and schema compatibility', () => {
  it('respects nested group locks and group opacity while keeping per-layer buffers editable only when unlocked', async () => {
    const source = await makeSource(8, 8);
    let s = await stateWithLayer(source);
    const layer = s.scene.layers[1];
    const scene: LayerScene = {
      version: 1,
      groups: [
        { id: 'outer', name: 'Outer', visible: true, locked: false, opacity: 0.5, order: 0 },
        { id: 'seethrough-root', name: 'Inner', visible: true, locked: false, opacity: 0.8, parentId: 'outer' },
      ],
      layers: [s.scene.layers[0], { ...layer, groupId: 'seethrough-root' }],
    };
    expect(layerEffectivelyLocked(scene, scene.layers[1])).toBe(false);
    scene.groups![0].locked = true;
    expect(layerEffectivelyLocked(scene, scene.layers[1])).toBe(true);
    const comp = composeScene({
      scene: { ...scene, groups: scene.groups!.map((g) => ({ ...g, locked: false })) },
      sourceRgba: source.rgba,
      width: 8,
      height: 8,
      rawDepth: null,
      workingDepth: null,
      revisionKey: 'g',
    });
    // Group opacity 0.5 * 0.8 affects a layer pixel over a transparent source pixel.
    const center = (3 * 8 + 4) * 4;
    expect(comp.rgba[center + 3]).toBeGreaterThan(0);
    expect(comp.rgba[center + 3]).toBeLessThan(140);
  });

  it('persists raw originals, edits, asset refs and verifies hashes after reopen (schema stays 4)', async () => {
    const source = await makeSource(16, 16);
    let s = await stateWithLayer(source);
    const layer = s.scene.layers[1];
    const rawMask = new Uint8Array(layer.mask!);
    const rawDepth = new Uint8Array(layer.layerDepth!);
    const alphaWorking = layerAlphaBaseMask(layer, 16, 16);
    alphaWorking[4 * 16 + 4] = 40;
    const alphaCmd = await buildLayerPatchCommand({
      layer,
      buffers: { sourceRgba: source.rgba, sourceSha256: source.sha256, width: 16, height: 16 },
      target: 'alpha',
      label: 'Layer alpha paint',
      patches: collectPatches(rawMask, alphaWorking, 16, 16, { x: 0, y: 0, w: 16, h: 16 }),
      afterBuffer: alphaWorking,
    });
    s = editorReducer(s, { type: 'APPLY_EDIT', command: alphaCmd, now: 1 });
    const depthWorking = layerDepthBase(s.scene.layers[1], 16, 16);
    depthWorking[4 * 16 + 4] = 245;
    const depthCmd = await buildLayerPatchCommand({
      layer: s.scene.layers[1],
      buffers: { sourceRgba: source.rgba, sourceSha256: source.sha256, width: 16, height: 16 },
      target: 'depth',
      label: 'Layer local depth set',
      patches: [{ x: 4, y: 4, w: 1, h: 1, before: new Uint8Array([rawDepth[4 * 16 + 4]]), after: new Uint8Array([245]) }],
      afterBuffer: depthWorking,
    });
    s = editorReducer(s, { type: 'APPLY_EDIT', command: depthCmd, now: 2 });
    const text = await serializeProject({
      name: s.name,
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
      editorMode: 'layer',
      selectedLayerId: s.selectedLayerId,
      selectedNodeIds: s.selectedNodeIds,
      theme: s.theme,
    });
    const raw = JSON.parse(text);
    expect(raw.schemaVersion).toBe(4);
    expect(raw.editing.editorMode).toBe('layer');
    const savedLayer = raw.editing.scene.layers[1];
    expect(savedLayer.rawMaskBase64).toBeTruthy();
    expect(savedLayer.rawLayerDepthBase64).toBeTruthy();
    expect(savedLayer.assetRefs.alphaEdited).toBe(true);
    expect(savedLayer.assetRefs.depthEdited).toBe(true);
    expect(savedLayer.assetRefs.editedAlpha.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(savedLayer.assetRefs.editedDepth.sha256).toMatch(/^[0-9a-f]{64}$/);
    const parsed = await parseProject(text);
    const restored = parsed.manifest.editing.scene.layers[1];
    expect(parsed.manifest.editing.scene.layers[0].mask).toBeNull();
    expect(restored.mask).toEqual(alphaWorking);
    expect(restored.rawMask).toEqual(rawMask);
    expect(restored.layerDepth).toEqual(depthWorking);
    expect(restored.rawLayerDepth).toEqual(rawDepth);
    expect(restored.assetRefs).toEqual(savedLayer.assetRefs);
    expect(restored.provenance).toBe('ai-inferred');
    expect(parsed.manifest.source.sha256).toBe(source.sha256);
    expect(parsed.manifest.editing.editorMode).toBe('layer');

    // Reopen into reducer and verify mode/selection/undo-able baseline.
    let reopened = editorReducer(initialEditorState(), {
      type: 'PROJECT_LOADED',
      source,
      depthRaw: null,
      rendererMode: 'tiefling',
      exactFront: false,
      parallax: s.parallax,
      orbit: s.orbit,
      exportPrefs: s.exportPrefs,
      editing: {
        mask: parsed.manifest.editing.mask,
        workingDepth: parsed.manifest.editing.workingDepth,
        scene: parsed.manifest.editing.scene,
        editorMode: parsed.manifest.editing.editorMode,
        selectedLayerId: parsed.manifest.editing.selectedLayerId,
        selectedNodeIds: parsed.manifest.editing.selectedNodeIds,
      },
      theme: s.theme,
      name: parsed.manifest.name,
      savedAt: parsed.manifest.savedAt,
    });
    expect(reopened.editorMode).toBe('layer');
    expect(reopened.selectedLayerId).toBe(layer.id);
    expect(reopened.scene.layers[1].mask).toEqual(alphaWorking);
    expect(reopened.scene.layers[1].layerDepth).toEqual(depthWorking);

    // Tampering with an edited layer mask is rejected by hash validation.
    const tampered = JSON.parse(text);
    const bytes = Buffer.from(tampered.editing.scene.layers[1].maskBase64, 'base64');
    bytes[4 * 16 + 4] ^= 0xff;
    tampered.editing.scene.layers[1].maskBase64 = bytes.toString('base64');
    await expect(parseProject(JSON.stringify(tampered))).rejects.toBeInstanceOf(ProjectFormatError);
  });

  it('verifies manual source-cutout matte hashes on load and rejects tampered edited alpha', async () => {
    const source = await makeSource(8, 8);
    let s = initialEditorState();
    s = editorReducer(s, { type: 'SOURCE_LOADED', source });
    const mask = new Uint8Array(64).fill(255);
    mask[0] = 0;
    const built = sceneFromMask({ scene: s.scene, mask, width: 8, height: 8, name: 'Manual cutout' });
    s = editorReducer(s, { type: 'SET_SCENE', scene: built.scene, selectedLayerId: built.selectedId, tag: 'cutout' });
    const cutout = s.scene.layers.find((l) => l.id === built.selectedId)!;
    const working = layerAlphaBaseMask(cutout, 8, 8);
    working[1] = 10;
    const command = await buildLayerPatchCommand({
      layer: cutout,
      buffers: { sourceRgba: source.rgba, sourceSha256: source.sha256, width: 8, height: 8 },
      target: 'alpha',
      label: 'manual alpha edit',
      patches: [{ x: 1, y: 0, w: 1, h: 1, before: new Uint8Array([255]), after: new Uint8Array([10]) }],
      afterBuffer: working,
    });
    expect(command.afterRefs?.originalAlpha?.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(command.afterRefs?.editedAlpha?.sha256).toMatch(/^[0-9a-f]{64}$/);
    s = editorReducer(s, { type: 'APPLY_EDIT', command });
    const text = await serializeProject({
      name: s.name,
      source: s.source!,
      depthRaw: null,
      rendererMode: 'tiefling',
      exactFront: false,
      parallax: s.parallax,
      orbit: s.orbit,
      exportPrefs: s.exportPrefs,
      maskEdited: s.maskEdited,
      workingDepth: null,
      scene: s.scene,
      editorMode: 'layer',
      selectedLayerId: built.selectedId,
      theme: s.theme,
    });
    const parsed = await parseProject(text);
    expect(parsed.manifest.editing.scene.layers.find((l) => l.id === built.selectedId)!.mask).toEqual(working);
    const tampered = JSON.parse(text);
    const editedLayer = tampered.editing.scene.layers.find((l: { id: string }) => l.id === built.selectedId);
    const bytes = Buffer.from(editedLayer.maskBase64, 'base64');
    bytes[1] = 200;
    editedLayer.maskBase64 = bytes.toString('base64');
    await expect(parseProject(JSON.stringify(tampered))).rejects.toBeInstanceOf(ProjectFormatError);
  });

  it('loads older v0.6 projects without layer asset refs and computed asset hashes deterministically', async () => {
    const source = await makeSource(8, 8);
    let s = await stateWithLayer(source);
    const layer = s.scene.layers[1];
    delete layer.assetRefs;
    s = editorReducer(s, {
      type: 'SET_SCENE',
      scene: { ...s.scene, layers: [s.scene.layers[0], layer] },
      selectedLayerId: layer.id,
      tag: 'legacy scene',
    });
    const text = await serializeProject({
      name: s.name,
      source: s.source!,
      depthRaw: null,
      rendererMode: 'tiefling',
      exactFront: false,
      parallax: s.parallax,
      orbit: s.orbit,
      exportPrefs: s.exportPrefs,
      maskEdited: s.maskEdited,
      workingDepth: null,
      scene: s.scene,
      editorMode: 'layers',
      selectedLayerId: layer.id,
      theme: s.theme,
    });
    const parsed = await parseProject(text);
    const restored = parsed.manifest.editing.scene.layers[1];
    expect(restored.assetRefs).toBeUndefined();
    expect(restored.mask).toEqual(layer.mask);
    expect(restored.layerDepth).toEqual(layer.layerDepth);
    const refs1 = await computeLayerAssetRefs(restored, { sourceRgba: source.rgba, sourceSha256: source.sha256, width: 8, height: 8 });
    const refs2 = await computeLayerAssetRefs(cloneScene(parsed.manifest.editing.scene).layers[1], {
      sourceRgba: source.rgba,
      sourceSha256: source.sha256,
      width: 8,
      height: 8,
    });
    expect(refs1).toEqual(refs2);
    expect(refs1.originalAlpha?.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(refs1.rawDepth?.sha256).toMatch(/^[0-9a-f]{64}$/);
  });
});
