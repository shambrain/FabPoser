/// <reference lib="webworker" />
// Dedicated ONNX Runtime Web worker (protocol v2).
// Adapted in concept from Tiefling's worker.js (MIT, Copyright (c) 2024 Robert
// Gerlach, revision 90095524e6f7b7b806e67a7379054c66d1b64a44), rebuilt with:
// registry-driven artifact fetch + SHA-256 verification, provider-accurate
// session selection (DA2 FP16 WebGPU validated with dynamic-quantized WASM
// fallback; DA3 Small with optional WebGPU + WASM fallback), per-family
// preprocessing adapters, float raw depth retention and typed diagnostics.
import * as ort from 'onnxruntime-web';
import {
  buildModelInput,
  cropDepthToSource,
  cropFloatToSource,
  normalizeDepthOutput,
  pickTensorNames,
  ModelOutputError,
  type ModelInputTransform,
} from '../lib/preprocess';
import { buildDa3ModelInput, normalizeDepthFloat, resamplePlaneToSource } from '../lib/adapters';
import { isSoftwareWebGpuAdapter, type WebGpuAdapterLike } from './gpuAdapter';
import {
  DEPTH_PROTOCOL_VERSION,
  type DepthErrorCode,
  type ModelFileArtifact,
  type WorkerModelInfo,
  type WorkerInitRequest,
  type WorkerRequest,
  type WorkerResponse,
  type WorkerRunRequest,
} from './depthProtocol';

class WorkerFailure extends Error {
  code: DepthErrorCode;
  constructor(code: DepthErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

interface CachedSession {
  key: string;
  session: ort.InferenceSession;
  provider: 'webgpu' | 'wasm';
  inputName: string;
  outputName: string;
  inputDims: number[];
  outputDims: number[];
}

let cached: CachedSession | null = null;
let adapterProbe: Promise<boolean> | null = null;
const artifactCache = new Map<string, Uint8Array>();

const ortEnv = ort.env as unknown as { wasm: { wasmPaths: string; numThreads: number; proxy: boolean } };
ortEnv.wasm.wasmPaths = `${self.location.origin}/ort/`;
ortEnv.wasm.numThreads = 1;
ortEnv.wasm.proxy = false;

let workerGeneration = -1;
let initialized = false;

function post(msg: Record<string, unknown>, transfer?: Transferable[]): void {
  const full = { ...msg, generation: workerGeneration } as WorkerResponse;
  if (transfer && transfer.length > 0) self.postMessage(full, transfer);
  else self.postMessage(full);
}

function progress(jobId: string, stage: string, fraction: number, message: string): void {
  post({ protocol: DEPTH_PROTOCOL_VERSION, type: 'progress', jobId, stage, fraction: Math.max(0, Math.min(1, fraction)), message });
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest('SHA-256', copy.buffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function probeWebGpu(): Promise<boolean> {
  if (!adapterProbe) {
    adapterProbe = (async () => {
      try {
        const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown | null> } }).gpu;
        if (!gpu) return false;
        const adapter = await gpu.requestAdapter();
        // Reject software rasterizers (WARP/SwiftShader/llvmpipe/fallback) so the
        // worker uses the portable WASM path instead of stalling on GPU validation.
        return Boolean(adapter) && !isSoftwareWebGpuAdapter(adapter as WebGpuAdapterLike);
      } catch {
        return false;
      }
    })();
  }
  return adapterProbe;
}

async function fetchArtifacts(
  artifacts: ModelFileArtifact[],
  jobId: string,
  label: string,
  fractionStart: number,
  fractionSpan: number,
): Promise<{ bytes: Map<string, Uint8Array>; fetchMs: number; hashMs: number }> {
  const totalBytes = artifacts.reduce((a, b) => a + b.bytes, 0) || 1;
  const bytes = new Map<string, Uint8Array>();
  let loaded = 0;
  let fetchMs = 0;
  let hashMs = 0;
  for (const art of artifacts) {
    const cachedBytes = artifactCache.get(art.url);
    if (cachedBytes) {
      if (cachedBytes.length !== art.bytes || (await sha256Hex(cachedBytes)) !== art.sha256) {
        artifactCache.delete(art.url);
        throw new WorkerFailure('model-invalid', `Cached model artifact ${art.file} failed integrity verification.`);
      }
      bytes.set(art.url, cachedBytes);
      loaded += art.bytes;
      continue;
    }
    progress(jobId, 'fetch', fractionStart + fractionSpan * (loaded / totalBytes), `Fetching ${art.file} (${label})…`);
    const t0 = performance.now();
    let res: Response;
    try {
      res = await fetch(art.url, { cache: 'force-cache' });
    } catch {
      throw new WorkerFailure('model-missing', `Could not load ${art.file}. Run "npm run fetch:model" to install the selected model.`);
    }
    if (!res.ok) {
      throw new WorkerFailure(
        'model-missing',
        `${art.file} is not installed (HTTP ${res.status}). Run "npm run fetch:model" or "npm run fetch:model -- all".`,
      );
    }
    const chunks: Uint8Array[] = [];
    if (res.body) {
      const reader = res.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          chunks.push(value);
          loaded += value.byteLength;
          progress(jobId, 'fetch', fractionStart + fractionSpan * Math.min(1, loaded / totalBytes), `Fetching ${art.file} (${label})…`);
        }
      }
    } else {
      const buf = new Uint8Array(await res.arrayBuffer());
      chunks.push(buf);
      loaded += buf.byteLength;
    }
    fetchMs += performance.now() - t0;
    let len = 0;
    for (const c of chunks) len += c.byteLength;
    const all = new Uint8Array(len);
    let off = 0;
    for (const c of chunks) {
      all.set(c, off);
      off += c.byteLength;
    }
    const th = performance.now();
    const actual = await sha256Hex(all);
    hashMs += performance.now() - th;
    if (all.byteLength !== art.bytes || actual !== art.sha256) {
      throw new WorkerFailure(
        'model-invalid',
        `Model verification failed for ${art.file}: expected ${art.bytes} bytes / ${art.sha256.slice(0, 12)}…, got ${all.byteLength} bytes / ${actual.slice(0, 12)}…`,
      );
    }
    artifactCache.set(art.url, all);
    bytes.set(art.url, all);
  }
  return { bytes, fetchMs, hashMs };
}

