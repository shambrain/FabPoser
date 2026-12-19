import { describe, expect, it } from 'vitest';
import {
  MAX_HISTORY_BYTES,
  editorReducer,
  editCommandBytes,
  initialEditorState,
  type EditorAction,
  type EditorState,
} from './editorReducer';
import { MAX_SCENE_PAYLOAD_BYTES } from './editing';
import { DEFAULT_PARALLAX, ProjectFormatError, parseProject, serializeProject, type DepthAsset, type SourceAsset } from './project';
import { encodePng } from '../lib/png';
import { sha256Hex } from '../lib/sha256';

function makeSource(): Promise<SourceAsset> {
  const w = 4,
    h = 3;
  const rgba = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    rgba[i * 4] = i * 20;
    rgba[i * 4 + 1] = 255 - i * 10;
    rgba[i * 4 + 2] = 100;
    rgba[i * 4 + 3] = i % 2 === 0 ? 255 : 128;
  }
  const bytes = encodePng(rgba, w, h);
  return sha256Hex(bytes).then((sha256) => ({
    name: 'synthetic.png',
    mime: 'image/png',
    width: w,
    height: h,
    rgba,
    bytes,
    sha256,
    pngExact: true,
    byteLength: bytes.length,
  }));
}

function makeDepth(w = 2, h = 2, fill = 100): DepthAsset {
  const data = new Uint8Array(w * h).fill(fill);
  return {
    width: w,
    height: h,
    data,
    metadata: {
      source: 'custom',
      modelId: null,
      modelSha256: null,
      provider: null,
      durationMs: null,
      mapSize: null,
      colorMapConverted: false,
      note: null,
    },
  };
}

function reduce(state: EditorState, ...actions: EditorAction[]): EditorState {
  return actions.reduce(editorReducer, state);
}

