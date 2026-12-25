// Recording and keyframe authoring helpers for the v0.10 animation foundation.
// All functions are pure scene transforms; UI owns wall-clock timing.

import {
  ID_PATTERN,
  sanitizeAnimationScene,
  type AnimationClip,
  type AnimationScene,
  type AnimationTrack,
  type Keyframe,
  type KeyframeInterpolation,
  type TrackKind,
} from './sceneGraph';

const SHA256_RE = /^[0-9a-f]{64}$/;
const MAX_CLIP_DURATION = 3600;
const MIN_CLIP_DURATION = 0.1;

function sourceShaFor(scene: AnimationScene): string {
  const sha = scene.provenance?.sourceSha256;
  return typeof sha === 'string' && SHA256_RE.test(sha) ? sha : '0'.repeat(64);
}

function fnv1a(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

function trackIdFor(kind: TrackKind, targetId: string, property: string): string {
  return `track:${fnv1a(`${kind}|${targetId}|${property}`)}:${property}`.slice(0, 160);
}

function uniqueKeyId(track: AnimationTrack, time: number): string {
  const base = `key:${fnv1a(`${track.id}|${time.toFixed(6)}`)}`.slice(0, 160);
  let candidate = base;
  let counter = 2;
  while (track.keys.some((key) => key.id === candidate)) candidate = `${base}-${counter++}`;
  return candidate;
}

function assertFiniteTime(time: number): void {
  if (typeof time !== 'number' || !Number.isFinite(time) || time < 0 || time > MAX_CLIP_DURATION) {
    throw new Error(`Keyframe time must be a finite number in [0, ${MAX_CLIP_DURATION}] seconds.`);
  }
}

function sourceClip(
  scene: AnimationScene,
  clipId: string,
  options: { name: string; frameRate?: number; loop?: boolean; duration?: number },
): AnimationClip {
  const frameRate = options.frameRate ?? scene.frameRate;
  const duration = options.duration ?? 1;
  return {
    id: clipId,
    name: options.name,
    duration: Math.max(MIN_CLIP_DURATION, Math.min(MAX_CLIP_DURATION, duration)),
    frameRate,
    loop: options.loop === true,
    tracks: [],
    events: [],
    provenance: {
      kind: 'manually-repaired',
      sourceAssetId: 'source',
      sourceSha256: sourceShaFor(scene),
      operation: 'animation recording / keyframe authoring',
      derivedFrom: [],
    },
  };
}

function withClip(scene: AnimationScene, clip: AnimationClip): AnimationScene {
  return sanitizeAnimationScene({
    ...scene,
    clips: scene.clips.some((c) => c.id === clip.id) ? scene.clips.map((c) => (c.id === clip.id ? clip : c)) : [...scene.clips, clip],
  });
}

function findClipOrThrow(scene: AnimationScene, clipId: string): AnimationClip {
  const clip = scene.clips.find((c) => c.id === clipId);
  if (!clip) throw new Error(`Clip "${clipId}" does not exist.`);
  return clip;
}

/** Start a recording session by creating/reusing a clip and keying current transforms at t=0. */
export function beginRecording(
  scene: AnimationScene,
  options: { clipId: string; nodeIds: string[]; name?: string; frameRate?: number; loop?: boolean; duration?: number },
): AnimationScene {
  if (!ID_PATTERN.test(options.clipId)) throw new Error('Recording clip id is invalid.');
  if (!Array.isArray(options.nodeIds) || options.nodeIds.length === 0) throw new Error('Select at least one object to record.');
  const uniqueNodeIds = [...new Set(options.nodeIds)];
  for (const nodeId of uniqueNodeIds) {
    const node = scene.nodes.find((n) => n.id === nodeId);
    if (!node) throw new Error(`Recording node "${nodeId}" does not exist.`);
    if (node.role === 'reference') throw new Error('Cannot record animation on the immutable reference node.');
  }
  let next = scene;
  let clip = next.clips.find((c) => c.id === options.clipId);
  if (!clip) {
    clip = sourceClip(next, options.clipId, {
      name: options.name?.trim().slice(0, 120) || 'Recorded motion',
      frameRate: options.frameRate ?? scene.frameRate,
      loop: options.loop ?? false,
      duration: options.duration ?? 1,
    });
    next = sanitizeAnimationScene({ ...next, clips: [...next.clips, clip], selectedClipId: clip.id });
  } else {
    next = sanitizeAnimationScene({ ...next, selectedClipId: clip.id });
  }
  for (const nodeId of uniqueNodeIds) next = recordNodeTransformAt(next, options.clipId, nodeId, 0);
  return next;
}

/** Insert or replace one keyframe on a typed track, extending clip duration when needed. */
export function recordTrackKey(
  scene: AnimationScene,
  clipId: string,
  spec: { kind: TrackKind; targetId: string; property: string },
  time: number,
  value: number | boolean,
  interpolation: KeyframeInterpolation = 'linear',
  bezier?: [number, number, number, number],
): AnimationScene {
  assertFiniteTime(time);
  const clip = findClipOrThrow(scene, clipId);
  const nextTracks = clip.tracks.map((t) => ({ ...t, keys: [...t.keys] }));
  let track = nextTracks.find((t) => t.kind === spec.kind && t.targetId === spec.targetId && t.property === spec.property);
  if (!track) {
    track = {
      id: trackIdFor(spec.kind, spec.targetId, spec.property),
      kind: spec.kind,
      targetId: spec.targetId,
      property: spec.property,
      keys: [],
    };
    nextTracks.push(track);
  }
  const existing = track.keys.find((k) => Math.abs(k.time - time) < 1e-6);
  if (existing) {
    existing.value = value;
    existing.interpolation = interpolation;
    if (interpolation === 'bezier') existing.bezier = bezier ? [...bezier] : (existing.bezier ?? [0.25, 0.1, 0.25, 1]);
    else delete existing.bezier;
  } else {
    const key: Keyframe = {
      id: uniqueKeyId(track, time),
      time,
      value,
      interpolation,
      ...(interpolation === 'bezier' ? { bezier: bezier ? [...bezier] : ([0.25, 0.1, 0.25, 1] as [number, number, number, number]) } : {}),
    };
    track.keys.push(key);
    track.keys.sort((a, b) => a.time - b.time || a.id.localeCompare(b.id));
  }
  const duration = Math.max(clip.duration, time, MIN_CLIP_DURATION);
  const nextClip: AnimationClip = {
    ...clip,
    duration: Math.min(MAX_CLIP_DURATION, duration),
    tracks: nextTracks,
  };
  return withClip(scene, nextClip);
}

/** Key all five common transform channels from the current node state at `time`. */
export function recordNodeTransformAt(scene: AnimationScene, clipId: string, nodeId: string, time: number): AnimationScene {
  assertFiniteTime(time);
  findClipOrThrow(scene, clipId);
  const node = scene.nodes.find((n) => n.id === nodeId);
  if (!node) throw new Error(`Node "${nodeId}" does not exist.`);
  if (node.role === 'reference') throw new Error('Cannot record animation on the immutable reference node.');
  let next = scene;
  const props = ['x', 'y', 'rotation', 'scaleX', 'scaleY'] as const;
  for (const property of props) {
    next = recordTrackKey(next, clipId, { kind: 'transform', targetId: nodeId, property }, time, node.transform[property]);
  }
  return next;
}

export const CAMERA_RECORDABLE_PROPERTIES = [
  'panX',
  'panY',
  'zoom',
  'rollDeg',
  'fovDeg',
  'yawDeg',
  'pitchDeg',
  'targetX',
  'targetY',
  'targetZ',
] as const;
export type CameraRecordableProperty = (typeof CAMERA_RECORDABLE_PROPERTIES)[number];

/** Key one bone's pose channels (parent rotation propagates through FK, never children). */
export function recordBonePoseAt(
  scene: AnimationScene,
  clipId: string,
  rigId: string,
  boneId: string,
  time: number,
  properties: Array<'rotationDeg' | 'x' | 'y'> = ['rotationDeg', 'x', 'y'],
): AnimationScene {
  assertFiniteTime(time);
  findClipOrThrow(scene, clipId);
  const rig = scene.rigs.find((r) => r.id === rigId);
  if (!rig) throw new Error(`Rig "${rigId}" does not exist.`);
  const bone = rig.bones.find((b) => b.id === boneId);
  if (!bone) throw new Error(`Bone "${boneId}" does not exist.`);
  let next = scene;
  const propertyBase = `bone:${boneId.replace(/^bone:/, '')}`;
  for (const property of properties) {
    next = recordTrackKey(next, clipId, { kind: 'bone', targetId: rigId, property: `${propertyBase}:${property}` }, time, bone[property]);
  }
  return next;
}

/** Key selected camera properties at a timestamp using the existing camera schema. */
export function recordCameraPoseAt(
  scene: AnimationScene,
  clipId: string,
  time: number,
  camera: Partial<Record<CameraRecordableProperty, number>>,
  properties: readonly CameraRecordableProperty[] = CAMERA_RECORDABLE_PROPERTIES,
): AnimationScene {
  assertFiniteTime(time);
  findClipOrThrow(scene, clipId);
  let next = scene;
  for (const property of properties) {
    if (!(CAMERA_RECORDABLE_PROPERTIES as readonly string[]).includes(property)) {
      throw new Error(`Camera property "${property}" is not recordable.`);
    }
    const value = camera[property];
    if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`Camera property "${property}" must be finite.`);
    next = recordTrackKey(next, clipId, { kind: 'camera', targetId: 'scene:camera', property }, time, value);
  }
  return next;
}

