// v0.4 manual reconstruction data model: editable mask/depth state, unified
// non-destructive edit commands and a real layered scene graph.
export type EditorMode = 'camera' | 'mask' | 'depth' | 'layers' | 'layer' | 'reconstruct';

export type Provenance = 'source-faithful' | 'masked-keyed' | 'depth-warped' | 'manually-repaired' | 'ai-inferred';

export interface LayerTransform {
  /** Translation in source pixels. */
  x: number;
  y: number;
  rotation: number;
  scale: number;
  /** Depth offset in normalized depth units (-1..1 => -255..+255 on 8-bit depth). */
  depthOffset: number;
}

export type SceneNodeType = 'source' | 'image-layer' | 'mask' | 'depth' | 'group' | 'manual-repair' | 'generated' | 'semantic-part';

export interface SceneGroup {
  id: string;
  name: string;
  visible: boolean;
  locked: boolean;
  /** Optional parent group for nested OpenRaster stacks (v0.5). */
  parentId?: string | null;
  /** Isolated group opacity, finite and normalized 0..1 (default 1). */
  opacity?: number;
  /** Optional ordering key for empty groups so they can sit between layers. */
  order?: number;
}

/** Finite normalized opacity for a group; malformed/missing values fall back to 1. */
export function normalizeGroupOpacity(value: unknown, fallback = 1): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(1, Math.max(0, value));
}

export function groupOpacity(group: Pick<SceneGroup, 'opacity'> | undefined): number {
  return normalizeGroupOpacity(group?.opacity, 1);
}

/** Stable reference to one immutable or edited per-layer asset. */
export interface LayerAssetRef {
  /** Stable slot id, e.g. layer:<layerId>:alpha:original or layer:<layerId>:alpha:edited. */
  id: string;
  /** SHA-256 of the referenced decoded asset bytes when known. */
  sha256?: string;
}

/**
 * Per-layer asset ownership (v0.6.1). Raw imported assets stay immutable; user edits
 * are tracked as separate edited alpha/depth slots while the original arrays remain
 * referenced by rawMask/rawLayerDepth (or derivedRgba for the raw layer image).
 */
export interface LayerAssetRefs {
  originalImage?: LayerAssetRef | null;
  originalAlpha?: LayerAssetRef | null;
  originalMask?: LayerAssetRef | null;
  rawDepth?: LayerAssetRef | null;
  editedAlpha?: LayerAssetRef | null;
  editedDepth?: LayerAssetRef | null;
  alphaEdited?: boolean;
  depthEdited?: boolean;
  alphaRevision?: number;
  depthRevision?: number;
}

export interface SeeThroughLayerMeta {
  jobId: string;
  upstreamRepository: string;
  upstreamRevision: string;
  modelRevisions: string[];
  backend: string;
  quantization: string;
  resolution: number;
  depthResolution: number;
  steps: number;
  seed: number;
  sourceSha256: string;
  tag: string;
  displayName: string;
  order: number;
  assetSha256?: string;
  depthSha256?: string;
}

export interface SceneLayer {
  id: string;
  name: string;
  kind: 'source' | 'cutout';
  /** Explicit node type for forward-compatible semantic/scene models. */
  nodeType?: SceneNodeType;
  /** Monotonic per-layer edit revision (incremented on edits). */
  editRevision?: number;
  /** Reference to an immutable source asset id (currently always 'source'). */
  sourceAssetId: string;
  visible: boolean;
  locked: boolean;
  opacity: number;
  /** Optional per-layer mask at source dimensions (0 transparent .. 255 opaque); null = full source. */
  mask: Uint8Array | null;
  transform: LayerTransform;
  provenance: Provenance;
  groupId: string | null;
  /** Paint/repair layers carry no source pixels yet; honesty marker for future use. */
  inferred: boolean;
  /** Optional full-canvas straight RGBA pixels from explicit derived reconstruction (never source). */
  derivedRgba?: Uint8Array | null;
  /** Optional full-canvas 0..255 layer depth map from explicit derived reconstruction. */
  layerDepth?: Uint8Array | null;
  /**
   * Immutable original imported mask/matte captured when the layer alpha is first
   * edited. `null` (present) means the original imported layer had no separate mask.
   * Absent means alpha has not been edited yet (original mask is `mask`).
   */
  rawMask?: Uint8Array | null;
  /**
   * Immutable original raw layer depth captured when local depth is first edited.
   * `null` (present) means the layer had no imported local depth map.
   * Absent means local depth has not been edited yet (raw depth is `layerDepth`).
   */
  rawLayerDepth?: Uint8Array | null;
  /** Per-layer asset ownership, stable ids and content hashes. */
  assetRefs?: LayerAssetRefs;
  /** Provenance metadata for See-through-imported semantic layers. */
  seeThrough?: SeeThroughLayerMeta | null;
  /** True once the user has corrected an AI-inferred layer (alpha/depth edits); origin stays recorded in provenance. */
  userCorrected?: boolean;
}

export interface LayerScene {
  version: 1;
  layers: SceneLayer[];
  groups?: SceneGroup[];
}

export const IDENTITY_TRANSFORM: LayerTransform = { x: 0, y: 0, rotation: 0, scale: 1, depthOffset: 0 };

