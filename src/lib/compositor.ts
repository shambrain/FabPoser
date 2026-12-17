// Deterministic 2.5D layered scene compositor. Layers reference the immutable
// source image by id; only masks/transforms/depth offsets differ. Hidden pixels
// exposed by moving cutouts are left transparent (never fabricated).
import type { LayerScene, SceneLayer } from '../state/editing';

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
  const onlyOriginal = scene.layers.length === 1 && scene.layers[0].id === 'source' && identityLayer(scene.layers[0]);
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
  const outDepth = activeDepth ? new Uint8Array(activeDepth) : null;
  const hasDepth = Boolean(activeDepth);
  if (!hasDepth && workingDepth) outDepth!.fill(0);

  for (const layer of scene.layers) {
    if (!layer.visible || layer.opacity <= 0 || layer.inferred) continue;
    if (!groupChainVisible(scene, layer.groupId)) continue;
    // Validate immutable source reference; unknown assets are skipped (never crash).
    if (layer.sourceAssetId !== 'source') continue;
    const { x: tx, y: ty, rotation, scale, depthOffset } = layer.transform;
    const theta = (rotation * Math.PI) / 180;
    const cos = Math.cos(theta),
      sin = Math.sin(theta);
    const cx = width / 2,
      cy = height / 2;
    const isIdentity = tx === 0 && ty === 0 && rotation === 0 && scale === 1 && depthOffset === 0;
    if (isIdentity) {
      for (let i = 0; i < width * height; i++) {
        const lm = layer.mask ? layer.mask[i] : 255;
        if (lm <= 0) continue;
        const so = i * 4;
        const sa = (sourceRgba[so + 3] / 255) * (lm / 255) * layer.opacity;
        if (sa <= 0) continue;
        const oo = i * 4;
        const da = out[oo + 3] / 255;
        const outA = sa + da * (1 - sa);
        if (outA <= 0) continue;
        out[oo] = clamp255((sourceRgba[so] * sa + out[oo] * da * (1 - sa)) / outA);
        out[oo + 1] = clamp255((sourceRgba[so + 1] * sa + out[oo + 1] * da * (1 - sa)) / outA);
        out[oo + 2] = clamp255((sourceRgba[so + 2] * sa + out[oo + 2] * da * (1 - sa)) / outA);
        out[oo + 3] = clamp255(outA * 255);
        if (outDepth && activeDepth) {
          const layerDepth = clamp255(activeDepth[i] + depthOffset * 255);
          outDepth[i] = clamp255(outDepth[i] * (1 - sa) + layerDepth * sa);
        }
      }
      continue;
    }
    // Generic transformed layer: inverse map each destination pixel into the source layer.
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        // Inverse transform: undo translation, inverse-rotate, divide scale about image center.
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
        const sa = (sourceRgba[so + 3] / 255) * (lm / 255) * layer.opacity;
        if (sa <= 0) continue;
        const di = y * width + x;
        const oo = di * 4;
        const da = out[oo + 3] / 255;
        const outA = sa + da * (1 - sa);
        if (outA <= 0) continue;
        out[oo] = clamp255((sourceRgba[so] * sa + out[oo] * da * (1 - sa)) / outA);
        out[oo + 1] = clamp255((sourceRgba[so + 1] * sa + out[oo + 1] * da * (1 - sa)) / outA);
        out[oo + 2] = clamp255((sourceRgba[so + 2] * sa + out[oo + 2] * da * (1 - sa)) / outA);
        out[oo + 3] = clamp255(outA * 255);
        if (outDepth && activeDepth) {
          const layerDepth = clamp255(activeDepth[si] + depthOffset * 255);
          outDepth[di] = clamp255(outDepth[di] * (1 - sa) + layerDepth * sa);
        }
      }
    }
  }
  return { rgba: out, depth: outDepth, width, height, isDefault: false, key: `scene:${revisionKey}` };
}
