// UI-thread manager for the depth inference worker (protocol v2).
// Resolves registry artifacts to local URLs, tracks job IDs, cancels by worker
// termination, restarts after failures and drops stale worker events.
import { findFile, getModel, type DepthModelDescriptor } from '../models/registry';
import {
  DEPTH_PROTOCOL_VERSION,
  isWorkerResponse,
  type DepthErrorCode,
  type ModelFileArtifact,
  type WorkerModelInfo,
  type WorkerRequest,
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
  /** Test seam. */
  workerFactory?: () => Worker;
  /** Base URL for local model files (defaults to the app's ./models/ directory). */
  modelBaseUrl?: string;
}

interface ActiveJob {
  jobId: string;
  resolve: (r: DepthRunResult) => void;
  reject: (e: Error) => void;
  onProgress: (p: DepthClientProgress) => void;
}

function absoluteModelUrl(file: string, base?: string): string {
  const rel = `models/${file}`;
  try {
    const anchor = base ?? (typeof document !== 'undefined' ? document.baseURI : self.location.href);
    return new URL(rel, anchor).href;
  } catch {
    return `./${rel}`;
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
  private worker: Worker | null = null;
  private active: ActiveJob | null = null;
  private seq = 0;

  constructor(options: DepthClientOptions = {}) {
    this.baseUrl = options.modelBaseUrl;
    this.workerFactory =
      options.workerFactory ?? (() => new Worker(new URL('./depthWorker.ts', import.meta.url), { type: 'module', name: 'fabposer-depth' }));
  }

  get busy(): boolean {
    return this.active !== null;
  }

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    const worker = this.workerFactory();
    worker.onmessage = (event: MessageEvent) => {
      if (this.worker !== worker) return; // ignore events from a terminated/stale worker
      this.handleMessage(event.data);
    };
    worker.onerror = (event: ErrorEvent) => {
      if (this.worker !== worker) return;
      const message = event.message || 'Depth worker crashed';
      this.failActive(new DepthJobError('inference-failed', `Depth worker failed: ${message}`));
      this.restartWorker();
    };
    worker.onmessageerror = () => {
      if (this.worker !== worker) return;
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
    const depth = new Uint8Array(raw.depth);
    const rawFloat = new Float32Array(raw.rawFloat);
    const confidence = raw.confidence ? new Uint8Array(raw.confidence) : null;
    if (
      depth.length !== raw.width * raw.height ||
      rawFloat.length !== raw.width * raw.height ||
      (confidence && confidence.length !== raw.width * raw.height)
    ) {
      this.active = null;
      job.reject(new DepthJobError('invalid-output', 'Depth worker returned buffers with wrong dimensions.'));
      return;
    }
    this.active = null;
    job.resolve({
      jobId: raw.jobId,
      width: raw.width,
      height: raw.height,
      data: depth,
      rawFloat,
      confidence,
      info: raw.info,
    });
  }

  /** Start a depth job for a registry model id. Cancels any active job first. */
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
    if (!model) {
      return {
        jobId,
        promise: Promise.reject(new DepthJobError('model-invalid', `Unknown depth model "${input.modelId}".`)),
      };
    }
    if (!findFile(model, 'model')) {
      return {
        jobId,
        promise: Promise.reject(new DepthJobError('model-missing', `${model.name} is not downloadable in this build.`)),
      };
    }
    const fallbackModel = input.fallbackModelId ? getModel(input.fallbackModelId) : undefined;
    const promise = new Promise<DepthRunResult>((resolve, reject) => {
      const job: ActiveJob = { jobId, resolve, reject, onProgress };
      this.active = job;
      try {
        const worker = this.ensureWorker();
        const copy = new Uint8Array(input.rgba.length);
        copy.set(input.rgba);
        const request: WorkerRequest = {
          protocol: DEPTH_PROTOCOL_VERSION,
          type: 'run',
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
        worker.postMessage(request, [copy.buffer]);
      } catch (err) {
        this.active = null;
        reject(
          err instanceof DepthJobError ? err : new DepthJobError('inference-failed', err instanceof Error ? err.message : String(err)),
        );
      }
    });
    return { jobId, promise };
  }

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
  }
}