export function createDefaultScene(): LayerScene {
  return {
    version: 1,
    groups: [],
    layers: [
      {
        id: 'source',
        name: 'Original composite',
        kind: 'source',
        nodeType: 'source',
        editRevision: 0,
        sourceAssetId: 'source',
        visible: true,
        locked: true,
        opacity: 1,
        mask: null,
        transform: { ...IDENTITY_TRANSFORM },
        provenance: 'source-faithful',
        groupId: null,
        inferred: false,
      },
    ],
  };
}

function clamp(v: number, min: number, max: number): number {
  return Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : min;
}

const XML_ILLEGAL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;

/** Remove XML 1.0 illegal control characters and normalize a scene layer/group name. */
export function sanitizeSceneText(value: unknown, fallback: string, maxLength = 80): string {
  if (typeof value !== 'string') return fallback;
  const cleaned = value.replace(XML_ILLEGAL_CHARS, '').trim().slice(0, maxLength);
  return cleaned || fallback;
}

export function sanitizeTransform(t: Partial<LayerTransform> | undefined): LayerTransform {
  return {
    x: clamp(Number(t?.x ?? 0), -8192, 8192),
    y: clamp(Number(t?.y ?? 0), -8192, 8192),
    rotation: clamp(Number(t?.rotation ?? 0), -360, 360),
    scale: clamp(Number(t?.scale ?? 1), 0.05, 16),
    depthOffset: clamp(Number(t?.depthOffset ?? 0), -1, 1),
  };
}

const PROVENANCE: Provenance[] = ['source-faithful', 'masked-keyed', 'depth-warped', 'manually-repaired', 'ai-inferred'];
const NODE_TYPES: SceneNodeType[] = ['source', 'image-layer', 'mask', 'depth', 'group', 'manual-repair', 'generated', 'semantic-part'];

const ASSET_REF_RE = /^[A-Za-z0-9:_.\-]{1,160}$/;
const SHA256_RE = /^[0-9a-f]{64}$/;

function sanitizeAssetRef(input: unknown, label: string, strict: boolean): LayerAssetRef | null {
  if (input === null || input === undefined) return null;
  if (typeof input !== 'object' || Array.isArray(input)) {
    if (strict) throw new Error(`Scene layer ${label} asset reference is invalid.`);
    return null;
  }
  const o = input as Record<string, unknown>;
  if (typeof o.id !== 'string' || !ASSET_REF_RE.test(o.id)) {
    if (strict) throw new Error(`Scene layer ${label} asset reference id is invalid.`);
    return null;
  }
  let sha256: string | undefined;
  if (o.sha256 !== undefined) {
    if (typeof o.sha256 !== 'string' || !SHA256_RE.test(o.sha256)) {
      if (strict) throw new Error(`Scene layer ${label} asset reference SHA-256 is invalid.`);
    } else {
      sha256 = o.sha256;
    }
  }
  return sha256 ? { id: o.id, sha256 } : { id: o.id };
}

