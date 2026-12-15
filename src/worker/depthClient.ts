// UI-thread manager for the depth inference worker: job IDs, cancellation
// (worker termination), restart after failure, model fetching and stale-event
// filtering. The worker is never created at import time.
import { DEPTH_MODEL } from '../models/depthAnything';
import { DEPTH_PROTOCOL_VERSION, isWorkerResponse, type DepthErrorCode, type WorkerRequest } from './depthProtocol';

export interface DepthClientProgress {
  stage: string;
  fraction: number;
  message: string;
}

export interface DepthRunResult {
  jobId: string;
  width: number;
  height: number;
  data: Uint8Array;
  backend: 'webgpu' | 'wasm';
  backendNote: string;
  durationMs: number;
  modelInputSize: number;
  mapSize: number;
  stats: { min: number; max: number; constant: boolean; nonFiniteCount: number };
}

export class DepthJobError extends Error {
  code: DepthErrorCode;
  constructor(code: DepthErrorCode, message: string) {
    super(message);
    this.name = code === 'cancelled' ? 'DepthJobCancelledError' : 'DepthJobError';
    this.code = code;
  }
}

export class DepthJobCancelledError extends DepthJobError {
  constructor() {
    super('cancelled', 'Depth generation cancelled.');
    this.name = 'DepthJobCancelledError';
  }
}

export interface DepthClientOptions {
  modelUrl?: string;
  /** Test seam: inject a Worker-like factory. */
  workerFactory?: () => Worker;
  /** Test seam: inject a model loader. */
  loadModel?: (url: string) => Promise<ArrayBuffer>;
}

interface ActiveJob {
  jobId: string;
  resolve: (r: DepthRunResult) => void;
  reject: (e: Error) => void;
  onProgress: (p: DepthClientProgress) => void;
}

async function defaultLoadModel(url: string): Promise<ArrayBuffer> {
  let res: Response;
  try {
    res = await fetch(url, { cache: 'force-cache' });
  } catch {
    throw new DepthJobError(
      'model-missing',
      'Depth Anything V2 Small model is not installed. Run "npm run fetch:model" or use a custom depth map.',
    );
  }
  if (!res.ok) {
    throw new DepthJobError(
      'model-missing',
      `Depth Anything V2 Small model file was not found (${res.status}). Run "npm run fetch:model" or import a custom depth map.`,
    );
  }
  const buf = await res.arrayBuffer();
  if (buf.byteLength === 0) throw new DepthJobError('model-missing', 'Model file is empty.');
  return buf;
}

export class DepthClient {
  private readonly modelUrl: string;
  private readonly workerFactory: () => Worker;
  private readonly loadModel: (url: string) => Promise<ArrayBuffer>;
  private worker: Worker | null = null;
  private active: ActiveJob | null = null;
  private seq = 0;
  private modelBytes: ArrayBuffer | null = null;
  private modelPromise: Promise<ArrayBuffer> | null = null;

  constructor(options: DepthClientOptions = {}) {
    this.modelUrl = options.modelUrl ?? DEPTH_MODEL.url;
    this.workerFactory =
      options.workerFactory ?? (() => new Worker(new URL('./depthWorker.ts', import.meta.url), { type: 'module', name: 'fabposer-depth' }));
    this.loadModel = options.loadModel ?? defaultLoadModel;
  }

