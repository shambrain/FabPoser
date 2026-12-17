import { useEffect, useMemo, useState } from 'react';
import type { EditorState } from '../state/editorReducer';
import type { ExportFormat, ExportPrefs, ExportResolutionPreset } from '../state/project';
import { DepthThumb } from './DepthThumb';
import { isFrontView } from '../renderer/orbitCamera';
import { STEREO_MODES, stereoOutputDimensions, stereoOutputModeLabel, type StereoDisplayMode } from '../renderer/stereo';

export interface ExportRequest {
  format: ExportFormat;
  scope: 'current' | 'front';
  background: { type: 'transparent' } | { type: 'solid'; color: string };
  width: number;
  height: number;
  quality: number;
  depthSource: 'raw' | 'expanded';
  color: string;
  stereoMode?: StereoDisplayMode;
}

interface Props {
  state: EditorState;
  onClose: () => void;
  onPrefsChange: (patch: Partial<ExportPrefs>) => void;
  onExport: (options: ExportRequest) => void;
  onStereoModeChange: (mode: StereoDisplayMode) => void;
}

const FORMATS: { value: ExportFormat; label: string; title: string; testId: string }[] = [
  {
    value: 'png',
    label: 'PNG',
    title: 'Lossless RGBA with alpha; exact-front native export is pixel-identical',
    testId: 'export-format-png',
  },
  { value: 'jpeg', label: 'JPEG', title: 'Lossy photo format; background fill required (no alpha)', testId: 'export-format-jpeg' },
  {
    value: 'webp',
    label: 'WebP',
    title: 'Lossy WebP with alpha support and quality control (browser encoder)',
    testId: 'export-format-webp',
  },
  {
    value: 'depth-png',
    label: 'Depth PNG',
    title: 'Raw/expanded depth as 16-bit (true float) or 8-bit grayscale PNG + JSON sidecar',
    testId: 'export-format-depth',
  },
  {
    value: 'glb',
    label: 'GLB 2.5D',
    title: 'glTF 2.0 binary of the depth surface with embedded source texture',
    testId: 'export-format-glb',
  },
  {
    value: 'ora',
    label: 'OpenRaster',
    title: 'Layered OpenRaster (.ora) with mimetype, stack.xml, per-layer PNGs, mergedimage.png and thumbnail',
    testId: 'export-format-ora',
  },
];

function validateDims(w: number, h: number): string | null {
  if (!Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1) return 'Width and height must be positive whole pixels.';
  if (w > 8192 || h > 8192) return 'Maximum export side is 8192 px.';
  if (w * h > 32_000_000) return 'Export is limited to 32 megapixels.';
  return null;
}

