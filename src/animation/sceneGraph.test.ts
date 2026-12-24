import { describe, expect, it } from 'vitest';
import {
  ANIMATION_SCENE_FORMAT,
  ANIMATION_SCENE_VERSION,
  addRig,
  attachNode,
  cloneAnimationScene,
  createAnimationScene,
  deleteDerivedNode,
  detachNode,
  duplicateNode,
  identityMatrix,
  nodeLocalMatrix,
  reorderNode,
  renameNode,
  sanitizeAnimationScene,
  setNodeLocked,
  setNodeOpacity,
  setNodePivot,
  setNodeTransform,
  setNodeVisibility,
  transformPoint,
  validateAnimationScene,
  worldMatrix,
  type AnimationClip,
  type AnimationScene,
  type ObjectNode,
  type Rig,
} from './sceneGraph';

function sourceNode(): ObjectNode {
  return {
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
    pivot: { x: 256, y: 256 },
    depth: 0,
    bounds: { x: 0, y: 0, width: 512, height: 512 },
    sourceAssetId: 'source',
    derivedAssetIds: [],
    maskAssetId: null,
    depthAssetId: null,
    zIndex: 0,
    rigId: null,
    provenance: {
      kind: 'source-faithful',
      sourceAssetId: 'source',
      sourceSha256: 'a'.repeat(64),
      operation: 'test source',
      derivedFrom: [],
    },
    confidence: 1,
    validationState: 'approved',
  };
}

function objectNode(id = 'node:object-1'): ObjectNode {
  return {
    id,
    name: 'Hammer',
    category: 'prop',
    role: 'object',
    parentId: null,
    children: [],
    visible: true,
    locked: false,
    opacity: 1,
    transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
    pivot: { x: 100, y: 100 },
    depth: 0.7,
    bounds: { x: 50, y: 50, width: 100, height: 100 },
    sourceAssetId: 'source',
    derivedAssetIds: ['asset:hammer-rgba'],
    maskAssetId: 'asset:hammer-mask',
    depthAssetId: null,
    zIndex: 1,
    rigId: null,
    provenance: {
      kind: 'deterministic-heuristic',
      sourceAssetId: 'source',
      sourceSha256: 'a'.repeat(64),
      operation: 'connected component',
      derivedFrom: ['asset:hammer-mask'],
    },
    confidence: 0.7,
    validationState: 'unreviewed',
  };
}

function baseScene(node?: ObjectNode): AnimationScene {
  const scene = createAnimationScene({
    id: 'scene:test',
    width: 512,
    height: 512,
    sourceSha256: 'a'.repeat(64),
    generator: 'unit-test',
  });
  scene.nodes = [sourceNode(), node ?? objectNode()];
  return sanitizeAnimationScene(scene);
}

function rig(nodeId = 'node:object-1', id = 'rig:test'): Rig {
  return {
    id,
    nodeId,
    templateId: 'prop-pivot',
    name: 'Prop pivot rig',
    mode: 'rigid-cutout',
    bones: [
      {
        id: 'bone:root',
        name: 'Main pivot',
        parentId: null,
        length: 40,
        x: 0,
        y: 0,
        rotationDeg: 0,
        bindX: 0,
        bindY: 0,
        bindRotationDeg: 0,
      },
    ],
    joints: [{ id: 'joint:pivot', name: 'Pivot', x: 100, y: 100, boneId: 'bone:root' }],
    constraints: [],
    ikChains: [],
    sockets: [{ id: 'socket:grip', name: 'Grip', x: 100, y: 100, boneId: 'bone:root' }],
    pins: [],
    attachments: [],
    bindPose: [{ boneId: 'bone:root', x: 0, y: 0, rotationDeg: 0 }],
    mesh: null,
    provenance: {
      kind: 'deterministic-heuristic',
      sourceAssetId: 'source',
      sourceSha256: 'a'.repeat(64),
      operation: 'prop template',
      derivedFrom: [],
    },
    validationState: 'unreviewed',
    confidence: 0.8,
  };
}

function clip(_scene: AnimationScene, overrides: Partial<AnimationClip> = {}): AnimationClip {
  return {
    id: 'clip:test',
    name: 'Move object',
    duration: 1,
    frameRate: 24,
    loop: true,
    tracks: [
      {
        id: 'track:x',
        kind: 'transform',
        targetId: 'node:object-1',
        property: 'x',
        keys: [
          { id: 'key:1', time: 1, value: 20, interpolation: 'linear' },
          { id: 'key:0', time: 0, value: 0, interpolation: 'linear' },
        ],
      },
    ],
    events: [],
    provenance: {
      kind: 'manually-repaired',
      sourceAssetId: 'source',
      sourceSha256: 'a'.repeat(64),
      operation: 'unit clip',
      derivedFrom: [],
    },
    ...overrides,
  };
}

