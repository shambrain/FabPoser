// Bridge to the optional Windows WebView2 host (desktop/FabPoser.Desktop).
// In a plain browser, saving falls back to a normal local file download.
import { base64ToBytes, bytesToBase64 } from './lib/base64';

interface WebViewHost {
  postMessage(message: unknown): void;
  addEventListener(type: 'message', listener: (event: { data: unknown }) => void): void;
  removeEventListener(type: 'message', listener: (event: { data: unknown }) => void): void;
}

interface HostResponse {
  id: string;
  ok: boolean;
  cancelled?: boolean;
  path?: string;
  error?: string;
}

function getWebView(): WebViewHost | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { chrome?: { webview?: WebViewHost } };
  return w.chrome?.webview ?? null;
}

export function isNativeHost(): boolean {
  return getWebView() !== null;
}

export function bridgeAvailable(): boolean {
  const w = window as unknown as { chrome?: { webview?: { postMessage?: unknown } } };
  return typeof w.chrome?.webview?.postMessage === 'function';
}

export interface SaveTransferOptions {
  onProgress?: (sentBytes: number, totalBytes: number) => void;
  signal?: AbortSignal;
  /** Save to the fixed native autosave recovery slot (desktop host only). */
  recovery?: boolean;
}

interface StreamSaveResponse extends HostResponse {
  cancelled?: boolean;
  path?: string;
  error?: string;
  code?: string;
}

function abortError(): Error {
  const err = new Error('Save cancelled.');
  err.name = 'AbortError';
  return err;
}

const CHUNKED_SAVE_THRESHOLD_BYTES = 64 * 1024 * 1024;
const SAVE_CHUNK_BYTES = 32 * 1024 * 1024;

function randomUploadId(): string {
  const bytes = new Uint8Array(16);
  const c = (globalThis as { crypto?: { getRandomValues?: (arr: Uint8Array) => Uint8Array } }).crypto;
  if (c && typeof c.getRandomValues === 'function') c.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function cancelChunkedUpload(uploadId: string): void {
  try {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `https://fabposer-native.local/__fabposer/save?uploadId=${uploadId}&cancel=1`, true);
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.send();
  } catch {
    // best effort; the native host also drops stale uploads on window close
  }
}

function postSaveChunk(
  url: string,
  chunk: Blob,
  signal: AbortSignal | undefined,
  onProgress: ((loaded: number) => void) | undefined,
): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError());
      return;
    }
    const xhr = new XMLHttpRequest();
    let settled = false;
    const cleanup = () => signal?.removeEventListener('abort', onAbort);
    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      xhr.abort();
      reject(abortError());
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    xhr.open('POST', url, true);
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable) onProgress?.(ev.loaded);
    };
    xhr.onerror = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error('The desktop host could not be reached for the local save.'));
    };
    xhr.onabort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(abortError());
    };
    xhr.onload = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({ status: xhr.status, text: xhr.responseText || '' });
    };
    xhr.send(chunk);
  });
}

async function saveLocalBlobChunked(suggestedName: string, blob: Blob, mime: string, options: SaveTransferOptions): Promise<string | null> {
  const uploadId = randomUploadId();
  const total = blob.size;
  let offset = 0;
  try {
    while (offset < total) {
      if (options.signal?.aborted) throw abortError();
      const end = Math.min(offset + SAVE_CHUNK_BYTES, total);
      const isFinal = end >= total;
      const chunk = blob.slice(offset, end);
      const url =
        `https://fabposer-native.local/__fabposer/save?name=${encodeURIComponent(suggestedName)}` +
        `&mime=${encodeURIComponent(mime)}&size=${total}&uploadId=${uploadId}&offset=${offset}&chunkSize=${chunk.size}&final=${isFinal ? 1 : 0}${options.recovery ? '&recovery=1' : ''}`;
      const response = await postSaveChunk(url, chunk, options.signal, (loaded) =>
        options.onProgress?.(Math.min(total, offset + loaded), total),
      );
      let data: StreamSaveResponse | null = null;
      try {
        data = JSON.parse(response.text || '{}') as StreamSaveResponse;
      } catch {
        data = null;
      }
      if (data?.cancelled) return null;
      if (response.status >= 200 && response.status < 300 && data?.ok) {
        offset = end;
        options.onProgress?.(offset, total);
        if (isFinal) return data.path ?? suggestedName;
      } else {
        throw new Error(data?.error || `The desktop host could not save the file (HTTP ${response.status}).`);
      }
    }
    return suggestedName;
  } catch (err) {
    cancelChunkedUpload(uploadId);
    throw err;
  }
}

