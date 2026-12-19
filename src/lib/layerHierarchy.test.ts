import { describe, expect, it } from 'vitest';
import {
  applyHierarchyMutation,
  flattenTreeNodes,
  hasNonContiguousGroups,
  validateHierarchy,
  type HierarchyMutation,
} from './layerHierarchy';
import {
  cloneScene,
  createDefaultScene,
  IDENTITY_TRANSFORM,
  sanitizeScene,
  serializeScene,
  type LayerScene,
  type SceneLayer,
} from '../state/editing';

function sceneWithLayers(ids: string[], groupId: string | null = null): LayerScene {
  const base = createDefaultScene();
  const layers: SceneLayer[] = [base.layers[0]];
  for (const id of ids) {
    layers.push({
      ...base.layers[0],
      id,
      name: id,
      kind: 'cutout',
      nodeType: 'image-layer',
      locked: false,
      mask: null,
      transform: { ...IDENTITY_TRANSFORM },
      groupId,
    });
  }
  return { version: 1, layers, groups: [] };
}

function apply(scene: LayerScene, mutation: HierarchyMutation) {
  return applyHierarchyMutation(scene, mutation);
}

describe('canonical hierarchy mutations', () => {
  it('creates root groups and nested subgroups with unique ids and names', () => {
    const scene = sceneWithLayers(['a', 'b']);
    const rootGroup = apply(scene, { kind: 'create-group' });
    expect(rootGroup.ok).toBe(true);
    expect(rootGroup.selectedIds).toEqual(['group-1']);
    expect(rootGroup.scene.groups).toEqual([
      expect.objectContaining({ id: 'group-1', name: 'Group 1', opacity: 1, visible: true, locked: false }),
    ]);
    const subgroup = apply(rootGroup.scene, { kind: 'create-group', parentId: 'group-1', name: 'Nested' });
    expect(subgroup.ok).toBe(true);
    expect(subgroup.scene.groups).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: 'group-2', parentId: 'group-1', name: 'Nested' })]),
    );
    const badParent = apply(rootGroup.scene, { kind: 'create-group', parentId: 'missing' });
    expect(badParent.ok).toBe(false);
    expect(badParent.code).toBe('invalid-parent');
    expect(badParent.scene).toBe(rootGroup.scene);
  });

  it('groups adjacent selected layers preserving visible ordering and rejects non-contiguous, cross-parent, empty, locked and source selections without mutating the scene', () => {
    const scene = sceneWithLayers(['a', 'b', 'c']);
    const grouped = apply(scene, { kind: 'group-selection', ids: ['a', 'b'] });
    expect(grouped.ok).toBe(true);
    expect(grouped.selectedIds).toEqual(['group-1']);
    expect(grouped.scene.layers.map((l) => l.id)).toEqual(['source', 'a', 'b', 'c']);
    expect(grouped.scene.layers.find((l) => l.id === 'a')!.groupId).toBe('group-1');
    expect(grouped.scene.layers.find((l) => l.id === 'b')!.groupId).toBe('group-1');
    expect(grouped.scene.layers.find((l) => l.id === 'c')!.groupId).toBeNull();
    expect(grouped.scene.groups).toHaveLength(1);

    for (const ids of [[], ['a', 'c'], ['source'], ['missing']]) {
      const res = apply(scene, { kind: 'group-selection', ids });
      expect(res.ok).toBe(false);
      expect(res.scene).toBe(scene);
      expect(res.scene.groups ?? []).toHaveLength(0);
    }

    const lockedScene = cloneScene(scene);
    lockedScene.layers[1].locked = true;
    const locked = apply(lockedScene, { kind: 'group-selection', ids: ['a'] });
    expect(locked.ok).toBe(false);
    expect(locked.code).toBe('locked');
    expect(locked.scene).toBe(lockedScene);

    const nested = apply(grouped.scene, { kind: 'create-group', parentId: 'group-1' });
    expect(nested.ok).toBe(true);
    const cross = apply(nested.scene, { kind: 'group-selection', ids: ['a', 'c'] });
    expect(cross.ok).toBe(false);
    expect(cross.code).toBe('cross-parent');
    expect(cross.scene).toBe(nested.scene);
  });

  it('rejects grouping a group containing the locked source layer', () => {
    const base = sceneWithLayers(['a']);
    const grouped = apply(base, { kind: 'group-selection', ids: ['source', 'a'] });
    expect(grouped.ok).toBe(false);
    // Group a, then manually move source inside; moving that group must be rejected.
    const scene = sceneWithLayers(['a']);
    scene.groups = [{ id: 'g1', name: 'G', visible: true, locked: false, opacity: 1 }];
    scene.layers[1].groupId = 'g1';
    scene.layers[0].groupId = 'g1';
    const blocked = apply(scene, { kind: 'reparent', ids: ['g1'], targetId: null, position: 'inside' });
    expect(blocked.ok).toBe(false);
    expect(blocked.code).toBe('locked');
  });

  it('ungroups groups, moves children to the parent and selects them deterministically', () => {
    const scene = sceneWithLayers(['a', 'b']);
    const grouped = apply(scene, { kind: 'group-selection', ids: ['a', 'b'] });
    const ungrouped = apply(grouped.scene, { kind: 'ungroup', ids: ['group-1'] });
    expect(ungrouped.ok).toBe(true);
    expect(ungrouped.scene.groups).toHaveLength(0);
    expect(ungrouped.scene.layers.map((l) => [l.id, l.groupId])).toEqual([
      ['source', null],
      ['a', null],
      ['b', null],
    ]);
    expect(ungrouped.selectedIds.sort()).toEqual(['a', 'b']);

    const nested = apply(grouped.scene, { kind: 'create-group', parentId: 'group-1', name: 'Inner' });
    const inner = nested.scene.groups!.find((g) => g.name === 'Inner')!;
    const innerGroup = apply(nested.scene, { kind: 'group-selection', ids: [inner.id] });
    expect(innerGroup.ok).toBe(true);
    // group-selection selects the newly created group; it is nested under group-1.
    const createdId = innerGroup.selectedIds[0];
    const res = apply(innerGroup.scene, { kind: 'ungroup', ids: [createdId] });
    expect(res.ok).toBe(true);
    expect(res.scene.groups?.some((g) => g.id === createdId)).toBe(false);
    expect(res.scene.groups?.some((g) => g.id === 'group-1')).toBe(true);
  });

  it('reparents layers/groups inside, before, after and to root, preserving item order and rejecting cycles', () => {
    const scene = sceneWithLayers(['a', 'b', 'c']);
    const grouped = apply(scene, { kind: 'group-selection', ids: ['b'] });
    const g1 = grouped.scene.groups![0];
    // Move a inside g1 (drops at top of group).
    const inside = apply(grouped.scene, {
      kind: 'reparent',
      ids: ['a'],
      targetId: g1.id,
      position: 'inside',
    });
    expect(inside.ok).toBe(true);
    expect(inside.scene.layers.find((l) => l.id === 'a')!.groupId).toBe(g1.id);
    // Nested: g1 inside itself or a descendant is rejected.
    const selfDrop = apply(inside.scene, { kind: 'reparent', ids: [g1.id], targetId: g1.id, position: 'inside' });
    expect(selfDrop.ok).toBe(false);
    expect(selfDrop.scene).toBe(inside.scene);
    const childGroup = apply(inside.scene, { kind: 'create-group', parentId: g1.id });
    const childId = childGroup.selectedIds[0];
    const cycle = apply(childGroup.scene, { kind: 'reparent', ids: [g1.id], targetId: childId, position: 'inside' });
    expect(cycle.ok).toBe(false);
    expect(cycle.code).toBe('cycle');
    expect(cycle.scene).toBe(childGroup.scene);

    // Visual order: before = above target, after = below target.
    const ordered = sceneWithLayers(['a', 'b', 'c']);
    const above = apply(ordered, { kind: 'reparent', ids: ['a'], targetId: 'c', position: 'before' });
    expect(above.ok).toBe(true);
    expect(above.scene.layers.map((l) => l.id)).toEqual(['source', 'b', 'c', 'a']);
    const below = apply(above.scene, { kind: 'reparent', ids: ['a'], targetId: 'b', position: 'after' });
    expect(below.ok).toBe(true);
    expect(below.scene.layers.map((l) => l.id)).toEqual(['source', 'a', 'b', 'c']);
    const root = apply(inside.scene, { kind: 'reparent', ids: ['a'], targetId: null, position: 'inside' });
    expect(root.ok).toBe(true);
    expect(root.scene.layers.find((l) => l.id === 'a')!.groupId).toBeNull();
  });

  it('moves multiple selected items together and preserves their order through reparenting', () => {
    const scene = sceneWithLayers(['a', 'b', 'c']);
    const grouped = apply(scene, { kind: 'group-selection', ids: ['b'] });
    const gid = grouped.scene.groups![0].id;
    const moved = apply(grouped.scene, {
      kind: 'reparent',
      ids: ['a', 'c'],
      targetId: gid,
      position: 'inside',
    });
    expect(moved.ok).toBe(true);
    expect(moved.selectedIds).toEqual(['a', 'c']);
    expect(moved.scene.layers.find((l) => l.id === 'a')!.groupId).toBe(gid);
    expect(moved.scene.layers.find((l) => l.id === 'c')!.groupId).toBe(gid);
    // Dropping inside appends the moved block at the top of the group while keeping its internal order.
    expect(moved.scene.layers.map((l) => l.id)).toEqual(['source', 'b', 'a', 'c']);
  });

  it('reorders selected groups/layers up and down and rejects boundary moves', () => {
    const scene = sceneWithLayers(['a', 'b', 'c']);
    const up = apply(scene, { kind: 'reorder', ids: ['b'], direction: 1 });
    expect(up.ok).toBe(true);
    expect(up.scene.layers.map((l) => l.id)).toEqual(['source', 'a', 'c', 'b']);
    const down = apply(up.scene, { kind: 'reorder', ids: ['b'], direction: -1 });
    expect(down.ok).toBe(true);
    expect(down.scene.layers.map((l) => l.id)).toEqual(['source', 'a', 'b', 'c']);
    const top = apply(scene, { kind: 'reorder', ids: ['c'], direction: 1 });
    expect(top.ok).toBe(false);
    expect(top.code).toBe('no-change');
    const lockedScene = cloneScene(scene);
    lockedScene.layers[1].locked = true;
    expect(apply(lockedScene, { kind: 'reorder', ids: ['a'], direction: 1 }).code).toBe('locked');
    const sourceMove = apply(scene, { kind: 'reorder', ids: ['source'], direction: 1 });
    expect(sourceMove.ok).toBe(false);
    expect(sourceMove.code).toBe('source-immutable');
  });

  it('duplicates layers and whole nested groups with fresh ids and independent masks', () => {
    const scene = sceneWithLayers(['a']);
    scene.layers[1].mask = new Uint8Array([1, 2, 3, 4]).fill(200);
    scene.layers.push({ ...scene.layers[0], id: 'b', name: 'b', kind: 'cutout', locked: false });
    const group = apply(scene, { kind: 'group-selection', ids: ['a', 'b'] });
    const gid = group.scene.groups![0].id;
    const nested = apply(group.scene, { kind: 'create-group', parentId: gid, name: 'Sub' });
    const dupLayer = apply(nested.scene, { kind: 'duplicate', id: 'a' });
    expect(dupLayer.ok).toBe(true);
    const copied = dupLayer.scene.layers.find((l) => l.id === dupLayer.selectedIds[0])!;
    expect(copied.id).not.toBe('a');
    expect(copied.name).toBe('a copy');
    expect(copied.mask).not.toBe(dupLayer.scene.layers.find((l) => l.id === 'a')!.mask);
    expect(Array.from(copied.mask!)).toEqual(Array(4).fill(200));
    const dupGroup = apply(dupLayer.scene, { kind: 'duplicate', id: gid });
    expect(dupGroup.ok).toBe(true);
    const newGroupId = dupGroup.selectedIds[0];
    expect(newGroupId).not.toBe(gid);
    expect(dupGroup.scene.groups!.find((g) => g.id === newGroupId)?.name).toContain('copy');
    expect(dupGroup.scene.groups!.some((g) => g.parentId === newGroupId)).toBe(true);
    expect(dupGroup.scene.groups!.length).toBe((dupLayer.scene.groups ?? []).length + 2);
  });

  it('renames, toggles visibility/lock/opacity with strict validation and returns no-change on identical values', () => {
    const scene = sceneWithLayers(['a']);
    const grouped = apply(scene, { kind: 'group-selection', ids: ['a'] });
    const named = apply(grouped.scene, { kind: 'rename', id: 'group-1', name: 'Hair & Face' });
    expect(named.ok).toBe(true);
    expect(named.scene.groups![0].name).toBe('Hair & Face');
    const hidden = apply(named.scene, { kind: 'set-visibility', id: 'group-1', visible: false });
    expect(hidden.ok).toBe(true);
    expect(hidden.scene.groups![0].visible).toBe(false);
    const locked = apply(hidden.scene, { kind: 'set-lock', id: 'group-1', locked: true });
    expect(locked.ok).toBe(true);
    expect(apply(locked.scene, { kind: 'rename', id: 'group-1', name: 'X' }).code).toBe('locked');
    expect(apply(locked.scene, { kind: 'set-opacity', id: 'group-1', opacity: 0.5 }).code).toBe('locked');
    const unlocked = apply(locked.scene, { kind: 'set-lock', id: 'group-1', locked: false });
    const opacity = apply(unlocked.scene, { kind: 'set-opacity', id: 'group-1', opacity: 0.35 });
    expect(opacity.ok).toBe(true);
    expect(opacity.scene.groups![0].opacity).toBe(0.35);
    for (const bad of [NaN, Infinity, -0.1, 1.1]) {
      const res = apply(opacity.scene, { kind: 'set-opacity', id: 'group-1', opacity: bad });
      expect(res.ok).toBe(false);
      expect(res.code).toBe('invalid-opacity');
      expect(res.scene).toBe(opacity.scene);
    }
    expect(apply(opacity.scene, { kind: 'set-opacity', id: 'group-1', opacity: 0.35 }).code).toBe('no-change');
    expect(apply(scene, { kind: 'set-lock', id: 'source', locked: false }).code).toBe('source-immutable');
    expect(apply(scene, { kind: 'set-opacity', id: 'source', opacity: 0.5 }).code).toBe('source-immutable');
  });

  it('deletes layers/groups unless source or locked content is inside and never deletes the source', () => {
    const scene = sceneWithLayers(['a', 'b']);
    const grouped = apply(scene, { kind: 'group-selection', ids: ['a', 'b'] });
    const delGroup = apply(grouped.scene, { kind: 'delete', ids: ['group-1'] });
    expect(delGroup.ok).toBe(true);
    expect(delGroup.scene.layers.map((l) => l.id)).toEqual(['source']);
    expect(delGroup.scene.groups).toHaveLength(0);
    expect(apply(scene, { kind: 'delete', ids: ['source'] }).code).toBe('source-immutable');

    const lockedScene = cloneScene(grouped.scene);
    lockedScene.layers.find((l) => l.id === 'a')!.locked = true;
    const blocked = apply(lockedScene, { kind: 'delete', ids: ['group-1'] });
    expect(blocked.ok).toBe(false);
    expect(blocked.code).toBe('locked');
    expect(blocked.scene).toBe(lockedScene);

    const groupLock = apply(grouped.scene, { kind: 'set-lock', id: 'group-1', locked: true });
    expect(apply(groupLock.scene, { kind: 'delete', ids: ['group-1'] }).code).toBe('locked');
  });

  it('respects locked ancestor groups when moving, deleting, renaming or changing opacity of children', () => {
    const base = sceneWithLayers(['a']);
    const grouped = apply(base, { kind: 'group-selection', ids: ['a'] });
    const locked = apply(grouped.scene, { kind: 'set-lock', id: 'group-1', locked: true });
    expect(locked.ok).toBe(true);
    for (const mutation of [
      { kind: 'reparent', ids: ['a'], targetId: null, position: 'inside' },
      { kind: 'reorder', ids: ['a'], direction: 1 },
      { kind: 'delete', ids: ['a'] },
      { kind: 'rename', id: 'a', name: 'Renamed' },
      { kind: 'set-opacity', id: 'a', opacity: 0.5 },
      { kind: 'create-group', parentId: 'group-1' },
    ] as HierarchyMutation[]) {
      const res = apply(locked.scene, mutation);
      expect(res.ok).toBe(false);
      expect(res.code).toBe('locked');
      expect(res.scene).toBe(locked.scene);
    }
    // Visibility/lock toggles remain possible to inspect/unlock without unlocking hierarchy movement first.
    expect(apply(locked.scene, { kind: 'set-visibility', id: 'a', visible: false }).ok).toBe(true);
    const unlocked = apply(locked.scene, { kind: 'set-lock', id: 'group-1', locked: false });
    expect(apply(unlocked.scene, { kind: 'reparent', ids: ['a'], targetId: null, position: 'inside' }).ok).toBe(true);
  });

  it('rejects ungrouping or dropping into groups containing locked or source subtrees', () => {
    const scene = sceneWithLayers(['a', 'b']);
    scene.groups = [
      { id: 'g-src', name: 'Source group', visible: true, locked: false, opacity: 1 },
      { id: 'g-lock', name: 'Locked group', visible: true, locked: false, opacity: 1 },
    ];
    scene.layers.find((l) => l.id === 'source')!.groupId = 'g-src';
    scene.layers.find((l) => l.id === 'a')!.groupId = 'g-lock';
    scene.layers.find((l) => l.id === 'a')!.locked = true;
    const ungroupSource = apply(scene, { kind: 'ungroup', ids: ['g-src'] });
    expect(ungroupSource.ok).toBe(false);
    expect(ungroupSource.code).toBe('locked');
    expect(ungroupSource.scene).toBe(scene);
    const ungroupLocked = apply(scene, { kind: 'ungroup', ids: ['g-lock'] });
    expect(ungroupLocked.ok).toBe(false);
    expect(ungroupLocked.code).toBe('locked');
    expect(ungroupLocked.scene).toBe(scene);

    const insideSource = apply(scene, { kind: 'reparent', ids: ['b'], targetId: 'g-src', position: 'inside' });
    expect(insideSource.ok).toBe(false);
    expect(insideSource.code).toBe('locked');
    expect(insideSource.scene).toBe(scene);
    const insideLocked = apply(scene, { kind: 'reparent', ids: ['b'], targetId: 'g-lock', position: 'inside' });
    expect(insideLocked.ok).toBe(false);
    expect(insideLocked.scene).toBe(scene);
    // Relative insertion into the same source-bearing parent is also blocked.
    const beforeInSource = apply(scene, { kind: 'reparent', ids: ['b'], targetId: 'source', position: 'before' });
    expect(beforeInSource.ok).toBe(false);
    expect(beforeInSource.code).toBe('locked');
    expect(beforeInSource.scene).toBe(scene);
  });

  it('moves layers out one level at a time instead of jumping nested children straight to root', () => {
    const base = sceneWithLayers(['a', 'b']);
    const grouped = apply(base, { kind: 'group-selection', ids: ['a', 'b'] });
    const nested = apply(grouped.scene, { kind: 'create-group', parentId: 'group-1' });
    const innerId = nested.selectedIds[0];
    const inInner = apply(nested.scene, { kind: 'reparent', ids: ['b'], targetId: innerId, position: 'inside' });
    expect(inInner.ok).toBe(true);
    const outOne = apply(inInner.scene, { kind: 'move-out', ids: ['b'] });
    expect(outOne.ok).toBe(true);
    expect(outOne.scene.layers.find((l) => l.id === 'b')!.groupId).toBe('group-1');
    expect(outOne.selectedIds).toEqual(['b']);
    const outRoot = apply(outOne.scene, { kind: 'move-out', ids: ['b'] });
    expect(outRoot.ok).toBe(true);
    expect(outRoot.scene.layers.find((l) => l.id === 'b')!.groupId).toBeNull();
    const alreadyRoot = apply(outRoot.scene, { kind: 'move-out', ids: ['b'] });
    expect(alreadyRoot.ok).toBe(false);
    expect(alreadyRoot.code).toBe('no-change');
    expect(alreadyRoot.scene).toBe(outRoot.scene);
  });

  it('rejects malformed cyclic/invalid hierarchy input before any mutation', () => {
    const scene = sceneWithLayers(['a']);
    scene.groups = [
      { id: 'g1', name: 'A', visible: true, locked: false, parentId: 'g2' },
      { id: 'g2', name: 'B', visible: true, locked: false, parentId: 'g1' },
    ];
    const res = apply(scene, { kind: 'create-group' });
    expect(res.ok).toBe(false);
    expect(res.code).toBe('invalid-scene');
    expect(res.scene).toBe(scene);
    expect(validateHierarchy(scene).ok).toBe(false);
  });

  it('flattens tree rows top→bottom with depth, visibility cascade and collapse support', () => {
    const scene = sceneWithLayers(['a', 'b']);
    const g1 = apply(scene, { kind: 'group-selection', ids: ['a', 'b'] });
    const gid = g1.scene.groups![0].id;
    const nested = apply(g1.scene, { kind: 'create-group', parentId: gid });
    const nid = nested.selectedIds[0];
    const moved = apply(nested.scene, { kind: 'reparent', ids: ['b'], targetId: nid, position: 'inside' });
    expect(moved.ok).toBe(true);
    const rows = flattenTreeNodes(moved.scene);
    expect(rows.map((r) => `${r.depth}:${r.kind}:${r.id}`)).toEqual([
      `0:group:${gid}`,
      `1:group:${nid}`,
      '2:layer:b',
      '1:layer:a',
      '0:layer:source',
    ]);
    expect(rows.find((r) => r.id === 'a')!.depth).toBe(1);
    const collapsed = flattenTreeNodes(moved.scene, { collapsed: new Set([gid]) });
    expect(collapsed.map((r) => r.id)).toEqual([gid, 'source']);
    const hidden = apply(moved.scene, { kind: 'set-visibility', id: gid, visible: false });
    const hiddenRows = flattenTreeNodes(hidden.scene);
    expect(hiddenRows.find((r) => r.id === 'b')!.effectiveVisible).toBe(false);
    expect(hiddenRows.find((r) => r.id === 'b')!.visible).toBe(true);
  });

  it('detects non-contiguous groups and sanitizes/serializes normalized group opacity', () => {
    const scene = sceneWithLayers(['a', 'b', 'c']);
    scene.groups = [{ id: 'g1', name: 'G', visible: true, locked: false }];
    scene.layers[1].groupId = 'g1';
    scene.layers[3].groupId = 'g1';
    expect(hasNonContiguousGroups(scene)).toBe(true);
    const grouped = apply(sceneWithLayers(['a', 'b']), { kind: 'group-selection', ids: ['a', 'b'] });
    expect(hasNonContiguousGroups(grouped.scene)).toBe(false);

    const sanitized = sanitizeScene(
      {
        version: 1,
        groups: [{ id: 'g1', name: 'G', opacity: 4 }],
        layers: [{ id: 'source', kind: 'source', sourceAssetId: 'source' }],
      },
      2,
      2,
    );
    expect(sanitized.groups![0]).toMatchObject({ opacity: 1 });
    expect(() =>
      sanitizeScene(
        {
          version: 1,
          groups: [{ id: 'g1', name: 'G', opacity: 'bad' }],
          layers: [{ id: 'source', kind: 'source', sourceAssetId: 'source' }],
        },
        2,
        2,
        { strict: true },
      ),
    ).toThrow(/opacity/);
    const serialized = serializeScene({
      version: 1,
      layers: createDefaultScene().layers,
      groups: [{ id: 'g1', name: 'G', visible: true, locked: false, opacity: 0.4 }],
    }) as { groups: Array<{ opacity: number }> };
    expect(serialized.groups[0].opacity).toBe(0.4);
  });
});
