import { useEffect, useRef, useState } from 'react';
import type { EditorAction, EditorState, ModelPreset } from '../state/editorReducer';
import { DepthThumb } from './DepthThumb';
import { Badge, PanelHeader, Segmented } from './ui';
import { DEPTH_MODELS, INTEGRATED_MODELS, getModel } from '../models/registry';
import { completeModelInstall, deleteModelFileSet, downloadModelFile, isNativeHost, type HostEnvironmentInfo } from '../nativeHost';
import {
  MODEL_DISK_HEADROOM_BYTES,
  formatModelBytes,
  modelDiskRequirementBytes,
  modelDownloadPreflight,
  modelFilesForNative,
  modelInstallState,
} from '../models/modelManager';
import type { HardwareCapabilityReport } from '../models/hardwareCapability';

export interface DepthPreviews {
  raw: Uint8Array | null;
  expanded: Uint8Array | null;
  diff: Uint8Array | null;
}

interface Props {
  state: EditorState;
  dispatch: React.Dispatch<EditorAction>;
  previews: DepthPreviews;
  installedModels: Record<string, boolean>;
  hostInfo?: HostEnvironmentInfo | null;
  capabilityReport?: HardwareCapabilityReport | null;
  modelManagerOpen?: boolean;
  onModelManagerOpenChange?: (open: boolean) => void;
  onModelsChanged?: () => void;
  onOpenImage: () => void;
  onImportDepth: () => void;
  onGenerateDepth: () => void;
  onCancelDepth: () => void;
  onModelPresetChange: (preset: ModelPreset) => void;
  onRemoveDepth: () => void;
}

