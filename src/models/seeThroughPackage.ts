// Normalized See-through package contract + native FabPoser scene importer.
// A package is produced by the isolated worker from actual upstream output;
// importers validate every file/path/dimension before mutating the scene.
import { decodePng } from '../lib/png';
import { sha256Hex } from '../lib/sha256';
import {
  cloneScene,
  IDENTITY_TRANSFORM,
  sanitizeScene,
  serializeScene,
  normalizeGroupOpacity,
  sanitizeSceneText,
  type LayerScene,
  type SceneGroup,
  type SceneLayer,
  type SeeThroughLayerMeta,
} from '../state/editing';
import { SEETHROUGH_MODEL_REVISIONS, SEETHROUGH_UPSTREAM_REPOSITORY, SEETHROUGH_UPSTREAM_REVISION } from './seeThrough';
import { computeLayerAssetRefs } from '../state/layerEditing';

export const SEETHROUGH_PACKAGE_SCHEMA_VERSION = 1;
export const SEETHROUGH_PACKAGE_KIND = 'fabposer-seethrough-package';
export const SEETHROUGH_MAX_LAYERS = 23;
export const SEETHROUGH_MAX_LAYER_FILE_BYTES = 32 * 1024 * 1024;
export const SEETHROUGH_MAX_TOTAL_PACKAGE_BYTES = 128 * 1024 * 1024;
/**
 * Upper bound for full-canvas decoded RGBA + grayscale depth/mask arrays held
 * during validation. 768 MiB fits real full-resolution anime artworks (for
 * example 3203x2212 with 15 semantic layers ~= 534 MiB) while still bounding
 * deliberately oversized packages before any allocation.
 */
export const SEETHROUGH_MAX_DECODED_BYTES = 768 * 1024 * 1024;

export interface SeeThroughPackageLayer {
  /** Original upstream semantic tag, e.g. "front hair" or "eyelash-l". */
  tag: string;
  displayName?: string;
  /** Bottom→top drawing order, unique non-negative integer; 0 is bottom-most. */
  order: number;
  /** Relative PNG path (no absolute paths, backslashes, .. or URL schemes). */
  rgba: string;
  depth?: string;
  mask?: string;
  rgbaSha256?: string;
  depthSha256?: string;
  maskSha256?: string;
  /** Optional PSD group hierarchy membership (requires manifest.groups). */
  groupId?: string;
  visible?: boolean;
  opacity?: number;
  depthOffset?: number;
}

export interface SeeThroughPackageGroup {
  id: string;
  name: string;
  parentId?: string | null;
  visible?: boolean;
  opacity?: number;
}

export interface SeeThroughNormalizedManifest {
  schemaVersion: 1;
  kind: 'fabposer-seethrough-package';
  source: { width: number; height: number; sha256: string; filename?: string };
  job: { id: string; createdAt?: string };
  upstream: {
    repository: string;
    revision: string;
    backend: string;
    quantization: string;
    resolution: number;
    depthResolution: number;
    steps: number;
    seed: number;
    modelRevisions: Record<string, string>;
  };
  frame: { width: number; height: number };
  alignment: {
    mode: 'source-aligned';
    sourceWidth: number;
    sourceHeight: number;
    inferenceCanvas: number;
    padX: number;
    padY: number;
    scale: number;
    note?: string;
  };
  layers: SeeThroughPackageLayer[];
  /** Optional validated group hierarchy (e.g. from PSD groups). */
  groups?: SeeThroughPackageGroup[];
  composite?: string;
  stats?: Record<string, unknown>;
}

export interface SeeThroughImportSource {
  width: number;
  height: number;
  sha256: string;
  rgba: Uint8Array;
}

export interface SeeThroughImportResult {
  scene: LayerScene;
  groupId: string;
  layerIds: string[];
  manifest: SeeThroughNormalizedManifest;
  layerCount: number;
}

export interface SeeThroughPackageDecoded {
  manifest: SeeThroughNormalizedManifest;
  layers: Array<{
    meta: SeeThroughLayerMeta;
    rgba: Uint8Array;
    depth: Uint8Array | null;
    mask: Uint8Array | null;
    opacity: number;
    depthOffset: number;
    visible: boolean;
    groupId: string | null;
  }>;
}