describe('editor reducer', () => {
  it('starts empty: no sample art, no depth, Tiefling Parallax default focus 0.25', () => {
    const s = initialEditorState();
    expect(s.source).toBeNull();
    expect(s.depthRaw).toBeNull();
    expect(s.rendererMode).toBe('tiefling');
    expect(s.parallax.cameraMovement).toBe(0.25);
    expect(s.exactFront).toBe(false);
    expect(s.ui.exportOpen).toBe(false);
  });

  it('loads a source, resets depth, marks dirty and clears history', async () => {
    const source = await makeSource();
    let s = initialEditorState();
    s = reduce(s, { type: 'UPDATE_PARALLAX', patch: { sensitivity: 2 }, now: 1 });
    s = reduce(s, { type: 'SOURCE_LOADED', source });
    expect(s.source).toBe(source);
    expect(s.depthRaw).toBeNull();
    expect(s.dirty).toBe(true);
    expect(s.history.past).toHaveLength(0);
    expect(s.exactFront).toBe(false);
  });

  it('rejects stale depth job results and only lets the active job replace depth', () => {
    const sourcePromise = makeSource();
    let s = initialEditorState();
    return sourcePromise.then((source) => {
      s = reduce(s, { type: 'SOURCE_LOADED', source });
      s = reduce(s, { type: 'DEPTH_JOB_STARTED', jobId: 'job-1' });
      expect(s.depthStatus).toBe('loading');
      s = reduce(s, { type: 'DEPTH_JOB_STARTED', jobId: 'job-2' });
      // Old job 1 succeeds late: ignored completely.
      s = reduce(s, { type: 'DEPTH_JOB_SUCCEEDED', jobId: 'job-1', depth: makeDepth(2, 2, 11), backendLabel: 'WASM' });
      expect(s.depthRaw).toBeNull();
      expect(s.depthStatus).toBe('loading');
      expect(s.depthJobId).toBe('job-2');
      // Old job 1 progress: ignored.
      s = reduce(s, { type: 'DEPTH_JOB_PROGRESS', jobId: 'job-1', progress: { stage: 'x', fraction: 0.5, message: 'old' } });
      expect(s.depthProgress?.stage).toBe('starting');
      // Active job 2 progress accepted, then succeeds.
      s = reduce(s, { type: 'DEPTH_JOB_PROGRESS', jobId: 'job-2', progress: { stage: 'inference', fraction: 0.6, message: 'running' } });
      expect(s.depthProgress?.fraction).toBe(0.6);
      s = reduce(s, { type: 'DEPTH_JOB_SUCCEEDED', jobId: 'job-2', depth: makeDepth(2, 2, 99), backendLabel: 'WebGPU · validated' });
      expect(s.depthStatus).toBe('ready');
      expect(s.depthRaw?.data[0]).toBe(99);
      expect(s.lastDepthBackend).toBe('WebGPU · validated');
      expect(s.depthJobId).toBeNull();
      expect(s.dirty).toBe(true);
      // Late failure from old job does not clobber ready state.
      s = reduce(s, { type: 'DEPTH_JOB_FAILED', jobId: 'job-1', message: 'old', code: 'inference-failed' });
      expect(s.depthStatus).toBe('ready');
      expect(s.depthError).toBeNull();
    });
  });

  it('handles cancellation, failure and recovery while preserving the previous depth', async () => {
    const source = await makeSource();
    let s = reduce(initialEditorState(), { type: 'SOURCE_LOADED', source });
    const original = makeDepth(2, 2, 42);
    s = reduce(s, { type: 'DEPTH_IMPORTED', depth: original });
    s = reduce(s, { type: 'DEPTH_JOB_STARTED', jobId: 'j1' });
    s = reduce(s, { type: 'DEPTH_JOB_CANCELLED', jobId: 'j1' });
    expect(s.depthStatus).toBe('cancelled');
    expect(s.depthRaw).toBe(original);
    expect(s.depthJobId).toBeNull();
    // A stale cancellation for an old job is ignored.
    s = reduce(s, { type: 'DEPTH_JOB_STARTED', jobId: 'j-new' });
    s = reduce(s, { type: 'DEPTH_JOB_CANCELLED', jobId: 'j-old' });
    expect(s.depthStatus).toBe('loading');
    s = reduce(s, { type: 'DEPTH_JOB_STARTED', jobId: 'j2' });
    s = reduce(s, { type: 'DEPTH_JOB_FAILED', jobId: 'j2', message: 'missing model', code: 'model-missing' });
    expect(s.depthStatus).toBe('error');
    expect(s.depthErrorCode).toBe('model-missing');
    expect(s.depthRaw).toBe(original);
    // Retry succeeds
    s = reduce(s, { type: 'DEPTH_JOB_STARTED', jobId: 'j3' });
    s = reduce(s, { type: 'DEPTH_JOB_SUCCEEDED', jobId: 'j3', depth: makeDepth(2, 2, 77), backendLabel: 'WASM' });
    expect(s.depthError).toBeNull();
    expect(s.depthRaw?.data[0]).toBe(77);
  });

  it('coalesces rapid slider edits into one undo step and restores snapshots', () => {
    let s = initialEditorState();
    s = reduce(s, { type: 'UPDATE_PARALLAX', patch: { sensitivity: 1.2 }, tag: 'sensitivity', now: 1000 });
    s = reduce(s, { type: 'UPDATE_PARALLAX', patch: { sensitivity: 1.5 }, tag: 'sensitivity', now: 1100 });
    s = reduce(s, { type: 'UPDATE_PARALLAX', patch: { sensitivity: 1.8 }, tag: 'sensitivity', now: 1200 });
    expect(s.parallax.sensitivity).toBe(1.8);
    expect(s.history.past).toHaveLength(1);
    s = reduce(s, { type: 'UPDATE_PARALLAX', patch: { sensitivity: 2.2 }, tag: 'sensitivity', now: 5000 });
    expect(s.history.past).toHaveLength(2);
    s = editorReducer(s, { type: 'UNDO' });
    expect(s.parallax.sensitivity).toBe(1.8);
    s = editorReducer(s, { type: 'UNDO' });
    expect(s.parallax.sensitivity).toBe(0.5);
    expect(s.history.past).toHaveLength(0);
    s = editorReducer(s, { type: 'REDO' });
    expect(s.parallax.sensitivity).toBe(1.8);
    s = editorReducer(s, { type: 'REDO' });
    expect(s.parallax.sensitivity).toBe(2.2);
    expect(s.history.future).toHaveLength(0);
  });

  it('Camera Movement updates focus depth unless focus is explicitly patched', () => {
    let s = initialEditorState();
    s = reduce(s, { type: 'UPDATE_PARALLAX', patch: { cameraMovement: 0.4 }, now: 10 });
    expect(s.parallax.focusDepth).toBe(0.4);
    s = reduce(s, { type: 'UPDATE_PARALLAX', patch: { cameraMovement: 0.1, focusDepth: 0.7 }, now: 20 });
    expect(s.parallax.focusDepth).toBe(0.7);
    s = reduce(s, { type: 'UPDATE_PARALLAX', patch: { cameraMovement: 0.1 }, now: 30 });
    expect(s.parallax.focusDepth).toBe(0.1);
  });

  it('switching renderer mode clears exact-front and records history', () => {
    let s = initialEditorState();
    s = reduce(s, { type: 'SET_EXACT_FRONT', value: true, now: 1 });
    expect(s.exactFront).toBe(true);
    s = reduce(s, { type: 'SET_RENDERER_MODE', mode: 'orbit', now: 2 });
    expect(s.rendererMode).toBe('orbit');
    expect(s.exactFront).toBe(false);
    s = reduce(s, { type: 'SET_ORBIT', orbit: { ...s.orbit, yawDeg: 24, pitchDeg: 8 }, tag: 'drag', now: 3 });
    expect(s.orbit.yawDeg).toBe(24);
    s = editorReducer(s, { type: 'UNDO' });
    expect(s.rendererMode).toBe('orbit');
    expect(s.orbit.yawDeg).toBe(0);
  });

  it('clamps invalid settings and ignores changing jobs after source replacement', async () => {
    const source = await makeSource();
    let s = reduce(initialEditorState(), { type: 'SOURCE_LOADED', source });
    s = reduce(s, {
      type: 'UPDATE_PARALLAX',
      patch: { cameraMovement: 9, sensitivity: -4, expansionRadius: 999, renderQuality: 'ultra' as never, depthMapSize: 123 },
      now: 1,
    });
    expect(s.parallax.cameraMovement).toBe(0.5);
    expect(s.parallax.sensitivity).toBe(0);
    expect(s.parallax.expansionRadius).toBe(24);
    expect(s.parallax.renderQuality).toBe('high');
    expect(s.parallax.depthMapSize).toBe(1024);
    s = reduce(s, { type: 'DEPTH_JOB_STARTED', jobId: 'old' });
    const source2 = await makeSource();
    s = reduce(s, { type: 'SOURCE_LOADED', source: source2 });
    s = reduce(s, { type: 'DEPTH_JOB_SUCCEEDED', jobId: 'old', depth: makeDepth(), backendLabel: 'WASM' });
    expect(s.depthRaw).toBeNull();
    expect(s.depthStatus).toBe('idle');
  });
});

