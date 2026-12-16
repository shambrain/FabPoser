// Typed messages between the UI thread and the depth inference worker (protocol v2).
export const DEPTH_PROTOCOL_VERSION = 2;

export type DepthErrorCode = 'model-missing' | 'model-invalid' | 'inference-failed' | 'invalid-output' | 'cancelled';

export interface ModelFileArtifact {
  /** Stable registry file id (model id + file name). */
  artifactId: string;
  modelId: string;
  file: string;
  /** Absolute URL the worker fetches (local app origin). */
  url: string;
  bytes: number;
  sha256: string;
  role: 'model' | 'external-data';
  externalPath?: string;
}

export interface WorkerRunRequest {
  protocol: typeof DEPTH_PROTOCOL_VERSION;
  type: 'run';
  jobId: string;
  family: 'da2' | 'da3';
  inputSize: number;
  precision: string;
  /** Artifacts for the primary (preferred) execution path. */
  primary: ModelFileArtifact[];
  /** Optional fallback artifacts (e.g. quantized WASM model when WebGPU fails). */
  fallback?: ModelFileArtifact[];
  preferWebgpu: boolean;
  /** Source RGBA pixels (transferred). */
  rgba: ArrayBuffer;
  width: number;
  height: number;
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
  jobId: string;
  width: number;
  height: number;
  /** Final source-sized 8-bit display depth (transferred). Normalized bright = near. */
  depth: ArrayBuffer;
  /** Source-sized float32 depth normalized to 0..1 from the raw model output (transferred). */
  rawFloat: ArrayBuffer;
  /** Optional 8-bit confidence map at source dims (transferred). */
  confidence: ArrayBuffer | null;
  info: WorkerModelInfo;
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
