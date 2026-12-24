import {
  useMemo,
  useRef,
  useEffect,
  type PointerEvent as ReactPointerEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type RefObject,
} from 'react';
import type { AnimationDerivedAsset } from './persistence';
import type { AnimationScene } from './sceneGraph';
import type { EvaluatedState } from './evaluator';
import type { SourceAsset } from '../state/project';
import { buildLayerImages, drawAnimationSceneToCanvas, hitTestAnimationScene, indexAssets, sourceCanvasFor } from './renderScene';

interface AnimationStageProps {
  scene: AnimationScene;
  evaluated: EvaluatedState;
  assets: AnimationDerivedAsset[];
  source: SourceAsset;
  selectedId: string | null;
  canvasRef: RefObject<HTMLCanvasElement | null>;
  onSelectNode: (id: string | null) => void;
  onNodeDragStart: (nodeId: string) => boolean;
  onNodeDragMove: (nodeId: string, dx: number, dy: number) => void;
  onNodeDragEnd: (nodeId: string, moved: boolean) => void;
}

interface DragState {
  nodeId: string;
  pointerId: number;
  startClientX: number;
  startClientY: number;
  moved: boolean;
}

export function AnimationStage(props: AnimationStageProps) {
  const { scene, evaluated, assets, source, selectedId, canvasRef, onSelectNode, onNodeDragStart, onNodeDragMove, onNodeDragEnd } = props;
  const draggingRef = useRef<DragState | null>(null);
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
    const selected = selectedId ? scene.nodes.find((n) => n.id === selectedId) : null;
    if (selected) {
      const ev = evaluated.nodes[selected.id];
      if (ev) {
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.globalAlpha = 1;
        const bounds = selected.bounds;
        const corners = [
          { x: bounds.x, y: bounds.y },
          { x: bounds.x + bounds.width, y: bounds.y },
          { x: bounds.x + bounds.width, y: bounds.y + bounds.height },
          { x: bounds.x, y: bounds.y + bounds.height },
        ].map((point) => {
          const m = ev.worldMatrix;
          return { x: m.a * point.x + m.c * point.y + m.e, y: m.b * point.x + m.d * point.y + m.f };
        });
        ctx.strokeStyle = '#ff7a45';
        ctx.fillStyle = 'rgba(255, 122, 69, 0.12)';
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
        ctx.fillStyle = '#ff7a45';
        ctx.fill();
        const pivot = {
          x: ev.worldMatrix.a * selected.pivot.x + ev.worldMatrix.c * selected.pivot.y + ev.worldMatrix.e,
          y: ev.worldMatrix.b * selected.pivot.x + ev.worldMatrix.d * selected.pivot.y + ev.worldMatrix.f,
        };
        ctx.strokeStyle = '#ffd166';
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

        const rig = selected.rigId ? scene.rigs.find((r) => r.id === selected.rigId) : null;
        const evaluatedRig = rig ? evaluated.rigs[rig.id] : null;
        if (rig && evaluatedRig) {
          ctx.strokeStyle = '#8ecae6';
          ctx.fillStyle = '#8ecae6';
          ctx.lineWidth = Math.max(2, Math.round(canvasEl.width / 350));
          const toCanvas = (x: number, y: number) => ({
            x: ev.worldMatrix.a * x + ev.worldMatrix.c * y + ev.worldMatrix.e,
            y: ev.worldMatrix.b * x + ev.worldMatrix.d * y + ev.worldMatrix.f,
          });
          const boneOrigin = new Map<string, { x: number; y: number }>();
          for (const bone of rig.bones) {
            const eb = evaluatedRig.bones[bone.id];
            if (!eb) continue;
            const origin = { x: eb.x, y: eb.y };
            boneOrigin.set(bone.id, origin);
            const rad = (eb.rotationDeg * Math.PI) / 180;
            const end = { x: eb.x + Math.cos(rad) * bone.length, y: eb.y + Math.sin(rad) * bone.length };
            const a = toCanvas(origin.x, origin.y);
            const b = toCanvas(end.x, end.y);
            ctx.beginPath();
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
            ctx.stroke();
            ctx.beginPath();
            ctx.arc(a.x, a.y, 3.5, 0, Math.PI * 2);
            ctx.fill();
          }
          for (const socket of rig.sockets) {
            const p = toCanvas(socket.x, socket.y);
            ctx.strokeRect(p.x - 4, p.y - 4, 8, 8);
          }
        }
        ctx.restore();
      }
    }
  }, [scene, evaluated, assets, sourceCanvas, selectedId, canvasRef]);

  const toCanvasPoint = (clientX: number, clientY: number): { x: number; y: number } | null => {
    const el = canvasRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return {
      x: ((clientX - rect.left) / rect.width) * scene.canvas.width,
      y: ((clientY - rect.top) / rect.height) * scene.canvas.height,
    };
  };

  const handlePointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    const point = toCanvasPoint(e.clientX, e.clientY);
    if (!point) return;
    const hit = hitTestAnimationScene(scene, evaluated, assetMap, point.x, point.y);
    onSelectNode(hit);
    if (hit && onNodeDragStart(hit)) {
      draggingRef.current = { nodeId: hit, pointerId: e.pointerId, startClientX: e.clientX, startClientY: e.clientY, moved: false };
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // capture can fail when synthetic events do not create an active pointer
      }
    }
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const drag = draggingRef.current;
    if (!drag) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const dx = ((e.clientX - drag.startClientX) / rect.width) * scene.canvas.width;
    const dy = ((e.clientY - drag.startClientY) / rect.height) * scene.canvas.height;
    if (!drag.moved) {
      if (Math.abs(dx) <= 0.3 && Math.abs(dy) <= 0.3) return;
      drag.moved = true;
    }
    onNodeDragMove(drag.nodeId, dx, dy);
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

  const finishDrag = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const drag = draggingRef.current;
    if (!drag) return;
    draggingRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(drag.pointerId);
    } catch {
      // ignore capture release failures
    }
    onNodeDragEnd(drag.nodeId, drag.moved);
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
          aria-label="Animation scene viewport: click an object to select it, drag to move, or use arrow keys to nudge the selected object"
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
