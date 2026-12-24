import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore } from 'react';
import { TitleBar } from './components/TitleBar';
import { LeftPanel } from './components/LeftPanel';
import { Viewport } from './components/Viewport';
import { Inspector } from './components/Inspector';
import { StatusBar } from './components/StatusBar';
import { ExportDialog, type ExportRequest } from './components/ExportDialog';
import { HelpDialog } from './components/HelpDialog';
import { SettingsDialog, type SettingsTab } from './components/SettingsDialog';
import { DEFAULT_BACKDROP_PREFS, sanitizeBackdropPrefs, sanitizeTheme, themeDefinition, type BackdropPrefs } from './theme/themes';
import { EditorCanvas, type CursorInfo } from './components/EditorCanvas';
import { MaskPanel } from './components/MaskPanel';
import { DepthPanel } from './components/DepthPanel';
import { LayersPanel } from './components/LayersPanel';
import { LayerEditPanel } from './components/LayerEditPanel';
import { ReconstructionPanel } from './components/ReconstructionPanel';
import { FirstRunDialog } from './components/FirstRunDialog';
import { ModelLibrary } from './components/ModelLibrary';
import type { InstalledManifestEntry } from './components/ModelLibraryDetails';
import { RecoveryDialog } from './components/RecoveryDialog';
import { UnsavedChangesDialog } from './components/UnsavedChangesDialog';
import { ModelDownloadManager } from './models/modelDownloadManager';
import type { ModelLibrarySection } from './models/modelLibrary';
import {
  createBrowserRecoveryAdapter,
  deriveProjectSaveStatus,
  projectContentUnchanged,
  shouldGuardUnsaved,
  type RecoveryCandidate,
} from './state/projectRecovery';
import { editorReducer, initialEditorState, type EditorState } from './state/editorReducer';
import { DEFAULT_PARALLAX, ProjectFormatError, VIEW_ZOOM_LIMITS, type DepthAsset, type SourceAsset, type ThemeMode } from './state/project';
import { clampZoom } from './lib/zoom';
import { decodeDepthImage, decodeSourceImage, ImageImportError } from './lib/image';
import { depthDiffRGBA, depthFromRGBA, depthToGrayscaleRGBA, expandDepth, smoothDepthEdgeAware, type RawDepth } from './lib/depth';
import { encodePng } from './lib/png';
import { buildDepthExport, buildGlb2_5D } from './lib/exportFormats';
import { DepthClient, DepthJobCancelledError, DepthJobError } from './worker/depthClient';
import { getModel, INTEGRATED_MODELS } from './models/registry';
import { formatModelBytes } from './models/modelManager';
import {
  classifyHardwareCapabilities,
  hardwareInputFromSignals,
  probeBrowserGraphics,
  type BrowserGraphicsProbe,
  type HardwareWorkerSignal,
} from './models/hardwareCapability';
import { ViewportEngine } from './renderer/ViewportEngine';
import { DEFAULT_ORBIT, ORBIT_LIMITS, applyOrbitPreset, type OrbitPreset } from './renderer/orbitCamera';
import { stereoOutputDimensions, type StereoDisplayMode } from './renderer/stereo';
import {
  clearRecovery,
  completeModelInstall,
  deleteModelFileSet,
  downloadModelFile,
  getHostEnvironment,
  getModelLibraryInfo,
  getRecoveryInfo,
  isNativeHost,
  loadRecoveryBlob,
  openModelDirectory,
  saveLocalBlob,
  saveLocalFile,
  sendCloseDecision,
  setDocumentDirty,
  verifyModelInstall,
  type HostEnvironmentInfo,
  type ModelLibraryInfo,
} from './nativeHost';
import { buildBinaryProject, parseProjectBlob } from './state/projectBinary';
import { composeScene } from './lib/compositor';
import { buildOpenRaster } from './lib/openRaster';

function errorMessage(err: unknown): string {
  if (err instanceof ImageImportError || err instanceof ProjectFormatError || err instanceof DepthJobError) return err.message;
  return err instanceof Error ? err.message : String(err);
}

function basenameNoExt(name: string): string {
  const base = name.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9._-]+/g, '_');
  return base || 'fposer';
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
  if (typeof window === 'undefined') return 'ember';
  try {
    return sanitizeTheme(window.localStorage.getItem('fabposer-theme-v2'));
  } catch {
    return 'ember';
  }
}

function initialBackdrop(): BackdropPrefs {
  if (typeof window === 'undefined') return { ...DEFAULT_BACKDROP_PREFS };
  try {
    const raw = window.localStorage.getItem('fabposer-backdrop');
    return raw ? sanitizeBackdropPrefs(JSON.parse(raw) as Partial<BackdropPrefs>) : { ...DEFAULT_BACKDROP_PREFS };
  } catch {
    return { ...DEFAULT_BACKDROP_PREFS };
  }
}

const FIRST_RUN_KEY = 'fabposer-first-run-v090';

