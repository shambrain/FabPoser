// Canonical animation-ready semantic scene graph (format v1).
//
// Additive to the existing v5 layer scene: source pixels stay immutable and
// every semantic/derived object references immutable derived assets plus
// provenance, confidence and validation state. All operations are pure and
// strict sanitization is used at persistence and mutation boundaries.

import { DEFAULT_ORBIT, sanitizeOrbit, type OrbitSettings } from '../renderer/orbitCamera';

export const ANIMATION_SCENE_FORMAT = 'fabposer-animation-scene';
export const ANIMATION_SCENE_VERSION = 1;
export const MAX_SCENE_NODES = 512;
export const MAX_SCENE_RIGS = 512;
export const MAX_SCENE_CLIPS = 256;
export const MAX_TRACKS_PER_CLIP = 4096;
export const MAX_KEYS_PER_TRACK = 4096;
export const MAX_SCENE_EVENTS = 1024;

export type SceneNodeCategory =
  | 'character'
  | 'character-part'
  | 'prop'
  | 'weapon'
  | 'vehicle'
  | 'mechanical-component'
  | 'creature'
  | 'background'
  | 'foreground'
  | 'environment'
  | 'effect'
  | 'generic';

export type NodeRole = 'object' | 'background' | 'reference' | 'effect' | 'environment';
export type ValidationState = 'approved' | 'unreviewed' | 'needs-correction' | 'rejected';
export type ProvenanceKind =
  'source-faithful' | 'masked-keyed' | 'depth-warped' | 'manually-repaired' | 'ai-inferred' | 'deterministic-heuristic';

export interface ProvenanceRecord {
  kind: ProvenanceKind;
  sourceAssetId: string;
  sourceSha256: string;
  operation: string;
  derivedFrom: string[];
  notes?: string;
  operationId?: string;
  createdAt?: string;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Vec2 {
  x: number;
  y: number;
}

export interface NodeTransform {
  x: number;
  y: number;
  rotation: number;
  scaleX: number;
  scaleY: number;
}

export interface NodeExtractionMeta {
  method: 'alpha-components' | 'color-key' | 'user-box' | 'user-point' | 'manual' | 'imported';
  prompt?: string;
  proposalId?: string;
  colorKey?: { color: string; tolerance: number; softness: number; spillRemoval: boolean };
}

export interface ObjectNode {
  id: string;
  name: string;
  category: SceneNodeCategory;
  role: NodeRole;
  parentId: string | null;
  children: string[];
  visible: boolean;
  locked: boolean;
  opacity: number;
  transform: NodeTransform;
  pivot: Vec2;
  depth: number;
  bounds: Rect;
  sourceAssetId: string;
  derivedAssetIds: string[];
  maskAssetId: string | null;
  depthAssetId: string | null;
  zIndex: number;
  rigId: string | null;
  provenance: ProvenanceRecord;
  confidence: number;
  validationState: ValidationState;
  extraction?: NodeExtractionMeta;
  userCorrected?: boolean;
}

export type RigMode = 'rigid-cutout' | 'hybrid' | 'weighted-mesh';
export type DeformationMode = 'rigid' | 'hybrid' | 'weighted';

export interface Bone {
  id: string;
  name: string;
  parentId: string | null;
  length: number;
  x: number;
  y: number;
  rotationDeg: number;
  bindX: number;
  bindY: number;
  bindRotationDeg: number;
}

export interface Joint {
  id: string;
  name: string;
  x: number;
  y: number;
  boneId: string;
}

export interface RigConstraint {
  id: string;
  type: 'rotation-limit' | 'translation-limit' | 'ik-chain' | 'pin';
  boneId: string;
  targetBoneId?: string;
  targetSocketId?: string;
  /** Optional explicit IK target in node-local coordinates (v0.11 two-bone IK). */
  targetX?: number;
  targetY?: number;
  /** Preferred two-bone IK elbow bend side (+1/-1) chosen by Motion Map. */
  bendSign?: 1 | -1;
  minDeg?: number;
  maxDeg?: number;
  minValue?: number;
  maxValue?: number;
}

export interface IkChain {
  id: string;
  name: string;
  boneIds: string[];
  targetSocketId: string | null;
}

export interface RigAttachment {
  id: string;
  name: string;
  x: number;
  y: number;
  boneId: string | null;
}

export interface RigMeshVertex {
  id: string;
  x: number;
  y: number;
  weights: Array<{ boneId: string; weight: number }>;
}

export interface RigMesh {
  id: string;
  vertices: RigMeshVertex[];
  triangles: Array<[number, number, number]>;
  deformationMode: DeformationMode;
}

export interface BindPoseEntry {
  boneId: string;
  x: number;
  y: number;
  rotationDeg: number;
}

export interface Rig {
  id: string;
  nodeId: string;
  templateId: string;
  name: string;
  mode: RigMode;
  bones: Bone[];
  joints: Joint[];
  constraints: RigConstraint[];
  ikChains: IkChain[];
  sockets: RigAttachment[];
  pins: RigAttachment[];
  attachments: string[];
  bindPose: BindPoseEntry[];
  mesh: RigMesh | null;
  provenance: ProvenanceRecord;
  validationState: ValidationState;
  confidence: number;
}

// ---------------- Additive Motion Profile schema (v0.11 Motion Map) ----------------
// A Motion Profile is the artist-facing semantic layer over one generated Rig.
// It persists user intent and corrections without replacing the rig, bones,
// mesh, IK constraints, clips or source artwork. All anchors/corrections are
// strictly validated and bounded so legacy v5 animation bundles stay readable.

export const MOTION_PROFILE_SCHEMA = 'fabposer-motion-profile';
export const MOTION_PROFILE_VERSION = 1;
export const MAX_MOTION_PROFILES = 64;
export const MAX_MOTION_HANDLES = 64;

export type MotionProfileCoordinateSpace = 'object-local-source-pixels-y-down';
export type MotionHandleRole = 'body' | 'head' | 'hand' | 'foot' | 'custom';
export type MotionHandleSolver = 'node-transform' | 'bone-rotation' | 'two-bone-ik' | 'none';
export type MotionContactSpace = 'scene-source-pixels-y-down';

export interface MotionHandle {
  /** Stable semantic handle id (e.g. mhandle:hand.l); never an array index. */
  id: string;
  role: MotionHandleRole;
  name: string;
  /** Anchor in profile.coordinateSpace (node-local source pixels). */
  anchor: Vec2;
  solver: MotionHandleSolver;
  boneId: string | null;
  chainId: string | null;
  targetSocketId: string | null;
  /** Artist-selected elbow bend side for two-bone IK (+1 or -1). */
  bendSign: 1 | -1;
  /** When true the handle's contact target is locked in scene/source space. */
  stayInPlace: boolean;
  /** Planted target in contactSpace; required when stayInPlace is true. */
  contactAnchor: Vec2 | null;
  contactSpace: MotionContactSpace | null;
  userCorrected: boolean;
}

export interface MotionProfile {
  schema: typeof MOTION_PROFILE_SCHEMA;
  version: typeof MOTION_PROFILE_VERSION;
  id: string;
  nodeId: string;
  rigId: string;
  sourceAssetId: string;
  sourceSha256: string;
  coordinateSpace: MotionProfileCoordinateSpace;
  handles: MotionHandle[];
  provenance: ProvenanceRecord;
}

export type KeyframeInterpolation = 'linear' | 'step' | 'bezier';
export type TrackKind = 'transform' | 'bone' | 'mesh' | 'camera' | 'visibility' | 'opacity';

export interface Keyframe {
  id: string;
  time: number;
  value: number | boolean;
  interpolation: KeyframeInterpolation;
  bezier?: [number, number, number, number];
}

export interface AnimationTrack {
  id: string;
  kind: TrackKind;
  targetId: string;
  property: string;
  keys: Keyframe[];
}

export interface AnimationEvent {
  id: string;
  time: number;
  name: string;
  payload?: string;
}

export interface AnimationClip {
  id: string;
  name: string;
  duration: number;
  frameRate: number;
  loop: boolean;
  tracks: AnimationTrack[];
  events: AnimationEvent[];
  provenance: ProvenanceRecord;
}

export interface SceneProvenance {
  sourceAssetId: string;
  sourceSha256: string | null;
  generator?: string;
  createdAt?: string;
}

export interface AnimationScene {
  format: typeof ANIMATION_SCENE_FORMAT;
  sceneVersion: typeof ANIMATION_SCENE_VERSION;
  id: string;
  canvas: {
    width: number;
    height: number;
    colorProfile: 'srgb';
    coordinateSystem: 'source-pixels-y-down';
  };
  frameRate: number;
  duration: number;
  background: { color: string; transparent: boolean };
  camera: OrbitSettings;
  nodes: ObjectNode[];
  rigs: Rig[];
  /** Additive semantic Motion Profiles; empty for legacy scenes. */
  motionProfiles: MotionProfile[];
  clips: AnimationClip[];
  selectedClipId: string | null;
  provenance?: SceneProvenance;
}

export interface SceneValidationResult {
  ok: boolean;
  errors: string[];
  warnings: string[];
}

export interface SceneSanitizeOptions {
  strict?: boolean;
  /** Optional project-level source constraint. */
  sourceSha256?: string;
  width?: number;
  height?: number;
}

export const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9:_.-]{0,159}$/;
const SHA256_RE = /^[0-9a-f]{64}$/;
const HEX_COLOR_RE = /^#[0-9a-f]{6}$/i;

