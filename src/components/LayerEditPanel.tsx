import { useMemo, useRef, useState } from 'react';
import type { EditorAction, EditorState } from '../state/editorReducer';
import { Badge, PanelHeader, SectionTitle, Segmented, SliderRow, Toggle } from './ui';
import { DEFAULT_DEPTH_TOOL, type DepthToolSettings, type LayerEditTarget } from '../state/editing';
import {
  buildLayerBufferCommand,
  layerAlphaBaseMask,
  layerDepthBase,
  layerEffectiveAlpha,
  layerEffectivelyLocked,
  layerHasOwnedFlag,
  layerOriginalDepth,
  layerOriginalMask,
} from '../state/layerEditing';
import { edgeRefineMask, featherMask, invertMask, morphMask } from '../lib/maskEditor';
import { filterDepth, regionFillDepth, remapDepth } from '../lib/depthEditor';
import { decodeSourceImage } from '../lib/image';
import { encodePng } from '../lib/png';
import { saveLocalFile } from '../nativeHost';
import { bytesToBase64 } from '../lib/base64';

interface Props {
  state: EditorState;
  dispatch: React.Dispatch<EditorAction>;
  onToast: (tone: 'info' | 'success' | 'warning' | 'error', message: string) => void;
}

const LAYER_DEPTH_MODES: { value: DepthToolSettings['mode']; label: string; testId: string; title: string }[] = [
  { value: 'near', label: 'Near', testId: 'layer-depth-tool-near', title: 'Push painted local depth toward the camera (brighter = near)' },
  { value: 'far', label: 'Far', testId: 'layer-depth-tool-far', title: 'Push painted local depth away (darker = far)' },
  { value: 'set', label: 'Set', testId: 'layer-depth-tool-set', title: 'Set painted local depth to the exact value' },
  { value: 'sample', label: 'Sample', testId: 'layer-depth-tool-sample', title: 'Sample layer-local depth without painting' },
  { value: 'smooth', label: 'Smooth', testId: 'layer-depth-tool-smooth', title: 'Edge-aware smooth brush on layer-local depth' },
  { value: 'sharpen', label: 'Sharpen', testId: 'layer-depth-tool-sharpen', title: 'Sharpen layer-local depth brush' },
  { value: 'blur', label: 'Blur', testId: 'layer-depth-tool-blur', title: 'Edge-aware blur brush on layer-local depth' },
  { value: 'flatten', label: 'Flatten', testId: 'layer-depth-tool-flatten', title: 'Flatten painted local depth toward the value' },
  { value: 'erase', label: 'Erase edits', testId: 'layer-depth-tool-erase', title: 'Restore raw imported local depth inside the brush' },
];

function shortHash(hash: string | undefined): string {
  if (!hash) return '—';
  return `${hash.slice(0, 8)}…${hash.slice(-6)}`;
}

