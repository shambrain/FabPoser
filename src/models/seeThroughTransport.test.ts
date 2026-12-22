import { describe, expect, it, vi } from 'vitest';
import { bytesToBase64 } from '../lib/base64';
import type { PrivateComputeEndpoint } from './seeThroughProtocol';
import {
  PrivateComputeTransportError,
  privateComputeJobPath,
  privateComputeRequest,
  validatePrivateComputePath,
} from './seeThroughTransport';
import { PrivateComputeClient } from './seeThroughClient';

const TOKEN = 'pairing-token-abcdefghijklmnopqrstuvwxyz-012345';
const ENDPOINT: PrivateComputeEndpoint = {
  baseUrl: 'https://10.0.0.5:8443',
  endpointId: 'worker-1',
  hostLabel: 'Studio GPU worker',
  pairingToken: TOKEN,
};

async function expectCode(promise: Promise<unknown>, code: string): Promise<PrivateComputeTransportError> {
  try {
    await promise;
  } catch (err) {
    expect(err).toBeInstanceOf(PrivateComputeTransportError);
    expect((err as PrivateComputeTransportError).code).toBe(code);
    return err as PrivateComputeTransportError;
  }
  throw new Error(`Expected PrivateComputeTransportError(${code})`);
}

describe('private compute transport contract', () => {
  it('allows only fixed v1 paths and matching job ids', () => {
    expect(validatePrivateComputePath('/v1/preflight', 'job-1')).toBe('/v1/preflight');
    expect(privateComputeJobPath('job-1', '/cancel')).toBe('/v1/jobs/job-1/cancel');
    for (const bad of [
      '/v1/shell',
      '/v1/jobs/other/cancel',
      '/v1/jobs/job-1/../../etc',
      'http://10.0.0.5/v1/preflight',
      '/v1/preflight?x=1',
      '\\\\server\\share',
    ]) {
      expect(() => validatePrivateComputePath(bad, 'job-1')).toThrow(PrivateComputeTransportError);
    }
    expect(() => privateComputeJobPath('../bad')).toThrow(PrivateComputeTransportError);
  });

  it('sends pairing auth headers and JSON bodies without overriding credentials', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fakeFetch = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ protocolVersion: 1, ok: true }), { status: 200 });
    }) as unknown as typeof fetch;
    const result = await privateComputeRequest<{ ok: boolean }>({
      endpoint: ENDPOINT,
      path: '/v1/preflight',
      method: 'GET',
      jobId: 'job-123',
      fetchImpl: fakeFetch,
    });
    expect(result?.ok).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://10.0.0.5:8443/v1/preflight');
    expect(calls[0].init).toMatchObject({ credentials: 'omit', redirect: 'error', cache: 'no-store' });
    expect(calls[0].init.headers).toMatchObject({
      Authorization: `Bearer ${TOKEN}`,
      'X-FabPoser-Endpoint-Id': 'worker-1',
      'X-FabPoser-Job-Id': 'job-123',
    });
    await privateComputeRequest({
      endpoint: ENDPOINT,
      path: privateComputeJobPath('job-123'),
      method: 'POST',
      jobId: 'job-123',
      body: '{"protocolVersion":1}',
      fetchImpl: fakeFetch,
    });
    expect(calls[1].init.headers).toMatchObject({ 'Content-Type': 'application/json' });
  });

  it('rejects unauthenticated responses, TLS certificate faults and cancellation', async () => {
    const unauth = await expectCode(
      privateComputeRequest({
        endpoint: ENDPOINT,
        path: '/v1/preflight',
        method: 'GET',
        jobId: 'job-123',
        fetchImpl: (async () => new Response('secret body should not be echoed', { status: 401 })) as unknown as typeof fetch,
      }),
      'unauthenticated',
    );
    expect(unauth.status).toBe(401);
    expect(unauth.message).not.toContain('secret body');

    await expectCode(
      privateComputeRequest({
        endpoint: ENDPOINT,
        path: '/v1/preflight',
        method: 'GET',
        jobId: 'job-123',
        fetchImpl: (async () => {
          const err = Object.assign(new Error('TLS handshake failed'), { code: 'ERR_CERT_AUTHORITY_INVALID' });
          throw err;
        }) as unknown as typeof fetch,
      }),
      'certificate-mismatch',
    );

    const controller = new AbortController();
    controller.abort();
    await expectCode(
      privateComputeRequest({
        endpoint: ENDPOINT,
        path: '/v1/preflight',
        method: 'GET',
        jobId: 'job-123',
        signal: controller.signal,
        fetchImpl: (async (_url: string, init: RequestInit) => {
          if (init.signal?.aborted) throw Object.assign(new Error('Operation aborted'), { name: 'AbortError' });
          throw new Error('expected an aborted signal');
        }) as unknown as typeof fetch,
      }),
      'cancelled',
    );
  });

  it('refuses certificate pins without native verification and bounds/validates responses', async () => {
    await expectCode(
      privateComputeRequest({
        endpoint: { ...ENDPOINT, certificatePinSha256: 'b'.repeat(64) },
        path: '/v1/preflight',
        method: 'GET',
        jobId: 'job-123',
        fetchImpl: (async () => {
          throw new Error('fetch should not be called when pin cannot be enforced');
        }) as unknown as typeof fetch,
      }),
      'certificate-pin-unsupported',
    );
    const called = await privateComputeRequest<{ ok: boolean }>({
      endpoint: { ...ENDPOINT, certificatePinSha256: 'b'.repeat(64) },
      path: '/v1/preflight',
      method: 'GET',
      jobId: 'job-123',
      nativeCertificatePinVerifier: (pin) => pin === 'b'.repeat(64),
      fetchImpl: (async () => new Response('{"ok":true}', { status: 200 })) as unknown as typeof fetch,
    });
    expect(called?.ok).toBe(true);
    await expectCode(
      privateComputeRequest({
        endpoint: { ...ENDPOINT, certificatePinSha256: 'b'.repeat(64) },
        path: '/v1/preflight',
        method: 'GET',
        jobId: 'job-123',
        nativeCertificatePinVerifier: () => false,
        fetchImpl: (async () => new Response('{"ok":true}', { status: 200 })) as unknown as typeof fetch,
      }),
      'certificate-mismatch',
    );

    await expectCode(
      privateComputeRequest({
        endpoint: ENDPOINT,
        path: '/v1/preflight',
        method: 'GET',
        jobId: 'job-123',
        maxResponseBytes: 10,
        fetchImpl: (async () => new Response('{"longer":"than ten bytes"}', { status: 200 })) as unknown as typeof fetch,
      }),
      'response-too-large',
    );
    await expectCode(
      privateComputeRequest({
        endpoint: ENDPOINT,
        path: '/v1/preflight',
        method: 'GET',
        jobId: 'job-123',
        fetchImpl: (async () => new Response('not json', { status: 200 })) as unknown as typeof fetch,
      }),
      'invalid-response',
    );
    await expectCode(
      privateComputeRequest({
        endpoint: ENDPOINT,
        path: '/v1/preflight',
        method: 'GET',
        jobId: 'job-123',
        fetchImpl: (async () => new Response('failed', { status: 500 })) as unknown as typeof fetch,
      }),
      'http-error',
    );
  });
  it('enforces bounds while streaming without Content-Length and maps body-read faults', async () => {
    const streamed = new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('12345'));
          controller.enqueue(new TextEncoder().encode('67890'));
          controller.enqueue(new TextEncoder().encode('overflow'));
          controller.close();
        },
      }),
      { status: 200 },
    );
    const err = await expectCode(
      privateComputeRequest({
        endpoint: ENDPOINT,
        path: '/v1/preflight',
        method: 'GET',
        jobId: 'job-123',
        maxResponseBytes: 10,
        fetchImpl: (async () => streamed) as unknown as typeof fetch,
      }),
      'response-too-large',
    );
    expect(err.message).toContain('size limit');

    const abortDuringBody = new Response(
      new ReadableStream<Uint8Array>({
        pull(controller) {
          const e = Object.assign(new Error('operation aborted'), { name: 'AbortError' });
          controller.error(e);
        },
      }),
      { status: 200 },
    );
    await expectCode(
      privateComputeRequest({
        endpoint: ENDPOINT,
        path: '/v1/preflight',
        method: 'GET',
        jobId: 'job-123',
        fetchImpl: (async () => abortDuringBody) as unknown as typeof fetch,
      }),
      'cancelled',
    );

    const fakeFetch = (async () => new Response('{"ok":true}', { status: 200 })) as unknown as typeof fetch;
    await expectCode(
      privateComputeRequest({
        endpoint: ENDPOINT,
        path: '/v1/preflight',
        // Runtime callers can bypass the TypeScript method union.
        method: 'PUT' as unknown as 'GET',
        jobId: 'job-123',
        fetchImpl: fakeFetch,
      }),
      'invalid-request',
    );
    await expectCode(
      privateComputeRequest({
        endpoint: ENDPOINT,
        path: '/v1/preflight',
        method: 'GET',
        jobId: 'job-123',
        maxResponseBytes: -1,
        fetchImpl: fakeFetch,
      }),
      'invalid-request',
    );
    // maxResponseBytes is capped below the hard limit: 100MB request behaves like 2MB default? Verify oversized stream rejected with cap.
    const large = new Response(new TextEncoder().encode(JSON.stringify('x'.repeat(90))), { status: 200 });
    const capped = await privateComputeRequest<string>({
      endpoint: ENDPOINT,
      path: '/v1/preflight',
      method: 'GET',
      jobId: 'job-123',
      maxResponseBytes: Number.MAX_SAFE_INTEGER,
      fetchImpl: (async () => large) as unknown as typeof fetch,
    });
    expect(typeof capped).toBe('string');
  });

  it('gives native worker preflight a longer bounded timeout while ordinary requests keep the short default', async () => {
    const posted: Array<Record<string, unknown>> = [];
    let listener: ((event: { data: unknown }) => void) | null = null;
    const host = {
      postMessage(message: Record<string, unknown>) {
        posted.push(message);
        if (message.command !== 'nativeTlsRequest') return;
        const pathname = new URL(String(message.url)).pathname;
        const payload =
          pathname === '/v1/pair'
            ? {
                protocolVersion: 1,
                endpointId: 'worker-1',
                sessionToken: 'session-token-abcdefghijklmnopqrstuvwxyz-012345',
                expiresAt: Date.now() + 10 * 60 * 1000,
                workerName: 'Slow worker',
                workerVersion: '0.6.1',
                mockMode: false,
              }
            : pathname === '/v1/preflight'
              ? { protocolVersion: 1, available: true, checks: [], reason: null, workerVersion: '0.6.1' }
              : {};
        const data = bytesToBase64(new TextEncoder().encode(JSON.stringify(payload)));
        queueMicrotask(() => {
          listener?.({ data: { id: message.id, event: 'chunk', base64: data } });
          listener?.({ data: { id: message.id, event: 'complete', status: 200, headers: { 'content-type': 'application/json' } } });
        });
      },
      addEventListener(_type: 'message', fn: (event: { data: unknown }) => void) {
        listener = fn;
      },
      removeEventListener() {
        listener = null;
      },
    };
    vi.stubGlobal('window', { chrome: { webview: host } });
    try {
      const client = new PrivateComputeClient({
        baseUrl: 'https://127.0.0.1:8443',
        endpointId: 'worker-1',
        hostLabel: 'Slow worker',
        pairingToken: TOKEN,
      });
      await client.pair();
      const report = await client.preflight('low');
      expect(report.available).toBe(true);
      const pair = posted.find((m) => m.command === 'nativeTlsRequest' && String(m.url).endsWith('/v1/pair'));
      const preflight = posted.find((m) => m.command === 'nativeTlsRequest' && String(m.url).endsWith('/v1/preflight'));
      expect(pair?.timeoutMs).toBe(30000);
      expect(preflight?.timeoutMs).toBe(180000);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
