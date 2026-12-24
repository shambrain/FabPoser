// Additive v0.10 animation bundle persistence for the existing v5 project
// container. The binary container gains an optional `animation` manifest entry;
// projects without it are unchanged. Every derived asset is content-addressed,
// hash-verified and referenced by a stable semantic asset id.

import { sha256Hex } from '../lib/sha256';
import {
  ANIMATION_SCENE_VERSION,
  ID_PATTERN,
  sanitizeAnimationScene,
  sanitizeProvenanceRecord,
  type AnimationScene,
  type ProvenanceRecord,
} from './sceneGraph';

export type DerivedAssetRole = 'rgba' | 'mask' | 'depth' | 'inpaint' | 'background';

export interface AnimationDerivedAsset {
  id: string;
  role: DerivedAssetRole;
  width: number;
  height: number;
  channels: 1 | 4;
  data: Uint8Array;
  provenance: ProvenanceRecord;
}

export interface AnimationBundle {
  scene: AnimationScene;
  assets: AnimationDerivedAsset[];
}

export interface AnimationBundleContext {
  width: number;
  height: number;
  sourceSha256: string;
}

export interface BinaryAnimationAssetDescriptor {
  id: string;
  role: DerivedAssetRole;
  width: number;
  height: number;
  channels: 1 | 4;
  sha256: string;
  provenance: ProvenanceRecord;
}

export interface BinaryAnimationManifest {
  sceneVersion: 1;
  sceneSha256: string;
  scene: unknown;
  assets: BinaryAnimationAssetDescriptor[];
}

export const MAX_ANIMATION_BUNDLE_ASSETS = 256;
export const MAX_ANIMATION_ASSET_BYTES = 128 * 1024 * 1024;

export type AnimationPersistenceErrorCode = 'INVALID_MANIFEST' | 'INVALID_ASSET' | 'HASH_MISMATCH' | 'TOO_LARGE' | 'UNSUPPORTED_VERSION';

export class AnimationPersistenceError extends Error {
  code: AnimationPersistenceErrorCode;
  constructor(code: AnimationPersistenceErrorCode, message: string) {
    super(message);
    this.name = 'AnimationPersistenceError';
    this.code = code;
  }
}

const ASSET_ROLES: DerivedAssetRole[] = ['rgba', 'mask', 'depth', 'inpaint', 'background'];
const SHA256_RE = /^[0-9a-f]{64}$/;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function parseRole(value: unknown, path: string): DerivedAssetRole {
  if (typeof value !== 'string' || !(ASSET_ROLES as string[]).includes(value)) {
    throw new AnimationPersistenceError('INVALID_MANIFEST', `${path} role is unsupported.`);
  }
  return value as DerivedAssetRole;
}

function parseAssetId(value: unknown, path: string): string {
  if (typeof value !== 'string' || !ID_PATTERN.test(value)) {
    throw new AnimationPersistenceError('INVALID_MANIFEST', `${path} id is invalid.`);
  }
  return value;
}

function parseChannels(value: unknown, path: string): 1 | 4 {
  if (value !== 1 && value !== 4) {
    throw new AnimationPersistenceError('INVALID_MANIFEST', `${path} channels must be 1 or 4.`);
  }
  return value;
}

