import {
  useEffect,
  useMemo,
  useRef,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react';
import type { AnimationDerivedAsset } from './persistence';
import {
  invertMatrix,
  multiplyMatrices,
  transformPoint,
  type AnimationScene,
  type Matrix2D,
  type ObjectNode,
  type Rig,
  type Vec2,
} from './sceneGraph';
import type { EvaluatedState } from './evaluator';
import type { ResolvedMotionHandle } from './motionMap';
import type { SourceAsset } from '../state/project';
import {
  buildLayerImages,
  cameraMatrixForCanvas,
  drawAnimationSceneToCanvas,
  hitTestAnimationScene,
  indexAssets,
  sourceCanvasFor,
} from './renderScene';

export type RigEditMode = 'pose' | 'joint';
export type AnimationStageMode = 'artist' | 'advanced';

interface AnimationStageProps {
  scene: AnimationScene;
  evaluated: EvaluatedState;
  assets: AnimationDerivedAsset[];
  source: SourceAsset;
  selectedId: string | null;
  selectedBoneId: string | null;
  selectedIkChainId: string | null;
  showInfluence: boolean;
  rigEditMode: RigEditMode;
  mode: AnimationStageMode;
  motionHandles: ResolvedMotionHandle[];
  selectedMotionHandleId: string | null;
  canvasRef: RefObject<HTMLCanvasElement | null>;
  onSelectNode: (id: string | null) => void;
  onNodeDragStart: (nodeId: string) => boolean;
  onNodeDragMove: (nodeId: string, dx: number, dy: number) => void;
  onNodeDragEnd: (nodeId: string, moved: boolean) => void;
  onSelectBone: (rigId: string, boneId: string) => void;
  onSelectIkChain: (rigId: string, chainId: string) => void;
  onBoneDragStart: (rigId: string, boneId: string) => boolean;
  onBoneDragMove: (rigId: string, boneId: string, rotationDeg: number) => void;
  onBoneDragEnd: (rigId: string, boneId: string, moved: boolean) => void;
  onJointDragStart: (rigId: string, boneId: string) => boolean;
  onJointDragMove: (rigId: string, boneId: string, x: number, y: number) => void;
  onJointDragEnd: (rigId: string, boneId: string, moved: boolean) => void;
  onIkTargetDragStart: (rigId: string, chainId: string) => boolean;
  onIkTargetDragMove: (rigId: string, chainId: string, x: number, y: number) => void;
  onIkTargetDragEnd: (rigId: string, chainId: string, moved: boolean) => void;
  onSelectMotionHandle: (rigId: string, handleId: string) => void;
  onToggleMotionBend: (rigId: string, handleId: string) => void;
  onMotionIkDragStart: (rigId: string, handleId: string) => boolean;
  onMotionIkDragMove: (rigId: string, handleId: string, localX: number, localY: number, sceneX: number, sceneY: number) => void;
  onMotionIkDragEnd: (rigId: string, handleId: string, moved: boolean) => void;
  onMotionBodyDragStart: (rigId: string, handleId: string) => boolean;
  onMotionBodyDragMove: (rigId: string, handleId: string, dx: number, dy: number) => void;
  onMotionBodyDragEnd: (rigId: string, handleId: string, moved: boolean) => void;
}

interface NodeDragState {
  kind: 'node';
  nodeId: string;
  pointerId: number;
  startContentX: number;
  startContentY: number;
  moved: boolean;
}

interface BoneRotateDragState {
  kind: 'bone-rotate';
  nodeId: string;
  rigId: string;
  boneId: string;
  pointerId: number;
  startLocal: Vec2;
  originLocal: Vec2;
  startAngleDeg: number;
  initialPoseRotationDeg: number;
  moved: boolean;
}

interface JointDragState {
  kind: 'joint';
  nodeId: string;
  rigId: string;
  boneId: string;
  pointerId: number;
  startLocal: Vec2;
  initialBindX: number;
  initialBindY: number;
  moved: boolean;
}

interface IkDragState {
  kind: 'ik-target';
  nodeId: string;
  rigId: string;
  chainId: string;
  pointerId: number;
  startLocal: Vec2;
  initialTargetX: number;
  initialTargetY: number;
  moved: boolean;
}

interface MotionIkDragState {
  kind: 'motion-ik';
  rigId: string;
  handleId: string;
  nodeId: string;
  pointerId: number;
  startLocal: Vec2;
  initialTarget: Vec2;
  moved: boolean;
}

interface MotionBodyDragState {
  kind: 'motion-body';
  rigId: string;
  handleId: string;
  pointerId: number;
  startContent: Vec2;
  moved: boolean;
}

type RigDragState = BoneRotateDragState | JointDragState | IkDragState;
type StageDragState = NodeDragState | RigDragState | MotionIkDragState | MotionBodyDragState;

const BONE_COLOR = '#8ecae6';
const SELECTED_COLOR = '#ff7a45';
const JOINT_COLOR = '#ffd166';
const IK_TARGET_COLOR = '#4fbe6c';
const MOTION_HANDLE_COLORS: Record<ResolvedMotionHandle['handle']['role'], string> = {
  body: '#ffd166',
  head: '#c792ea',
  hand: '#4fbe6c',
  foot: '#62a8ff',
  custom: '#f2f5f9',
};

function bendControlRect(point: Vec2): { x: number; y: number; width: number; height: number } {
  return { x: point.x + 18, y: point.y + 16, width: 78, height: 20 };
}

function pointSegmentDistance(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const vx = bx - ax;
  const vy = by - ay;
  const len2 = vx * vx + vy * vy;
  let t = 0;
  if (len2 > 1e-9) t = Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / len2));
  return Math.hypot(px - (ax + vx * t), py - (ay + vy * t));
}

