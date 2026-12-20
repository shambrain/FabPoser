// Versioned See-through worker/private-compute protocol contracts.
// This module is intentionally pure: request/event/result validation and
// private-endpoint safety checks are shared by local and remote backends.
import { SEETHROUGH_MAX_LAYERS, SEETHROUGH_PACKAGE_KIND, SEETHROUGH_PACKAGE_SCHEMA_VERSION } from './seeThroughPackage';
import { sha256Hex } from '../lib/sha256';
import { SEETHROUGH_UPSTREAM_REPOSITORY, SEETHROUGH_UPSTREAM_REVISION } from './seeThrough';

export const SEETHROUGH_WORKER_PROTOCOL_VERSION = 1;
export const SEETHROUGH_WORKER_STAGES = [
  'preflight',
  'validate-source',
  'load-layerdiff',
  'layerdiff',
  'write-semantic-layers',
  'unload-layerdiff',
  'load-marigold',
  'depth',
  'unload-marigold',
  'postprocess',
  'validate-outputs',
  'ready-for-import',
] as const;
export type SeeThroughWorkerStage = (typeof SEETHROUGH_WORKER_STAGES)[number];
export type SeeThroughQuantization = 'nf4' | 'none';
export type SeeThroughBackendMode = 'local' | 'private-compute';

export interface SeeThroughWorkerRequest {
  protocolVersion: 1;
  jobId: string;
  source: {
    name: string;
    width: number;
    height: number;
    sha256: string;
    alphaPresent?: boolean;
  };
  options: {
    backend: SeeThroughBackendMode;
    upstreamRepository: string;
    upstreamRevision: string;
    quantization: SeeThroughQuantization;
    resolution: number;
    depthResolution: number;
    steps: number;
    seed: number;
    groupOffload: boolean;
    cpuOffload: boolean;
    maxLayers: number;
    outputFormat: 'fabposer-seethrough-package';
    outputSchemaVersion: 1;
  };
  confirmation?: {
    explicitRemoteTransferConsent: boolean;
    endpointHost?: string;
    endpointId?: string;
  };
}

export interface SeeThroughWorkerProgress {
  protocolVersion: 1;
  jobId: string;
  stage: SeeThroughWorkerStage;
  status: 'started' | 'completed' | 'failed' | 'cancelled';
  /** Null means indeterminate; do not invent percentages. */
  fraction: number | null;
  message?: string;
  elapsedMs?: number;
}

export interface SeeThroughWorkerResult {
  protocolVersion: 1;
  jobId: string;
  status: 'succeeded' | 'failed' | 'cancelled';
  packageManifest?: string;
  manifestSha256?: string;
  layerCount?: number;
  stats?: {
    peakVramMb?: number | null;
    peakRamMb?: number | null;
    layerdiffTimeS?: number;
    marigoldTimeS?: number;
    psdTimeS?: number;
    totalTimeS?: number;
    quantization?: string;
    backend?: string;
  };
  error?: { code: string; message: string };
}

