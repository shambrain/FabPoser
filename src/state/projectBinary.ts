// Versioned binary FabPoser project container (schema v5).
//
// Layout (all integers little-endian):
//   bytes 0..7   magic "FPOSBIN1"
//   bytes 8..11  container version (1)
//   bytes 12..15 flags (must be 0)
//   bytes 16..23 uint64 manifest UTF-8 byte length (bounded <= 4 MiB)
//   bytes 24..   manifest JSON (compact, no binary payloads/base64)
//   then         concatenated content-addressed binary assets in manifest order
//
// The manifest references assets by SHA-256 only. Binary payloads (source
// bytes, depth, masks, scene RGBA/depth buffers) are stored independently and
// deduplicated by content hash. Containers contain no compressed payloads; the
// embedded source image is decoded separately with a bounded inflater and its
// decoded dimensions must match the manifest.
import { sha256Hex } from '../lib/sha256';
import { sanitizeTheme } from '../theme/themes';
import type { OrbitSettings } from '../renderer/orbitCamera';
import {
  APP_VERSION,
  DEFAULT_EXPORT_PREFS,
  PROJECT_FORMAT,
  ProjectFormatError,
  sanitizeExportPrefs,
  sanitizeOrbitSettings,
  sanitizeParallax,
  type DepthAsset,
  type DepthMetadata,
  type ExportPrefs,
  type ParallaxSettings,
  type ParsedProject,
  type RendererMode,
  type SourceAsset,
  type ThemeMode,
  parseProject,
} from './project';
import { createDefaultScene, sanitizeScene, serializeSceneBinary, type LayerScene } from './editing';
import {
  AnimationPersistenceError,
  parseAnimationFromContainer,
  serializeAnimationForContainer,
  type AnimationBundle,
  type BinaryAnimationManifest,
} from '../animation/persistence';
import { layerEffectiveAlpha, layerHasOwnedFlag, layerOriginalAlpha, layerOriginalDepth, layerOriginalMask } from './layerEditing';
import {
  SEETHROUGH_MODEL_REVISIONS,
  SEETHROUGH_UPSTREAM_REPOSITORY,
  SEETHROUGH_UPSTREAM_REVISION,
  type SeeThroughQuantizationMode,
} from '../models/seeThrough';

export const PROJECT_CONTAINER_MAGIC = 'FPOSBIN1';
export const PROJECT_CONTAINER_VERSION = 1;
export const PROJECT_BINARY_SCHEMA_VERSION = 5;
export const PROJECT_CONTAINER_HEADER_BYTES = 24;
export const PROJECT_CONTAINER_MAX_MANIFEST_BYTES = 4 * 1024 * 1024;
export const PROJECT_CONTAINER_MAX_ASSETS = 512;
export const PROJECT_CONTAINER_MAX_ASSET_BYTES = 128 * 1024 * 1024;
export const PROJECT_CONTAINER_MAX_TOTAL_ASSET_BYTES = 1024 * 1024 * 1024;
export const PROJECT_CONTAINER_MAX_JSON_DEPTH = 32;
/**
 * Legacy JSON v1-v4 projects remain readable up to this bound (real 392 MB v4 project included).
 * 448 MiB stays 64 MiB below V8's 536,870,888-char max string length and leaves ~74 MiB
 * over the real 392 MB project while rejecting larger legacy inputs before decode.
 */
export const PROJECT_LEGACY_JSON_MAX_BYTES = 448 * 1024 * 1024;

export interface BinaryProjectAssetDescriptor {
  sha256: string;
  bytes: number;
}

export interface BinaryProjectManifest {
  format: typeof PROJECT_FORMAT;
  schemaVersion: typeof PROJECT_BINARY_SCHEMA_VERSION;
  container: { format: 'fabposer-binary-container'; version: 1 };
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
    asset: string;
  };
  depth: {
    width: number;
    height: number;
    sha256: string;
    dataAsset: string;
    rawFloatAsset?: string | null;
    rawFloatSha256?: string | null;
    confidenceAsset?: string | null;
    confidenceSha256?: string | null;
    metadata: DepthMetadata;
  } | null;
  rendererMode: RendererMode;
  exactFront: boolean;
  parallax: ParallaxSettings;
  orbit: OrbitSettings;
  exportPrefs: ExportPrefs;
  editing: {
    maskAsset: string | null;
    maskSha256: string | null;
    workingDepthAsset: string | null;
    workingDepthSha256: string | null;
    sceneSha256: string;
    scene: unknown;
    editorMode?: string;
    selectedLayerId?: string;
    selectedNodeIds?: string[];
  };
  /** Optional v0.10 additive animation bundle; absent in older v5 projects. */
  animation?: BinaryAnimationManifest;
  theme: ThemeMode;
  assets: BinaryProjectAssetDescriptor[];
}

export interface BinaryProjectBuildState {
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
  /** Optional additive v0.10 animation bundle stored as verified derived assets. */
  animation?: AnimationBundle | null;
  theme: ThemeMode;
}