const CATEGORIES: SceneNodeCategory[] = [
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
const ROLES: NodeRole[] = ['object', 'background', 'reference', 'effect', 'environment'];
const VALIDATION_STATES: ValidationState[] = ['approved', 'unreviewed', 'needs-correction', 'rejected'];
const PROVENANCE_KINDS: ProvenanceKind[] = [
  'source-faithful',
  'masked-keyed',
  'depth-warped',
  'manually-repaired',
  'ai-inferred',
  'deterministic-heuristic',
];
const RIG_MODES: RigMode[] = ['rigid-cutout', 'hybrid', 'weighted-mesh'];
const DEFORMATION_MODES: DeformationMode[] = ['rigid', 'hybrid', 'weighted'];
const INTERPOLATIONS: KeyframeInterpolation[] = ['linear', 'step', 'bezier'];
const TRACK_KINDS: TrackKind[] = ['transform', 'bone', 'mesh', 'camera', 'visibility', 'opacity'];
const TRANSFORM_PROPS = new Set(['x', 'y', 'rotation', 'scaleX', 'scaleY']);
const CAMERA_PROPS = new Set(['yawDeg', 'pitchDeg', 'rollDeg', 'fovDeg', 'zoom', 'panX', 'panY', 'targetX', 'targetY', 'targetZ']);
const CONSTRAINT_TYPES: RigConstraint['type'][] = ['rotation-limit', 'translation-limit', 'ik-chain', 'pin'];

const MAX_TRANSLATE = 8192;
const MAX_ROTATION = 36000;
const MIN_SCALE = 0.01;
const MAX_SCALE = 100;
const MAX_RIG_BONES = 256;
const MAX_RIG_VERTICES = 4096;
const MAX_RIG_TRIANGLES = 8192;

function fail(path: string, message: string): never {
  throw new Error(`Animation scene ${path}: ${message}`);
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function finite(v: unknown, path: string, strict: boolean, fallback = 0): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) {
    if (strict) fail(path, 'must be a finite number.');
    return fallback;
  }
  return v;
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function optionalRecord(v: unknown): Record<string, unknown> {
  return isRecord(v) ? v : {};
}

function requireRecord(v: unknown, path: string, strict: boolean): Record<string, unknown> {
  if (!isRecord(v)) {
    if (strict) fail(path, 'must be an object.');
    return {};
  }
  return v;
}

function requireBool(v: unknown, path: string, strict: boolean, fallback: boolean): boolean {
  if (typeof v !== 'boolean') {
    if (strict) fail(path, 'must be a boolean.');
    return fallback;
  }
  return v;
}

function requireString(v: unknown, path: string, strict: boolean, fallback = '', maxLength = 200): string {
  if (typeof v !== 'string') {
    if (strict) fail(path, 'must be a string.');
    return fallback;
  }
  // Strip XML-illegal controls and normalise trims while preserving meaningful spaces.
  const cleaned = v
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
    .trim()
    .slice(0, maxLength);
  if (!cleaned && strict) fail(path, 'must not be empty.');
  return cleaned || fallback;
}

function requireId(v: unknown, path: string, strict: boolean, fallback = ''): string {
  const s = requireString(v, path, strict, fallback, 160);
  if (!ID_PATTERN.test(s)) {
    if (strict) fail(path, 'must be a stable id (letters, digits, : _ . -).');
    return fallback;
  }
  return s;
}

function enumValue<T extends string>(v: unknown, allowed: readonly T[], path: string, strict: boolean, fallback: T): T {
  if (typeof v !== 'string' || !(allowed as readonly string[]).includes(v)) {
    if (strict) fail(path, `must be one of ${allowed.join(', ')}.`);
    return fallback;
  }
  return v as T;
}

function optionalHexColor(v: unknown, path: string, strict: boolean, fallback: string): string {
  if (typeof v !== 'string' || !HEX_COLOR_RE.test(v)) {
    if (strict) fail(path, 'must be a #rrggbb color.');
    return fallback;
  }
  return v.toLowerCase();
}

function sanitizeName(v: unknown, path: string, strict: boolean, fallback: string): string {
  return requireString(v, path, strict, fallback, 120);
}

function sanitizeProvenance(input: unknown, path: string, strict: boolean, expectedSourceSha256?: string | null): ProvenanceRecord {
  const o = requireRecord(input, path, strict);
  const kind = enumValue(o.kind, PROVENANCE_KINDS, `${path}.kind`, strict, 'deterministic-heuristic');
  const sourceAssetId = requireString(o.sourceAssetId, `${path}.sourceAssetId`, strict, 'source', 160);
  if (strict && sourceAssetId !== 'source') fail(`${path}.sourceAssetId`, 'must reference immutable source.');
  const sourceSha256 = requireString(o.sourceSha256, `${path}.sourceSha256`, strict, '', 64);
  if (strict && !SHA256_RE.test(sourceSha256)) fail(`${path}.sourceSha256`, 'must be a 64-char lowercase SHA-256.');
  if (strict && expectedSourceSha256 && sourceSha256 !== expectedSourceSha256) {
    fail(`${path}.sourceSha256`, 'does not match the immutable project source hash.');
  }
  const operation = requireString(o.operation, `${path}.operation`, strict, 'unknown operation', 240);
  let derivedFrom: string[] = [];
  if (o.derivedFrom !== undefined) {
    if (!Array.isArray(o.derivedFrom)) {
      if (strict) fail(`${path}.derivedFrom`, 'must be an array.');
    } else {
      if (o.derivedFrom.length > 64) {
        if (strict) fail(`${path}.derivedFrom`, 'exceeds 64 references.');
      }
      derivedFrom = o.derivedFrom
        .map((entry, i) => {
          if (typeof entry !== 'string' || entry.length === 0 || entry.length > 160) {
            if (strict) fail(`${path}.derivedFrom[${i}]`, 'must be a non-empty reference.');
            return '';
          }
          return entry;
        })
        .filter(Boolean);
    }
  }
  const out: ProvenanceRecord = { kind, sourceAssetId, sourceSha256, operation, derivedFrom };
  if (o.notes !== undefined) out.notes = requireString(o.notes, `${path}.notes`, strict, '', 1000);
  if (o.operationId !== undefined) out.operationId = requireString(o.operationId, `${path}.operationId`, strict, '', 160);
  if (o.createdAt !== undefined) out.createdAt = requireString(o.createdAt, `${path}.createdAt`, strict, '', 80);
  return out;
}

function sanitizeTransform(input: unknown, path: string, strict: boolean): NodeTransform {
  const o = requireRecord(input, path, strict);
  const x = finite(o.x, `${path}.x`, strict, 0);
  const y = finite(o.y, `${path}.y`, strict, 0);
  const rotation = finite(o.rotation, `${path}.rotation`, strict, 0);
  const scaleX = finite(o.scaleX, `${path}.scaleX`, strict, 1);
  const scaleY = finite(o.scaleY, `${path}.scaleY`, strict, 1);
  if (strict) {
    if (Math.abs(x) > MAX_TRANSLATE || Math.abs(y) > MAX_TRANSLATE) fail(path, 'translation exceeds bounds.');
    if (Math.abs(rotation) > MAX_ROTATION) fail(`${path}.rotation`, 'rotation exceeds bounds.');
    if (scaleX < MIN_SCALE || scaleX > MAX_SCALE || scaleY < MIN_SCALE || scaleY > MAX_SCALE)
      fail(path, 'scale is outside the supported bounds.');
  }
  return {
    x: clamp(x, -MAX_TRANSLATE, MAX_TRANSLATE),
    y: clamp(y, -MAX_TRANSLATE, MAX_TRANSLATE),
    rotation: clamp(rotation, -MAX_ROTATION, MAX_ROTATION),
    scaleX: clamp(scaleX, MIN_SCALE, MAX_SCALE),
    scaleY: clamp(scaleY, MIN_SCALE, MAX_SCALE),
  };
}

function sanitizeVec2(input: unknown, path: string, strict: boolean): Vec2 {
  const o = requireRecord(input, path, strict);
  return {
    x: clamp(finite(o.x, `${path}.x`, strict, 0), -MAX_TRANSLATE, MAX_TRANSLATE),
    y: clamp(finite(o.y, `${path}.y`, strict, 0), -MAX_TRANSLATE, MAX_TRANSLATE),
  };
}

function sanitizeBounds(input: unknown, path: string, strict: boolean): Rect {
  const o = requireRecord(input, path, strict);
  const x = finite(o.x, `${path}.x`, strict, 0);
  const y = finite(o.y, `${path}.y`, strict, 0);
  const width = finite(o.width, `${path}.width`, strict, 0);
  const height = finite(o.height, `${path}.height`, strict, 0);
  if (strict && (width < 0 || height < 0)) fail(path, 'width/height must be non-negative.');
  return {
    x: clamp(x, -MAX_TRANSLATE, MAX_TRANSLATE),
    y: clamp(y, -MAX_TRANSLATE, MAX_TRANSLATE),
    width: clamp(width, 0, 1_000_000),
    height: clamp(height, 0, 1_000_000),
  };
}

function sanitizeAssetIdList(input: unknown, path: string, strict: boolean): string[] {
  if (input === undefined) return [];
  if (!Array.isArray(input)) {
    if (strict) fail(path, 'must be an array.');
    return [];
  }
  if (input.length > 64) {
    if (strict) fail(path, 'exceeds 64 asset references.');
    input = input.slice(0, 64);
  }
  const arr = input as unknown[];
  const out: string[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < arr.length; i++) {
    const id = requireId(arr[i], `${path}[${i}]`, strict, `asset:${i}`);
    if (seen.has(id)) {
      if (strict) fail(`${path}[${i}]`, 'duplicate asset reference.');
      continue;
    }
    seen.add(id);
    out.push(id);
  }
  return out;
}

function sanitizeExtractionMeta(input: unknown, path: string, strict: boolean): NodeExtractionMeta | undefined {
  if (input === undefined) return undefined;
  const o = requireRecord(input, path, strict);
  const method = enumValue(
    o.method,
    ['alpha-components', 'color-key', 'user-box', 'user-point', 'manual', 'imported'] as const,
    `${path}.method`,
    strict,
    'manual',
  );
  const out: NodeExtractionMeta = { method };
  if (o.prompt !== undefined) out.prompt = requireString(o.prompt, `${path}.prompt`, strict, '', 240);
  if (o.proposalId !== undefined) out.proposalId = requireString(o.proposalId, `${path}.proposalId`, strict, '', 160);
  if (o.colorKey !== undefined) {
    const ck = requireRecord(o.colorKey, `${path}.colorKey`, strict);
    out.colorKey = {
      color: optionalHexColor(ck.color, `${path}.colorKey.color`, strict, '#ffffff'),
      tolerance: clamp(finite(ck.tolerance, `${path}.colorKey.tolerance`, strict, 0), 0, 1),
      softness: clamp(finite(ck.softness, `${path}.colorKey.softness`, strict, 0), 0, 1),
      spillRemoval: requireBool(ck.spillRemoval, `${path}.colorKey.spillRemoval`, strict, false),
    };
  }
  return out;
}

function sanitizeNodes(input: unknown, path: string, strict: boolean, expectedSourceSha256?: string | null): ObjectNode[] {
  if (!Array.isArray(input)) {
    if (strict) fail(path, 'must be an array.');
    return [];
  }
  if (input.length > MAX_SCENE_NODES) {
    if (strict) fail(path, `exceeds ${MAX_SCENE_NODES} nodes.`);
    input = input.slice(0, MAX_SCENE_NODES);
  }
  const arr = input as unknown[];
  const parsed: Array<{ order: number; node: ObjectNode }> = [];
  const ids = new Set<string>();
  for (let i = 0; i < arr.length; i++) {
    const p = `${path}[${i}]`;
    const raw = requireRecord(arr[i], p, strict);
    const id = requireId(raw.id, `${p}.id`, strict, `node:invalid-${i}`);
    if (ids.has(id)) {
      if (strict) fail(`${p}.id`, `duplicate node id "${id}".`);
      continue;
    }
    ids.add(id);

    if (raw.children !== undefined && !Array.isArray(raw.children) && strict) {
      fail(`${p}.children`, 'must be an array.');
    }
    const category = enumValue(raw.category, CATEGORIES, `${p}.category`, strict, 'generic');
    const role = enumValue(raw.role, ROLES, `${p}.role`, strict, 'object');
    const parentId = raw.parentId === null || raw.parentId === undefined ? null : requireId(raw.parentId, `${p}.parentId`, strict, '');
    const visible = requireBool(raw.visible, `${p}.visible`, strict, true);
    const locked = requireBool(raw.locked, `${p}.locked`, strict, false);
    const opacity = finite(raw.opacity, `${p}.opacity`, strict, 1);
    if (strict && (opacity < 0 || opacity > 1)) fail(`${p}.opacity`, 'must be between 0 and 1.');
    const transform = sanitizeTransform(raw.transform, `${p}.transform`, strict);
    const pivot = sanitizeVec2(raw.pivot, `${p}.pivot`, strict);
    const depth = finite(raw.depth, `${p}.depth`, strict, 0);
    if (strict && (depth < 0 || depth > 1)) fail(`${p}.depth`, 'must be between 0 and 1.');
    const bounds = sanitizeBounds(raw.bounds, `${p}.bounds`, strict);
    const sourceAssetId = requireString(raw.sourceAssetId, `${p}.sourceAssetId`, strict, 'source', 160);
    if (strict && sourceAssetId !== 'source') fail(`${p}.sourceAssetId`, 'must reference immutable source asset.');
    const derivedAssetIds = sanitizeAssetIdList(raw.derivedAssetIds, `${p}.derivedAssetIds`, strict);
    const maskAssetId =
      raw.maskAssetId === null || raw.maskAssetId === undefined ? null : requireId(raw.maskAssetId, `${p}.maskAssetId`, strict, '');
    const depthAssetId =
      raw.depthAssetId === null || raw.depthAssetId === undefined ? null : requireId(raw.depthAssetId, `${p}.depthAssetId`, strict, '');
    const zIndex = finite(raw.zIndex, `${p}.zIndex`, strict, i);
    if (strict && (!Number.isInteger(zIndex) || zIndex < 0)) fail(`${p}.zIndex`, 'must be a non-negative integer.');
    const rigId = raw.rigId === null || raw.rigId === undefined ? null : requireId(raw.rigId, `${p}.rigId`, strict, '');
    const provenance = sanitizeProvenance(raw.provenance, `${p}.provenance`, strict, expectedSourceSha256);
    const confidence = finite(raw.confidence, `${p}.confidence`, strict, 0.5);
    if (strict && (confidence < 0 || confidence > 1)) fail(`${p}.confidence`, 'must be between 0 and 1.');
    const validationState = enumValue(raw.validationState, VALIDATION_STATES, `${p}.validationState`, strict, 'unreviewed');
    const extraction = sanitizeExtractionMeta(raw.extraction, `${p}.extraction`, strict);
    const node: ObjectNode = {
      id,
      name: sanitizeName(raw.name, `${p}.name`, strict, `Object ${i + 1}`),
      category,
      role,
      parentId,
      children: [],
      visible,
      locked,
      opacity: clamp(opacity, 0, 1),
      transform,
      pivot,
      depth: clamp(depth, 0, 1),
      bounds,
      sourceAssetId,
      derivedAssetIds,
      maskAssetId,
      depthAssetId,
      zIndex: Math.round(zIndex),
      rigId,
      provenance,
      confidence: clamp(confidence, 0, 1),
      validationState,
    };
    if (extraction) node.extraction = extraction;
    if (raw.userCorrected === true) node.userCorrected = true;
    parsed.push({ order: i, node });
  }

  parsed.sort((a, b) => a.node.zIndex - b.node.zIndex || a.order - b.order);
  const byId = new Map(parsed.map((entry) => [entry.node.id, entry.node]));
  for (const { node } of parsed) {
    if (node.parentId !== null) {
      if (node.parentId === node.id) {
        if (strict) fail(`${path}[${node.id}].parentId`, 'node cannot parent itself.');
        node.parentId = null;
      } else if (!byId.has(node.parentId)) {
        if (strict) fail(`${path}[${node.id}].parentId`, `parent "${node.parentId}" does not exist.`);
        node.parentId = null;
      }
    }
    if (node.role === 'reference' && node.parentId !== null) {
      if (strict) fail(`${path}[${node.id}].parentId`, 'immutable reference node must be a root node.');
      node.parentId = null;
    }
  }
  // Cycle detection.
  for (const { node } of parsed) {
    const seen = new Set<string>([node.id]);
    let parent = node.parentId;
    while (parent !== null) {
      if (seen.has(parent)) {
        if (strict) fail(`${path}[${node.id}].parentId`, 'parent chain contains a cycle.');
        node.parentId = null;
        break;
      }
      seen.add(parent);
      parent = byId.get(parent)?.parentId ?? null;
    }
  }
  // Canonical z order and derived child lists.
  const nodes = parsed.map((entry) => entry.node);
  for (let i = 0; i < nodes.length; i++) nodes[i].zIndex = i;
  for (const node of nodes) node.children = [];
  for (const node of nodes) {
    if (node.parentId) byId.get(node.parentId)!.children.push(node.id);
  }
  return nodes;
}

function sanitizeRigs(input: unknown, path: string, nodes: ObjectNode[], strict: boolean, expectedSourceSha256?: string | null): Rig[] {
  if (input === undefined) return [];
  if (!Array.isArray(input)) {
    if (strict) fail(path, 'must be an array.');
    return [];
  }
  if (input.length > MAX_SCENE_RIGS) {
    if (strict) fail(path, `exceeds ${MAX_SCENE_RIGS} rigs.`);
    input = input.slice(0, MAX_SCENE_RIGS);
  }
  const arr = input as unknown[];
  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  const rigs: Rig[] = [];
  const rigIds = new Set<string>();
  const riggedNodes = new Set<string>();
  for (let i = 0; i < arr.length; i++) {
    const p = `${path}[${i}]`;
    const raw = requireRecord(arr[i], p, strict);
    const id = requireId(raw.id, `${p}.id`, strict, `rig:invalid-${i}`);
    if (rigIds.has(id)) {
      if (strict) fail(`${p}.id`, `duplicate rig id "${id}".`);
      continue;
    }
    rigIds.add(id);
    const nodeId = requireId(raw.nodeId, `${p}.nodeId`, strict, '');
    const node = nodeById.get(nodeId);
    if (!node) {
      if (strict) fail(`${p}.nodeId`, `node "${nodeId}" does not exist.`);
      continue;
    }
    if (node.role === 'reference') {
      if (strict) fail(`${p}.nodeId`, 'immutable reference node cannot receive a rig.');
      continue;
    }
    if (riggedNodes.has(nodeId)) {
      if (strict) fail(`${p}.nodeId`, `node "${nodeId}" already has a rig.`);
      continue;
    }
    riggedNodes.add(nodeId);
    const templateId = requireId(raw.templateId, `${p}.templateId`, strict, 'generic');
    const name = sanitizeName(raw.name, `${p}.name`, strict, 'Rig');
    const mode = enumValue(raw.mode, RIG_MODES, `${p}.mode`, strict, 'rigid-cutout');

    if (!Array.isArray(raw.bones) || raw.bones.length === 0) {
      if (strict) fail(`${p}.bones`, 'must contain at least one bone.');
      continue;
    }
    if (raw.bones.length > MAX_RIG_BONES) {
      if (strict) fail(`${p}.bones`, `exceeds ${MAX_RIG_BONES} bones.`);
    }
    const boneSlice = raw.bones.slice(0, MAX_RIG_BONES);
    const bones: Bone[] = [];
    const boneIds = new Set<string>();
    for (let b = 0; b < boneSlice.length; b++) {
      const bp = `${p}.bones[${b}]`;
      const rb = requireRecord(boneSlice[b], bp, strict);
      const bid = requireId(rb.id, `${bp}.id`, strict, `bone:invalid-${b}`);
      if (boneIds.has(bid)) {
        if (strict) fail(`${bp}.id`, `duplicate bone id "${bid}".`);
        continue;
      }
      boneIds.add(bid);
      const parentId = rb.parentId === null || rb.parentId === undefined ? null : requireId(rb.parentId, `${bp}.parentId`, strict, '');
      const length = finite(rb.length, `${bp}.length`, strict, 0);
      if (strict && (length < 0 || length > 100000)) fail(`${bp}.length`, 'must be non-negative and bounded.');
      const x = finite(rb.x, `${bp}.x`, strict, 0);
      const y = finite(rb.y, `${bp}.y`, strict, 0);
      const rotationDeg = finite(rb.rotationDeg, `${bp}.rotationDeg`, strict, 0);
      const bindX = finite(rb.bindX, `${bp}.bindX`, strict, x);
      const bindY = finite(rb.bindY, `${bp}.bindY`, strict, y);
      const bindRotationDeg = finite(rb.bindRotationDeg, `${bp}.bindRotationDeg`, strict, rotationDeg);
      bones.push({
        id: bid,
        name: sanitizeName(rb.name, `${bp}.name`, strict, bid),
        parentId,
        length,
        x,
        y,
        rotationDeg,
        bindX,
        bindY,
        bindRotationDeg,
      });
    }
    if (bones.length === 0) continue;
    for (const bone of bones) {
      if (bone.parentId !== null) {
        if (bone.parentId === bone.id) {
          if (strict) fail(`${p}.bones[${bone.id}].parentId`, 'bone cannot parent itself.');
          bone.parentId = null;
        } else if (!boneIds.has(bone.parentId)) {
          if (strict) fail(`${p}.bones[${bone.id}].parentId`, `parent bone "${bone.parentId}" does not exist.`);
          bone.parentId = null;
        }
      }
    }
    const parentById = new Map(bones.map((entry) => [entry.id, entry.parentId]));
    for (const bone of bones) {
      const seen = new Set<string>([bone.id]);
      let parent = bone.parentId;
      while (parent !== null) {
        if (seen.has(parent)) {
          if (strict) fail(`${p}.bones[${bone.id}].parentId`, 'bone hierarchy contains a cycle.');
          bone.parentId = null;
          break;
        }
        seen.add(parent);
        parent = parentById.get(parent) ?? null;
      }
    }

    const sanitizeAttachments = (key: 'sockets' | 'pins', max: number): RigAttachment[] => {
      const arr = raw[key];
      if (arr === undefined) return [];
      if (!Array.isArray(arr)) {
        if (strict) fail(`${p}.${key}`, 'must be an array.');
        return [];
      }
      if (arr.length > max) {
        if (strict) fail(`${p}.${key}`, `exceeds ${max} entries.`);
      }
      const out: RigAttachment[] = [];
      const seen = new Set<string>();
      const slice = arr.slice(0, max);
      for (let k = 0; k < slice.length; k++) {
        const ap = `${p}.${key}[${k}]`;
        const ra = requireRecord(slice[k], ap, strict);
        const aid = requireId(ra.id, `${ap}.id`, strict, `${key}:invalid-${k}`);
        if (seen.has(aid)) {
          if (strict) fail(`${ap}.id`, `duplicate ${key} id "${aid}".`);
          continue;
        }
        seen.add(aid);
        const bid = ra.boneId === null || ra.boneId === undefined ? null : requireId(ra.boneId, `${ap}.boneId`, strict, '');
        if (bid !== null && !boneIds.has(bid)) {
          if (strict) fail(`${ap}.boneId`, `bone "${bid}" does not exist.`);
          continue;
        }
        out.push({
          id: aid,
          name: sanitizeName(ra.name, `${ap}.name`, strict, aid),
          x: finite(ra.x, `${ap}.x`, strict, 0),
          y: finite(ra.y, `${ap}.y`, strict, 0),
          boneId: bid,
        });
      }
      return out;
    };
    const sockets = sanitizeAttachments('sockets', 256);
    const pins = sanitizeAttachments('pins', 256);
    const socketIds = new Set(sockets.map((s) => s.id));

    const joints: Joint[] = [];
    if (raw.joints !== undefined) {
      if (!Array.isArray(raw.joints)) {
        if (strict) fail(`${p}.joints`, 'must be an array.');
      } else {
        if (raw.joints.length > 512) {
          if (strict) fail(`${p}.joints`, 'exceeds 512 joints.');
        }
        const jointIds = new Set<string>();
        for (let j = 0; j < Math.min(512, raw.joints.length); j++) {
          const jp = `${p}.joints[${j}]`;
          const rj = requireRecord(raw.joints[j], jp, strict);
          const jid = requireId(rj.id, `${jp}.id`, strict, `joint:invalid-${j}`);
          if (jointIds.has(jid)) {
            if (strict) fail(`${jp}.id`, `duplicate joint id "${jid}".`);
            continue;
          }
          jointIds.add(jid);
          const bid = requireId(rj.boneId, `${jp}.boneId`, strict, '');
          if (!boneIds.has(bid)) {
            if (strict) fail(`${jp}.boneId`, `bone "${bid}" does not exist.`);
            continue;
          }
          joints.push({
            id: jid,
            name: sanitizeName(rj.name, `${jp}.name`, strict, jid),
            x: finite(rj.x, `${jp}.x`, strict, 0),
            y: finite(rj.y, `${jp}.y`, strict, 0),
            boneId: bid,
          });
        }
      }
    }

    const constraints: RigConstraint[] = [];
    if (raw.constraints !== undefined) {
      if (!Array.isArray(raw.constraints)) {
        if (strict) fail(`${p}.constraints`, 'must be an array.');
      } else {
        if (raw.constraints.length > 512) {
          if (strict) fail(`${p}.constraints`, 'exceeds 512 constraints.');
        }
        const constraintIds = new Set<string>();
        for (let c = 0; c < Math.min(512, raw.constraints.length); c++) {
          const cp = `${p}.constraints[${c}]`;
          const rc = requireRecord(raw.constraints[c], cp, strict);
          const cid = requireId(rc.id, `${cp}.id`, strict, `constraint:invalid-${c}`);
          if (constraintIds.has(cid)) {
            if (strict) fail(`${cp}.id`, `duplicate constraint id "${cid}".`);
            continue;
          }
          constraintIds.add(cid);
          const type = enumValue(rc.type, CONSTRAINT_TYPES, `${cp}.type`, strict, 'rotation-limit');
          const bid = requireId(rc.boneId, `${cp}.boneId`, strict, '');
          if (!boneIds.has(bid)) {
            if (strict) fail(`${cp}.boneId`, `bone "${bid}" does not exist.`);
            continue;
          }
          const constraint: RigConstraint = { id: cid, type, boneId: bid };
          if (rc.targetBoneId !== undefined && rc.targetBoneId !== null) {
            const targetBoneId = requireId(rc.targetBoneId, `${cp}.targetBoneId`, strict, '');
            if (!boneIds.has(targetBoneId)) {
              if (strict) fail(`${cp}.targetBoneId`, `bone "${targetBoneId}" does not exist.`);
            } else constraint.targetBoneId = targetBoneId;
          }
          if (rc.targetSocketId !== undefined && rc.targetSocketId !== null) {
            const targetSocketId = requireId(rc.targetSocketId, `${cp}.targetSocketId`, strict, '');
            if (!socketIds.has(targetSocketId)) {
              if (strict) fail(`${cp}.targetSocketId`, `socket "${targetSocketId}" does not exist.`);
            } else constraint.targetSocketId = targetSocketId;
          }
          for (const key of ['minDeg', 'maxDeg', 'minValue', 'maxValue', 'targetX', 'targetY'] as const) {
            if (rc[key] !== undefined) constraint[key] = finite(rc[key], `${cp}.${key}`, strict, 0);
          }
          if (rc.bendSign !== undefined && rc.bendSign !== null) {
            if (rc.bendSign === 1 || rc.bendSign === -1) constraint.bendSign = rc.bendSign;
            else if (strict) fail(`${cp}.bendSign`, 'must be 1 or -1.');
          }
          for (const [minKey, maxKey] of [
            ['minDeg', 'maxDeg'],
            ['minValue', 'maxValue'],
          ] as const) {
            if (constraint[minKey] !== undefined && constraint[maxKey] !== undefined && constraint[minKey]! > constraint[maxKey]!) {
              if (strict) fail(cp, `${minKey} must not exceed ${maxKey}.`);
              constraint[maxKey] = constraint[minKey];
            }
          }
          if (strict && type === 'rotation-limit' && (constraint.minDeg === undefined || constraint.maxDeg === undefined)) {
            fail(cp, 'rotation-limit requires minDeg and maxDeg.');
          }
          if (strict && type === 'translation-limit' && (constraint.minValue === undefined || constraint.maxValue === undefined)) {
            fail(cp, 'translation-limit requires minValue and maxValue.');
          }
          constraints.push(constraint);
        }
      }
    }

    const ikChains: IkChain[] = [];
    if (raw.ikChains !== undefined) {
      if (!Array.isArray(raw.ikChains)) {
        if (strict) fail(`${p}.ikChains`, 'must be an array.');
      } else {
        const chainIds = new Set<string>();
        for (let k = 0; k < Math.min(64, raw.ikChains.length); k++) {
          const kp = `${p}.ikChains[${k}]`;
          const rk = requireRecord(raw.ikChains[k], kp, strict);
          const kid = requireId(rk.id, `${kp}.id`, strict, `ik:invalid-${k}`);
          if (chainIds.has(kid)) {
            if (strict) fail(`${kp}.id`, `duplicate IK chain id "${kid}".`);
            continue;
          }
          chainIds.add(kid);
          if (!Array.isArray(rk.boneIds) || rk.boneIds.length === 0) {
            if (strict) fail(`${kp}.boneIds`, 'must be a non-empty array.');
            continue;
          }
          if (rk.boneIds.length > 64) {
            if (strict) fail(`${kp}.boneIds`, 'exceeds 64 bones.');
          }
          const chainBoneIds: string[] = [];
          let valid = true;
          for (let b = 0; b < Math.min(64, rk.boneIds.length); b++) {
            const bid = requireId(rk.boneIds[b], `${kp}.boneIds[${b}]`, strict, '');
            if (!boneIds.has(bid)) {
              if (strict) fail(`${kp}.boneIds[${b}]`, `bone "${bid}" does not exist.`);
              valid = false;
              break;
            }
            if (!chainBoneIds.includes(bid)) chainBoneIds.push(bid);
          }
          if (!valid) continue;
          let targetSocketId: string | null = null;
          if (rk.targetSocketId !== undefined && rk.targetSocketId !== null) {
            targetSocketId = requireId(rk.targetSocketId, `${kp}.targetSocketId`, strict, '');
            if (!socketIds.has(targetSocketId)) {
              if (strict) fail(`${kp}.targetSocketId`, `socket "${targetSocketId}" does not exist.`);
              continue;
            }
          }
          ikChains.push({ id: kid, name: sanitizeName(rk.name, `${kp}.name`, strict, kid), boneIds: chainBoneIds, targetSocketId });
        }
      }
    }

    const attachments: string[] = [];
    if (raw.attachments !== undefined) {
      if (!Array.isArray(raw.attachments)) {
        if (strict) fail(`${p}.attachments`, 'must be an array.');
      } else {
        for (let a = 0; a < Math.min(64, raw.attachments.length); a++) {
          const nid = requireId(raw.attachments[a], `${p}.attachments[${a}]`, strict, '');
          if (!nodeById.has(nid) || nid === nodeId) {
            if (strict) fail(`${p}.attachments[${a}]`, 'must reference another existing node.');
            continue;
          }
          if (!attachments.includes(nid)) attachments.push(nid);
        }
      }
    }

    let mesh: RigMesh | null = null;
    if (raw.mesh !== undefined && raw.mesh !== null) {
      const mp = `${p}.mesh`;
      const rm = requireRecord(raw.mesh, mp, strict);
      const mid = requireId(rm.id, `${mp}.id`, strict, 'mesh:invalid');
      const deformationMode = enumValue(
        rm.deformationMode,
        DEFORMATION_MODES,
        `${mp}.deformationMode`,
        strict,
        mode === 'rigid-cutout' ? 'rigid' : mode === 'hybrid' ? 'hybrid' : 'weighted',
      );
      if (!Array.isArray(rm.vertices) || rm.vertices.length === 0) {
        if (strict) fail(`${mp}.vertices`, 'must contain at least one vertex.');
      } else {
        if (rm.vertices.length > MAX_RIG_VERTICES) {
          if (strict) fail(`${mp}.vertices`, `exceeds ${MAX_RIG_VERTICES} vertices.`);
        }
        const vertices: RigMeshVertex[] = [];
        const vertexIds = new Set<string>();
        const vertexRemap = new Map<number, number>();
        const rawVertexCount = Math.min(MAX_RIG_VERTICES, rm.vertices.length);
        for (let v = 0; v < rawVertexCount; v++) {
          const vp = `${mp}.vertices[${v}]`;
          const rv = requireRecord(rm.vertices[v], vp, strict);
          const vid = requireId(rv.id, `${vp}.id`, strict, `vertex:invalid-${v}`);
          if (vertexIds.has(vid)) {
            if (strict) fail(`${vp}.id`, `duplicate vertex id "${vid}".`);
            continue;
          }
          vertexIds.add(vid);
          if (!Array.isArray(rv.weights) || rv.weights.length === 0 || rv.weights.length > 8) {
            if (strict) fail(`${vp}.weights`, 'must contain 1..8 bone weights.');
            continue;
          }
          const weights: Array<{ boneId: string; weight: number }> = [];
          const influenceBones = new Set<string>();
          let weightSum = 0;
          let valid = true;
          for (let w = 0; w < Math.min(8, rv.weights.length); w++) {
            const wp = `${vp}.weights[${w}]`;
            const rw = requireRecord(rv.weights[w], wp, strict);
            const wb = requireId(rw.boneId, `${wp}.boneId`, strict, '');
            if (!boneIds.has(wb)) {
              if (strict) fail(`${wp}.boneId`, `bone "${wb}" does not exist.`);
              valid = false;
              break;
            }
            if (influenceBones.has(wb)) {
              if (strict) fail(`${wp}.boneId`, `duplicate bone influence "${wb}" on one vertex.`);
              valid = false;
              break;
            }
            influenceBones.add(wb);
            const weight = finite(rw.weight, `${wp}.weight`, strict, 0);
            if (strict && (weight <= 0 || weight > 1)) fail(`${wp}.weight`, 'must be in (0, 1].');
            weightSum += weight;
            weights.push({ boneId: wb, weight });
          }
          if (!valid) continue;
          if (weightSum <= 0) {
            if (strict) fail(`${vp}.weights`, 'weights must have a positive sum.');
            continue;
          }
          if (strict && Math.abs(weightSum - 1) > 0.02) fail(`${vp}.weights`, 'weights must sum to 1.');
          vertexRemap.set(v, vertices.length);
          vertices.push({ id: vid, x: finite(rv.x, `${vp}.x`, strict, 0), y: finite(rv.y, `${vp}.y`, strict, 0), weights });
        }
        const triangles: Array<[number, number, number]> = [];
        if (!Array.isArray(rm.triangles)) {
          if (strict) fail(`${mp}.triangles`, 'must be an array.');
        } else {
          if (rm.triangles.length > MAX_RIG_TRIANGLES) {
            if (strict) fail(`${mp}.triangles`, `exceeds ${MAX_RIG_TRIANGLES} triangles.`);
          }
          for (let t = 0; t < Math.min(MAX_RIG_TRIANGLES, rm.triangles.length); t++) {
            const tri = rm.triangles[t];
            if (!Array.isArray(tri) || tri.length !== 3 || tri.some((idx) => !Number.isInteger(idx) || idx < 0 || idx >= rawVertexCount)) {
              if (strict) fail(`${mp}.triangles[${t}]`, 'must contain three valid vertex indices.');
              continue;
            }
            const [rawA, rawB, rawC] = tri as [number, number, number];
            const a = vertexRemap.get(rawA);
            const b = vertexRemap.get(rawB);
            const c = vertexRemap.get(rawC);
            if (a === undefined || b === undefined || c === undefined) {
              // Lenient repair dropped an invalid vertex referenced by this triangle.
              if (strict) fail(`${mp}.triangles[${t}]`, 'triangle references a dropped vertex.');
              continue;
            }
            if (a === b || b === c || a === c) {
              if (strict) fail(`${mp}.triangles[${t}]`, 'triangle indices must be distinct.');
              continue;
            }
            const va = vertices[a];
            const vb = vertices[b];
            const vc = vertices[c];
            const area2 = (vb.x - va.x) * (vc.y - va.y) - (vb.y - va.y) * (vc.x - va.x);
            if (!Number.isFinite(area2) || Math.abs(area2) < 1e-9) {
              if (strict) fail(`${mp}.triangles[${t}]`, 'triangle has zero area.');
              continue;
            }
            triangles.push([a, b, c]);
          }
        }
        if (strict && (vertices.length < 3 || triangles.length === 0)) fail(mp, 'mesh requires at least 3 vertices and 1 triangle.');
        mesh = { id: mid, vertices, triangles, deformationMode };
      }
    }
    if (strict && mode === 'weighted-mesh' && mesh === null) fail(`${p}.mesh`, 'weighted-mesh rig mode requires a mesh.');

    rigs.push({
      id,
      nodeId,
      templateId,
      name,
      mode,
      bones,
      joints,
      constraints,
      ikChains,
      sockets,
      pins,
      attachments,
      bindPose: bones.map((b) => ({ boneId: b.id, x: b.bindX, y: b.bindY, rotationDeg: b.bindRotationDeg })),
      mesh,
      provenance: sanitizeProvenance(raw.provenance, `${p}.provenance`, strict, expectedSourceSha256),
      validationState: enumValue(raw.validationState, VALIDATION_STATES, `${p}.validationState`, strict, 'unreviewed'),
      confidence: clamp(finite(raw.confidence, `${p}.confidence`, strict, 0.5), 0, 1),
    });
  }
  const rigByNode = new Map(rigs.map((r) => [r.nodeId, r]));
  for (const node of nodes) {
    if (node.rigId !== null) {
      const rig = rigs.find((r) => r.id === node.rigId);
      if (!rig || rig.nodeId !== node.id) {
        if (strict) fail(`node "${node.id}".rigId`, 'references a rig that does not target this node.');
        node.rigId = null;
      }
    } else if (rigByNode.has(node.id)) {
      node.rigId = rigByNode.get(node.id)!.id;
    }
    if (node.rigId && rigByNode.get(node.id)?.id !== node.rigId) {
      if (strict) fail(`node "${node.id}".rigId`, 'node has more than one rig; attach exactly one.');
      node.rigId = rigByNode.get(node.id)?.id ?? null;
    }
  }
  return rigs;
}

function sanitizeClips(
  input: unknown,
  path: string,
  canvas: AnimationScene['canvas'],
  nodes: ObjectNode[],
  rigs: Rig[],
  strict: boolean,
  expectedSourceSha256?: string | null,
): AnimationClip[] {
  if (input === undefined) return [];
  if (!Array.isArray(input)) {
    if (strict) fail(path, 'must be an array.');
    return [];
  }
  if (input.length > MAX_SCENE_CLIPS) {
    if (strict) fail(path, `exceeds ${MAX_SCENE_CLIPS} clips.`);
    input = input.slice(0, MAX_SCENE_CLIPS);
  }
  const arr = input as unknown[];
  const nodeIds = new Set(nodes.map((n) => n.id));
  const rigById = new Map(rigs.map((r) => [r.id, r]));
  const clips: AnimationClip[] = [];
  const clipIds = new Set<string>();
  for (let i = 0; i < arr.length; i++) {
    const p = `${path}[${i}]`;
    const raw = requireRecord(arr[i], p, strict);
    const id = requireId(raw.id, `${p}.id`, strict, `clip:invalid-${i}`);
    if (clipIds.has(id)) {
      if (strict) fail(`${p}.id`, `duplicate clip id "${id}".`);
      continue;
    }
    clipIds.add(id);
    const name = sanitizeName(raw.name, `${p}.name`, strict, 'Clip');
    const duration = finite(raw.duration, `${p}.duration`, strict, 1);
    if (strict && (duration <= 0 || duration > 3600)) fail(`${p}.duration`, 'must be in (0, 3600] seconds.');
    const frameRate = finite(raw.frameRate, `${p}.frameRate`, strict, 24);
    if (strict && (frameRate < 1 || frameRate > 240)) fail(`${p}.frameRate`, 'must be in [1, 240] fps.');
    const loop = requireBool(raw.loop, `${p}.loop`, strict, false);
    const tracks: AnimationTrack[] = [];
    if (!Array.isArray(raw.tracks)) {
      if (strict) fail(`${p}.tracks`, 'must be an array.');
    } else {
      if (raw.tracks.length > MAX_TRACKS_PER_CLIP) {
        if (strict) fail(`${p}.tracks`, `exceeds ${MAX_TRACKS_PER_CLIP} tracks.`);
      }
      const trackIds = new Set<string>();
      for (let t = 0; t < Math.min(MAX_TRACKS_PER_CLIP, raw.tracks.length); t++) {
        const tp = `${p}.tracks[${t}]`;
        const rt = requireRecord(raw.tracks[t], tp, strict);
        const tid = requireId(rt.id, `${tp}.id`, strict, `track:invalid-${t}`);
        if (trackIds.has(tid)) {
          if (strict) fail(`${tp}.id`, `duplicate track id "${tid}".`);
          continue;
        }
        trackIds.add(tid);
        const kind = enumValue(rt.kind, TRACK_KINDS, `${tp}.kind`, strict, 'transform');
        const targetId = requireId(rt.targetId, `${tp}.targetId`, strict, '');
        const property = requireString(rt.property, `${tp}.property`, strict, 'x', 200);
        let validTarget = true;
        if (kind === 'transform') {
          if (!nodeIds.has(targetId)) validTarget = false;
          if (!TRANSFORM_PROPS.has(property)) {
            if (strict) fail(`${tp}.property`, 'must be x, y, rotation, scaleX or scaleY.');
            validTarget = false;
          }
        } else if (kind === 'opacity') {
          if (!nodeIds.has(targetId)) validTarget = false;
          if (property !== 'opacity') {
            if (strict) fail(`${tp}.property`, 'must be opacity.');
            validTarget = false;
          }
        } else if (kind === 'visibility') {
          if (!nodeIds.has(targetId)) validTarget = false;
          if (property !== 'visible') {
            if (strict) fail(`${tp}.property`, 'must be visible.');
            validTarget = false;
          }
        } else if (kind === 'camera') {
          if (targetId !== 'scene:camera') {
            if (strict) fail(`${tp}.targetId`, 'camera track target must be scene:camera.');
            validTarget = false;
          }
          if (!CAMERA_PROPS.has(property)) {
            if (strict) fail(`${tp}.property`, 'unknown camera property.');
            validTarget = false;
          }
        } else if (kind === 'bone') {
          const rig = rigById.get(targetId);
          if (!rig) {
            if (strict) fail(`${tp}.targetId`, 'rig target does not exist.');
            validTarget = false;
          }
          const match = /^bone:(.+):(rotationDeg|x|y)$/.exec(property);
          const resolvedBoneId = match ? (match[1].startsWith('bone:') ? match[1] : `bone:${match[1]}`) : null;
          if (!match || !resolvedBoneId || !rig?.bones.some((b) => b.id === resolvedBoneId)) {
            if (strict && validTarget) fail(`${tp}.property`, 'bone track must target an existing bone and property.');
            validTarget = false;
          }
        } else if (kind === 'mesh') {
          const rig = rigById.get(targetId);
          if (!rig || !rig.mesh) {
            if (strict) fail(`${tp}.targetId`, 'mesh track requires an existing rig with a mesh.');
            validTarget = false;
          }
          const match = /^mesh:(.+):(x|y)$/.exec(property);
          if (!match || !rig?.mesh?.vertices.some((v) => v.id === match[1])) {
            if (strict && validTarget) fail(`${tp}.property`, 'mesh track must target an existing mesh vertex and property.');
            validTarget = false;
          }
        }
        if (!validTarget) {
          if (strict) fail(`${tp}.targetId`, `track "${tid}" has an invalid target or property.`);
          continue;
        }
        if (!Array.isArray(rt.keys) || rt.keys.length === 0) {
          if (strict) fail(`${tp}.keys`, 'must contain at least one keyframe.');
          continue;
        }
        if (rt.keys.length > MAX_KEYS_PER_TRACK) {
          if (strict) fail(`${tp}.keys`, `exceeds ${MAX_KEYS_PER_TRACK} keyframes.`);
        }
        const keys: Keyframe[] = [];
        const keyIds = new Set<string>();
        for (let k = 0; k < Math.min(MAX_KEYS_PER_TRACK, rt.keys.length); k++) {
          const kp = `${tp}.keys[${k}]`;
          const rk = requireRecord(rt.keys[k], kp, strict);
          const kid = requireId(rk.id, `${kp}.id`, strict, `key:invalid-${k}`);
          if (keyIds.has(kid)) {
            if (strict) fail(`${kp}.id`, `duplicate key id "${kid}".`);
            continue;
          }
          keyIds.add(kid);
          const time = finite(rk.time, `${kp}.time`, strict, 0);
          if (strict && (time < 0 || time > duration + 1e-9)) fail(`${kp}.time`, `must be within clip duration 0..${duration}.`);
          const interpolation = enumValue(rk.interpolation, INTERPOLATIONS, `${kp}.interpolation`, strict, 'linear');
          const key: Keyframe = { id: kid, time, value: 0, interpolation };
          if (kind === 'visibility') {
            if (typeof rk.value !== 'boolean') {
              if (strict) fail(`${kp}.value`, 'visibility keys must be boolean.');
              key.value = false;
            } else key.value = rk.value;
          } else {
            if (typeof rk.value !== 'number' || !Number.isFinite(rk.value)) {
              if (strict) fail(`${kp}.value`, 'numeric track keys must be finite numbers.');
              key.value = 0;
            } else key.value = rk.value;
          }
          if (interpolation === 'bezier') {
            if (
              !Array.isArray(rk.bezier) ||
              rk.bezier.length !== 4 ||
              rk.bezier.some((n) => typeof n !== 'number' || !Number.isFinite(n))
            ) {
              if (strict) fail(`${kp}.bezier`, 'bezier interpolation requires four finite control values.');
              key.bezier = [0.25, 0.1, 0.25, 1];
            } else {
              const [x1, y1, x2, y2] = rk.bezier as number[];
              if (strict && (x1 < 0 || x1 > 1 || x2 < 0 || x2 > 1)) fail(`${kp}.bezier`, 'bezier control x values must be in [0, 1].');
              key.bezier = [clamp(x1, 0, 1), clamp(y1, -10, 10), clamp(x2, 0, 1), clamp(y2, -10, 10)];
            }
          }
          keys.push(key);
        }
        keys.sort((a, b) => a.time - b.time || a.id.localeCompare(b.id));
        for (let k = 1; k < keys.length; k++) {
          if (Math.abs(keys[k].time - keys[k - 1].time) < 1e-9) {
            if (strict) fail(`${tp}.keys`, `two keys share time ${keys[k].time}.`);
            keys.splice(k, 1);
            k--;
          }
        }
        if (keys.length === 0) continue;
        tracks.push({ id: tid, kind, targetId, property, keys });
      }
    }
    const events: AnimationEvent[] = [];
    if (raw.events !== undefined) {
      if (!Array.isArray(raw.events)) {
        if (strict) fail(`${p}.events`, 'must be an array.');
      } else {
        if (raw.events.length > MAX_SCENE_EVENTS) {
          if (strict) fail(`${p}.events`, `exceeds ${MAX_SCENE_EVENTS} events.`);
        }
        const eventIds = new Set<string>();
        for (let e = 0; e < Math.min(MAX_SCENE_EVENTS, raw.events.length); e++) {
          const ep = `${p}.events[${e}]`;
          const re = requireRecord(raw.events[e], ep, strict);
          const eid = requireId(re.id, `${ep}.id`, strict, `event:invalid-${e}`);
          if (eventIds.has(eid)) {
            if (strict) fail(`${ep}.id`, `duplicate event id "${eid}".`);
            continue;
          }
          eventIds.add(eid);
          const etime = finite(re.time, `${ep}.time`, strict, 0);
          if (strict && (etime < 0 || etime > duration + 1e-9)) fail(`${ep}.time`, `must be within clip duration 0..${duration}.`);
          const event: AnimationEvent = {
            id: eid,
            time: etime,
            name: sanitizeName(re.name, `${ep}.name`, strict, 'event'),
          };
          if (re.payload !== undefined) event.payload = requireString(re.payload, `${ep}.payload`, strict, '', 1000);
          events.push(event);
        }
        events.sort((a, b) => a.time - b.time || a.id.localeCompare(b.id));
      }
    }
    clips.push({
      id,
      name,
      duration,
      frameRate,
      loop,
      tracks,
      events,
      provenance: sanitizeProvenance(raw.provenance, `${p}.provenance`, strict, expectedSourceSha256),
    });
  }
  void canvas;
  return clips;
}

function sanitizeMotionProfiles(
  input: unknown,
  path: string,
  nodes: ObjectNode[],
  rigs: Rig[],
  strict: boolean,
  expectedSourceSha256?: string | null,
): MotionProfile[] {
  if (input === undefined) return [];
  if (!Array.isArray(input)) {
    if (strict) fail(path, 'must be an array.');
    return [];
  }
  if (input.length > MAX_MOTION_PROFILES) {
    if (strict) fail(path, `exceeds ${MAX_MOTION_PROFILES} motion profiles.`);
  }
  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const rigById = new Map(rigs.map((rig) => [rig.id, rig]));
  const profiles: MotionProfile[] = [];
  const profileIds = new Set<string>();
  const rigProfileIds = new Set<string>();
  for (let i = 0; i < Math.min(MAX_MOTION_PROFILES, input.length); i++) {
    const p = `${path}[${i}]`;
    const raw = requireRecord(input[i], p, strict);
    const id = requireId(raw.id, `${p}.id`, strict, `mprofile:invalid-${i}`);
    if (profileIds.has(id)) {
      if (strict) fail(`${p}.id`, `duplicate motion profile id "${id}".`);
      continue;
    }
    if (raw.schema !== MOTION_PROFILE_SCHEMA) {
      if (strict) fail(`${p}.schema`, `must be "${MOTION_PROFILE_SCHEMA}".`);
      continue;
    }
    if (raw.version !== MOTION_PROFILE_VERSION) {
      if (strict) fail(`${p}.version`, `must be ${MOTION_PROFILE_VERSION}.`);
      continue;
    }
    const nodeId = requireId(raw.nodeId, `${p}.nodeId`, strict, '');
    const rigId = requireId(raw.rigId, `${p}.rigId`, strict, '');
    const node = nodeById.get(nodeId);
    const rig = rigById.get(rigId);
    if (!node || !rig) {
      if (strict) fail(`${p}.rigId`, 'must reference an existing rig and its node.');
      continue;
    }
    if (rig.nodeId !== nodeId) {
      if (strict) fail(`${p}.rigId`, 'rig does not target the profile node.');
      continue;
    }
    if (node.role === 'reference') {
      if (strict) fail(`${p}.nodeId`, 'immutable reference node cannot own a Motion Profile.');
      continue;
    }
    if (rigProfileIds.has(rigId)) {
      if (strict) fail(`${p}.rigId`, `duplicate motion profile for rig "${rigId}".`);
      continue;
    }
    const sourceAssetId = requireString(raw.sourceAssetId, `${p}.sourceAssetId`, strict, 'source', 160);
    if (strict && sourceAssetId !== 'source') fail(`${p}.sourceAssetId`, 'must reference immutable source asset.');
    const sourceSha256 = requireString(raw.sourceSha256, `${p}.sourceSha256`, strict, '', 64);
    if (strict && !SHA256_RE.test(sourceSha256)) fail(`${p}.sourceSha256`, 'must be a 64-char lowercase SHA-256.');
    if (strict && expectedSourceSha256 && sourceSha256 !== expectedSourceSha256) {
      fail(`${p}.sourceSha256`, 'does not match the immutable project source hash.');
    }
    const coordinateSpace = enumValue(
      raw.coordinateSpace,
      ['object-local-source-pixels-y-down'] as const,
      `${p}.coordinateSpace`,
      strict,
      'object-local-source-pixels-y-down',
    );
    const provenance = sanitizeProvenance(raw.provenance, `${p}.provenance`, strict, expectedSourceSha256 ?? sourceSha256);
    if (strict && provenance.sourceSha256 !== sourceSha256) {
      fail(`${p}.provenance.sourceSha256`, 'must match the Motion Profile source hash.');
    }
    if (!Array.isArray(raw.handles)) {
      if (strict) fail(`${p}.handles`, 'must be an array.');
      continue;
    }
    let rawHandles: unknown[] = raw.handles;
    if (rawHandles.length === 0 || rawHandles.length > MAX_MOTION_HANDLES) {
      if (strict) fail(`${p}.handles`, `must contain 1..${MAX_MOTION_HANDLES} handles.`);
      if (rawHandles.length > MAX_MOTION_HANDLES) rawHandles = rawHandles.slice(0, MAX_MOTION_HANDLES);
      if (rawHandles.length === 0) continue;
    }
    const boneIds = new Set(rig.bones.map((bone) => bone.id));
    const sockets = new Map(rig.sockets.map((socket) => [socket.id, socket]));
    const chains = new Map(rig.ikChains.map((chain) => [chain.id, chain]));
    const handles: MotionHandle[] = [];
    const handleIds = new Set<string>();
    for (let h = 0; h < Math.min(MAX_MOTION_HANDLES, rawHandles.length); h++) {
      const hp = `${p}.handles[${h}]`;
      const rh = requireRecord(rawHandles[h], hp, strict);
      const handleId = requireId(rh.id, `${hp}.id`, strict, `mhandle:invalid-${h}`);
      if (handleIds.has(handleId)) {
        if (strict) fail(`${hp}.id`, `duplicate handle id "${handleId}".`);
        continue;
      }
      const role = enumValue(rh.role, ['body', 'head', 'hand', 'foot', 'custom'] as const, `${hp}.role`, strict, 'custom');
      const name = sanitizeName(rh.name, `${hp}.name`, strict, handleId);
      const anchor = sanitizeVec2(rh.anchor, `${hp}.anchor`, strict);
      const solver = enumValue(
        rh.solver,
        ['node-transform', 'bone-rotation', 'two-bone-ik', 'none'] as const,
        `${hp}.solver`,
        strict,
        'none',
      );
      const optionalId = (value: unknown, key: string, lookup: (id: string) => boolean, label: string): string | null => {
        if (value === undefined || value === null) return null;
        const ref = requireId(value, `${hp}.${key}`, strict, '');
        if (!lookup(ref)) {
          if (strict) fail(`${hp}.${key}`, `${label} "${ref}" does not exist.`);
          return null;
        }
        return ref;
      };
      const boneId = optionalId(rh.boneId, 'boneId', (ref) => boneIds.has(ref), 'bone');
      const chainId = optionalId(rh.chainId, 'chainId', (ref) => chains.has(ref), 'IK chain');
      const targetSocketId = optionalId(rh.targetSocketId, 'targetSocketId', (ref) => sockets.has(ref), 'socket');
      if (solver === 'two-bone-ik') {
        const chain = chainId ? chains.get(chainId) : null;
        const socket = targetSocketId ? sockets.get(targetSocketId) : null;
        if (!chain || !socket || !boneId || chain.boneIds[0] !== boneId || chain.targetSocketId !== targetSocketId) {
          if (strict) fail(hp, 'two-bone-ik handles must resolve to an existing chain, first bone and target socket.');
          continue;
        }
      } else if (solver === 'bone-rotation' && (!boneId || !boneIds.has(boneId))) {
        if (strict) fail(hp, 'bone-rotation handles require an existing bone.');
        continue;
      }
      let bendSign: 1 | -1 = 1;
      if (rh.bendSign !== undefined) {
        if (rh.bendSign === 1 || rh.bendSign === -1) bendSign = rh.bendSign;
        else if (strict) fail(`${hp}.bendSign`, 'must be 1 or -1.');
      }
      const stayInPlace = requireBool(rh.stayInPlace, `${hp}.stayInPlace`, strict, false);
      let contactAnchor: Vec2 | null = null;
      let contactSpace: MotionContactSpace | null = null;
      if (rh.contactAnchor !== undefined && rh.contactAnchor !== null) {
        contactAnchor = sanitizeVec2(rh.contactAnchor, `${hp}.contactAnchor`, strict);
      }
      if (rh.contactSpace !== undefined && rh.contactSpace !== null) {
        contactSpace = enumValue(
          rh.contactSpace,
          ['scene-source-pixels-y-down'] as const,
          `${hp}.contactSpace`,
          strict,
          'scene-source-pixels-y-down',
        );
      }
      if (stayInPlace && (!contactAnchor || !contactSpace)) {
        if (strict) fail(`${hp}.contactAnchor`, 'stayInPlace requires contactAnchor and contactSpace.');
        contactAnchor = null;
        contactSpace = null;
      } else if (!stayInPlace && (contactAnchor || contactSpace)) {
        if (strict) fail(`${hp}.stayInPlace`, 'contactAnchor/contactSpace require stayInPlace=true.');
        contactAnchor = null;
        contactSpace = null;
      }
      const userCorrected = requireBool(rh.userCorrected, `${hp}.userCorrected`, strict, false);
      handleIds.add(handleId);
      handles.push({
        id: handleId,
        role,
        name,
        anchor,
        solver,
        boneId,
        chainId,
        targetSocketId,
        bendSign,
        stayInPlace,
        contactAnchor,
        contactSpace,
        userCorrected,
      });
    }
    if (handles.length === 0) {
      if (strict) fail(`${p}.handles`, 'must contain at least one valid handle.');
      continue;
    }
    profileIds.add(id);
    rigProfileIds.add(rigId);
    profiles.push({
      schema: MOTION_PROFILE_SCHEMA,
      version: MOTION_PROFILE_VERSION,
      id,
      nodeId,
      rigId,
      sourceAssetId,
      sourceSha256,
      coordinateSpace,
      handles,
      provenance,
    });
  }
  return profiles;
}

function sanitizeScene(input: unknown, options: SceneSanitizeOptions, strict: boolean): AnimationScene {
  const raw = requireRecord(input, 'root', strict);
  if (raw.format !== undefined && raw.format !== ANIMATION_SCENE_FORMAT) {
    if (strict) fail('format', `must be ${ANIMATION_SCENE_FORMAT}.`);
  }
  if (raw.sceneVersion !== undefined && raw.sceneVersion !== ANIMATION_SCENE_VERSION) {
    if (strict) fail('sceneVersion', `unsupported version ${String(raw.sceneVersion)}; expected ${ANIMATION_SCENE_VERSION}.`);
  }
  if (strict && raw.format === undefined) fail('format', 'is required.');
  if (strict && raw.sceneVersion === undefined) fail('sceneVersion', 'is required.');
  const id = requireId(raw.id, 'id', strict, 'scene:invalid');
  const canvasRaw = requireRecord(raw.canvas, 'canvas', strict);
  const width = finite(canvasRaw.width, 'canvas.width', strict, options.width ?? 0);
  const height = finite(canvasRaw.height, 'canvas.height', strict, options.height ?? 0);
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width <= 0 ||
    height <= 0 ||
    width > 8192 ||
    height > 8192 ||
    width * height > 32_000_000
  ) {
    if (strict) fail('canvas', 'dimensions are invalid or exceed 8192 px / 32 MP.');
  }
  if (options.width !== undefined && width !== options.width && strict) fail('canvas.width', 'does not match source width.');
  if (options.height !== undefined && height !== options.height && strict) fail('canvas.height', 'does not match source height.');
  const colorProfile = enumValue(canvasRaw.colorProfile, ['srgb'] as const, 'canvas.colorProfile', strict, 'srgb');
  const coordinateSystem = enumValue(
    canvasRaw.coordinateSystem,
    ['source-pixels-y-down'] as const,
    'canvas.coordinateSystem',
    strict,
    'source-pixels-y-down',
  );
  const frameRate = finite(raw.frameRate, 'frameRate', strict, 24);
  if (strict && (frameRate < 1 || frameRate > 240)) fail('frameRate', 'must be in [1, 240] fps.');
  const duration = finite(raw.duration, 'duration', strict, 5);
  if (strict && (duration < 0 || duration > 3600)) fail('duration', 'must be in [0, 3600] seconds.');
  const backgroundRaw = requireRecord(raw.background, 'background', strict);
  const background = {
    color: optionalHexColor(backgroundRaw.color, 'background.color', strict, '#ffffff'),
    transparent: requireBool(backgroundRaw.transparent, 'background.transparent', strict, false),
  };
  let camera: OrbitSettings;
  if (strict && !isRecord(raw.camera)) fail('camera', 'must be an orbit camera object.');
  camera = sanitizeOrbit(optionalRecord(raw.camera) as Partial<OrbitSettings>);
  const rawProvenance = isRecord(raw.provenance) ? raw.provenance : null;
  const expectedSourceSha256 =
    options.sourceSha256 ??
    (rawProvenance && typeof rawProvenance.sourceSha256 === 'string' && SHA256_RE.test(rawProvenance.sourceSha256)
      ? rawProvenance.sourceSha256
      : null);
  const nodes = sanitizeNodes(raw.nodes, 'nodes', strict, expectedSourceSha256);
  const rigs = sanitizeRigs(raw.rigs, 'rigs', nodes, strict, expectedSourceSha256);
  const motionProfiles = sanitizeMotionProfiles(raw.motionProfiles, 'motionProfiles', nodes, rigs, strict, expectedSourceSha256);
  const clips = sanitizeClips(
    raw.clips,
    'clips',
    { width: Math.max(1, width), height: Math.max(1, height), colorProfile: 'srgb', coordinateSystem: 'source-pixels-y-down' },
    nodes,
    rigs,
    strict,
    expectedSourceSha256,
  );
  let selectedClipId: string | null = null;
  if (raw.selectedClipId !== undefined && raw.selectedClipId !== null) {
    const idValue = requireId(raw.selectedClipId, 'selectedClipId', strict, '');
    if (clips.some((c) => c.id === idValue)) selectedClipId = idValue;
    else if (strict) fail('selectedClipId', `clip "${idValue}" does not exist.`);
  }
  let provenance: SceneProvenance | undefined;
  if (raw.provenance !== undefined) {
    const pr = requireRecord(raw.provenance, 'provenance', strict);
    const sourceAssetId = requireString(pr.sourceAssetId, 'provenance.sourceAssetId', strict, 'source', 160);
    if (strict && sourceAssetId !== 'source') fail('provenance.sourceAssetId', 'must be source.');
    let sourceSha256: string | null = null;
    if (pr.sourceSha256 !== null && pr.sourceSha256 !== undefined) {
      sourceSha256 = requireString(pr.sourceSha256, 'provenance.sourceSha256', strict, '', 64);
      if (strict && !SHA256_RE.test(sourceSha256)) fail('provenance.sourceSha256', 'must be 64-char lowercase hex.');
    }
    if (options.sourceSha256 && strict && sourceSha256 !== options.sourceSha256) {
      fail('provenance.sourceSha256', 'does not match the immutable project source hash.');
    }
    provenance = { sourceAssetId, sourceSha256 };
    if (pr.generator !== undefined) provenance.generator = requireString(pr.generator, 'provenance.generator', strict, '', 200);
    if (pr.createdAt !== undefined) provenance.createdAt = requireString(pr.createdAt, 'provenance.createdAt', strict, '', 80);
  } else if (options.sourceSha256 && strict) {
    provenance = { sourceAssetId: 'source', sourceSha256: options.sourceSha256 };
  }
  return {
    format: ANIMATION_SCENE_FORMAT,
    sceneVersion: ANIMATION_SCENE_VERSION,
    id,
    canvas: { width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(height)), colorProfile, coordinateSystem },
    frameRate: clamp(frameRate, 1, 240),
    duration: clamp(duration, 0, 3600),
    background,
    camera,
    nodes,
    rigs,
    motionProfiles,
    clips,
    selectedClipId,
    ...(provenance ? { provenance } : {}),
  };
}

