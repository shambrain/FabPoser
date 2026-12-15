import * as THREE from 'three';
import { buildDepthMesh, RENDER_QUALITY_RESOLUTION, type RenderQuality } from './depthMesh';
import { POINTER_EASING, easePointer, normalizePointer, parallaxTarget, type ParallaxMathSettings } from './tiefling-compat/parallaxMath';
import { TIEFLING_FRAGMENT_SHADER, TIEFLING_VERTEX_SHADER } from './tiefling-compat/shaders';
import { computeCameraPose, type OrbitSettings } from './orbitCamera';
import type { RawDepth } from '../lib/depth';
import type { SourceAsset } from '../state/project';

export const TIEFLING_FOV = 45;
/** Orbit camera uses the pure fit distance; mesh depth relief is compressed so
 *  near vertices never crowd the camera at close zoom while still producing a
 *  clearly visible parallax shift under orbit. */
export const ORBIT_DEPTH_Z_SCALE = 0.28;
const ORBIT_GAP_COLOR = 0xf5a524;

export interface ViewportFrameState {
  mode: 'tiefling' | 'orbit';
  exactFront: boolean;
  parallax: ParallaxMathSettings;
  orbit: OrbitSettings;
  idleMotion: boolean;
  renderQuality: RenderQuality;
  expansionRadius: number;
  meshKey: string;
}

export interface ViewportCallbacks {
  onFps?: (fps: number) => void;
  onContextLostChange?: (lost: boolean) => void;
  onOrbitDrag?: (dx: number, dy: number, button: number, modifiers: { shift: boolean; alt: boolean }) => void;
  onOrbitWheel?: (deltaY: number) => void;
  onDoubleClick?: () => void;
}

export interface ExportViewOptions {
  width: number;
  height: number;
  background: { type: 'transparent' } | { type: 'solid'; color: string };
}

function parseHexColor(hex: string): THREE.Color {
  // Raw sRGB byte passthrough: assign channel values without color-space
  // conversion so the cleared background matches the requested CSS hex exactly.
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  const n = m ? parseInt(m[1], 16) : 0;
  return new THREE.Color().setRGB(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255, THREE.LinearSRGBColorSpace);
}

function buildFlippedTextureData(rgba: Uint8Array, width: number, height: number): Uint8Array {
  const flipped = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const srcStart = y * width * 4;
    const dstStart = (height - 1 - y) * width * 4;
    flipped.set(rgba.subarray(srcStart, srcStart + width * 4), dstStart);
  }
  return flipped;
}

/**
 * Imperative Three.js viewport for both FabPoser renderers:
 *  - Tiefling Parallax: fixed perspective camera + dense depth mesh + shader
 *    displacement driven by eased pointer coordinates.
 *  - Orbitable 2.5D: a real perspective camera orbiting an explicit pivot,
 *    rendered from the same source texture and depth mesh.
 *  - Exact front: the React layer shows the untouched source; the engine
 *    clears to transparent.
 * Owns every GPU resource and disposes it on replacement, context loss and close.
 */
export class ViewportEngine {
  private container: HTMLElement;
  private callbacks: ViewportCallbacks;
  private renderer: THREE.WebGLRenderer | null = null;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(TIEFLING_FOV, 1, 0.05, 200);
  private sourceTexture: THREE.DataTexture | null = null;
  private sourceBundleKey = '';
  private geometry: THREE.BufferGeometry | null = null;
  private geometryKey = '';
  private meshAspect = 1;
  private tieflingMaterial: THREE.ShaderMaterial | null = null;
  private orbitMaterial: THREE.MeshBasicMaterial | null = null;
  private tieflingMesh: THREE.Mesh | null = null;
  private orbitMesh: THREE.Mesh | null = null;
  private flatMaterial: THREE.MeshBasicMaterial | null = null;
  private flatMesh: THREE.Mesh | null = null;
  private gapBacking: THREE.Mesh | null = null;
  private raf = 0;
  private disposed = false;
  private contextLost = false;
  private ro: ResizeObserver | null = null;
  private width = 1;
  private height = 1;
  private dpr = 1;
  private lastSource: SourceAsset | null = null;
  private lastFrameState: ViewportFrameState | null = null;
  private pointerTarget: { x: number; y: number } = { x: 0, y: 0 };
  private pointerCurrent: { x: number; y: number } = { x: 0, y: 0 };
  private normalizedPointer: { x: number; y: number } = { x: 0, y: 0 };
  private pointerActive = false;
  private lastPointerMoveTime = 0;
  private idleTime = 0;
  private lastFrameTime = 0;
  private fpsAccum = 0;
  private fpsFrames = 0;
  private fpsLastReport = 0;
  private frameDirty = true;
  private dragState: { button: number; lastX: number; lastY: number } | null = null;

