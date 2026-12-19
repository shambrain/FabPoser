// Canonical hierarchical layer/scene mutations shared by drag/drop, context
// menus, keyboard shortcuts and inspector controls. Every mutation validates
// the full hierarchy before committing and never mutates its input scene.
import {
  cloneScene,
  groupOpacity,
  MAX_SCENE_GROUPS,
  normalizeGroupOpacity,
  sanitizeSceneText,
  type LayerScene,
  type SceneGroup,
  type SceneLayer,
} from '../state/editing';

export type HierarchyNodeKind = 'layer' | 'group';
export type DropPosition = 'inside' | 'before' | 'after';
export type HierarchyErrorCode =
  | 'not-found'
  | 'invalid-parent'
  | 'cycle'
  | 'cross-parent'
  | 'non-contiguous'
  | 'locked'
  | 'source-immutable'
  | 'invalid-selection'
  | 'invalid-opacity'
  | 'invalid-scene'
  | 'limit'
  | 'no-change';

export type HierarchyMutation =
  | { kind: 'create-group'; parentId?: string | null; name?: string }
  | { kind: 'group-selection'; ids: string[] }
  | { kind: 'ungroup'; ids: string[] }
  | { kind: 'reparent'; ids: string[]; targetId: string | null; position: DropPosition }
  | { kind: 'move-out'; ids: string[] }
  | { kind: 'reorder'; ids: string[]; direction: -1 | 1 }
  | { kind: 'delete'; ids: string[] }
  | { kind: 'duplicate'; id: string }
  | { kind: 'rename'; id: string; name: string }
  | { kind: 'set-visibility'; id: string; visible: boolean }
  | { kind: 'set-lock'; id: string; locked: boolean }
  | { kind: 'set-opacity'; id: string; opacity: number };

export interface HierarchyResult {
  ok: boolean;
  scene: LayerScene;
  selectedIds: string[];
  label: string;
  error?: string;
  code?: HierarchyErrorCode;
}

export interface HierarchyRow {
  id: string;
  kind: HierarchyNodeKind;
  name: string;
  parentId: string | null;
  depth: number;
  visible: boolean;
  effectiveVisible: boolean;
  locked: boolean;
  opacity: number;
  hasChildren: boolean;
  childCount: number;
  groupId?: string | null;
  nodeType?: string;
  isSource?: boolean;
}

interface TNode {
  kind: HierarchyNodeKind;
  id: string;
  layer?: SceneLayer;
  group?: SceneGroup;
  parent: TNode | null;
  children: TNode[];
  sortKey: number;
  tie: number;
}

interface TreeContext {
  root: TNode;
  byId: Map<string, TNode>;
  layers: SceneLayer[];
  groups: SceneGroup[];
}

function fail(scene: LayerScene, code: HierarchyErrorCode, error: string, selectedIds: string[] = [], label = ''): HierarchyResult {
  return { ok: false, scene, selectedIds, label, error, code };
}

function validateSceneForMutation(scene: LayerScene): string | null {
  if (!scene || !Array.isArray(scene.layers)) return 'Scene graph is invalid.';
  const layerIds = new Set<string>();
  for (const l of scene.layers) {
    if (!l || typeof l.id !== 'string' || !l.id) return 'Scene layer id is invalid.';
    if (layerIds.has(l.id)) return `Duplicate scene layer id: ${l.id}`;
    layerIds.add(l.id);
  }
  const groupIds = new Set<string>();
  const groups = scene.groups ?? [];
  for (const g of groups) {
    if (!g || typeof g.id !== 'string' || !g.id) return 'Scene group id is invalid.';
    if (groupIds.has(g.id)) return `Duplicate scene group id: ${g.id}`;
    if (layerIds.has(g.id)) return `Scene group id collides with layer id: ${g.id}`;
    if (g.opacity !== undefined && (typeof g.opacity !== 'number' || !Number.isFinite(g.opacity) || g.opacity < 0 || g.opacity > 1)) {
      return `Group “${g.name || g.id}” has an invalid opacity.`;
    }
    groupIds.add(g.id);
  }
  const parentOf = new Map<string, string | null>();
  for (const g of groups) {
    const parent = g.parentId ?? null;
    if (parent !== null) {
      if (!groupIds.has(parent)) return `Group “${g.id}” references a missing parent group.`;
      if (parent === g.id) return `Group “${g.id}” cannot be its own parent.`;
    }
    parentOf.set(g.id, parent);
  }
  for (const g of groups) {
    const seen = new Set<string>([g.id]);
    let cur = parentOf.get(g.id) ?? null;
    while (cur) {
      if (seen.has(cur)) return `Group “${g.id}” is part of a parent cycle.`;
      seen.add(cur);
      cur = parentOf.get(cur) ?? null;
    }
  }
  for (const l of scene.layers) {
    if (l.groupId && !groupIds.has(l.groupId)) return `Layer “${l.id}” references a missing group.`;
  }
  return null;
}

/** Validate scene hierarchy invariants. */
export function validateHierarchy(scene: LayerScene): { ok: boolean; error?: string } {
  const error = validateSceneForMutation(scene);
  return error ? { ok: false, error } : { ok: true };
}

/** True when any group's descendant layers are non-contiguous in scene.layers. */
export function hasNonContiguousGroups(scene: LayerScene): boolean {
  const groups = scene.groups ?? [];
  if (groups.length === 0) return false;
  const groupById = new Map(groups.map((g) => [g.id, g]));
  const parentOf = new Map<string, string | null>();
  for (const g of groups) {
    const p = g.parentId && g.parentId !== g.id && groupById.has(g.parentId) ? g.parentId : null;
    parentOf.set(g.id, p);
  }
  for (const g of groups) {
    const seen = new Set<string>([g.id]);
    let cur = parentOf.get(g.id) ?? null;
    let valid = true;
    while (cur) {
      if (seen.has(cur)) {
        valid = false;
        break;
      }
      seen.add(cur);
      cur = parentOf.get(cur) ?? null;
    }
    if (!valid) parentOf.set(g.id, null);
  }
  const members = new Map<string, number[]>();
  for (const g of groups) members.set(g.id, []);
  const addToAncestors = (start: string | null | undefined, index: number) => {
    const seen = new Set<string>();
    let cur = start ?? null;
    while (cur && !seen.has(cur)) {
      seen.add(cur);
      const list = members.get(cur);
      if (!list) break;
      list.push(index);
      cur = parentOf.get(cur) ?? null;
    }
  };
  scene.layers.forEach((l, index) => {
    if (l.groupId && groupById.has(l.groupId)) addToAncestors(l.groupId, index);
  });
  for (const g of groups) {
    const list = members.get(g.id)!.sort((a, b) => a - b);
    if (list.length > 0 && list[list.length - 1] - list[0] + 1 !== list.length) return true;
  }
  return false;
}