/** Validate one provenance record strictly (used by derived-asset bundles). */
export function sanitizeProvenanceRecord(input: unknown): ProvenanceRecord {
  return sanitizeProvenance(input, 'provenance', true);
}

/** Strict by default. Pass `{strict:false}` only for explicit friendly repair paths. */
export function sanitizeAnimationScene(input: unknown, options: SceneSanitizeOptions = {}): AnimationScene {
  const strict = options.strict !== false;
  return sanitizeScene(input, options, strict);
}

export function validateAnimationScene(input: unknown, options: SceneSanitizeOptions = {}): SceneValidationResult {
  try {
    const scene = sanitizeAnimationScene(input, { ...options, strict: true });
    const warnings: string[] = [];
    for (const node of scene.nodes) {
      if (node.role === 'object' && node.validationState === 'unreviewed') {
        warnings.push(`Node "${node.id}" is unreviewed by a person.`);
      }
      if (node.role === 'object' && node.confidence < 0.6) {
        warnings.push(`Node "${node.id}" has low extraction confidence (${Math.round(node.confidence * 100)}%).`);
      }
    }
    return { ok: true, errors: [], warnings };
  } catch (err) {
    return { ok: false, errors: [err instanceof Error ? err.message : String(err)], warnings: [] };
  }
}

