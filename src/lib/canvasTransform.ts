// Canonical pointer <-> source-image coordinate transform shared by all
// 2D editing tools (mask brushes, depth tools, layer hits, cursor readout).
// Coordinates are CSS pixels relative to the viewport canvas host; zoom/pan are
// in CSS/source units so DPR never affects painting accuracy.
export interface ImageViewTransform {
  scale: number;
  offsetX: number;
  offsetY: number;
  dispW: number;
  dispH: number;
}

export function computeImageView(
  viewportW: number,
  viewportH: number,
  imageW: number,
  imageH: number,
  zoom: number,
  panX: number,
  panY: number,
): ImageViewTransform {
  const vw = Math.max(1, viewportW);
  const vh = Math.max(1, viewportH);
  const iw = Math.max(1, imageW);
  const ih = Math.max(1, imageH);
  const fit = Math.min(vw / iw, vh / ih);
  const scale = fit * Math.max(0.05, Math.min(64, Number.isFinite(zoom) ? zoom : 1));
  const dispW = iw * scale;
  const dispH = ih * scale;
  const offsetX = (vw - dispW) / 2 + (Number.isFinite(panX) ? panX : 0);
  const offsetY = (vh - dispH) / 2 + (Number.isFinite(panY) ? panY : 0);
  return { scale, offsetX, offsetY, dispW, dispH };
}

export interface PointerImagePosition {
  /** Source pixel coordinate (fractional, pixel centers at +0.5). */
  x: number;
  y: number;
  inside: boolean;
}

export function pointerToImage(
  localX: number,
  localY: number,
  viewportW: number,
  viewportH: number,
  imageW: number,
  imageH: number,
  zoom: number,
  panX: number,
  panY: number,
): PointerImagePosition {
  const view = computeImageView(viewportW, viewportH, imageW, imageH, zoom, panX, panY);
  const x = (localX - view.offsetX) / view.scale;
  const y = (localY - view.offsetY) / view.scale;
  return { x, y, inside: x >= 0 && y >= 0 && x < imageW && y < imageH };
}

/** Zoom around a cursor position (keeps the source point under the cursor stationary). */
export function zoomAtPoint(
  localX: number,
  localY: number,
  viewportW: number,
  viewportH: number,
  imageW: number,
  imageH: number,
  current: { zoom: number; panX: number; panY: number },
  nextZoom: number,
): { zoom: number; panX: number; panY: number } {
  const zoom = Math.max(0.25, Math.min(32, Number.isFinite(nextZoom) ? nextZoom : 1));
  const before = pointerToImage(localX, localY, viewportW, viewportH, imageW, imageH, current.zoom, current.panX, current.panY);
  const fit = Math.min(Math.max(1, viewportW) / Math.max(1, imageW), Math.max(1, viewportH) / Math.max(1, imageH));
  const scale = fit * zoom;
  const baseOffsetX = (viewportW - imageW * scale) / 2;
  const baseOffsetY = (viewportH - imageH * scale) / 2;
  // screen = baseOffset + pan + image*scale  => pan = screen - baseOffset - image*scale
  const panX = localX - baseOffsetX - before.x * scale;
  const panY = localY - baseOffsetY - before.y * scale;
  return { zoom, panX, panY };
}

/** Convert a source-space selection rect into filename-safe integer bounds. */
export function rectToInts(x: number, y: number, w: number, h: number): { x: number; y: number; w: number; h: number } {
  return { x: Math.floor(x), y: Math.floor(y), w: Math.ceil(w), h: Math.ceil(h) };
}
