import { useRef, useState } from 'react';
import type { EditorAction, EditorState } from '../state/editorReducer';
import { PanelHeader, SectionTitle, Segmented, SliderRow, Toggle, Badge } from './ui';
import { edgeRefineMask, featherMask, invertMask, keyBackgroundMask, morphMask, parseHexColor, thresholdMask } from '../lib/maskEditor';
import { sceneFromMask } from '../state/editing';
import { decodeSourceImage } from '../lib/image';
import { encodePng } from '../lib/png';
import { saveLocalFile } from '../nativeHost';

interface Props {
  state: EditorState;
  dispatch: React.Dispatch<EditorAction>;
  onToast: (tone: 'info' | 'success' | 'warning' | 'error', message: string) => void;
}

export function MaskPanel({ state, dispatch, onToast }: Props) {
  const source = state.source;
  const mask = state.maskEdited;
  const tool = state.maskTool;
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [busy, setBusy] = useState(false);
  if (!source || !mask) {
    return (
      <aside className="right-panel" data-testid="mask-panel">
        <PanelHeader title="Mask tools" />
        <div className="panel-empty">Import an image to edit its mask.</div>
      </aside>
    );
  }
  const { width, height } = source;

  const applyBuffer = (next: Uint8Array, label: string) => {
    const before = new Uint8Array(mask);
    if (next.length !== before.length) return;
    let same = true;
    for (let i = 0; i < before.length; i++) {
      if (before[i] !== next[i]) {
        same = false;
        break;
      }
    }
    if (same) {
      onToast('info', `${label}: no change.`);
      return;
    }
    dispatch({ type: 'APPLY_EDIT', command: { kind: 'buffer', target: 'mask', label, before, after: new Uint8Array(next) } });
  };

  const handleImport = async (file: File) => {
    try {
      setBusy(true);
      const bytes = new Uint8Array(await file.arrayBuffer());
      const decoded = await decodeSourceImage({ bytes, name: file.name, mime: file.type || 'image/png' });
      if (decoded.width !== width || decoded.height !== height) {
        onToast('error', `Mask dimensions ${decoded.width}×${decoded.height} do not match source ${width}×${height}.`);
        return;
      }
      const out = new Uint8Array(width * height);
      let hasAlpha = false;
      for (let i = 0; i < out.length; i++) {
        if (decoded.rgba[i * 4 + 3] < 250) hasAlpha = true;
      }
      for (let i = 0; i < out.length; i++) {
        const o = i * 4;
        out[i] = hasAlpha ? decoded.rgba[o + 3] : decoded.rgba[o];
      }
      applyBuffer(out, 'Mask imported');
      onToast('success', `Mask imported · ${hasAlpha ? 'alpha channel' : 'grayscale red channel'} · ${width}×${height}`);
    } catch (err) {
      onToast('error', `Mask import failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(false);
    }
  };

  const handleExport = async () => {
    const rgba = new Uint8Array(width * height * 4);
    for (let i = 0; i < width * height; i++) {
      rgba[i * 4] = mask[i];
      rgba[i * 4 + 1] = mask[i];
      rgba[i * 4 + 2] = mask[i];
      rgba[i * 4 + 3] = 255;
    }
    const bytes = encodePng(rgba, width, height);
    const base = source.name.replace(/\.[^.]+$/, '') || 'fabposer';
    const saved = await saveLocalFile(`${base}_mask.png`, bytes, 'image/png');
    if (saved) onToast('success', `Mask exported · 8-bit soft alpha (0–255) grayscale · ${(bytes.length / 1024).toFixed(1)} KB`);
  };

  return (
    <aside className="right-panel" data-testid="mask-panel">
      <PanelHeader
        title="Mask tools"
        right={
          <Badge tone={state.maskDerivedFromAlpha ? 'blue' : 'green'}>{state.maskDerivedFromAlpha ? 'from source alpha' : 'edited'}</Badge>
        }
      />
      <SectionTitle>Brush</SectionTitle>
      <Segmented
        ariaLabel="Mask brush mode"
        value={tool.mode}
        onChange={(mode) => dispatch({ type: 'SET_MASK_TOOL', patch: { mode } })}
        options={[
          { value: 'paint', label: 'Paint', testId: 'mask-tool-paint', title: 'Reveal foreground' },
          { value: 'erase', label: 'Erase', testId: 'mask-tool-erase', title: 'Remove from mask' },
        ]}
      />
      <SliderRow
        label="Size"
        value={tool.size}
        min={1}
        max={160}
        step={1}
        onChange={(size) => dispatch({ type: 'SET_MASK_TOOL', patch: { size } })}
        format={(v) => `${v.toFixed(0)} px`}
        testId="mask-size"
      />
      <SliderRow
        label="Hardness"
        value={tool.hardness}
        min={0}
        max={1}
        step={0.01}
        onChange={(hardness) => dispatch({ type: 'SET_MASK_TOOL', patch: { hardness } })}
        format={(v) => `${Math.round(v * 100)}%`}
        testId="mask-hardness"
      />
      <SliderRow
        label="Opacity"
        value={tool.opacity}
        min={0.02}
        max={1}
        step={0.01}
        onChange={(opacity) => dispatch({ type: 'SET_MASK_TOOL', patch: { opacity } })}
        format={(v) => `${Math.round(v * 100)}%`}
        testId="mask-opacity"
      />
      <SliderRow
        label="Flow"
        value={tool.flow}
        min={0.05}
        max={1}
        step={0.01}
        onChange={(flow) => dispatch({ type: 'SET_MASK_TOOL', patch: { flow } })}
        format={(v) => `${Math.round(v * 100)}%`}
        testId="mask-flow"
      />

      <SectionTitle>Refine mask (whole image)</SectionTitle>
      <div className="btn-grid">
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          data-testid="mask-invert-btn"
          onClick={() => applyBuffer(invertMask(mask, width, height), 'Invert mask')}
        >
          Invert
        </button>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          data-testid="mask-threshold-btn"
          onClick={() => applyBuffer(thresholdMask(mask, width, height, 128), 'Threshold mask')}
        >
          Threshold 50%
        </button>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          data-testid="mask-feather-btn"
          onClick={() => applyBuffer(featherMask(mask, width, height, tool.featherRadius), 'Feather mask')}
        >
          Feather
        </button>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          data-testid="mask-grow-btn"
          onClick={() => applyBuffer(morphMask(mask, width, height, tool.growRadius, 'grow'), 'Grow mask')}
        >
          Grow
        </button>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          data-testid="mask-shrink-btn"
          onClick={() => applyBuffer(morphMask(mask, width, height, tool.growRadius, 'shrink'), 'Shrink mask')}
        >
          Shrink
        </button>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          data-testid="mask-refine-btn"
          onClick={() => applyBuffer(edgeRefineMask(mask, source.rgba, width, height, 2), 'Edge refine mask')}
        >
          Edge refine
        </button>
      </div>
      <div className="field-row">
        <SliderRow
          label="Morph radius"
          value={tool.growRadius}
          min={1}
          max={24}
          step={1}
          onChange={(growRadius) => dispatch({ type: 'SET_MASK_TOOL', patch: { growRadius } })}
          format={(v) => `${v.toFixed(0)} px`}
          testId="mask-morph-radius"
        />
        <SliderRow
          label="Feather radius"
          value={tool.featherRadius}
          min={1}
          max={24}
          step={1}
          onChange={(featherRadius) => dispatch({ type: 'SET_MASK_TOOL', patch: { featherRadius } })}
          format={(v) => `${v.toFixed(0)} px`}
          testId="mask-feather-radius"
        />
      </div>

      <SectionTitle>Background key</SectionTitle>
      <div className="field-row">
        <label className="field-label">
          Key color
          <input
            type="color"
            className="color-input"
            data-testid="mask-key-color"
            value={tool.keyColor}
            onChange={(e) => dispatch({ type: 'SET_MASK_TOOL', patch: { keyColor: e.target.value } })}
          />
        </label>
        <SliderRow
          label="Tolerance"
          value={tool.keyTolerance}
          min={0}
          max={120}
          step={1}
          onChange={(keyTolerance) => dispatch({ type: 'SET_MASK_TOOL', patch: { keyTolerance } })}
          format={(v) => `${v.toFixed(0)}`}
          testId="mask-key-tolerance"
        />
      </div>
      <button
        type="button"
        className="btn btn-secondary btn-block"
        data-testid="mask-key-btn"
        onClick={() => {
          const keyed = keyBackgroundMask(source.rgba, width, height, parseHexColor(tool.keyColor), tool.keyTolerance);
          // Preserve existing soft mask and excluded pixels (multiply mattes).
          for (let i = 0; i < keyed.length; i++) keyed[i] = Math.round((keyed[i] * mask[i]) / 255);
          applyBuffer(keyed, 'Key background');
        }}
      >
        Key out background color
      </button>

      <SectionTitle>Overlay preview</SectionTitle>
      <div className="field-row">
        <label className="field-label">
          Overlay color
          <input
            type="color"
            className="color-input"
            data-testid="mask-overlay-color"
            value={tool.overlayColor}
            onChange={(e) => dispatch({ type: 'SET_MASK_TOOL', patch: { overlayColor: e.target.value } })}
          />
        </label>
        <div className="toggle-row">
          <span>Show overlay</span>
          <Toggle
            label="Show mask overlay"
            checked={state.editOverlays.showMask}
            onChange={(showMask) => dispatch({ type: 'SET_EDIT_OVERLAYS', patch: { showMask } })}
            testId="mask-overlay-toggle"
          />
        </div>
      </div>
      <SliderRow
        label="Overlay opacity"
        value={state.editOverlays.overlayOpacity}
        min={0}
        max={1}
        step={0.01}
        onChange={(overlayOpacity) => dispatch({ type: 'SET_EDIT_OVERLAYS', patch: { overlayOpacity } })}
        format={(v) => `${Math.round(v * 100)}%`}
        testId="mask-overlay-opacity"
      />
      <Segmented
        ariaLabel="Preview background"
        size="sm"
        value={state.editOverlays.previewBackground}
        onChange={(previewBackground) => dispatch({ type: 'SET_EDIT_OVERLAYS', patch: { previewBackground } })}
        options={[
          { value: 'checker', label: 'Checker', testId: 'mask-bg-checker' },
          { value: 'dark', label: 'Dark', testId: 'mask-bg-dark' },
          { value: 'light', label: 'Light', testId: 'mask-bg-light' },
          { value: 'solid', label: 'Solid', testId: 'mask-bg-solid' },
        ]}
      />

      <SectionTitle>Assets</SectionTitle>
      <div className="btn-grid">
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          data-testid="mask-import-btn"
          disabled={busy}
          onClick={() => fileRef.current?.click()}
        >
          Import mask…
        </button>
        <button type="button" className="btn btn-secondary btn-sm" data-testid="mask-export-btn" onClick={() => void handleExport()}>
          Export mask PNG
        </button>
      </div>
      <input
        ref={fileRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="hidden-input"
        data-testid="mask-import-input"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void handleImport(f);
        }}
      />
      <button
        type="button"
        className="btn btn-primary btn-block"
        data-testid="mask-cutout-btn"
        onClick={() => {
          const result = sceneFromMask({ scene: state.scene, mask, width, height });
          dispatch({ type: 'SET_SCENE', scene: result.scene, selectedLayerId: result.selectedId, tag: 'Create cutout layer from mask' });
          onToast('success', `Cutout layer created from mask · references immutable source pixels (no hidden content fabricated)`);
        }}
      >
        Create cutout layer from mask
      </button>
      <div className="hint-box">
        Mask edits are non-destructive: the original source pixels and alpha never change. Revealed pixels are the original cutout; hidden
        pixels are never invented.
      </div>
    </aside>
  );
}
