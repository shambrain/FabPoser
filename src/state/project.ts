// Versioned FabPoser project format (schema v1) with strict validation.
// Source bytes are stored verbatim (base64) together with their SHA-256 and
// verified on load; derived assets (raw depth) carry their own hash.

import { base64ToBytes, bytesToBase64 } from '../lib/base64';
import { sha256Hex } from '../lib/sha256';
import { MAX_EXPANSION_RADIUS } from '../lib/depth';
import { MODEL_INPUT_SIZES } from '../lib/preprocess';
import { sanitizeParallaxSettings, type ParallaxMathSettings, CAMERA_MOVEMENT_DEFAULT } from '../renderer/tiefling-compat/parallaxMath';
import { DEFAULT_ORBIT, sanitizeOrbit, type OrbitSettings } from '../renderer/orbitCamera';
import { RENDER_QUALITY_RESOLUTION, type RenderQuality } from '../renderer/depthMesh';

export const APP_VERSION = '0.2.0';
export const PROJECT_FORMAT = 'fabposer-project';
export const PROJECT_SCHEMA_VERSION = 1;

export type RendererMode = 'tiefling' | 'orbit';
export type DepthPreviewMode = 'raw' | 'expanded' | 'diff';
export type ThemeMode = 'dark' | 'light';

export interface ParallaxSettings extends ParallaxMathSettings {
  renderQuality: RenderQuality;
  depthMapSize: number;
  expansionRadius: number;
  maskAwareExpansion: boolean;
  edgeAwareSmoothing: boolean;
  idleMotion: boolean;
  depthPreview: DepthPreviewMode;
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
}

export interface DepthAsset {
  width: number;
  height: number;
  data: Uint8Array;
  metadata: DepthMetadata;
}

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
    metadata: DepthMetadata;
  } | null;
  rendererMode: RendererMode;
  exactFront: boolean;
  parallax: ParallaxSettings;
  orbit: OrbitSettings;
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

export const DEFAULT_PARALLAX: ParallaxSettings = {
  cameraMovement: CAMERA_MOVEMENT_DEFAULT,
  focusDepth: CAMERA_MOVEMENT_DEFAULT,
  sensitivity: 1,
  sensitivityX: 1,
  sensitivityY: 1,
  offsetX: 0,
  offsetY: 0,
  edgePreservation: 0.6,
  meshDepth: 1,
  renderQuality: 'high',
  depthMapSize: 512,
  expansionRadius: 4,
  maskAwareExpansion: true,
  edgeAwareSmoothing: false,
  idleMotion: false,
  depthPreview: 'raw',
};

export const PARALLAX_LIMITS = {
  cameraMovement: [0, 0.5] as const,
  focusDepth: [0, 1] as const,
  sensitivity: [0, 5] as const,
  sensitivityXY: [-3, 3] as const,
  offset: [-1, 1] as const,
  edgePreservation: [0, 1] as const,
  meshDepth: [0.05, 4] as const,
  expansionRadius: [0, MAX_EXPANSION_RADIUS] as const,
  depthMapSizes: [...MODEL_INPUT_SIZES],
  qualities: Object.keys(RENDER_QUALITY_RESOLUTION) as RenderQuality[],
} as const;

const MAX_PROJECT_CHARS = 160 * 1024 * 1024; // 160M chars base64 guard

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
    typeof src.renderQuality === 'string' && src.renderQuality in RENDER_QUALITY_RESOLUTION
      ? (src.renderQuality as RenderQuality)
      : DEFAULT_PARALLAX.renderQuality;
  const preview = src.depthPreview === 'expanded' || src.depthPreview === 'diff' || src.depthPreview === 'raw' ? src.depthPreview : 'raw';
  const depthMapSize =
    typeof src.depthMapSize === 'number' && (MODEL_INPUT_SIZES as readonly number[]).includes(src.depthMapSize)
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
  };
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
          metadata: { ...depthRaw.metadata },
        }
      : null,
    rendererMode: state.rendererMode,
    exactFront: state.exactFront,
    parallax: state.parallax,
    orbit: state.orbit,
    theme: state.theme,
  };
}

/** Async because depth hash + source hash verification use WebCrypto. */
export async function serializeProject(state: Parameters<typeof buildManifest>[0]): Promise<string> {
  const manifest = buildManifest(state);
  if (manifest.depth) {
    manifest.depth.sha256 = await sha256Hex(base64ToBytes(manifest.depth.dataBase64));
  }
  return JSON.stringify(manifest);
}

export interface ParsedProject {
  manifest: Omit<ProjectManifest, 'source' | 'depth'> & {
    source: Omit<ProjectManifest['source'], 'bytesBase64'> & { bytes: Uint8Array };
    depth: {
      width: number;
      height: number;
      sha256: string;
      data: Uint8Array;
      metadata: DepthMetadata;
    } | null;
  };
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
    if (!Number.isInteger(dw) || !Number.isInteger(dh) || dw <= 0 || dh <= 0 || dw > 8192 || dh > 8192 || dw * dh > 16_000_000) {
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
    depth = {
      width: dw,
      height: dh,
      sha256: d.sha256,
      data,
      metadata: {
        source: meta.source === 'model' ? 'model' : 'custom',
        modelId: typeof meta.modelId === 'string' ? meta.modelId : null,
        modelSha256: typeof meta.modelSha256 === 'string' ? meta.modelSha256 : null,
        provider: meta.provider === 'webgpu' || meta.provider === 'wasm' ? meta.provider : null,
        durationMs: typeof meta.durationMs === 'number' && Number.isFinite(meta.durationMs) ? meta.durationMs : null,
        mapSize: typeof meta.mapSize === 'number' && Number.isFinite(meta.mapSize) ? meta.mapSize : null,
        colorMapConverted: meta.colorMapConverted === true,
        note: typeof meta.note === 'string' ? meta.note.slice(0, 400) : null,
      },
    };
  }

  const rendererMode: RendererMode = raw.rendererMode === 'orbit' ? 'orbit' : 'tiefling';
  const theme: ThemeMode = raw.theme === 'light' ? 'light' : 'dark';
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
      theme,
    },
  };
}

export { DEFAULT_ORBIT };