function sanitizeAssetRefs(input: unknown, strict: boolean): LayerAssetRefs | undefined {
  if (input === null || input === undefined) return undefined;
  if (typeof input !== 'object' || Array.isArray(input)) {
    if (strict) throw new Error('Scene layer assetRefs is invalid.');
    return undefined;
  }
  const o = input as Record<string, unknown>;
  const out: LayerAssetRefs = {};
  for (const key of ['originalImage', 'originalAlpha', 'originalMask', 'rawDepth', 'editedAlpha', 'editedDepth'] as const) {
    if (key in o) {
      const ref = sanitizeAssetRef(o[key], key, strict);
      if (ref || o[key] === null) out[key] = ref;
    }
  }
  if (o.alphaEdited !== undefined) {
    if (typeof o.alphaEdited !== 'boolean') {
      if (strict) throw new Error('Scene layer assetRefs.alphaEdited must be boolean.');
    } else out.alphaEdited = o.alphaEdited;
  }
  if (o.depthEdited !== undefined) {
    if (typeof o.depthEdited !== 'boolean') {
      if (strict) throw new Error('Scene layer assetRefs.depthEdited must be boolean.');
    } else out.depthEdited = o.depthEdited;
  }
  for (const key of ['alphaRevision', 'depthRevision'] as const) {
    const v = o[key];
    if (v !== undefined) {
      if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > 2147483647) {
        if (strict) throw new Error(`Scene layer assetRefs.${key} must be a non-negative integer.`);
      } else out[key] = v;
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function cloneScene(scene: LayerScene): LayerScene {
  return {
    version: 1,
    groups: (scene.groups ?? []).map((g) => ({ ...g })),
    layers: scene.layers.map((l) => {
      const out: SceneLayer = {
        ...l,
        // Pixel/mask/depth buffers are immutable-by-convention; share references until an explicit
        // edit replaces the affected layer buffer. Avoids copying every layer payload on metadata edits.
        mask: l.mask ?? null,
        derivedRgba: l.derivedRgba ?? null,
        layerDepth: l.layerDepth ?? null,
        transform: { ...l.transform },
        seeThrough: l.seeThrough ? { ...l.seeThrough, modelRevisions: [...(l.seeThrough.modelRevisions ?? [])] } : (l.seeThrough ?? null),
      };
      if (Object.prototype.hasOwnProperty.call(l, 'rawMask')) {
        out.rawMask = l.rawMask ?? null;
      } else {
        delete out.rawMask;
      }
      if (Object.prototype.hasOwnProperty.call(l, 'rawLayerDepth')) {
        out.rawLayerDepth = l.rawLayerDepth ?? null;
      } else {
        delete out.rawLayerDepth;
      }
      if (l.assetRefs) {
        out.assetRefs = {
          ...l.assetRefs,
          ...(l.assetRefs.originalImage ? { originalImage: { ...l.assetRefs.originalImage } } : {}),
          ...(l.assetRefs.originalAlpha ? { originalAlpha: { ...l.assetRefs.originalAlpha } } : {}),
          ...(l.assetRefs.originalMask ? { originalMask: { ...l.assetRefs.originalMask } } : {}),
          ...(l.assetRefs.rawDepth ? { rawDepth: { ...l.assetRefs.rawDepth } } : {}),
          ...(l.assetRefs.editedAlpha ? { editedAlpha: { ...l.assetRefs.editedAlpha } } : {}),
          ...(l.assetRefs.editedDepth ? { editedDepth: { ...l.assetRefs.editedDepth } } : {}),
        };
      }
      return out;
    }),
  };
}

export const MAX_SCENE_LAYERS = 256;
export const MAX_SCENE_GROUPS = 128;
/**
 * Total derived RGBA + layer-depth payload bound enforced on strict project load.
 * 768 MiB fits real full-resolution multi-layer See-through scenes (for example
 * 1570x2400 with 14 edited semantic layers ~= 271 MiB) while bounding memory.
 */
export const MAX_DERIVED_SCENE_BYTES = 768 * 1024 * 1024;
/** Total per-layer payload bound (masks + derived pixels + layer depth) enforced on strict load. */
export const MAX_SCENE_PAYLOAD_BYTES = 768 * 1024 * 1024;

function decodeSceneBytes(value: unknown, expectedLength: number, label: string, strict: boolean): Uint8Array | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'string') {
    if (strict) throw new Error(`${label} is not a string.`);
    return null;
  }
  try {
    const bin = atob(value);
    if (bin.length !== expectedLength) {
      if (strict) throw new Error(`${label} dimensions do not match the source.`);
      return null;
    }
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch (err) {
    if (strict) throw err instanceof Error ? err : new Error(`${label} is invalid base64.`);
    return null;
  }
}

function sanitizeSeeThroughMeta(input: unknown, strict: boolean): SeeThroughLayerMeta | null {
  if (input === null || input === undefined) return null;
  if (typeof input !== 'object' || Array.isArray(input)) {
    if (strict) throw new Error('See-through layer metadata is invalid.');
    return null;
  }
  const o = input as Record<string, unknown>;
  const str = (key: string, fallback: string, max = 160): string => {
    const v = o[key];
    if (typeof v === 'string' && v.trim()) return sanitizeSceneText(v, fallback, max);
    if (strict) throw new Error(`See-through layer metadata field ${key} is missing.`);
    return fallback;
  };
  const num = (key: string, fallback: number, min: number, max: number): number => {
    const v = o[key];
    if (typeof v === 'number' && Number.isFinite(v)) return Math.min(max, Math.max(min, v));
    if (strict) throw new Error(`See-through layer metadata field ${key} is invalid.`);
    return fallback;
  };
  const revisions = Array.isArray(o.modelRevisions)
    ? o.modelRevisions.filter((v): v is string => typeof v === 'string').map((v) => sanitizeSceneText(v, 'model', 160))
    : [];
  if (strict) {
    if (revisions.length < 2 || revisions.some((r) => !/^[0-9a-f]{40}$/.test(r))) {
      throw new Error('See-through layer metadata modelRevisions must contain pinned 40-hex revisions.');
    }
    if (typeof o.sourceSha256 !== 'string' || !/^[0-9a-f]{64}$/.test(o.sourceSha256)) {
      throw new Error('See-through layer metadata sourceSha256 must be a 64-hex SHA-256.');
    }
    if (typeof o.upstreamRevision !== 'string' || !/^[0-9a-f]{40}$/.test(o.upstreamRevision)) {
      throw new Error('See-through layer metadata upstreamRevision must be a pinned 40-hex revision.');
    }
    if (o.quantization !== 'nf4' && o.quantization !== 'none') {
      throw new Error('See-through layer metadata quantization must be nf4 or none.');
    }
    if (typeof o.jobId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{1,79}$/.test(o.jobId)) {
      throw new Error('See-through layer metadata jobId is invalid.');
    }
  }
  const out: SeeThroughLayerMeta = {
    jobId: str('jobId', 'unknown', 96),
    upstreamRepository: str('upstreamRepository', 'https://github.com/shitagaki-lab/see-through', 240),
    upstreamRevision: str('upstreamRevision', 'unknown', 96),
    modelRevisions: revisions,
    backend: str('backend', 'seethrough', 96),
    quantization: str('quantization', 'unknown', 48),
    resolution: num('resolution', 1280, 64, 8192),
    depthResolution: num('depthResolution', 768, 64, 8192),
    steps: num('steps', 30, 1, 500),
    seed: num('seed', 0, -2147483648, 2147483647),
    sourceSha256: str('sourceSha256', '', 64),
    tag: str('tag', 'semantic-part', 80),
    displayName: str('displayName', 'Semantic part', 80),
    order: num('order', 0, 0, 10000),
  };
  for (const key of ['assetSha256', 'depthSha256'] as const) {
    const v = o[key];
    if (v === undefined) continue;
    if (typeof v !== 'string' || !/^[0-9a-f]{64}$/.test(v)) {
      if (strict) throw new Error(`See-through layer metadata ${key} must be a 64-hex SHA-256.`);
      continue;
    }
    out[key] = v;
  }
  return out;
}

export function sanitizeScene(
  input: unknown,
  width: number,
  height: number,
  options: { strict?: boolean; assets?: Map<string, Uint8Array> } = {},
): LayerScene {
  const strict = options.strict === true;
  const binaryAssets = options.assets;
  const resolveBinaryAsset = (value: unknown, expectedLength: number, label: string): Uint8Array | null => {
    if (value === null || value === undefined || value === '') return null;
    if (typeof value !== 'string' || !/^[0-9a-f]{64}$/.test(value)) {
      if (strict) throw new Error(`${label} is not a valid asset SHA-256 reference.`);
      return null;
    }
    const bytes = binaryAssets?.get(value);
    if (!bytes || bytes.length !== expectedLength) {
      if (strict) throw new Error(`${label} asset is missing or has the wrong length.`);
      return null;
    }
    return bytes;
  };
  if (typeof input !== 'object' || input === null) {
    if (strict) throw new Error('Scene graph must be an object.');
    return createDefaultScene();
  }
  const raw = input as { version?: unknown; layers?: unknown; groups?: unknown };
  if (raw.version !== undefined && raw.version !== 1) throw new Error('Unsupported scene graph version.');
  if (strict && !Array.isArray(raw.layers)) throw new Error('Scene graph layers must be an array.');
  const arr = Array.isArray(raw.layers) ? raw.layers : [];
  if (strict && arr.length > MAX_SCENE_LAYERS) throw new Error(`Scene graph exceeds the ${MAX_SCENE_LAYERS}-layer limit.`);
  const seen = new Set<string>();
  const layers: SceneLayer[] = [];
  let totalDerivedBytes = 0;
  let totalPayloadBytes = 0;
  for (const item of arr) {
    if (layers.length >= MAX_SCENE_LAYERS) break;
    if (typeof item !== 'object' || item === null) {
      if (strict) throw new Error('Scene layer entry is invalid.');
      continue;
    }
    const o = item as Record<string, unknown>;
    if (strict && (typeof o.id !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(o.id))) {
      throw new Error('Scene layer id is invalid.');
    }
    const id = typeof o.id === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(o.id) ? o.id : `layer-${layers.length + 1}`;
    if (seen.has(id)) {
      if (strict) throw new Error(`Scene layer id "${id}" is duplicated.`);
      continue;
    }
    seen.add(id);
    if (o.sourceAssetId !== 'source') {
      if (strict) throw new Error(`Scene layer "${id}" references an unknown source asset.`);
      continue; // unknown asset references are rejected safely
    }
    const kind = o.kind === 'source' ? 'source' : 'cutout';
    if (kind === 'source' && id !== 'source') {
      if (strict) throw new Error('Scene source layer id must be "source".');
      continue;
    }
    const binaryScene = binaryAssets !== undefined;
    const binaryField = (assetKey: string): boolean => (binaryScene ? Object.prototype.hasOwnProperty.call(o, assetKey) : false);
    let mask: Uint8Array | null = null;
    if (binaryScene) {
      if (binaryField('maskAsset')) {
        mask = resolveBinaryAsset(o.maskAsset, width * height, 'Scene layer mask');
      }
    } else if (o.maskBase64 !== null && o.maskBase64 !== undefined && o.maskBase64 !== '') {
      if (typeof o.maskBase64 !== 'string') {
        if (strict) throw new Error('Scene layer mask is not a string.');
      } else {
        try {
          const bin = atob(o.maskBase64);
          if (bin.length === width * height) {
            mask = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i++) mask[i] = bin.charCodeAt(i);
          } else if (strict) {
            throw new Error('Scene layer mask dimensions do not match the source.');
          }
        } catch (err) {
          if (strict) throw err instanceof Error ? err : new Error('Scene layer mask is invalid base64.');
          mask = null;
        }
      }
    }
    const derivedRgba =
      kind === 'source'
        ? null
        : binaryScene
          ? resolveBinaryAsset(o.derivedRgbaAsset, width * height * 4, `Scene layer derived pixels`)
          : decodeSceneBytes(o.derivedRgbaBase64, width * height * 4, `Scene layer derived pixels`, strict);
    const layerDepth =
      kind === 'source'
        ? null
        : binaryScene
          ? resolveBinaryAsset(o.layerDepthAsset, width * height, `Scene layer depth map`)
          : decodeSceneBytes(o.layerDepthBase64, width * height, `Scene layer depth map`, strict);
    const hasRawMask = binaryScene ? binaryField('rawMaskAsset') : Object.prototype.hasOwnProperty.call(o, 'rawMaskBase64');
    const rawMask = hasRawMask
      ? kind === 'source'
        ? null
        : binaryScene
          ? resolveBinaryAsset(o.rawMaskAsset, width * height, `Scene layer raw mask`)
          : decodeSceneBytes(o.rawMaskBase64, width * height, `Scene layer raw mask`, strict)
      : undefined;
    const hasRawLayerDepth = binaryScene
      ? binaryField('rawLayerDepthAsset')
      : Object.prototype.hasOwnProperty.call(o, 'rawLayerDepthBase64');
    const rawLayerDepth = hasRawLayerDepth
      ? kind === 'source'
        ? null
        : binaryScene
          ? resolveBinaryAsset(o.rawLayerDepthAsset, width * height, `Scene layer raw depth`)
          : decodeSceneBytes(o.rawLayerDepthBase64, width * height, `Scene layer raw depth`, strict)
      : undefined;
    const assetRefs = kind === 'source' ? undefined : sanitizeAssetRefs(o.assetRefs, strict);
    const seeThrough = kind === 'source' ? null : sanitizeSeeThroughMeta(o.seeThrough, strict);
    const binarySourceCarriesAssets =
      o.maskAsset !== undefined ||
      o.derivedRgbaAsset !== undefined ||
      o.layerDepthAsset !== undefined ||
      o.rawMaskAsset !== undefined ||
      o.rawLayerDepthAsset !== undefined;
    if (
      kind === 'source' &&
      (o.derivedRgbaBase64 ||
        o.layerDepthBase64 ||
        binarySourceCarriesAssets ||
        (o.seeThrough !== null && o.seeThrough !== undefined) ||
        hasRawMask ||
        hasRawLayerDepth ||
        o.assetRefs)
    ) {
      if (strict)
        throw new Error('Immutable source layer cannot carry derived pixels, layer depth, layer assets or See-through provenance.');
    }
    const derivedBytes = (derivedRgba?.length ?? 0) + (layerDepth?.length ?? 0) + (rawMask?.length ?? 0) + (rawLayerDepth?.length ?? 0);
    const payloadBytes = derivedBytes + (mask?.length ?? 0);
    if (totalDerivedBytes + derivedBytes > MAX_DERIVED_SCENE_BYTES) {
      if (strict) throw new Error('Scene graph derived assets exceed the retained asset limit.');
    }
    if (totalPayloadBytes + payloadBytes > MAX_SCENE_PAYLOAD_BYTES) {
      if (strict) throw new Error('Scene graph per-layer assets exceed the retained payload limit.');
      continue;
    }
    totalDerivedBytes += derivedBytes;
    totalPayloadBytes += payloadBytes;
    layers.push({
      id,
      name: sanitizeSceneText(o.name, id === 'source' ? 'Original composite' : 'Layer'),
      kind,
      sourceAssetId: 'source',
      visible: o.visible !== false,
      locked: kind === 'source' ? true : o.locked === true,
      opacity: clamp(Number(o.opacity ?? 1), 0, 1),
      mask,
      transform: sanitizeTransform(o.transform as Partial<LayerTransform>),
      provenance: PROVENANCE.includes(o.provenance as Provenance) ? (o.provenance as Provenance) : 'source-faithful',
      groupId: typeof o.groupId === 'string' && o.groupId.trim() ? o.groupId.trim().slice(0, 64) : null,
      inferred: o.inferred === true,
      nodeType: NODE_TYPES.includes(o.nodeType as SceneNodeType)
        ? (o.nodeType as SceneNodeType)
        : kind === 'source'
          ? 'source'
          : 'image-layer',
      editRevision: typeof o.editRevision === 'number' && Number.isFinite(o.editRevision) ? Math.max(0, Math.floor(o.editRevision)) : 0,
      ...(derivedRgba ? { derivedRgba } : {}),
      ...(layerDepth ? { layerDepth } : {}),
      ...(hasRawMask ? { rawMask: rawMask ?? null } : {}),
      ...(hasRawLayerDepth ? { rawLayerDepth: rawLayerDepth ?? null } : {}),
      ...(assetRefs ? { assetRefs } : {}),
      ...(seeThrough ? { seeThrough } : {}),
      ...(kind !== 'source' && o.userCorrected === true ? { userCorrected: true } : {}),
    });
  }
  if (!layers.some((l) => l.id === 'source')) {
    if (strict) throw new Error('Scene graph is missing the immutable source layer.');
    layers.unshift(createDefaultScene().layers[0]);
  }
  const groups: SceneGroup[] = [];
  if (strict && raw.groups !== undefined && !Array.isArray(raw.groups)) throw new Error('Scene graph groups must be an array.');
  const rawGroups = Array.isArray(raw.groups) ? raw.groups : [];
  if (strict && rawGroups.length > MAX_SCENE_GROUPS) throw new Error(`Scene graph exceeds the ${MAX_SCENE_GROUPS}-group limit.`);
  for (let i = 0; i < rawGroups.length; i++) {
    if (groups.length >= MAX_SCENE_GROUPS) break;
    const g = rawGroups[i];
    if (typeof g !== 'object' || g === null) {
      if (strict) throw new Error('Scene group entry is invalid.');
      continue;
    }
    const o = g as Record<string, unknown>;
    if (strict && (typeof o.id !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(o.id))) {
      throw new Error('Scene group id is invalid.');
    }
    const id = typeof o.id === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(o.id) ? o.id : `group-${i + 1}`;
    if (groups.some((x) => x.id === id)) {
      if (strict) throw new Error(`Scene group id "${id}" is duplicated.`);
      continue;
    }
    let opacity = 1;
    if (o.opacity !== undefined) {
      if (typeof o.opacity !== 'number' || !Number.isFinite(o.opacity) || o.opacity < 0 || o.opacity > 1) {
        if (strict) throw new Error('Scene group opacity must be a finite number between 0 and 1.');
        opacity = normalizeGroupOpacity(o.opacity, 1);
      } else {
        opacity = o.opacity;
      }
    }
    const group: SceneGroup = {
      id,
      name: sanitizeSceneText(o.name, 'Group'),
      visible: o.visible !== false,
      locked: o.locked === true,
      opacity,
    };
    if (typeof o.parentId === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(o.parentId) && o.parentId !== id) {
      group.parentId = o.parentId;
    }
    if (o.order !== undefined) {
      if (typeof o.order !== 'number' || !Number.isFinite(o.order)) {
        if (strict) throw new Error('Scene group order must be a finite number.');
      } else {
        group.order = o.order;
      }
    }
    groups.push(group);
  }
  // Resolve nested groups: drop dangling parents, self references and cycles.
  const groupIds = new Set(groups.map((g) => g.id));
  for (const g of groups) {
    if (!g.parentId) continue;
    if (!groupIds.has(g.parentId)) {
      if (strict) throw new Error('Scene group references a missing parent group.');
      delete g.parentId;
      continue;
    }
    const seen = new Set<string>([g.id]);
    let cur: string | null | undefined = g.parentId;
    let valid = true;
    while (cur) {
      if (seen.has(cur)) {
        valid = false;
        break;
      }
      seen.add(cur);
      cur = groups.find((x) => x.id === cur)?.parentId ?? null;
    }
    if (!valid) {
      if (strict) throw new Error('Scene group hierarchy contains a cycle.');
      delete g.parentId;
    }
  }
  // Drop dangling group references safely (strict mode rejects them instead).
  for (const l of layers) {
    if (l.groupId && !groupIds.has(l.groupId)) {
      if (strict) throw new Error(`Scene layer "${l.id}" references a missing group.`);
      l.groupId = null;
    }
  }
  return { version: 1, layers, groups };
}