export function cloneAnimationScene(scene: AnimationScene): AnimationScene {
  return sanitizeAnimationScene(JSON.parse(JSON.stringify(scene)));
}

export function createAnimationScene(options: {
  id: string;
  width: number;
  height: number;
  frameRate?: number;
  duration?: number;
  sourceSha256?: string;
  generator?: string;
  /** Optional explicit timestamp so deterministic builds can omit/control it. */
  createdAt?: string;
}): AnimationScene {
  return sanitizeAnimationScene({
    format: ANIMATION_SCENE_FORMAT,
    sceneVersion: ANIMATION_SCENE_VERSION,
    id: options.id,
    canvas: { width: options.width, height: options.height, colorProfile: 'srgb', coordinateSystem: 'source-pixels-y-down' },
    frameRate: options.frameRate ?? 24,
    duration: options.duration ?? 5,
    background: { color: '#ffffff', transparent: true },
    camera: { ...DEFAULT_ORBIT },
    nodes: [],
    rigs: [],
    motionProfiles: [],
    clips: [],
    selectedClipId: null,
    provenance: {
      sourceAssetId: 'source',
      sourceSha256: options.sourceSha256 ?? null,
      generator: options.generator ?? 'FabPoser v0.10 animation foundation',
      ...(options.createdAt ? { createdAt: options.createdAt } : {}),
    },
  });
}

