import type { EditorAction, EditorState } from '../state/editorReducer';
import { ORBIT_LIMITS, orbitWarnings, isFrontView, type OrbitPreset } from '../renderer/orbitCamera';
import { RENDER_QUALITY_RESOLUTION } from '../renderer/depthMesh';
import { getModel } from '../models/registry';
import { PanelHeader, Segmented, SliderRow, Stepper, Toggle } from './ui';
import { VIEW_ZOOM_LIMITS } from '../state/project';
import { DEFAULT_STEREO, STEREO_LIMITS, stereoOutputDimensions, type StereoDisplayMode } from '../renderer/stereo';

interface Props {
  state: EditorState;
  dispatch: React.Dispatch<EditorAction>;
  onReset: () => void;
  onPreset: (preset: OrbitPreset) => void;
  onGenerateDepth: () => void;
  onImportDepth: () => void;
  onOpenExport: () => void;
  onToggleLock: () => void;
}

export function Inspector({ state, dispatch, onReset, onPreset, onGenerateDepth, onImportDepth, onOpenExport, onToggleLock }: Props) {
  const { parallax, orbit, rendererMode, exactFront, source, depthRaw, depthStatus, viewLocked } = state;
  const hasSource = source !== null;
  const hasDepth = depthRaw !== null;
  const camDisabled = !hasSource || viewLocked;
  const stereoDisabled = camDisabled || !hasDepth;
  const loading = depthStatus === 'loading';
  const warnings = orbitWarnings(orbit);
  const activeModelId = state.modelPreset === 'balanced' ? 'da3-small-onnx' : 'da2-vits-fp16';
  const activeModel = getModel(activeModelId);
  const inputSizes = activeModel?.inputSizes?.length ? activeModel.inputSizes : [512, 768, 1024];
  const updateP = (patch: Partial<typeof parallax>) => dispatch({ type: 'UPDATE_PARALLAX', patch });
  const updateO = (patch: Partial<typeof orbit>) => dispatch({ type: 'UPDATE_ORBIT', patch });
  const qualityOptions = (Object.keys(RENDER_QUALITY_RESOLUTION) as (keyof typeof RENDER_QUALITY_RESOLUTION)[]).map((q) => ({
    value: q,
    label: q === 'low' ? 'Low' : q === 'medium' ? 'Med' : 'High',
    testId: `quality-${q}`,
  }));

  return (
    <aside className="right-panel" data-testid="inspector" data-mode={rendererMode} aria-label="Inspector">
      <PanelHeader
        title="INSPECTOR"
        right={
          <div className="panel-header-actions">
            <button
              type="button"
              className={`link-btn lock-inline-btn${viewLocked ? ' is-locked' : ''}`}
              onClick={onToggleLock}
              data-testid="inspector-lock-btn"
              disabled={!hasSource}
              aria-pressed={viewLocked}
            >
              {viewLocked ? 'Unlock View' : 'Lock View'}
            </button>
            <button type="button" className="link-btn" onClick={onReset} data-testid="reset-settings-btn" disabled={camDisabled}>
              Reset
            </button>
          </div>
        }
      />

      <section className={`renderer-card ${rendererMode === 'orbit' ? 'orbit' : 'tiefling'}`}>
        <div className="renderer-card-top">
          <span className={`mode-chip ${rendererMode === 'orbit' ? 'blue' : 'ember'}`}>
            {rendererMode === 'tiefling' ? 'Tiefling Parallax' : 'Orbitable 2.5D'}
          </span>
          <span className="renderer-card-kind">{rendererMode === 'tiefling' ? 'Fast · shader mode' : 'Perspective · real pivot'}</span>
        </div>
        <p className="renderer-card-desc">
          {rendererMode === 'tiefling'
            ? 'Depth-displaced 2D mesh. Moves with the cursor; no camera rotation.'
            : 'A real perspective camera orbits the depth surface. One image never reveals the back or hidden sides.'}
        </p>
        {rendererMode === 'tiefling' && (
          <div className="shader-mode-row">
            <span className="overline">SHADER PATH</span>
            <Segmented
              options={[
                {
                  value: 'tiefling-compat',
                  label: 'Tiefling compat',
                  testId: 'shader-mode-compat',
                  title: 'Exact upstream rotate-only shader + 0.02 edge band (parity path)',
                },
                {
                  value: 'enhanced',
                  label: 'Enhanced',
                  testId: 'shader-mode-enhanced',
                  title: 'FabPoser Strafe ↔ Rotate blend + user-widenable edge preservation',
                },
              ]}
              value={parallax.shaderMode}
              onChange={(v) => updateP({ shaderMode: v as 'tiefling-compat' | 'enhanced' })}
              ariaLabel="Shader compatibility path"
              size="sm"
            />
          </div>
        )}
      </section>

      {rendererMode === 'tiefling' ? (
        <>
          <div className="inspector-block stereo-block" data-testid="stereo-panel">
            <div className="block-head">
              <span className="overline">STEREO DISPLAY · TIEFLING COMPAT</span>
              <span className="value-pill" data-testid="stereo-mode-value">
                {parallax.stereoMode === 'full'
                  ? 'FULL'
                  : parallax.stereoMode === 'hsbs'
                    ? 'HSBS'
                    : parallax.stereoMode === 'fsbs'
                      ? 'FSBS'
                      : 'ANAGLYPH'}
              </span>
            </div>
            <Segmented
              options={[
                { value: 'full', label: 'Full', testId: 'stereo-mode-full', title: 'Single mono Tiefling view (no stereo)' },
                {
                  value: 'hsbs',
                  label: 'Half SBS',
                  testId: 'stereo-mode-hsbs',
                  title: 'Half Side-by-Side: both eyes compressed horizontally into one output width',
                },
                {
                  value: 'fsbs',
                  label: 'Full SBS',
                  testId: 'stereo-mode-fsbs',
                  title: 'Full Side-by-Side: two full-resolution eyes adjacent (2× output width)',
                },
                {
                  value: 'anaglyph',
                  label: 'Anaglyph',
                  testId: 'stereo-mode-anaglyph',
                  title: 'Red/cyan anaglyph: left eye red channel, right eye green+blue channels',
                },
              ]}
              value={parallax.stereoMode}
              onChange={(v) => updateP({ stereoMode: v as StereoDisplayMode })}
              ariaLabel="Stereo display mode"
              size="sm"
              disabled={stereoDisabled}
            />
            <SliderRow
              label="3D strength (IPD)"
              value={parallax.stereoStrength}
              min={STEREO_LIMITS.strengthMin}
              max={STEREO_LIMITS.strengthMax}
              step={STEREO_LIMITS.strengthStep}
              onChange={(v) => updateP({ stereoStrength: v })}
              format={(v) => v.toFixed(3)}
              testId="stereo-strength"
              disabled={stereoDisabled}
              hint="Tiefling-style horizontal eye-offset strength (0–0.4, default 0.04). Not physical binocular reconstruction."
            />
            <div className="toggle-row">
              <span>Swap left / right eye views</span>
              <Toggle
                label="Swap stereo eyes"
                checked={parallax.stereoSwapEyes}
                onChange={(v) => updateP({ stereoSwapEyes: v })}
                testId="stereo-swap-eyes"
                disabled={stereoDisabled}
              />
            </div>
            <div className="field-row stereo-actions">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                data-testid="stereo-reset-btn"
                disabled={stereoDisabled}
                onClick={() =>
                  updateP({
                    stereoMode: DEFAULT_STEREO.displayMode,
                    stereoStrength: DEFAULT_STEREO.strength,
                    stereoSwapEyes: DEFAULT_STEREO.swapEyes,
                  })
                }
              >
                Reset stereo
              </button>
              <span className="muted-small" data-testid="stereo-dims-info">
                {(() => {
                  const d = stereoOutputDimensions(parallax.stereoMode, hasSource ? source!.width : 1, hasSource ? source!.height : 1);
                  return parallax.stereoMode === 'full'
                    ? `Mono ${d.combinedWidth} × ${d.combinedHeight}`
                    : `Combined ${d.combinedWidth} × ${d.combinedHeight} · per eye ${d.perEyeWidth} × ${d.perEyeHeight}`;
                })()}
              </span>
            </div>
            {!hasDepth && (
              <div className="inline-alert alert-info" data-testid="stereo-no-depth" role="note">
                <strong>Depth map required</strong>
                <span>
                  Import or generate a depth map to enable HSBS, FSBS or Anaglyph. Until then the viewport and exports stay Full mono.
                </span>
              </div>
            )}
            <div className="note-box" data-testid="stereo-note">
              Tiefling-compatible stereo is a presentation of Tiefling Parallax: two eye views evaluate opposing horizontal offsets from the
              same source and depth. It is not a reconstructed binocular 3D camera. HSBS compresses horizontally, FSBS doubles output width,
              Anaglyph uses red (left) / cyan (right). Lock View freezes both eye states.
            </div>
          </div>

          <div className="inspector-block">
            <div className="block-head">
              <span className="overline">CAMERA MOVEMENT</span>
              <span className="value-pill" data-testid="camera-movement-value">
                {parallax.cameraMovement.toFixed(2)}
              </span>
            </div>
            <div className="camera-movement-slider">
              <input
                type="range"
                className="range"
                aria-label="Camera Movement (Strafe to Rotate)"
                data-testid="camera-movement"
                min={0}
                max={0.5}
                step={0.01}
                value={parallax.cameraMovement}
                style={{ ['--fill' as string]: `${(parallax.cameraMovement / 0.5) * 100}%` }}
                disabled={camDisabled}
                onChange={(e) => updateP({ cameraMovement: Number(e.target.value) })}
              />
              <div className="camera-movement-labels">
                <span>Strafe</span>
                <span className="arrow" aria-hidden="true">
                  ↔
                </span>
                <span>Rotate</span>
              </div>
            </div>
            <div className="note-box" data-testid="camera-movement-note">
              Tiefling's focus parameter (0–0.5, default 0.25). In Tiefling-compat path it scales focus-relative rotate displacement exactly
              like upstream (Strafe ↔ Rotate labels are inherited). It does not rotate a 3D camera or invent hidden surfaces.
            </div>
          </div>

          <div className="inspector-block">
            <span className="overline">PARALLAX CONTROLS</span>
            <SliderRow
              label="Sensitivity"
              value={parallax.sensitivity}
              min={0}
              max={5}
              step={0.01}
              onChange={(v) => updateP({ sensitivity: v })}
              testId="sensitivity"
              disabled={camDisabled}
            />
            <SliderRow
              label="View zoom"
              value={parallax.viewZoom ?? 1}
              min={VIEW_ZOOM_LIMITS.min}
              max={VIEW_ZOOM_LIMITS.max}
              step={VIEW_ZOOM_LIMITS.step}
              onChange={(v) => updateP({ viewZoom: v })}
              format={(v) => `${Math.round(v * 100)}%`}
              testId="parallax-zoom"
              disabled={camDisabled}
              hint="Picture zoom for the Tiefling view. Ctrl+wheel or Ctrl +/- zooms the artwork, never the app interface; double-click resets to 100%."
            />
            <SliderRow
              label="Focus depth"
              value={parallax.focusDepth}
              min={0}
              max={1}
              step={0.01}
              onChange={(v) => updateP({ focusDepth: v })}
              testId="focus-depth"
              disabled={camDisabled}
              hint="Neutral depth plane: vertices at this depth do not move."
            />
            <SliderRow
              label="X offset"
              value={parallax.offsetX}
              min={-1}
              max={1}
              step={0.01}
              format={(v) => v.toFixed(2)}
              onChange={(v) => updateP({ offsetX: v })}
              testId="offset-x"
              disabled={camDisabled}
            />
            <SliderRow
              label="Y offset"
              value={parallax.offsetY}
              min={-1}
              max={1}
              step={0.01}
              format={(v) => v.toFixed(2)}
              onChange={(v) => updateP({ offsetY: v })}
              testId="offset-y"
              disabled={camDisabled}
            />
            <SliderRow
              label="Edge preservation"
              value={parallax.edgePreservation}
              min={0}
              max={1}
              step={0.01}
              onChange={(v) => updateP({ edgePreservation: v })}
              testId="edge-preservation"
              disabled={camDisabled}
            />
            <details className="advanced-details" data-testid="advanced-details">
              <summary>Advanced: X/Y sensitivity, edge smoothing &amp; masks</summary>
              <div className="two-col-sliders">
                <SliderRow
                  label="Sensitivity X"
                  value={parallax.sensitivityX}
                  min={-3}
                  max={3}
                  step={0.05}
                  onChange={(v) => updateP({ sensitivityX: v })}
                  testId="sensitivity-x"
                  disabled={camDisabled}
                />
                <SliderRow
                  label="Sensitivity Y"
                  value={parallax.sensitivityY}
                  min={-3}
                  max={3}
                  step={0.05}
                  onChange={(v) => updateP({ sensitivityY: v })}
                  testId="sensitivity-y"
                  disabled={camDisabled}
                />
              </div>
              <div className="field-row">
                <label htmlFor="mask-aware-toggle">Mask-aware expansion</label>
                <Toggle
                  id="mask-aware-toggle"
                  label="Mask-aware expansion"
                  checked={parallax.maskAwareExpansion}
                  onChange={(v) => updateP({ maskAwareExpansion: v })}
                  testId="mask-aware-toggle"
                />
              </div>
              <div className="field-row">
                <label htmlFor="edge-smoothing-toggle">Edge-aware smoothing</label>
                <Toggle
                  id="edge-smoothing-toggle"
                  label="Edge-aware smoothing"
                  checked={parallax.edgeAwareSmoothing}
                  onChange={(v) => updateP({ edgeAwareSmoothing: v })}
                  testId="edge-smoothing-toggle"
                />
              </div>
            </details>
          </div>

          <div className="inspector-block depth-quality-block">
            <span className="overline">DEPTH &amp; QUALITY</span>
            <div className="field-row">
              <label htmlFor="depth-map-size">Depth map size</label>
              <select
                id="depth-map-size"
                data-testid="depth-map-size"
                className="select"
                value={parallax.depthMapSize}
                disabled={camDisabled}
                onChange={(e) => updateP({ depthMapSize: Number(e.target.value) })}
                title="Square model input size for automatic depth; larger = finer, slower"
              >
                {inputSizes.map((s) => (
                  <option key={s} value={s}>
                    {s} px
                  </option>
                ))}
              </select>
            </div>
            <div className="field-row">
              <label>Expansion radius</label>
              <Stepper
                label="Expansion radius"
                value={parallax.expansionRadius}
                min={0}
                max={24}
                unit="px"
                testId="expansion-radius"
                onChange={(v) => updateP({ expansionRadius: v })}
              />
            </div>
            <div className="field-row">
              <label>Render quality</label>
              <Segmented
                options={qualityOptions}
                value={parallax.renderQuality}
                onChange={(v) => updateP({ renderQuality: v })}
                ariaLabel="Render quality"
                size="sm"
              />
            </div>
            <div className="field-row">
              <label htmlFor="idle-motion-toggle">Idle movement</label>
              <div className="field-inline">
                <span className="muted-small">Off while editing</span>
                <Toggle
                  id="idle-motion-toggle"
                  label="Idle movement"
                  checked={parallax.idleMotion}
                  onChange={(v) => updateP({ idleMotion: v })}
                  testId="idle-motion-toggle"
                />
              </div>
            </div>
            <div className="field-row">
              <label>Depth preview</label>
              <Segmented
                options={[
                  { value: 'raw', label: 'Raw', testId: 'preview-raw' },
                  { value: 'expanded', label: 'Expanded', testId: 'preview-expanded' },
                  { value: 'diff', label: 'Δ Diff', testId: 'preview-diff' },
                ]}
                value={parallax.depthPreview}
                onChange={(v) => dispatch({ type: 'UPDATE_PARALLAX', patch: { depthPreview: v }, tag: 'preview-mode' })}
                ariaLabel="Depth preview mode"
                size="sm"
              />
            </div>
          </div>

          <div className="inspector-actions">
            <button
              type="button"
              className="btn btn-primary btn-block"
              onClick={onGenerateDepth}
              disabled={!hasSource || loading}
              data-testid="inspector-generate-btn"
            >
              {loading ? 'Generating depth…' : `Generate with ${state.modelPreset === 'balanced' ? 'DA3 Small' : 'DA2 Small'}`}
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-block"
              onClick={onImportDepth}
              disabled={loading}
              data-testid="inspector-import-depth-btn"
            >
              Import custom depth map
            </button>
          </div>
          <div className="engine-status-line" data-testid="engine-status-line">
            <i className={depthRaw ? 'dot green' : loading ? 'dot blue' : 'dot muted'} />
            <span>
              {depthRaw
                ? depthRaw.metadata.source === 'model'
                  ? `Depth cached · ${depthRaw.metadata.modelId ?? 'model'} (${depthRaw.metadata.precision ?? '?'}) · ${depthRaw.metadata.durationMs ? (depthRaw.metadata.durationMs / 1000).toFixed(2) + ' s' : 'reused'} · ${depthRaw.metadata.provider === 'webgpu' ? 'WebGPU validated' : 'WASM'}`
                  : `Custom depth ready · ${depthRaw.width}×${depthRaw.height}`
                : loading
                  ? 'Working in background worker…'
                  : 'No depth yet · custom depth works without a model'}
            </span>
          </div>
        </>
      ) : (
        <>
          {warnings.length > 0 && (
            <div className="inline-alert alert-warning" role="status" data-testid="orbit-warning">
              <strong>Beyond recommended range</strong>
              {warnings.map((w) => (
                <span key={w.field}>{w.message}</span>
              ))}
              <div className="alert-actions">
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => onPreset('front')}>
                  Reset to front
                </button>
              </div>
            </div>
          )}
          <div className="inspector-block">
            <span className="overline">CAMERA ORIENTATION</span>
            <SliderRow
              label="Yaw"
              value={orbit.yawDeg}
              min={-ORBIT_LIMITS.hardYawDeg}
              max={ORBIT_LIMITS.hardYawDeg}
              step={0.5}
              format={(v) => `${v > 0 ? '+' : ''}${v.toFixed(1)}°`}
              onChange={(v) => updateO({ yawDeg: v })}
              testId="orbit-yaw"
              disabled={camDisabled}
            />
            <SliderRow
              label="Pitch"
              value={orbit.pitchDeg}
              min={-ORBIT_LIMITS.hardPitchDeg}
              max={ORBIT_LIMITS.hardPitchDeg}
              step={0.5}
              format={(v) => `${v > 0 ? '+' : ''}${v.toFixed(1)}°`}
              onChange={(v) => updateO({ pitchDeg: v })}
              testId="orbit-pitch"
              disabled={camDisabled}
            />
            <SliderRow
              label="Roll"
              value={orbit.rollDeg}
              min={-ORBIT_LIMITS.hardRollDeg}
              max={ORBIT_LIMITS.hardRollDeg}
              step={0.5}
              format={(v) => `${v > 0 ? '+' : ''}${v.toFixed(1)}°`}
              onChange={(v) => updateO({ rollDeg: v })}
              testId="orbit-roll"
              disabled={camDisabled}
            />
          </div>
          <div className="inspector-block">
            <span className="overline">LENS &amp; PIVOT</span>
            <SliderRow
              label="Field of view"
              value={orbit.fovDeg}
              min={ORBIT_LIMITS.minFovDeg}
              max={ORBIT_LIMITS.maxFovDeg}
              step={1}
              format={(v) => `${v.toFixed(0)}°`}
              onChange={(v) => updateO({ fovDeg: v })}
              testId="orbit-fov"
              disabled={camDisabled}
            />
            <SliderRow
              label="Zoom"
              value={orbit.zoom}
              min={ORBIT_LIMITS.minZoom}
              max={ORBIT_LIMITS.maxZoom}
              step={0.01}
              format={(v) => `${v.toFixed(2)}×`}
              onChange={(v) => updateO({ zoom: v })}
              testId="orbit-zoom"
              disabled={camDisabled}
            />
            <SliderRow
              label="Orbit sensitivity"
              value={orbit.sensitivity}
              min={0.05}
              max={1.5}
              step={0.01}
              format={(v) => `${v.toFixed(2)}°/px`}
              onChange={(v) => updateO({ sensitivity: v })}
              testId="orbit-sensitivity"
              disabled={camDisabled}
            />
            <div className="target-grid">
              {(['targetX', 'targetY', 'targetZ'] as const).map((key) => (
                <label key={key} className="target-input">
                  <span>{key === 'targetX' ? 'Target X' : key === 'targetY' ? 'Target Y' : 'Target Z'}</span>
                  <input
                    type="number"
                    className="number-input"
                    step={0.05}
                    min={-2}
                    max={2}
                    value={Number(orbit[key].toFixed(2))}
                    data-testid={`orbit-${key}`}
                    onChange={(e) => updateO({ [key]: Number(e.target.value) } as Partial<typeof orbit>)}
                  />
                </label>
              ))}
            </div>
          </div>
          <div className="inspector-block">
            <span className="overline">VIEW PRESETS</span>
            <div className="preset-grid">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={camDisabled}
                onClick={() => onPreset('front')}
                data-testid="preset-front"
              >
                Front
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={camDisabled}
                onClick={() => onPreset('three-quarter')}
                data-testid="preset-three-quarter"
              >
                ¾ View
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={camDisabled}
                onClick={() => onPreset('left')}
                data-testid="preset-left"
              >
                Left
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={camDisabled}
                onClick={() => onPreset('right')}
                data-testid="preset-right"
              >
                Right
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled
                title="A single image cannot reveal the back of the character"
                data-testid="preset-back"
              >
                Back (unavailable)
              </button>
            </div>
            <p className="muted-small presets-note">Back is unavailable from a single image: the unseen sides are not reconstructed.</p>
          </div>
          <div className="inspector-block">
            <span className="overline">DIAGNOSTICS</span>
            <div className="field-row">
              <label htmlFor="gap-overlay-toggle">Gap overlay (holes)</label>
              <Toggle
                id="gap-overlay-toggle"
                label="Gap overlay"
                checked={orbit.gapOverlay}
                onChange={(v) => updateO({ gapOverlay: v })}
                testId="gap-overlay-toggle"
              />
            </div>
            <p className="muted-small">
              Amber marks background exposed between depth edges while orbiting. It is a preview diagnostic and is never written to
              transparent exports.
            </p>
          </div>
          <div className="inspector-actions">
            <button
              type="button"
              className="btn btn-orbit btn-block"
              onClick={() => onPreset('front')}
              data-testid="reset-camera-btn"
              disabled={camDisabled}
            >
              Reset camera to front
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-block"
              onClick={onOpenExport}
              disabled={!hasSource}
              data-testid="inspector-export-btn"
            >
              Export this camera view
            </button>
          </div>
          <div className="engine-status-line" data-testid="orbit-status-line">
            <i className={isFrontView(orbit) ? 'dot green' : warnings.length ? 'dot amber' : 'dot blue'} />
            <span>
              {exactFront
                ? 'Exact front view — untouched source pixels'
                : isFrontView(orbit)
                  ? 'Camera at neutral front · real transform ready'
                  : `Camera yaw ${orbit.yawDeg.toFixed(1)}° · pitch ${orbit.pitchDeg.toFixed(1)}° · no regeneration`}
            </span>
          </div>
        </>
      )}
      <p className="inspector-foot">
        Press <kbd>?</kbd> for shortcuts · <kbd>0</kbd> front · <kbd>F</kbd> frame
      </p>
    </aside>
  );
}