/**
 * Save a Blob/byte parts locally. On the desktop host the container is POSTed
 * through WebView2's intercepted streaming WebResourceRequested endpoint so the
 * native host writes a sibling temp file, flushes it and atomically replaces the
 * destination. No base64 or giant JSON message crosses the JS/native boundary.
 * In a plain browser a normal local download is used (no network upload).
 */
export async function saveLocalBlob(
  suggestedName: string,
  blob: Blob,
  mime: string,
  options: SaveTransferOptions = {},
): Promise<string | null> {
  if (options.signal?.aborted) throw abortError();
  if (getWebView()) {
    if (blob.size > CHUNKED_SAVE_THRESHOLD_BYTES) return saveLocalBlobChunked(suggestedName, blob, mime, options);
    return new Promise<string | null>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      const url = `https://fabposer-native.local/__fabposer/save?name=${encodeURIComponent(suggestedName)}&mime=${encodeURIComponent(mime)}&size=${blob.size}${options.recovery ? '&recovery=1' : ''}`;
      let settled = false;
      const cleanup = () => {
        options.signal?.removeEventListener('abort', onAbort);
      };
      const onAbort = () => {
        if (settled) return;
        settled = true;
        cleanup();
        xhr.abort();
        reject(abortError());
      };
      options.signal?.addEventListener('abort', onAbort, { once: true });
      xhr.open('POST', url, true);
      xhr.setRequestHeader('Content-Type', 'application/octet-stream');
      xhr.upload.onprogress = (ev) => {
        if (ev.lengthComputable) options.onProgress?.(ev.loaded, ev.total);
      };
      xhr.onerror = () => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error('The desktop host could not be reached for the local save.'));
      };
      xhr.onabort = () => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(abortError());
      };
      xhr.onload = () => {
        if (settled) return;
        settled = true;
        cleanup();
        let data: StreamSaveResponse | null = null;
        try {
          data = JSON.parse(xhr.responseText || '{}') as StreamSaveResponse;
        } catch {
          data = null;
        }
        if (xhr.status >= 200 && xhr.status < 300 && data?.ok) {
          options.onProgress?.(blob.size, blob.size);
          resolve(data.path ?? suggestedName);
        } else if (data?.cancelled) {
          resolve(null);
        } else {
          reject(new Error(data?.error || `The desktop host could not save the file (HTTP ${xhr.status}).`));
        }
      };
      xhr.send(blob);
    });
  }
  options.onProgress?.(0, blob.size);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = suggestedName;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10000);
  options.onProgress?.(blob.size, blob.size);
  return suggestedName;
}

/**
 * Save bytes to a user-chosen local file. With the desktop host, the native
 * Save dialog is used and the host writes atomically; otherwise the browser
 * downloads the file locally. Returns the chosen path/name, or null if cancelled.
 */
export async function saveLocalFile(
  suggestedName: string,
  bytes: Uint8Array,
  mime: string,
  options: SaveTransferOptions = {},
): Promise<string | null> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return saveLocalBlob(suggestedName, new Blob([copy.buffer], { type: mime }), mime, options);
}

export { base64ToBytes };

let seq = 0;

export interface NativeTlsFetchOptions {
  pinSha256?: string;
  timeoutMs?: number;
  maxResponseBytes?: number;
}

