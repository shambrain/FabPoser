import type { OrbitSettings } from './orbitCamera';
import type { ShaderMode } from '../state/project';

export interface CameraPoseSnapshot {
  position: [number, number, number];
  target: [number, number, number];
  up: [number, number, number];
  fovDeg: number;
}

export interface TieflingViewSnapshot {
  mode: 'tiefling';
  /** The actual interpolated shader mouseDelta captured at lock time (not just the latest target). */
  mouseDelta: { x: number; y: number };
  parallax: {
    cameraMovement: number;
    focusDepth: number;
    sensitivity: number;
    sensitivityX: number;
    sensitivityY: number;
    offsetX: number;
    offsetY: number;
    edgePreservation: number;
    meshDepth: number;
    /** Picture zoom captured at lock time; absent in older snapshots = 1. */
    viewZoom?: number;
    /** Tiefling-compatible stereo settings captured at lock time (absent in older snapshots = full). */
    stereoMode?: 'full' | 'hsbs' | 'fsbs' | 'anaglyph';
    stereoStrength?: number;
    stereoSwapEyes?: boolean;
    shaderMode: ShaderMode;
  };
  /** Both eased eye shader states captured at lock time (absent in older snapshots = mono base). */
  stereoEyes?: {
    left: { x: number; y: number };
    right: { x: number; y: number };
  };
  exactFront: boolean;
  capturedAt: number;
}

export interface OrbitViewSnapshot {
  mode: 'orbit';
  orbit: OrbitSettings;
  /** Immutable camera transform at lock time; survives viewport resize. */
  pose: CameraPoseSnapshot;
  /** Viewport aspect at capture time, used to refit framing for other export aspects. */
  captureAspect?: number;
  exactFront: boolean;
  capturedAt: number;
}

export type ViewSnapshot = TieflingViewSnapshot | OrbitViewSnapshot;
