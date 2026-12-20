import type { EditorState } from '../state/editorReducer';
import type { CursorInfo } from './EditorCanvas';

export function StatusBar({ state, fps, cursor }: { state: EditorState; fps: number; cursor?: CursorInfo | null }) {
  const { source, depthRaw, depthStatus, rendererMode, parallax, theme, editorMode, maskTool, depthTool, editView } = state;
  const ready = source !== null;
  const loading = depthStatus === 'loading';
  const leftLabel = !ready
    ? 'Empty project'
    : loading
      ? 'Generating depth…'
      : state.dirty
        ? 'Unsaved changes'
        : state.savedAt
          ? 'Saved'
          : ready
            ? 'Ready'
            : 'Empty';
  const backendLabel = depthRaw
    ? depthRaw.metadata.source === 'model'
      ? `${depthRaw.metadata.family === 'da3' ? 'Depth Anything 3 Small' : 'Depth Anything V2 Small'} · ${depthRaw.metadata.provider === 'webgpu' ? 'WebGPU' : 'WASM'}${depthRaw.metadata.durationMs ? ` · ${(depthRaw.metadata.durationMs / 1000).toFixed(2)} s` : ''}`
      : `Custom depth · ${depthRaw.width}×${depthRaw.height} · ${depthRaw.metadata.colorMapConverted ? 'Turbo converted' : 'grayscale'}`
    : loading
      ? 'Depth Anything V2 Small · worker running'
      : 'No depth map yet';
  const toolLabel =
    editorMode === 'mask'
      ? `Mask · ${maskTool.mode} · ${maskTool.size}px`
      : editorMode === 'depth'
        ? `Depth · ${depthTool.mode} · ${depthTool.size}px`
        : editorMode === 'layers'
          ? `Layers · ${state.scene.layers.length} · selected ${state.selectedLayerId}`
          : editorMode === 'layer'
            ? `Layer edit · ${state.layerEdit.target === 'alpha' ? 'layer alpha' : 'layer local depth'} · ${state.selectedLayerId}`
            : rendererMode === 'tiefling'
              ? `Tiefling · focus ${parallax.cameraMovement.toFixed(2)} · ${parallax.renderQuality}`
              : `Orbit · yaw ${state.orbit.yawDeg.toFixed(1)}° · ${theme}`;
  const activeZoom =
    editorMode === 'camera' ? (rendererMode === 'orbit' ? state.orbit.zoom : (state.parallax.viewZoom ?? 1)) : editView.zoom;
  const layerCursor =
    editorMode === 'layer' && cursor?.layer
      ? cursor.layer.invertible
        ? ` · local ${cursor.layer.inside ? `x ${cursor.layer.x.toFixed(1)} y ${cursor.layer.y.toFixed(1)}` : 'outside'}${
            cursor.layer.inside && cursor.layer.alpha !== null ? ` · layer alpha ${cursor.layer.alpha}` : ''
          }${cursor.layer.inside && cursor.layer.depth !== null ? ` · local depth ${cursor.layer.depth}` : ''}`
        : ' · non-invertible layer transform'
      : '';
  const coordLabel = cursor
    ? cursor.inside
      ? `x ${Math.floor(cursor.x)} y ${Math.floor(cursor.y)}${cursor.depth !== null ? ` · depth ${cursor.depth}` : ''}${layerCursor}`
      : `outside image${layerCursor}`
    : `zoom ${Math.round(activeZoom * 100)}%`;
  return (
    <footer className="statusbar" data-testid="statusbar">
      <span className={`status-dot ${ready ? (loading ? 'blue' : 'green') : 'muted'}`} aria-hidden="true" />
      <span className={`status-strong ${loading ? 'blue' : ready ? 'green' : ''}`} data-testid="status-primary">
        {leftLabel}
      </span>
      {source ? (
        <>
          <span className="status-item" data-testid="status-source">
            {source.name} · {source.width} × {source.height}
          </span>
          <span className="status-item mono" title={`SHA-256 ${source.sha256}`}>
            SHA-256 {source.sha256.slice(0, 4)}…{source.sha256.slice(-4)} (unchanged)
          </span>
        </>
      ) : (
        <span className="status-item">No image loaded · nothing leaves this device</span>
      )}
      <span className="status-spacer" />
      <span className="status-item status-hide-sm">No source upload · local only</span>
      <span className="status-item" data-testid="status-backend">
        {backendLabel}
      </span>
      <span className="status-item" data-testid="status-mode">
        {toolLabel}
      </span>
      <span className="status-item mono" data-testid="status-coords">
        {coordLabel}
      </span>
      <span className="status-item mono" data-testid="status-zoom">
        {Math.round(activeZoom * 100)}%
      </span>
      <span className="status-item mono" data-testid="status-fps">
        {fps} fps
      </span>
    </footer>
  );
}