interface NativeTlsEvent {
  id?: string;
  event?: 'chunk' | 'complete' | 'error';
  base64?: string;
  status?: number;
  headers?: Record<string, string>;
  pinSha256?: string;
  code?: string;
  error?: string;
}

function nativeTlsError(message: string, code: string, status?: number): Error {
  const err = new Error(message) as Error & { code?: string; status?: number };
  err.code = code;
  if (status !== undefined) err.status = status;
  return err;
}

/**
 * Fetch through the desktop host's native HTTPS stack. Chain + hostname
 * validation and leaf certificate pin enforcement happen in C#; JavaScript only
 * exchanges bounded 192 KiB base64 chunks (never a giant JSON message).
 */
export interface HostGpuInfo {
  name: string;
  vendor?: string;
  driverVersion?: string;
  adapterRamBytes?: number;
}

export interface HostEnvironmentInfo {
  platform: string;
  appVersion: string;
  osDescription: string;
  osVersion: string;
  osArchitecture: string;
  cpuName: string;
  logicalProcessors: number;
  cpuFeatures: string[];
  totalRamBytes: number;
  freeDiskBytes: number;
  webView2Version: string;
  modelsBaseUrl: string;
  launchProjectName?: string | null;
  launchProjectBytes?: number | null;
  launchProjectRequested?: boolean;
  launchProjectErrorCode?: string | null;
  launchProjectError?: string | null;
  appRoot: string;
  webRoot: string;
  dataRoot: string;
  modelsRoot: string;
  defaultModelsRoot: string;
  modelsRootIsDefault: boolean;
  packaged: boolean;
  gpus: HostGpuInfo[];
}

export interface ModelDownloadProgress {
  loaded: number;
  total: number;
}

export interface ModelInstallFile {
  file: string;
  sha256: string;
  bytes: number;
}

export interface InstalledModelFileInfo {
  file: string;
  path: string;
  expectedBytes: number;
  actualBytes: number;
  exists: boolean;
  sha256: string;
}

export interface InstalledModelInfo {
  modelId: string;
  revision: string;
  installedAt: string;
  license: string;
  totalInstalledBytes: number;
  files: InstalledModelFileInfo[];
}

export interface PartialModelInfo {
  file: string;
  path: string;
  bytes: number;
  hasVerifiedSidecar: boolean;
  verifiedBytes: number;
}

export interface ModelLibraryInfo {
  modelsRoot: string;
  installedManifestPath: string;
  freeDiskBytes: number;
  totalInstalledBytes: number;
  models: InstalledModelInfo[];
  partials: PartialModelInfo[];
  metadataErrors: string[];
}

export interface ModelVerificationFile {
  file: string;
  path: string;
  expectedSha256: string;
  actualSha256: string;
  expectedBytes: number;
  actualBytes: number;
  ok: boolean;
  error: string;
}

export interface ModelVerificationResult {
  modelId: string;
  ok: boolean;
  verifiedAt: string;
  files: ModelVerificationFile[];
  errors: string[];
}

export interface ProjectRecoveryInfo {
  exists: boolean;
  bytes: number;
  modifiedAtUtc: string;
  metadataVersion?: number | null;
  savedAtUtc?: string | null;
  projectName?: string | null;
}

interface HostMessageReply {
  id?: string;
  ok?: boolean;
  error?: string;
  code?: string;
  info?: HostEnvironmentInfo;
  library?: ModelLibraryInfo;
  verification?: ModelVerificationResult;
  recovery?: ProjectRecoveryInfo;
  event?: string;
  loaded?: number;
  total?: number;
  path?: string;
  bytes?: number;
  resumedFromBytes?: number;
}

function hostCommandError(message: string, code = 'native-host-error'): Error {
  const err = new Error(message) as Error & { code?: string };
  err.code = code;
  return err;
}

