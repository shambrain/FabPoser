// Testable private-compute client for the v1 paired HTTPS worker protocol.
// Everything is explicit: connect/health, authenticated pairing, preflight,
// per-job creation after confirmation, bounded upload, start, structured event
// polling, cancellation, result/manifest validation, verified asset download and
// cleanup. No automatic upload, shell or arbitrary filesystem operation exists.
import {
  assertPrivateTransferConfirmed,
  privateComputeHeaders,
  validatePrivateComputeEndpoint,
  validateSeeThroughWorkerProgress,
  validateSeeThroughWorkerRequest,
  validateSeeThroughWorkerResultForJob,
  verifySeeThroughManifestHash,
  type PrivateComputeEndpoint,
  type SeeThroughWorkerProgress,
  type SeeThroughWorkerRequest,
  type SeeThroughWorkerResult,
} from './seeThroughProtocol';
import {
  PrivateComputeTransportError,
  privateComputeBytes,
  privateComputeJobPath,
  privateComputeRequest,
  SEETHROUGH_PRIVATE_MAX_FILE_BYTES,
  SEETHROUGH_PRIVATE_MAX_UPLOAD_BYTES,
  type NativeCertificatePinVerifier,
} from './seeThroughTransport';
import { sha256Hex } from '../lib/sha256';
import {
  SEETHROUGH_MAX_LAYER_FILE_BYTES,
  SEETHROUGH_MAX_TOTAL_PACKAGE_BYTES,
  parseSeeThroughPackageManifestJson,
  type SeeThroughNormalizedManifest,
} from './seeThroughPackage';

export const SEETHROUGH_PROTOCOL_VERSION = 1 as const;
export const SEETHROUGH_PREFLIGHT_TIMEOUT_MS = 180_000;
const JOB_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{1,79}$/;
const TOKEN_RE = /^[A-Za-z0-9._~+/=-]{24,256}$/;

export interface PrivateWorkerClientOptions {
  fetchImpl?: typeof fetch;
  nativeCertificatePinVerifier?: NativeCertificatePinVerifier;
  pollIntervalMs?: number;
  resultTimeoutMs?: number;
}

export interface WorkerPairing {
  endpoint: PrivateComputeEndpoint;
  endpointId: string;
  workerName: string;
  workerVersion: string;
  expiresAt: number;
  mockMode: boolean;
}

export interface WorkerHealth {
  protocolVersion: 1;
  status: 'ok';
  service: string;
  workerVersion: string;
  tlsRequired: boolean;
}

export interface WorkerPreflight {
  protocolVersion: 1;
  workerVersion?: string;
  available: boolean;
  checks: Array<{ name: string; ok: boolean; detail: string }>;
  reason: string | null;
  [key: string]: unknown;
}

export type WorkerJobStatus = 'created' | 'ready' | 'running' | 'cancelling' | 'succeeded' | 'failed' | 'cancelled';

export interface WorkerJobState {
  protocolVersion: 1;
  jobId: string;
  status: WorkerJobStatus;
  createdAt?: number;
  updatedAt?: number;
  eventCount?: number;
}

export interface WorkerEventsPage {
  protocolVersion: 1;
  jobId: string;
  status: WorkerJobStatus;
  events: SeeThroughWorkerProgress[];
  nextIndex: number;
}