const JOB_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{1,79}$/;
const SHA256_RE = /^[0-9a-f]{64}$/;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export function validateSeeThroughWorkerRequest(input: unknown): SeeThroughWorkerRequest {
  if (!isRecord(input)) throw new Error('Worker request must be an object.');
  if (input.protocolVersion !== SEETHROUGH_WORKER_PROTOCOL_VERSION) throw new Error('Unsupported worker protocol version.');
  if (typeof input.jobId !== 'string' || !JOB_ID_RE.test(input.jobId)) throw new Error('Worker jobId is invalid.');
  if (!isRecord(input.source)) throw new Error('Worker request source is missing.');
  const src = input.source;
  const width = src.width;
  const height = src.height;
  if (
    typeof width !== 'number' ||
    typeof height !== 'number' ||
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 1 ||
    height < 1 ||
    width > 8192 ||
    height > 8192 ||
    width * height > 32_000_000
  ) {
    throw new Error('Worker request source dimensions are invalid or exceed limits.');
  }
  if (typeof src.sha256 !== 'string' || !SHA256_RE.test(src.sha256)) throw new Error('Worker request source sha256 is invalid.');
  if (typeof src.name !== 'string' || !src.name.trim() || src.name.length > 200) throw new Error('Worker request source name is invalid.');
  if (!isRecord(input.options)) throw new Error('Worker request options are missing.');
  const o = input.options;
  if (o.backend !== 'local' && o.backend !== 'private-compute') throw new Error('Worker request backend is invalid.');
  if (o.upstreamRepository !== SEETHROUGH_UPSTREAM_REPOSITORY) throw new Error('Worker request upstream repository is not pinned.');
  if (o.upstreamRevision !== SEETHROUGH_UPSTREAM_REVISION) throw new Error('Worker request upstream revision is not pinned.');
  if (o.quantization !== 'nf4' && o.quantization !== 'none') throw new Error('Worker request quantization must be nf4 or none.');
  const intIn = (key: string, min: number, max: number): number => {
    const v = o[key];
    if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max)
      throw new Error(`Worker option ${key} must be an integer ${min}..${max}.`);
    return v;
  };
  const resolution = intIn('resolution', 256, 2048);
  const depthResolution = intIn('depthResolution', 256, 2048);
  const steps = intIn('steps', 1, 150);
  const seed = intIn('seed', -2147483648, 2147483647);
  const maxLayers = intIn('maxLayers', 1, SEETHROUGH_MAX_LAYERS);
  if (o.outputFormat !== SEETHROUGH_PACKAGE_KIND || o.outputSchemaVersion !== SEETHROUGH_PACKAGE_SCHEMA_VERSION) {
    throw new Error('Worker request output format is invalid.');
  }
  if (typeof o.groupOffload !== 'boolean' || typeof o.cpuOffload !== 'boolean')
    throw new Error('Worker request offload flags must be boolean.');
  let confirmation: SeeThroughWorkerRequest['confirmation'];
  if (input.confirmation !== undefined) {
    if (!isRecord(input.confirmation)) throw new Error('Worker request confirmation is invalid.');
    const rawConsent = input.confirmation.explicitRemoteTransferConsent;
    if (rawConsent !== undefined && typeof rawConsent !== 'boolean') {
      throw new Error('Worker request confirmation consent must be boolean.');
    }
    const cleaned: NonNullable<SeeThroughWorkerRequest['confirmation']> = {
      explicitRemoteTransferConsent: rawConsent === true,
    };
    if (input.confirmation.endpointHost !== undefined) {
      if (
        typeof input.confirmation.endpointHost !== 'string' ||
        !/^[A-Za-z0-9.\-:[\]]{1,200}$/.test(input.confirmation.endpointHost.trim())
      ) {
        throw new Error('Worker request confirmation endpointHost is invalid.');
      }
      cleaned.endpointHost = input.confirmation.endpointHost.trim();
    }
    if (input.confirmation.endpointId !== undefined) {
      if (typeof input.confirmation.endpointId !== 'string' || !/^[A-Za-z0-9._-]{1,120}$/.test(input.confirmation.endpointId.trim())) {
        throw new Error('Worker request confirmation endpointId is invalid.');
      }
      cleaned.endpointId = input.confirmation.endpointId.trim();
    }
    confirmation = cleaned;
  }
  if (o.backend === 'private-compute') {
    if (!confirmation || confirmation.explicitRemoteTransferConsent !== true) {
      throw new Error('Private compute requires explicit per-job confirmation to transfer the source image.');
    }
    if (!confirmation.endpointHost) {
      throw new Error('Private compute request must name the confirmed endpoint host.');
    }
    if (!confirmation.endpointId) {
      throw new Error('Private compute request must name the confirmed endpoint id.');
    }
  }
  return {
    protocolVersion: 1,
    jobId: input.jobId,
    source: {
      name: src.name.trim().slice(0, 200),
      width,
      height,
      sha256: src.sha256,
      ...(typeof src.alphaPresent === 'boolean' ? { alphaPresent: src.alphaPresent } : {}),
    },
    options: {
      backend: o.backend,
      upstreamRepository: SEETHROUGH_UPSTREAM_REPOSITORY,
      upstreamRevision: SEETHROUGH_UPSTREAM_REVISION,
      quantization: o.quantization,
      resolution,
      depthResolution,
      steps,
      seed,
      groupOffload: o.groupOffload,
      cpuOffload: o.cpuOffload,
      maxLayers,
      outputFormat: SEETHROUGH_PACKAGE_KIND,
      outputSchemaVersion: SEETHROUGH_PACKAGE_SCHEMA_VERSION,
    },
    ...(confirmation ? { confirmation } : {}),
  };
}

