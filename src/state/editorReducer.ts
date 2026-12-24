// Pure editor state reducer with stale-job rejection and coalesced undo/redo.
import {
  DEFAULT_EXPORT_PREFS,
  DEFAULT_PARALLAX,
  sanitizeExportPrefs,
  sanitizeOrbitSettings,
  sanitizeParallax,
  type DepthAsset,
  type ExportPrefs,
  type ParallaxSettings,
  type RendererMode,
  type SourceAsset,
  type ThemeMode,
} from './project';
import { DEFAULT_ORBIT, sanitizeOrbit, type OrbitSettings } from '../renderer/orbitCamera';
import type { ViewSnapshot } from '../renderer/viewSnapshot';
import { defaultInputSizeFor } from '../models/registry';
import { DEFAULT_THEME } from '../theme/themes';
import {
  createDefaultScene,
  maskFromSourceAlpha,
  cloneScene,
  writeRect,
  type EditCommand,
  type EditorMode,
  type EditorViewPrefs,
  type DepthToolSettings,
  type LayerScene,
  MAX_SCENE_PAYLOAD_BYTES,
  type LayerEditTarget,
  type MaskToolSettings,
  DEFAULT_MASK_TOOL,
  DEFAULT_DEPTH_TOOL,
  DEFAULT_EDIT_VIEW,
} from './editing';
import { applyLayerEditToScene } from './layerEditing';
import type { AnimationBundle } from '../animation/persistence';

export type ModelPreset = 'fast' | 'balanced';
const CAMERA_PARALLAX_KEYS: (keyof ParallaxSettings)[] = [
  'cameraMovement',
  'focusDepth',
  'sensitivity',
  'sensitivityX',
  'sensitivityY',
  'offsetX',
  'offsetY',
  'edgePreservation',
  'meshDepth',
  'viewZoom',
  'stereoMode',
  'stereoStrength',
  'stereoSwapEyes',
  'shaderMode',
];

export type DepthStatus = 'idle' | 'loading' | 'ready' | 'error' | 'cancelled';

export interface DepthProgress {
  stage: string;
  fraction: number;
  message: string;
}

export interface EditorSnapshot {
  parallax: ParallaxSettings;
  orbit: OrbitSettings;
  rendererMode: RendererMode;
  exactFront: boolean;
}

export interface HistoryEntry {
  snapshot: EditorSnapshot;
  tag: string;
  time: number;
  /** Present for mask/depth/scene edit commands (unified edit history). */
  edit?: EditCommand;
  /** Approximate retained payload bytes for the history memory budget. */
  bytes?: number;
}

export interface EditOverlayPrefs {
  showMask: boolean;
  showDepth: boolean;
  overlayOpacity: number;
  showEdges: boolean;
  showSelectedBoundary: boolean;
  showGapOverlay: boolean;
  previewBackground: 'checker' | 'dark' | 'light' | 'solid';
  solidColor: string;
  depthView: 'depth' | 'nearfar' | 'edges';
}

export interface LayerEditPrefs {
  /** Which independently editable selected-layer buffer strokes affect. */
  target: LayerEditTarget;
  /** Main visual inspection mode for the layer editor canvas. */
  preview: 'composite' | 'alpha' | 'depth';
  /** Show raw imported layer assets instead of edited buffers in previews. */
  showRaw: boolean;
  /** Isolate only the selected layer (transparent background) in composite preview. */
  isolate: boolean;
  /** Draw selected layer alpha boundary/edge overlay. */
  showEdges: boolean;
}

export const DEFAULT_LAYER_EDIT: LayerEditPrefs = {
  target: 'alpha',
  preview: 'composite',
  showRaw: false,
  isolate: false,
  showEdges: false,
};

export interface ToastMessage {
  tone: 'info' | 'success' | 'warning' | 'error';
  message: string;
}

export interface EditorState extends EditorSnapshot {
  theme: ThemeMode;
  name: string;
  source: SourceAsset | null;
  depthRaw: DepthAsset | null;
  depthStatus: DepthStatus;
  depthProgress: DepthProgress | null;
  depthError: string | null;
  depthErrorCode: 'inference-failed' | 'model-missing' | 'model-invalid' | 'invalid-output' | null;
  depthJobId: string | null;
  lastDepthBackend: string | null;
  /** Queued automatic depth request for the current source (retried when a missing model is installed). */
  depthAutoPending: boolean;
  modelPreset: ModelPreset;
  viewLocked: boolean;
  lockedView: ViewSnapshot | null;
  exportPrefs: ExportPrefs;
  /** v0.4 non-destructive manual reconstruction state. */
  editorMode: EditorMode;
  maskEdited: Uint8Array | null;
  maskDerivedFromAlpha: boolean;
  workingDepth: Uint8Array | null;
  scene: LayerScene;
  /** Optional additive animation bundle preserved through open/save; null for v0.9.2 projects. */
  animation: AnimationBundle | null;
  selectedLayerId: string;
  /** Multi-selection of layer/group node ids (v0.5.1). */
  selectedNodeIds: string[];
  maskTool: MaskToolSettings;
  depthTool: DepthToolSettings;
  layerEdit: LayerEditPrefs;
  editView: EditorViewPrefs;
  editOverlays: EditOverlayPrefs;
  editRevision: number;
  dirty: boolean;
  savedAt: string | null;
  history: {
    past: HistoryEntry[];
    future: HistoryEntry[];
    lastTag: string | null;
    lastTime: number;
  };
  ui: {
    exportOpen: boolean;
    helpOpen: boolean;
    settingsOpen: boolean;
    cleanPreview: boolean;
    exportBusy: boolean;
  };
  toast: ToastMessage | null;
}