const SAFE_PATH_RE = /^(?:[A-Za-z0-9._-]+\/)*[A-Za-z0-9._-]+\.png$/;
const SAFE_TAG_RE = /^[a-zA-Z0-9 _.-]{1,64}$/;
const EXECUTABLE_EXT_RE = /\.(?:exe|dll|bat|cmd|com|ps1|sh|bash|py|pyc|js|mjs|cjs|vbs|scr|msi|jar)$/i;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function needString(o: Record<string, unknown>, key: string, label: string, max = 240): string {
  const v = o[key];
  if (typeof v !== 'string' || !v.trim()) throw new Error(`${label} is missing ${key}.`);
  return v.trim().slice(0, max);
}

function needInt(o: Record<string, unknown>, key: string, label: string, min: number, max: number): number {
  const v = o[key];
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) {
    throw new Error(`${label} ${key} must be an integer ${min}..${max}.`);
  }
  return v;
}

/** Validate a package-relative PNG path and reject traversal, absolute paths, schemes and executables. */
export function validateSeeThroughPath(path: unknown, label = 'Asset path'): string {
  if (typeof path !== 'string' || path.length === 0 || path.length > 200) throw new Error(`${label} is invalid.`);
  if (path.includes('\\') || path.includes('\0') || path.startsWith('/') || /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(path)) {
    throw new Error(`${label} escapes the package root.`);
  }
  const segments = path.split('/');
  if (segments.some((s) => s === '' || s === '.' || s === '..')) throw new Error(`${label} escapes the package root.`);
  if (!SAFE_PATH_RE.test(path)) throw new Error(`${label} must be a relative .png path.`);
  return path;
}

