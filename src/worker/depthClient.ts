// UI-thread manager for the depth inference worker (protocol v3).
// Provides generation-tagged init handshake, job IDs, timeout, cancellation by
// worker termination, proactive restart after fatal errors and stale filtering.
import { findFile, getModel, type DepthModelDescriptor } from '../models/registry';
import {
  DEPTH_PROTOCOL_VERSION,
  isWorkerResponse,
  type DepthErrorCode,
  type ModelFileArtifact,
  type WorkerModelInfo,
  type WorkerRequest,
  type WorkerResponse,
} from './depthProtocol';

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
  rawFloat: Float32Array;
  confidence: Uint8Array | null;
  info: WorkerModelInfo;
}

export class DepthJobError extends Error {
  code: DepthErrorCode;
  fatal: boolean;
  constructor(code: DepthErrorCode, message: string, fatal = false) {
    super(message);
    this.name = code === 'cancelled' ? 'DepthJobCancelledError' : 'DepthJobError';
    this.code = code;
    this.fatal = fatal;
  }
}

export class DepthJobCancelledError extends DepthJobError {
  constructor() {
    super('cancelled', 'Depth generation cancelled.');
    this.name = 'DepthJobCancelledError';
  }
}

export interface DepthClientOptions {
  workerFactory?: () => Worker;
  modelBaseUrl?: string;
  /** Per-job inference timeout in ms (default 180s). */
  timeoutMs?: number;
  /** Worker init handshake timeout in ms (default 5s). */
  initTimeoutMs?: number;
}

interface ActiveJob {
  jobId: string;
  generation: number;
  resolve: (r: DepthRunResult) => void;
  reject: (e: Error) => void;
  onProgress: (p: DepthClientProgress) => void;
  timeoutId: ReturnType<typeof setTimeout> | null;
}

function absoluteModelUrl(file: string, base?: string): string {
  try {
    if (base && base.endsWith('/')) return new URL(file, base).href;
    const rel = `models/${file}`;
    const anchor = base ?? (typeof document !== 'undefined' ? document.baseURI : self.location.href);
    return new URL(rel, anchor).href;
  } catch {
    return `./models/${file}`;
  }
}

export function artifactsForModel(model: DepthModelDescriptor, baseUrl?: string): ModelFileArtifact[] {
  return model.files.map((f) => ({
    artifactId: `${model.id}:${f.role === 'model' ? 'model' : f.file}`,
    modelId: model.id,
    file: f.file,
    url: absoluteModelUrl(f.file, baseUrl),
    bytes: f.bytes,
    sha256: f.sha256,
    role: f.role,
    externalPath: f.externalPath,
  }));
}

export class DepthClient {
  private readonly workerFactory: () => Worker;
  private readonly baseUrl?: string;
  private readonly timeoutMs: number;
  private readonly initTimeoutMs: number;
  private worker: Worker | null = null;
  private active: ActiveJob | null = null;
  private seq = 0;
  private generation = 0;
  private ready = false;
  private readyWaiters: { resolve: () => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> } | null = null;

  constructor(options: DepthClientOptions = {}) {
    this.baseUrl = options.modelBaseUrl;
    this.timeoutMs = options.timeoutMs ?? 900000;
    this.initTimeoutMs = options.initTimeoutMs ?? 60000;
    this.workerFactory =
      options.workerFactory ?? (() => new Worker(new URL('./depthWorker.ts', import.meta.url), { type: 'module', name: 'fabposer-depth' }));
  }

  get busy(): boolean {
    return this.active !== null;
  }

