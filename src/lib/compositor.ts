// Deterministic 2.5D layered scene compositor. Layers reference the immutable
// source image by id; only masks/transforms/depth offsets differ. Hidden pixels
// exposed by moving cutouts are left transparent (never fabricated).
//
// Groups are isolated stacks: children are composited bottom→top into a
// transparent group buffer, the group opacity is applied once, and the group is
// composited onto its parent. Nested groups recurse with the same semantics.
import { groupOpacity, type LayerScene, type SceneLayer } from '../state/editing';
import { hasNonContiguousGroups, orderedHierarchy, type OrderedHierarchyNode } from './layerHierarchy';

export interface SceneComposite {
  rgba: Uint8Array;
  depth: Uint8Array | null;
  width: number;
  height: number;
  /** True when the scene is the untouched single original layer. */
  isDefault: boolean;
  /** Revision key for texture/cache invalidation. */
  key: string;
}

function identityLayer(layer: SceneLayer): boolean {
  return (
    layer.kind === 'source' &&
    layer.mask === null &&
    layer.visible &&
    layer.opacity === 1 &&
    layer.transform.x === 0 &&
    layer.transform.y === 0 &&
    layer.transform.rotation === 0 &&
    layer.transform.scale === 1 &&
    layer.transform.depthOffset === 0
  );
}

function clamp255(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
}

/** A layer is visible only when its group and every ancestor group is visible. */
function groupChainVisible(scene: LayerScene, groupId: string | null): boolean {
  if (!groupId) return true;
  const groups = scene.groups ?? [];
  const seen = new Set<string>();
  let cur: string | null | undefined = groupId;
  while (cur && !seen.has(cur)) {
    seen.add(cur);
    const group = groups.find((g) => g.id === cur);
    if (!group) break;
    if (!group.visible) return false;
    cur = group.parentId ?? null;
  }
  return true;
}

/** Chain opacity for the non-contiguous legacy fallback (malformed hand-built scenes only). */
function groupChainOpacity(scene: LayerScene, groupId: string | null): number {
  if (!groupId) return 1;
  const groups = scene.groups ?? [];
  const seen = new Set<string>();
  let cur: string | null | undefined = groupId;
  let opacity = 1;
  while (cur && !seen.has(cur)) {
    seen.add(cur);
    const group = groups.find((g) => g.id === cur);
    if (!group) break;
    opacity *= groupOpacity(group);
    cur = group.parentId ?? null;
  }
  return opacity;
}

interface RenderOptions {
  sourceRgba: Uint8Array;
  width: number;
  height: number;
  activeDepth: Uint8Array | null;
  hasDepth: boolean;
}

/** Composite one transformed/masked layer into a destination buffer (straight RGBA, source-over). */
function renderLayerInto(
  dest: Uint8Array,
  destDepth: Uint8Array | null,
  layer: SceneLayer,
  opacityScale: number,
  options: RenderOptions,
): void {
  const { sourceRgba, width, height, activeDepth } = options;
  if (!layer.visible || layer.opacity <= 0 || layer.inferred) return;
  if (layer.sourceAssetId !== 'source') return;
  const sourceLayer = layer.kind === 'source' || layer.id === 'source';
  const pixels = sourceLayer ? sourceRgba : (layer.derivedRgba ?? sourceRgba);
  if (pixels.length !== sourceRgba.length) return;
  const layerBaseDepth = sourceLayer ? null : (layer.layerDepth ?? null);
  const layerOpacity = layer.opacity * opacityScale;
  if (layerOpacity <= 0) return;
  const { x: tx, y: ty, rotation, scale, depthOffset } = layer.transform;
  const theta = (rotation * Math.PI) / 180;
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  const cx = width / 2;
  const cy = height / 2;
  const isIdentity = tx === 0 && ty === 0 && rotation === 0 && scale === 1 && depthOffset === 0;

  if (isIdentity) {
    for (let i = 0; i < width * height; i++) {
      const lm = layer.mask ? layer.mask[i] : 255;
      if (lm <= 0) continue;
      const so = i * 4;
      const sa = (pixels[so + 3] / 255) * (lm / 255) * layerOpacity;
      if (sa <= 0) continue;
      const oo = i * 4;
      const da = dest[oo + 3] / 255;
      const outA = sa + da * (1 - sa);
      if (outA <= 0) continue;
      dest[oo] = clamp255((pixels[so] * sa + dest[oo] * da * (1 - sa)) / outA);
      dest[oo + 1] = clamp255((pixels[so + 1] * sa + dest[oo + 1] * da * (1 - sa)) / outA);
      dest[oo + 2] = clamp255((pixels[so + 2] * sa + dest[oo + 2] * da * (1 - sa)) / outA);
      dest[oo + 3] = clamp255(outA * 255);
      if (destDepth && (layerBaseDepth || activeDepth)) {
        const base = layerBaseDepth ? layerBaseDepth[i] : activeDepth![i];
        const layerDepth = clamp255(base + depthOffset * 255);
        destDepth[i] = clamp255(destDepth[i] * (1 - sa) + layerDepth * sa);
      }
    }
    return;
  }

  // Generic transformed layer: inverse map each destination pixel into the source layer.
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const dx = x + 0.5 - cx - tx;
      const dy = y + 0.5 - cy - ty;
      const rx = (dx * cos + dy * sin) / scale;
      const ry = (-dx * sin + dy * cos) / scale;
      const sx = Math.floor(cx + rx);
      const sy = Math.floor(cy + ry);
      if (sx < 0 || sy < 0 || sx >= width || sy >= height) continue;
      const si = sy * width + sx;
      const lm = layer.mask ? layer.mask[si] : 255;
      if (lm <= 0) continue;
      const so = si * 4;
      const sa = (pixels[so + 3] / 255) * (lm / 255) * layerOpacity;
      if (sa <= 0) continue;
      const di = y * width + x;
      const oo = di * 4;
      const da = dest[oo + 3] / 255;
      const outA = sa + da * (1 - sa);
      if (outA <= 0) continue;
      dest[oo] = clamp255((pixels[so] * sa + dest[oo] * da * (1 - sa)) / outA);
      dest[oo + 1] = clamp255((pixels[so + 1] * sa + dest[oo + 1] * da * (1 - sa)) / outA);
      dest[oo + 2] = clamp255((pixels[so + 2] * sa + dest[oo + 2] * da * (1 - sa)) / outA);
      dest[oo + 3] = clamp255(outA * 255);
      if (destDepth && (layerBaseDepth || activeDepth)) {
        const base = layerBaseDepth ? layerBaseDepth[si] : activeDepth![si];
        const layerDepth = clamp255(base + depthOffset * 255);
        destDepth[di] = clamp255(destDepth[di] * (1 - sa) + layerDepth * sa);
      }
    }
  }
}

