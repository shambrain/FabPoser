import * as THREE from 'three';
import { buildDepthMesh, RENDER_QUALITY_RESOLUTION, type DepthMeshData, type RenderQuality } from './depthMesh';
import { POINTER_EASING, easePointer, normalizePointer, parallaxTarget, type ParallaxMathSettings } from './tiefling-compat/parallaxMath';
import { TIEFLING_FRAGMENT_SHADER, TIEFLING_VERTEX_SHADER } from './tiefling-compat/shaders';
import { computeCameraPose, fitDistance, type OrbitSettings } from './orbitCamera';
import type { CameraPoseSnapshot, OrbitViewSnapshot, TieflingViewSnapshot, ViewSnapshot } from './viewSnapshot';
import type { RawDepth } from '../lib/depth';
import type { ShaderMode, SourceAsset } from '../state/project';
import {
  resolveStereoEyeDeltas,
  stereoEyeDeltas,
  stereoOutputDimensions,
  stereoSettingsFromParallax,
  type StereoDisplayMode,
  type StereoEyeDeltas,
  type StereoSettings,
} from './stereo';

export const TIEFLING_FOV = 45;
/** Orbit camera uses the pure fit distance; mesh depth relief is compressed so
 *  near vertices never crowd the camera at close zoom while still producing a
 *  clearly visible parallax shift under orbit. */
export const ORBIT_DEPTH_Z_SCALE = 0.28;
const ORBIT_GAP_COLOR = 0xf5a524;

export interface ViewportFrameState {
  mode: 'tiefling' | 'orbit';
  exactFront: boolean;
  parallax: ParallaxMathSettings & {
    shaderMode?: ShaderMode;
    viewZoom?: number;
    stereoMode?: StereoDisplayMode;
    stereoStrength?: number;
    stereoSwapEyes?: boolean;
  };
  orbit: OrbitSettings;
  idleMotion: boolean;
  renderQuality: RenderQuality;
  expansionRadius: number;
  meshKey: string;
}

export interface ExportRenderOptions {
  width: number;
  height: number;
  format?: 'png' | 'jpeg' | 'webp';
  quality?: number;
  background: { type: 'transparent' } | { type: 'solid'; color: string };
}

export interface ViewportCallbacks {
  onFps?: (fps: number) => void;
  onContextLostChange?: (lost: boolean) => void;
  onOrbitDrag?: (dx: number, dy: number, button: number, modifiers: { shift: boolean; alt: boolean }) => void;
  onOrbitWheel?: (deltaY: number) => void;
  /** Tiefling / flat view wheel zoom (normalized deltaY, negative = zoom in). */
  onTieflingWheel?: (deltaY: number) => void;
  onDoubleClick?: () => void;
}

export interface ExportViewOptions {
  width: number;
  height: number;
  background: { type: 'transparent' } | { type: 'solid'; color: string };
}

const STEREO_COMPOSITE_VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

// Eye render targets contain premultiplied RGBA from NormalBlending over a
// transparent (or solid) clear. For anaglyph composition the red channel comes
// from the left eye and green+blue from the right eye in straight colour space,
// with union alpha; values are converted back to premultiplied before writing
// to the premultiplied-alpha drawing buffer (the browser un-premultiplies for
// the canvas and PNG encoder). NoBlending writes the values directly.
const STEREO_COMPOSITE_FRAGMENT = /* glsl */ `
  uniform sampler2D tLeft;
  uniform sampler2D tRight;
  uniform float uAnaglyph;
  varying vec2 vUv;
  void main() {
    if (uAnaglyph > 0.5) {
      vec4 L = texture2D(tLeft, vUv);
      vec4 R = texture2D(tRight, vUv);
      float la = L.a;
      float ra = R.a;
      float a = max(la, ra);
      if (a <= 0.0001) discard;
      vec3 lStraight = la > 0.0001 ? L.rgb / la : vec3(0.0);
      vec3 rStraight = ra > 0.0001 ? R.rgb / ra : vec3(0.0);
      vec3 straight = vec3(lStraight.r, rStraight.g, rStraight.b);
      gl_FragColor = vec4(straight * a, a);
      return;
    }
    float lx = step(vUv.x, 0.5);
    vec2 uv = vec2(mix((vUv.x - 0.5) * 2.0, vUv.x * 2.0, lx), vUv.y);
    vec4 c = lx > 0.5 ? texture2D(tLeft, uv) : texture2D(tRight, uv);
    if (c.a <= 0.0001) discard;
    gl_FragColor = c;
  }
`;

