// Pure hit-testing / layer lookup helpers for the isolated Animation workspace.

import type { AnimationDerivedAsset, AnimationBundle } from './persistence';
import {
  invertMatrix,
  multiplyMatrices,
  transformPoint,
  type AnimationScene,
  type Matrix2D,
  type ObjectNode,
  type Vec2,
} from './sceneGraph';
import type { EvaluatedMesh, EvaluatedState } from './evaluator';
import { DEFAULT_ORBIT, ORBIT_LIMITS, type OrbitSettings } from '../renderer/orbitCamera';

export interface RenderableLayer {
  node: ObjectNode;
  asset: AnimationDerivedAsset;
  canvasElement?: HTMLCanvasElement;
}

function clampNumber(value: number, min: number, max: number, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
}

/**
 * Deterministic 2D camera transform for the skeletal Animation Lab stage.
 *
 * The existing OrbitSettings schema is consumed without adding new camera
 * properties: pan/target move the view, zoom and FOV scale it, roll rotates
 * around the canvas centre, yaw/pitch foreshorten the flat scene, and targetZ
 * applies a bounded depth-like scale. This is an affine flat-scene preview,
 * not the depth-based ViewportEngine 3D orbit (which remains unchanged).
 * Default camera values produce the exact identity matrix.
 */
export function cameraMatrixForCanvas(width: number, height: number, camera: OrbitSettings): Matrix2D {
  const w = Math.max(1, Number.isFinite(width) ? width : 1);
  const h = Math.max(1, Number.isFinite(height) ? height : 1);
  const yawDeg = clampNumber(camera.yawDeg, -ORBIT_LIMITS.hardYawDeg, ORBIT_LIMITS.hardYawDeg, 0);
  const pitchDeg = clampNumber(camera.pitchDeg, -ORBIT_LIMITS.hardPitchDeg, ORBIT_LIMITS.hardPitchDeg, 0);
  const rollDeg = clampNumber(camera.rollDeg, -ORBIT_LIMITS.hardRollDeg, ORBIT_LIMITS.hardRollDeg, 0);
  const fovDeg = clampNumber(camera.fovDeg, ORBIT_LIMITS.minFovDeg, ORBIT_LIMITS.maxFovDeg, DEFAULT_ORBIT.fovDeg);
  const zoom = clampNumber(camera.zoom, ORBIT_LIMITS.minZoom, ORBIT_LIMITS.maxZoom, 1);
  const panX = clampNumber(camera.panX, -2, 2, 0);
  const panY = clampNumber(camera.panY, -2, 2, 0);
  const targetX = clampNumber(camera.targetX, -2, 2, 0);
  const targetY = clampNumber(camera.targetY, -2, 2, 0);
  const targetZ = clampNumber(camera.targetZ, -2, 2, 0);
  const fovScale = Math.tan((DEFAULT_ORBIT.fovDeg * Math.PI) / 360) / Math.tan((fovDeg * Math.PI) / 360);
  const yawScale = Math.max(0.15, Math.abs(Math.cos((yawDeg * Math.PI) / 180)));
  const pitchScale = Math.max(0.15, Math.abs(Math.cos((pitchDeg * Math.PI) / 180)));
  const depthScale = 1 / Math.max(0.25, 1 + targetZ * 0.25);
  const sx = zoom * fovScale * yawScale * depthScale;
  const sy = zoom * fovScale * pitchScale * depthScale;
  const roll = (rollDeg * Math.PI) / 180;
  const cos = Math.cos(roll);
  const sin = Math.sin(roll);
  const a = cos * sx;
  const b = sin * sx;
  const c = -sin * sy;
  const d = cos * sy;
  const centerX = w / 2;
  const centerY = h / 2;
  const shiftX = -(panX + targetX) * h;
  const shiftY = -(panY + targetY) * h;
  const clean = (value: number) => (Object.is(value, -0) ? 0 : value);
  return {
    a: clean(a),
    b: clean(b),
    c: clean(c),
    d: clean(d),
    e: clean(centerX + shiftX - (a * centerX + c * centerY)),
    f: clean(centerY + shiftY - (b * centerX + d * centerY)),
  };
}

export function isDefaultCameraMatrix(matrix: Matrix2D): boolean {
  return (
    Math.abs(matrix.a - 1) < 1e-12 &&
    Math.abs(matrix.b) < 1e-12 &&
    Math.abs(matrix.c) < 1e-12 &&
    Math.abs(matrix.d - 1) < 1e-12 &&
    Math.abs(matrix.e) < 1e-12 &&
    Math.abs(matrix.f) < 1e-12
  );
}