function buildTree(scene: LayerScene): TreeContext {
  const root: TNode = {
    kind: 'group',
    id: '__root__',
    parent: null,
    children: [],
    sortKey: 0,
    tie: 0,
  };
  const byId = new Map<string, TNode>();
  const groups = scene.groups ?? [];
  const groupNodes = new Map<string, TNode>();
  const layerNodes: TNode[] = [];
  const layerIndex = new Map<string, number>();

  scene.layers.forEach((layer, i) => {
    layerIndex.set(layer.id, i);
    const node: TNode = {
      kind: 'layer',
      id: layer.id,
      layer,
      parent: root,
      children: [],
      sortKey: i,
      tie: i,
    };
    layerNodes.push(node);
    byId.set(layer.id, node);
  });

  const rawParent = new Map<string, string | null>();
  groups.forEach((group, i) => {
    const parent = group.parentId && group.parentId !== group.id && groups.some((g) => g.id === group.parentId) ? group.parentId : null;
    rawParent.set(group.id, parent);
    const node: TNode = {
      kind: 'group',
      id: group.id,
      group,
      parent: root,
      children: [],
      sortKey: 0,
      tie: scene.layers.length + i,
    };
    groupNodes.set(group.id, node);
    byId.set(group.id, node);
  });

  // Break any parent cycles defensively (validateHierarchy rejects them before mutation).
  for (const node of groupNodes.values()) {
    const seen = new Set<string>([node.id]);
    let cur = rawParent.get(node.id) ?? null;
    let valid = true;
    while (cur) {
      if (seen.has(cur)) {
        valid = false;
        break;
      }
      seen.add(cur);
      cur = rawParent.get(cur) ?? null;
    }
    if (!valid) rawParent.set(node.id, null);
  }

  const childrenByParent = new Map<string | null, TNode[]>();
  const pushChild = (parent: string | null, child: TNode) => {
    const list = childrenByParent.get(parent) ?? [];
    list.push(child);
    childrenByParent.set(parent, list);
  };
  for (const node of layerNodes) {
    const gid = node.layer!.groupId && groupNodes.has(node.layer!.groupId) ? node.layer!.groupId : null;
    pushChild(gid, node);
  }
  for (const node of groupNodes.values()) {
    pushChild(rawParent.get(node.id) ?? null, node);
  }

  const minCache = new Map<string, number>();
  const minLayerIndex = (node: TNode, visiting = new Set<string>()): number => {
    if (node.kind === 'layer') return layerIndex.get(node.id) ?? Number.POSITIVE_INFINITY;
    if (minCache.has(node.id)) return minCache.get(node.id)!;
    if (visiting.has(node.id)) return Number.POSITIVE_INFINITY;
    visiting.add(node.id);
    let min = Number.POSITIVE_INFINITY;
    for (const child of childrenByParent.get(node.id) ?? []) min = Math.min(min, minLayerIndex(child, visiting));
    visiting.delete(node.id);
    minCache.set(node.id, min);
    return min;
  };

  for (const node of byId.values()) {
    if (node.kind === 'layer') continue;
    const min = minLayerIndex(node);
    if (Number.isFinite(min)) {
      node.sortKey = min;
    } else {
      const rawOrder = node.group?.order;
      node.sortKey =
        typeof rawOrder === 'number' && Number.isFinite(rawOrder)
          ? rawOrder
          : scene.layers.length + node.tie / Math.max(1, groups.length + 1);
    }
  }

  const attach = (parentNode: TNode, parentId: string | null): TNode[] => {
    const list = [...(childrenByParent.get(parentId) ?? [])];
    list.sort((a, b) => a.sortKey - b.sortKey || a.tie - b.tie);
    parentNode.children = list;
    for (const child of list) {
      child.parent = parentNode;
      if (child.kind === 'group') attach(child, child.id);
    }
    return list;
  };
  attach(root, null);
  // Attach groups unreachable due to malformed parent references to root so nothing is lost.
  const reachable = new Set<string>();
  const mark = (node: TNode) => {
    reachable.add(node.id);
    for (const ch of node.children) if (ch.kind === 'group') mark(ch);
  };
  for (const ch of root.children) {
    if (ch.kind === 'group') mark(ch);
    else reachable.add(ch.id);
  }
  let dirty = false;
  for (const g of groupNodes.values()) {
    if (!reachable.has(g.id)) {
      g.parent = root;
      root.children.push(g);
      dirty = true;
    }
  }
  if (dirty) root.children.sort((a, b) => a.sortKey - b.sortKey || a.tie - b.tie);

  return { root, byId, layers: scene.layers, groups };
}

function writeTree(ctx: TreeContext): LayerScene {
  const nextLayers: SceneLayer[] = [];
  const nextGroups: SceneGroup[] = [];
  let emptySeq = 0;
  const walk = (children: TNode[], parentGroupId: string | null): void => {
    for (const node of children) {
      if (node.kind === 'layer') {
        const src = node.layer!;
        nextLayers.push({
          ...src,
          groupId: parentGroupId,
          transform: { ...src.transform },
          mask: src.mask ? new Uint8Array(src.mask) : null,
          derivedRgba: src.derivedRgba ? new Uint8Array(src.derivedRgba) : null,
          layerDepth: src.layerDepth ? new Uint8Array(src.layerDepth) : null,
          seeThrough: src.seeThrough ? { ...src.seeThrough, modelRevisions: [...src.seeThrough.modelRevisions] } : null,
        });
      } else {
        const src = node.group!;
        const isLeafGroup = node.children.length === 0;
        const outGroup: SceneGroup = { ...src, opacity: normalizeGroupOpacity(src.opacity, 1) };
        if (parentGroupId) outGroup.parentId = parentGroupId;
        else delete outGroup.parentId;
        if (isLeafGroup) {
          outGroup.order = nextLayers.length - 0.5 + emptySeq * 0.001;
          emptySeq++;
        } else {
          delete outGroup.order;
        }
        nextGroups.push(outGroup);
        if (!isLeafGroup) walk(node.children, node.id);
      }
    }
  };
  walk(ctx.root.children, null);
  return cloneScene({ version: 1, layers: nextLayers, groups: nextGroups });
}

