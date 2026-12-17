// Shared, normalized wheel zoom math. Mouse wheels report deltaY in pixels
// (100 per notch on Windows), lines (deltaMode 1, ~3 lines) or pages
// (deltaMode 2). Trackpad pinch gestures arrive as ctrlKey wheel events with
// many small pixel deltas, so the exponential factor gives smooth zoom steps
// and clamps pathological high-resolution wheel values.

export function normalizeWheelDelta(deltaY: number, deltaMode = 0, pageHeight = 800): number {
  const raw = Number.isFinite(deltaY) ? deltaY : 0;
  const unit = deltaMode === 1 ? 16 : deltaMode === 2 ? Math.max(1, pageHeight) : 1;
  return Math.max(-720, Math.min(720, raw * unit));
}

export function wheelZoomFactor(deltaY: number, deltaMode = 0, pageHeight = 800): number {
  // Positive deltaY (wheel down) zooms out; negative (wheel up) zooms in.
  return Math.exp(-normalizeWheelDelta(deltaY, deltaMode, pageHeight) * 0.0015);
}

export function clampZoom(value: number, min: number, max: number, fallback = 1): number {
  if (!Number.isFinite(value)) return Math.max(min, Math.min(max, fallback));
  return Math.max(min, Math.min(max, value));
}

/** Zoom at cursor for 2D canvases using the view's canonical fit transform. */
export function zoomAtPointFromWheel(
  deltaY: number,
  deltaMode: number,
  pageHeight: number,
  currentZoom: number,
  min: number,
  max: number,
): number {
  return clampZoom(currentZoom * wheelZoomFactor(deltaY, deltaMode, pageHeight), min, max, currentZoom);
}
