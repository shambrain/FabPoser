import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { decodeDepthImage, decodeSourceImage } from '../lib/image';
import { depthFromRGBA } from '../lib/depth';
import { createDefaultScene, type LayerScene } from '../state/editing';
import { buildBinaryProject, parseProjectBlob } from '../state/projectBinary';
import {
  DEFAULT_EXPORT_PREFS,
  DEFAULT_PARALLAX,
  type DepthAsset,
  type ExportPrefs,
  type ParallaxSettings,
  type RendererMode,
  type SourceAsset,
  type ThemeMode,
} from '../state/project';
import { DEFAULT_ORBIT, type OrbitSettings } from '../renderer/orbitCamera';
import { DEFAULT_THEME } from '../theme/themes';
import { AnimationStage, type AnimationStageMode, type RigEditMode } from './AnimationStage';
import { RigEditorPanel, type RigApplyMeta, type RigApplyResult } from './RigEditorPanel';
import { MotionMapPanel } from './MotionMapPanel';
import {
  ensureMotionProfile,
  motionProfileForRig,
  moveMotionHandle,
  resetMotionHandle,
  resolveMotionHandles,
  setMotionHandleStayInPlace,
  toggleMotionHandleBend,
  type ResolvedMotionHandle,
} from './motionMap';
import { renderAnimationFrameCanvas, sourceCanvasFor } from './renderScene';
import { sanitizeAnimationBundle, type AnimationDerivedAsset } from './persistence';
import {
  attachNode,
  createAnimationScene,
  deleteDerivedNode,
  detachNode,
  duplicateNode,
  invertMatrix,
  removeRig,
  renameNode,
  reorderNode,
  sanitizeAnimationScene,
  setNodeCategory,
  setNodeDepth,
  setNodeLocked,
  setNodeOpacity,
  setNodePivot,
  setNodeTransform,
  setNodeValidationState,
  setNodeVisibility,
  setSceneCamera,
  setSelectedClip as setSceneSelectedClip,
  transformPoint,
  worldMatrix,
  type AnimationScene,
  type KeyframeInterpolation,
  type NodeTransform,
  type ObjectNode,
  type SceneNodeCategory,
  type ValidationState,
} from './sceneGraph';
import { RIG_TEMPLATES, attachRigForNode, selectRigTemplateForCategory, type RigTemplateId } from './rigTemplates';
import { moveBoneJoint, setBonePose, setIkTarget } from './rigEditing';
import { evaluateAnimation, type EvaluatedState } from './evaluator';
import {
  CAMERA_RECORDABLE_PROPERTIES,
  beginRecording,
  createEmptyClip,
  finalizeRecording,
  recordBonePoseAt,
  recordCameraPoseAt,
  recordNodeTransformAt,
  recordTrackKey,
  setClipLoop,
  setKeyframeInterpolation,
  type CameraRecordableProperty,
} from './recording';
import {
  MAX_EXTRACTION_PIXELS,
  analyzeSourceBackground,
  applyColorKey,
  buildSceneFromExtraction,
  runSemanticExtraction,
  sampleColorAt,
  type ExtractionPrompt,
  type RgbaImage,
  type SemanticExtractionResult,
} from './semanticExtraction';
import {
  TURNTABLE_TRUTH_LABEL,
  TURNTABLE_VIEW_COUNTS,
  captureTurntablePreviews,
  type TurntableViewCount,
  type TurntableCaptureResult,
} from './turntable';
import './animationWorkspace.css';

type ToastTone = 'info' | 'success' | 'warning' | 'error';

interface WorkspaceProject {
  name: string;
  source: SourceAsset;
  depthRaw: DepthAsset | null;
  rendererMode: RendererMode;
  exactFront: boolean;
  parallax: ParallaxSettings;
  orbit: OrbitSettings;
  exportPrefs: ExportPrefs;
  theme: ThemeMode;
  editing: {
    mask: Uint8Array | null;
    workingDepth: Uint8Array | null;
    scene: LayerScene;
    editorMode?: string;
    selectedLayerId?: string;
    selectedNodeIds?: string[];
  };
}

interface TurntableUrls {
  front: string;
  views: string[];
}

interface CameraControlSpec {
  prop: CameraRecordableProperty;
  label: string;
  min: number;
  max: number;
  step: number;
  testId: string;
}

const CAMERA_PRIMARY_CONTROLS: CameraControlSpec[] = [
  { prop: 'panX', label: 'Pan X', min: -2, max: 2, step: 0.01, testId: 'camera-panX-input' },
  { prop: 'panY', label: 'Pan Y', min: -2, max: 2, step: 0.01, testId: 'camera-panY-input' },
  { prop: 'zoom', label: 'Zoom', min: 0.5, max: 3, step: 0.05, testId: 'camera-zoom-input' },
  { prop: 'rollDeg', label: 'Roll?', min: -25, max: 25, step: 1, testId: 'camera-rollDeg-input' },
  { prop: 'fovDeg', label: 'FOV?', min: 20, max: 70, step: 1, testId: 'camera-fovDeg-input' },
];
const CAMERA_ADVANCED_CONTROLS: CameraControlSpec[] = [
  { prop: 'yawDeg', label: 'Yaw? (flat foreshorten)', min: -75, max: 75, step: 1, testId: 'camera-yawDeg-input' },
  { prop: 'pitchDeg', label: 'Pitch? (flat foreshorten)', min: -60, max: 60, step: 1, testId: 'camera-pitchDeg-input' },
  { prop: 'targetX', label: 'Target X', min: -2, max: 2, step: 0.01, testId: 'camera-targetX-input' },
  { prop: 'targetY', label: 'Target Y', min: -2, max: 2, step: 0.01, testId: 'camera-targetY-input' },
  { prop: 'targetZ', label: 'Target Z (scale)', min: -2, max: 2, step: 0.01, testId: 'camera-targetZ-input' },
];

const ANIMATION_ADVANCED_STORAGE_KEY = 'fabposer-animation-advanced-v1';
const ADVANCED_FEATURE_LABELS = [
  'Rig hierarchy and bone editor',
  'Joint pivots and rotation limits',
  'Two-bone IK chains and targets',
  'Weighted mesh, vertex weights and influence overlay',
  'Advanced timeline, tracks, keys and interpolation curves',
  'Camera and turntable controls',
];

function initialAdvancedControls(): boolean {
  try {
    return window.localStorage.getItem(ANIMATION_ADVANCED_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function notifyError(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function defaultEditing() {
  return {
    mask: null,
    workingDepth: null,
    scene: createDefaultScene(),
    editorMode: 'camera',
    selectedLayerId: 'source',
    selectedNodeIds: ['source'],
  };
}

function createDefaultProject(source: SourceAsset): WorkspaceProject {
  return {
    name: source.name.replace(/\.[^.]+$/, '') || 'Animation project',
    source,
    depthRaw: null,
    rendererMode: 'tiefling',
    exactFront: false,
    parallax: { ...DEFAULT_PARALLAX },
    orbit: { ...DEFAULT_ORBIT },
    exportPrefs: { ...DEFAULT_EXPORT_PREFS },
    theme: DEFAULT_THEME,
    editing: defaultEditing(),
  };
}

function createReferenceScene(source: SourceAsset): AnimationScene {
  const scene = createAnimationScene({
    id: `scene:anim-${source.sha256.slice(0, 12)}`,
    width: source.width,
    height: source.height,
    frameRate: 24,
    duration: 5,
    sourceSha256: source.sha256,
    generator: 'FabPoser v0.10 Animation workspace',
  });
  const reference: ObjectNode = {
    id: 'node:source',
    name: 'Original composite',
    category: 'background',
    role: 'reference',
    parentId: null,
    children: [],
    visible: true,
    locked: true,
    opacity: 1,
    transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
    pivot: { x: source.width / 2, y: source.height / 2 },
    depth: 0,
    bounds: { x: 0, y: 0, width: source.width, height: source.height },
    sourceAssetId: 'source',
    derivedAssetIds: [],
    maskAssetId: null,
    depthAssetId: null,
    zIndex: 0,
    rigId: null,
    provenance: {
      kind: 'source-faithful',
      sourceAssetId: 'source',
      sourceSha256: source.sha256,
      operation: 'immutable source reference node',
      derivedFrom: [],
    },
    confidence: 1,
    validationState: 'approved',
  };
  scene.nodes = [reference];
  return sanitizeAnimationScene(scene);
}

function sourceImageOf(source: SourceAsset): RgbaImage {
  return { width: source.width, height: source.height, data: source.rgba };
}

function uniqueClipId(scene: AnimationScene): string {
  let counter = scene.clips.length + 1;
  let candidate = `clip:motion-${counter}`;
  while (scene.clips.some((clip) => clip.id === candidate)) candidate = `clip:motion-${++counter}`;
  return candidate;
}

function uniqueNodeId(scene: AnimationScene, prefix: string): string {
  let counter = 1;
  let candidate = `node:${prefix}-${counter}`;
  while (scene.nodes.some((node) => node.id === candidate)) candidate = `node:${prefix}-${++counter}`;
  return candidate;
}

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = 'noopener';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function projectFileName(source: SourceAsset): string {
  const base = source.name.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9._-]+/g, '_') || 'animation';
  return `${base}.fposer`;
}

function baseName(source: SourceAsset): string {
  return source.name.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9._-]+/g, '_') || 'animation';
}

function sourceExtension(source: SourceAsset): string {
  const mime = source.mime.toLowerCase();
  if (mime === 'image/png') return '.png';
  if (mime === 'image/jpeg' || mime === 'image/jpg') return '.jpg';
  if (mime === 'image/webp') return '.webp';
  const match = /\.[a-z0-9]{2,5}$/i.exec(source.name);
  return match ? match[0].toLowerCase() : '.bin';
}

function formatSeconds(value: number): string {
  return `${value.toFixed(2)}s`;
}

function categoryOptions(): SceneNodeCategory[] {
  return [
    'character',
    'character-part',
    'prop',
    'weapon',
    'vehicle',
    'mechanical-component',
    'creature',
    'background',
    'foreground',
    'environment',
    'effect',
    'generic',
  ];
}

function SourcePreviewCanvas(props: {
  source: SourceAsset;
  liveKeyRgba: Uint8Array;
  draft: SemanticExtractionResult | null;
  mode: 'before' | 'after' | 'split' | 'holes';
  pickMode: 'key' | 'point';
  onSample: (x: number, y: number) => void;
  onPoint: (x: number, y: number) => void;
}) {
  const { source, liveKeyRgba, draft, mode, pickMode, onSample, onPoint } = props;
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.width = source.width;
    canvas.height = source.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const n = source.width * source.height;
    let out: Uint8Array;
    if (mode === 'before') out = new Uint8Array(source.rgba);
    else if (mode === 'after') out = new Uint8Array(liveKeyRgba);
    else if (mode === 'split') {
      out = new Uint8Array(source.rgba);
      const mid = Math.floor(source.width / 2);
      for (let y = 0; y < source.height; y++) {
        for (let x = mid; x < source.width; x++) {
          const i = (y * source.width + x) * 4;
          out[i] = liveKeyRgba[i];
          out[i + 1] = liveKeyRgba[i + 1];
          out[i + 2] = liveKeyRgba[i + 2];
          out[i + 3] = liveKeyRgba[i + 3];
        }
      }
    } else if (draft) {
      out = new Uint8Array(draft.backgroundRgba);
      for (let i = 0; i < n; i++) {
        if (!draft.holes.mask[i]) continue;
        const o = i * 4;
        const a = out[o + 3] / 255;
        if (draft.reconstruction.unresolvedMask[i]) {
          // Unresolved exposed area: visible red warning overlay.
          out[o] = Math.round(255 * 0.72 + out[o] * 0.28 * a);
          out[o + 1] = Math.round(60 * 0.72 + out[o + 1] * 0.28);
          out[o + 2] = Math.round(60 * 0.72 + out[o + 2] * 0.28);
          out[o + 3] = 255;
        } else if (draft.reconstruction.filledMask[i]) {
          // Derived nearby-pixel fill: amber overlay so it is never mistaken for source truth.
          out[o] = Math.round(245 * 0.35 + out[o] * 0.65 * a);
          out[o + 1] = Math.round(170 * 0.35 + out[o + 1] * 0.65);
          out[o + 2] = Math.round(60 * 0.35 + out[o + 2] * 0.65);
          out[o + 3] = 255;
        }
      }
    } else {
      out = new Uint8Array(source.rgba);
    }
    ctx.putImageData(new ImageData(new Uint8ClampedArray(out), source.width, source.height), 0, 0);
    if (mode === 'split') {
      ctx.strokeStyle = '#ff7a45';
      ctx.lineWidth = Math.max(2, source.width / 256);
      ctx.beginPath();
      ctx.moveTo(Math.floor(source.width / 2), 0);
      ctx.lineTo(Math.floor(source.width / 2), source.height);
      ctx.stroke();
    }
  }, [source, liveKeyRgba, draft, mode]);

  const handleClick = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const x = Math.min(source.width - 1, Math.max(0, Math.floor(((e.clientX - rect.left) / rect.width) * source.width)));
    const y = Math.min(source.height - 1, Math.max(0, Math.floor(((e.clientY - rect.top) / rect.height) * source.height)));
    if (pickMode === 'key') onSample(x, y);
    else onPoint(x, y);
  };

  return (
    <div className="anim-key-preview-wrap">
      <canvas
        ref={canvasRef}
        className="anim-key-preview-canvas"
        data-testid="animation-source-preview"
        data-pick-mode={pickMode}
        aria-label={
          pickMode === 'key'
            ? 'Artwork preview: click to sample a background key color'
            : 'Artwork preview: click to place an object prompt point'
        }
        onPointerDown={handleClick}
      />
      <div className="anim-preview-caption">
        <span>
          {mode === 'split'
            ? 'Before | After'
            : mode === 'holes'
              ? 'Exposed holes (amber=filled, red=unresolved)'
              : mode === 'after'
                ? 'After key'
                : 'Before'}
        </span>
        <span>Click: {pickMode === 'key' ? 'sample backdrop' : 'pick prompt point'}</span>
      </div>
    </div>
  );
}

