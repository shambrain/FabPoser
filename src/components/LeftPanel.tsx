import type { EditorAction, EditorState } from '../state/editorReducer';
import { DepthThumb } from './DepthThumb';
import { Badge, PanelHeader } from './ui';
import { DEPTH_MODEL } from '../models/depthAnything';
import { MODEL_INPUT_SIZES } from '../lib/preprocess';

export interface DepthPreviews {
  raw: Uint8Array | null;
  expanded: Uint8Array | null;
  diff: Uint8Array | null;
}

interface Props {
  state: EditorState;
  dispatch: React.Dispatch<EditorAction>;
  previews: DepthPreviews;
  onOpenImage: () => void;
  onImportDepth: () => void;
  onGenerateDepth: () => void;
  onCancelDepth: () => void;
  onRemoveDepth: () => void;
}

export function LeftPanel({ state, dispatch, previews, onOpenImage, onImportDepth, onGenerateDepth, onCancelDepth, onRemoveDepth }: Props) {
  const { source, depthRaw, depthStatus, parallax, depthProgress } = state;
  const loading = depthStatus === 'loading';
  const previewMode = parallax.depthPreview;
  const converted = depthRaw?.metadata.colorMapConverted;
  const sourceLabel = source
    ? `${source.width} × ${source.height} · ${source.mime.replace('image/', '').toUpperCase()} · ${source.pngExact ? 'RGBA exact' : 'decoded'}`
    : 'No image loaded';

  const depthPreviewRgba =
    !depthRaw || state.source === null
      ? null
      : previewMode === 'raw'
        ? previews.raw
        : previewMode === 'expanded'
          ? previews.expanded
          : previews.diff;

  return (
    <aside className="left-panel" data-testid="left-panel" aria-label="Document, depth and scene">
      <PanelHeader
        title="DOCUMENT"
        right={
          <button type="button" className="link-btn" onClick={onOpenImage} title="Open a local image (Ctrl+O)">
            Replace image
          </button>
        }
      />

      <section className="card source-card" data-testid="source-card">
        <div className="source-thumb-wrap">
          {source ? (
            <DepthThumb
              rgba={source.rgba}
              width={source.width}
              height={source.height}
              className="source-thumb"
              alt="Source image thumbnail"
              testId="source-thumb"
            />
          ) : (
            <div className="empty-thumb">
              <span>No source image</span>
              <small>Open a PNG, JPG or WebP</small>
            </div>
          )}
        </div>
        <div className="card-title-row">
          <span className="card-title" data-testid="source-name" title={source?.name}>
            {source?.name ?? 'No image loaded'}
          </span>
          {source && <Badge tone="green">SOURCE</Badge>}
        </div>
        <div className="card-meta" data-testid="source-meta">
          {sourceLabel}
        </div>
        {source && (
          <div className="card-meta mono" title={`SHA-256 ${source.sha256}`}>
            SHA-256 {source.sha256.slice(0, 8)}…{source.sha256.slice(-6)} · immutable
          </div>
        )}
      </section>

      <section className="card depth-card" data-testid="depth-card">
        <div className="card-head-row">
          <span className="overline">DEPTH MAP</span>
          {depthRaw ? (
            <Badge tone={depthRaw.metadata.source === 'model' ? 'amber' : 'neutral'}>
              {depthRaw.metadata.source === 'model' ? 'MODEL DERIVED' : 'CUSTOM'}
            </Badge>
          ) : (
            <Badge>NOT LOADED</Badge>
          )}
        </div>
        {depthRaw ? (
          <>
            <div className="depth-thumbs">
              <button
                type="button"
                className={`depth-thumb-btn${previewMode === 'raw' ? ' is-active' : ''}`}
                onClick={() => dispatch({ type: 'UPDATE_PARALLAX', patch: { depthPreview: 'raw' }, tag: 'preview-mode' })}
                data-testid="preview-raw-btn"
                title="Show raw (immutable) depth map"
              >
                <DepthThumb
                  rgba={previews.raw}
                  width={depthRaw.width}
                  height={depthRaw.height}
                  className="depth-thumb"
                  alt="Raw depth preview"
                  testId="raw-depth-thumb"
                />
                <span className="thumb-caption">Raw</span>
              </button>
              <button
                type="button"
                className={`depth-thumb-btn${previewMode === 'expanded' ? ' is-active' : ''}`}
                onClick={() => dispatch({ type: 'UPDATE_PARALLAX', patch: { depthPreview: 'expanded' }, tag: 'preview-mode' })}
                data-testid="preview-expanded-btn"
                title="Show expanded (derived) render map"
              >
                <DepthThumb
                  rgba={previews.expanded}
                  width={depthRaw.width}
                  height={depthRaw.height}
                  className="depth-thumb"
                  alt="Expanded depth preview"
                  testId="expanded-depth-thumb"
                />
                <span className="thumb-caption">Expanded +{parallax.expansionRadius} px</span>
              </button>
            </div>
            <div className="depth-detail-row">
              <DepthThumb
                rgba={depthPreviewRgba}
                width={depthRaw.width}
                height={depthRaw.height}
                className="depth-preview-main"
                alt="Selected depth preview"
                testId="depth-preview-main"
              />
              <div className="depth-detail-meta">
                <div className="mini-title">
                  {previewMode === 'raw' ? 'Raw depth' : previewMode === 'expanded' ? 'Expanded depth' : 'Difference overlay'}
                </div>
                <div className="card-meta">
                  {depthRaw.width} × {depthRaw.height} px
                </div>
                <div className="card-meta">
                  {previewMode === 'raw'
                    ? 'Immutable estimate / import'
                    : previewMode === 'expanded'
                      ? `Derived render map · radius ${parallax.expansionRadius}`
                      : 'Amber = depth added by expansion'}
                </div>
                <div className="preview-mode-links">
                  {(['raw', 'expanded', 'diff'] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      className={`chip-btn${previewMode === m ? ' is-active' : ''}`}
                      data-testid={`depth-preview-${m}`}
                      onClick={() => dispatch({ type: 'UPDATE_PARALLAX', patch: { depthPreview: m }, tag: 'preview-mode' })}
                    >
                      {m === 'raw' ? 'Raw' : m === 'expanded' ? 'Expanded' : 'Diff'}
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <div className="depth-source-line">
              {depthRaw.metadata.source === 'model' ? (
                <>
                  <span>{DEPTH_MODEL.label}</span>
                  <span className="status-dot-line">
                    <i className={depthRaw.metadata.provider === 'webgpu' ? 'dot blue' : 'dot green'} />
                    {depthRaw.metadata.provider === 'webgpu' ? 'WebGPU' : 'WASM'} ·{' '}
                    {depthRaw.metadata.durationMs ? `${(depthRaw.metadata.durationMs / 1000).toFixed(1)} s` : '—'} ·{' '}
                    {depthRaw.metadata.mapSize ? `${depthRaw.metadata.mapSize}px` : ''}
                  </span>
                </>
              ) : (
                <>
                  <span>Custom depth map{converted ? ' · Turbo/color converted' : ' · grayscale'}</span>
                  <span className="card-meta">Bright = near</span>
                </>
              )}
            </div>
            <button
              type="button"
              className="link-btn remove-depth-btn"
              onClick={onRemoveDepth}
              disabled={loading}
              data-testid="remove-depth-btn"
            >
              Remove depth map
            </button>
          </>
        ) : (
          <div className="empty-depth">
            <p>No depth map yet. Import a grayscale / Turbo depth map, or generate one locally with Depth Anything V2 Small.</p>
            <div className="empty-depth-actions">
              <button type="button" className="btn btn-secondary btn-sm" onClick={onImportDepth} data-testid="import-depth-empty-btn">
                Import depth map
              </button>
            </div>
          </div>
        )}
      </section>

      <div className="panel-section scene-section">
        <span className="overline">SCENE</span>
        <div className="scene-list" data-testid="scene-list">
          <div className="scene-row">
            <span className="layer-chip source-chip" aria-hidden="true" />
            <span className="scene-name">Source image</span>
            <Badge tone="green">SOURCE · LOCKED</Badge>
          </div>
          <div className={`scene-row${depthRaw && previewMode === 'raw' ? ' is-selected' : ''}`}>
            <span className="layer-chip depth-chip" aria-hidden="true" />
            <span className="scene-name">Depth map (raw)</span>
            <Badge>RAW</Badge>
          </div>
          <div className={`scene-row${depthRaw && previewMode === 'expanded' ? ' is-selected' : ''}`}>
            <span className="layer-chip expanded-chip" aria-hidden="true" />
            <span className="scene-name">Expanded depth</span>
            <Badge tone="amber">DERIVED</Badge>
          </div>
        </div>
      </div>

      <div className="panel-section">
        <span className="overline">DEPTH ENGINE</span>
        <div className="card engine-card" data-testid="depth-engine-card">
          <div className="card-title">{DEPTH_MODEL.label}</div>
          <div className="card-meta">ONNX Runtime Web · local worker · {MODEL_INPUT_SIZES.length} input sizes</div>

          {loading && (
            <div className="progress-block" data-testid="depth-progress">
              <div className="progress-top">
                <span>{depthProgress?.message ?? 'Starting…'}</span>
                <span className="mono">{Math.round((depthProgress?.fraction ?? 0) * 100)}%</span>
              </div>
              <div className="progress-track">
                <div className="progress-fill" style={{ width: `${Math.max(3, Math.round((depthProgress?.fraction ?? 0) * 100))}%` }} />
              </div>
              <div className="progress-actions">
                <button type="button" className="btn btn-secondary btn-sm" onClick={onCancelDepth} data-testid="cancel-depth-btn">
                  Cancel job
                </button>
                <span className="card-meta">Stale results are rejected</span>
              </div>
            </div>
          )}

          {depthStatus === 'error' && (
            <div className="inline-alert alert-error" role="alert" data-testid="depth-error">
              <strong>
                {state.depthErrorCode === 'model-missing'
                  ? 'Model not installed'
                  : state.depthErrorCode === 'invalid-output'
                    ? 'Invalid model output'
                    : 'Depth generation failed'}
              </strong>
              <span>{state.depthError}</span>
              <div className="alert-actions">
                <button type="button" className="btn btn-primary btn-sm" onClick={onGenerateDepth} data-testid="retry-depth-btn">
                  {state.depthErrorCode === 'model-missing' ? 'Retry' : 'Retry'}
                </button>
                <button type="button" className="btn btn-secondary btn-sm" onClick={onImportDepth}>
                  Use custom depth
                </button>
              </div>
              {state.depthErrorCode === 'model-missing' && <code className="fetch-hint">npm run fetch:model</code>}
            </div>
          )}

          {depthStatus === 'cancelled' && (
            <div className="inline-alert alert-info" role="status" data-testid="depth-cancelled">
              <strong>Generation cancelled</strong>
              <span>Previous depth map kept. No stale result was applied.</span>
              <div className="alert-actions">
                <button type="button" className="btn btn-primary btn-sm" onClick={onGenerateDepth}>
                  Generate again
                </button>
                <button type="button" className="btn btn-secondary btn-sm" onClick={onImportDepth}>
                  Import custom depth
                </button>
              </div>
            </div>
          )}

          <div className="engine-actions">
            <button
              type="button"
              className="btn btn-primary btn-block"
              onClick={onGenerateDepth}
              disabled={!source || loading}
              data-testid="generate-depth-btn"
              title="Runs locally in a worker; WebGPU after validation, WASM fallback"
            >
              {loading ? 'Generating depth…' : 'Generate depth map'}
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-block"
              onClick={onImportDepth}
              disabled={loading}
              data-testid="import-depth-btn"
            >
              Import custom depth map
            </button>
          </div>
          <div className="card-meta engine-footnote">Model missing? Custom depth maps, rendering and export still work fully offline.</div>
        </div>
      </div>

      <div className="local-note">
        <span className="dot green" aria-hidden="true" />
        <p>Local-first. Source art never leaves this device. Camera moves never call image generation.</p>
      </div>
    </aside>
  );
}
