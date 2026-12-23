import { describe, expect, it } from 'vitest';
import { PrivateComputeClient } from './seeThroughClient';

const OLD_PIN = 'a'.repeat(64);
const NEXT_PIN = 'b'.repeat(64);

function rotationClient(options: { rotationResponse?: unknown; status?: number } = {}) {
  const requests: Array<{ url: string; method: string; auth?: string }> = [];
  const fakeFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const headers = new Headers(init?.headers);
    requests.push({ url, method: init?.method || 'GET', auth: headers.get('authorization') || undefined });
    if (url.endsWith('/v1/pair')) {
      return new Response(
        JSON.stringify({
          protocolVersion: 1,
          endpointId: 'worker-1',
          sessionToken: 'session-token-abcdefghijklmnopqrstuvwxyz-012345',
          expiresAt: Date.now() + 10 * 60 * 1000,
          workerName: 'Rotation worker',
          workerVersion: '0.6.1',
          mockMode: false,
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }
    if (url.endsWith('/v1/trust/rotation')) {
      if (options.status && options.status !== 200) return new Response('not found', { status: options.status });
      return new Response(
        JSON.stringify(options.rotationResponse ?? { protocolVersion: 1, currentPinSha256: OLD_PIN, nextPinSha256: NEXT_PIN }),
        {
          status: 200,
          headers: { 'content-type': 'application/json' },
        },
      );
    }
    return new Response('{}', { status: 404 });
  }) as unknown as typeof fetch;
  const client = new PrivateComputeClient(
    {
      baseUrl: 'https://127.0.0.1:8443',
      endpointId: 'worker-1',
      hostLabel: 'Rotation worker',
      pairingToken: 'pairing-token-abcdefghijklmnopqrstuvwxyz-012345',
      certificatePinSha256: OLD_PIN,
    },
    { fetchImpl: fakeFetch, nativeCertificatePinVerifier: (pin) => pin === OLD_PIN || pin === NEXT_PIN },
  );
  return { client, requests };
}

describe('authenticated certificate rotation', () => {
  it('prepares a next pin over the authenticated session without changing current trust until adoption', async () => {
    const { client, requests } = rotationClient();
    await expect(client.prepareCertificateRotation()).rejects.toMatchObject({ code: 'unauthenticated' });
    await client.pair();
    expect(client.pairing()?.endpoint.certificatePinSha256).toBe(OLD_PIN);
    await expect(client.prepareCertificateRotation()).resolves.toEqual({ nextPinSha256: NEXT_PIN });
    expect(client.preparedCertificatePin()).toBe(NEXT_PIN);
    expect(client.pairing()?.endpoint.certificatePinSha256).toBe(OLD_PIN);
    expect(requests.some((r) => r.url.endsWith('/v1/trust/rotation') && r.auth?.startsWith('Bearer '))).toBe(true);
    expect(client.adoptPreparedCertificatePin()).toBe(NEXT_PIN);
    expect(client.isPaired()).toBe(false);
    expect(client.preparedCertificatePin()).toBeNull();
    await client.pair();
    expect(client.pairing()?.endpoint.certificatePinSha256).toBe(NEXT_PIN);
  });

  it('rejects invalid rotation payloads and preserves the existing pin', async () => {
    const invalid = rotationClient({ rotationResponse: { protocolVersion: 1, currentPinSha256: OLD_PIN, nextPinSha256: 'not-a-pin' } });
    await invalid.client.pair();
    await expect(invalid.client.prepareCertificateRotation()).rejects.toMatchObject({ code: 'invalid-response' });
    expect(invalid.client.preparedCertificatePin()).toBeNull();
    expect(invalid.client.pairing()?.endpoint.certificatePinSha256).toBe(OLD_PIN);
    expect(invalid.client.adoptPreparedCertificatePin()).toBeNull();

    const unavailable = rotationClient({ status: 404 });
    await unavailable.client.pair();
    await expect(unavailable.client.prepareCertificateRotation()).rejects.toMatchObject({ code: 'http-error', status: 404 });
    expect(unavailable.client.preparedCertificatePin()).toBeNull();
  });

  it('allows an interrupted rotation to be discarded without changing trust', async () => {
    const { client } = rotationClient();
    await client.pair();
    await client.prepareCertificateRotation();
    client.clearPreparedCertificateRotation();
    expect(client.preparedCertificatePin()).toBeNull();
    expect(client.adoptPreparedCertificatePin()).toBeNull();
    expect(client.pairing()?.endpoint.certificatePinSha256).toBe(OLD_PIN);
  });
});