describe('project persistence format', () => {
  it('round-trips source bytes, raw depth, renderer mode and settings with verified hashes', async () => {
    const source = await makeSource();
    const depth = makeDepth(2, 2, 180);
    depth.metadata = {
      ...depth.metadata,
      source: 'model',
      provider: 'wasm',
      modelId: 'depth-anything-v2-small',
      durationMs: 1234,
      mapSize: 512,
    };
    const state = {
      name: 'Aria test',
      source,
      depthRaw: depth,
      rendererMode: 'orbit' as const,
      exactFront: false,
      parallax: { ...DEFAULT_PARALLAX, cameraMovement: 0.4, focusDepth: 0.3, expansionRadius: 7, renderQuality: 'medium' as const },
      orbit: {
        yawDeg: 18,
        pitchDeg: -4,
        rollDeg: 2,
        fovDeg: 42,
        zoom: 1.2,
        panX: 0,
        panY: 0,
        targetX: 0.1,
        targetY: 0,
        targetZ: 0,
        sensitivity: 0.25,
        gapOverlay: true,
      },
      theme: 'light' as const,
    };
    const text = await serializeProject(state);
    const parsed = await parseProject(text);
    expect(parsed.manifest.name).toBe('Aria test');
    expect(parsed.manifest.source.sha256).toBe(source.sha256);
    expect(Array.from(parsed.manifest.source.bytes)).toEqual(Array.from(source.bytes));
    expect(parsed.manifest.depth?.sha256).toBe(await sha256Hex(depth.data));
    expect(Array.from(parsed.manifest.depth!.data)).toEqual(Array.from(depth.data));
    expect(parsed.manifest.depth?.metadata.provider).toBe('wasm');
    expect(parsed.manifest.rendererMode).toBe('orbit');
    expect(parsed.manifest.parallax.cameraMovement).toBe(0.4);
    expect(parsed.manifest.parallax.expansionRadius).toBe(7);
    expect(parsed.manifest.parallax.renderQuality).toBe('medium');
    expect(parsed.manifest.orbit.yawDeg).toBe(18);
    expect(parsed.manifest.theme).toBe('light');
    // Source bytes remain unchanged after serialization (immutability).
    expect(source.sha256).toBe(await sha256Hex(source.bytes));
  });

  it('rejects malformed JSON, wrong format, tampered source, tampered depth and newer schema', async () => {
    const source = await makeSource();
    const base = {
      name: 'x',
      source,
      depthRaw: makeDepth(2, 2, 10),
      rendererMode: 'tiefling' as const,
      exactFront: false,
      parallax: { ...DEFAULT_PARALLAX },
      orbit: {
        yawDeg: 0,
        pitchDeg: 0,
        rollDeg: 0,
        fovDeg: 38,
        zoom: 1,
        panX: 0,
        panY: 0,
        targetX: 0,
        targetY: 0,
        targetZ: 0,
        sensitivity: 0.25,
        gapOverlay: true,
      },
      theme: 'dark' as const,
    };
    const text = await serializeProject(base);
    await expect(parseProject('{nope')).rejects.toMatchObject({ code: 'INVALID_JSON' });
    const wrongFormat = JSON.parse(text);
    wrongFormat.format = 'other';
    await expect(parseProject(JSON.stringify(wrongFormat))).rejects.toMatchObject({ code: 'INVALID_MANIFEST' });
    const newer = JSON.parse(text);
    newer.schemaVersion = 99;
    await expect(parseProject(JSON.stringify(newer))).rejects.toMatchObject({ code: 'UNSUPPORTED_VERSION' });
    const tamperedSource = JSON.parse(text);
    const bytes = Buffer.from(tamperedSource.source.bytesBase64, 'base64');
    bytes[bytes.length - 1] ^= 0xff;
    tamperedSource.source.bytesBase64 = bytes.toString('base64');
    await expect(parseProject(JSON.stringify(tamperedSource))).rejects.toMatchObject({ code: 'HASH_MISMATCH' });
    const tamperedDepth = JSON.parse(text);
    const depthBytes = Buffer.from(tamperedDepth.depth.dataBase64, 'base64');
    depthBytes[0] ^= 0x01;
    tamperedDepth.depth.dataBase64 = depthBytes.toString('base64');
    await expect(parseProject(JSON.stringify(tamperedDepth))).rejects.toMatchObject({ code: 'HASH_MISMATCH' });
    await expect(parseProject('')).rejects.toBeInstanceOf(ProjectFormatError);
    const badDepth = JSON.parse(text);
    badDepth.depth.width = 99;
    await expect(parseProject(JSON.stringify(badDepth))).rejects.toMatchObject({ code: 'INVALID_ASSET' });
    // Unknown extra fields are ignored; out-of-range settings are clamped on load.
    const clamped = JSON.parse(text);
    clamped.parallax.cameraMovement = 77;
    clamped.orbit.yawDeg = 999;
    const parsed = await parseProject(JSON.stringify(clamped));
    expect(parsed.manifest.parallax.cameraMovement).toBe(0.5);
    expect(parsed.manifest.orbit.yawDeg).toBe(75);
  });

  it('supports projects without depth', async () => {
    const source = await makeSource();
    const text = await serializeProject({
      name: 'No depth',
      source,
      depthRaw: null,
      rendererMode: 'tiefling',
      exactFront: true,
      parallax: { ...DEFAULT_PARALLAX },
      orbit: {
        yawDeg: 0,
        pitchDeg: 0,
        rollDeg: 0,
        fovDeg: 38,
        zoom: 1,
        panX: 0,
        panY: 0,
        targetX: 0,
        targetY: 0,
        targetZ: 0,
        sensitivity: 0.25,
        gapOverlay: true,
      },
      theme: 'dark',
    });
    const parsed = await parseProject(text);
    expect(parsed.manifest.depth).toBeNull();
    expect(parsed.manifest.exactFront).toBe(true);
  });
});

