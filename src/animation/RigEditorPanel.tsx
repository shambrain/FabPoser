import { useEffect, useMemo, useState } from 'react';
import type { AnimationScene, ObjectNode, Rig } from './sceneGraph';
import { validateRig } from './rigTemplates';
import type { EvaluatedRig } from './evaluator';
import {
  createBone,
  moveBoneJoint,
  normalizeAllRigWeights,
  rebuildRigMesh,
  regenerateProximityWeights,
  removeBone,
  reparentBone,
  resetRigPose,
  setBonePose,
  setBoneRotationLimit,
  setIkChainEnabled,
  setIkTarget,
  setRigMode,
  setVertexWeight,
} from './rigEditing';
import type { RigEditMode } from './AnimationStage';

export interface RigApplyMeta {
  recordBone?: { rigId: string; boneId: string; properties: Array<'rotationDeg' | 'x' | 'y'> };
}

export type RigApplyResult = { ok: true } | { ok: false; error: string };

export interface RigApply {
  (label: string, updater: (scene: AnimationScene) => AnimationScene, meta?: RigApplyMeta): RigApplyResult;
}

interface RigEditorPanelProps {
  scene: AnimationScene;
  node: ObjectNode;
  rig: Rig;
  evaluatedRig?: EvaluatedRig;
  selectedBoneId: string | null;
  onSelectBone: (boneId: string) => void;
  selectedIkChainId: string | null;
  onSelectIkChain: (chainId: string) => void;
  showInfluence: boolean;
  onToggleInfluence: (value: boolean) => void;
  rigEditMode: RigEditMode;
  onRigEditModeChange: (mode: RigEditMode) => void;
  onApply: RigApply;
  onRemoveRig: () => void;
}

function boneDepth(rig: Rig, boneId: string): number {
  const byId = new Map(rig.bones.map((b) => [b.id, b]));
  const seen = new Set<string>([boneId]);
  let depth = 0;
  let cursor = byId.get(boneId)?.parentId ?? null;
  while (cursor && !seen.has(cursor)) {
    seen.add(cursor);
    depth++;
    cursor = byId.get(cursor)?.parentId ?? null;
  }
  return depth;
}

function orderedBones(rig: Rig): Array<{ bone: Rig['bones'][number]; depth: number }> {
  return rig.bones
    .map((bone, index) => ({ bone, index, depth: boneDepth(rig, bone.id) }))
    .sort((a, b) => a.depth - b.depth || a.index - b.index)
    .map(({ bone, depth }) => ({ bone, depth }));
}

function descendantsOf(rig: Rig, boneId: string): Set<string> {
  const out = new Set<string>();
  let changed = true;
  while (changed) {
    changed = false;
    for (const bone of rig.bones) {
      if (!bone.parentId || out.has(bone.id) || bone.id === boneId) continue;
      if (bone.parentId === boneId || out.has(bone.parentId)) {
        out.add(bone.id);
        changed = true;
      }
    }
  }
  return out;
}