export function mapScenePointToCanvas(scene: AnimationScene, evaluated: EvaluatedState, point: Vec2): Vec2 {
  const cameraMatrix = cameraMatrixForCanvas(scene.canvas.width, scene.canvas.height, evaluated.camera);
  return transformPoint(cameraMatrix, point);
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

function sampleNodeAlpha(
  node: ObjectNode,
  assets: Map<string, AnimationDerivedAsset>,
  asset: AnimationDerivedAsset,
  px: number,
  py: number,
): number {
  if (px < 0 || py < 0 || px >= asset.width || py >= asset.height) return 0;
  const idx = py * asset.width + px;
  const mask = node.maskAssetId ? assets.get(node.maskAssetId) : null;
  if (mask && mask.channels === 1) return mask.data[idx];
  if (asset.channels === 4) return asset.data[idx * 4 + 3];
  return 0;
}

/**
 * Hit-test the deformed skinned triangles using inverse interpolation of the
 * bind coordinates, so selection follows visibly moved limbs/regions.
 */
function hitTestDeformedMesh(
  node: ObjectNode,
  evaluatedMesh: EvaluatedMesh,
  assets: Map<string, AnimationDerivedAsset>,
  asset: AnimationDerivedAsset,
  point: Vec2,
): boolean {
  const vertices = evaluatedMesh.vertices;
  for (const [ia, ib, ic] of evaluatedMesh.triangles) {
    const a = vertices[ia];
    const b = vertices[ib];
    const c = vertices[ic];
    if (!a || !b || !c) continue;
    const denom = (b.y - c.y) * (a.x - c.x) + (c.x - b.x) * (a.y - c.y);
    if (Math.abs(denom) < 1e-9) continue;
    const u = ((b.y - c.y) * (point.x - c.x) + (c.x - b.x) * (point.y - c.y)) / denom;
    const v = ((c.y - a.y) * (point.x - c.x) + (a.x - c.x) * (point.y - c.y)) / denom;
    const w = 1 - u - v;
    const eps = -1e-6;
    if (u < eps || v < eps || w < eps) continue;
    const bindX = u * a.bindX + v * b.bindX + w * c.bindX;
    const bindY = u * a.bindY + v * b.bindY + w * c.bindY;
    if (sampleNodeAlpha(node, assets, asset, Math.floor(bindX), Math.floor(bindY)) > 8) return true;
  }
  return false;
}

/**
 * Pick the topmost visible node whose mask/alpha contains the source-space point.
 * Objects are checked before background/reference so background never steals a
 * click from a foreground object. Skinned rigs are tested against their
 * evaluated deformed triangles; bind-pose layers keep the exact fast path.
 */
export function hitTestAnimationScene(
  scene: AnimationScene,
  evaluated: EvaluatedState,
  assets: Map<string, AnimationDerivedAsset>,
  x: number,
  y: number,
): string | null {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const cameraMatrix = cameraMatrixForCanvas(scene.canvas.width, scene.canvas.height, evaluated.camera);
  const contentPoint = transformPoint(invertMatrix(cameraMatrix), { x, y });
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
      const local = transformPoint(inverse, contentPoint);
      const rig = node.rigId ? scene.rigs.find((r) => r.id === node.rigId) : null;
      const evaluatedMesh = rig ? (evaluated.rigs[rig.id]?.mesh ?? null) : null;
      if (evaluatedMesh && !evaluatedMesh.bindPose && evaluatedMesh.vertices.length > 0 && evaluatedMesh.triangles.length > 0) {
        if (hitTestDeformedMesh(node, evaluatedMesh, assets, asset, local)) return node.id;
        continue;
      }
      if (sampleNodeAlpha(node, assets, asset, Math.floor(local.x), Math.floor(local.y)) > 8) return node.id;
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

interface CanvasTriangleSource {
  x: number;
  y: number;
}

function solveAffineFromTriangle(source: CanvasTriangleSource[], dest: CanvasTriangleSource[]) {
  const [u0, v0, x0, y0] = [source[0].x, source[0].y, dest[0].x, dest[0].y];
  const [u1, v1, x1, y1] = [source[1].x, source[1].y, dest[1].x, dest[1].y];
  const [u2, v2, x2, y2] = [source[2].x, source[2].y, dest[2].x, dest[2].y];
  const det = u0 * (v1 - v2) + u1 * (v2 - v0) + u2 * (v0 - v1);
  if (Math.abs(det) < 1e-9) return null;
  return {
    a: (x0 * (v1 - v2) + x1 * (v2 - v0) + x2 * (v0 - v1)) / det,
    b: (y0 * (v1 - v2) + y1 * (v2 - v0) + y2 * (v0 - v1)) / det,
    c: (u0 * (x1 - x2) + u1 * (x2 - x0) + u2 * (x0 - x1)) / det,
    d: (u0 * (y1 - y2) + u1 * (y2 - y0) + u2 * (y0 - y1)) / det,
    e: (u0 * (v1 * x2 - v2 * x1) + u1 * (v2 * x0 - v0 * x2) + u2 * (v0 * x1 - v1 * x0)) / det,
    f: (u0 * (v1 * y2 - v2 * y1) + u1 * (v2 * y0 - v0 * y2) + u2 * (v0 * y1 - v1 * y0)) / det,
  };
}

function expandTriangle(dest: CanvasTriangleSource[], amount: number): CanvasTriangleSource[] {
  if (amount <= 0) return dest;
  const cx = (dest[0].x + dest[1].x + dest[2].x) / 3;
  const cy = (dest[0].y + dest[1].y + dest[2].y) / 3;
  return dest.map((point) => {
    const dx = point.x - cx;
    const dy = point.y - cy;
    const len = Math.hypot(dx, dy);
    if (len < 1e-6) return point;
    return { x: point.x + (dx / len) * amount, y: point.y + (dy / len) * amount };
  });
}

/**
 * Draw an evaluated skinned mesh by affine texture-mapping each triangle from
 * its bind/texture coordinates to its deformed canvas coordinates. Shared
 * triangle edges receive a 0.45 px overlap plus matching edge mapping to avoid
 * hairline cracks. Trade-off: semi-transparent texels inside the overlap band
 * can composite slightly more than once; opaque artwork is unaffected and node
 * opacity is applied once via an offscreen composite in drawAnimationSceneToCanvas.
 */
export function drawSkinnedMeshToCanvas(
  ctx: CanvasRenderingContext2D,
  texture: HTMLCanvasElement,
  mesh: EvaluatedMesh,
  cameraMatrix: Matrix2D,
  nodeWorld: Matrix2D,
): void {
  const combined = multiplyMatrices(cameraMatrix, nodeWorld);
  const vertexList = mesh.vertices;
  for (const [ia, ib, ic] of mesh.triangles) {
    const va = vertexList[ia];
    const vb = vertexList[ib];
    const vc = vertexList[ic];
    if (!va || !vb || !vc) continue;
    const source = [
      { x: va.bindX, y: va.bindY },
      { x: vb.bindX, y: vb.bindY },
      { x: vc.bindX, y: vc.bindY },
    ];
    const dest = [fa(va), fa(vb), fa(vc)];
    function fa(v: { x: number; y: number }): CanvasTriangleSource {
      return transformPoint(combined, { x: v.x, y: v.y });
    }
    const affine = solveAffineFromTriangle(source, dest);
    if (!affine) continue;
    const clip = expandTriangle(dest, 0.45);
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(clip[0].x, clip[0].y);
    ctx.lineTo(clip[1].x, clip[1].y);
    ctx.lineTo(clip[2].x, clip[2].y);
    ctx.closePath();
    ctx.clip();
    ctx.setTransform(affine.a, affine.b, affine.c, affine.d, affine.e, affine.f);
    ctx.drawImage(texture, 0, 0);
    ctx.restore();
  }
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
  const cameraMatrix = cameraMatrixForCanvas(canvas.width, canvas.height, evaluated.camera);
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
    const rig = node.rigId ? scene.rigs.find((r) => r.id === node.rigId) : null;
    const evaluatedRig = rig ? evaluated.rigs[rig.id] : null;
    const skinnedMesh = evaluatedRig?.mesh;
    if (skinnedMesh && !skinnedMesh.bindPose && skinnedMesh.vertices.length > 0 && skinnedMesh.triangles.length > 0) {
      const opacity = Math.min(1, Math.max(0, ev.opacity));
      if (opacity < 0.999) {
        // Composite the skinned layer once so overlapping triangle edges do not
        // double-apply node opacity.
        const layer = document.createElement('canvas');
        layer.width = canvas.width;
        layer.height = canvas.height;
        const layerCtx = layer.getContext('2d');
        if (layerCtx) {
          drawSkinnedMeshToCanvas(layerCtx, layerCanvas, skinnedMesh, cameraMatrix, ev.worldMatrix);
          ctx.globalAlpha = opacity;
          ctx.setTransform(1, 0, 0, 1, 0, 0);
          ctx.drawImage(layer, 0, 0);
        } else {
          drawSkinnedMeshToCanvas(ctx, layerCanvas, skinnedMesh, cameraMatrix, ev.worldMatrix);
        }
      } else {
        drawSkinnedMeshToCanvas(ctx, layerCanvas, skinnedMesh, cameraMatrix, ev.worldMatrix);
      }
    } else {
      const m = multiplyMatrices(cameraMatrix, ev.worldMatrix);
      ctx.setTransform(m.a, m.b, m.c, m.d, m.e, m.f);
      ctx.drawImage(layerCanvas, 0, 0);
    }
    ctx.restore();
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  return canvas;
}

export interface AnimationFrameRenderOptions {
  /** Optional reusable target canvas (cleared and redrawn). */
  canvas?: HTMLCanvasElement;
  /** Optional reusable decoded source canvas. */
  sourceCanvas?: HTMLCanvasElement;
  /** Optional reusable layer canvas cache. */
  layerCache?: Map<string, HTMLCanvasElement>;
}

/** Render one evaluated frame for export without selection, pivot, rig or guide overlays. */
export function renderAnimationFrameCanvas(
  scene: AnimationScene,
  evaluated: EvaluatedState,
  assets: AnimationDerivedAsset[],
  source: { width: number; height: number; rgba: Uint8Array },
  options: AnimationFrameRenderOptions = {},
): HTMLCanvasElement {
  const canvas = options.canvas ?? document.createElement('canvas');
  canvas.width = scene.canvas.width;
  canvas.height = scene.canvas.height;
  const sourceCanvas = options.sourceCanvas ?? sourceCanvasFor(source);
  const layerCache = options.layerCache ?? new Map<string, HTMLCanvasElement>();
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
