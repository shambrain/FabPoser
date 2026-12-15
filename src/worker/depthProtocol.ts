// Typed, versioned messages between the UI thread and the depth inference worker.
export const DEPTH_PROTOCOL_VERSION = 1;

export type DepthErrorCode = 'model-missing' | 'inference-failed' | 'invalid-output' | 'cancelled';

export interface WorkerRunRequest {
  protocol: typeof DEPTH_PROTOCOL_VERSION;
  type: 'run';
  jobId: string;
  /** Raw ONNX model bytes (copied, not shared). */
  modelBytes: ArrayBuffer;
  modelSha256: string;
  modelId: string;
  /** Source RGBA pixels (transferred). */
  rgba: ArrayBuffer;
  width: number;
  height: number;
  /** Square model input size (e.g. 512). */
  size: number;
}

export type WorkerRequest = WorkerRunRequest;

export interface WorkerProgress {
  protocol: typeof DEPTH_PROTOCOL_VERSION;
  type: 'progress';
  jobId: string;
  stage: string;
  fraction: number;
  message: string;
}

export interface WorkerResult {
  protocol: typeof DEPTH_PROTOCOL_VERSION;
  type: 'result';
  jobId: string;
  width: number;
  height: number;
  /** Final source-sized 8-bit scalar depth (transferred). */
  depth: ArrayBuffer;
  backend: 'webgpu' | 'wasm';
  backendNote: string;
  durationMs: number;
  modelInputSize: number;
  stats: { min: number; max: number; constant: boolean; nonFiniteCount: number };
  mapSize: number;
}

export interface WorkerError {
  protocol: typeof DEPTH_PROTOCOL_VERSION;
  type: 'error';
  jobId: string;
  code: DepthErrorCode;
  message: string;
}

export type WorkerResponse = WorkerProgress | WorkerResult | WorkerError;

export function isWorkerResponse(value: unknown): value is WorkerResponse {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  if (v.protocol !== DEPTH_PROTOCOL_VERSION) return false;
  if (typeof v.jobId !== 'string') return false;
  return v.type === 'progress' || v.type === 'result' || v.type === 'error';
}