async function closeCached(): Promise<void> {
  if (!cached) return;
  try {
    await cached.session.release?.();
  } catch {
    // ignore release errors from a dying session
  }
  cached = null;
}

async function createSession(
  artifacts: ModelFileArtifact[],
  bytes: Map<string, Uint8Array>,
  provider: 'webgpu' | 'wasm',
  key: string,
  family: 'da2' | 'da3',
): Promise<CachedSession> {
  const modelArt = artifacts.find((a) => a.role === 'model');
  if (!modelArt) throw new WorkerFailure('model-invalid', 'Model file reference is missing.');
  const modelBytes = bytes.get(modelArt.url);
  if (!modelBytes) throw new WorkerFailure('model-missing', 'Model bytes were not fetched.');
  const external = artifacts
    .filter((a) => a.role === 'external-data')
    .map((a) => ({ path: a.externalPath ?? a.file, data: bytes.get(a.url) ?? new Uint8Array(0) }));
  const options: Record<string, unknown> = { executionProviders: [provider] };
  if (external.length > 0) options.externalData = external;
  let session: ort.InferenceSession;
  try {
    session = await ort.InferenceSession.create(modelBytes, options as never);
  } catch (err) {
    throw new WorkerFailure(
      'inference-failed',
      `Session creation (${provider}, ${family}) failed: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  const { inputName, outputName } = pickTensorNames(session.inputNames, session.outputNames, family);
  const inputMeta = (session.inputMetadata ?? []) as unknown as Array<{ shape?: unknown[] }>;
  const outputMeta = (session.outputMetadata ?? []) as unknown as Array<{ name?: string; shape?: unknown[] }>;
  const inMeta = inputMeta[session.inputNames.indexOf(inputName)] ?? inputMeta[0];
  const outMeta = outputMeta.find((meta) => meta.name === outputName) ?? outputMeta[0];
  const numericShape = (shape: unknown[] | undefined) => (shape ?? []).map((v) => (typeof v === 'number' ? v : -1));
  return {
    key,
    session,
    provider,
    inputName,
    outputName,
    inputDims: numericShape(inMeta?.shape),
    outputDims: numericShape(outMeta?.shape),
  };
}

interface RunOutputs {
  depth: Uint8Array;
  rawFloat: Float32Array;
  confidence: Uint8Array | null;
  inferenceWidth: number;
  inferenceHeight: number;
  stats: WorkerModelInfo['stats'];
  confidenceAvailable: boolean;
  modelOutputDims: number[];
}

async function runInferenceSuccess(session: CachedSession, req: WorkerRunRequest, rgba: Uint8Array, jobId: string): Promise<RunOutputs> {
  let outputs: RunOutputs;
  if (req.family === 'da2') {
    progress(jobId, 'preprocess', 0.36, `Preparing DA2 model input (${req.inputSize}×${req.inputSize}, letterbox)…`);
    const { tensor, transform } = buildModelInput(rgba, req.width, req.height, req.inputSize);
    progress(jobId, 'inference', 0.48, `Running depth inference (${session.provider}, ${req.inputSize}px)…`);
    const input = new ort.Tensor('float32', tensor, [1, 3, req.inputSize, req.inputSize]);
    const results = await session.session.run({ [session.inputName]: input });
    const out = results[session.outputName];
    if (!out) throw new WorkerFailure('invalid-output', `Model output "${session.outputName}" is missing`);
    const dims = out.dims as readonly number[];
    const values = out.data as ArrayLike<number>;
    outputs = postprocessDa2(values, dims, transform);
  } else {
    progress(jobId, 'preprocess', 0.36, `Preparing DA3 model input (${req.inputSize}×${req.inputSize}, ImageNet norm)…`);
    const { tensor, dims: inputDims } = buildDa3ModelInput(rgba, req.width, req.height, req.inputSize);
    progress(jobId, 'inference', 0.48, `Running DA3 depth inference (${session.provider}, ${req.inputSize}px)…`);
    const input = new ort.Tensor('float32', tensor, inputDims);
    const results = await session.session.run({ [session.inputName]: input });
    const out = results[session.outputName];
    if (!out) throw new WorkerFailure('invalid-output', `Model output "${session.outputName}" is missing`);
    const dims = out.dims as readonly number[];
    const values = out.data as ArrayLike<number>;
    let conf: { values: ArrayLike<number>; dims: readonly number[] } | null = null;
    if (results.confidence) {
      conf = { values: results.confidence.data as ArrayLike<number>, dims: results.confidence.dims as readonly number[] };
    }
    outputs = postprocessDa3(values, dims, conf, req.width, req.height);
  }
  return outputs;
}

function postprocessDa2(values: ArrayLike<number>, dims: readonly number[], transform: ModelInputTransform): RunOutputs {
  const normalized = normalizeDepthOutput(values, dims);
  const cropped8 = cropDepthToSource(normalized.data, transform, normalized.width, normalized.height);
  const f = normalizeDepthFloat(values, dims);
  const rawFloat = cropFloatToSource(f.data, transform, f.width, f.height);
  return {
    depth: cropped8,
    rawFloat,
    confidence: null,
    inferenceWidth: transform.scaledWidth,
    inferenceHeight: transform.scaledHeight,
    stats: normalized.stats,
    confidenceAvailable: false,
    modelOutputDims: [...dims],
  };
}

function postprocessDa3(
  values: ArrayLike<number>,
  dims: readonly number[],
  conf: { values: ArrayLike<number>; dims: readonly number[] } | null,
  srcW: number,
  srcH: number,
): RunOutputs {
  const normalized = normalizeDepthOutput(values, dims);
  // DA3 predicted_depth is inverse depth (higher = farther) relative to DA2 /
  // Tiefling (higher = nearer). Invert so FabPoser's bright = near convention
  // holds uniformly for every adapter.
  const depthNormal = resamplePlaneToSource(normalized.data, normalized.width, normalized.height, srcW, srcH, false);
  const depth = new Uint8Array(depthNormal.length);
  for (let i = 0; i < depth.length; i++) depth[i] = 255 - depthNormal[i];
  const f = normalizeDepthFloat(values, dims);
  const rawNormal = resamplePlaneToSource(f.data, f.width, f.height, srcW, srcH, true);
  const rawFloat = new Float32Array(rawNormal.length);
  for (let i = 0; i < rawFloat.length; i++) rawFloat[i] = 1 - rawNormal[i];
  let confidence: Uint8Array | null = null;
  if (conf) {
    try {
      const cn = normalizeDepthOutput(conf.values, conf.dims);
      confidence = resamplePlaneToSource(cn.data, cn.width, cn.height, srcW, srcH, false);
    } catch {
      confidence = null;
    }
  }
  return {
    depth,
    rawFloat,
    confidence,
    inferenceWidth: normalized.width,
    inferenceHeight: normalized.height,
    stats: normalized.stats,
    confidenceAvailable: Boolean(confidence),
    modelOutputDims: [...dims],
  };
}

async function handleRun(req: WorkerRunRequest): Promise<void> {
  const started = performance.now();
  const jobId = req.jobId;
  const rgba = new Uint8Array(req.rgba);
  const attemptPrimary = req.precision !== 'int8-dynamic' && req.preferWebgpu;
  let webgpuAttempted = false;
  let webgpuFailure: string | null = null;
  let providerNote = '';
  let provider: 'webgpu' | 'wasm' = 'wasm';
  let usedArtifacts = req.primary;
  let selectedPrecision = req.precision;
  let fetchMs = 0;
  let hashMs = 0;
  let sessionMs = 0;
  let inferenceMs = 0;
  let postMs = 0;

  const hasGpu = attemptPrimary ? await probeWebGpu() : false;

  const tryPath = async (
    artifacts: ModelFileArtifact[],
    preferProvider: 'webgpu' | 'wasm',
    fetchFractionStart: number,
    fetchSpan: number,
  ): Promise<{
    session: CachedSession;
    outputs: RunOutputs;
    fetchMs: number;
    hashMs: number;
    sessionMs: number;
    inferenceMs: number;
    postMs: number;
  }> => {
    progress(jobId, 'hash', fetchFractionStart, 'Loading and verifying model artifacts…');
    const fetched = await fetchArtifacts(artifacts, jobId, preferProvider === 'webgpu' ? 'GPU' : 'portable', fetchFractionStart, fetchSpan);
    const sessionKey = `${req.family}:${artifacts.map((a) => a.artifactId + ':' + a.sha256).join(',')}:${preferProvider}`;
    let session = cached && cached.key === sessionKey ? cached : null;
    let sessMs = 0;
    if (!session) {
      if (cached) await closeCached();
      progress(jobId, 'session', 0.32, `Creating ${req.family.toUpperCase()} session (${preferProvider})…`);
      const s0 = performance.now();
      session = await createSession(artifacts, fetched.bytes, preferProvider, sessionKey, req.family);
      sessMs = performance.now() - s0;
      cached = session;
    }
    const i0 = performance.now();
    const outputs = await runInferenceSuccess(session, req, rgba, jobId);
    inferenceMs = performance.now() - i0;
    void sessionMs;
    void postMs;
    return { session, outputs, fetchMs: fetched.fetchMs, hashMs: fetched.hashMs, sessionMs: sessMs, inferenceMs, postMs: 0 };
  };

  try {
    if (req.protocol !== DEPTH_PROTOCOL_VERSION) throw new WorkerFailure('inference-failed', 'Unsupported worker protocol version');
    let outputs: RunOutputs | null = null;
    let session: CachedSession | null = null;

    if (attemptPrimary && hasGpu) {
      webgpuAttempted = true;
      try {
        progress(jobId, 'probe', 0.03, 'WebGPU adapter found; loading GPU artifacts…');
        const path = await tryPath(req.primary, 'webgpu', 0.05, 0.25);
        session = path.session;
        outputs = path.outputs;
        provider = 'webgpu';
        fetchMs += path.fetchMs;
        hashMs += path.hashMs;
        sessionMs += path.sessionMs;
        inferenceMs = Math.max(inferenceMs, path.inferenceMs);
        postMs += path.postMs;
        providerNote = 'WebGPU session created and validated by a real inference run';
      } catch (err) {
        webgpuFailure = err instanceof Error ? err.message : String(err);
        providerNote = `WebGPU attempt failed: ${webgpuFailure}`;
        await closeCached();
        try {
          if (req.fallback && req.fallback.length > 0) {
            // Fetch a fallback artifact set (e.g. quantized model for WASM).
            progress(jobId, 'fallback', 0.3, 'WebGPU path failed; falling back to portable WASM artifact…');
            const fb = await tryPath(req.fallback, 'wasm', 0.32, 0.15);
            session = fb.session;
            outputs = fb.outputs;
            usedArtifacts = req.fallback;
            selectedPrecision = req.precision === 'fp16' ? 'int8-dynamic' : req.precision;
            provider = 'wasm';
            fetchMs += fb.fetchMs;
            hashMs += fb.hashMs;
            sessionMs += fb.sessionMs;
            inferenceMs = Math.max(inferenceMs, fb.inferenceMs);
            postMs += fb.postMs;
            providerNote = `WASM fallback after failed WebGPU validation (${webgpuFailure})`;
          } else if (req.family === 'da3') {
            const fb = await tryPath(req.primary, 'wasm', 0.32, 0.05);
            session = fb.session;
            outputs = fb.outputs;
            provider = 'wasm';
            fetchMs += fb.fetchMs;
            hashMs += fb.hashMs;
            sessionMs += fb.sessionMs;
            inferenceMs = Math.max(inferenceMs, fb.inferenceMs);
            providerNote = `WASM fallback after failed WebGPU validation (${webgpuFailure})`;
          } else {
            throw err;
          }
        } catch (fbErr) {
          const primaryMissing = err instanceof WorkerFailure && err.code === 'model-missing';
          const fallbackMissing = fbErr instanceof WorkerFailure && fbErr.code === 'model-missing';
          if (primaryMissing && fallbackMissing) {
            throw new WorkerFailure(
              'model-missing',
              'Depth model files are not installed. Run "npm run fetch:model" (Fast) or "npm run fetch:model -- all" (adds DA3 Small), or import a custom depth map.',
            );
          }
          throw new WorkerFailure(
            'inference-failed',
            `WebGPU failed (${webgpuFailure}); fallback failed (${fbErr instanceof Error ? fbErr.message : String(fbErr)})`,
          );
        }
      }
    } else if (req.family === 'da2' && req.primary[0]?.url.includes('fp16')) {
      // No WebGPU adapter: skip the GPU-only FP16 artifact and use the fallback.
      if (!req.fallback || req.fallback.length === 0) {
        throw new WorkerFailure(
          'inference-failed',
          'WebGPU is not available in this runtime and no WASM fallback artifact was configured.',
        );
      }
      const fb = await tryPath(req.fallback, 'wasm', 0.05, 0.3);
      session = fb.session;
      outputs = fb.outputs;
      usedArtifacts = req.fallback;
      selectedPrecision = req.precision === 'fp16' ? 'int8-dynamic' : req.precision;
      provider = 'wasm';
      fetchMs += fb.fetchMs;
      hashMs += fb.hashMs;
      sessionMs += fb.sessionMs;
      inferenceMs = Math.max(inferenceMs, fb.inferenceMs);
      providerNote = 'WASM path selected because no WebGPU adapter was available';
    } else {
      // Provider preference is wasm (quantized DA2 or explicit portable DA3).
      const want = req.family === 'da3' && req.preferWebgpu && hasGpu ? 'webgpu' : 'wasm';
      const path = await tryPath(req.primary, want, 0.05, 0.3);
      session = path.session;
      outputs = path.outputs;
      provider = want;
      fetchMs += path.fetchMs;
      hashMs += path.hashMs;
      sessionMs += path.sessionMs;
      inferenceMs = Math.max(inferenceMs, path.inferenceMs);
      providerNote = want === 'webgpu' ? 'WebGPU session created and validated by a real inference run' : 'WASM single-thread SIMD path';
      if (req.family === 'da3' && want === 'webgpu') webgpuAttempted = true;
    }

    if (!session || !outputs) throw new WorkerFailure('inference-failed', 'No inference path succeeded.');

    const p0 = performance.now();
    postMs += performance.now() - p0;
    const durationMs = performance.now() - started;
    progress(jobId, 'done', 1, 'Depth map ready');

    const modelArt = usedArtifacts.find((a) => a.role === 'model')!;
    const info: WorkerModelInfo = {
      family: req.family,
      artifactId: modelArt.artifactId,
      modelId: modelArt.modelId,
      precision: req.family === 'da2' && modelArt.file.includes('quant') ? 'int8-dynamic' : selectedPrecision,
      sha256: modelArt.sha256,
      provider,
      providerValidated: provider === 'webgpu' ? Boolean(outputs) : true,
      providerNote,
      webgpuAttempted,
      webgpuFailure,
      inputName: session.inputName,
      outputName: session.outputName,
      inputDims: req.family === 'da2' ? [1, 3, req.inputSize, req.inputSize] : [1, 1, 3, req.inputSize, req.inputSize],
      outputDims: outputs.modelOutputDims,
      inputSize: req.inputSize,
      inferenceWidth: outputs.inferenceWidth,
      inferenceHeight: outputs.inferenceHeight,
      outputWidth: req.width,
      outputHeight: req.height,
      fetchMs: Math.round(fetchMs),
      hashMs: Math.round(hashMs),
      sessionMs: Math.round(sessionMs),
      inferenceMs: Math.round(inferenceMs),
      postprocessMs: Math.round(postMs),
      durationMs: Math.round(durationMs),
      confidenceAvailable: outputs.confidenceAvailable,
      stats: outputs.stats,
    };
    const depthBuf = outputs.depth.buffer as ArrayBuffer;
    const floatBuf = outputs.rawFloat.buffer as ArrayBuffer;
    const transfers: Transferable[] = [depthBuf, floatBuf];
    let confBuf: ArrayBuffer | null = null;
    if (outputs.confidence) {
      confBuf = outputs.confidence.buffer as ArrayBuffer;
      transfers.push(confBuf);
    }
    post(
      {
        protocol: DEPTH_PROTOCOL_VERSION,
        type: 'result',
        jobId,
        width: req.width,
        height: req.height,
        depth: depthBuf,
        rawFloat: floatBuf,
        confidence: confBuf,
        info,
      },
      transfers,
    );
  } catch (err) {
    const code = err instanceof WorkerFailure ? err.code : err instanceof ModelOutputError ? 'invalid-output' : 'inference-failed';
    // Recoverable input/validation failures leave a healthy session cached.
    // Anything else (session/provider/inference crash) invalidates the cached session.
    const recoverable =
      err instanceof ModelOutputError ||
      (err instanceof WorkerFailure && (err.code === 'invalid-output' || err.code === 'model-missing' || err.code === 'model-invalid'));
    const fatal = !recoverable;
    if (fatal) await closeCached();
    post({
      protocol: DEPTH_PROTOCOL_VERSION,
      type: 'error',
      jobId,
      code,
      message: err instanceof Error ? err.message : String(err),
      fatal,
    });
  }
}

let jobInFlight = false;

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const req = event.data;
  if (!req || req.protocol !== DEPTH_PROTOCOL_VERSION) return;
  if (req.type === 'init') {
    workerGeneration = (req as WorkerInitRequest).generation;
    initialized = true;
    post({ protocol: DEPTH_PROTOCOL_VERSION, type: 'ready' });
    return;
  }
  if (req.type === 'run') {
    if (!initialized || req.generation !== workerGeneration) {
      post({
        protocol: DEPTH_PROTOCOL_VERSION,
        type: 'error',
        jobId: req.jobId,
        code: 'inference-failed',
        message: 'Worker generation mismatch (stale request rejected).',
        fatal: false,
      });
      return;
    }
    if (jobInFlight) {
      // Never share a session between concurrent runs; the client cancels and
      // terminates the worker before starting another job.
      post({
        protocol: DEPTH_PROTOCOL_VERSION,
        type: 'error',
        jobId: req.jobId,
        code: 'inference-failed',
        message: 'Depth worker is busy with another job.',
        fatal: false,
      });
      return;
    }
    jobInFlight = true;
    void handleRun(req).finally(() => {
      jobInFlight = false;
    });
  }
};