/** Legacy v3 scene serialization (groups without opacity) for hash migration checks. */
export function serializeSceneLegacyV3(scene: LayerScene): unknown {
  return {
    version: 1,
    groups: (scene.groups ?? []).map((g) => {
      const out: Record<string, unknown> = { id: g.id, name: g.name, visible: g.visible, locked: g.locked };
      if (g.parentId) out.parentId = g.parentId;
      return out;
    }),
    layers: serializeSceneLayers(scene),
  };
}

function serializeSceneLayers(scene: LayerScene): unknown[] {
  return scene.layers.map((l) => ({
    id: l.id,
    name: l.name,
    kind: l.kind,
    nodeType: l.nodeType ?? (l.kind === 'source' ? 'source' : 'image-layer'),
    editRevision: l.editRevision ?? 0,
    sourceAssetId: l.sourceAssetId,
    visible: l.visible,
    locked: l.locked,
    opacity: l.opacity,
    maskBase64: l.mask ? uint8ToBase64(l.mask) : null,
    transform: l.transform,
    provenance: l.provenance,
    groupId: l.groupId,
    inferred: l.inferred,
    ...(l.userCorrected ? { userCorrected: true } : {}),
  }));
}

function serializeAssetRef(ref: LayerAssetRef | null | undefined): LayerAssetRef | null {
  if (!ref) return null;
  return ref.sha256 ? { id: ref.id, sha256: ref.sha256 } : { id: ref.id };
}