function normalizeDegrees(angle: number): number {
  return ((((angle + 180) % 360) + 360) % 360) - 180;
}

function activeIkForRig(
  rig: Rig,
  preferredChainId?: string | null,
): { chainId: string; constraintId: string; boneId: string; targetX: number; targetY: number } | null {
  for (const constraint of rig.constraints) {
    if (constraint.type !== 'ik-chain' || !constraint.targetSocketId) continue;
    const chain = rig.ikChains.find((c) => c.targetSocketId === constraint.targetSocketId && c.boneIds[0] === constraint.boneId);
    const socket = rig.sockets.find((s) => s.id === constraint.targetSocketId);
    if (!chain || !socket) continue;
    if (preferredChainId && chain.id !== preferredChainId) continue;
    return {
      chainId: chain.id,
      constraintId: constraint.id,
      boneId: constraint.boneId,
      targetX: constraint.targetX ?? socket.x,
      targetY: constraint.targetY ?? socket.y,
    };
  }
  return null;
}

function activeIkConstraintPoint(
  rig: Rig,
  preferredChainId?: string | null,
): { constraintId: string; chainId: string; x: number; y: number } | null {
  const info = activeIkForRig(rig, preferredChainId);
  return info ? { constraintId: info.constraintId, chainId: info.chainId, x: info.targetX, y: info.targetY } : null;
}

function findIkChainForConstraint(rig: Rig, constraintId: string): string | null {
  const constraint = rig.constraints.find((c) => c.id === constraintId && c.type === 'ik-chain');
  if (!constraint || !constraint.targetSocketId) return null;
  const chain = rig.ikChains.find((c) => c.targetSocketId === constraint.targetSocketId && c.boneIds[0] === constraint.boneId);
  return chain?.id ?? null;
}

