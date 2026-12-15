import { describe, expect, it } from 'vitest';
import { editorReducer, initialEditorState, type EditorAction, type EditorState } from './editorReducer';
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
    expect(s.parallax.sensitivity).toBe(1);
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
    expect(s.parallax.depthMapSize).toBe(512);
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