function serializeAssetRefs(refs: LayerAssetRefs): LayerAssetRefs {
  const out: LayerAssetRefs = {};
  for (const key of ['originalImage', 'originalAlpha'] as const) {
    if (refs[key]) out[key] = serializeAssetRef(refs[key]);
  }
  if ('originalMask' in refs) out.originalMask = serializeAssetRef(refs.originalMask);
  if ('rawDepth' in refs) out.rawDepth = serializeAssetRef(refs.rawDepth);
  if ('editedAlpha' in refs) out.editedAlpha = serializeAssetRef(refs.editedAlpha);
  if ('editedDepth' in refs) out.editedDepth = serializeAssetRef(refs.editedDepth);
  if (refs.alphaEdited !== undefined) out.alphaEdited = refs.alphaEdited;
  if (refs.depthEdited !== undefined) out.depthEdited = refs.depthEdited;
  if (refs.alphaRevision !== undefined) out.alphaRevision = refs.alphaRevision;
  if (refs.depthRevision !== undefined) out.depthRevision = refs.depthRevision;
  return out;
}

/**
 * Binary-container scene metadata: every byte buffer is replaced by its
 * content-addressed SHA-256 asset id. No base64 buffers enter the manifest.
 */
export async function serializeSceneBinary(
  scene: LayerScene,
  addAsset: (bytes: Uint8Array, label: string) => Promise<string>,
): Promise<unknown> {
  const layers: unknown[] = [];
  for (const l of scene.layers) {
    const meta: Record<string, unknown> = {
      id: l.id,
      name: l.name,
      kind: l.kind,
      nodeType: l.nodeType ?? (l.kind === 'source' ? 'source' : 'image-layer'),
      editRevision: l.editRevision ?? 0,
      sourceAssetId: l.sourceAssetId,
      visible: l.visible,
      locked: l.locked,
      opacity: l.opacity,
    };
    if (l.kind !== 'source') {
      meta.maskAsset = l.mask ? await addAsset(l.mask, `layer ${l.id} mask`) : null;
      if (l.derivedRgba) meta.derivedRgbaAsset = await addAsset(l.derivedRgba, `layer ${l.id} derived pixels`);
      if (l.layerDepth) meta.layerDepthAsset = await addAsset(l.layerDepth, `layer ${l.id} depth map`);
      if (Object.prototype.hasOwnProperty.call(l, 'rawMask')) {
        meta.rawMaskAsset = l.rawMask ? await addAsset(l.rawMask, `layer ${l.id} raw mask`) : null;
      }
      if (Object.prototype.hasOwnProperty.call(l, 'rawLayerDepth')) {
        meta.rawLayerDepthAsset = l.rawLayerDepth ? await addAsset(l.rawLayerDepth, `layer ${l.id} raw depth`) : null;
      }
      if (l.assetRefs) meta.assetRefs = serializeAssetRefs(l.assetRefs);
      if (l.seeThrough) meta.seeThrough = { ...l.seeThrough, modelRevisions: [...l.seeThrough.modelRevisions] };
    }
    meta.transform = l.transform;
    meta.provenance = l.provenance;
    meta.groupId = l.groupId;
    meta.inferred = l.inferred;
    if (l.userCorrected) meta.userCorrected = true;
    layers.push(meta);
  }
  return {
    version: 1,
    groups: (scene.groups ?? []).map((g) => {
      const out: SceneGroup = {
        id: g.id,
        name: g.name,
        visible: g.visible,
        locked: g.locked,
        opacity: normalizeGroupOpacity(g.opacity, 1),
      };
      if (g.parentId) out.parentId = g.parentId;
      if (typeof g.order === 'number' && Number.isFinite(g.order)) out.order = g.order;
      return out;
    }),
    layers,
  };
}

