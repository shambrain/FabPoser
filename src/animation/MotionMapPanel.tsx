import { useEffect, useState } from 'react';
import type { AnimationScene, MotionHandle, MotionProfile, ObjectNode, Rig } from './sceneGraph';
import type { ResolvedMotionHandle } from './motionMap';
import type { EvaluatedState } from './evaluator';

interface MotionMapPanelProps {
  scene: AnimationScene;
  node: ObjectNode | null;
  rig: Rig | null;
  profile: MotionProfile | null;
  evaluated: EvaluatedState | null;
  resolvedHandles: ResolvedMotionHandle[];
  selectedHandleId: string | null;
  canQuickRig: boolean;
  quickRigTemplateName: string | null;
  onSelectHandle: (handleId: string) => void;
  onQuickRig: () => void;
  onCreateProfile: () => void;
  onMoveHandleTarget: (rigId: string, handleId: string, x: number, y: number) => void;
  onToggleBend: (rigId: string, handleId: string) => void;
  onToggleStayInPlace: (rigId: string, handleId: string, enabled: boolean) => void;
  onResetHandle: (rigId: string, handleId: string) => void;
  onOpenAdvanced: () => void;
}

function testIdForHandle(handleId: string): string {
  return `motion-handle-${handleId.replace(/^mhandle:/, '').replace(/\./g, '-')}`;
}

function coordinateText(value: number): string {
  return (Math.round(value * 10) / 10).toFixed(1);
}

function statusForHandle(resolved: ResolvedMotionHandle): string {
  const { handle } = resolved;
  if (handle.stayInPlace) return 'Planted';
  if (handle.solver === 'two-bone-ik') {
    if (resolved.ikReachable === true) return 'Reachable';
    if (resolved.ikReachable === false) return 'Unreachable';
    return 'Ready';
  }
  if (handle.solver === 'bone-rotation') return 'Rotate';
  return 'Move';
}

function contextualDescription(handle: MotionHandle): string {
  if (handle.role === 'body') return 'Drag the Body control to move the character. Bone hierarchy stays hidden.';
  if (handle.role === 'head') return 'Drag the Head control around its joint to rotate the head.';
  if (handle.role === 'hand') return 'Drag the hand directly; the existing two-bone IK solver bends the arm automatically.';
  if (handle.role === 'foot') return 'Drag the foot directly; the existing two-bone IK solver bends the leg automatically.';
  return 'Drag this control on the artwork.';
}