describe('v0.3 freeze view, model presets and v2 project persistence', () => {
  const snapshot = {
    mode: 'tiefling' as const,
    mouseDelta: { x: 0.4, y: -0.2 },
    parallax: {
      cameraMovement: 0.25,
      focusDepth: 0.25,
      sensitivity: 0.5,
      sensitivityX: 1,
      sensitivityY: 1,
      offsetX: 0,
      offsetY: 0,
      edgePreservation: 0.6,
      meshDepth: 1,
      shaderMode: 'tiefling-compat' as const,
    },
    exactFront: false,
    capturedAt: 123,
  };

  it('defaults match Tiefling compatibility (1024 inference, sensitivity 0.5, expansion 7, compat shader)', () => {
    const s = initialEditorState();
    expect(s.parallax.depthMapSize).toBe(1024);
    expect(s.parallax.sensitivity).toBe(0.5);
    expect(s.parallax.expansionRadius).toBe(7);
    expect(s.parallax.shaderMode).toBe('tiefling-compat');
    expect(s.modelPreset).toBe('fast');
    expect(s.viewLocked).toBe(false);
    expect(s.exportPrefs.format).toBe('png');
  });

  it('locks the view: camera edits, orbit changes, mode switches and undo are ignored while locked', async () => {
    const source = await makeSource();
    let s = reduce(initialEditorState(), { type: 'SOURCE_LOADED', source });
    s = reduce(s, { type: 'SET_VIEW_LOCK', locked: true, snapshot });
    expect(s.viewLocked).toBe(true);
    expect(s.lockedView).toEqual(snapshot);
    const before = s.parallax;
    s = reduce(s, {
      type: 'UPDATE_PARALLAX',
      patch: { cameraMovement: 0.5, sensitivity: 2, focusDepth: 0.9, edgePreservation: 0.1, shaderMode: 'enhanced', viewZoom: 2.5 },
    });
    expect(s.parallax).toEqual(before);
    // Non-camera depth display settings still work while locked.
    s = reduce(s, { type: 'UPDATE_PARALLAX', patch: { depthPreview: 'expanded' } });
    expect(s.parallax.depthPreview).toBe('expanded');
    s = reduce(s, { type: 'SET_ORBIT', orbit: { ...s.orbit, yawDeg: 30 } });
    s = reduce(s, { type: 'UPDATE_ORBIT', patch: { pitchDeg: 12 } });
    expect(s.orbit.yawDeg).toBe(0);
    expect(s.orbit.pitchDeg).toBe(0);
    s = reduce(s, { type: 'SET_RENDERER_MODE', mode: 'orbit' });
    expect(s.rendererMode).toBe('tiefling');
    s = reduce(s, { type: 'SET_EXACT_FRONT', value: true });
    expect(s.exactFront).toBe(false);
    s = reduce(s, { type: 'UNDO' });
    expect(s.viewLocked).toBe(true);
    // Unlocking clears the snapshot and camera edits work again.
    s = reduce(s, { type: 'SET_VIEW_LOCK', locked: false, snapshot: null });
    expect(s.viewLocked).toBe(false);
    expect(s.lockedView).toBeNull();
    s = reduce(s, { type: 'SET_RENDERER_MODE', mode: 'orbit' });
    s = reduce(s, { type: 'SET_ORBIT', orbit: { ...s.orbit, yawDeg: 24 } });
    expect(s.rendererMode).toBe('orbit');
    expect(s.orbit.yawDeg).toBe(24);
  });

  it('keeps a queued automatic depth request only for missing models and updates size with model preset', async () => {
    const source = await makeSource();
    let s = reduce(initialEditorState(), { type: 'SOURCE_LOADED', source });
    expect(s.depthAutoPending).toBe(true);
    s = reduce(s, { type: 'DEPTH_JOB_STARTED', jobId: 'j1' });
    s = reduce(s, { type: 'DEPTH_JOB_FAILED', jobId: 'j1', message: 'missing', code: 'model-missing' });
    expect(s.depthStatus).toBe('error');
    expect(s.depthErrorCode).toBe('model-missing');
    expect(s.depthAutoPending).toBe(true);
    s = reduce(s, { type: 'DEPTH_JOB_STARTED', jobId: 'j2' });
    s = reduce(s, { type: 'DEPTH_JOB_FAILED', jobId: 'j2', message: 'crash', code: 'inference-failed' });
    expect(s.depthAutoPending).toBe(false);
    // Custom depth import cancels the pending auto request and clears job id.
    s = reduce(s, { type: 'DEPTH_JOB_STARTED', jobId: 'j3' });
    s = reduce(s, { type: 'DEPTH_IMPORTED', depth: makeDepth() });
    expect(s.depthAutoPending).toBe(false);
    expect(s.depthJobId).toBeNull();
    s = reduce(s, { type: 'SET_MODEL_PRESET', preset: 'balanced' });
    expect(s.modelPreset).toBe('balanced');
    expect(s.parallax.depthMapSize).toBe(504);
    s = reduce(s, { type: 'SET_MODEL_PRESET', preset: 'fast' });
    expect(s.parallax.depthMapSize).toBe(1024);
  });

  it('persists float raw depth, extended metadata, export prefs and migrates schema v1 projects', async () => {
    const source = await makeSource();
    const depth = makeDepth(4, 3, 90);
    depth.width = 4;
    depth.height = 3;
    depth.data = new Uint8Array(12).fill(90);
    depth.rawFloat = new Float32Array(12).map((_, i) => i / 11);
    depth.confidence = new Uint8Array(12).fill(200);
    depth.metadata = {
      ...depth.metadata,
      source: 'model',
      family: 'da3',
      precision: 'fp32',
      artifactId: 'da3-small-onnx:model',
      modelId: 'da3-small-onnx',
      provider: 'wasm',
      inputSize: 504,
      inferenceWidth: 504,
      inferenceHeight: 504,
      outputWidth: 4,
      outputHeight: 3,
      bitDepth: 16,
      timings: { fetchMs: 1, hashMs: 2, sessionMs: 3, inferenceMs: 4, postprocessMs: 1, totalMs: 11 },
    };
    const text = await serializeProject({
      name: 'v3 project',
      source,
      depthRaw: depth,
      rendererMode: 'tiefling',
      exactFront: false,
      parallax: { ...DEFAULT_PARALLAX, shaderMode: 'enhanced', sensitivity: 1.1 },
      orbit: {
        yawDeg: 0,
        pitchDeg: 0,
        rollDeg: 0,
        fovDeg: 38,
        zoom: 1,
        panX: 0,
        panY: 0,
        targetX: 0,
        targetY: 0,
        targetZ: 0,
        sensitivity: 0.25,
        gapOverlay: true,
      },
      exportPrefs: {
        format: 'webp',
        scope: 'front',
        background: 'solid',
        color: '#112233',
        quality: 0.8,
        resolutionPreset: '150',
        customWidth: 100,
        customHeight: 50,
        lockAspect: false,
        depthSource: 'expanded',
      },
      theme: 'dark',
    });
    const raw = JSON.parse(text);
    expect(raw.schemaVersion).toBe(4);
    expect(raw.editing?.scene?.layers?.[0]?.id).toBe('source');
    expect(raw.depth.rawFloatBase64).toBeTruthy();
    expect(raw.depth.confidenceBase64).toBeTruthy();
    expect(raw.depth.rawFloatSha256).toMatch(/^[0-9a-f]{64}$/);
    const parsed = await parseProject(text);
    expect(parsed.manifest.depth?.rawFloat?.length).toBe(12);
    expect(parsed.manifest.depth?.rawFloat?.[11]).toBeCloseTo(1, 5);
    expect(parsed.manifest.depth?.confidence?.length).toBe(12);
    expect(parsed.manifest.depth?.metadata.family).toBe('da3');
    expect(parsed.manifest.depth?.metadata.bitDepth).toBe(16);
    expect(parsed.manifest.depth?.metadata.timings?.totalMs).toBe(11);
    expect(parsed.manifest.parallax.shaderMode).toBe('enhanced');
    expect(parsed.manifest.parallax.sensitivity).toBe(1.1);
    expect(parsed.manifest.exportPrefs).toMatchObject({
      format: 'webp',
      scope: 'front',
      background: 'solid',
      color: '#112233',
      resolutionPreset: '150',
      lockAspect: false,
      depthSource: 'expanded',
    });
    expect(parsed.manifest.schemaMigratedFrom).toBeUndefined();
    // Tampering raw float triggers its hash check.
    const tampered = JSON.parse(text);
    const fb = Buffer.from(tampered.depth.rawFloatBase64, 'base64');
    fb[0] ^= 0xff;
    tampered.depth.rawFloatBase64 = fb.toString('base64');
    await expect(parseProject(JSON.stringify(tampered))).rejects.toMatchObject({ code: 'HASH_MISMATCH' });
    // Schema v1 migration: drop v2 fields, keep old depth metadata only.
    const v1 = JSON.parse(text);
    v1.schemaVersion = 1;
    delete v1.depth.rawFloatBase64;
    delete v1.depth.rawFloatSha256;
    delete v1.depth.confidenceBase64;
    delete v1.exportPrefs;
    delete v1.editing;
    delete v1.parallax.shaderMode;
    v1.depth.metadata = {
      source: 'model',
      modelId: 'da2-vits-fp16',
      modelSha256: 'c'.repeat(64),
      provider: 'webgpu',
      durationMs: 5,
      mapSize: 1024,
      colorMapConverted: false,
      note: null,
    };
    const migrated = await parseProject(JSON.stringify(v1));
    expect(migrated.manifest.schemaMigratedFrom).toBe(1);
    expect(migrated.manifest.depth?.rawFloat).toBeNull();
    expect(migrated.manifest.depth?.metadata.family).toBeNull();
    expect(migrated.manifest.exportPrefs.format).toBe('png');
    expect(migrated.manifest.parallax.shaderMode).toBe('tiefling-compat');
  });
});