/** Reject executable or unexpected file types selected with a package directory. */
export function validateSeeThroughPackageFileNames(names: string[]): void {
  for (const raw of names) {
    const name = raw.replace(/\\/g, '/').replace(/^\.\//, '');
    if (!name || name.length > 240) throw new Error('Package contains an invalid file name.');
    if (name.startsWith('/') || name.split('/').some((s) => s === '..' || s === '.' || s === '')) {
      throw new Error(`Package file name escapes the package root: ${name}`);
    }
    if (EXECUTABLE_EXT_RE.test(name)) throw new Error(`Package contains an executable or script file: ${name}`);
    if (!/\.(?:json|png)$/i.test(name)) throw new Error(`Package contains an unexpected file type: ${name}`);
  }
}

function parseManifestObject(input: unknown): SeeThroughNormalizedManifest {
  if (!isRecord(input)) throw new Error('See-through manifest must be a JSON object.');
  if (input.schemaVersion !== SEETHROUGH_PACKAGE_SCHEMA_VERSION) throw new Error('Unsupported See-through package schema version.');
  if (input.kind !== SEETHROUGH_PACKAGE_KIND) throw new Error('File is not a FabPoser See-through package manifest.');
  if (!isRecord(input.source)) throw new Error('Package source metadata is missing.');
  const source = input.source;
  const sourceWidth = needInt(source, 'width', 'source', 1, 8192);
  const sourceHeight = needInt(source, 'height', 'source', 1, 8192);
  if (sourceWidth * sourceHeight > 32_000_000) throw new Error('Package source dimensions exceed the 32 MP limit.');
  const sourceSha256 = needString(source, 'sha256', 'source', 64);
  if (!/^[0-9a-f]{64}$/.test(sourceSha256)) throw new Error('Package source sha256 must be 64 lowercase hex characters.');
  if (!isRecord(input.job)) throw new Error('Package job metadata is missing.');
  const jobId = needString(input.job, 'id', 'job', 96);
  if (!isRecord(input.upstream)) throw new Error('Package upstream metadata is missing.');
  const up = input.upstream;
  const modelRevisionsRaw = up.modelRevisions;
  if (!isRecord(modelRevisionsRaw) || Object.keys(modelRevisionsRaw).length === 0) {
    throw new Error('Package upstream modelRevisions is missing.');
  }
  const modelRevisions: Record<string, string> = {};
  for (const [k, v] of Object.entries(modelRevisionsRaw)) {
    if (typeof v !== 'string' || !v.trim()) throw new Error(`Package upstream model revision ${k} is invalid.`);
    modelRevisions[k.slice(0, 80)] = v.trim().slice(0, 160);
  }
  const repository = needString(up, 'repository', 'upstream');
  const revision = needString(up, 'revision', 'upstream', 80);
  if (repository !== SEETHROUGH_UPSTREAM_REPOSITORY) {
    throw new Error('Package upstream repository is not the pinned See-through repository.');
  }
  if (revision !== SEETHROUGH_UPSTREAM_REVISION) {
    throw new Error('Package upstream revision is not the pinned See-through revision.');
  }
  const quantization = needString(up, 'quantization', 'upstream', 48);
  if (quantization !== 'nf4' && quantization !== 'none') {
    throw new Error('Package upstream quantization must be nf4 or none.');
  }
  const expectedRevs = SEETHROUGH_MODEL_REVISIONS[quantization];
  if (
    Object.keys(modelRevisions).sort().join(',') !== 'layerdiff3d,marigold' ||
    modelRevisions.layerdiff3d !== expectedRevs.layerdiff3d ||
    modelRevisions.marigold !== expectedRevs.marigold
  ) {
    throw new Error('Package upstream model revisions do not match the pinned revision for this quantization mode.');
  }
  const upstream = {
    repository,
    revision,
    backend: needString(up, 'backend', 'upstream', 80),
    quantization,
    resolution: needInt(up, 'resolution', 'upstream', 64, 8192),
    depthResolution: needInt(up, 'depthResolution', 'upstream', 64, 8192),
    steps: needInt(up, 'steps', 'upstream', 1, 500),
    seed: needInt(up, 'seed', 'upstream', -2147483648, 2147483647),
    modelRevisions,
  };
  if (!isRecord(input.frame)) throw new Error('Package frame metadata is missing.');
  const frameW = needInt(input.frame, 'width', 'frame', 1, 8192);
  const frameH = needInt(input.frame, 'height', 'frame', 1, 8192);
  if (frameW !== sourceWidth || frameH !== sourceHeight) {
    throw new Error(`Package frame ${frameW}x${frameH} does not match source ${sourceWidth}x${sourceHeight}.`);
  }
  if (!isRecord(input.alignment)) throw new Error('Package alignment metadata is missing.');
  const align = input.alignment;
  if (align.mode !== 'source-aligned') throw new Error('Package must declare source-aligned layers.');
  if (
    needInt(align, 'sourceWidth', 'alignment', 1, 8192) !== sourceWidth ||
    needInt(align, 'sourceHeight', 'alignment', 1, 8192) !== sourceHeight
  ) {
    throw new Error('Package alignment dimensions do not match source.');
  }
  const inferenceCanvas = needInt(align, 'inferenceCanvas', 'alignment', 64, 8192);
  if (inferenceCanvas !== upstream.resolution) {
    throw new Error('Package alignment inferenceCanvas does not match upstream.resolution.');
  }
  const padded = Math.max(sourceWidth, sourceHeight);
  const expectedPadX = Math.floor((padded - sourceWidth) / 2);
  const expectedPadY = Math.floor((padded - sourceHeight) / 2);
  const padX = needInt(align, 'padX', 'alignment', 0, 8192);
  const padY = needInt(align, 'padY', 'alignment', 0, 8192);
  if (padX !== expectedPadX || padY !== expectedPadY) {
    throw new Error('Package alignment padding does not match source dimensions and inference canvas.');
  }
  const scale = align.scale;
  if (typeof scale !== 'number' || !Number.isFinite(scale) || scale < 0.0001 || scale > 1024) {
    throw new Error('Package alignment scale must be a finite number 0.0001..1024.');
  }
  const expectedScale = padded / inferenceCanvas;
  if (Math.abs(scale - expectedScale) > 1e-9) {
    throw new Error('Package alignment scale does not match source dimensions and inference canvas.');
  }
  const alignment = {
    mode: 'source-aligned' as const,
    sourceWidth,
    sourceHeight,
    inferenceCanvas,
    padX,
    padY,
    scale,
    ...(typeof align.note === 'string' ? { note: align.note.slice(0, 400) } : {}),
  };
  if (!Array.isArray(input.layers) || input.layers.length === 0) throw new Error('See-through package contains no layers.');
  if (input.layers.length > SEETHROUGH_MAX_LAYERS) throw new Error(`Package exceeds the ${SEETHROUGH_MAX_LAYERS}-layer limit.`);
  const tags = new Set<string>();
  const orders = new Set<number>();
  const layers: SeeThroughPackageLayer[] = [];
  for (let i = 0; i < input.layers.length; i++) {
    const raw = input.layers[i];
    if (!isRecord(raw)) throw new Error(`Package layer ${i + 1} is invalid.`);
    const tag = needString(raw, 'tag', `layer ${i + 1}`, 64).toLowerCase();
    if (!SAFE_TAG_RE.test(tag)) throw new Error(`Package layer tag is invalid: ${tag}`);
    if (tags.has(tag)) throw new Error(`Package contains duplicate layer tag: ${tag}`);
    tags.add(tag);
    const order = needInt(raw, 'order', `layer ${tag}`, 0, 10000);
    if (orders.has(order)) throw new Error(`Package contains duplicate drawing order: ${order}`);
    orders.add(order);
    const layer: SeeThroughPackageLayer = {
      tag,
      order,
      rgba: validateSeeThroughPath(raw.rgba, `layer ${tag} rgba`),
    };
    if (raw.displayName !== undefined) {
      if (typeof raw.displayName !== 'string') throw new Error(`layer ${tag} displayName is invalid.`);
      layer.displayName = sanitizeSceneText(raw.displayName, tag, 80);
    }
    if (raw.depth !== undefined) layer.depth = validateSeeThroughPath(raw.depth, `layer ${tag} depth`);
    if (raw.mask !== undefined) layer.mask = validateSeeThroughPath(raw.mask, `layer ${tag} mask`);
    for (const [key, field] of [
      ['rgbaSha256', 'rgba'],
      ['depthSha256', 'depth'],
      ['maskSha256', 'mask'],
    ] as const) {
      if (raw[key] === undefined) continue;
      if (typeof raw[key] !== 'string' || !/^[0-9a-f]{64}$/.test(raw[key] as string)) {
        throw new Error(`layer ${tag} ${key} must be a lowercase 64-hex SHA-256.`);
      }
      if (!layer[field]) throw new Error(`layer ${tag} ${key} is set without ${field}.`);
      layer[key] = raw[key] as string;
    }
    if (raw.visible !== undefined) {
      if (typeof raw.visible !== 'boolean') throw new Error(`layer ${tag} visible must be boolean.`);
      layer.visible = raw.visible;
    }
    if (raw.opacity !== undefined) {
      if (typeof raw.opacity !== 'number' || !Number.isFinite(raw.opacity) || raw.opacity < 0 || raw.opacity > 1) {
        throw new Error(`layer ${tag} opacity must be finite 0..1.`);
      }
      layer.opacity = raw.opacity;
    }
    if (raw.depthOffset !== undefined) {
      if (typeof raw.depthOffset !== 'number' || !Number.isFinite(raw.depthOffset) || raw.depthOffset < -1 || raw.depthOffset > 1) {
        throw new Error(`layer ${tag} depthOffset must be finite -1..1.`);
      }
      layer.depthOffset = raw.depthOffset;
    }
    if (raw.groupId !== undefined) {
      if (typeof raw.groupId !== 'string' || !/^[A-Za-z0-9_.-]{1,80}$/.test(raw.groupId)) {
        throw new Error(`layer ${tag} groupId is invalid.`);
      }
      layer.groupId = raw.groupId;
    }
    layers.push(layer);
  }
  let groups: SeeThroughPackageGroup[] | undefined;
  if (input.groups !== undefined) {
    if (!Array.isArray(input.groups) || input.groups.length > 128)
      throw new Error('Package groups are invalid or exceed the 128-group limit.');
    const ids = new Set<string>();
    groups = [];
    for (let i = 0; i < input.groups.length; i++) {
      const raw = input.groups[i];
      if (!isRecord(raw)) throw new Error(`Package group ${i + 1} is invalid.`);
      if (typeof raw.id !== 'string' || !/^[A-Za-z0-9_.-]{1,80}$/.test(raw.id) || ids.has(raw.id)) {
        throw new Error(`Package group ${i + 1} id is invalid or duplicated.`);
      }
      ids.add(raw.id);
      const name = needString(raw, 'name', `group ${raw.id}`, 80);
      const group: SeeThroughPackageGroup = { id: raw.id, name: sanitizeSceneText(name, raw.id, 80) };
      if (raw.parentId !== undefined && raw.parentId !== null) {
        if (typeof raw.parentId !== 'string' || !/^[A-Za-z0-9_.-]{1,80}$/.test(raw.parentId) || raw.parentId === raw.id) {
          throw new Error(`Package group ${raw.id} parentId is invalid.`);
        }
        group.parentId = raw.parentId;
      }
      if (raw.visible !== undefined) {
        if (typeof raw.visible !== 'boolean') throw new Error(`Package group ${raw.id} visible must be boolean.`);
        group.visible = raw.visible;
      }
      if (raw.opacity !== undefined) {
        if (typeof raw.opacity !== 'number' || !Number.isFinite(raw.opacity) || raw.opacity < 0 || raw.opacity > 1) {
          throw new Error(`Package group ${raw.id} opacity must be finite 0..1.`);
        }
        group.opacity = raw.opacity;
      }
      groups.push(group);
    }
    for (const group of groups) {
      if (group.parentId !== undefined && group.parentId !== null && !ids.has(group.parentId)) {
        throw new Error(`Package group ${group.id} references a missing parent group.`);
      }
    }
    for (const group of groups) {
      const seen = new Set<string>([group.id]);
      let cur = group.parentId ?? null;
      while (cur) {
        if (seen.has(cur)) throw new Error(`Package group ${group.id} is part of a parent cycle.`);
        seen.add(cur);
        cur = groups.find((g) => g.id === cur)?.parentId ?? null;
      }
    }
    for (const layer of layers) {
      if (layer.groupId && !ids.has(layer.groupId))
        throw new Error(`Package layer ${layer.tag} references missing group ${layer.groupId}.`);
    }
    if (groups.length === 0) groups = undefined;
  } else {
    for (const layer of layers) {
      if (layer.groupId) throw new Error(`Package layer ${layer.tag} groupId is set without groups metadata.`);
    }
  }
  let composite: string | undefined;
  if (input.composite !== undefined) composite = validateSeeThroughPath(input.composite, 'composite');
  layers.sort((a, b) => a.order - b.order);
  return {
    schemaVersion: 1,
    kind: 'fabposer-seethrough-package',
    ...(groups ? { groups } : {}),
    source: {
      width: sourceWidth,
      height: sourceHeight,
      sha256: sourceSha256,
      ...(typeof source.filename === 'string' ? { filename: source.filename.slice(0, 200) } : {}),
    },
    job: { id: jobId, ...(typeof input.job.createdAt === 'string' ? { createdAt: input.job.createdAt.slice(0, 60) } : {}) },
    upstream,
    frame: { width: frameW, height: frameH },
    alignment,
    layers,
    ...(composite ? { composite } : {}),
    ...(isRecord(input.stats) ? { stats: input.stats } : {}),
  };
}

export function parseSeeThroughPackageManifest(input: unknown): SeeThroughNormalizedManifest {
  return parseManifestObject(input);
}

export function parseSeeThroughPackageManifestJson(text: string): SeeThroughNormalizedManifest {
  if (typeof text !== 'string' || text.length === 0) throw new Error('See-through manifest is empty.');
  if (text.length > 2 * 1024 * 1024) throw new Error('See-through manifest is too large.');
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('See-through manifest is not valid JSON.');
  }
  return parseManifestObject(parsed);
}

