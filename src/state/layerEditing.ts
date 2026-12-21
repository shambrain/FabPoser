// v0.6.1 per-layer reconstruction editing primitives.
//
// Coordinate convention
// ---------------------
// Layer-local pixels: full-canvas arrays (width x height, source dimensions, origin top-left)
// stored in SceneLayer.mask (alpha matte), derivedRgba (raw RGBA image) and layerDepth
// (normalized 0..255 local depth, bright = near). Local coordinates are PRE-transform.
//
// Source/world pixels: the same width x height coordinate space in which the immutable
// source image and the scene compositor operate.
//
// Layer transform: p_world = R(rotation) * (p_local - center) * scale + center + (x, y),
// where center = (width / 2, height / 2). depthOffset only shifts final scene depth and
// never changes pixel coordinates or the layer's local depth surface.
//
// Rendered viewport pixels: computeImageView maps source/world coordinates to CSS pixels
// for zoom/pan. EditorCanvas inverts that first, then inverts the selected layer transform
// to obtain local painting coordinates. No screen-space bounding box is used for painting.
import { sha256Hex } from '../lib/sha256';
import {
  cloneScene,
  type EditCommand,
  type EditPatch,
  type LayerAssetRef,
  type LayerAssetRefs,
  type LayerEditTarget,
  type LayerScene,
  type SceneLayer,
} from './editing';

export const LAYER_NEUTRAL_DEPTH = 128;
const MIN_INVERTIBLE_SCALE = 1e-4;

export function layerHasOwnedFlag(layer: SceneLayer, key: 'rawMask' | 'rawLayerDepth'): boolean {
  return Object.prototype.hasOwnProperty.call(layer, key);
}

/** True when the layer transform can be inverted safely for pointer mapping. */
export function isLayerTransformInvertible(layer: Pick<SceneLayer, 'transform'>): boolean {
  const t = layer.transform;
  if (!t) return false;
  const nums = [t.x, t.y, t.rotation, t.scale, t.depthOffset];
  if (nums.some((v) => typeof v !== 'number' || !Number.isFinite(v))) return false;
  return Math.abs(t.scale) >= MIN_INVERTIBLE_SCALE;
}