export interface BuiltBinaryProject {
  manifest: BinaryProjectManifest;
  header: Uint8Array;
  manifestBytes: Uint8Array;
  /** Content-addressed assets in manifest/data order (same Uint8Array references, no copies). */
  assets: Array<{ sha256: string; bytes: Uint8Array }>;
  /** Header + manifest + assets; suitable for Blob/streaming upload/download. */
  parts: Uint8Array[];
  totalBytes: number;
}

export interface ProjectProgress {
  stage: 'build' | 'manifest' | 'assets' | 'validate' | 'complete';
  completed: number;
  total: number;
  message?: string;
}

export interface BinaryProjectSource {
  size: number;
  read(offset: number, length: number): Promise<Uint8Array>;
}

export function sourceFromBytes(bytes: Uint8Array): BinaryProjectSource {
  return {
    size: bytes.length,
    async read(offset, length) {
      if (!Number.isInteger(offset) || !Number.isInteger(length) || offset < 0 || length < 0 || offset + length > bytes.length) {
        throw new ProjectFormatError('INVALID_ASSET', 'Project container read is out of bounds.');
      }
      return bytes.subarray(offset, offset + length);
    },
  };
}

export function sourceFromBlob(blob: Blob): BinaryProjectSource {
  return {
    size: blob.size,
    async read(offset, length) {
      if (!Number.isInteger(offset) || !Number.isInteger(length) || offset < 0 || length < 0 || offset + length > blob.size) {
        throw new ProjectFormatError('INVALID_ASSET', 'Project container read is out of bounds.');
      }
      return new Uint8Array(await blob.slice(offset, offset + length).arrayBuffer());
    },
  };
}

export function isBinaryProjectHeader(header: Uint8Array): boolean {
  if (header.length < PROJECT_CONTAINER_HEADER_BYTES) return false;
  for (let i = 0; i < PROJECT_CONTAINER_MAGIC.length; i++) {
    if (header[i] !== PROJECT_CONTAINER_MAGIC.charCodeAt(i)) return false;
  }
  return true;
}

export function isBinaryProjectBytes(bytes: Uint8Array): boolean {
  return isBinaryProjectHeader(bytes);
}

function writeU32(view: DataView, offset: number, value: number): void {
  view.setUint32(offset, value, true);
}

function readU32(view: DataView, offset: number): number {
  return view.getUint32(offset, true);
}

