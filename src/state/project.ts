// Versioned FabPoser project format (schema v1) with strict validation.
// Source bytes are stored verbatim (base64) together with their SHA-256 and
// verified on load; derived assets (raw depth) carry their own hash.

import { base64ToBytes, bytesToBase64 } from '../lib/base64';
import { sha256Hex } from '../lib/sha256';
import { MAX_EXPANSION_RADIUS } from '../lib/depth';
import { sanitizeParallaxSettings, type ParallaxMathSettings, CAMERA_MOVEMENT_DEFAULT } from '../renderer/tiefling-compat/parallaxMath';
import { DEFAULT_ORBIT, sanitizeOrbit, type OrbitSettings } from '../renderer/orbitCamera';
import { RENDER_QUALITY_RESOLUTION, type RenderQuality } from '../renderer/depthMesh';
import { createDefaultScene, sanitizeScene, serializeScene, serializeSceneLegacyV3, type LayerScene } from './editing';
import { layerEffectiveAlpha, layerHasOwnedFlag, layerOriginalAlpha, layerOriginalDepth, layerOriginalMask } from './layerEditing';
import { sanitizeTheme, type ThemeId } from '../theme/themes';
import { STEREO_LIMITS, sanitizeStereoDisplayMode, sanitizeStereoStrength, type StereoDisplayMode } from '../renderer/stereo';
import {
  SEETHROUGH_MODEL_REVISIONS,
  SEETHROUGH_UPSTREAM_REPOSITORY,
  SEETHROUGH_UPSTREAM_REVISION,
  type SeeThroughQuantizationMode,
} from '../models/seeThrough';

export const APP_VERSION = '0.11.0';
export const PROJECT_FORMAT = 'fabposer-project';
export const PROJECT_SCHEMA_VERSION = 4;
export type ShaderMode = 'tiefling-compat' | 'enhanced';
export type ExportFormat = 'png' | 'jpeg' | 'webp' | 'depth-png' | 'glb' | 'ora';
export type ExportResolutionPreset = '50' | '100' | '150' | '200' | 'custom';

export type RendererMode = 'tiefling' | 'orbit';
export type DepthPreviewMode = 'raw' | 'expanded' | 'diff';
export type ThemeMode = ThemeId;

export interface ParallaxSettings extends ParallaxMathSettings {
  renderQuality: RenderQuality;
  depthMapSize: number;
  expansionRadius: number;
  maskAwareExpansion: boolean;
  edgeAwareSmoothing: boolean;
  idleMotion: boolean;
  depthPreview: DepthPreviewMode;
  /** Picture zoom for the Tiefling / flat viewport (1 = fit, Ctrl+wheel zooms the artwork, never the UI). */
  viewZoom: number;
  /** Tiefling-compatible stereo presentation mode (Full / HSBS / FSBS / Anaglyph). */
  stereoMode: StereoDisplayMode;
  /** Tiefling-style opposing horizontal eye offset, 0..0.4 (default 0.04). */
  stereoStrength: number;
  /** Swap which eye view is presented on the left. */
  stereoSwapEyes: boolean;
  /** Tiefling-compat reproduces upstream shader math; enhanced adds Strafe blend & wider edge damping. */
  shaderMode: ShaderMode;
}

export interface DepthTimings {
  fetchMs: number;
  hashMs: number;
  sessionMs: number;
  inferenceMs: number;
  postprocessMs: number;
  totalMs: number;
}

export interface DepthMetadata {
  source: 'model' | 'custom';
  modelId: string | null;
  modelSha256: string | null;
  provider: 'webgpu' | 'wasm' | null;
  durationMs: number | null;
  mapSize: number | null;
  colorMapConverted: boolean;
  note: string | null;
  family?: 'da2' | 'da3' | null;
  precision?: string | null;
  artifactId?: string | null;
  inputSize?: number | null;
  inferenceWidth?: number | null;
  inferenceHeight?: number | null;
  outputWidth?: number | null;
  outputHeight?: number | null;
  tensorInput?: string | null;
  tensorOutput?: string | null;
  inputDims?: number[] | null;
  outputDims?: number[] | null;
  providerNote?: string | null;
  webgpuAttempted?: boolean | null;
  webgpuFailure?: string | null;
  confidenceAvailable?: boolean;
  timings?: DepthTimings | null;
  bitDepth?: 8 | 16;
}

export interface DepthAsset {
  width: number;
  height: number;
  data: Uint8Array;
  /** Optional true float depth normalized 0..1 at source dimensions (from model float output). */
  rawFloat?: Float32Array | null;
  /** Optional 8-bit confidence map at source dimensions (DA3). */
  confidence?: Uint8Array | null;
  metadata: DepthMetadata;
}

