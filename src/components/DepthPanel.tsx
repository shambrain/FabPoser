import type { EditorAction, EditorState } from '../state/editorReducer';
import { PanelHeader, SectionTitle, Segmented, SliderRow, Toggle, Badge } from './ui';
import { filterDepth, regionFillDepth, remapDepth } from '../lib/depthEditor';
import { DEFAULT_DEPTH_TOOL, type DepthToolSettings } from '../state/editing';

interface Props {
  state: EditorState;
  dispatch: React.Dispatch<EditorAction>;
  onToast: (tone: 'info' | 'success' | 'warning' | 'error', message: string) => void;
}

const TOOL_MODES: { value: DepthToolSettings['mode']; label: string; testId: string; title: string }[] = [
  { value: 'near', label: 'Near', testId: 'depth-tool-near', title: 'Push painted area toward the camera (brighter = near)' },
  { value: 'far', label: 'Far', testId: 'depth-tool-far', title: 'Push painted area away from the camera (darker = far)' },
  { value: 'set', label: 'Set', testId: 'depth-tool-set', title: 'Set painted area to the exact value' },
  { value: 'sample', label: 'Sample', testId: 'depth-tool-sample', title: 'Pick a depth value from the map' },
  {
    value: 'smooth',
    label: 'Smooth',
    testId: 'depth-tool-smooth',
    title: 'Edge-aware smoothing brush (respects source + mask boundaries)',
  },
  { value: 'sharpen', label: 'Sharpen', testId: 'depth-tool-sharpen', title: 'Enhance depth edges' },
  { value: 'blur', label: 'Blur', testId: 'depth-tool-blur', title: 'Edge-aware blur brush' },
  { value: 'flatten', label: 'Flatten', testId: 'depth-tool-flatten', title: 'Flatten painted area toward value' },
  { value: 'erase', label: 'Erase edits', testId: 'depth-tool-erase', title: 'Restore original model/imported depth' },
];