/** Composite a completed isolated group buffer over its parent, applying group opacity once. */
function compositeGroupOver(
  dest: Uint8Array,
  destDepth: Uint8Array | null,
  groupRgba: Uint8Array,
  groupDepth: Uint8Array | null,
  opacity: number,
  hasDepth: boolean,
): void {
  if (opacity <= 0) return;
  const pixels = dest.length / 4;
  for (let i = 0; i < pixels; i++) {
    const oo = i * 4;
    const rawAlpha = groupRgba[oo + 3];
    if (rawAlpha <= 0) continue;
    const sa = (rawAlpha / 255) * opacity;
    if (sa <= 0) continue;
    const da = dest[oo + 3] / 255;
    const outA = sa + da * (1 - sa);
    if (outA <= 0) continue;
    dest[oo] = clamp255((groupRgba[oo] * sa + dest[oo] * da * (1 - sa)) / outA);
    dest[oo + 1] = clamp255((groupRgba[oo + 1] * sa + dest[oo + 1] * da * (1 - sa)) / outA);
    dest[oo + 2] = clamp255((groupRgba[oo + 2] * sa + dest[oo + 2] * da * (1 - sa)) / outA);
    dest[oo + 3] = clamp255(outA * 255);
    if (hasDepth && destDepth && groupDepth) {
      destDepth[i] = clamp255(destDepth[i] * (1 - sa) + groupDepth[i] * sa);
    }
  }
}

function renderNodes(nodes: OrderedHierarchyNode[], dest: Uint8Array, destDepth: Uint8Array | null, options: RenderOptions): void {
  for (const node of nodes) {
    if (node.kind === 'layer') {
      if (node.layer) renderLayerInto(dest, destDepth, node.layer, 1, options);
      continue;
    }
    const group = node.group;
    if (!group || !group.visible) continue;
    const opacity = groupOpacity(group);
    if (opacity <= 0) continue;
    const groupRgba = new Uint8Array(dest.length);
    const groupDepth = options.hasDepth ? new Uint8Array(dest.length / 4) : null;
    renderNodes(node.children, groupRgba, groupDepth, options);
    compositeGroupOver(dest, destDepth, groupRgba, groupDepth, opacity, options.hasDepth);
  }
}

export function composeScene(options: {
  scene: LayerScene;
  sourceRgba: Uint8Array;
  width: number;
  height: number;
  rawDepth: Uint8Array | null;
  workingDepth: Uint8Array | null;
  revisionKey: string;
}): SceneComposite {
  const { scene, sourceRgba, width, height, rawDepth, workingDepth, revisionKey } = options;
  if (sourceRgba.length !== width * height * 4) throw new RangeError('Source RGBA mismatch');
  const activeDepth = workingDepth ?? rawDepth;
  const onlyOriginal =
    scene.layers.length === 1 && scene.layers[0].id === 'source' && identityLayer(scene.layers[0]) && (scene.groups?.length ?? 0) === 0;
  if (onlyOriginal) {
    return {
      rgba: sourceRgba,
      depth: activeDepth ? new Uint8Array(activeDepth) : null,
      width,
      height,
      isDefault: true,
      key: `default:${revisionKey}:${workingDepth ? 'd' : ''}`,
    };
  }
  const out = new Uint8Array(width * height * 4);
  const hasLayerDepth = scene.layers.some((l) => l.layerDepth !== null && l.layerDepth !== undefined);
  const outDepth = activeDepth ? new Uint8Array(activeDepth) : hasLayerDepth ? new Uint8Array(width * height) : null;
  const hasDepth = Boolean(outDepth);
  const renderOptions: RenderOptions = { sourceRgba, width, height, activeDepth, hasDepth };

  if (hasNonContiguousGroups(scene)) {
    // Malformed/non-contiguous groups cannot be rendered as a contiguous isolated
    // stack; preserve flat scene.layers order and fold group visibility/opacity
    // into each member so the ORA flat fallback reconstructs the same pixels.
    for (const layer of scene.layers) {
      if (!groupChainVisible(scene, layer.groupId)) continue;
      const opacityScale = groupChainOpacity(scene, layer.groupId);
      renderLayerInto(out, outDepth, layer, opacityScale, renderOptions);
    }
  } else {
    renderNodes(orderedHierarchy(scene), out, outDepth, renderOptions);
  }
  return { rgba: out, depth: outDepth, width, height, isDefault: false, key: `scene:${revisionKey}` };
}