describe('v0.3 review hardening', () => {
  it('rejects inherited prototype keys for renderQuality and tampered/missing derived hashes', async () => {
    const source = await makeSource();
    const depth = makeDepth(2, 2, 10);
    depth.rawFloat = new Float32Array(4).fill(0.5);
    depth.confidence = new Uint8Array(4).fill(100);
    const base = {
      name: 'harden',
      source,
      depthRaw: depth,
      rendererMode: 'tiefling' as const,
      exactFront: false,
      parallax: { ...DEFAULT_PARALLAX },
      orbit: {
        yawDeg: 0,
        pitchDeg: 0,
        rollDeg: 0,
        fovDeg: 38,
        zoom: 1,
        panX: 0,
        panY: 0,
        targetX: 0,
        targetY: 0,
        targetZ: 0,
        sensitivity: 0.25,
        gapOverlay: true,
      },
      theme: 'dark' as const,
    };
    const text = await serializeProject(base);
    const proto = JSON.parse(text);
    proto.parallax.renderQuality = 'constructor';
    const parsed = await parseProject(JSON.stringify(proto));
    expect(parsed.manifest.parallax.renderQuality).toBe('high');
    const noRawHash = JSON.parse(text);
    delete noRawHash.depth.rawFloatSha256;
    await expect(parseProject(JSON.stringify(noRawHash))).rejects.toMatchObject({ code: 'INVALID_MANIFEST' });
    const noConfHash = JSON.parse(text);
    delete noConfHash.depth.confidenceSha256;
    await expect(parseProject(JSON.stringify(noConfHash))).rejects.toMatchObject({ code: 'INVALID_MANIFEST' });
    const badConf = JSON.parse(text);
    const cb = Buffer.from(badConf.depth.confidenceBase64, 'base64');
    cb[0] ^= 0xff;
    badConf.depth.confidenceBase64 = cb.toString('base64');
    await expect(parseProject(JSON.stringify(badConf))).rejects.toMatchObject({ code: 'HASH_MISMATCH' });
  });
});