  get workerGeneration(): number {
    return this.generation;
  }

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    const worker = this.workerFactory();
    const generation = ++this.generation;
    this.ready = false;
    const settleReady = (ok: boolean, error?: Error) => {
      const waiter = this.readyWaiters;
      if (!waiter) return;
      clearTimeout(waiter.timer);
      this.readyWaiters = null;
      if (ok) waiter.resolve();
      else waiter.reject(error ?? new Error('Worker failed to initialize'));
    };
    worker.onmessage = (event: MessageEvent) => {
      if (this.worker !== worker) return; // stale/terminated worker
      const raw = event.data;
      if (!isWorkerResponse(raw) || raw.generation !== generation) return;
      if (raw.type === 'ready') {
        if (!this.ready) {
          this.ready = true;
          settleReady(true);
        }
        return;
      }
      this.handleMessage(raw);
    };
    worker.onerror = (event: ErrorEvent) => {
      if (this.worker !== worker) return;
      const message = event.message || 'Depth worker crashed';
      this.ready = false;
      settleReady(false, new DepthJobError('inference-failed', `Depth worker failed: ${message}`, true));
      this.failActive(new DepthJobError('inference-failed', `Depth worker failed: ${message}`, true));
      this.restartWorker();
    };
    worker.onmessageerror = () => {
      if (this.worker !== worker) return;
      this.ready = false;
      settleReady(false, new DepthJobError('invalid-output', 'Depth worker returned an unreadable message.'));
      this.failActive(new DepthJobError('invalid-output', 'Depth worker returned an unreadable message.'));
      this.restartWorker();
    };
    this.worker = worker;
    // Init handshake; the worker replies ready with the generation id.
    worker.postMessage({ protocol: DEPTH_PROTOCOL_VERSION, type: 'init', generation } satisfies WorkerRequest);
    return worker;
  }

  private waitForReady(): Promise<void> {
    if (this.ready) return Promise.resolve();
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (!this.readyWaiters) return;
        this.readyWaiters = null;
        this.restartWorker();
        reject(new DepthJobError('inference-failed', 'Depth worker initialization timed out.', true));
      }, this.initTimeoutMs);
      this.readyWaiters = { resolve, reject, timer };
    });
  }

  private restartWorker(): void {
    const waiter = this.readyWaiters;
    if (waiter) {
      clearTimeout(waiter.timer);
      this.readyWaiters = null;
    }
    this.ready = false;
    if (this.worker) {
      try {
        this.worker.terminate();
      } catch {
        // ignore
      }
      this.worker = null;
    }
  }

  private clearJobTimer(job: ActiveJob): void {
    if (job.timeoutId !== null) {
      clearTimeout(job.timeoutId);
      job.timeoutId = null;
    }
  }

  private failActive(error: Error): void {
    const job = this.active;
    this.active = null;
    if (job) {
      this.clearJobTimer(job);
      job.reject(error);
    }
  }

  private handleMessage(raw: WorkerResponse): void {
    const job = this.active;
    if (!job || raw.type === 'ready' || raw.jobId !== job.jobId || raw.generation !== job.generation) return;
    if (raw.type === 'progress') {
      job.onProgress({ stage: raw.stage, fraction: raw.fraction, message: raw.message });
      return;
    }
    if (raw.type === 'error') {
      this.active = null;
      this.clearJobTimer(job);
      if (raw.fatal) this.restartWorker();
      job.reject(new DepthJobError(raw.code, raw.message, raw.fatal));
      return;
    }
    const depth = new Uint8Array(raw.depth);
    const rawFloat = new Float32Array(raw.rawFloat);
    const confidence = raw.confidence ? new Uint8Array(raw.confidence) : null;
    if (
      depth.length !== raw.width * raw.height ||
      rawFloat.length !== raw.width * raw.height ||
      (confidence && confidence.length !== raw.width * raw.height)
    ) {
      this.active = null;
      this.clearJobTimer(job);
      job.reject(new DepthJobError('invalid-output', 'Depth worker returned buffers with wrong dimensions.'));
      return;
    }
    this.active = null;
    this.clearJobTimer(job);
    job.resolve({ jobId: raw.jobId, width: raw.width, height: raw.height, data: depth, rawFloat, confidence, info: raw.info });
  }

  start(
    input: {
      rgba: Uint8Array;
      width: number;
      height: number;
      modelId: string;
      inputSize: number;
      fallbackModelId?: string;
      preferWebgpu?: boolean;
    },
    onProgress: (p: DepthClientProgress) => void,
  ): { jobId: string; promise: Promise<DepthRunResult> } {
    if (this.active) this.cancelActive();
    const jobId = `depth-${++this.seq}-${Date.now()}`;
    const model = getModel(input.modelId);
    if (!model) return { jobId, promise: Promise.reject(new DepthJobError('model-invalid', `Unknown depth model "${input.modelId}".`)) };
    if (!findFile(model, 'model')) {
      return { jobId, promise: Promise.reject(new DepthJobError('model-missing', `${model.name} is not downloadable in this build.`)) };
    }
    const fallbackModel = input.fallbackModelId ? getModel(input.fallbackModelId) : undefined;
    const promise = new Promise<DepthRunResult>((resolve, reject) => {
      const job: ActiveJob = { jobId, generation: 0, resolve, reject, onProgress, timeoutId: null };
      this.active = job;
      void (async () => {
        try {
          const worker = this.ensureWorker();
          job.generation = this.generation;
          await this.waitForReady();
          if (this.active !== job) return; // cancelled/replaced during handshake
          const copy = new Uint8Array(input.rgba.length);
          copy.set(input.rgba);
          const request: WorkerRequest = {
            protocol: DEPTH_PROTOCOL_VERSION,
            type: 'run',
            generation: job.generation,
            jobId,
            family: model.family,
            inputSize: input.inputSize,
            precision: model.precision,
            primary: artifactsForModel(model, this.baseUrl),
            fallback: fallbackModel && findFile(fallbackModel, 'model') ? artifactsForModel(fallbackModel, this.baseUrl) : undefined,
            preferWebgpu: input.preferWebgpu !== false && model.providers.includes('webgpu'),
            rgba: copy.buffer,
            width: input.width,
            height: input.height,
          };
          job.timeoutId = setTimeout(() => {
            if (this.active !== job) return;
            this.active = null;
            this.restartWorker();
            job.reject(
              new DepthJobError('timeout', `Depth inference timed out after ${Math.round(this.timeoutMs / 1000)} s; worker restarted.`),
            );
          }, this.timeoutMs);
          worker.postMessage(request, [copy.buffer]);
        } catch (err) {
          if (this.active === job) {
            this.active = null;
            this.clearJobTimer(job);
            if (err instanceof DepthJobError && err.fatal) this.restartWorker();
            reject(
              err instanceof DepthJobError ? err : new DepthJobError('inference-failed', err instanceof Error ? err.message : String(err)),
            );
          }
        }
      })();
    });
    return { jobId, promise };
  }

  cancelActive(): void {
    const job = this.active;
    if (!job) return;
    this.active = null;
    this.clearJobTimer(job);
    this.restartWorker();
    job.reject(new DepthJobCancelledError());
  }

  dispose(): void {
    const job = this.active;
    this.active = null;
    if (job) {
      this.clearJobTimer(job);
      job.reject(new DepthJobCancelledError());
    }
    this.restartWorker();
  }
}