export interface DownloadedWorkerResults {
  manifest: SeeThroughNormalizedManifest;
  manifestBytes: Uint8Array;
  manifestSha256: string;
  files: Map<string, Uint8Array>;
  downloadedBytes: number;
  selectedTags: string[];
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function randomHex(byteLength = 10): string {
  const bytes = new Uint8Array(byteLength);
  const c = (globalThis as { crypto?: { getRandomValues?: (arr: Uint8Array) => Uint8Array } }).crypto;
  if (c && typeof c.getRandomValues === 'function') c.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function requestJobId(prefix: string): string {
  return `${prefix}-${randomHex(8)}`.slice(0, 79);
}

function badResponse(message: string): PrivateComputeTransportError {
  return new PrivateComputeTransportError('invalid-response', message);
}

function assertJobId(jobId: unknown): asserts jobId is string {
  if (typeof jobId !== 'string' || !JOB_ID_RE.test(jobId)) throw new PrivateComputeTransportError('invalid-request', 'Job id is invalid.');
}

function parseJobProbe(input: unknown, expectedJobId?: string): WorkerJobState {
  if (!isRecord(input)) throw badResponse('Worker job status is not an object.');
  if (input.protocolVersion !== SEETHROUGH_PROTOCOL_VERSION) throw badResponse('Unsupported worker job protocol version.');
  if (typeof input.jobId !== 'string' || !JOB_ID_RE.test(input.jobId)) throw badResponse('Worker job status jobId is invalid.');
  if (expectedJobId !== undefined && input.jobId !== expectedJobId) throw badResponse('Worker job status id does not match.');
  const allowed: WorkerJobStatus[] = ['created', 'ready', 'running', 'cancelling', 'succeeded', 'failed', 'cancelled'];
  if (typeof input.status !== 'string' || !(allowed as string[]).includes(input.status)) throw badResponse('Worker job status is invalid.');
  return {
    protocolVersion: 1,
    jobId: input.jobId,
    status: input.status as WorkerJobStatus,
    ...(typeof input.createdAt === 'number' && Number.isFinite(input.createdAt) ? { createdAt: input.createdAt } : {}),
    ...(typeof input.updatedAt === 'number' && Number.isFinite(input.updatedAt) ? { updatedAt: input.updatedAt } : {}),
    ...(typeof input.eventCount === 'number' && Number.isInteger(input.eventCount) ? { eventCount: input.eventCount } : {}),
  };
}

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new PrivateComputeTransportError('cancelled', 'Operation was cancelled.'));
      return;
    }
    const timer = setTimeout(
      () => {
        signal?.removeEventListener('abort', onAbort);
        resolve();
      },
      Math.max(0, ms),
    );
    const onAbort = () => {
      clearTimeout(timer);
      reject(new PrivateComputeTransportError('cancelled', 'Operation was cancelled.'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export class PrivateComputeClient {
  private baseEndpoint: PrivateComputeEndpoint;
  private session: { token: string; expiresAt: number; workerName: string; workerVersion: string; mockMode: boolean } | null = null;
  private preparedRotationPin: string | null = null;
  private readonly options: PrivateWorkerClientOptions;

  constructor(endpoint: PrivateComputeEndpoint, options: PrivateWorkerClientOptions = {}) {
    const validated = validatePrivateComputeEndpoint(endpoint);
    this.baseEndpoint = validated;
    this.options = options;
  }

  private transport() {
    return {
      ...(this.options.fetchImpl ? { fetchImpl: this.options.fetchImpl } : {}),
      ...(this.options.nativeCertificatePinVerifier ? { nativeCertificatePinVerifier: this.options.nativeCertificatePinVerifier } : {}),
    };
  }

  private activeEndpoint(): PrivateComputeEndpoint {
    if (!this.session)
      throw new PrivateComputeTransportError('unauthenticated', 'Pair with the worker before making authenticated requests.');
    if (Date.now() >= this.session.expiresAt) {
      this.session = null;
      this.preparedRotationPin = null;
      throw new PrivateComputeTransportError('unauthenticated', 'Paired session expired; pair again.');
    }
    return { ...this.baseEndpoint, sessionToken: this.session.token };
  }

  private purgeExpiredSession(): void {
    if (this.session && Date.now() >= this.session.expiresAt) {
      this.session = null;
      this.preparedRotationPin = null;
    }
  }

  isPaired(): boolean {
    this.purgeExpiredSession();
    return this.session !== null && Date.now() < this.session.expiresAt;
  }

  pairing(): WorkerPairing | null {
    this.purgeExpiredSession();
    if (!this.session) return null;
    return {
      endpoint: { ...this.baseEndpoint, sessionToken: this.session.token },
      endpointId: this.baseEndpoint.endpointId,
      workerName: this.session.workerName,
      workerVersion: this.session.workerVersion,
      expiresAt: this.session.expiresAt,
      mockMode: this.session.mockMode,
    };
  }

  /** Unauthenticated liveness + protocol compatibility probe. Sends no artwork or credentials. */
  async health(): Promise<WorkerHealth> {
    const endpoint =
      this.session && Date.now() < this.session.expiresAt ? { ...this.baseEndpoint, sessionToken: this.session.token } : this.baseEndpoint;
    const raw = await privateComputeRequest<unknown>({
      endpoint,
      path: '/v1/health',
      method: 'GET',
      jobId: requestJobId('health'),
      unauthenticated: true,
      ...this.transport(),
    });
    if (!isRecord(raw)) throw badResponse('Worker health response is not an object.');
    if (raw.protocolVersion !== SEETHROUGH_PROTOCOL_VERSION) throw badResponse('Worker protocol version is incompatible.');
    if (raw.status !== 'ok' || typeof raw.workerVersion !== 'string') throw badResponse('Worker health response is invalid.');
    return {
      protocolVersion: 1,
      status: 'ok',
      service: typeof raw.service === 'string' ? raw.service.slice(0, 120) : 'fabposer-seethrough-worker',
      workerVersion: raw.workerVersion.slice(0, 40),
      tlsRequired: raw.tlsRequired !== false,
    };
  }

  /** Explicit confirmation of a trusted worker: exchange pairing token for a short-lived session. */
  async pair(clientName = 'FabPoser desktop'): Promise<WorkerPairing> {
    this.preparedRotationPin = null;
    const raw = await privateComputeRequest<unknown>({
      endpoint: this.baseEndpoint, // always pairing token, not a stale session
      path: '/v1/pair',
      method: 'POST',
      jobId: requestJobId('pair'),
      body: JSON.stringify({ protocolVersion: SEETHROUGH_PROTOCOL_VERSION, clientName: clientName.slice(0, 120) }),
      contentType: 'application/json',
      ...this.transport(),
    });
    if (!isRecord(raw)) throw badResponse('Pairing response is not an object.');
    if (raw.protocolVersion !== SEETHROUGH_PROTOCOL_VERSION) throw badResponse('Pairing protocol version mismatch.');
    if (raw.endpointId !== this.baseEndpoint.endpointId)
      throw badResponse('Paired worker endpoint identity does not match the configured endpoint.');
    if (typeof raw.sessionToken !== 'string' || !TOKEN_RE.test(raw.sessionToken))
      throw badResponse('Worker did not return a valid short-lived session token.');
    if (typeof raw.expiresAt !== 'number' || !Number.isFinite(raw.expiresAt) || raw.expiresAt <= Date.now())
      throw badResponse('Worker session expiry is invalid.');
    if (typeof raw.workerName !== 'string' || !raw.workerName.trim()) throw badResponse('Worker identity name is missing.');
    if (typeof raw.workerVersion !== 'string') throw badResponse('Worker version is missing.');
    this.session = {
      token: raw.sessionToken,
      expiresAt: raw.expiresAt,
      workerName: raw.workerName.trim().slice(0, 200),
      workerVersion: raw.workerVersion.slice(0, 40),
      mockMode: raw.mockMode === true,
    };
    return this.pairing()!;
  }

  /**
   * Fetch the operator-advertised next leaf certificate pin over the current
   * pinned and authenticated session. The active pin is NOT changed here; an
   * interrupted rotation can be discarded without changing trust.
   */
  async prepareCertificateRotation(): Promise<{ nextPinSha256: string }> {
    const endpoint = this.activeEndpoint();
    this.preparedRotationPin = null;
    const raw = await privateComputeRequest<unknown>({
      endpoint,
      path: '/v1/trust/rotation',
      method: 'GET',
      jobId: requestJobId('rotation'),
      ...this.transport(),
    });
    if (!isRecord(raw)) throw badResponse('Certificate rotation response is not an object.');
    if (raw.protocolVersion !== SEETHROUGH_PROTOCOL_VERSION) throw badResponse('Certificate rotation protocol version is incompatible.');
    if (
      !this.baseEndpoint.certificatePinSha256 ||
      typeof raw.currentPinSha256 !== 'string' ||
      raw.currentPinSha256 !== this.baseEndpoint.certificatePinSha256
    ) {
      throw badResponse('Certificate rotation response does not match the active pinned certificate.');
    }
    if (typeof raw.nextPinSha256 !== 'string' || !/^[0-9a-f]{64}$/.test(raw.nextPinSha256)) {
      throw badResponse('Certificate rotation response does not contain a valid next certificate pin.');
    }
    this.preparedRotationPin = raw.nextPinSha256;
    return { nextPinSha256: raw.nextPinSha256 };
  }

  preparedCertificatePin(): string | null {
    return this.preparedRotationPin;
  }

  /** Adopt a pin obtained only through prepareCertificateRotation(); null if none prepared. */
  adoptPreparedCertificatePin(): string | null {
    this.purgeExpiredSession();
    if (!this.preparedRotationPin) return null;
    const nextPin = this.preparedRotationPin;
    this.baseEndpoint = { ...this.baseEndpoint, certificatePinSha256: nextPin };
    this.preparedRotationPin = null;
    // Trust in the active session's certificate is being rotated; force an
    // explicit reconnect under the adopted pin rather than reusing the old
    // server session.
    this.session = null;
    return nextPin;
  }

  clearPreparedCertificateRotation(): void {
    this.preparedRotationPin = null;
  }

  /** Revoke the active session and drop local credentials. */
  async revoke(options: { keepPreparedRotation?: boolean } = {}): Promise<void> {
    if (!this.session) return;
    try {
      const endpoint = this.activeEndpoint();
      await privateComputeRequest<unknown>({
        endpoint,
        path: '/v1/pair',
        method: 'DELETE',
        jobId: requestJobId('unpair'),
        ...this.transport(),
      });
    } finally {
      this.session = null;
      if (options.keepPreparedRotation !== true) this.preparedRotationPin = null;
    }
  }

  async preflight(profile?: 'low' | 'balanced' | 'quality'): Promise<WorkerPreflight> {
    const endpoint = this.activeEndpoint();
    const raw = await privateComputeRequest<unknown>({
      endpoint,
      path: '/v1/preflight',
      method: 'GET',
      jobId: requestJobId('preflight'),
      timeoutMs: SEETHROUGH_PREFLIGHT_TIMEOUT_MS,
      ...(profile ? { profile } : {}),
      ...this.transport(),
    });
    if (!isRecord(raw)) throw badResponse('Preflight response is not an object.');
    if (raw.protocolVersion !== SEETHROUGH_PROTOCOL_VERSION) throw badResponse('Preflight protocol version is incompatible.');
    if (typeof raw.available !== 'boolean' || !Array.isArray(raw.checks))
      throw badResponse('Preflight response is missing availability/checks.');
    const checks = raw.checks.map((c, i) => {
      if (!isRecord(c) || typeof c.ok !== 'boolean' || typeof c.name !== 'string' || typeof c.detail !== 'string') {
        throw badResponse(`Preflight check ${i + 1} is invalid.`);
      }
      return { name: c.name.slice(0, 160), ok: c.ok, detail: c.detail.slice(0, 600) };
    });
    return {
      ...(raw as Record<string, unknown>),
      protocolVersion: 1,
      available: raw.available,
      checks,
      reason: typeof raw.reason === 'string' ? raw.reason.slice(0, 600) : null,
      ...(typeof raw.workerVersion === 'string' ? { workerVersion: raw.workerVersion.slice(0, 40) } : {}),
    } as WorkerPreflight;
  }

  async createJob(request: SeeThroughWorkerRequest, options: { signal?: AbortSignal } = {}): Promise<{ jobId: string; status: 'created' }> {
    const endpoint = this.activeEndpoint();
    const normalized = validateSeeThroughWorkerRequest(request);
    assertJobId(normalized.jobId);
    if (normalized.options.backend !== 'private-compute') {
      throw new PrivateComputeTransportError('invalid-request', 'Private worker jobs require backend private-compute.');
    }
    assertPrivateTransferConfirmed(endpoint, normalized.confirmation, {
      width: normalized.source.width,
      height: normalized.source.height,
      sha256: normalized.source.sha256,
    });
    const raw = await privateComputeRequest<unknown>({
      endpoint,
      path: '/v1/jobs',
      method: 'POST',
      jobId: normalized.jobId,
      body: JSON.stringify(normalized),
      contentType: 'application/json',
      signal: options.signal,
      ...this.transport(),
    });
    if (!isRecord(raw)) throw badResponse('Job creation response is not an object.');
    if (raw.protocolVersion !== 1 || raw.jobId !== normalized.jobId || raw.status !== 'created') {
      throw badResponse('Worker did not confirm job creation.');
    }
    return { jobId: normalized.jobId, status: 'created' };
  }

  /** Upload the already-hashed PNG source for one confirmed job (bounded, never automatic). */
  async uploadSource(
    jobId: string,
    bytes: Uint8Array,
    contentType = 'image/png',
    options: { signal?: AbortSignal } = {},
  ): Promise<{ status: 'ready'; sourceSha256: string; bytes: number }> {
    assertJobId(jobId);
    const endpoint = this.activeEndpoint();
    if (bytes.length < 1 || bytes.length > SEETHROUGH_PRIVATE_MAX_UPLOAD_BYTES) {
      throw new PrivateComputeTransportError('invalid-request', 'Source upload exceeds the 128 MB limit.');
    }
    if (!/^image\/(png|jpeg|webp)$/.test(contentType)) {
      throw new PrivateComputeTransportError('invalid-request', 'Source upload must be image/png, image/jpeg or image/webp.');
    }
    const raw = await privateComputeRequest<unknown>({
      endpoint,
      path: privateComputeJobPath(jobId, '/source'),
      method: 'POST',
      jobId,
      body: bytes,
      contentType,
      signal: options.signal,
      ...this.transport(),
    });
    if (!isRecord(raw)) throw badResponse('Source upload response is not an object.');
    if (raw.protocolVersion !== 1 || raw.jobId !== jobId || raw.status !== 'ready')
      throw badResponse('Worker did not confirm source upload.');
    if (typeof raw.sourceSha256 !== 'string' || raw.sourceSha256 !== (await sha256Hex(bytes))) {
      throw badResponse('Worker source hash confirmation does not match local bytes.');
    }
    return { status: 'ready', sourceSha256: raw.sourceSha256, bytes: bytes.length };
  }

  async startJob(jobId: string, options: { signal?: AbortSignal } = {}): Promise<{ status: 'running' }> {
    assertJobId(jobId);
    const endpoint = this.activeEndpoint();
    const raw = await privateComputeRequest<unknown>({
      endpoint,
      path: privateComputeJobPath(jobId),
      method: 'POST',
      jobId,
      body: JSON.stringify({ action: 'start' }),
      contentType: 'application/json',
      signal: options.signal,
      ...this.transport(),
    });
    if (!isRecord(raw) || raw.protocolVersion !== 1 || raw.jobId !== jobId || raw.status !== 'running') {
      throw badResponse('Worker did not confirm job start.');
    }
    return { status: 'running' };
  }

  async jobStatus(jobId: string): Promise<WorkerJobState> {
    assertJobId(jobId);
    const endpoint = this.activeEndpoint();
    const raw = await privateComputeRequest<unknown>({
      endpoint,
      path: privateComputeJobPath(jobId),
      method: 'GET',
      jobId,
      ...this.transport(),
    });
    return parseJobProbe(raw, jobId);
  }

  async events(jobId: string, after = 0, signal?: AbortSignal): Promise<WorkerEventsPage> {
    assertJobId(jobId);
    const endpoint = this.activeEndpoint();
    const raw = await privateComputeRequest<unknown>({
      endpoint,
      path: privateComputeJobPath(jobId, '/events'),
      method: 'GET',
      jobId,
      afterEvent: after,
      ...(signal ? { signal } : {}),
      ...this.transport(),
    });
    if (!isRecord(raw) || raw.protocolVersion !== 1 || raw.jobId !== jobId) throw badResponse('Worker events response is invalid.');
    if (!Array.isArray(raw.events)) throw badResponse('Worker events list is invalid.');
    const events = raw.events.map((e) => {
      const validated = validateSeeThroughWorkerProgress(e);
      if (validated.jobId !== jobId) throw badResponse('Worker returned a stale/foreign job event.');
      return validated;
    });
    const probe = parseJobProbe({ protocolVersion: 1, jobId, status: raw.status }, jobId);
    const nextIndex =
      typeof raw.nextIndex === 'number' && Number.isInteger(raw.nextIndex) && raw.nextIndex >= after
        ? raw.nextIndex
        : after + events.length;
    return { protocolVersion: 1, jobId, status: probe.status, events, nextIndex };
  }

  async cancelJob(jobId: string, options: { timeoutMs?: number } = {}): Promise<void> {
    assertJobId(jobId);
    const endpoint = this.activeEndpoint();
    const raw = await privateComputeRequest<unknown>({
      endpoint,
      path: privateComputeJobPath(jobId, '/cancel'),
      method: 'POST',
      jobId,
      timeoutMs: options.timeoutMs ?? 5000,
      ...this.transport(),
    });
    if (!isRecord(raw) || raw.protocolVersion !== 1 || raw.jobId !== jobId) throw badResponse('Worker cancel response is invalid.');
  }

  /**
   * Poll structured events until terminal state, optionally cancelling via AbortSignal.
   * Result validation rejects stale/foreign job ids before any package mutation.
   */
  async waitForResult(
    jobId: string,
    options: {
      onEvent?: (event: SeeThroughWorkerProgress) => void;
      signal?: AbortSignal;
      pollIntervalMs?: number;
      timeoutMs?: number;
    } = {},
  ): Promise<SeeThroughWorkerResult> {
    assertJobId(jobId);
    const poll = options.pollIntervalMs ?? this.options.pollIntervalMs ?? 150;
    const deadline = Date.now() + (options.timeoutMs ?? this.options.resultTimeoutMs ?? 120 * 60 * 1000);
    let after = 0;
    let status: WorkerJobStatus = 'running';
    let cancelAttempted = false;
    const cancelOnce = async () => {
      if (cancelAttempted) return;
      cancelAttempted = true;
      await this.cancelJob(jobId, { timeoutMs: 5000 }).catch(() => undefined);
    };
    try {
      for (;;) {
        if (options.signal?.aborted) {
          await cancelOnce();
          throw new PrivateComputeTransportError('cancelled', 'Waiting for worker result was cancelled.');
        }
        const page = await this.events(jobId, after, options.signal);
        after = page.nextIndex;
        status = page.status;
        for (const event of page.events) options.onEvent?.(event);
        if (status === 'succeeded' || status === 'failed' || status === 'cancelled') break;
        if (Date.now() > deadline) {
          await cancelOnce();
          throw new PrivateComputeTransportError('network-error', 'Timed out waiting for the worker result.');
        }
        await delay(poll, options.signal);
      }
    } catch (err) {
      if (options.signal?.aborted) {
        await cancelOnce();
        throw new PrivateComputeTransportError('cancelled', 'Waiting for worker result was cancelled.');
      }
      throw err;
    }
    const result = await this.result(jobId, options.signal);
    return validateSeeThroughWorkerResultForJob(result, jobId);
  }

  async result(jobId: string, signal?: AbortSignal): Promise<SeeThroughWorkerResult> {
    assertJobId(jobId);
    const endpoint = this.activeEndpoint();
    const raw = await privateComputeRequest<unknown>({
      endpoint,
      path: privateComputeJobPath(jobId, '/result'),
      method: 'GET',
      jobId,
      ...(signal ? { signal } : {}),
      ...this.transport(),
    });
    return validateSeeThroughWorkerResultForJob(raw, jobId);
  }

  /**
   * Download the validated manifest and selected semantic layer assets, verifying the
   * manifest SHA-256 from the worker result and every asset's SHA-256 from the manifest.
   * Returns only selected layers; no project or disk mutation occurs here.
   */
  async downloadResults(
    jobId: string,
    status: SeeThroughWorkerResult,
    options: { includeTags?: string[]; maxBytes?: number; signal?: AbortSignal } = {},
  ): Promise<DownloadedWorkerResults> {
    assertJobId(jobId);
    const endpoint = this.activeEndpoint();
    const result = validateSeeThroughWorkerResultForJob(status, jobId);
    if (result.status !== 'succeeded' || !result.packageManifest || !result.manifestSha256) {
      throw badResponse('Only successful worker jobs have downloadable results.');
    }
    if (options.signal?.aborted) throw new PrivateComputeTransportError('cancelled', 'Result download was cancelled.');
    const manifestDownload = await privateComputeBytes({
      endpoint,
      path: privateComputeJobPath(jobId, '/manifest'),
      method: 'GET',
      jobId,
      timeoutMs: 60000,
      maxBytes: 2 * 1024 * 1024,
      signal: options.signal,
      ...this.transport(),
    });
    if (!(await verifySeeThroughManifestHash(manifestDownload.bytes, result.manifestSha256))) {
      throw badResponse('Downloaded worker manifest SHA-256 does not match the worker result.');
    }
    const manifest = parseSeeThroughPackageManifestJson(new TextDecoder().decode(manifestDownload.bytes));
    let selected = manifest.layers;
    if (options.includeTags) {
      const wanted = new Set(options.includeTags);
      for (const tag of wanted)
        if (!manifest.layers.some((l) => l.tag === tag))
          throw new PrivateComputeTransportError('invalid-request', `Requested tag is not in the worker manifest: ${tag}`);
      selected = manifest.layers.filter((l) => wanted.has(l.tag));
    }
    if (selected.length === 0) throw new PrivateComputeTransportError('invalid-request', 'No worker result layers selected.');
    const files = new Map<string, Uint8Array>();
    files.set('manifest.json', manifestDownload.bytes);
    let downloadedBytes = 0;
    const maxTotal = Math.min(options.maxBytes ?? SEETHROUGH_MAX_TOTAL_PACKAGE_BYTES, SEETHROUGH_MAX_TOTAL_PACKAGE_BYTES);
    for (const layer of selected) {
      const assets: Array<[path: string | undefined, hash: string | undefined, label: string]> = [
        [layer.rgba, layer.rgbaSha256, 'rgba'],
        [layer.depth, layer.depthSha256, 'depth'],
        [layer.mask, layer.maskSha256, 'mask'],
      ];
      for (const [rel, expectedHash, label] of assets) {
        if (!rel) continue;
        if (!expectedHash || !/^[0-9a-f]{64}$/.test(expectedHash)) {
          throw badResponse(`Worker manifest layer ${layer.tag} ${label} has no pinned SHA-256; refusing unverified download.`);
        }
        const path = `/v1/jobs/${jobId}/files/${rel}`;
        if (options.signal?.aborted) throw new PrivateComputeTransportError('cancelled', 'Result download was cancelled.');
        const asset = await privateComputeBytes({
          endpoint,
          path,
          method: 'GET',
          jobId,
          timeoutMs: 180000,
          maxBytes: Math.min(SEETHROUGH_PRIVATE_MAX_FILE_BYTES, SEETHROUGH_MAX_LAYER_FILE_BYTES),
          signal: options.signal,
          ...this.transport(),
        });
        downloadedBytes += asset.bytes.length;
        if (downloadedBytes > maxTotal) throw badResponse('Downloaded worker result exceeds the 128 MB package byte limit.');
        const actual = await sha256Hex(asset.bytes);
        if (actual !== expectedHash) throw badResponse(`Downloaded ${label} hash for layer ${layer.tag} does not match the manifest.`);
        files.set(rel, asset.bytes);
      }
    }
    const { composite: _composite, ...manifestWithoutComposite } = manifest;
    const filteredManifest: SeeThroughNormalizedManifest = { ...manifestWithoutComposite, layers: selected };
    return {
      manifest: filteredManifest,
      manifestBytes: manifestDownload.bytes,
      manifestSha256: result.manifestSha256,
      files,
      downloadedBytes,
      selectedTags: selected.map((l) => l.tag),
    };
  }

  /** Delete temporary worker job data after successful import or cancellation. */
  async deleteJob(jobId: string): Promise<void> {
    assertJobId(jobId);
    const endpoint = this.activeEndpoint();
    const raw = await privateComputeRequest<unknown>({
      endpoint,
      path: privateComputeJobPath(jobId),
      method: 'DELETE',
      jobId,
      ...this.transport(),
    });
    if (!isRecord(raw) || raw.protocolVersion !== 1 || raw.jobId !== jobId || raw.deleted !== true) {
      throw badResponse('Worker did not confirm job deletion.');
    }
  }

  /** Unpair: revoke the short-lived session and clear local credentials. */
  async unpair(): Promise<void> {
    await this.revoke();
  }

  /** Exposed for tests/callers that need the exact auth headers for a given endpoint state. */
  static headersFor(endpoint: PrivateComputeEndpoint, jobId: string): Record<string, string> {
    return privateComputeHeaders(endpoint, jobId);
  }
}
