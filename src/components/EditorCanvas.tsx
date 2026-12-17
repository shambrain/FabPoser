import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { EditorAction, EditorState } from '../state/editorReducer';
import { computeImageView, pointerToImage, zoomAtPoint } from '../lib/canvasTransform';
import { clampZoom, wheelZoomFactor } from '../lib/zoom';
import { stampMask, strokeMask, tilesForRect, tileBounds, parseHexColor } from '../lib/maskEditor';
import { sampleDepth, stampDepth, strokeDepth } from '../lib/depthEditor';
import { composeScene } from '../lib/compositor';
import { captureTiles } from '../lib/maskEditor';
import type { DirtyRect } from '../lib/maskEditor';
import type { EditPatch } from '../state/editing';

export interface CursorInfo {
  x: number;
  y: number;
  inside: boolean;
  depth: number | null;
  zoom: number;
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

    // Base image. Default scene uses original source bytes; layer mode uses composite.
    const isMask = s.editorMode === 'mask';
    const isDepth = s.editorMode === 'depth';
    const isLayers = s.editorMode === 'layers';
    let baseRgba = src.rgba;
    if (isLayers && composite) baseRgba = composite.rgba;
    const baseKey = isLayers ? `composite:${s.editRevision}:${s.scene.layers.length}` : `source:${src.sha256}`;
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

    // Layer mode: selected layer boundary + disocclusion/gap diagnostics.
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
    if (cur && cur.inside && (isMask || (isDepth && s.depthTool.mode !== 'sample'))) {
      const toolSize = isMask ? s.maskTool.size : s.depthTool.size;
      const radius = Math.max(1.5, (toolSize / 2) * v.scale);
      ctx.save();
      ctx.strokeStyle = isMask ? s.maskTool.overlayColor : '#ffffff';
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.arc(v.offsetX + cur.x * v.scale, v.offsetY + cur.y * v.scale, radius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }, [composite, ensureOverlay, writeMaskOverlayRect, writeDepthOverlayRect]);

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
    state.selectedLayerId,
    state.scene,
    size,
    composite,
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
      onCursor({ x: img.x, y: img.y, inside: img.inside, depth, zoom: s.editView.zoom });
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
    if (s.editorMode === 'layers') {
      // Select topmost layer whose mask covers the clicked pixel.
      const xi = Math.floor(img.x),
        yi = Math.floor(img.y);
      if (img.inside) {
        for (let i = s.scene.layers.length - 1; i >= 0; i--) {
          const layer = s.scene.layers[i];
          if (!layer.visible) continue;
          if (!layer.mask || layer.mask[yi * src.width + xi] > 16) {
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

  const finishStroke = (cancelled: boolean) => {
    const drag = dragRef.current;
    dragRef.current = null;
    if (!drag || (drag.kind !== 'mask' && drag.kind !== 'depth')) {
      scheduleDraw();
      return;
    }
    const s = stateRef.current;
    if (cancelled) {
      // Force overlay rebuild from committed state on next draw.
      if (overlayCanvasRef.current) (overlayCanvasRef.current as unknown as { _key?: string })._key = 'cancelled';
      onToast('info', 'Stroke cancelled. No edits were applied.');
      scheduleDraw();
      return;
    }
    const patches: EditPatch[] = [];
    const bufW = drag.kind === 'mask' ? (s.source?.width ?? 0) : drag.dw;
    const bufH = drag.kind === 'mask' ? (s.source?.height ?? 0) : drag.dh;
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
      finishStroke(false);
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
        finishStroke(true);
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
          onPointerCancel={() => finishStroke(true)}
          onPointerLeave={onPointerLeave}
          onDoubleClick={() => dispatch({ type: 'SET_EDIT_VIEW', view: { zoom: 1, panX: 0, panY: 0 } })}
          onContextMenu={(e) => e.preventDefault()}
          data-testid="edit-canvas-el"
        />
      </div>
      <div className="viewport-top-left edit-canvas-chip">
        <span className={`status-dot ${mode === 'mask' ? 'green' : mode === 'depth' ? 'blue' : 'amber'}`} aria-hidden="true" />
        <span className="chip-strong">{mode === 'mask' ? 'Mask Editor' : mode === 'depth' ? 'Depth Editor' : 'Layers'}</span>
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
          ? 'Left-drag paints mask · Alt/middle/right-drag pans · wheel zooms · Esc cancels stroke'
          : mode === 'depth'
            ? 'Left-drag edits depth · Alt/middle/right-drag pans · wheel zooms · Esc cancels stroke'
            : 'Click a layer to select · Layer transforms in the right inspector · Alt/middle/right-drag pans'}
      </div>
    </div>
  );
}