export type EditorAction =
  | { type: 'MARK_DIRTY' }
  | { type: 'SET_THEME'; theme: ThemeMode }
  | { type: 'SET_NAME'; name: string }
  | { type: 'SOURCE_LOADED'; source: SourceAsset; now?: number }
  | { type: 'NEW_PROJECT' }
  | {
      type: 'PROJECT_LOADED';
      source: SourceAsset;
      depthRaw: DepthAsset | null;
      rendererMode: RendererMode;
      exactFront: boolean;
      parallax: ParallaxSettings;
      orbit: OrbitSettings;
      exportPrefs?: ExportPrefs;
      editing?: {
        mask: Uint8Array | null;
        workingDepth: Uint8Array | null;
        scene: LayerScene;
        editorMode?: string;
        selectedLayerId?: string;
        selectedNodeIds?: string[];
      };
      theme: ThemeMode;
      name: string;
      savedAt: string;
      modelPreset?: ModelPreset;
      animation?: AnimationBundle | null;
    }
  | { type: 'DEPTH_IMPORTED'; depth: DepthAsset }
  | { type: 'DEPTH_REMOVED' }
  | { type: 'DEPTH_JOB_STARTED'; jobId: string }
  | { type: 'DEPTH_JOB_SUPERSEDED' }
  | { type: 'SET_MODEL_PRESET'; preset: ModelPreset }
  | { type: 'SET_VIEW_LOCK'; locked: boolean; snapshot: ViewSnapshot | null }
  | { type: 'UPDATE_EXPORT_PREFS'; patch: Partial<ExportPrefs> }
  | { type: 'DEPTH_JOB_PROGRESS'; jobId: string; progress: DepthProgress }
  | { type: 'DEPTH_JOB_SUCCEEDED'; jobId: string; depth: DepthAsset; backendLabel: string }
  | {
      type: 'DEPTH_JOB_FAILED';
      jobId: string;
      message: string;
      code: 'inference-failed' | 'model-missing' | 'model-invalid' | 'invalid-output';
    }
  | { type: 'DEPTH_JOB_CANCELLED'; jobId: string }
  | { type: 'UPDATE_PARALLAX'; patch: Partial<ParallaxSettings>; tag?: string; now?: number }
  | { type: 'UPDATE_ORBIT'; patch: Partial<OrbitSettings>; tag?: string; now?: number }
  | { type: 'SET_ORBIT'; orbit: OrbitSettings; tag?: string; now?: number }
  | { type: 'SET_RENDERER_MODE'; mode: RendererMode; now?: number }
  | { type: 'SET_EXACT_FRONT'; value: boolean; now?: number }
  | { type: 'UNDO' }
  | { type: 'REDO' }
  | { type: 'UI_SET_EXPORT_OPEN'; open: boolean }
  | { type: 'UI_SET_HELP_OPEN'; open: boolean }
  | { type: 'UI_SET_SETTINGS_OPEN'; open: boolean }
  | { type: 'UI_SET_CLEAN_PREVIEW'; value: boolean }
  | { type: 'UI_SET_EXPORT_BUSY'; value: boolean }
  | { type: 'SET_EDITOR_MODE'; mode: EditorMode }
  | { type: 'SET_MASK_TOOL'; patch: Partial<MaskToolSettings> }
  | { type: 'SET_DEPTH_TOOL'; patch: Partial<DepthToolSettings> }
  | { type: 'SET_LAYER_EDIT'; patch: Partial<LayerEditPrefs> }
  | { type: 'SET_EDIT_VIEW'; view: Partial<EditorViewPrefs> }
  | { type: 'SET_EDIT_OVERLAYS'; patch: Partial<EditOverlayPrefs> }
  | {
      type: 'APPLY_EDIT';
      command: EditCommand;
      mask?: Uint8Array;
      workingDepth?: Uint8Array;
      scene?: LayerScene;
      selectedLayerId?: string;
      selectedIds?: string[];
      now?: number;
      coalesceTag?: string;
    }
  | { type: 'SELECT_LAYER'; id: string }
  | { type: 'SELECT_NODES'; ids: string[]; primary?: string }
  | { type: 'SET_MASK_BUFFER'; mask: Uint8Array | null }
  | { type: 'SET_WORKING_DEPTH'; workingDepth: Uint8Array | null }
  | { type: 'SET_SCENE'; scene: LayerScene; selectedLayerId?: string; selectedIds?: string[]; tag?: string; now?: number }
  | { type: 'SET_TOAST'; toast: ToastMessage | null }
  | { type: 'MARK_SAVED'; savedAt: string; name?: string };