function assertJsonDepth(text: string, maxDepth: number): void {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === 0x5c) escaped = true;
      else if (ch === 0x22) inString = false;
      continue;
    }
    if (ch === 0x22) inString = true;
    else if (ch === 0x7b || ch === 0x5b) {
      depth++;
      if (depth > maxDepth) throw new ProjectFormatError('INVALID_MANIFEST', 'Project manifest JSON nesting exceeds the supported depth.');
    } else if (ch === 0x7d || ch === 0x5d) depth = Math.max(0, depth - 1);
  }
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function numberOrNull(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function strOrNull(v: unknown): string | null {
  return typeof v === 'string' ? v.slice(0, 2000) : null;
}

function sanitizeDepthMetadata(meta: unknown, dw: number, dh: number): DepthMetadata {
  const m = isRecord(meta) ? meta : {};
  const timings = isRecord(m.timings)
    ? {
        fetchMs: numberOrNull(m.timings.fetchMs) ?? 0,
        hashMs: numberOrNull(m.timings.hashMs) ?? 0,
        sessionMs: numberOrNull(m.timings.sessionMs) ?? 0,
        inferenceMs: numberOrNull(m.timings.inferenceMs) ?? 0,
        postprocessMs: numberOrNull(m.timings.postprocessMs) ?? 0,
        totalMs: numberOrNull(m.timings.totalMs) ?? 0,
      }
    : null;
  return {
    source: m.source === 'model' ? 'model' : 'custom',
    modelId: strOrNull(m.modelId),
    modelSha256: strOrNull(m.modelSha256),
    provider: m.provider === 'webgpu' || m.provider === 'wasm' ? m.provider : null,
    durationMs: numberOrNull(m.durationMs),
    mapSize: numberOrNull(m.mapSize),
    colorMapConverted: m.colorMapConverted === true,
    note: strOrNull(m.note),
    family: m.family === 'da2' || m.family === 'da3' ? m.family : null,
    precision: strOrNull(m.precision),
    artifactId: strOrNull(m.artifactId),
    inputSize: numberOrNull(m.inputSize),
    inferenceWidth: numberOrNull(m.inferenceWidth),
    inferenceHeight: numberOrNull(m.inferenceHeight),
    outputWidth: numberOrNull(m.outputWidth) ?? dw,
    outputHeight: numberOrNull(m.outputHeight) ?? dh,
    tensorInput: strOrNull(m.tensorInput),
    tensorOutput: strOrNull(m.tensorOutput),
    inputDims: Array.isArray(m.inputDims) ? m.inputDims.filter((n): n is number => typeof n === 'number') : null,
    outputDims: Array.isArray(m.outputDims) ? m.outputDims.filter((n): n is number => typeof n === 'number') : null,
    providerNote: strOrNull(m.providerNote),
    webgpuAttempted: typeof m.webgpuAttempted === 'boolean' ? m.webgpuAttempted : null,
    webgpuFailure: strOrNull(m.webgpuFailure),
    confidenceAvailable: m.confidenceAvailable === true,
    timings,
    bitDepth: m.bitDepth === 16 ? 16 : 8,
  };
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'undefined';
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  const o = value as Record<string, unknown>;
  return `{${Object.keys(o)
    .filter((k) => o[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`)
    .join(',')}}`;
}

/**
 * Build a bounded, content-addressed binary project container. No base64 is
 * created for any binary payload and asset buffers are deduplicated by SHA-256.
 */
export async function buildBinaryProject(
  state: BinaryProjectBuildState,
  onProgress?: (progress: ProjectProgress) => void,
): Promise<BuiltBinaryProject> {
  const assetMap = new Map<string, Uint8Array>();
  const assetOrder: string[] = [];
  const addAsset = async (bytes: Uint8Array, label: string): Promise<string> => {
    if (!(bytes instanceof Uint8Array)) throw new ProjectFormatError('INVALID_ASSET', `${label} is not binary data.`);
    if (bytes.length === 0 || bytes.length > PROJECT_CONTAINER_MAX_ASSET_BYTES) {
      throw new ProjectFormatError('TOO_LARGE', `${label} is empty or exceeds the per-asset size limit.`);
    }
    const sha = await sha256Hex(bytes);
    const existing = assetMap.get(sha);
    if (existing) {
      if (existing.length !== bytes.length) throw new ProjectFormatError('HASH_MISMATCH', `${label} hash collision detected.`);
      return sha;
    }
    assetMap.set(sha, bytes);
    assetOrder.push(sha);
    if (assetMap.size > PROJECT_CONTAINER_MAX_ASSETS) {
      throw new ProjectFormatError('TOO_LARGE', `Project container exceeds the ${PROJECT_CONTAINER_MAX_ASSETS}-asset limit.`);
    }
    return sha;
  };

  onProgress?.({ stage: 'build', completed: 0, total: 1, message: 'Hashing source and scene assets.' });
  const width = state.source.width;
  const height = state.source.height;
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width <= 0 ||
    height <= 0 ||
    width > 8192 ||
    height > 8192 ||
    width * height > 32_000_000
  ) {
    throw new ProjectFormatError('INVALID_ASSET', 'Source dimensions are invalid or exceed limits.');
  }
  if (state.source.bytes.length === 0 || state.source.bytes.length > 128 * 1024 * 1024) {
    throw new ProjectFormatError('TOO_LARGE', 'Source image exceeds the supported size limit.');
  }
  if (state.maskEdited && state.maskEdited.length !== width * height) {
    throw new ProjectFormatError('INVALID_ASSET', 'Edited mask length does not match source dimensions.');
  }
  if (state.workingDepth && state.workingDepth.length !== width * height) {
    throw new ProjectFormatError('INVALID_ASSET', 'Working depth length does not match source dimensions.');
  }
  const sourceSha = await addAsset(state.source.bytes, 'source image');
  if (sourceSha !== state.source.sha256) {
    throw new ProjectFormatError('HASH_MISMATCH', 'Current source image hash does not match the immutable source metadata.');
  }

  let depth: BinaryProjectManifest['depth'] = null;
  if (state.depthRaw) {
    const d = state.depthRaw;
    const dw = d.width;
    const dh = d.height;
    if (!Number.isInteger(dw) || !Number.isInteger(dh) || dw <= 0 || dh <= 0 || dw > 8192 || dh > 8192 || dw * dh > 32_000_000) {
      throw new ProjectFormatError('INVALID_ASSET', 'Depth dimensions are invalid or exceed limits.');
    }
    if (!(d.data instanceof Uint8Array) || d.data.length !== dw * dh) {
      throw new ProjectFormatError('INVALID_ASSET', 'Depth data length does not match depth dimensions.');
    }
    if (d.rawFloat && (!(d.rawFloat instanceof Float32Array) || d.rawFloat.byteLength !== dw * dh * 4)) {
      throw new ProjectFormatError('INVALID_ASSET', 'Raw float depth length does not match depth dimensions.');
    }
    if (d.confidence && (!(d.confidence instanceof Uint8Array) || d.confidence.length !== dw * dh)) {
      throw new ProjectFormatError('INVALID_ASSET', 'Confidence map length does not match depth dimensions.');
    }
    const dataSha = await addAsset(d.data, 'depth map');
    const rawFloatBytes = d.rawFloat ? new Uint8Array(d.rawFloat.buffer, d.rawFloat.byteOffset, d.rawFloat.byteLength) : null;
    const rawFloatSha = rawFloatBytes ? await addAsset(rawFloatBytes, 'raw float depth') : null;
    const confidenceSha = d.confidence ? await addAsset(d.confidence, 'confidence map') : null;
    depth = {
      width: dw,
      height: dh,
      sha256: dataSha,
      dataAsset: dataSha,
      rawFloatAsset: rawFloatSha,
      rawFloatSha256: rawFloatSha,
      confidenceAsset: confidenceSha,
      confidenceSha256: confidenceSha,
      metadata: { ...d.metadata },
    };
  }

  const maskSha = state.maskEdited ? await addAsset(state.maskEdited, 'edited mask') : null;
  const workingDepthSha = state.workingDepth ? await addAsset(state.workingDepth, 'working depth') : null;
  const sceneMeta = await serializeSceneBinary(state.scene ?? createDefaultScene(), addAsset);
  let validatedScene: LayerScene;
  try {
    validatedScene = sanitizeScene(sceneMeta, width, height, { strict: true, assets: assetMap });
  } catch (err) {
    throw new ProjectFormatError('INVALID_ASSET', `Project scene graph is invalid: ${err instanceof Error ? err.message : String(err)}`);
  }
  await verifySceneAssetsAndProvenance(validatedScene, state.source.bytes, sourceSha, width, height);
  // Symmetry: strict reload must reproduce the exact serialized scene graph; if
  // sanitization would clamp/rename/drop any field, reject instead of silently
  // saving a lossy scene.
  const roundTrippedScene = await serializeSceneBinary(validatedScene, async (bytes) => sha256Hex(bytes));
  if (canonicalJson(roundTrippedScene) !== canonicalJson(sceneMeta)) {
    throw new ProjectFormatError(
      'INVALID_ASSET',
      'Scene graph contains fields that strict reload would normalize or drop; refusing to save a lossy scene.',
    );
  }
  const sceneSha = await sha256Hex(new TextEncoder().encode(JSON.stringify(sceneMeta)));

  let animation: BinaryAnimationManifest | undefined;
  if (state.animation) {
    try {
      animation = await serializeAnimationForContainer(state.animation, addAsset, {
        width,
        height,
        sourceSha256: sourceSha,
      });
    } catch (err) {
      throw animationFormatError(err);
    }
  }

  // Deterministic asset order by content hash; data section follows this order.
  const sortedShas = [...assetOrder].sort();
  const assets = sortedShas.map((sha256) => ({ sha256, bytes: assetMap.get(sha256)! }));
  const assetDescriptors: BinaryProjectAssetDescriptor[] = assets.map((a) => ({ sha256: a.sha256, bytes: a.bytes.length }));
  const totalAssetBytes = assets.reduce((sum, a) => sum + a.bytes.length, 0);
  if (totalAssetBytes > PROJECT_CONTAINER_MAX_TOTAL_ASSET_BYTES) {
    throw new ProjectFormatError('TOO_LARGE', 'Project container exceeds the total asset size limit.');
  }

  const manifest: BinaryProjectManifest = {
    format: PROJECT_FORMAT,
    schemaVersion: PROJECT_BINARY_SCHEMA_VERSION,
    container: { format: 'fabposer-binary-container', version: PROJECT_CONTAINER_VERSION },
    appVersion: APP_VERSION,
    savedAt: new Date().toISOString(),
    name: state.name,
    source: {
      name: state.source.name,
      mime: state.source.mime,
      width: state.source.width,
      height: state.source.height,
      byteLength: state.source.bytes.length,
      sha256: sourceSha,
      asset: sourceSha,
    },
    depth,
    rendererMode: state.rendererMode,
    exactFront: state.exactFront,
    parallax: state.parallax,
    orbit: state.orbit,
    exportPrefs: state.exportPrefs ?? DEFAULT_EXPORT_PREFS,
    editing: {
      maskAsset: maskSha,
      maskSha256: maskSha,
      workingDepthAsset: workingDepthSha,
      workingDepthSha256: workingDepthSha,
      sceneSha256: sceneSha,
      scene: sceneMeta,
      editorMode: state.editorMode,
      selectedLayerId: state.selectedLayerId,
      selectedNodeIds: state.selectedNodeIds,
    },
    ...(animation ? { animation } : {}),
    theme: state.theme,
    assets: assetDescriptors,
  };
  onProgress?.({ stage: 'manifest', completed: 0, total: 1, message: 'Encoding project manifest.' });
  const manifestBytes = new TextEncoder().encode(JSON.stringify(manifest));
  if (manifestBytes.length === 0 || manifestBytes.length > PROJECT_CONTAINER_MAX_MANIFEST_BYTES) {
    throw new ProjectFormatError('TOO_LARGE', 'Project manifest exceeds the supported size.');
  }
  const header = new Uint8Array(PROJECT_CONTAINER_HEADER_BYTES);
  for (let i = 0; i < PROJECT_CONTAINER_MAGIC.length; i++) header[i] = PROJECT_CONTAINER_MAGIC.charCodeAt(i);
  const hv = new DataView(header.buffer);
  writeU32(hv, 8, PROJECT_CONTAINER_VERSION);
  writeU32(hv, 12, 0);
  hv.setBigUint64(16, BigInt(manifestBytes.length), true);
  const totalBytes = PROJECT_CONTAINER_HEADER_BYTES + manifestBytes.length + totalAssetBytes;
  if (totalBytes > PROJECT_CONTAINER_MAX_TOTAL_ASSET_BYTES + PROJECT_CONTAINER_MAX_MANIFEST_BYTES + PROJECT_CONTAINER_HEADER_BYTES) {
    throw new ProjectFormatError('TOO_LARGE', 'Project container exceeds the total container size limit.');
  }
  onProgress?.({ stage: 'complete', completed: 1, total: 1, message: 'Project container prepared.' });
  return { manifest, header, manifestBytes, assets, parts: [header, manifestBytes, ...assets.map((a) => a.bytes)], totalBytes };
}

async function verifySceneAssetsAndProvenance(
  scene: LayerScene,
  sourceBytes: Uint8Array,
  sourceSha: string,
  width: number,
  height: number,
): Promise<void> {
  for (const layer of scene.layers) {
    const st = layer.seeThrough;
    if (!st) continue;
    if (st.sourceSha256 !== sourceSha) {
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
      else if (refs.originalImage.id === 'source') await check('original source image', refs.originalImage.sha256, sourceBytes);
    }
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
}

/** Map additive animation persistence failures onto the project error contract. */
function animationFormatError(err: unknown): ProjectFormatError {
  if (err instanceof ProjectFormatError) return err;
  if (err instanceof AnimationPersistenceError) {
    return new ProjectFormatError(err.code, `Project animation data is invalid: ${err.message}`);
  }
  return new ProjectFormatError('INVALID_ASSET', `Project animation data is invalid: ${err instanceof Error ? err.message : String(err)}`);
}

/** Parse and validate a v5 binary container from a bounded random-access source. */
export async function parseBinaryProject(
  source: BinaryProjectSource,
  onProgress?: (progress: ProjectProgress) => void,
): Promise<ParsedProject> {
  if (!Number.isInteger(source.size) || source.size < PROJECT_CONTAINER_HEADER_BYTES) {
    throw new ProjectFormatError('INVALID_ASSET', 'Project container is truncated or empty.');
  }
  const header = await source.read(0, PROJECT_CONTAINER_HEADER_BYTES);
  if (!isBinaryProjectHeader(header)) throw new ProjectFormatError('INVALID_MANIFEST', 'Not a FabPoser binary project container.');
  const hv = new DataView(header.buffer, header.byteOffset, header.byteLength);
  const version = readU32(hv, 8);
  const flags = readU32(hv, 12);
  if (version > PROJECT_CONTAINER_VERSION) {
    throw new ProjectFormatError(
      'UNSUPPORTED_VERSION',
      `This project container uses version ${version}, newer than this FabPoser supports (v${PROJECT_CONTAINER_VERSION}).`,
    );
  }
  if (version !== PROJECT_CONTAINER_VERSION || flags !== 0) {
    throw new ProjectFormatError('INVALID_MANIFEST', 'Project container version or flags are unsupported.');
  }
  const manifestLengthBig = hv.getBigUint64(16, true);
  if (manifestLengthBig > BigInt(PROJECT_CONTAINER_MAX_MANIFEST_BYTES)) {
    throw new ProjectFormatError('TOO_LARGE', 'Project manifest exceeds the supported size.');
  }
  const manifestLength = Number(manifestLengthBig);
  if (manifestLength < 2 || PROJECT_CONTAINER_HEADER_BYTES + manifestLength > source.size) {
    throw new ProjectFormatError('INVALID_ASSET', 'Project container manifest is truncated.');
  }
  const manifestBytes = await source.read(PROJECT_CONTAINER_HEADER_BYTES, manifestLength);
  let manifestText: string;
  try {
    manifestText = new TextDecoder('utf-8', { fatal: true }).decode(manifestBytes);
  } catch {
    throw new ProjectFormatError('INVALID_MANIFEST', 'Project manifest is not valid UTF-8.');
  }
  assertJsonDepth(manifestText, PROJECT_CONTAINER_MAX_JSON_DEPTH);
  let rawManifest: unknown;
  try {
    rawManifest = JSON.parse(manifestText);
  } catch {
    throw new ProjectFormatError('INVALID_JSON', 'Project manifest is not valid JSON.');
  }
  if (!isRecord(rawManifest) || rawManifest.format !== PROJECT_FORMAT) {
    throw new ProjectFormatError('INVALID_MANIFEST', 'Not a FabPoser project manifest.');
  }
  const schemaVersion = rawManifest.schemaVersion;
  if (typeof schemaVersion !== 'number' || !Number.isInteger(schemaVersion)) {
    throw new ProjectFormatError('INVALID_MANIFEST', 'Binary project manifest schema version is invalid.');
  }
  if (schemaVersion !== PROJECT_BINARY_SCHEMA_VERSION) {
    throw new ProjectFormatError(
      schemaVersion > PROJECT_BINARY_SCHEMA_VERSION ? 'UNSUPPORTED_VERSION' : 'INVALID_MANIFEST',
      `Binary project manifest schema v${schemaVersion} is not supported.`,
    );
  }
  if (
    !isRecord(rawManifest.container) ||
    rawManifest.container.format !== 'fabposer-binary-container' ||
    rawManifest.container.version !== 1
  ) {
    throw new ProjectFormatError('INVALID_MANIFEST', 'Project container descriptor is invalid.');
  }
  const rawAssets = rawManifest.assets;
  if (!Array.isArray(rawAssets) || rawAssets.length === 0 || rawAssets.length > PROJECT_CONTAINER_MAX_ASSETS) {
    throw new ProjectFormatError('INVALID_MANIFEST', 'Project asset table is missing or exceeds the asset-count limit.');
  }
  const descriptors: BinaryProjectAssetDescriptor[] = [];
  const seenSha = new Set<string>();
  let totalAssetBytes = 0;
  for (const item of rawAssets) {
    if (!isRecord(item) || typeof item.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(item.sha256)) {
      throw new ProjectFormatError('INVALID_MANIFEST', 'Project asset descriptor hash is invalid.');
    }
    if (
      typeof item.bytes !== 'number' ||
      !Number.isInteger(item.bytes) ||
      item.bytes <= 0 ||
      item.bytes > PROJECT_CONTAINER_MAX_ASSET_BYTES
    ) {
      throw new ProjectFormatError('INVALID_ASSET', 'Project asset descriptor size is invalid or exceeds the per-asset limit.');
    }
    if (seenSha.has(item.sha256)) throw new ProjectFormatError('INVALID_MANIFEST', 'Project asset table contains duplicate asset hashes.');
    seenSha.add(item.sha256);
    totalAssetBytes += item.bytes;
    if (totalAssetBytes > PROJECT_CONTAINER_MAX_TOTAL_ASSET_BYTES) {
      throw new ProjectFormatError('TOO_LARGE', 'Project container asset total exceeds the supported limit.');
    }
    descriptors.push({ sha256: item.sha256, bytes: item.bytes });
  }
  const expectedSize = PROJECT_CONTAINER_HEADER_BYTES + manifestLength + totalAssetBytes;
  if (source.size !== expectedSize) {
    throw new ProjectFormatError(
      'INVALID_ASSET',
      source.size < expectedSize
        ? 'Project container is truncated (asset data is incomplete).'
        : 'Project container has unexpected trailing data.',
    );
  }
  // Reject missing or unreferenced payloads before reading any asset bytes into memory.
  const referencedAssets = new Set<string>();
  const addRef = (value: unknown, label: string) => {
    if (value === null || value === undefined) return;
    if (typeof value !== 'string' || !/^[0-9a-f]{64}$/.test(value)) {
      throw new ProjectFormatError('INVALID_MANIFEST', `Project ${label} asset reference is invalid.`);
    }
    referencedAssets.add(value);
  };
  if (isRecord(rawManifest.source)) addRef(rawManifest.source.asset, 'source');
  if (isRecord(rawManifest.depth)) {
    addRef(rawManifest.depth.dataAsset, 'depth');
    addRef(rawManifest.depth.rawFloatAsset, 'raw float depth');
    addRef(rawManifest.depth.confidenceAsset, 'confidence');
  }
  if (isRecord(rawManifest.editing)) {
    addRef(rawManifest.editing.maskAsset, 'mask');
    addRef(rawManifest.editing.workingDepthAsset, 'working depth');
    const scene = rawManifest.editing.scene;
    if (isRecord(scene) && Array.isArray(scene.layers)) {
      for (const layer of scene.layers) {
        if (!isRecord(layer)) continue;
        for (const key of ['maskAsset', 'derivedRgbaAsset', 'layerDepthAsset', 'rawMaskAsset', 'rawLayerDepthAsset']) {
          if (Object.prototype.hasOwnProperty.call(layer, key)) addRef(layer[key], `scene ${key}`);
        }
      }
    }
  }
  if (isRecord(rawManifest.animation) && Array.isArray(rawManifest.animation.assets)) {
    for (const asset of rawManifest.animation.assets) {
      if (!isRecord(asset)) throw new ProjectFormatError('INVALID_MANIFEST', 'Project animation asset descriptor is invalid.');
      addRef(asset.sha256, 'animation derived asset');
    }
  }
  for (const sha of referencedAssets) {
    if (!seenSha.has(sha)) throw new ProjectFormatError('INVALID_ASSET', 'Project container is missing a referenced asset payload.');
  }
  for (const desc of descriptors) {
    if (!referencedAssets.has(desc.sha256))
      throw new ProjectFormatError('INVALID_MANIFEST', 'Project container contains an unreferenced asset payload.');
  }

  onProgress?.({ stage: 'assets', completed: 0, total: totalAssetBytes, message: 'Verifying project assets.' });
  const assets = new Map<string, Uint8Array>();
  let offset = PROJECT_CONTAINER_HEADER_BYTES + manifestLength;
  let completedBytes = 0;
  for (const desc of descriptors) {
    const bytes = await source.read(offset, desc.bytes);
    const actual = await sha256Hex(bytes);
    if (actual !== desc.sha256) {
      throw new ProjectFormatError('HASH_MISMATCH', 'Project asset hash does not match the manifest.');
    }
    assets.set(desc.sha256, bytes);
    offset += desc.bytes;
    completedBytes += desc.bytes;
    onProgress?.({ stage: 'assets', completed: completedBytes, total: totalAssetBytes, message: 'Verified project asset.' });
  }
  const assetFor = (sha: unknown, label: string): Uint8Array => {
    if (typeof sha !== 'string' || !/^[0-9a-f]{64}$/.test(sha))
      throw new ProjectFormatError('INVALID_MANIFEST', `Project ${label} asset reference is invalid.`);
    const bytes = assets.get(sha);
    if (!bytes) throw new ProjectFormatError('INVALID_ASSET', `Project ${label} asset is missing.`);
    return bytes;
  };

  const src = rawManifest.source;
  if (!isRecord(src)) throw new ProjectFormatError('INVALID_MANIFEST', 'Project source asset is missing.');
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
  if (typeof src.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(src.sha256) || src.asset !== src.sha256) {
    throw new ProjectFormatError('INVALID_MANIFEST', 'Project source metadata is incomplete or mismatched.');
  }
  if (
    typeof src.byteLength !== 'number' ||
    !Number.isInteger(src.byteLength) ||
    src.byteLength <= 0 ||
    src.byteLength > 128 * 1024 * 1024
  ) {
    throw new ProjectFormatError('TOO_LARGE', 'Project source asset exceeds limits.');
  }
  const sourceBytes = assetFor(src.asset, 'source');
  if (sourceBytes.length !== src.byteLength)
    throw new ProjectFormatError('INVALID_ASSET', 'Project source asset length does not match metadata.');

  let depth: ParsedProject['manifest']['depth'] = null;
  if (rawManifest.depth !== null && rawManifest.depth !== undefined) {
    const d = rawManifest.depth;
    if (!isRecord(d)) throw new ProjectFormatError('INVALID_MANIFEST', 'Depth asset entry is invalid.');
    const dw = Number(d.width);
    const dh = Number(d.height);
    if (!Number.isInteger(dw) || !Number.isInteger(dh) || dw <= 0 || dh <= 0 || dw > 8192 || dh > 8192 || dw * dh > 32_000_000) {
      throw new ProjectFormatError('INVALID_ASSET', 'Project depth dimensions are invalid or exceed limits.');
    }
    if (typeof d.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(d.sha256) || d.dataAsset !== d.sha256) {
      throw new ProjectFormatError('INVALID_MANIFEST', 'Project depth metadata is missing or mismatched.');
    }
    const data = assetFor(d.dataAsset, 'depth');
    if (data.length !== dw * dh)
      throw new ProjectFormatError('INVALID_ASSET', 'Project depth buffer length does not match its dimensions.');
    let rawFloat: Float32Array | null = null;
    if (d.rawFloatAsset !== null && d.rawFloatAsset !== undefined) {
      const fb = assetFor(d.rawFloatAsset, 'raw float depth');
      if (fb.byteLength !== dw * dh * 4) throw new ProjectFormatError('INVALID_ASSET', 'Project raw float depth length mismatch.');
      if (typeof d.rawFloatSha256 !== 'string' || d.rawFloatSha256 !== d.rawFloatAsset) {
        throw new ProjectFormatError('INVALID_MANIFEST', 'Project raw float depth metadata is mismatched.');
      }
      const copy = new Uint8Array(fb.byteLength);
      copy.set(fb);
      rawFloat = new Float32Array(copy.buffer);
    }
    let confidence: Uint8Array | null = null;
    if (d.confidenceAsset !== null && d.confidenceAsset !== undefined) {
      const cb = assetFor(d.confidenceAsset, 'confidence map');
      if (cb.length !== dw * dh) throw new ProjectFormatError('INVALID_ASSET', 'Project confidence map length mismatch.');
      if (typeof d.confidenceSha256 !== 'string' || d.confidenceSha256 !== d.confidenceAsset) {
        throw new ProjectFormatError('INVALID_MANIFEST', 'Project confidence map metadata is mismatched.');
      }
      confidence = new Uint8Array(cb);
    }
    depth = {
      width: dw,
      height: dh,
      sha256: d.sha256,
      data: new Uint8Array(data),
      rawFloat,
      confidence,
      metadata: sanitizeDepthMetadata(d.metadata, dw, dh),
    };
  }

  let editing: ParsedProject['manifest']['editing'] = {
    mask: null,
    workingDepth: null,
    scene: createDefaultScene(),
    editorMode: undefined,
    selectedLayerId: 'source',
  };
  if (isRecord(rawManifest.editing)) {
    const e = rawManifest.editing;
    const plane = (assetKey: string, hashKey: string, label: string): Uint8Array | null => {
      const asset = e[assetKey];
      const hash = e[hashKey];
      if (asset === null || asset === undefined) {
        if (hash !== null && hash !== undefined)
          throw new ProjectFormatError('INVALID_MANIFEST', `Project ${label} hash is set without an asset.`);
        return null;
      }
      if (typeof hash !== 'string' || hash !== asset)
        throw new ProjectFormatError('INVALID_MANIFEST', `Project ${label} metadata is mismatched.`);
      const bytes = assetFor(asset, label);
      if (bytes.length !== width * height)
        throw new ProjectFormatError('INVALID_ASSET', `Project ${label} length does not match the source dimensions.`);
      return new Uint8Array(bytes);
    };
    const mask = plane('maskAsset', 'maskSha256', 'mask');
    const workingDepth = plane('workingDepthAsset', 'workingDepthSha256', 'working depth');
    const sceneHash = e.sceneSha256;
    if (typeof sceneHash !== 'string' || !/^[0-9a-f]{64}$/.test(sceneHash)) {
      throw new ProjectFormatError('INVALID_MANIFEST', 'Project scene graph is missing its integrity hash.');
    }
    const actualSceneHash = await sha256Hex(new TextEncoder().encode(JSON.stringify(e.scene)));
    if (actualSceneHash !== sceneHash)
      throw new ProjectFormatError('HASH_MISMATCH', 'Project scene graph hash does not match the manifest.');
    let scene: LayerScene;
    try {
      scene = sanitizeScene(e.scene, width, height, { strict: true, assets });
    } catch (err) {
      throw new ProjectFormatError('INVALID_ASSET', `Project scene graph is invalid: ${err instanceof Error ? err.message : String(err)}`);
    }
    await verifySceneAssetsAndProvenance(scene, sourceBytes, src.sha256, width, height);
    editing = {
      mask,
      workingDepth,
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
    if (parsedIds.length === 0) editing.selectedNodeIds = [editing.selectedLayerId ?? 'source'];
    else {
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
  } else {
    throw new ProjectFormatError('INVALID_MANIFEST', 'Project editing state is missing.');
  }

  let animation: AnimationBundle | null = null;
  if (rawManifest.animation !== undefined) {
    try {
      animation = await parseAnimationFromContainer(rawManifest.animation, (sha, label) => assetFor(sha, label), {
        width,
        height,
        sourceSha256: src.sha256,
      });
    } catch (err) {
      throw animationFormatError(err);
    }
  }

  const srcName = typeof src.name === 'string' && src.name.trim() ? src.name.trim().slice(0, 200) : 'source.png';
  const srcMime = typeof src.mime === 'string' ? src.mime.slice(0, 80) : 'image/png';
  const name = typeof rawManifest.name === 'string' && rawManifest.name.trim() ? rawManifest.name.trim().slice(0, 120) : 'Untitled project';
  const manifest: ParsedProject['manifest'] = {
    format: PROJECT_FORMAT,
    schemaVersion: PROJECT_BINARY_SCHEMA_VERSION,
    ...(animation ? { animation } : {}),
    appVersion: typeof rawManifest.appVersion === 'string' ? rawManifest.appVersion.slice(0, 40) : 'unknown',
    savedAt: typeof rawManifest.savedAt === 'string' ? rawManifest.savedAt.slice(0, 40) : '',
    name,
    source: { name: srcName, mime: srcMime, width, height, byteLength: sourceBytes.length, sha256: src.sha256, bytes: sourceBytes },
    depth,
    rendererMode: rawManifest.rendererMode === 'orbit' ? 'orbit' : 'tiefling',
    exactFront: rawManifest.exactFront === true,
    parallax: sanitizeParallax(rawManifest.parallax),
    orbit: sanitizeOrbitSettings(rawManifest.orbit),
    exportPrefs: sanitizeExportPrefs(rawManifest.exportPrefs),
    editing,
    theme: sanitizeTheme(rawManifest.theme),
  };
  onProgress?.({ stage: 'complete', completed: totalAssetBytes, total: totalAssetBytes, message: 'Project container verified.' });
  return { manifest };
}

/** Open a legacy JSON project or a new binary container transparently. */
export async function parseProjectBlob(blob: Blob, onProgress?: (progress: ProjectProgress) => void): Promise<ParsedProject> {
  if (blob.size < 8) {
    if (blob.size > PROJECT_LEGACY_JSON_MAX_BYTES)
      throw new ProjectFormatError('TOO_LARGE', 'Legacy JSON project exceeds the supported size limit.');
    const text = await blob.text();
    return parseProject(text);
  }
  const head = new Uint8Array(await blob.slice(0, PROJECT_CONTAINER_HEADER_BYTES).arrayBuffer());
  if (isBinaryProjectHeader(head)) return parseBinaryProject(sourceFromBlob(blob), onProgress);
  if (blob.size > PROJECT_LEGACY_JSON_MAX_BYTES)
    throw new ProjectFormatError('TOO_LARGE', 'Legacy JSON project exceeds the supported size limit.');
  const text = await blob.text();
  return parseProject(text);
}