export function validateSeeThroughWorkerProgress(input: unknown): SeeThroughWorkerProgress {
  if (!isRecord(input)) throw new Error('Worker progress event must be an object.');
  if (input.protocolVersion !== SEETHROUGH_WORKER_PROTOCOL_VERSION) throw new Error('Unsupported progress protocol version.');
  if (typeof input.jobId !== 'string' || !JOB_ID_RE.test(input.jobId)) throw new Error('Progress jobId is invalid.');
  if (!(SEETHROUGH_WORKER_STAGES as readonly string[]).includes(String(input.stage))) throw new Error('Progress stage is invalid.');
  if (!['started', 'completed', 'failed', 'cancelled'].includes(String(input.status))) throw new Error('Progress status is invalid.');
  const fraction = input.fraction;
  if (
    fraction !== null &&
    fraction !== undefined &&
    (typeof fraction !== 'number' || !Number.isFinite(fraction) || fraction < 0 || fraction > 1)
  ) {
    throw new Error('Progress fraction must be null or finite 0..1.');
  }
  return {
    protocolVersion: 1,
    jobId: input.jobId,
    stage: input.stage as SeeThroughWorkerStage,
    status: input.status as SeeThroughWorkerProgress['status'],
    fraction: typeof fraction === 'number' ? fraction : null,
    ...(typeof input.message === 'string' ? { message: input.message.slice(0, 280) } : {}),
    ...(typeof input.elapsedMs === 'number' && Number.isFinite(input.elapsedMs) && input.elapsedMs >= 0
      ? { elapsedMs: input.elapsedMs }
      : {}),
  };
}