export interface ExportPrefs {
  format: ExportFormat;
  scope: 'current' | 'front';
  background: 'transparent' | 'solid';
  color: string;
  quality: number;
  resolutionPreset: ExportResolutionPreset;
  customWidth: number;
  customHeight: number;
  lockAspect: boolean;
  /** Which depth asset the depth-png export encodes. */
  depthSource: 'raw' | 'expanded';
}

export const DEFAULT_EXPORT_PREFS: ExportPrefs = {
  format: 'png',
  scope: 'current',
  background: 'transparent',
  color: '#ffffff',
  quality: 0.92,
  resolutionPreset: '100',
  customWidth: 1024,
  customHeight: 1024,
  lockAspect: true,
  depthSource: 'raw',
};

export interface SourceAsset {
  name: string;
  mime: string;
  width: number;
  height: number;
  rgba: Uint8Array;
  bytes: Uint8Array;
  sha256: string;
  pngExact: boolean;
  byteLength: number;
}

export interface ProjectManifest {
  format: typeof PROJECT_FORMAT;
  schemaVersion: number;
  appVersion: string;
  savedAt: string;
  name: string;
  source: {
    name: string;
    mime: string;
    width: number;
    height: number;
    byteLength: number;
    sha256: string;
    bytesBase64: string;
  };
  depth: {
    width: number;
    height: number;
    sha256: string;
    dataBase64: string;
    rawFloatBase64?: string | null;
    rawFloatSha256?: string | null;
    confidenceBase64?: string | null;
    confidenceSha256?: string | null;
    metadata: DepthMetadata;
  } | null;
  rendererMode: RendererMode;
  exactFront: boolean;
  parallax: ParallaxSettings;
  orbit: OrbitSettings;
  exportPrefs?: ExportPrefs;
  editing?: {
    maskBase64: string | null;
    maskSha256: string | null;
    workingDepthBase64: string | null;
    workingDepthSha256: string | null;
    sceneSha256?: string | null;
    scene: unknown;
    editorMode?: string;
    selectedLayerId?: string;
    selectedNodeIds?: string[];
  };
  theme: ThemeMode;
}

export class ProjectFormatError extends Error {
  code: 'INVALID_JSON' | 'INVALID_MANIFEST' | 'UNSUPPORTED_VERSION' | 'HASH_MISMATCH' | 'INVALID_ASSET' | 'TOO_LARGE';
  constructor(code: ProjectFormatError['code'], message: string) {
    super(message);
    this.name = 'ProjectFormatError';
    this.code = code;
  }
}

export const TIEFLING_COMPAT_DEFAULTS = {
  depthMapSize: 1024,
  sensitivity: 0.5,
  expansionRadius: 7,
} as const;

export const DEFAULT_PARALLAX: ParallaxSettings = {
  cameraMovement: CAMERA_MOVEMENT_DEFAULT,
  focusDepth: CAMERA_MOVEMENT_DEFAULT,
  sensitivity: TIEFLING_COMPAT_DEFAULTS.sensitivity,
  sensitivityX: 1,
  sensitivityY: 1,
  offsetX: 0,
  offsetY: 0,
  edgePreservation: 0.6,
  meshDepth: 1,
  renderQuality: 'high',
  depthMapSize: TIEFLING_COMPAT_DEFAULTS.depthMapSize,
  expansionRadius: TIEFLING_COMPAT_DEFAULTS.expansionRadius,
  maskAwareExpansion: true,
  edgeAwareSmoothing: false,
  idleMotion: false,
  depthPreview: 'raw',
  viewZoom: 1,
  stereoMode: 'full',
  stereoStrength: STEREO_LIMITS.defaultStrength,
  stereoSwapEyes: false,
  shaderMode: 'tiefling-compat',
};

export const VIEW_ZOOM_LIMITS = { min: 0.25, max: 8, step: 0.01 } as const;

export const PARALLAX_LIMITS = {
  cameraMovement: [0, 0.5] as const,
  focusDepth: [0, 1] as const,
  sensitivity: [0, 5] as const,
  sensitivityXY: [-3, 3] as const,
  offset: [-1, 1] as const,
  edgePreservation: [0, 1] as const,
  meshDepth: [0.05, 4] as const,
  viewZoom: [VIEW_ZOOM_LIMITS.min, VIEW_ZOOM_LIMITS.max] as const,
  stereoStrength: [STEREO_LIMITS.strengthMin, STEREO_LIMITS.strengthMax] as const,
  expansionRadius: [0, MAX_EXPANSION_RADIUS] as const,
  depthMapSizes: [504, 512, 768, 1024],
  qualities: Object.keys(RENDER_QUALITY_RESOLUTION) as RenderQuality[],
} as const;