const MAX_HISTORY = 60;
const COALESCE_MS = 700;
/** Bounded undo payload budget so whole-image 4K edits cannot grow history without limit. */
/** Bounded undo payload budget. Two strict-max scenes fit (2 * 256 MB + overhead); scene commands share immutable refs. */
export const MAX_HISTORY_BYTES = 2 * MAX_SCENE_PAYLOAD_BYTES + 64 * 1024 * 1024;

export function editCommandBytes(cmd: EditCommand | undefined): number {
  if (!cmd) return 0;
  if (cmd.kind === 'buffer') return cmd.before.length + cmd.after.length;
  if (cmd.kind === 'patch') {
    let n = 0;
    for (const p of cmd.patches) n += p.before.length + p.after.length;
    return n;
  }
  if (cmd.kind === 'layer-patch') {
    let n = 0;
    for (const p of cmd.patches) n += p.before.length + p.after.length;
    return n;
  }
  if (cmd.kind === 'layer-buffer') {
    return cmd.before.length + cmd.after.length;
  }
  const sceneBytes = (scene: typeof cmd.before): number => {
    let n = 64;
    for (const l of scene.layers) {
      if (l.mask) n += l.mask.length;
      if (l.derivedRgba) n += l.derivedRgba.length;
      if (l.layerDepth) n += l.layerDepth.length;
      if (l.rawMask) n += l.rawMask.length;
      if (l.rawLayerDepth) n += l.rawLayerDepth.length;
    }
    return n;
  };
  return sceneBytes(cmd.before) + sceneBytes(cmd.after);
}

function trimPast(past: HistoryEntry[]): HistoryEntry[] {
  let out = past.slice(-MAX_HISTORY);
  let total = out.reduce((sum, e) => sum + (e.bytes ?? 0), 0);
  while (out.length > 1 && total > MAX_HISTORY_BYTES) {
    total -= out[0].bytes ?? 0;
    out = out.slice(1);
  }
  return out;
}

function trimFuture(future: HistoryEntry[]): HistoryEntry[] {
  let out = future.slice(0, MAX_HISTORY);
  let total = out.reduce((sum, e) => sum + (e.bytes ?? 0), 0);
  while (out.length > 1 && total > MAX_HISTORY_BYTES) {
    total -= out[out.length - 1].bytes ?? 0;
    out = out.slice(0, -1);
  }
  return out;
}

export function historyByteUsage(history: EditorState['history']): number {
  return [...history.past, ...history.future].reduce((sum, e) => sum + (e.bytes ?? 0), 0);
}

export function initialEditorState(theme: ThemeMode = DEFAULT_THEME): EditorState {
  return {
    theme,
    name: 'Untitled project',
    source: null,
    depthRaw: null,
    depthStatus: 'idle',
    depthProgress: null,
    depthError: null,
    depthErrorCode: null,
    depthJobId: null,
    lastDepthBackend: null,
    depthAutoPending: false,
    modelPreset: 'fast',
    viewLocked: false,
    lockedView: null,
    exportPrefs: { ...DEFAULT_EXPORT_PREFS },
    editorMode: 'camera',
    maskEdited: null,
    maskDerivedFromAlpha: false,
    workingDepth: null,
    scene: createDefaultScene(),
    animation: null,
    selectedLayerId: 'source',
    selectedNodeIds: ['source'],
    maskTool: { ...DEFAULT_MASK_TOOL },
    depthTool: { ...DEFAULT_DEPTH_TOOL },
    layerEdit: { ...DEFAULT_LAYER_EDIT },
    editView: { ...DEFAULT_EDIT_VIEW },
    editOverlays: {
      showMask: true,
      showDepth: true,
      overlayOpacity: 0.55,
      showEdges: false,
      showSelectedBoundary: true,
      showGapOverlay: true,
      previewBackground: 'checker',
      solidColor: '#ffffff',
      depthView: 'depth',
    },
    editRevision: 0,
    parallax: { ...DEFAULT_PARALLAX },
    orbit: { ...DEFAULT_ORBIT },
    rendererMode: 'tiefling',
    exactFront: false,
    dirty: false,
    savedAt: null,
    history: { past: [], future: [], lastTag: null, lastTime: 0 },
    ui: { exportOpen: false, helpOpen: false, settingsOpen: false, cleanPreview: false, exportBusy: false },
    toast: null,
  };
}

export function snapshotOf(state: EditorState): EditorSnapshot {
  return {
    parallax: { ...state.parallax },
    orbit: { ...state.orbit },
    rendererMode: state.rendererMode,
    exactFront: state.exactFront,
  };
}

function applySnapshot(state: EditorState, snap: EditorSnapshot): EditorState {
  return {
    ...state,
    parallax: { ...snap.parallax },
    orbit: { ...snap.orbit },
    rendererMode: snap.rendererMode,
    exactFront: snap.exactFront,
  };
}

