/// <reference lib="webworker" />
// Dedicated ONNX Runtime Web worker for Depth Anything V2 Small inference.
// Adapted in concept from Tiefling's worker.js (MIT, Copyright (c) 2024 Robert
// Gerlach, revision 90095524e6f7b7b806e67a7379054c66d1b64a44), rebuilt with:
// session caching by model hash + provider, WebGPU probe with validated
// inference and WASM fallback, strict tensor validation and typed results.
import * as ort from 'onnxruntime-web';
import { buildModelInput, normalizeDepthOutput, pickTensorNames, cropDepthToSource, ModelOutputError } from '../lib/preprocess';
import { DEPTH_PROTOCOL_VERSION, type WorkerRequest, type WorkerResponse } from './depthProtocol';

interface CachedSession {
  key: string;
  session: ort.InferenceSession;
  provider: 'webgpu' | 'wasm';
  inputName: string;
  outputName: string;
  note: string;
}

let cached: CachedSession | null = null;
let webgpuFailureNote: string | null = null;

const ortEnv = ort.env as unknown as { wasm: { wasmPaths: string; numThreads: number; proxy: boolean } };
ortEnv.wasm.wasmPaths = `${self.location.origin}/ort/`;
// Single-threaded WASM avoids SharedArrayBuffer/COOP-COEP requirements in
// WebView2 and static hosts; still runs off the UI thread in this worker.
ortEnv.wasm.numThreads = 1;
ortEnv.wasm.proxy = false;

function post(msg: WorkerResponse, transfer?: Transferable[]): void {
  if (transfer && transfer.length > 0) self.postMessage(msg, transfer);
  else self.postMessage(msg);
}

function progress(jobId: string, stage: string, fraction: number, message: string): void {
  post({ protocol: DEPTH_PROTOCOL_VERSION, type: 'progress', jobId, stage, fraction, message });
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

async function createSession(bytes: Uint8Array, provider: 'webgpu' | 'wasm', key: string): Promise<CachedSession> {
  const session =
    provider === 'webgpu'
      ? await ort.InferenceSession.create(bytes, { executionProviders: ['webgpu'] })
      : await ort.InferenceSession.create(bytes, { executionProviders: ['wasm'] });
  const { inputName, outputName } = pickTensorNames(session.inputNames, session.outputNames);
  const note =
    provider === 'webgpu' ? 'WebGPU session created and validated by a real inference run' : 'WASM (single-thread SIMD) fallback';
  const entry: CachedSession = { key, session, provider, inputName, outputName, note };
  return entry;
}

async function runInference(
  entry: CachedSession,
  tensor: Float32Array,
  size: number,
): Promise<{ values: ArrayLike<number>; dims: readonly number[] }> {
  const input = new ort.Tensor('float32', tensor, [1, 3, size, size]);
  const results = await entry.session.run({ [entry.inputName]: input });
  const output = results[entry.outputName];
  if (!output) throw new ModelOutputError(`Model output "${entry.outputName}" is missing`);
  const dims = output.dims as readonly number[];
  const data = output.data as ArrayLike<number>;
  if (!data || typeof data.length !== 'number') throw new ModelOutputError('Model output has no data');
  return { values: data, dims };
}

async function handleRun(req: WorkerRequest): Promise<void> {
  const started = performance.now();
  const jobId = req.jobId;
  try {
    if (req.protocol !== DEPTH_PROTOCOL_VERSION) {
      throw new Error('Unsupported worker protocol version');
    }
    progress(jobId, 'preprocess', 0.05, 'Preparing model input (letterbox + normalize)…');
    const rgba = new Uint8Array(req.rgba);
    const { tensor, transform } = buildModelInput(rgba, req.width, req.height, req.size);

    const key = `${req.modelSha256}:${req.size}`;
    if (cached && cached.key !== key) await closeCached();

    const modelBytes = new Uint8Array(req.modelBytes);
    if (modelBytes.length === 0) throw new Error('Model file is empty');

    // Try WebGPU only when the worker actually exposes WebGPU and no previous
    // WebGPU attempt failed for this worker session.
    let webgpuAvailable = false;
    let webgpuSkipNote = webgpuFailureNote ?? '';
    if (!cached && !webgpuFailureNote) {
      try {
        const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown | null> } }).gpu;
        if (gpu) {
          progress(jobId, 'probe', 0.12, 'Probing WebGPU adapter…');
          const adapter = await gpu.requestAdapter();
          webgpuAvailable = Boolean(adapter);
          if (!webgpuAvailable) webgpuSkipNote = 'WebGPU present but no adapter available';
        } else {
          webgpuSkipNote = 'WebGPU not exposed in this runtime';
        }
      } catch (err) {
        webgpuSkipNote = `WebGPU probe failed: ${err instanceof Error ? err.message : String(err)}`;
      }
    }

    let backend: 'webgpu' | 'wasm' = 'wasm';
    let result: { values: ArrayLike<number>; dims: readonly number[] } | null = null;
    let note = '';

    if (!cached && webgpuAvailable) {
      try {
        progress(jobId, 'session', 0.22, 'Creating WebGPU session…');
        const wgpu = await createSession(modelBytes, 'webgpu', key);
        progress(jobId, 'inference', 0.45, `Running depth inference (WebGPU, ${req.size}px)…`);
        result = await runInference(wgpu, tensor, req.size);
        cached = wgpu;
        backend = 'webgpu';
        note = wgpu.note;
      } catch (err) {
        webgpuFailureNote = `WebGPU attempt failed: ${err instanceof Error ? err.message : String(err)}`;
        webgpuSkipNote = webgpuFailureNote;
        await closeCached();
        result = null;
      }
    }

    if (result === null) {
      if (!cached) {
        progress(jobId, 'session', 0.3, 'Loading model session (WASM)…');
        cached = await createSession(modelBytes, 'wasm', key);
      }
      progress(jobId, 'inference', 0.5, `Running depth inference (WASM, ${req.size}px)…`);
      result = await runInference(cached, tensor, req.size);
      backend = cached.provider;
      note = webgpuFailureNote ? `WASM fallback after WebGPU validation failure (${webgpuFailureNote})` : cached.note;
      if (webgpuSkipNote && !webgpuFailureNote) note = `WASM fallback: ${webgpuSkipNote}`;
    }

    progress(jobId, 'postprocess', 0.85, 'Normalizing and reprojecting depth map…');
    const normalized = normalizeDepthOutput(result.values, result.dims);
    const cropped = cropDepthToSource(normalized.data, transform, normalized.width, normalized.height);
    const durationMs = performance.now() - started;
    progress(jobId, 'done', 1, 'Depth map ready');
    const buffer = cropped.buffer as ArrayBuffer;
    post(
      {
        protocol: DEPTH_PROTOCOL_VERSION,
        type: 'result',
        jobId,
        width: req.width,
        height: req.height,
        depth: buffer,
        backend,
        backendNote: note,
        durationMs,
        modelInputSize: req.size,
        stats: normalized.stats,
        mapSize: req.size,
      },
      [buffer],
    );
  } catch (err) {
    const isOutputError = err instanceof ModelOutputError;
    post({
      protocol: DEPTH_PROTOCOL_VERSION,
      type: 'error',
      jobId,
      code: isOutputError ? 'invalid-output' : 'inference-failed',
      message: err instanceof Error ? err.message : String(err),
    });
  }
}

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const req = event.data;
  if (!req || req.type !== 'run') return;
  void handleRun(req);
};
