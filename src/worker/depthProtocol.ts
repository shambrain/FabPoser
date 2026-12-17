// Typed messages between the UI thread and the depth inference worker (protocol v3).
export const DEPTH_PROTOCOL_VERSION = 3;

export type DepthErrorCode = 'model-missing' | 'model-invalid' | 'inference-failed' | 'invalid-output' | 'cancelled' | 'timeout';

export interface ModelFileArtifact {
  artifactId: string;
  modelId: string;
  file: string;
  url: string;
  bytes: number;
  sha256: string;
  role: 'model' | 'external-data';
  externalPath?: string;
}

export interface WorkerInitRequest {
  protocol: typeof DEPTH_PROTOCOL_VERSION;
  type: 'init';
  generation: number;
}

export interface WorkerReady {
  protocol: typeof DEPTH_PROTOCOL_VERSION;
  type: 'ready';
  generation: number;
}

export interface WorkerRunRequest {
  protocol: typeof DEPTH_PROTOCOL_VERSION;
  type: 'run';
  generation: number;
  jobId: string;
  family: 'da2' | 'da3';
  inputSize: number;
  precision: string;
  primary: ModelFileArtifact[];
  fallback?: ModelFileArtifact[];
  preferWebgpu: boolean;
  rgba: ArrayBuffer;
  width: number;
  height: number;
}

export type WorkerRequest = WorkerInitRequest | WorkerRunRequest;

export interface WorkerProgress {
  protocol: typeof DEPTH_PROTOCOL_VERSION;
  type: 'progress';
  generation: number;
  jobId: string;
  stage: string;
  fraction: number;
  message: string;
}

export interface WorkerModelInfo {
  family: 'da2' | 'da3';
  artifactId: string;
  modelId: string;
  precision: string;
  sha256: string;
  provider: 'webgpu' | 'wasm';
  providerValidated: boolean;
  providerNote: string;
  webgpuAttempted: boolean;
  webgpuFailure: string | null;
  inputName: string;
  outputName: string;
  inputDims: number[];
  outputDims: number[];
  inputSize: number;
  inferenceWidth: number;
  inferenceHeight: number;
  outputWidth: number;
  outputHeight: number;
  fetchMs: number;
  hashMs: number;
  sessionMs: number;
  inferenceMs: number;
  postprocessMs: number;
  durationMs: number;
  confidenceAvailable: boolean;
  stats: { min: number; max: number; constant: boolean; nonFiniteCount: number };
}

export interface WorkerResult {
  protocol: typeof DEPTH_PROTOCOL_VERSION;
  type: 'result';
  generation: number;
  jobId: string;
  width: number;
  height: number;
  depth: ArrayBuffer;
  rawFloat: ArrayBuffer;
  confidence: ArrayBuffer | null;
  info: WorkerModelInfo;
}

export interface WorkerError {
  protocol: typeof DEPTH_PROTOCOL_VERSION;
  type: 'error';
  generation: number;
  jobId: string;
  code: DepthErrorCode;
  message: string;
  /** True when the worker/session should be discarded (client restarts the worker). */
  fatal: boolean;
}

export type WorkerResponse = WorkerReady | WorkerProgress | WorkerResult | WorkerError;

export function isWorkerResponse(value: unknown): value is WorkerResponse {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  if (v.protocol !== DEPTH_PROTOCOL_VERSION) return false;
  if (typeof v.generation !== 'number') return false;
  if (v.type === 'ready') return true;
  if (typeof v.jobId !== 'string') return false;
  return v.type === 'progress' || v.type === 'result' || v.type === 'error';
}
