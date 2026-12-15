import type { EditorState } from '../state/editorReducer';

export function StatusBar({ state, fps }: { state: EditorState; fps: number }) {
  const { source, depthRaw, depthStatus, rendererMode, parallax, theme } = state;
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
      ? `Depth Anything V2 Small · ${depthRaw.metadata.provider === 'webgpu' ? 'WebGPU' : 'WASM'}${depthRaw.metadata.durationMs ? ` · ${(depthRaw.metadata.durationMs / 1000).toFixed(2)} s` : ''}`
      : `Custom depth · ${depthRaw.width}×${depthRaw.height} · ${depthRaw.metadata.colorMapConverted ? 'Turbo converted' : 'grayscale'}`
    : loading
      ? 'Depth Anything V2 Small · worker running'
      : 'No depth map yet';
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
        {rendererMode === 'tiefling'
          ? `Tiefling · focus ${parallax.cameraMovement.toFixed(2)} · ${parallax.renderQuality}`
          : `Orbit · yaw ${state.orbit.yawDeg.toFixed(1)}° · ${theme}`}
      </span>
      <span className="status-item mono" data-testid="status-fps">
        {fps} fps
      </span>
    </footer>
  );
}