  get busy(): boolean {
    return this.active !== null;
  }

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    const worker = this.workerFactory();
    worker.onmessage = (event: MessageEvent) => this.handleMessage(event.data);
    worker.onerror = (event: ErrorEvent) => {
      const message = event.message || 'Depth worker crashed';
      this.failActive(new DepthJobError('inference-failed', `Depth worker failed: ${message}`));
      this.restartWorker();
    };
    worker.onmessageerror = () => {
      this.failActive(new DepthJobError('invalid-output', 'Depth worker returned an unreadable message.'));
      this.restartWorker();
    };
    this.worker = worker;
    return worker;
  }

  private restartWorker(): void {
    if (this.worker) {
      try {
        this.worker.terminate();
      } catch {
        // ignore
      }
      this.worker = null;
    }
  }

  private failActive(error: Error): void {
    const job = this.active;
    this.active = null;
    if (job) job.reject(error);
  }

  private handleMessage(raw: unknown): void {
    if (!isWorkerResponse(raw)) return;
    const job = this.active;
    // Stale/unknown job events are dropped.
    if (!job || raw.jobId !== job.jobId) return;
    if (raw.type === 'progress') {
      job.onProgress({ stage: raw.stage, fraction: raw.fraction, message: raw.message });
      return;
    }
    if (raw.type === 'error') {
      this.active = null;
      job.reject(new DepthJobError(raw.code, raw.message));
      return;
    }
    if (raw.type === 'result') {
      const depth = new Uint8Array(raw.depth);
      if (depth.length !== raw.width * raw.height) {
        this.active = null;
        job.reject(new DepthJobError('invalid-output', 'Depth worker returned a buffer with wrong dimensions.'));
        return;
      }
      this.active = null;
      job.resolve({
        jobId: raw.jobId,
        width: raw.width,
        height: raw.height,
        data: depth,
        backend: raw.backend,
        backendNote: raw.backendNote,
        durationMs: raw.durationMs,
        modelInputSize: raw.modelInputSize,
        mapSize: raw.mapSize,
        stats: raw.stats,
      });
    }
  }

  /** Start a depth job. Cancels any active job first. Returns the jobId synchronously. */
  start(
    input: { rgba: Uint8Array; width: number; height: number; size: number; modelId?: string; modelSha256?: string },
    onProgress: (p: DepthClientProgress) => void,
  ): { jobId: string; promise: Promise<DepthRunResult> } {
    if (this.active) this.cancelActive();
    const jobId = `depth-${++this.seq}-${Date.now()}`;
    const promise = new Promise<DepthRunResult>((resolve, reject) => {
      const job: ActiveJob = { jobId, resolve, reject, onProgress };
      this.active = job;
      void (async () => {
        try {
          onProgress({ stage: 'model', fraction: 0.02, message: 'Checking local model file…' });
          const model = await this.getModel();
          if (this.active !== job) return; // cancelled/replaced while loading model
          const worker = this.ensureWorker();
          // Copy RGBA so the caller's buffer stays reusable; transfer the copy.
          const copy = new Uint8Array(input.rgba.length);
          copy.set(input.rgba);
          const request: WorkerRequest = {
            protocol: DEPTH_PROTOCOL_VERSION,
            type: 'run',
            jobId,
            modelBytes: model.slice(0),
            modelSha256: input.modelSha256 ?? DEPTH_MODEL.sha256,
            modelId: input.modelId ?? DEPTH_MODEL.id,
            rgba: copy.buffer,
            width: input.width,
            height: input.height,
            size: input.size,
          };
          worker.postMessage(request, [copy.buffer]);
        } catch (err) {
          if (this.active === job) {
            this.active = null;
            reject(
              err instanceof DepthJobError ? err : new DepthJobError('inference-failed', err instanceof Error ? err.message : String(err)),
            );
          }
        }
      })();
    });
    return { jobId, promise };
  }

  private getModel(): Promise<ArrayBuffer> {
    if (this.modelBytes) return Promise.resolve(this.modelBytes);
    if (!this.modelPromise) {
      this.modelPromise = this.loadModel(this.modelUrl)
        .then((bytes) => {
          this.modelBytes = bytes;
          return bytes;
        })
        .catch((err) => {
          this.modelPromise = null;
          throw err;
        });
    }
    return this.modelPromise;
  }

  /**
   * Cancel the active job. ORT inference is not abortable mid-run, so the
   * worker is terminated and recreated for the next job (sessions are closed).
   */
  cancelActive(): void {
    const job = this.active;
    if (!job) return;
    this.active = null;
    this.restartWorker();
    job.reject(new DepthJobCancelledError());
  }

  dispose(): void {
    const job = this.active;
    this.active = null;
    if (job) job.reject(new DepthJobCancelledError());
    this.restartWorker();
    this.modelBytes = null;
    this.modelPromise = null;
  }
}