export function DepthPanel({ state, dispatch, onToast }: Props) {
  const source = state.source;
  const raw = state.depthRaw;
  const working = state.workingDepth ?? raw?.data ?? null;
  const tool = state.depthTool;
  if (!source) {
    return (
      <aside className="right-panel" data-testid="depth-panel">
        <PanelHeader title="Depth tools" />
        <div className="panel-empty">Import an image to edit depth.</div>
      </aside>
    );
  }
  if (!raw || !working) {
    return (
      <aside className="right-panel" data-testid="depth-panel">
        <PanelHeader title="Depth tools" />
        <div className="panel-empty">
          Import a depth map or generate depth first. Then paint near/far corrections with boundary-aware brushes.
        </div>
      </aside>
    );
  }
  const dw = raw.width;
  const dh = raw.height;
  const mask = state.maskEdited;

  const applyBuffer = (next: Uint8Array, label: string) => {
    const before = new Uint8Array(working);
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
    dispatch({ type: 'APPLY_EDIT', command: { kind: 'buffer', target: 'depth', label, before, after: new Uint8Array(next) } });
  };

  return (
    <aside className="right-panel" data-testid="depth-panel">
      <PanelHeader
        title="Depth tools"
        right={<Badge tone={state.workingDepth ? 'amber' : 'blue'}>{state.workingDepth ? 'edited · raw kept' : 'raw model/import'}</Badge>}
      />
      <SectionTitle>Brush tools</SectionTitle>
      <div className="tool-grid">
        {TOOL_MODES.map((m) => (
          <button
            key={m.value}
            type="button"
            className={`btn btn-sm ${tool.mode === m.value ? 'btn-primary' : 'btn-secondary'}`}
            data-testid={m.testId}
            title={m.title}
            onClick={() => dispatch({ type: 'SET_DEPTH_TOOL', patch: { mode: m.value } })}
          >
            {m.label}
          </button>
        ))}
      </div>
      <SliderRow
        label="Size"
        value={tool.size}
        min={1}
        max={160}
        step={1}
        onChange={(size) => dispatch({ type: 'SET_DEPTH_TOOL', patch: { size } })}
        format={(v) => `${v.toFixed(0)} px`}
        testId="depth-size"
      />
      <SliderRow
        label="Hardness"
        value={tool.hardness}
        min={0}
        max={1}
        step={0.01}
        onChange={(hardness) => dispatch({ type: 'SET_DEPTH_TOOL', patch: { hardness } })}
        format={(v) => `${Math.round(v * 100)}%`}
        testId="depth-hardness"
      />
      <SliderRow
        label="Opacity / strength"
        value={tool.opacity}
        min={0.02}
        max={1}
        step={0.01}
        onChange={(opacity) => dispatch({ type: 'SET_DEPTH_TOOL', patch: { opacity } })}
        format={(v) => `${Math.round(v * 100)}%`}
        testId="depth-opacity"
      />
      <SliderRow
        label="Brush strength"
        value={tool.strength}
        min={0.05}
        max={1}
        step={0.01}
        onChange={(strength) => dispatch({ type: 'SET_DEPTH_TOOL', patch: { strength } })}
        format={(v) => `${Math.round(v * 100)}%`}
        testId="depth-strength"
      />
      <SliderRow
        label="Target value (Set / Flatten / Fill / Sample)"
        value={tool.value}
        min={0}
        max={255}
        step={1}
        onChange={(value) => dispatch({ type: 'SET_DEPTH_TOOL', patch: { value } })}
        format={(v) => `${v.toFixed(0)} ${v > 127 ? 'near' : 'far'}`}
        testId="depth-value"
      />
      <div className="toggle-row">
        <span title="Brushes and filters fade out where the mask is transparent, so edits do not leak across subject boundaries.">
          Mask protect (foreground only)
        </span>
        <Toggle
          label="Mask protect"
          checked={tool.maskProtect}
          testId="depth-mask-protect"
          onChange={(maskProtect) => dispatch({ type: 'SET_DEPTH_TOOL', patch: { maskProtect } })}
        />
      </div>

      <SectionTitle>Boundary-aware filters</SectionTitle>
      <div className="btn-grid">
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          data-testid="depth-filter-smooth"
          onClick={() =>
            applyBuffer(filterDepth(working, source.rgba, mask, dw, dh, 'smooth', tool.maskProtect), 'Smooth depth (edge-aware)')
          }
        >
          Smooth
        </button>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          data-testid="depth-filter-sharpen"
          onClick={() =>
            applyBuffer(filterDepth(working, source.rgba, mask, dw, dh, 'sharpen', tool.maskProtect), 'Sharpen depth (edge-aware)')
          }
        >
          Sharpen
        </button>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          data-testid="depth-filter-blur"
          onClick={() => applyBuffer(filterDepth(working, source.rgba, mask, dw, dh, 'blur', tool.maskProtect), 'Blur depth (edge-aware)')}
        >
          Blur
        </button>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          data-testid="depth-region-fill-btn"
          onClick={() => applyBuffer(regionFillDepth(working, mask, tool.value), 'Region fill depth')}
        >
          Region fill
        </button>
      </div>
      <div className="hint-box">
        Filters use source RGB, depth-discontinuity gates and the mask so corrections stay on the same hair/face/arm/torso surface instead
        of bleeding across boundaries.
      </div>

      <SectionTitle>Remap</SectionTitle>
      <div className="field-row">
        <SliderRow
          label="Min"
          value={tool.remapMin}
          min={0}
          max={254}
          step={1}
          onChange={(remapMin) =>
            dispatch({ type: 'SET_DEPTH_TOOL', patch: { remapMin, remapMax: Math.max(remapMin + 1, tool.remapMax) } })
          }
          format={(v) => v.toFixed(0)}
          testId="depth-remap-min"
        />
        <SliderRow
          label="Max"
          value={tool.remapMax}
          min={1}
          max={255}
          step={1}
          onChange={(remapMax) => dispatch({ type: 'SET_DEPTH_TOOL', patch: { remapMax: Math.max(tool.remapMin + 1, remapMax) } })}
          format={(v) => v.toFixed(0)}
          testId="depth-remap-max"
        />
      </div>
      <div className="btn-grid">
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          data-testid="depth-remap-btn"
          onClick={() => applyBuffer(remapDepth(working, { min: tool.remapMin, max: tool.remapMax, invert: tool.invert }), 'Remap depth')}
        >
          Apply remap
        </button>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          data-testid="depth-reset-btn"
          onClick={() => applyBuffer(new Uint8Array(raw.data), 'Revert depth edits to raw')}
        >
          Revert edits
        </button>
      </div>
      <div className="toggle-row">
        <span>Invert remap</span>
        <Toggle
          label="Invert remap"
          checked={tool.invert}
          testId="depth-remap-invert"
          onChange={(invert) => dispatch({ type: 'SET_DEPTH_TOOL', patch: { invert } })}
        />
      </div>

      <SectionTitle>Visualization</SectionTitle>
      <Segmented
        ariaLabel="Depth preview"
        size="sm"
        value={state.editOverlays.depthView}
        onChange={(depthView) => dispatch({ type: 'SET_EDIT_OVERLAYS', patch: { depthView } })}
        options={[
          { value: 'depth', label: 'Depth', testId: 'depth-view-depth' },
          { value: 'nearfar', label: 'Near/Far', testId: 'depth-view-nearfar' },
          { value: 'edges', label: 'Edges', testId: 'depth-view-edges' },
        ]}
      />
      <div className="toggle-row">
        <span>Show depth overlay</span>
        <Toggle
          label="Show depth overlay"
          checked={state.editOverlays.showDepth}
          testId="depth-overlay-toggle"
          onChange={(showDepth) => dispatch({ type: 'SET_EDIT_OVERLAYS', patch: { showDepth } })}
        />
      </div>
      <SliderRow
        label="Overlay opacity"
        value={state.editOverlays.overlayOpacity}
        min={0}
        max={1}
        step={0.01}
        onChange={(overlayOpacity) => dispatch({ type: 'SET_EDIT_OVERLAYS', patch: { overlayOpacity } })}
        format={(v) => `${Math.round(v * 100)}%`}
        testId="depth-overlay-opacity"
      />
      <button
        type="button"
        className="btn btn-secondary btn-block"
        data-testid="depth-reset-tool-btn"
        onClick={() => dispatch({ type: 'SET_DEPTH_TOOL', patch: { ...DEFAULT_DEPTH_TOOL } })}
      >
        Reset tool defaults
      </button>
      <div className="hint-box">
        Convention: bright = near, dark = far. Raw model/imported depth stays immutable; edits and filters live in a separate working map
        and are saved in project schema v3.
      </div>
    </aside>
  );
}