function initialFirstRunPending(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(FIRST_RUN_KEY) !== '1';
  } catch {
    return true;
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
  const runDepthRef = useRef<(source: SourceAsset) => void>(() => undefined);
  const autoRetryKeyRef = useRef<string>('');
  const forceWasmRef = useRef(typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('forceWasm'));
  const [fps, setFps] = useState(60);
  const [contextLost, setContextLost] = useState(false);
  const [cursorInfo, setCursorInfo] = useState<CursorInfo | null>(null);
  const [backdrop, setBackdrop] = useState<BackdropPrefs>(initialBackdrop);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('themes');
  const [sourceUrl, setSourceUrl] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [installedModels, setInstalledModels] = useState<Record<string, boolean>>({});
  const [installedManifest, setInstalledManifest] = useState<Record<string, InstalledManifestEntry>>({});
  const installedModelsRef = useRef<Record<string, boolean>>({});
  const prevInstalledRef = useRef<Record<string, boolean>>({});
  const refreshModelsRef = useRef<() => Promise<void>>(async () => undefined);
  const [downloadManager] = useState(
    () =>
      new ModelDownloadManager({
        downloadFile: downloadModelFile,
        completeInstall: completeModelInstall,
        onInstalled: () => refreshModelsRef.current(),
      }),
  );
  const downloadSnapshot = useSyncExternalStore(downloadManager.subscribe, downloadManager.getSnapshot);
  const [modelLibraryOpen, setModelLibraryOpen] = useState(false);
  const [modelLibrarySection, setModelLibrarySection] = useState<ModelLibrarySection>('overview');
  const [modelLibraryInfo, setModelLibraryInfo] = useState<ModelLibraryInfo | null>(null);
  const [modelLibraryInfoLoading, setModelLibraryInfoLoading] = useState(false);
  const [modelLibraryInfoError, setModelLibraryInfoError] = useState<string | null>(null);
  const appRootRef = useRef<HTMLDivElement | null>(null);
  const expandedRef = useRef<RawDepth | null>(null);
  const sourceRef = useRef<SourceAsset | null>(null);
  const projectSaveAbortRef = useRef<AbortController | null>(null);
  const manualSaveActiveRef = useRef(false);
  const autosaveInFlightRef = useRef(false);
  const autosavePromiseRef = useRef<Promise<void> | null>(null);
  const lastAutosaveErrorRef = useRef<string>('');
  const [projectTransfer, setProjectTransfer] = useState<{ kind: 'save' | 'open'; progress: number | null; message: string } | null>(null);
  const projectTransferRef = useRef(projectTransfer);
  projectTransferRef.current = projectTransfer;
  const [autosavingProject, setAutosavingProject] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [downloadRequested, setDownloadRequested] = useState(false);
  const [browserRecovery] = useState(() => createBrowserRecoveryAdapter());
  const [recoveryInfo, setRecoveryInfo] = useState<RecoveryCandidate | null>(null);
  const [recoveryPromptOpen, setRecoveryPromptOpen] = useState(false);
  const [recoveryError, setRecoveryError] = useState<string | null>(null);
  const [recoveryBusy, setRecoveryBusy] = useState(false);
  const recoveryCheckedRef = useRef(false);
  const [unsavedPrompt, setUnsavedPrompt] = useState<{
    kind: 'new' | 'open-project' | 'open-image' | 'close';
    title: string;
    message: string;
    action?: () => void | boolean | Promise<void | boolean>;
  } | null>(null);
  const [unsavedError, setUnsavedError] = useState<string | null>(null);
  const [unsavedSaving, setUnsavedSaving] = useState(false);
  const [hostInfo, setHostInfo] = useState<HostEnvironmentInfo | null>(null);
  const [graphicsProbe, setGraphicsProbe] = useState<BrowserGraphicsProbe>({
    webglAvailable: false,
    webgpuAdapterAvailable: false,
    webgpuReason: 'Browser graphics probe pending.',
    onnxWasmAvailable: true,
    onnxWebgpuAvailable: false,
  });
  const [setupReady, setSetupReady] = useState(false);
  const [webgpuValidated, setWebgpuValidated] = useState(false);
  const [workerCapability, setWorkerCapability] = useState<HardwareWorkerSignal | undefined>(undefined);
  const [firstRunPending, setFirstRunPending] = useState<boolean>(initialFirstRunPending);
  const [launchProjectPending, setLaunchProjectPending] = useState(false);
  const [launchProjectSettled, setLaunchProjectSettled] = useState(false);
  const launchOnboardingSuppressedRef = useRef(false);

  // Poll the local installed.json (served from the dev dist or the desktop host
  // user model cache) so the Model Library and auto-retry stay current.
  const modelsBaseUrl = hostInfo?.modelsBaseUrl ?? './models/';
  const refreshInstalledModels = useCallback(async () => {
    let nextModels: Record<string, boolean> = {};
    let nextManifest: Record<string, InstalledManifestEntry> = {};
    try {
      const res = await fetch(`${modelsBaseUrl}installed.json`, { cache: 'no-store' });
      if (res.ok) {
        const json = (await res.json()) as { models?: Record<string, InstalledManifestEntry> };
        nextManifest = json.models ?? {};
        nextModels = Object.fromEntries(Object.keys(nextManifest).map((id) => [id, true]));
      }
    } catch {
      nextModels = {};
      nextManifest = {};
    }
    prevInstalledRef.current = installedModelsRef.current;
    installedModelsRef.current = nextModels;
    setInstalledModels(nextModels);
    setInstalledManifest(nextManifest);
  }, [modelsBaseUrl]);
  const refreshModelLibraryInfo = useCallback(async () => {
    if (!isNativeHost()) {
      setModelLibraryInfo(null);
      setModelLibraryInfoError(null);
      return;
    }
    setModelLibraryInfoLoading(true);
    setModelLibraryInfoError(null);
    try {
      const info = await getModelLibraryInfo();
      setModelLibraryInfo(info);
    } catch (err) {
      setModelLibraryInfoError(errorMessage(err));
    } finally {
      setModelLibraryInfoLoading(false);
    }
  }, []);
  const refreshAllModels = useCallback(async () => {
    await Promise.all([refreshInstalledModels(), refreshModelLibraryInfo()]);
  }, [refreshInstalledModels, refreshModelLibraryInfo]);
  refreshModelsRef.current = refreshAllModels;
  useEffect(() => {
    let cancelled = false;
    const refresh = () => {
      if (!cancelled) void refreshInstalledModels();
    };
    refresh();
    const timer = window.setInterval(refresh, 4000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [refreshInstalledModels]);
  installedModelsRef.current = installedModels;
  useEffect(() => {
    if (modelLibraryOpen) void refreshAllModels();
  }, [modelLibraryOpen, refreshAllModels]);
  useLayoutEffect(() => {
    const root = appRootRef.current;
    if (!root) return;
    const recoveryVisible = Boolean(recoveryInfo && recoveryPromptOpen);
    const unsavedVisible = Boolean(unsavedPrompt);
    const firstRunVisible =
      setupReady &&
      firstRunPending &&
      !state.source &&
      !recoveryPromptOpen &&
      !(
        hostInfo &&
        (hostInfo.launchProjectRequested || hostInfo.launchProjectName || hostInfo.launchProjectErrorCode) &&
        (!launchProjectSettled || launchProjectPending)
      );
    const genericModalVisible = Boolean(root.querySelector(':scope > .modal-backdrop'));
    const activeLayer = unsavedVisible
      ? 'unsaved'
      : modelLibraryOpen
        ? 'model'
        : recoveryVisible
          ? 'recovery'
          : firstRunVisible
            ? 'firstrun'
            : genericModalVisible
              ? 'generic'
              : null;
    for (const child of Array.from(root.children)) {
      if (!(child instanceof HTMLElement)) continue;
      if (child.classList.contains('app-backdrop')) continue;
      const layer = child.matches('[data-testid="recovery-dialog-backdrop"]')
        ? 'recovery'
        : child.matches('[data-testid="unsaved-dialog-backdrop"]')
          ? 'unsaved'
          : child.classList.contains('model-library-backdrop')
            ? 'model'
            : child.classList.contains('first-run-overlay')
              ? 'firstrun'
              : child.classList.contains('modal-backdrop')
                ? 'generic'
                : null;
      const inert = layer ? activeLayer !== layer : activeLayer !== null;
      const inertChild = child as HTMLElement & { inert: boolean };
      inertChild.inert = inert;
      if (inert) child.setAttribute('aria-hidden', 'true');
      else child.removeAttribute('aria-hidden');
    }
  });

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      let host: HostEnvironmentInfo | null = null;
      try {
        host = await Promise.race([getHostEnvironment(), new Promise<null>((resolve) => setTimeout(() => resolve(null), 5000))]);
      } catch {
        host = null;
      }
      let probe: BrowserGraphicsProbe = {
        webglAvailable: false,
        webgpuAdapterAvailable: false,
        webgpuReason: 'Browser graphics probe failed.',
        onnxWasmAvailable: true,
        onnxWebgpuAvailable: false,
      };
      try {
        probe = await probeBrowserGraphics();
      } catch {
        // keep conservative probe values
      }
      if (cancelled) return;
      setHostInfo(host);
      setGraphicsProbe(probe);
      setSetupReady(true);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const capabilityReport = useMemo(() => {
    const nav = typeof navigator === 'undefined' ? undefined : (navigator as Navigator & { deviceMemory?: number });
    return classifyHardwareCapabilities(
      hardwareInputFromSignals(hostInfo, {
        probe: graphicsProbe,
        modelInstalled: Object.keys(installedModels).length > 0,
        ...(workerCapability ? { worker: workerCapability } : {}),
        webgpuValidated,
        browserHints: {
          platform: nav?.platform,
          hardwareConcurrency: nav?.hardwareConcurrency,
          deviceMemoryGiB: typeof nav?.deviceMemory === 'number' ? nav.deviceMemory : undefined,
        },
      }),
    );
  }, [hostInfo, graphicsProbe, installedModels, workerCapability, webgpuValidated]);

  const openModelLibrary = useCallback((section: ModelLibrarySection = 'overview') => {
    setModelLibrarySection(section);
    setModelLibraryOpen(true);
  }, []);

  const dismissFirstRun = useCallback(
    (openModels: boolean) => {
      try {
        window.localStorage.setItem(FIRST_RUN_KEY, '1');
      } catch {
        // storage may be unavailable; keep dialog dismissible for this session
      }
      setFirstRunPending(false);
      if (openModels) openModelLibrary('available');
    },
    [openModelLibrary],
  );

  useEffect(() => {
    if (state.source && firstRunPending && !launchOnboardingSuppressedRef.current) dismissFirstRun(false);
  }, [state.source, firstRunPending, dismissFirstRun]);

  useEffect(() => {
    if (!isNativeHost()) return;
    void setDocumentDirty(Boolean(state.source && state.dirty)).catch(() => undefined);
  }, [state.source, state.dirty]);

  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      const current = stateRef.current;
      if (current.source && current.dirty) {
        event.preventDefault();
        event.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, []);

  useEffect(() => {
    const onCloseRequest = () => {
      const current = stateRef.current;
      if (!shouldGuardUnsaved({ hasSource: Boolean(current.source), dirty: current.dirty })) {
        void sendCloseDecision(true).catch(() => undefined);
        return;
      }
      setUnsavedError(null);
      // A native close request can arrive while the full-screen library is
      // open. Close it first so the alertdialog is the sole active modal layer.
      setModelLibraryOpen(false);
      setUnsavedPrompt({
        kind: 'close',
        title: 'Close FabPoser with unsaved changes?',
        message:
          'This project has changes that have not been saved to a destination file. Save before closing, discard the changes, or cancel to keep editing.',
        action: async () => {
          await sendCloseDecision(true);
        },
      });
    };
    window.addEventListener('fabposer-close-request', onCloseRequest);
    return () => window.removeEventListener('fabposer-close-request', onCloseRequest);
  }, []);

  const toast = useCallback((tone: 'info' | 'success' | 'warning' | 'error', message: string) => {
    dispatch({ type: 'SET_TOAST', toast: { tone, message } });
  }, []);

  const handleInstallModel = useCallback(
    async (modelId: string) => {
      const model = getModel(modelId);
      if (!model) return;
      const started = await downloadManager.startInstall(model, {
        nativeHost: isNativeHost(),
        online: typeof navigator === 'undefined' ? true : navigator.onLine,
        freeDiskBytes: hostInfo?.freeDiskBytes ?? null,
      });
      if (started) {
        toast('success', `${model.name} installed and verified in the model cache.`);
      } else {
        const message = downloadManager.getSnapshot().errorsByModel[modelId];
        if (message) toast('error', `${model.name}: ${message}`);
      }
    },
    [downloadManager, hostInfo?.freeDiskBytes, toast],
  );

  const handleDeleteModel = useCallback(
    async (modelId: string) => {
      await deleteModelFileSet(modelId);
      await refreshAllModels();
    },
    [refreshAllModels],
  );

  const handleVerifyModel = useCallback(async (modelId: string) => verifyModelInstall(modelId), []);

  const handleOpenModelFolder = useCallback(async () => {
    await openModelDirectory();
  }, []);

  const readRecoveryInfo = useCallback(async (): Promise<RecoveryCandidate | null> => {
    if (isNativeHost()) {
      const info = await getRecoveryInfo();
      return info?.exists ? { ...info, source: 'desktop' } : null;
    }
    return await browserRecovery.getInfo();
  }, [browserRecovery]);

  const saveRecoveryBlob = useCallback(
    async (blob: Blob, projectName: string) => {
      if (isNativeHost()) {
        const suggested = `${basenameNoExt(projectName)}.fabposer`;
        const result = await saveLocalBlob(suggested, blob, 'application/octet-stream', { recovery: true });
        if (!result) throw new Error('Recovery save was cancelled.');
        return;
      }
      await browserRecovery.save(blob, projectName);
    },
    [browserRecovery],
  );

  const loadRecoveryBlobAdapter = useCallback(async (): Promise<Blob> => {
    if (isNativeHost()) return await loadRecoveryBlob();
    return await browserRecovery.load();
  }, [browserRecovery]);

  const clearRecoveryAdapter = useCallback(async () => {
    if (isNativeHost()) await clearRecovery();
    else await browserRecovery.clear();
  }, [browserRecovery]);

  useEffect(() => {
    if (!setupReady) return;
    let cancelled = false;
    void (async () => {
      try {
        const info = await readRecoveryInfo();
        if (!cancelled) {
          setRecoveryInfo(info);
          setRecoveryPromptOpen(Boolean(info?.exists));
        }
      } catch (err) {
        if (!cancelled) {
          setRecoveryError(errorMessage(err));
          toast('error', `Could not inspect the recovery snapshot: ${errorMessage(err)}`);
        }
      } finally {
        if (!cancelled) recoveryCheckedRef.current = true;
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [setupReady, readRecoveryInfo, toast]);

  // Theme persistence + document attribute.
  useEffect(() => {
    document.documentElement.dataset.theme = state.theme;
    document.documentElement.dataset.themeMode = themeDefinition(state.theme).mode;
    try {
      window.localStorage.setItem('fabposer-theme-v2', state.theme);
    } catch {
      // ignore storage failures
    }
  }, [state.theme]);

  // Brand backdrop preferences (motion / blur / visibility) persist locally.
  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty('--backdrop-blur', `${backdrop.blur}px`);
    root.style.setProperty('--backdrop-visibility', String(backdrop.visibility));
    try {
      window.localStorage.setItem('fabposer-backdrop', JSON.stringify(backdrop));
    } catch {
      // ignore storage failures
    }
  }, [backdrop]);

  const updateBackdrop = useCallback((patch: Partial<BackdropPrefs>) => {
    setBackdrop((prev) => sanitizeBackdropPrefs({ ...prev, ...patch }));
  }, []);

  /** Zoom the active picture (camera view or 2D canvas), never the app interface. */
  const zoomActiveView = useCallback((factor: number, reset = false) => {
    const s = stateRef.current;
    if (!s.source) return;
    if (s.editorMode !== 'camera') {
      const zoom = reset ? 1 : clampZoom(s.editView.zoom * factor, 0.25, 32, s.editView.zoom);
      dispatch({
        type: 'SET_EDIT_VIEW',
        view: reset ? { zoom: 1, panX: 0, panY: 0 } : { zoom, panX: s.editView.panX, panY: s.editView.panY },
      });
      return;
    }
    if (s.viewLocked) return;
    if (s.rendererMode === 'orbit') {
      const zoom = reset ? 1 : clampZoom(s.orbit.zoom * factor, ORBIT_LIMITS.minZoom, ORBIT_LIMITS.maxZoom, s.orbit.zoom);
      dispatch({ type: 'UPDATE_ORBIT', patch: { zoom }, tag: 'orbit-zoom' });
    } else {
      const current = s.parallax.viewZoom ?? 1;
      const zoom = reset ? 1 : clampZoom(current * factor, VIEW_ZOOM_LIMITS.min, VIEW_ZOOM_LIMITS.max, current);
      dispatch({ type: 'UPDATE_PARALLAX', patch: { viewZoom: zoom }, tag: 'view-zoom' });
    }
  }, []);

  // Browser / WebView2 guard: Ctrl+wheel (and trackpad pinch, which arrives as
  // Ctrl+wheel) must zoom the artwork in the active view, never the app chrome.
  useEffect(() => {
    const onWheelCapture = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) e.preventDefault();
    };
    const onZoomKeyCapture = (e: KeyboardEvent) => {
      if (modelLibraryOpen) return;
      const ctrl = e.ctrlKey || e.metaKey;
      if (ctrl) {
        const zoomIn = e.key === '+' || e.key === '=' || e.code === 'NumpadAdd';
        const zoomOut = e.key === '-' || e.key === '_' || e.code === 'NumpadSubtract';
        const reset = e.key === '0' || e.code === 'Numpad0';
        if (zoomIn || zoomOut || reset) {
          e.preventDefault();
          e.stopPropagation();
          const s = stateRef.current;
          if (s.ui.exportOpen || s.ui.settingsOpen || s.ui.helpOpen) return;
          zoomActiveView(reset ? 1 : zoomIn ? 1.25 : 1 / 1.25, reset);
        }
        return;
      }
      if (e.shiftKey && (e.code === 'Digit0' || e.code === 'Digit1')) {
        const target = e.target as HTMLElement | null;
        const typing = Boolean(
          target &&
          (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable),
        );
        if (typing) return;
        const s = stateRef.current;
        if (s.ui.exportOpen || s.ui.settingsOpen || s.ui.helpOpen) return;
        e.preventDefault();
        e.stopPropagation();
        zoomActiveView(1, true);
      }
    };
    window.addEventListener('wheel', onWheelCapture, { passive: false, capture: true });
    window.addEventListener('keydown', onZoomKeyCapture, { capture: true });
    return () => {
      window.removeEventListener('wheel', onWheelCapture, { capture: true } as EventListenerOptions);
      window.removeEventListener('keydown', onZoomKeyCapture, { capture: true } as EventListenerOptions);
    };
  }, [zoomActiveView, modelLibraryOpen]);

  // Depth worker client lifecycle (cleaned up on unmount or model cache root change).
  useEffect(() => {
    const client = new DepthClient(hostInfo?.modelsBaseUrl ? { modelBaseUrl: hostInfo.modelsBaseUrl } : {});
    depthClientRef.current = client;
    return () => {
      client.dispose();
      depthClientRef.current = null;
    };
  }, [hostInfo?.modelsBaseUrl]);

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
    const base: RawDepth = { width: raw.width, height: raw.height, data: state.workingDepth ?? raw.data };
    let data = expandDepth(base, state.parallax.expansionRadius, {
      sourceRgba: state.source?.rgba ?? null,
      maskAware: state.parallax.maskAwareExpansion,
    });
    if (state.parallax.edgeAwareSmoothing) {
      data = smoothDepthEdgeAware({ width: raw.width, height: raw.height, data }, 12);
    }
    return { width: raw.width, height: raw.height, data };
  }, [
    state.depthRaw,
    state.workingDepth,
    state.source,
    state.parallax.expansionRadius,
    state.parallax.maskAwareExpansion,
    state.parallax.edgeAwareSmoothing,
  ]);

  // Layered scene composite. For the untouched single original layer the
  // original RGBA buffer is returned by reference (pixel-identical guarantee).
  const sceneComposite = useMemo(() => {
    if (!state.source) return null;
    return composeScene({
      scene: state.scene,
      sourceRgba: state.source.rgba,
      width: state.source.width,
      height: state.source.height,
      rawDepth: null,
      workingDepth: null,
      revisionKey: `rev${state.editRevision}`,
    });
  }, [state.source, state.scene, state.editRevision]);

  const sceneCompositeRef = useRef(sceneComposite);
  sceneCompositeRef.current = sceneComposite;

  const renderState = useMemo<EditorState>(() => {
    if (!state.source || !sceneComposite || sceneComposite.isDefault) return state;
    return {
      ...state,
      source: { ...state.source, rgba: sceneComposite.rgba },
      editRevision: state.editRevision,
    };
  }, [state, sceneComposite]);

  const exactOverlayActive = state.viewLocked && state.lockedView ? state.lockedView.exactFront : state.exactFront;

  // Object URL for the Exact Front overlay, using the exact same scene composite
  // buffer that exact-front PNG export encodes (original source bytes only for the
  // untouched default scene). Revoked on replacement/close.
  useEffect(() => {
    if (!state.source || !exactOverlayActive) {
      setSourceUrl(null);
      return;
    }
    const useComposite = Boolean(sceneComposite && !sceneComposite.isDefault);
    const bytes = useComposite ? encodePng(sceneComposite!.rgba, state.source.width, state.source.height) : state.source.bytes;
    const blob = new Blob([bytes.slice().buffer as ArrayBuffer], { type: useComposite ? 'image/png' : state.source.mime });
    const url = URL.createObjectURL(blob);
    setSourceUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [state.source, sceneComposite, exactOverlayActive]);

  const previews = useMemo(() => {
    const raw = state.depthRaw;
    if (!raw || !expandedDepth) return { raw: null, expanded: null, diff: null };
    return {
      raw: depthToGrayscaleRGBA({ width: raw.width, height: raw.height, data: raw.data }),
      expanded: depthToGrayscaleRGBA(expandedDepth),
      diff: depthDiffRGBA(raw.data, expandedDepth.data, raw.width, raw.height),
    };
  }, [state.depthRaw, expandedDepth]);

  expandedRef.current = expandedDepth;
  sourceRef.current = state.source;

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
        toast('success', `Imported ${source.name} · ${source.width}×${source.height} · SHA-256 recorded · generating depth automatically…`);
        // Auto depth generation starts immediately; viewport shows the flat
        // source while inference runs in the worker.
        window.setTimeout(() => runDepthRef.current(source), 0);
        return true;
      } catch (err) {
        toast('error', errorMessage(err));
        return false;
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
    async (file: File, options: { fromRecovery?: boolean } = {}): Promise<boolean> => {
      try {
        cancelActiveDepthJob();
        setProjectTransfer({ kind: 'open', progress: 0, message: `Opening ${file.name}…` });
        const parsed = await parseProjectBlob(file, (progress) => {
          if (progress.stage === 'assets' && progress.total > 0) {
            const pct = Math.min(100, Math.round((progress.completed / progress.total) * 100));
            setProjectTransfer({ kind: 'open', progress: pct, message: `Verifying project assets… ${pct}%` });
          } else if (progress.message) {
            setProjectTransfer({ kind: 'open', progress: null, message: progress.message });
          }
        });
        const m = parsed.manifest;
        const decoded = await decodeSourceImage({ bytes: m.source.bytes, name: m.source.name, mime: m.source.mime });
        if (decoded.width !== m.source.width || decoded.height !== m.source.height) {
          throw new Error(
            `Embedded source image is ${decoded.width}×${decoded.height}, which does not match project source dimensions ${m.source.width}×${m.source.height}.`,
          );
        }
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
          ? {
              width: m.depth.width,
              height: m.depth.height,
              data: m.depth.data,
              rawFloat: m.depth.rawFloat,
              confidence: m.depth.confidence,
              metadata: m.depth.metadata,
            }
          : null;
        dispatch({
          type: 'PROJECT_LOADED',
          source,
          depthRaw: depth,
          rendererMode: m.rendererMode,
          exactFront: m.exactFront,
          parallax: m.parallax,
          orbit: m.orbit,
          exportPrefs: m.exportPrefs,
          editing: m.editing,
          theme: m.theme,
          name: m.name,
          savedAt: m.savedAt,
          animation: m.animation ?? null,
        });
        if (!depth) window.setTimeout(() => runDepthRef.current(source), 0);
        if (!options.fromRecovery) {
          setRecoveryInfo(null);
          setRecoveryError(null);
          void clearRecoveryAdapter().catch((err) => {
            toast('warning', `Project opened, but the old recovery snapshot could not be cleared: ${errorMessage(err)}`);
          });
        }
        setSaveFailed(false);
        setDownloadRequested(false);
        return true;
      } catch (err) {
        toast('error', errorMessage(err));
        return false;
      } finally {
        setProjectTransfer(null);
      }
    },
    [cancelActiveDepthJob, clearRecoveryAdapter, toast],
  );

  const launchProjectHandledRef = useRef(false);
  useEffect(() => {
    if (launchProjectHandledRef.current || !hostInfo) return;
    const requested = Boolean(hostInfo.launchProjectRequested || hostInfo.launchProjectName || hostInfo.launchProjectErrorCode);
    if (!requested) return;
    launchProjectHandledRef.current = true;
    launchOnboardingSuppressedRef.current = true;
    if (!hostInfo.launchProjectName) {
      setLaunchProjectSettled(true);
      launchOnboardingSuppressedRef.current = false;
      toast('error', `Could not open associated project: ${hostInfo.launchProjectError || 'the file is unavailable.'}`);
      return;
    }
    setLaunchProjectPending(true);
    void (async () => {
      try {
        const res = await fetch('https://fabposer-native.local/__fabposer/launch-project', { cache: 'no-store' });
        if (!res.ok) throw new Error(`Desktop project association read failed (HTTP ${res.status}).`);
        const blob = await res.blob();
        const file = new File([blob], hostInfo.launchProjectName!, { type: 'application/octet-stream' });
        await loadProjectFile(file);
        // If loading failed, do not suppress onboarding persistence for later manual use.
        if (!stateRef.current.source) launchOnboardingSuppressedRef.current = false;
      } catch (err) {
        launchOnboardingSuppressedRef.current = false;
        toast('error', `Could not open associated project: ${errorMessage(err)}`);
      } finally {
        setLaunchProjectPending(false);
        setLaunchProjectSettled(true);
      }
    })();
  }, [hostInfo, loadProjectFile, toast]);

  // ---------------- depth generation ----------------

  const runDepthJob = useCallback(
    (source: SourceAsset) => {
      const s = stateRef.current;
      const client = depthClientRef.current;
      if (!client) return;
      cancelActiveDepthJob();
      const preset = s.modelPreset;
      const modelId = preset === 'balanced' ? 'da3-small-onnx' : 'da2-vits-fp16';
      const fallbackModelId = preset === 'fast' ? 'da2-vits-quant' : undefined;
      const model = getModel(modelId);
      const requestedSize = s.parallax.depthMapSize;
      const inputSize = model && model.inputSizes.includes(requestedSize) ? requestedSize : (model?.defaultInputSize ?? 1024);
      let jobId = '';
      const handle = client.start(
        {
          rgba: source.rgba,
          width: source.width,
          height: source.height,
          modelId,
          inputSize,
          fallbackModelId,
          preferWebgpu: !forceWasmRef.current,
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
          const info = res.info;
          if (info.provider === 'webgpu') setWebgpuValidated(true);
          const depth: DepthAsset = {
            width: res.width,
            height: res.height,
            data: res.data,
            rawFloat: res.rawFloat,
            confidence: res.confidence,
            metadata: {
              source: 'model',
              modelId: info.modelId,
              modelSha256: info.sha256,
              provider: info.provider,
              durationMs: info.durationMs,
              mapSize: info.inputSize,
              colorMapConverted: false,
              note: info.providerNote,
              family: info.family,
              precision: info.precision,
              artifactId: info.artifactId,
              inputSize: info.inputSize,
              inferenceWidth: info.inferenceWidth,
              inferenceHeight: info.inferenceHeight,
              outputWidth: info.outputWidth,
              outputHeight: info.outputHeight,
              tensorInput: info.inputName,
              tensorOutput: info.outputName,
              inputDims: info.inputDims,
              outputDims: info.outputDims,
              providerNote: info.providerNote,
              webgpuAttempted: info.webgpuAttempted,
              webgpuFailure: info.webgpuFailure,
              confidenceAvailable: info.confidenceAvailable,
              timings: {
                fetchMs: info.fetchMs,
                hashMs: info.hashMs,
                sessionMs: info.sessionMs,
                inferenceMs: info.inferenceMs,
                postprocessMs: info.postprocessMs,
                totalMs: info.durationMs,
              },
              bitDepth: 16,
            },
          };
          dispatch({
            type: 'DEPTH_JOB_SUCCEEDED',
            jobId: res.jobId,
            depth,
            backendLabel: `${info.modelId} · ${info.provider === 'webgpu' ? 'WebGPU' : 'WASM'} · ${(info.durationMs / 1000).toFixed(2)} s`,
          });
          toast(
            'success',
            `Depth ready · ${info.modelId} (${info.precision}) · ${info.provider === 'webgpu' ? 'WebGPU validated' : 'WASM'} · ${(info.inferenceMs / 1000).toFixed(2)} s inference`,
          );
        })
        .catch((err: unknown) => {
          if (err instanceof DepthJobCancelledError || (err instanceof DepthJobError && err.code === 'cancelled')) return;
          if (depthJobIdRef.current !== jobId) return;
          depthJobIdRef.current = null;
          const code =
            err instanceof DepthJobError && (err.code === 'model-missing' || err.code === 'model-invalid' || err.code === 'invalid-output')
              ? err.code
              : 'inference-failed';
          const message = errorMessage(err);
          dispatch({ type: 'DEPTH_JOB_FAILED', jobId, message, code });
          toast('error', message);
        });
    },
    [cancelActiveDepthJob, toast],
  );
  runDepthRef.current = runDepthJob;

  const handleGenerateDepth = useCallback(() => {
    const s = stateRef.current;
    if (!s.source) return;
    runDepthJob(s.source);
  }, [runDepthJob]);

  // Auto-retry a queued automatic depth request when a missing model is installed.
  useEffect(() => {
    if (!state.source || !state.depthAutoPending || state.depthStatus !== 'error' || state.depthErrorCode !== 'model-missing') return;
    const needed = state.modelPreset === 'balanced' ? 'da3-small-onnx' : 'da2-vits-fp16';
    const altNeeded = state.modelPreset === 'fast' ? 'da2-vits-quant' : '';
    const nowAvailable = Boolean(installedModels[needed] || (altNeeded && installedModels[altNeeded]));
    const prevAvailable = Boolean(prevInstalledRef.current[needed] || (altNeeded && prevInstalledRef.current[altNeeded]));
    const key = `${state.source.sha256}:${state.modelPreset}:${nowAvailable}`;
    if (nowAvailable && !prevAvailable && autoRetryKeyRef.current !== key) {
      autoRetryKeyRef.current = key;
      runDepthRef.current(state.source);
    }
  }, [installedModels, state.source, state.depthAutoPending, state.depthStatus, state.depthErrorCode, state.modelPreset]);

  const handleCancelDepth = useCallback(() => {
    const jobId = depthJobIdRef.current ?? stateRef.current.depthJobId;
    depthJobIdRef.current = null;
    depthClientRef.current?.cancelActive();
    if (jobId) dispatch({ type: 'DEPTH_JOB_CANCELLED', jobId });
  }, []);

  // ---------------- project & export ----------------

  const buildProjectSnapshot = useCallback(async (s: EditorState, onProgress?: Parameters<typeof buildBinaryProject>[1]) => {
    if (!s.source) throw new Error('No project source is loaded.');
    const built = await buildBinaryProject(
      {
        name: s.name,
        source: s.source,
        depthRaw: s.depthRaw,
        rendererMode: s.rendererMode,
        exactFront: s.exactFront,
        parallax: s.parallax,
        orbit: s.orbit,
        exportPrefs: s.exportPrefs,
        maskEdited: s.maskEdited,
        workingDepth: s.workingDepth,
        scene: s.scene,
        editorMode: s.editorMode,
        selectedLayerId: s.selectedLayerId,
        selectedNodeIds: s.selectedNodeIds,
        animation: s.animation,
        theme: s.theme,
      },
      onProgress,
    );
    const projectName = s.name === 'Untitled project' ? s.source.name : s.name;
    return {
      blob: new Blob(built.parts as BlobPart[], { type: 'application/octet-stream' }),
      assets: built.assets.length,
      projectName,
      suggested: `${basenameNoExt(projectName)}.fabposer`,
    };
  }, []);

  const handleSaveProject = useCallback(async (): Promise<boolean> => {
    if (manualSaveActiveRef.current) return false;
    manualSaveActiveRef.current = true;
    setSaveFailed(false);
    setDownloadRequested(false);
    try {
      const pendingAutosave = autosavePromiseRef.current;
      if (pendingAutosave) await pendingAutosave.catch(() => undefined);
      const s = stateRef.current;
      if (!s.source) return false;
      const controller = new AbortController();
      projectSaveAbortRef.current = controller;
      try {
        setProjectTransfer({ kind: 'save', progress: 0, message: 'Preparing binary project container…' });
        const built = await buildProjectSnapshot(s, (progress) => {
          if (progress.stage === 'assets' && progress.total > 0) {
            const pct = Math.min(100, Math.round((progress.completed / progress.total) * 100));
            setProjectTransfer({ kind: 'save', progress: pct, message: `Hashing project assets… ${pct}%` });
          } else if (progress.message) {
            setProjectTransfer({ kind: 'save', progress: null, message: progress.message });
          }
        });
        setProjectTransfer({ kind: 'save', progress: 0, message: 'Writing project container…' });
        const saved = await saveLocalBlob(built.suggested, built.blob, 'application/octet-stream', {
          signal: controller.signal,
          onProgress: (sent, total) => {
            const pct = total > 0 ? Math.min(100, Math.round((sent / total) * 100)) : 0;
            setProjectTransfer({ kind: 'save', progress: pct, message: `Writing project container… ${pct}%` });
          },
        });
        if (!saved) {
          toast(
            'info',
            'Project save cancelled before the desktop host reported a commit; verify the destination file if the final chunk was interrupted.',
          );
          return false;
        }
        if (!isNativeHost()) {
          setDownloadRequested(true);
          toast(
            'info',
            `Download requested as ${saved}. Confirm it in your browser; FabPoser keeps this project marked unsaved because browser downloads cannot be confirmed.`,
          );
          return false;
        }
        if (!projectContentUnchanged(s, stateRef.current)) {
          toast(
            'warning',
            `Saved an atomic snapshot to ${saved}, but newer edits were made during the save and remain unsaved. Save again to include them.`,
          );
          return false;
        }
        const savedAt = new Date().toISOString();
        const name = saved.replace(/^.*[\\/]/, '').replace(/\.(fabposer|fposer)$/i, '') || s.name;
        const markSavedAction = { type: 'MARK_SAVED' as const, savedAt, name: s.name === 'Untitled project' ? name : s.name };
        // Make the saved snapshot visible to the autosave timer before the
        // manual-save lock is released, closing the render-commit race where a
        // stale dirty stateRef could write a new recovery snapshot after clear.
        stateRef.current = editorReducer(stateRef.current, markSavedAction);
        dispatch(markSavedAction);
        setSaveFailed(false);
        setDownloadRequested(false);
        setRecoveryInfo(null);
        setRecoveryError(null);
        try {
          await clearRecoveryAdapter();
        } catch (err) {
          toast('warning', `Project saved, but the old recovery snapshot could not be cleared: ${errorMessage(err)}`);
        }
        toast('success', `Project saved atomically — ${saved} (${built.assets} content-addressed assets)`);
        return true;
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') {
          toast('info', 'Project save cancelled (or interrupted during final commit); verify the destination file.');
          return false;
        }
        setSaveFailed(true);
        toast('error', `Could not save project: ${errorMessage(err)}`);
        return false;
      } finally {
        if (projectSaveAbortRef.current === controller) projectSaveAbortRef.current = null;
        setProjectTransfer(null);
      }
    } finally {
      manualSaveActiveRef.current = false;
    }
  }, [buildProjectSnapshot, clearRecoveryAdapter, toast]);

  // Bounded autosave updates the fixed recovery slot while dirty; it never
  // marks the project saved or replaces the user's destination file.
  useEffect(() => {
    const timer = window.setInterval(() => {
      // Never autosave before the startup recovery check completes: a snapshot
      // written by this session must not trigger a recovery prompt mid-edit.
      if (!recoveryCheckedRef.current) return;
      const snapshot = stateRef.current;
      if (!snapshot.source || !snapshot.dirty) return;
      if (manualSaveActiveRef.current || autosaveInFlightRef.current) return;
      if (projectTransferRef.current?.kind === 'open') return;
      autosaveInFlightRef.current = true;
      setAutosavingProject(true);
      const run = (async () => {
        try {
          const built = await buildProjectSnapshot(snapshot);
          if (manualSaveActiveRef.current) return;
          const current = stateRef.current;
          if (!current.source || !current.dirty || !projectContentUnchanged(snapshot, current)) return;
          await saveRecoveryBlob(built.blob, built.projectName);
          const info = await readRecoveryInfo();
          setRecoveryInfo(info);
          setRecoveryError(null);
          lastAutosaveErrorRef.current = '';
        } catch (err) {
          const message = errorMessage(err);
          if (lastAutosaveErrorRef.current !== message) {
            lastAutosaveErrorRef.current = message;
            toast('error', `Automatic recovery snapshot failed: ${message}`);
          }
        } finally {
          autosaveInFlightRef.current = false;
          setAutosavingProject(false);
        }
      })();
      const tracked = run.finally(() => {
        if (autosavePromiseRef.current === tracked) autosavePromiseRef.current = null;
      });
      autosavePromiseRef.current = tracked;
    }, 15000);
    return () => window.clearInterval(timer);
  }, [buildProjectSnapshot, readRecoveryInfo, saveRecoveryBlob, toast]);

  const recoverFromSnapshot = useCallback(async () => {
    setRecoveryBusy(true);
    setRecoveryError(null);
    try {
      const blob = await loadRecoveryBlobAdapter();
      const projectName = recoveryInfo?.projectName?.trim() || 'recovered-autosave';
      const file = new File([blob], `${basenameNoExt(projectName)}.fabposer`, { type: 'application/octet-stream' });
      const loaded = await loadProjectFile(file, { fromRecovery: true });
      if (!loaded) throw new Error('The recovery snapshot failed project validation and was not loaded.');
      dispatch({ type: 'MARK_DIRTY' });
      setRecoveryInfo(null);
      setRecoveryPromptOpen(false);
      setSaveFailed(false);
      setDownloadRequested(false);
      toast('warning', 'Recovered unsaved work from the autosave snapshot. It remains unsaved until you save it to a destination.');
    } catch (err) {
      setRecoveryError(errorMessage(err));
    } finally {
      setRecoveryBusy(false);
    }
  }, [loadProjectFile, loadRecoveryBlobAdapter, recoveryInfo?.projectName, toast]);

  const discardRecoverySnapshot = useCallback(async () => {
    setRecoveryBusy(true);
    setRecoveryError(null);
    try {
      await clearRecoveryAdapter();
      setRecoveryInfo(null);
      setRecoveryPromptOpen(false);
      toast('info', 'Recovery snapshot discarded.');
    } catch (err) {
      setRecoveryError(errorMessage(err));
    } finally {
      setRecoveryBusy(false);
    }
  }, [clearRecoveryAdapter, toast]);

  const guardProjectReplacement = useCallback(
    (
      kind: 'new' | 'open-project' | 'open-image',
      title: string,
      message: string,
      action: () => void | boolean | Promise<void | boolean>,
    ) => {
      const current = stateRef.current;
      if (shouldGuardUnsaved({ hasSource: Boolean(current.source), dirty: current.dirty })) {
        setUnsavedError(null);
        setUnsavedPrompt({ kind, title, message, action });
        return;
      }
      void action();
    },
    [],
  );

  const doNewProject = useCallback(() => {
    cancelActiveDepthJob();
    engineRef.current?.resetPointer();
    const newProjectState = editorReducer(stateRef.current, { type: 'NEW_PROJECT' });
    stateRef.current = newProjectState;
    dispatch({ type: 'NEW_PROJECT' });
    setSaveFailed(false);
    setDownloadRequested(false);
    setRecoveryInfo(null);
    setRecoveryError(null);
    void clearRecoveryAdapter().catch((err) => {
      toast('warning', `Blank project started, but the old recovery snapshot could not be cleared: ${errorMessage(err)}`);
    });
    toast('info', 'Blank project started. Source art never leaves this device.');
  }, [cancelActiveDepthJob, clearRecoveryAdapter, toast]);

  const handleNewProject = useCallback(() => {
    guardProjectReplacement(
      'new',
      'Start a new project?',
      'This project has unsaved changes. Save them first, discard them and start a new project, or cancel to keep editing.',
      doNewProject,
    );
  }, [doNewProject, guardProjectReplacement]);

  const handleUnsavedSave = useCallback(async () => {
    const prompt = unsavedPrompt;
    if (!prompt) return;
    setUnsavedSaving(true);
    setUnsavedError(null);
    try {
      const saved = await handleSaveProject();
      if (saved) {
        setUnsavedPrompt(null);
        await prompt.action?.();
      } else {
        setUnsavedError(
          isNativeHost()
            ? 'The project was not saved. Choose Discard changes to continue, or Cancel to keep editing.'
            : 'Browser download was only requested, not confirmed. Choose Discard changes to continue, or Cancel to keep editing.',
        );
      }
    } catch (err) {
      setUnsavedError(errorMessage(err));
    } finally {
      setUnsavedSaving(false);
    }
  }, [handleSaveProject, unsavedPrompt]);

  const handleUnsavedDiscard = useCallback(async () => {
    const prompt = unsavedPrompt;
    if (!prompt) return;
    setUnsavedSaving(true);
    setUnsavedError(null);
    try {
      if (prompt.kind === 'close') {
        // The async close decision must not fire until the recovery slot is
        // actually cleared; a clear failure keeps the dialog open and actionable.
        await clearRecoveryAdapter();
        setRecoveryInfo(null);
        setRecoveryError(null);
        setSaveFailed(false);
        setDownloadRequested(false);
        setUnsavedPrompt(null);
        await prompt.action?.();
        return;
      }
      // Run the replacement/import first. If it fails or is invalid, keep the
      // unsaved project and its recovery snapshot intact.
      const outcome = await prompt.action?.();
      if (outcome === false) {
        setUnsavedError('The selected project/image could not be loaded; your unsaved work and recovery snapshot were kept.');
        return;
      }
      let clearWarning = '';
      try {
        await clearRecoveryAdapter();
      } catch (err) {
        clearWarning = `New work started, but the old recovery snapshot could not be cleared: ${errorMessage(err)}`;
      }
      setRecoveryInfo(null);
      setRecoveryError(null);
      setSaveFailed(false);
      setDownloadRequested(false);
      setUnsavedPrompt(null);
      if (clearWarning) toast('warning', clearWarning);
    } catch (err) {
      setUnsavedError(errorMessage(err));
    } finally {
      setUnsavedSaving(false);
    }
  }, [clearRecoveryAdapter, toast, unsavedPrompt]);

  const handleUnsavedCancel = useCallback(() => {
    const prompt = unsavedPrompt;
    setUnsavedPrompt(null);
    setUnsavedError(null);
    if (prompt?.kind === 'close') {
      void sendCloseDecision(false).catch(() => undefined);
    }
  }, [unsavedPrompt]);

  const handleExport = useCallback(
    async (options: ExportRequest) => {
      const s = stateRef.current;
      if (!s.source) return;
      dispatch({ type: 'UI_SET_EXPORT_BUSY', value: true });
      try {
        const engine = engineRef.current;
        const base = basenameNoExt(s.source.name);
        const lockedSnap = s.viewLocked && s.lockedView ? s.lockedView : null;
        const snapshot = lockedSnap ?? engine?.captureViewSnapshot() ?? null;
        let bytes: Uint8Array;
        let suggested: string;
        let mime: string;
        let label: string;

        if (options.format === 'ora') {
          const result = buildOpenRaster({
            scene: s.scene,
            sourceRgba: s.source.rgba,
            width: s.source.width,
            height: s.source.height,
            rawDepth: s.depthRaw?.data ?? null,
            workingDepth: s.workingDepth,
            revisionKey: `ora${s.editRevision}`,
            documentName: s.name === 'Untitled project' ? s.source.name : s.name,
          });
          const savedOra = await saveLocalFile(`${base}_layers.ora`, result.bytes, 'image/openraster');
          if (!savedOra) return;
          dispatch({ type: 'UI_SET_EXPORT_OPEN', open: false });
          toast(
            'success',
            `Exported OpenRaster · ${result.layerNamesTopToBottom.length} layer${result.layerNamesTopToBottom.length === 1 ? '' : 's'} (top→bottom: ${result.layerNamesTopToBottom.join(', ')}) · merged composite exact`,
          );
          return;
        }
        if (options.format === 'depth-png') {
          if (!s.depthRaw) throw new Error('No depth map is loaded.');
          const payload = buildDepthExport({
            source: s.source,
            depthRaw: s.depthRaw,
            expanded: expandedRef.current,
            depthSource: options.depthSource,
            snapshot,
          });
          const savedPng = await saveLocalFile(payload.filename, payload.bytes, 'image/png');
          if (!savedPng) return;
          const sidecarName = payload.filename.replace(/\.png$/, '.json');
          await saveLocalFile(sidecarName, new TextEncoder().encode(JSON.stringify(payload.sidecar, null, 2)), 'application/json');
          dispatch({ type: 'UI_SET_EXPORT_OPEN', open: false });
          toast('success', `Exported depth ${options.depthSource} · ${payload.bitDepth}-bit PNG + JSON sidecar · ${payload.note}`);
          return;
        }
        if (options.format === 'glb') {
          if (!s.depthRaw) throw new Error('No depth map is loaded.');
          bytes = buildGlb2_5D(
            s.source,
            expandedRef.current ?? { width: s.depthRaw.width, height: s.depthRaw.height, data: s.depthRaw.data },
            192,
          );
          suggested = `${base}_scene.glb`;
          const savedGlb = await saveLocalFile(suggested, bytes, 'model/gltf-binary');
          if (!savedGlb) return;
          dispatch({ type: 'UI_SET_EXPORT_OPEN', open: false });
          toast('success', `Exported 2.5D GLB scene · ${(bytes.length / 1024).toFixed(1)} KB · surface mesh + embedded source texture`);
          return;
        }

        const format = options.format;
        if (!engine) throw new Error('Viewport renderer is not ready.');
        const background =
          format === 'jpeg' && options.background.type === 'transparent'
            ? ({ type: 'solid', color: options.color || '#ffffff' } as const)
            : options.background;
        let exportStereoMode: StereoDisplayMode = 'full';
        if (options.scope === 'front') {
          const nativeDims = options.width === s.source.width && options.height === s.source.height;
          if (format === 'png' && nativeDims) {
            const baseRgba = sceneCompositeRef.current?.rgba ?? s.source.rgba;
            const rgba =
              background.type === 'solid' ? compositeSolid(baseRgba, s.source.width, s.source.height, background.color) : baseRgba;
            bytes = encodePng(rgba, s.source.width, s.source.height);
            label = background.type === 'solid' ? 'front / zero angle (flattened over solid)' : 'front / zero angle (pixel-exact RGBA)';
          } else {
            const baseSnap = lockedSnap ?? snapshot;
            if (!baseSnap) throw new Error('No source image loaded.');
            const frontSnap = { ...baseSnap, exactFront: true } as typeof baseSnap;
            const blob = await engine.exportSnapshot(frontSnap, {
              width: options.width,
              height: options.height,
              format,
              quality: options.quality,
              background,
            });
            bytes = new Uint8Array(await blob.arrayBuffer());
            label = `front / zero angle · ${format.toUpperCase()} · ${options.width}×${options.height}`;
          }
        } else {
          if (!snapshot) throw new Error('No source image loaded.');
          // Locked exports use the frozen snapshot exactly; for an unlocked
          // Tiefling view apply the dialog's chosen stereo presentation mode.
          const exportSnap =
            !lockedSnap && snapshot.mode === 'tiefling' && options.stereoMode
              ? { ...snapshot, parallax: { ...snapshot.parallax, stereoMode: options.stereoMode } }
              : snapshot;
          exportStereoMode =
            exportSnap.mode === 'tiefling' && !exportSnap.exactFront && s.depthRaw !== null
              ? (exportSnap.parallax.stereoMode ?? 'full')
              : 'full';
          const effective = stereoOutputDimensions(exportStereoMode, options.width, options.height);
          const blob = await engine.exportSnapshot(exportSnap, {
            width: options.width,
            height: options.height,
            format,
            quality: options.quality,
            background,
          });
          bytes = new Uint8Array(await blob.arrayBuffer());
          label = `${effective.combinedWidth}×${effective.combinedHeight}${exportStereoMode !== 'full' ? ` (${exportStereoMode.toUpperCase()}, per eye ${effective.perEyeWidth}×${effective.perEyeHeight})` : ''} · ${background.type === 'transparent' ? 'transparent' : 'solid'} · ${exportSnap.mode === 'orbit' ? 'orbit camera' : 'parallax'}${lockedSnap ? ' · locked snapshot' : ''}`;
        }
        const ext = format === 'jpeg' ? 'jpg' : format === 'webp' ? 'webp' : 'png';
        mime = format === 'jpeg' ? 'image/jpeg' : format === 'webp' ? 'image/webp' : 'image/png';
        const baseSuffix = options.scope === 'front' ? 'front_exact' : s.rendererMode === 'orbit' ? 'orbit_view' : 'parallax_view';
        const suffix = exportStereoMode !== 'full' ? `${baseSuffix}_${exportStereoMode}` : baseSuffix;
        suggested = `${base}_${suffix}.${ext}`;
        const saved = await saveLocalFile(suggested, bytes, mime);
        if (!saved) return;
        dispatch({ type: 'UI_SET_EXPORT_OPEN', open: false });
        toast(
          'success',
          `Exported ${format.toUpperCase()} · ${label} · ${(bytes.length / 1024).toFixed(1)} KB${isNativeHost() ? ` → ${saved}` : ''}`,
        );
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
      if (modelLibraryOpen) return;
      const files = Array.from(e.dataTransfer?.files ?? []);
      if (files.length === 0) return;
      const project = files.find((f) => /\.(fposer|fabposer|json)$/i.test(f.name) || f.type === 'application/json');
      if (project) {
        guardProjectReplacement(
          'open-project',
          'Open this project instead?',
          'This project has unsaved changes. Save them first, discard them and open the selected project, or cancel to keep editing.',
          () => loadProjectFile(project),
        );
        return;
      }
      const images = files.filter((f) => f.type.startsWith('image/') || /\.(png|jpe?g|webp)$/i.test(f.name));
      if (images.length === 0) {
        toast('warning', 'Unsupported drop. Drop a PNG, JPG, WebP, or a .fposer project (legacy .fabposer still opens).');
        return;
      }
      guardProjectReplacement(
        'open-image',
        'Replace the current source image?',
        'This project has unsaved changes. Save them first, discard them and import the dropped image, or cancel to keep editing.',
        async () => {
          const imported = await loadImageFile(images[0]);
          if (!imported) return false;
          if (images[1]) await loadDepthFile(images[1]);
          return true;
        },
      );
    },
    [guardProjectReplacement, loadDepthFile, loadImageFile, loadProjectFile, modelLibraryOpen, toast],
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

  const handleToggleLock = useCallback(() => {
    const s = stateRef.current;
    if (s.viewLocked) {
      dispatch({ type: 'SET_VIEW_LOCK', locked: false, snapshot: null });
      return;
    }
    const engine = engineRef.current;
    const snapshot = engine?.captureViewSnapshot();
    if (!snapshot) {
      toast('warning', 'Import an image first to lock a view.');
      return;
    }
    dispatch({ type: 'SET_VIEW_LOCK', locked: true, snapshot });
  }, [toast]);

  const openImagePicker = useCallback(() => imageInputRef.current?.click(), []);
  const openDepthPicker = useCallback(() => depthInputRef.current?.click(), []);
  const openProjectPicker = useCallback(() => projectInputRef.current?.click(), []);
  const openExport = useCallback(() => {
    if (stateRef.current.source) dispatch({ type: 'UI_SET_EXPORT_OPEN', open: true });
  }, []);

  // ---------------- keyboard shortcuts ----------------

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (modelLibraryOpen) return;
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
        else if (s.ui.settingsOpen) dispatch({ type: 'UI_SET_SETTINGS_OPEN', open: false });
        else if (s.ui.exportOpen) dispatch({ type: 'UI_SET_EXPORT_OPEN', open: false });
        else if (s.ui.cleanPreview) dispatch({ type: 'UI_SET_CLEAN_PREVIEW', value: false });
        else if (s.exactFront) dispatch({ type: 'SET_EXACT_FRONT', value: false });
        return;
      }
      if (!s.source) return;
      if (!ctrl && e.key >= '1' && e.key <= '6') {
        const modes = ['camera', 'mask', 'depth', 'layers', 'reconstruct', 'layer'] as const;
        dispatch({ type: 'SET_EDITOR_MODE', mode: modes[Number(e.key) - 1] });
        return;
      }
      if (!ctrl && (e.key === '[' || e.key === ']')) {
        const delta = e.key === ']' ? 4 : -4;
        if (s.editorMode === 'mask')
          dispatch({ type: 'SET_MASK_TOOL', patch: { size: Math.max(1, Math.min(160, s.maskTool.size + delta)) } });
        if (s.editorMode === 'depth')
          dispatch({ type: 'SET_DEPTH_TOOL', patch: { size: Math.max(1, Math.min(160, s.depthTool.size + delta)) } });
        return;
      }
      if (!ctrl && e.key.toLowerCase() === 'b' && s.editorMode === 'mask') {
        dispatch({ type: 'SET_MASK_TOOL', patch: { mode: s.maskTool.mode === 'paint' ? 'erase' : 'paint' } });
        return;
      }
      if (e.key.toLowerCase() === 'l' && !ctrl) {
        e.preventDefault();
        handleToggleLock();
        return;
      }
      if (s.viewLocked) return;
      if (e.key === '0') {
        if (s.rendererMode === 'orbit' && !s.exactFront) handlePreset('front');
        dispatch({ type: 'SET_EXACT_FRONT', value: true });
        return;
      }
      if (e.key.toLowerCase() === 'f') {
        if (s.editorMode !== 'camera') {
          dispatch({ type: 'SET_EDIT_VIEW', view: { zoom: 1, panX: 0, panY: 0 } });
          toast('info', 'Canvas framed at 100%.');
        } else if (s.rendererMode === 'orbit') {
          updateOrbit({ zoom: 1, panX: 0, panY: 0, targetX: 0, targetY: 0, targetZ: 0 }, 'orbit-frame');
          toast('info', 'Camera framed on the subject.');
        } else {
          engineRef.current?.resetPointer();
          dispatch({ type: 'UPDATE_PARALLAX', patch: { viewZoom: 1 }, tag: 'parallax-frame' });
          toast('info', 'Parallax centered and zoom reset to 100%.');
        }
        return;
      }
      if (e.key === '?') {
        dispatch({ type: 'UI_SET_HELP_OPEN', open: true });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [handlePreset, handleSaveProject, handleToggleLock, openImagePicker, toast, updateOrbit, modelLibraryOpen]);

  const hasSource = state.source !== null;
  const projectSaveStatus = deriveProjectSaveStatus({
    hasSource,
    dirty: state.dirty,
    saving: projectTransfer?.kind === 'save',
    autosaving: autosavingProject,
    lastSaveFailed: saveFailed,
    downloadRequested,
    recoveryAvailable: Boolean(recoveryInfo?.exists),
    savedAt: state.savedAt,
  });

  return (
    <div
      ref={appRootRef}
      className={`app${state.ui.cleanPreview ? ' clean-preview' : ''} backdrop-motion-${backdrop.motion ? 'on' : 'off'}`}
      data-testid="app"
      data-theme={state.theme}
      onDragOver={(e) => {
        e.preventDefault();
        if (!dragOver) setDragOver(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragOver(false);
      }}
      onDrop={onDrop}
    >
      <div className="app-backdrop" aria-hidden="true" data-testid="app-backdrop">
        <div className="app-backdrop-image" />
        <div className="app-backdrop-veil" />
      </div>
      {projectTransfer && (
        <div className="project-transfer-banner" data-testid="project-transfer" role="status">
          <span>{projectTransfer.message}</span>
          {projectTransfer.progress !== null && (
            <span className="project-transfer-progress" aria-label="Project transfer progress">
              {projectTransfer.progress}%
            </span>
          )}
          {projectTransfer.kind === 'save' && (
            <button
              type="button"
              className="btn btn-secondary btn-xs"
              data-testid="project-transfer-cancel"
              onClick={() => projectSaveAbortRef.current?.abort()}
            >
              Cancel
            </button>
          )}
        </div>
      )}
      {!state.ui.cleanPreview && (
        <TitleBar
          state={state}
          dispatch={dispatch}
          onOpenImage={openImagePicker}
          onOpenProject={openProjectPicker}
          onSaveProject={() => void handleSaveProject()}
          onOpenExport={openExport}
          onNewProject={handleNewProject}
          onToggleTheme={() => dispatch({ type: 'SET_THEME', theme: state.theme === 'light' ? 'dark' : 'light' })}
          onOpenSettings={() => {
            setSettingsTab('themes');
            dispatch({ type: 'UI_SET_SETTINGS_OPEN', open: true });
          }}
          onOpenModelLibrary={() => openModelLibrary('overview')}
          statusLabel={projectSaveStatus.label}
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
            installedModels={installedModels}
            capabilityReport={capabilityReport}
            activeDownload={downloadSnapshot.active}
            onOpenModelLibrary={() => openModelLibrary('overview')}
            onModelPresetChange={(preset) => {
              dispatch({ type: 'SET_MODEL_PRESET', preset });
              const modelName = preset === 'balanced' ? 'Depth Anything 3 Small' : 'Depth Anything V2 Small';
              toast('info', `Depth model preset: ${modelName}. Existing depth is kept until you generate again.`);
            }}
            onRemoveDepth={() => {
              cancelActiveDepthJob();
              dispatch({ type: 'DEPTH_REMOVED' });
            }}
          />
        )}

        <div className="editor-stage" data-mode={state.editorMode}>
          {!state.ui.cleanPreview && (
            <div className="mode-bar" data-testid="mode-bar">
              <div className="mode-tabs" role="tablist" aria-label="Editor mode">
                {(
                  [
                    { mode: 'camera', label: 'Camera / Viewport', testId: 'mode-camera', key: '1' },
                    { mode: 'mask', label: 'Mask', testId: 'mode-mask', key: '2' },
                    { mode: 'depth', label: 'Depth', testId: 'mode-depth', key: '3' },
                    { mode: 'layers', label: 'Layers', testId: 'mode-layers', key: '4' },
                    { mode: 'reconstruct', label: 'Anime Reconstruction', testId: 'mode-reconstruct', key: '5' },
                    { mode: 'layer', label: 'Layer Edit', testId: 'mode-layer', key: '6' },
                  ] as const
                ).map((m) => (
                  <button
                    key={m.mode}
                    type="button"
                    role="tab"
                    aria-selected={state.editorMode === m.mode}
                    className={`mode-tab${state.editorMode === m.mode ? ' is-active' : ''}`}
                    data-testid={m.testId}
                    disabled={!hasSource && m.mode !== 'camera'}
                    title={`${m.label} (key ${m.key})`}
                    onClick={() => dispatch({ type: 'SET_EDITOR_MODE', mode: m.mode })}
                  >
                    <span className="mode-key">{m.key}</span>
                    {m.label}
                  </button>
                ))}
              </div>
              <div className="mode-bar-right">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  data-testid="mode-undo-btn"
                  disabled={state.history.past.length === 0}
                  onClick={() => dispatch({ type: 'UNDO' })}
                  title="Undo (Ctrl+Z)"
                >
                  Undo
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  data-testid="mode-redo-btn"
                  disabled={state.history.future.length === 0}
                  onClick={() => dispatch({ type: 'REDO' })}
                  title="Redo (Ctrl+Shift+Z / Ctrl+Y)"
                >
                  Redo
                </button>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  data-testid="mode-export-btn"
                  onClick={openExport}
                  disabled={!hasSource}
                >
                  Export…
                </button>
              </div>
            </div>
          )}

          <div className={`stage-pane${state.editorMode === 'camera' ? '' : ' is-hidden'}`}>
            <Viewport
              state={renderState}
              dispatch={dispatch}
              expandedDepth={expandedDepth}
              sourceUrl={sourceUrl}
              fps={fps}
              contextLost={contextLost}
              onContextLostChange={setContextLost}
              onFps={setFps}
              onOpenImage={openImagePicker}
              onImportDepth={openDepthPicker}
              onToggleLock={handleToggleLock}
              setEngine={(engine) => {
                engineRef.current = engine;
              }}
            />
          </div>
          {state.editorMode !== 'camera' && hasSource && (
            <EditorCanvas state={state} dispatch={dispatch} onCursor={setCursorInfo} onToast={toast} />
          )}
        </div>

        {!state.ui.cleanPreview &&
          (state.editorMode === 'mask' ? (
            <MaskPanel state={state} dispatch={dispatch} onToast={toast} />
          ) : state.editorMode === 'depth' ? (
            <DepthPanel state={state} dispatch={dispatch} onToast={toast} />
          ) : state.editorMode === 'layers' ? (
            <LayersPanel state={state} dispatch={dispatch} onToast={toast} />
          ) : state.editorMode === 'reconstruct' ? (
            <ReconstructionPanel state={state} dispatch={dispatch} onToast={toast} onWorkerCapabilityChange={setWorkerCapability} />
          ) : state.editorMode === 'layer' ? (
            <LayerEditPanel state={state} dispatch={dispatch} onToast={toast} />
          ) : (
            <Inspector
              state={state}
              dispatch={dispatch}
              onReset={handleResetSettings}
              onPreset={handlePreset}
              onGenerateDepth={handleGenerateDepth}
              onImportDepth={openDepthPicker}
              onOpenExport={openExport}
              onToggleLock={handleToggleLock}
            />
          ))}
      </div>

      {!state.ui.cleanPreview && <StatusBar state={state} fps={fps} cursor={cursorInfo} statusLabel={projectSaveStatus.label} />}

      <input
        ref={imageInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="hidden-input"
        data-testid="image-file-input"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (!f) return;
          guardProjectReplacement(
            'open-image',
            'Replace the current source image?',
            'This project has unsaved changes. Save them first, discard them and import the selected image, or cancel to keep editing.',
            () => loadImageFile(f),
          );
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
        accept=".fposer,.fabposer,.json,application/json"
        className="hidden-input"
        data-testid="project-file-input"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (!f) return;
          guardProjectReplacement(
            'open-project',
            'Open this project instead?',
            'This project has unsaved changes. Save them first, discard them and open the selected project, or cancel to keep editing.',
            () => loadProjectFile(f),
          );
        }}
      />

      {dragOver && (
        <div className="drop-overlay" data-testid="drop-overlay">
          <div className="drop-overlay-card">
            <strong>Drop to import</strong>
            <span>PNG / JPG / WebP as source · a second image becomes the depth map · .fposer project reopens</span>
          </div>
        </div>
      )}

      {state.ui.exportOpen && (
        <ExportDialog
          state={state}
          onClose={() => dispatch({ type: 'UI_SET_EXPORT_OPEN', open: false })}
          onPrefsChange={(patch) => dispatch({ type: 'UPDATE_EXPORT_PREFS', patch })}
          onExport={(opts) => void handleExport(opts)}
          onStereoModeChange={(mode) => dispatch({ type: 'UPDATE_PARALLAX', patch: { stereoMode: mode }, tag: 'stereo-mode' })}
        />
      )}
      {state.ui.helpOpen && (
        <HelpDialog
          onClose={() => dispatch({ type: 'UI_SET_HELP_OPEN', open: false })}
          onOpenAbout={() => {
            setSettingsTab('about');
            dispatch({ type: 'UI_SET_HELP_OPEN', open: false });
            dispatch({ type: 'UI_SET_SETTINGS_OPEN', open: true });
          }}
        />
      )}
      {state.ui.settingsOpen && (
        <SettingsDialog
          state={state}
          dispatch={dispatch}
          backdrop={backdrop}
          onBackdropChange={updateBackdrop}
          onClose={() => dispatch({ type: 'UI_SET_SETTINGS_OPEN', open: false })}
          initialTab={settingsTab}
        />
      )}

      {setupReady &&
        firstRunPending &&
        !state.source &&
        !recoveryPromptOpen &&
        !(
          hostInfo &&
          (hostInfo.launchProjectRequested || hostInfo.launchProjectName || hostInfo.launchProjectErrorCode) &&
          (!launchProjectSettled || launchProjectPending)
        ) && (
          <FirstRunDialog
            hostInfo={hostInfo}
            capability={capabilityReport}
            installedModels={installedModels}
            integratedModelIds={INTEGRATED_MODELS.map((m) => m.id)}
            onContinueManual={() => dismissFirstRun(false)}
            onContinueToModels={() => dismissFirstRun(true)}
          />
        )}

      {recoveryInfo && recoveryPromptOpen && (
        <RecoveryDialog
          info={recoveryInfo}
          busy={recoveryBusy}
          error={recoveryError}
          onRecover={() => void recoverFromSnapshot()}
          onDiscard={() => void discardRecoverySnapshot()}
        />
      )}

      {unsavedPrompt && (
        <UnsavedChangesDialog
          title={unsavedPrompt.title}
          message={unsavedPrompt.message}
          saving={unsavedSaving}
          error={unsavedError}
          onSave={() => void handleUnsavedSave()}
          onDiscard={() => void handleUnsavedDiscard()}
          onCancel={handleUnsavedCancel}
        />
      )}

      {modelLibraryOpen && (
        <ModelLibrary
          onClose={() => setModelLibraryOpen(false)}
          installedModels={installedModels}
          installedRecords={installedManifest}
          libraryInfo={modelLibraryInfo}
          libraryInfoLoading={modelLibraryInfoLoading}
          libraryInfoError={modelLibraryInfoError}
          hostInfo={hostInfo}
          capability={capabilityReport}
          downloads={downloadSnapshot}
          initialSection={modelLibrarySection}
          onRefresh={() => void refreshAllModels()}
          onInstall={handleInstallModel}
          onCancelDownload={() => downloadManager.cancel()}
          onDeleteModel={handleDeleteModel}
          onVerifyModel={handleVerifyModel}
          onOpenModelFolder={handleOpenModelFolder}
        />
      )}

      {!modelLibraryOpen && downloadSnapshot.active && (
        <div className="background-download-indicator" data-testid="background-download-indicator" role="status">
          <strong>{downloadSnapshot.active.modelName}</strong>
          <span>
            {downloadSnapshot.active.phase === 'downloading'
              ? `${formatModelBytes(downloadSnapshot.active.loaded)} / ${formatModelBytes(downloadSnapshot.active.total)}`
              : 'verifying and finalizing installation'}
          </span>
          {downloadSnapshot.active.phase === 'downloading' && (
            <div className="library-progress" aria-hidden="true">
              <div
                className="library-progress-fill"
                style={{
                  width: `${Math.min(100, Math.round((downloadSnapshot.active.loaded / Math.max(1, downloadSnapshot.active.total)) * 100))}%`,
                }}
              />
            </div>
          )}
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            data-testid="background-download-open"
            onClick={() => openModelLibrary('available')}
          >
            Open Model Library
          </button>
          {downloadSnapshot.active.phase === 'downloading' && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              data-testid="background-download-cancel"
              onClick={() => downloadManager.cancel()}
            >
              Cancel download
            </button>
          )}
        </div>
      )}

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
