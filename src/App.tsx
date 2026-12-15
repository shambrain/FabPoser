import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { TitleBar } from './components/TitleBar';
import { LeftPanel } from './components/LeftPanel';
import { Viewport } from './components/Viewport';
import { Inspector } from './components/Inspector';
import { StatusBar } from './components/StatusBar';
import { ExportDialog, type ExportOptions } from './components/ExportDialog';
import { HelpDialog } from './components/HelpDialog';
import { editorReducer, initialEditorState, type EditorState } from './state/editorReducer';
import {
  DEFAULT_PARALLAX,
  ProjectFormatError,
  parseProject,
  serializeProject,
  type DepthAsset,
  type SourceAsset,
  type ThemeMode,
} from './state/project';
import { decodeDepthImage, decodeSourceImage, ImageImportError } from './lib/image';
import { depthDiffRGBA, depthFromRGBA, depthToGrayscaleRGBA, expandDepth, smoothDepthEdgeAware, type RawDepth } from './lib/depth';
import { encodePng } from './lib/png';
import { DepthClient, DepthJobCancelledError, DepthJobError } from './worker/depthClient';
import { DEPTH_MODEL } from './models/depthAnything';
import { ViewportEngine } from './renderer/ViewportEngine';
import { DEFAULT_ORBIT, applyOrbitPreset, type OrbitPreset } from './renderer/orbitCamera';
import { isNativeHost, saveLocalFile } from './nativeHost';

function errorMessage(err: unknown): string {
  if (err instanceof ImageImportError || err instanceof ProjectFormatError || err instanceof DepthJobError) return err.message;
  return err instanceof Error ? err.message : String(err);
}

function basenameNoExt(name: string): string {
  const base = name.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9._-]+/g, '_');
  return base || 'fabposer';
}

function parseHex(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return [255, 255, 255];
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Flatten straight RGBA source pixels over a solid color (source-over, no premultiply rounding). */
function compositeSolid(rgba: Uint8Array, width: number, height: number, colorHex: string): Uint8Array {
  const [br, bg, bb] = parseHex(colorHex);
  const out = new Uint8Array(rgba.length);
  const n = width * height;
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    const a = rgba[o + 3] / 255;
    out[o] = Math.round(rgba[o] * a + br * (1 - a));
    out[o + 1] = Math.round(rgba[o + 1] * a + bg * (1 - a));
    out[o + 2] = Math.round(rgba[o + 2] * a + bb * (1 - a));
    out[o + 3] = 255;
  }
  return out;
}

function initialTheme(): ThemeMode {
  if (typeof window === 'undefined') return 'dark';
  try {
    const saved = window.localStorage.getItem('fabposer-theme');
    return saved === 'light' || saved === 'dark' ? saved : 'dark';
  } catch {
    return 'dark';
  }
}