export function LeftPanel({
  state,
  dispatch,
  previews,
  installedModels,
  hostInfo,
  capabilityReport,
  modelManagerOpen,
  onModelManagerOpenChange,
  onModelsChanged,
  onOpenImage,
  onImportDepth,
  onGenerateDepth,
  onCancelDepth,
  onModelPresetChange,
  onRemoveDepth,
}: Props) {
  const { source, depthRaw, depthStatus, parallax, depthProgress } = state;
  const loading = depthStatus === 'loading';
  const previewMode = parallax.depthPreview;
  const converted = depthRaw?.metadata.colorMapConverted;
  const md = depthRaw?.metadata;
  const [modelDownload, setModelDownload] = useState<{ modelId: string; loaded: number; total: number } | null>(null);
  const [modelError, setModelError] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const downloadAbortRef = useRef<AbortController | null>(null);
  const nativeHost = typeof window !== 'undefined' && isNativeHost();

  useEffect(
    () => () => {
      downloadAbortRef.current?.abort();
    },
    [],
  );

  const installModel = async (modelId: string) => {
    const model = getModel(modelId);
    if (!model) return;
    setModelError(null);
    const preflight = modelDownloadPreflight(model, {
      nativeHost,
      online: typeof navigator === 'undefined' ? true : navigator.onLine,
      freeDiskBytes: hostInfo?.freeDiskBytes ?? null,
    });
    if (!preflight.ok) {
      setModelError(preflight.message);
      return;
    }
    const controller = new AbortController();
    downloadAbortRef.current = controller;
    const total = modelDiskRequirementBytes(model);
    let done = 0;
    try {
      setModelDownload({ modelId, loaded: 0, total });
      for (const file of model.files) {
        await downloadModelFile(
          { url: file.url, fileName: file.file, sha256: file.sha256, expectedBytes: file.bytes, modelId },
          {
            signal: controller.signal,
            onProgress: (progress) => setModelDownload({ modelId, loaded: Math.min(total, done + progress.loaded), total }),
          },
        );
        done += file.bytes;
        setModelDownload({ modelId, loaded: done, total });
      }
      await completeModelInstall(model.id, model.revision, model.weightsLicense, modelFilesForNative(model));
      onModelsChanged?.();
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        setModelError('Model download cancelled; partial file kept for resume.');
      } else {
        setModelError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (downloadAbortRef.current === controller) downloadAbortRef.current = null;
      setModelDownload(null);
    }
  };

  const removeModel = async (modelId: string) => {
    setModelError(null);
    try {
      await deleteModelFileSet(modelId);
      setConfirmDeleteId(null);
      onModelsChanged?.();
    } catch (err) {
      setModelError(err instanceof Error ? err.message : String(err));
    }
  };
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

  const primaryFastId = 'da2-vits-fp16';
  const fastAvailable = Boolean(installedModels[primaryFastId] || installedModels['da2-vits-quant']);
  const balancedAvailable = Boolean(installedModels['da3-small-onnx']);
  const selectedModelId = state.modelPreset === 'balanced' ? 'da3-small-onnx' : primaryFastId;
  const selectedModel = getModel(selectedModelId);
  const presetMissing = state.modelPreset === 'balanced' ? !balancedAvailable : !fastAvailable;
  const fetchCommand = state.modelPreset === 'balanced' ? 'npm run fetch:model -- da3-small-onnx' : 'npm run fetch:model';
  const inferenceLabel =
    md?.source === 'model' && md.inferenceWidth && md.inferenceHeight
      ? `Depth output: ${md.outputWidth ?? depthRaw?.width} × ${md.outputHeight ?? depthRaw?.height} | Inference: ${md.inferenceWidth} × ${md.inferenceHeight}`
      : null;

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
              <img src="/branding/project-file.png" alt="" className="empty-project-icon" draggable={false} />
              <span>No project yet</span>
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
            <Badge tone={md?.source === 'model' ? 'amber' : 'neutral'}>
              {md?.source === 'model'
                ? `${md.family === 'da3' ? 'DA3' : 'DA2'} · ${md.provider === 'webgpu' ? 'WEBGPU' : 'WASM'}`
                : 'CUSTOM'}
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
                  {depthRaw.width} × {depthRaw.height} px{md?.bitDepth === 16 ? ' · float source' : ''}
                </div>
                <div className="card-meta">
                  {previewMode === 'raw'
                    ? 'Immutable estimate / import'
                    : previewMode === 'expanded'
                      ? `Derived render map · radius ${parallax.expansionRadius} px (source pixels)`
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
            <div className="depth-source-line" data-testid="depth-source-line">
              {md?.source === 'model' ? (
                <>
                  <span>
                    {getModel(md.modelId ?? '')?.name ?? md.modelId} · {md.precision ?? 'unknown'}
                  </span>
                  {inferenceLabel && (
                    <span className="depth-dims-line" data-testid="depth-inference-info">
                      {inferenceLabel}
                    </span>
                  )}
                  <span className="status-dot-line">
                    <i className={md.provider === 'webgpu' ? 'dot blue' : 'dot green'} />
                    {md.provider === 'webgpu' ? 'WebGPU validated' : 'WASM'} ·{' '}
                    {md.durationMs ? `${(md.durationMs / 1000).toFixed(2)} s` : '—'} · {md.tensorOutput ?? 'depth'}
                    {md.webgpuFailure ? ' · fallback' : ''}
                  </span>
                  {md.timings && (
                    <span className="card-meta" data-testid="depth-timings">
                      fetch {md.timings.fetchMs} ms · session {md.timings.sessionMs} ms · inference {md.timings.inferenceMs} ms
                    </span>
                  )}
                  {md.inputDims && md.outputDims && (
                    <span className="card-meta mono" data-testid="depth-tensor-dims">
                      tensor in [{md.inputDims.join(',')}] → out [{md.outputDims.join(',')}]
                    </span>
                  )}
                  {md.providerNote && (
                    <span className="card-meta" data-testid="depth-provider-note" title={md.providerNote}>
                      {md.providerNote}
                    </span>
                  )}
                </>
              ) : (
                <>
                  <span>Custom depth map{converted ? ' · Turbo/color converted' : ' · grayscale'}</span>
                  <span className="card-meta">Bright = near · 8-bit source</span>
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
            <p>
              {loading
                ? 'Generating depth automatically… the imported image is already visible in the viewport.'
                : 'No depth map yet. Importing an image starts depth generation automatically; custom depth maps are never overwritten.'}
            </p>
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
        <span className="overline">DEPTH MODEL</span>
        <div className="card engine-card" data-testid="depth-engine-card">
          <Segmented
            options={[
              {
                value: 'fast',
                label: 'Fast · DA2 Small',
                testId: 'model-preset-fast',
                title: 'Depth Anything V2 Small — Tiefling parity artifacts (FP16 WebGPU / INT8 WASM fallback)',
              },
              {
                value: 'balanced',
                label: 'Balanced · DA3 Small',
                testId: 'model-preset-balanced',
                title: 'Depth Anything 3 Small 80M ONNX + confidence map (504×504)',
              },
            ]}
            value={state.modelPreset}
            onChange={(v) => onModelPresetChange(v as ModelPreset)}
            ariaLabel="Depth model preset"
            size="sm"
          />
          <div className="model-summary" data-testid="model-summary">
            <div className="card-title">{selectedModel?.name ?? selectedModelId}</div>
            <div className="card-meta">
              {selectedModel?.variant} · {selectedModel?.precision} · {selectedModel?.defaultInputSize}px ·{' '}
              {selectedModel?.providers.map((p) => p.toUpperCase()).join(' / ')}
            </div>
            <div className="status-dot-line card-meta">
              <i className={presetMissing ? 'dot amber' : 'dot green'} />
              {presetMissing
                ? 'Model not installed — custom depth still works'
                : state.modelPreset === 'balanced'
                  ? 'DA3 Small installed (2 files, ~100 MB)'
                  : installedModels[primaryFastId]
                    ? 'FP16 (WebGPU) + quantized fallback installed'
                    : 'Quantized WASM artifact installed (FP16 WebGPU missing)'}
            </div>
            <div className="card-meta">{selectedModel?.weightsLicense}</div>
            <div className="card-meta">Model source unchanged until you press Generate; projects keep their previous depth asset.</div>
          </div>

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
                <span className="card-meta">Stale results rejected</span>
              </div>
            </div>
          )}

          {depthStatus === 'error' && (
            <div className="inline-alert alert-error" role="alert" data-testid="depth-error">
              <strong>
                {state.depthErrorCode === 'model-missing'
                  ? 'Model not installed'
                  : state.depthErrorCode === 'model-invalid'
                    ? 'Model failed verification'
                    : state.depthErrorCode === 'invalid-output'
                      ? 'Invalid model output'
                      : 'Depth generation failed'}
              </strong>
              <span>{state.depthError}</span>
              {state.depthErrorCode === 'model-missing' && <code className="fetch-hint">{fetchCommand}</code>}
              <div className="alert-actions">
                <button type="button" className="btn btn-primary btn-sm" onClick={onGenerateDepth} data-testid="retry-depth-btn">
                  Retry
                </button>
                <button type="button" className="btn btn-secondary btn-sm" onClick={onImportDepth}>
                  Use custom depth
                </button>
              </div>
              {state.depthErrorCode === 'model-missing' && (
                <span className="card-meta">Auto-retries when the model appears in public/models/installed.json.</span>
              )}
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
              title="Runs locally in a worker; WebGPU validated with WASM fallback. Model is fetched only if already installed."
            >
              {loading ? 'Generating depth…' : `Generate with ${state.modelPreset === 'balanced' ? 'DA3 Small' : 'DA2 Small'}`}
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

          <details
            className="model-manager"
            data-testid="model-manager"
            open={Boolean(modelManagerOpen)}
            onToggle={(e) => onModelManagerOpenChange?.(e.currentTarget.open)}
          >
            <summary>Model manager &amp; evaluated candidates</summary>
            <div className="model-list">
              {capabilityReport && (
                <div className="card-meta" data-testid="model-manager-hardware">
                  Hardware profile:{' '}
                  {capabilityReport.profiles
                    .filter((p) => p.active)
                    .map((p) => `${p.label} (${p.state})`)
                    .join(' · ') || 'manual mode'}{' '}
                  · AI: {capabilityReport.ai.label}
                </div>
              )}
              {modelError && (
                <div className="card-meta model-manager-error" role="alert" data-testid="model-manager-error">
                  {modelError}
                </div>
              )}
              {DEPTH_MODELS.map((m) => {
                const state = modelInstallState(m, installedModels);
                const available = state === 'installed';
                const activeDownload = modelDownload?.modelId === m.id;
                const downloadDisabled = modelDownload !== null && !activeDownload;
                return (
                  <div
                    key={m.id}
                    className={`model-row${m.evaluationStatus !== 'integrated' ? ' is-excluded' : ''}`}
                    data-testid={`model-row-${m.id}`}
                  >
                    <div className="model-row-head">
                      <strong>{m.name}</strong>
                      <Badge
                        tone={
                          state === 'installed' ? 'green' : state === 'downloadable' ? 'amber' : state === 'excluded' ? 'red' : 'neutral'
                        }
                      >
                        {m.evaluationStatus === 'integrated'
                          ? available
                            ? 'INSTALLED'
                            : 'NOT INSTALLED'
                          : m.evaluationStatus.toUpperCase()}
                      </Badge>
                    </div>
                    <div className="card-meta">
                      {m.variant} · {m.precision} · {formatModelBytes(modelDiskRequirementBytes(m))} · {m.providers.join('/') || 'n/a'} ·
                      revision {m.revision}
                    </div>
                    <div className="card-meta">
                      {m.files.length > 0
                        ? `${m.files.length} pinned file${m.files.length === 1 ? '' : 's'} · SHA-256 ${m.files[0].sha256.slice(0, 12)}…`
                        : `Approx. ${formatModelBytes(modelDiskRequirementBytes(m))} · no validated artifact`}
                    </div>
                    {m.files.length > 0 && (
                      <div className="card-meta" data-testid={`model-source-${m.id}`}>
                        Source: {m.files.map((f) => f.url).join(' · ')}
                      </div>
                    )}
                    {state === 'downloadable' && (
                      <div className="card-meta" data-testid={`model-disk-${m.id}`}>
                        Disk preflight: requires {formatModelBytes(modelDiskRequirementBytes(m) + MODEL_DISK_HEADROOM_BYTES)} free (
                        {formatModelBytes(modelDiskRequirementBytes(m))} model + {formatModelBytes(MODEL_DISK_HEADROOM_BYTES)} headroom)
                      </div>
                    )}
                    <div className="card-meta">Weights: {m.weightsLicense}</div>
                    {state === 'downloadable' && !nativeHost && (
                      <code className="fetch-hint">
                        {m.id === 'da3-small-onnx' ? 'npm run fetch:model -- da3-small-onnx' : `npm run fetch:model -- ${m.id}`}
                      </code>
                    )}
                    {state === 'downloadable' && nativeHost && (
                      <div className="model-actions">
                        {activeDownload ? (
                          <>
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              data-testid={`model-cancel-${m.id}`}
                              onClick={() => downloadAbortRef.current?.abort()}
                            >
                              Cancel download
                            </button>
                            <progress
                              data-testid={`model-progress-${m.id}`}
                              max={Math.max(1, modelDownload.total)}
                              value={modelDownload.loaded}
                            />
                            <span className="card-meta">
                              {Math.round((modelDownload.loaded / Math.max(1, modelDownload.total)) * 100)}% ·{' '}
                              {formatModelBytes(modelDownload.loaded)} / {formatModelBytes(modelDownload.total)}
                            </span>
                          </>
                        ) : (
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            data-testid={`model-install-${m.id}`}
                            disabled={downloadDisabled}
                            onClick={() => void installModel(m.id)}
                          >
                            Install verified ({formatModelBytes(modelDiskRequirementBytes(m))})
                          </button>
                        )}
                      </div>
                    )}
                    {state === 'installed' &&
                      (nativeHost ? (
                        <div className="model-actions">
                          {confirmDeleteId === m.id ? (
                            <>
                              <span className="card-meta">Delete cached weights? Saved projects keep their depth assets.</span>
                              <button
                                type="button"
                                className="btn btn-primary btn-sm"
                                data-testid={`model-delete-confirm-${m.id}`}
                                onClick={() => void removeModel(m.id)}
                              >
                                Confirm delete
                              </button>
                              <button
                                type="button"
                                className="btn btn-secondary btn-sm"
                                data-testid={`model-delete-cancel-${m.id}`}
                                onClick={() => setConfirmDeleteId(null)}
                              >
                                Keep model
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              data-testid={`model-delete-${m.id}`}
                              onClick={() => setConfirmDeleteId(m.id)}
                            >
                              Delete cached model…
                            </button>
                          )}
                        </div>
                      ) : (
                        <code className="fetch-hint">npm run fetch:model -- --remove {m.id}</code>
                      ))}
                    {(m.evaluationReason || m.limitations.length > 0) && (
                      <div className="card-meta">{m.evaluationReason ?? m.limitations.join(' ')}</div>
                    )}
                  </div>
                );
              })}
            </div>
            <div className="card-meta">
              Integrated downloadable: {INTEGRATED_MODELS.map((m) => m.id).join(', ')}. Downloads are explicit, resumable, SHA-256 verified
              and never started silently. Desktop installs keep models in the user model cache; CLI parity: `npm run fetch:model --
              --models-dir &lt;dir&gt;`.
            </div>
          </details>
        </div>
      </div>

      <div className="local-note">
        <span className="dot green" aria-hidden="true" />
        <p>Local-first. Source art never leaves this device. Camera moves never call image generation.</p>
      </div>
    </aside>
  );
}