// Must accommodate a legal 32 MP source/project: source base64 + 8-bit depth
// + float32 raw depth + confidence map can exceed 300M base64 characters, and
// real full-resolution reconstructed scenes can reach ~392M JSON characters.
// Keep below Chromium/V8's ~512 MB single-string limit so saved files stay parseable.
const MAX_PROJECT_CHARS = 480 * 1024 * 1024;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function numberIn(v: unknown, min: number, max: number, fallback: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return fallback;
  return Math.min(max, Math.max(min, v));
}

function boolOr(v: unknown, fallback: boolean): boolean {
  return typeof v === 'boolean' ? v : fallback;
}

export function sanitizeParallax(input: unknown): ParallaxSettings {
  const src = isRecord(input) ? input : {};
  const base = sanitizeParallaxSettings(src as Partial<ParallaxMathSettings>);
  const quality =
    typeof src.renderQuality === 'string' && Object.prototype.hasOwnProperty.call(RENDER_QUALITY_RESOLUTION, src.renderQuality)
      ? (src.renderQuality as RenderQuality)
      : DEFAULT_PARALLAX.renderQuality;
  const preview = src.depthPreview === 'expanded' || src.depthPreview === 'diff' || src.depthPreview === 'raw' ? src.depthPreview : 'raw';
  const depthMapSize =
    typeof src.depthMapSize === 'number' && (PARALLAX_LIMITS.depthMapSizes as readonly number[]).includes(src.depthMapSize)
      ? src.depthMapSize
      : DEFAULT_PARALLAX.depthMapSize;
  return {
    ...base,
    focusDepth: input && isRecord(input) && typeof input.focusDepth === 'number' ? base.focusDepth : base.cameraMovement,
    renderQuality: quality,
    depthMapSize,
    expansionRadius: Math.round(numberIn(src.expansionRadius, 0, MAX_EXPANSION_RADIUS, DEFAULT_PARALLAX.expansionRadius)),
    maskAwareExpansion: boolOr(src.maskAwareExpansion, true),
    edgeAwareSmoothing: boolOr(src.edgeAwareSmoothing, false),
    idleMotion: boolOr(src.idleMotion, false),
    depthPreview: preview,
    viewZoom: numberIn(src.viewZoom, VIEW_ZOOM_LIMITS.min, VIEW_ZOOM_LIMITS.max, DEFAULT_PARALLAX.viewZoom),
    stereoMode: sanitizeStereoDisplayMode(src.stereoMode),
    stereoStrength: sanitizeStereoStrength(src.stereoStrength),
    stereoSwapEyes: src.stereoSwapEyes === true,
    shaderMode: src.shaderMode === 'enhanced' ? 'enhanced' : 'tiefling-compat',
  };
}

export function sanitizeExportPrefs(input: unknown): ExportPrefs {
  const src = isRecord(input) ? input : {};
  const format: ExportFormat =
    src.format === 'jpeg' ||
    src.format === 'webp' ||
    src.format === 'depth-png' ||
    src.format === 'glb' ||
    src.format === 'ora' ||
    src.format === 'png'
      ? src.format
      : 'png';
  const preset: ExportResolutionPreset =
    src.resolutionPreset === '50' || src.resolutionPreset === '150' || src.resolutionPreset === '200' || src.resolutionPreset === 'custom'
      ? src.resolutionPreset
      : '100';
  return {
    format,
    scope: src.scope === 'front' ? 'front' : 'current',
    background: src.background === 'solid' ? 'solid' : 'transparent',
    color: typeof src.color === 'string' && /^#[0-9a-f]{6}$/i.test(src.color) ? src.color : '#ffffff',
    quality: clampNum(numberIn(src.quality, 0.1, 1, 0.92), 0.1, 1),
    resolutionPreset: preset,
    customWidth: Math.round(numberIn(src.customWidth, 1, 8192, 1024)),
    customHeight: Math.round(numberIn(src.customHeight, 1, 8192, 1024)),
    lockAspect: src.lockAspect !== false,
    depthSource: src.depthSource === 'expanded' ? 'expanded' : 'raw',
  };
}