export function AnimationWorkspace() {
  const [project, setProject] = useState<WorkspaceProject | null>(null);
  const [scene, setScene] = useState<AnimationScene | null>(null);
  const [assets, setAssets] = useState<AnimationDerivedAsset[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [past, setPast] = useState<AnimationScene[]>([]);
  const [future, setFuture] = useState<AnimationScene[]>([]);
  const [dirty, setDirty] = useState(false);
  const [status, setStatus] = useState('New Animation Project');
  const [toast, setToast] = useState<{ tone: ToastTone; message: string } | null>(null);
  const [playhead, setPlayhead] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [autoKey, setAutoKey] = useState(false);
  const [recordElapsed, setRecordElapsed] = useState(0);
  const [extractionDraft, setExtractionDraft] = useState<SemanticExtractionResult | null>(null);
  const [approvals, setApprovals] = useState<Record<string, boolean>>({});
  const [keyEnabled, setKeyEnabled] = useState(false);
  const [keyColor, setKeyColor] = useState('#00ff00');
  const [tolerance, setTolerance] = useState(0.12);
  const [softness, setSoftness] = useState(0.08);
  const [spillRemoval, setSpillRemoval] = useState(false);
  const [defringe, setDefringe] = useState(false);
  const [promptText, setPromptText] = useState('');
  const [pointX, setPointX] = useState('');
  const [pointY, setPointY] = useState('');
  const [boxX, setBoxX] = useState('');
  const [boxY, setBoxY] = useState('');
  const [boxW, setBoxW] = useState('');
  const [boxH, setBoxH] = useState('');
  const [maxHoleRadius, setMaxHoleRadius] = useState(12);
  const [maskExpand, setMaskExpand] = useState(0);
  const [maskFeather, setMaskFeather] = useState(0);
  const [previewMode, setPreviewMode] = useState<'before' | 'after' | 'split' | 'holes'>('before');
  const [pickMode, setPickMode] = useState<'key' | 'point'>('key');
  const [rigTemplate, setRigTemplate] = useState<RigTemplateId | ''>('');
  const [rigMode, setRigMode] = useState<'rigid-cutout' | 'hybrid' | 'weighted-mesh'>('rigid-cutout');
  const [rigMeshRes, setRigMeshRes] = useState(8);
  const [attachTargetId, setAttachTargetId] = useState('');
  const [turntableCount, setTurntableCount] = useState<TurntableViewCount>(8);
  const [turntableSpan, setTurntableSpan] = useState(35);
  const [turntableBusy, setTurntableBusy] = useState(false);
  const [turntableError, setTurntableError] = useState<string | null>(null);
  const [turntableResult, setTurntableResult] = useState<TurntableCaptureResult | null>(null);
  const [projectBusy, setProjectBusy] = useState(false);
  const [selectedBoneId, setSelectedBoneId] = useState<string | null>(null);
  const [selectedIkChainId, setSelectedIkChainId] = useState<string | null>(null);
  const [rigEditMode, setRigEditMode] = useState<RigEditMode>('pose');
  const [showInfluence, setShowInfluence] = useState(false);
  const [exportSequenceBusy, setExportSequenceBusy] = useState(false);
  const [selectedMotionHandleId, setSelectedMotionHandleId] = useState<string | null>(null);
  const [advancedControls, setAdvancedControls] = useState<boolean>(initialAdvancedControls);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [advancedSettingsSearch, setAdvancedSettingsSearch] = useState('');

  const sceneRef = useRef<AnimationScene | null>(scene);
  const projectRef = useRef<WorkspaceProject | null>(project);
  const assetsRef = useRef<AnimationDerivedAsset[]>(assets);
  const selectedRef = useRef<string | null>(selectedId);
  const playheadRef = useRef(playhead);
  const isRecordingRef = useRef(isRecording);
  const autoKeyRef = useRef(autoKey);
  const recordStartRef = useRef(0);
  const recordNodeIdsRef = useRef<Set<string>>(new Set());
  const playStartRef = useRef(0);
  const asyncTokenRef = useRef(0);
  const turntableTokenRef = useRef(0);
  const turntableAbortRef = useRef<AbortController | null>(null);
  const dragRef = useRef<{ nodeId: string; beforeScene: AnimationScene; initialTransform: NodeTransform } | null>(null);
  const boneDragRef = useRef<{ rigId: string; boneId: string; beforeScene: AnimationScene } | null>(null);
  const jointDragRef = useRef<{ rigId: string; boneId: string; beforeScene: AnimationScene } | null>(null);
  const ikDragRef = useRef<{ rigId: string; chainId: string; beforeScene: AnimationScene } | null>(null);
  const motionIkDragRef = useRef<{ rigId: string; handleId: string; nodeId: string; beforeScene: AnimationScene } | null>(null);
  const motionBodyDragRef = useRef<{
    rigId: string;
    handleId: string;
    nodeId: string;
    beforeScene: AnimationScene;
    initialTransform: NodeTransform;
  } | null>(null);
  const recordTargetIdsRef = useRef<Set<string>>(new Set());
  const recordBoneBaselinesRef = useRef<Map<string, { x: number; y: number; rotationDeg: number }>>(new Map());
  const recordCameraStartRef = useRef<OrbitSettings | null>(null);
  const lastBoneKeyTimeRef = useRef<number>(-1);
  const exportSequenceTokenRef = useRef(0);
  const exportSequenceBusyRef = useRef(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sourceInputRef = useRef<HTMLInputElement | null>(null);
  const depthInputRef = useRef<HTMLInputElement | null>(null);
  const projectInputRef = useRef<HTMLInputElement | null>(null);
  sceneRef.current = scene;
  projectRef.current = project;
  assetsRef.current = assets;
  selectedRef.current = selectedId;
  playheadRef.current = playhead;
  isRecordingRef.current = isRecording;
  autoKeyRef.current = autoKey;

  useEffect(() => {
    try {
      window.localStorage.setItem(ANIMATION_ADVANCED_STORAGE_KEY, advancedControls ? '1' : '0');
    } catch {
      // localStorage can be unavailable in locked-down WebView profiles.
    }
  }, [advancedControls]);

  const abortExportSequence = () => {
    exportSequenceTokenRef.current++;
    exportSequenceBusyRef.current = false;
    setExportSequenceBusy(false);
  };

  const cancelPendingWork = () => {
    asyncTokenRef.current++;
    turntableTokenRef.current++;
    turntableAbortRef.current?.abort();
    turntableAbortRef.current = null;
    abortExportSequence();
    setProjectBusy(false);
    setTurntableBusy(false);
  };

  useEffect(
    () => () => {
      asyncTokenRef.current++;
      turntableTokenRef.current++;
      turntableAbortRef.current?.abort();
      turntableAbortRef.current = null;
      exportSequenceTokenRef.current++;
      exportSequenceBusyRef.current = false;
    },
    [],
  );

  const notify = (tone: ToastTone, message: string) => {
    setToast({ tone, message });
    window.setTimeout(() => {
      setToast((current) => (current?.message === message ? null : current));
    }, 6000);
  };

  const commitScene = (next: AnimationScene, options: { history?: boolean; dirty?: boolean } = {}) => {
    const prev = sceneRef.current;
    if (options.history !== false && prev && prev !== next) {
      setPast((p) => [...p.slice(-39), prev]);
      setFuture([]);
    }
    sceneRef.current = next;
    setScene(next);
    if (options.dirty !== false) setDirty(true);
  };

  const resetWorkspace = (
    nextProject: WorkspaceProject,
    nextScene: AnimationScene,
    nextAssets: AnimationDerivedAsset[],
    notice: string,
  ) => {
    cancelPendingWork();
    setProject(nextProject);
    projectRef.current = nextProject;
    setScene(nextScene);
    sceneRef.current = nextScene;
    setAssets(nextAssets);
    const firstObject = nextScene.nodes.find((n) => n.role === 'object') ?? null;
    setSelectedId(firstObject?.id ?? null);
    selectedRef.current = firstObject?.id ?? null;
    setPast([]);
    setFuture([]);
    setDirty(false);
    setPlayhead(0);
    playheadRef.current = 0;
    setIsPlaying(false);
    setIsRecording(false);
    isRecordingRef.current = false;
    setRecordElapsed(0);
    setSelectedBoneId(null);
    setSelectedIkChainId(null);
    setSelectedMotionHandleId(null);
    setRigEditMode('pose');
    setShowInfluence(false);
    recordTargetIdsRef.current.clear();
    recordBoneBaselinesRef.current.clear();
    recordCameraStartRef.current = null;
    lastBoneKeyTimeRef.current = -1;
    dragRef.current = null;
    boneDragRef.current = null;
    jointDragRef.current = null;
    ikDragRef.current = null;
    motionIkDragRef.current = null;
    motionBodyDragRef.current = null;
    setExtractionDraft(null);
    setApprovals({});
    setTurntableResult(null);
    setTurntableError(null);
    setKeyEnabled(false);
    setPreviewMode('before');
    setPickMode('key');
    setPromptText('');
    setPointX('');
    setPointY('');
    setBoxX('');
    setBoxY('');
    setBoxW('');
    setBoxH('');
    setStatus(notice);
  };

  const clearWorkspace = (notice: string) => {
    cancelPendingWork();
    setProject(null);
    projectRef.current = null;
    setScene(null);
    sceneRef.current = null;
    setAssets([]);
    setSelectedId(null);
    selectedRef.current = null;
    setPast([]);
    setFuture([]);
    setDirty(false);
    setPlayhead(0);
    setIsPlaying(false);
    setIsRecording(false);
    isRecordingRef.current = false;
    setRecordElapsed(0);
    setSelectedBoneId(null);
    setSelectedIkChainId(null);
    setSelectedMotionHandleId(null);
    setRigEditMode('pose');
    setShowInfluence(false);
    recordTargetIdsRef.current.clear();
    recordBoneBaselinesRef.current.clear();
    recordCameraStartRef.current = null;
    lastBoneKeyTimeRef.current = -1;
    dragRef.current = null;
    boneDragRef.current = null;
    jointDragRef.current = null;
    ikDragRef.current = null;
    motionIkDragRef.current = null;
    motionBodyDragRef.current = null;
    setExtractionDraft(null);
    setApprovals({});
    setTurntableResult(null);
    setTurntableError(null);
    setPromptText('');
    setPointX('');
    setPointY('');
    setBoxX('');
    setBoxY('');
    setBoxW('');
    setBoxH('');
    setStatus(notice);
  };

  const handleNewProject = () => {
    clearWorkspace('New Animation Project');
    notify('info', 'New Animation Project. Import artwork to begin; nothing is loaded from the network.');
  };

  const handleImportSource = async (file: File) => {
    const token = ++asyncTokenRef.current;
    setProjectBusy(true);
    try {
      if (dirty && project && !window.confirm('Importing new artwork replaces the unsaved Animation workspace. Continue?')) return;
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (token !== asyncTokenRef.current) return;
      const decoded = await decodeSourceImage({ bytes, name: file.name, mime: file.type });
      if (token !== asyncTokenRef.current) return;
      if (decoded.width * decoded.height > MAX_EXTRACTION_PIXELS) {
        throw new Error(
          `Animation workspace extraction prototype is bounded to ${MAX_EXTRACTION_PIXELS / 1_000_000} MP (this image is ${decoded.width}x${decoded.height}).`,
        );
      }
      const source: SourceAsset = { ...decoded, name: file.name, byteLength: bytes.length };
      const nextProject = createDefaultProject(source);
      const nextScene = createReferenceScene(source);
      const analysis = analyzeSourceBackground(sourceImageOf(source));
      setKeyColor(analysis.suggestedKeyColor ?? '#00ff00');
      setKeyEnabled(false);
      setPreviewMode('before');
      setPickMode('key');
      resetWorkspace(
        nextProject,
        nextScene,
        [],
        `Imported ${source.name} · ${source.width}x${source.height} · source SHA-256 ${source.sha256.slice(0, 12)}…`,
      );
      notify('success', `Imported ${source.name}. Source is immutable; color keying is off until you explicitly enable it.`);
    } catch (err) {
      if (token === asyncTokenRef.current) notify('error', notifyError(err));
    } finally {
      if (token === asyncTokenRef.current) setProjectBusy(false);
    }
  };

  const handleImportDepth = async (file: File) => {
    const sourceProject = projectRef.current;
    const token = asyncTokenRef.current;
    try {
      if (!sourceProject) {
        notify('warning', 'Import artwork before importing a depth map.');
        return;
      }
      const bytes = new Uint8Array(await file.arrayBuffer());
      const decoded = await decodeDepthImage(bytes, file.name, file.type);
      if (token !== asyncTokenRef.current || projectRef.current !== sourceProject) return;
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
          note: converted.colorMapConverted ? 'Color map snapped to nearest Turbo palette index' : 'Grayscale red channel (bright = near)',
        },
      };
      const nextProject = { ...sourceProject, depthRaw: depth };
      setProject(nextProject);
      projectRef.current = nextProject;
      turntableAbortRef.current?.abort();
      turntableTokenRef.current++;
      setTurntableResult(null);
      setTurntableError(null);
      notify('success', `Depth map imported (${depth.width}x${depth.height}); turntable and depth assignment can use it.`);
    } catch (err) {
      if (token === asyncTokenRef.current) notify('error', notifyError(err));
    }
  };

  const handleOpenProject = async (file: File) => {
    const token = ++asyncTokenRef.current;
    setProjectBusy(true);
    try {
      const parsed = await parseProjectBlob(file);
      if (token !== asyncTokenRef.current) return;
      const m = parsed.manifest;
      const decoded = await decodeSourceImage({ bytes: m.source.bytes, name: m.source.name, mime: m.source.mime });
      if (token !== asyncTokenRef.current) return;
      if (decoded.width !== m.source.width || decoded.height !== m.source.height) {
        throw new Error('Embedded source dimensions do not match the project manifest.');
      }
      if (decoded.width * decoded.height > MAX_EXTRACTION_PIXELS) {
        throw new Error(`Animation workspace supports up to ${MAX_EXTRACTION_PIXELS / 1_000_000} MP.`);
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
      const depthRaw: DepthAsset | null = m.depth
        ? {
            width: m.depth.width,
            height: m.depth.height,
            data: m.depth.data,
            rawFloat: m.depth.rawFloat,
            confidence: m.depth.confidence,
            metadata: m.depth.metadata,
          }
        : null;
      const nextProject: WorkspaceProject = {
        name: m.name,
        source,
        depthRaw,
        rendererMode: m.rendererMode,
        exactFront: m.exactFront,
        parallax: m.parallax,
        orbit: m.orbit,
        exportPrefs: m.exportPrefs,
        theme: m.theme,
        editing: {
          mask: m.editing.mask,
          workingDepth: m.editing.workingDepth,
          scene: m.editing.scene,
          editorMode: m.editing.editorMode,
          selectedLayerId: m.editing.selectedLayerId,
          selectedNodeIds: m.editing.selectedNodeIds,
        },
      };
      const animation = m.animation
        ? sanitizeAnimationBundle(m.animation, { width: source.width, height: source.height, sourceSha256: source.sha256 })
        : null;
      const nextScene = animation ? animation.scene : createReferenceScene(source);
      const nextAssets = animation ? animation.assets : [];
      resetWorkspace(
        nextProject,
        nextScene,
        nextAssets,
        `Opened ${source.name}${animation ? ` · animation: ${animation.scene.nodes.filter((n) => n.role === 'object').length} object(s), ${animation.scene.clips.length} clip(s)` : ' · no animation data (camera-only project)'}`,
      );
      setKeyColor(analyzeSourceBackground(sourceImageOf(source)).suggestedKeyColor ?? '#00ff00');
      notify(
        'success',
        animation
          ? 'Project reopened with hash-verified animation data.'
          : 'Project opened. No animation bundle was present; source is ready for extraction.',
      );
    } catch (err) {
      if (token === asyncTokenRef.current) notify('error', notifyError(err));
    } finally {
      if (token === asyncTokenRef.current) setProjectBusy(false);
    }
  };

  const handleSaveProject = async () => {
    const current = sceneRef.current;
    const currentProject = projectRef.current;
    const currentAssets = assetsRef.current;
    if (!current || !currentProject) return;
    const token = ++asyncTokenRef.current;
    try {
      setProjectBusy(true);
      const bundle = sanitizeAnimationBundle(
        { scene: current, assets: currentAssets },
        { width: currentProject.source.width, height: currentProject.source.height, sourceSha256: currentProject.source.sha256 },
      );
      const built = await buildBinaryProject({
        name: currentProject.name,
        source: currentProject.source,
        depthRaw: currentProject.depthRaw,
        rendererMode: currentProject.rendererMode,
        exactFront: currentProject.exactFront,
        parallax: currentProject.parallax,
        orbit: currentProject.orbit,
        exportPrefs: currentProject.exportPrefs,
        maskEdited: currentProject.editing.mask,
        workingDepth: currentProject.editing.workingDepth,
        scene: currentProject.editing.scene,
        editorMode: currentProject.editing.editorMode,
        selectedLayerId: currentProject.editing.selectedLayerId,
        selectedNodeIds: currentProject.editing.selectedNodeIds,
        animation: bundle,
        theme: currentProject.theme,
      });
      const blob = new Blob(built.parts as BlobPart[], { type: 'application/octet-stream' });
      if (token !== asyncTokenRef.current) return;
      const snapshotStillCurrent =
        sceneRef.current === current && projectRef.current === currentProject && assetsRef.current === currentAssets;
      downloadBlob(blob, projectFileName(currentProject.source));
      if (snapshotStillCurrent) {
        setDirty(false);
        notify(
          'success',
          `Saved ${projectFileName(currentProject.source)} (${built.assets.length} hash-verified assets; source hash unchanged).`,
        );
      } else {
        notify(
          'warning',
          `Saved the snapshot to ${projectFileName(currentProject.source)}, but newer edits were made while saving; they remain unsaved.`,
        );
      }
    } catch (err) {
      if (token === asyncTokenRef.current) notify('error', notifyError(err));
    } finally {
      if (token === asyncTokenRef.current) setProjectBusy(false);
    }
  };

  const handleExportExactFront = () => {
    if (!project) return;
    downloadBlob(
      new Blob([project.source.bytes as BlobPart], { type: project.source.mime }),
      `${baseName(project.source)}.front-exact${sourceExtension(project.source)}`,
    );
    notify('success', 'Downloaded immutable source bytes as the exact front view; no transform or color key was applied.');
  };

  const handleExportFrame = () => {
    const currentScene = sceneRef.current;
    const currentProject = projectRef.current;
    if (!currentScene || !currentProject) return;
    try {
      const evaluatedFrame = isRecordingRef.current
        ? evaluateAnimation(currentScene, null, 0)
        : evaluateAnimation(currentScene, currentScene.selectedClipId ?? null, playheadRef.current);
      const frameCanvas = renderAnimationFrameCanvas(currentScene, evaluatedFrame, assetsRef.current, currentProject.source);
      const exportedTime = evaluatedFrame.clipTime;
      const recordingNote = isRecordingRef.current ? ' (recording base pose)' : '';
      frameCanvas.toBlob((blob) => {
        if (!blob) {
          notify('error', 'Could not encode the current animation frame.');
          return;
        }
        downloadBlob(blob, `${baseName(currentProject.source)}-frame-${exportedTime.toFixed(2)}.png`);
        notify('success', `Exported overlay-free frame at ${formatSeconds(exportedTime)}${recordingNote}.`);
      }, 'image/png');
    } catch (err) {
      notify('error', notifyError(err));
    }
  };

  const sourceImage = useMemo(() => (project ? sourceImageOf(project.source) : null), [project?.source]);
  const backgroundAnalysis = useMemo(() => (sourceImage ? analyzeSourceBackground(sourceImage) : null), [sourceImage]);
  const liveKey = useMemo(() => {
    if (!sourceImage) return null;
    return applyColorKey(sourceImage, {
      enabled: keyEnabled,
      keyColor,
      tolerance,
      softness,
      spillRemoval,
      defringe,
    });
  }, [sourceImage, keyEnabled, keyColor, tolerance, softness, spillRemoval, defringe]);

  const activeClip = useMemo(
    () => (scene?.selectedClipId ? (scene.clips.find((clip) => clip.id === scene.selectedClipId) ?? null) : null),
    [scene],
  );
  const selectedNode = useMemo(
    () => (scene && selectedId ? (scene.nodes.find((node) => node.id === selectedId) ?? null) : null),
    [scene, selectedId],
  );
  const compatibleTemplates = useMemo(
    () =>
      selectedNode ? Object.values(RIG_TEMPLATES).filter((template) => template.compatibleCategories.includes(selectedNode.category)) : [],
    [selectedNode],
  );
  const evaluated: EvaluatedState | null = useMemo(() => {
    if (!scene) return null;
    if (isRecording) return evaluateAnimation(scene, null, 0);
    return evaluateAnimation(scene, scene.selectedClipId ?? null, playhead);
  }, [scene, isRecording, playhead]);

  const [turntableUrls, setTurntableUrls] = useState<TurntableUrls | null>(null);
  useEffect(() => {
    if (!turntableResult) {
      setTurntableUrls(null);
      return;
    }
    const urls: TurntableUrls = {
      front: URL.createObjectURL(turntableResult.front.blob),
      views: turntableResult.views.map((view) => URL.createObjectURL(view.blob)),
    };
    setTurntableUrls(urls);
    return () => {
      URL.revokeObjectURL(urls.front);
      urls.views.forEach((url) => URL.revokeObjectURL(url));
    };
  }, [turntableResult]);

  useEffect(() => {
    if (!isPlaying || !scene) return;
    let raf = 0;
    const tick = () => {
      const currentScene = sceneRef.current;
      if (!currentScene) {
        setIsPlaying(false);
        return;
      }
      const clip = currentScene.clips.find((c) => c.id === currentScene.selectedClipId);
      if (!clip) {
        setIsPlaying(false);
        return;
      }
      const elapsed = (performance.now() - playStartRef.current) / 1000;
      if (!clip.loop && elapsed >= clip.duration) {
        playheadRef.current = clip.duration;
        setPlayhead(clip.duration);
        setIsPlaying(false);
        return;
      }
      const nextTime = clip.loop ? ((elapsed % clip.duration) + clip.duration) % clip.duration : elapsed;
      playheadRef.current = nextTime;
      setPlayhead(nextTime);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [isPlaying, scene?.selectedClipId, activeClip?.duration, activeClip?.loop]);

  useEffect(() => {
    if (!isRecording) return;
    const timer = window.setInterval(() => {
      if (recordStartRef.current > 0) setRecordElapsed(Math.max(0, (performance.now() - recordStartRef.current) / 1000));
    }, 100);
    return () => window.clearInterval(timer);
  }, [isRecording]);

  useEffect(() => {
    if (!selectedNode) return;
    const template = selectedNode.category ? selectRigTemplateForCategory(selectedNode.category) : null;
    setRigTemplate(template ?? '');
    setRigMode(template ? RIG_TEMPLATES[template].defaultMode : 'rigid-cutout');
    setAttachTargetId('');
  }, [selectedId, selectedNode?.category]);

  // -------- extraction handlers --------

  const handlePreviewSample = (x: number, y: number) => {
    if (!sourceImage) return;
    try {
      const sampled = sampleColorAt(sourceImage, x, y);
      setKeyColor(sampled.hex);
      setKeyEnabled(true);
      setPickMode('key');
      notify('info', `Sampled backdrop color ${sampled.hex} at (${x}, ${y}); keying is enabled for preview only.`);
    } catch (err) {
      notify('error', notifyError(err));
    }
  };

  const handlePreviewPoint = (x: number, y: number) => {
    setPointX(String(x));
    setPointY(String(y));
    notify('info', `Prompt point set to (${x}, ${y}).`);
  };

  const handleAnalyze = () => {
    const currentProject = projectRef.current;
    if (!currentProject) return;
    try {
      const image = sourceImageOf(currentProject.source);
      const prompt: ExtractionPrompt = {};
      if (promptText.trim()) prompt.text = promptText.trim();
      if (pointX.trim() !== '' || pointY.trim() !== '') {
        const x = Number(pointX);
        const y = Number(pointY);
        if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error('Prompt point coordinates must be numbers.');
        prompt.point = { x, y };
      }
      if ([boxX, boxY, boxW, boxH].some((value) => value.trim() !== '')) {
        const x = Number(boxX || 0);
        const y = Number(boxY || 0);
        const width = Number(boxW);
        const height = Number(boxH);
        if (
          !Number.isFinite(x) ||
          !Number.isFinite(y) ||
          !Number.isFinite(width) ||
          !Number.isFinite(height) ||
          width <= 0 ||
          height <= 0
        ) {
          throw new Error('Prompt box needs finite x/y and positive width/height.');
        }
        prompt.box = { x, y, width, height };
      }
      const result = runSemanticExtraction(image, {
        sourceSha256: currentProject.source.sha256,
        colorKey: { enabled: keyEnabled, keyColor, tolerance, softness, spillRemoval, defringe },
        prompt,
        depth: currentProject.depthRaw
          ? { width: currentProject.depthRaw.width, height: currentProject.depthRaw.height, data: currentProject.depthRaw.data }
          : null,
        minComponentArea: 16,
        maxObjects: 8,
        maskExpand,
        maskFeather,
        maxHoleRadius,
        reconstructBackground: true,
      });
      setExtractionDraft(result);
      setApprovals(Object.fromEntries(result.proposals.map((p) => [p.id, false])));
      setPreviewMode(keyEnabled ? 'after' : result.holes.pixelCount > 0 ? 'holes' : 'before');
      notify(
        result.proposals.length > 0 ? 'info' : 'warning',
        result.proposals.length > 0
          ? `Analyzed: ${result.proposals.length} proposal(s), ${result.selectedProposalIds.length} matched prompt; ${result.holes.pixelCount} exposed px (${result.reconstruction.unresolvedPixels} unresolved). Approve proposals before adding.`
          : 'Analysis produced no object proposals. Check transparency or enable a sampled background key; no objects were invented.',
      );
    } catch (err) {
      notify('error', notifyError(err));
    }
  };

  const toggleApproval = (id: string) => setApprovals((prev) => ({ ...prev, [id]: !prev[id] }));
  const approveAll = () => {
    if (!extractionDraft) return;
    const ids =
      extractionDraft.selectedProposalIds.length > 0 ? extractionDraft.selectedProposalIds : extractionDraft.proposals.map((p) => p.id);
    setApprovals((prev) => {
      const next = { ...prev };
      for (const id of ids) next[id] = true;
      return next;
    });
    notify('info', `Approved ${ids.length} proposal(s).`);
  };

  const handleApplyExtraction = () => {
    const current = sceneRef.current;
    const currentProject = projectRef.current;
    const draft = extractionDraft;
    if (!current || !currentProject || !draft) return;
    const approvedIds = draft.proposals.filter((p) => approvals[p.id]).map((p) => p.id);
    if (approvedIds.length === 0) {
      notify('warning', 'Approve at least one object proposal before adding objects.');
      return;
    }
    if (
      (current.clips.length > 0 || current.rigs.length > 0) &&
      !window.confirm('Adding extracted objects replaces the current animation scene and clears its rigs/clips. Continue?')
    ) {
      return;
    }
    try {
      const bundle = buildSceneFromExtraction({
        sceneId: current.id,
        image: sourceImageOf(currentProject.source),
        result: draft,
        approvedIds,
      });
      commitScene(bundle.scene, { history: false });
      setAssets(bundle.assets);
      setPast([]);
      setFuture([]);
      setDirty(true);
      const first = bundle.scene.nodes.find(
        (n) => n.role === 'object' && approvedIds.some((id) => draft.proposals.find((p) => p.id === id)?.nodeId === n.id),
      );
      abortExportSequence();
      setSelectedId(first?.id ?? null);
      selectedRef.current = first?.id ?? null;
      setSelectedBoneId(null);
      setSelectedIkChainId(null);
      setSelectedMotionHandleId(null);
      setPlayhead(0);
      playheadRef.current = 0;
      setTurntableResult(null);
      const background = bundle.scene.nodes.find((n) => n.role === 'background');
      notify(
        background?.validationState === 'needs-correction' ? 'warning' : 'success',
        `Added ${approvedIds.length} approved object(s) with a separate reconstructed background. ${
          background?.validationState === 'needs-correction'
            ? 'Some exposed background regions remain unresolved and need correction.'
            : 'Background fill uses bounded nearby source pixels, not true hidden-surface recovery.'
        }`,
      );
    } catch (err) {
      notify('error', notifyError(err));
    }
  };

  // -------- node manipulation --------

  const withNodeTransformRecord = (next: AnimationScene, nodeId: string): AnimationScene => {
    const recording = isRecordingRef.current;
    const shouldAutoKey = autoKeyRef.current;
    const currentClipId = next.selectedClipId;
    if ((recording || shouldAutoKey) && currentClipId) {
      try {
        const time = recordTimeNow();
        if (recording) recordNodeIdsRef.current.add(nodeId);
        return recordNodeTransformAt(next, currentClipId, nodeId, time);
      } catch (err) {
        notify('warning', `Transform changed but auto-key/record keying failed: ${notifyError(err)}`);
      }
    }
    return next;
  };

  const mutateNodeTransform = (nodeId: string, patch: Partial<NodeTransform>) => {
    const current = sceneRef.current;
    if (!current) return;
    const node = current.nodes.find((n) => n.id === nodeId);
    if (!node || node.locked) {
      notify('warning', 'This node is locked; unlock it before changing its transform.');
      return;
    }
    try {
      const next = withNodeTransformRecord(setNodeTransform(current, nodeId, patch), nodeId);
      commitScene(next);
    } catch (err) {
      notify('error', notifyError(err));
    }
  };

  const mutateNode = (label: string, updater: (scene: AnimationScene) => AnimationScene) => {
    const current = sceneRef.current;
    if (!current) return;
    try {
      const next = updater(current);
      commitScene(next);
    } catch (err) {
      notify('error', `${label}: ${notifyError(err)}`);
    }
  };

  const recordTimeNow = (): number => {
    const raw = isRecordingRef.current ? Math.max(0, (performance.now() - recordStartRef.current) / 1000) : playheadRef.current;
    // Clip/key timestamps are bounded to 3600 s; clamp late keys instead of throwing away pose edits.
    return Math.min(3600, Math.max(0, raw));
  };

  const boneTrackExists = (sceneNow: AnimationScene, clipId: string, rigId: string, boneId: string, property: string): boolean => {
    const clip = sceneNow.clips.find((c) => c.id === clipId);
    const wireProperty = `bone:${boneId.replace(/^bone:/, '')}:${property}`;
    return Boolean(clip?.tracks.some((t) => t.kind === 'bone' && t.targetId === rigId && t.property === wireProperty));
  };

  const cameraTrackExists = (sceneNow: AnimationScene, clipId: string, property: string): boolean => {
    const clip = sceneNow.clips.find((c) => c.id === clipId);
    return Boolean(clip?.tracks.some((t) => t.kind === 'camera' && t.targetId === 'scene:camera' && t.property === property));
  };

  const recordBoneChange = (
    next: AnimationScene,
    meta: { rigId: string; boneId: string; properties: Array<'rotationDeg' | 'x' | 'y'> },
  ): AnimationScene => {
    const recording = isRecordingRef.current;
    const shouldAutoKey = autoKeyRef.current;
    const clipId = next.selectedClipId;
    if (!clipId || !(recording || shouldAutoKey)) return next;
    let out = next;
    const time = recordTimeNow();
    const rig = out.rigs.find((r) => r.id === meta.rigId);
    const bone = rig?.bones.find((b) => b.id === meta.boneId);
    if (!bone) return out;
    const baselineKey = `${meta.rigId}|${meta.boneId}`;
    const baseline = recordBoneBaselinesRef.current.get(baselineKey) ?? {
      x: bone.bindX,
      y: bone.bindY,
      rotationDeg: bone.bindRotationDeg,
    };
    for (const property of meta.properties) {
      if (recording && !boneTrackExists(out, clipId, meta.rigId, meta.boneId, property)) {
        out = recordTrackKey(
          out,
          clipId,
          { kind: 'bone', targetId: meta.rigId, property: `bone:${meta.boneId.replace(/^bone:/, '')}:${property}` },
          0,
          baseline[property],
        );
      }
      out = recordBonePoseAt(out, clipId, meta.rigId, meta.boneId, time, [property]);
    }
    if (recording) recordTargetIdsRef.current.add(meta.rigId);
    return out;
  };

  const recordCameraChange = (next: AnimationScene, properties: string[]): AnimationScene => {
    const recording = isRecordingRef.current;
    const shouldAutoKey = autoKeyRef.current;
    const clipId = next.selectedClipId;
    if (!clipId || !(recording || shouldAutoKey)) return next;
    const allowed = properties.filter((p): p is CameraRecordableProperty =>
      (CAMERA_RECORDABLE_PROPERTIES as readonly string[]).includes(p),
    );
    if (allowed.length === 0) return next;
    let out = next;
    const time = recordTimeNow();
    const startCamera = recordCameraStartRef.current ?? next.camera;
    for (const property of allowed) {
      if (recording && !cameraTrackExists(out, clipId, property)) {
        out = recordTrackKey(out, clipId, { kind: 'camera', targetId: 'scene:camera', property }, 0, startCamera[property]);
      }
      out = recordCameraPoseAt(out, clipId, time, out.camera, [property]);
    }
    if (recording) recordTargetIdsRef.current.add('scene:camera');
    return out;
  };

  const applySceneChange = (label: string, updater: (current: AnimationScene) => AnimationScene, meta?: RigApplyMeta): RigApplyResult => {
    const current = sceneRef.current;
    if (!current) return { ok: false, error: 'No animation scene is loaded.' };
    try {
      let next = updater(current);
      if (meta?.recordBone) next = recordBoneChange(next, meta.recordBone);
      commitScene(next);
      return { ok: true };
    } catch (err) {
      const message = notifyError(err);
      notify('error', `${label}: ${message}`);
      return { ok: false, error: message };
    }
  };

  const mutateCamera = (patch: Partial<OrbitSettings>) => {
    const current = sceneRef.current;
    if (!current) return;
    try {
      let next = setSceneCamera(current, patch);
      next = recordCameraChange(next, Object.keys(patch));
      commitScene(next);
    } catch (err) {
      notify('error', `Camera: ${notifyError(err)}`);
    }
  };

  const handleBoneDragStart = (rigId: string, boneId: string): boolean => {
    const current = sceneRef.current;
    if (!current) return false;
    const rig = current.rigs.find((r) => r.id === rigId);
    const node = rig ? current.nodes.find((n) => n.id === rig.nodeId) : null;
    if (!rig || !node || !rig.bones.some((b) => b.id === boneId)) return false;
    if (node.locked) {
      notify('warning', 'Unlock the object before posing its rig.');
      return false;
    }
    const activeIk = rig.constraints.find((c) => c.type === 'ik-chain');
    if (activeIk) {
      const chain = rig.ikChains.find(
        (c) => c.boneIds[0] === activeIk.boneId && (c.targetSocketId ?? null) === (activeIk.targetSocketId ?? null),
      );
      if (chain?.boneIds.includes(boneId)) {
        notify(
          'warning',
          `Bone ${boneId.replace(/^bone:/, '')} is driven by an enabled IK chain; drag the green target or disable IK to rotate it directly.`,
        );
        return false;
      }
    }
    boneDragRef.current = { rigId, boneId, beforeScene: current };
    return true;
  };

  const handleBoneDragMove = (rigId: string, boneId: string, rotationDeg: number) => {
    const current = sceneRef.current;
    const drag = boneDragRef.current;
    if (!current || !drag || drag.rigId !== rigId || drag.boneId !== boneId) return;
    try {
      const next = setBonePose(current, rigId, boneId, { rotationDeg });
      sceneRef.current = next;
      setScene(next);
    } catch (err) {
      notify('error', notifyError(err));
    }
  };

  const handleBoneDragEnd = (rigId: string, boneId: string, moved: boolean) => {
    const drag = boneDragRef.current;
    boneDragRef.current = null;
    const current = sceneRef.current;
    if (!drag || !current || !moved) return;
    try {
      const next = recordBoneChange(current, { rigId, boneId, properties: ['rotationDeg'] });
      setPast((p) => [...p.slice(-39), drag.beforeScene]);
      setFuture([]);
      sceneRef.current = next;
      setScene(next);
      setDirty(true);
      setSelectedBoneId(boneId);
      setStatus(`Bone pose edited ? ${boneId.replace(/^bone:/, '')}`);
    } catch (err) {
      notify('error', notifyError(err));
    }
  };

  const handleJointDragStart = (rigId: string, boneId: string): boolean => {
    const current = sceneRef.current;
    if (!current) return false;
    const rig = current.rigs.find((r) => r.id === rigId);
    const node = rig ? current.nodes.find((n) => n.id === rig.nodeId) : null;
    if (!rig || !node || !rig.bones.some((b) => b.id === boneId)) return false;
    if (node.locked) {
      notify('warning', 'Unlock the object before moving rig joints.');
      return false;
    }
    jointDragRef.current = { rigId, boneId, beforeScene: current };
    return true;
  };

  const handleJointDragMove = (rigId: string, boneId: string, x: number, y: number) => {
    const current = sceneRef.current;
    const drag = jointDragRef.current;
    if (!current || !drag || drag.rigId !== rigId || drag.boneId !== boneId) return;
    try {
      const next = moveBoneJoint(current, rigId, boneId, x, y);
      sceneRef.current = next;
      setScene(next);
    } catch (err) {
      notify('error', notifyError(err));
    }
  };

  const handleJointDragEnd = (_rigId: string, boneId: string, moved: boolean) => {
    const drag = jointDragRef.current;
    jointDragRef.current = null;
    const current = sceneRef.current;
    if (!drag || !current || !moved) return;
    setPast((p) => [...p.slice(-39), drag.beforeScene]);
    setFuture([]);
    sceneRef.current = current;
    setScene(current);
    setDirty(true);
    setSelectedBoneId(boneId);
    notify('info', `Moved bind joint for ${boneId.replace(/^bone:/, '')}; descendants followed and bind pose is preserved.`);
  };

  const handleIkTargetDragStart = (rigId: string, chainId: string): boolean => {
    const current = sceneRef.current;
    if (!current) return false;
    const rig = current.rigs.find((r) => r.id === rigId);
    const node = rig ? current.nodes.find((n) => n.id === rig.nodeId) : null;
    if (!rig || !node) return false;
    if (node.locked) {
      notify('warning', 'Unlock the object before moving IK targets.');
      return false;
    }
    ikDragRef.current = { rigId, chainId, beforeScene: current };
    return true;
  };

  const handleIkTargetDragMove = (rigId: string, chainId: string, x: number, y: number) => {
    const current = sceneRef.current;
    const drag = ikDragRef.current;
    if (!current || !drag || drag.rigId !== rigId || drag.chainId !== chainId) return;
    try {
      const next = setIkTarget(current, rigId, chainId, x, y);
      sceneRef.current = next;
      setScene(next);
    } catch (err) {
      notify('error', notifyError(err));
    }
  };

  const handleIkTargetDragEnd = (_rigId: string, chainId: string, moved: boolean) => {
    const drag = ikDragRef.current;
    ikDragRef.current = null;
    const current = sceneRef.current;
    if (!drag || !current || !moved) return;
    setPast((p) => [...p.slice(-39), drag.beforeScene]);
    setFuture([]);
    sceneRef.current = current;
    setScene(current);
    setDirty(true);
    setSelectedIkChainId(chainId);
    notify('info', `Moved IK target for ${chainId}; constraint solved deterministically (rig data, not keyframed).`);
  };

  const handleExportFrameSequence = () => {
    const currentScene = sceneRef.current;
    const currentProject = projectRef.current;
    if (!currentScene || !currentProject || exportSequenceBusyRef.current) return;
    const clip = currentScene.selectedClipId ? (currentScene.clips.find((c) => c.id === currentScene.selectedClipId) ?? null) : null;
    const fps = Math.max(1, Math.round(clip?.frameRate ?? currentScene.frameRate ?? 24));
    const duration = Math.max(0.1, clip?.duration ?? 1);
    const frameCount = Math.max(1, Math.min(600, Math.round(duration * fps)));
    if (Math.round(duration * fps) > 600) {
      notify('warning', `PNG sequence is bounded to 600 frames; shorten the clip or lower fps (got ${Math.round(duration * fps)}).`);
      return;
    }
    exportSequenceBusyRef.current = true;
    setExportSequenceBusy(true);
    const token = ++exportSequenceTokenRef.current;
    const base = baseName(currentProject.source);
    const snapshotAssets = assetsRef.current;
    // Reuse the decoded source, layer canvases and target canvas across frames.
    const renderOptions = {
      canvas: document.createElement('canvas'),
      sourceCanvas: sourceCanvasFor(currentProject.source),
      layerCache: new Map<string, HTMLCanvasElement>(),
    };
    const run = async () => {
      for (let index = 0; index < frameCount; index++) {
        if (exportSequenceTokenRef.current !== token) return;
        const time = index / fps;
        const evaluatedFrame = evaluateAnimation(currentScene, clip?.id ?? null, time);
        const canvasEl = renderAnimationFrameCanvas(currentScene, evaluatedFrame, snapshotAssets, currentProject.source, renderOptions);
        const blob = await new Promise<Blob | null>((resolveBlob) => canvasEl.toBlob(resolveBlob, 'image/png'));
        if (exportSequenceTokenRef.current !== token) return;
        if (!blob) throw new Error(`Frame ${index + 1} could not be encoded.`);
        downloadBlob(blob, `${base}-frame-${String(index + 1).padStart(4, '0')}.png`);
        if (index < frameCount - 1) {
          if (frameCount > 1) await new Promise((resolveDelay) => window.setTimeout(resolveDelay, 90));
          if (exportSequenceTokenRef.current !== token) return;
        }
      }
      if (exportSequenceTokenRef.current !== token) return;
      notify(
        'success',
        `Exported ${frameCount} PNG frame(s) at ${fps} fps from the evaluated scene/rig/camera (no overlays; ${formatSeconds(duration)} clip).`,
      );
    };
    void run()
      .catch((err) => {
        if (exportSequenceTokenRef.current === token) notify('error', `PNG sequence export: ${notifyError(err)}`);
      })
      .finally(() => {
        if (exportSequenceTokenRef.current === token) {
          exportSequenceBusyRef.current = false;
          setExportSequenceBusy(false);
        }
      });
  };

  const handleNodeDragStart = (nodeId: string): boolean => {
    const current = sceneRef.current;
    const node = current?.nodes.find((n) => n.id === nodeId);
    if (!current || !node) return false;
    if (node.locked) {
      notify('warning', 'Node is locked; unlock it before dragging.');
      return false;
    }
    if (node.role === 'reference') {
      notify('warning', 'The original composite reference is immutable and cannot be moved.');
      return false;
    }
    dragRef.current = { nodeId, beforeScene: current, initialTransform: { ...node.transform } };
    return true;
  };

  const handleNodeDragMove = (nodeId: string, dx: number, dy: number) => {
    const current = sceneRef.current;
    const drag = dragRef.current;
    if (!current || !drag || drag.nodeId !== nodeId) return;
    try {
      const next = setNodeTransform(current, nodeId, {
        x: drag.initialTransform.x + dx,
        y: drag.initialTransform.y + dy,
      });
      sceneRef.current = next;
      setScene(next);
    } catch (err) {
      notify('error', notifyError(err));
    }
  };

  const handleNodeDragEnd = (nodeId: string, moved: boolean) => {
    const drag = dragRef.current;
    dragRef.current = null;
    const current = sceneRef.current;
    if (!drag || !current || !moved) return;
    const next = withNodeTransformRecord(current, nodeId);
    setPast((p) => [...p.slice(-39), drag.beforeScene]);
    setFuture([]);
    sceneRef.current = next;
    setScene(next);
    setDirty(true);
    setSelectedId(nodeId);
    selectedRef.current = nodeId;
  };

  const handleUndo = () => {
    if (isRecordingRef.current) {
      notify('warning', 'Stop recording before undoing.');
      return;
    }
    const current = sceneRef.current;
    if (!current || past.length === 0) return;
    const previous = past[past.length - 1];
    setPast((p) => p.slice(0, -1));
    setFuture((f) => [current, ...f].slice(0, 40));
    sceneRef.current = previous;
    setScene(previous);
    const stillSelected = selectedRef.current && previous.nodes.some((n) => n.id === selectedRef.current);
    if (!stillSelected) {
      const nextSelected = previous.nodes.find((n) => n.role === 'object')?.id ?? null;
      setSelectedId(nextSelected);
      selectedRef.current = nextSelected;
    }
    setPlayhead(0);
    playheadRef.current = 0;
    setIsPlaying(false);
    setDirty(true);
  };

  const handleRedo = () => {
    if (isRecordingRef.current) {
      notify('warning', 'Stop recording before redoing.');
      return;
    }
    const current = sceneRef.current;
    if (!current || future.length === 0) return;
    const next = future[0];
    setFuture((f) => f.slice(1));
    setPast((p) => [...p.slice(-39), current]);
    sceneRef.current = next;
    setScene(next);
    const stillSelected = selectedRef.current && next.nodes.some((n) => n.id === selectedRef.current);
    if (!stillSelected) {
      const nextSelected = next.nodes.find((n) => n.role === 'object')?.id ?? null;
      setSelectedId(nextSelected);
      selectedRef.current = nextSelected;
    }
    setPlayhead(0);
    playheadRef.current = 0;
    setIsPlaying(false);
    setDirty(true);
  };

  const handleClipSelect = (clipId: string) => {
    if (isRecordingRef.current) {
      notify('warning', 'Stop recording before switching clips.');
      return;
    }
    const current = sceneRef.current;
    if (!current) return;
    try {
      const id = clipId || null;
      const next = setSceneSelectedClip(current, id);
      sceneRef.current = next;
      setScene(next);
      setPlayhead(0);
      playheadRef.current = 0;
      setIsPlaying(false);
    } catch (err) {
      notify('error', notifyError(err));
    }
  };

  const handleNewClip = () => {
    if (isRecordingRef.current) {
      notify('warning', 'Stop recording before creating a new clip.');
      return;
    }
    const current = sceneRef.current;
    if (!current) return;
    try {
      const id = uniqueClipId(current);
      const created = createEmptyClip(current, {
        id,
        name: `Motion clip ${current.clips.length + 1}`,
        duration: 1,
        frameRate: current.frameRate,
        loop: false,
      });
      commitScene(created.scene);
      setPlayhead(0);
      playheadRef.current = 0;
      notify('success', `Created ${id}. Press Record, manipulate the selected object, then Stop.`);
    } catch (err) {
      notify('error', notifyError(err));
    }
  };

  const stopRecording = () => {
    const current = sceneRef.current;
    const currentProject = projectRef.current;
    if (!current || !currentProject || !isRecordingRef.current) return;
    const clipId = current.selectedClipId;
    if (!clipId) {
      setIsRecording(false);
      isRecordingRef.current = false;
      return;
    }
    try {
      const elapsed = Math.max(0.1, (performance.now() - recordStartRef.current) / 1000);
      const targetIds = new Set<string>([...recordTargetIdsRef.current, ...recordNodeIdsRef.current]);
      let next = finalizeRecording(current, clipId, elapsed, targetIds.size > 0 ? [...targetIds] : undefined);
      next = setClipLoop(next, clipId, next.clips.find((c) => c.id === clipId)?.loop ?? false);
      commitScene(next);
      const clip = next.clips.find((c) => c.id === clipId);
      setIsRecording(false);
      isRecordingRef.current = false;
      setRecordElapsed(0);
      setPlayhead(0);
      playheadRef.current = 0;
      notify(
        'success',
        `Recorded ${clip?.name ?? clipId} (${formatSeconds(clip?.duration ?? elapsed)}; ${clip?.tracks.length ?? 0} tracks). Press Play to preview.`,
      );
    } catch (err) {
      setIsRecording(false);
      isRecordingRef.current = false;
      notify('error', notifyError(err));
    }
  };

  const handleRecordToggle = () => {
    if (isRecordingRef.current) {
      stopRecording();
      return;
    }
    const current = sceneRef.current;
    if (!current) return;
    const node = selectedRef.current ? current.nodes.find((n) => n.id === selectedRef.current) : null;
    if (!node || node.role === 'reference') {
      notify('warning', 'Select a derived object before pressing Record.');
      return;
    }
    if (node.locked) {
      notify('warning', 'Unlock the selected object before recording its motion.');
      return;
    }
    try {
      const existing = current.selectedClipId ? current.clips.find((c) => c.id === current.selectedClipId) : null;
      const reuseEmpty = Boolean(existing && existing.tracks.length === 0);
      const clipId = reuseEmpty && existing ? existing.id : uniqueClipId(current);
      let next = beginRecording(current, {
        clipId,
        nodeIds: [node.id],
        name: reuseEmpty && existing ? existing.name : 'Recorded motion',
        frameRate: current.frameRate,
        loop: false,
      });
      commitScene(next);
      const baselines = new Map<string, { x: number; y: number; rotationDeg: number }>();
      for (const rig of next.rigs) {
        for (const bone of rig.bones) {
          baselines.set(`${rig.id}|${bone.id}`, { x: bone.x, y: bone.y, rotationDeg: bone.rotationDeg });
        }
      }
      recordNodeIdsRef.current = new Set([node.id]);
      recordTargetIdsRef.current = new Set([node.id]);
      recordBoneBaselinesRef.current = baselines;
      recordCameraStartRef.current = { ...next.camera };
      lastBoneKeyTimeRef.current = -1;
      recordStartRef.current = performance.now();
      setRecordElapsed(0);
      setPlayhead(0);
      playheadRef.current = 0;
      setIsPlaying(false);
      setIsRecording(true);
      isRecordingRef.current = true;
      const selectedRigNow = node.rigId ? next.rigs.find((r) => r.id === node.rigId) : null;
      notify(
        'info',
        `Recording ${clipId}${existing && !reuseEmpty ? ' (new take; existing clip preserved)' : ''}. ${
          selectedRigNow
            ? 'Rotate/move the selected bone or object or edit camera, then press Stop.'
            : 'Move or rotate the selected object or edit camera, then press Stop.'
        }`,
      );
    } catch (err) {
      notify('error', notifyError(err));
    }
  };

  const handlePlayToggle = () => {
    if (isPlaying) {
      setIsPlaying(false);
      return;
    }
    const current = sceneRef.current;
    const clip = current?.clips.find((c) => c.id === current.selectedClipId);
    if (!current || !clip) {
      notify('warning', 'No animation clip selected. Record or create a clip first.');
      return;
    }
    if (isRecordingRef.current) {
      notify('warning', 'Stop recording before playing a clip.');
      return;
    }
    const start = clip.loop ? playheadRef.current : playheadRef.current >= clip.duration ? 0 : playheadRef.current;
    setPlayhead(start);
    playheadRef.current = start;
    playStartRef.current = performance.now() - start * 1000;
    setIsPlaying(true);
  };

  const handleSeek = (value: number) => {
    const current = sceneRef.current;
    const clip = current?.clips.find((c) => c.id === current.selectedClipId);
    const clamped = clip ? Math.max(0, Math.min(clip.duration, value)) : 0;
    setPlayhead(clamped);
    playheadRef.current = clamped;
    if (isPlaying) playStartRef.current = performance.now() - clamped * 1000;
  };

  const handleToggleLoop = (loop: boolean) => {
    const current = sceneRef.current;
    if (!current || !current.selectedClipId) return;
    try {
      commitScene(setClipLoop(current, current.selectedClipId, loop));
    } catch (err) {
      notify('error', notifyError(err));
    }
  };

  const handleKeyInterpolation = (trackId: string, keyId: string, interpolation: KeyframeInterpolation) => {
    const current = sceneRef.current;
    if (!current || !current.selectedClipId) return;
    try {
      commitScene(setKeyframeInterpolation(current, current.selectedClipId, trackId, keyId, interpolation));
    } catch (err) {
      notify('error', notifyError(err));
    }
  };

  const handleCreateRig = () => {
    const current = sceneRef.current;
    if (!current || !selectedRef.current) return;
    if (!rigTemplate) {
      notify('warning', 'This category has no compatible rig template. Add an object or choose a matching object category.');
      return;
    }
    try {
      let next = attachRigForNode(current, selectedRef.current, {
        rigId: `rig:${selectedRef.current.replace(/^node:/, '')}`,
        templateId: rigTemplate,
        mode: rigMode,
        meshResolution: rigMeshRes,
      });
      const attachedRig = next.rigs.find((r) => r.nodeId === selectedRef.current);
      if (attachedRig) next = ensureMotionProfile(next, attachedRig.id);
      commitScene(next);
      setSelectedBoneId(attachedRig?.bones[0]?.id ?? null);
      setSelectedIkChainId(attachedRig?.ikChains[0]?.id ?? null);
      const attachedProfile = attachedRig ? next.motionProfiles.find((profile) => profile.rigId === attachedRig.id) : null;
      setSelectedMotionHandleId(
        attachedProfile?.handles.find((handle) => handle.role === 'hand')?.id ?? attachedProfile?.handles[0]?.id ?? null,
      );
      notify(
        'success',
        `Attached ${RIG_TEMPLATES[rigTemplate].name} rig in ${rigMode} mode (${attachedRig?.bones.length ?? 0} bones). Select/drag a bone to deform the artwork; structural validation is not visual proof.`,
      );
    } catch (err) {
      notify('error', notifyError(err));
    }
  };

  const handleQuickRig = () => {
    const current = sceneRef.current;
    const node = selectedNode;
    if (!current || !node) return;
    if (node.role === 'reference') {
      notify('warning', 'Immutable source reference cannot receive a rig.');
      return;
    }
    if (node.locked) {
      notify('warning', 'Unlock the object before setting up its Motion Map.');
      return;
    }
    const templateId = selectRigTemplateForCategory(node.category);
    if (!templateId) {
      notify('warning', 'This object category has no compatible rig template.');
      return;
    }
    try {
      let next = attachRigForNode(current, node.id, {
        rigId: `rig:${node.id.replace(/^node:/, '')}`,
        templateId,
        mode: RIG_TEMPLATES[templateId].defaultMode,
        meshResolution: rigMeshRes,
      });
      const rig = next.rigs.find((candidate) => candidate.nodeId === node.id);
      if (!rig) throw new Error('Rig attachment did not produce a rig for the selected object.');
      next = ensureMotionProfile(next, rig.id);
      commitScene(next);
      setSelectedBoneId(rig.bones.find((bone) => bone.id === 'bone:head')?.id ?? rig.bones[0]?.id ?? null);
      setSelectedIkChainId(rig.ikChains.find((chain) => chain.id === 'ik:arm.l')?.id ?? rig.ikChains[0]?.id ?? null);
      const profile = next.motionProfiles.find((item) => item.rigId === rig.id);
      setSelectedMotionHandleId(profile?.handles.find((handle) => handle.role === 'hand')?.id ?? profile?.handles[0]?.id ?? null);
      notify(
        'success',
        `Motion Map ready: ${profile?.handles.length ?? 0} artist controls on the artwork. Drag a highlighted hand or foot; bone hierarchy stays hidden.`,
      );
    } catch (err) {
      notify('error', notifyError(err));
    }
  };

  const handleCreateMotionProfile = () => {
    const current = sceneRef.current;
    const rigId = selectedNode?.rigId;
    if (!current || !rigId) return;
    try {
      const next = ensureMotionProfile(current, rigId);
      if (next === current) return;
      commitScene(next);
      const profile = next.motionProfiles.find((item) => item.rigId === rigId);
      setSelectedMotionHandleId(profile?.handles.find((handle) => handle.role === 'hand')?.id ?? profile?.handles[0]?.id ?? null);
      notify('success', `Generated Motion Map with ${profile?.handles.length ?? 0} semantic controls; rig data was not changed.`);
    } catch (err) {
      notify('error', notifyError(err));
    }
  };

  const handleOpenAdvancedControls = () => {
    setAdvancedControls(true);
    setSettingsOpen(false);
    window.setTimeout(() => {
      document.querySelector('[data-testid="rig-panel"]')?.scrollIntoView({ block: 'nearest' });
    }, 0);
  };

  const motionScenePointFor = (sceneNow: AnimationScene, profileId: string, x: number, y: number): { x: number; y: number } => {
    const profile = sceneNow.motionProfiles.find((item) => item.id === profileId);
    if (!profile) return { x, y };
    const nodeEval = evaluated?.nodes[profile.nodeId];
    const nodeWorld = nodeEval?.worldMatrix ?? worldMatrix(sceneNow, profile.nodeId);
    return transformPoint(nodeWorld, { x, y });
  };

  const handleMoveMotionHandleTarget = (rigId: string, handleId: string, x: number, y: number): void => {
    const current = sceneRef.current;
    const profile = current?.motionProfiles.find((item) => item.rigId === rigId);
    if (!current || !profile) return;
    const scenePoint = motionScenePointFor(current, profile.id, x, y);
    const result = applySceneChange('Move Motion Map handle', (sceneNow) =>
      moveMotionHandle(sceneNow, rigId, handleId, x, y, { scenePoint }),
    );
    if (result.ok) setSelectedMotionHandleId(handleId);
  };

  const handleToggleMotionBend = (rigId: string, handleId: string): void => {
    const result = applySceneChange('Bend direction', (sceneNow) => toggleMotionHandleBend(sceneNow, rigId, handleId));
    if (result.ok)
      notify('info', 'Changed the contextual elbow/knee bend side; the existing two-bone IK solver will use it when reachable.');
  };

  const handleToggleMotionStayInPlace = (rigId: string, handleId: string, enabled: boolean): void => {
    const current = sceneRef.current;
    const profile = current?.motionProfiles.find((item) => item.rigId === rigId);
    if (!current || !profile) return;
    const resolved = evaluated ? resolveMotionHandles(current, profile, evaluated).find((item) => item.handle.id === handleId) : null;
    const result = applySceneChange(enabled ? 'Plant contact' : 'Release contact', (sceneNow) =>
      setMotionHandleStayInPlace(
        sceneNow,
        rigId,
        handleId,
        enabled,
        resolved ? { localTarget: resolved.positionLocal, scenePoint: resolved.positionScene } : {},
      ),
    );
    if (result.ok) {
      notify(
        'success',
        enabled
          ? 'Stay in Place enabled: this contact remains planted in scene/source space when the character moves.'
          : 'Stay in Place disabled; the current target stays where it is.',
      );
    }
  };

  const handleResetMotionHandle = (rigId: string, handleId: string): void => {
    const result = applySceneChange('Reset Motion handle', (sceneNow) => resetMotionHandle(sceneNow, rigId, handleId));
    if (result.ok) {
      setSelectedMotionHandleId(handleId);
      notify('info', 'Reset the part to its rest socket and cleared planted-contact state.');
    }
  };

  const handleMotionIkDragStart = (rigId: string, handleId: string): boolean => {
    const current = sceneRef.current;
    if (!current) return false;
    const profile = current.motionProfiles.find((item) => item.rigId === rigId);
    const handle = profile?.handles.find((item) => item.id === handleId);
    const rig = current.rigs.find((item) => item.id === rigId);
    const node = rig ? current.nodes.find((item) => item.id === rig.nodeId) : null;
    if (!profile || !handle || !rig || !node || handle.solver !== 'two-bone-ik') return false;
    if (node.locked) {
      notify('warning', 'Unlock the object before posing its Motion Map.');
      return false;
    }
    motionIkDragRef.current = { rigId, handleId, nodeId: node.id, beforeScene: current };
    return true;
  };

  const handleMotionIkDragMove = (
    rigId: string,
    handleId: string,
    localX: number,
    localY: number,
    sceneX: number,
    sceneY: number,
  ): void => {
    const current = sceneRef.current;
    const drag = motionIkDragRef.current;
    if (!current || !drag || drag.rigId !== rigId || drag.handleId !== handleId) return;
    try {
      const next = moveMotionHandle(current, rigId, handleId, localX, localY, { scenePoint: { x: sceneX, y: sceneY } });
      sceneRef.current = next;
      setScene(next);
    } catch (err) {
      notify('error', notifyError(err));
    }
  };

  const handleMotionIkDragEnd = (_rigId: string, handleId: string, moved: boolean): void => {
    const drag = motionIkDragRef.current;
    motionIkDragRef.current = null;
    const current = sceneRef.current;
    if (!drag || !current || !moved) return;
    setPast((previous) => [...previous.slice(-39), drag.beforeScene]);
    setFuture([]);
    sceneRef.current = current;
    setScene(current);
    setDirty(true);
    setSelectedMotionHandleId(handleId);
    const handle = current.motionProfiles.find((profile) => profile.rigId === drag.rigId)?.handles.find((item) => item.id === handleId);
    notify('info', `Moved ${handle?.name ?? 'handle'}; existing two-bone IK solved the limb deterministically (undoable).`);
  };

  const handleMotionBodyDragStart = (rigId: string, handleId: string): boolean => {
    const current = sceneRef.current;
    if (!current) return false;
    const profile = current.motionProfiles.find((item) => item.rigId === rigId);
    const handle = profile?.handles.find((item) => item.id === handleId);
    const rig = current.rigs.find((item) => item.id === rigId);
    const node = rig ? current.nodes.find((item) => item.id === rig.nodeId) : null;
    if (!profile || !handle || !rig || !node || handle.solver !== 'node-transform') return false;
    if (node.locked) {
      notify('warning', 'Unlock the object before moving its Motion Map.');
      return false;
    }
    motionBodyDragRef.current = {
      rigId,
      handleId,
      nodeId: node.id,
      beforeScene: current,
      initialTransform: { ...node.transform },
    };
    return true;
  };

  const handleMotionBodyDragMove = (rigId: string, handleId: string, dx: number, dy: number): void => {
    const current = sceneRef.current;
    const drag = motionBodyDragRef.current;
    if (!current || !drag || drag.rigId !== rigId || drag.handleId !== handleId) return;
    try {
      const node = current.nodes.find((item) => item.id === drag.nodeId);
      if (!node) return;
      let localDx = dx;
      let localDy = dy;
      if (node.parentId) {
        const parentWorld = evaluated?.nodes[node.parentId]?.worldMatrix ?? worldMatrix(current, node.parentId);
        const inverseParent = invertMatrix(parentWorld);
        const origin = transformPoint(inverseParent, { x: 0, y: 0 });
        const moved = transformPoint(inverseParent, { x: dx, y: dy });
        localDx = moved.x - origin.x;
        localDy = moved.y - origin.y;
      }
      const next = setNodeTransform(current, drag.nodeId, {
        x: drag.initialTransform.x + localDx,
        y: drag.initialTransform.y + localDy,
      });
      sceneRef.current = next;
      setScene(next);
    } catch (err) {
      notify('error', notifyError(err));
    }
  };

  const handleMotionBodyDragEnd = (_rigId: string, handleId: string, moved: boolean): void => {
    const drag = motionBodyDragRef.current;
    motionBodyDragRef.current = null;
    const current = sceneRef.current;
    if (!drag || !current || !moved) return;
    try {
      const recorded = withNodeTransformRecord(current, drag.nodeId);
      setPast((previous) => [...previous.slice(-39), drag.beforeScene]);
      setFuture([]);
      sceneRef.current = recorded;
      setScene(recorded);
      setDirty(true);
      setSelectedId(drag.nodeId);
      selectedRef.current = drag.nodeId;
      setSelectedMotionHandleId(handleId);
      notify('info', 'Moved the character; any Stay in Place contacts stayed pinned in scene/source space.');
    } catch (err) {
      notify('error', notifyError(err));
    }
  };

  const handleRemoveRig = () => {
    if (isRecordingRef.current) {
      notify('warning', 'Stop recording before removing the rig.');
      return;
    }
    const current = sceneRef.current;
    if (!current || !selectedNode?.rigId) return;
    try {
      abortExportSequence();
      commitScene(removeRig(current, selectedNode.rigId));
      setSelectedBoneId(null);
      setSelectedIkChainId(null);
      setSelectedMotionHandleId(null);
      setShowInfluence(false);
      notify('info', 'Rig and Motion Map profile removed; node transform and clips remain.');
    } catch (err) {
      notify('error', notifyError(err));
    }
  };

  const handleCaptureTurntable = async () => {
    const currentProject = projectRef.current;
    if (!currentProject) return;
    if (!currentProject.depthRaw) {
      setTurntableError('Import a depth map first; turntable arc capture will not invent 3D geometry.');
      return;
    }
    turntableAbortRef.current?.abort();
    const controller = new AbortController();
    turntableAbortRef.current = controller;
    const token = ++turntableTokenRef.current;
    setTurntableBusy(true);
    setTurntableError(null);
    setTurntableResult(null);
    try {
      const result = await captureTurntablePreviews({
        source: currentProject.source,
        depth: {
          width: currentProject.depthRaw.width,
          height: currentProject.depthRaw.height,
          data: currentProject.depthRaw.data,
        },
        count: turntableCount,
        viewportSize: 256,
        meshResolution: 512,
        options: { spanDeg: turntableSpan, gapOverlay: false },
        signal: controller.signal,
      });
      if (token !== turntableTokenRef.current || projectRef.current !== currentProject || controller.signal.aborted) return;
      setTurntableResult(result);
      notify(
        result.front.exactPixelMatch ? 'success' : 'warning',
        `Captured ${result.plan.count} bounded 2.5D views (${TURNTABLE_TRUTH_LABEL}) · front ${
          result.front.exactPixelMatch ? 'pixel-identical' : `${result.front.mismatchPixels} mismatched RGBA bytes`
        }.`,
      );
    } catch (err) {
      if (token !== turntableTokenRef.current || controller.signal.aborted) return;
      const message = notifyError(err);
      setTurntableError(message);
      notify('error', message);
    } finally {
      if (token === turntableTokenRef.current) {
        setTurntableBusy(false);
        if (turntableAbortRef.current === controller) turntableAbortRef.current = null;
      }
    }
  };

  const selectedRig = useMemo(() => {
    if (!selectedNode?.rigId || !scene) return null;
    return scene.rigs.find((r) => r.id === selectedNode.rigId) ?? null;
  }, [scene, selectedNode?.rigId]);
  const evaluatedRig = selectedRig && evaluated ? evaluated.rigs[selectedRig.id] : undefined;
  const activeBoneId = selectedRig
    ? selectedRig.bones.some((b) => b.id === selectedBoneId)
      ? selectedBoneId
      : (selectedRig.bones[0]?.id ?? null)
    : null;
  const activeIkChainId = selectedRig
    ? selectedRig.ikChains.some((c) => c.id === selectedIkChainId)
      ? selectedIkChainId
      : (selectedRig.ikChains[0]?.id ?? null)
    : null;
  const selectedMotionProfile = useMemo(
    () => (scene && selectedRig ? motionProfileForRig(scene, selectedRig.id) : null),
    [scene, selectedRig],
  );
  const resolvedMotionHandles = useMemo<ResolvedMotionHandle[]>(
    () => (scene && selectedMotionProfile && evaluated ? resolveMotionHandles(scene, selectedMotionProfile, evaluated) : []),
    [scene, selectedMotionProfile, evaluated],
  );
  const activeMotionHandleId = selectedMotionProfile
    ? selectedMotionProfile.handles.some((handle) => handle.id === selectedMotionHandleId)
      ? selectedMotionHandleId
      : (selectedMotionProfile.handles.find((handle) => handle.role === 'hand')?.id ?? selectedMotionProfile.handles[0]?.id ?? null)
    : null;
  const quickRigTemplateId =
    selectedNode && !selectedNode.rigId && selectedNode.role !== 'reference' ? selectRigTemplateForCategory(selectedNode.category) : null;
  const stageMode: AnimationStageMode = advancedControls ? 'advanced' : 'artist';
  const filteredAdvancedFeatures = ADVANCED_FEATURE_LABELS.filter((label) =>
    label.toLowerCase().includes(advancedSettingsSearch.trim().toLowerCase()),
  );

  const hierarchyNodes = useMemo(() => {
    if (!scene) return [];
    const depthCache = new Map<string, number>();
    const byId = new Map(scene.nodes.map((n) => [n.id, n]));
    const depthOf = (node: ObjectNode): number => {
      if (depthCache.has(node.id)) return depthCache.get(node.id)!;
      let depth = 0;
      let parent = node.parentId ? byId.get(node.parentId) : undefined;
      const seen = new Set<string>([node.id]);
      while (parent && !seen.has(parent.id)) {
        seen.add(parent.id);
        depth++;
        parent = parent.parentId ? byId.get(parent.parentId) : undefined;
      }
      depthCache.set(node.id, depth);
      return depth;
    };
    return [...scene.nodes].sort((a, b) => b.zIndex - a.zIndex).map((node) => ({ node, depth: depthOf(node) }));
  }, [scene]);

  const eligibleParents = useMemo(() => {
    if (!scene || !selectedNode) return [];
    const descendants = new Set<string>();
    let changed = true;
    while (changed) {
      changed = false;
      for (const node of scene.nodes) {
        if (node.parentId && (node.parentId === selectedNode.id || descendants.has(node.parentId)) && !descendants.has(node.id)) {
          descendants.add(node.id);
          changed = true;
        }
      }
    }
    return scene.nodes.filter((node) => node.id !== selectedNode.id && node.role !== 'reference' && !descendants.has(node.id));
  }, [scene, selectedNode]);

  const approvedProposalCount = extractionDraft ? extractionDraft.proposals.filter((p) => approvals[p.id]).length : 0;
  const extractionObjectCount = scene ? scene.nodes.filter((n) => n.role === 'object').length : 0;
  const canRecord = Boolean(selectedNode && selectedNode.role !== 'reference' && !selectedNode.locked);
  const totalKeys = activeClip ? activeClip.tracks.reduce((sum, track) => sum + track.keys.length, 0) : 0;

  return (
    <div className="anim-workspace" data-testid="animation-workspace">
      <header className="anim-header">
        <div className="anim-brand">
          <div>
            <strong>FabPoser Animation Lab</strong>
            <span className="anim-badge">Experimental · bounded 2.5D</span>
            <span className="anim-badge" data-testid="animation-mode-badge">
              {advancedControls ? 'Advanced controls' : 'Artist mode'}
            </span>
          </div>
          <div className="anim-status" data-testid="animation-status">
            {status}
            {dirty ? ' · Unsaved changes' : ''}
          </div>
        </div>
        <nav className="anim-actions" aria-label="Animation project actions">
          <button type="button" className="anim-btn" data-testid="new-animation-project" onClick={handleNewProject}>
            New Animation Project
          </button>
          <button
            type="button"
            className="anim-btn"
            data-testid="import-artwork-btn"
            disabled={projectBusy}
            onClick={() => sourceInputRef.current?.click()}
          >
            Import Artwork
          </button>
          <button
            type="button"
            className="anim-btn"
            data-testid="import-depth-btn"
            disabled={!project || projectBusy}
            onClick={() => depthInputRef.current?.click()}
          >
            Import Depth
          </button>
          <button
            type="button"
            className="anim-btn"
            data-testid="open-animation-project-btn"
            disabled={projectBusy}
            onClick={() => projectInputRef.current?.click()}
          >
            Open .fposer
          </button>
          <button
            type="button"
            className="anim-btn anim-btn-primary"
            data-testid="save-animation-project-btn"
            disabled={!project || projectBusy}
            onClick={() => void handleSaveProject()}
          >
            {projectBusy ? 'Working…' : 'Save .fposer'}
          </button>
          <button type="button" className="anim-btn" data-testid="undo-animation-btn" disabled={past.length === 0} onClick={handleUndo}>
            Undo
          </button>
          <button type="button" className="anim-btn" data-testid="redo-animation-btn" disabled={future.length === 0} onClick={handleRedo}>
            Redo
          </button>
          <button
            type="button"
            className="anim-btn"
            data-testid="animation-settings-btn"
            aria-expanded={settingsOpen}
            aria-controls="animation-settings-panel"
            onClick={() => setSettingsOpen((open) => !open)}
          >
            Settings
          </button>
          <a className="anim-btn anim-link" href="./" data-testid="back-to-editor-link">
            Camera Editor
          </a>
        </nav>
      </header>

      {settingsOpen && (
        <section
          id="animation-settings-panel"
          className="anim-settings-panel"
          data-testid="animation-settings-panel"
          role="dialog"
          aria-label="Animation settings"
        >
          <div className="anim-card-head">
            <strong>Animation settings</strong>
            <button
              type="button"
              className="anim-btn anim-btn-sm"
              data-testid="animation-settings-close-btn"
              onClick={() => setSettingsOpen(false)}
            >
              Close
            </button>
          </div>
          <label className="anim-check">
            <input
              type="checkbox"
              data-testid="advanced-controls-checkbox"
              checked={advancedControls}
              onChange={(event) => setAdvancedControls(event.target.checked)}
            />
            Advanced controls (bones, joints, IK chains, mesh weights, advanced timeline)
          </label>
          <div className="anim-row anim-row-wrap">
            <button
              type="button"
              className="anim-btn anim-btn-sm"
              data-testid="return-artist-mode-btn"
              disabled={!advancedControls}
              onClick={() => {
                setAdvancedControls(false);
                setSettingsOpen(false);
              }}
            >
              Return to simple controls
            </button>
          </div>
          <label className="anim-field">
            <span>Search advanced controls</span>
            <input
              type="search"
              placeholder="e.g. weights, IK, curves, hierarchy"
              value={advancedSettingsSearch}
              data-testid="advanced-settings-search"
              onChange={(event) => setAdvancedSettingsSearch(event.target.value)}
            />
          </label>
          <ul className="anim-settings-list" data-testid="advanced-settings-list">
            {filteredAdvancedFeatures.length > 0 ? (
              filteredAdvancedFeatures.map((label) => <li key={label}>{label}</li>)
            ) : (
              <li>No matching advanced controls.</li>
            )}
          </ul>
          <p className="anim-hint">
            Artist mode keeps bone hierarchy and technical rig controls hidden while managing the same underlying project data. The
            preference is stored for this browser profile; switching modes never converts, regenerates or discards rig data.
          </p>
        </section>
      )}

      <input
        ref={sourceInputRef}
        className="anim-hidden-input"
        type="file"
        accept="image/png,image/jpeg,image/webp"
        data-testid="animation-image-input"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void handleImportSource(file);
        }}
      />
      <input
        ref={depthInputRef}
        className="anim-hidden-input"
        type="file"
        accept="image/png,image/jpeg,image/webp"
        data-testid="animation-depth-input"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void handleImportDepth(file);
        }}
      />
      <input
        ref={projectInputRef}
        className="anim-hidden-input"
        type="file"
        accept=".fposer,.fabposer,.json"
        data-testid="animation-project-input"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void handleOpenProject(file);
        }}
      />

      {toast && (
        <div className={`anim-toast anim-toast-${toast.tone}`} role="status" data-testid="animation-toast">
          {toast.message}
        </div>
      )}

      {!project || !scene || !evaluated || !liveKey ? (
        <main className="anim-empty" data-testid="animation-empty-state">
          <div className="anim-empty-card">
            <span className="anim-badge">New Animation Project</span>
            <h1>Separate the artwork. Make the objects move.</h1>
            <p>
              This isolated Animation workspace is additive to the stable Camera editor. Import an illustration, inspect its alpha or sample
              a flat backdrop, approve extracted objects, build object-specific rigs, record simple motion, and capture bounded 2.5D
              turntable views. The source image stays immutable.
            </p>
            <div className="anim-empty-actions">
              <button
                type="button"
                className="anim-btn anim-btn-primary"
                data-testid="empty-import-btn"
                disabled={projectBusy}
                onClick={() => sourceInputRef.current?.click()}
              >
                Import Artwork
              </button>
              <button
                type="button"
                className="anim-btn"
                data-testid="empty-open-project-btn"
                disabled={projectBusy}
                onClick={() => projectInputRef.current?.click()}
              >
                Open .fposer project
              </button>
            </div>
            <p className="anim-hint">
              Local-first: no upload, no generation call. Semantic extraction is a deterministic classical prototype (alpha/color-key
              components + geometry hints), not a learned segmentation model; low-confidence proposals always ask for review.
            </p>
          </div>
        </main>
      ) : (
        <main className="anim-main">
          <aside className="anim-sidebar anim-sidebar-left" aria-label="Extraction and scene hierarchy">
            <section className="anim-card">
              <div className="anim-card-head">
                <h2>2 · Object Extraction</h2>
                <button type="button" className="anim-btn anim-btn-sm" data-testid="analyze-objects-btn" onClick={handleAnalyze}>
                  Analyze Objects
                </button>
              </div>
              <SourcePreviewCanvas
                source={project.source}
                liveKeyRgba={liveKey.rgba}
                draft={extractionDraft}
                mode={previewMode}
                pickMode={pickMode}
                onSample={handlePreviewSample}
                onPoint={handlePreviewPoint}
              />
              <div className="anim-row anim-row-wrap">
                {(
                  [
                    ['before', 'Before'],
                    ['after', 'After'],
                    ['split', 'Split'],
                    ['holes', 'Holes'],
                  ] as const
                ).map(([mode, label]) => (
                  <button
                    key={mode}
                    type="button"
                    className={`anim-chip${previewMode === mode ? ' is-active' : ''}`}
                    data-testid={`preview-mode-${mode}`}
                    onClick={() => setPreviewMode(mode)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="anim-row">
                <button
                  type="button"
                  className={`anim-chip${pickMode === 'key' ? ' is-active' : ''}`}
                  data-testid="pick-mode-key"
                  onClick={() => setPickMode('key')}
                >
                  Sample key
                </button>
                <button
                  type="button"
                  className={`anim-chip${pickMode === 'point' ? ' is-active' : ''}`}
                  data-testid="pick-mode-point"
                  onClick={() => setPickMode('point')}
                >
                  Pick object point
                </button>
              </div>
              <div className="anim-key-grid">
                <label className="anim-check">
                  <input
                    type="checkbox"
                    data-testid="key-enabled-checkbox"
                    checked={keyEnabled}
                    onChange={(e) => setKeyEnabled(e.target.checked)}
                  />
                  Color key enabled
                </label>
                <label className="anim-field anim-field-inline">
                  <span>Key color</span>
                  <input type="color" data-testid="key-color-input" value={keyColor} onChange={(e) => setKeyColor(e.target.value)} />
                </label>
                <label className="anim-field">
                  <span>Tolerance {Math.round(tolerance * 100)}%</span>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.01}
                    value={tolerance}
                    data-testid="key-tolerance-input"
                    onChange={(e) => setTolerance(Number(e.target.value))}
                  />
                </label>
                <label className="anim-field">
                  <span>Edge softness {Math.round(softness * 100)}%</span>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.01}
                    value={softness}
                    data-testid="key-softness-input"
                    onChange={(e) => setSoftness(Number(e.target.value))}
                  />
                </label>
                <label className="anim-check">
                  <input
                    type="checkbox"
                    data-testid="key-spill-checkbox"
                    checked={spillRemoval}
                    onChange={(e) => setSpillRemoval(e.target.checked)}
                  />
                  Edge spill removal
                </label>
                <label className="anim-check">
                  <input
                    type="checkbox"
                    data-testid="key-defringe-checkbox"
                    checked={defringe}
                    onChange={(e) => setDefringe(e.target.checked)}
                  />
                  Defringe
                </label>
              </div>
              <p className="anim-hint">
                Keying is explicit and non-destructive: the original source stays untouched. Suggested backdrop:{' '}
                {backgroundAnalysis?.suggestedKeyColor ?? 'none'} · alpha {backgroundAnalysis?.hasTransparency ? 'present' : 'opaque'}.
              </p>
              <div className="anim-prompt-grid">
                <label className="anim-field anim-field-wide">
                  <span>Text prompt (keyword hint, not semantic AI)</span>
                  <input
                    type="text"
                    placeholder="e.g. character, aircraft, hammer"
                    value={promptText}
                    data-testid="prompt-text-input"
                    onChange={(e) => setPromptText(e.target.value)}
                  />
                </label>
                <label className="anim-field">
                  <span>Point X</span>
                  <input type="number" value={pointX} data-testid="prompt-point-x" onChange={(e) => setPointX(e.target.value)} />
                </label>
                <label className="anim-field">
                  <span>Point Y</span>
                  <input type="number" value={pointY} data-testid="prompt-point-y" onChange={(e) => setPointY(e.target.value)} />
                </label>
                <label className="anim-field">
                  <span>Box X</span>
                  <input type="number" value={boxX} data-testid="prompt-box-x" onChange={(e) => setBoxX(e.target.value)} />
                </label>
                <label className="anim-field">
                  <span>Box Y</span>
                  <input type="number" value={boxY} data-testid="prompt-box-y" onChange={(e) => setBoxY(e.target.value)} />
                </label>
                <label className="anim-field">
                  <span>Box W</span>
                  <input type="number" value={boxW} data-testid="prompt-box-w" onChange={(e) => setBoxW(e.target.value)} />
                </label>
                <label className="anim-field">
                  <span>Box H</span>
                  <input type="number" value={boxH} data-testid="prompt-box-h" onChange={(e) => setBoxH(e.target.value)} />
                </label>
                <label className="anim-field">
                  <span>Hole fill radius</span>
                  <input
                    type="number"
                    min={0}
                    max={64}
                    value={maxHoleRadius}
                    data-testid="hole-radius-input"
                    onChange={(e) => setMaxHoleRadius(Math.max(0, Math.min(64, Math.round(Number(e.target.value) || 0))))}
                  />
                </label>
                <label className="anim-field">
                  <span>Mask grow/shrink px</span>
                  <input
                    type="number"
                    min={-8}
                    max={8}
                    value={maskExpand}
                    data-testid="mask-expand-input"
                    onChange={(e) => setMaskExpand(Math.max(-8, Math.min(8, Math.round(Number(e.target.value) || 0))))}
                  />
                </label>
                <label className="anim-field">
                  <span>Mask feather px</span>
                  <input
                    type="number"
                    min={0}
                    max={8}
                    value={maskFeather}
                    data-testid="mask-feather-input"
                    onChange={(e) => setMaskFeather(Math.max(0, Math.min(8, Math.round(Number(e.target.value) || 0))))}
                  />
                </label>
              </div>
              {extractionDraft && (
                <div className="anim-proposals" data-testid="proposal-list">
                  <div className="anim-row anim-row-between">
                    <strong>
                      Proposals ({extractionDraft.proposals.length}) · {approvedProposalCount} approved
                    </strong>
                    <button
                      type="button"
                      className="anim-btn anim-btn-sm"
                      data-testid="approve-all-btn"
                      disabled={extractionDraft.proposals.length === 0}
                      onClick={approveAll}
                    >
                      Approve all
                    </button>
                  </div>
                  {extractionDraft.warnings.slice(0, 3).map((warning, index) => (
                    <p key={index} className="anim-warning">
                      {warning}
                    </p>
                  ))}
                  <p className="anim-metrics" data-testid="extraction-metrics">
                    Holes: {extractionDraft.holes.pixelCount} px · filled {extractionDraft.reconstruction.filledPixels} · unresolved{' '}
                    {extractionDraft.reconstruction.unresolvedPixels} · max radius {extractionDraft.config.maxHoleRadius}
                  </p>
                  {extractionDraft.proposals.map((proposal) => {
                    const approved = approvals[proposal.id] === true;
                    return (
                      <div
                        key={proposal.id}
                        className={`anim-proposal${approved ? ' is-approved' : ''}`}
                        data-testid={`proposal-${proposal.id}`}
                      >
                        <div className="anim-proposal-head">
                          <label className="anim-check">
                            <input
                              type="checkbox"
                              checked={approved}
                              data-testid={`approve-${proposal.id}`}
                              onChange={() => toggleApproval(proposal.id)}
                            />
                            <span>{proposal.name}</span>
                          </label>
                          <span className="anim-badge">{proposal.category}</span>
                        </div>
                        <div className="anim-proposal-meta">
                          {proposal.bounds.width}×{proposal.bounds.height} px · {proposal.area} px · depth {proposal.depth.toFixed(2)} (
                          {proposal.depthSource}) · confidence {Math.round(proposal.confidence * 100)}%
                        </div>
                        {proposal.correctionSuggestion && <div className="anim-warning">{proposal.correctionSuggestion}</div>}
                      </div>
                    );
                  })}
                  <div className="anim-row">
                    <button
                      type="button"
                      className="anim-btn anim-btn-primary"
                      data-testid="apply-approved-objects-btn"
                      disabled={approvedProposalCount === 0}
                      onClick={handleApplyExtraction}
                    >
                      Add approved objects ({approvedProposalCount})
                    </button>
                    <button
                      type="button"
                      className="anim-btn anim-btn-sm"
                      data-testid="clear-proposals-btn"
                      onClick={() => {
                        setExtractionDraft(null);
                        setApprovals({});
                      }}
                    >
                      Clear
                    </button>
                  </div>
                  <p className="anim-hint">
                    Background reconstruction clones nearby visible pixels only within {extractionDraft.config.maxHoleRadius} px; unresolved
                    holes stay transparent and flagged. It is not true hidden-surface recovery or AI inpainting.
                  </p>
                </div>
              )}
            </section>

            <section className="anim-card">
              <div className="anim-card-head">
                <h2>Scene Hierarchy · {extractionObjectCount} object(s)</h2>
              </div>
              <div className="anim-tree" data-testid="scene-hierarchy">
                {hierarchyNodes.map(({ node, depth }) => (
                  <div
                    key={node.id}
                    className={`anim-tree-row${selectedId === node.id ? ' is-selected' : ''}${!node.visible ? ' is-hidden' : ''}`}
                    style={{ paddingLeft: 8 + depth * 14 }}
                    data-testid={`node-row-${node.id}`}
                  >
                    <button type="button" className="anim-tree-main" onClick={() => setSelectedId(node.id)} title={node.id}>
                      <span className={`anim-dot anim-dot-${node.role}`} />
                      <span className="anim-tree-name">{node.name}</span>
                      <span className="anim-tree-category">{node.category}</span>
                    </button>
                    <div className="anim-tree-actions">
                      <button
                        type="button"
                        className="anim-icon-btn"
                        aria-label={`${node.visible ? 'Hide' : 'Show'} ${node.name}`}
                        data-testid={`toggle-visible-${node.id}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          mutateNode('Toggle visibility', (s) => setNodeVisibility(s, node.id, !node.visible));
                        }}
                      >
                        {node.visible ? '◉' : '○'}
                      </button>
                      <button
                        type="button"
                        className="anim-icon-btn"
                        aria-label={`${node.locked ? 'Unlock' : 'Lock'} ${node.name}`}
                        data-testid={`toggle-lock-${node.id}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          mutateNode('Toggle lock', (s) => setNodeLocked(s, node.id, !node.locked));
                        }}
                      >
                        {node.locked ? '🔒' : '🔓'}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          </aside>

          <section className="anim-center" aria-label="Animation stage and motion transport">
            <div className="anim-stage-toolbar">
              <div>
                <strong>{project.name}</strong>
                <span className="anim-muted">
                  {' '}
                  · {project.source.width}×{project.source.height} · source {project.source.sha256.slice(0, 10)}…{' '}
                  {project.depthRaw ? `· depth ${project.depthRaw.width}×${project.depthRaw.height}` : '· no depth (turntable unavailable)'}
                </span>
              </div>
              <div className="anim-row">
                <button
                  type="button"
                  className="anim-btn anim-btn-sm"
                  data-testid="export-exact-front-btn"
                  onClick={handleExportExactFront}
                >
                  Exact front source
                </button>
                <button
                  type="button"
                  className="anim-btn anim-btn-sm"
                  data-testid="export-frame-btn"
                  onClick={handleExportFrame}
                  title="Export the current evaluated scene/rig/camera frame without overlays"
                >
                  Export frame PNG
                </button>
                <button
                  type="button"
                  className="anim-btn anim-btn-sm"
                  data-testid="export-sequence-btn"
                  disabled={exportSequenceBusy}
                  onClick={handleExportFrameSequence}
                  title="Export evaluated PNG frames over the selected clip at its frame rate"
                >
                  {exportSequenceBusy ? 'Exporting?' : 'Export PNG sequence'}
                </button>
              </div>
            </div>
            <AnimationStage
              scene={scene}
              evaluated={evaluated}
              assets={assets}
              source={project.source}
              selectedId={selectedId}
              selectedBoneId={activeBoneId}
              selectedIkChainId={activeIkChainId}
              showInfluence={showInfluence}
              rigEditMode={rigEditMode}
              mode={stageMode}
              motionHandles={advancedControls ? [] : resolvedMotionHandles}
              selectedMotionHandleId={activeMotionHandleId}
              canvasRef={canvasRef}
              onSelectNode={(id) => setSelectedId(id)}
              onNodeDragStart={handleNodeDragStart}
              onNodeDragMove={handleNodeDragMove}
              onNodeDragEnd={handleNodeDragEnd}
              onSelectBone={(_rigId, boneId) => setSelectedBoneId(boneId)}
              onSelectIkChain={(_rigId, chainId) => setSelectedIkChainId(chainId)}
              onBoneDragStart={handleBoneDragStart}
              onBoneDragMove={handleBoneDragMove}
              onBoneDragEnd={handleBoneDragEnd}
              onJointDragStart={handleJointDragStart}
              onJointDragMove={handleJointDragMove}
              onJointDragEnd={handleJointDragEnd}
              onIkTargetDragStart={handleIkTargetDragStart}
              onIkTargetDragMove={handleIkTargetDragMove}
              onIkTargetDragEnd={handleIkTargetDragEnd}
              onSelectMotionHandle={(_rigId, handleId) => setSelectedMotionHandleId(handleId)}
              onToggleMotionBend={handleToggleMotionBend}
              onMotionIkDragStart={handleMotionIkDragStart}
              onMotionIkDragMove={handleMotionIkDragMove}
              onMotionIkDragEnd={handleMotionIkDragEnd}
              onMotionBodyDragStart={handleMotionBodyDragStart}
              onMotionBodyDragMove={handleMotionBodyDragMove}
              onMotionBodyDragEnd={handleMotionBodyDragEnd}
            />
            <div className="anim-transport" data-testid="motion-transport">
              <div className="anim-transport-row">
                <button
                  type="button"
                  className="anim-btn anim-btn-sm"
                  data-testid="new-clip-btn"
                  onClick={handleNewClip}
                  disabled={isRecording}
                >
                  New clip
                </button>
                <select
                  className="anim-select"
                  data-testid="clip-select"
                  aria-label="Selected animation clip"
                  value={scene.selectedClipId ?? ''}
                  onChange={(e) => handleClipSelect(e.target.value)}
                  disabled={isRecording}
                >
                  <option value="">No clip (base pose)</option>
                  {scene.clips.map((clip) => (
                    <option key={clip.id} value={clip.id}>
                      {clip.name} ({clip.tracks.length} tracks, {formatSeconds(clip.duration)})
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className={`anim-btn anim-btn-sm${isRecording ? ' anim-btn-recording' : ''}`}
                  data-testid="record-btn"
                  onClick={handleRecordToggle}
                  disabled={!canRecord && !isRecording}
                  title={canRecord ? 'Record selected object motion' : 'Select an unlocked derived object first'}
                >
                  {isRecording ? `Stop (${recordElapsed.toFixed(2)}s)` : 'Record'}
                </button>
                <button
                  type="button"
                  className="anim-btn anim-btn-sm anim-btn-primary"
                  data-testid="play-btn"
                  onClick={handlePlayToggle}
                  disabled={!activeClip || isRecording}
                >
                  {isPlaying ? 'Pause' : 'Play'}
                </button>
                <span className="anim-time" data-testid="playback-time">
                  {formatSeconds(playhead)} / {formatSeconds(activeClip?.duration ?? 0)}
                  {activeClip ? ` · ${Math.round(playhead * activeClip.frameRate)} @ ${activeClip.frameRate} fps` : ''}
                </span>
              </div>
              <div className="anim-transport-row">
                <input
                  className="anim-seek"
                  type="range"
                  data-testid="playhead-input"
                  aria-label="Playhead time"
                  min={0}
                  max={activeClip?.duration ?? 0}
                  step={activeClip ? 1 / activeClip.frameRate : 0.01}
                  value={Math.min(playhead, activeClip?.duration ?? 0)}
                  disabled={!activeClip || isRecording}
                  onChange={(e) => handleSeek(Number(e.target.value))}
                />
                <label className="anim-check">
                  <input
                    type="checkbox"
                    data-testid="loop-checkbox"
                    checked={activeClip?.loop ?? false}
                    disabled={!activeClip || isRecording}
                    onChange={(e) => handleToggleLoop(e.target.checked)}
                  />
                  Loop
                </label>
                <label className="anim-check">
                  <input type="checkbox" data-testid="autokey-checkbox" checked={autoKey} onChange={(e) => setAutoKey(e.target.checked)} />
                  Auto-key
                </label>
                <span className="anim-muted">
                  {isRecording
                    ? 'Recording with base pose preview…'
                    : autoKey
                      ? 'Edits auto-key at playhead.'
                      : 'Auto-key off: edits change base pose.'}
                </span>
              </div>
            </div>
          </section>

          <aside className="anim-sidebar anim-sidebar-right" aria-label="Object inspector, rig, timeline and turntable">
            <section className="anim-card" data-testid="node-inspector">
              <div className="anim-card-head">
                <h2>3 · Object Inspector</h2>
                {selectedNode && (
                  <span className={`anim-badge anim-badge-${selectedNode.validationState}`}>{selectedNode.validationState}</span>
                )}
              </div>
              {!selectedNode ? (
                <p className="anim-hint">
                  Select a node in the viewport or scene hierarchy. Reference source is immutable; extracted objects are derived layers.
                </p>
              ) : (
                <>
                  <div className="anim-node-meta">
                    <span className="anim-monospace">{selectedNode.id}</span>
                    <span className="anim-muted">
                      {selectedNode.role} · {selectedNode.provenance.kind} · confidence {Math.round(selectedNode.confidence * 100)}%
                    </span>
                  </div>
                  <label className="anim-field">
                    <span>Name</span>
                    <input
                      type="text"
                      value={selectedNode.name}
                      data-testid="node-name-input"
                      disabled={selectedNode.locked}
                      onChange={(e) => {
                        try {
                          commitScene(renameNode(scene, selectedNode.id, e.target.value || selectedNode.name));
                        } catch (err) {
                          notify('error', notifyError(err));
                        }
                      }}
                    />
                  </label>
                  <div className="anim-grid-2">
                    <label className="anim-field">
                      <span>Category</span>
                      <select
                        className="anim-select"
                        data-testid="node-category-select"
                        value={selectedNode.category}
                        disabled={selectedNode.locked}
                        onChange={(e) =>
                          mutateNode('Category', (s) => setNodeCategory(s, selectedNode.id, e.target.value as SceneNodeCategory))
                        }
                      >
                        {categoryOptions().map((category) => (
                          <option key={category} value={category}>
                            {category}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="anim-field">
                      <span>Validation</span>
                      <select
                        className="anim-select"
                        data-testid="node-validation-select"
                        value={selectedNode.validationState}
                        onChange={(e) =>
                          mutateNode('Validation', (s) => setNodeValidationState(s, selectedNode.id, e.target.value as ValidationState))
                        }
                      >
                        {(['unreviewed', 'approved', 'needs-correction', 'rejected'] as ValidationState[]).map((state) => (
                          <option key={state} value={state}>
                            {state}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <div className="anim-transform-grid">
                    {(['x', 'y', 'rotation', 'scaleX', 'scaleY'] as const).map((prop) => (
                      <label key={prop} className="anim-field">
                        <span>{prop}</span>
                        <input
                          type="number"
                          step={prop === 'scaleX' || prop === 'scaleY' ? 0.05 : 1}
                          value={selectedNode.transform[prop]}
                          data-testid={`node-${prop}-input`}
                          disabled={selectedNode.locked || selectedNode.role === 'reference'}
                          onChange={(e) => {
                            const value = Number(e.target.value);
                            if (Number.isFinite(value)) mutateNodeTransform(selectedNode.id, { [prop]: value });
                          }}
                        />
                      </label>
                    ))}
                  </div>
                  <div className="anim-grid-2">
                    <label className="anim-field">
                      <span>Pivot X</span>
                      <input
                        type="number"
                        value={selectedNode.pivot.x}
                        data-testid="node-pivot-x-input"
                        disabled={selectedNode.locked || selectedNode.role === 'reference'}
                        onChange={(e) => {
                          const value = Number(e.target.value);
                          if (Number.isFinite(value)) mutateNode('Pivot X', (s) => setNodePivot(s, selectedNode.id, { x: value }));
                        }}
                      />
                    </label>
                    <label className="anim-field">
                      <span>Pivot Y</span>
                      <input
                        type="number"
                        value={selectedNode.pivot.y}
                        data-testid="node-pivot-y-input"
                        disabled={selectedNode.locked || selectedNode.role === 'reference'}
                        onChange={(e) => {
                          const value = Number(e.target.value);
                          if (Number.isFinite(value)) mutateNode('Pivot Y', (s) => setNodePivot(s, selectedNode.id, { y: value }));
                        }}
                      />
                    </label>
                    <label className="anim-field">
                      <span>Opacity {Math.round(selectedNode.opacity * 100)}%</span>
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.01}
                        value={selectedNode.opacity}
                        data-testid="node-opacity-input"
                        disabled={selectedNode.role === 'reference'}
                        onChange={(e) => mutateNode('Opacity', (s) => setNodeOpacity(s, selectedNode.id, Number(e.target.value)))}
                      />
                    </label>
                    <label className="anim-field">
                      <span>Depth {selectedNode.depth.toFixed(2)}</span>
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.01}
                        value={selectedNode.depth}
                        data-testid="node-depth-input"
                        disabled={selectedNode.role === 'reference'}
                        onChange={(e) => mutateNode('Depth', (s) => setNodeDepth(s, selectedNode.id, Number(e.target.value)))}
                      />
                    </label>
                  </div>
                  <div className="anim-row anim-row-wrap">
                    <label className="anim-check">
                      <input
                        type="checkbox"
                        checked={selectedNode.visible}
                        data-testid="node-visible-checkbox"
                        onChange={(e) => mutateNode('Visibility', (s) => setNodeVisibility(s, selectedNode.id, e.target.checked))}
                      />
                      Visible
                    </label>
                    <label className="anim-check">
                      <input
                        type="checkbox"
                        checked={selectedNode.locked}
                        data-testid="node-locked-checkbox"
                        disabled={selectedNode.role === 'reference'}
                        onChange={(e) => mutateNode('Lock', (s) => setNodeLocked(s, selectedNode.id, e.target.checked))}
                      />
                      Locked
                    </label>
                    <span className="anim-muted">
                      bounds {selectedNode.bounds.width}×{selectedNode.bounds.height}
                    </span>
                  </div>
                  <div className="anim-row anim-row-wrap">
                    <button
                      type="button"
                      className="anim-btn anim-btn-sm"
                      data-testid="duplicate-node-btn"
                      disabled={selectedNode.role === 'reference'}
                      onClick={() =>
                        mutateNode('Duplicate', (s) => {
                          const nextId = uniqueNodeId(s, 'dup');
                          const next = duplicateNode(s, selectedNode.id, nextId);
                          setSelectedId(nextId);
                          selectedRef.current = nextId;
                          return next;
                        })
                      }
                    >
                      Duplicate
                    </button>
                    <button
                      type="button"
                      className="anim-btn anim-btn-sm"
                      data-testid="move-up-btn"
                      onClick={() => mutateNode('Reorder up', (s) => reorderNode(s, selectedNode.id, 1))}
                    >
                      Move up
                    </button>
                    <button
                      type="button"
                      className="anim-btn anim-btn-sm"
                      data-testid="move-down-btn"
                      onClick={() => mutateNode('Reorder down', (s) => reorderNode(s, selectedNode.id, -1))}
                    >
                      Move down
                    </button>
                    <button
                      type="button"
                      className="anim-btn anim-btn-sm anim-btn-danger"
                      data-testid="delete-node-btn"
                      disabled={selectedNode.role === 'reference' || selectedNode.children.length > 0}
                      onClick={() => {
                        if (isRecordingRef.current) {
                          notify('warning', 'Stop recording before deleting a node.');
                          return;
                        }
                        try {
                          const next = deleteDerivedNode(scene, selectedNode.id);
                          commitScene(next);
                          const nextSelected = next.nodes.find((n) => n.role === 'object')?.id ?? null;
                          setSelectedId(nextSelected);
                          selectedRef.current = nextSelected;
                          setSelectedBoneId(null);
                          setSelectedIkChainId(null);
                          notify('success', 'Deleted derived node; original source artwork is unchanged.');
                        } catch (err) {
                          notify('error', notifyError(err));
                        }
                      }}
                    >
                      Delete derived
                    </button>
                  </div>
                  <div className="anim-row">
                    <select
                      className="anim-select"
                      data-testid="attach-parent-select"
                      value={attachTargetId}
                      onChange={(e) => setAttachTargetId(e.target.value)}
                      disabled={selectedNode.role === 'reference'}
                    >
                      <option value="">Attach to…</option>
                      {eligibleParents.map((node) => (
                        <option key={node.id} value={node.id}>
                          {node.name}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="anim-btn anim-btn-sm"
                      data-testid="attach-node-btn"
                      disabled={!attachTargetId || selectedNode.role === 'reference'}
                      onClick={() => {
                        if (!attachTargetId) return;
                        mutateNode('Attach', (s) => attachNode(s, selectedNode.id, attachTargetId));
                        setAttachTargetId('');
                      }}
                    >
                      Attach
                    </button>
                    <button
                      type="button"
                      className="anim-btn anim-btn-sm"
                      data-testid="detach-node-btn"
                      disabled={!selectedNode.parentId}
                      onClick={() => mutateNode('Detach', (s) => detachNode(s, selectedNode.id))}
                    >
                      Detach
                    </button>
                  </div>
                </>
              )}
            </section>

            <section className="anim-card" data-testid="rig-panel">
              <div className="anim-card-head">
                <h2>{advancedControls ? '4 · Object-Specific Rig' : '4 · Motion Map'}</h2>
                <span className="anim-badge" data-testid="rig-panel-mode">
                  {advancedControls ? 'advanced skeletal' : 'artist-first'}
                </span>
              </div>
              {advancedControls ? (
                !selectedNode ? (
                  <p className="anim-hint">Select an object to create an anatomy-appropriate rig.</p>
                ) : selectedRig ? (
                  <RigEditorPanel
                    scene={scene}
                    node={selectedNode}
                    rig={selectedRig}
                    evaluatedRig={evaluatedRig}
                    selectedBoneId={activeBoneId}
                    onSelectBone={(boneId) => setSelectedBoneId(boneId)}
                    selectedIkChainId={activeIkChainId}
                    onSelectIkChain={(chainId) => setSelectedIkChainId(chainId)}
                    showInfluence={showInfluence}
                    onToggleInfluence={setShowInfluence}
                    rigEditMode={rigEditMode}
                    onRigEditModeChange={setRigEditMode}
                    onApply={applySceneChange}
                    onRemoveRig={handleRemoveRig}
                  />
                ) : (
                  <>
                    {selectedNode.role === 'reference' ? (
                      <p className="anim-hint">Immutable source reference cannot receive a rig.</p>
                    ) : (
                      <>
                        <div className="anim-grid-2">
                          <label className="anim-field">
                            <span>Template</span>
                            <select
                              className="anim-select"
                              data-testid="rig-template-select"
                              value={rigTemplate}
                              onChange={(e) => {
                                const nextTemplate = e.target.value as RigTemplateId | '';
                                setRigTemplate(nextTemplate);
                                if (nextTemplate) setRigMode(RIG_TEMPLATES[nextTemplate].defaultMode);
                              }}
                            >
                              {!rigTemplate && <option value="">No compatible template</option>}
                              {compatibleTemplates.map((template) => (
                                <option key={template.id} value={template.id}>
                                  {template.name}
                                </option>
                              ))}
                            </select>
                          </label>
                          <label className="anim-field">
                            <span>Mode</span>
                            <select
                              className="anim-select"
                              data-testid="rig-mode-select"
                              value={rigMode}
                              onChange={(e) => setRigMode(e.target.value as typeof rigMode)}
                            >
                              <option value="rigid-cutout">Rigid cutout (default)</option>
                              <option value="hybrid">Hybrid weighted mesh</option>
                              <option value="weighted-mesh">Weighted mesh</option>
                            </select>
                          </label>
                          {rigMode !== 'rigid-cutout' && (
                            <label className="anim-field">
                              <span>Mesh grid (2–16)</span>
                              <input
                                type="number"
                                min={2}
                                max={16}
                                value={rigMeshRes}
                                data-testid="rig-mesh-res-input"
                                onChange={(e) => setRigMeshRes(Math.max(2, Math.min(16, Math.round(Number(e.target.value) || 8))))}
                              />
                            </label>
                          )}
                        </div>
                        <button
                          type="button"
                          className="anim-btn anim-btn-primary anim-btn-sm"
                          data-testid="create-rig-btn"
                          disabled={!rigTemplate || selectedNode.locked}
                          onClick={handleCreateRig}
                        >
                          Create &amp; attach rig
                        </button>
                        <p className="anim-hint">
                          Templates are category-specific: humanoid, mechanical/aircraft, prop/weapon and creature skeletons are separate.
                          Rigid cutout renders an implicit rigid-region grid; hybrid/weighted mesh create a stored, editable mesh.
                        </p>
                      </>
                    )}
                  </>
                )
              ) : (
                <MotionMapPanel
                  scene={scene}
                  node={selectedNode}
                  rig={selectedRig}
                  profile={selectedMotionProfile}
                  evaluated={evaluated}
                  resolvedHandles={resolvedMotionHandles}
                  selectedHandleId={activeMotionHandleId}
                  canQuickRig={Boolean(quickRigTemplateId)}
                  quickRigTemplateName={quickRigTemplateId ? RIG_TEMPLATES[quickRigTemplateId].name : null}
                  onSelectHandle={setSelectedMotionHandleId}
                  onQuickRig={handleQuickRig}
                  onCreateProfile={handleCreateMotionProfile}
                  onMoveHandleTarget={handleMoveMotionHandleTarget}
                  onToggleBend={handleToggleMotionBend}
                  onToggleStayInPlace={handleToggleMotionStayInPlace}
                  onResetHandle={handleResetMotionHandle}
                  onOpenAdvanced={handleOpenAdvancedControls}
                />
              )}
            </section>

            <section className="anim-card" data-testid="motion-panel">
              <div className="anim-card-head">
                <h2>5 · Motion</h2>
                <span className="anim-badge">simple workspace</span>
              </div>
              <p className="anim-hint">
                Press Record, drag/rotate an object or selected bone, edit transforms or camera, then Stop. Press Play to evaluate the clip
                deterministically. Clips, keys, rigs and undo/redo are saved inside the versioned project.
              </p>
              <div className="anim-row anim-row-wrap">
                <span className="anim-metrics" data-testid="clip-summary">
                  {activeClip
                    ? `${activeClip.name} · ${activeClip.tracks.length} tracks · ${totalKeys} keys · ${activeClip.loop ? 'loop' : 'once'}`
                    : 'No clip selected'}
                </span>
              </div>
              {advancedControls && (
                <details className="anim-details" data-testid="advanced-timeline">
                  <summary>Advanced timeline (tracks, keys, interpolation)</summary>
                  {!activeClip ? (
                    <p className="anim-hint">Create a clip or start recording to inspect tracks and keys.</p>
                  ) : activeClip.tracks.length === 0 ? (
                    <p className="anim-hint">This clip has no keys yet.</p>
                  ) : (
                    <div className="anim-timeline" data-testid="timeline-tracks">
                      {activeClip.tracks.map((track) => (
                        <div key={track.id} className="anim-track" data-testid={`track-${track.id}`}>
                          <div className="anim-track-head">
                            <strong>{track.kind}</strong> · {track.property}
                            <span className="anim-muted"> → {track.targetId}</span>
                          </div>
                          {track.keys.map((key) => (
                            <div key={key.id} className="anim-key-row">
                              <span className="anim-monospace">
                                {key.time.toFixed(2)}s → {typeof key.value === 'number' ? key.value.toFixed(2) : String(key.value)}
                              </span>
                              <select
                                className="anim-select anim-select-xs"
                                data-testid={`key-interp-${track.id}-${key.id}`}
                                value={key.interpolation}
                                onChange={(e) => handleKeyInterpolation(track.id, key.id, e.target.value as KeyframeInterpolation)}
                              >
                                <option value="linear">linear</option>
                                <option value="step">step</option>
                                <option value="bezier">bezier</option>
                              </select>
                            </div>
                          ))}
                        </div>
                      ))}
                    </div>
                  )}
                </details>
              )}
            </section>

            <section className="anim-card" data-testid="camera-panel">
              <div className="anim-card-head">
                <h2>5b ? Camera Playback</h2>
                <span className="anim-badge">existing camera schema</span>
              </div>
              <p className="anim-hint">
                Camera tracks evaluate at the same playhead time as bones and objects and drive the real stage/export transform. Use Record
                or Auto-key while editing to create camera tracks (targetId <code>scene:camera</code>). This is a deterministic flat-scene
                2D affine preview of the existing OrbitSettings camera schema: pan/target shift, zoom/FOV scale, roll rotates, yaw/pitch
                foreshorten the flat artwork, targetZ scales. It is not the depth-orbit ViewportEngine 3D view.
              </p>
              <div className="anim-grid-2">
                {CAMERA_PRIMARY_CONTROLS.map((control) => (
                  <label key={control.prop} className="anim-field">
                    <span>
                      {control.label}: {scene.camera[control.prop].toFixed(control.step < 1 ? 2 : 0)}
                    </span>
                    <input
                      type="number"
                      min={control.min}
                      max={control.max}
                      step={control.step}
                      value={Math.round(scene.camera[control.prop] * 1000) / 1000}
                      data-testid={control.testId}
                      onChange={(e) => {
                        const value = Number(e.target.value);
                        if (Number.isFinite(value)) mutateCamera({ [control.prop]: value });
                      }}
                    />
                  </label>
                ))}
              </div>
              <details className="anim-details" data-testid="camera-advanced">
                <summary>Advanced camera properties (yaw, pitch, targets)</summary>
                <div className="anim-grid-2">
                  {CAMERA_ADVANCED_CONTROLS.map((control) => (
                    <label key={control.prop} className="anim-field">
                      <span>
                        {control.label}: {scene.camera[control.prop].toFixed(control.step < 1 ? 2 : 0)}
                      </span>
                      <input
                        type="number"
                        min={control.min}
                        max={control.max}
                        step={control.step}
                        value={Math.round(scene.camera[control.prop] * 1000) / 1000}
                        data-testid={control.testId}
                        onChange={(e) => {
                          const value = Number(e.target.value);
                          if (Number.isFinite(value)) mutateCamera({ [control.prop]: value });
                        }}
                      />
                    </label>
                  ))}
                </div>
              </details>
              <div className="anim-row anim-row-wrap">
                <button
                  type="button"
                  className="anim-btn anim-btn-sm"
                  data-testid="camera-reset-btn"
                  onClick={() => mutateCamera({ ...DEFAULT_ORBIT, gapOverlay: scene.camera.gapOverlay })}
                >
                  Reset camera
                </button>
                <span className="anim-metrics" data-testid="camera-evaluated-readout">
                  Evaluated@{playhead.toFixed(2)}s: pan ({evaluated.camera.panX.toFixed(2)}, {evaluated.camera.panY.toFixed(2)}) ? zoom{' '}
                  {evaluated.camera.zoom.toFixed(2)} ? roll {evaluated.camera.rollDeg.toFixed(1)}? ? fov{' '}
                  {evaluated.camera.fovDeg.toFixed(0)}? ? yaw {evaluated.camera.yawDeg.toFixed(0)}? ? pitch{' '}
                  {evaluated.camera.pitchDeg.toFixed(0)}?
                </span>
              </div>
            </section>

            <section className="anim-card" data-testid="turntable-panel">
              <div className="anim-card-head">
                <h2>6 · Turntable Capture</h2>
                <span className="anim-badge">bounded 2.5D</span>
              </div>
              <p className="anim-hint">
                {TURNTABLE_TRUTH_LABEL} Depth-based arc samples use the existing renderer; true back/side geometry is not recovered. Exact
                front bytes are verified separately.
              </p>
              <details className="anim-details" data-testid="turntable-details" open>
                <summary>Capture controls &amp; comparison</summary>
                <div className="anim-grid-2">
                  <label className="anim-field">
                    <span>Views</span>
                    <select
                      className="anim-select"
                      data-testid="turntable-count-select"
                      value={turntableCount}
                      onChange={(e) => setTurntableCount(Number(e.target.value) as TurntableViewCount)}
                    >
                      {TURNTABLE_VIEW_COUNTS.map((count) => (
                        <option key={count} value={count}>
                          {count}-view arc
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="anim-field">
                    <span>Yaw span ±{turntableSpan}°</span>
                    <input
                      type="range"
                      min={5}
                      max={75}
                      step={1}
                      value={turntableSpan}
                      data-testid="turntable-span-input"
                      onChange={(e) => setTurntableSpan(Number(e.target.value))}
                    />
                  </label>
                </div>
                <div className="anim-row">
                  <button
                    type="button"
                    className="anim-btn anim-btn-primary anim-btn-sm"
                    data-testid="turntable-capture-btn"
                    disabled={!project.depthRaw || turntableBusy}
                    onClick={() => void handleCaptureTurntable()}
                  >
                    {turntableBusy ? 'Capturing…' : `Capture ${turntableCount} views`}
                  </button>
                  <button
                    type="button"
                    className="anim-btn anim-btn-sm"
                    data-testid="turntable-clear-btn"
                    disabled={!turntableResult}
                    onClick={() => setTurntableResult(null)}
                  >
                    Clear
                  </button>
                </div>
                {!project.depthRaw && (
                  <p className="anim-warning">Import a depth map to enable arc capture. No depth means no invented 3D views.</p>
                )}
                {turntableError && (
                  <p className="anim-error" data-testid="turntable-error">
                    {turntableError}
                  </p>
                )}
                {turntableResult && turntableUrls && (
                  <div data-testid="turntable-result">
                    <p className="anim-metrics" data-testid="turntable-front-status">
                      Front exact check:{' '}
                      {turntableResult.front.exactPixelMatch
                        ? 'PASS — 0 mismatched RGBA bytes'
                        : `FAIL — ${turntableResult.front.mismatchPixels} mismatched bytes`}
                    </p>
                    <figure className="anim-front-figure">
                      <img src={turntableUrls.front} alt="Exact front view comparison" data-testid="turntable-front-image" />
                      <figcaption>
                        Exact front · {turntableResult.front.width}×{turntableResult.front.height} · {turntableResult.front.note}
                      </figcaption>
                    </figure>
                    <p className="anim-hint">{turntableResult.truthLabel}</p>
                    <div className="anim-turntable-grid" data-testid="turntable-grid">
                      {turntableResult.views.map((view, index) => (
                        <figure key={view.pose.index} className="anim-turntable-figure">
                          <img
                            src={turntableUrls.views[index]}
                            alt={`Bounded 2.5D view ${index + 1} at yaw ${view.pose.yawDeg} degrees`}
                            data-testid={`turntable-view-${index}`}
                            data-yaw={view.pose.yawDeg}
                          />
                          <figcaption>
                            #{index + 1} · yaw {view.pose.yawDeg.toFixed(1)}°
                          </figcaption>
                        </figure>
                      ))}
                    </div>
                  </div>
                )}
              </details>
            </section>

            <section className="anim-card">
              <div className="anim-card-head">
                <h2>Studio &amp; ArtCraft Handoff</h2>
              </div>
              <p className="anim-hint">
                Installed ArtCraft CLIs were inspected: AniCraft 0.3.0 (headless vector animation/timeline export), PhotoCraft 0.24.6
                (raster/layered image conversion), VectorCraft 0.27.0 (vector conversion), TextureCraft 0.7.4 (baking/export), Craft
                Anything 0.7.0 (analysis/tooling). LightCraft was not installed. No runtime dependency or hidden automation is added here;
                export PNGs/frames and use those tools explicitly only where their documented capabilities fit.
              </p>
              <p className="anim-hint">
                FigCraft design source: repository `design/FabPoser.figcraft` remains outside the configured FigCraft automation root
                (`I-Total-Transfer-FigCraft`). The v0.10 Animation workspace design/handoff is recorded in docs/design and docs/research
                with the exact authorization limitation.
              </p>
            </section>
          </aside>
        </main>
      )}
    </div>
  );
}