function sanitizeWorkerStats(input: unknown): SeeThroughWorkerResult['stats'] | undefined {
  if (!isRecord(input)) return undefined;
  const out: NonNullable<SeeThroughWorkerResult['stats']> = {};
  for (const key of ['peakVramMb', 'peakRamMb'] as const) {
    const v = input[key];
    if (v === null) out[key] = null;
    else if (typeof v === 'number' && Number.isFinite(v) && v >= 0) out[key] = Math.min(v, 1e7);
  }
  for (const key of ['layerdiffTimeS', 'marigoldTimeS', 'psdTimeS', 'totalTimeS'] as const) {
    const v = input[key];
    if (typeof v === 'number' && Number.isFinite(v) && v >= 0) out[key] = Math.min(v, 1e9);
  }
  for (const key of ['quantization', 'backend'] as const) {
    const v = input[key];
    if (typeof v === 'string' && v.trim()) out[key] = v.trim().slice(0, 80);
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function validateSeeThroughWorkerResult(input: unknown): SeeThroughWorkerResult {
  if (!isRecord(input)) throw new Error('Worker result must be an object.');
  if (input.protocolVersion !== SEETHROUGH_WORKER_PROTOCOL_VERSION) throw new Error('Unsupported result protocol version.');
  if (typeof input.jobId !== 'string' || !JOB_ID_RE.test(input.jobId)) throw new Error('Result jobId is invalid.');
  if (!['succeeded', 'failed', 'cancelled'].includes(String(input.status))) throw new Error('Result status is invalid.');
  const status = input.status as SeeThroughWorkerResult['status'];
  if (status === 'succeeded') {
    if (typeof input.packageManifest !== 'string' || !input.packageManifest.trim())
      throw new Error('Successful result has no package manifest path.');
    if (
      input.packageManifest.length > 200 ||
      input.packageManifest.includes('\\') ||
      input.packageManifest.includes(':') ||
      input.packageManifest.startsWith('/') ||
      !input.packageManifest.split('/').every((part) => /^[A-Za-z0-9._-]+$/.test(part) && part !== '.' && part !== '..')
    ) {
      throw new Error('Result package path must stay inside the job directory.');
    }
    if (typeof input.manifestSha256 !== 'string' || !SHA256_RE.test(input.manifestSha256))
      throw new Error('Result manifest hash is missing or invalid.');
    if (!Number.isInteger(input.layerCount) || (input.layerCount as number) < 1 || (input.layerCount as number) > SEETHROUGH_MAX_LAYERS) {
      throw new Error('Result layer count is outside limits.');
    }
    return {
      protocolVersion: 1,
      jobId: input.jobId,
      status,
      packageManifest: input.packageManifest.slice(0, 200),
      manifestSha256: input.manifestSha256,
      layerCount: input.layerCount as number,
      ...(sanitizeWorkerStats(input.stats) ? { stats: sanitizeWorkerStats(input.stats) } : {}),
    };
  }
  const err = isRecord(input.error) ? input.error : null;
  return {
    protocolVersion: 1,
    jobId: input.jobId,
    status,
    ...(err && typeof err.code === 'string' && typeof err.message === 'string'
      ? { error: { code: err.code.slice(0, 80), message: err.message.slice(0, 400) } }
      : { error: { code: 'worker-failed', message: 'Worker did not report a structured error.' } }),
  };
}

/** Reject stale worker events/results from another job. */
export function isEventForJob(event: { protocolVersion?: unknown; jobId?: unknown }, expectedJobId: string): boolean {
  return event.protocolVersion === SEETHROUGH_WORKER_PROTOCOL_VERSION && event.jobId === expectedJobId;
}

/** Validate a result and reject stale/foreign job IDs before any scene/package mutation. */
export function validateSeeThroughWorkerResultForJob(input: unknown, expectedJobId: string): SeeThroughWorkerResult {
  const result = validateSeeThroughWorkerResult(input);
  if (result.jobId !== expectedJobId) {
    throw new Error(`Stale worker result for job ${result.jobId}; active job is ${expectedJobId}.`);
  }
  return result;
}

/** Verify a worker-reported manifest hash against the downloaded manifest bytes. */
export async function verifySeeThroughManifestHash(manifestBytes: Uint8Array, expectedSha256: string): Promise<boolean> {
  if (!/^[0-9a-f]{64}$/.test(expectedSha256)) return false;
  return (await sha256Hex(manifestBytes)) === expectedSha256;
}

/** Validate a progress event for the active job; returns null for stale/foreign events. */
export function acceptSeeThroughWorkerProgress(input: unknown, expectedJobId: string): SeeThroughWorkerProgress | null {
  if (!isEventForJob(input as { protocolVersion?: unknown; jobId?: unknown }, expectedJobId)) return null;
  return validateSeeThroughWorkerProgress(input);
}

export interface PrivateComputeEndpoint {
  baseUrl: string;
  endpointId: string;
  hostLabel: string;
  pairingToken: string;
  /** Short-lived session token obtained from authenticated /v1/pair; kept in memory only. */
  sessionToken?: string;
  certificatePinSha256?: string;
}

export function validatePrivateComputeEndpoint(input: unknown): PrivateComputeEndpoint {
  if (!isRecord(input)) throw new Error('Private compute endpoint must be an object.');
  const baseUrl = typeof input.baseUrl === 'string' ? input.baseUrl.trim() : '';
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new Error('Private compute endpoint URL is invalid.');
  }
  if (url.protocol !== 'https:') throw new Error('Private compute endpoint must use HTTPS.');
  if (url.username || url.password) throw new Error('Private compute endpoint must not embed credentials in the URL.');
  if (url.pathname !== '/' && url.pathname !== '') throw new Error('Private compute endpoint must be an origin URL without a path.');
  if (url.search || url.hash) throw new Error('Private compute endpoint URL must not contain query or fragment.');
  const endpointId = typeof input.endpointId === 'string' ? input.endpointId.trim() : '';
  const hostLabel = typeof input.hostLabel === 'string' ? input.hostLabel.trim() : '';
  if (!/^[A-Za-z0-9._-]{1,120}$/.test(endpointId))
    throw new Error('Private compute endpoint id is invalid (use letters, digits, dot, underscore, hyphen).');
  if (!hostLabel || hostLabel.length > 200 || /[\u0000-\u001F\u007F]/.test(hostLabel)) {
    throw new Error('Private compute host label is required and must not contain control characters.');
  }
  const pairingToken = typeof input.pairingToken === 'string' ? input.pairingToken.trim() : '';
  if (!/^[A-Za-z0-9._~+/=-]{24,256}$/.test(pairingToken)) throw new Error('Pairing token must be 24..256 URL-safe characters.');
  let sessionToken: string | undefined;
  if (input.sessionToken !== undefined) {
    if (typeof input.sessionToken !== 'string' || !/^[A-Za-z0-9._~+/=-]{24,256}$/.test(input.sessionToken.trim())) {
      throw new Error('Session token must be 24..256 URL-safe characters.');
    }
    sessionToken = input.sessionToken.trim();
  }
  let certificatePinSha256: string | undefined;
  if (input.certificatePinSha256 !== undefined) {
    if (typeof input.certificatePinSha256 !== 'string' || !SHA256_RE.test(input.certificatePinSha256)) {
      throw new Error('Certificate pin must be a lowercase 64-hex SHA-256.');
    }
    certificatePinSha256 = input.certificatePinSha256;
  }
  return {
    baseUrl: url.origin,
    endpointId,
    hostLabel,
    pairingToken,
    ...(sessionToken ? { sessionToken } : {}),
    ...(certificatePinSha256 ? { certificatePinSha256 } : {}),
  };
}

/** Explicit per-job confirmation gate; never auto-enabled by image import. */
export function assertPrivateTransferConfirmed(
  endpoint: PrivateComputeEndpoint,
  confirmation: { explicitRemoteTransferConsent?: boolean; endpointHost?: string; endpointId?: string } | undefined,
  source: { width: number; height: number; sha256: string },
): void {
  if (!confirmation || confirmation.explicitRemoteTransferConsent !== true) {
    throw new Error('Explicit confirmation is required before sending the source image to a private compute host.');
  }
  if (confirmation.endpointId !== endpoint.endpointId)
    throw new Error('Confirmation does not match the selected private compute endpoint.');
  if (confirmation.endpointHost !== new URL(endpoint.baseUrl).host) throw new Error('Confirmation does not match the target private host.');
  if (!/^[0-9a-f]{64}$/.test(source.sha256)) throw new Error('Source hash is required before remote transfer.');
}

function randomRequestId(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  const bytes = new Uint8Array(16);
  if (c && typeof (c as { getRandomValues?: (arr: Uint8Array) => Uint8Array }).getRandomValues === 'function') {
    (c as { getRandomValues: (arr: Uint8Array) => Uint8Array }).getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function privateComputeHeaders(
  endpoint: PrivateComputeEndpoint,
  jobId: string,
  meta?: { requestId?: string; timestampMs?: number },
): Record<string, string> {
  const authToken = endpoint.sessionToken ?? endpoint.pairingToken;
  const requestId = meta?.requestId && /^[A-Za-z0-9-]{8,80}$/.test(meta.requestId) ? meta.requestId : randomRequestId();
  const timestamp = typeof meta?.timestampMs === 'number' && Number.isFinite(meta.timestampMs) ? Math.floor(meta.timestampMs) : Date.now();
  return {
    Authorization: `Bearer ${authToken}`,
    'X-FabPoser-Endpoint-Id': endpoint.endpointId,
    'X-FabPoser-Job-Id': jobId,
    'X-FabPoser-Request-Id': requestId,
    'X-FabPoser-Timestamp': String(timestamp),
    Accept: 'application/json',
  };
}