function requirePackageFile(files: Map<string, Uint8Array>, path: string, label: string): Uint8Array {
  const bytes = files.get(path);
  if (!bytes) throw new Error(`Missing package asset (${label}): ${path}`);
  if (bytes.length === 0 || bytes.length > SEETHROUGH_MAX_LAYER_FILE_BYTES) throw new Error(`Package asset is empty or too large: ${path}`);
  return bytes;
}

async function decodeFullCanvasPng(
  files: Map<string, Uint8Array>,
  path: string,
  width: number,
  height: number,
  label: string,
): Promise<{ rgba: Uint8Array; bytes: Uint8Array }> {
  const bytes = requirePackageFile(files, path, label);
  let decoded;
  try {
    decoded = await decodePng(bytes);
  } catch (err) {
    throw new Error(`${label} PNG decode failed (${path}): ${err instanceof Error ? err.message : String(err)}`);
  }
  if (decoded.width !== width || decoded.height !== height) {
    throw new Error(`${label} dimensions ${decoded.width}x${decoded.height} do not match source ${width}x${height}.`);
  }
  return { rgba: decoded.rgba, bytes };
}

async function decodeGrayscalePng(
  files: Map<string, Uint8Array>,
  path: string,
  width: number,
  height: number,
  label: string,
): Promise<{ values: Uint8Array; bytes: Uint8Array }> {
  const { rgba, bytes } = await decodeFullCanvasPng(files, path, width, height, label);
  const values = new Uint8Array(width * height);
  for (let i = 0; i < values.length; i++) {
    const o = i * 4;
    if (rgba[o] !== rgba[o + 1] || rgba[o] !== rgba[o + 2] || rgba[o + 3] !== 255) {
      throw new Error(`${label} must be an opaque grayscale PNG: ${path}`);
    }
    values[i] = rgba[o];
  }
  return { values, bytes };
}

