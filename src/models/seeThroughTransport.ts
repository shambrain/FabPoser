// Private-compute transport contract (protocol v1).
// This module owns the narrow, fixed HTTP surface used to talk to an explicitly
// paired private worker. It is intentionally pure over an injected fetch so
// auth/TLS/cancel/streaming bounds can be fault-injected without a live host.
//
// Certificate validation is performed by the underlying HTTPS stack (browser /
// WebView2 / native runtime). Browser fetch cannot enforce a SHA-256
// certificate pin, so an endpoint declaring a pin requires an injected native
// pin verifier supplied by a transport that actually implements pin checking.
import { privateComputeHeaders, validatePrivateComputeEndpoint, type PrivateComputeEndpoint } from './seeThroughProtocol';

export const SEETHROUGH_PRIVATE_MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
export const SEETHROUGH_PRIVATE_HARD_MAX_RESPONSE_BYTES = 8 * 1024 * 1024;
export const SEETHROUGH_PRIVATE_MAX_UPLOAD_BYTES = 128 * 1024 * 1024;
const PRIVATE_JOB_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{1,79}$/;
const PRIVATE_METHODS = ['GET', 'POST', 'DELETE'] as const;
const ALLOWED_PATHS = [
  /^\/v1\/preflight$/,
  /^\/v1\/jobs$/,
  /^\/v1\/jobs\/([a-zA-Z0-9][a-zA-Z0-9._-]{1,79})$/,
  /^\/v1\/jobs\/([a-zA-Z0-9][a-zA-Z0-9._-]{1,79})\/(?:source|cancel|result|events)$/,
];

export type PrivateComputeErrorCode =
  | 'invalid-request'
  | 'invalid-endpoint'
  | 'certificate-pin-unsupported'
  | 'certificate-mismatch'
  | 'unauthenticated'
  | 'cancelled'
  | 'network-error'
  | 'http-error'
  | 'response-too-large'
  | 'invalid-response';

export class PrivateComputeTransportError extends Error {
  readonly code: PrivateComputeErrorCode;
  readonly status?: number;

  constructor(code: PrivateComputeErrorCode, message: string, status?: number) {
    super(message);
    this.name = 'PrivateComputeTransportError';
    this.code = code;
    if (status !== undefined) this.status = status;
  }
}

export type NativeCertificatePinVerifier = (pinSha256: string) => boolean | Promise<boolean>;

export interface PrivateComputeRequestOptions {
  endpoint: PrivateComputeEndpoint;
  path: string;
  method: 'GET' | 'POST' | 'DELETE';
  jobId: string;
  body?: Uint8Array | string;
  contentType?: string;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  /** Must actually verify the server certificate pin via a native TLS transport. */
  nativeCertificatePinVerifier?: NativeCertificatePinVerifier;
  maxResponseBytes?: number;
}

function isCertificateError(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const e = err as { code?: unknown; message?: unknown; name?: unknown };
  const text = `${String(e.code ?? '')} ${String(e.message ?? '')} ${String(e.name ?? '')}`;
  return /ERR_CERT|CERT_|certificate|self[- ]signed|SSL/i.test(text);
}

function isAbortError(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const e = err as { name?: unknown };
  return e.name === 'AbortError';
}

function mapTransportError(err: unknown, signal?: AbortSignal): PrivateComputeTransportError {
  if (err instanceof PrivateComputeTransportError) return err;
  if (signal?.aborted || isAbortError(err)) {
    return new PrivateComputeTransportError('cancelled', 'Private compute request was cancelled.');
  }
  if (isCertificateError(err)) {
    return new PrivateComputeTransportError('certificate-mismatch', 'Private compute TLS certificate validation failed.');
  }
  return new PrivateComputeTransportError(
    'network-error',
    `Private compute request failed before a response: ${err instanceof Error ? err.message : String(err)}`,
  );
}

/** Validate the fixed path shape; arbitrary command or filesystem URLs are never allowed. */
export function validatePrivateComputePath(path: unknown, jobId: string): string {
  if (typeof path !== 'string' || path.length > 160 || !path.startsWith('/') || path.includes('//')) {
    throw new PrivateComputeTransportError('invalid-request', 'Private compute API path is invalid.');
  }
  if (path.includes('?') || path.includes('#') || path.includes('..') || path.includes('\\')) {
    throw new PrivateComputeTransportError('invalid-request', 'Private compute API path must not contain query, fragment or traversal.');
  }
  if (!PRIVATE_JOB_ID_RE.test(jobId)) {
    throw new PrivateComputeTransportError('invalid-request', 'Private compute job id is invalid.');
  }
  const match = ALLOWED_PATHS.map((re) => re.exec(path)).find(Boolean);
  if (!match) throw new PrivateComputeTransportError('invalid-request', 'Private compute API path is not part of the v1 contract.');
  if (match[1] !== undefined && match[1] !== jobId) {
    throw new PrivateComputeTransportError('invalid-request', 'Private compute job id does not match the API path.');
  }
  return path;
}

export function privateComputeJobPath(jobId: string, suffix: '' | '/source' | '/cancel' | '/result' | '/events' = ''): string {
  if (!PRIVATE_JOB_ID_RE.test(jobId)) {
    throw new PrivateComputeTransportError('invalid-request', 'Private compute job id is invalid.');
  }
  return `/v1/jobs/${jobId}${suffix}`;
}

async function cancelUnusedBody(response: Response): Promise<void> {
  try {
    await response.body?.cancel();
  } catch {
    // ignore cancellation cleanup failures for an already-rejected response
  }
}