// ---------------- 2D affine math ----------------

export interface Matrix2D {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
}

export function identityMatrix(): Matrix2D {
  return { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
}

export function multiplyMatrices(m1: Matrix2D, m2: Matrix2D): Matrix2D {
  return {
    a: m1.a * m2.a + m1.c * m2.b,
    b: m1.b * m2.a + m1.d * m2.b,
    c: m1.a * m2.c + m1.c * m2.d,
    d: m1.b * m2.c + m1.d * m2.d,
    e: m1.a * m2.e + m1.c * m2.f + m1.e,
    f: m1.b * m2.e + m1.d * m2.f + m1.f,
  };
}

export function invertMatrix(m: Matrix2D): Matrix2D {
  const det = m.a * m.d - m.b * m.c;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) throw new Error('Transform matrix is singular.');
  const inv = 1 / det;
  return {
    a: m.d * inv,
    b: -m.b * inv,
    c: -m.c * inv,
    d: m.a * inv,
    e: (m.c * m.f - m.d * m.e) * inv,
    f: (m.b * m.e - m.a * m.f) * inv,
  };
}

export function transformPoint(m: Matrix2D, p: Vec2): Vec2 {
  return { x: m.a * p.x + m.c * p.y + m.e, y: m.b * p.x + m.d * p.y + m.f };
}