export function serializeScene(scene: LayerScene): unknown {
  return {
    version: 1,
    groups: (scene.groups ?? []).map((g) => {
      const out: SceneGroup = {
        id: g.id,
        name: g.name,
        visible: g.visible,
        locked: g.locked,
        opacity: normalizeGroupOpacity(g.opacity, 1),
      };
      if (g.parentId) out.parentId = g.parentId;
      if (typeof g.order === 'number' && Number.isFinite(g.order)) out.order = g.order;
      return out;
    }),
    layers: scene.layers.map((l) => ({
      id: l.id,
      name: l.name,
      kind: l.kind,
      nodeType: l.nodeType ?? (l.kind === 'source' ? 'source' : 'image-layer'),
      editRevision: l.editRevision ?? 0,
      sourceAssetId: l.sourceAssetId,
      visible: l.visible,
      locked: l.locked,
      opacity: l.opacity,
      maskBase64: l.mask ? uint8ToBase64(l.mask) : null,
      ...(l.derivedRgba ? { derivedRgbaBase64: uint8ToBase64(l.derivedRgba) } : {}),
      ...(l.layerDepth ? { layerDepthBase64: uint8ToBase64(l.layerDepth) } : {}),
      ...(Object.prototype.hasOwnProperty.call(l, 'rawMask') ? { rawMaskBase64: l.rawMask ? uint8ToBase64(l.rawMask) : null } : {}),
      ...(Object.prototype.hasOwnProperty.call(l, 'rawLayerDepth')
        ? { rawLayerDepthBase64: l.rawLayerDepth ? uint8ToBase64(l.rawLayerDepth) : null }
        : {}),
      ...(l.assetRefs ? { assetRefs: serializeAssetRefs(l.assetRefs) } : {}),
      ...(l.seeThrough ? { seeThrough: { ...l.seeThrough, modelRevisions: [...l.seeThrough.modelRevisions] } } : {}),
      transform: l.transform,
      provenance: l.provenance,
      groupId: l.groupId,
      inferred: l.inferred,
      ...(l.userCorrected ? { userCorrected: true } : {}),
    })),
  };
}

