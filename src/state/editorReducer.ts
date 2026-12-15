// Pure editor state reducer with stale-job rejection and coalesced undo/redo.
import {
  DEFAULT_PARALLAX,
  sanitizeOrbitSettings,
  sanitizeParallax,
  type DepthAsset,
  type ParallaxSettings,
  type RendererMode,
  type SourceAsset,
  type ThemeMode,
} from './project';
import { DEFAULT_ORBIT, sanitizeOrbit, type OrbitSettings } from '../renderer/orbitCamera';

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
  depthErrorCode: 'inference-failed' | 'model-missing' | 'invalid-output' | null;
  depthJobId: string | null;
  lastDepthBackend: string | null;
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
      theme: ThemeMode;
      name: string;
      savedAt: string;
    }
  | { type: 'DEPTH_IMPORTED'; depth: DepthAsset }
  | { type: 'DEPTH_REMOVED' }
  | { type: 'DEPTH_JOB_STARTED'; jobId: string }
  | { type: 'DEPTH_JOB_PROGRESS'; jobId: string; progress: DepthProgress }
  | { type: 'DEPTH_JOB_SUCCEEDED'; jobId: string; depth: DepthAsset; backendLabel: string }
  | { type: 'DEPTH_JOB_FAILED'; jobId: string; message: string; code: 'inference-failed' | 'model-missing' | 'invalid-output' }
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
        exactFront: false,
        dirty: true,
        savedAt: null,
        history: { past: [], future: [], lastTag: null, lastTime: 0 },
        ui: { ...state.ui, exportOpen: false },
        toast: null,
      };

    case 'NEW_PROJECT': {
      const fresh = initialEditorState(state.theme);
      return { ...fresh, ui: state.ui };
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
        theme: action.theme,
        name: action.name,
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
        lastDepthBackend: null,
        dirty: true,
        toast: { tone: 'info', message: 'Depth map removed. Import or generate another depth map.' },
      };

    case 'DEPTH_JOB_STARTED':
      if (!state.source) return state;
      return {
        ...state,
        depthJobId: action.jobId,
        depthStatus: 'loading',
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
      };

    case 'DEPTH_JOB_CANCELLED':
      if (state.depthJobId !== action.jobId) return state;
      return {
        ...state,
        depthStatus: 'cancelled',
        depthProgress: null,
        depthJobId: null,
        depthError: null,
        depthErrorCode: null,
        toast: { tone: 'info', message: 'Depth generation cancelled. Previous depth map kept.' },
      };

    case 'UPDATE_PARALLAX': {
      const now = action.now ?? Date.now();
      const tag = action.tag ?? `parallax:${Object.keys(action.patch).sort().join(',')}`;
      const next = withHistory(state, tag, now);
      const patch: Partial<ParallaxSettings> = { ...action.patch };
      // Camera Movement drives the default focus plane unless focus is explicitly patched.
      if (typeof patch.cameraMovement === 'number' && patch.focusDepth === undefined) {
        patch.focusDepth = patch.cameraMovement;
      }
      return { ...next, parallax: sanitizeParallax({ ...state.parallax, ...patch }), dirty: true };
    }

    case 'UPDATE_ORBIT': {
      const now = action.now ?? Date.now();
      const tag = action.tag ?? `orbit:${Object.keys(action.patch).sort().join(',')}`;
      const next = withHistory(state, tag, now);
      return { ...next, orbit: sanitizeOrbitSettings({ ...state.orbit, ...action.patch }), dirty: true };
    }

    case 'SET_ORBIT': {
      const now = action.now ?? Date.now();
      const tag = action.tag ?? 'orbit';
      const next = withHistory(state, tag, now);
      return { ...next, orbit: sanitizeOrbit(action.orbit), dirty: true };
    }

    case 'SET_RENDERER_MODE': {
      if (state.rendererMode === action.mode) return state;
      const next = withHistory(state, 'renderer-mode', action.now ?? Date.now());
      return { ...next, rendererMode: action.mode, exactFront: false, dirty: true };
    }

    case 'SET_EXACT_FRONT': {
      if (state.exactFront === action.value) return state;
      const next = withHistory(state, 'exact-front', action.now ?? Date.now());
      return { ...next, exactFront: action.value, dirty: true };
    }

    case 'UNDO': {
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