export function ExportDialog({ state, onClose, onPrefsChange, onExport, onStereoModeChange }: Props) {
  const { source, rendererMode, ui, exportPrefs: prefs, depthRaw, viewLocked, parallax } = state;
  const [webpSupported, setWebpSupported] = useState(true);
  useEffect(() => {
    try {
      const c = document.createElement('canvas');
      c.width = 2;
      c.height = 2;
      setWebpSupported(c.toDataURL('image/webp').startsWith('data:image/webp'));
    } catch {
      setWebpSupported(false);
    }
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !ui.exportBusy) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, ui.exportBusy]);

  if (!source) return null;
  const format = prefs.format;
  const isRaster = format === 'png' || format === 'jpeg' || format === 'webp';
  const isDepth = format === 'depth-png';
  const isGlb = format === 'glb';
  const isOra = format === 'ora';
  const scope = isRaster ? prefs.scope : 'current';
  const frontLocked = isRaster && scope === 'front';
  const aspect = source.width / source.height;
  const presetFactor: Record<ExportResolutionPreset, number> = { '50': 0.5, '100': 1, '150': 1.5, '200': 2, custom: 1 };
  const baseW = prefs.resolutionPreset === 'custom' ? prefs.customWidth : Math.round(source.width * presetFactor[prefs.resolutionPreset]);
  const baseH = prefs.resolutionPreset === 'custom' ? prefs.customHeight : Math.round(source.height * presetFactor[prefs.resolutionPreset]);
  const width = frontLocked ? source.width : baseW;
  const height = frontLocked ? source.height : baseH;
  const stereoApplicable = isRaster && rendererMode === 'tiefling' && scope === 'current' && depthRaw !== null;
  const lockedStereoMode = viewLocked && state.lockedView?.mode === 'tiefling' ? (state.lockedView.parallax.stereoMode ?? 'full') : null;
  const stereoMode: StereoDisplayMode = stereoApplicable ? (lockedStereoMode ?? parallax.stereoMode ?? 'full') : 'full';
  const stereoDims = stereoOutputDimensions(stereoMode, width, height);
  const outWidth = stereoMode === 'full' ? width : stereoDims.combinedWidth;
  const outHeight = stereoMode === 'full' ? height : stereoDims.combinedHeight;
  const stereoDimError =
    stereoMode !== 'full' && (outWidth > 8192 || outHeight > 8192 || outWidth * outHeight > 32_000_000)
      ? `Combined stereo output ${outWidth}×${outHeight} exceeds 8192 px side / 32 MP limits; reduce the base dimensions.`
      : null;
  const dimError = isRaster ? validateDims(width, height) || stereoDimError : null;
  const backgroundType = format === 'jpeg' ? 'solid' : prefs.background;
  const depthBitDepth = prefs.depthSource === 'raw' && depthRaw?.rawFloat ? 16 : 8;
  const pixels = isRaster ? outWidth * outHeight : isDepth ? (depthRaw ? depthRaw.width * depthRaw.height : 0) : 192 * 192;
  const memMB = ((pixels * 4 * 2) / (1024 * 1024)).toFixed(1);

  const outBase = `${source.name.replace(/\.[^.]+$/, '') || 'fabposer'}`;
  const dimsLabel = isRaster
    ? `${outWidth} × ${outHeight}`
    : isDepth
      ? depthRaw
        ? `${depthRaw.width} × ${depthRaw.height}`
        : 'No depth'
      : isOra
        ? `${state.scene.layers.length} layers · ${source.width} × ${source.height}`
        : '2.5D mesh + texture';

  const summary = useMemo(() => {
    if (isDepth) {
      return {
        filename: `${outBase}_depth_${prefs.depthSource}_${depthBitDepth}bit.png`,
        lines: [
          `PNG grayscale ${depthBitDepth}-bit · ${dimsLabel} · + JSON sidecar`,
          depthBitDepth === 16
            ? '16-bit derived from retained float32 model depth (genuine float precision).'
            : prefs.depthSource === 'expanded'
              ? 'Expanded render map is an 8-bit derived asset (labelled 8-bit).'
              : 'Depth source is 8-bit (custom import); exported as true 8-bit grayscale.',
        ],
      };
    }
    if (isGlb) {
      return {
        filename: `${outBase}_scene.glb`,
        lines: [
          'glTF 2.0 binary · depth surface mesh (~192 grid) · embedded source PNG texture',
          'Alpha blend material; opens in Blender / glTF viewers.',
        ],
      };
    }
    if (isOra) {
      return {
        filename: `${outBase}_layers.ora`,
        lines: [
          `OpenRaster 0.0.6 ZIP · mimetype first · stack.xml · ${state.scene.layers.length} layer PNG(s) · mergedimage.png · thumbnail`,
          'Merged composite is computed deterministically from the same layer scene as FabPoser (exact at front view).',
          'Hidden pixels revealed by layer manipulation stay transparent; nothing is fabricated.',
        ],
      };
    }
    const ext = format === 'jpeg' ? 'jpg' : format === 'webp' ? 'webp' : 'png';
    const baseSuffix = scope === 'front' ? 'front_exact' : rendererMode === 'orbit' ? 'orbit_view' : 'parallax_view';
    const suffix = stereoMode !== 'full' ? `${baseSuffix}_${stereoMode}` : baseSuffix;
    const alphaLine =
      format === 'jpeg'
        ? `Flattened over solid ${prefs.color} (JPEG has no alpha channel)`
        : backgroundType === 'transparent'
          ? 'Alpha channel preserved · transparent background (checkerboard never written)'
          : `Flattened over solid ${prefs.color}`;
    const modeLine =
      scope === 'front'
        ? format === 'png' && width === source.width && height === source.height && backgroundType === 'transparent'
          ? 'Exact front: decoded source RGBA encoded directly — pixels and alpha match the import.'
          : 'Exact front rendered at the chosen size/format/background in an isolated export renderer.'
        : viewLocked
          ? `Rendered from the locked ${rendererMode === 'orbit' ? 'orbit camera' : 'parallax'} snapshot in an isolated offscreen renderer.`
          : `Rendered from a captured ${rendererMode === 'orbit' ? 'orbit camera' : 'parallax'} snapshot in an isolated offscreen renderer (live viewport untouched).`;
    return {
      filename: `${outBase}_${suffix}.${ext}`,
      lines: [
        `${format.toUpperCase()} · ${outWidth} × ${outHeight} · ${alphaLine}`,
        format === 'webp'
          ? `Lossy WebP quality ${Math.round(prefs.quality * 100)}% (canvas encoder; lossless WebP is not exposed by the browser encoder)`
          : '',
        format === 'png' ? 'Lossless RGBA' : format === 'jpeg' ? `JPEG quality ${Math.round(prefs.quality * 100)}%` : '',
        stereoMode === 'full'
          ? ''
          : `Stereo ${stereoMode.toUpperCase()} · combined ${outWidth}×${outHeight} · per eye ${stereoDims.perEyeWidth}×${stereoDims.perEyeHeight}${stereoMode === 'hsbs' ? ' (horizontally compressed)' : stereoMode === 'fsbs' ? ' (full resolution adjacent)' : ' (red/cyan anaglyph)'}`,
        modeLine,
        `Tiefling shader path: ${parallax.shaderMode === 'tiefling-compat' ? 'Tiefling compat' : 'Enhanced'}${stereoMode !== 'full' ? ` · stereo ${stereoMode}` : ''}`,
      ].filter(Boolean),
    };
  }, [
    isDepth,
    isGlb,
    isOra,
    state.scene.layers.length,
    format,
    depthBitDepth,
    prefs.depthSource,
    prefs.quality,
    prefs.color,
    dimsLabel,
    outBase,
    scope,
    rendererMode,
    backgroundType,
    width,
    height,
    source.width,
    source.height,
    viewLocked,
    parallax.shaderMode,
    stereoMode,
    outWidth,
    outHeight,
    stereoDims.perEyeWidth,
    stereoDims.perEyeHeight,
  ]);

  const setPrefs = (patch: Partial<ExportPrefs>) => onPrefsChange(patch);
  const orbitFront = rendererMode === 'orbit' && isFrontView(state.orbit);

  const submit = () => {
    if (dimError) return;
    onExport({
      format,
      scope,
      background: { type: backgroundType, color: prefs.color } as ExportRequest['background'],
      width: format === 'depth-png' && depthRaw ? depthRaw.width : isOra ? source.width : width,
      height: format === 'depth-png' && depthRaw ? depthRaw.height : isOra ? source.height : height,
      quality: prefs.quality,
      depthSource: prefs.depthSource,
      color: prefs.color,
      stereoMode,
    });
  };

  const onWidthChange = (w: number) => {
    if (prefs.lockAspect) setPrefs({ resolutionPreset: 'custom', customWidth: w, customHeight: Math.max(1, Math.round(w / aspect)) });
    else setPrefs({ resolutionPreset: 'custom', customWidth: w });
  };
  const onHeightChange = (h: number) => {
    if (prefs.lockAspect) setPrefs({ resolutionPreset: 'custom', customHeight: h, customWidth: Math.max(1, Math.round(h * aspect)) });
    else setPrefs({ resolutionPreset: 'custom', customHeight: h });
  };

  return (
    <div className="modal-backdrop" role="presentation" data-testid="export-dialog">
      <div className="modal export-modal" role="dialog" aria-modal="true" aria-labelledby="export-title">
        <div className="modal-head">
          <div>
            <h2 id="export-title">Export</h2>
            <p className="modal-sub">Local file only · no upload · source asset untouched · isolated export renderer</p>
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
          <span className="current">5 Export</span>
        </div>

        <div className="export-body">
          <div className="export-preview-col">
            <div
              className={`export-preview checker ${isRaster && backgroundType === 'solid' ? 'solid-bg' : ''}`}
              style={isRaster && backgroundType === 'solid' ? { background: prefs.color } : undefined}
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
              Exports render from an immutable camera snapshot in a dedicated offscreen renderer. Checkerboard, panels, gap diagnostics and
              overlays are never written.
            </p>
            <div className="export-mem" data-testid="export-memory">
              Output {dimsLabel} · ~{memMB} MB working estimate
            </div>
            {viewLocked && (
              <div className="inline-alert alert-info">
                <strong>View locked</strong>
                <span>Export uses the frozen snapshot captured before locking.</span>
              </div>
            )}
          </div>

          <div className="export-options-col">
            <span className="overline">FORMAT</span>
            <div className="segmented segmented-md accent-ember format-segmented" role="radiogroup" aria-label="Export format">
              {FORMATS.map((f) => (
                <button
                  key={f.value}
                  type="button"
                  role="radio"
                  aria-checked={format === f.value}
                  title={f.title}
                  data-testid={f.testId}
                  disabled={ui.exportBusy || (f.value === 'webp' && !webpSupported)}
                  className={`segmented-item${format === f.value ? ' is-active' : ''}`}
                  onClick={() => setPrefs({ format: f.value, ...(f.value === 'jpeg' ? { background: 'solid' } : {}) })}
                >
                  {f.label}
                </button>
              ))}
            </div>
            {!webpSupported && <span className="muted-small">WebP encoder not available in this runtime.</span>}

            {isRaster && (
              <>
                <span className="overline">VIEW TO EXPORT</span>
                <div className="segmented segmented-md accent-ember" role="radiogroup" aria-label="View to export">
                  <button
                    type="button"
                    role="radio"
                    aria-checked={scope === 'current'}
                    className={`segmented-item${scope === 'current' ? ' is-active' : ''}`}
                    data-testid="export-scope-current"
                    onClick={() => setPrefs({ scope: 'current' })}
                    disabled={ui.exportBusy}
                  >
                    {viewLocked ? 'Locked' : 'Current'} {rendererMode === 'orbit' ? 'camera' : 'parallax'} view
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={scope === 'front'}
                    className={`segmented-item${scope === 'front' ? ' is-active' : ''}`}
                    data-testid="export-scope-front"
                    onClick={() => setPrefs({ scope: 'front' })}
                    disabled={ui.exportBusy}
                  >
                    Front / zero angle
                  </button>
                </div>

                {isRaster && rendererMode === 'tiefling' && scope === 'current' && !depthRaw && (
                  <span className="muted-small" data-testid="export-stereo-no-depth">
                    Stereo requires a depth map; export stays Full mono until depth is loaded.
                  </span>
                )}
                {stereoApplicable && (
                  <>
                    <span className="overline">STEREO DISPLAY · TIEFLING COMPAT</span>
                    <div className="segmented segmented-sm accent-ember" role="radiogroup" aria-label="Export stereo display mode">
                      {STEREO_MODES.map((mode) => (
                        <button
                          key={mode}
                          type="button"
                          role="radio"
                          aria-checked={stereoMode === mode}
                          className={`segmented-item${stereoMode === mode ? ' is-active' : ''}`}
                          data-testid={`export-stereo-${mode}`}
                          disabled={ui.exportBusy || (viewLocked && mode !== stereoMode)}
                          title={viewLocked ? 'Unlock the view to change stereo display mode' : stereoOutputModeLabel(mode)}
                          onClick={() => onStereoModeChange(mode)}
                        >
                          {mode === 'full' ? 'Full' : mode === 'hsbs' ? 'HSBS' : mode === 'fsbs' ? 'FSBS' : 'Anaglyph'}
                        </button>
                      ))}
                    </div>
                    <span className="muted-small" data-testid="export-stereo-dims">
                      {stereoMode === 'full'
                        ? `Mono output ${outWidth} × ${outHeight}`
                        : `${stereoOutputModeLabel(stereoMode)} · combined ${outWidth} × ${outHeight} · per eye ${stereoDims.perEyeWidth} × ${stereoDims.perEyeHeight}`}
                    </span>
                    {viewLocked && (
                      <span className="muted-small" data-testid="export-stereo-locked">
                        Locked view captures both eye states and the stereo mode used at lock time.
                      </span>
                    )}
                  </>
                )}

                <span className="overline">BACKGROUND</span>
                <div className="segmented segmented-md accent-ember" role="radiogroup" aria-label="Export background">
                  <button
                    type="button"
                    role="radio"
                    aria-checked={backgroundType === 'transparent'}
                    className={`segmented-item${backgroundType === 'transparent' ? ' is-active' : ''}`}
                    data-testid="export-bg-transparent"
                    onClick={() => setPrefs({ background: 'transparent' })}
                    disabled={ui.exportBusy || format === 'jpeg'}
                  >
                    Transparent
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={backgroundType === 'solid'}
                    className={`segmented-item${backgroundType === 'solid' ? ' is-active' : ''}`}
                    data-testid="export-bg-solid"
                    onClick={() => setPrefs({ background: 'solid' })}
                    disabled={ui.exportBusy}
                  >
                    Solid color
                  </button>
                  <label className="color-picker-wrap" title="Solid background color">
                    <input
                      type="color"
                      value={prefs.color}
                      onChange={(e) => setPrefs({ color: e.target.value, background: 'solid' })}
                      data-testid="export-color"
                      aria-label="Solid background color"
                      disabled={ui.exportBusy}
                    />
                    <span className="mono">{prefs.color}</span>
                  </label>
                </div>

                {(format === 'jpeg' || format === 'webp') && (
                  <div className="quality-row">
                    <span className="overline">QUALITY</span>
                    <input
                      type="range"
                      className="range"
                      min={10}
                      max={100}
                      step={1}
                      value={Math.round(prefs.quality * 100)}
                      data-testid="export-quality"
                      disabled={ui.exportBusy}
                      style={{ ['--fill' as string]: `${Math.round(prefs.quality * 100)}%` }}
                      onChange={(e) => setPrefs({ quality: Number(e.target.value) / 100 })}
                    />
                    <span className="mono">{Math.round(prefs.quality * 100)}%</span>
                  </div>
                )}

                <span className="overline">RESOLUTION</span>
                <div className="segmented segmented-sm accent-ember res-segmented" role="radiogroup" aria-label="Resolution preset">
                  {(['50', '100', '150', '200', 'custom'] as ExportResolutionPreset[]).map((p) => (
                    <button
                      key={p}
                      type="button"
                      role="radio"
                      aria-checked={prefs.resolutionPreset === p}
                      data-testid={`export-res-${p}`}
                      disabled={ui.exportBusy || frontLocked}
                      className={`segmented-item${prefs.resolutionPreset === p ? ' is-active' : ''}`}
                      onClick={() => setPrefs({ resolutionPreset: p })}
                    >
                      {p === 'custom' ? 'Custom' : `${p}%`}
                    </button>
                  ))}
                </div>
                <div className="dims-row">
                  <label className="dim-input">
                    <span>W</span>
                    <input
                      type="number"
                      min={1}
                      max={8192}
                      value={width}
                      disabled={frontLocked || ui.exportBusy || prefs.resolutionPreset !== 'custom'}
                      onChange={(e) => onWidthChange(Number(e.target.value))}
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
                      value={height}
                      disabled={frontLocked || ui.exportBusy || prefs.resolutionPreset !== 'custom'}
                      onChange={(e) => onHeightChange(Number(e.target.value))}
                      data-testid="export-height"
                    />
                  </label>
                  {frontLocked ? (
                    <span className="muted-small">Locked to native source size</span>
                  ) : (
                    <label className="lock-aspect-label">
                      <input
                        type="checkbox"
                        checked={prefs.lockAspect}
                        data-testid="export-lock-aspect"
                        onChange={(e) => setPrefs({ lockAspect: e.target.checked })}
                        disabled={ui.exportBusy}
                      />{' '}
                      Lock aspect
                    </label>
                  )}
                </div>
              </>
            )}

            {isDepth && (
              <>
                <span className="overline">DEPTH CHANNEL</span>
                <div className="segmented segmented-md accent-ember" role="radiogroup" aria-label="Depth channel">
                  <button
                    type="button"
                    role="radio"
                    aria-checked={prefs.depthSource === 'raw'}
                    className={`segmented-item${prefs.depthSource === 'raw' ? ' is-active' : ''}`}
                    data-testid="export-depth-raw"
                    onClick={() => setPrefs({ depthSource: 'raw' })}
                    disabled={ui.exportBusy}
                  >
                    Raw depth {depthRaw?.rawFloat ? '(float → 16-bit)' : '(8-bit)'}
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={prefs.depthSource === 'expanded'}
                    className={`segmented-item${prefs.depthSource === 'expanded' ? ' is-active' : ''}`}
                    data-testid="export-depth-expanded"
                    onClick={() => setPrefs({ depthSource: 'expanded' })}
                    disabled={ui.exportBusy}
                  >
                    Expanded render map (8-bit)
                  </button>
                </div>
                <div className="summary-box">
                  <span className="overline">SIDECAR</span>
                  <span className="muted-small">
                    A matching <code>.json</code> sidecar documents model provenance, depth direction, normalization, dimensions, source
                    SHA-256 and camera snapshot.
                  </span>
                </div>
              </>
            )}

            {isGlb && (
              <div className="summary-box">
                <span className="overline">GLB 2.5D SCENE</span>
                <span className="muted-small">
                  Self-contained glTF 2.0 binary: dense depth mesh (POSITION/NORMAL/TEXCOORD_0), embedded PNG texture, alpha-blend
                  double-sided material. Intended for inspection in Blender or glTF viewers.
                </span>
              </div>
            )}

            {isOra && (
              <div className="summary-box">
                <span className="overline">OPENRASTER LAYERED EXPORT</span>
                <span className="muted-small">
                  Editable layered file for Krita, GIMP and MyPaint: stored ZIP with mimetype, stack.xml, per-layer RGBA PNGs,
                  mergedimage.png and thumbnail. Layer order, names, opacity, visibility, masks, transforms and provenance labels are
                  preserved. PSD/EXR are not claimed: no round-trip writer is bundled in v0.4.
                </span>
              </div>
            )}

            <div className="summary-box" data-testid="export-summary">
              <span className="overline">OUTPUT SUMMARY</span>
              <strong>{summary.filename}</strong>
              {summary.lines.map((l) => (
                <span className="muted-small" key={l}>
                  {l}
                </span>
              ))}
            </div>

            {scope === 'front' && isRaster && backgroundType === 'solid' && format === 'png' && (
              <div className="inline-alert alert-info" role="note">
                <strong>Solid background</strong>
                <span>
                  Flattening over a solid color composites the source over the color. Use Transparent for the pixel-identical front export.
                </span>
              </div>
            )}
            {orbitFront && scope === 'current' && isRaster && (
              <div className="inline-alert alert-info" role="note">
                <span>Camera is at the neutral front. Choose “Front / zero angle” for the pixel-identical source export.</span>
              </div>
            )}
            {dimError && (
              <div className="inline-alert alert-error" role="alert" data-testid="export-error">
                <strong>Check dimensions</strong>
                <span>{dimError}</span>
              </div>
            )}
            {(format === 'depth-png' || format === 'glb') && !depthRaw && (
              <div className="inline-alert alert-error" role="alert" data-testid="export-error">
                <strong>No depth map</strong>
                <span>Generate or import a depth map before exporting {format === 'glb' ? 'GLB' : 'depth data'}.</span>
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
                disabled={ui.exportBusy || Boolean(dimError) || ((format === 'depth-png' || format === 'glb') && !depthRaw)}
                data-testid="export-confirm-btn"
              >
                {ui.exportBusy ? 'Exporting…' : `Export ${FORMATS.find((f) => f.value === format)?.label ?? ''}`}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
