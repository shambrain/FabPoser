import { useEffect, useMemo, useRef, useState } from 'react';
import type { EditorAction, EditorState } from '../state/editorReducer';
import { Badge, PanelHeader, SectionTitle, SliderRow } from './ui';
import { cloneScene, groupOpacity, IDENTITY_TRANSFORM, type LayerScene, type SceneLayer } from '../state/editing';
import {
  applyHierarchyMutation,
  flattenTreeNodes,
  hasLockedAncestorGroup,
  type DropPosition,
  type HierarchyMutation,
  type HierarchyResult,
  type HierarchyRow,
} from '../lib/layerHierarchy';
import { bytesToBase64 } from '../lib/base64';

interface Props {
  state: EditorState;
  dispatch: React.Dispatch<EditorAction>;
  onToast: (tone: 'info' | 'success' | 'warning' | 'error', message: string) => void;
}

function touch(layer: SceneLayer): void {
  layer.editRevision = (layer.editRevision ?? 0) + 1;
}

export function LayersPanel({ state, dispatch, onToast }: Props) {
  const source = state.source;
  const scene = state.scene;
  const selectedNodeIds = state.selectedNodeIds?.length ? state.selectedNodeIds : [state.selectedLayerId];
  const selectedLayer = scene.layers.find((l) => l.id === state.selectedLayerId) ?? scene.layers[0];
  const selectedGroup = selectedNodeIds.length === 1 ? (scene.groups ?? []).find((g) => g.id === selectedNodeIds[0]) : undefined;
  const primaryRowId = selectedNodeIds[0] ?? state.selectedLayerId;
  const selectedLayerEffectiveLocked = Boolean(
    selectedLayer && (selectedLayer.locked || hasLockedAncestorGroup(scene, selectedLayer.groupId)),
  );
  const selectedGroupEffectiveLocked = Boolean(
    selectedGroup && (selectedGroup.locked || hasLockedAncestorGroup(scene, selectedGroup.parentId)),
  );

  const [draftName, setDraftName] = useState(selectedLayer?.name ?? '');
  const [draftGroupName, setDraftGroupName] = useState(selectedGroup?.name ?? '');
  useEffect(() => {
    setDraftName(selectedLayer?.name ?? '');
  }, [selectedLayer?.id, selectedLayer?.name]);
  useEffect(() => {
    setDraftGroupName(selectedGroup?.name ?? '');
  }, [selectedGroup?.id, selectedGroup?.name]);

  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState('');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; id: string } | null>(null);
  const [dragIds, setDragIds] = useState<string[] | null>(null);
  const [dropIndicator, setDropIndicator] = useState<{ targetId: string | null; position: DropPosition } | null>(null);
  const [moveTarget, setMoveTarget] = useState('__root__');
  const anchorRef = useRef<string | null>(null);
  const treeRef = useRef<HTMLDivElement>(null);

  const thumbUrl = useMemo(() => {
    if (!source) return '';
    try {
      return `data:${source.mime || 'image/png'};base64,${bytesToBase64(source.bytes)}`;
    } catch {
      return '';
    }
  }, [source]);

  const allRows = useMemo(() => flattenTreeNodes(scene), [scene]);
  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return flattenTreeNodes(scene, { collapsed });
    const matching = new Set<string>();
    for (const row of allRows) {
      if (row.name.toLowerCase().includes(q) || row.id.toLowerCase().includes(q)) {
        let cur: HierarchyRow | undefined = row;
        while (cur) {
          matching.add(cur.id);
          cur = cur.parentId ? allRows.find((r) => r.id === cur!.parentId) : undefined;
        }
      }
    }
    return allRows.filter((row) => matching.has(row.id));
  }, [allRows, collapsed, scene, search]);

  useEffect(() => {
    if (!contextMenu) return;
    const close = () => setContextMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setContextMenu(null);
    };
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [contextMenu]);

  if (!source) {
    return (
      <aside className="right-panel" data-testid="layers-panel">
        <PanelHeader title="Layers" />
        <div className="panel-empty">Import an image to build a layered scene.</div>
      </aside>
    );
  }

  const sceneHasNode = (targetScene: LayerScene, id: string) =>
    targetScene.layers.some((l) => l.id === id) || (targetScene.groups ?? []).some((g) => g.id === id);

  const dispatchScene = (nextScene: LayerScene, label: string, selectedIds: string[], primaryLayerId?: string) => {
    const layerIds = new Set(nextScene.layers.map((l) => l.id));
    const validIds = selectedIds.filter((id) => sceneHasNode(nextScene, id));
    const fallbackLayer =
      (primaryLayerId && layerIds.has(primaryLayerId) ? primaryLayerId : undefined) ??
      validIds.find((id) => layerIds.has(id)) ??
      (state.selectedLayerId && layerIds.has(state.selectedLayerId) ? state.selectedLayerId : undefined) ??
      nextScene.layers[0]?.id ??
      'source';
    dispatch({
      type: 'SET_SCENE',
      scene: nextScene,
      selectedIds: validIds.length > 0 ? validIds : [fallbackLayer],
      selectedLayerId: fallbackLayer,
      tag: label,
    });
  };

  const runMutation = (
    mutation: HierarchyMutation,
    options: { preserveSelection?: boolean; selectResult?: boolean; primaryLayerId?: string } = {},
  ): HierarchyResult => {
    const result = applyHierarchyMutation(scene, mutation);
    if (!result.ok) {
      if (result.code !== 'no-change') onToast('warning', result.error ?? 'That hierarchy operation is not allowed.');
      return result;
    }
    if (options.preserveSelection) {
      dispatchScene(result.scene, result.label, state.selectedNodeIds ?? selectedNodeIds, options.primaryLayerId ?? state.selectedLayerId);
    } else if (options.selectResult === false) {
      dispatchScene(result.scene, result.label, state.selectedNodeIds ?? selectedNodeIds, options.primaryLayerId ?? state.selectedLayerId);
    } else {
      dispatchScene(result.scene, result.label, result.selectedIds);
    }
    return result;
  };

  const updateSelectedLayer = (mutate: (next: LayerScene, layer: SceneLayer) => void, label: string) => {
    if (!selectedLayer) return;
    if (selectedLayer.locked) {
      onToast('warning', `Layer “${selectedLayer.name}” is locked. Unlock it before editing.`);
      return;
    }
    const next = cloneScene(scene);
    const layer = next.layers.find((l) => l.id === selectedLayer.id)!;
    mutate(next, layer);
    touch(layer);
    dispatchScene(next, label, state.selectedNodeIds ?? selectedNodeIds, selectedLayer.id);
  };

  const selectedIdsForAction = () => {
    const valid = selectedNodeIds.filter((id) => sceneHasNode(scene, id));
    return valid.length > 0 ? valid : [state.selectedLayerId];
  };

  const toggleVisibility = (row: HierarchyRow) => {
    runMutation({ kind: 'set-visibility', id: row.id, visible: !row.visible }, { preserveSelection: true });
  };

  const toggleLock = (row: HierarchyRow) => {
    if (row.kind === 'layer' && row.isSource) {
      onToast('info', 'The original composite layer stays locked: source pixels are immutable.');
      return;
    }
    runMutation({ kind: 'set-lock', id: row.id, locked: !row.locked }, { preserveSelection: true });
  };

  const reorder = (direction: -1 | 1) => {
    const ids = selectedIdsForAction();
    runMutation({ kind: 'reorder', ids, direction }, { preserveSelection: true });
  };

  const duplicate = (id?: string) => {
    const target = id ?? selectedIdsForAction()[0] ?? state.selectedLayerId;
    if (!target) return;
    runMutation({ kind: 'duplicate', id: target });
  };

  const remove = (ids?: string[]) => {
    const targets = ids && ids.length > 0 ? ids : selectedIdsForAction();
    runMutation({ kind: 'delete', ids: targets });
  };

  const groupSelected = () => {
    const ids = selectedIdsForAction();
    runMutation({ kind: 'group-selection', ids });
  };

  const newGroup = (parentId: string | null) => {
    runMutation({ kind: 'create-group', parentId });
  };

  const ungroup = (ids?: string[]) => {
    let groupIds = ids && ids.length > 0 ? ids : selectedIdsForAction().filter((id) => (scene.groups ?? []).some((g) => g.id === id));
    if (!ids && groupIds.length === 0) {
      const firstLayer = scene.layers.find((l) => l.id === state.selectedLayerId);
      if (firstLayer?.groupId) groupIds = [firstLayer.groupId];
    }
    if (groupIds.length === 0) {
      onToast('info', 'Select a group to ungroup, or use Move out of group for a layer.');
      return;
    }
    runMutation({ kind: 'ungroup', ids: groupIds });
  };

  const moveIntoGroup = () => {
    const ids = selectedIdsForAction();
    const targetId = moveTarget === '__root__' ? null : moveTarget;
    runMutation({ kind: 'reparent', ids, targetId, position: 'inside' });
  };

  const moveOutOfGroup = (ids?: string[]) => {
    const targets = ids && ids.length > 0 ? ids : selectedIdsForAction();
    runMutation({ kind: 'move-out', ids: targets });
  };

  const commitRename = (id: string, value: string) => {
    const result = runMutation({ kind: 'rename', id, name: value }, { preserveSelection: true });
    if (result.ok || result.code === 'no-change') {
      setRenamingId(null);
      setRenameDraft('');
    }
  };

  const startInlineRename = (row: HierarchyRow) => {
    if (row.locked || row.isSource) {
      if (row.isSource) onToast('info', 'The original composite layer name is fixed.');
      else onToast('warning', 'Unlock the item before renaming.');
      return;
    }
    setRenamingId(row.id);
    setRenameDraft(row.name);
    setContextMenu(null);
  };

  const selectRow = (event: React.MouseEvent, row: HierarchyRow) => {
    if (event.shiftKey && anchorRef.current) {
      const ids = rows.map((r) => r.id);
      const a = ids.indexOf(anchorRef.current);
      const b = ids.indexOf(row.id);
      if (a >= 0 && b >= 0) {
        const [lo, hi] = a < b ? [a, b] : [b, a];
        const range = ids.slice(lo, hi + 1);
        dispatch({ type: 'SELECT_NODES', ids: range, primary: range.find((id) => scene.layers.some((l) => l.id === id)) });
        return;
      }
    }
    if (event.ctrlKey || event.metaKey) {
      const current = selectedIdsForAction();
      const next = current.includes(row.id) ? current.filter((id) => id !== row.id) : [...current, row.id];
      if (next.length === 0) return;
      anchorRef.current = row.id;
      dispatch({ type: 'SELECT_NODES', ids: next, primary: row.kind === 'layer' ? row.id : undefined });
      return;
    }
    anchorRef.current = row.id;
    dispatch({ type: 'SELECT_NODES', ids: [row.id], primary: row.kind === 'layer' ? row.id : undefined });
  };

  const toggleCollapsed = (id: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const autoScroll = (clientY: number) => {
    const el = treeRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const margin = 30;
    if (clientY < rect.top + margin) el.scrollTop = Math.max(0, el.scrollTop - 18);
    else if (clientY > rect.bottom - margin) el.scrollTop = Math.min(el.scrollHeight - el.clientHeight, el.scrollTop + 18);
  };

  const computeDropPosition = (event: React.DragEvent, row: HierarchyRow): DropPosition => {
    const rect = event.currentTarget.getBoundingClientRect();
    const frac = (event.clientY - rect.top) / Math.max(1, rect.height);
    if (row.kind === 'group') return frac < 0.28 ? 'before' : frac > 0.72 ? 'after' : 'inside';
    return frac < 0.5 ? 'before' : 'after';
  };

  const dropOnRow = (event: React.DragEvent, row: HierarchyRow) => {
    event.preventDefault();
    event.stopPropagation();
    // Commit exactly the destination the insertion indicator showed for this target.
    const position = dropIndicator && dropIndicator.targetId === row.id ? dropIndicator.position : computeDropPosition(event, row);
    const ids = dragIds ?? [];
    setDropIndicator(null);
    setDragIds(null);
    if (ids.length === 0) return;
    runMutation({ kind: 'reparent', ids, targetId: row.id, position });
  };

  const dropOnRoot = (event: React.DragEvent) => {
    event.preventDefault();
    event.stopPropagation();
    const ids = dragIds ?? [];
    setDropIndicator(null);
    setDragIds(null);
    if (ids.length === 0) return;
    runMutation({ kind: 'reparent', ids, targetId: null, position: 'inside' });
  };

  const onRowKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
      if (event.key === 'Escape' && renamingId) {
        event.preventDefault();
        setRenamingId(null);
        setRenameDraft('');
      }
      return;
    }
    if (rows.length === 0) return;
    const selected = selectedIdsForAction();
    const primary = rows.find((r) => r.id === primaryRowId) ?? rows.find((r) => selected.includes(r.id)) ?? rows[0];
    const ctrl = event.ctrlKey || event.metaKey;
    if (ctrl && event.key.toLowerCase() === 'g') {
      event.preventDefault();
      event.stopPropagation();
      if (event.shiftKey) ungroup();
      else groupSelected();
      return;
    }
    if (event.key === 'F2') {
      event.preventDefault();
      event.stopPropagation();
      if (primary) startInlineRename(primary);
      return;
    }
    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      event.stopPropagation();
      remove(selected);
      return;
    }
    if (event.altKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      event.preventDefault();
      event.stopPropagation();
      runMutation({ kind: 'reorder', ids: selected, direction: event.key === 'ArrowUp' ? 1 : -1 }, { preserveSelection: true });
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      event.stopPropagation();
      const idx = rows.findIndex((r) => r.id === primary?.id);
      let nextIdx = idx;
      if (event.key === 'Home') nextIdx = 0;
      else if (event.key === 'End') nextIdx = rows.length - 1;
      else if (event.key === 'ArrowDown') nextIdx = Math.min(rows.length - 1, idx + 1);
      else nextIdx = Math.max(0, idx - 1);
      const next = rows[nextIdx];
      if (next) {
        anchorRef.current = next.id;
        dispatch({ type: 'SELECT_NODES', ids: [next.id], primary: next.kind === 'layer' ? next.id : undefined });
      }
      return;
    }
    if (event.key === 'ArrowRight' && primary?.kind === 'group') {
      event.preventDefault();
      event.stopPropagation();
      if (collapsed.has(primary.id)) toggleCollapsed(primary.id);
      else {
        const firstChild = rows.find((r) => r.parentId === primary.id);
        if (firstChild) {
          anchorRef.current = firstChild.id;
          dispatch({ type: 'SELECT_NODES', ids: [firstChild.id], primary: firstChild.kind === 'layer' ? firstChild.id : undefined });
        }
      }
      return;
    }
    if (event.key === 'ArrowLeft' && primary) {
      event.preventDefault();
      event.stopPropagation();
      if (primary.kind === 'group' && !collapsed.has(primary.id)) {
        toggleCollapsed(primary.id);
      } else if (primary.parentId) {
        const parent = rows.find((r) => r.id === primary.parentId);
        if (parent) {
          anchorRef.current = parent.id;
          dispatch({ type: 'SELECT_NODES', ids: [parent.id] });
        }
      }
    }
  };

  const groupRows = allRows.filter((r) => r.kind === 'group');
  const selectedGroupCount = selectedIdsForAction().filter((id) => (scene.groups ?? []).some((g) => g.id === id)).length;
  const canUngroup = selectedGroupCount > 0 || Boolean(scene.layers.find((l) => l.id === state.selectedLayerId)?.groupId);
  const canNewSubgroup = Boolean(selectedGroup) || selectedGroupCount > 0;

  return (
    <aside className="right-panel" data-testid="layers-panel">
      <PanelHeader
        title="Layers"
        right={
          <Badge tone="blue">
            {scene.layers.length} layer{scene.layers.length === 1 ? '' : 's'} · {scene.groups?.length ?? 0} group
            {(scene.groups?.length ?? 0) === 1 ? '' : 's'}
          </Badge>
        }
      />
      <SectionTitle>Layer tree (top → bottom)</SectionTitle>
      <div className="layer-tree-toolbar">
        <input
          className="text-input layer-search-input"
          data-testid="layer-search"
          type="search"
          placeholder="Search layers and groups…"
          aria-label="Search layers and groups"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <div className="layer-tree-toolbar-buttons">
          <button
            type="button"
            className="btn btn-ghost btn-xs"
            data-testid="layer-expand-all"
            onClick={() => setCollapsed(new Set())}
            title="Expand all groups"
          >
            Expand all
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-xs"
            data-testid="layer-collapse-all"
            onClick={() => setCollapsed(new Set(groupRows.map((g) => g.id)))}
            title="Collapse all groups"
          >
            Collapse all
          </button>
        </div>
      </div>
      <div
        ref={treeRef}
        className="layer-tree"
        data-testid="layer-tree"
        role="tree"
        aria-label="Layer tree"
        aria-multiselectable="true"
        tabIndex={0}
        onKeyDown={onRowKeyDown}
        onDragOver={(e) => {
          autoScroll(e.clientY);
          if (e.target === e.currentTarget) {
            e.preventDefault();
            setDropIndicator({ targetId: null, position: 'inside' });
          }
        }}
        onDrop={(e) => {
          if (e.target === e.currentTarget) dropOnRoot(e);
        }}
      >
        {rows.length === 0 ? (
          <div className="layer-tree-empty" data-testid="layer-search-empty">
            No layers or groups match “{search}”.
          </div>
        ) : (
          rows.map((row) => {
            const active = selectedNodeIds.includes(row.id);
            const isRenaming = renamingId === row.id;
            const dragClass = dragIds?.includes(row.id) ? ' is-dragging' : '';
            const dropClass = dropIndicator?.targetId === row.id ? ` drop-${dropIndicator.position}` : '';
            const layer = row.kind === 'layer' ? scene.layers.find((l) => l.id === row.id) : undefined;
            const isCollapsed = collapsed.has(row.id);
            const testId = row.kind === 'layer' ? `layer-row-${row.id}` : `group-row-${row.id}`;
            const selectTestId = row.kind === 'layer' ? `layer-select-${row.id}` : `group-select-${row.id}`;
            const visTestId = row.kind === 'layer' ? `layer-vis-${row.id}` : `group-vis-${row.id}`;
            const lockTestId = row.kind === 'layer' ? `layer-lock-${row.id}` : `group-lock-${row.id}`;
            const locked = row.locked || (row.kind === 'layer' && row.isSource);
            return (
              <div
                key={row.id}
                className={`layer-row layer-kind-${row.kind}${active ? ' is-selected' : ''}${
                  row.effectiveVisible ? '' : ' is-hidden'
                }${row.kind === 'group' ? ' layer-group-row' : ''}${dragClass}${dropClass}`}
                data-testid={testId}
                data-kind={row.kind}
                data-depth={row.depth}
                role="treeitem"
                aria-selected={active}
                aria-level={row.depth + 1}
                aria-expanded={row.kind === 'group' ? !isCollapsed : undefined}
                style={{ ['--layer-depth' as string]: row.depth }}
                onClick={(e) => selectRow(e, row)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  if (!selectedNodeIds.includes(row.id)) {
                    anchorRef.current = row.id;
                    dispatch({ type: 'SELECT_NODES', ids: [row.id], primary: row.kind === 'layer' ? row.id : undefined });
                  }
                  setContextMenu({
                    x: Math.max(4, Math.min(e.clientX, window.innerWidth - 220)),
                    y: Math.max(4, Math.min(e.clientY, window.innerHeight - 330)),
                    id: row.id,
                  });
                }}
                draggable={!locked}
                onDragStart={(e) => {
                  if (locked) {
                    e.preventDefault();
                    return;
                  }
                  const ids = selectedNodeIds.includes(row.id) ? selectedIdsForAction() : [row.id];
                  setDragIds(ids);
                  e.dataTransfer.effectAllowed = 'move';
                  e.dataTransfer.setData('text/plain', ids.join(','));
                  setContextMenu(null);
                }}
                onDragEnd={() => {
                  setDragIds(null);
                  setDropIndicator(null);
                }}
                onDragOver={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  if (dragIds && dragIds.includes(row.id)) {
                    autoScroll(e.clientY);
                    setDropIndicator(null);
                    return;
                  }
                  const position = computeDropPosition(e, row);
                  setDropIndicator({ targetId: row.id, position });
                  e.dataTransfer.dropEffect = 'move';
                  autoScroll(e.clientY);
                }}
                onDrop={(e) => dropOnRow(e, row)}
              >
                <div className="layer-row-main" style={{ paddingLeft: `${4 + row.depth * 14}px` }}>
                  {row.kind === 'group' ? (
                    <button
                      type="button"
                      className="layer-expand-btn"
                      data-testid={`group-expand-${row.id}`}
                      aria-label={isCollapsed ? `Expand ${row.name}` : `Collapse ${row.name}`}
                      aria-expanded={!isCollapsed}
                      title={isCollapsed ? 'Expand group' : 'Collapse group'}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (row.hasChildren) toggleCollapsed(row.id);
                      }}
                    >
                      {row.hasChildren ? (isCollapsed ? '▸' : '▾') : '▫'}
                    </button>
                  ) : (
                    <span className="layer-expand-spacer" aria-hidden="true" />
                  )}
                  <button
                    type="button"
                    className="layer-select-btn"
                    data-testid={selectTestId}
                    title={row.name}
                    onClick={(e) => {
                      e.stopPropagation();
                      selectRow(e, row);
                    }}
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      startInlineRename(row);
                    }}
                  >
                    {row.kind === 'group' ? (
                      <span className="layer-group-icon" aria-hidden="true">
                        ▣
                      </span>
                    ) : (
                      <img className="layer-thumb" src={thumbUrl} alt="" draggable={false} />
                    )}
                    {isRenaming ? (
                      <input
                        className="text-input inline-rename-input"
                        data-testid="inline-rename-input"
                        autoFocus
                        value={renameDraft}
                        maxLength={80}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => setRenameDraft(e.target.value)}
                        onBlur={() => {
                          if (renameDraft.trim() && renameDraft !== row.name) commitRename(row.id, renameDraft);
                          else setRenamingId(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            e.stopPropagation();
                            commitRename(row.id, renameDraft);
                          } else if (e.key === 'Escape') {
                            e.preventDefault();
                            e.stopPropagation();
                            setRenamingId(null);
                            setRenameDraft('');
                          }
                        }}
                      />
                    ) : (
                      <span className="layer-row-name" title={row.name}>
                        {row.name}
                      </span>
                    )}
                    {row.kind === 'group' ? (
                      <span className="mini-badge blue layer-id-badge">{row.id}</span>
                    ) : (
                      layer?.groupId && <span className="mini-badge blue layer-id-badge">{layer.groupId}</span>
                    )}
                    {row.kind === 'group' && row.opacity < 1 ? (
                      <span className="mini-badge amber">{Math.round(row.opacity * 100)}%</span>
                    ) : null}
                    {selectedNodeIds.length > 1 && active ? <span className="mini-badge neutral">multi</span> : null}
                  </button>
                </div>
                <div className="layer-row-actions">
                  <button
                    type="button"
                    className={`icon-btn${row.visible ? ' is-active' : ''}`}
                    data-testid={visTestId}
                    aria-label={row.visible ? `Hide ${row.name}` : `Show ${row.name}`}
                    title={
                      row.visible
                        ? row.kind === 'group'
                          ? 'Hide group'
                          : 'Hide layer'
                        : row.kind === 'group'
                          ? 'Show group'
                          : 'Show layer'
                    }
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleVisibility(row);
                    }}
                  >
                    {row.visible ? '◉' : '○'}
                  </button>
                  <button
                    type="button"
                    className={`icon-btn${row.locked ? ' is-active' : ''}`}
                    data-testid={lockTestId}
                    aria-label={row.locked ? `Unlock ${row.name}` : `Lock ${row.name}`}
                    title={
                      row.kind === 'layer' && row.isSource
                        ? 'Original composite layer is locked (immutable source)'
                        : row.locked
                          ? row.kind === 'group'
                            ? 'Unlock group'
                            : 'Unlock layer'
                          : row.kind === 'group'
                            ? 'Lock group'
                            : 'Lock layer'
                    }
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleLock(row);
                    }}
                  >
                    {row.locked ? '🔒' : '🔓'}
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>
      <div
        className={`layer-root-drop${dropIndicator?.targetId === null ? ' is-over' : ''}`}
        data-testid="layer-root-drop"
        onDragOver={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setDropIndicator({ targetId: null, position: 'inside' });
        }}
        onDrop={dropOnRoot}
      >
        Drop here to move selection to root
      </div>

      <div className="btn-grid">
        <button type="button" className="btn btn-secondary btn-sm" data-testid="layer-new-group" onClick={() => newGroup(null)}>
          New group
        </button>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          data-testid="layer-new-subgroup"
          onClick={() =>
            newGroup(selectedGroup?.id ?? selectedIdsForAction().find((id) => (scene.groups ?? []).some((g) => g.id === id)) ?? null)
          }
          disabled={!canNewSubgroup}
          title="Create a subgroup inside the selected group"
        >
          New subgroup
        </button>
        <button type="button" className="btn btn-secondary btn-sm" data-testid="layer-up" onClick={() => reorder(1)}>
          Move up
        </button>
        <button type="button" className="btn btn-secondary btn-sm" data-testid="layer-down" onClick={() => reorder(-1)}>
          Move down
        </button>
        <button type="button" className="btn btn-secondary btn-sm" data-testid="layer-duplicate" onClick={() => duplicate()}>
          Duplicate
        </button>
        <button type="button" className="btn btn-danger btn-sm" data-testid="layer-delete" onClick={() => remove()}>
          Delete
        </button>
        <button type="button" className="btn btn-secondary btn-sm" data-testid="layer-group" onClick={groupSelected}>
          Group
        </button>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          data-testid="layer-ungroup"
          onClick={() => ungroup()}
          disabled={!canUngroup}
        >
          Ungroup
        </button>
      </div>
      <div className="layer-move-row">
        <label className="field-label grow">
          Move into
          <select className="text-input" data-testid="layer-move-target" value={moveTarget} onChange={(e) => setMoveTarget(e.target.value)}>
            <option value="__root__">Root (top level)</option>
            {groupRows.map((g) => (
              <option key={g.id} value={g.id}>
                {'  '.repeat(g.depth)}
                {g.name} ({g.id})
              </option>
            ))}
          </select>
        </label>
        <button type="button" className="btn btn-secondary btn-sm" data-testid="layer-move-into" onClick={moveIntoGroup}>
          Move into group
        </button>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          data-testid="layer-move-out"
          onClick={() => moveOutOfGroup()}
          disabled={!selectedNodeIds.some((id) => Boolean(allRows.find((r) => r.id === id)?.parentId))}
        >
          Move out of group
        </button>
      </div>

      {selectedGroup && (
        <>
          <SectionTitle right={<Badge tone="blue">isolated · {Math.round(groupOpacity(selectedGroup) * 100)}%</Badge>}>
            Selected group
          </SectionTitle>
          <div className="layer-meta">
            <span>
              ID <code>{selectedGroup.id}</code>
            </span>
            <span>
              Parent <code>{selectedGroup.parentId ?? 'root'}</code>
            </span>
            <span>
              Opacity <code>{groupOpacity(selectedGroup).toFixed(2)}</code>
            </span>
          </div>
          <div className="field-row">
            <label className="field-label grow">
              Group name
              <input
                className="text-input"
                data-testid="group-name-input"
                value={draftGroupName}
                maxLength={80}
                disabled={selectedGroupEffectiveLocked}
                onChange={(e) => setDraftGroupName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    commitRename(selectedGroup.id, draftGroupName);
                  }
                }}
              />
            </label>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              data-testid="group-rename-apply"
              disabled={selectedGroupEffectiveLocked}
              onClick={() => commitRename(selectedGroup.id, draftGroupName)}
            >
              Rename
            </button>
          </div>
          <SliderRow
            label="Group opacity (applied once, isolated)"
            value={groupOpacity(selectedGroup)}
            min={0}
            max={1}
            step={0.01}
            disabled={selectedGroupEffectiveLocked}
            onChange={(opacity) => runMutation({ kind: 'set-opacity', id: selectedGroup.id, opacity }, { preserveSelection: true })}
            format={(v) => `${Math.round(v * 100)}%`}
            testId="group-opacity"
          />
          <div className="field-row">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              data-testid="group-visibility-inspector"
              onClick={() => {
                const row = allRows.find((r) => r.id === selectedGroup.id);
                if (row) toggleVisibility(row);
              }}
            >
              {selectedGroup.visible ? 'Hide group' : 'Show group'}
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              data-testid="group-lock-inspector"
              onClick={() =>
                runMutation({ kind: 'set-lock', id: selectedGroup.id, locked: !selectedGroup.locked }, { preserveSelection: true })
              }
            >
              {selectedGroup.locked ? 'Unlock group' : 'Lock group'}
            </button>
          </div>
          <div className="hint-box" data-testid="group-isolation-note">
            Isolated group: children render bottom → top into a transparent group buffer, then group opacity is applied once before
            compositing onto the parent. Nested groups isolate independently; hidden groups hide all descendants.
          </div>
        </>
      )}

      {!selectedGroup && selectedLayer && (
        <>
          <SectionTitle
            right={
              <Badge tone={selectedLayer.kind === 'source' ? 'blue' : 'amber'}>
                {selectedLayer.provenance}
                {selectedLayer.userCorrected ? ' ? user-corrected' : ''}
              </Badge>
            }
          >
            {selectedNodeIds.length > 1 ? `${selectedNodeIds.length} items selected · primary layer` : 'Selected layer'}
          </SectionTitle>
          <div className="layer-meta">
            <span>
              ID <code>{selectedLayer.id}</code>
            </span>
            <span>
              Type <code>{selectedLayer.nodeType ?? (selectedLayer.kind === 'source' ? 'source' : 'image-layer')}</code>
            </span>
            <span>
              Source <code>{selectedLayer.sourceAssetId}</code> (by ref)
            </span>
            <span>
              Edit rev <code>{selectedLayer.editRevision ?? 0}</code>
            </span>
          </div>
          <div className="field-row">
            <label className="field-label grow">
              Name
              <input
                className="text-input"
                data-testid="layer-name-input"
                value={draftName}
                maxLength={80}
                onChange={(e) => setDraftName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    if (selectedLayer.kind !== 'source') commitRename(selectedLayer.id, draftName);
                  }
                }}
              />
            </label>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              data-testid="layer-rename-apply"
              disabled={selectedLayer.kind === 'source'}
              onClick={() => commitRename(selectedLayer.id, draftName)}
            >
              Rename
            </button>
          </div>
          {selectedLayer.kind === 'source' && (
            <div className="hint-box">
              Original composite layer: immutable source pixels, locked by default. Create a cutout from the mask to make an editable layer.
            </div>
          )}
          <SectionTitle>Transform (source px / degrees)</SectionTitle>
          <div className="field-row">
            <label className="field-label">
              X
              <input
                type="number"
                className="number-input"
                data-testid="layer-x"
                step={1}
                min={-8192}
                max={8192}
                disabled={selectedLayerEffectiveLocked}
                value={selectedLayer.transform.x}
                onChange={(e) =>
                  updateSelectedLayer((_n, l) => {
                    l.transform.x = Math.max(-8192, Math.min(8192, Number(e.target.value) || 0));
                  }, 'Transform layer X')
                }
              />
            </label>
            <label className="field-label">
              Y
              <input
                type="number"
                className="number-input"
                data-testid="layer-y"
                step={1}
                min={-8192}
                max={8192}
                disabled={selectedLayerEffectiveLocked}
                value={selectedLayer.transform.y}
                onChange={(e) =>
                  updateSelectedLayer((_n, l) => {
                    l.transform.y = Math.max(-8192, Math.min(8192, Number(e.target.value) || 0));
                  }, 'Transform layer Y')
                }
              />
            </label>
          </div>
          <SliderRow
            label="Rotation"
            value={selectedLayer.transform.rotation}
            min={-180}
            max={180}
            step={1}
            disabled={selectedLayerEffectiveLocked}
            onChange={(rotation) =>
              updateSelectedLayer((_n, l) => {
                l.transform.rotation = rotation;
              }, 'Rotate layer')
            }
            format={(v) => `${v.toFixed(0)}°`}
            testId="layer-rotation"
          />
          <SliderRow
            label="Scale"
            value={selectedLayer.transform.scale}
            min={0.1}
            max={4}
            step={0.01}
            disabled={selectedLayerEffectiveLocked}
            onChange={(scale) =>
              updateSelectedLayer((_n, l) => {
                l.transform.scale = scale;
              }, 'Scale layer')
            }
            format={(v) => `${v.toFixed(2)}×`}
            testId="layer-scale"
          />
          <SliderRow
            label="Depth offset"
            value={selectedLayer.transform.depthOffset}
            min={-1}
            max={1}
            step={0.01}
            disabled={selectedLayerEffectiveLocked}
            onChange={(depthOffset) =>
              updateSelectedLayer((_n, l) => {
                l.transform.depthOffset = depthOffset;
              }, 'Layer depth offset')
            }
            format={(v) => `${v >= 0 ? '+' : ''}${Math.round(v * 255)} / 255`}
            testId="layer-depth-offset"
          />
          <SliderRow
            label="Layer opacity"
            value={selectedLayer.opacity}
            min={0}
            max={1}
            step={0.01}
            disabled={selectedLayerEffectiveLocked}
            onChange={(opacity) =>
              runMutation(
                { kind: 'set-opacity', id: selectedLayer.id, opacity },
                { preserveSelection: true, primaryLayerId: selectedLayer.id },
              )
            }
            format={(v) => `${Math.round(v * 100)}%`}
            testId="layer-opacity-slider"
          />
          <div className="btn-grid">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              data-testid="layer-transform-reset"
              disabled={selectedLayerEffectiveLocked}
              onClick={() =>
                updateSelectedLayer((_n, l) => {
                  l.transform = { ...IDENTITY_TRANSFORM };
                }, 'Reset layer transform')
              }
            >
              Reset transform
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              data-testid="layer-opacity-btn"
              onClick={() =>
                runMutation(
                  { kind: 'set-opacity', id: selectedLayer.id, opacity: selectedLayer.opacity === 1 ? 0.5 : 1 },
                  { preserveSelection: true, primaryLayerId: selectedLayer.id },
                )
              }
            >
              Opacity {Math.round(selectedLayer.opacity * 100)}%
            </button>
            {selectedLayer.kind !== 'source' && (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                data-testid="layer-open-editor"
                disabled={selectedLayerEffectiveLocked}
                onClick={() => dispatch({ type: 'SET_EDITOR_MODE', mode: 'layer' })}
                title="Open the dedicated per-layer alpha and local depth editor"
              >
                Edit layer alpha/depth…
              </button>
            )}
          </div>
        </>
      )}

      {contextMenu && (
        <div
          className="layer-context-menu"
          data-testid="layer-context-menu"
          role="menu"
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onPointerDown={(e) => e.stopPropagation()}
          onContextMenu={(e) => e.preventDefault()}
        >
          {(() => {
            const row = allRows.find((r) => r.id === contextMenu.id);
            if (!row) return null;
            const contextSelectedIds = selectedNodeIds.includes(row.id) ? selectedIdsForAction() : [row.id];
            const parent = row.parentId;
            return (
              <>
                {row.kind === 'group' && (
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="context-new-subgroup"
                    onClick={() => {
                      setContextMenu(null);
                      newGroup(row.id);
                    }}
                  >
                    New subgroup
                  </button>
                )}
                <button
                  type="button"
                  role="menuitem"
                  data-testid="context-group"
                  onClick={() => {
                    setContextMenu(null);
                    runMutation({ kind: 'group-selection', ids: contextSelectedIds });
                  }}
                >
                  Group selected
                </button>
                {row.kind === 'group' && (
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="context-ungroup"
                    onClick={() => {
                      setContextMenu(null);
                      ungroup([row.id]);
                    }}
                  >
                    Ungroup
                  </button>
                )}
                <button
                  type="button"
                  role="menuitem"
                  data-testid="context-move-up"
                  onClick={() => {
                    setContextMenu(null);
                    runMutation({ kind: 'reorder', ids: contextSelectedIds, direction: 1 }, { preserveSelection: true });
                  }}
                >
                  Move up
                </button>
                <button
                  type="button"
                  role="menuitem"
                  data-testid="context-move-down"
                  onClick={() => {
                    setContextMenu(null);
                    runMutation({ kind: 'reorder', ids: contextSelectedIds, direction: -1 }, { preserveSelection: true });
                  }}
                >
                  Move down
                </button>
                {parent && (
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="context-move-out"
                    onClick={() => {
                      setContextMenu(null);
                      moveOutOfGroup([row.id]);
                    }}
                  >
                    Move out of group
                  </button>
                )}
                <button
                  type="button"
                  role="menuitem"
                  data-testid="context-duplicate"
                  onClick={() => {
                    setContextMenu(null);
                    duplicate(row.id);
                  }}
                >
                  Duplicate
                </button>
                <button type="button" role="menuitem" data-testid="context-rename" onClick={() => startInlineRename(row)}>
                  Rename
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="danger"
                  data-testid="context-delete"
                  onClick={() => {
                    setContextMenu(null);
                    remove(contextSelectedIds);
                  }}
                >
                  Delete
                </button>
              </>
            );
          })()}
        </div>
      )}

      <div className="hint-box">
        Layers reference the immutable source asset by ID/hash; no pixel copies are persisted per layer. Groups are isolated stacks with one
        group-opacity application. Drag rows before/after/inside groups, use Ctrl/Cmd-click or Shift-click for multi-selection, right-click
        for actions, and Alt+↑/↓ to reorder, Ctrl+G to group and Ctrl+Shift+G to ungroup from the keyboard.
      </div>
    </aside>
  );
}