/** Estimate full-canvas decoded bytes for a validated manifest before allocating PNG buffers. */
export function estimateSeeThroughDecodedBytes(manifest: Pick<SeeThroughNormalizedManifest, 'source' | 'layers' | 'composite'>): number {
  const pixels = manifest.source.width * manifest.source.height;
  let total = 0;
  for (const layer of manifest.layers) {
    total += pixels * 4;
    if (layer.depth) total += pixels;
    if (layer.mask) total += pixels;
  }
  if (manifest.composite) total += pixels * 4;
  return total;
}

/** Validate/decode all referenced assets without touching the scene. */
export async function decodeSeeThroughPackage(
  rawManifest: SeeThroughNormalizedManifest,
  files: Map<string, Uint8Array>,
  source: SeeThroughImportSource,
): Promise<SeeThroughPackageDecoded> {
  const manifest = parseManifestObject(rawManifest);
  if (source.width !== manifest.source.width || source.height !== manifest.source.height) {
    throw new Error(
      `Package source dimensions ${manifest.source.width}x${manifest.source.height} do not match current source ${source.width}x${source.height}.`,
    );
  }
  if (source.sha256 !== manifest.source.sha256) throw new Error('Package source SHA-256 does not match the current source image.');
  if (source.rgba.length !== source.width * source.height * 4) throw new Error('Current source RGBA buffer is invalid.');
  const estimatedDecodedBytes = estimateSeeThroughDecodedBytes(manifest);
  if (estimatedDecodedBytes > SEETHROUGH_MAX_DECODED_BYTES) {
    throw new Error('See-through package decoded assets exceed the 768 MB memory limit.');
  }
  let totalBytes = 0;
  validateSeeThroughPackageFileNames([...files.keys()]);
  for (const bytes of files.values()) totalBytes += bytes.length;
  if (totalBytes > SEETHROUGH_MAX_TOTAL_PACKAGE_BYTES) throw new Error('See-through package exceeds the 128 MB asset limit.');
  const referenced = new Set<string>(['manifest.json']);
  const seenAssets = new Map<string, string>();
  const claimAsset = (path: string, owner: string): void => {
    const previous = seenAssets.get(path);
    if (previous) throw new Error(`Package reuses asset path ${path} for both ${previous} and ${owner}.`);
    seenAssets.set(path, owner);
    referenced.add(path);
  };
  for (const layer of manifest.layers) {
    claimAsset(layer.rgba, `layer ${layer.tag} rgba`);
    if (layer.depth) claimAsset(layer.depth, `layer ${layer.tag} depth`);
    if (layer.mask) claimAsset(layer.mask, `layer ${layer.tag} mask`);
  }
  if (manifest.composite) claimAsset(manifest.composite, 'composite');
  for (const key of files.keys()) {
    if (!referenced.has(key)) throw new Error(`Package contains an unexpected or unreferenced file: ${key}`);
  }
  if (manifest.composite) {
    await decodeFullCanvasPng(files, manifest.composite, source.width, source.height, 'composite');
  }
  const decodedLayers: SeeThroughPackageDecoded['layers'] = [];
  const modelRevisions = Object.values(manifest.upstream.modelRevisions);
  const verifyAssetHash = async (rel: string | undefined, expected: string | undefined, label: string): Promise<void> => {
    if (!expected) return;
    if (!rel) throw new Error(`Package layer ${label} hash is set without a file path.`);
    const bytes = files.get(rel);
    if (!bytes) throw new Error(`Missing package asset (${label}): ${rel}`);
    const actual = await sha256Hex(bytes);
    if (actual !== expected) throw new Error(`Package asset SHA-256 mismatch for ${label}: ${rel}`);
  };
  for (const layer of manifest.layers) {
    await verifyAssetHash(layer.rgba, layer.rgbaSha256, `layer ${layer.tag} rgba`);
    await verifyAssetHash(layer.depth, layer.depthSha256, `layer ${layer.tag} depth`);
    await verifyAssetHash(layer.mask, layer.maskSha256, `layer ${layer.tag} mask`);
    const { rgba, bytes } = await decodeFullCanvasPng(files, layer.rgba, source.width, source.height, `layer ${layer.tag} rgba`);
    let nonEmpty = false;
    for (let i = 3; i < rgba.length; i += 4) {
      if (rgba[i] > 0) {
        nonEmpty = true;
        break;
      }
    }
    if (!nonEmpty) throw new Error(`layer ${layer.tag} rgba is fully transparent.`);
    let depth: Uint8Array | null = null;
    let depthSha: string | undefined;
    if (layer.depth) {
      const d = await decodeGrayscalePng(files, layer.depth, source.width, source.height, `layer ${layer.tag} depth`);
      depth = d.values;
      depthSha = await sha256Hex(d.bytes);
    }
    let mask: Uint8Array | null = null;
    if (layer.mask) {
      const m = await decodeGrayscalePng(files, layer.mask, source.width, source.height, `layer ${layer.tag} mask`);
      mask = m.values;
    }
    const displayName =
      layer.displayName ||
      sanitizeSceneText(
        layer.tag.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
        layer.tag,
        80,
      );
    const meta: SeeThroughLayerMeta = {
      jobId: manifest.job.id,
      upstreamRepository: manifest.upstream.repository,
      upstreamRevision: manifest.upstream.revision,
      modelRevisions,
      backend: manifest.upstream.backend,
      quantization: manifest.upstream.quantization,
      resolution: manifest.upstream.resolution,
      depthResolution: manifest.upstream.depthResolution,
      steps: manifest.upstream.steps,
      seed: manifest.upstream.seed,
      sourceSha256: manifest.source.sha256,
      tag: layer.tag,
      displayName,
      order: layer.order,
      assetSha256: await sha256Hex(bytes),
      ...(depthSha ? { depthSha256: depthSha } : {}),
    };
    decodedLayers.push({
      meta,
      rgba,
      depth,
      mask,
      opacity: layer.opacity ?? 1,
      depthOffset: layer.depthOffset ?? 0,
      visible: layer.visible ?? true,
      groupId: layer.groupId ?? null,
    });
  }
  return { manifest, layers: decodedLayers };
}