describe('canonical animation scene graph', () => {
  it('creates a versioned canvas scene and sanitizes a stable round trip', async () => {
    const scene = baseScene();
    scene.clips = [clip(scene)];
    scene.selectedClipId = 'clip:test';
    scene.rigs = [rig()];
    scene.nodes[1].rigId = 'rig:test';
    const canonical = sanitizeAnimationScene(scene);
    const sanitized = sanitizeAnimationScene(JSON.parse(JSON.stringify(canonical)));
    expect(sanitized.format).toBe(ANIMATION_SCENE_FORMAT);
    expect(sanitized.sceneVersion).toBe(ANIMATION_SCENE_VERSION);
    expect(sanitized).toEqual(canonical);
    expect(sanitized.nodes.map((n) => n.id)).toEqual(['node:source', 'node:object-1']);
    expect(sanitized.nodes[1].children).toEqual([]);
    expect(sanitized.clips[0].tracks[0].keys.map((k) => k.time)).toEqual([0, 1]);
    expect(cloneAnimationScene(scene)).not.toBe(scene);
    expect(validateAnimationScene(scene)).toMatchObject({ ok: true, errors: [] });
  });

  it('rejects corrupt scene input instead of silently repairing it', () => {
    const missingIds = baseScene() as unknown as Record<string, unknown>;
    (missingIds.nodes as ObjectNode[])[1].id = 'node:source';
    expect(() => sanitizeAnimationScene(missingIds)).toThrow(/duplicate|unique/i);

    const danglingParent = baseScene();
    danglingParent.nodes[1].parentId = 'node:missing';
    expect(() => sanitizeAnimationScene(danglingParent)).toThrow(/parent/i);

    const cycle = baseScene();
    const extra = objectNode('node:object-2');
    extra.parentId = 'node:object-1';
    cycle.nodes.push(extra);
    cycle.nodes[1].parentId = 'node:object-2';
    expect(() => sanitizeAnimationScene(cycle)).toThrow(/cycle/i);

    const badTransform = baseScene();
    (badTransform.nodes[1].transform as { x: number }).x = Number.NaN;
    expect(() => sanitizeAnimationScene(badTransform)).toThrow(/transform/i);

    const badOpacity = baseScene();
    badOpacity.nodes[1].opacity = 3;
    expect(() => sanitizeAnimationScene(badOpacity)).toThrow(/opacity/i);

    const badClipTarget = baseScene();
    badClipTarget.clips = [
      clip(badClipTarget, {
        tracks: [
          {
            id: 'track:bad',
            kind: 'transform',
            targetId: 'node:missing',
            property: 'x',
            keys: [{ id: 'key:1', time: 0, value: 0, interpolation: 'linear' }],
          },
        ],
      }),
    ];
    expect(() => sanitizeAnimationScene(badClipTarget)).toThrow(/target/i);

    const badKeyTime = baseScene();
    badKeyTime.clips = [clip(badKeyTime, { duration: 0.5 })];
    expect(() => sanitizeAnimationScene(badKeyTime)).toThrow(/time/i);

    const badVersion = { ...baseScene(), sceneVersion: 2 };
    expect(() => sanitizeAnimationScene(badVersion)).toThrow(/version/i);
  });

  it('sanitizes leniently only when explicitly requested', () => {
    const scene = baseScene();
    scene.nodes[1].opacity = 7;
    scene.nodes[1].transform.scaleX = -2;
    const fixed = sanitizeAnimationScene(scene, { strict: false });
    expect(fixed.nodes[1].opacity).toBe(1);
    expect(fixed.nodes[1].transform.scaleX).toBe(0.01);
  });

  it('computes pivot-based local and world transforms deterministically', () => {
    const scene = baseScene();
    const node = scene.nodes[1];
    node.transform = { x: 10, y: 20, rotation: 90, scaleX: 2, scaleY: 1 };
    node.pivot = { x: 100, y: 100 };
    const local = nodeLocalMatrix(node);
    // Pivot stays fixed under rotation/scale; x/y translates from there.
    const pivotPoint = transformPoint(local, { x: 100, y: 100 });
    expect(pivotPoint.x).toBeCloseTo(110, 8);
    expect(pivotPoint.y).toBeCloseTo(120, 8);
    const offset = transformPoint(local, { x: 110, y: 100 });
    expect(offset.x).toBeCloseTo(110, 8);
    expect(offset.y).toBeCloseTo(140, 8);
    const child = objectNode('node:child');
    child.parentId = 'node:object-1';
    child.pivot = { x: 0, y: 0 };
    child.transform = { x: 5, y: 0, rotation: 0, scaleX: 1, scaleY: 1 };
    scene.nodes.push(child);
    scene.nodes = sanitizeAnimationScene(scene).nodes;
    const childWorld = worldMatrix(scene, 'node:child');
    const childPoint = transformPoint(childWorld, { x: 0, y: 0 });
    const parentPoint = transformPoint(local, { x: 5, y: 0 });
    expect(childPoint.x).toBeCloseTo(parentPoint.x, 8);
    expect(childPoint.y).toBeCloseTo(parentPoint.y, 8);
    expect(identityMatrix()).toEqual({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 });
  });

  it('supports object naming, transforms, pivot, opacity, visibility, lock and approval state', () => {
    let scene = baseScene();
    scene = renameNode(scene, 'node:object-1', '  War Hammer  ');
    expect(scene.nodes[1].name).toBe('War Hammer');
    scene = setNodeTransform(scene, 'node:object-1', { x: 30, y: -12, rotation: 45, scaleX: 1.5, scaleY: 0.75 });
    scene = setNodePivot(scene, 'node:object-1', { x: 80, y: 90 });
    scene = setNodeOpacity(scene, 'node:object-1', 0.4);
    scene = setNodeVisibility(scene, 'node:object-1', false);
    scene = setNodeLocked(scene, 'node:object-1', true);
    const node = scene.nodes.find((n) => n.id === 'node:object-1')!;
    expect(node.transform).toEqual({ x: 30, y: -12, rotation: 45, scaleX: 1.5, scaleY: 0.75 });
    expect(node.pivot).toEqual({ x: 80, y: 90 });
    expect(node.opacity).toBe(0.4);
    expect(node.visible).toBe(false);
    expect(node.locked).toBe(true);
    expect(scene.nodes[1].validationState).toBe('unreviewed');
    expect(() => setNodeTransform(scene, 'node:object-1', { x: 5 })).toThrow(/locked/i);
    expect(() => setNodePivot(scene, 'node:object-1', { x: 1 })).toThrow(/locked/i);
    expect(() => renameNode(scene, 'node:object-1', 'Locked rename')).toThrow(/locked/i);

    scene = setNodeLocked(scene, 'node:object-1', false);
    scene = setNodeTransform(scene, 'node:object-1', { x: 1e9, rotation: 1e9, scaleX: 0 });
    const clamped = scene.nodes[1].transform;
    expect(Number.isFinite(clamped.x)).toBe(true);
    expect(clamped.scaleX).toBeGreaterThanOrEqual(0.01);
    expect(() => renameNode(scene, 'node:missing', 'x')).toThrow();
  });

  it('keeps the immutable reference read-only at the pure API boundary and pins provenance hashes', () => {
    const scene = baseScene();
    expect(() => renameNode(scene, 'node:source', 'Renamed')).toThrow(/immutable|reference/i);
    expect(() => setNodeTransform(scene, 'node:source', { x: 10 })).toThrow(/immutable|reference/i);
    expect(() => setNodePivot(scene, 'node:source', { x: 1 })).toThrow(/immutable|reference/i);
    expect(() => setNodeVisibility(scene, 'node:source', false)).toThrow(/immutable|reference/i);
    expect(() => setNodeLocked(scene, 'node:source', false)).toThrow(/immutable|reference/i);
    expect(() => duplicateNode(scene, 'node:source')).toThrow(/immutable|reference/i);
    expect(() => attachNode(scene, 'node:object-1', 'node:source')).toThrow(/reference/i);
    expect(() => addRig(scene, rig('node:source', 'rig:ref'))).toThrow(/reference/i);

    const sourceRig = rig('node:source', 'rig:ref');
    const raw = JSON.parse(JSON.stringify(scene)) as {
      rigs: Rig[];
      nodes: Array<ObjectNode & { provenance: { sourceSha256: string } }>;
    };
    raw.rigs = [{ ...sourceRig, nodeId: 'node:source' }];
    expect(() => sanitizeAnimationScene(raw)).toThrow(/reference/i);

    const wrongSource = JSON.parse(JSON.stringify(scene)) as {
      nodes: Array<ObjectNode & { provenance: { sourceSha256: string } }>;
    };
    wrongSource.nodes[1].provenance.sourceSha256 = 'b'.repeat(64);
    expect(() => sanitizeAnimationScene(wrongSource)).toThrow(/source hash|source sha/i);
    expect(() => sanitizeAnimationScene(wrongSource, { sourceSha256: 'a'.repeat(64) })).toThrow(/source hash|source sha/i);
  });

  it('cleans dangling rig attachments when deleting a derived node and enforces unlocked deletion prerequisites', () => {
    const scene = baseScene();
    const second = sanitizeAnimationScene({
      ...scene,
      nodes: [...scene.nodes, { ...objectNode('node:object-2'), zIndex: 2 }],
    });
    const withAttachment = sanitizeAnimationScene({
      ...second,
      rigs: [{ ...rig('node:object-2', 'rig:two'), attachments: ['node:object-1'] }],
      nodes: second.nodes.map((node) => (node.id === 'node:object-2' ? { ...node, rigId: 'rig:two' } : node)),
    });
    const deleted = deleteDerivedNode(withAttachment, 'node:object-1');
    expect(deleted.nodes.map((node) => node.id)).toEqual(['node:source', 'node:object-2']);
    expect(deleted.rigs[0].attachments).toEqual([]);

    const locked = setNodeLocked(baseScene(), 'node:object-1', true);
    const lockedTwo = sanitizeAnimationScene({
      ...locked,
      nodes: [...locked.nodes, { ...objectNode('node:object-2'), zIndex: 2 }],
    });
    expect(() => attachNode(lockedTwo, 'node:object-1', 'node:object-2')).toThrow(/locked/i);
    expect(() => addRig(locked, rig('node:object-1', 'rig:locked'))).toThrow(/locked/i);
  });

  it('duplicates, reorders, attaches, detaches and deletes derived nodes safely', () => {
    let scene = baseScene();
    const withCopy = duplicateNode(scene, 'node:object-1', 'node:object-copy');
    const duplicate = withCopy.nodes.find((n) => n.id === 'node:object-copy')!;
    expect(duplicate.id).toBe('node:object-copy');
    expect(duplicate.name).toContain('copy');
    expect(duplicate.provenance.derivedFrom).toContain('node:object-1');
    expect(duplicate.zIndex).toBeGreaterThan(withCopy.nodes.find((n) => n.id === 'node:object-1')!.zIndex);

    // Attach preserves world position even under a transformed parent.
    const posed = setNodeTransform(scene, 'node:object-1', { x: 12, y: -8, rotation: 25, scaleX: 1.2, scaleY: 0.9 });
    const parented = setNodeTransform(withCopy, 'node:object-copy', { x: 40, y: 25, rotation: -15 });
    const beforeAttach = transformPoint(worldMatrix(parented, 'node:object-1'), { x: 125, y: 140 });
    const attached = attachNode(parented, 'node:object-1', 'node:object-copy');
    expect(attached.nodes.find((n) => n.id === 'node:object-1')!.parentId).toBe('node:object-copy');
    expect(attached.nodes.find((n) => n.id === 'node:object-copy')!.children).toContain('node:object-1');
    const afterAttach = transformPoint(worldMatrix(attached, 'node:object-1'), { x: 125, y: 140 });
    expect(afterAttach.x).toBeCloseTo(beforeAttach.x, 5);
    expect(afterAttach.y).toBeCloseTo(beforeAttach.y, 5);
    expect(() => attachNode(attached, 'node:object-copy', 'node:object-1')).toThrow(/cycle/i);

    const detached = detachNode(attached, 'node:object-1');
    expect(detached.nodes.find((n) => n.id === 'node:object-1')!.parentId).toBeNull();
    const afterDetach = transformPoint(worldMatrix(detached, 'node:object-1'), { x: 125, y: 140 });
    expect(afterDetach.x).toBeCloseTo(beforeAttach.x, 5);
    expect(afterDetach.y).toBeCloseTo(beforeAttach.y, 5);
    expect(posed.nodes[1].parentId).toBeNull();

    const reordered = reorderNode(scene, 'node:object-1', -1);
    expect(reordered.nodes.find((n) => n.id === 'node:object-1')!.zIndex).toBe(0);
    expect(reordered.nodes.find((n) => n.id === 'node:source')!.zIndex).toBe(1);

    const deleted = deleteDerivedNode(scene, 'node:object-1');
    expect(deleted.nodes.map((n) => n.id)).toEqual(['node:source']);
    expect(() => deleteDerivedNode(scene, 'node:source')).toThrow(/reference|immutable/i);
    expect(() => deleteDerivedNode(attached, 'node:object-copy')).toThrow(/child/i);
  });

  it('cleans clip tracks and rigs when deleting an animated node', () => {
    const scene = baseScene();
    scene.clips = [clip(scene)];
    scene.selectedClipId = 'clip:test';
    scene.rigs = [rig()];
    scene.nodes[1].rigId = 'rig:test';
    const cleaned = deleteDerivedNode(sanitizeAnimationScene(scene), 'node:object-1');
    expect(cleaned.rigs).toEqual([]);
    expect(cleaned.clips[0].tracks).toEqual([]);
    expect(cleaned.nodes.map((n) => n.id)).toEqual(['node:source']);
  });
});