function validateAssetProvenance(value: unknown, path: string, expectedSourceSha256: string): ProvenanceRecord {
  let provenance: ProvenanceRecord;
  try {
    provenance = sanitizeProvenanceRecord(value);
  } catch (err) {
    throw new AnimationPersistenceError(
      'INVALID_MANIFEST',
      `${path} provenance is invalid: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  if (provenance.sourceSha256 !== expectedSourceSha256) {
    throw new AnimationPersistenceError('INVALID_MANIFEST', `${path} provenance source hash does not match the project source.`);
  }
  if (provenance.kind === 'source-faithful') {
    throw new AnimationPersistenceError('INVALID_MANIFEST', `${path} cannot claim source-faithful provenance for a derived asset.`);
  }
  return provenance;
}

/**
 * Validate a bundle, ensure the scene canvas and provenance match the project
 * source, reject dangling asset references, and retain only referenced assets
 * (sorted by stable id for deterministic manifests).
 */
export function sanitizeAnimationBundle(input: unknown, context: AnimationBundleContext): AnimationBundle {
  if (!isRecord(input)) throw new AnimationPersistenceError('INVALID_MANIFEST', 'Animation bundle must be an object.');
  const ctx = validateContext(context);
  let scene: AnimationScene;
  try {
    scene = sanitizeAnimationScene(input.scene, {
      strict: true,
      width: ctx.width,
      height: ctx.height,
      sourceSha256: ctx.sourceSha256,
    });
  } catch (err) {
    throw new AnimationPersistenceError(
      'INVALID_MANIFEST',
      `Animation scene is invalid: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  if (!Array.isArray(input.assets)) {
    throw new AnimationPersistenceError('INVALID_MANIFEST', 'Animation assets must be an array.');
  }
  if (input.assets.length > MAX_ANIMATION_BUNDLE_ASSETS) {
    throw new AnimationPersistenceError('TOO_LARGE', `Animation bundle exceeds ${MAX_ANIMATION_BUNDLE_ASSETS} derived assets.`);
  }
  const assetsById = new Map<string, AnimationDerivedAsset>();
  for (let i = 0; i < input.assets.length; i++) {
    const path = `animation.assets[${i}]`;
    const raw = input.assets[i];
    if (!isRecord(raw)) throw new AnimationPersistenceError('INVALID_MANIFEST', `${path} must be an object.`);
    const id = parseAssetId(raw.id, `${path}.id`);
    if (assetsById.has(id)) throw new AnimationPersistenceError('INVALID_MANIFEST', `${path} duplicate derived asset id "${id}".`);
    const role = parseRole(raw.role, path);
    const width = raw.width;
    const height = raw.height;
    if (
      typeof width !== 'number' ||
      !Number.isInteger(width) ||
      typeof height !== 'number' ||
      !Number.isInteger(height) ||
      width !== ctx.width ||
      height !== ctx.height
    ) {
      throw new AnimationPersistenceError('INVALID_ASSET', `${path} dimensions must match the source canvas (${ctx.width}x${ctx.height}).`);
    }
    const channels = parseChannels(raw.channels, path);
    if (!(raw.data instanceof Uint8Array)) {
      throw new AnimationPersistenceError('INVALID_ASSET', `${path} data must be a Uint8Array.`);
    }
    const expectedLength = width * height * channels;
    if (raw.data.length !== expectedLength) {
      throw new AnimationPersistenceError(
        'INVALID_ASSET',
        `${path} data length (${raw.data.length}) does not match dimensions/channels (${expectedLength}).`,
      );
    }
    if (raw.data.length > MAX_ANIMATION_ASSET_BYTES) {
      throw new AnimationPersistenceError('TOO_LARGE', `${path} exceeds the derived-asset size limit.`);
    }
    const provenance = validateAssetProvenance(raw.provenance, `${path}.provenance`, ctx.sourceSha256);
    assetsById.set(id, { id, role, width, height, channels, data: raw.data, provenance });
  }

  const referenced = new Set<string>();
  for (const node of scene.nodes) {
    for (const id of node.derivedAssetIds) referenced.add(id);
    if (node.maskAssetId) referenced.add(node.maskAssetId);
    if (node.depthAssetId) referenced.add(node.depthAssetId);
  }
  let changed = false;
  for (const node of scene.nodes) {
    const refs = [
      ...node.derivedAssetIds,
      ...(node.maskAssetId ? [node.maskAssetId] : []),
      ...(node.depthAssetId ? [node.depthAssetId] : []),
    ];
    for (const id of refs) {
      if (!assetsById.has(id)) {
        throw new AnimationPersistenceError('INVALID_ASSET', `Animation node "${node.id}" references missing derived asset "${id}".`);
      }
    }
  }
  const assets = [...assetsById.values()].filter((asset) => referenced.has(asset.id)).sort((a, b) => a.id.localeCompare(b.id));
  if (assets.length !== assetsById.size) changed = true;
  void changed;
  return { scene, assets };
}

function validateContext(context: AnimationBundleContext): AnimationBundleContext {
  if (
    typeof context.width !== 'number' ||
    !Number.isInteger(context.width) ||
    context.width <= 0 ||
    context.width > 8192 ||
    typeof context.height !== 'number' ||
    !Number.isInteger(context.height) ||
    context.height <= 0 ||
    context.height > 8192 ||
    context.width * context.height > 32_000_000
  ) {
    throw new AnimationPersistenceError('INVALID_ASSET', 'Animation project source dimensions are invalid or exceed limits.');
  }
  if (typeof context.sourceSha256 !== 'string' || !SHA256_RE.test(context.sourceSha256)) {
    throw new AnimationPersistenceError('INVALID_MANIFEST', 'Animation project source hash is invalid.');
  }
  return context;
}

/** Serialize a validated bundle into manifest metadata plus hashed binary assets. */
export async function serializeAnimationForContainer(
  bundle: AnimationBundle,
  addAsset: (bytes: Uint8Array, label: string) => Promise<string>,
  context: AnimationBundleContext,
): Promise<BinaryAnimationManifest> {
  const sanitized = sanitizeAnimationBundle(bundle, context);
  const descriptors: BinaryAnimationAssetDescriptor[] = [];
  for (const asset of sanitized.assets) {
    rawAssetProvenanceGuard(asset);
    let sha256: string;
    try {
      sha256 = await addAsset(asset.data, `animation ${asset.role} ${asset.id}`);
    } catch (err) {
      if (err instanceof AnimationPersistenceError) throw err;
      throw err;
    }
    if (!SHA256_RE.test(sha256)) {
      throw new AnimationPersistenceError('HASH_MISMATCH', `Animation asset "${asset.id}" did not produce a valid SHA-256.`);
    }
    descriptors.push({
      id: asset.id,
      role: asset.role,
      width: asset.width,
      height: asset.height,
      channels: asset.channels,
      sha256,
      provenance: asset.provenance,
    });
  }
  const sceneSha256 = await sha256Hex(new TextEncoder().encode(JSON.stringify(sanitized.scene)));
  return {
    sceneVersion: ANIMATION_SCENE_VERSION,
    sceneSha256,
    scene: sanitized.scene,
    assets: descriptors,
  };
}

function rawAssetProvenanceGuard(asset: AnimationDerivedAsset): void {
  if (asset.provenance.kind === 'source-faithful') {
    throw new AnimationPersistenceError('INVALID_MANIFEST', `Animation asset "${asset.id}" cannot claim source-faithful provenance.`);
  }
}

export interface ParsedBinaryAnimation {
  animation: AnimationBundle | null;
}

/**
 * Parse and verify an optional animation manifest entry. A null/undefined entry
 * means a legacy v5 project with no animation data; it is returned as null.
 */
export async function parseAnimationFromContainer(
  raw: unknown,
  assetFor: (sha256: string, label: string) => Uint8Array,
  context: AnimationBundleContext,
): Promise<AnimationBundle>;
export async function parseAnimationFromContainer(
  raw: unknown,
  assetFor: (sha256: string, label: string) => Uint8Array,
  context: AnimationBundleContext,
): Promise<AnimationBundle | null>;
export async function parseAnimationFromContainer(
  raw: unknown,
  assetFor: (sha256: string, label: string) => Uint8Array,
  context: AnimationBundleContext,
): Promise<AnimationBundle | null> {
  if (raw === undefined || raw === null) return null;
  const ctx = validateContext(context);
  if (!isRecord(raw)) throw new AnimationPersistenceError('INVALID_MANIFEST', 'Project animation manifest is invalid.');
  if (raw.sceneVersion !== ANIMATION_SCENE_VERSION) {
    throw new AnimationPersistenceError(
      raw.sceneVersion !== undefined && typeof raw.sceneVersion === 'number' && raw.sceneVersion > ANIMATION_SCENE_VERSION
        ? 'UNSUPPORTED_VERSION'
        : 'INVALID_MANIFEST',
      `Project animation scene version ${String(raw.sceneVersion)} is not supported.`,
    );
  }
  if (typeof raw.sceneSha256 !== 'string' || !SHA256_RE.test(raw.sceneSha256)) {
    throw new AnimationPersistenceError('INVALID_MANIFEST', 'Project animation scene is missing its integrity hash.');
  }
  if (!isRecord(raw.scene)) throw new AnimationPersistenceError('INVALID_MANIFEST', 'Project animation scene is missing.');
  const actualSceneHash = await sha256Hex(new TextEncoder().encode(JSON.stringify(raw.scene)));
  if (actualSceneHash !== raw.sceneSha256) {
    throw new AnimationPersistenceError('HASH_MISMATCH', 'Project animation scene hash does not match the manifest.');
  }
  if (!Array.isArray(raw.assets) || raw.assets.length > MAX_ANIMATION_BUNDLE_ASSETS) {
    throw new AnimationPersistenceError('INVALID_MANIFEST', 'Project animation asset table is missing or exceeds limits.');
  }
  const assets: AnimationDerivedAsset[] = [];
  const seenIds = new Set<string>();
  for (let i = 0; i < raw.assets.length; i++) {
    const path = `animation.assets[${i}]`;
    const item = raw.assets[i];
    if (!isRecord(item)) throw new AnimationPersistenceError('INVALID_MANIFEST', `${path} must be an object.`);
    const id = parseAssetId(item.id, `${path}.id`);
    if (seenIds.has(id)) throw new AnimationPersistenceError('INVALID_MANIFEST', `${path} duplicate derived asset id "${id}".`);
    seenIds.add(id);
    const role = parseRole(item.role, path);
    const width = item.width;
    const height = item.height;
    if (
      typeof width !== 'number' ||
      !Number.isInteger(width) ||
      typeof height !== 'number' ||
      !Number.isInteger(height) ||
      width !== ctx.width ||
      height !== ctx.height
    ) {
      throw new AnimationPersistenceError('INVALID_ASSET', `${path} dimensions must match the source canvas (${ctx.width}x${ctx.height}).`);
    }
    const channels = parseChannels(item.channels, path);
    if (typeof item.sha256 !== 'string' || !SHA256_RE.test(item.sha256)) {
      throw new AnimationPersistenceError('INVALID_MANIFEST', `${path} sha256 is invalid.`);
    }
    const provenance = validateAssetProvenance(item.provenance, `${path}.provenance`, ctx.sourceSha256);
    let bytes: Uint8Array;
    try {
      bytes = assetFor(item.sha256, `animation ${role} ${id}`);
    } catch (err) {
      throw new AnimationPersistenceError(
        'INVALID_ASSET',
        `${path} payload is missing: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    if (!(bytes instanceof Uint8Array)) {
      throw new AnimationPersistenceError('INVALID_ASSET', `${path} payload is not binary data.`);
    }
    const expectedLength = width * height * channels;
    if (bytes.length !== expectedLength) {
      throw new AnimationPersistenceError('HASH_MISMATCH', `${path} payload length does not match declared dimensions/channels.`);
    }
    // Copy so callers cannot mutate shared container buffers through a bundle.
    const data = new Uint8Array(bytes);
    if (data.length > MAX_ANIMATION_ASSET_BYTES) {
      throw new AnimationPersistenceError('TOO_LARGE', `${path} exceeds the derived-asset size limit.`);
    }
    assets.push({ id, role, width, height, channels, data, provenance });
  }
  let bundle: AnimationBundle;
  try {
    bundle = sanitizeAnimationBundle({ scene: raw.scene, assets }, ctx);
  } catch (err) {
    if (err instanceof AnimationPersistenceError) throw err;
    throw new AnimationPersistenceError(
      'INVALID_MANIFEST',
      `Project animation data is invalid: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  if (bundle.assets.length !== assets.length) {
    throw new AnimationPersistenceError('INVALID_MANIFEST', 'Project animation asset table contains an unreferenced asset.');
  }
  // Strict round-trip symmetry: reject unknown/missing/non-canonical scene
  // fields instead of silently dropping them after hash verification.
  if (JSON.stringify(bundle.scene) !== JSON.stringify(raw.scene)) {
    throw new AnimationPersistenceError(
      'INVALID_MANIFEST',
      'Project animation scene contains unsupported, missing, or non-canonical fields.',
    );
  }
  return bundle;
}
