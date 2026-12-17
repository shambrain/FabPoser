import { useEffect, useState } from 'react';
import type { EditorAction, EditorState } from '../state/editorReducer';
import { Badge, PanelHeader, SectionTitle, SliderRow } from './ui';
import { cloneScene, IDENTITY_TRANSFORM, sanitizeSceneText, type LayerScene, type SceneLayer } from '../state/editing';

interface Props {
  state: EditorState;
  dispatch: React.Dispatch<EditorAction>;
  onToast: (tone: 'info' | 'success' | 'warning' | 'error', message: string) => void;
}

function touch(layer: SceneLayer): void {
  layer.editRevision = (layer.editRevision ?? 0) + 1;
}

function nextLayerId(scene: LayerScene): string {
  let n = 1;
  while (scene.layers.some((l) => l.id === `layer-${n}`)) n++;
  return `layer-${n}`;
}

export function LayersPanel({ state, dispatch, onToast }: Props) {
  const source = state.source;
  const scene = state.scene;
  const selected = scene.layers.find((l) => l.id === state.selectedLayerId) ?? scene.layers[0];
  const [draftName, setDraftName] = useState(selected?.name ?? '');
  useEffect(() => {
    setDraftName(selected?.name ?? '');
  }, [selected?.id, selected?.name]);

  if (!source) {
    return (
      <aside className="right-panel" data-testid="layers-panel">
        <PanelHeader title="Layers" />
        <div className="panel-empty">Import an image to build a layered scene.</div>
      </aside>
    );
  }

  const applyScene = (next: LayerScene, label: string, selectedLayerId?: string) => {
    dispatch({ type: 'SET_SCENE', scene: next, tag: label, selectedLayerId });
  };

  const update = (mutate: (next: LayerScene, layer: SceneLayer) => string | void, label: string) => {
    if (!selected) return;
    if (selected.locked && label !== 'Toggle layer lock') {
      onToast('warning', `Layer “${selected.name}” is locked. Unlock it before editing.`);
      return;
    }
    const next = cloneScene(scene);
    const layer = next.layers.find((l) => l.id === selected.id)!;
    const nextSelected = mutate(next, layer) || layer.id;
    applyScene(next, label, nextSelected);
  };

  const toggleVisibility = (id: string) => {
    const next = cloneScene(scene);
    const layer = next.layers.find((l) => l.id === id)!;
    layer.visible = !layer.visible;
    touch(layer);
    applyScene(next, layer.visible ? 'Show layer' : 'Hide layer');
  };

  const toggleLock = (id: string) => {
    const next = cloneScene(scene);
    const layer = next.layers.find((l) => l.id === id)!;
    if (layer.kind === 'source') {
      onToast('info', 'The original composite layer stays locked: source pixels are immutable.');
      return;
    }
    layer.locked = !layer.locked;
    touch(layer);
    applyScene(next, 'Toggle layer lock');
  };

  const reorder = (direction: -1 | 1) => {
    if (!selected) return;
    if (selected.locked) {
      onToast('warning', 'Unlock the layer before reordering.');
      return;
    }
    const next = cloneScene(scene);
    const i = next.layers.findIndex((l) => l.id === selected.id);
    const j = i + direction;
    if (j < 0 || j >= next.layers.length) return;
    [next.layers[i], next.layers[j]] = [next.layers[j], next.layers[i]];
    touch(next.layers[j]);
    applyScene(next, direction > 0 ? 'Move layer up' : 'Move layer down', selected.id);
  };

  const duplicate = () => {
    if (!selected) return;
    const next = cloneScene(scene);
    const id = nextLayerId(next);
    const idx = next.layers.findIndex((l) => l.id === selected.id);
    const copy: SceneLayer = {
      ...next.layers[idx],
      id,
      name: `${next.layers[idx].name} copy`.slice(0, 80),
      kind: 'cutout',
      nodeType: next.layers[idx].nodeType === 'source' ? 'image-layer' : next.layers[idx].nodeType,
      locked: false,
      mask: next.layers[idx].mask ? new Uint8Array(next.layers[idx].mask!) : null,
      transform: { ...next.layers[idx].transform },
      editRevision: 0,
    };
    next.layers.splice(idx + 1, 0, copy);
    applyScene(next, `Duplicate layer by reference: ${copy.name}`, id);
  };

  const remove = () => {
    if (!selected) return;
    if (selected.kind === 'source') {
      onToast('warning', 'The original composite layer cannot be deleted.');
      return;
    }
    const next = cloneScene(scene);
    next.layers = next.layers.filter((l) => l.id !== selected.id);
    applyScene(next, `Delete layer: ${selected.name}`, 'source');
  };

  const group = () => {
    if (!selected) return;
    if (selected.locked) {
      onToast('warning', 'Unlock the layer before grouping.');
      return;
    }
    const next = cloneScene(scene);
    let n = 1;
    while ((next.groups ?? []).some((g) => g.id === `group-${n}`)) n++;
    const id = `group-${n}`;
    next.groups = [...(next.groups ?? []), { id, name: `Group ${n}`, visible: true, locked: false }];
    const layer = next.layers.find((l) => l.id === selected.id)!;
    layer.groupId = id;
    touch(layer);
    applyScene(next, 'Group layer', selected.id);
  };

  const ungroup = () => {
    if (!selected?.groupId) return;
    const next = cloneScene(scene);
    const layer = next.layers.find((l) => l.id === selected.id)!;
    layer.groupId = null;
    touch(layer);
    next.groups = (next.groups ?? []).filter((g) => g.id !== selected.groupId || next.layers.some((l) => l.groupId === g.id));
    applyScene(next, 'Ungroup layer', selected.id);
  };

  const toggleGroup = (id: string) => {
    const next = cloneScene(scene);
    const g = (next.groups ?? []).find((x) => x.id === id);
    if (!g) return;
    g.visible = !g.visible;
    applyScene(next, g.visible ? 'Show group' : 'Hide group');
  };

  const topDown = [...scene.layers].reverse();

  return (
    <aside className="right-panel" data-testid="layers-panel">
      <PanelHeader
        title="Layers"
        right={
          <Badge tone="blue">
            {scene.layers.length} layer{scene.layers.length === 1 ? '' : 's'}
          </Badge>
        }
      />
      <SectionTitle>Layer tree (top → bottom)</SectionTitle>
      <div className="layer-tree" data-testid="layer-tree">
        {(scene.groups ?? []).map((g) => (
          <div key={g.id} className="layer-group-row" data-testid={`group-row-${g.id}`}>
            <span className="layer-group-name">▸ {g.name}</span>
            <button
              type="button"
              className="btn btn-ghost btn-xs"
              data-testid={`group-vis-${g.id}`}
              onClick={() => toggleGroup(g.id)}
              title={g.visible ? 'Hide group' : 'Show group'}
            >
              {g.visible ? 'Hide group' : 'Show group'}
            </button>
          </div>
        ))}
        {topDown.map((layer) => {
          const active = layer.id === state.selectedLayerId;
          return (
            <div
              key={layer.id}
              className={`layer-row${active ? ' is-selected' : ''}${layer.visible ? '' : ' is-hidden'}`}
              data-testid={`layer-row-${layer.id}`}
            >
              <button
                type="button"
                className="layer-select-btn"
                data-testid={`layer-select-${layer.id}`}
                onClick={() => dispatch({ type: 'SELECT_LAYER', id: layer.id })}
                title="Select layer"
              >
                <span className={`layer-kind-dot ${layer.kind === 'source' ? 'source' : 'cutout'}`} aria-hidden="true" />
                <span className="layer-row-name">{layer.name}</span>
                {layer.groupId ? <span className="mini-badge blue">{layer.groupId}</span> : null}
              </button>
              <div className="layer-row-actions">
                <button
                  type="button"
                  className={`icon-btn${layer.visible ? ' is-active' : ''}`}
                  data-testid={`layer-vis-${layer.id}`}
                  aria-label={layer.visible ? `Hide ${layer.name}` : `Show ${layer.name}`}
                  title={layer.visible ? 'Hide layer' : 'Show layer'}
                  onClick={() => toggleVisibility(layer.id)}
                >
                  {layer.visible ? '◉' : '○'}
                </button>
                <button
                  type="button"
                  className={`icon-btn${layer.locked ? ' is-active' : ''}`}
                  data-testid={`layer-lock-${layer.id}`}
                  aria-label={layer.locked ? `Unlock ${layer.name}` : `Lock ${layer.name}`}
                  title={
                    layer.kind === 'source'
                      ? 'Original composite layer is locked (immutable source)'
                      : layer.locked
                        ? 'Unlock layer'
                        : 'Lock layer'
                  }
                  onClick={() => toggleLock(layer.id)}
                >
                  {layer.locked ? '🔒' : '🔓'}
                </button>
              </div>
            </div>
          );
        })}
      </div>
      <div className="btn-grid">
        <button type="button" className="btn btn-secondary btn-sm" data-testid="layer-up" onClick={() => reorder(1)}>
          Move up
        </button>
        <button type="button" className="btn btn-secondary btn-sm" data-testid="layer-down" onClick={() => reorder(-1)}>
          Move down
        </button>
        <button type="button" className="btn btn-secondary btn-sm" data-testid="layer-duplicate" onClick={duplicate}>
          Duplicate (ref)
        </button>
        <button type="button" className="btn btn-danger btn-sm" data-testid="layer-delete" onClick={remove}>
          Delete
        </button>
        <button type="button" className="btn btn-secondary btn-sm" data-testid="layer-group" onClick={group}>
          Group
        </button>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          data-testid="layer-ungroup"
          onClick={ungroup}
          disabled={!selected?.groupId}
        >
          Ungroup
        </button>
      </div>

      {selected && (
        <>
          <SectionTitle right={<Badge tone={selected.kind === 'source' ? 'blue' : 'amber'}>{selected.provenance}</Badge>}>
            Selected layer
          </SectionTitle>
          <div className="layer-meta">
            <span>
              ID <code>{selected.id}</code>
            </span>
            <span>
              Type <code>{selected.nodeType ?? (selected.kind === 'source' ? 'source' : 'image-layer')}</code>
            </span>
            <span>
              Source <code>{selected.sourceAssetId}</code> (by ref)
            </span>
            <span>
              Edit rev <code>{selected.editRevision ?? 0}</code>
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
                    update((_n, l) => {
                      l.name = sanitizeSceneText(draftName, l.name);
                      touch(l);
                    }, 'Rename layer');
                  }
                }}
              />
            </label>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              data-testid="layer-rename-apply"
              disabled={selected.kind === 'source'}
              onClick={() =>
                update((_n, l) => {
                  l.name = sanitizeSceneText(draftName, l.name);
                  touch(l);
                }, 'Rename layer')
              }
            >
              Rename
            </button>
          </div>
          {selected.kind === 'source' && (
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
                disabled={selected.locked}
                value={selected.transform.x}
                onChange={(e) =>
                  update((_n, l) => {
                    l.transform.x = Math.max(-8192, Math.min(8192, Number(e.target.value) || 0));
                    touch(l);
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
                disabled={selected.locked}
                value={selected.transform.y}
                onChange={(e) =>
                  update((_n, l) => {
                    l.transform.y = Math.max(-8192, Math.min(8192, Number(e.target.value) || 0));
                    touch(l);
                  }, 'Transform layer Y')
                }
              />
            </label>
          </div>
          <SliderRow
            label="Rotation"
            value={selected.transform.rotation}
            min={-180}
            max={180}
            step={1}
            disabled={selected.locked}
            onChange={(rotation) =>
              update((_n, l) => {
                l.transform.rotation = rotation;
                touch(l);
              }, 'Rotate layer')
            }
            format={(v) => `${v.toFixed(0)}°`}
            testId="layer-rotation"
          />
          <SliderRow
            label="Scale"
            value={selected.transform.scale}
            min={0.1}
            max={4}
            step={0.01}
            disabled={selected.locked}
            onChange={(scale) =>
              update((_n, l) => {
                l.transform.scale = scale;
                touch(l);
              }, 'Scale layer')
            }
            format={(v) => `${v.toFixed(2)}×`}
            testId="layer-scale"
          />
          <SliderRow
            label="Depth offset"
            value={selected.transform.depthOffset}
            min={-1}
            max={1}
            step={0.01}
            disabled={selected.locked}
            onChange={(depthOffset) =>
              update((_n, l) => {
                l.transform.depthOffset = depthOffset;
                touch(l);
              }, 'Layer depth offset')
            }
            format={(v) => `${v >= 0 ? '+' : ''}${Math.round(v * 255)} / 255`}
            testId="layer-depth-offset"
          />
          <div className="btn-grid">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              data-testid="layer-transform-reset"
              disabled={selected.locked}
              onClick={() =>
                update((_n, l) => {
                  l.transform = { ...IDENTITY_TRANSFORM };
                  touch(l);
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
                update((_n, l) => {
                  l.opacity = l.opacity === 1 ? 0.5 : 1;
                  touch(l);
                }, 'Toggle layer opacity')
              }
            >
              Opacity {Math.round(selected.opacity * 100)}%
            </button>
          </div>
        </>
      )}
      <div className="hint-box">
        Layers reference the immutable source asset by ID/hash; no pixel copies are persisted per layer. Moving a cutout reveals
        transparency (amber gap overlay) — hidden regions are never fabricated. Transforms and depth offsets feed the deterministic 2.5D
        renderer and OpenRaster export.
      </div>
    </aside>
  );
}