function uniqueNodeId(used: Set<string>, base: string): string {
  let id = base.slice(0, 64);
  let n = 2;
  while (used.has(id)) {
    const suffix = `-${n++}`;
    id = `${base.slice(0, 64 - suffix.length)}${suffix}`;
  }
  used.add(id);
  return id;
}

/**
 * Build a native FabPoser scene from a normalized See-through package.
 * All package assets are validated and decoded before any scene clone/mutation.
 * The original immutable source layer stays in place; imported layers are
 * grouped under an isolated "See-through Reconstruction" root group, ordered
 * bottom→top by upstream order, tagged with ai-inferred provenance.
 */
export async function buildSeeThroughSceneFromPackage(options: {
  scene: LayerScene;
  source: SeeThroughImportSource;
  manifest: SeeThroughNormalizedManifest;
  files: Map<string, Uint8Array>;
  includeTags?: string[];
}): Promise<SeeThroughImportResult> {
  const { scene, source, manifest, files } = options;
  const decoded = await decodeSeeThroughPackage(manifest, files, source);
  let selected = decoded.layers;
  if (options.includeTags) {
    const wanted = new Set(options.includeTags);
    const known = new Set(decoded.layers.map((l) => l.meta.tag));
    for (const tag of wanted) if (!known.has(tag)) throw new Error(`Selected layer tag is not in package: ${tag}`);
    selected = decoded.layers.filter((l) => wanted.has(l.meta.tag));
    if (selected.length === 0) throw new Error('Select at least one See-through layer to import.');
  }
  const next = cloneScene(scene);
  const usedIds = new Set<string>([...next.layers.map((l) => l.id), ...(next.groups ?? []).map((g) => g.id)]);
  let rootN = 1;
  while (usedIds.has(rootN === 1 ? 'seethrough-root' : `seethrough-root-${rootN}`)) rootN++;
  const rootId = rootN === 1 ? 'seethrough-root' : `seethrough-root-${rootN}`;
  usedIds.add(rootId);
  const groupNameN = (next.groups ?? []).filter((g) => g.name === 'See-through Reconstruction').length + 1;
  const root: SceneGroup = {
    id: rootId,
    name: groupNameN === 1 ? 'See-through Reconstruction' : `See-through Reconstruction ${groupNameN}`,
    visible: true,
    locked: false,
    opacity: 1,
  };
  next.groups = [...(next.groups ?? []), root];
  const packageGroupMap = new Map<string, string>();
  if (decoded.manifest.groups && decoded.manifest.groups.length > 0) {
    for (const group of decoded.manifest.groups) {
      const base = `seethrough-group-${group.id}`.replace(/[^a-zA-Z0-9_-]+/g, '-').slice(0, 48);
      const sceneGroupId = uniqueNodeId(usedIds, base);
      packageGroupMap.set(group.id, sceneGroupId);
      const parent = group.parentId ? packageGroupMap.get(group.parentId) : undefined;
      next.groups = [
        ...(next.groups ?? []),
        {
          id: sceneGroupId,
          name: sanitizeSceneText(group.name, `Group ${group.id}`, 80),
          visible: group.visible !== false,
          locked: false,
          opacity: normalizeGroupOpacity(group.opacity, 1),
          parentId: parent ?? rootId,
        },
      ];
    }
  }
  const layerIds: string[] = [];
  const importedLayers: SceneLayer[] = [];
  for (const layer of selected) {
    if (layer.groupId && !packageGroupMap.has(layer.groupId)) {
      throw new Error(`Package layer ${layer.meta.tag} references missing group ${layer.groupId}.`);
    }
    const slug =
      layer.meta.tag
        .replace(/[^a-zA-Z0-9_-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 40) || 'part';
    const id = uniqueNodeId(usedIds, `seethrough-${slug}`);
    const outLayer: SceneLayer = {
      id,
      name: sanitizeSceneText(layer.meta.displayName, layer.meta.tag, 80),
      kind: 'cutout',
      nodeType: 'semantic-part',
      editRevision: 0,
      sourceAssetId: 'source',
      visible: layer.visible,
      locked: false,
      opacity: normalizeGroupOpacity(layer.opacity, 1),
      mask: layer.mask ? new Uint8Array(layer.mask) : null,
      transform: { ...IDENTITY_TRANSFORM, depthOffset: layer.depthOffset },
      provenance: 'ai-inferred',
      groupId: layer.groupId ? packageGroupMap.get(layer.groupId)! : rootId,
      inferred: false,
      derivedRgba: layer.rgba,
      layerDepth: layer.depth?.length ? layer.depth : null,
      seeThrough: {
        ...layer.meta,
        modelRevisions: [...layer.meta.modelRevisions],
      },
    };
    outLayer.assetRefs = await computeLayerAssetRefs(outLayer, {
      sourceRgba: source.rgba,
      sourceSha256: source.sha256,
      width: source.width,
      height: source.height,
    });
    layerIds.push(id);
    importedLayers.push(outLayer);
  }
  // Insert the imported semantic stack above the existing scene layers
  // (bottom→top order ascending), preserving the immutable source layer.
  next.layers = [...next.layers, ...importedLayers];
  const safeScene = sanitizeScene(serializeScene(next), source.width, source.height, { strict: true });
  return { scene: safeScene, groupId: rootId, layerIds, manifest: decoded.manifest, layerCount: layerIds.length };
}

/** Return a package manifest JSON template useful for worker/fixture tooling. */
export function emptySeeThroughManifestTemplate(source: { width: number; height: number; sha256: string }): SeeThroughNormalizedManifest {
  return {
    schemaVersion: 1,
    kind: SEETHROUGH_PACKAGE_KIND,
    source: { width: source.width, height: source.height, sha256: source.sha256 },
    job: { id: 'job-template' },
    upstream: {
      repository: 'https://github.com/shitagaki-lab/see-through',
      revision: 'fc4440db7c076518e313f378e28b1504e9886a95',
      backend: 'local',
      quantization: 'nf4',
      resolution: 1280,
      depthResolution: 768,
      steps: 30,
      seed: 42,
      modelRevisions: { ...SEETHROUGH_MODEL_REVISIONS.nf4 },
    },
    frame: { width: source.width, height: source.height },
    alignment: {
      mode: 'source-aligned',
      sourceWidth: source.width,
      sourceHeight: source.height,
      inferenceCanvas: 1280,
      padX: Math.floor((Math.max(source.width, source.height) - source.width) / 2),
      padY: Math.floor((Math.max(source.width, source.height) - source.height) / 2),
      scale: Math.max(source.width, source.height) / 1280,
    },
    layers: [],
  };
}