export function LayerEditPanel({ state, dispatch, onToast }: Props) {
  const source = state.source;
  const scene = state.scene;
  const layer = scene.layers.find((l) => l.id === state.selectedLayerId) ?? null;
  const tool = state.maskTool;
  const depthTool = state.depthTool;
  const prefs = state.layerEdit;
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [busy, setBusy] = useState(false);

  const sourcePreviewUrl = useMemo(() => {
    if (!source) return '';
    try {
      return `data:${source.mime || 'image/png'};base64,${bytesToBase64(source.bytes)}`;
    } catch {
      return '';
    }
  }, [source]);

  if (!source) {
    return (
      <aside className="right-panel" data-testid="layer-panel">
        <PanelHeader title="Layer editor" />
        <div className="panel-empty">Import an image to edit per-layer alpha and depth.</div>
      </aside>
    );
  }
  if (!layer) {
    return (
      <aside className="right-panel" data-testid="layer-panel">
        <PanelHeader title="Layer editor" />
        <div className="panel-empty">Select a scene layer.</div>
      </aside>
    );
  }

  const { width, height } = source;
  const editable = layer.kind !== 'source' && layer.id !== 'source';
  const locked = layerEffectivelyLocked(scene, layer);
  const alphaEdited = layerHasOwnedFlag(layer, 'rawMask');
  const depthEdited = layerHasOwnedFlag(layer, 'rawLayerDepth');
  const alphaBase = editable ? layerAlphaBaseMask(layer, width, height) : new Uint8Array(width * height);
  const depthBase = editable ? layerDepthBase(layer, width, height) : new Uint8Array(width * height);
  const effectiveAlpha = editable ? layerEffectiveAlpha(layer, source.rgba, width, height) : null;
  const refs = layer.assetRefs;
  const layerChoices = scene.layers.filter((l) => l.kind !== 'source' && l.id !== 'source');

  const buffers = { sourceRgba: source.rgba, sourceSha256: source.sha256, width, height };

  const commitBuffer = async (target: LayerEditTarget, label: string, next: Uint8Array, restore = false): Promise<boolean> => {
    if (!editable) {
      onToast('info', 'Original composite is immutable; select an imported or cutout layer.');
      return false;
    }
    if (locked) {
      onToast('warning', `Layer “${layer.name}” or its parent group is locked. Unlock it before editing.`);
      return false;
    }
    setBusy(true);
    try {
      const command = await buildLayerBufferCommand({
        layer,
        buffers,
        target,
        label,
        afterBuffer: next,
        restore,
      });
      dispatch({ type: 'APPLY_EDIT', command });
      return true;
    } catch (err) {
      onToast('error', `Layer ${target} edit failed: ${err instanceof Error ? err.message : String(err)}`);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const applyAlpha = async (next: Uint8Array, label: string): Promise<boolean> => {
    let same = next.length === alphaBase.length;
    if (same) {
      for (let i = 0; i < next.length; i++) {
        if (next[i] !== alphaBase[i]) {
          same = false;
          break;
        }
      }
    }
    if (same) {
      onToast('info', `${label}: no change.`);
      return false;
    }
    return await commitBuffer('alpha', label, next);
  };

  const applyDepth = async (next: Uint8Array, label: string): Promise<boolean> => {
    let same = next.length === depthBase.length;
    if (same) {
      for (let i = 0; i < next.length; i++) {
        if (next[i] !== depthBase[i]) {
          same = false;
          break;
        }
      }
    }
    if (same) {
      onToast('info', `${label}: no change.`);
      return false;
    }
    return await commitBuffer('depth', label, next);
  };

  const restoreAlpha = async () => {
    if (!alphaEdited) {
      onToast('info', 'Layer alpha already matches the imported original.');
      return;
    }
    const original = layerOriginalMask(layer);
    const buffer = original ?? new Uint8Array(width * height);
    const committed = await commitBuffer('alpha', 'Restore original layer alpha', buffer, true);
    if (committed) onToast('info', 'Restored original imported layer alpha (edited asset retained in history).');
  };

  const restoreDepth = async () => {
    if (!depthEdited) {
      onToast('info', 'Layer already uses the imported raw depth; no local depth edits to restore.');
      return;
    }
    const original = layerOriginalDepth(layer);
    const buffer = original ?? new Uint8Array(width * height);
    const committed = await commitBuffer('depth', 'Restore original layer depth', buffer, true);
    if (committed) onToast('info', 'Restored original raw imported layer depth (edited surface retained in history).');
  };

  const handleImportAlpha = async (file: File) => {
    try {
      setBusy(true);
      const bytes = new Uint8Array(await file.arrayBuffer());
      const decoded = await decodeSourceImage({ bytes, name: file.name, mime: file.type || 'image/png' });
      if (decoded.width !== width || decoded.height !== height) {
        onToast('error', `Layer mask dimensions ${decoded.width}×${decoded.height} do not match layer/source ${width}×${height}.`);
        return;
      }
      const out = new Uint8Array(width * height);
      let hasAlpha = false;
      for (let i = 0; i < out.length; i++) if (decoded.rgba[i * 4 + 3] < 250) hasAlpha = true;
      for (let i = 0; i < out.length; i++) out[i] = hasAlpha ? decoded.rgba[i * 4 + 3] : decoded.rgba[i * 4];
      const imported = await applyAlpha(out, `Import layer mask (${file.name})`);
      if (imported) {
        onToast('success', `Layer-local mask imported — ${hasAlpha ? 'alpha channel' : 'grayscale red channel'} — ${width}×${height}`);
      }
    } catch (err) {
      onToast('error', `Layer mask import failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(false);
    }
  };

  const exportAlpha = async () => {
    const eff = effectiveAlpha ?? layerEffectiveAlpha(layer, source.rgba, width, height);
    const rgba = new Uint8Array(width * height * 4);
    for (let i = 0; i < width * height; i++) {
      rgba[i * 4] = eff[i];
      rgba[i * 4 + 1] = eff[i];
      rgba[i * 4 + 2] = eff[i];
      rgba[i * 4 + 3] = 255;
    }
    const bytes = encodePng(rgba, width, height);
    const base = source.name.replace(/\.[^.]+$/, '') || 'fabposer';
    const slug = layer.id.replace(/[^a-zA-Z0-9_-]+/g, '-');
    const saved = await saveLocalFile(`${base}_${slug}_layer-alpha.png`, bytes, 'image/png');
    if (saved)
      onToast('success', `Layer-local alpha exported — ${width}×${height} 8-bit grayscale PNG (${(bytes.length / 1024).toFixed(1)} KB)`);
  };

  return (
    <aside className="right-panel layer-edit-panel" data-testid="layer-panel">
      <PanelHeader
        title="Layer editor"
        right={
          <Badge tone={editable ? (locked ? 'amber' : 'blue') : 'neutral'}>
            {editable ? (locked ? 'LOCKED' : 'EDITABLE') : 'SOURCE LOCKED'}
          </Badge>
        }
      />
      <div className="reconstruct-card" data-testid="layer-editor-target-card">
        <label className="field-label">
          Selected layer
          <select
            className="select-input"
            data-testid="layer-select"
            value={layer.id}
            onChange={(e) => dispatch({ type: 'SELECT_LAYER', id: e.target.value })}
          >
            {layer.id === 'source' && <option value="source">Original composite (immutable)</option>}
            {layerChoices.length === 0 && layer.id !== 'source' && <option value={layer.id}>{layer.name}</option>}
            {layerChoices.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name} ({l.id})
              </option>
            ))}
          </select>
        </label>
        {!editable && (
          <div className="hint-box">
            The original composite layer is immutable. Select an imported semantic layer or cutout to edit its own alpha and local depth.
          </div>
        )}
        {editable && (
          <>
            <div className="hint-box" data-testid="layer-editing-scope-note">
              {prefs.target === 'alpha'
                ? `Editing LAYER-LOCAL ALPHA of “${layer.name}”. This is NOT the global/source mask (Mask mode). Raw imported image pixels and source stay immutable; edits are stored as this layer's own matte asset.`
                : `Editing LAYER-LOCAL DEPTH SURFACE of “${layer.name}” (bright = near). This is NOT the global depth map (Depth mode). Layer z-offset depthOffset (${layer.transform.depthOffset.toFixed(2)}) stays separate and unchanged.`}
            </div>
            <div className="field-row">
              <button
                type="button"
                className={`btn btn-sm ${prefs.target === 'alpha' ? 'btn-primary' : 'btn-secondary'}`}
                data-testid="layer-target-alpha"
                onClick={() =>
                  dispatch({
                    type: 'SET_LAYER_EDIT',
                    patch: { target: 'alpha', preview: prefs.preview === 'composite' ? 'composite' : 'alpha' },
                  })
                }
              >
                Layer alpha
              </button>
              <button
                type="button"
                className={`btn btn-sm ${prefs.target === 'depth' ? 'btn-primary' : 'btn-secondary'}`}
                data-testid="layer-target-depth"
                onClick={() =>
                  dispatch({
                    type: 'SET_LAYER_EDIT',
                    patch: { target: 'depth', preview: prefs.preview === 'composite' ? 'composite' : 'depth' },
                  })
                }
              >
                Layer local depth
              </button>
            </div>
            <div className="hint-box" data-testid="layer-transform-note">
              local pixel → world: rotate {layer.transform.rotation.toFixed(1)}°, scale {layer.transform.scale.toFixed(2)}, translate (
              {layer.transform.x.toFixed(1)}, {layer.transform.y.toFixed(1)}) · provenance <strong>{layer.provenance}</strong>
              {layer.seeThrough ? (layer.userCorrected ? ' ? AI-inferred origin ? USER-CORRECTED' : ' ? AI-inferred (uncorrected)') : ''}
            </div>
          </>
        )}
      </div>

      {editable && (
        <>
          <SectionTitle
            right={
              <Badge tone={prefs.target === 'alpha' ? 'green' : 'blue'}>{prefs.target === 'alpha' ? 'LAYER ALPHA' : 'LAYER DEPTH'}</Badge>
            }
          >
            Visual inspection
          </SectionTitle>
          <Segmented
            ariaLabel="Layer preview"
            value={prefs.preview}
            onChange={(preview) => dispatch({ type: 'SET_LAYER_EDIT', patch: { preview } })}
            options={[
              { value: 'composite', label: 'Composite', testId: 'layer-preview-composite' },
              { value: 'alpha', label: 'Alpha', testId: 'layer-preview-alpha' },
              { value: 'depth', label: 'Depth', testId: 'layer-preview-depth' },
            ]}
          />
          <div className="toggle-row">
            <span>Show raw imported asset (raw vs edited)</span>
            <Toggle
              label="Raw layer asset"
              checked={prefs.showRaw}
              testId="layer-preview-raw"
              onChange={(showRaw) => dispatch({ type: 'SET_LAYER_EDIT', patch: { showRaw } })}
            />
          </div>
          <div className="toggle-row">
            <span>Isolate selected layer (composite preview)</span>
            <Toggle
              label="Isolate layer"
              checked={prefs.isolate}
              testId="layer-preview-isolated"
              onChange={(isolate) => dispatch({ type: 'SET_LAYER_EDIT', patch: { isolate } })}
            />
          </div>
          <div className="toggle-row">
            <span>Edge overlay (selected layer alpha boundary)</span>
            <Toggle
              label="Edge overlay"
              checked={prefs.showEdges}
              testId="layer-preview-edges"
              onChange={(showEdges) => dispatch({ type: 'SET_LAYER_EDIT', patch: { showEdges } })}
            />
          </div>
          <div className="reconstruct-card" data-testid="layer-source-reference">
            {sourcePreviewUrl && (
              <img src={sourcePreviewUrl} alt="Original source comparison reference" className="reconstruct-source-thumb" />
            )}
            <div className="reconstruct-source-meta">
              <strong>Original source reference</strong>
              <div>
                {width} × {height} · {source.mime}
              </div>
              <code title={source.sha256}>SHA-256 {shortHash(source.sha256)} (immutable)</code>
            </div>
          </div>

          <SectionTitle>Asset ownership &amp; hashes</SectionTitle>
          <div className="reconstruct-card" data-testid="layer-inspector">
            <div className="hint-box">
              Raw imports stay immutable; user edits occupy separate edited assets with stable IDs and SHA-256 hashes.
            </div>
            <div className="field-row">
              <span>Original image</span>
              <code data-testid="layer-asset-original-image">
                {refs?.originalImage?.id ?? 'layer image'} · {shortHash(refs?.originalImage?.sha256)}
              </code>
            </div>
            <div className="field-row">
              <span>Original alpha hash</span>
              <code data-testid="layer-asset-original-alpha">{shortHash(refs?.originalAlpha?.sha256)}</code>
            </div>
            <div className="field-row">
              <span>Original imported mask</span>
              <code data-testid="layer-asset-original-mask">
                {refs?.originalMask
                  ? `${refs.originalMask.id} · ${shortHash(refs.originalMask.sha256)}`
                  : 'none (derived from layer image alpha)'}
              </code>
            </div>
            <div className="field-row">
              <span>Raw imported layer depth</span>
              <code data-testid="layer-asset-raw-depth">
                {refs?.rawDepth ? `${refs.rawDepth.id} · ${shortHash(refs.rawDepth.sha256)}` : 'none (fallback scene depth)'}
              </code>
            </div>
            <div className="field-row">
              <span>Edited alpha {alphaEdited ? `(rev ${refs?.alphaRevision ?? 0})` : ''}</span>
              <code data-testid="layer-asset-edited-alpha">
                {alphaEdited
                  ? `${refs?.editedAlpha?.id ?? layer.id} · ${shortHash(refs?.editedAlpha?.sha256)}`
                  : 'not edited (raw alpha active)'}
              </code>
            </div>
            <div className="field-row">
              <span>Edited local depth {depthEdited ? `(rev ${refs?.depthRevision ?? 0})` : ''}</span>
              <code data-testid="layer-asset-edited-depth">
                {depthEdited
                  ? `${refs?.editedDepth?.id ?? layer.id} · ${shortHash(refs?.editedDepth?.sha256)}`
                  : 'not edited (raw/fallback depth active)'}
              </code>
            </div>
          </div>
        </>
      )}

      {editable && prefs.target === 'alpha' && (
        <>
          <SectionTitle
            right={<Badge tone={alphaEdited ? 'amber' : 'blue'}>{alphaEdited ? 'EDITED · raw kept' : 'RAW IMPORTED ALPHA'}</Badge>}
          >
            Layer alpha brush
          </SectionTitle>
          <Segmented
            ariaLabel="Layer alpha brush mode"
            value={tool.mode}
            onChange={(mode) => dispatch({ type: 'SET_MASK_TOOL', patch: { mode } })}
            options={[
              { value: 'paint', label: 'Paint', testId: 'layer-alpha-tool-paint' },
              { value: 'erase', label: 'Erase', testId: 'layer-alpha-tool-erase' },
            ]}
          />
          <button
            type="button"
            className="btn btn-secondary btn-block btn-sm"
            data-testid="layer-alpha-soft-brush"
            onClick={() => dispatch({ type: 'SET_MASK_TOOL', patch: { hardness: 0.05, size: Math.max(36, tool.size) } })}
          >
            Soft brush preset (soft edge)
          </button>
          <SliderRow
            label="Size (layer-local px)"
            value={tool.size}
            min={1}
            max={160}
            step={1}
            onChange={(size) => dispatch({ type: 'SET_MASK_TOOL', patch: { size } })}
            format={(v) => `${v.toFixed(0)} px`}
            testId="layer-alpha-size"
          />
          <SliderRow
            label="Hardness"
            value={tool.hardness}
            min={0}
            max={1}
            step={0.01}
            onChange={(hardness) => dispatch({ type: 'SET_MASK_TOOL', patch: { hardness } })}
            format={(v) => `${Math.round(v * 100)}%`}
            testId="layer-alpha-hardness"
          />
          <SliderRow
            label="Opacity"
            value={tool.opacity}
            min={0.02}
            max={1}
            step={0.01}
            onChange={(opacity) => dispatch({ type: 'SET_MASK_TOOL', patch: { opacity } })}
            format={(v) => `${Math.round(v * 100)}%`}
            testId="layer-alpha-opacity"
          />
          <SliderRow
            label="Flow"
            value={tool.flow}
            min={0.05}
            max={1}
            step={0.01}
            onChange={(flow) => dispatch({ type: 'SET_MASK_TOOL', patch: { flow } })}
            format={(v) => `${Math.round(v * 100)}%`}
            testId="layer-alpha-flow"
          />
          <div className="field-row">
            <SliderRow
              label="Feather radius"
              value={tool.featherRadius}
              min={1}
              max={32}
              step={1}
              onChange={(featherRadius) => dispatch({ type: 'SET_MASK_TOOL', patch: { featherRadius } })}
              format={(v) => `${v} px`}
              testId="layer-alpha-feather-radius"
            />
            <SliderRow
              label="Grow/shrink radius"
              value={tool.growRadius}
              min={1}
              max={32}
              step={1}
              onChange={(growRadius) => dispatch({ type: 'SET_MASK_TOOL', patch: { growRadius } })}
              format={(v) => `${v} px`}
              testId="layer-alpha-grow-radius"
            />
          </div>
          <div className="btn-grid">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              data-testid="layer-alpha-feather"
              disabled={busy}
              onClick={() => void applyAlpha(featherMask(alphaBase, width, height, tool.featherRadius), 'Feather layer alpha')}
            >
              Feather
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              data-testid="layer-alpha-grow"
              disabled={busy}
              onClick={() => void applyAlpha(morphMask(alphaBase, width, height, tool.growRadius, 'grow'), 'Grow layer alpha')}
            >
              Grow
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              data-testid="layer-alpha-shrink"
              disabled={busy}
              onClick={() => void applyAlpha(morphMask(alphaBase, width, height, tool.growRadius, 'shrink'), 'Shrink layer alpha')}
            >
              Shrink
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              data-testid="layer-alpha-invert"
              disabled={busy}
              onClick={() => void applyAlpha(invertMask(alphaBase, width, height), 'Invert layer alpha')}
            >
              Invert
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              data-testid="layer-alpha-refine"
              disabled={busy}
              onClick={() => void applyAlpha(edgeRefineMask(alphaBase, source.rgba, width, height, 2), 'Edge refine layer alpha')}
            >
              Edge refine
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              data-testid="layer-alpha-restore"
              disabled={busy}
              onClick={() => void restoreAlpha()}
            >
              Restore original alpha
            </button>
          </div>
          <div className="btn-grid">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              data-testid="layer-alpha-import"
              disabled={busy || locked}
              onClick={() => inputRef.current?.click()}
            >
              Import layer mask…
            </button>
            <button type="button" className="btn btn-secondary btn-sm" data-testid="layer-alpha-export" onClick={() => void exportAlpha()}>
              Export layer alpha
            </button>
          </div>
          <input
            ref={inputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="hidden-input"
            data-testid="layer-alpha-file-input"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleImportAlpha(f);
              e.target.value = '';
            }}
          />
          <div className="hint-box">
            Brush coordinates are inverted through the layer transform into layer-local space. If the transform is non-invertible or scales
            to zero, painting is refused instead of guessing a screen-space rectangle.
          </div>
        </>
      )}

      {editable && prefs.target === 'depth' && (
        <>
          <SectionTitle
            right={
              <Badge tone={depthEdited ? 'amber' : 'blue'}>
                {depthEdited ? 'EDITED · raw kept' : layer.layerDepth ? 'RAW IMPORTED DEPTH' : 'FALLBACK neutral 128'}
              </Badge>
            }
          >
            Layer-local depth tools
          </SectionTitle>
          <div className="tool-grid">
            {LAYER_DEPTH_MODES.map((m) => (
              <button
                key={m.value}
                type="button"
                className={`btn btn-sm ${depthTool.mode === m.value ? 'btn-primary' : 'btn-secondary'}`}
                data-testid={m.testId}
                title={m.title}
                onClick={() => dispatch({ type: 'SET_DEPTH_TOOL', patch: { mode: m.value } })}
              >
                {m.label}
              </button>
            ))}
          </div>
          <SliderRow
            label="Size (layer-local px)"
            value={depthTool.size}
            min={1}
            max={160}
            step={1}
            onChange={(size) => dispatch({ type: 'SET_DEPTH_TOOL', patch: { size } })}
            format={(v) => `${v.toFixed(0)} px`}
            testId="layer-depth-size"
          />
          <SliderRow
            label="Hardness"
            value={depthTool.hardness}
            min={0}
            max={1}
            step={0.01}
            onChange={(hardness) => dispatch({ type: 'SET_DEPTH_TOOL', patch: { hardness } })}
            format={(v) => `${Math.round(v * 100)}%`}
            testId="layer-depth-hardness"
          />
          <SliderRow
            label="Opacity"
            value={depthTool.opacity}
            min={0.02}
            max={1}
            step={0.01}
            onChange={(opacity) => dispatch({ type: 'SET_DEPTH_TOOL', patch: { opacity } })}
            format={(v) => `${Math.round(v * 100)}%`}
            testId="layer-depth-opacity"
          />
          <SliderRow
            label="Brush strength"
            value={depthTool.strength}
            min={0.05}
            max={1}
            step={0.01}
            onChange={(strength) => dispatch({ type: 'SET_DEPTH_TOOL', patch: { strength } })}
            format={(v) => `${Math.round(v * 100)}%`}
            testId="layer-depth-strength"
          />
          <SliderRow
            label="Target value (Set / Flatten / Fill)"
            value={depthTool.value}
            min={0}
            max={255}
            step={1}
            onChange={(value) => dispatch({ type: 'SET_DEPTH_TOOL', patch: { value } })}
            format={(v) => `${v.toFixed(0)} ${v > 127 ? 'near' : 'far'}`}
            testId="layer-depth-value"
          />
          <div className="toggle-row">
            <span>Alpha protect (stay inside layer alpha)</span>
            <Toggle
              label="Alpha protect"
              checked={depthTool.maskProtect}
              testId="layer-depth-alpha-protect"
              onChange={(maskProtect) => dispatch({ type: 'SET_DEPTH_TOOL', patch: { maskProtect } })}
            />
          </div>
          <div className="btn-grid">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              data-testid="layer-depth-filter-smooth"
              disabled={busy}
              onClick={() =>
                void applyDepth(
                  filterDepth(depthBase, source.rgba, effectiveAlpha, width, height, 'smooth', depthTool.maskProtect),
                  'Smooth layer local depth',
                )
              }
            >
              Smooth
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              data-testid="layer-depth-filter-sharpen"
              disabled={busy}
              onClick={() =>
                void applyDepth(
                  filterDepth(depthBase, source.rgba, effectiveAlpha, width, height, 'sharpen', depthTool.maskProtect),
                  'Sharpen layer local depth',
                )
              }
            >
              Sharpen
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              data-testid="layer-depth-filter-blur"
              disabled={busy}
              onClick={() =>
                void applyDepth(
                  filterDepth(depthBase, source.rgba, effectiveAlpha, width, height, 'blur', depthTool.maskProtect),
                  'Blur layer local depth',
                )
              }
            >
              Blur
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              data-testid="layer-depth-region-fill"
              disabled={busy}
              onClick={() => void applyDepth(regionFillDepth(depthBase, effectiveAlpha, depthTool.value), 'Region fill layer local depth')}
            >
              Region fill
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              data-testid="layer-depth-flatten"
              disabled={busy}
              onClick={() =>
                void applyDepth(
                  regionFillDepth(depthBase, effectiveAlpha, depthTool.value),
                  `Flatten layer local depth to ${depthTool.value}`,
                )
              }
            >
              Flatten to value
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              data-testid="layer-depth-restore"
              disabled={busy}
              onClick={() => void restoreDepth()}
            >
              Restore raw depth
            </button>
          </div>
          <SectionTitle>Remap</SectionTitle>
          <div className="field-row">
            <SliderRow
              label="Min"
              value={depthTool.remapMin}
              min={0}
              max={254}
              step={1}
              onChange={(remapMin) =>
                dispatch({ type: 'SET_DEPTH_TOOL', patch: { remapMin, remapMax: Math.max(remapMin + 1, depthTool.remapMax) } })
              }
              format={(v) => v.toFixed(0)}
              testId="layer-depth-remap-min"
            />
            <SliderRow
              label="Max"
              value={depthTool.remapMax}
              min={1}
              max={255}
              step={1}
              onChange={(remapMax) => dispatch({ type: 'SET_DEPTH_TOOL', patch: { remapMax: Math.max(depthTool.remapMin + 1, remapMax) } })}
              format={(v) => v.toFixed(0)}
              testId="layer-depth-remap-max"
            />
          </div>
          <div className="toggle-row">
            <span>Invert remap</span>
            <Toggle
              label="Invert remap"
              checked={depthTool.invert}
              testId="layer-depth-remap-invert"
              onChange={(invert) => dispatch({ type: 'SET_DEPTH_TOOL', patch: { invert } })}
            />
          </div>
          <button
            type="button"
            className="btn btn-secondary btn-block btn-sm"
            data-testid="layer-depth-remap-apply"
            disabled={busy}
            onClick={() =>
              void applyDepth(
                remapDepth(depthBase, { min: depthTool.remapMin, max: depthTool.remapMax, invert: depthTool.invert }),
                'Remap layer local depth',
              )
            }
          >
            Apply remap
          </button>
          <div className="hint-box" data-testid="layer-depth-sample-readout">
            Depth sample target: <strong>{depthTool.value}</strong> ({depthTool.value > 127 ? 'near' : 'far'}). Use Sample tool and click
            the canvas; cursor readout shows layer-local coordinates, effective layer alpha and local depth. Bright = near. Raw imported
            layer depth is immutable; layer z-offset stays independent.
          </div>
          <button
            type="button"
            className="btn btn-secondary btn-block btn-sm"
            data-testid="layer-depth-reset-tool"
            onClick={() => dispatch({ type: 'SET_DEPTH_TOOL', patch: { ...DEFAULT_DEPTH_TOOL } })}
          >
            Reset tool defaults
          </button>
        </>
      )}
    </aside>
  );
}