export function uint8ToBase64(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(out);
}

export function base64ToUint8(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export interface MaskToolSettings {
  mode: 'paint' | 'erase';
  size: number;
  hardness: number;
  opacity: number;
  flow: number;
  featherRadius: number;
  growRadius: number;
  keyColor: string;
  keyTolerance: number;
  overlayColor: string;
  overlayOpacity: number;
}

export const DEFAULT_MASK_TOOL: MaskToolSettings = {
  mode: 'paint',
  size: 24,
  hardness: 0.6,
  opacity: 1,
  flow: 1,
  featherRadius: 2,
  growRadius: 2,
  keyColor: '#ffffff',
  keyTolerance: 24,
  overlayColor: '#ff2d9a',
  overlayOpacity: 0.55,
};

export interface DepthToolSettings {
  mode: 'near' | 'far' | 'set' | 'erase' | 'smooth' | 'sharpen' | 'blur' | 'flatten' | 'sample';
  size: number;
  hardness: number;
  opacity: number;
  strength: number;
  value: number;
  maskProtect: boolean;
  remapMin: number;
  remapMax: number;
  invert: boolean;
}

export const DEFAULT_DEPTH_TOOL: DepthToolSettings = {
  mode: 'near',
  size: 28,
  hardness: 0.5,
  opacity: 1,
  strength: 0.35,
  value: 200,
  maskProtect: true,
  remapMin: 0,
  remapMax: 255,
  invert: false,
};

export interface EditorViewPrefs {
  zoom: number;
  panX: number;
  panY: number;
}

export const DEFAULT_EDIT_VIEW: EditorViewPrefs = { zoom: 1, panX: 0, panY: 0 };

/** Tiled before/after patch for one editing stroke or operation. */
export interface EditPatch {
  x: number;
  y: number;
  w: number;
  h: number;
  before: Uint8Array;
  after: Uint8Array;
}

export type LayerEditTarget = 'alpha' | 'depth';

export interface LayerEditCommandMeta {
  /** Selected scene layer receiving this edit. */
  layerId: string;
  /** Stable asset slot id affected by this edit. */
  assetId: string;
  target: LayerEditTarget;
  label: string;
  /** Layer edit revision before/after applying this transaction. */
  beforeRevision: number;
  afterRevision: number;
  /** Whether the layer had user-edited alpha/depth before/after this transaction. */
  beforeEdited: boolean;
  afterEdited: boolean;
  /** Whether the layer carried user corrections before/after this transaction. */
  beforeCorrected?: boolean;
  afterCorrected?: boolean;
  /** Per-layer asset ownership snapshot before/after (hashes/refs). */
  beforeRefs?: LayerAssetRefs;
  afterRefs?: LayerAssetRefs;
  /** True when the command's patches/buffers hold alpha matte (layer.mask) bytes; alpha depth always layerDepth. */
  bufferWidth: number;
  bufferHeight: number;
}

export type EditCommand =
  | { kind: 'patch'; target: 'mask' | 'depth'; label: string; patches: EditPatch[] }
  | { kind: 'buffer'; target: 'mask' | 'depth'; label: string; before: Uint8Array; after: Uint8Array }
  | ({ kind: 'layer-patch'; patches: EditPatch[] } & LayerEditCommandMeta)
  | ({ kind: 'layer-buffer'; before: Uint8Array; after: Uint8Array } & LayerEditCommandMeta)
  | {
      kind: 'scene';
      label: string;
      before: LayerScene;
      after: LayerScene;
      selectedBefore?: string;
      selectedAfter?: string;
      selectedBeforeIds?: string[];
      selectedAfterIds?: string[];
    };

export function maskFromSourceAlpha(sourceRgba: Uint8Array, width: number, height: number): { mask: Uint8Array; hasAlpha: boolean } {
  const mask = new Uint8Array(width * height);
  let hasAlpha = false;
  for (let i = 0; i < width * height; i++) {
    const a = sourceRgba[i * 4 + 3];
    mask[i] = a;
    if (a < 250) hasAlpha = true;
  }
  if (!hasAlpha) mask.fill(255);
  return { mask, hasAlpha };
}

export function extractRect(data: Uint8Array, width: number, x: number, y: number, w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h);
  for (let row = 0; row < h; row++) {
    const srcStart = (y + row) * width + x;
    out.set(data.subarray(srcStart, srcStart + w), row * w);
  }
  return out;
}

