import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { EditorAction, EditorState } from '../state/editorReducer';
import { computeImageView, pointerToImage, zoomAtPoint } from '../lib/canvasTransform';
import { clampZoom, wheelZoomFactor } from '../lib/zoom';
import { stampMask, strokeMask, tilesForRect, tileBounds, parseHexColor } from '../lib/maskEditor';
import { sampleDepth, stampDepth, strokeDepth } from '../lib/depthEditor';
import { composeScene } from '../lib/compositor';
import { captureTiles } from '../lib/maskEditor';
import type { DirtyRect } from '../lib/maskEditor';
import type { EditPatch, LayerScene, SceneLayer } from '../state/editing';
import {
  buildLayerPatchCommand,
  layerAlphaBaseMask,
  layerDepthBase,
  layerEffectiveAlpha,
  layerEffectivelyLocked,
  layerEffectivelyVisible,
  layerLocalInside,
  layerOriginalAlpha,
  layerOriginalDepth,
  layerPixelAlpha,
  worldToLayerLocal,
} from '../state/layerEditing';

export interface CursorInfo {
  x: number;
  y: number;
  inside: boolean;
  depth: number | null;
  zoom: number;
  layer?: {
    id: string;
    x: number;
    y: number;
    inside: boolean;
    invertible: boolean;
    alpha: number | null;
    depth: number | null;
  } | null;
}

interface Props {
  state: EditorState;
  dispatch: React.Dispatch<EditorAction>;
  onCursor: (info: CursorInfo | null) => void;
  onToast: (tone: 'info' | 'success' | 'warning' | 'error', message: string) => void;
}

type DragState =
  | { kind: 'pan'; startX: number; startY: number; originPanX: number; originPanY: number }
  | {
      kind: 'mask';
      last: { x: number; y: number };
      pointerId: number;
      original: Uint8Array;
      working: Uint8Array;
      beforeTiles: Map<string, Uint8Array>;
      dirtyTiles: Set<string>;
    }
  | {
      kind: 'depth';
      last: { x: number; y: number };
      pointerId: number;
      original: Uint8Array;
      working: Uint8Array;
      beforeTiles: Map<string, Uint8Array>;
      dirtyTiles: Set<string>;
      dw: number;
      dh: number;
    }
  | {
      kind: 'layer-alpha' | 'layer-depth';
      layerId: string;
      last: { x: number; y: number };
      pointerId: number;
      original: Uint8Array;
      working: Uint8Array;
      beforeTiles: Map<string, Uint8Array>;
      dirtyTiles: Set<string>;
      width: number;
      height: number;
    };

function rgbaCanvas(rgba: Uint8Array, width: number, height: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  const ctx = c.getContext('2d')!;
  const copy = new Uint8ClampedArray(width * height * 4);
  copy.set(rgba);
  const img = new ImageData(copy, width, height);
  ctx.putImageData(img, 0, 0);
  return c;
}

function hexToRgb(hex: string): [number, number, number] {
  return parseHexColor(hex);
}