export function nodeLocalMatrix(node: Pick<ObjectNode, 'transform' | 'pivot'>): Matrix2D {
  const { x, y, rotation, scaleX, scaleY } = node.transform;
  const rad = (rotation * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const p = node.pivot;
  // Translate(x+p) * Rotate * Scale * Translate(-p)
  const m: Matrix2D = {
    a: cos * scaleX,
    b: sin * scaleX,
    c: -sin * scaleY,
    d: cos * scaleY,
    e: x + p.x - (cos * scaleX * p.x - sin * scaleY * p.y),
    f: y + p.y - (sin * scaleX * p.x + cos * scaleY * p.y),
  };
  return m;
}

export function worldMatrix(scene: AnimationScene, nodeId: string): Matrix2D {
  const byId = new Map(scene.nodes.map((n) => [n.id, n]));
  let node = byId.get(nodeId);
  if (!node) throw new Error(`Node "${nodeId}" does not exist.`);
  let matrix = nodeLocalMatrix(node);
  const seen = new Set<string>([node.id]);
  while (node.parentId) {
    if (seen.has(node.parentId)) throw new Error('Node parent chain contains a cycle.');
    seen.add(node.parentId);
    const parent = byId.get(node.parentId);
    if (!parent) throw new Error(`Node "${node.parentId}" does not exist.`);
    matrix = multiplyMatrices(nodeLocalMatrix(parent), matrix);
    node = parent;
  }
  return matrix;
}

/** Decompose an axis-aligned 2D matrix into translation + pivot rotation/scale. */
function decomposeLocalMatrix(m: Matrix2D, pivot: Vec2): NodeTransform {
  const sx = Math.hypot(m.a, m.b);
  const sy = Math.hypot(m.c, m.d);
  if (sx < 1e-9 || sy < 1e-9) throw new Error('Cannot attach/detach with a degenerate scale.');
  const rotationRad = Math.atan2(m.b, m.a);
  const cos = Math.cos(rotationRad);
  const sin = Math.sin(rotationRad);
  const reconstructed: Matrix2D = {
    a: cos * sx,
    b: sin * sx,
    c: -sin * sy,
    d: cos * sy,
    e: 0,
    f: 0,
  };
  const residual = Math.max(
    Math.abs(reconstructed.a - m.a),
    Math.abs(reconstructed.b - m.b),
    Math.abs(reconstructed.c - m.c),
    Math.abs(reconstructed.d - m.d),
  );
  if (residual > 1e-3) {
    throw new Error('Cannot preserve world transform under a sheared or reflected parent; simplify the parent transform first.');
  }
  const linP = { x: m.a * pivot.x + m.c * pivot.y, y: m.b * pivot.x + m.d * pivot.y };
  const x = m.e - pivot.x + linP.x;
  const y = m.f - pivot.y + linP.y;
  if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error('Transform decomposition produced non-finite translation.');
  const rotation = (rotationRad * 180) / Math.PI;
  const clampTransform = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
  return {
    x: clampTransform(x, -MAX_TRANSLATE, MAX_TRANSLATE),
    y: clampTransform(y, -MAX_TRANSLATE, MAX_TRANSLATE),
    rotation: clampTransform(rotation, -MAX_ROTATION, MAX_ROTATION),
    scaleX: clampTransform(sx, MIN_SCALE, MAX_SCALE),
    scaleY: clampTransform(sy, MIN_SCALE, MAX_SCALE),
  };
}

function cloneNode(node: ObjectNode): ObjectNode {
  return {
    ...node,
    children: [...node.children],
    transform: { ...node.transform },
    pivot: { ...node.pivot },
    bounds: { ...node.bounds },
    derivedAssetIds: [...node.derivedAssetIds],
    provenance: {
      ...node.provenance,
      derivedFrom: [...node.provenance.derivedFrom],
    },
    ...(node.extraction
      ? {
          extraction: {
            ...node.extraction,
            ...(node.extraction.colorKey ? { colorKey: { ...node.extraction.colorKey } } : {}),
          },
        }
      : {}),
  };
}

function replaceNode(
  scene: AnimationScene,
  id: string,
  updater: (node: ObjectNode) => ObjectNode,
  options: { requiresUnlocked?: boolean } = {},
): AnimationScene {
  const current = scene.nodes.find((node) => node.id === id);
  if (!current) throw new Error(`Node "${id}" does not exist.`);
  if (current.role === 'reference') throw new Error('Immutable reference source node cannot be modified.');
  if (options.requiresUnlocked && current.locked) throw new Error(`Node "${id}" is locked; unlock it before editing.`);
  const nodes = scene.nodes.map((node) => (node.id === id ? updater(cloneNode(node)) : node));
  return sanitizeAnimationScene({ ...scene, nodes });
}

export function renameNode(scene: AnimationScene, id: string, name: string): AnimationScene {
  const clean = requireString(name, 'name', true, '', 120);
  if (!clean) throw new Error('Node name cannot be empty.');
  return replaceNode(scene, id, (node) => ({ ...node, name: clean, userCorrected: true }), { requiresUnlocked: true });
}

export function setNodeTransform(scene: AnimationScene, id: string, patch: Partial<NodeTransform>): AnimationScene {
  return replaceNode(
    scene,
    id,
    (node) => {
      const current = node.transform;
      const next: NodeTransform = {
        x: patch.x === undefined ? current.x : clamp(finite(patch.x, 'transform.x', true), -MAX_TRANSLATE, MAX_TRANSLATE),
        y: patch.y === undefined ? current.y : clamp(finite(patch.y, 'transform.y', true), -MAX_TRANSLATE, MAX_TRANSLATE),
        rotation:
          patch.rotation === undefined
            ? current.rotation
            : clamp(finite(patch.rotation, 'transform.rotation', true), -MAX_ROTATION, MAX_ROTATION),
        scaleX: patch.scaleX === undefined ? current.scaleX : clamp(finite(patch.scaleX, 'transform.scaleX', true), MIN_SCALE, MAX_SCALE),
        scaleY: patch.scaleY === undefined ? current.scaleY : clamp(finite(patch.scaleY, 'transform.scaleY', true), MIN_SCALE, MAX_SCALE),
      };
      return { ...node, transform: next, userCorrected: true };
    },
    { requiresUnlocked: true },
  );
}

export function setNodePivot(scene: AnimationScene, id: string, pivot: Partial<Vec2>): AnimationScene {
  return replaceNode(
    scene,
    id,
    (node) => ({
      ...node,
      pivot: {
        x: pivot.x === undefined ? node.pivot.x : clamp(finite(pivot.x, 'pivot.x', true), -MAX_TRANSLATE, MAX_TRANSLATE),
        y: pivot.y === undefined ? node.pivot.y : clamp(finite(pivot.y, 'pivot.y', true), -MAX_TRANSLATE, MAX_TRANSLATE),
      },
      userCorrected: true,
    }),
    { requiresUnlocked: true },
  );
}

export function setNodeOpacity(scene: AnimationScene, id: string, opacity: number): AnimationScene {
  const value = finite(opacity, 'opacity', true, 1);
  if (value < 0 || value > 1) throw new Error('Opacity must be between 0 and 1.');
  return replaceNode(scene, id, (node) => ({ ...node, opacity: value, userCorrected: true }), { requiresUnlocked: true });
}

export function setNodeVisibility(scene: AnimationScene, id: string, visible: boolean): AnimationScene {
  if (typeof visible !== 'boolean') throw new Error('Visibility must be boolean.');
  return replaceNode(scene, id, (node) => ({ ...node, visible, userCorrected: true }));
}

export function setNodeLocked(scene: AnimationScene, id: string, locked: boolean): AnimationScene {
  if (typeof locked !== 'boolean') throw new Error('Lock state must be boolean.');
  return replaceNode(scene, id, (node) => ({ ...node, locked }));
}

export function setNodeCategory(scene: AnimationScene, id: string, category: SceneNodeCategory): AnimationScene {
  const allowed = enumValue(category, CATEGORIES, 'category', true, 'generic');
  return replaceNode(scene, id, (node) => ({ ...node, category: allowed, userCorrected: true }), { requiresUnlocked: true });
}

export function setNodeDepth(scene: AnimationScene, id: string, depth: number): AnimationScene {
  const value = finite(depth, 'depth', true, 0);
  if (value < 0 || value > 1) throw new Error('Depth must be between 0 and 1.');
  return replaceNode(scene, id, (node) => ({ ...node, depth: value, userCorrected: true }), { requiresUnlocked: true });
}

export function setNodeValidationState(scene: AnimationScene, id: string, state: ValidationState): AnimationScene {
  const allowed = enumValue(state, VALIDATION_STATES, 'validationState', true, 'unreviewed');
  return replaceNode(scene, id, (node) => ({ ...node, validationState: allowed }));
}

export function addNode(scene: AnimationScene, node: ObjectNode): AnimationScene {
  if (scene.nodes.length >= MAX_SCENE_NODES) throw new Error('Scene node limit reached.');
  if (scene.nodes.some((n) => n.id === node.id)) throw new Error(`Node "${node.id}" already exists.`);
  const maxZ = scene.nodes.reduce((max, n) => Math.max(max, n.zIndex), -1);
  return sanitizeAnimationScene({
    ...scene,
    nodes: [...scene.nodes, { ...node, zIndex: maxZ + 1 }],
  });
}

export function duplicateNode(scene: AnimationScene, id: string, newId?: string): AnimationScene {
  const source = scene.nodes.find((n) => n.id === id);
  if (!source) throw new Error(`Node "${id}" does not exist.`);
  if (source.role === 'reference') throw new Error('Immutable reference node cannot be duplicated.');
  let targetId = newId;
  if (!targetId) {
    let n = 2;
    while (scene.nodes.some((node) => node.id === `${id}-copy-${n}`)) n++;
    targetId = `${id}-copy-${n}`;
  }
  if (!ID_PATTERN.test(targetId)) throw new Error('Duplicate node id is invalid.');
  if (scene.nodes.some((node) => node.id === targetId)) throw new Error(`Node "${targetId}" already exists.`);
  if (scene.nodes.length >= MAX_SCENE_NODES) throw new Error('Scene node limit reached.');
  const copy = cloneNode(source);
  copy.id = targetId;
  copy.name = `${source.name} copy`.slice(0, 120);
  copy.parentId = source.parentId;
  copy.children = [];
  copy.rigId = null;
  copy.zIndex = scene.nodes.reduce((max, n) => Math.max(max, n.zIndex), -1) + 1;
  copy.transform = {
    ...copy.transform,
    x: clamp(copy.transform.x + 12, -MAX_TRANSLATE, MAX_TRANSLATE),
    y: clamp(copy.transform.y + 12, -MAX_TRANSLATE, MAX_TRANSLATE),
  };
  copy.validationState = 'unreviewed';
  copy.userCorrected = false;
  copy.provenance = {
    ...copy.provenance,
    kind: 'manually-repaired',
    operation: `duplicate of ${source.id}`,
    derivedFrom: [...copy.provenance.derivedFrom, source.id],
  };
  return sanitizeAnimationScene({ ...scene, nodes: [...scene.nodes, copy] });
}

export function reorderNode(scene: AnimationScene, id: string, delta: -1 | 1): AnimationScene {
  const node = scene.nodes.find((n) => n.id === id);
  if (!node) throw new Error(`Node "${id}" does not exist.`);
  if (delta !== -1 && delta !== 1) throw new Error('Reorder delta must be -1 or 1.');
  const siblings = scene.nodes.filter((n) => n.parentId === node.parentId).sort((a, b) => a.zIndex - b.zIndex);
  const idx = siblings.findIndex((n) => n.id === id);
  const swapIdx = idx + delta;
  if (idx < 0 || swapIdx < 0 || swapIdx >= siblings.length) return scene;
  const other = siblings[swapIdx];
  const nodes = scene.nodes.map((n) => {
    if (n.id === node.id) return { ...n, zIndex: other.zIndex };
    if (n.id === other.id) return { ...n, zIndex: node.zIndex };
    return n;
  });
  return sanitizeAnimationScene({ ...scene, nodes });
}

export function attachNode(scene: AnimationScene, childId: string, parentId: string): AnimationScene {
  const child = scene.nodes.find((n) => n.id === childId);
  const parent = scene.nodes.find((n) => n.id === parentId);
  if (!child) throw new Error(`Node "${childId}" does not exist.`);
  if (!parent) throw new Error(`Node "${parentId}" does not exist.`);
  if (childId === parentId) throw new Error('A node cannot attach to itself.');
  if (child.role === 'reference') throw new Error('Immutable reference node cannot be attached.');
  if (parent.role === 'reference') throw new Error('Nodes cannot be attached to the immutable reference node.');
  if (child.locked || parent.locked) throw new Error('Locked nodes cannot be attached or used as attachments; unlock them first.');
  if (child.parentId === parentId) return scene;
  // Check cycle: parent cannot be descendant of child.
  let cursor: string | null = parentId;
  const seen = new Set<string>();
  while (cursor) {
    if (cursor === childId) throw new Error('Attach would create a parent cycle.');
    if (seen.has(cursor)) throw new Error('Parent chain contains a cycle.');
    seen.add(cursor);
    cursor = scene.nodes.find((n) => n.id === cursor)?.parentId ?? null;
  }
  const childWorld = worldMatrix(scene, childId);
  const parentWorld = worldMatrix(scene, parentId);
  const local = multiplyMatrices(invertMatrix(parentWorld), childWorld);
  const decomposed = decomposeLocalMatrix(local, child.pivot);
  const nodes = scene.nodes.map((n) => {
    if (n.id !== childId) return n;
    return { ...cloneNode(n), parentId, transform: decomposed };
  });
  return sanitizeAnimationScene({ ...scene, nodes });
}

export function detachNode(scene: AnimationScene, id: string): AnimationScene {
  const node = scene.nodes.find((n) => n.id === id);
  if (!node) throw new Error(`Node "${id}" does not exist.`);
  if (node.role === 'reference') throw new Error('Immutable reference node cannot be modified.');
  if (node.parentId === null) return scene;
  if (node.locked || scene.nodes.find((n) => n.id === node.parentId)?.locked) {
    throw new Error('Locked nodes cannot be detached; unlock them first.');
  }
  const world = worldMatrix(scene, id);
  const decomposed = decomposeLocalMatrix(world, node.pivot);
  const nodes = scene.nodes.map((n) => {
    if (n.id !== id) return n;
    return { ...cloneNode(n), parentId: null, transform: decomposed };
  });
  return sanitizeAnimationScene({ ...scene, nodes });
}

export function deleteDerivedNode(scene: AnimationScene, id: string): AnimationScene {
  const node = scene.nodes.find((n) => n.id === id);
  if (!node) throw new Error(`Node "${id}" does not exist.`);
  if (node.role === 'reference' || id === 'node:source' || node.id === 'node:source') {
    throw new Error('Cannot delete the immutable reference source node; only derived nodes can be deleted.');
  }
  if (node.children.length > 0) {
    throw new Error('Cannot delete a node with child nodes; detach or delete its children first.');
  }
  const removedRigIds = new Set(scene.rigs.filter((r) => r.nodeId === id).map((r) => r.id));
  const nodes = scene.nodes.filter((n) => n.id !== id);
  const rigs = scene.rigs
    .filter((r) => !removedRigIds.has(r.id))
    .map((r) => ({ ...r, attachments: r.attachments.filter((attachedId) => attachedId !== id) }));
  const clips = scene.clips.map((clip) => ({
    ...clip,
    tracks: clip.tracks.filter((track) => {
      if (track.targetId === id) return false;
      if (track.kind === 'bone' || track.kind === 'mesh') return !removedRigIds.has(track.targetId);
      return true;
    }),
  }));
  const motionProfiles = scene.motionProfiles.filter((profile) => profile.nodeId !== id && !removedRigIds.has(profile.rigId));
  return sanitizeAnimationScene({ ...scene, nodes, rigs, motionProfiles, clips });
}

export function addRig(scene: AnimationScene, rig: Rig): AnimationScene {
  if (scene.rigs.length >= MAX_SCENE_RIGS) throw new Error('Scene rig limit reached.');
  const node = scene.nodes.find((n) => n.id === rig.nodeId);
  if (!node) throw new Error(`Rig node "${rig.nodeId}" does not exist.`);
  if (node.role === 'reference') throw new Error('Immutable reference node cannot receive a rig.');
  if (node.locked) throw new Error(`Node "${node.id}" is locked; unlock it before creating a rig.`);
  if (node.rigId !== null || scene.rigs.some((r) => r.nodeId === rig.nodeId)) {
    throw new Error('Node already has a rig; remove it before adding another.');
  }
  if (scene.rigs.some((r) => r.id === rig.id)) throw new Error(`Rig "${rig.id}" already exists.`);
  const nodes = scene.nodes.map((n) => (n.id === rig.nodeId ? { ...cloneNode(n), rigId: rig.id, userCorrected: true } : n));
  return sanitizeAnimationScene({ ...scene, nodes, rigs: [...scene.rigs, rig] });
}

export function removeRig(scene: AnimationScene, rigId: string): AnimationScene {
  const rig = scene.rigs.find((r) => r.id === rigId);
  if (!rig) throw new Error(`Rig "${rigId}" does not exist.`);
  const rigNode = scene.nodes.find((n) => n.id === rig.nodeId);
  if (rigNode?.locked) throw new Error(`Node "${rig.nodeId}" is locked; unlock it before removing its rig.`);
  const nodes = scene.nodes.map((n) => (n.id === rig.nodeId ? { ...cloneNode(n), rigId: null, userCorrected: true } : n));
  const clips = scene.clips.map((clip) => ({
    ...clip,
    tracks: clip.tracks.filter((track) => !((track.kind === 'bone' || track.kind === 'mesh') && track.targetId === rigId)),
  }));
  const motionProfiles = scene.motionProfiles.filter((profile) => profile.rigId !== rigId);
  return sanitizeAnimationScene({ ...scene, nodes, rigs: scene.rigs.filter((r) => r.id !== rigId), motionProfiles, clips });
}

export function setSelectedClip(scene: AnimationScene, clipId: string | null): AnimationScene {
  if (clipId !== null && !scene.clips.some((clip) => clip.id === clipId)) throw new Error(`Clip "${clipId}" does not exist.`);
  return sanitizeAnimationScene({ ...scene, selectedClipId: clipId });
}

export function setSceneCamera(scene: AnimationScene, camera: Partial<OrbitSettings>): AnimationScene {
  return sanitizeAnimationScene({ ...scene, camera: sanitizeOrbit({ ...scene.camera, ...camera }) });
}