async function readBoundedJson(response: Response, maxBytes: number, signal?: AbortSignal): Promise<unknown> {
  const declared = Number(response.headers.get('content-length') ?? '0');
  if (Number.isFinite(declared) && declared > maxBytes) {
    await cancelUnusedBody(response);
    throw new PrivateComputeTransportError('response-too-large', 'Private compute response exceeds the size limit.');
  }
  let text: string;
  try {
    if (!response.body) {
      text = await response.text();
      if (new TextEncoder().encode(text).length > maxBytes) {
        throw new PrivateComputeTransportError('response-too-large', 'Private compute response exceeds the size limit.');
      }
    } else {
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value || value.length === 0) continue;
          total += value.length;
          if (total > maxBytes) {
            await reader.cancel().catch(() => undefined);
            throw new PrivateComputeTransportError('response-too-large', 'Private compute response exceeds the size limit.');
          }
          chunks.push(value);
        }
      } finally {
        try {
          reader.releaseLock();
        } catch {
          // ignore
        }
      }
      const merged = new Uint8Array(total);
      let offset = 0;
      for (const chunk of chunks) {
        merged.set(chunk, offset);
        offset += chunk.length;
      }
      text = new TextDecoder().decode(merged);
    }
  } catch (err) {
    throw mapTransportError(err, signal);
  }
  if (!text.trim()) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new PrivateComputeTransportError('invalid-response', 'Private compute response is not valid JSON.');
  }
}

/**
 * Perform one authenticated private-compute API request and parse a bounded JSON response.
 * Authentication headers are always generated from the validated endpoint; callers cannot
 * override them. Unauthenticated responses are rejected before reading their body, and
 * oversized streamed responses are aborted at the byte cap rather than buffered unboundedly.
 */
export async function privateComputeRequest<T = unknown>(options: PrivateComputeRequestOptions): Promise<T | null> {
  if (!PRIVATE_METHODS.includes(options.method)) {
    throw new PrivateComputeTransportError('invalid-request', 'Private compute HTTP method is not allowed.');
  }
  let endpoint: PrivateComputeEndpoint;
  try {
    endpoint = validatePrivateComputeEndpoint(options.endpoint);
  } catch (err) {
    throw new PrivateComputeTransportError('invalid-endpoint', err instanceof Error ? err.message : 'Private compute endpoint is invalid.');
  }
  if (endpoint.certificatePinSha256) {
    if (typeof options.nativeCertificatePinVerifier !== 'function') {
      throw new PrivateComputeTransportError(
        'certificate-pin-unsupported',
        'This transport has no native certificate-pin verifier; refusing to pretend the configured pin is enforced.',
      );
    }
    let verified = false;
    try {
      verified = (await options.nativeCertificatePinVerifier(endpoint.certificatePinSha256)) === true;
    } catch {
      verified = false;
    }
    if (!verified) {
      throw new PrivateComputeTransportError('certificate-mismatch', 'Private compute certificate pin verification failed.');
    }
  }
  const path = validatePrivateComputePath(options.path, options.jobId);
  let maxResponseBytes = SEETHROUGH_PRIVATE_MAX_RESPONSE_BYTES;
  if (options.maxResponseBytes !== undefined) {
    if (typeof options.maxResponseBytes !== 'number' || !Number.isFinite(options.maxResponseBytes) || options.maxResponseBytes <= 0) {
      throw new PrivateComputeTransportError('invalid-request', 'Private compute response size limit is invalid.');
    }
    maxResponseBytes = Math.min(Math.floor(options.maxResponseBytes), SEETHROUGH_PRIVATE_HARD_MAX_RESPONSE_BYTES);
  }
  let body: BodyInit | undefined;
  let contentType: string | undefined;
  if (options.body !== undefined) {
    const size = typeof options.body === 'string' ? new TextEncoder().encode(options.body).length : options.body.length;
    if (size > SEETHROUGH_PRIVATE_MAX_UPLOAD_BYTES) {
      throw new PrivateComputeTransportError('invalid-request', 'Private compute request body exceeds the upload limit.');
    }
    if (typeof options.body === 'string') {
      body = options.body;
      contentType = options.contentType ?? 'application/json';
    } else {
      body = options.body.slice().buffer as ArrayBuffer;
      contentType = options.contentType ?? 'application/octet-stream';
    }
  }
  const headers: Record<string, string> = {
    ...privateComputeHeaders(endpoint, options.jobId),
  };
  if (contentType) headers['Content-Type'] = contentType;
  const fetchImpl = options.fetchImpl ?? fetch;
  let response: Response;
  try {
    response = await fetchImpl(`${endpoint.baseUrl}${path}`, {
      method: options.method,
      headers,
      body,
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
      signal: options.signal,
    });
  } catch (err) {
    throw mapTransportError(err, options.signal);
  }
  if (response.status === 401 || response.status === 403) {
    // Do not read/echo potentially sensitive bodies from unauthenticated responses.
    await cancelUnusedBody(response);
    throw new PrivateComputeTransportError('unauthenticated', 'Private compute pairing token was rejected.', response.status);
  }
  if (response.status === 495 || response.status === 496 || response.status === 525 || response.status === 526) {
    await cancelUnusedBody(response);
    throw new PrivateComputeTransportError('certificate-mismatch', 'Private compute TLS handshake failed.', response.status);
  }
  if (!response.ok) {
    await cancelUnusedBody(response);
    throw new PrivateComputeTransportError('http-error', `Private compute request failed with HTTP ${response.status}.`, response.status);
  }
  return (await readBoundedJson(response, maxResponseBytes, options.signal)) as T | null;
}