export function RigEditorPanel(props: RigEditorPanelProps) {
  const {
    scene,
    node,
    rig,
    evaluatedRig,
    selectedBoneId,
    onSelectBone,
    selectedIkChainId,
    onSelectIkChain,
    showInfluence,
    onToggleInfluence,
    rigEditMode,
    onRigEditModeChange,
    onApply,
    onRemoveRig,
  } = props;
  const validation = useMemo(() => validateRig(rig, scene), [rig, scene]);
  const ordered = useMemo(() => orderedBones(rig), [rig]);
  const activeBone = rig.bones.find((b) => b.id === selectedBoneId) ?? rig.bones[0] ?? null;
  const activeBoneId = activeBone?.id ?? '';
  const activeChain = rig.ikChains.find((c) => c.id === selectedIkChainId) ?? rig.ikChains[0] ?? null;
  const activeChainId = activeChain?.id ?? '';
  const ikConstraint = activeChain
    ? (rig.constraints.find(
        (c) => c.type === 'ik-chain' && c.boneId === activeChain.boneIds[0] && c.targetSocketId === activeChain.targetSocketId,
      ) ?? null)
    : null;
  const rotationLimit = activeBone
    ? (rig.constraints.find((c) => c.type === 'rotation-limit' && c.boneId === activeBone.id) ?? null)
    : null;

  const [limitMin, setLimitMin] = useState('');
  const [limitMax, setLimitMax] = useState('');
  const [limitMessage, setLimitMessage] = useState('');
  const [meshRes, setMeshRes] = useState(8);
  const [newBoneParent, setNewBoneParent] = useState('');
  const [reparentTo, setReparentTo] = useState('');
  const [selectedVertexId, setSelectedVertexId] = useState('');
  const [weightForBone, setWeightForBone] = useState('');
  const [weightValue, setWeightValue] = useState('0.5');
  const [weightMessage, setWeightMessage] = useState('');
  const [ikTargetText, setIkTargetText] = useState({ x: '', y: '' });
  const [ikTargetMessage, setIkTargetMessage] = useState('');

  useEffect(() => {
    setLimitMin(rotationLimit?.minDeg === undefined ? '' : String(rotationLimit.minDeg));
    setLimitMax(rotationLimit?.maxDeg === undefined ? '' : String(rotationLimit.maxDeg));
  }, [rotationLimit?.id, rotationLimit?.minDeg, rotationLimit?.maxDeg]);

  useEffect(() => {
    setLimitMessage('');
  }, [activeBoneId, rig.id]);

  useEffect(() => {
    setReparentTo(activeBone?.parentId ?? '');
    setNewBoneParent(activeBoneId);
  }, [activeBoneId, activeBone?.parentId, rig.id]);

  useEffect(() => {
    const vertices = rig.mesh?.vertices ?? [];
    if (!vertices.some((v) => v.id === selectedVertexId)) setSelectedVertexId(vertices[0]?.id ?? '');
    setWeightForBone((current) => (rig.bones.some((b) => b.id === current) ? current : activeBoneId));
  }, [rig.mesh?.vertices, selectedVertexId, rig.bones, activeBoneId, rig.id]);

  useEffect(() => {
    const socket = activeChain?.targetSocketId ? rig.sockets.find((s) => s.id === activeChain.targetSocketId) : null;
    setIkTargetText({
      x: ikConstraint?.targetX !== undefined ? String(ikConstraint.targetX) : socket ? String(socket.x) : '',
      y: ikConstraint?.targetY !== undefined ? String(ikConstraint.targetY) : socket ? String(socket.y) : '',
    });
  }, [activeChainId, activeChain?.targetSocketId, ikConstraint?.id, ikConstraint?.targetX, ikConstraint?.targetY, rig.sockets]);

  useEffect(() => {
    setIkTargetMessage('');
  }, [activeChainId, ikConstraint?.id, rig.id]);

  if (!activeBone) {
    return (
      <div data-testid="rig-status">
        <p className="anim-hint">Rig has no bones.</p>
        <button
          type="button"
          className="anim-btn anim-btn-sm anim-btn-danger"
          data-testid="remove-rig-btn"
          disabled={node.locked}
          onClick={onRemoveRig}
        >
          Remove rig
        </button>
      </div>
    );
  }

  const descendants = descendantsOf(rig, activeBoneId);
  const reparentOptions = rig.bones.filter((b) => b.id !== activeBoneId && !descendants.has(b.id));
  const selectedVertex = rig.mesh?.vertices.find((v) => v.id === selectedVertexId) ?? null;
  const selectedWeight = selectedVertex?.weights.find((w) => w.boneId === weightForBone)?.weight ?? 0;
  const ikResult = ikConstraint ? evaluatedRig?.ik[ikConstraint.id] : undefined;
  const meshDeformationMode = rig.mode === 'rigid-cutout' ? 'implicit rigid grid' : (rig.mesh?.deformationMode ?? 'implicit rigid grid');
  const totalMeshVertices = rig.mesh?.vertices.length ?? 81;

  const applyLimit = () => {
    const minDeg = Number(limitMin);
    const maxDeg = Number(limitMax);
    if (limitMin.trim() === '' || limitMax.trim() === '' || !Number.isFinite(minDeg) || !Number.isFinite(maxDeg)) {
      setLimitMessage('Enter finite min and max degrees.');
      return;
    }
    const result = onApply('Set joint limit', (s) => setBoneRotationLimit(s, rig.id, activeBoneId, { minDeg, maxDeg }));
    if (!result.ok) {
      setLimitMessage(`Limit rejected: ${result.error}`);
      return;
    }
    setLimitMessage(`Rotation limit applied (${minDeg}° .. ${maxDeg}° relative to bind).`);
  };

  const clearLimit = () => {
    const result = onApply('Clear joint limit', (s) => setBoneRotationLimit(s, rig.id, activeBoneId, null));
    if (!result.ok) {
      setLimitMessage(`Clear rejected: ${result.error}`);
      return;
    }
    setLimitMessage('Rotation limit cleared.');
  };

  const applyWeight = () => {
    if (!selectedVertexId || !weightForBone) return;
    if (weightValue.trim() === '') {
      setWeightMessage('Enter a weight between 0 and 1.');
      return;
    }
    const value = Number(weightValue);
    if (!Number.isFinite(value) || value < 0 || value > 1) {
      setWeightMessage('Weight must be 0..1 (0 removes the influence).');
      return;
    }
    const result = onApply('Edit vertex weight', (s) => setVertexWeight(s, rig.id, selectedVertexId, weightForBone, value));
    if (!result.ok) {
      setWeightMessage(`Weight rejected: ${result.error}`);
      return;
    }
    setWeightMessage(`Set ${weightForBone} weight ${value} on ${selectedVertexId}; weights normalized.`);
  };

  const applyIkTarget = () => {
    if (!activeChainId || !ikConstraint) return;
    if (ikTargetText.x.trim() === '' || ikTargetText.y.trim() === '') {
      setIkTargetMessage('Enter finite IK target X and Y.');
      return;
    }
    const x = Number(ikTargetText.x);
    const y = Number(ikTargetText.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      setIkTargetMessage('Enter finite IK target X and Y.');
      return;
    }
    const result = onApply('Move IK target', (s) => setIkTarget(s, rig.id, activeChainId, x, y));
    if (!result.ok) {
      setIkTargetMessage(`IK target rejected: ${result.error}`);
      return;
    }
    setIkTargetMessage(`IK target set to (${x}, ${y}).`);
  };

  return (
    <div data-testid="rig-status">
      <div className="anim-node-meta">
        <span className="anim-monospace">{rig.id}</span>
        <span className="anim-muted">
          {rig.templateId} · {rig.mode} · {rig.bones.length} bones
          {rig.mesh ? ` · ${rig.mesh.vertices.length} vertices` : ''}
        </span>
      </div>
      <p className={`anim-rig-result ${validation.ok ? 'is-ok' : 'is-error'}`}>
        {validation.ok ? 'Structural validation passed' : `Structural errors: ${validation.errors.join('; ')}`}
      </p>
      {validation.warnings.map((warning, i) => (
        <p key={i} className="anim-hint">
          {warning}
        </p>
      ))}
      <p className="anim-metrics" data-testid="rig-render-status">
        Rendered deformation: hierarchical bones + linear-blend skinning + constraints
        {rig.ikChains.length > 0 ? ' + two-bone IK (when enabled)' : ''}; mesh {meshDeformationMode}
        {rig.mesh ? '' : ` (${totalMeshVertices}-vertex implicit rigid grid)`}.
      </p>

      <div className="anim-row anim-row-wrap">
        <label className="anim-field anim-field-grow">
          <span>Bone ({ordered.length})</span>
          <select className="anim-select" data-testid="bone-select" value={activeBoneId} onChange={(e) => onSelectBone(e.target.value)}>
            {ordered.map(({ bone, depth }) => (
              <option key={bone.id} value={bone.id}>
                {'· '.repeat(depth)}
                {bone.name} ({bone.id.replace(/^bone:/, '')})
              </option>
            ))}
          </select>
        </label>
        <label className="anim-field">
          <span>Stage drag</span>
          <select
            className="anim-select"
            data-testid="rig-edit-mode-select"
            value={rigEditMode}
            onChange={(e) => onRigEditModeChange(e.target.value as RigEditMode)}
          >
            <option value="pose">Rotate bone pose</option>
            <option value="joint">Move joint pivot</option>
          </select>
        </label>
      </div>
      <div className="anim-row anim-row-wrap">
        <button
          type="button"
          className="anim-btn anim-btn-sm"
          data-testid="reset-rig-pose-btn"
          onClick={() => onApply('Reset rig pose', (s) => resetRigPose(s, rig.id, { includeIkTargets: true }))}
        >
          Reset pose to bind
        </button>
        <label className="anim-check">
          <input
            type="checkbox"
            data-testid="show-influence-checkbox"
            checked={showInfluence}
            onChange={(e) => onToggleInfluence(e.target.checked)}
          />
          Show influence
        </label>
        <button
          type="button"
          className="anim-btn anim-btn-sm anim-btn-danger"
          data-testid="remove-rig-btn"
          disabled={node.locked}
          onClick={onRemoveRig}
        >
          Remove rig
        </button>
      </div>
      <ul className="anim-hint" data-testid="bone-hierarchy">
        {ordered.map(({ bone, depth }) => (
          <li key={bone.id} style={{ marginLeft: depth * 10 }}>
            {bone.id === activeBoneId ? '▶ ' : '· '}
            {bone.name}
            {bone.parentId ? ` ← ${bone.parentId.replace(/^bone:/, '')}` : ' (root)'}
            {rig.constraints.some((c) => c.boneId === bone.id && c.type === 'rotation-limit')
              ? ` · limit ${rig.constraints.find((c) => c.boneId === bone.id && c.type === 'rotation-limit')?.minDeg}°..${rig.constraints.find((c) => c.boneId === bone.id && c.type === 'rotation-limit')?.maxDeg}°`
              : ''}
          </li>
        ))}
      </ul>

      <details className="anim-details" data-testid="bone-pose-details" open>
        <summary>Selected bone pose, joint and limits</summary>
        <div className="anim-grid-2">
          <label className="anim-field">
            <span>Pose rotation° {activeBone.rotationDeg.toFixed(1)}</span>
            <input
              type="number"
              step={1}
              value={Math.round(activeBone.rotationDeg * 100) / 100}
              data-testid="bone-rotation-input"
              onChange={(e) => {
                const value = Number(e.target.value);
                if (Number.isFinite(value)) {
                  onApply('Bone rotation', (s) => setBonePose(s, rig.id, activeBoneId, { rotationDeg: value }), {
                    recordBone: { rigId: rig.id, boneId: activeBoneId, properties: ['rotationDeg'] },
                  });
                }
              }}
            />
          </label>
          <label className="anim-field">
            <span>Pose rotation slider (world {evaluatedRig?.bones[activeBoneId]?.worldRotationDeg.toFixed(1) ?? '—'}°)</span>
            <input
              type="range"
              min={-180}
              max={180}
              step={1}
              value={Math.max(-180, Math.min(180, activeBone.rotationDeg))}
              onChange={(e) => {
                const value = Number(e.target.value);
                onApply('Bone rotation slider', (s) => setBonePose(s, rig.id, activeBoneId, { rotationDeg: value }), {
                  recordBone: { rigId: rig.id, boneId: activeBoneId, properties: ['rotationDeg'] },
                });
              }}
            />
          </label>
          <label className="anim-field">
            <span>Bone translation X</span>
            <input
              type="number"
              step={1}
              value={Math.round(activeBone.x * 100) / 100}
              data-testid="bone-x-input"
              onChange={(e) => {
                const value = Number(e.target.value);
                if (Number.isFinite(value)) {
                  onApply('Bone x', (s) => setBonePose(s, rig.id, activeBoneId, { x: value }), {
                    recordBone: { rigId: rig.id, boneId: activeBoneId, properties: ['x'] },
                  });
                }
              }}
            />
          </label>
          <label className="anim-field">
            <span>Bone translation Y</span>
            <input
              type="number"
              step={1}
              value={Math.round(activeBone.y * 100) / 100}
              data-testid="bone-y-input"
              onChange={(e) => {
                const value = Number(e.target.value);
                if (Number.isFinite(value)) {
                  onApply('Bone y', (s) => setBonePose(s, rig.id, activeBoneId, { y: value }), {
                    recordBone: { rigId: rig.id, boneId: activeBoneId, properties: ['y'] },
                  });
                }
              }}
            />
          </label>
          <label className="anim-field">
            <span>Joint / pivot X</span>
            <input
              type="number"
              step={1}
              value={Math.round(activeBone.bindX * 100) / 100}
              data-testid="bone-joint-x-input"
              onChange={(e) => {
                const value = Number(e.target.value);
                if (Number.isFinite(value)) {
                  onApply('Move joint X', (s) => moveBoneJoint(s, rig.id, activeBoneId, value, activeBone.bindY));
                }
              }}
            />
          </label>
          <label className="anim-field">
            <span>Joint / pivot Y</span>
            <input
              type="number"
              step={1}
              value={Math.round(activeBone.bindY * 100) / 100}
              data-testid="bone-joint-y-input"
              onChange={(e) => {
                const value = Number(e.target.value);
                if (Number.isFinite(value)) {
                  onApply('Move joint Y', (s) => moveBoneJoint(s, rig.id, activeBoneId, activeBone.bindX, value));
                }
              }}
            />
          </label>
        </div>
        <div className="anim-grid-2">
          <label className="anim-field">
            <span>Reparent to</span>
            <select
              className="anim-select"
              data-testid="bone-reparent-select"
              value={reparentTo}
              onChange={(e) => {
                const parent = e.target.value || null;
                setReparentTo(e.target.value);
                if (parent !== (activeBone.parentId ?? null)) {
                  onApply('Reparent bone', (s) => reparentBone(s, rig.id, activeBoneId, parent));
                }
              }}
            >
              <option value="">(root)</option>
              {reparentOptions.map((bone) => (
                <option key={bone.id} value={bone.id}>
                  {bone.name}
                </option>
              ))}
            </select>
          </label>
          <label className="anim-field">
            <span>New bone parent</span>
            <select
              className="anim-select"
              data-testid="new-bone-parent-select"
              value={newBoneParent}
              onChange={(e) => setNewBoneParent(e.target.value)}
            >
              <option value="">(root)</option>
              {rig.bones.map((bone) => (
                <option key={bone.id} value={bone.id}>
                  {bone.name}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="anim-row anim-row-wrap">
          <button
            type="button"
            className="anim-btn anim-btn-sm"
            data-testid="add-bone-btn"
            onClick={() => {
              const parentId = newBoneParent || null;
              onApply('Add bone', (s) => createBone(s, rig.id, { parentId }));
            }}
          >
            Add bone
          </button>
          <button
            type="button"
            className="anim-btn anim-btn-sm anim-btn-danger"
            data-testid="remove-bone-btn"
            disabled={rig.bones.length <= 1 || rig.bones.some((b) => b.parentId === activeBoneId)}
            onClick={() => onApply('Remove bone', (s) => removeBone(s, rig.id, activeBoneId))}
          >
            Remove selected bone
          </button>
        </div>
        <p className="anim-hint">
          Rotation limits and translation limits clamp pose deltas relative to bind during evaluation/IK; drag joints on the stage in "Move
          joint pivot" mode to edit bind pivots (descendants and attached sockets follow).
        </p>
        <div className="anim-grid-2">
          <label className="anim-field">
            <span>Joint rotation limit min°</span>
            <input
              type="number"
              step={1}
              placeholder="-180"
              value={limitMin}
              data-testid="bone-limit-min-input"
              onChange={(e) => setLimitMin(e.target.value)}
            />
          </label>
          <label className="anim-field">
            <span>Joint rotation limit max°</span>
            <input
              type="number"
              step={1}
              placeholder="180"
              value={limitMax}
              data-testid="bone-limit-max-input"
              onChange={(e) => setLimitMax(e.target.value)}
            />
          </label>
        </div>
        <div className="anim-row anim-row-wrap">
          <button type="button" className="anim-btn anim-btn-sm" data-testid="bone-limit-apply-btn" onClick={applyLimit}>
            Apply limit
          </button>
          <button type="button" className="anim-btn anim-btn-sm" data-testid="bone-limit-clear-btn" onClick={clearLimit}>
            Clear limit
          </button>
          {limitMessage && (
            <span className="anim-hint" data-testid="bone-limit-message">
              {limitMessage}
            </span>
          )}
        </div>
      </details>

      <details className="anim-details" data-testid="rig-mesh-details" open>
        <summary>Mesh mode, weights and influence</summary>
        <div className="anim-grid-2">
          <label className="anim-field">
            <span>Deformation mode</span>
            <select
              className="anim-select"
              data-testid="rig-existing-mode-select"
              value={rig.mode}
              onChange={(e) => {
                const nextMode = e.target.value as Rig['mode'];
                onApply('Switch rig mode', (s) => setRigMode(s, rig.id, nextMode, { meshResolution: meshRes }));
              }}
            >
              <option value="rigid-cutout">Rigid cutout (implicit rigid grid)</option>
              <option value="hybrid">Hybrid mesh (stored)</option>
              <option value="weighted-mesh">Weighted mesh (stored)</option>
            </select>
          </label>
          <label className="anim-field">
            <span>Mesh grid resolution 2..16</span>
            <input
              type="number"
              min={2}
              max={16}
              value={meshRes}
              data-testid="rig-rebuild-mesh-res-input"
              onChange={(e) => setMeshRes(Math.max(2, Math.min(16, Math.round(Number(e.target.value) || 8))))}
            />
          </label>
        </div>
        <div className="anim-row anim-row-wrap">
          <button
            type="button"
            className="anim-btn anim-btn-sm"
            data-testid="rebuild-mesh-btn"
            disabled={rig.mode === 'rigid-cutout'}
            onClick={() => onApply('Rebuild mesh', (s) => rebuildRigMesh(s, rig.id, meshRes))}
          >
            Rebuild mesh grid
          </button>
          <button
            type="button"
            className="anim-btn anim-btn-sm"
            data-testid="regenerate-weights-btn"
            disabled={!rig.mesh}
            onClick={() => onApply('Regenerate proximity weights', (s) => regenerateProximityWeights(s, rig.id, 2))}
          >
            Proximity weights
          </button>
          <button
            type="button"
            className="anim-btn anim-btn-sm"
            data-testid="normalize-weights-btn"
            disabled={!rig.mesh}
            onClick={() => onApply('Normalize weights', (s) => normalizeAllRigWeights(s, rig.id))}
          >
            Normalize weights
          </button>
        </div>
        {rig.mesh ? (
          <>
            {rig.mode === 'rigid-cutout' && (
              <p className="anim-hint">
                Rigid cutout renders the implicit rigid grid; the stored mesh and manual weights are preserved for switching back.
              </p>
            )}
            <div className="anim-grid-2">
              <label className="anim-field">
                <span>Vertex</span>
                <select
                  className="anim-select"
                  data-testid="vertex-select"
                  value={selectedVertexId}
                  onChange={(e) => setSelectedVertexId(e.target.value)}
                >
                  {rig.mesh.vertices.map((vertex) => (
                    <option key={vertex.id} value={vertex.id}>
                      {vertex.id} @ ({vertex.x.toFixed(0)}, {vertex.y.toFixed(0)})
                    </option>
                  ))}
                </select>
              </label>
              <label className="anim-field">
                <span>Bone influence</span>
                <select
                  className="anim-select"
                  data-testid="vertex-bone-select"
                  value={weightForBone}
                  onChange={(e) => {
                    setWeightForBone(e.target.value);
                    const match = selectedVertex?.weights.find((w) => w.boneId === e.target.value);
                    setWeightValue(String(match?.weight ?? 0));
                  }}
                >
                  {rig.bones.map((bone) => (
                    <option key={bone.id} value={bone.id}>
                      {bone.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="anim-row anim-row-wrap">
              <label className="anim-field">
                <span>Current weight {selectedWeight.toFixed(3)}</span>
                <input
                  type="number"
                  min={0}
                  max={1}
                  step={0.05}
                  value={weightValue}
                  data-testid="vertex-weight-input"
                  onChange={(e) => setWeightValue(e.target.value)}
                />
              </label>
              <button type="button" className="anim-btn anim-btn-sm" data-testid="apply-weight-btn" onClick={applyWeight}>
                Set weight
              </button>
            </div>
            {weightMessage && (
              <p className="anim-hint" data-testid="weight-message">
                {weightMessage}
              </p>
            )}
            <p className="anim-metrics" data-testid="vertex-weights-summary">
              {selectedVertex
                ? `${selectedVertex.id}: ${selectedVertex.weights.map((w) => `${w.boneId.replace(/^bone:/, '')}=${w.weight.toFixed(3)}`).join(', ')}`
                : 'No vertex selected'}
            </p>
            <p className="anim-hint">
              Proximity weights are a deterministic starting point, not artistically guaranteed: inspect the green influence overlay and
              edit per-vertex weights above. Original bind vertices/mesh stay preserved; weight changes are undoable.
            </p>
          </>
        ) : (
          <p className="anim-hint">
            Rigid cutout uses a deterministic 9×9 implicit rigid grid (each vertex follows its nearest bone segment). Switch to Hybrid or
            Weighted mesh to create a stored, editable weighted mesh.
          </p>
        )}
      </details>

      {rig.ikChains.length > 0 && (
        <details className="anim-details" data-testid="rig-ik-details" open>
          <summary>Two-bone IK and constraints</summary>
          <div className="anim-row anim-row-wrap">
            <label className="anim-field anim-field-grow">
              <span>IK chain</span>
              <select
                className="anim-select"
                data-testid="ik-chain-select"
                value={activeChainId}
                onChange={(e) => onSelectIkChain(e.target.value)}
              >
                {rig.ikChains.map((chain) => (
                  <option key={chain.id} value={chain.id}>
                    {chain.name} ({chain.boneIds.map((b) => b.replace(/^bone:/, '')).join(' → ')} → {chain.targetSocketId ?? 'none'})
                  </option>
                ))}
              </select>
            </label>
            <label className="anim-check">
              <input
                type="checkbox"
                data-testid="ik-enable-checkbox"
                checked={Boolean(ikConstraint)}
                disabled={!activeChain || activeChain.boneIds.length !== 2}
                onChange={(e) => {
                  if (!activeChainId) return;
                  const enabled = e.target.checked;
                  onApply(enabled ? 'Enable two-bone IK' : 'Disable two-bone IK', (s) =>
                    setIkChainEnabled(s, rig.id, activeChainId, enabled),
                  );
                }}
              />
              Enable IK
            </label>
          </div>
          {activeChain && activeChain.boneIds.length !== 2 && (
            <p className="anim-hint">Only two-bone IK chains are solved in v0.11; this chain is data-only.</p>
          )}
          {ikConstraint ? (
            <>
              <div className="anim-grid-2">
                <label className="anim-field">
                  <span>IK target X</span>
                  <input
                    type="number"
                    step={1}
                    value={ikTargetText.x}
                    data-testid="ik-target-x-input"
                    onChange={(e) => setIkTargetText((prev) => ({ ...prev, x: e.target.value }))}
                    onBlur={applyIkTarget}
                  />
                </label>
                <label className="anim-field">
                  <span>IK target Y</span>
                  <input
                    type="number"
                    step={1}
                    value={ikTargetText.y}
                    data-testid="ik-target-y-input"
                    onChange={(e) => setIkTargetText((prev) => ({ ...prev, y: e.target.value }))}
                    onBlur={applyIkTarget}
                  />
                </label>
              </div>
              <p className="anim-metrics" data-testid="ik-status">
                {ikResult
                  ? ikResult.reason
                    ? `Unsupported IK: ${ikResult.reason}`
                    : ikResult.reachable
                      ? `Reachable · error ${ikResult.errorPx.toFixed(2)} px`
                      : `Unreachable/limited · error ${ikResult.errorPx.toFixed(1)} px (clamped to reach/limits)`
                  : 'Target saved; solver runs on evaluation.'}
              </p>
              {ikTargetMessage && (
                <p className="anim-hint" data-testid="ik-target-message">
                  {ikTargetMessage}
                </p>
              )}
              <p className="anim-hint">
                Drag the green IK target handle on the stage or edit X/Y; two-bone IK respects rotation limits and reports reachability. Pin
                constraints remain data-only in v0.11.
              </p>
            </>
          ) : (
            <p className="anim-hint">Enable IK to add a two-bone solver constraint with an editable target handle on the stage.</p>
          )}
        </details>
      )}
      <p className="anim-hint anim-limit-note" data-testid="rig-render-limit-note">
        v0.11 capability: rotating/dragging bones deforms the artwork with hierarchical transforms and linear-blend skinning; parent motion
        propagates to children without redundant child keys. Rotation/translation limits and two-bone IK are active in evaluation. Other
        constraint types (multi-bone IK, pin) remain data-only. Camera playback uses the existing OrbitSettings schema as a flat-scene 2D
        affine preview (pan/target/zoom/roll/FOV/yaw/pitch foreshortening), not the depth-orbit renderer.
      </p>
      <p className="anim-hint">Structural validation is not visual proof: inspect deformed frames and playback before accepting a rig.</p>
    </div>
  );
}
