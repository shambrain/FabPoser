import { useEffect, useState } from 'react';
import type { EditorState } from '../state/editorReducer';
import { DepthThumb } from './DepthThumb';
import { isFrontView } from '../renderer/orbitCamera';

export interface ExportOptions {
  scope: 'current' | 'front';
  background: { type: 'transparent' } | { type: 'solid'; color: string };
  width: number;
  height: number;
}

interface Props {
  state: EditorState;
  onClose: () => void;
  onExport: (options: ExportOptions) => void;
}

function validateDims(w: number, h: number): string | null {
  if (!Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1) return 'Width and height must be positive whole pixels.';
  if (w > 8192 || h > 8192) return 'Maximum export side is 8192 px.';
  if (w * h > 32_000_000) return 'Export is limited to 32 megapixels.';
  return null;
}

export function ExportDialog({ state, onClose, onExport }: Props) {
  const { source, rendererMode, exactFront, ui } = state;
  const [scope, setScope] = useState<'current' | 'front'>(exactFront ? 'front' : 'current');
  const [bgType, setBgType] = useState<'transparent' | 'solid'>('transparent');
  const [color, setColor] = useState('#ffffff');
  const [width, setWidth] = useState(source?.width ?? 1024);
  const [height, setHeight] = useState(source?.height ?? 1024);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !ui.exportBusy) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, ui.exportBusy]);

  if (!source) return null;
  const frontLocked = scope === 'front';
  const effectiveW = frontLocked ? source.width : width;
  const effectiveH = frontLocked ? source.height : height;
  const dimError = validateDims(effectiveW, effectiveH);
  const orbitFront = rendererMode === 'orbit' && isFrontView(state.orbit);
  const frontExactScope = scope === 'front';
  const outName = `${source.name.replace(/\.[^.]+$/, '') || 'fabposer'}_${scope === 'front' ? 'front_exact' : rendererMode === 'orbit' ? 'orbit_view' : 'parallax_view'}.png`;

  const submit = () => {
    if (dimError) {
      setError(dimError);
      return;
    }
    setError(null);
    onExport({
      scope,
      background: bgType === 'transparent' ? { type: 'transparent' } : { type: 'solid', color },
      width: effectiveW,
      height: effectiveH,
    });
  };

  return (
    <div className="modal-backdrop" role="presentation" data-testid="export-dialog">
      <div className="modal export-modal" role="dialog" aria-modal="true" aria-labelledby="export-title">
        <div className="modal-head">
          <div>
            <h2 id="export-title">Export PNG</h2>
            <p className="modal-sub">Local file only · no upload · source asset untouched</p>
          </div>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onClose} disabled={ui.exportBusy}>
            Esc
          </button>
        </div>

        <div className="export-stepper" aria-hidden="true">
          <span className="done">1 Import ✓</span>
          <span className="done">2 Depth ✓</span>
          <span className="done">3 Parallax ✓</span>
          <span className="done">4 Orbit ✓</span>
          <span className="current">5 Export PNG</span>
        </div>

        <div className="export-body">
          <div className="export-preview-col">
            <div
              className={`export-preview checker ${bgType === 'solid' ? 'solid-bg' : ''}`}
              style={bgType === 'solid' ? { background: color } : undefined}
            >
              <DepthThumb
                rgba={source.rgba}
                width={source.width}
                height={source.height}
                className="export-preview-img"
                alt="Export preview (composited over the chosen preview background)"
              />
            </div>
            <h3>Preview background is UI only</h3>
            <p className="muted-small">
              The exported file keeps its alpha channel. Checkerboard, panels and overlays are never written. When exporting the current
              rendered view, the viewport is rendered again at the output size without any UI.
            </p>
          </div>

          <div className="export-options-col">
            <span className="overline">VIEW TO EXPORT</span>
            <div className="segmented segmented-md accent-ember" role="radiogroup" aria-label="View to export">
              <button
                type="button"
                role="radio"
                aria-checked={scope === 'current'}
                className={`segmented-item${scope === 'current' ? ' is-active' : ''}`}
                data-testid="export-scope-current"
                onClick={() => setScope('current')}
                disabled={ui.exportBusy}
              >
                Current {rendererMode === 'orbit' ? 'camera' : 'parallax'} view
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={scope === 'front'}
                className={`segmented-item${scope === 'front' ? ' is-active' : ''}`}
                data-testid="export-scope-front"
                onClick={() => setScope('front')}
                disabled={ui.exportBusy}
              >
                Front / zero angle
              </button>
            </div>

            <span className="overline">BACKGROUND</span>
            <div className="segmented segmented-md accent-ember" role="radiogroup" aria-label="Export background">
              <button
                type="button"
                role="radio"
                aria-checked={bgType === 'transparent'}
                className={`segmented-item${bgType === 'transparent' ? ' is-active' : ''}`}
                data-testid="export-bg-transparent"
                onClick={() => setBgType('transparent')}
                disabled={ui.exportBusy}
              >
                Transparent
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={bgType === 'solid'}
                className={`segmented-item${bgType === 'solid' ? ' is-active' : ''}`}
                data-testid="export-bg-solid"
                onClick={() => setBgType('solid')}
                disabled={ui.exportBusy}
              >
                Solid color
              </button>
              <label className="color-picker-wrap" title="Solid background color">
                <input
                  type="color"
                  value={color}
                  onChange={(e) => {
                    setColor(e.target.value);
                    setBgType('solid');
                  }}
                  data-testid="export-color"
                  aria-label="Solid background color"
                  disabled={ui.exportBusy}
                />
                <span className="mono">{color}</span>
              </label>
            </div>

            <span className="overline">DIMENSIONS</span>
            <div className="dims-row">
              <label className="dim-input">
                <span>W</span>
                <input
                  type="number"
                  min={1}
                  max={8192}
                  value={effectiveW}
                  disabled={frontLocked || ui.exportBusy}
                  onChange={(e) => setWidth(Number(e.target.value))}
                  data-testid="export-width"
                />
              </label>
              <span className="dim-x">×</span>
              <label className="dim-input">
                <span>H</span>
                <input
                  type="number"
                  min={1}
                  max={8192}
                  value={effectiveH}
                  disabled={frontLocked || ui.exportBusy}
                  onChange={(e) => setHeight(Number(e.target.value))}
                  data-testid="export-height"
                />
              </label>
              {frontLocked && <span className="muted-small">Locked to native source size</span>}
            </div>

            <div className="summary-box" data-testid="export-summary">
              <span className="overline">OUTPUT SUMMARY</span>
              <strong>{outName}</strong>
              <span className="muted-small">
                PNG · RGBA 8-bit · {effectiveW} × {effectiveH} ·{' '}
                {bgType === 'transparent' ? 'alpha preserved (transparent background)' : `flattened over ${color}`}
              </span>
              <span className="muted-small">
                {frontExactScope
                  ? 'Pixel-exact path: decoded source RGBA is encoded directly; pixels and alpha match the source at native size.'
                  : orbitFront && scope === 'current'
                    ? 'Current view is rendered through the perspective camera. Choose “Front / zero angle” for the pixel-identical source export.'
                    : 'Current view is rendered from the active depth mesh at the chosen size; opaque background flattens alpha.'}
              </span>
            </div>

            {frontLocked && bgType === 'solid' && (
              <div className="inline-alert alert-info" role="note">
                <strong>Solid background</strong>
                <span>
                  Flattening over a solid color composites the source over the color. Use Transparent for the pixel-identical front export.
                </span>
              </div>
            )}
            {(dimError || error) && (
              <div className="inline-alert alert-error" role="alert" data-testid="export-error">
                <strong>Check dimensions</strong>
                <span>{dimError ?? error}</span>
              </div>
            )}

            <div className="modal-actions">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={onClose}
                disabled={ui.exportBusy}
                data-testid="export-cancel-btn"
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={submit}
                disabled={ui.exportBusy || Boolean(dimError)}
                data-testid="export-confirm-btn"
              >
                {ui.exportBusy ? 'Exporting…' : 'Export PNG'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