export function MotionMapPanel(props: MotionMapPanelProps) {
  const {
    scene,
    node,
    rig,
    profile,
    evaluated,
    resolvedHandles,
    selectedHandleId,
    canQuickRig,
    quickRigTemplateName,
    onSelectHandle,
    onQuickRig,
    onCreateProfile,
    onMoveHandleTarget,
    onToggleBend,
    onToggleStayInPlace,
    onResetHandle,
    onOpenAdvanced,
  } = props;
  const resolvedSelected = resolvedHandles.find((item) => item.handle.id === selectedHandleId) ?? resolvedHandles[0] ?? null;
  const [targetX, setTargetX] = useState('');
  const [targetY, setTargetY] = useState('');
  const [inputMessage, setInputMessage] = useState('');

  useEffect(() => {
    if (!resolvedSelected) {
      setTargetX('');
      setTargetY('');
      return;
    }
    setTargetX(String(Math.round(resolvedSelected.positionLocal.x * 100) / 100));
    setTargetY(String(Math.round(resolvedSelected.positionLocal.y * 100) / 100));
  }, [resolvedSelected?.handle.id, resolvedSelected?.positionLocal.x, resolvedSelected?.positionLocal.y]);

  useEffect(() => {
    setInputMessage('');
  }, [resolvedSelected?.handle.id]);

  const applyTarget = () => {
    if (!rig || !resolvedSelected) return;
    if (targetX.trim() === '' || targetY.trim() === '') {
      setInputMessage('Enter finite target X and Y.');
      return;
    }
    const x = Number(targetX);
    const y = Number(targetY);
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      setInputMessage('Enter finite target X and Y.');
      return;
    }
    onMoveHandleTarget(rig.id, resolvedSelected.handle.id, x, y);
    setInputMessage(`Target applied (${coordinateText(x)}, ${coordinateText(y)}).`);
  };

  if (!node) {
    return (
      <div data-testid="motion-map-panel">
        <p className="anim-hint">Select an object to show its artist controls.</p>
      </div>
    );
  }
  if (node.role === 'reference') {
    return (
      <div data-testid="motion-map-panel">
        <p className="anim-hint">Immutable source reference has no rig or Motion Map. Select an extracted object.</p>
      </div>
    );
  }
  if (!rig) {
    return (
      <div data-testid="motion-map-panel">
        <p className="anim-hint">
          Set up simple controls directly on the artwork. Compatible rig data is generated underneath and remains available in Advanced
          controls.
        </p>
        {canQuickRig ? (
          <>
            <button type="button" className="anim-btn anim-btn-primary anim-btn-sm" data-testid="motion-quick-rig-btn" onClick={onQuickRig}>
              Set up Motion Map ({quickRigTemplateName ?? 'auto'})
            </button>
            <p className="anim-hint">
              No bone hierarchy is shown in Artist mode. You can correct joints, weights and IK later in Advanced.
            </p>
          </>
        ) : (
          <p className="anim-hint">
            This object category has no compatible rig template. Choose a compatible category (character, creature, vehicle, prop or weapon
            component) or edit it in Advanced controls.
          </p>
        )}
      </div>
    );
  }
  if (!profile) {
    return (
      <div data-testid="motion-map-panel">
        <p className="anim-hint">
          This rig has no Motion Map yet. Generate semantic handles from its existing bones and IK chains without changing them.
        </p>
        <button
          type="button"
          className="anim-btn anim-btn-primary anim-btn-sm"
          data-testid="create-motion-map-btn"
          onClick={onCreateProfile}
        >
          Generate Motion Map handles
        </button>
      </div>
    );
  }

  const handle = resolvedSelected?.handle ?? null;
  const isIk = handle?.solver === 'two-bone-ik';
  const ikStatus = resolvedSelected
    ? resolvedSelected.ikReason
      ? `Unsupported IK: ${resolvedSelected.ikReason}`
      : resolvedSelected.ikReachable === true
        ? `Reachable · error ${(resolvedSelected.ikErrorPx ?? 0).toFixed(2)} px`
        : resolvedSelected.ikReachable === false
          ? `Unreachable/limited · error ${(resolvedSelected.ikErrorPx ?? 0).toFixed(1)} px (clamped)`
          : 'Drag to enable the existing two-bone IK solver.'
    : '';

  return (
    <div data-testid="motion-map-panel" className="anim-motion-map">
      <p className="anim-metrics" data-testid="motion-map-status">
        {resolvedHandles.length} semantic control{resolvedHandles.length === 1 ? '' : 's'} · version {profile.version} · profile{' '}
        <span className="anim-monospace">{profile.id}</span>
      </p>
      <p className="anim-hint">
        Drag a highlighted control on the artwork. Arm and leg controls drive the existing two-bone IK solver; source pixels stay immutable.
      </p>
      <div className="anim-motion-handles" role="group" aria-label="Motion Map semantic handles">
        {resolvedHandles.map((item) => {
          const active = item.handle.id === resolvedSelected?.handle.id;
          return (
            <button
              key={item.handle.id}
              type="button"
              className={`anim-motion-handle anim-motion-role-${item.handle.role}${active ? ' is-selected' : ''}`}
              data-testid={testIdForHandle(item.handle.id)}
              data-handle-id={item.handle.id}
              data-scene-x={coordinateText(item.positionScene.x)}
              data-scene-y={coordinateText(item.positionScene.y)}
              data-bend-sign={item.handle.bendSign}
              data-stay-in-place={item.handle.stayInPlace ? 'true' : 'false'}
              aria-pressed={active}
              onClick={() => onSelectHandle(item.handle.id)}
            >
              <span className="anim-motion-dot" aria-hidden="true" />
              <span>{item.handle.name}</span>
              <span className="anim-muted">{statusForHandle(item)}</span>
            </button>
          );
        })}
      </div>
      {resolvedSelected && handle && (
        <div className="anim-motion-context" data-testid="motion-handle-context">
          <strong>{handle.name}</strong>
          <p className="anim-hint">{contextualDescription(handle)}</p>
          {isIk && (
            <>
              <p className="anim-metrics" data-testid="motion-handle-readout">
                {ikStatus}
              </p>
              <div className="anim-grid-2">
                <label className="anim-field">
                  <span>Target X (object-local)</span>
                  <input
                    type="number"
                    step={1}
                    value={targetX}
                    data-testid="motion-handle-target-x-input"
                    onChange={(event) => setTargetX(event.target.value)}
                  />
                </label>
                <label className="anim-field">
                  <span>Target Y (object-local)</span>
                  <input
                    type="number"
                    step={1}
                    value={targetY}
                    data-testid="motion-handle-target-y-input"
                    onChange={(event) => setTargetY(event.target.value)}
                  />
                </label>
              </div>
              <div className="anim-row anim-row-wrap">
                <button type="button" className="anim-btn anim-btn-sm" data-testid="motion-handle-target-apply-btn" onClick={applyTarget}>
                  Apply target
                </button>
                <button
                  type="button"
                  className="anim-btn anim-btn-sm"
                  data-testid="motion-bend-toggle-btn"
                  data-bend-sign={handle.bendSign}
                  onClick={() => rig && onToggleBend(rig.id, handle.id)}
                >
                  Bend: {handle.bendSign === 1 ? 'side A' : 'side B'} (switch)
                </button>
              </div>
              {inputMessage && (
                <p className="anim-hint" data-testid="motion-handle-input-message">
                  {inputMessage}
                </p>
              )}
              <label className="anim-check">
                <input
                  type="checkbox"
                  data-testid="motion-stay-in-place-toggle"
                  checked={handle.stayInPlace}
                  onChange={(event) => rig && onToggleStayInPlace(rig.id, handle.id, event.target.checked)}
                />
                Stay in Place (planted contact)
              </label>
              <p className="anim-hint">
                Planted contacts stay fixed in scene/source pixels when the character moves. The contact pin is stored in the Motion Profile
                and persists on save/reopen.
              </p>
              <div className="anim-row">
                <button
                  type="button"
                  className="anim-btn anim-btn-sm"
                  data-testid="motion-reset-handle-btn"
                  onClick={() => rig && onResetHandle(rig.id, handle.id)}
                >
                  Reset part to rest
                </button>
              </div>
            </>
          )}
          {!isIk && (
            <p className="anim-hint" data-testid="motion-handle-non-ik-note">
              {handle.solver === 'bone-rotation'
                ? 'Rotation is solved by the existing bone hierarchy; confirmed changes are undoable.'
                : 'Translation is applied through the existing object transform and undoable.'}
            </p>
          )}
        </div>
      )}
      <p className="anim-hint">
        Managed underneath: rig <span className="anim-monospace">{profile.rigId}</span>, {rig.bones.length} bones, {scene.clips.length} clip
        {scene.clips.length === 1 ? '' : 's'}. Bone hierarchy, joint limits, weights and raw curves stay hidden in Artist mode.
      </p>
      <div className="anim-row">
        <button type="button" className="anim-btn anim-btn-sm" data-testid="open-advanced-rig-editor-btn" onClick={onOpenAdvanced}>
          Open advanced rig editor
        </button>
      </div>
      {evaluated && (
        <p className="anim-hint" data-testid="motion-map-evaluated-note">
          Evaluated at {evaluated.clipTime.toFixed(2)}s. {node.name} remains the editable derived object; original artwork bytes are
          untouched.
        </p>
      )}
    </div>
  );
}