function abortModelError(): Error {
  const err = new Error('Model download was cancelled.') as Error & { name?: string };
  err.name = 'AbortError';
  return err;
}

function waitForHostReply(
  host: WebViewHost,
  payload: Record<string, unknown>,
  onEvent?: (message: HostMessageReply) => void,
  signal?: AbortSignal,
): Promise<HostMessageReply> {
  return new Promise((resolve, reject) => {
    const id = String(payload.id);
    let settled = false;
    const cleanup = () => {
      host.removeEventListener('message', onMessage);
      signal?.removeEventListener('abort', onAbort);
    };
    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(abortModelError());
    };
    const onMessage = (event: { data: unknown }) => {
      const data = event.data as HostMessageReply | null;
      if (!data || data.id !== id || settled) return;
      if (data.event && onEvent) {
        onEvent(data);
        return;
      }
      settled = true;
      cleanup();
      if (data.ok === true) resolve(data);
      else if (data.code === 'cancelled') reject(abortModelError());
      else reject(hostCommandError(data.error || 'Desktop host command failed.', data.code || 'native-host-error'));
    };
    host.addEventListener('message', onMessage);
    if (signal?.aborted) {
      onAbort();
      return;
    }
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      host.postMessage(payload);
    } catch (err) {
      settled = true;
      cleanup();
      reject(err instanceof Error ? err : hostCommandError('Failed to contact the desktop host.'));
    }
  });
}

/** Return desktop host/runtime facts, or null in a plain browser. */
export async function getHostEnvironment(): Promise<HostEnvironmentInfo | null> {
  const host = getWebView();
  if (!host) return null;
  const reply = await waitForHostReply(host, { id: `host-info-${++seq}-${Date.now()}`, command: 'getHostInfo' });
  return reply.info ?? null;
}

export async function downloadModelFile(
  input: { url: string; fileName: string; sha256: string; expectedBytes: number; modelId?: string },
  options: { onProgress?: (progress: ModelDownloadProgress) => void; signal?: AbortSignal } = {},
): Promise<{ fileName: string; bytes: number; resumedFromBytes: number }> {
  const host = getWebView();
  if (!host) throw hostCommandError('Model downloads require the FabPoser desktop host.', 'invalid-request');
  if (options.signal?.aborted) throw abortModelError();
  const id = `model-download-${++seq}-${Date.now()}`;
  const onAbort = () => {
    try {
      host.postMessage({ id: `${id}-cancel`, command: 'modelCancel', targetId: id });
    } catch {
      // host may be closing
    }
  };
  options.signal?.addEventListener('abort', onAbort, { once: true });
  try {
    const reply = await waitForHostReply(
      host,
      {
        id,
        command: 'modelDownload',
        url: input.url,
        fileName: input.fileName,
        sha256: input.sha256,
        expectedBytes: input.expectedBytes,
        ...(input.modelId ? { modelId: input.modelId } : {}),
      },
      (event) => {
        if (event.event === 'progress' && typeof event.loaded === 'number' && typeof event.total === 'number') {
          options.onProgress?.({ loaded: event.loaded, total: event.total });
        }
      },
      options.signal,
    );
    if (options.signal?.aborted) throw abortModelError();
    return {
      fileName: reply.path ?? input.fileName,
      bytes: reply.bytes ?? input.expectedBytes,
      resumedFromBytes: reply.resumedFromBytes ?? 0,
    };
  } finally {
    options.signal?.removeEventListener('abort', onAbort);
  }
}

export async function completeModelInstall(modelId: string, revision: string, license: string, files: ModelInstallFile[]): Promise<void> {
  const host = getWebView();
  if (!host) throw hostCommandError('Model installation finalization requires the desktop host.', 'invalid-request');
  await waitForHostReply(host, {
    id: `model-complete-${++seq}-${Date.now()}`,
    command: 'modelComplete',
    modelId,
    revision,
    license,
    modelFiles: files,
  });
}