export function EditorCanvas({ state, dispatch, onCursor, onToast }: Props) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;
  const [size, setSize] = useState({ w: 1, h: 1 });
  const sizeRef = useRef(size);
  sizeRef.current = size;
  const dragRef = useRef<DragState | null>(null);
  const cursorRef = useRef<{ x: number; y: number; inside: boolean } | null>(null);
  const rafRef = useRef(0);
  const sourceCanvasRef = useRef<{ key: string; canvas: HTMLCanvasElement } | null>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const overlayImageRef = useRef<ImageData | null>(null);
  const overlayKindRef = useRef<'mask' | 'depth' | null>(null);
  const boundaryCanvasRef = useRef<{ key: string; canvas: HTMLCanvasElement } | null>(null);
  const gapCanvasRef = useRef<{ key: string; canvas: HTMLCanvasElement } | null>(null);
  const layerLocalRef = useRef<{ key: string; canvas: HTMLCanvasElement; image: ImageData } | null>(null);
  const layerEdgeRef = useRef<{ key: string; canvas: HTMLCanvasElement } | null>(null);
  const layerPixelAlphaRef = useRef<{ layerId: string; revision: number | undefined; data: Uint8Array } | null>(null);

  const source = state.source;
  const width = source?.width ?? 1;
  const height = source?.height ?? 1;
  const mode = state.editorMode;

  const composite = useMemo(() => {
    if (!source) return null;
    return composeScene({
      scene: state.scene,
      sourceRgba: source.rgba,
      width: source.width,
      height: source.height,
      rawDepth: null,
      workingDepth: null,
      revisionKey: `canvas${state.editRevision}`,
    });
  }, [source, state.scene, state.editRevision]);

  const selectedSceneLayer = useMemo(
    () => state.scene.layers.find((l) => l.id === state.selectedLayerId) ?? null,
    [state.scene, state.selectedLayerId],
  );

  const isolatedComposite = useMemo(() => {
    if (!source || !selectedSceneLayer) return null;
    const isolatedScene: LayerScene = { version: 1, groups: [], layers: [selectedSceneLayer] };
    return composeScene({
      scene: isolatedScene,
      sourceRgba: source.rgba,
      width: source.width,
      height: source.height,
      rawDepth: null,
      workingDepth: null,
      revisionKey: `isolate${state.editRevision}:${selectedSceneLayer.id}`,
    });
  }, [source, selectedSceneLayer, state.editRevision]);

  // Resize observer for the canvas host.
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const update = () => {
      const w = Math.max(1, host.clientWidth);
      const h = Math.max(1, host.clientHeight);
      setSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(host);
    return () => ro.disconnect();
  }, []);

  const ensureOverlay = useCallback((kind: 'mask' | 'depth', w: number, h: number): ImageData => {
    if (
      overlayKindRef.current !== kind ||
      !overlayCanvasRef.current ||
      !overlayImageRef.current ||
      overlayImageRef.current.width !== w ||
      overlayImageRef.current.height !== h
    ) {
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      overlayCanvasRef.current = c;
      overlayImageRef.current = c.getContext('2d')!.createImageData(w, h);
      overlayKindRef.current = kind;
    }
    return overlayImageRef.current;
  }, []);

  const writeMaskOverlayRect = useCallback(
    (data: Uint8Array, rect: DirtyRect) => {
      const img = ensureOverlay('mask', width, height);
      const c = overlayCanvasRef.current!;
      const ctx = c.getContext('2d')!;
      const [r, g, b] = hexToRgb(stateRef.current.maskTool.overlayColor);
      const x0 = Math.max(0, rect.x),
        y0 = Math.max(0, rect.y);
      const x1 = Math.min(width, rect.x + rect.w),
        y1 = Math.min(height, rect.y + rect.h);
      if (x1 <= x0 || y1 <= y0) return;
      const px = img.data;
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const i = y * width + x;
          const o = i * 4;
          px[o] = r;
          px[o + 1] = g;
          px[o + 2] = b;
          px[o + 3] = data[i];
        }
      }
      ctx.putImageData(img, 0, 0, x0, y0, x1 - x0, y1 - y0);
    },
    [ensureOverlay, width, height],
  );

  const writeDepthOverlayRect = useCallback(
    (data: Uint8Array, rect: DirtyRect, dw = width, dh = height) => {
      const img = ensureOverlay('depth', width, height);
      const c = overlayCanvasRef.current!;
      const ctx = c.getContext('2d')!;
      const mode = stateRef.current.editOverlays.depthView;
      const x0 = Math.max(0, rect.x),
        y0 = Math.max(0, rect.y);
      const x1 = Math.min(width, rect.x + rect.w),
        y1 = Math.min(height, rect.y + rect.h);
      if (x1 <= x0 || y1 <= y0) return;
      const px = img.data;
      const sample = (sx: number, sy: number): number => {
        if (dw === width && dh === height) return data[sy * dw + sx];
        const dx = Math.min(dw - 1, Math.max(0, Math.floor(((sx + 0.5) * dw) / width)));
        const dy = Math.min(dh - 1, Math.max(0, Math.floor(((sy + 0.5) * dh) / height)));
        return data[dy * dw + dx];
      };
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const i = y * width + x;
          const o = i * 4;
          const val = sample(x, y);
          if (mode === 'nearfar') {
            const d = val / 255;
            px[o] = 40 + d * 215;
            px[o + 1] = 180 - Math.abs(d - 0.5) * 220;
            px[o + 2] = 230 - d * 210;
            px[o + 3] = 255;
          } else if (mode === 'edges') {
            const right = sample(Math.min(width - 1, x + 1), y);
            const down = sample(x, Math.min(height - 1, y + 1));
            const edge = Math.min(1, (Math.abs(val - right) + Math.abs(val - down)) / 48);
            px[o] = 30 + edge * 225;
            px[o + 1] = 40 + (val / 255) * 80 + edge * 120;
            px[o + 2] = 50 + (val / 255) * 140;
            px[o + 3] = 255;
          } else {
            px[o] = val;
            px[o + 1] = val;
            px[o + 2] = val;
            px[o + 3] = 255;
          }
        }
      }
      ctx.putImageData(img, 0, 0, x0, y0, x1 - x0, y1 - y0);
    },
    [ensureOverlay, width, height],
  );

  const ensureLayerLocal = useCallback((key: string, w: number, h: number) => {
    if (
      !layerLocalRef.current ||
      layerLocalRef.current.key !== key ||
      layerLocalRef.current.canvas.width !== w ||
      layerLocalRef.current.canvas.height !== h
    ) {
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const ctx = c.getContext('2d')!;
      layerLocalRef.current = { key, canvas: c, image: ctx.createImageData(w, h) };
    }
    return layerLocalRef.current;
  }, []);

  const writeLayerLocalPixels = useCallback(
    (kind: 'alpha' | 'depth', data: Uint8Array, rect: DirtyRect, mode: 'depth' | 'nearfar' | 'edges', pixelAlpha?: Uint8Array) => {
      const ref = layerLocalRef.current;
      if (!ref) return;
      const w = ref.canvas.width;
      const h = ref.canvas.height;
      const x0 = Math.max(0, Math.floor(rect.x));
      const y0 = Math.max(0, Math.floor(rect.y));
      const x1 = Math.min(w, Math.ceil(rect.x + rect.w));
      const y1 = Math.min(h, Math.ceil(rect.y + rect.h));
      if (x1 <= x0 || y1 <= y0) return;
      const px = ref.image.data;
      const at = (x: number, y: number) => data[Math.min(h - 1, Math.max(0, y)) * w + Math.min(w - 1, Math.max(0, x))];
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const i = y * w + x;
          const o = i * 4;
          const raw = at(x, y);
          if (kind === 'alpha') {
            const val = pixelAlpha ? Math.round((pixelAlpha[i] * raw) / 255) : raw;
            px[o] = val;
            px[o + 1] = val;
            px[o + 2] = val;
          } else if (mode === 'nearfar') {
            const d = raw / 255;
            px[o] = 40 + d * 215;
            px[o + 1] = 180 - Math.abs(d - 0.5) * 220;
            px[o + 2] = 230 - d * 210;
          } else if (mode === 'edges') {
            const right = at(x + 1, y);
            const down = at(x, y + 1);
            const edge = Math.min(1, (Math.abs(raw - right) + Math.abs(raw - down)) / 48);
            px[o] = 30 + edge * 225;
            px[o + 1] = 40 + (raw / 255) * 80 + edge * 120;
            px[o + 2] = 50 + (raw / 255) * 140;
          } else {
            px[o] = raw;
            px[o + 1] = raw;
            px[o + 2] = raw;
          }
          px[o + 3] = 255;
        }
      }
      const ctx = ref.canvas.getContext('2d')!;
      ctx.putImageData(ref.image, 0, 0, x0, y0, x1 - x0, y1 - y0);
    },
    [],
  );

  const writeLayerLocalFull = useCallback(
    (kind: 'alpha' | 'depth', data: Uint8Array, key: string) => {
      const w = width;
      const h = height;
      const ref = ensureLayerLocal(key, w, h);
      // Clear stale pixels when switching buffers.
      ref.image.data.fill(0);
      writeLayerLocalPixels(kind, data, { x: 0, y: 0, w, h }, stateRef.current.editOverlays.depthView);
    },
    [ensureLayerLocal, writeLayerLocalPixels, width, height],
  );

  const drawLayerTransformed = (
    ctx: CanvasRenderingContext2D,
    canvas: HTMLCanvasElement,
    layer: Pick<SceneLayer, 'transform'>,
    v: { offsetX: number; offsetY: number; scale: number },
    w: number,
    h: number,
  ) => {
    const t = layer.transform;
    if (!Number.isFinite(t.scale) || Math.abs(t.scale) < 1e-4) return;
    const theta = (t.rotation * Math.PI) / 180;
    const cos = Math.cos(theta);
    const sin = Math.sin(theta);
    const cx = w / 2;
    const cy = h / 2;
    const A = v.scale * t.scale * cos;
    const B = -v.scale * t.scale * sin;
    const C = v.scale * t.scale * sin;
    const D = v.scale * t.scale * cos;
    const e = v.offsetX + v.scale * (cx + t.x) - A * cx - B * cy;
    const f = v.offsetY + v.scale * (cy + t.y) - C * cx - D * cy;
    ctx.save();
    ctx.transform(A, C, B, D, e, f);
    ctx.drawImage(canvas, 0, 0, w, h);
    ctx.restore();
  };

  const draw = useCallback(() => {
    rafRef.current = 0;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const s = stateRef.current;
    const src = s.source;
    if (!src) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = sizeRef.current.w,
      h = sizeRef.current.h;
    const pxW = Math.max(1, Math.round(w * dpr)),
      pxH = Math.max(1, Math.round(h * dpr));
    if (canvas.width !== pxW || canvas.height !== pxH) {
      canvas.width = pxW;
      canvas.height = pxH;
    }
    const ctx = canvas.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const v = computeImageView(w, h, src.width, src.height, s.editView.zoom, s.editView.panX, s.editView.panY);

    // Chosen preview background.
    if (s.editOverlays.previewBackground === 'solid') {
      ctx.fillStyle = s.editOverlays.solidColor;
      ctx.fillRect(v.offsetX, v.offsetY, v.dispW, v.dispH);
    } else if (s.editOverlays.previewBackground === 'dark') {
      ctx.fillStyle = '#0b0e13';
      ctx.fillRect(v.offsetX, v.offsetY, v.dispW, v.dispH);
    } else if (s.editOverlays.previewBackground === 'light') {
      ctx.fillStyle = '#f4f6f9';
      ctx.fillRect(v.offsetX, v.offsetY, v.dispW, v.dispH);
    }

    // Base image. Default scene uses original source bytes; layer modes use composite.
    const isMask = s.editorMode === 'mask';
    const isDepth = s.editorMode === 'depth';
    const isLayers = s.editorMode === 'layers';
    const isLayer = s.editorMode === 'layer';
    let baseRgba = src.rgba;
    if (isLayer) {
      const isolated = s.layerEdit.preview === 'composite' && s.layerEdit.isolate;
      baseRgba = (isolated ? isolatedComposite?.rgba : composite?.rgba) ?? src.rgba;
    } else if (isLayers && composite) baseRgba = composite.rgba;
    const baseKey = isLayer
      ? `layerbase:${s.layerEdit.preview}:${s.layerEdit.isolate}:${s.editRevision}:${s.scene.layers.length}:${s.selectedLayerId}`
      : isLayers
        ? `composite:${s.editRevision}:${s.scene.layers.length}:${s.selectedLayerId}`
        : `source:${src.sha256}`;
    if (!sourceCanvasRef.current || sourceCanvasRef.current.key !== baseKey || sourceCanvasRef.current.canvas.width !== src.width) {
      sourceCanvasRef.current = { key: baseKey, canvas: rgbaCanvas(baseRgba, src.width, src.height) };
    }
    ctx.imageSmoothingEnabled = s.editView.zoom < 3;
    ctx.drawImage(sourceCanvasRef.current.canvas, v.offsetX, v.offsetY, v.dispW, v.dispH);

    // Mask overlay / preview. While a stroke is live the dirty-rect path in
    // pointer handlers updates the overlay canvas directly (partial uploads).
    if (isMask) {
      const maskBuf = s.maskEdited;
      const dragging = dragRef.current?.kind === 'mask';
      if (maskBuf && s.editOverlays.showMask) {
        if (!dragging) {
          const key = `${s.editRevision}:${s.maskTool.overlayColor}:${maskBuf.length}`;
          const sameSize =
            overlayCanvasRef.current &&
            overlayCanvasRef.current.width === src.width &&
            overlayCanvasRef.current.height === src.height &&
            overlayKindRef.current === 'mask';
          const keySame = sameSize && (overlayCanvasRef.current as unknown as { _key?: string })?._key === key;
          if (!keySame) {
            ensureOverlay('mask', src.width, src.height);
            writeMaskOverlayRect(maskBuf, { x: 0, y: 0, w: src.width, h: src.height });
            (overlayCanvasRef.current as unknown as { _key?: string })._key = key;
          }
        }
        if (overlayCanvasRef.current && overlayKindRef.current === 'mask') {
          ctx.save();
          ctx.globalAlpha = s.editOverlays.overlayOpacity;
          ctx.drawImage(overlayCanvasRef.current, v.offsetX, v.offsetY, v.dispW, v.dispH);
          ctx.restore();
        }
      }
    }

    // Depth overlay.
    if (isDepth) {
      const baseDepth = s.workingDepth ?? s.depthRaw?.data ?? null;
      const dragging = dragRef.current?.kind === 'depth';
      if (baseDepth && s.editOverlays.showDepth) {
        const dw = s.depthRaw?.width ?? src.width,
          dh = s.depthRaw?.height ?? src.height;
        if (!dragging) {
          const key = `${s.editRevision}:${s.editOverlays.depthView}:${s.workingDepth ? 'w' : 'r'}:${baseDepth.length}:${dw}x${dh}`;
          const sameSize =
            overlayCanvasRef.current &&
            overlayCanvasRef.current.width === src.width &&
            overlayCanvasRef.current.height === src.height &&
            overlayKindRef.current === 'depth';
          const keySame = sameSize && (overlayCanvasRef.current as unknown as { _key?: string })?._key === key;
          if (!keySame) {
            ensureOverlay('depth', src.width, src.height);
            writeDepthOverlayRect(baseDepth, { x: 0, y: 0, w: src.width, h: src.height }, dw, dh);
            (overlayCanvasRef.current as unknown as { _key?: string })._key = key;
          }
        }
        if (overlayCanvasRef.current && overlayKindRef.current === 'depth') {
          ctx.save();
          ctx.globalAlpha = s.editOverlays.overlayOpacity;
          ctx.drawImage(overlayCanvasRef.current, v.offsetX, v.offsetY, v.dispW, v.dispH);
          ctx.restore();
        }
      }
    }

    // Layer-local editing preview (alpha matte / local depth) transformed by the selected layer.
    if (isLayer && selectedSceneLayer) {
      const targetPreview = s.layerEdit.preview;
      const drag = dragRef.current;
      if (targetPreview === 'alpha' || targetPreview === 'depth') {
        const kind = targetPreview;
        const activeLayerDrag =
          drag !== null &&
          (drag.kind === 'layer-alpha' || drag.kind === 'layer-depth') &&
          drag.kind === `layer-${kind}` &&
          drag.layerId === selectedSceneLayer.id;
        const readingRaw = s.layerEdit.showRaw && !activeLayerDrag;
        const localKey = `ll:${selectedSceneLayer.id}:${kind}:${readingRaw ? 'raw' : 'edited'}:${s.editRevision}:${kind === 'depth' ? s.editOverlays.depthView : ''}`;
        if (!activeLayerDrag) {
          let buffer: Uint8Array;
          if (kind === 'alpha') {
            buffer = readingRaw
              ? layerOriginalAlpha(selectedSceneLayer, src.rgba, src.width, src.height)
              : layerEffectiveAlpha(selectedSceneLayer, src.rgba, src.width, src.height);
          } else if (readingRaw) {
            const rawDepth = layerOriginalDepth(selectedSceneLayer);
            buffer = rawDepth ?? new Uint8Array(src.width * src.height).fill(128);
          } else {
            buffer = layerDepthBase(selectedSceneLayer, src.width, src.height);
          }
          if (!layerLocalRef.current || layerLocalRef.current.key !== localKey) {
            writeLayerLocalFull(kind, buffer, localKey);
          }
        }
        if (layerLocalRef.current) {
          // Dim the underlying composite so alpha/depth values are unambiguous.
          ctx.save();
          ctx.fillStyle = 'rgba(8,11,16,0.72)';
          ctx.fillRect(v.offsetX, v.offsetY, v.dispW, v.dispH);
          ctx.restore();
          drawLayerTransformed(ctx, layerLocalRef.current.canvas, selectedSceneLayer, v, src.width, src.height);
        }
      }
      if (s.layerEdit.showEdges) {
        const edgeKey = `le:${selectedSceneLayer.id}:${s.editRevision}:${s.layerEdit.showRaw ? 'r' : 'e'}:${s.selectedLayerId}`;
        if (!layerEdgeRef.current || layerEdgeRef.current.key !== edgeKey) {
          const alpha = s.layerEdit.showRaw
            ? layerOriginalAlpha(selectedSceneLayer, src.rgba, src.width, src.height)
            : layerEffectiveAlpha(selectedSceneLayer, src.rgba, src.width, src.height);
          const c = document.createElement('canvas');
          c.width = src.width;
          c.height = src.height;
          const ectx = c.getContext('2d')!;
          const eimg = ectx.createImageData(src.width, src.height);
          for (let y = 0; y < src.height; y++) {
            for (let x = 0; x < src.width; x++) {
              const i = y * src.width + x;
              const active = alpha[i] > 16;
              if (!active) continue;
              const edge =
                (x > 0 && alpha[i - 1] > 16 !== active) ||
                (x < src.width - 1 && alpha[i + 1] > 16 !== active) ||
                (y > 0 && alpha[i - src.width] > 16 !== active) ||
                (y < src.height - 1 && alpha[i + src.width] > 16 !== active);
              if (!edge) continue;
              const o = i * 4;
              eimg.data[o] = 89;
              eimg.data[o + 1] = 212;
              eimg.data[o + 2] = 255;
              eimg.data[o + 3] = 235;
            }
          }
          ectx.putImageData(eimg, 0, 0);
          layerEdgeRef.current = { key: edgeKey, canvas: c };
        }
        drawLayerTransformed(ctx, layerEdgeRef.current.canvas, selectedSceneLayer, v, src.width, src.height);
      }
    }

    // Layers mode: selected layer boundary + disocclusion/gap diagnostics.
    if (isLayers && s.editOverlays.showSelectedBoundary) {
      const selected = s.scene.layers.find((l) => l.id === s.selectedLayerId);
      if (selected && selected.mask) {
        const bkey = `b:${selected.id}:${s.editRevision}`;
        if (!boundaryCanvasRef.current || boundaryCanvasRef.current.key !== bkey) {
          const c = document.createElement('canvas');
          c.width = src.width;
          c.height = src.height;
          const bctx = c.getContext('2d')!;
          const bimg = bctx.createImageData(src.width, src.height);
          const m = selected.mask;
          const [r, g, b] = hexToRgb('#59d4ff');
          for (let y = 0; y < src.height; y++) {
            for (let x = 0; x < src.width; x++) {
              const i = y * src.width + x;
              const v0 = m[i] > 16;
              const edge =
                (x > 0 && m[i - 1] > 16 !== v0) ||
                (x < src.width - 1 && m[i + 1] > 16 !== v0) ||
                (y > 0 && m[i - src.width] > 16 !== v0) ||
                (y < src.height - 1 && m[i + src.width] > 16 !== v0);
              if (edge) {
                const o = i * 4;
                bimg.data[o] = r;
                bimg.data[o + 1] = g;
                bimg.data[o + 2] = b;
                bimg.data[o + 3] = 230;
              }
            }
          }
          bctx.putImageData(bimg, 0, 0);
          boundaryCanvasRef.current = { key: bkey, canvas: c };
        }
        ctx.drawImage(boundaryCanvasRef.current.canvas, v.offsetX, v.offsetY, v.dispW, v.dispH);
      }
    }

    if (isLayers && s.editOverlays.showGapOverlay && composite && !composite.isDefault) {
      const gkey = `g:${s.editRevision}:${s.scene.layers.length}`;
      if (!gapCanvasRef.current || gapCanvasRef.current.key !== gkey) {
        const c = document.createElement('canvas');
        c.width = src.width;
        c.height = src.height;
        const gctx = c.getContext('2d')!;
        const gimg = gctx.createImageData(src.width, src.height);
        for (let i = 0; i < src.width * src.height; i++) {
          const srcA = src.rgba[i * 4 + 3];
          const outA = composite.rgba[i * 4 + 3];
          // Opaque source areas that became transparent after layer manipulation.
          if (srcA > 128 && outA < 128) {
            const o = i * 4;
            gimg.data[o] = 245;
            gimg.data[o + 1] = 165;
            gimg.data[o + 2] = 36;
            gimg.data[o + 3] = 170;
          }
        }
        gctx.putImageData(gimg, 0, 0);
        gapCanvasRef.current = { key: gkey, canvas: c };
      }
      ctx.drawImage(gapCanvasRef.current.canvas, v.offsetX, v.offsetY, v.dispW, v.dispH);
    }

    // Brush cursor ring.
    const cur = cursorRef.current;
    if (
      cur &&
      cur.inside &&
      (isMask ||
        (isDepth && s.depthTool.mode !== 'sample') ||
        (isLayer && !(s.layerEdit.target === 'depth' && s.depthTool.mode === 'sample')))
    ) {
      const layerTool = isLayer ? (s.layerEdit.target === 'alpha' ? s.maskTool : s.depthTool) : null;
      const toolSize = isLayer ? layerTool!.size : isMask ? s.maskTool.size : s.depthTool.size;
      const layerScale = isLayer && selectedSceneLayer ? Math.abs(selectedSceneLayer.transform.scale) : 1;
      const radius = Math.max(1.5, (toolSize / 2) * layerScale * v.scale);
      ctx.save();
      ctx.strokeStyle = isLayer
        ? s.layerEdit.target === 'alpha'
          ? s.maskTool.overlayColor
          : '#59d4ff'
        : isMask
          ? s.maskTool.overlayColor
          : '#ffffff';
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.arc(v.offsetX + cur.x * v.scale, v.offsetY + cur.y * v.scale, radius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }, [
    composite,
    isolatedComposite,
    selectedSceneLayer,
    ensureOverlay,
    writeMaskOverlayRect,
    writeDepthOverlayRect,
    writeLayerLocalFull,
    ensureLayerLocal,
  ]);

  const scheduleDraw = useCallback(() => {
    if (rafRef.current) return;
    rafRef.current = requestAnimationFrame(draw);
  }, [draw]);

  // Redraw whenever state relevant to canvas changes.
  useEffect(() => {
    scheduleDraw();
  }, [
    state.source,
    state.editorMode,
    state.editRevision,
    state.editView,
    state.editOverlays,
    state.maskEdited,
    state.workingDepth,
    state.maskTool.overlayColor,
    state.maskTool.size,
    state.depthTool.size,
    state.depthTool.mode,
    state.layerEdit,
    state.selectedLayerId,
    state.scene,
    size,
    composite,
    isolatedComposite,
    scheduleDraw,
  ]);

  useEffect(
    () => () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    },
    [],
  );

  const localPoint = (e: React.PointerEvent): { x: number; y: number } => {
    const rect = canvasRef.current!.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };

  const toImage = (lx: number, ly: number) =>
    pointerToImage(
      lx,
      ly,
      sizeRef.current.w,
      sizeRef.current.h,
      width,
      height,
      stateRef.current.editView.zoom,
      stateRef.current.editView.panX,
      stateRef.current.editView.panY,
    );

  const updateCursor = useCallback(
    (img: { x: number; y: number; inside: boolean }) => {
      cursorRef.current = img;
      const s = stateRef.current;
      let depth: number | null = null;
      if (s.depthRaw) {
        const dw = s.depthRaw.width,
          dh = s.depthRaw.height;
        const dx = Math.floor(img.x * (dw / Math.max(1, s.source?.width ?? 1)));
        const dy = Math.floor(img.y * (dh / Math.max(1, s.source?.height ?? 1)));
        depth = sampleDepth(s.workingDepth ?? s.depthRaw.data, dw, dh, dx, dy);
      }
      let layerInfo: CursorInfo['layer'] = null;
      if (s.editorMode === 'layer' && s.source) {
        const layer = s.scene.layers.find((l) => l.id === s.selectedLayerId);
        if (layer) {
          const local = worldToLayerLocal(layer, s.source.width, s.source.height, img);
          const invertible = local !== null;
          const inside = layerLocalInside(local, s.source.width, s.source.height);
          let alpha: number | null = null;
          let localDepth: number | null = null;
          if (local && inside) {
            const xi = Math.floor(local.x);
            const yi = Math.floor(local.y);
            const i = yi * s.source.width + xi;
            const pixels =
              layer.derivedRgba && layer.derivedRgba.length === s.source.width * s.source.height * 4 ? layer.derivedRgba : s.source.rgba;
            const pixelAlpha = pixels[i * 4 + 3];
            const maskValue = layer.mask ? layer.mask[i] : 255;
            alpha = Math.round((pixelAlpha * maskValue) / 255);
            localDepth = layer.layerDepth ? layer.layerDepth[i] : null;
          }
          layerInfo = { id: layer.id, x: local?.x ?? img.x, y: local?.y ?? img.y, inside, invertible, alpha, depth: localDepth };
        }
      }
      onCursor({ x: img.x, y: img.y, inside: img.inside, depth, zoom: s.editView.zoom, layer: layerInfo });
    },
    [onCursor],
  );

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const s = stateRef.current;
    const src = s.source;
    if (!src) return;
    const lp = localPoint(e);
    const img = toImage(lp.x, lp.y);
    const panIntent = e.button === 1 || e.button === 2 || (e.button === 0 && (e.altKey || e.currentTarget.dataset.space === '1'));
    if (panIntent) {
      dragRef.current = { kind: 'pan', startX: lp.x, startY: lp.y, originPanX: s.editView.panX, originPanY: s.editView.panY };
      e.currentTarget.setPointerCapture(e.pointerId);
      e.preventDefault();
      return;
    }
    if (e.button !== 0) return;
    if (s.editorMode === 'mask') {
      if (!s.maskEdited || !img.inside) return;
      const working = new Uint8Array(s.maskEdited);
      const rect = stampMask(working, src.width, src.height, img.x, img.y, s.maskTool);
      const beforeTiles = new Map<string, Uint8Array>();
      const dirtyTiles = new Set<string>();
      if (rect) {
        const keys = tilesForRect(rect);
        const keySet = new Set(keys.map((k) => `${k.tx},${k.ty}`));
        for (const [k, v] of captureTiles(s.maskEdited, src.width, src.height, keySet)) beforeTiles.set(k, v);
        for (const k of keySet) dirtyTiles.add(k);
      }
      dragRef.current = {
        kind: 'mask',
        last: { x: img.x, y: img.y },
        pointerId: e.pointerId,
        original: s.maskEdited,
        working,
        beforeTiles,
        dirtyTiles,
      };
      e.currentTarget.setPointerCapture(e.pointerId);
      cursorRef.current = img;
      updateCursor(img);
      if (rect) {
        const sameOverlay =
          overlayCanvasRef.current &&
          overlayKindRef.current === 'mask' &&
          overlayCanvasRef.current.width === src.width &&
          overlayCanvasRef.current.height === src.height;
        if (!sameOverlay) {
          ensureOverlay('mask', src.width, src.height);
          writeMaskOverlayRect(working, { x: 0, y: 0, w: src.width, h: src.height });
        }
        writeMaskOverlayRect(working, rect);
      }
      scheduleDraw();
      return;
    }
    if (s.editorMode === 'depth') {
      if (!s.depthRaw || !img.inside) return;
      const dw = s.depthRaw.width,
        dh = s.depthRaw.height;
      const sx = dw / src.width,
        sy = dh / src.height;
      const px = img.x * sx,
        py = img.y * sy;
      const baseDepth = s.workingDepth ?? s.depthRaw.data;
      if (s.depthTool.mode === 'sample') {
        const val = sampleDepth(baseDepth, dw, dh, px, py);
        if (val !== null) {
          dispatch({ type: 'SET_DEPTH_TOOL', patch: { value: val } });
          onToast('info', `Sampled depth ${val} at (${Math.floor(img.x)}, ${Math.floor(img.y)}). Set-tool now uses ${val}.`);
        }
        return;
      }
      const working = new Uint8Array(baseDepth);
      const rect = stampDepth(working, s.depthRaw.data, src.rgba, s.maskEdited, dw, dh, px, py, {
        ...s.depthTool,
        size: s.depthTool.size * ((sx + sy) / 2),
      });
      const beforeTiles = new Map<string, Uint8Array>();
      const dirtyTiles = new Set<string>();
      if (rect) {
        const keys = tilesForRect(rect);
        const keySet = new Set(keys.map((k) => `${k.tx},${k.ty}`));
        for (const [k, v] of captureTiles(baseDepth, dw, dh, keySet)) beforeTiles.set(k, v);
        for (const k of keySet) dirtyTiles.add(k);
      }
      dragRef.current = {
        kind: 'depth',
        last: { x: px, y: py },
        pointerId: e.pointerId,
        original: baseDepth,
        working,
        beforeTiles,
        dirtyTiles,
        dw,
        dh,
      };
      e.currentTarget.setPointerCapture(e.pointerId);
      cursorRef.current = img;
      updateCursor(img);
      if (rect) {
        if (dw === src.width && dh === src.height) {
          if (!(
            overlayCanvasRef.current &&
            overlayKindRef.current === 'depth' &&
            overlayCanvasRef.current.width === src.width &&
            overlayCanvasRef.current.height === src.height
          )) {
            ensureOverlay('depth', src.width, src.height);
            writeDepthOverlayRect(working, { x: 0, y: 0, w: src.width, h: src.height });
          }
          writeDepthOverlayRect(working, rect);
        } else {
          scheduleDraw();
        }
      }
      scheduleDraw();
      return;
    }
    if (s.editorMode === 'layer') {
      const layer = s.scene.layers.find((l) => l.id === s.selectedLayerId);
      if (!layer) return;
      if (layer.kind === 'source' || layer.id === 'source') {
        onToast('info', 'Original composite is immutable. Select an imported or cutout layer to edit its alpha/depth.');
        return;
      }
      if (layerEffectivelyLocked(s.scene, layer)) {
        onToast('warning', `Layer “${layer.name}” or its parent group is locked. Unlock it before painting.`);
        return;
      }
      if (!layerEffectivelyVisible(s.scene, layer)) {
        onToast('warning', `Layer “${layer.name}” is hidden (directly or by a parent group). Show it before painting.`);
        return;
      }
      const local = worldToLayerLocal(layer, src.width, src.height, img);
      if (!local || !layerLocalInside(local, src.width, src.height)) return;
      const target = s.layerEdit.target;
      if (target === 'alpha') {
        const original = layerAlphaBaseMask(layer, src.width, src.height);
        const working = new Uint8Array(original);
        const rect = stampMask(working, src.width, src.height, local.x, local.y, s.maskTool);
        const beforeTiles = new Map<string, Uint8Array>();
        const dirtyTiles = new Set<string>();
        if (rect) {
          const keys = tilesForRect(rect);
          const keySet = new Set(keys.map((k) => `${k.tx},${k.ty}`));
          for (const [k, v] of captureTiles(original, src.width, src.height, keySet)) beforeTiles.set(k, v);
          for (const k of keySet) dirtyTiles.add(k);
        }
        dragRef.current = {
          kind: 'layer-alpha',
          layerId: layer.id,
          last: { x: local.x, y: local.y },
          pointerId: e.pointerId,
          original,
          working,
          beforeTiles,
          dirtyTiles,
          width: src.width,
          height: src.height,
        };
        e.currentTarget.setPointerCapture(e.pointerId);
        cursorRef.current = img;
        updateCursor(img);
        const pixelAlpha = layerPixelAlpha(layer, src.rgba, src.width, src.height);
        layerPixelAlphaRef.current = { layerId: layer.id, revision: layer.editRevision, data: pixelAlpha };
        ensureLayerLocal(`drag:${layer.id}:alpha`, src.width, src.height);
        layerLocalRef.current!.image.data.fill(0);
        writeLayerLocalPixels('alpha', working, { x: 0, y: 0, w: src.width, h: src.height }, s.editOverlays.depthView, pixelAlpha);
        scheduleDraw();
        return;
      }
      const original = layerDepthBase(layer, src.width, src.height);
      if (s.depthTool.mode === 'sample') {
        const val = sampleDepth(original, src.width, src.height, local.x, local.y);
        if (val !== null) {
          dispatch({ type: 'SET_DEPTH_TOOL', patch: { value: val } });
          onToast(
            'info',
            `Sampled layer-local depth ${val} at local (${local.x.toFixed(1)}, ${local.y.toFixed(1)}). Bright = near. Set/Fill now use ${val}; layer z-offset stays independent.`,
          );
        }
        return;
      }
      const working = new Uint8Array(original);
      const protectMask = layerEffectiveAlpha(layer, src.rgba, src.width, src.height);
      const rect = stampDepth(
        working,
        layerOriginalDepth(layer),
        src.rgba,
        protectMask,
        src.width,
        src.height,
        local.x,
        local.y,
        s.depthTool,
      );
      const beforeTiles = new Map<string, Uint8Array>();
      const dirtyTiles = new Set<string>();
      if (rect) {
        const keys = tilesForRect(rect);
        const keySet = new Set(keys.map((k) => `${k.tx},${k.ty}`));
        for (const [k, v] of captureTiles(original, src.width, src.height, keySet)) beforeTiles.set(k, v);
        for (const k of keySet) dirtyTiles.add(k);
      }
      dragRef.current = {
        kind: 'layer-depth',
        layerId: layer.id,
        last: { x: local.x, y: local.y },
        pointerId: e.pointerId,
        original,
        working,
        beforeTiles,
        dirtyTiles,
        width: src.width,
        height: src.height,
      };
      e.currentTarget.setPointerCapture(e.pointerId);
      cursorRef.current = img;
      updateCursor(img);
      ensureLayerLocal(`drag:${layer.id}:depth`, src.width, src.height);
      layerLocalRef.current!.image.data.fill(0);
      writeLayerLocalPixels('depth', working, { x: 0, y: 0, w: src.width, h: src.height }, s.editOverlays.depthView);
      scheduleDraw();
      return;
    }
    if (s.editorMode === 'layers') {
      // Select topmost effectively visible layer whose transformed local alpha covers the click.
      if (img.inside) {
        for (let i = s.scene.layers.length - 1; i >= 0; i--) {
          const layer = s.scene.layers[i];
          if (!layerEffectivelyVisible(s.scene, layer)) continue;
          const local = worldToLayerLocal(layer, src.width, src.height, img);
          if (!local || !layerLocalInside(local, src.width, src.height)) continue;
          const xi = Math.floor(local.x);
          const yi = Math.floor(local.y);
          const pi = yi * src.width + xi;
          const maskValue = layer.mask ? layer.mask[pi] : 255;
          const pixels = layer.kind === 'source' || layer.id === 'source' ? src.rgba : (layer.derivedRgba ?? src.rgba);
          const effectiveAlpha = (pixels[pi * 4 + 3] * maskValue) / 255;
          if (effectiveAlpha > 16) {
            dispatch({ type: 'SELECT_LAYER', id: layer.id });
            break;
          }
        }
      }
    }
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const s = stateRef.current;
    const src = s.source;
    if (!src) return;
    const lp = localPoint(e);
    const img = toImage(lp.x, lp.y);
    const drag = dragRef.current;
    if (drag?.kind === 'pan') {
      dispatch({
        type: 'SET_EDIT_VIEW',
        view: { panX: drag.originPanX + (lp.x - drag.startX), panY: drag.originPanY + (lp.y - drag.startY) },
      });
      updateCursor(img);
      return;
    }
    if (drag?.kind === 'layer-alpha' || drag?.kind === 'layer-depth') {
      const layer = s.scene.layers.find((l) => l.id === drag.layerId);
      const local = layer ? worldToLayerLocal(layer, src.width, src.height, img) : null;
      if (layer && local) {
        const cur = {
          x: Math.max(0, Math.min(src.width, local.x)),
          y: Math.max(0, Math.min(src.height, local.y)),
        };
        if (Math.hypot(cur.x - drag.last.x, cur.y - drag.last.y) > 0.01) {
          let rect: DirtyRect | null = null;
          let pixelAlpha: Uint8Array | undefined;
          if (drag.kind === 'layer-alpha') {
            rect = strokeMask(drag.working, src.width, src.height, drag.last, cur, s.maskTool);
            if (
              !layerPixelAlphaRef.current ||
              layerPixelAlphaRef.current.layerId !== layer.id ||
              layerPixelAlphaRef.current.revision !== layer.editRevision
            ) {
              layerPixelAlphaRef.current = {
                layerId: layer.id,
                revision: layer.editRevision,
                data: layerPixelAlpha(layer, src.rgba, src.width, src.height),
              };
            }
            pixelAlpha = layerPixelAlphaRef.current.data;
          } else {
            rect = strokeDepth(
              drag.working,
              layerOriginalDepth(layer),
              src.rgba,
              layerEffectiveAlpha(layer, src.rgba, src.width, src.height),
              src.width,
              src.height,
              drag.last,
              cur,
              s.depthTool,
            );
          }
          if (rect) {
            const keys = tilesForRect(rect);
            const missing = keys.filter((k) => !drag.beforeTiles.has(`${k.tx},${k.ty}`));
            if (missing.length > 0) {
              const before = captureTiles(drag.original, drag.width, drag.height, new Set(missing.map((k) => `${k.tx},${k.ty}`)));
              for (const [k, v] of before) drag.beforeTiles.set(k, v);
            }
            for (const k of keys) drag.dirtyTiles.add(`${k.tx},${k.ty}`);
            if (layerLocalRef.current) {
              writeLayerLocalPixels(
                drag.kind === 'layer-alpha' ? 'alpha' : 'depth',
                drag.working,
                rect,
                s.editOverlays.depthView,
                pixelAlpha,
              );
            }
          }
          drag.last = cur;
        }
      }
      cursorRef.current = img;
      updateCursor(img);
      scheduleDraw();
      return;
    }
    if (drag?.kind === 'mask') {
      const cur = { x: Math.max(0, Math.min(src.width, img.x)), y: Math.max(0, Math.min(src.height, img.y)) };
      if (Math.hypot(cur.x - drag.last.x, cur.y - drag.last.y) > 0.01) {
        const rect = strokeMask(drag.working, src.width, src.height, drag.last, cur, s.maskTool);
        if (rect) {
          const keys = tilesForRect(rect);
          // capture tiles that were not captured on pointerdown
          const missing = keys.filter((k) => !drag.beforeTiles.has(`${k.tx},${k.ty}`));
          if (missing.length > 0) {
            const before = captureTiles(drag.original, src.width, src.height, new Set(missing.map((k) => `${k.tx},${k.ty}`)));
            for (const [k, v] of before) drag.beforeTiles.set(k, v);
          }
          for (const k of keys) drag.dirtyTiles.add(`${k.tx},${k.ty}`);
          writeMaskOverlayRect(drag.working, rect);
        }
        drag.last = cur;
      }
      cursorRef.current = img;
      updateCursor(img);
      scheduleDraw();
      return;
    }
    if (drag?.kind === 'depth') {
      const cur = {
        x: Math.max(0, Math.min(drag.dw, img.x * (drag.dw / src.width))),
        y: Math.max(0, Math.min(drag.dh, img.y * (drag.dh / src.height))),
      };
      if (Math.hypot(cur.x - drag.last.x, cur.y - drag.last.y) > 0.01) {
        const tool = { ...s.depthTool, size: s.depthTool.size * ((drag.dw / src.width + drag.dh / src.height) / 2) };
        const rect = strokeDepth(drag.working, s.depthRaw?.data ?? null, src.rgba, s.maskEdited, drag.dw, drag.dh, drag.last, cur, tool);
        if (rect) {
          const keys = tilesForRect(rect);
          const missing = keys.filter((k) => !drag.beforeTiles.has(`${k.tx},${k.ty}`));
          if (missing.length > 0) {
            const before = captureTiles(drag.original, drag.dw, drag.dh, new Set(missing.map((k) => `${k.tx},${k.ty}`)));
            for (const [k, v] of before) drag.beforeTiles.set(k, v);
          }
          for (const k of keys) drag.dirtyTiles.add(`${k.tx},${k.ty}`);
          if (drag.dw === width && drag.dh === height) writeDepthOverlayRect(drag.working, rect, drag.dw, drag.dh);
        }
        drag.last = cur;
      }
      cursorRef.current = img;
      updateCursor(img);
      scheduleDraw();
      return;
    }
    cursorRef.current = img;
    updateCursor(img);
    scheduleDraw();
  };

  const finishStroke = async (cancelled: boolean) => {
    const drag = dragRef.current;
    dragRef.current = null;
    if (!drag || (drag.kind !== 'mask' && drag.kind !== 'depth' && drag.kind !== 'layer-alpha' && drag.kind !== 'layer-depth')) {
      scheduleDraw();
      return;
    }
    const s = stateRef.current;
    if (drag.kind === 'layer-alpha' || drag.kind === 'layer-depth') {
      layerLocalRef.current && (layerLocalRef.current.key = '');
      if (cancelled) {
        onToast('info', 'Layer stroke cancelled. No edits were applied.');
        scheduleDraw();
        return;
      }
      const patches: EditPatch[] = [];
      for (const key of drag.dirtyTiles) {
        const [tx, ty] = key.split(',').map(Number);
        const bounds = tileBounds(tx, ty, drag.width, drag.height);
        if (bounds.w <= 0 || bounds.h <= 0) continue;
        const before = drag.beforeTiles.get(key);
        if (!before) continue;
        const after = new Uint8Array(bounds.w * bounds.h);
        for (let row = 0; row < bounds.h; row++) {
          const start = (bounds.y + row) * drag.width + bounds.x;
          after.set(drag.working.subarray(start, start + bounds.w), row * bounds.w);
        }
        let changed = false;
        for (let i = 0; i < after.length; i++) {
          if (after[i] !== before[i]) {
            changed = true;
            break;
          }
        }
        if (changed) patches.push({ x: bounds.x, y: bounds.y, w: bounds.w, h: bounds.h, before, after });
      }
      if (patches.length === 0) {
        scheduleDraw();
        return;
      }
      const src = s.source;
      const layer = s.scene.layers.find((l) => l.id === drag.layerId);
      if (!src || !layer) {
        scheduleDraw();
        return;
      }
      const target = drag.kind === 'layer-alpha' ? 'alpha' : 'depth';
      try {
        const command = await buildLayerPatchCommand({
          layer,
          buffers: { sourceRgba: src.rgba, sourceSha256: src.sha256, width: src.width, height: src.height },
          target,
          label:
            target === 'alpha'
              ? `Layer alpha ${s.maskTool.mode} stroke · ${layer.name}`
              : `Layer local depth ${s.depthTool.mode} stroke · ${layer.name}`,
          patches,
          afterBuffer: drag.working,
        });
        if (!stateRef.current.scene.layers.some((l) => l.id === drag.layerId)) return;
        dispatch({ type: 'APPLY_EDIT', command });
      } catch (err) {
        onToast('error', `Layer edit failed: ${err instanceof Error ? err.message : String(err)}`);
      }
      scheduleDraw();
      return;
    }
    if (cancelled) {
      // Force overlay rebuild from committed state on next draw.
      if (overlayCanvasRef.current) (overlayCanvasRef.current as unknown as { _key?: string })._key = 'cancelled';
      onToast('info', 'Stroke cancelled. No edits were applied.');
      scheduleDraw();
      return;
    }
    const patches: EditPatch[] = [];
    const bufW = drag.kind === 'mask' ? (s.source?.width ?? 0) : drag.kind === 'depth' ? drag.dw : drag.width;
    const bufH = drag.kind === 'mask' ? (s.source?.height ?? 0) : drag.kind === 'depth' ? drag.dh : drag.height;
    for (const key of drag.dirtyTiles) {
      const [tx, ty] = key.split(',').map(Number);
      const bounds = tileBounds(tx, ty, bufW, bufH);
      if (bounds.w <= 0 || bounds.h <= 0) continue;
      const before = drag.beforeTiles.get(key);
      if (!before) continue;
      const after = new Uint8Array(bounds.w * bounds.h);
      for (let row = 0; row < bounds.h; row++) {
        const start = (bounds.y + row) * bufW + bounds.x;
        after.set(drag.working.subarray(start, start + bounds.w), row * bounds.w);
      }
      let changed = false;
      for (let i = 0; i < after.length; i++) {
        if (after[i] !== before[i]) {
          changed = true;
          break;
        }
      }
      if (changed) patches.push({ x: bounds.x, y: bounds.y, w: bounds.w, h: bounds.h, before, after });
    }
    if (patches.length === 0) {
      scheduleDraw();
      return;
    }
    dispatch({
      type: 'APPLY_EDIT',
      command: {
        kind: 'patch',
        target: drag.kind === 'mask' ? 'mask' : 'depth',
        label: drag.kind === 'mask' ? `${s.maskTool.mode === 'paint' ? 'Paint' : 'Erase'} mask stroke` : `Depth ${s.depthTool.mode} stroke`,
        patches,
      },
    });
  };

  const onPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (dragRef.current && dragRef.current.kind !== 'pan') {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
      void finishStroke(false);
    } else {
      dragRef.current = null;
      scheduleDraw();
    }
  };

  const onPointerLeave = () => {
    if (!dragRef.current) {
      cursorRef.current = null;
      onCursor(null);
      scheduleDraw();
    }
  };

  // Cancel in-progress stroke with Escape (transaction discarded).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && dragRef.current && dragRef.current.kind !== 'pan') {
        e.preventDefault();
        e.stopPropagation();
        void finishStroke(true);
      }
      if (e.code === 'Space' && canvasRef.current) {
        canvasRef.current.dataset.space = e.type === 'keydown' ? '1' : '0';
      }
    };
    const onUp = (e: KeyboardEvent) => {
      if (e.code === 'Space' && canvasRef.current) canvasRef.current.dataset.space = '0';
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('keyup', onUp);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('keyup', onUp);
    };
  }, []);

  // Non-passive wheel zoom around cursor.
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const onWheel = (e: WheelEvent) => {
      const s = stateRef.current;
      if (!s.source) return;
      e.preventDefault();
      const rect = host.getBoundingClientRect();
      const lx = e.clientX - rect.left,
        ly = e.clientY - rect.top;
      const nextZoom = clampZoom(s.editView.zoom * wheelZoomFactor(e.deltaY, e.deltaMode, sizeRef.current.h), 0.25, 32, s.editView.zoom);
      const next = zoomAtPoint(lx, ly, sizeRef.current.w, sizeRef.current.h, s.source.width, s.source.height, s.editView, nextZoom);
      dispatch({ type: 'SET_EDIT_VIEW', view: next });
    };
    host.addEventListener('wheel', onWheel, { passive: false });
    return () => host.removeEventListener('wheel', onWheel);
  }, [dispatch]);

  const setZoom = (zoom: number) => {
    dispatch({ type: 'SET_EDIT_VIEW', view: { zoom, panX: 0, panY: 0 } });
  };

  if (!source) return null;

  return (
    <div className="edit-canvas-root" data-testid="edit-canvas" data-mode={mode}>
      <div className="edit-canvas-host" ref={hostRef}>
        <canvas
          ref={canvasRef}
          className="edit-canvas-el"
          style={{ width: '100%', height: '100%' }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={() => void finishStroke(true)}
          onPointerLeave={onPointerLeave}
          onDoubleClick={() => dispatch({ type: 'SET_EDIT_VIEW', view: { zoom: 1, panX: 0, panY: 0 } })}
          onContextMenu={(e) => e.preventDefault()}
          data-testid="edit-canvas-el"
        />
      </div>
      <div className="viewport-top-left edit-canvas-chip">
        <span
          className={`status-dot ${mode === 'mask' ? 'green' : mode === 'depth' ? 'blue' : mode === 'layer' ? 'amber' : 'muted'}`}
          aria-hidden="true"
        />
        <span className="chip-strong">
          {mode === 'mask'
            ? 'Mask Editor · GLOBAL source mask'
            : mode === 'depth'
              ? 'Depth Editor · GLOBAL depth'
              : mode === 'layer'
                ? `Layer Editor · ${state.layerEdit.target === 'alpha' ? 'LAYER ALPHA' : 'LAYER LOCAL DEPTH'} · ${
                    state.scene.layers.find((l) => l.id === state.selectedLayerId)?.name ?? state.selectedLayerId
                  }`
                : 'Layers'}
        </span>
        <span className="chip-meta">
          {source.width} × {source.height} · {Math.round(state.editView.zoom * 100)}%
        </span>
      </div>
      <div className="viewport-top-right edit-canvas-tools">
        <button
          type="button"
          className="chip-toggle"
          data-testid="edit-zoom-out"
          onClick={() => setZoom(Math.max(0.25, state.editView.zoom / 1.25))}
          title="Zoom out"
        >
          −
        </button>
        <button type="button" className="chip-toggle" data-testid="edit-zoom-fit" onClick={() => setZoom(1)} title="Fit to view">
          Fit
        </button>
        <button
          type="button"
          className="chip-toggle"
          data-testid="edit-zoom-in"
          onClick={() => setZoom(Math.min(32, state.editView.zoom * 1.25))}
          title="Zoom in"
        >
          +
        </button>
        <button type="button" className="chip-toggle" data-testid="edit-zoom-100" onClick={() => setZoom(1)} title="Reset zoom">
          100%
        </button>
      </div>
      <div className="viewport-bottom-left edit-canvas-chip edit-canvas-hint">
        {mode === 'mask'
          ? 'GLOBAL source mask · Left-drag paints · Alt/middle/right-drag pans · wheel zooms · Esc cancels stroke'
          : mode === 'depth'
            ? 'GLOBAL depth map · Left-drag edits · Alt/middle/right-drag pans · wheel zooms · Esc cancels stroke'
            : mode === 'layer'
              ? `SELECTED LAYER LOCAL ${state.layerEdit.target === 'alpha' ? 'ALPHA' : 'DEPTH'} · ${
                  state.layerEdit.target === 'depth' && state.depthTool.mode === 'sample'
                    ? 'Click to sample depth'
                    : 'Left-drag paints through layer transform'
                } · Alt/middle/right-drag pans · wheel zooms · Esc cancels stroke`
              : 'Click a layer to select · Use Layer Edit mode to paint layer alpha/depth · Layer transforms in Layers inspector'}
      </div>
    </div>
  );
}
