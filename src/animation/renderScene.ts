// Pure hit-testing / layer lookup helpers for the isolated Animation workspace.

import type { AnimationDerivedAsset, AnimationBundle } from './persistence';
import { invertMatrix, transformPoint, type AnimationScene, type ObjectNode } from './sceneGraph';
import type { EvaluatedState } from './evaluator';

export interface RenderableLayer {
  node: ObjectNode;
  asset: AnimationDerivedAsset;
  canvasElement?: HTMLCanvasElement;
}

export function indexAssets(assets: AnimationDerivedAsset[]): Map<string, AnimationDerivedAsset> {
  return new Map(assets.map((asset) => [asset.id, asset]));
}

export function renderableAssetForNode(
  node: Pick<ObjectNode, 'derivedAssetIds'>,
  assets: Map<string, AnimationDerivedAsset>,
): AnimationDerivedAsset | null {
  const candidates = node.derivedAssetIds.map((id) => assets.get(id)).filter((asset): asset is AnimationDerivedAsset => Boolean(asset));
  return (
    candidates.find((asset) => asset.role === 'rgba' || asset.role === 'background' || asset.role === 'inpaint') ??
    candidates.find((asset) => asset.channels === 4) ??
    null
  );
}

/**
 * Pick the topmost visible node whose mask/alpha contains the source-space point.
 * Objects are checked before background/reference so background never steals a
 * click from a foreground object.
 */
export function hitTestAnimationScene(
  scene: AnimationScene,
  evaluated: EvaluatedState,
  assets: Map<string, AnimationDerivedAsset>,
  x: number,
  y: number,
): string | null {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const layers = [...scene.nodes].sort((a, b) => b.zIndex - a.zIndex);
  const testPass = (foregroundOnly: boolean): string | null => {
    for (const node of layers) {
      if (foregroundOnly && (node.role === 'background' || node.role === 'reference' || node.role === 'environment')) {
        continue;
      }
      if (!foregroundOnly && (node.role === 'object' || node.role === 'effect')) continue;
      const evaluatedNode = evaluated.nodes[node.id];
      if (!evaluatedNode || !evaluatedNode.visible) continue;
      const asset = renderableAssetForNode(node, assets);
      if (!asset) continue;
      const inverse = invertMatrix(evaluatedNode.worldMatrix);
      const local = transformPoint(inverse, { x, y });
      const px = Math.floor(local.x);
      const py = Math.floor(local.y);
      if (px < 0 || py < 0 || px >= asset.width || py >= asset.height) continue;
      const idx = py * asset.width + px;
      const mask = node.maskAssetId ? assets.get(node.maskAssetId) : null;
      let alpha: number;
      if (mask && mask.channels === 1) {
        alpha = mask.data[idx];
      } else if (asset.channels === 4) {
        alpha = asset.data[idx * 4 + 3];
      } else {
        alpha = 0;
      }
      if (alpha > 8) return node.id;
    }
    return null;
  };
  return testPass(true) ?? testPass(false);
}

export function buildLayerImages(
  bundle: Pick<AnimationBundle, 'assets'>,
  cache: Map<string, HTMLCanvasElement>,
): Map<string, HTMLCanvasElement> {
  for (const asset of bundle.assets) {
    if (cache.has(asset.id) || asset.channels !== 4) continue;
    const canvas = document.createElement('canvas');
    canvas.width = asset.width;
    canvas.height = asset.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) continue;
    const imageData = new ImageData(new Uint8ClampedArray(asset.data), asset.width, asset.height);
    ctx.putImageData(imageData, 0, 0);
    cache.set(asset.id, canvas);
  }
  return cache;
}

/** Draw only scene content (background fill + visible nodes) with no editor overlays. */
export function drawAnimationSceneToCanvas(
  canvas: HTMLCanvasElement,
  scene: AnimationScene,
  evaluated: EvaluatedState,
  assets: AnimationDerivedAsset[],
  sourceCanvas: HTMLCanvasElement,
  layerCache: Map<string, HTMLCanvasElement> = new Map(),
): HTMLCanvasElement {
  if (canvas.width !== scene.canvas.width) canvas.width = scene.canvas.width;
  if (canvas.height !== scene.canvas.height) canvas.height = scene.canvas.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (!scene.background.transparent) {
    ctx.fillStyle = scene.background.color;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  const assetMap = indexAssets(assets);
  const ordered = [...scene.nodes].sort((a, b) => a.zIndex - b.zIndex);
  for (const node of ordered) {
    const ev = evaluated.nodes[node.id];
    if (!ev || !ev.visible) continue;
    let layerCanvas: HTMLCanvasElement | undefined;
    if (node.role === 'reference') {
      layerCanvas = sourceCanvas;
    } else {
      const asset = renderableAssetForNode(node, assetMap);
      if (!asset) continue;
      layerCanvas = layerCache.get(asset.id);
      if (!layerCanvas) {
        buildLayerImages({ assets }, layerCache);
        layerCanvas = layerCache.get(asset.id);
      }
    }
    if (!layerCanvas) continue;
    ctx.save();
    ctx.globalAlpha = Math.min(1, Math.max(0, ev.opacity));
    const m = ev.worldMatrix;
    ctx.setTransform(m.a, m.b, m.c, m.d, m.e, m.f);
    ctx.drawImage(layerCanvas, 0, 0);
    ctx.restore();
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  return canvas;
}

/** Render one evaluated frame for export without selection, pivot, rig or guide overlays. */
export function renderAnimationFrameCanvas(
  scene: AnimationScene,
  evaluated: EvaluatedState,
  assets: AnimationDerivedAsset[],
  source: { width: number; height: number; rgba: Uint8Array },
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = scene.canvas.width;
  canvas.height = scene.canvas.height;
  const sourceCanvas = sourceCanvasFor(source);
  const layerCache = new Map<string, HTMLCanvasElement>();
  buildLayerImages({ assets }, layerCache);
  return drawAnimationSceneToCanvas(canvas, scene, evaluated, assets, sourceCanvas, layerCache);
}

export function sourceCanvasFor(source: { width: number; height: number; rgba: Uint8Array }): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = source.width;
  canvas.height = source.height;
  const ctx = canvas.getContext('2d');
  if (ctx) ctx.putImageData(new ImageData(new Uint8ClampedArray(source.rgba), source.width, source.height), 0, 0);
  return canvas;
}
