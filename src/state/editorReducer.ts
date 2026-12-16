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
}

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
    cleanPreview: boolean;
    exportBusy: boolean;
  };
  toast: ToastMessage | null;
}

export type EditorAction =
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
      theme: ThemeMode;
      name: string;
      savedAt: string;
      modelPreset?: ModelPreset;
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
  | { type: 'UI_SET_CLEAN_PREVIEW'; value: boolean }
  | { type: 'UI_SET_EXPORT_BUSY'; value: boolean }
  | { type: 'SET_TOAST'; toast: ToastMessage | null }
  | { type: 'MARK_SAVED'; savedAt: string; name?: string };

const MAX_HISTORY = 60;
const COALESCE_MS = 700;

export function initialEditorState(theme: ThemeMode = 'dark'): EditorState {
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
    parallax: { ...DEFAULT_PARALLAX },
    orbit: { ...DEFAULT_ORBIT },
    rendererMode: 'tiefling',
    exactFront: false,
    dirty: false,
    savedAt: null,
    history: { past: [], future: [], lastTag: null, lastTime: 0 },
    ui: { exportOpen: false, helpOpen: false, cleanPreview: false, exportBusy: false },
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

/** Record history before applying an edit; repeated identical tags coalesce. */
function withHistory(state: EditorState, tag: string, now: number): EditorState {
  const h = state.history;
  if (h.lastTag === tag && now - h.lastTime < COALESCE_MS && h.past.length > 0) {
    return { ...state, history: { ...h, lastTime: now } };
  }
  const entry: HistoryEntry = { snapshot: snapshotOf(state), tag, time: now };
  const past = [...h.past, entry].slice(-MAX_HISTORY);
  return { ...state, history: { past, future: [], lastTag: tag, lastTime: now } };
}

export function editorReducer(state: EditorState, action: EditorAction): EditorState {
  switch (action.type) {
    case 'SET_THEME':
      return { ...state, theme: action.theme };

    case 'SET_NAME':
      return { ...state, name: action.name.slice(0, 120), dirty: true };

    case 'SOURCE_LOADED':
      return {
        ...state,
        source: action.source,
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

    case 'NEW_PROJECT': {
      const fresh = initialEditorState(state.theme);
      return { ...fresh, ui: state.ui, exportPrefs: state.exportPrefs, modelPreset: state.modelPreset };
    }

    case 'PROJECT_LOADED':
      return {
        ...state,
        source: action.source,
        depthRaw: action.depthRaw,
        depthStatus: action.depthRaw ? 'ready' : 'idle',
        depthProgress: null,
        depthError: null,
        depthErrorCode: null,
        depthJobId: null,
        lastDepthBackend: action.depthRaw?.metadata.provider ? `Reopened project · ${action.depthRaw.metadata.provider}` : null,
        rendererMode: action.rendererMode,
        exactFront: action.exactFront,
        parallax: sanitizeParallax(action.parallax),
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
        toast: { tone: 'success', message: 'Project reopened. Source hash and depth hash verified.' },
      };

    case 'DEPTH_IMPORTED':
      return {
        ...state,
        depthRaw: action.depth,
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
      if (state.viewLocked) return state;
      const h = state.history;
      if (h.past.length === 0) return state;
      const entry = h.past[h.past.length - 1];
      const current: HistoryEntry = { snapshot: snapshotOf(state), tag: entry.tag, time: Date.now() };
      const restored = applySnapshot(state, entry.snapshot);
      return {
        ...restored,
        dirty: true,
        history: {
          past: h.past.slice(0, -1),
          future: [current, ...h.future].slice(0, MAX_HISTORY),
          lastTag: null,
          lastTime: 0,
        },
      };
    }

    case 'REDO': {
      if (state.viewLocked) return state;
      const h = state.history;
      if (h.future.length === 0) return state;
      const entry = h.future[0];
      const current: HistoryEntry = { snapshot: snapshotOf(state), tag: entry.tag, time: Date.now() };
      const restored = applySnapshot(state, entry.snapshot);
      return {
        ...restored,
        dirty: true,
        history: {
          past: [...h.past, current].slice(-MAX_HISTORY),
          future: h.future.slice(1),
          lastTag: null,
          lastTime: 0,
        },
      };
    }

    case 'UI_SET_EXPORT_OPEN':
      return { ...state, ui: { ...state.ui, exportOpen: action.open } };

    case 'UI_SET_HELP_OPEN':
      return { ...state, ui: { ...state.ui, helpOpen: action.open } };

    case 'UI_SET_CLEAN_PREVIEW':
      return { ...state, ui: { ...state.ui, cleanPreview: action.value } };

    case 'UI_SET_EXPORT_BUSY':
      return { ...state, ui: { ...state.ui, exportBusy: action.value } };

    case 'SET_TOAST':
      return { ...state, toast: action.toast };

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