export function AnimationStage(props: AnimationStageProps) {
  const {
    scene,
    evaluated,
    assets,
    source,
    selectedId,
    selectedBoneId,
    selectedIkChainId,
    showInfluence,
    rigEditMode,
    mode,
    motionHandles,
    selectedMotionHandleId,
    canvasRef,
    onSelectNode,
    onNodeDragStart,
    onNodeDragMove,
    onNodeDragEnd,
    onSelectBone,
    onSelectIkChain,
    onBoneDragStart,
    onBoneDragMove,
    onBoneDragEnd,
    onJointDragStart,
    onJointDragMove,
    onJointDragEnd,
    onIkTargetDragStart,
    onIkTargetDragMove,
    onIkTargetDragEnd,
    onSelectMotionHandle,
    onToggleMotionBend,
    onMotionIkDragStart,
    onMotionIkDragMove,
    onMotionIkDragEnd,
    onMotionBodyDragStart,
    onMotionBodyDragMove,
    onMotionBodyDragEnd,
  } = props;
  const dragRef = useRef<StageDragState | null>(null);
  const layerCacheRef = useRef<Map<string, HTMLCanvasElement>>(new Map());
  const assetMap = useMemo(() => indexAssets(assets), [assets]);
  const sourceCanvas = useMemo(() => sourceCanvasFor(source), [source]);

  useEffect(() => {
    layerCacheRef.current = new Map();
    buildLayerImages({ assets }, layerCacheRef.current);
  }, [assets]);

  useEffect(() => {
    const canvasEl = canvasRef.current;
    if (!canvasEl) return;
    drawAnimationSceneToCanvas(canvasEl, scene, evaluated, assets, sourceCanvas, layerCacheRef.current);
    const ctx = canvasEl.getContext('2d');
    if (!ctx) return;
    const cameraMatrix = cameraMatrixForCanvas(canvasEl.width, canvasEl.height, evaluated.camera);
    const selected = selectedId ? scene.nodes.find((n) => n.id === selectedId) : null;
    const selectedEv = selected ? evaluated.nodes[selected.id] : null;
    const rig = selected?.rigId ? (scene.rigs.find((r) => r.id === selected.rigId) ?? null) : null;
    const evaluatedRig = rig ? evaluated.rigs[rig.id] : null;
    const combinedNode = selectedEv ? multiplyMatrices(cameraMatrix, selectedEv.worldMatrix) : null;

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;

    // Selection/pivot boxes are Advanced editor overlays only.
    if (mode === 'advanced' && selected && selectedEv && combinedNode) {
      const bounds = selected.bounds;
      const corners = [
        { x: bounds.x, y: bounds.y },
        { x: bounds.x + bounds.width, y: bounds.y },
        { x: bounds.x + bounds.width, y: bounds.y + bounds.height },
        { x: bounds.x, y: bounds.y + bounds.height },
      ].map((point) => transformPoint(combinedNode, point));
      ctx.strokeStyle = SELECTED_COLOR;
      ctx.fillStyle = 'rgba(255, 122, 69, 0.10)';
      ctx.lineWidth = Math.max(2, Math.round(canvasEl.width / 320));
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      corners.forEach((p, index) => (index === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.arc(corners[0].x, corners[0].y, Math.max(4, canvasEl.width / 160), 0, Math.PI * 2);
      ctx.fillStyle = SELECTED_COLOR;
      ctx.fill();
      const pivot = transformPoint(combinedNode, selected.pivot);
      ctx.strokeStyle = JOINT_COLOR;
      ctx.lineWidth = Math.max(2, Math.round(canvasEl.width / 350));
      ctx.beginPath();
      ctx.moveTo(pivot.x - 8, pivot.y);
      ctx.lineTo(pivot.x + 8, pivot.y);
      ctx.moveTo(pivot.x, pivot.y - 8);
      ctx.lineTo(pivot.x, pivot.y + 8);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(pivot.x, pivot.y, 5, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Skinning influence mesh overlay (Advanced only).
    if (mode === 'advanced' && rig && evaluatedRig && combinedNode && showInfluence) {
      const mesh = evaluatedRig.mesh;
      ctx.lineWidth = 1;
      ctx.strokeStyle = 'rgba(142, 202, 230, 0.30)';
      for (const [ia, ib, ic] of mesh.triangles) {
        const va = mesh.vertices[ia];
        const vb = mesh.vertices[ib];
        const vc = mesh.vertices[ic];
        if (!va || !vb || !vc) continue;
        const pa = transformPoint(combinedNode, va);
        const pb = transformPoint(combinedNode, vb);
        const pc = transformPoint(combinedNode, vc);
        ctx.beginPath();
        ctx.moveTo(pa.x, pa.y);
        ctx.lineTo(pb.x, pb.y);
        ctx.lineTo(pc.x, pc.y);
        ctx.closePath();
        ctx.stroke();
      }
      for (const vertex of mesh.vertices) {
        const p = transformPoint(combinedNode, vertex);
        const influence = selectedBoneId ? (vertex.weights.find((w) => w.boneId === selectedBoneId)?.weight ?? 0) : 1;
        const radius = 1.8 + influence * 5;
        ctx.beginPath();
        ctx.arc(p.x, p.y, radius, 0, Math.PI * 2);
        ctx.fillStyle = influence > 0.01 ? `rgba(79, 190, 108, ${0.25 + influence * 0.65})` : 'rgba(142, 202, 230, 0.35)';
        ctx.fill();
      }
      ctx.fillStyle = '#c9d3df';
      ctx.font = '11px Inter, sans-serif';
      ctx.fillText(`Mesh ${mesh.implicit ? 'implicit-rigid' : 'stored'} · ${mesh.vertices.length} vertices`, 10, canvasEl.height - 10);
    }

    // Bone hierarchy, joints and IK target handles are Advanced-only.
    if (mode === 'advanced' && rig && evaluatedRig && combinedNode) {
      const widthBase = Math.max(2, Math.round(canvasEl.width / 300));
      for (const bone of rig.bones) {
        const eb = evaluatedRig.bones[bone.id];
        if (!eb) continue;
        const rad = (eb.worldRotationDeg * Math.PI) / 180;
        const origin = transformPoint(combinedNode, { x: eb.worldX, y: eb.worldY });
        const tipLocal = { x: eb.worldX + Math.cos(rad) * bone.length, y: eb.worldY + Math.sin(rad) * bone.length };
        const tip = transformPoint(combinedNode, tipLocal);
        const isSelected = bone.id === selectedBoneId;
        ctx.strokeStyle = isSelected ? SELECTED_COLOR : BONE_COLOR;
        ctx.fillStyle = isSelected ? SELECTED_COLOR : BONE_COLOR;
        ctx.lineWidth = isSelected ? widthBase + 1.5 : widthBase;
        ctx.beginPath();
        ctx.moveTo(origin.x, origin.y);
        ctx.lineTo(tip.x, tip.y);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(origin.x, origin.y, isSelected ? 5.5 : 4, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#0e1116';
        ctx.lineWidth = 1;
        ctx.stroke();
        if (isSelected) {
          ctx.strokeStyle = JOINT_COLOR;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(origin.x, origin.y, 9, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
      const ik = activeIkConstraintPoint(rig, selectedIkChainId);
      if (ik) {
        const p = transformPoint(combinedNode, { x: ik.x, y: ik.y });
        ctx.strokeStyle = IK_TARGET_COLOR;
        ctx.fillStyle = 'rgba(79, 190, 108, 0.16)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 10, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(p.x - 14, p.y);
        ctx.lineTo(p.x + 14, p.y);
        ctx.moveTo(p.x, p.y - 14);
        ctx.lineTo(p.x, p.y + 14);
        ctx.stroke();
        const result = Object.values(evaluatedRig.ik).find((r) => r.constraintId === ik.constraintId);
        if (result) {
          ctx.fillStyle = result.reachable ? '#9be8ad' : '#ffb380';
          ctx.font = '11px Inter, sans-serif';
          ctx.fillText(
            result.reachable ? 'IK target reachable' : `IK target unreachable (${result.errorPx.toFixed(1)} px)`,
            Math.min(p.x + 14, canvasEl.width - 190),
            Math.max(14, p.y - 12),
          );
        }
      }
    }

    // Artist-mode Motion Map: sparse semantic handles, no bone hierarchy.
    if (mode === 'artist') {
      for (const item of motionHandles) {
        const color = MOTION_HANDLE_COLORS[item.handle.role];
        const point = transformPoint(cameraMatrix, item.positionScene);
        const selectedHandle = item.handle.id === selectedMotionHandleId;
        const radius = selectedHandle ? 10 : 8;
        if (selectedHandle) {
          ctx.strokeStyle = color;
          ctx.globalAlpha = 0.55;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(point.x, point.y, radius + 5, 0, Math.PI * 2);
          ctx.stroke();
          ctx.globalAlpha = 1;
        }
        ctx.beginPath();
        ctx.arc(point.x, point.y, radius, 0, Math.PI * 2);
        ctx.globalAlpha = 0.24;
        ctx.fillStyle = color;
        ctx.fill();
        ctx.globalAlpha = 1;
        ctx.strokeStyle = color;
        ctx.lineWidth = selectedHandle ? 2.5 : 2;
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(point.x, point.y, 2.2, 0, Math.PI * 2);
        ctx.fillStyle = '#0e1116';
        ctx.fill();

        const label = `${item.handle.name}${item.handle.stayInPlace ? ' · pinned' : ''}`;
        ctx.font = '600 11px Inter, sans-serif';
        const textWidth = ctx.measureText(label).width;
        const labelX = Math.min(canvasEl.width - textWidth - 10, Math.max(4, point.x + 12));
        const labelY = Math.max(4, point.y - 22);
        ctx.fillStyle = 'rgba(12, 16, 22, 0.82)';
        ctx.fillRect(labelX - 4, labelY, textWidth + 8, 16);
        ctx.strokeStyle = selectedHandle ? color : 'rgba(255,255,255,0.18)';
        ctx.lineWidth = 1;
        ctx.strokeRect(labelX - 4, labelY, textWidth + 8, 16);
        ctx.fillStyle = '#eef3f9';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, labelX, labelY + 8.5);
        ctx.textBaseline = 'alphabetic';

        if (selectedHandle && item.handle.solver === 'two-bone-ik') {
          const bend = bendControlRect(point);
          const bendCenter = { x: bend.x + bend.width / 2, y: bend.y + bend.height / 2 };
          ctx.strokeStyle = color;
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(point.x, point.y);
          ctx.lineTo(bendCenter.x, bendCenter.y);
          ctx.stroke();
          ctx.fillStyle = 'rgba(12, 16, 22, 0.9)';
          ctx.fillRect(bend.x, bend.y, bend.width, bend.height);
          ctx.strokeStyle = color;
          ctx.lineWidth = 1.5;
          ctx.strokeRect(bend.x, bend.y, bend.width, bend.height);
          ctx.fillStyle = '#eef3f9';
          ctx.font = '600 10px Inter, sans-serif';
          ctx.textBaseline = 'middle';
          ctx.fillText(`Bend ${item.handle.bendSign === 1 ? 'A' : 'B'} ↔`, bend.x + 6, bend.y + bend.height / 2 + 0.5);
          ctx.textBaseline = 'alphabetic';

          if (item.ikReason) {
            ctx.fillStyle = '#ffb380';
            ctx.font = '11px Inter, sans-serif';
            ctx.fillText('IK unsupported', Math.min(point.x + 18, canvasEl.width - 100), point.y + 48);
          } else if (item.ikReachable === false) {
            ctx.fillStyle = '#ffb380';
            ctx.font = '11px Inter, sans-serif';
            ctx.fillText(
              `IK unreachable · ${(item.ikErrorPx ?? 0).toFixed(1)} px`,
              Math.min(point.x + 18, canvasEl.width - 160),
              point.y + 48,
            );
          } else if (item.ikReachable === true) {
            ctx.fillStyle = '#9be8ad';
            ctx.font = '11px Inter, sans-serif';
            ctx.fillText('IK reachable', Math.min(point.x + 18, canvasEl.width - 100), point.y + 48);
          }
        }
      }
    }
    ctx.restore();
  }, [
    scene,
    evaluated,
    assets,
    sourceCanvas,
    selectedId,
    selectedBoneId,
    selectedIkChainId,
    showInfluence,
    mode,
    motionHandles,
    selectedMotionHandleId,
    canvasRef,
  ]);

  const toCanvasPixel = (clientX: number, clientY: number): Vec2 | null => {
    const el = canvasRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return {
      x: ((clientX - rect.left) / rect.width) * el.width,
      y: ((clientY - rect.top) / rect.height) * el.height,
    };
  };

  const currentMatrices = () => {
    const el = canvasRef.current;
    const selected = selectedId ? scene.nodes.find((n) => n.id === selectedId) : null;
    const ev = selected ? evaluated.nodes[selected.id] : null;
    if (!el || !selected || !ev) return null;
    const cameraMatrix = cameraMatrixForCanvas(el.width, el.height, evaluated.camera);
    const combined = multiplyMatrices(cameraMatrix, ev.worldMatrix);
    return {
      cameraMatrix,
      combined,
      inverseCamera: invertMatrix(cameraMatrix),
      inverseCombined: invertMatrix(combined),
      selected,
      ev,
    };
  };

  const hitTestBone = (
    pixel: Vec2,
    tolerance: number,
    node: ObjectNode,
    rig: Rig,
    combined: Matrix2D,
  ): { boneId: string; distance: number } | null => {
    void node;
    const evaluatedRig = evaluated.rigs[rig.id];
    if (!evaluatedRig) return null;
    let best: { boneId: string; distance: number } | null = null;
    for (const bone of rig.bones) {
      const eb = evaluatedRig.bones[bone.id];
      if (!eb) continue;
      const rad = (eb.worldRotationDeg * Math.PI) / 180;
      const origin = transformPoint(combined, { x: eb.worldX, y: eb.worldY });
      const tip = transformPoint(combined, {
        x: eb.worldX + Math.cos(rad) * bone.length,
        y: eb.worldY + Math.sin(rad) * bone.length,
      });
      const d = pointSegmentDistance(pixel.x, pixel.y, origin.x, origin.y, tip.x, tip.y);
      if (d <= tolerance && (!best || d < best.distance)) best = { boneId: bone.id, distance: d };
    }
    return best;
  };

  const handlePointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    const pixel = toCanvasPixel(e.clientX, e.clientY);
    if (!pixel) return;
    const matrices = currentMatrices();
    const el = canvasRef.current;
    const rectScale = el && el.getBoundingClientRect().width > 0 ? el.width / el.getBoundingClientRect().width : 1;
    const tolerance = 12 * Math.max(1, rectScale);

    if (mode === 'artist' && el && motionHandles.length > 0) {
      const cameraMatrix = cameraMatrixForCanvas(el.width, el.height, evaluated.camera);
      const selectedResolved = motionHandles.find((item) => item.handle.id === selectedMotionHandleId);
      if (selectedResolved && selectedResolved.handle.solver === 'two-bone-ik') {
        const selectedPoint = transformPoint(cameraMatrix, selectedResolved.positionScene);
        const bend = bendControlRect(selectedPoint);
        if (pixel.x >= bend.x && pixel.x <= bend.x + bend.width && pixel.y >= bend.y && pixel.y <= bend.y + bend.height) {
          onToggleMotionBend(selectedResolved.rigId, selectedResolved.handle.id);
          return;
        }
      }
      let best: { item: ResolvedMotionHandle; point: Vec2; distance: number } | null = null;
      for (const item of motionHandles) {
        const point = transformPoint(cameraMatrix, item.positionScene);
        const distance = Math.hypot(pixel.x - point.x, pixel.y - point.y);
        if (distance <= tolerance + 3 && (!best || distance < best.distance)) best = { item, point, distance };
      }
      if (best) {
        const item = best.item;
        onSelectMotionHandle(item.rigId, item.handle.id);
        const rig = scene.rigs.find((candidate) => candidate.id === item.rigId);
        const node = rig ? scene.nodes.find((candidate) => candidate.id === rig.nodeId) : null;
        const nodeEval = node ? evaluated.nodes[node.id] : null;
        const rigEval = rig ? evaluated.rigs[rig.id] : null;
        if (!rig || !node || !nodeEval) return;
        const nodeCamera = multiplyMatrices(cameraMatrix, nodeEval.worldMatrix);
        const localPointer = transformPoint(invertMatrix(nodeCamera), pixel);
        if (item.handle.solver === 'two-bone-ik') {
          if (!onMotionIkDragStart(rig.id, item.handle.id)) return;
          dragRef.current = {
            kind: 'motion-ik',
            rigId: rig.id,
            handleId: item.handle.id,
            nodeId: node.id,
            pointerId: e.pointerId,
            startLocal: localPointer,
            initialTarget: { ...item.positionLocal },
            moved: false,
          };
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            // synthetic pointer events may not capture
          }
          return;
        }
        if (item.handle.solver === 'node-transform') {
          if (!onMotionBodyDragStart(rig.id, item.handle.id)) return;
          dragRef.current = {
            kind: 'motion-body',
            rigId: rig.id,
            handleId: item.handle.id,
            pointerId: e.pointerId,
            startContent: transformPoint(invertMatrix(cameraMatrix), pixel),
            moved: false,
          };
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            // ignore
          }
          return;
        }
        if (item.handle.solver === 'bone-rotation' && item.handle.boneId) {
          const bone = rig.bones.find((candidate) => candidate.id === item.handle.boneId);
          const boneEval = rigEval?.bones[item.handle.boneId];
          if (bone && boneEval && onBoneDragStart(rig.id, bone.id)) {
            const startAngleDeg = (Math.atan2(localPointer.y - boneEval.worldY, localPointer.x - boneEval.worldX) * 180) / Math.PI;
            dragRef.current = {
              kind: 'bone-rotate',
              nodeId: node.id,
              rigId: rig.id,
              boneId: bone.id,
              pointerId: e.pointerId,
              startLocal: localPointer,
              originLocal: { x: boneEval.worldX, y: boneEval.worldY },
              startAngleDeg,
              initialPoseRotationDeg: bone.rotationDeg,
              moved: false,
            };
            try {
              e.currentTarget.setPointerCapture(e.pointerId);
            } catch {
              // ignore
            }
            return;
          }
        }
        return;
      }
    }

    if (mode === 'advanced' && matrices && matrices.selected.rigId) {
      const rig = scene.rigs.find((r) => r.id === matrices.selected.rigId);
      const evaluatedRig = rig ? evaluated.rigs[rig.id] : null;
      if (rig && evaluatedRig) {
        const ik = activeIkConstraintPoint(rig, selectedIkChainId);
        if (ik) {
          const p = transformPoint(matrices.combined, { x: ik.x, y: ik.y });
          if (Math.hypot(pixel.x - p.x, pixel.y - p.y) <= tolerance + 4) {
            const chainId = findIkChainForConstraint(rig, ik.constraintId);
            if (chainId && onIkTargetDragStart(rig.id, chainId)) {
              const local = transformPoint(matrices.inverseCombined, pixel);
              dragRef.current = {
                kind: 'ik-target',
                nodeId: matrices.selected.id,
                rigId: rig.id,
                chainId,
                pointerId: e.pointerId,
                startLocal: local,
                initialTargetX: ik.x,
                initialTargetY: ik.y,
                moved: false,
              };
              onSelectIkChain(rig.id, chainId);
              try {
                e.currentTarget.setPointerCapture(e.pointerId);
              } catch {
                // synthetic pointer events may not capture
              }
              return;
            }
          }
        }
        const boneHit = hitTestBone(pixel, tolerance, matrices.selected, rig, matrices.combined);
        if (boneHit) {
          onSelectBone(rig.id, boneHit.boneId);
          const local = transformPoint(matrices.inverseCombined, pixel);
          const bone = rig.bones.find((b) => b.id === boneHit.boneId);
          const eb = evaluatedRig.bones[boneHit.boneId];
          if (bone && eb) {
            if (rigEditMode === 'joint') {
              if (onJointDragStart(rig.id, bone.id)) {
                dragRef.current = {
                  kind: 'joint',
                  nodeId: matrices.selected.id,
                  rigId: rig.id,
                  boneId: bone.id,
                  pointerId: e.pointerId,
                  startLocal: local,
                  initialBindX: bone.bindX,
                  initialBindY: bone.bindY,
                  moved: false,
                };
                try {
                  e.currentTarget.setPointerCapture(e.pointerId);
                } catch {
                  // ignore
                }
                return;
              }
            } else if (onBoneDragStart(rig.id, bone.id)) {
              const startAngleDeg = (Math.atan2(local.y - eb.worldY, local.x - eb.worldX) * 180) / Math.PI;
              dragRef.current = {
                kind: 'bone-rotate',
                nodeId: matrices.selected.id,
                rigId: rig.id,
                boneId: bone.id,
                pointerId: e.pointerId,
                startLocal: local,
                originLocal: { x: eb.worldX, y: eb.worldY },
                startAngleDeg,
                initialPoseRotationDeg: bone.rotationDeg,
                moved: false,
              };
              try {
                e.currentTarget.setPointerCapture(e.pointerId);
              } catch {
                // ignore
              }
              return;
            }
          }
        }
      }
    }

    const hit = hitTestAnimationScene(scene, evaluated, assetMap, pixel.x, pixel.y);
    onSelectNode(hit);
    if (!hit || !onNodeDragStart(hit)) return;
    const contentPoint = matrices
      ? transformPoint(matrices.inverseCamera, pixel)
      : transformPoint(invertMatrix(cameraMatrixForCanvas(scene.canvas.width, scene.canvas.height, evaluated.camera)), pixel);
    dragRef.current = {
      kind: 'node',
      nodeId: hit,
      pointerId: e.pointerId,
      startContentX: contentPoint.x,
      startContentY: contentPoint.y,
      moved: false,
    };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    if (!drag || e.pointerId !== drag.pointerId) return;
    const pixel = toCanvasPixel(e.clientX, e.clientY);
    if (!pixel) return;
    const el = canvasRef.current;
    if (!el) return;
    if (drag.kind === 'node') {
      const inverseCamera = invertMatrix(cameraMatrixForCanvas(el.width, el.height, evaluated.camera));
      const content = transformPoint(inverseCamera, pixel);
      const dx = content.x - drag.startContentX;
      const dy = content.y - drag.startContentY;
      if (!drag.moved) {
        if (Math.hypot(dx, dy) <= 0.3) return;
        drag.moved = true;
      }
      onNodeDragMove(drag.nodeId, dx, dy);
      return;
    }
    const cameraMatrixNow = cameraMatrixForCanvas(el.width, el.height, evaluated.camera);
    if (drag.kind === 'motion-body') {
      const content = transformPoint(invertMatrix(cameraMatrixNow), pixel);
      const dx = content.x - drag.startContent.x;
      const dy = content.y - drag.startContent.y;
      if (!drag.moved) {
        if (Math.hypot(dx, dy) <= 0.3) return;
        drag.moved = true;
      }
      onMotionBodyDragMove(drag.rigId, drag.handleId, dx, dy);
      return;
    }
    if (drag.kind === 'motion-ik') {
      const node = scene.nodes.find((candidate) => candidate.id === drag.nodeId);
      const nodeEval = node ? evaluated.nodes[node.id] : null;
      if (!node || !nodeEval) return;
      const combined = multiplyMatrices(cameraMatrixNow, nodeEval.worldMatrix);
      const localPointer = transformPoint(invertMatrix(combined), pixel);
      const dx = localPointer.x - drag.startLocal.x;
      const dy = localPointer.y - drag.startLocal.y;
      if (!drag.moved) {
        if (Math.hypot(dx, dy) < 0.5) return;
        drag.moved = true;
      }
      const targetLocal = { x: drag.initialTarget.x + dx, y: drag.initialTarget.y + dy };
      const targetScene = transformPoint(nodeEval.worldMatrix, targetLocal);
      onMotionIkDragMove(drag.rigId, drag.handleId, targetLocal.x, targetLocal.y, targetScene.x, targetScene.y);
      return;
    }
    const selected = scene.nodes.find((n) => n.id === drag.nodeId);
    const ev = selected ? evaluated.nodes[selected.id] : null;
    if (!selected || !ev) return;
    const cameraMatrix = cameraMatrixForCanvas(el.width, el.height, evaluated.camera);
    const combined = multiplyMatrices(cameraMatrix, ev.worldMatrix);
    const local = transformPoint(invertMatrix(combined), pixel);
    if (drag.kind === 'bone-rotate') {
      const currentAngleDeg = (Math.atan2(local.y - drag.originLocal.y, local.x - drag.originLocal.x) * 180) / Math.PI;
      const delta = normalizeDegrees(currentAngleDeg - drag.startAngleDeg);
      if (!drag.moved) {
        if (Math.abs(delta) < 0.2) return;
        drag.moved = true;
      }
      onBoneDragMove(drag.rigId, drag.boneId, drag.initialPoseRotationDeg + delta);
      return;
    }
    if (drag.kind === 'joint') {
      const dx = local.x - drag.startLocal.x;
      const dy = local.y - drag.startLocal.y;
      if (!drag.moved) {
        if (Math.hypot(dx, dy) < 0.5) return;
        drag.moved = true;
      }
      onJointDragMove(drag.rigId, drag.boneId, drag.initialBindX + dx, drag.initialBindY + dy);
      return;
    }
    const dx = local.x - drag.startLocal.x;
    const dy = local.y - drag.startLocal.y;
    if (!drag.moved) {
      if (Math.hypot(dx, dy) < 0.5) return;
      drag.moved = true;
    }
    onIkTargetDragMove(drag.rigId, drag.chainId, drag.initialTargetX + dx, drag.initialTargetY + dy);
  };

  const finishDrag = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    if (!drag || e.pointerId !== drag.pointerId) return;
    dragRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(drag.pointerId);
    } catch {
      // ignore
    }
    if (drag.kind === 'node') {
      onNodeDragEnd(drag.nodeId, drag.moved);
    } else if (drag.kind === 'bone-rotate') {
      onBoneDragEnd(drag.rigId, drag.boneId, drag.moved);
    } else if (drag.kind === 'joint') {
      onJointDragEnd(drag.rigId, drag.boneId, drag.moved);
    } else if (drag.kind === 'ik-target') {
      onIkTargetDragEnd(drag.rigId, drag.chainId, drag.moved);
    } else if (drag.kind === 'motion-ik') {
      onMotionIkDragEnd(drag.rigId, drag.handleId, drag.moved);
    } else {
      onMotionBodyDragEnd(drag.rigId, drag.handleId, drag.moved);
    }
  };

  const handleKeyDown = (e: ReactKeyboardEvent<HTMLCanvasElement>) => {
    if (!selectedId || e.altKey || e.ctrlKey || e.metaKey) return;
    const step = e.shiftKey ? 10 : 1;
    let dx = 0;
    let dy = 0;
    if (e.key === 'ArrowLeft') dx = -step;
    else if (e.key === 'ArrowRight') dx = step;
    else if (e.key === 'ArrowUp') dy = -step;
    else if (e.key === 'ArrowDown') dy = step;
    if (dx === 0 && dy === 0) return;
    e.preventDefault();
    if (onNodeDragStart(selectedId)) {
      onNodeDragMove(selectedId, dx, dy);
      onNodeDragEnd(selectedId, true);
    }
  };

  return (
    <div className="anim-stage-wrap">
      <div className="anim-stage-checker">
        <canvas
          ref={canvasRef}
          data-testid="animation-canvas"
          className="anim-stage-canvas"
          role="application"
          tabIndex={0}
          aria-label={
            mode === 'artist'
              ? 'Animation artwork: drag a highlighted Body, Head, Hand or Foot control directly on the artwork; use Advanced controls for bones and weights'
              : 'Animation scene viewport: click an object to select it, drag to move, drag a bone to rotate, drag joints or IK target handles, or use arrow keys to nudge the selected object'
          }
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={finishDrag}
          onPointerCancel={finishDrag}
          onKeyDown={handleKeyDown}
        />
      </div>
    </div>
  );
}