/** Map a layer-local pixel position to source/world coordinates. */
export function layerLocalToWorld(
  layer: Pick<SceneLayer, 'transform'>,
  width: number,
  height: number,
  point: { x: number; y: number },
): { x: number; y: number } | null {
  if (!isLayerTransformInvertible(layer) || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return null;
  const t = layer.transform;
  const theta = (t.rotation * Math.PI) / 180;
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  const cx = width / 2;
  const cy = height / 2;
  const dx = (point.x - cx) * t.scale;
  const dy = (point.y - cy) * t.scale;
  return {
    x: cx + dx * cos - dy * sin + t.x,
    y: cy + dx * sin + dy * cos + t.y,
  };
}

/** Invert the selected layer transform from source/world coordinates into layer-local pixels. */
export function worldToLayerLocal(
  layer: Pick<SceneLayer, 'transform'>,
  width: number,
  height: number,
  world: { x: number; y: number },
): { x: number; y: number } | null {
  if (!isLayerTransformInvertible(layer) || !Number.isFinite(world.x) || !Number.isFinite(world.y)) return null;
  if (!(width > 0) || !(height > 0)) return null;
  const t = layer.transform;
  const theta = (t.rotation * Math.PI) / 180;
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  const cx = width / 2;
  const cy = height / 2;
  const dx = world.x - cx - t.x;
  const dy = world.y - cy - t.y;
  const det = t.scale;
  const rx = (dx * cos + dy * sin) / det;
  const ry = (-dx * sin + dy * cos) / det;
  const x = cx + rx;
  const y = cy + ry;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return { x, y };
}

/** True when a local point lies inside the layer's pixel grid. */
export function layerLocalInside(point: { x: number; y: number } | null, width: number, height: number): point is { x: number; y: number } {
  return Boolean(point && point.x >= 0 && point.y >= 0 && point.x < width && point.y < height);
}

/** Walk ancestor groups. Returns true if any group is locked/missing semantics apply. */
export function layerInLockedGroup(scene: LayerScene, layer: Pick<SceneLayer, 'groupId'>): boolean {
  let cur = layer.groupId ?? null;
  const seen = new Set<string>();
  const groups = scene.groups ?? [];
  while (cur && !seen.has(cur)) {
    seen.add(cur);
    const g = groups.find((x) => x.id === cur);
    if (!g) return false;
    if (g.locked) return true;
    cur = g.parentId ?? null;
  }
  return false;
}

export function layerEffectivelyLocked(scene: LayerScene, layer: SceneLayer): boolean {
  return layer.kind === 'source' || layer.id === 'source' || layer.locked || layerInLockedGroup(scene, layer);
}

export function layerEffectivelyVisible(scene: LayerScene, layer: SceneLayer): boolean {
  if (layer.visible === false) return false;
  let cur = layer.groupId ?? null;
  const seen = new Set<string>();
  const groups = scene.groups ?? [];
  while (cur && !seen.has(cur)) {
    seen.add(cur);
    const g = groups.find((x) => x.id === cur);
    if (!g) break;
    if (!g.visible) return false;
    cur = g.parentId ?? null;
  }
  return true;
}

/** Raw pixel alpha of the layer image: derived RGBA alpha when present, else source alpha. */
export function layerPixelAlpha(layer: SceneLayer, sourceRgba: Uint8Array, width: number, height: number): Uint8Array {
  const n = width * height;
  const out = new Uint8Array(n);
  const pixels = layer.kind === 'source' || layer.id === 'source' ? null : (layer.derivedRgba ?? null);
  if (pixels && pixels.length === n * 4) {
    for (let i = 0; i < n; i++) out[i] = pixels[i * 4 + 3];
  } else if (sourceRgba.length === n * 4) {
    for (let i = 0; i < n; i++) out[i] = sourceRgba[i * 4 + 3];
  } else {
    out.fill(255);
  }
  return out;
}

function combineAlpha(base: Uint8Array, mask: Uint8Array | null | undefined, width: number, height: number): Uint8Array {
  const n = width * height;
  const out = new Uint8Array(n);
  if (!mask) {
    out.set(base);
    return out;
  }
  for (let i = 0; i < n; i++) out[i] = Math.round((base[i] * mask[i]) / 255);
  return out;
}

/** Current effective per-layer alpha (0..255) used by the compositor and previews. */
export function layerEffectiveAlpha(layer: SceneLayer, sourceRgba: Uint8Array, width: number, height: number): Uint8Array {
  return combineAlpha(layerPixelAlpha(layer, sourceRgba, width, height), layer.mask, width, height);
}

/** Immutable original effective alpha (before user alpha edits). */
export function layerOriginalAlpha(layer: SceneLayer, sourceRgba: Uint8Array, width: number, height: number): Uint8Array {
  const originalMask = layerHasOwnedFlag(layer, 'rawMask') ? layer.rawMask : layer.mask;
  return combineAlpha(layerPixelAlpha(layer, sourceRgba, width, height), originalMask, width, height);
}

/** Mask bytes currently editable for the layer; layers without a mask start from a full matte. */
export function layerAlphaBaseMask(layer: SceneLayer, width: number, height: number): Uint8Array {
  if (layer.mask) return new Uint8Array(layer.mask);
  const out = new Uint8Array(width * height);
  out.fill(255);
  return out;
}

/** Original immutable imported mask bytes, or null when the layer had no separate mask. */
export function layerOriginalMask(layer: SceneLayer): Uint8Array | null {
  if (layerHasOwnedFlag(layer, 'rawMask')) return layer.rawMask ? new Uint8Array(layer.rawMask) : null;
  return layer.mask ? new Uint8Array(layer.mask) : null;
}

/** Local raw depth map (before user depth edits), or null when no imported local depth exists. */
export function layerOriginalDepth(layer: SceneLayer): Uint8Array | null {
  if (layerHasOwnedFlag(layer, 'rawLayerDepth')) return layer.rawLayerDepth ? new Uint8Array(layer.rawLayerDepth) : null;
  return layer.layerDepth ? new Uint8Array(layer.layerDepth) : null;
}

/** Layer-local depth buffer editable by depth tools; neutral 128 when no raw map exists. */
export function layerDepthBase(layer: SceneLayer, width: number, height: number): Uint8Array {
  if (layer.layerDepth) return new Uint8Array(layer.layerDepth);
  const out = new Uint8Array(width * height);
  out.fill(LAYER_NEUTRAL_DEPTH);
  return out;
}

export function layerAssetId(layerId: string, slot: string): string {
  return `layer:${layerId}:${slot}`;
}

export interface LayerBuffers {
  sourceRgba: Uint8Array;
  sourceSha256?: string;
  width: number;
  height: number;
}

async function hashRef(layerId: string, slot: string, bytes: Uint8Array | null | undefined): Promise<LayerAssetRef | null> {
  if (!bytes) return null;
  return { id: layerAssetId(layerId, slot), sha256: await sha256Hex(bytes) };
}

/**
 * Compute complete per-layer asset ownership refs from a layer state. Original refs
 * are derived from immutable raw data; edited refs are derived from current edits.
 */
export async function computeLayerAssetRefs(
  layer: SceneLayer,
  buffers: LayerBuffers,
  revisionOverride?: { alphaRevision?: number; depthRevision?: number },
): Promise<LayerAssetRefs> {
  const { sourceRgba, sourceSha256, width, height } = buffers;
  const existing = layer.assetRefs;
  const originalImage =
    layer.kind === 'source' || !layer.derivedRgba
      ? {
          id: 'source',
          ...(sourceSha256 && /^[0-9a-f]{64}$/.test(sourceSha256) ? { sha256: sourceSha256 } : {}),
        }
      : await hashRef(layer.id, 'image:original', layer.derivedRgba);
  const originalMaskBytes = layerHasOwnedFlag(layer, 'rawMask') ? layer.rawMask : layer.mask;
  // Derived-RGBA semantic layers own an alpha-channel composite (image alpha × mask). Manual
  // source cutouts own their matte mask; raw source alpha stays governed by the hashed source asset.
  const usesDerivedImage = layer.kind !== 'source' && Boolean(layer.derivedRgba);
  const originalAlphaBytes = usesDerivedImage ? layerOriginalAlpha(layer, sourceRgba, width, height) : (originalMaskBytes ?? null);
  const rawDepthBytes = layerHasOwnedFlag(layer, 'rawLayerDepth') ? layer.rawLayerDepth : layer.layerDepth;
  const alphaEdited = layerHasOwnedFlag(layer, 'rawMask');
  const depthEdited = layerHasOwnedFlag(layer, 'rawLayerDepth');
  const refs: LayerAssetRefs = {
    originalImage,
    originalAlpha: await hashRef(layer.id, 'alpha:original', originalAlphaBytes),
    originalMask: await hashRef(layer.id, 'mask:original', originalMaskBytes ?? null),
    rawDepth: await hashRef(layer.id, 'depth:raw', rawDepthBytes ?? null),
    editedAlpha: alphaEdited
      ? await hashRef(
          layer.id,
          'alpha:edited',
          usesDerivedImage ? layerEffectiveAlpha(layer, sourceRgba, width, height) : (layer.mask ?? null),
        )
      : null,
    editedDepth: depthEdited ? await hashRef(layer.id, 'depth:edited', layer.layerDepth ?? null) : null,
    alphaEdited,
    depthEdited,
    alphaRevision: revisionOverride?.alphaRevision ?? existing?.alphaRevision ?? 0,
    depthRevision: revisionOverride?.depthRevision ?? existing?.depthRevision ?? 0,
  };
  return refs;
}

function cloneLayerShallow(layer: SceneLayer): SceneLayer {
  const out: SceneLayer = {
    ...layer,
    transform: { ...layer.transform },
    ...(layer.assetRefs ? { assetRefs: { ...layer.assetRefs } } : {}),
  };
  return out;
}

/** Produce the layer state after applying a full alpha mask or local depth buffer. */
export function layerStateAfterBuffer(
  layer: SceneLayer,
  target: LayerEditTarget,
  buffer: Uint8Array,
  options: { restore?: boolean } = {},
): SceneLayer {
  const next = cloneLayerShallow(layer);
  if (target === 'alpha') {
    if (options.restore) {
      const original = layerHasOwnedFlag(layer, 'rawMask') ? layer.rawMask : layer.mask;
      next.mask = original ? new Uint8Array(original) : null;
      delete next.rawMask;
    } else {
      if (!layerHasOwnedFlag(layer, 'rawMask')) next.rawMask = layer.mask ? new Uint8Array(layer.mask) : null;
      next.mask = new Uint8Array(buffer);
    }
  } else {
    if (options.restore) {
      const original = layerHasOwnedFlag(layer, 'rawLayerDepth') ? layer.rawLayerDepth : layer.layerDepth;
      next.layerDepth = original ? new Uint8Array(original) : null;
      delete next.rawLayerDepth;
    } else {
      if (!layerHasOwnedFlag(layer, 'rawLayerDepth')) next.rawLayerDepth = layer.layerDepth ? new Uint8Array(layer.layerDepth) : null;
      next.layerDepth = new Uint8Array(buffer);
    }
  }
  if (!options.restore) next.userCorrected = true;
  return next;
}

export type LayerPatchCommand = Extract<EditCommand, { kind: 'layer-patch' }>;
export type LayerBufferCommand = Extract<EditCommand, { kind: 'layer-buffer' }>;

async function buildCommandMeta(
  layer: SceneLayer,
  buffers: LayerBuffers,
  target: LayerEditTarget,
  label: string,
  afterLayer: SceneLayer,
  options: { beforeRevision?: number; afterRevision?: number } = {},
): Promise<Omit<LayerPatchCommand, 'kind' | 'patches'> & { beforeBuffer: Uint8Array }> {
  const { width, height } = buffers;
  const beforeRefs = await computeLayerAssetRefs(layer, buffers);
  const beforeEdited = target === 'alpha' ? layerHasOwnedFlag(layer, 'rawMask') : layerHasOwnedFlag(layer, 'rawLayerDepth');
  const afterEdited = target === 'alpha' ? layerHasOwnedFlag(afterLayer, 'rawMask') : layerHasOwnedFlag(afterLayer, 'rawLayerDepth');
  const revisionOverride =
    target === 'alpha'
      ? { alphaRevision: (beforeRefs.alphaRevision ?? 0) + 1, depthRevision: beforeRefs.depthRevision ?? 0 }
      : { alphaRevision: beforeRefs.alphaRevision ?? 0, depthRevision: (beforeRefs.depthRevision ?? 0) + 1 };
  const afterRefs = await computeLayerAssetRefs(afterLayer, buffers, revisionOverride);
  const beforeRevision = options.beforeRevision ?? layer.editRevision ?? 0;
  const afterRevision = options.afterRevision ?? beforeRevision + 1;
  return {
    layerId: layer.id,
    assetId: layerAssetId(layer.id, target === 'alpha' ? 'alpha:edited' : 'depth:edited'),
    target,
    label,
    beforeRevision,
    afterRevision,
    beforeEdited,
    afterEdited,
    beforeCorrected: layer.userCorrected === true,
    afterCorrected: afterLayer.userCorrected === true,
    beforeRefs,
    afterRefs,
    bufferWidth: width,
    bufferHeight: height,
    beforeBuffer: target === 'alpha' ? layerAlphaBaseMask(layer, width, height) : layerDepthBase(layer, width, height),
  };
}

export async function buildLayerPatchCommand(args: {
  layer: SceneLayer;
  buffers: LayerBuffers;
  target: LayerEditTarget;
  label: string;
  patches: EditPatch[];
  afterBuffer: Uint8Array;
}): Promise<LayerPatchCommand> {
  const { layer, buffers, target, label, patches, afterBuffer } = args;
  if (afterBuffer.length !== buffers.width * buffers.height) throw new RangeError('Layer after-buffer dimensions do not match source.');
  const afterLayer = layerStateAfterBuffer(layer, target, afterBuffer);
  afterLayer.userCorrected = true;
  if (target === 'alpha') afterLayer.editRevision = (layer.editRevision ?? 0) + 1;
  else afterLayer.editRevision = (layer.editRevision ?? 0) + 1;
  const meta = await buildCommandMeta(layer, buffers, target, label, afterLayer);
  const { beforeBuffer: _unused, ...commandMeta } = meta;
  return { kind: 'layer-patch', ...commandMeta, patches };
}

export async function buildLayerBufferCommand(args: {
  layer: SceneLayer;
  buffers: LayerBuffers;
  target: LayerEditTarget;
  label: string;
  afterBuffer: Uint8Array;
  restore?: boolean;
}): Promise<LayerBufferCommand> {
  const { layer, buffers, target, label, afterBuffer, restore } = args;
  if (afterBuffer.length !== buffers.width * buffers.height) throw new RangeError('Layer after-buffer dimensions do not match source.');
  const afterLayer = layerStateAfterBuffer(layer, target, afterBuffer, { restore });
  if (!restore) afterLayer.userCorrected = true;
  afterLayer.editRevision = (layer.editRevision ?? 0) + 1;
  const meta = await buildCommandMeta(layer, buffers, target, label, afterLayer);
  const { beforeBuffer, ...commandMeta } = meta;
  return { kind: 'layer-buffer', ...commandMeta, before: beforeBuffer, after: new Uint8Array(afterBuffer) };
}

/**
 * Apply one side of a per-layer edit command to an immutable scene, touching only the
 * target layer and its buffers. Returns null when the layer/buffer is invalid.
 */
export function applyLayerEditToScene(
  scene: LayerScene,
  cmd: LayerPatchCommand | LayerBufferCommand,
  side: 'before' | 'after',
): LayerScene | null {
  const idx = scene.layers.findIndex((l) => l.id === cmd.layerId);
  if (idx < 0) return null;
  const original = scene.layers[idx];
  if (original.kind === 'source' || original.id === 'source') return null;
  const layer = cloneLayerShallow(original);
  const target = cmd.target;
  const w = cmd.bufferWidth;
  const h = cmd.bufferHeight;
  const n = w * h;
  const edited = side === 'after' ? cmd.afterEdited : cmd.beforeEdited;
  const refs = side === 'after' ? cmd.afterRefs : cmd.beforeRefs;
  if (!edited) {
    if (target === 'alpha') {
      const originalMask = layerHasOwnedFlag(layer, 'rawMask') ? layer.rawMask : layer.mask;
      layer.mask = originalMask ? new Uint8Array(originalMask) : null;
      delete layer.rawMask;
    } else {
      const originalDepth = layerHasOwnedFlag(layer, 'rawLayerDepth') ? layer.rawLayerDepth : layer.layerDepth;
      layer.layerDepth = originalDepth ? new Uint8Array(originalDepth) : null;
      delete layer.rawLayerDepth;
    }
  } else {
    let buffer: Uint8Array;
    if (cmd.kind === 'layer-buffer') {
      buffer = new Uint8Array(side === 'after' ? cmd.after : cmd.before);
    } else {
      const current =
        target === 'alpha'
          ? layer.mask
            ? new Uint8Array(layer.mask)
            : layerHasOwnedFlag(layer, 'rawMask') && layer.rawMask
              ? new Uint8Array(layer.rawMask)
              : new Uint8Array(n).fill(255)
          : layer.layerDepth
            ? new Uint8Array(layer.layerDepth)
            : layerHasOwnedFlag(layer, 'rawLayerDepth') && layer.rawLayerDepth
              ? new Uint8Array(layer.rawLayerDepth)
              : new Uint8Array(n).fill(LAYER_NEUTRAL_DEPTH);
      buffer = current;
      for (const p of cmd.patches) {
        if (p.x < 0 || p.y < 0 || p.x + p.w > w || p.y + p.h > h) continue;
        if (p.before.length !== p.w * p.h || p.after.length !== p.w * p.h) continue;
        const patch = side === 'before' ? p.before : p.after;
        for (let row = 0; row < p.h; row++) {
          buffer.set(patch.subarray(row * p.w, (row + 1) * p.w), (p.y + row) * w + p.x);
        }
      }
    }
    if (buffer.length !== n) return null;
    if (target === 'alpha') {
      if (!layerHasOwnedFlag(layer, 'rawMask')) layer.rawMask = layer.mask ? new Uint8Array(layer.mask) : null;
      layer.mask = buffer;
    } else {
      if (!layerHasOwnedFlag(layer, 'rawLayerDepth')) layer.rawLayerDepth = layer.layerDepth ? new Uint8Array(layer.layerDepth) : null;
      layer.layerDepth = buffer;
    }
  }
  if (refs) {
    layer.assetRefs = {
      ...refs,
      ...(refs.originalImage ? { originalImage: { ...refs.originalImage } } : {}),
      ...(refs.originalAlpha ? { originalAlpha: { ...refs.originalAlpha } } : {}),
      ...(refs.originalMask ? { originalMask: { ...refs.originalMask } } : {}),
      ...(refs.rawDepth ? { rawDepth: { ...refs.rawDepth } } : {}),
      ...(refs.editedAlpha ? { editedAlpha: { ...refs.editedAlpha } } : {}),
      ...(refs.editedDepth ? { editedDepth: { ...refs.editedDepth } } : {}),
    };
  }
  const corrected = side === 'after' ? cmd.afterCorrected === true : cmd.beforeCorrected === true;
  if (corrected) layer.userCorrected = true;
  else delete layer.userCorrected;
  layer.editRevision = side === 'after' ? cmd.afterRevision : cmd.beforeRevision;
  const layers = scene.layers.slice();
  layers[idx] = layer;
  return { version: 1, groups: (scene.groups ?? []).map((g) => ({ ...g })), layers };
}

export { cloneScene };
