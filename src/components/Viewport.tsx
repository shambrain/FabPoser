import { useEffect, useMemo, useRef, useState } from 'react';
import type { EditorAction, EditorState } from '../state/editorReducer';
import type { RawDepth } from '../lib/depth';
import { ViewportEngine, meshResolutionForQuality } from '../renderer/ViewportEngine';
import { fitDistance, orbitByDrag, panByDrag, zoomByWheel, applyOrbitPreset, isFrontView, ORBIT_LIMITS } from '../renderer/orbitCamera';
import { VIEW_ZOOM_LIMITS } from '../state/project';
import { clampZoom, wheelZoomFactor } from '../lib/zoom';

interface Props {
  state: EditorState;
  dispatch: React.Dispatch<EditorAction>;
  expandedDepth: RawDepth | null;
  sourceUrl: string | null;
  fps: number;
  contextLost: boolean;
  onContextLostChange: (lost: boolean) => void;
  onFps: (fps: number) => void;
  onOpenImage: () => void;
  onImportDepth: () => void;
  onToggleLock: () => void;
  setEngine: (engine: ViewportEngine | null) => void;
}

export function Viewport({
  state,
  dispatch,
  expandedDepth,
  sourceUrl,
  fps,
  contextLost,
  onContextLostChange,
  onFps,
  onOpenImage,
  onImportDepth,
  onToggleLock,
  setEngine,
}: Props) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<ViewportEngine | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;
  const callbacksRef = useRef({ onFps, onContextLostChange, dispatch });
  callbacksRef.current = { onFps, onContextLostChange, dispatch };
  const [webglError, setWebglError] = useState<string | null>(null);

  // Track expanded-depth object identity so unchanged depth does not rebuild geometry.
  const depthVersionRef = useRef(0);
  const lastExpandedRef = useRef<RawDepth | null | undefined>(undefined);
  const depthVersion = useMemo(() => {
    if (lastExpandedRef.current !== expandedDepth) {
      lastExpandedRef.current = expandedDepth;
      depthVersionRef.current++;
    }
    return depthVersionRef.current;
  }, [expandedDepth]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let engine: ViewportEngine;
    try {
      engine = new ViewportEngine(host, {
        onFps: (f) => callbacksRef.current.onFps(f),
        onContextLostChange: (lost) => callbacksRef.current.onContextLostChange(lost),
        onOrbitDrag: (dx, dy, button, modifiers) => {
          const s = stateRef.current;
          if (s.rendererMode !== 'orbit' || s.exactFront) return;
          if (button === 0 && !modifiers.alt && !modifiers.shift) {
            callbacksRef.current.dispatch({
              type: 'SET_ORBIT',
              orbit: orbitByDrag(s.orbit, dx, dy, s.orbit.sensitivity),
              tag: 'orbit-drag',
            });
          } else {
            const aspect = Math.max(1, host.clientWidth) / Math.max(1, host.clientHeight);
            const imageAspect = s.source ? s.source.width / s.source.height : 1;
            const dist = fitDistance(s.orbit.fovDeg, aspect, imageAspect);
            const orbit = panByDrag(s.orbit, dx, dy, Math.max(1, host.clientHeight), dist);
            callbacksRef.current.dispatch({ type: 'SET_ORBIT', orbit, tag: 'orbit-pan' });
          }
        },
        onOrbitWheel: (deltaY) => {
          const s = stateRef.current;
          if (s.rendererMode !== 'orbit' || s.exactFront || s.viewLocked) return;
          callbacksRef.current.dispatch({ type: 'SET_ORBIT', orbit: zoomByWheel(s.orbit, deltaY), tag: 'orbit-zoom' });
        },
        onTieflingWheel: (deltaY) => {
          const s = stateRef.current;
          if (s.rendererMode !== 'tiefling' || s.exactFront || s.viewLocked) return;
          const current = s.parallax.viewZoom ?? 1;
          const next = clampZoom(current * wheelZoomFactor(deltaY), VIEW_ZOOM_LIMITS.min, VIEW_ZOOM_LIMITS.max, current);
          if (next === current) return;
          callbacksRef.current.dispatch({ type: 'UPDATE_PARALLAX', patch: { viewZoom: next }, tag: 'view-zoom' });
        },
        onDoubleClick: () => {
          const s = stateRef.current;
          if (s.viewLocked) return;
          if (s.rendererMode === 'orbit') {
            callbacksRef.current.dispatch({ type: 'SET_ORBIT', orbit: applyOrbitPreset(s.orbit, 'front'), tag: 'orbit-preset' });
          } else if (s.rendererMode === 'tiefling') {
            callbacksRef.current.dispatch({ type: 'UPDATE_PARALLAX', patch: { viewZoom: 1 }, tag: 'view-zoom' });
          }
        },
      });
    } catch (err) {
      setWebglError(err instanceof Error ? err.message : 'WebGL is unavailable on this device.');
      return;
    }
    engineRef.current = engine;
    setEngine(engine);
    return () => {
      setEngine(null);
      engineRef.current = null;
      engine.dispose();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    // The texture cache key must include the scene revision: derived AI layers and
    // edits replace source RGBA while the immutable source SHA-256 stays the same.
    engineRef.current?.setSource(state.source, `${state.editRevision}`);
  }, [state.source, state.editRevision]);

  useEffect(() => {
    const res = meshResolutionForQuality(state.parallax.renderQuality);
    const smoothing = state.parallax.shaderMode === 'tiefling-compat';
    engineRef.current?.setDepth(expandedDepth, `v${depthVersion}:md${state.parallax.meshDepth}`, res, smoothing);
  }, [expandedDepth, depthVersion, state.parallax.renderQuality, state.parallax.meshDepth, state.parallax.shaderMode]);

  useEffect(() => {
    const eng = engineRef.current;
    if (!eng) return;
    if (state.viewLocked && state.lockedView) eng.setViewLock(state.lockedView);
    else eng.setViewLock(null);
  }, [state.viewLocked, state.lockedView]);

  useEffect(() => {
    engineRef.current?.update({
      mode: state.rendererMode,
      exactFront: state.exactFront,
      parallax: state.parallax,
      orbit: state.orbit,
      idleMotion: state.parallax.idleMotion,
      renderQuality: state.parallax.renderQuality,
      expansionRadius: state.parallax.expansionRadius,
      meshKey: `v${depthVersion}`,
    });
  }, [state.rendererMode, state.exactFront, state.parallax, state.orbit, depthVersion]);

  useEffect(() => {
    if (state.exactFront) engineRef.current?.resetPointer();
  }, [state.exactFront]);

  const hasSource = state.source !== null;
  const hasDepth = state.depthRaw !== null;
  const exactActive =
    (state.viewLocked && state.lockedView ? state.lockedView.exactFront : state.exactFront) && hasSource && sourceUrl !== null;
  const activeLabel = state.rendererMode === 'tiefling' ? 'Tiefling Parallax' : 'Orbitable 2.5D';
  const viewMode = state.viewLocked && state.lockedView ? state.lockedView.mode : state.rendererMode;
  const exactMode = state.viewLocked && state.lockedView ? state.lockedView.exactFront : state.exactFront;
  const viewOrbit = state.viewLocked && state.lockedView?.mode === 'orbit' ? state.lockedView.orbit : state.orbit;
  const showOrbitWarning = viewMode === 'orbit' && !exactMode && !isFrontView(viewOrbit);
  const currentZoom =
    state.viewLocked && state.lockedView
      ? state.lockedView.mode === 'orbit'
        ? state.lockedView.orbit.zoom
        : (state.lockedView.parallax.viewZoom ?? 1)
      : state.rendererMode === 'orbit'
        ? state.orbit.zoom
        : (state.parallax.viewZoom ?? 1);
  const zoomLimits = state.rendererMode === 'orbit' ? { min: ORBIT_LIMITS.minZoom, max: ORBIT_LIMITS.maxZoom } : VIEW_ZOOM_LIMITS;
  const applyViewZoom = (next: number, reset = false) => {
    if (!state.source || state.viewLocked) return;
    if (state.rendererMode === 'orbit') {
      const zoom = reset ? 1 : clampZoom(next, zoomLimits.min, zoomLimits.max, state.orbit.zoom);
      dispatch({ type: 'UPDATE_ORBIT', patch: { zoom }, tag: 'orbit-zoom' });
    } else {
      const zoom = reset ? 1 : clampZoom(next, zoomLimits.min, zoomLimits.max, state.parallax.viewZoom ?? 1);
      dispatch({ type: 'UPDATE_PARALLAX', patch: { viewZoom: zoom }, tag: 'view-zoom' });
    }
  };

  return (
    <main className={`viewport${state.ui.cleanPreview ? ' is-clean' : ''}`} data-testid="viewport" data-mode={state.rendererMode}>
      <div className="viewport-host" ref={hostRef} data-testid="viewport-host" />
      {exactActive && (
        <img
          className="exact-overlay"
          src={sourceUrl!}
          alt="Exact Front view of the current scene composite at zero angle"
          data-testid="exact-overlay"
          draggable={false}
        />
      )}

      {hasSource && (
        <>
          <div className="viewport-top-left" data-testid="viewport-mode-chip">
            <span className={`status-dot ${state.rendererMode === 'orbit' ? 'blue' : 'green'}`} aria-hidden="true" />
            <span className="chip-strong">
              {exactActive ? 'Exact Front · Source pixels' : `${activeLabel}${hasDepth ? ' · Live' : ' · Import depth'}`}
            </span>
            <span className={`mini-badge ${state.viewLocked ? 'amber' : state.rendererMode === 'orbit' ? 'blue' : ''}`}>
              {state.viewLocked ? 'VIEW LOCKED' : exactActive ? 'EXACT' : state.rendererMode === 'orbit' ? 'REAL CAMERA' : 'SHADER'}
            </span>
          </div>
          {state.rendererMode === 'tiefling' && !state.ui.cleanPreview && (
            <div className="viewport-stereo-bar" data-testid="stereo-mode-bar" role="group" aria-label="Stereo display mode">
              <span className="stereo-bar-label">STEREO</span>
              {(
                [
                  { mode: 'full', label: 'Full', testId: 'stereo-bar-full' },
                  { mode: 'hsbs', label: 'HSBS', testId: 'stereo-bar-hsbs' },
                  { mode: 'fsbs', label: 'FSBS', testId: 'stereo-bar-fsbs' },
                  { mode: 'anaglyph', label: 'Anaglyph', testId: 'stereo-bar-anaglyph' },
                ] as const
              ).map((m) => {
                const active = state.parallax.stereoMode === m.mode;
                return (
                  <button
                    key={m.mode}
                    type="button"
                    className={`stereo-bar-btn${active ? ' is-active' : ''}`}
                    data-testid={m.testId}
                    aria-pressed={active}
                    disabled={state.viewLocked || exactActive || !hasDepth}
                    title={
                      state.viewLocked
                        ? 'Unlock view to change stereo mode'
                        : exactActive
                          ? 'Exit Exact Front to preview stereo'
                          : !hasDepth
                            ? 'Import or generate a depth map to enable stereo'
                            : `Stereo display: ${m.label}`
                    }
                    onClick={() => dispatch({ type: 'UPDATE_PARALLAX', patch: { stereoMode: m.mode }, tag: 'stereo-mode' })}
                  >
                    {m.label}
                  </button>
                );
              })}
            </div>
          )}
          <div className="viewport-top-right">
            <button
              type="button"
              className={`chip-toggle lock-btn${state.viewLocked ? ' is-active' : ''}`}
              data-testid="lock-view-btn"
              aria-pressed={state.viewLocked}
              onClick={onToggleLock}
              title={
                state.viewLocked ? 'Unlock the view and resume camera steering' : 'Lock the current view pose (freezes steering for export)'
              }
            >
              {state.viewLocked ? 'Unlock View' : 'Lock View'}
            </button>
            <span className="chip-meta" data-testid="viewport-size-chip">
              {state.source!.width} × {state.source!.height}
            </span>
            <button
              type="button"
              className={`chip-toggle${state.exactFront ? ' is-active' : ''}`}
              data-testid="exact-front-toggle"
              disabled={state.viewLocked}
              onClick={() => dispatch({ type: 'SET_EXACT_FRONT', value: !state.exactFront })}
              title="Show the current scene at exact front/zero angle (pixel-identical to source when unedited; key: 0)"
            >
              Exact front
            </button>
            <button
              type="button"
              className="chip-toggle"
              data-testid="clean-preview-btn"
              onClick={() => dispatch({ type: 'UI_SET_CLEAN_PREVIEW', value: !state.ui.cleanPreview })}
              title="Hide all panels and controls (Esc to exit)"
            >
              {state.ui.cleanPreview ? 'Show controls' : 'Clean preview'}
            </button>
            <button
              type="button"
              className="chip-toggle"
              data-testid="fullscreen-btn"
              onClick={() => {
                const el = document.documentElement;
                if (document.fullscreenElement) void document.exitFullscreen?.();
                else void el.requestFullscreen?.().catch(() => undefined);
              }}
              title="Toggle fullscreen (F11-like distraction-free view)"
            >
              Fullscreen
            </button>
          </div>
          {showOrbitWarning && (
            <div className="viewport-warning" role="status" data-testid="viewport-orbit-banner">
              <span className="warning-dot" aria-hidden="true" />
              <div>
                <strong>Bounded 2.5D surface — unseen sides are not reconstructed</strong>
                <span>Amber slivers mark newly exposed gaps. Reduce the angle or keep the gap overlay on for inspection.</span>
              </div>
            </div>
          )}
          <div className="viewport-bottom-left">
            <span className="hint-dot" aria-hidden="true" />
            <span data-testid="viewport-hint">
              {state.viewLocked
                ? 'View locked: camera pose frozen. Move the cursor freely; export renders this exact pose.'
                : exactActive
                  ? 'Exact front: unmodified source pixels. Toggle off to resume the depth renderer.'
                  : state.rendererMode === 'tiefling'
                    ? hasDepth
                      ? 'Move pointer to steer parallax · Ctrl+wheel zooms picture · double-click reset zoom'
                      : 'Import depth to light the parallax shader · Ctrl+wheel zooms picture'
                    : 'Left-drag orbit · Right-drag pan · Wheel / Ctrl+wheel zoom · Double-click reset'}
            </span>
          </div>
          <div className="viewport-bottom-right">
            {state.ui.cleanPreview && (
              <button
                type="button"
                className="chip-toggle"
                onClick={() => dispatch({ type: 'UI_SET_CLEAN_PREVIEW', value: false })}
                data-testid="exit-clean-preview-btn"
              >
                Exit clean preview (Esc)
              </button>
            )}
            <div className="viewport-zoom-bar" data-testid="viewport-zoom-bar" role="group" aria-label="Picture zoom">
              <button
                type="button"
                className="zoom-btn"
                data-testid="viewport-zoom-out"
                onClick={() => applyViewZoom(currentZoom / 1.2)}
                disabled={state.viewLocked || currentZoom <= zoomLimits.min + 1e-6}
                title="Zoom out (Ctrl+- or Ctrl+wheel down)"
                aria-label="Zoom out"
              >
                −
              </button>
              <button
                type="button"
                className="zoom-btn zoom-value"
                data-testid="viewport-zoom-reset"
                onClick={() => applyViewZoom(1, true)}
                disabled={state.viewLocked}
                title="Reset zoom to 100% (Ctrl+0)"
              >
                {Math.round(currentZoom * 100)}%
              </button>
              <button
                type="button"
                className="zoom-btn"
                data-testid="viewport-zoom-in"
                onClick={() => applyViewZoom(currentZoom * 1.2)}
                disabled={state.viewLocked || currentZoom >= zoomLimits.max - 1e-6}
                title="Zoom in (Ctrl++ or Ctrl+wheel up)"
                aria-label="Zoom in"
              >
                +
              </button>
            </div>
            <span className="chip-meta" data-testid="fps-chip">
              <i className="dot green" aria-hidden="true" /> {fps} fps preview
            </span>
          </div>
        </>
      )}

      {!hasSource && !webglError && (
        <div className="empty-dropzone" data-testid="empty-dropzone">
          <div className="dropzone-card">
            <div className="dropzone-icon dropzone-icon-brand" aria-hidden="true">
              <img src="/branding/fposer-icon.png" alt="" draggable={false} />
            </div>
            <h1>Drop a character illustration</h1>
            <p>
              PNG, JPG or WebP up to 8192 px. Your file stays on this device and is never uploaded. Drop two images to use the second as a
              custom depth map.
            </p>
            <div className="dropzone-actions">
              <button type="button" className="btn btn-primary" onClick={onOpenImage} data-testid="empty-open-image-btn">
                Open image
              </button>
              <button type="button" className="btn btn-secondary" onClick={onImportDepth} data-testid="empty-import-depth-btn">
                Import depth map
              </button>
            </div>
            <span className="dropzone-hint">
              <img src="/branding/project-file.png" alt="" className="project-file-icon" draggable={false} />
              Ctrl+O to open · or drag a .fposer project anywhere
            </span>
          </div>
        </div>
      )}

      {contextLost && (
        <div className="viewport-overlay-msg" role="alert" data-testid="context-lost-banner">
          <strong>WebGL context lost</strong>
          <span>The GPU context was interrupted. Rendering resumes automatically when the browser restores it.</span>
        </div>
      )}
      {webglError && (
        <div className="viewport-overlay-msg" role="alert">
          <strong>Viewport unavailable</strong>
          <span>{webglError} Import, project save and export of the exact front view still work.</span>
        </div>
      )}
    </main>
  );
}