function clampNum(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

export function sanitizeOrbitSettings(input: unknown): OrbitSettings {
  const src = isRecord(input) ? input : {};
  return sanitizeOrbit(src as Partial<OrbitSettings>);
}

export function buildManifest(state: {
  name: string;
  source: SourceAsset;
  depthRaw: DepthAsset | null;
  rendererMode: RendererMode;
  exactFront: boolean;
  parallax: ParallaxSettings;
  orbit: OrbitSettings;
  exportPrefs?: ExportPrefs;
  maskEdited?: Uint8Array | null;
  workingDepth?: Uint8Array | null;
  scene?: LayerScene;
  editorMode?: string;
  selectedLayerId?: string;
  selectedNodeIds?: string[];
  theme: ThemeMode;
}): ProjectManifest {
  const { source, depthRaw } = state;
  return {
    format: PROJECT_FORMAT,
    schemaVersion: PROJECT_SCHEMA_VERSION,
    appVersion: APP_VERSION,
    savedAt: new Date().toISOString(),
    name: state.name,
    source: {
      name: source.name,
      mime: source.mime,
      width: source.width,
      height: source.height,
      byteLength: source.bytes.length,
      sha256: source.sha256,
      bytesBase64: bytesToBase64(source.bytes),
    },
    depth: depthRaw
      ? {
          width: depthRaw.width,
          height: depthRaw.height,
          sha256: '',
          dataBase64: bytesToBase64(depthRaw.data),
          rawFloatBase64: depthRaw.rawFloat
            ? bytesToBase64(new Uint8Array(depthRaw.rawFloat.buffer, depthRaw.rawFloat.byteOffset, depthRaw.rawFloat.byteLength))
            : null,
          confidenceBase64: depthRaw.confidence ? bytesToBase64(depthRaw.confidence) : null,
          confidenceSha256: null,
          metadata: { ...depthRaw.metadata },
        }
      : null,
    rendererMode: state.rendererMode,
    exactFront: state.exactFront,
    parallax: state.parallax,
    orbit: state.orbit,
    exportPrefs: state.exportPrefs,
    editing: {
      maskBase64: state.maskEdited ? uint8ToBase64(state.maskEdited) : null,
      maskSha256: null,
      workingDepthBase64: state.workingDepth ? uint8ToBase64(state.workingDepth) : null,
      workingDepthSha256: null,
      sceneSha256: null,
      scene: serializeScene(state.scene ?? createDefaultScene()),
      editorMode: state.editorMode,
      selectedLayerId: state.selectedLayerId,
      selectedNodeIds: state.selectedNodeIds,
    },
    theme: state.theme,
  };
}

/** Async because depth hash + source hash verification use WebCrypto. */
export async function serializeProject(state: Parameters<typeof buildManifest>[0]): Promise<string> {
  const manifest = buildManifest(state);
  if (manifest.depth) {
    manifest.depth.sha256 = await sha256Hex(base64ToBytes(manifest.depth.dataBase64));
    if (manifest.depth.rawFloatBase64) {
      manifest.depth.rawFloatSha256 = await sha256Hex(base64ToBytes(manifest.depth.rawFloatBase64));
    }
    if (manifest.depth.confidenceBase64) {
      manifest.depth.confidenceSha256 = await sha256Hex(base64ToBytes(manifest.depth.confidenceBase64));
    }
  }
  if (manifest.editing) {
    if (manifest.editing.maskBase64) manifest.editing.maskSha256 = await sha256Hex(base64ToBytes(manifest.editing.maskBase64));
    if (manifest.editing.workingDepthBase64)
      manifest.editing.workingDepthSha256 = await sha256Hex(base64ToBytes(manifest.editing.workingDepthBase64));
    manifest.editing.sceneSha256 = await sha256Hex(new TextEncoder().encode(JSON.stringify(manifest.editing.scene)));
  }
  const text = JSON.stringify(manifest);
  if (text.length > MAX_PROJECT_CHARS) {
    throw new ProjectFormatError(
      'TOO_LARGE',
      'Project file would exceed the supported size and could not be reopened; reduce layers or artwork resolution.',
    );
  }
  return text;
}

import type { AnimationBundle } from '../animation/persistence';

export interface ParsedProject {
  manifest: Omit<ProjectManifest, 'source' | 'depth' | 'editing'> & {
    animation?: AnimationBundle | null;
    source: Omit<ProjectManifest['source'], 'bytesBase64'> & { bytes: Uint8Array };
    depth: {
      width: number;
      height: number;
      sha256: string;
      data: Uint8Array;
      rawFloat: Float32Array | null;
      confidence: Uint8Array | null;
      metadata: DepthMetadata;
    } | null;
    exportPrefs: ExportPrefs;
    editing: {
      mask: Uint8Array | null;
      workingDepth: Uint8Array | null;
      scene: LayerScene;
      editorMode?: string;
      selectedLayerId?: string;
      selectedNodeIds?: string[];
    };
    schemaMigratedFrom?: number;
  };
}

// helper for uint8->base64 without pulling editing-specific wrappers into callers
function uint8ToBase64(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(out);
}

/**
 * Parse and validate project JSON without executing anything from it.
 * Verifies source hash and depth hash; rejects unknown newer schema versions.
 */
export async function parseProject(text: string): Promise<ParsedProject> {
  if (typeof text !== 'string' || text.length === 0) throw new ProjectFormatError('INVALID_JSON', 'Project file is empty.');
  if (text.length > MAX_PROJECT_CHARS) throw new ProjectFormatError('TOO_LARGE', 'Project file exceeds the supported size.');
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new ProjectFormatError('INVALID_JSON', 'Project file is not valid JSON.');
  }
  if (!isRecord(raw)) throw new ProjectFormatError('INVALID_MANIFEST', 'Project manifest must be an object.');
  if (raw.format !== PROJECT_FORMAT) throw new ProjectFormatError('INVALID_MANIFEST', 'Not a FabPoser project file.');
  if (typeof raw.schemaVersion !== 'number' || !Number.isInteger(raw.schemaVersion) || raw.schemaVersion < 1) {
    throw new ProjectFormatError('INVALID_MANIFEST', 'Project schema version is missing or invalid.');
  }
  if (raw.schemaVersion > PROJECT_SCHEMA_VERSION) {
    throw new ProjectFormatError(
      'UNSUPPORTED_VERSION',
      `This project uses schema v${raw.schemaVersion}, newer than this version of FabPoser supports (v${PROJECT_SCHEMA_VERSION}). Update FabPoser to open it safely.`,
    );
  }
  const projectVersion = raw.schemaVersion; // v1 files are migrated on load (raw float/export prefs optional)
  if (!isRecord(raw.source)) throw new ProjectFormatError('INVALID_MANIFEST', 'Project source asset is missing.');
  const src = raw.source;
  const width = Number(src.width);
  const height = Number(src.height);
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width <= 0 ||
    height <= 0 ||
    width > 8192 ||
    height > 8192 ||
    width * height > 32_000_000
  ) {
    throw new ProjectFormatError('INVALID_ASSET', 'Project source dimensions are invalid or exceed limits.');
  }
  if (typeof src.bytesBase64 !== 'string' || typeof src.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(src.sha256)) {
    throw new ProjectFormatError('INVALID_MANIFEST', 'Project source metadata is incomplete.');
  }
  let bytes: Uint8Array;
  try {
    bytes = base64ToBytes(src.bytesBase64);
  } catch {
    throw new ProjectFormatError('INVALID_ASSET', 'Project source bytes are not valid base64.');
  }
  if (bytes.length === 0 || bytes.length > 128 * 1024 * 1024)
    throw new ProjectFormatError('TOO_LARGE', 'Project source asset exceeds limits.');
  const actualHash = await sha256Hex(bytes);
  if (actualHash !== src.sha256) {
    throw new ProjectFormatError(
      'HASH_MISMATCH',
      'Source image hash does not match the project manifest. The file may be corrupt or was modified.',
    );
  }

  let depth: ParsedProject['manifest']['depth'] = null;
  if (raw.depth !== null && raw.depth !== undefined) {
    if (!isRecord(raw.depth)) throw new ProjectFormatError('INVALID_MANIFEST', 'Depth asset entry is invalid.');
    const d = raw.depth;
    const dw = Number(d.width);
    const dh = Number(d.height);
    if (!Number.isInteger(dw) || !Number.isInteger(dh) || dw <= 0 || dh <= 0 || dw > 8192 || dh > 8192 || dw * dh > 32_000_000) {
      throw new ProjectFormatError('INVALID_ASSET', 'Project depth dimensions are invalid or exceed limits.');
    }
    if (typeof d.dataBase64 !== 'string' || typeof d.sha256 !== 'string')
      throw new ProjectFormatError('INVALID_MANIFEST', 'Project depth data is missing.');
    let data: Uint8Array;
    try {
      data = base64ToBytes(d.dataBase64);
    } catch {
      throw new ProjectFormatError('INVALID_ASSET', 'Project depth data is not valid base64.');
    }
    if (data.length !== dw * dh)
      throw new ProjectFormatError('INVALID_ASSET', 'Project depth buffer length does not match its dimensions.');
    const depthHash = await sha256Hex(data);
    if (depthHash !== d.sha256) throw new ProjectFormatError('HASH_MISMATCH', 'Depth map hash does not match the project manifest.');
    const meta = isRecord(d.metadata) ? d.metadata : {};
    let rawFloat: Float32Array | null = null;
    if (typeof d.rawFloatBase64 === 'string' && d.rawFloatBase64.length > 0) {
      let fb: Uint8Array;
      try {
        fb = base64ToBytes(d.rawFloatBase64);
      } catch {
        throw new ProjectFormatError('INVALID_ASSET', 'Project raw float depth is not valid base64.');
      }
      if (fb.byteLength !== dw * dh * 4) throw new ProjectFormatError('INVALID_ASSET', 'Project raw float depth length mismatch.');
      const rawHashValid = typeof d.rawFloatSha256 === 'string' && /^[0-9a-f]{64}$/.test(d.rawFloatSha256);
      if (projectVersion >= 2 && !rawHashValid) {
        throw new ProjectFormatError('INVALID_MANIFEST', 'Project raw float depth is missing its integrity hash.');
      }
      if (rawHashValid) {
        const fh = await sha256Hex(fb);
        if (fh !== d.rawFloatSha256)
          throw new ProjectFormatError('HASH_MISMATCH', 'Raw float depth hash does not match the project manifest.');
      }
      const copy = new Uint8Array(fb.byteLength);
      copy.set(fb);
      rawFloat = new Float32Array(copy.buffer);
    }
    let confidence: Uint8Array | null = null;
    if (typeof d.confidenceBase64 === 'string' && d.confidenceBase64.length > 0) {
      try {
        confidence = base64ToBytes(d.confidenceBase64);
      } catch {
        throw new ProjectFormatError('INVALID_ASSET', 'Project confidence map is not valid base64.');
      }
      if (confidence.length !== dw * dh) throw new ProjectFormatError('INVALID_ASSET', 'Project confidence map length mismatch.');
      const confHashValid = typeof d.confidenceSha256 === 'string' && /^[0-9a-f]{64}$/.test(d.confidenceSha256);
      if (projectVersion >= 2 && !confHashValid) {
        throw new ProjectFormatError('INVALID_MANIFEST', 'Project confidence map is missing its integrity hash.');
      }
      if (confHashValid) {
        const ch = await sha256Hex(confidence);
        if (ch !== d.confidenceSha256)
          throw new ProjectFormatError('HASH_MISMATCH', 'Confidence map hash does not match the project manifest.');
      }
    }
    const numOrNull = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
    const strOrNull = (v: unknown): string | null => (typeof v === 'string' ? v.slice(0, 2000) : null);
    const timings = isRecord(meta.timings)
      ? {
          fetchMs: numOrNull(meta.timings.fetchMs) ?? 0,
          hashMs: numOrNull(meta.timings.hashMs) ?? 0,
          sessionMs: numOrNull(meta.timings.sessionMs) ?? 0,
          inferenceMs: numOrNull(meta.timings.inferenceMs) ?? 0,
          postprocessMs: numOrNull(meta.timings.postprocessMs) ?? 0,
          totalMs: numOrNull(meta.timings.totalMs) ?? 0,
        }
      : null;
    depth = {
      width: dw,
      height: dh,
      sha256: d.sha256,
      data,
      rawFloat,
      confidence,
      metadata: {
        source: meta.source === 'model' ? 'model' : 'custom',
        modelId: strOrNull(meta.modelId),
        modelSha256: strOrNull(meta.modelSha256),
        provider: meta.provider === 'webgpu' || meta.provider === 'wasm' ? meta.provider : null,
        durationMs: numOrNull(meta.durationMs),
        mapSize: numOrNull(meta.mapSize),
        colorMapConverted: meta.colorMapConverted === true,
        note: strOrNull(meta.note),
        family: meta.family === 'da2' || meta.family === 'da3' ? meta.family : null,
        precision: strOrNull(meta.precision),
        artifactId: strOrNull(meta.artifactId),
        inputSize: numOrNull(meta.inputSize),
        inferenceWidth: numOrNull(meta.inferenceWidth),
        inferenceHeight: numOrNull(meta.inferenceHeight),
        outputWidth: numOrNull(meta.outputWidth) ?? dw,
        outputHeight: numOrNull(meta.outputHeight) ?? dh,
        tensorInput: strOrNull(meta.tensorInput),
        tensorOutput: strOrNull(meta.tensorOutput),
        inputDims: Array.isArray(meta.inputDims) ? meta.inputDims.filter((n): n is number => typeof n === 'number') : null,
        outputDims: Array.isArray(meta.outputDims) ? meta.outputDims.filter((n): n is number => typeof n === 'number') : null,
        providerNote: strOrNull(meta.providerNote),
        webgpuAttempted: typeof meta.webgpuAttempted === 'boolean' ? meta.webgpuAttempted : null,
        webgpuFailure: strOrNull(meta.webgpuFailure),
        confidenceAvailable: meta.confidenceAvailable === true,
        timings,
        bitDepth: meta.bitDepth === 16 ? 16 : 8,
      },
    };
  }

  let editing: ParsedProject['manifest']['editing'] = {
    mask: null,
    workingDepth: null,
    scene: createDefaultScene(),
    editorMode: undefined,
    selectedLayerId: 'source',
  };
  if (isRecord(raw.editing)) {
    const e = raw.editing;
    const parsePlane = async (b64Key: string, hashKey: string, label: string): Promise<Uint8Array | null> => {
      const b64 = e[b64Key];
      if (b64 === null || b64 === undefined || b64 === '') return null;
      if (typeof b64 !== 'string') throw new ProjectFormatError('INVALID_ASSET', `Project ${label} is not a string.`);
      let plane: Uint8Array;
      try {
        plane = base64ToBytes(b64);
      } catch {
        throw new ProjectFormatError('INVALID_ASSET', `Project ${label} is not valid base64.`);
      }
      if (plane.length !== width * height)
        throw new ProjectFormatError('INVALID_ASSET', `Project ${label} length does not match the source dimensions.`);
      const hash = e[hashKey];
      const hashValid = typeof hash === 'string' && /^[0-9a-f]{64}$/.test(hash);
      if (projectVersion >= 3 && !hashValid)
        throw new ProjectFormatError('INVALID_MANIFEST', `Project ${label} is missing its integrity hash.`);
      if (hashValid) {
        const actual = await sha256Hex(plane);
        if (actual !== hash) throw new ProjectFormatError('HASH_MISMATCH', `Project ${label} hash does not match the manifest.`);
      }
      return plane;
    };
    let scene;
    try {
      scene = sanitizeScene(e.scene, width, height, { strict: true });
    } catch (err) {
      throw new ProjectFormatError('INVALID_ASSET', `Project scene graph is invalid: ${err instanceof Error ? err.message : String(err)}`);
    }
    for (const layer of scene.layers) {
      const st = layer.seeThrough;
      if (!st) continue;
      if (st.sourceSha256 !== src.sha256) {
        throw new ProjectFormatError('INVALID_MANIFEST', 'See-through layer provenance source hash does not match this project source.');
      }
      if (st.upstreamRepository !== SEETHROUGH_UPSTREAM_REPOSITORY || st.upstreamRevision !== SEETHROUGH_UPSTREAM_REVISION) {
        throw new ProjectFormatError('INVALID_MANIFEST', 'See-through layer provenance upstream revision is not pinned.');
      }
      const quant = st.quantization as SeeThroughQuantizationMode;
      const expected = SEETHROUGH_MODEL_REVISIONS[quant];
      if (!expected || st.modelRevisions.length !== 2 || !Object.values(expected).every((rev) => st.modelRevisions.includes(rev))) {
        throw new ProjectFormatError(
          'INVALID_MANIFEST',
          'See-through layer provenance model revisions do not match the pinned quantization mode.',
        );
      }
    }
    // Verify per-layer asset ownership hashes (v0.6.1): raw imports and edited assets.
    for (const layer of scene.layers) {
      const refs = layer.assetRefs;
      if (!refs) continue;
      const check = async (label: string, expected: string | undefined, actualBytes: Uint8Array | null | undefined) => {
        if (!expected) return;
        if (!actualBytes) throw new ProjectFormatError('HASH_MISMATCH', `Layer “${layer.name}” ${label} asset is missing.`);
        const actual = await sha256Hex(actualBytes);
        if (actual !== expected) throw new ProjectFormatError('HASH_MISMATCH', `Layer “${layer.name}” ${label} asset hash does not match.`);
      };
      if (refs.originalImage?.sha256) {
        if (layer.derivedRgba) await check('original image', refs.originalImage.sha256, layer.derivedRgba);
        else if (refs.originalImage.id === 'source') await check('original source image', refs.originalImage.sha256, bytes);
      }
      // Derived RGBA layers verify effective alpha (image alpha × mask). Manual cutouts own their
      // matte mask; the immutable source asset hash covers source alpha.
      const usesDerivedImage = Boolean(layer.derivedRgba);
      if (refs.originalAlpha?.sha256) {
        await check(
          'original alpha',
          refs.originalAlpha.sha256,
          usesDerivedImage ? layerOriginalAlpha(layer, new Uint8Array(0), width, height) : layerOriginalMask(layer),
        );
      }
      if (refs.originalMask?.sha256) await check('original mask', refs.originalMask.sha256, layerOriginalMask(layer));
      if (refs.originalMask === null && layerOriginalMask(layer) !== null) {
        throw new ProjectFormatError('INVALID_MANIFEST', `Layer “${layer.name}” originalMask ref is null but raw mask data exists.`);
      }
      if (refs.rawDepth?.sha256) await check('raw layer depth', refs.rawDepth.sha256, layerOriginalDepth(layer));
      if (refs.rawDepth === null && layerOriginalDepth(layer) !== null) {
        throw new ProjectFormatError('INVALID_MANIFEST', `Layer “${layer.name}” rawDepth ref is null but raw depth data exists.`);
      }
      if (refs.alphaEdited === true) {
        const expected = refs.editedAlpha?.sha256;
        if (!expected || !layerHasOwnedFlag(layer, 'rawMask')) {
          throw new ProjectFormatError('INVALID_MANIFEST', `Layer “${layer.name}” edited alpha metadata is incomplete.`);
        }
        await check('edited alpha', expected, usesDerivedImage ? layerEffectiveAlpha(layer, new Uint8Array(0), width, height) : layer.mask);
      } else if (refs.editedAlpha?.sha256) {
        throw new ProjectFormatError('INVALID_MANIFEST', `Layer “${layer.name}” carries edited alpha refs while alphaEdited is false.`);
      }
      if (refs.depthEdited === true) {
        const expected = refs.editedDepth?.sha256;
        if (!expected || !layerHasOwnedFlag(layer, 'rawLayerDepth') || !layer.layerDepth) {
          throw new ProjectFormatError('INVALID_MANIFEST', `Layer “${layer.name}” edited depth metadata is incomplete.`);
        }
        await check('edited depth', expected, layer.layerDepth);
      } else if (refs.editedDepth?.sha256) {
        throw new ProjectFormatError('INVALID_MANIFEST', `Layer “${layer.name}” carries edited depth refs while depthEdited is false.`);
      }
    }
    const sceneHash = e.sceneSha256;
    const sceneHashValid = typeof sceneHash === 'string' && /^[0-9a-f]{64}$/.test(sceneHash);
    if (projectVersion >= 3 && !sceneHashValid) {
      throw new ProjectFormatError('INVALID_MANIFEST', 'Project scene graph is missing its integrity hash.');
    }
    if (sceneHashValid) {
      const actualSceneHash = await sha256Hex(new TextEncoder().encode(JSON.stringify(serializeScene(scene))));
      if (actualSceneHash !== sceneHash) {
        let legacyOk = false;
        if (projectVersion < 4) {
          const legacyHash = await sha256Hex(new TextEncoder().encode(JSON.stringify(serializeSceneLegacyV3(scene))));
          legacyOk = legacyHash === sceneHash;
        }
        if (!legacyOk) {
          throw new ProjectFormatError('HASH_MISMATCH', 'Project scene graph hash does not match the manifest.');
        }
      }
    }
    editing = {
      mask: await parsePlane('maskBase64', 'maskSha256', 'mask'),
      workingDepth: await parsePlane('workingDepthBase64', 'workingDepthSha256', 'working depth'),
      scene,
      editorMode:
        e.editorMode === 'camera' ||
        e.editorMode === 'mask' ||
        e.editorMode === 'depth' ||
        e.editorMode === 'layers' ||
        e.editorMode === 'layer' ||
        e.editorMode === 'reconstruct'
          ? e.editorMode
          : undefined,
      selectedLayerId: typeof e.selectedLayerId === 'string' ? e.selectedLayerId : undefined,
      selectedNodeIds: Array.isArray(e.selectedNodeIds)
        ? e.selectedNodeIds.filter(
            (id): id is string =>
              typeof id === 'string' && (scene.layers.some((l) => l.id === id) || (scene.groups ?? []).some((g) => g.id === id)),
          )
        : undefined,
    };
    if (editing.selectedLayerId && !editing.scene.layers.some((l) => l.id === editing.selectedLayerId)) editing.selectedLayerId = 'source';
    const parsedIds = Array.from(new Set(editing.selectedNodeIds ?? []));
    if (parsedIds.length === 0) {
      editing.selectedNodeIds = [editing.selectedLayerId ?? 'source'];
    } else {
      editing.selectedNodeIds = parsedIds;
      if (!editing.selectedLayerId || !parsedIds.includes(editing.selectedLayerId)) {
        const primaryLayer =
          scene.layers.find((l) => parsedIds.includes(l.id)) ??
          (() => {
            const selectedGroup = parsedIds.find((id) => parsedIds.includes(id) && (scene.groups ?? []).some((g) => g.id === id));
            return selectedGroup ? scene.layers.find((l) => l.groupId === selectedGroup) : undefined;
          })();
        editing.selectedLayerId = primaryLayer?.id ?? 'source';
      }
    }
  }

  const rendererMode: RendererMode = raw.rendererMode === 'orbit' ? 'orbit' : 'tiefling';
  const theme: ThemeMode = sanitizeTheme(raw.theme);
  const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim().slice(0, 120) : 'Untitled project';
  const srcName = typeof src.name === 'string' && src.name.trim() ? src.name.trim().slice(0, 200) : 'source.png';
  const srcMime = typeof src.mime === 'string' ? src.mime.slice(0, 80) : 'image/png';
  return {
    manifest: {
      format: PROJECT_FORMAT,
      schemaVersion: raw.schemaVersion,
      appVersion: typeof raw.appVersion === 'string' ? raw.appVersion.slice(0, 40) : 'unknown',
      savedAt: typeof raw.savedAt === 'string' ? raw.savedAt.slice(0, 40) : '',
      name,
      source: { name: srcName, mime: srcMime, width, height, byteLength: bytes.length, sha256: src.sha256, bytes },
      depth,
      rendererMode,
      exactFront: raw.exactFront === true,
      parallax: sanitizeParallax(raw.parallax),
      orbit: sanitizeOrbitSettings(raw.orbit),
      exportPrefs: sanitizeExportPrefs(raw.exportPrefs),
      editing,
      theme,
      schemaMigratedFrom: projectVersion < PROJECT_SCHEMA_VERSION ? projectVersion : undefined,
    },
  };
}

export { DEFAULT_ORBIT };