describe('v0.5 Tiefling stereo persistence and lock behavior', () => {
  const orbit = {
    yawDeg: 0,
    pitchDeg: 0,
    rollDeg: 0,
    fovDeg: 38,
    zoom: 1,
    panX: 0,
    panY: 0,
    targetX: 0,
    targetY: 0,
    targetZ: 0,
    sensitivity: 0.25,
    gapOverlay: true,
  };

  it('persists stereo mode/strength/eye-swap and sanitizes invalid project values', async () => {
    const source = await makeSource();
    const text = await serializeProject({
      name: 'Stereo project',
      source,
      depthRaw: null,
      rendererMode: 'tiefling',
      exactFront: false,
      parallax: { ...DEFAULT_PARALLAX, stereoMode: 'anaglyph', stereoStrength: 0.18, stereoSwapEyes: true },
      orbit,
      theme: 'dark',
    });
    const raw = JSON.parse(text);
    expect(raw.parallax.stereoMode).toBe('anaglyph');
    expect(raw.parallax.stereoStrength).toBe(0.18);
    expect(raw.parallax.stereoSwapEyes).toBe(true);
    const parsed = await parseProject(text);
    expect(parsed.manifest.parallax.stereoMode).toBe('anaglyph');
    expect(parsed.manifest.parallax.stereoStrength).toBe(0.18);
    expect(parsed.manifest.parallax.stereoSwapEyes).toBe(true);
    // Older projects / unknown values safely fall back to mono defaults.
    const legacy = JSON.parse(text);
    delete legacy.parallax.stereoMode;
    delete legacy.parallax.stereoStrength;
    delete legacy.parallax.stereoSwapEyes;
    const legacyParsed = await parseProject(JSON.stringify(legacy));
    expect(legacyParsed.manifest.parallax.stereoMode).toBe('full');
    expect(legacyParsed.manifest.parallax.stereoStrength).toBe(0.04);
    expect(legacyParsed.manifest.parallax.stereoSwapEyes).toBe(false);
    const bad = JSON.parse(text);
    bad.parallax.stereoMode = 'vr-native';
    bad.parallax.stereoStrength = 999;
    bad.parallax.stereoSwapEyes = 'yes';
    const badParsed = await parseProject(JSON.stringify(bad));
    expect(badParsed.manifest.parallax.stereoMode).toBe('full');
    expect(badParsed.manifest.parallax.stereoStrength).toBe(0.4);
    expect(badParsed.manifest.parallax.stereoSwapEyes).toBe(false);
  });

  it('freezes stereo controls while view-locked and restores edits after unlock', () => {
    let s = reduce(initialEditorState(), {
      type: 'UPDATE_PARALLAX',
      patch: { stereoMode: 'hsbs', stereoStrength: 0.12, stereoSwapEyes: false },
      tag: 'stereo-prep',
    });
    expect(s.parallax.stereoMode).toBe('hsbs');
    const snapshot = {
      mode: 'tiefling' as const,
      mouseDelta: { x: 0.4, y: -0.2 },
      parallax: {
        cameraMovement: 0.25,
        focusDepth: 0.25,
        sensitivity: 0.5,
        sensitivityX: 1,
        sensitivityY: 1,
        offsetX: 0,
        offsetY: 0,
        edgePreservation: 0.6,
        meshDepth: 1,
        stereoMode: 'hsbs' as const,
        stereoStrength: 0.12,
        stereoSwapEyes: false,
        shaderMode: 'tiefling-compat' as const,
      },
      stereoEyes: { left: { x: 0.1, y: -0.2 }, right: { x: 0.7, y: -0.2 } },
      exactFront: false,
      capturedAt: 42,
    };
    s = reduce(s, { type: 'SET_VIEW_LOCK', locked: true, snapshot });
    expect(s.lockedView).toEqual(snapshot);
    s = reduce(s, {
      type: 'UPDATE_PARALLAX',
      patch: { stereoMode: 'anaglyph', stereoStrength: 0.3, stereoSwapEyes: true },
      tag: 'stereo-locked',
    });
    expect(s.parallax.stereoMode).toBe('hsbs');
    expect(s.parallax.stereoStrength).toBe(0.12);
    expect(s.parallax.stereoSwapEyes).toBe(false);
    s = reduce(s, { type: 'SET_VIEW_LOCK', locked: false, snapshot: null });
    s = reduce(s, {
      type: 'UPDATE_PARALLAX',
      patch: { stereoMode: 'fsbs', stereoStrength: 0.3, stereoSwapEyes: true },
      tag: 'stereo-after-unlock',
    });
    expect(s.parallax.stereoMode).toBe('fsbs');
    expect(s.parallax.stereoStrength).toBe(0.3);
    expect(s.parallax.stereoSwapEyes).toBe(true);
    s = reduce(s, {
      type: 'UPDATE_PARALLAX',
      patch: { stereoMode: 'full', stereoStrength: 0.04, stereoSwapEyes: false },
      tag: 'stereo-reset',
    });
    expect(s.parallax.stereoMode).toBe('full');
    expect(s.parallax.stereoStrength).toBe(0.04);
    expect(s.parallax.stereoSwapEyes).toBe(false);
  });

  it('requires depth for stereo: source replacement, depth removal and depthless project loads reset mode to Full', async () => {
    const source = await makeSource();
    let s = reduce(initialEditorState(), { type: 'SOURCE_LOADED', source });
    s = reduce(s, { type: 'DEPTH_IMPORTED', depth: makeDepth() });
    s = reduce(s, { type: 'UPDATE_PARALLAX', patch: { stereoMode: 'hsbs', stereoStrength: 0.2, stereoSwapEyes: true } });
    expect(s.parallax.stereoMode).toBe('hsbs');
    s = reduce(s, { type: 'DEPTH_REMOVED' });
    expect(s.parallax.stereoMode).toBe('full');
    expect(s.parallax.stereoStrength).toBe(0.2);
    expect(s.parallax.stereoSwapEyes).toBe(true);
    s = reduce(s, { type: 'DEPTH_IMPORTED', depth: makeDepth() });
    s = reduce(s, { type: 'UPDATE_PARALLAX', patch: { stereoMode: 'fsbs' } });
    expect(s.parallax.stereoMode).toBe('fsbs');
    const source2 = await makeSource();
    s = reduce(s, { type: 'SOURCE_LOADED', source: source2 });
    expect(s.parallax.stereoMode).toBe('full');

    const projectBase = {
      type: 'PROJECT_LOADED' as const,
      source,
      rendererMode: 'tiefling' as const,
      exactFront: false,
      parallax: { ...DEFAULT_PARALLAX, stereoMode: 'anaglyph' as const, stereoStrength: 0.25, stereoSwapEyes: true },
      orbit,
      theme: 'dark' as const,
      name: 'Stereo load',
      savedAt: '',
    };
    const noDepth = editorReducer(initialEditorState(), { ...projectBase, depthRaw: null });
    expect(noDepth.parallax.stereoMode).toBe('full');
    expect(noDepth.parallax.stereoStrength).toBe(0.25);
    const withDepth = editorReducer(initialEditorState(), { ...projectBase, depthRaw: makeDepth() });
    expect(withDepth.parallax.stereoMode).toBe('anaglyph');
    expect(withDepth.parallax.stereoStrength).toBe(0.25);
    expect(withDepth.parallax.stereoSwapEyes).toBe(true);
  });
  it('restores reconstruct mode on project load, shares immutable scene history refs and bounds single-command history payloads', async () => {
    const source = await makeSource();
    let s = reduce(initialEditorState(), { type: 'SOURCE_LOADED', source });
    const editScene = (name: string) => ({
      ...s.scene,
      layers: s.scene.layers.map((l) => (l.id === 'source' ? { ...l, name } : l)),
    });
    s = reduce(s, { type: 'SET_SCENE', scene: editScene('Original A'), tag: 'scene-1' });
    const firstStored = s.scene;
    s = reduce(s, { type: 'SET_SCENE', scene: editScene('Original B'), tag: 'scene-2' });
    const secondStored = s.scene;
    expect(firstStored).not.toBe(secondStored);
    s = reduce(s, { type: 'UNDO' });
    expect(s.scene).toBe(firstStored);
    s = reduce(s, { type: 'REDO' });
    expect(s.scene).toBe(secondStored);
    s = reduce(s, { type: 'SET_EDITOR_MODE', mode: 'reconstruct' });
    const loaded = editorReducer(initialEditorState(), {
      type: 'PROJECT_LOADED',
      source,
      depthRaw: null,
      rendererMode: 'tiefling',
      exactFront: false,
      parallax: s.parallax,
      orbit: s.orbit,
      theme: 'dark',
      name: 'Reconstruct mode',
      savedAt: '',
      editing: {
        mask: null,
        workingDepth: null,
        scene: s.scene,
        editorMode: 'reconstruct',
        selectedLayerId: 'source',
        selectedNodeIds: ['source'],
      },
    });
    expect(loaded.editorMode).toBe('reconstruct');
    expect(MAX_HISTORY_BYTES).toBeGreaterThanOrEqual(2 * MAX_SCENE_PAYLOAD_BYTES + 256);
    // Derived/depth/mask bytes are all counted in command payload accounting.
    const command = {
      kind: 'scene' as const,
      label: 'payload',
      before: s.scene,
      after: {
        ...s.scene,
        layers: s.scene.layers.map((l) =>
          l.id === 'source'
            ? {
                ...l,
                kind: 'cutout' as const,
                derivedRgba: new Uint8Array(16),
                layerDepth: new Uint8Array(4),
                mask: new Uint8Array(4),
              }
            : l,
        ),
      },
    };
    expect(editCommandBytes(command)).toBeGreaterThanOrEqual(64 * 2 + 16 + 4 + 4);
  });
});