export function writeRect(data: Uint8Array, width: number, x: number, y: number, w: number, h: number, patch: Uint8Array): void {
  for (let row = 0; row < h; row++) {
    const dstStart = (y + row) * width + x;
    data.set(patch.subarray(row * w, (row + 1) * w), dstStart);
  }
}

export function clampRect(
  x: number,
  y: number,
  w: number,
  h: number,
  width: number,
  height: number,
): { x: number; y: number; w: number; h: number } {
  const x0 = Math.max(0, Math.min(width, Math.floor(x)));
  const y0 = Math.max(0, Math.min(height, Math.floor(y)));
  const x1 = Math.max(0, Math.min(width, Math.ceil(x + w)));
  const y1 = Math.max(0, Math.min(height, Math.ceil(y + h)));
  return { x: x0, y: y0, w: Math.max(0, x1 - x0), h: Math.max(0, y1 - y0) };
}

export function sceneFromMask(options: {
  scene: LayerScene;
  mask: Uint8Array;
  width: number;
  height: number;
  name?: string;
  selectedId?: string;
  depthOffset?: number;
}): { scene: LayerScene; selectedId: string } {
  const { scene, mask, width, height } = options;
  if (mask.length !== width * height) throw new RangeError('Mask dimensions do not match source');
  const next = cloneScene(scene);
  let n = 1;
  while (next.layers.some((l) => l.id === `layer-${n}`)) n++;
  const id = `layer-${n}`;
  const idx = Math.max(
    0,
    next.layers.findIndex((l) => l.id === (options.selectedId ?? 'source')),
  );
  const layer: SceneLayer = {
    id,
    name: sanitizeSceneText(options.name, `Cutout ${n}`),
    kind: 'cutout',
    nodeType: 'image-layer',
    editRevision: 0,
    sourceAssetId: 'source',
    visible: true,
    locked: false,
    opacity: 1,
    mask: new Uint8Array(mask),
    transform: { ...IDENTITY_TRANSFORM, depthOffset: options.depthOffset ?? 0 },
    provenance: 'masked-keyed',
    groupId: null,
    inferred: false,
  };
  next.layers.splice(idx + 1, 0, layer);
  return { scene: next, selectedId: id };
}

export function reorderLayer(scene: LayerScene, id: string, direction: -1 | 1): LayerScene {
  const next = cloneScene(scene);
  const i = next.layers.findIndex((l) => l.id === id);
  const j = i + direction;
  if (i < 0 || j < 0 || j >= next.layers.length) return scene;
  [next.layers[i], next.layers[j]] = [next.layers[j], next.layers[i]];
  return next;
}

export function canDeleteLayer(layer: SceneLayer | undefined): boolean {
  return Boolean(layer && layer.kind !== 'source');
}