/** Filter selected ids to existing layers/groups and pick a valid primary layer id. */
function normalizeSelectedNodeIds(
  scene: LayerScene,
  ids: Array<string | undefined> | undefined,
  preferredLayerId?: string,
): { selectedNodeIds: string[]; selectedLayerId: string } {
  const valid = new Set<string>([...scene.layers.map((l) => l.id), ...(scene.groups ?? []).map((g) => g.id)]);
  const layerIds = new Set(scene.layers.map((l) => l.id));
  const out: string[] = [];
  for (const id of ids ?? []) {
    if (typeof id === 'string' && valid.has(id) && !out.includes(id)) out.push(id);
  }
  if (out.length === 0) {
    const fallback = preferredLayerId && layerIds.has(preferredLayerId) ? preferredLayerId : (scene.layers[0]?.id ?? 'source');
    out.push(fallback);
  }
  const primary =
    preferredLayerId && layerIds.has(preferredLayerId)
      ? preferredLayerId
      : (out.find((id) => layerIds.has(id)) ?? scene.layers[0]?.id ?? 'source');
  return { selectedNodeIds: out, selectedLayerId: primary };
}

/** Apply one side (before for undo, after for redo) of an edit command. */
function applyEditCommand(state: EditorState, cmd: EditCommand, side: 'before' | 'after'): EditorState {
  const width = state.source?.width ?? 0;
  const height = state.source?.height ?? 0;
  if (cmd.kind === 'scene') {
    // Scene refs are treated as immutable; reuse the stored snapshot without duplicating derived buffers.
    const scene = side === 'before' ? cmd.before : cmd.after;
    const wanted = side === 'before' ? cmd.selectedBefore : cmd.selectedAfter;
    const wantedIds = side === 'before' ? cmd.selectedBeforeIds : cmd.selectedAfterIds;
    const { selectedLayerId, selectedNodeIds } = normalizeSelectedNodeIds(
      scene,
      wantedIds && wantedIds.length > 0 ? wantedIds : wanted ? [wanted] : undefined,
      wanted,
    );
    return { ...state, scene, selectedLayerId, selectedNodeIds, dirty: true, editRevision: state.editRevision + 1 };
  }
  if (cmd.kind === 'layer-patch' || cmd.kind === 'layer-buffer') {
    const scene = applyLayerEditToScene(state.scene, cmd, side);
    if (!scene) return state;
    return { ...state, scene, dirty: true, editRevision: state.editRevision + 1 };
  }
  const target = cmd.target;
  const current = target === 'mask' ? state.maskEdited : (state.workingDepth ?? state.depthRaw?.data ?? null);
  if (!current || width <= 0 || height <= 0) return state;
  const tw = target === 'depth' ? (state.depthRaw?.width ?? width) : width;
  const th = target === 'depth' ? (state.depthRaw?.height ?? height) : height;
  if (cmd.kind === 'buffer') {
    const next = new Uint8Array(side === 'before' ? cmd.before : cmd.after);
    if (next.length !== tw * th) return state;
    return target === 'mask'
      ? { ...state, maskEdited: next, dirty: true, editRevision: state.editRevision + 1 }
      : { ...state, workingDepth: next, dirty: true, editRevision: state.editRevision + 1 };
  }
  const next = new Uint8Array(current);
  for (const patch of cmd.patches) {
    if (patch.x < 0 || patch.y < 0 || patch.x + patch.w > tw || patch.y + patch.h > th) continue;
    writeRect(next, tw, patch.x, patch.y, patch.w, patch.h, side === 'before' ? patch.before : patch.after);
  }
  return target === 'mask'
    ? { ...state, maskEdited: next, dirty: true, editRevision: state.editRevision + 1 }
    : { ...state, workingDepth: next, dirty: true, editRevision: state.editRevision + 1 };
}

export function effectiveWorkingDepth(state: EditorState): Uint8Array | null {
  return state.workingDepth ?? state.depthRaw?.data ?? null;
}

/** Record history before applying an edit; repeated identical tags coalesce. */
function withHistory(state: EditorState, tag: string, now: number): EditorState {
  const h = state.history;
  if (h.lastTag === tag && now - h.lastTime < COALESCE_MS && h.past.length > 0) {
    return { ...state, history: { ...h, lastTime: now } };
  }
  const entry: HistoryEntry = { snapshot: snapshotOf(state), tag, time: now, bytes: 0 };
  const past = trimPast([...h.past, entry]);
  return { ...state, history: { past, future: [], lastTag: tag, lastTime: now } };
}