/** Keep existing keys and add deterministic hold keys to newly recorded rig/camera targets. */
export function finalizeAdditionalTracks(scene: AnimationScene, clipId: string, elapsedSec: number, targetIds: string[]): AnimationScene {
  const clip = findClipOrThrow(scene, clipId);
  return finalizeRecording(
    scene,
    clipId,
    elapsedSec,
    [...new Set(targetIds)],
    clip.tracks.map((t) => t.id),
  );
}

/** Stop recording: set final duration and add hold keys so playback is deterministic. */
export function finalizeRecording(
  scene: AnimationScene,
  clipId: string,
  elapsedSec: number,
  nodeIds?: string[],
  onlyTrackIds?: string[],
): AnimationScene {
  if (typeof elapsedSec !== 'number' || !Number.isFinite(elapsedSec) || elapsedSec < 0) {
    throw new Error('Recording elapsed time must be a non-negative finite number.');
  }
  const clip = findClipOrThrow(scene, clipId);
  const filter = nodeIds ? new Set(nodeIds) : null;
  const trackFilter = onlyTrackIds ? new Set(onlyTrackIds) : null;
  const tracks: AnimationTrack[] = clip.tracks.map((track) => ({
    ...track,
    keys: track.keys.map((key) => ({ ...key, ...(key.bezier ? { bezier: [...key.bezier] as [number, number, number, number] } : {}) })),
  }));
  let latest = 0;
  for (const track of tracks) {
    for (const key of track.keys) latest = Math.max(latest, key.time);
  }
  const duration = Math.min(MAX_CLIP_DURATION, Math.max(MIN_CLIP_DURATION, elapsedSec, latest));
  for (const track of tracks) {
    if (trackFilter && !trackFilter.has(track.id)) continue;
    if (filter && !filter.has(track.targetId)) continue;
    if (track.keys.length === 0) continue;
    const last = track.keys[track.keys.length - 1];
    if (Math.abs(last.time - duration) < 1e-6) continue;
    const hold: Keyframe = {
      id: uniqueKeyId(track, duration),
      time: duration,
      value: last.value,
      interpolation: last.interpolation,
      ...(last.interpolation === 'bezier' && last.bezier ? { bezier: [...last.bezier] as [number, number, number, number] } : {}),
    };
    track.keys.push(hold);
    track.keys.sort((a, b) => a.time - b.time || a.id.localeCompare(b.id));
  }
  return withClip(scene, { ...clip, duration, tracks });
}