export async function deleteModelFileSet(modelId: string): Promise<void> {
  const host = getWebView();
  if (!host) throw hostCommandError('Model deletion requires the desktop host.', 'invalid-request');
  await waitForHostReply(host, {
    id: `model-delete-${++seq}-${Date.now()}`,
    command: 'modelDelete',
    modelId,
  });
}

export async function getModelLibraryInfo(): Promise<ModelLibraryInfo | null> {
  const host = getWebView();
  if (!host) return null;
  const reply = await waitForHostReply(host, { id: `model-library-${++seq}-${Date.now()}`, command: 'modelLibraryInfo' });
  return reply.library ?? null;
}

export async function verifyModelInstall(modelId: string): Promise<ModelVerificationResult> {
  const host = getWebView();
  if (!host) throw hostCommandError('Model verification requires the desktop host.', 'invalid-request');
  const reply = await waitForHostReply(host, {
    id: `model-verify-${++seq}-${Date.now()}`,
    command: 'modelVerify',
    modelId,
  });
  if (!reply.verification) throw hostCommandError('Desktop host returned no verification result.', 'invalid-response');
  return reply.verification;
}

export async function openModelDirectory(): Promise<void> {
  const host = getWebView();
  if (!host) throw hostCommandError('Opening the model directory requires the desktop host.', 'invalid-request');
  await waitForHostReply(host, { id: `model-open-${++seq}-${Date.now()}`, command: 'modelOpenDirectory' });
}

export async function getRecoveryInfo(): Promise<ProjectRecoveryInfo | null> {
  const host = getWebView();
  if (!host) return null;
  const reply = await waitForHostReply(host, { id: `recovery-info-${++seq}-${Date.now()}`, command: 'getRecoveryInfo' });
  return reply.recovery ?? null;
}

export async function loadRecoveryBlob(): Promise<Blob> {
  if (!getWebView()) throw hostCommandError('Project recovery loading requires the desktop host.', 'invalid-request');
  const res = await fetch('https://fabposer-native.local/__fabposer/recovery', { cache: 'no-store' });
  if (res.status === 404) throw hostCommandError('No recovery project exists.', 'not-found');
  if (!res.ok) throw hostCommandError(`Could not read recovery project (HTTP ${res.status}).`, 'recovery-read-failed');
  return await res.blob();
}

export async function clearRecovery(): Promise<void> {
  const host = getWebView();
  if (!host) return;
  await waitForHostReply(host, { id: `recovery-clear-${++seq}-${Date.now()}`, command: 'clearRecovery' });
}

export async function setDocumentDirty(dirty: boolean): Promise<void> {
  const host = getWebView();
  if (!host) return;
  await waitForHostReply(host, {
    id: `dirty-${++seq}-${Date.now()}`,
    command: 'setDocumentDirty',
    dirty,
  });
}

export async function sendCloseDecision(confirm: boolean): Promise<void> {
  const host = getWebView();
  if (!host) return;
  await waitForHostReply(host, {
    id: `close-decision-${++seq}-${Date.now()}`,
    command: 'closeDecision',
    confirm,
  });
}