export default function App() {
  const [state, dispatch] = useReducer(editorReducer, undefined, () => initialEditorState(initialTheme()));
  const stateRef = useRef(state);
  stateRef.current = state;

  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const depthInputRef = useRef<HTMLInputElement | null>(null);
  const projectInputRef = useRef<HTMLInputElement | null>(null);
  const engineRef = useRef<ViewportEngine | null>(null);
  const depthClientRef = useRef<DepthClient | null>(null);
  const depthJobIdRef = useRef<string | null>(null);
  const [fps, setFps] = useState(60);
  const [contextLost, setContextLost] = useState(false);
  const [sourceUrl, setSourceUrl] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);

  const toast = useCallback((tone: 'info' | 'success' | 'warning' | 'error', message: string) => {
    dispatch({ type: 'SET_TOAST', toast: { tone, message } });
  }, []);

  // Theme persistence + document attribute.
  useEffect(() => {
    document.documentElement.dataset.theme = state.theme;
    try {
      window.localStorage.setItem('fabposer-theme', state.theme);
    } catch {
      // ignore storage failures
    }
  }, [state.theme]);

  // Object URL for the exact front overlay (revoked on replacement/close).
  useEffect(() => {
    if (!state.source) {
      setSourceUrl(null);
      return;
    }
    const blob = new Blob([state.source.bytes.slice().buffer as ArrayBuffer], { type: state.source.mime });
    const url = URL.createObjectURL(blob);
    setSourceUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [state.source]);

  // Depth worker client lifecycle (cleaned up on unmount).
  useEffect(() => {
    const client = new DepthClient();
    depthClientRef.current = client;
    return () => {
      client.dispose();
      depthClientRef.current = null;
    };
  }, []);

  // Auto-dismiss toast.
  useEffect(() => {
    if (!state.toast) return;
    const t = window.setTimeout(() => dispatch({ type: 'SET_TOAST', toast: null }), 6500);
    return () => window.clearTimeout(t);
  }, [state.toast]);

  // Derived expanded depth (raw stays immutable in state).
  const expandedDepth: RawDepth | null = useMemo(() => {
    const raw = state.depthRaw;
    if (!raw) return null;
    const base: RawDepth = { width: raw.width, height: raw.height, data: raw.data };
    let data = expandDepth(base, state.parallax.expansionRadius, {
      sourceRgba: state.source?.rgba ?? null,
      maskAware: state.parallax.maskAwareExpansion,
    });
    if (state.parallax.edgeAwareSmoothing) {
      data = smoothDepthEdgeAware({ width: raw.width, height: raw.height, data }, 12);
    }
    return { width: raw.width, height: raw.height, data };
  }, [state.depthRaw, state.source, state.parallax.expansionRadius, state.parallax.maskAwareExpansion, state.parallax.edgeAwareSmoothing]);

  const previews = useMemo(() => {
    const raw = state.depthRaw;
    if (!raw || !expandedDepth) return { raw: null, expanded: null, diff: null };
    return {
      raw: depthToGrayscaleRGBA({ width: raw.width, height: raw.height, data: raw.data }),
      expanded: depthToGrayscaleRGBA(expandedDepth),
      diff: depthDiffRGBA(raw.data, expandedDepth.data, raw.width, raw.height),
    };
  }, [state.depthRaw, expandedDepth]);

  // ---------------- file handlers ----------------

  const cancelActiveDepthJob = useCallback(() => {
    const client = depthClientRef.current;
    if (client?.busy) client.cancelActive();
    depthJobIdRef.current = null;
  }, []);

  const loadImageFile = useCallback(
    async (file: File) => {
      try {
        cancelActiveDepthJob();
        const bytes = new Uint8Array(await file.arrayBuffer());
        const decoded = await decodeSourceImage({ bytes, name: file.name, mime: file.type });
        const source: SourceAsset = { ...decoded, name: file.name, byteLength: bytes.length };
        dispatch({ type: 'SOURCE_LOADED', source });
        toast('success', `Imported ${source.name} · ${source.width}×${source.height} · SHA-256 recorded, source immutable`);
      } catch (err) {
        toast('error', errorMessage(err));
      }
    },
    [cancelActiveDepthJob, toast],
  );

  const loadDepthFile = useCallback(
    async (file: File) => {
      try {
        cancelActiveDepthJob();
        const bytes = new Uint8Array(await file.arrayBuffer());
        const decoded = await decodeDepthImage(bytes, file.name, file.type);
        const converted = depthFromRGBA(decoded.rgba, decoded.width, decoded.height);
        const depth: DepthAsset = {
          width: converted.depth.width,
          height: converted.depth.height,
          data: converted.depth.data,
          metadata: {
            source: 'custom',
            modelId: null,
            modelSha256: null,
            provider: null,
            durationMs: null,
            mapSize: null,
            colorMapConverted: converted.colorMapConverted,
            note: converted.colorMapConverted
              ? 'Color map snapped to nearest Turbo palette index'
              : 'Grayscale red channel (bright = near)',
          },
        };
        dispatch({ type: 'DEPTH_IMPORTED', depth });
        toast(
          'success',
          `Depth map imported · ${depth.width}×${depth.height}${converted.colorMapConverted ? ' · Turbo/color converted to grayscale depth' : ' · grayscale'}`,
        );
      } catch (err) {
        toast('error', errorMessage(err));
      }
    },
    [cancelActiveDepthJob, toast],
  );

  const loadProjectFile = useCallback(
    async (file: File) => {
      try {
        cancelActiveDepthJob();
        const text = await file.text();
        const parsed = await parseProject(text);
        const m = parsed.manifest;
        const decoded = await decodeSourceImage({ bytes: m.source.bytes, name: m.source.name, mime: m.source.mime });
        const source: SourceAsset = {
          name: m.source.name,
          mime: decoded.mime,
          width: decoded.width,
          height: decoded.height,
          rgba: decoded.rgba,
          bytes: m.source.bytes,
          sha256: m.source.sha256,
          pngExact: decoded.pngExact,
          byteLength: m.source.bytes.length,
        };
        const depth: DepthAsset | null = m.depth
          ? { width: m.depth.width, height: m.depth.height, data: m.depth.data, metadata: m.depth.metadata }
          : null;
        dispatch({
          type: 'PROJECT_LOADED',
          source,
          depthRaw: depth,
          rendererMode: m.rendererMode,
          exactFront: m.exactFront,
          parallax: m.parallax,
          orbit: m.orbit,
          theme: m.theme,
          name: m.name,
          savedAt: m.savedAt,
        });
      } catch (err) {
        toast('error', errorMessage(err));
      }
    },
    [cancelActiveDepthJob, toast],
  );

  // ---------------- depth generation ----------------

  const handleGenerateDepth = useCallback(() => {
    const s = stateRef.current;
    const client = depthClientRef.current;
    if (!s.source || !client) return;
    cancelActiveDepthJob();
    let jobId = '';
    const handle = client.start(
      {
        rgba: s.source.rgba,
        width: s.source.width,
        height: s.source.height,
        size: s.parallax.depthMapSize,
      },
      (p) => {
        if (jobId) dispatch({ type: 'DEPTH_JOB_PROGRESS', jobId, progress: p });
      },
    );
    jobId = handle.jobId;
    depthJobIdRef.current = jobId;
    dispatch({ type: 'DEPTH_JOB_STARTED', jobId });
    handle.promise
      .then((res) => {
        if (depthJobIdRef.current !== res.jobId) return;
        depthJobIdRef.current = null;
        const meta = s.source ? stateRef.current.source : null;
        const depth: DepthAsset = {
          width: res.width,
          height: res.height,
          data: res.data,
          metadata: {
            source: 'model',
            modelId: DEPTH_MODEL.id,
            modelSha256: DEPTH_MODEL.sha256,
            provider: res.backend,
            durationMs: Math.round(res.durationMs),
            mapSize: res.mapSize,
            colorMapConverted: false,
            note: res.backendNote,
          },
        };
        dispatch({
          type: 'DEPTH_JOB_SUCCEEDED',
          jobId: res.jobId,
          depth,
          backendLabel: `${res.backend === 'webgpu' ? 'WebGPU' : 'WASM'} · ${(res.durationMs / 1000).toFixed(2)} s`,
        });
        toast(
          'success',
          `Depth map generated locally · ${res.backend === 'webgpu' ? 'WebGPU validated' : 'WASM fallback'} · ${(res.durationMs / 1000).toFixed(2)} s${meta ? '' : ''}`,
        );
      })
      .catch((err: unknown) => {
        if (err instanceof DepthJobCancelledError || (err instanceof DepthJobError && err.code === 'cancelled')) return;
        if (depthJobIdRef.current !== jobId) return;
        depthJobIdRef.current = null;
        const code =
          err instanceof DepthJobError && (err.code === 'model-missing' || err.code === 'invalid-output') ? err.code : 'inference-failed';
        const message = errorMessage(err);
        dispatch({ type: 'DEPTH_JOB_FAILED', jobId, message, code });
        toast('error', message);
      });
  }, [cancelActiveDepthJob, toast]);

  const handleCancelDepth = useCallback(() => {
    const jobId = depthJobIdRef.current ?? stateRef.current.depthJobId;
    depthJobIdRef.current = null;
    depthClientRef.current?.cancelActive();
    if (jobId) dispatch({ type: 'DEPTH_JOB_CANCELLED', jobId });
  }, []);

  // ---------------- project & export ----------------

  const handleSaveProject = useCallback(async () => {
    const s = stateRef.current;
    if (!s.source) return;
    try {
      const text = await serializeProject({
        name: s.name,
        source: s.source,
        depthRaw: s.depthRaw,
        rendererMode: s.rendererMode,
        exactFront: s.exactFront,
        parallax: s.parallax,
        orbit: s.orbit,
        theme: s.theme,
      });
      const bytes = new TextEncoder().encode(text);
      const suggested = `${basenameNoExt(s.name === 'Untitled project' ? s.source.name : s.name)}.fabposer`;
      const saved = await saveLocalFile(suggested, bytes, 'application/json');
      if (!saved) return;
      const savedAt = new Date().toISOString();
      const name = saved.replace(/^.*[\\/]/, '').replace(/\.fabposer$/i, '') || s.name;
      dispatch({ type: 'MARK_SAVED', savedAt, name: s.name === 'Untitled project' ? name : s.name });
      toast(
        'success',
        isNativeHost()
          ? `Project saved atomically → ${saved}`
          : `Project saved locally as ${saved} (Downloads). Source + depth hashes included.`,
      );
    } catch (err) {
      toast('error', `Could not save project: ${errorMessage(err)}`);
    }
  }, [toast]);

  const handleExport = useCallback(
    async (options: ExportOptions) => {
      const s = stateRef.current;
      if (!s.source) return;
      dispatch({ type: 'UI_SET_EXPORT_BUSY', value: true });
      try {
        let bytes: Uint8Array;
        let label: string;
        if (options.scope === 'front') {
          const rgba =
            options.background.type === 'solid'
              ? compositeSolid(s.source.rgba, s.source.width, s.source.height, options.background.color)
              : s.source.rgba;
          bytes = encodePng(rgba, s.source.width, s.source.height);
          label =
            options.background.type === 'solid' ? 'front / zero angle (flattened over solid)' : 'front / zero angle (pixel-exact RGBA)';
        } else {
          const engine = engineRef.current;
          if (!engine) throw new Error('Viewport renderer is not ready.');
          const blob = await engine.exportCurrentView({ width: options.width, height: options.height, background: options.background });
          bytes = new Uint8Array(await blob.arrayBuffer());
          label = `${options.width}×${options.height} · ${options.background.type === 'transparent' ? 'transparent' : 'solid'} · ${s.rendererMode === 'orbit' ? 'orbit camera' : 'parallax'}`;
        }
        const suffix = options.scope === 'front' ? 'front_exact' : s.rendererMode === 'orbit' ? 'orbit_view' : 'parallax_view';
        const suggested = `${basenameNoExt(s.source.name)}_${suffix}.png`;
        const saved = await saveLocalFile(suggested, bytes, 'image/png');
        if (!saved) return;
        dispatch({ type: 'UI_SET_EXPORT_OPEN', open: false });
        toast('success', `Exported PNG · ${label} · ${(bytes.length / 1024).toFixed(1)} KB${isNativeHost() ? ` → ${saved}` : ''}`);
      } catch (err) {
        toast('error', `Export failed: ${errorMessage(err)}`);
      } finally {
        dispatch({ type: 'UI_SET_EXPORT_BUSY', value: false });
      }
    },
    [toast],
  );

  // ---------------- drag & drop ----------------

  const onDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      setDragOver(false);
      const files = Array.from(e.dataTransfer?.files ?? []);
      if (files.length === 0) return;
      const project = files.find((f) => /\.(fabposer|json)$/i.test(f.name) || f.type === 'application/json');
      if (project) {
        void loadProjectFile(project);
        return;
      }
      const images = files.filter((f) => f.type.startsWith('image/') || /\.(png|jpe?g|webp)$/i.test(f.name));
      if (images.length === 0) {
        toast('warning', 'Unsupported drop. Drop a PNG, JPG, WebP, or a .fabposer project.');
        return;
      }
      void (async () => {
        await loadImageFile(images[0]);
        if (images[1]) await loadDepthFile(images[1]);
      })();
    },
    [loadDepthFile, loadImageFile, loadProjectFile, toast],
  );

  // ---------------- inspector & orbit handlers ----------------

  const updateOrbit = useCallback((patch: Partial<EditorState['orbit']>, tag?: string) => {
    dispatch({ type: 'UPDATE_ORBIT', patch, tag });
  }, []);

  const handleResetSettings = useCallback(() => {
    const s = stateRef.current;
    if (s.rendererMode === 'tiefling') {
      dispatch({ type: 'UPDATE_PARALLAX', patch: { ...DEFAULT_PARALLAX }, tag: 'reset-parallax' });
      toast('info', 'Parallax settings reset to defaults (Camera Movement 0.25).');
    } else {
      dispatch({ type: 'SET_ORBIT', orbit: { ...DEFAULT_ORBIT }, tag: 'reset-orbit' });
      if (s.exactFront) dispatch({ type: 'SET_EXACT_FRONT', value: false });
      toast('info', 'Camera reset to the neutral front view.');
    }
  }, [toast]);

  const handlePreset = useCallback((preset: OrbitPreset) => {
    const s = stateRef.current;
    if (s.exactFront) dispatch({ type: 'SET_EXACT_FRONT', value: false });
    dispatch({ type: 'SET_ORBIT', orbit: applyOrbitPreset(s.orbit, preset), tag: 'orbit-preset' });
  }, []);

  const handleNewProject = useCallback(() => {
    cancelActiveDepthJob();
    engineRef.current?.resetPointer();
    dispatch({ type: 'NEW_PROJECT' });
    toast('info', 'Blank project started. Source art never leaves this device.');
  }, [cancelActiveDepthJob, toast]);

  const openImagePicker = useCallback(() => imageInputRef.current?.click(), []);
  const openDepthPicker = useCallback(() => depthInputRef.current?.click(), []);
  const openProjectPicker = useCallback(() => projectInputRef.current?.click(), []);
  const openExport = useCallback(() => {
    if (stateRef.current.source) dispatch({ type: 'UI_SET_EXPORT_OPEN', open: true });
  }, []);

  // ---------------- keyboard shortcuts ----------------

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s = stateRef.current;
      const target = e.target as HTMLElement | null;
      const typing = Boolean(
        target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable),
      );
      if (typing) return;
      const ctrl = e.ctrlKey || e.metaKey;
      if (ctrl && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        openImagePicker();
        return;
      }
      if (ctrl && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (s.source) void handleSaveProject();
        return;
      }
      if (ctrl && e.shiftKey && e.key.toLowerCase() === 'e') {
        e.preventDefault();
        if (s.source) dispatch({ type: 'UI_SET_EXPORT_OPEN', open: true });
        return;
      }
      if (ctrl && e.shiftKey && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (s.source) dispatch({ type: 'UI_SET_EXPORT_OPEN', open: true });
        return;
      }
      if (ctrl && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        dispatch({ type: e.shiftKey ? 'REDO' : 'UNDO' });
        return;
      }
      if (ctrl && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        dispatch({ type: 'REDO' });
        return;
      }
      if (e.key === 'Escape') {
        if (s.ui.helpOpen) dispatch({ type: 'UI_SET_HELP_OPEN', open: false });
        else if (s.ui.exportOpen) dispatch({ type: 'UI_SET_EXPORT_OPEN', open: false });
        else if (s.ui.cleanPreview) dispatch({ type: 'UI_SET_CLEAN_PREVIEW', value: false });
        else if (s.exactFront) dispatch({ type: 'SET_EXACT_FRONT', value: false });
        return;
      }
      if (!s.source) return;
      if (e.key === '0') {
        if (s.rendererMode === 'orbit' && !s.exactFront) handlePreset('front');
        dispatch({ type: 'SET_EXACT_FRONT', value: true });
        return;
      }
      if (e.key.toLowerCase() === 'f') {
        if (s.rendererMode === 'orbit') {
          updateOrbit({ zoom: 1, panX: 0, panY: 0, targetX: 0, targetY: 0, targetZ: 0 }, 'orbit-frame');
          toast('info', 'Camera framed on the subject.');
        } else {
          engineRef.current?.resetPointer();
          toast('info', 'Parallax pointer centered.');
        }
        return;
      }
      if (e.key === '?') {
        dispatch({ type: 'UI_SET_HELP_OPEN', open: true });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [handlePreset, handleSaveProject, openImagePicker, toast, updateOrbit]);

  const hasSource = state.source !== null;

  return (
    <div
      className={`app${state.ui.cleanPreview ? ' clean-preview' : ''}`}
      data-testid="app"
      onDragOver={(e) => {
        e.preventDefault();
        if (!dragOver) setDragOver(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragOver(false);
      }}
      onDrop={onDrop}
    >
      {!state.ui.cleanPreview && (
        <TitleBar
          state={state}
          dispatch={dispatch}
          onOpenImage={openImagePicker}
          onOpenProject={openProjectPicker}
          onSaveProject={() => void handleSaveProject()}
          onOpenExport={openExport}
          onNewProject={handleNewProject}
          onToggleTheme={() => dispatch({ type: 'SET_THEME', theme: state.theme === 'dark' ? 'light' : 'dark' })}
        />
      )}

      <div className="workspace">
        {!state.ui.cleanPreview && (
          <LeftPanel
            state={state}
            dispatch={dispatch}
            previews={previews}
            onOpenImage={openImagePicker}
            onImportDepth={openDepthPicker}
            onGenerateDepth={handleGenerateDepth}
            onCancelDepth={handleCancelDepth}
            onRemoveDepth={() => {
              cancelActiveDepthJob();
              dispatch({ type: 'DEPTH_REMOVED' });
            }}
          />
        )}

        <Viewport
          state={state}
          dispatch={dispatch}
          expandedDepth={expandedDepth}
          sourceUrl={sourceUrl}
          fps={fps}
          contextLost={contextLost}
          onContextLostChange={setContextLost}
          onFps={setFps}
          onOpenImage={openImagePicker}
          onImportDepth={openDepthPicker}
          setEngine={(engine) => {
            engineRef.current = engine;
          }}
        />

        {!state.ui.cleanPreview && (
          <Inspector
            state={state}
            dispatch={dispatch}
            onReset={handleResetSettings}
            onPreset={handlePreset}
            onGenerateDepth={handleGenerateDepth}
            onImportDepth={openDepthPicker}
            onOpenExport={openExport}
          />
        )}
      </div>

      {!state.ui.cleanPreview && <StatusBar state={state} fps={fps} />}

      <input
        ref={imageInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="hidden-input"
        data-testid="image-file-input"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void loadImageFile(f);
        }}
      />
      <input
        ref={depthInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="hidden-input"
        data-testid="depth-file-input"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void loadDepthFile(f);
        }}
      />
      <input
        ref={projectInputRef}
        type="file"
        accept=".fabposer,.json,application/json"
        className="hidden-input"
        data-testid="project-file-input"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void loadProjectFile(f);
        }}
      />

      {dragOver && (
        <div className="drop-overlay" data-testid="drop-overlay">
          <div className="drop-overlay-card">
            <strong>Drop to import</strong>
            <span>PNG / JPG / WebP as source · a second image becomes the depth map · .fabposer project reopens</span>
          </div>
        </div>
      )}

      {state.ui.exportOpen && (
        <ExportDialog
          state={state}
          onClose={() => dispatch({ type: 'UI_SET_EXPORT_OPEN', open: false })}
          onExport={(opts) => void handleExport(opts)}
        />
      )}
      {state.ui.helpOpen && <HelpDialog onClose={() => dispatch({ type: 'UI_SET_HELP_OPEN', open: false })} />}

      {state.toast && (
        <div className={`toast toast-${state.toast.tone}`} role="status" data-testid="toast">
          <span>{state.toast.message}</span>
          <button type="button" aria-label="Dismiss notification" onClick={() => dispatch({ type: 'SET_TOAST', toast: null })}>
            ×
          </button>
        </div>
      )}
      {!hasSource && <span className="sr-only">No image loaded</span>}
    </div>
  );
}