export function setKeyframeInterpolation(
  scene: AnimationScene,
  clipId: string,
  trackId: string,
  keyId: string,
  interpolation: KeyframeInterpolation,
  bezier?: [number, number, number, number],
): AnimationScene {
  const clip = findClipOrThrow(scene, clipId);
  if (interpolation !== 'linear' && interpolation !== 'step' && interpolation !== 'bezier') {
    throw new Error('Interpolation must be linear, step or bezier.');
  }
  const tracks = clip.tracks.map((track) => {
    if (track.id !== trackId) return track;
    return {
      ...track,
      keys: track.keys.map((key) => {
        if (key.id !== keyId) return key;
        if (interpolation === 'bezier') {
          return {
            ...key,
            interpolation,
            bezier: [...(bezier ?? key.bezier ?? [0.25, 0.1, 0.25, 1])] as [number, number, number, number],
          };
        }
        const copy: Keyframe = { ...key, interpolation };
        delete copy.bezier;
        return copy;
      }),
    };
  });
  if (!clip.tracks.some((track) => track.id === trackId)) throw new Error(`Track "${trackId}" does not exist.`);
  const updatedClip = clip.tracks.find((track) => track.id === trackId)!;
  if (!updatedClip.keys.some((key) => key.id === keyId)) throw new Error(`Keyframe "${keyId}" does not exist.`);
  return withClip(scene, { ...clip, tracks });
}

export function setClipLoop(scene: AnimationScene, clipId: string, loop: boolean): AnimationScene {
  const clip = findClipOrThrow(scene, clipId);
  return withClip(scene, { ...clip, loop });
}

export function createEmptyClip(
  scene: AnimationScene,
  options: { id: string; name?: string; duration?: number; frameRate?: number; loop?: boolean },
): { scene: AnimationScene; clip: AnimationClip } {
  if (!ID_PATTERN.test(options.id)) throw new Error('Clip id is invalid.');
  if (scene.clips.some((clip) => clip.id === options.id)) throw new Error(`Clip "${options.id}" already exists.`);
  const clip = sourceClip(scene, options.id, {
    name: options.name?.trim().slice(0, 120) || 'Clip',
    frameRate: options.frameRate ?? scene.frameRate,
    loop: options.loop ?? false,
    duration: options.duration ?? 1,
  });
  return { scene: sanitizeAnimationScene({ ...scene, clips: [...scene.clips, clip], selectedClipId: clip.id }), clip };
}