export async function nativeTlsFetch(url: string, init: RequestInit = {}, options: NativeTlsFetchOptions = {}): Promise<Response> {
  const host = getWebView();
  if (!host) throw nativeTlsError('Native TLS transport is only available in the desktop host.', 'invalid-request');
  const method = (init.method ?? 'GET').toUpperCase();
  if (!['GET', 'POST', 'DELETE'].includes(method)) throw nativeTlsError('Unsupported method.', 'invalid-request');
  let bodyBytes: Uint8Array | null = null;
  if (init.body !== undefined && init.body !== null) {
    if (typeof init.body === 'string') bodyBytes = new TextEncoder().encode(init.body);
    else if (init.body instanceof Uint8Array) bodyBytes = init.body;
    else if (init.body instanceof ArrayBuffer) bodyBytes = new Uint8Array(init.body);
    else if (init.body instanceof Blob) bodyBytes = new Uint8Array(await init.body.arrayBuffer());
    else throw nativeTlsError('Unsupported native TLS body type.', 'invalid-request');
  }
  if (bodyBytes && bodyBytes.length > 128 * 1024 * 1024) throw nativeTlsError('Upload exceeds 128 MiB.', 'invalid-request');
  const headers: Record<string, string> = {};
  if (init.headers) {
    const h = new Headers(init.headers);
    h.forEach((value, key) => {
      headers[key] = value;
    });
  }
  const id = `tls-${++seq}-${Date.now()}`;
  const signal = init.signal ?? undefined;
  if (signal?.aborted) throw abortError();
  return await new Promise<Response>((resolve, reject) => {
    const chunks: Uint8Array[] = [];
    let total = 0;
    const maxBytes = options.maxResponseBytes ?? 2 * 1024 * 1024;
    let settled = false;
    const cleanup = () => {
      host.removeEventListener('message', onMessage);
      signal?.removeEventListener('abort', onAbort);
    };
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      cleanup();
      fn();
    };
    const onAbort = () => {
      try {
        host.postMessage({ id, command: 'nativeTlsCancel' });
      } catch {
        // ignore cancel delivery failure
      }
      finish(() => reject(abortError()));
    };
    const onMessage = (event: { data: unknown }) => {
      const data = event.data as NativeTlsEvent | null;
      if (!data || data.id !== id) return;
      if (data.event === 'chunk' && typeof data.base64 === 'string') {
        const chunk = base64ToBytes(data.base64);
        total += chunk.length;
        if (total > maxBytes) {
          try {
            host.postMessage({ id, command: 'nativeTlsCancel' });
          } catch {}
          finish(() => reject(nativeTlsError('Native TLS response exceeds the configured byte limit.', 'response-too-large')));
          return;
        }
        chunks.push(chunk);
        return;
      }
      if (data.event === 'complete') {
        const status = typeof data.status === 'number' ? data.status : 500;
        const responseHeaders = new Headers();
        for (const [k, v] of Object.entries(data.headers ?? {})) {
          try {
            responseHeaders.set(k, v);
          } catch {
            // skip forbidden response headers
          }
        }
        const body = new Blob(chunks as BlobPart[]);
        try {
          const response = new Response(body, { status, headers: responseHeaders });
          finish(() => resolve(response));
        } catch (err) {
          finish(() => reject(err instanceof Error ? err : new Error('Could not construct native TLS response.')));
        }
        return;
      }
      if (data.event === 'error') {
        finish(() => reject(nativeTlsError(data.error || 'Native TLS request failed.', data.code || 'network-error', data.status)));
      }
    };
    host.addEventListener('message', onMessage);
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      host.postMessage({
        id,
        command: 'nativeTlsRequest',
        method,
        url,
        headers,
        bodySize: bodyBytes ? bodyBytes.length : 0,
        ...(options.pinSha256 ? { pinSha256: options.pinSha256 } : {}),
        timeoutMs: options.timeoutMs ?? 30000,
        maxResponseBytes: maxBytes,
      });
      if (bodyBytes) {
        const chunkSize = 192 * 1024;
        for (let offset = 0; offset < bodyBytes.length; offset += chunkSize) {
          if (settled || signal?.aborted) break;
          const slice = bodyBytes.subarray(offset, Math.min(bodyBytes.length, offset + chunkSize));
          host.postMessage({ id, command: 'nativeTlsBodyChunk', chunkBase64: bytesToBase64(slice) });
        }
      }
      if (!settled && !signal?.aborted) host.postMessage({ id, command: 'nativeTlsBodyEnd' });
    } catch (err) {
      try {
        host.postMessage({ id, command: 'nativeTlsCancel' });
      } catch {
        // ignore cancel delivery failure
      }
      finish(() => reject(err instanceof Error ? err : new Error('Failed to contact the desktop host.')));
    }
  });
}