  constructor(container: HTMLElement, callbacks: ViewportCallbacks = {}) {
    this.container = container;
    this.callbacks = callbacks;
    this.createRenderer();
    this.attachInput();
    if (typeof ResizeObserver !== 'undefined') {
      this.ro = new ResizeObserver(() => this.handleResize());
    }
    this.ro?.observe(container);
    this.handleResize();
    this.loop = this.loop.bind(this);
    this.raf = requestAnimationFrame(this.loop);
  }

  private createRenderer(): void {
    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      preserveDrawingBuffer: true,
      premultipliedAlpha: false,
      powerPreference: 'high-performance',
    });
    renderer.setClearColor(0x000000, 0);
    // Raw sRGB byte passthrough: no color-space conversion in shaders/materials,
    // so rendered pixels match the source bytes at zero displacement.
    renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.touchAction = 'none';
    renderer.domElement.dataset.fabposer = 'viewport-canvas';
    renderer.domElement.addEventListener('webglcontextlost', this.onContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', this.onContextRestored);
    this.container.appendChild(renderer.domElement);
    this.renderer = renderer;

    // Shared materials & meshes (geometry and texture are attached later).
    this.tieflingMaterial = new THREE.ShaderMaterial({
      vertexShader: TIEFLING_VERTEX_SHADER,
      fragmentShader: TIEFLING_FRAGMENT_SHADER,
      uniforms: {
        map: { value: null },
        uMouseDelta: { value: new THREE.Vector2(0, 0) },
        uFocusDepth: { value: 0.25 },
        uCameraMovement: { value: 0.25 },
        uSensitivity: { value: 1 },
        uMeshDepth: { value: 1 },
        uEdgePreservation: { value: 0.6 },
      },
      transparent: true,
      side: THREE.DoubleSide,
      depthTest: false,
      depthWrite: false,
      blending: THREE.NormalBlending,
    });
    this.orbitMaterial = new THREE.MeshBasicMaterial({
      map: null,
      transparent: true,
      side: THREE.DoubleSide,
      depthTest: true,
      depthWrite: true,
      alphaTest: 0,
      toneMapped: false,
    });
    this.tieflingMesh = new THREE.Mesh(new THREE.BufferGeometry(), this.tieflingMaterial);
    this.tieflingMesh.frustumCulled = false;
    this.tieflingMesh.visible = false;
    this.tieflingMesh.renderOrder = 1;
    this.orbitMesh = new THREE.Mesh(new THREE.BufferGeometry(), this.orbitMaterial);
    this.orbitMesh.frustumCulled = false;
    this.orbitMesh.visible = false;
    this.orbitMesh.renderOrder = 1;
    // Flat preview mesh: shows the source image immediately after import before
    // any depth map exists (no shader displacement, no fake parallax).
    this.flatMaterial = new THREE.MeshBasicMaterial({
      map: null,
      transparent: true,
      side: THREE.DoubleSide,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
    this.flatMesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.flatMaterial);
    this.flatMesh.visible = false;
    this.flatMesh.frustumCulled = false;
    this.flatMesh.renderOrder = 1;

    const backingGeo = new THREE.PlaneGeometry(1, 1);
    // Amber gap diagnostic: masked by the source alpha so transparent source
    // background stays transparent (checkerboard); only opaque source regions
    // exposed by orbit displacement (holes / shifted silhouettes) turn amber.
    const gapR = ((ORBIT_GAP_COLOR >> 16) & 255) / 255;
    const gapG = ((ORBIT_GAP_COLOR >> 8) & 255) / 255;
    const gapB = (ORBIT_GAP_COLOR & 255) / 255;
    const backingMat = new THREE.ShaderMaterial({
      uniforms: { map: { value: null } },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D map;
        varying vec2 vUv;
        void main() {
          float a = texture2D(map, vUv).a;
          if (a < 0.05) discard;
          gl_FragColor = vec4(${gapR.toFixed(4)}, ${gapG.toFixed(4)}, ${gapB.toFixed(4)}, 0.94);
        }
      `,
      transparent: true,
      depthTest: true,
      depthWrite: true,
      side: THREE.DoubleSide,
    });
    this.gapBacking = new THREE.Mesh(backingGeo, backingMat);
    this.gapBacking.visible = false;
    this.gapBacking.renderOrder = 0;
    this.scene.add(this.gapBacking, this.tieflingMesh, this.orbitMesh, this.flatMesh);
  }

  private onContextLost = (event: Event): void => {
    event.preventDefault();
    this.contextLost = true;
    this.callbacks.onContextLostChange?.(true);
  };

  private onContextRestored = (): void => {
    this.contextLost = false;
    this.callbacks.onContextLostChange?.(false);
    this.frameDirty = true;
  };

  private attachInput(): void {
    const el = this.container;
    el.addEventListener('pointermove', this.onPointerMove);
    el.addEventListener('pointerleave', this.onPointerLeave);
    el.addEventListener('pointerdown', this.onPointerDown);
    el.addEventListener('pointerup', this.onPointerUp);
    el.addEventListener('pointercancel', this.onPointerUp);
    el.addEventListener('wheel', this.onWheel, { passive: false });
    el.addEventListener('dblclick', this.onDoubleClick);
    el.addEventListener('contextmenu', this.onContextMenu);
  }

  private detachInput(): void {
    const el = this.container;
    el.removeEventListener('pointermove', this.onPointerMove);
    el.removeEventListener('pointerleave', this.onPointerLeave);
    el.removeEventListener('pointerdown', this.onPointerDown);
    el.removeEventListener('pointerup', this.onPointerUp);
    el.removeEventListener('pointercancel', this.onPointerUp);
    el.removeEventListener('wheel', this.onWheel);
    el.removeEventListener('dblclick', this.onDoubleClick);
    el.removeEventListener('contextmenu', this.onContextMenu);
  }

  private onContextMenu = (e: Event): void => {
    e.preventDefault();
  };

  private onPointerDown = (e: PointerEvent): void => {
    const state = this.lastFrameState;
    if (!state || state.exactFront || state.mode !== 'orbit') return;
    if (e.button !== 0 && e.button !== 1 && e.button !== 2) return;
    this.dragState = { button: e.button, lastX: e.clientX, lastY: e.clientY };
    try {
      this.container.setPointerCapture(e.pointerId);
    } catch {
      // ignore pointer capture failures
    }
    e.preventDefault();
  };

  private onPointerUp = (e: PointerEvent): void => {
    if (!this.dragState) return;
    this.dragState = null;
    try {
      this.container.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };

  private onPointerMove = (e: PointerEvent): void => {
    const state = this.lastFrameState;
    const rect = this.container.getBoundingClientRect();
    const norm = normalizePointer(e.clientX, e.clientY, rect);
    this.normalizedPointer = norm;
    this.pointerActive = true;
    this.lastPointerMoveTime = performance.now();
    if (state && state.mode === 'orbit' && !state.exactFront) {
      if (this.dragState) {
        const dx = e.clientX - this.dragState.lastX;
        const dy = e.clientY - this.dragState.lastY;
        this.dragState.lastX = e.clientX;
        this.dragState.lastY = e.clientY;
        this.callbacks.onOrbitDrag?.(dx, dy, this.dragState.button, { shift: e.shiftKey, alt: e.altKey });
      }
      return;
    }
    if (state && !state.exactFront) {
      this.pointerTarget = parallaxTarget(norm.x, norm.y, state.parallax);
    }
    this.frameDirty = true;
  };

  private onPointerLeave = (): void => {
    this.pointerActive = false;
  };

  private onWheel = (e: WheelEvent): void => {
    const state = this.lastFrameState;
    if (!state || state.mode !== 'orbit' || state.exactFront) return;
    e.preventDefault();
    this.callbacks.onOrbitWheel?.(e.deltaY);
  };

  private onDoubleClick = (): void => {
    this.callbacks.onDoubleClick?.();
  };

  private handleResize(): void {
    const w = Math.max(1, Math.floor(this.container.clientWidth));
    const h = Math.max(1, Math.floor(this.container.clientHeight));
    this.width = w;
    this.height = h;
    this.resizeRenderer();
    this.frameDirty = true;
  }

  private targetDpr(): number {
    const quality = this.lastFrameState?.renderQuality ?? 'high';
    const cap = quality === 'low' ? 1 : quality === 'medium' ? 1.5 : 2;
    return Math.min(Math.max(1, window.devicePixelRatio || 1), cap);
  }

  private resizeRenderer(): void {
    const renderer = this.renderer;
    if (!renderer) return;
    this.dpr = this.targetDpr();
    renderer.setPixelRatio(this.dpr);
    renderer.setSize(this.width, this.height, false);
  }

  setSource(source: SourceAsset | null): void {
    this.lastSource = source;
    const key = source ? `${source.sha256}` : '';
    if (key === this.sourceBundleKey) return;
    this.sourceBundleKey = key;
    this.disposeTexture();
    if (!source) return;
    this.setSourceTexture(source);
    this.frameDirty = true;
  }

  private setSourceTexture(source: SourceAsset): void {
    const flipped = buildFlippedTextureData(source.rgba, source.width, source.height);
    const texture = new THREE.DataTexture(flipped, source.width, source.height, THREE.RGBAFormat, THREE.UnsignedByteType);
    texture.colorSpace = THREE.NoColorSpace;
    texture.flipY = false;
    texture.magFilter = THREE.LinearFilter;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.generateMipmaps = true;
    texture.wrapS = THREE.ClampToEdgeWrapping;
    texture.wrapT = THREE.ClampToEdgeWrapping;
    texture.needsUpdate = true;
    this.sourceTexture = texture;
    this.sourceBundleKey = source.sha256;
    if (this.tieflingMaterial) this.tieflingMaterial.uniforms.map.value = texture;
    if (this.orbitMaterial) {
      this.orbitMaterial.map = texture;
      this.orbitMaterial.needsUpdate = true;
    }
    if (this.flatMaterial) {
      this.flatMaterial.map = texture;
      this.flatMaterial.needsUpdate = true;
    }
    if (this.gapBacking) {
      const gm = this.gapBacking.material as THREE.ShaderMaterial;
      gm.uniforms.map.value = texture;
    }
    this.meshAspect = source.width / source.height;
  }

  private disposeTexture(): void {
    if (this.sourceTexture) {
      this.sourceTexture.dispose();
      this.sourceTexture = null;
    }
  }

  /**
   * Update depth geometry. `meshKey` encodes everything that affects geometry
   * (depth dimensions/hash, quality, meshDepth) so unchanged frames are cheap.
   */
  setDepth(depth: RawDepth | null, meshKey: string, meshResolution: number): void {
    if (depth === null) {
      this.disposeGeometry();
      this.geometryKey = '';
      this.meshAspect = this.lastSource ? this.lastSource.width / this.lastSource.height : 1;
      this.frameDirty = true;
      return;
    }
    const key = `${meshKey}:${meshResolution}`;
    if (key === this.geometryKey) return;
    this.geometryKey = key;
    this.disposeGeometry();
    const data = buildDepthMesh({
      depth: depth.data,
      depthWidth: depth.width,
      depthHeight: depth.height,
      meshResolution,
      meshDepth: 1,
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(data.positions, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(data.uvs, 2));
    geo.setAttribute('depth', new THREE.BufferAttribute(data.depths, 1));
    geo.setIndex(new THREE.BufferAttribute(data.indices, 1));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0.5), Math.max(2, data.aspect + 1.5));
    this.geometry = geo;
    this.meshAspect = data.aspect;
    if (this.tieflingMesh) this.tieflingMesh.geometry = geo;
    if (this.orbitMesh) this.orbitMesh.geometry = geo;
    if (this.gapBacking) {
      // Gap diagnostic plate: flat rectangle matching the depth surface bounds.
      // It sits just behind the depth surface in orbit mode, so only regions
      // exposed by camera motion (holes / shifted silhouettes) turn amber.
      this.gapBacking.geometry.dispose();
      this.gapBacking.geometry = new THREE.PlaneGeometry(data.aspect, 1);
    }
    this.frameDirty = true;
  }

  private disposeGeometry(): void {
    if (this.geometry) {
      this.geometry.dispose();
      this.geometry = null;
    }
  }

  update(frameState: ViewportFrameState): void {
    const qualityChanged = !this.lastFrameState || this.lastFrameState.renderQuality !== frameState.renderQuality;
    this.lastFrameState = frameState;
    if (qualityChanged) this.resizeRenderer();
    this.frameDirty = true;
  }

  private applyFitForTiefling(aspect: number): void {
    const camera = this.camera;
    camera.fov = TIEFLING_FOV;
    camera.position.set(0, 0, 4);
    camera.up.set(0, 1, 0);
    camera.lookAt(0, 0, 0);
    camera.aspect = aspect;
    camera.updateProjectionMatrix();
    const visibleHeight = 2 * Math.tan(THREE.MathUtils.degToRad(TIEFLING_FOV / 2)) * 4;
    const visibleWidth = visibleHeight * aspect;
    const geometryAspect = this.geometry ? this.meshAspect : this.lastSource ? this.lastSource.width / this.lastSource.height : 1;
    const geometryHeight = 1;
    const scale = Math.min(visibleHeight / geometryHeight, visibleWidth / geometryAspect);
    if (this.tieflingMesh) this.tieflingMesh.scale.set(scale, scale, 1);
    if (this.flatMesh) {
      this.flatMesh.position.set(0, 0, 0);
      this.flatMesh.scale.set(geometryAspect * scale, scale, 1);
    }
    if (this.gapBacking) this.gapBacking.scale.set(scale, scale, 1);
  }

  private applyOrbitCamera(aspect: number, orbit: OrbitSettings, forExport = false): void {
    const geometryAspect = this.geometry ? this.meshAspect : this.lastSource ? this.lastSource.width / this.lastSource.height : 1;
    const pose = computeCameraPose(orbit, aspect, geometryAspect);
    const camera = this.camera;
    camera.fov = pose.fovDeg;
    camera.aspect = aspect;
    camera.position.set(pose.position[0], pose.position[1], pose.position[2]);
    camera.up.set(pose.up[0], pose.up[1], pose.up[2]);
    camera.lookAt(pose.target[0], pose.target[1], pose.target[2]);
    camera.updateProjectionMatrix();
    if (this.orbitMesh) this.orbitMesh.scale.set(1, 1, ORBIT_DEPTH_Z_SCALE);
    if (this.flatMesh) {
      this.flatMesh.position.set(0, 0, 0);
      this.flatMesh.scale.set(geometryAspect, 1, 1);
    }
    if (this.gapBacking) {
      void forExport;
      // Same transform as the depth mesh, pushed slightly behind z=0 so depth
      // surface vertices (z >= 0) render in front and holes reveal amber.
      this.gapBacking.quaternion.identity();
      this.gapBacking.position.set(0, 0, -0.04 * ORBIT_DEPTH_Z_SCALE);
      this.gapBacking.scale.set(1, 1, ORBIT_DEPTH_Z_SCALE);
    }
  }

  private hasSourceTexture(): boolean {
    return Boolean(this.lastFrameState && this.lastSource && this.sourceTexture);
  }

  private loop(now: number): void {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    if (this.contextLost) return;
    const renderer = this.renderer;
    const state = this.lastFrameState;
    if (!renderer || !state) return;
    const dt = this.lastFrameTime ? Math.min(0.1, (now - this.lastFrameTime) / 1000) : 1 / 60;
    this.lastFrameTime = now;

    if (!state.exactFront && state.mode === 'tiefling') {
      // Idle motion: only when explicitly enabled; synthesizes a slow pointer path.
      if (state.idleMotion && now - this.lastPointerMoveTime > 1200) {
        this.idleTime += dt;
        const speed = this.idleTime * 0.55;
        this.pointerTarget = parallaxTarget(Math.sin(speed), Math.cos(speed * 0.7) * 0.6, state.parallax);
      } else if (this.pointerActive) {
        this.pointerTarget = parallaxTarget(this.normalizedPointer.x, this.normalizedPointer.y, state.parallax);
      } else {
        // Pointer is outside the viewport: return to neutral center.
        this.pointerTarget = parallaxTarget(0, 0, state.parallax);
      }
      this.pointerCurrent = easePointer(this.pointerCurrent, this.pointerTarget, POINTER_EASING);
    }

    const hasSource = this.hasSourceTexture();
    const depthRenderable = hasSource && Boolean(this.geometry);
    const flatRenderable = hasSource && !this.geometry;
    const renderable = depthRenderable || flatRenderable;
    const exact = state.exactFront;
    if (this.flatMesh) {
      this.flatMesh.visible = flatRenderable && !exact;
    }
    if (this.tieflingMesh && this.tieflingMaterial) {
      this.tieflingMesh.visible = depthRenderable && !exact && state.mode === 'tiefling';
      const u = this.tieflingMaterial.uniforms;
      (u.uMouseDelta.value as THREE.Vector2).set(this.pointerCurrent.x, this.pointerCurrent.y);
      u.uFocusDepth.value = state.parallax.focusDepth;
      u.uCameraMovement.value = state.parallax.cameraMovement;
      u.uSensitivity.value = state.parallax.sensitivity;
      u.uMeshDepth.value = state.parallax.meshDepth;
      u.uEdgePreservation.value = state.parallax.edgePreservation;
    }
    if (this.orbitMesh) {
      this.orbitMesh.visible = depthRenderable && !exact && state.mode === 'orbit';
    }
    if (this.gapBacking) {
      this.gapBacking.visible = depthRenderable && !exact && state.mode === 'orbit' && state.orbit.gapOverlay;
    }

    if (renderable && !exact) {
      if (state.mode === 'tiefling') {
        this.applyFitForTiefling(this.width / this.height);
      } else {
        this.applyOrbitCamera(this.width / this.height, state.orbit);
      }
    }
    renderer.setClearColor(0x000000, 0);
    renderer.render(this.scene, this.camera);

    // FPS reporting (EMA per second) only while the engine is active.
    this.fpsAccum += dt;
    this.fpsFrames++;
    if (now - this.fpsLastReport > 500) {
      if (this.fpsAccum > 0 && this.callbacks.onFps) {
        const fps = this.fpsFrames / this.fpsAccum;
        if (Number.isFinite(fps)) this.callbacks.onFps(Math.round(fps));
      }
      this.fpsAccum = 0;
      this.fpsFrames = 0;
      this.fpsLastReport = now;
    }
    void this.frameDirty;
  }

  /**
   * Render the current view at export dimensions to a PNG blob directly from
   * the WebGL canvas (no checkerboard or UI overlay), restoring viewport state.
   */
  async exportCurrentView(options: ExportViewOptions): Promise<Blob> {
    const renderer = this.renderer;
    const state = this.lastFrameState;
    if (!renderer || !state) throw new Error('Renderer is not ready.');
    if (!this.hasSourceTexture()) throw new Error('No image loaded.');
    if (state.exactFront) throw new Error('Exact front view is exported via the pixel-exact path.');
    const width = Math.max(1, Math.floor(options.width));
    const height = Math.max(1, Math.floor(options.height));
    if (width > 16384 || height > 16384 || width * height > 64_000_000) throw new Error('Export dimensions exceed limits.');

    const prevDpr = this.dpr;
    const prevAspect = this.camera.aspect;
    const prevBackingVisible = this.gapBacking?.visible ?? false;
    const prevTieflingVisible = this.tieflingMesh?.visible ?? false;
    const prevOrbitVisible = this.orbitMesh?.visible ?? false;
    const prevFlatVisible = this.flatMesh?.visible ?? false;

    try {
      // Render at exact output pixel size with DPR 1.
      renderer.setPixelRatio(1);
      renderer.setSize(width, height, false);
      if (this.gapBacking) this.gapBacking.visible = false;
      const aspect = width / height;
      const hasDepthGeometry = Boolean(this.geometry);
      if (this.flatMesh) this.flatMesh.visible = !hasDepthGeometry;
      if (state.mode === 'tiefling' || !hasDepthGeometry) {
        if (this.orbitMesh) this.orbitMesh.visible = false;
        if (this.tieflingMesh) this.tieflingMesh.visible = state.mode === 'tiefling' && hasDepthGeometry;
        if (hasDepthGeometry) this.applyFitForTiefling(aspect);
        else this.applyFitForTiefling(aspect);
      } else {
        if (this.tieflingMesh) this.tieflingMesh.visible = false;
        if (this.orbitMesh) this.orbitMesh.visible = hasDepthGeometry;
        this.applyOrbitCamera(aspect, state.orbit, true);
      }
      if (options.background.type === 'transparent') {
        renderer.setClearColor(0x000000, 0);
      } else {
        const c = parseHexColor(options.background.color);
        renderer.setClearColor(c, 1);
      }
      renderer.render(this.scene, this.camera);
      const canvas = renderer.domElement;
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
      if (!blob) throw new Error('Canvas PNG encoding failed.');
      return blob;
    } finally {
      // Restore viewport rendering state.
      renderer.setPixelRatio(prevDpr);
      renderer.setSize(this.width, this.height, false);
      this.camera.aspect = prevAspect;
      if (this.gapBacking) this.gapBacking.visible = prevBackingVisible;
      if (this.tieflingMesh) this.tieflingMesh.visible = prevTieflingVisible;
      if (this.orbitMesh) this.orbitMesh.visible = prevOrbitVisible;
      if (this.flatMesh) this.flatMesh.visible = prevFlatVisible;
      renderer.setClearColor(0x000000, 0);
      this.frameDirty = true;
    }
  }

  /** Reset the eased pointer to neutral (used by exact/front reset shortcuts). */
  resetPointer(): void {
    this.pointerTarget = { x: 0, y: 0 };
    this.pointerCurrent = { x: 0, y: 0 };
    this.normalizedPointer = { x: 0, y: 0 };
    this.pointerActive = false;
    this.frameDirty = true;
  }

  getPointerState(): { current: { x: number; y: number }; target: { x: number; y: number } } {
    return { current: { ...this.pointerCurrent }, target: { ...this.pointerTarget } };
  }

  getDebugInfo(): { gear: string; width: number; height: number; dpr: number; geometryKey: string; meshAspect: number } {
    const gl = this.renderer?.getContext();
    let rendererName = 'webgl';
    if (gl) {
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      rendererName = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : 'webgl';
    }
    return {
      gear: rendererName,
      width: this.width,
      height: this.height,
      dpr: this.dpr,
      geometryKey: this.geometryKey,
      meshAspect: this.meshAspect,
    };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.detachInput();
    this.ro?.disconnect();
    this.ro = null;
    this.disposeGeometry();
    this.disposeTexture();
    if (this.tieflingMesh) {
      this.tieflingMesh.geometry = new THREE.BufferGeometry();
    }
    this.tieflingMaterial?.dispose();
    this.orbitMaterial?.dispose();
    if (this.flatMesh) {
      this.flatMesh.geometry.dispose();
      this.flatMaterial?.dispose();
    }
    if (this.gapBacking) {
      this.gapBacking.geometry.dispose();
      (this.gapBacking.material as THREE.Material).dispose();
    }
    const renderer = this.renderer;
    if (renderer) {
      renderer.domElement.removeEventListener('webglcontextlost', this.onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', this.onContextRestored);
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
    }
    this.renderer = null;
    this.scene.clear();
  }
}

export function meshResolutionForQuality(q: RenderQuality): number {
  return RENDER_QUALITY_RESOLUTION[q];
}