function hierarchySignature(ctx: TreeContext): string {
  const parts: string[] = [];
  const walk = (children: TNode[], parentId: string | null) => {
    for (const n of children) {
      parts.push(`${n.kind}:${n.id}@${parentId ?? 'root'}`);
      if (n.kind === 'group') walk(n.children, n.id);
    }
  };
  walk(ctx.root.children, null);
  return parts.join('|');
}

export interface OrderedHierarchyNode {
  kind: HierarchyNodeKind;
  id: string;
  layer?: SceneLayer;
  group?: SceneGroup;
  children: OrderedHierarchyNode[];
}

/** Ordered hierarchy (siblings bottom→top, children bottom→top) for deterministic renderers. */
export function orderedHierarchy(scene: LayerScene): OrderedHierarchyNode[] {
  const ctx = buildTree(scene);
  const convert = (node: TNode): OrderedHierarchyNode => ({
    kind: node.kind,
    id: node.id,
    layer: node.layer,
    group: node.group,
    children: node.children.map(convert),
  });
  return ctx.root.children.map(convert);
}

/** Flatten scene hierarchy top→bottom for the layer tree UI. */
export function flattenTreeNodes(
  scene: LayerScene,
  options: { collapsed?: ReadonlySet<string>; expanded?: ReadonlySet<string> } = {},
): HierarchyRow[] {
  const ctx = buildTree(scene);
  const rows: HierarchyRow[] = [];
  const walk = (children: TNode[], depth: number, parentGroupId: string | null, ancestorVisible: boolean) => {
    // children are bottom→top; the UI shows top→bottom.
    for (let i = children.length - 1; i >= 0; i--) {
      const node = children[i];
      if (node.kind === 'layer') {
        const l = node.layer!;
        rows.push({
          id: l.id,
          kind: 'layer',
          name: l.name,
          parentId: parentGroupId,
          depth,
          visible: l.visible,
          effectiveVisible: ancestorVisible && l.visible,
          locked: l.locked,
          opacity: l.opacity,
          hasChildren: false,
          childCount: 0,
          groupId: l.groupId ?? null,
          nodeType: l.nodeType ?? (l.kind === 'source' ? 'source' : 'image-layer'),
          isSource: l.kind === 'source',
        });
      } else {
        const g = node.group!;
        const expandable = node.children.length > 0;
        rows.push({
          id: g.id,
          kind: 'group',
          name: g.name,
          parentId: parentGroupId,
          depth,
          visible: g.visible,
          effectiveVisible: ancestorVisible && g.visible,
          locked: g.locked,
          opacity: groupOpacity(g),
          hasChildren: expandable,
          childCount: node.children.length,
        });
        const childrenShown =
          expandable && !(options.collapsed?.has(g.id) ?? false) && (options.expanded ? options.expanded.has(g.id) : true);
        if (childrenShown) walk(node.children, depth + 1, g.id, ancestorVisible && g.visible);
      }
    }
  };
  walk(ctx.root.children, 0, null, true);
  return rows;
}

/** 1-based unique group id. */
function nextGroupId(scene: LayerScene): string {
  const used = new Set<string>([...scene.layers.map((l) => l.id), ...(scene.groups ?? []).map((g) => g.id)]);
  let n = 1;
  while (used.has(`group-${n}`)) n++;
  return `group-${n}`;
}

function nextLayerId(scene: LayerScene): string {
  const used = new Set<string>([...scene.layers.map((l) => l.id), ...(scene.groups ?? []).map((g) => g.id)]);
  let n = 1;
  while (used.has(`layer-${n}`)) n++;
  return `layer-${n}`;
}

function findNode(scene: LayerScene, id: string): { kind: HierarchyNodeKind; layer?: SceneLayer; group?: SceneGroup } | null {
  const layer = scene.layers.find((l) => l.id === id);
  if (layer) return { kind: 'layer', layer };
  const group = (scene.groups ?? []).find((g) => g.id === id);
  if (group) return { kind: 'group', group };
  return null;
}

/** True when the group itself or any ancestor group is locked. */
function hasLockedGroupChain(scene: LayerScene, groupId: string | null | undefined): boolean {
  if (!groupId) return false;
  const seen = new Set<string>();
  let cur: string | null | undefined = groupId;
  while (cur && !seen.has(cur)) {
    seen.add(cur);
    const group = (scene.groups ?? []).find((g) => g.id === cur);
    if (!group) break;
    if (group.locked) return true;
    cur = group.parentId ?? null;
  }
  return false;
}

/** Public helper used by UI controls to disable edits inside a locked ancestor group. */
export function hasLockedAncestorGroup(scene: LayerScene, groupId: string | null | undefined): boolean {
  return hasLockedGroupChain(scene, groupId);
}

function subtreeHasLockedOrSource(scene: LayerScene, groupId: string): boolean {
  const group = (scene.groups ?? []).find((g) => g.id === groupId);
  if (!group) return false;
  if (group.locked) return true;
  for (const child of scene.groups ?? []) {
    if (child.parentId === groupId && subtreeHasLockedOrSource(scene, child.id)) return true;
  }
  for (const l of scene.layers) {
    if (l.groupId !== groupId) continue;
    if (l.locked || l.kind === 'source') return true;
  }
  return false;
}

function selectFirstValidId(scene: LayerScene, candidates: string[]): string[] {
  for (const id of candidates) if (findNode(scene, id)) return [id];
  const firstLayer = scene.layers[scene.layers.length - 1] ?? scene.layers[0];
  return firstLayer ? [firstLayer.id] : [];
}