export function editorReducer(state: EditorState, action: EditorAction): EditorState {
  switch (action.type) {
    case 'SET_THEME':
      return { ...state, theme: action.theme };

    case 'SET_NAME':
      return { ...state, name: action.name.slice(0, 120), dirty: true };

    case 'SOURCE_LOADED': {
      const alpha = maskFromSourceAlpha(action.source.rgba, action.source.width, action.source.height);
      return {
        ...state,
        source: action.source,
        editorMode: 'camera',
        maskEdited: alpha.mask,
        maskDerivedFromAlpha: true,
        workingDepth: null,
        scene: createDefaultScene(),
        animation: null,
        selectedLayerId: 'source',
        selectedNodeIds: ['source'],
        editView: { ...DEFAULT_EDIT_VIEW },
        editRevision: state.editRevision + 1,
        parallax: sanitizeParallax({ ...state.parallax, stereoMode: 'full' }),
        depthRaw: null,
        depthStatus: 'idle',
        depthProgress: null,
        depthError: null,
        depthErrorCode: null,
        depthJobId: null,
        lastDepthBackend: null,
        depthAutoPending: true,
        viewLocked: false,
        lockedView: null,
        exactFront: false,
        dirty: true,
        savedAt: null,
        history: { past: [], future: [], lastTag: null, lastTime: 0 },
        ui: { ...state.ui, exportOpen: false },
        toast: null,
      };
    }

    case 'NEW_PROJECT': {
      const fresh = initialEditorState(state.theme);
      return { ...fresh, ui: state.ui, exportPrefs: state.exportPrefs, modelPreset: state.modelPreset };
    }

    case 'PROJECT_LOADED': {
      const alpha = maskFromSourceAlpha(action.source.rgba, action.source.width, action.source.height);
      const scene = action.editing ? cloneScene(action.editing.scene) : createDefaultScene();
      const editSelected = action.editing?.selectedLayerId;
      const selected = editSelected && scene.layers.some((l) => l.id === editSelected) ? editSelected : 'source';
      const loadedSelection = normalizeSelectedNodeIds(
        scene,
        action.editing?.selectedNodeIds && action.editing.selectedNodeIds.length > 0 ? action.editing.selectedNodeIds : [selected],
        selected,
      );
      const mode: EditorMode =
        action.editing?.editorMode === 'mask' ||
        action.editing?.editorMode === 'depth' ||
        action.editing?.editorMode === 'layers' ||
        action.editing?.editorMode === 'layer' ||
        action.editing?.editorMode === 'reconstruct'
          ? action.editing.editorMode
          : 'camera';
      const loadedParallax = sanitizeParallax(action.depthRaw ? action.parallax : { ...action.parallax, stereoMode: 'full' });
      return {
        ...state,
        source: action.source,
        editorMode: mode,
        animation: action.animation ?? null,
        maskEdited: action.editing?.mask ?? alpha.mask,
        maskDerivedFromAlpha: !action.editing?.mask,
        workingDepth: action.editing?.workingDepth ?? null,
        scene,
        selectedLayerId: loadedSelection.selectedLayerId,
        selectedNodeIds: loadedSelection.selectedNodeIds,
        editView: { ...DEFAULT_EDIT_VIEW },
        editRevision: state.editRevision + 1,
        depthRaw: action.depthRaw,
        depthStatus: action.depthRaw ? 'ready' : 'idle',
        depthProgress: null,
        depthError: null,
        depthErrorCode: null,
        depthJobId: null,
        lastDepthBackend: action.depthRaw?.metadata.provider ? `Reopened project · ${action.depthRaw.metadata.provider}` : null,
        rendererMode: action.rendererMode,
        exactFront: action.exactFront,
        parallax: loadedParallax,
        orbit: sanitizeOrbit(action.orbit),
        exportPrefs: action.exportPrefs ? sanitizeExportPrefs(action.exportPrefs) : state.exportPrefs,
        modelPreset: action.modelPreset ?? (action.depthRaw?.metadata.family === 'da3' ? 'balanced' : 'fast'),
        theme: action.theme,
        name: action.name,
        depthAutoPending: false,
        viewLocked: false,
        lockedView: null,
        dirty: false,
        savedAt: action.savedAt,
        history: { past: [], future: [], lastTag: null, lastTime: 0 },
        toast: { tone: 'success', message: 'Project reopened. Source, mask, scene and depth hashes verified.' },
      };
    }

    case 'DEPTH_IMPORTED':
      return {
        ...state,
        depthRaw: action.depth,
        workingDepth: null,
        depthStatus: 'ready',
        depthProgress: null,
        depthError: null,
        depthErrorCode: null,
        depthJobId: null,
        depthAutoPending: false,
        lastDepthBackend: null,
        dirty: true,
        ui: { ...state.ui, exportOpen: false },
      };

    case 'DEPTH_REMOVED':
      return {
        ...state,
        depthRaw: null,
        workingDepth: null,
        parallax: sanitizeParallax({ ...state.parallax, stereoMode: 'full' }),
        depthStatus: 'idle',
        depthProgress: null,
        depthError: null,
        depthErrorCode: null,
        depthJobId: null,
        depthAutoPending: false,
        lastDepthBackend: null,
        dirty: true,
        toast: { tone: 'info', message: 'Depth map removed. Import or generate another depth map.' },
      };

    case 'DEPTH_JOB_SUPERSEDED':
      if (state.depthJobId === null) return state;
      return {
        ...state,
        depthJobId: null,
        depthProgress: null,
        depthStatus: state.depthRaw ? 'ready' : 'idle',
        depthAutoPending: false,
      };

    case 'SET_MODEL_PRESET': {
      const preset = action.preset;
      const modelId = preset === 'balanced' ? 'da3-small-onnx' : 'da2-vits-fp16';
      const size = defaultInputSizeFor(modelId, state.parallax.shaderMode === 'tiefling-compat');
      return {
        ...state,
        modelPreset: preset,
        parallax: sanitizeParallax({ ...state.parallax, depthMapSize: size }),
        dirty: true,
      };
    }

    case 'SET_VIEW_LOCK':
      if (action.locked && !action.snapshot) return state;
      return {
        ...state,
        viewLocked: action.locked,
        lockedView: action.locked ? action.snapshot : null,
        toast: action.locked
          ? { tone: 'info', message: 'View locked. Camera pose is frozen for inspection and export; move the cursor freely.' }
          : { tone: 'info', message: 'View unlocked. Camera steering resumed smoothly.' },
      };

    case 'UPDATE_EXPORT_PREFS':
      return { ...state, exportPrefs: sanitizeExportPrefs({ ...state.exportPrefs, ...action.patch }) };

    case 'DEPTH_JOB_STARTED':
      if (!state.source) return state;
      return {
        ...state,
        depthJobId: action.jobId,
        depthStatus: 'loading',
        depthAutoPending: true,
        depthProgress: { stage: 'starting', fraction: 0, message: 'Preparing depth worker…' },
        depthError: null,
        depthErrorCode: null,
        ui: { ...state.ui, exportOpen: false },
      };

    case 'DEPTH_JOB_PROGRESS':
      if (state.depthJobId !== action.jobId || state.depthStatus !== 'loading') return state;
      return { ...state, depthProgress: action.progress };

    case 'DEPTH_JOB_SUCCEEDED':
      // Stale job rejection: only the active job may replace the document depth.
      if (state.depthJobId !== action.jobId || !state.source) return state;
      return {
        ...state,
        depthRaw: action.depth,
        workingDepth: null,
        depthStatus: 'ready',
        depthProgress: null,
        depthError: null,
        depthErrorCode: null,
        depthJobId: null,
        depthAutoPending: false,
        lastDepthBackend: action.backendLabel,
        dirty: true,
      };

    case 'DEPTH_JOB_FAILED':
      if (state.depthJobId !== action.jobId) return state;
      return {
        ...state,
        depthStatus: 'error',
        depthProgress: null,
        depthError: action.message,
        depthErrorCode: action.code,
        depthJobId: null,
        depthAutoPending: action.code === 'model-missing' && state.depthAutoPending,
      };

    case 'DEPTH_JOB_CANCELLED':
      if (state.depthJobId !== action.jobId) return state;
      return {
        ...state,
        depthStatus: 'cancelled',
        depthProgress: null,
        depthJobId: null,
        depthAutoPending: false,
        depthError: null,
        depthErrorCode: null,
        toast: { tone: 'info', message: 'Depth generation cancelled. Previous depth map kept.' },
      };

    case 'UPDATE_PARALLAX': {
      const now = action.now ?? Date.now();
      const patch: Partial<ParallaxSettings> = { ...action.patch };
      // While locked, camera-affecting controls are frozen; non-camera settings still apply.
      if (state.viewLocked) {
        for (const key of CAMERA_PARALLAX_KEYS) {
          if (key in patch) delete patch[key];
        }
        if (Object.keys(patch).length === 0) return state;
      }
      const tag = action.tag ?? `parallax:${Object.keys(patch).sort().join(',')}`;
      const next = withHistory(state, tag, now);
      // Camera Movement drives the default focus plane unless focus is explicitly patched.
      if (typeof patch.cameraMovement === 'number' && patch.focusDepth === undefined) {
        patch.focusDepth = patch.cameraMovement;
      }
      return { ...next, parallax: sanitizeParallax({ ...state.parallax, ...patch }), dirty: true };
    }

    case 'UPDATE_ORBIT': {
      if (state.viewLocked) return state;
      const now = action.now ?? Date.now();
      const tag = action.tag ?? `orbit:${Object.keys(action.patch).sort().join(',')}`;
      const next = withHistory(state, tag, now);
      return { ...next, orbit: sanitizeOrbitSettings({ ...state.orbit, ...action.patch }), dirty: true };
    }

    case 'SET_ORBIT': {
      if (state.viewLocked) return state;
      const now = action.now ?? Date.now();
      const tag = action.tag ?? 'orbit';
      const next = withHistory(state, tag, now);
      return { ...next, orbit: sanitizeOrbit(action.orbit), dirty: true };
    }

    case 'SET_RENDERER_MODE': {
      if (state.viewLocked || state.rendererMode === action.mode) return state;
      const next = withHistory(state, 'renderer-mode', action.now ?? Date.now());
      return { ...next, rendererMode: action.mode, exactFront: false, dirty: true };
    }

    case 'SET_EXACT_FRONT': {
      if (state.viewLocked || state.exactFront === action.value) return state;
      const next = withHistory(state, 'exact-front', action.now ?? Date.now());
      return { ...next, exactFront: action.value, dirty: true };
    }

    case 'UNDO': {
      const h = state.history;
      if (h.past.length === 0) return state;
      const entry = h.past[h.past.length - 1];
      if (state.viewLocked && !entry.edit) return state;
      const current: HistoryEntry = {
        snapshot: snapshotOf(state),
        tag: entry.tag,
        time: Date.now(),
        edit: entry.edit,
        bytes: entry.bytes,
      };
      let restored = entry.edit ? applyEditCommand(state, entry.edit, 'before') : applySnapshot(state, entry.snapshot);
      restored = applySnapshot(restored, entry.snapshot);
      return {
        ...restored,
        dirty: true,
        history: {
          past: h.past.slice(0, -1),
          future: trimFuture([current, ...h.future]),
          lastTag: null,
          lastTime: 0,
        },
      };
    }

    case 'REDO': {
      const h = state.history;
      if (h.future.length === 0) return state;
      const entry = h.future[0];
      if (state.viewLocked && !entry.edit) return state;
      const current: HistoryEntry = {
        snapshot: snapshotOf(state),
        tag: entry.tag,
        time: Date.now(),
        edit: entry.edit,
        bytes: entry.bytes,
      };
      let restored = entry.edit ? applyEditCommand(state, entry.edit, 'after') : applySnapshot(state, entry.snapshot);
      restored = applySnapshot(restored, entry.snapshot);
      return {
        ...restored,
        dirty: true,
        history: {
          past: trimPast([...h.past, current]),
          future: h.future.slice(1),
          lastTag: null,
          lastTime: 0,
        },
      };
    }

    case 'SET_EDITOR_MODE':
      return { ...state, editorMode: action.mode, editView: action.mode === state.editorMode ? state.editView : { ...state.editView } };

    case 'SET_MASK_TOOL':
      return { ...state, maskTool: { ...state.maskTool, ...action.patch } };

    case 'SET_DEPTH_TOOL':
      return { ...state, depthTool: { ...state.depthTool, ...action.patch } };

    case 'SET_LAYER_EDIT':
      return { ...state, layerEdit: { ...DEFAULT_LAYER_EDIT, ...state.layerEdit, ...action.patch } };

    case 'SET_EDIT_VIEW':
      return {
        ...state,
        editView: {
          zoom: Math.max(0.25, Math.min(32, action.view.zoom ?? state.editView.zoom)),
          panX: action.view.panX ?? state.editView.panX,
          panY: action.view.panY ?? state.editView.panY,
        },
      };

    case 'SET_EDIT_OVERLAYS':
      return { ...state, editOverlays: { ...state.editOverlays, ...action.patch } };

    case 'SELECT_LAYER': {
      if (!state.scene.layers.some((l) => l.id === action.id)) return state;
      return { ...state, selectedLayerId: action.id, selectedNodeIds: [action.id] };
    }

    case 'SELECT_NODES': {
      const valid = new Set<string>([...state.scene.layers.map((l) => l.id), ...(state.scene.groups ?? []).map((g) => g.id)]);
      const ids: string[] = [];
      for (const id of action.ids) if (valid.has(id) && !ids.includes(id)) ids.push(id);
      if (ids.length === 0) return state;
      const layerIds = new Set(state.scene.layers.map((l) => l.id));
      let selectedLayerId = state.selectedLayerId;
      if (action.primary && layerIds.has(action.primary)) selectedLayerId = action.primary;
      else if (!ids.some((id) => layerIds.has(id))) {
        if (!layerIds.has(selectedLayerId)) selectedLayerId = state.scene.layers[0]?.id ?? 'source';
      } else if (!ids.includes(selectedLayerId)) {
        selectedLayerId = ids.find((id) => layerIds.has(id))!;
      }
      return { ...state, selectedLayerId, selectedNodeIds: ids };
    }

    case 'SET_MASK_BUFFER':
      if ((action.mask?.length ?? 0) !== (state.source ? state.source.width * state.source.height : -1)) return state;
      return {
        ...state,
        maskEdited: action.mask ? new Uint8Array(action.mask) : null,
        maskDerivedFromAlpha: false,
        dirty: true,
        editRevision: state.editRevision + 1,
      };

    case 'SET_WORKING_DEPTH':
      if ((action.workingDepth?.length ?? 0) !== (state.source ? state.source.width * state.source.height : -1)) return state;
      return {
        ...state,
        workingDepth: action.workingDepth ? new Uint8Array(action.workingDepth) : null,
        dirty: true,
        editRevision: state.editRevision + 1,
      };

    case 'APPLY_EDIT': {
      if (!state.source) return state;
      const now = action.now ?? Date.now();
      const { width, height } = state.source;
      const cmd = action.command;
      let maskEdited = state.maskEdited;
      let workingDepth = state.workingDepth;
      let scene = state.scene;
      let selectedLayerId = state.selectedLayerId;
      let selectedNodeIds = state.selectedNodeIds;
      if (cmd.kind === 'scene') {
        scene = cmd.after;
        const normalized = normalizeSelectedNodeIds(
          scene,
          cmd.selectedAfterIds && cmd.selectedAfterIds.length > 0
            ? cmd.selectedAfterIds
            : cmd.selectedAfter
              ? [cmd.selectedAfter]
              : undefined,
          cmd.selectedAfter ?? state.selectedLayerId,
        );
        selectedLayerId = normalized.selectedLayerId;
        selectedNodeIds = normalized.selectedNodeIds;
      } else if (cmd.kind === 'layer-patch' || cmd.kind === 'layer-buffer') {
        const nextScene = applyLayerEditToScene(scene, cmd, 'after');
        if (!nextScene) return state;
        scene = nextScene;
      } else if (cmd.target === 'mask' && cmd.kind === 'patch') {
        if (!maskEdited) return state;
        maskEdited = new Uint8Array(maskEdited);
        for (const p of cmd.patches) {
          if (p.x < 0 || p.y < 0 || p.x + p.w > width || p.y + p.h > height) continue;
          writeRect(maskEdited, width, p.x, p.y, p.w, p.h, p.after);
        }
      } else if (cmd.target === 'mask' && cmd.kind === 'buffer') {
        if (cmd.after.length !== width * height) return state;
        maskEdited = new Uint8Array(cmd.after);
      } else if (cmd.target === 'depth' && cmd.kind === 'patch') {
        const dw = state.depthRaw?.width ?? width;
        const dh = state.depthRaw?.height ?? height;
        const baseDepth = workingDepth ?? state.depthRaw?.data ?? null;
        if (!baseDepth || baseDepth.length !== dw * dh) return state;
        workingDepth = new Uint8Array(baseDepth);
        for (const p of cmd.patches) {
          if (p.x < 0 || p.y < 0 || p.x + p.w > dw || p.y + p.h > dh) continue;
          writeRect(workingDepth, dw, p.x, p.y, p.w, p.h, p.after);
        }
      } else if (cmd.target === 'depth' && cmd.kind === 'buffer') {
        const dw = state.depthRaw?.width ?? width;
        const dh = state.depthRaw?.height ?? height;
        if (cmd.after.length !== dw * dh) return state;
        workingDepth = new Uint8Array(cmd.after);
      }
      const tag = cmd.label;
      const h = state.history;
      const entry: HistoryEntry = { snapshot: snapshotOf(state), tag, time: now, edit: cmd, bytes: editCommandBytes(cmd) };
      return {
        ...state,
        maskEdited,
        workingDepth,
        scene,
        selectedLayerId,
        selectedNodeIds,
        maskDerivedFromAlpha: cmd.kind !== 'scene' && cmd.target === 'mask' ? false : state.maskDerivedFromAlpha,
        dirty: true,
        editRevision: state.editRevision + 1,
        history: { past: trimPast([...h.past, entry]), future: [], lastTag: tag, lastTime: now },
      };
    }

    case 'SET_SCENE': {
      if (!state.source) return state;
      const now = action.now ?? Date.now();
      const before = state.scene;
      const after = cloneScene(action.scene);
      if (after.layers.length === 0) return state;
      const validAfterIds = new Set<string>([...after.layers.map((l) => l.id), ...(after.groups ?? []).map((g) => g.id)]);
      const requestedIds = action.selectedIds
        ? action.selectedIds.filter((id) => validAfterIds.has(id))
        : action.selectedLayerId && validAfterIds.has(action.selectedLayerId)
          ? [action.selectedLayerId]
          : [];
      const inheritedIds =
        action.selectedIds === undefined && action.selectedLayerId === undefined
          ? state.selectedNodeIds.filter((id) => validAfterIds.has(id))
          : [];
      const selectedAfterRaw = action.selectedLayerId ?? state.selectedLayerId;
      const fallbackLayer = after.layers.some((l) => l.id === selectedAfterRaw) ? selectedAfterRaw : (after.layers[0]?.id ?? 'source');
      const afterIds = requestedIds.length > 0 ? requestedIds : inheritedIds.length > 0 ? inheritedIds : [fallbackLayer];
      const normalizedAfter = normalizeSelectedNodeIds(after, afterIds, action.selectedLayerId ?? fallbackLayer);
      const command: EditCommand = {
        kind: 'scene',
        label: action.tag ?? 'scene',
        before,
        after,
        selectedBefore: state.selectedLayerId,
        selectedAfter: normalizedAfter.selectedLayerId,
        selectedBeforeIds: state.selectedNodeIds,
        selectedAfterIds: normalizedAfter.selectedNodeIds,
      };
      const h = state.history;
      const entry: HistoryEntry = {
        snapshot: snapshotOf(state),
        tag: command.label,
        time: now,
        edit: command,
        bytes: editCommandBytes(command),
      };
      return {
        ...state,
        scene: after,
        selectedLayerId: normalizedAfter.selectedLayerId,
        selectedNodeIds: normalizedAfter.selectedNodeIds,
        dirty: true,
        editRevision: state.editRevision + 1,
        history: { past: trimPast([...h.past, entry]), future: [], lastTag: command.label, lastTime: now },
      };
    }

    case 'UI_SET_EXPORT_OPEN':
      return { ...state, ui: { ...state.ui, exportOpen: action.open } };

    case 'UI_SET_HELP_OPEN':
      return { ...state, ui: { ...state.ui, helpOpen: action.open } };

    case 'UI_SET_SETTINGS_OPEN':
      return { ...state, ui: { ...state.ui, settingsOpen: action.open } };

    case 'UI_SET_CLEAN_PREVIEW':
      return { ...state, ui: { ...state.ui, cleanPreview: action.value } };

    case 'UI_SET_EXPORT_BUSY':
      return { ...state, ui: { ...state.ui, exportBusy: action.value } };

    case 'SET_TOAST':
      return { ...state, toast: action.toast };

    case 'MARK_DIRTY':
      return { ...state, dirty: true };

    case 'MARK_SAVED':
      return {
        ...state,
        dirty: false,
        savedAt: action.savedAt,
        name: action.name?.trim() ? action.name.trim().slice(0, 120) : state.name,
      };

    default:
      return state;
  }
}