function createStereoCompositeMesh(): THREE.Mesh {
  const material = new THREE.ShaderMaterial({
    uniforms: {
      tLeft: { value: null },
      tRight: { value: null },
      uAnaglyph: { value: 0 },
    },
    vertexShader: STEREO_COMPOSITE_VERTEX,
    fragmentShader: STEREO_COMPOSITE_FRAGMENT,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    blending: THREE.NoBlending,
    toneMapped: false,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  mesh.frustumCulled = false;
  return mesh;
}

function makeEyeTarget(width: number, height: number): THREE.WebGLRenderTarget {
  const target = new THREE.WebGLRenderTarget(Math.max(1, Math.floor(width)), Math.max(1, Math.floor(height)), {
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    format: THREE.RGBAFormat,
    type: THREE.UnsignedByteType,
    depthBuffer: false,
    stencilBuffer: false,
    generateMipmaps: false,
  });
  target.texture.colorSpace = THREE.NoColorSpace;
  return target;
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
  private meshData: DepthMeshData | null = null;
  private lockedSnapshot: ViewSnapshot | null = null;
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
  private compositeScene = new THREE.Scene();
  private compositeCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private compositeMesh: THREE.Mesh | null = null;
  private liveEyeLeft: THREE.WebGLRenderTarget | null = null;
  private liveEyeRight: THREE.WebGLRenderTarget | null = null;
  private liveEyeKey = '';
  private drawSize = new THREE.Vector2();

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
      // Blending writes premultiplied RGB into the framebuffer; telling the
      // browser the backing store is premultiplied lets it un-premultiply
      // correctly for compositing and PNG encoding (preserves edge colours).
      premultipliedAlpha: true,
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
        uShaderMode: { value: 0 },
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
    this.compositeMesh = createStereoCompositeMesh();
    this.compositeMesh.visible = false;
    this.compositeScene.add(this.compositeMesh);
  }

  private disposeLiveStereo(): void {
    this.liveEyeLeft?.dispose();
    this.liveEyeRight?.dispose();
    this.liveEyeLeft = null;
    this.liveEyeRight = null;
    this.liveEyeKey = '';
  }

  private ensureLiveStereo(key: string, eyeW: number, eyeH: number): void {
    if (this.liveEyeLeft && this.liveEyeRight && this.liveEyeKey === key) return;
    this.disposeLiveStereo();
    this.liveEyeLeft = makeEyeTarget(eyeW, eyeH);
    this.liveEyeRight = makeEyeTarget(eyeW, eyeH);
    this.liveEyeKey = key;
  }

  private setTieflingUniformForEye(eyeDelta: { x: number; y: number }, parallax: ViewportFrameState['parallax']): void {
    const mat = this.tieflingMaterial;
    if (!mat) return;
    const u = mat.uniforms;
    (u.uMouseDelta.value as THREE.Vector2).set(eyeDelta.x, eyeDelta.y);
    u.uFocusDepth.value = parallax.focusDepth;
    u.uCameraMovement.value = parallax.cameraMovement;
    u.uSensitivity.value = parallax.sensitivity;
    u.uMeshDepth.value = parallax.meshDepth;
    u.uEdgePreservation.value = parallax.edgePreservation;
    u.uShaderMode.value = parallax.shaderMode === 'enhanced' ? 1 : 0;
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
    if (!state || this.lockedSnapshot || state.exactFront || state.mode !== 'orbit') return;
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
    if (this.lockedSnapshot) return; // frozen view ignores steering/drag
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
    if (!state || this.lockedSnapshot || state.exactFront) return;
    // Normalize line/page deltas so wheel zoom feels identical across mice and trackpads.
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? Math.max(1, this.height) : 1;
    const deltaY = Math.max(-720, Math.min(720, (Number.isFinite(e.deltaY) ? e.deltaY : 0) * unit));
    if (deltaY === 0) return;
    e.preventDefault();
    if (state.mode === 'orbit') this.callbacks.onOrbitWheel?.(deltaY);
    else if (state.mode === 'tiefling') this.callbacks.onTieflingWheel?.(deltaY);
  };

  private onDoubleClick = (): void => {
    if (this.lockedSnapshot) return;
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
    this.disposeLiveStereo();
  }

  setSource(source: SourceAsset | null, sceneRevisionKey = ''): void {
    this.lastSource = source;
    const key = source ? `${source.sha256}:${sceneRevisionKey}` : '';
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
  setDepth(depth: RawDepth | null, meshKey: string, meshResolution: number, tieflingSmoothing = false): void {
    if (depth === null) {
      this.disposeGeometry();
      this.geometryKey = '';
      this.meshAspect = this.lastSource ? this.lastSource.width / this.lastSource.height : 1;
      this.frameDirty = true;
      return;
    }
    const key = `${meshKey}:${meshResolution}:s${tieflingSmoothing ? 1 : 0}`;
    if (key === this.geometryKey) return;
    this.geometryKey = key;
    this.disposeGeometry();
    const data = buildDepthMesh({
      depth: depth.data,
      depthWidth: depth.width,
      depthHeight: depth.height,
      meshResolution,
      meshDepth: 1,
      tieflingSmoothing,
    });
    this.meshData = data;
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
    this.meshData = null;
  }

  update(frameState: ViewportFrameState): void {
    const qualityChanged = !this.lastFrameState || this.lastFrameState.renderQuality !== frameState.renderQuality;
    this.lastFrameState = frameState;
    if (qualityChanged) this.resizeRenderer();
    this.frameDirty = true;
  }

  private applyFitForTiefling(aspect: number, viewZoom = 1): void {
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
    const zoom = Number.isFinite(viewZoom) ? Math.max(0.25, Math.min(8, viewZoom)) : 1;
    const scale = Math.min(visibleHeight / geometryHeight, visibleWidth / geometryAspect) * zoom;
    if (this.tieflingMesh) this.tieflingMesh.scale.set(scale, scale, 1);
    if (this.flatMesh) {
      this.flatMesh.position.set(0, 0, 0);
      this.flatMesh.scale.set(geometryAspect * scale, scale, 1);
    }
    if (this.gapBacking) this.gapBacking.scale.set(scale, scale, 1);
  }

  /** Refit a frozen orbit pose for a different output/viewport aspect without changing yaw/pitch/roll/zoom/pan/FOV. */
  private orientedOrbitPose(
    pose: CameraPoseSnapshot,
    captureAspect: number | undefined,
    targetAspect: number,
    imageAspect: number,
  ): CameraPoseSnapshot {
    if (!captureAspect || !Number.isFinite(captureAspect) || Math.abs(captureAspect - targetAspect) < 1e-4) return pose;
    const k = fitDistance(pose.fovDeg, targetAspect, imageAspect) / fitDistance(pose.fovDeg, captureAspect, imageAspect);
    if (!Number.isFinite(k) || k <= 0) return pose;
    const t = pose.target;
    return {
      ...pose,
      position: [t[0] + (pose.position[0] - t[0]) * k, t[1] + (pose.position[1] - t[1]) * k, t[2] + (pose.position[2] - t[2]) * k],
    };
  }

  private applyOrbitPose(pose: CameraPoseSnapshot, aspect: number): void {
    const camera = this.camera;
    camera.fov = pose.fovDeg;
    camera.aspect = aspect;
    camera.position.set(pose.position[0], pose.position[1], pose.position[2]);
    camera.up.set(pose.up[0], pose.up[1], pose.up[2]);
    camera.lookAt(pose.target[0], pose.target[1], pose.target[2]);
    camera.updateProjectionMatrix();
    if (this.orbitMesh) this.orbitMesh.scale.set(1, 1, ORBIT_DEPTH_Z_SCALE);
    const geometryAspect = this.geometry ? this.meshAspect : this.lastSource ? this.lastSource.width / this.lastSource.height : 1;
    if (this.flatMesh) {
      this.flatMesh.position.set(0, 0, 0);
      this.flatMesh.scale.set(geometryAspect, 1, 1);
    }
    if (this.gapBacking) {
      // Same transform as the depth mesh, pushed slightly behind z=0 so depth
      // surface vertices (z >= 0) render in front and holes reveal amber.
      this.gapBacking.quaternion.identity();
      this.gapBacking.position.set(0, 0, -0.04 * ORBIT_DEPTH_Z_SCALE);
      this.gapBacking.scale.set(1, 1, ORBIT_DEPTH_Z_SCALE);
    }
  }

  private applyOrbitCamera(aspect: number, orbit: OrbitSettings): void {
    const geometryAspect = this.geometry ? this.meshAspect : this.lastSource ? this.lastSource.width / this.lastSource.height : 1;
    const pose = computeCameraPose(orbit, aspect, geometryAspect);
    this.applyOrbitPose({ position: pose.position, target: pose.target, up: pose.up, fovDeg: pose.fovDeg }, aspect);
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
    const lock = this.lockedSnapshot;
    const effectiveMode = lock ? lock.mode : state.mode;
    const exact = lock ? lock.exactFront : state.exactFront;

    if (!lock && !exact && state.mode === 'tiefling') {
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
    if (this.flatMesh) {
      this.flatMesh.visible = flatRenderable && !exact;
    }
    if (this.tieflingMesh && this.tieflingMaterial) {
      this.tieflingMesh.visible = depthRenderable && !exact && effectiveMode === 'tiefling';
      const u = this.tieflingMaterial.uniforms;
      if (lock && lock.mode === 'tiefling') {
        (u.uMouseDelta.value as THREE.Vector2).set(lock.mouseDelta.x, lock.mouseDelta.y);
        u.uFocusDepth.value = lock.parallax.focusDepth;
        u.uCameraMovement.value = lock.parallax.cameraMovement;
        u.uSensitivity.value = lock.parallax.sensitivity;
        u.uMeshDepth.value = lock.parallax.meshDepth;
        u.uEdgePreservation.value = lock.parallax.edgePreservation;
        u.uShaderMode.value = lock.parallax.shaderMode === 'enhanced' ? 1 : 0;
      } else {
        (u.uMouseDelta.value as THREE.Vector2).set(this.pointerCurrent.x, this.pointerCurrent.y);
        u.uFocusDepth.value = state.parallax.focusDepth;
        u.uCameraMovement.value = state.parallax.cameraMovement;
        u.uSensitivity.value = state.parallax.sensitivity;
        u.uMeshDepth.value = state.parallax.meshDepth;
        u.uEdgePreservation.value = state.parallax.edgePreservation;
        u.uShaderMode.value = state.parallax.shaderMode === 'enhanced' ? 1 : 0;
      }
    }
    if (this.orbitMesh) {
      this.orbitMesh.visible = depthRenderable && !exact && effectiveMode === 'orbit';
    }
    const orbitSettings = lock && lock.mode === 'orbit' ? lock.orbit : state.orbit;
    if (this.gapBacking) {
      this.gapBacking.visible = depthRenderable && !exact && effectiveMode === 'orbit' && orbitSettings.gapOverlay;
    }

    const tieflingParallax = lock && lock.mode === 'tiefling' ? lock.parallax : state.parallax;
    const stereo: StereoSettings =
      lock && lock.mode === 'tiefling' ? stereoSettingsFromParallax(lock.parallax) : stereoSettingsFromParallax(state.parallax);
    const baseAspect = this.width / this.height;
    // Stereo is a presentation of the Tiefling depth-surface renderer: without
    // a depth mesh there is no parallax to separate, so stay on the mono flat path.
    const stereoActive = effectiveMode === 'tiefling' && !exact && depthRenderable && stereo.displayMode !== 'full';
    let eyeDeltas: StereoEyeDeltas | null = null;
    if (stereoActive) {
      if (lock && lock.mode === 'tiefling') {
        eyeDeltas = resolveStereoEyeDeltas(lock.mouseDelta, lock.parallax, lock.stereoEyes);
      } else {
        eyeDeltas = stereoEyeDeltas(this.pointerCurrent, state.parallax);
      }
    }

    if (renderable && !exact) {
      if (effectiveMode === 'tiefling') {
        const tieflingZoom = lock && lock.mode === 'tiefling' ? (lock.parallax.viewZoom ?? 1) : (state.parallax.viewZoom ?? 1);
        this.applyFitForTiefling(baseAspect, tieflingZoom);
      } else {
        if (lock && lock.mode === 'orbit') {
          const aspect = this.width / this.height;
          const imgAspect = this.geometry ? this.meshAspect : this.lastSource ? this.lastSource.width / this.lastSource.height : 1;
          this.applyOrbitPose(this.orientedOrbitPose(lock.pose, lock.captureAspect, aspect, imgAspect), aspect);
        } else {
          this.applyOrbitCamera(this.width / this.height, state.orbit);
        }
      }
    }

    if (stereoActive && eyeDeltas && this.compositeMesh && renderer) {
      renderer.getDrawingBufferSize(this.drawSize);
      const pixelW = Math.max(1, Math.floor(this.drawSize.x));
      const pixelH = Math.max(1, Math.floor(this.drawSize.y));
      let eyeW: number;
      let eyeH: number;
      let quadScaleX = 1;
      let quadScaleY = 1;
      if (stereo.displayMode === 'hsbs') {
        eyeW = Math.max(1, Math.floor(pixelW / 2));
        eyeH = pixelH;
      } else if (stereo.displayMode === 'fsbs') {
        // Fit the 2× full-resolution combined image into the live viewport at
        // half scale on both axes; no squeezing/clipping in the preview.
        eyeW = Math.max(1, Math.floor(pixelW / 2));
        eyeH = Math.max(1, Math.floor(pixelH / 2));
        quadScaleX = 1;
        quadScaleY = 0.5;
      } else {
        eyeW = pixelW;
        eyeH = pixelH;
      }
      this.ensureLiveStereo(`${stereo.displayMode}:${eyeW}x${eyeH}`, eyeW, eyeH);
      const leftTarget = this.liveEyeLeft!;
      const rightTarget = this.liveEyeRight!;
      const drawEye = (target: THREE.WebGLRenderTarget, delta: { x: number; y: number }) => {
        if (this.tieflingMesh?.visible) this.setTieflingUniformForEye(delta, tieflingParallax);
        renderer.setRenderTarget(target);
        renderer.setScissorTest(false);
        renderer.setClearColor(0x000000, 0);
        renderer.clear();
        renderer.render(this.scene, this.camera);
      };
      drawEye(leftTarget, eyeDeltas.left);
      drawEye(rightTarget, eyeDeltas.right);
      renderer.setRenderTarget(null);
      renderer.setScissorTest(false);
      renderer.setClearColor(0x000000, 0);
      renderer.clear();
      const compositeMaterial = this.compositeMesh.material as THREE.ShaderMaterial;
      compositeMaterial.uniforms.tLeft.value = leftTarget.texture;
      compositeMaterial.uniforms.tRight.value = rightTarget.texture;
      compositeMaterial.uniforms.uAnaglyph.value = stereo.displayMode === 'anaglyph' ? 1 : 0;
      this.compositeMesh.scale.set(quadScaleX, quadScaleY, 1);
      this.compositeMesh.position.set(0, 0, 0);
      this.compositeMesh.visible = true;
      renderer.render(this.compositeScene, this.compositeCamera);
      this.compositeMesh.visible = false;
    } else {
      renderer.setRenderTarget(null);
      renderer.setScissorTest(false);
      renderer.setClearColor(0x000000, 0);
      renderer.render(this.scene, this.camera);
    }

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
   * Capture the actual rendered pose at this moment: for Tiefling Parallax the
   * interpolated shader pointer state (not just the target), for Orbitable 2.5D
   * the concrete camera transform. Locking stores this immutable snapshot.
   */
  captureViewSnapshot(): ViewSnapshot | null {
    const state = this.lastFrameState;
    if (!state || !this.lastSource) return null;
    if (state.mode === 'tiefling') {
      const p = state.parallax;
      const stereo = stereoSettingsFromParallax(p);
      const stereoEyes = stereoEyeDeltas(this.pointerCurrent, p);
      const snap: TieflingViewSnapshot = {
        mode: 'tiefling',
        mouseDelta: { x: this.pointerCurrent.x, y: this.pointerCurrent.y },
        parallax: {
          cameraMovement: p.cameraMovement,
          focusDepth: p.focusDepth,
          sensitivity: p.sensitivity,
          sensitivityX: p.sensitivityX,
          sensitivityY: p.sensitivityY,
          offsetX: p.offsetX,
          offsetY: p.offsetY,
          edgePreservation: p.edgePreservation,
          meshDepth: p.meshDepth,
          viewZoom: Math.max(0.25, Math.min(8, Number.isFinite(p.viewZoom) ? (p.viewZoom as number) : 1)),
          stereoMode: stereo.displayMode,
          stereoStrength: stereo.strength,
          stereoSwapEyes: stereo.swapEyes,
          shaderMode: p.shaderMode ?? 'tiefling-compat',
        },
        stereoEyes,
        exactFront: state.exactFront,
        capturedAt: Date.now(),
      };
      return snap;
    }
    const aspect = this.width / this.height;
    const imageAspect = this.geometry ? this.meshAspect : this.lastSource.width / this.lastSource.height;
    const pose = computeCameraPose(state.orbit, aspect, imageAspect);
    const snap: OrbitViewSnapshot = {
      mode: 'orbit',
      orbit: { ...state.orbit },
      pose: { position: pose.position, target: pose.target, up: pose.up, fovDeg: pose.fovDeg },
      captureAspect: aspect,
      exactFront: state.exactFront,
      capturedAt: Date.now(),
    };
    return snap;
  }

  /** Lock rendering to an immutable snapshot, or clear it to resume live steering. */
  setViewLock(snapshot: ViewSnapshot | null): void {
    const wasLocked = this.lockedSnapshot !== null;
    this.lockedSnapshot = snapshot;
    if (wasLocked && snapshot === null) {
      // Resume smoothly from the frozen state: keep pointerCurrent so easing continues
      // from the locked pose instead of jumping to a new target.
      this.dragState = null;
      this.frameDirty = true;
    }
  }

  /**
   * Render an immutable snapshot with a dedicated, isolated offscreen
   * WebGLRenderer. The live viewport renderer, camera and canvas are never
   * resized or mutated, and every temporary GPU resource is released in finally.
   */
  async exportSnapshot(snapshot: ViewSnapshot, options: ExportRenderOptions): Promise<Blob> {
    if (!this.lastSource) throw new Error('No image loaded.');
    const width = Math.max(1, Math.floor(options.width));
    const height = Math.max(1, Math.floor(options.height));
    if (width > 8192 || height > 8192 || width * height > 32_000_000)
      throw new Error('Export dimensions exceed limits (max 8192 px / 32 MP).');
    const format = options.format ?? 'png';
    const mime = format === 'jpeg' ? 'image/jpeg' : format === 'webp' ? 'image/webp' : 'image/png';
    const quality = Math.max(0.05, Math.min(1, options.quality ?? 1));
    const background =
      format === 'jpeg' && options.background.type === 'transparent' ? { type: 'solid' as const, color: '#ffffff' } : options.background;
    // Never emit two identical flat eyes if no depth mesh is available; stereo
    // requires the Tiefling depth surface, otherwise export stays mono Full.
    const stereoMode: StereoDisplayMode =
      snapshot.mode === 'tiefling' && !snapshot.exactFront && this.meshData ? (snapshot.parallax.stereoMode ?? 'full') : 'full';
    const stereoDims = stereoOutputDimensions(stereoMode, width, height);
    const stereoActive = stereoMode !== 'full';
    const outWidth = stereoActive ? stereoDims.combinedWidth : width;
    const outHeight = stereoActive ? stereoDims.combinedHeight : height;
    if (outWidth > 8192 || outHeight > 8192 || outWidth * outHeight > 32_000_000)
      throw new Error(
        `Stereo export ${outWidth}×${outHeight} exceeds limits (max 8192 px / 32 MP). Use a smaller base width or FSBS/HSBS mode.`,
      );

    const canvas = document.createElement('canvas');
    canvas.width = outWidth;
    canvas.height = outHeight;
    let renderer: THREE.WebGLRenderer | null = null;
    let geometry: THREE.BufferGeometry | null = null;
    let material: THREE.Material | null = null;
    let texture: THREE.DataTexture | null = null;
    let flatGeo: THREE.BufferGeometry | null = null;
    let eyeLeft: THREE.WebGLRenderTarget | null = null;
    let eyeRight: THREE.WebGLRenderTarget | null = null;
    let compositeMesh: THREE.Mesh | null = null;
    try {
      renderer = new THREE.WebGLRenderer({
        canvas,
        antialias: true,
        alpha: true,
        preserveDrawingBuffer: true,
        premultipliedAlpha: true,
        powerPreference: 'high-performance',
      });
      renderer.setPixelRatio(1);
      renderer.setSize(outWidth, outHeight, false);
      renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
      renderer.toneMapping = THREE.NoToneMapping;
      const gl = renderer.getContext();
      const maxRb = Number(gl.getParameter(gl.MAX_RENDERBUFFER_SIZE)) || 0;
      const maxTex = Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)) || 0;
      const maxVp = gl.getParameter(gl.MAX_VIEWPORT_DIMS) as Int32Array | null;
      const maxVpW = maxVp ? Number(maxVp[0]) : maxRb;
      const maxVpH = maxVp ? Number(maxVp[1]) : maxRb;
      if (
        (maxRb && (outWidth > maxRb || outHeight > maxRb)) ||
        (maxTex && (outWidth > maxTex || outHeight > maxTex)) ||
        outWidth > maxVpW ||
        outHeight > maxVpH
      ) {
        throw new Error(`Export ${width}×${height} exceeds this GPU's render limits (${Math.max(maxVpW, maxRb)} px).`);
      }
      if (stereoActive && maxTex && (stereoDims.eyeWidth > maxTex || stereoDims.eyeHeight > maxTex)) {
        throw new Error(`Stereo eye target ${stereoDims.eyeWidth}×${stereoDims.eyeHeight} exceeds this GPU's texture limit.`);
      }
      const clearColor = background.type === 'transparent' ? 0x000000 : parseHexColor(background.color);
      const clearAlpha = background.type === 'transparent' ? 0 : 1;
      renderer.setClearColor(clearColor, clearAlpha);

      const src = this.lastSource;
      texture = new THREE.DataTexture(
        buildFlippedTextureData(src.rgba, src.width, src.height),
        src.width,
        src.height,
        THREE.RGBAFormat,
        THREE.UnsignedByteType,
      );
      texture.colorSpace = THREE.NoColorSpace;
      texture.flipY = false;
      texture.magFilter = THREE.LinearFilter;
      texture.minFilter = THREE.LinearMipmapLinearFilter;
      texture.generateMipmaps = true;
      texture.wrapS = THREE.ClampToEdgeWrapping;
      texture.wrapT = THREE.ClampToEdgeWrapping;
      texture.needsUpdate = true;

      const scene = new THREE.Scene();
      const aspect = width / height;
      const camera = new THREE.PerspectiveCamera(TIEFLING_FOV, aspect, 0.05, 200);
      const depthData = this.meshData;
      const useFlat = snapshot.exactFront || !depthData;

      if (useFlat) {
        const srcAspect = src.width / src.height;
        flatGeo = new THREE.PlaneGeometry(1, 1);
        material = new THREE.MeshBasicMaterial({
          map: texture,
          transparent: true,
          side: THREE.DoubleSide,
          depthTest: false,
          depthWrite: false,
          toneMapped: false,
        });
        const mesh = new THREE.Mesh(flatGeo, material);
        camera.fov = TIEFLING_FOV;
        camera.position.set(0, 0, 4);
        camera.up.set(0, 1, 0);
        camera.lookAt(0, 0, 0);
        camera.aspect = aspect;
        camera.updateProjectionMatrix();
        const visH = 2 * Math.tan(THREE.MathUtils.degToRad(TIEFLING_FOV / 2)) * 4;
        const visW = visH * aspect;
        const zoom = snapshot.mode === 'tiefling' && !snapshot.exactFront ? (snapshot.parallax.viewZoom ?? 1) : 1;
        const s = Math.min(visH, visW / srcAspect) * zoom;
        mesh.scale.set(srcAspect * s, s, 1);
        mesh.frustumCulled = false;
        scene.add(mesh);
      } else {
        geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.BufferAttribute(depthData.positions, 3));
        geometry.setAttribute('uv', new THREE.BufferAttribute(depthData.uvs, 2));
        geometry.setAttribute('depth', new THREE.BufferAttribute(depthData.depths, 1));
        geometry.setIndex(new THREE.BufferAttribute(depthData.indices, 1));
        if (snapshot.mode === 'tiefling') {
          const p = snapshot.parallax;
          material = new THREE.ShaderMaterial({
            vertexShader: TIEFLING_VERTEX_SHADER,
            fragmentShader: TIEFLING_FRAGMENT_SHADER,
            uniforms: {
              map: { value: texture },
              uMouseDelta: { value: new THREE.Vector2(snapshot.mouseDelta.x, snapshot.mouseDelta.y) },
              uFocusDepth: { value: p.focusDepth },
              uCameraMovement: { value: p.cameraMovement },
              uSensitivity: { value: p.sensitivity },
              uMeshDepth: { value: p.meshDepth },
              uEdgePreservation: { value: p.edgePreservation },
              uShaderMode: { value: p.shaderMode === 'enhanced' ? 1 : 0 },
            },
            transparent: true,
            side: THREE.DoubleSide,
            depthTest: false,
            depthWrite: false,
            blending: THREE.NormalBlending,
          });
          const mesh = new THREE.Mesh(geometry, material);
          mesh.frustumCulled = false;
          camera.fov = TIEFLING_FOV;
          camera.position.set(0, 0, 4);
          camera.up.set(0, 1, 0);
          camera.lookAt(0, 0, 0);
          camera.aspect = aspect;
          camera.updateProjectionMatrix();
          const visH = 2 * Math.tan(THREE.MathUtils.degToRad(TIEFLING_FOV / 2)) * 4;
          const visW = visH * aspect;
          const s = Math.min(visH, visW / depthData.aspect) * (p.viewZoom ?? 1);
          mesh.scale.set(s, s, 1);
          scene.add(mesh);
        } else {
          material = new THREE.MeshBasicMaterial({ map: texture, transparent: true, side: THREE.DoubleSide, toneMapped: false });
          const mesh = new THREE.Mesh(geometry, material);
          mesh.frustumCulled = false;
          mesh.scale.set(1, 1, ORBIT_DEPTH_Z_SCALE);
          const pose = this.orientedOrbitPose(snapshot.pose, snapshot.captureAspect, aspect, depthData.aspect);
          camera.fov = pose.fovDeg;
          camera.aspect = aspect;
          camera.position.set(pose.position[0], pose.position[1], pose.position[2]);
          camera.up.set(pose.up[0], pose.up[1], pose.up[2]);
          camera.lookAt(pose.target[0], pose.target[1], pose.target[2]);
          camera.updateProjectionMatrix();
          scene.add(mesh);
        }
      }
      if (stereoActive && snapshot.mode === 'tiefling') {
        // Two separately evaluated eye views from the same immutable source/depth
        // resources; each eye renders into its own target and shares one scene.
        eyeLeft = makeEyeTarget(stereoDims.eyeWidth, stereoDims.eyeHeight);
        eyeRight = makeEyeTarget(stereoDims.eyeWidth, stereoDims.eyeHeight);
        const p = snapshot.parallax;
        const eyeDeltas = resolveStereoEyeDeltas(snapshot.mouseDelta, p, snapshot.stereoEyes);
        const shaderMaterial = material instanceof THREE.ShaderMaterial ? material : null;
        const renderEye = (target: THREE.WebGLRenderTarget, delta: { x: number; y: number }) => {
          if (shaderMaterial) {
            (shaderMaterial.uniforms.uMouseDelta.value as THREE.Vector2).set(delta.x, delta.y);
          }
          renderer!.setRenderTarget(target);
          renderer!.setScissorTest(false);
          renderer!.setClearColor(clearColor, clearAlpha);
          renderer!.clear();
          renderer!.render(scene, camera);
        };
        renderEye(eyeLeft, eyeDeltas.left);
        renderEye(eyeRight, eyeDeltas.right);
        renderer.setRenderTarget(null);
        renderer.setScissorTest(false);
        renderer.setClearColor(0x000000, 0);
        renderer.clear();
        compositeMesh = createStereoCompositeMesh();
        const compositeMaterial = compositeMesh.material as THREE.ShaderMaterial;
        compositeMaterial.uniforms.tLeft.value = eyeLeft.texture;
        compositeMaterial.uniforms.tRight.value = eyeRight.texture;
        compositeMaterial.uniforms.uAnaglyph.value = stereoDims.mode === 'anaglyph' ? 1 : 0;
        compositeMesh.scale.set(1, 1, 1);
        const compositeScene = new THREE.Scene();
        compositeScene.add(compositeMesh);
        const compositeCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
        renderer.render(compositeScene, compositeCamera);
        compositeScene.remove(compositeMesh);
      } else {
        renderer.setRenderTarget(null);
        renderer.setScissorTest(false);
        renderer.setClearColor(clearColor, clearAlpha);
        renderer.render(scene, camera);
      }
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, mime, quality));
      if (!blob) throw new Error(`Canvas ${format.toUpperCase()} encoding failed (unsupported encoder?).`);
      return blob;
    } finally {
      geometry?.dispose();
      flatGeo?.dispose();
      material?.dispose();
      texture?.dispose();
      eyeLeft?.dispose();
      eyeRight?.dispose();
      if (compositeMesh) {
        compositeMesh.geometry.dispose();
        (compositeMesh.material as THREE.Material).dispose();
      }
      if (renderer) {
        try {
          renderer.dispose();
          renderer.forceContextLoss();
        } catch {
          // ignore cleanup failures
        }
      }
      canvas.width = 1;
      canvas.height = 1;
    }
  }

  /** Live current-view export wrapper: captures a snapshot then renders it in isolation. */
  async exportCurrentView(options: ExportViewOptions): Promise<Blob> {
    const snapshot = this.captureViewSnapshot();
    if (!snapshot) throw new Error('No image loaded.');
    return this.exportSnapshot(snapshot, { ...options, format: 'png' });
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
    this.disposeLiveStereo();
    if (this.compositeMesh) {
      this.compositeMesh.geometry.dispose();
      (this.compositeMesh.material as THREE.Material).dispose();
      this.compositeMesh = null;
    }
    this.compositeScene.clear();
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