function dedupeIds(ids: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const id of ids) {
    if (typeof id !== 'string' || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

function isAncestorOf(ancestor: TNode, node: TNode): boolean {
  let cur: TNode | null = node.parent;
  const seen = new Set<string>();
  while (cur && cur !== ancestor) {
    if (seen.has(cur.id)) return false;
    seen.add(cur.id);
    cur = cur.parent;
  }
  return cur === ancestor;
}

function parentGroupIdOf(node: TNode, root: TNode): string | null {
  return node.parent && node.parent !== root ? node.parent.id : null;
}

/** Apply one validated hierarchy mutation. Returns the unchanged input scene on failure. */
export function applyHierarchyMutation(scene: LayerScene, mutation: HierarchyMutation): HierarchyResult {
  const invalid = validateSceneForMutation(scene);
  if (invalid) return fail(scene, 'invalid-scene', invalid);

  const work = cloneScene(scene);
  const ctx = buildTree(work);

  switch (mutation.kind) {
    case 'create-group': {
      const parentId = mutation.parentId ?? null;
      if (parentId !== null) {
        if (!ctx.byId.has(parentId) || ctx.byId.get(parentId)!.kind !== 'group') {
          return fail(scene, 'invalid-parent', 'Parent group does not exist.');
        }
        if (hasLockedGroupChain(work, parentId)) return fail(scene, 'locked', 'The parent group is locked.');
      }
      if ((work.groups?.length ?? 0) >= MAX_SCENE_GROUPS)
        return fail(scene, 'limit', `Scene graph exceeds the ${MAX_SCENE_GROUPS}-group limit.`);
      const id = nextGroupId(work);
      let n = 1;
      while ((work.groups ?? []).some((g) => g.name === `Group ${n}`)) n++;
      const name = sanitizeSceneText(mutation.name, `Group ${n}`);
      const group: SceneGroup = { id, name, visible: true, locked: false, opacity: 1 };
      if (parentId) group.parentId = parentId;
      work.groups = [...(work.groups ?? []), group];
      const out = writeTree(buildTree(work));
      return {
        ok: true,
        scene: out,
        selectedIds: [id],
        label: parentId ? `New subgroup: ${name}` : `New group: ${name}`,
      };
    }

    case 'group-selection': {
      const ids = dedupeIds(mutation.ids);
      if (ids.length === 0) return fail(scene, 'invalid-selection', 'Select at least one layer or group to group.');
      for (const id of ids) {
        const node = ctx.byId.get(id);
        if (!node) return fail(scene, 'not-found', `Selected item no longer exists: ${id}`, ids);
        if (node.kind === 'layer') {
          const l = node.layer!;
          if (l.kind === 'source') return fail(scene, 'source-immutable', 'The original composite layer cannot be moved or grouped.', ids);
          if (l.locked) return fail(scene, 'locked', `Layer “${l.name}” is locked. Unlock it before grouping.`, ids);
        } else {
          const g = node.group!;
          if (g.locked) return fail(scene, 'locked', `Group “${g.name}” is locked. Unlock it before grouping.`, ids);
          if (subtreeHasLockedOrSource(work, g.id))
            return fail(scene, 'locked', `Group “${g.name}” contains locked items and cannot be moved.`, ids);
        }
      }
      if ((work.groups?.length ?? 0) >= MAX_SCENE_GROUPS)
        return fail(scene, 'limit', `Scene graph exceeds the ${MAX_SCENE_GROUPS}-group limit.`, ids);
      const parents = new Set(ids.map((id) => parentGroupIdOf(ctx.byId.get(id)!, ctx.root)));
      if (parents.size !== 1) return fail(scene, 'cross-parent', 'Select items that share the same parent before grouping.', ids);
      const parentId = [...parents][0]!;
      if (hasLockedGroupChain(work, parentId)) return fail(scene, 'locked', 'The parent group is locked.', ids);
      const siblings = parentId ? ctx.byId.get(parentId)!.children : ctx.root.children;
      const indices = ids.map((id) => siblings.findIndex((n) => n.id === id)).sort((a, b) => a - b);
      if (indices.some((i) => i < 0)) return fail(scene, 'not-found', 'Selected item is not a sibling in the target group.', ids);
      if (indices[indices.length - 1] - indices[0] + 1 !== indices.length) {
        return fail(
          scene,
          'non-contiguous',
          'Group selected items that are adjacent in the layer tree to preserve the visible composite.',
          ids,
        );
      }
      const id = nextGroupId(work);
      let n = 1;
      while ((work.groups ?? []).some((g) => g.name === `Group ${n}`)) n++;
      const name = `Group ${n}`;
      const group: SceneGroup = { id, name, visible: true, locked: false, opacity: 1 };
      if (parentId) group.parentId = parentId;
      for (const idToMove of ids) {
        const node = ctx.byId.get(idToMove)!;
        if (node.kind === 'layer') node.layer!.groupId = id;
        else node.group!.parentId = id;
      }
      work.groups = [...(work.groups ?? []), group];
      const out = writeTree(buildTree(work));
      return {
        ok: true,
        scene: out,
        selectedIds: [id],
        label: ids.length === 1 ? `Group item in ${name}` : `Group ${ids.length} items in ${name}`,
      };
    }

    case 'ungroup': {
      const ids = dedupeIds(mutation.ids);
      if (ids.length === 0) return fail(scene, 'invalid-selection', 'Select a group to ungroup.');
      for (const id of ids) {
        const node = ctx.byId.get(id);
        if (!node) return fail(scene, 'not-found', `Selected group no longer exists: ${id}`, ids);
        if (node.kind !== 'group')
          return fail(scene, 'invalid-selection', 'Only groups can be ungrouped. Use Move out of group for a layer.', ids);
        if (node.group!.locked || hasLockedGroupChain(work, node.group!.parentId) || subtreeHasLockedOrSource(work, id))
          return fail(scene, 'locked', `Group “${node.group!.name}” is locked. Unlock it before ungrouping.`, ids);
      }
      const movedSelection: string[] = [];
      const depthOf = (id: string): number => {
        let depth = 0;
        let cur = findNode(work, id)?.group?.parentId ?? null;
        const seen = new Set<string>();
        while (cur && !seen.has(cur)) {
          seen.add(cur);
          depth++;
          cur = (work.groups ?? []).find((g) => g.id === cur)?.parentId ?? null;
        }
        return depth;
      };
      const ordered = [...ids].sort((a, b) => depthOf(b) - depthOf(a));
      let lastName = 'group';
      for (const id of ordered) {
        const group = (work.groups ?? []).find((g) => g.id === id);
        if (!group) continue;
        const parentId = group.parentId ?? null;
        lastName = group.name;
        for (const l of work.layers) {
          if (l.groupId === id) {
            l.groupId = parentId;
            l.editRevision = (l.editRevision ?? 0) + 1;
            movedSelection.push(l.id);
          }
        }
        for (const child of work.groups ?? []) {
          if (child.parentId === id) {
            if (parentId) child.parentId = parentId;
            else delete child.parentId;
            movedSelection.push(child.id);
          }
        }
        work.groups = (work.groups ?? []).filter((g) => g.id !== id);
      }
      const out = writeTree(buildTree(work));
      const uniqueMoved = dedupeIds(movedSelection);
      const selected = uniqueMoved.length > 0 ? uniqueMoved : selectFirstValidId(out, []);
      return { ok: true, scene: out, selectedIds: selected, label: `Ungroup ${lastName}` };
    }

    case 'move-out': {
      const ids = dedupeIds(mutation.ids);
      if (ids.length === 0) return fail(scene, 'invalid-selection', 'Select at least one item to move out of its group.');
      for (const id of ids) {
        const node = ctx.byId.get(id);
        if (!node) return fail(scene, 'not-found', `Selected item no longer exists: ${id}`, ids);
        if (node.kind === 'layer') {
          const l = node.layer!;
          if (l.kind === 'source') return fail(scene, 'source-immutable', 'The original composite layer cannot be moved.', ids);
          if (l.locked) return fail(scene, 'locked', `Layer ?${l.name}? is locked. Unlock it before moving.`, ids);
          if (hasLockedGroupChain(work, l.groupId)) {
            return fail(scene, 'locked', `Layer ?${l.name}? is inside a locked group and cannot be moved.`, ids);
          }
        } else {
          const g = node.group!;
          if (g.locked) return fail(scene, 'locked', `Group ?${g.name}? is locked. Unlock it before moving.`, ids);
          if (hasLockedGroupChain(work, g.parentId)) {
            return fail(scene, 'locked', `Group ?${g.name}? is inside a locked group and cannot be moved.`, ids);
          }
          if (subtreeHasLockedOrSource(work, g.id)) {
            return fail(scene, 'locked', `Group ?${g.name}? contains locked items and cannot be moved.`, ids);
          }
        }
      }
      const beforeSig = hierarchySignature(ctx);
      const idSet = new Set(ids);
      const topNodes = ids
        .map((id) => ctx.byId.get(id)!)
        .filter((node) => {
          let cur = node.parent;
          while (cur && cur !== ctx.root) {
            if (idSet.has(cur.id)) return false;
            cur = cur.parent;
          }
          return true;
        });
      if (topNodes.some((node) => !node.parent || node.parent === ctx.root)) {
        return fail(scene, 'no-change', 'Selected item is already at root.', ids);
      }
      const destinations = new Map<TNode, TNode>();
      for (const node of topNodes) {
        const parent = node.parent!;
        const dest = parent.parent!;
        if (dest !== ctx.root && hasLockedGroupChain(work, dest.id)) {
          return fail(scene, 'locked', 'The destination group is locked.', ids);
        }
        if (dest !== ctx.root && subtreeHasLockedOrSource(work, dest.id)) {
          return fail(scene, 'locked', 'The destination group contains locked items or the immutable source.', ids);
        }
        destinations.set(node, dest);
      }
      const orderMap = new Map<string, number>();
      let orderCounter = 0;
      const assignOrder = (node: TNode) => {
        orderMap.set(node.id, orderCounter++);
        for (const ch of node.children) if (ch.kind === 'group') assignOrder(ch);
      };
      for (const ch of ctx.root.children) {
        if (ch.kind === 'group') assignOrder(ch);
        else orderMap.set(ch.id, orderCounter++);
      }
      const moved = [...topNodes].sort((a, b) => (orderMap.get(a.id) ?? 0) - (orderMap.get(b.id) ?? 0));
      for (const node of moved) {
        const parent = node.parent!;
        const dest = destinations.get(node)!;
        parent.children = parent.children.filter((c) => c !== node);
        node.parent = dest;
        dest.children.push(node);
      }
      if (hierarchySignature(ctx) === beforeSig) return fail(scene, 'no-change', 'No hierarchy change.', ids);
      return {
        ok: true,
        scene: writeTree(ctx),
        selectedIds: ids,
        label: ids.length === 1 ? 'Move out of group' : `Move ${ids.length} items out of group`,
      };
    }

    case 'reparent':
    case 'reorder': {
      const ids = dedupeIds(mutation.ids);
      if (ids.length === 0) return fail(scene, 'invalid-selection', 'Select at least one item.');
      for (const id of ids) {
        const node = ctx.byId.get(id);
        if (!node) return fail(scene, 'not-found', `Selected item no longer exists: ${id}`, ids);
        if (node.kind === 'layer') {
          const l = node.layer!;
          if (l.kind === 'source') return fail(scene, 'source-immutable', 'The original composite layer cannot be moved.', ids);
          if (l.locked) return fail(scene, 'locked', `Layer “${l.name}” is locked. Unlock it before moving.`, ids);
          if (hasLockedGroupChain(work, l.groupId))
            return fail(scene, 'locked', `Layer “${l.name}” is inside a locked group and cannot be moved.`, ids);
        } else {
          const g = node.group!;
          if (g.locked) return fail(scene, 'locked', `Group “${g.name}” is locked. Unlock it before moving.`, ids);
          if (hasLockedGroupChain(work, g.parentId))
            return fail(scene, 'locked', `Group “${g.name}” is inside a locked group and cannot be moved.`, ids);
          if (subtreeHasLockedOrSource(work, g.id))
            return fail(scene, 'locked', `Group “${g.name}” contains locked items and cannot be moved.`, ids);
        }
      }
      const beforeSig = hierarchySignature(ctx);
      const idSet = new Set(ids);
      const topNodes = ids
        .map((id) => ctx.byId.get(id)!)
        .filter((node) => {
          let cur = node.parent;
          while (cur && cur !== ctx.root) {
            if (idSet.has(cur.id)) return false;
            cur = cur.parent;
          }
          return true;
        });

      if (mutation.kind === 'reorder') {
        const parent = topNodes[0].parent;
        if (!parent) return fail(scene, 'invalid-selection', 'Selected item is not attached.', ids);
        for (const node of topNodes) {
          if (node.parent !== parent) {
            return fail(scene, 'cross-parent', 'Reorder selected items that share the same parent.', ids);
          }
        }
        const siblings = parent.children;
        const indices = topNodes.map((n) => siblings.indexOf(n)).sort((a, b) => a - b);
        if (indices.some((i) => i < 0)) return fail(scene, 'not-found', 'Selected item is not in the layer tree.', ids);
        if (indices[indices.length - 1] - indices[0] + 1 !== indices.length) {
          return fail(scene, 'non-contiguous', 'Reorder adjacent selected items together.', ids);
        }
        const i = indices[0];
        const j = indices[indices.length - 1];
        if (parent !== ctx.root && hasLockedGroupChain(work, parent.id)) {
          return fail(scene, 'locked', 'Parent group is locked.', ids);
        }
        if (mutation.direction > 0 && j === siblings.length - 1) {
          return fail(scene, 'no-change', 'Already at the top of this group.', ids);
        }
        if (mutation.direction < 0 && i === 0) {
          return fail(scene, 'no-change', 'Already at the bottom of this group.', ids);
        }
        const block = topNodes.slice().sort((a, b) => siblings.indexOf(a) - siblings.indexOf(b));
        const blockSet = new Set(block);
        const remaining = siblings.filter((n) => !blockSet.has(n));
        const insertAt = mutation.direction > 0 ? i + 1 : i - 1;
        remaining.splice(insertAt, 0, ...block);
        parent.children = remaining;
        const out = writeTree(ctx);
        return {
          ok: true,
          scene: out,
          selectedIds: ids,
          label: mutation.direction > 0 ? 'Move up' : 'Move down',
        };
      }

      // Reparent (drag/drop). 'before' means visually above (higher z-order); 'after' means visually below.
      let destParent: TNode = ctx.root;
      let insertMode: 'top' | 'inside' | 'relative' = 'top';
      let targetNode: TNode | null = null;
      if (mutation.targetId !== null) {
        targetNode = ctx.byId.get(mutation.targetId) ?? null;
        if (!targetNode) return fail(scene, 'not-found', 'Drop target no longer exists.', ids);
        if (idSet.has(targetNode.id)) {
          return fail(scene, 'invalid-selection', 'Cannot drop items relative to themselves.', ids);
        }
        for (const node of topNodes) {
          if (node.kind === 'group' && isAncestorOf(node, targetNode)) {
            return fail(scene, 'cycle', `Cannot move group “${node.group!.name}” into itself or one of its descendants.`, ids);
          }
        }
        if (mutation.position === 'inside') {
          if (targetNode.kind !== 'group') return fail(scene, 'invalid-parent', 'Drop inside a group, not onto a layer.', ids);
          if (hasLockedGroupChain(work, targetNode.group!.id)) return fail(scene, 'locked', 'The destination group is locked.', ids);
          if (subtreeHasLockedOrSource(work, targetNode.id)) {
            return fail(scene, 'locked', 'The destination group contains locked items or the immutable source.', ids);
          }
          destParent = targetNode;
          insertMode = 'inside';
        } else {
          destParent = targetNode.parent!;
          const destGroupId = parentGroupIdOf(targetNode, ctx.root);
          if (hasLockedGroupChain(work, destGroupId)) return fail(scene, 'locked', 'The destination group is locked.', ids);
          if (destGroupId && subtreeHasLockedOrSource(work, destGroupId)) {
            return fail(scene, 'locked', 'The destination group contains locked items or the immutable source.', ids);
          }
          insertMode = 'relative';
        }
      } else if (ids.some((id) => ctx.byId.get(id)!.kind === 'layer' && ctx.byId.get(id)!.layer!.kind === 'source')) {
        return fail(scene, 'source-immutable', 'The original composite layer cannot be moved.', ids);
      }
      if (destParent !== ctx.root && hasLockedGroupChain(work, destParent.id)) {
        return fail(scene, 'locked', 'The destination group is locked.', ids);
      }

      // Detach moving nodes in their current visual bottom→top order.
      const orderMap = new Map<string, number>();
      let orderCounter = 0;
      const assignOrder = (node: TNode) => {
        orderMap.set(node.id, orderCounter++);
        for (const ch of node.children) if (ch.kind === 'group') assignOrder(ch);
      };
      for (const ch of ctx.root.children) {
        if (ch.kind === 'group') assignOrder(ch);
        else orderMap.set(ch.id, orderCounter++);
      }
      const moved = [...topNodes].sort((a, b) => (orderMap.get(a.id) ?? 0) - (orderMap.get(b.id) ?? 0));
      for (const node of moved) {
        const parent = node.parent!;
        parent.children = parent.children.filter((c) => c !== node);
      }
      for (const node of moved) node.parent = destParent;

      if (insertMode === 'top') {
        destParent.children.push(...moved);
      } else if (insertMode === 'inside') {
        destParent.children.push(...moved);
      } else {
        const target = targetNode!;
        const siblings = target.parent!.children;
        const idx = siblings.indexOf(target);
        if (idx < 0) return fail(scene, 'no-change', 'Drop target is no longer in the layer tree.', ids);
        const insertAt = mutation.position === 'before' ? idx + 1 : idx;
        siblings.splice(insertAt, 0, ...moved);
      }

      if (hierarchySignature(ctx) === beforeSig) {
        return fail(scene, 'no-change', 'No hierarchy change.', ids);
      }
      const out = writeTree(ctx);
      return {
        ok: true,
        scene: out,
        selectedIds: ids,
        label: ids.length === 1 ? 'Move item' : `Move ${ids.length} items`,
      };
    }

    case 'delete': {
      const ids = dedupeIds(mutation.ids);
      if (ids.length === 0) return fail(scene, 'invalid-selection', 'Select at least one item to delete.');
      const removeLayers = new Set<string>();
      const removeGroups = new Set<string>();
      const collectGroup = (groupId: string): void => {
        if (removeGroups.has(groupId)) return;
        const group = (work.groups ?? []).find((g) => g.id === groupId);
        if (!group) return;
        if (group.locked || hasLockedGroupChain(work, group.parentId)) {
          throw Object.assign(new Error(`Group “${group.name}” is locked or inside a locked group. Unlock it before deleting.`), {
            code: 'locked' as HierarchyErrorCode,
          });
        }
        removeGroups.add(groupId);
        for (const l of work.layers) {
          if (l.groupId !== groupId) continue;
          if (l.kind === 'source') {
            throw Object.assign(new Error('The original composite layer cannot be deleted.'), {
              code: 'source-immutable' as HierarchyErrorCode,
            });
          }
          if (l.locked) {
            throw Object.assign(new Error(`Layer “${l.name}” is locked inside this group and cannot be deleted.`), {
              code: 'locked' as HierarchyErrorCode,
            });
          }
          removeLayers.add(l.id);
        }
        for (const child of work.groups ?? []) {
          if (child.parentId === groupId) collectGroup(child.id);
        }
      };
      try {
        for (const id of ids) {
          const node = ctx.byId.get(id);
          if (!node) return fail(scene, 'not-found', `Selected item no longer exists: ${id}`, ids);
          if (node.kind === 'layer') {
            const l = node.layer!;
            if (l.kind === 'source') return fail(scene, 'source-immutable', 'The original composite layer cannot be deleted.', ids);
            if (l.locked) return fail(scene, 'locked', `Layer “${l.name}” is locked. Unlock it before deleting.`, ids);
            if (hasLockedGroupChain(work, l.groupId))
              return fail(scene, 'locked', `Layer “${l.name}” is inside a locked group and cannot be deleted.`, ids);
            removeLayers.add(l.id);
          } else {
            collectGroup(node.id);
          }
        }
      } catch (err) {
        const e = err as Error & { code?: HierarchyErrorCode };
        if (e.code === 'source-immutable') return fail(scene, e.code, e.message, ids);
        if (e.code === 'locked') return fail(scene, e.code, e.message, ids);
        return fail(scene, 'invalid-selection', e.message, ids);
      }
      const candidates: string[] = [];
      for (const id of ids) {
        const node = ctx.byId.get(id);
        if (node?.parent && node.parent !== ctx.root) candidates.push(node.parent.id);
      }
      const nextGroups = (work.groups ?? []).filter((g) => !removeGroups.has(g.id));
      const nextLayers = work.layers.filter((l) => !removeLayers.has(l.id));
      if (nextLayers.length === 0) return fail(scene, 'invalid-selection', 'The scene must keep at least one layer.', ids);
      const out = writeTree(buildTree({ ...work, layers: nextLayers, groups: nextGroups }));
      const names = ids
        .map((id) => findNode(scene, id))
        .map((n) => n?.layer?.name ?? n?.group?.name)
        .filter(Boolean);
      const label =
        ids.length === 1
          ? `${ctx.byId.get(ids[0])?.kind === 'group' ? 'Delete group' : 'Delete layer'}: ${names[0] ?? ids[0]}`
          : `Delete ${ids.length} items`;
      return { ok: true, scene: out, selectedIds: selectFirstValidId(out, candidates), label };
    }

    case 'duplicate': {
      const node = ctx.byId.get(mutation.id);
      if (!node) return fail(scene, 'not-found', `Selected item no longer exists: ${mutation.id}`, [mutation.id]);
      if (node.kind === 'layer') {
        const src = node.layer!;
        const id = nextLayerId(work);
        const copy: SceneLayer = {
          ...src,
          id,
          name: sanitizeSceneText(`${src.name} copy`, `${src.name} copy`, 80),
          kind: 'cutout',
          nodeType: src.nodeType === 'source' ? 'image-layer' : src.nodeType,
          locked: false,
          mask: src.mask ? new Uint8Array(src.mask) : null,
          derivedRgba: src.derivedRgba ? new Uint8Array(src.derivedRgba) : null,
          layerDepth: src.layerDepth ? new Uint8Array(src.layerDepth) : null,
          seeThrough: src.seeThrough ? { ...src.seeThrough, modelRevisions: [...src.seeThrough.modelRevisions] } : null,
          transform: { ...src.transform },
          editRevision: 0,
        };
        const copyNode: TNode = {
          kind: 'layer',
          id,
          layer: copy,
          parent: node.parent,
          children: [],
          sortKey: 0,
          tie: 0,
        };
        const siblings = node.parent!.children;
        const idx = siblings.indexOf(node);
        siblings.splice(idx + 1, 0, copyNode);
        const out = writeTree(ctx);
        return { ok: true, scene: out, selectedIds: [id], label: `Duplicate layer by reference: ${copy.name}` };
      }
      // Duplicate a group subtree deterministically.
      const idMap = new Map<string, string>();
      const usedIds = new Set<string>([...work.layers.map((l) => l.id), ...(work.groups ?? []).map((g) => g.id)]);
      const allocGroup = (): string => {
        let n = 1;
        while (usedIds.has(`group-${n}`)) n++;
        const id = `group-${n}`;
        usedIds.add(id);
        return id;
      };
      const allocLayer = (): string => {
        let n = 1;
        while (usedIds.has(`layer-${n}`)) n++;
        const id = `layer-${n}`;
        usedIds.add(id);
        return id;
      };
      const cloneSubtree = (src: TNode, parent: TNode, groupParentId: string | null): TNode => {
        if (src.kind === 'layer') {
          const id = allocLayer();
          idMap.set(src.id, id);
          const copy: SceneLayer = {
            ...src.layer!,
            id,
            name: sanitizeSceneText(`${src.layer!.name} copy`, `${src.layer!.name} copy`, 80),
            kind: 'cutout',
            nodeType: src.layer!.nodeType === 'source' ? 'image-layer' : src.layer!.nodeType,
            locked: false,
            mask: src.layer!.mask ? new Uint8Array(src.layer!.mask) : null,
            derivedRgba: src.layer!.derivedRgba ? new Uint8Array(src.layer!.derivedRgba) : null,
            layerDepth: src.layer!.layerDepth ? new Uint8Array(src.layer!.layerDepth) : null,
            seeThrough: src.layer!.seeThrough
              ? { ...src.layer!.seeThrough, modelRevisions: [...src.layer!.seeThrough.modelRevisions] }
              : null,
            transform: { ...src.layer!.transform },
            editRevision: 0,
            groupId: groupParentId,
          };
          return { kind: 'layer', id, layer: copy, parent, children: [], sortKey: 0, tie: 0 };
        }
        const id = allocGroup();
        idMap.set(src.id, id);
        const group: SceneGroup = {
          ...src.group!,
          id,
          name: sanitizeSceneText(`${src.group!.name} copy`, `${src.group!.name} copy`, 80),
          opacity: normalizeGroupOpacity(src.group!.opacity, 1),
          locked: false,
        };
        if (groupParentId) group.parentId = groupParentId;
        else delete group.parentId;
        delete group.order;
        const outNode: TNode = { kind: 'group', id, group, parent, children: [], sortKey: 0, tie: 0 };
        outNode.children = src.children.map((ch) => cloneSubtree(ch, outNode, id));
        return outNode;
      };
      const topCopy = cloneSubtree(node, node.parent!, parentGroupIdOf(node, ctx.root));
      // Register new groups in work.groups so writeTree sees their updated fields.
      const collectGroups = (n: TNode) => {
        if (n.kind === 'group') {
          work.groups = [...(work.groups ?? []), n.group!];
          for (const ch of n.children) collectGroups(ch);
        }
      };
      collectGroups(topCopy);
      const siblings = node.parent!.children;
      const idx = siblings.indexOf(node);
      siblings.splice(idx + 1, 0, topCopy);
      // Rebuild tree from work (new groups present, new layer nodes exist only in ctx tree).
      // Merge ctx layers into work so writeTree clones them.
      work.layers = [...work.layers];
      const out = writeTree(ctx);
      return {
        ok: true,
        scene: out,
        selectedIds: [topCopy.id],
        label: `Duplicate group: ${node.group!.name}`,
      };
    }

    case 'rename': {
      const node = ctx.byId.get(mutation.id);
      if (!node) return fail(scene, 'not-found', `Selected item no longer exists: ${mutation.id}`, [mutation.id]);
      if (node.kind === 'layer') {
        const l = node.layer!;
        if (l.kind === 'source') return fail(scene, 'source-immutable', 'The original composite layer name is fixed.', [mutation.id]);
        if (l.locked) return fail(scene, 'locked', `Layer “${l.name}” is locked. Unlock it before renaming.`, [mutation.id]);
        if (hasLockedGroupChain(work, l.groupId))
          return fail(scene, 'locked', `Layer “${l.name}” is inside a locked group and cannot be renamed.`, [mutation.id]);
        const name = sanitizeSceneText(mutation.name, l.name);
        if (name === l.name) return fail(scene, 'no-change', 'Layer name is unchanged.', [mutation.id]);
        l.name = name;
        l.editRevision = (l.editRevision ?? 0) + 1;
        return { ok: true, scene: work, selectedIds: [mutation.id], label: `Rename layer: ${name}` };
      }
      const g = node.group!;
      if (g.locked || hasLockedGroupChain(work, g.parentId))
        return fail(scene, 'locked', `Group “${g.name}” is locked or inside a locked group.`, [mutation.id]);
      const name = sanitizeSceneText(mutation.name, g.name);
      if (name === g.name) return fail(scene, 'no-change', 'Group name is unchanged.', [mutation.id]);
      g.name = name;
      return { ok: true, scene: work, selectedIds: [mutation.id], label: `Rename group: ${name}` };
    }

    case 'set-visibility': {
      const node = ctx.byId.get(mutation.id);
      if (!node) return fail(scene, 'not-found', `Selected item no longer exists: ${mutation.id}`, [mutation.id]);
      if (node.kind === 'layer') {
        const l = node.layer!;
        if (l.visible === mutation.visible) return fail(scene, 'no-change', 'Visibility is unchanged.', [mutation.id]);
        l.visible = mutation.visible;
        l.editRevision = (l.editRevision ?? 0) + 1;
        return {
          ok: true,
          scene: work,
          selectedIds: [mutation.id],
          label: mutation.visible ? 'Show layer' : 'Hide layer',
        };
      }
      const g = node.group!;
      if (g.visible === mutation.visible) return fail(scene, 'no-change', 'Group visibility is unchanged.', [mutation.id]);
      g.visible = mutation.visible;
      return {
        ok: true,
        scene: work,
        selectedIds: [mutation.id],
        label: mutation.visible ? 'Show group' : 'Hide group',
      };
    }

    case 'set-lock': {
      const node = ctx.byId.get(mutation.id);
      if (!node) return fail(scene, 'not-found', `Selected item no longer exists: ${mutation.id}`, [mutation.id]);
      if (node.kind === 'layer') {
        const l = node.layer!;
        if (l.kind === 'source') {
          return fail(scene, 'source-immutable', 'The original composite layer stays locked: source pixels are immutable.', [mutation.id]);
        }
        if (l.locked === mutation.locked) return fail(scene, 'no-change', 'Lock is unchanged.', [mutation.id]);
        l.locked = mutation.locked;
        l.editRevision = (l.editRevision ?? 0) + 1;
        return { ok: true, scene: work, selectedIds: [mutation.id], label: 'Toggle layer lock' };
      }
      const g = node.group!;
      if (g.locked === mutation.locked) return fail(scene, 'no-change', 'Group lock is unchanged.', [mutation.id]);
      g.locked = mutation.locked;
      return { ok: true, scene: work, selectedIds: [mutation.id], label: 'Toggle group lock' };
    }

    case 'set-opacity': {
      if (typeof mutation.opacity !== 'number' || !Number.isFinite(mutation.opacity) || mutation.opacity < 0 || mutation.opacity > 1) {
        return fail(scene, 'invalid-opacity', 'Opacity must be a finite number between 0 and 1.', [mutation.id]);
      }
      const node = ctx.byId.get(mutation.id);
      if (!node) return fail(scene, 'not-found', `Selected item no longer exists: ${mutation.id}`, [mutation.id]);
      if (node.kind === 'layer') {
        const l = node.layer!;
        if (l.kind === 'source') return fail(scene, 'source-immutable', 'The original composite layer stays opaque.', [mutation.id]);
        if (l.locked) return fail(scene, 'locked', `Layer “${l.name}” is locked. Unlock it before changing opacity.`, [mutation.id]);
        if (hasLockedGroupChain(work, l.groupId))
          return fail(scene, 'locked', `Layer “${l.name}” is inside a locked group and cannot change opacity.`, [mutation.id]);
        if (l.opacity === mutation.opacity) return fail(scene, 'no-change', 'Layer opacity is unchanged.', [mutation.id]);
        l.opacity = mutation.opacity;
        l.editRevision = (l.editRevision ?? 0) + 1;
        return { ok: true, scene: work, selectedIds: [mutation.id], label: `Layer opacity ${Math.round(mutation.opacity * 100)}%` };
      }
      const g = node.group!;
      if (g.locked || hasLockedGroupChain(work, g.parentId))
        return fail(scene, 'locked', `Group “${g.name}” is locked or inside a locked group.`, [mutation.id]);
      const next = normalizeGroupOpacity(mutation.opacity, groupOpacity(g));
      if (groupOpacity(g) === next) return fail(scene, 'no-change', 'Group opacity is unchanged.', [mutation.id]);
      g.opacity = next;
      return { ok: true, scene: work, selectedIds: [mutation.id], label: `Group opacity ${Math.round(next * 100)}%` };
    }
  }
}
