import { describe, expect, it } from 'vitest';
import { SEETHROUGH_UPSTREAM_REPOSITORY, SEETHROUGH_UPSTREAM_REVISION } from './seeThrough';
import { sha256Hex } from '../lib/sha256';
import {
  SEETHROUGH_WORKER_PROTOCOL_VERSION,
  assertPrivateTransferConfirmed,
  acceptSeeThroughWorkerProgress,
  isEventForJob,
  privateComputeHeaders,
  validateSeeThroughWorkerResultForJob,
  verifySeeThroughManifestHash,
  validatePrivateComputeEndpoint,
  validateSeeThroughWorkerProgress,
  validateSeeThroughWorkerRequest,
  validateSeeThroughWorkerResult,
} from './seeThroughProtocol';

const SHA = 'a'.repeat(64);
const TOKEN = 'pairing-token-abcdefghijklmnopqrstuvwxyz-012345';

function request(overrides: Record<string, unknown> = {}) {
  return {
    protocolVersion: SEETHROUGH_WORKER_PROTOCOL_VERSION,
    jobId: 'job-123',
    source: { name: 'character.png', width: 512, height: 512, sha256: SHA },
    options: {
      backend: 'local',
      upstreamRepository: SEETHROUGH_UPSTREAM_REPOSITORY,
      upstreamRevision: SEETHROUGH_UPSTREAM_REVISION,
      quantization: 'nf4',
      resolution: 1280,
      depthResolution: 768,
      steps: 30,
      seed: 42,
      groupOffload: true,
      cpuOffload: true,
      maxLayers: 23,
      outputFormat: 'fabposer-seethrough-package',
      outputSchemaVersion: 1,
    },
    ...overrides,
  };
}

function endpoint(overrides: Record<string, unknown> = {}) {
  return {
    baseUrl: 'https://10.0.0.5:8443',
    endpointId: 'worker-1',
    hostLabel: 'Studio GPU worker',
    pairingToken: TOKEN,
    ...overrides,
  };
}

describe('See-through worker protocol & private compute security', () => {
  it('validates bounded versioned worker requests for local and confirmed private compute', () => {
    const local = validateSeeThroughWorkerRequest(request());
    expect(local).toMatchObject({ protocolVersion: 1, jobId: 'job-123', options: { backend: 'local', quantization: 'nf4' } });
    expect(local.options.upstreamRevision).toBe(SEETHROUGH_UPSTREAM_REVISION);
    const privateReq = validateSeeThroughWorkerRequest(
      request({
        options: { ...request().options, backend: 'private-compute' },
        confirmation: { explicitRemoteTransferConsent: true, endpointHost: '10.0.0.5:8443', endpointId: 'worker-1' },
      }),
    );
    expect(privateReq.options.backend).toBe('private-compute');
    expect(privateReq.confirmation).toMatchObject({ explicitRemoteTransferConsent: true, endpointId: 'worker-1' });
    // Remote compute never starts without explicit per-job confirmation.
    expect(() => validateSeeThroughWorkerRequest(request({ options: { ...request().options, backend: 'private-compute' } }))).toThrow(
      /explicit per-job confirmation/,
    );
    expect(() =>
      validateSeeThroughWorkerRequest(
        request({
          options: { ...request().options, backend: 'private-compute' },
          confirmation: { explicitRemoteTransferConsent: false, endpointHost: '10.0.0.5:8443', endpointId: 'worker-1' },
        }),
      ),
    ).toThrow(/explicit per-job confirmation/);
    // Arbitrary repos/revisions, invalid dimensions, options, job ids rejected.
    for (const bad of [
      request({ jobId: '../bad' }),
      request({ protocolVersion: 2 }),
      request({ source: { name: 'x.png', width: 9000, height: 9000, sha256: SHA } }),
      request({ source: { name: 'x.png', width: 512, height: 512, sha256: 'bad' } }),
      request({ source: { name: 'x.png', width: '512', height: 512, sha256: SHA } }),
      request({ source: { name: 'x.png', width: true, height: 512, sha256: SHA } }),
      request({
        options: { ...request().options, backend: 'private-compute' },
        confirmation: { explicitRemoteTransferConsent: true, endpointHost: 'bad host', endpointId: 'worker-1' },
      }),
      request({
        options: { ...request().options, backend: 'private-compute' },
        confirmation: { explicitRemoteTransferConsent: true, endpointHost: '10.0.0.5:8443', endpointId: 'bad id' },
      }),
      request({ options: { ...request().options, upstreamRepository: 'https://evil.example/repo' } }),
      request({ options: { ...request().options, upstreamRevision: 'main' } }),
      request({ options: { ...request().options, quantization: 'fp8' } }),
      request({ options: { ...request().options, resolution: 4096 } }),
      request({ options: { ...request().options, steps: 0 } }),
      request({ options: { ...request().options, maxLayers: 99 } }),
      request({ options: { ...request().options, outputFormat: 'other' } }),
      request({ options: { ...request().options, groupOffload: 'yes' } }),
    ]) {
      expect(() => validateSeeThroughWorkerRequest(bad)).toThrow();
    }
  });

  it('validates progress events without inventing percentages and guards stale job ids', () => {
    const p = validateSeeThroughWorkerProgress({
      protocolVersion: 1,
      jobId: 'job-123',
      stage: 'layerdiff',
      status: 'started',
      fraction: null,
      elapsedMs: 12,
    });
    expect(p).toMatchObject({ stage: 'layerdiff', status: 'started', fraction: null });
    expect(() => validateSeeThroughWorkerProgress({ ...p, fraction: 1.5 })).toThrow();
    expect(() => validateSeeThroughWorkerProgress({ ...p, stage: 'arbitrary' })).toThrow();
    expect(isEventForJob(p, 'job-123')).toBe(true);
    expect(isEventForJob(p, 'older-job')).toBe(false);
    expect(isEventForJob({ protocolVersion: 2, jobId: 'job-123' }, 'job-123')).toBe(false);
  });

  it('validates successful/failed worker results and rejects manifest path escape or bad hashes', () => {
    const ok = validateSeeThroughWorkerResult({
      protocolVersion: 1,
      jobId: 'job-123',
      status: 'succeeded',
      packageManifest: 'package/manifest.json',
      manifestSha256: SHA,
      layerCount: 7,
      stats: { peakVramMb: null, backend: 'local' },
    });
    expect(ok).toMatchObject({ status: 'succeeded', layerCount: 7, manifestSha256: SHA });
    const cancelled = validateSeeThroughWorkerResult({
      protocolVersion: 1,
      jobId: 'job-123',
      status: 'cancelled',
      error: { code: 'cancelled', message: 'Job cancelled' },
    });
    expect(cancelled.status).toBe('cancelled');
    for (const bad of [
      { ...ok, packageManifest: '../escape.json' },
      { ...ok, packageManifest: '/abs/manifest.json' },
      { ...ok, packageManifest: 'a\\b.json' },
      { ...ok, manifestSha256: 'bad' },
      { ...ok, layerCount: 0 },
      { ...ok, layerCount: 24 },
      { ...ok, status: 'other' },
    ]) {
      expect(() => validateSeeThroughWorkerResult(bad)).toThrow();
    }
  });

  it('validates private endpoint HTTPS/TLS metadata and requires exact per-job transfer confirmation', () => {
    const ep = validatePrivateComputeEndpoint(endpoint());
    expect(ep).toMatchObject({ baseUrl: 'https://10.0.0.5:8443', endpointId: 'worker-1' });
    for (const bad of [
      endpoint({ baseUrl: 'http://10.0.0.5:8443' }),
      endpoint({ baseUrl: 'https://user:pass@10.0.0.5/' }),
      endpoint({ baseUrl: 'https://10.0.0.5/api' }),
      endpoint({ baseUrl: 'https://10.0.0.5/?x=1' }),
      endpoint({ pairingToken: 'short' }),
      endpoint({ endpointId: '' }),
      endpoint({ endpointId: 'bad id' }),
      endpoint({ endpointId: 'bad\nid' }),
      endpoint({ hostLabel: '' }),
      endpoint({ hostLabel: 'bad\u0000host' }),
      endpoint({ certificatePinSha256: 'xyz' }),
    ]) {
      expect(() => validatePrivateComputeEndpoint(bad)).toThrow();
    }
    const pinned = validatePrivateComputeEndpoint(endpoint({ certificatePinSha256: 'b'.repeat(64) }));
    expect(pinned.certificatePinSha256).toBe('b'.repeat(64));
    const source = { width: 512, height: 512, sha256: SHA };
    expect(() => assertPrivateTransferConfirmed(ep, undefined, source)).toThrow(/Explicit confirmation/);
    expect(() =>
      assertPrivateTransferConfirmed(
        ep,
        { explicitRemoteTransferConsent: false, endpointId: 'worker-1', endpointHost: '10.0.0.5:8443' },
        source,
      ),
    ).toThrow(/Explicit confirmation/);
    expect(() =>
      assertPrivateTransferConfirmed(
        ep,
        { explicitRemoteTransferConsent: true, endpointId: 'other', endpointHost: '10.0.0.5:8443' },
        source,
      ),
    ).toThrow(/does not match/);
    expect(() =>
      assertPrivateTransferConfirmed(
        ep,
        { explicitRemoteTransferConsent: true, endpointId: 'worker-1', endpointHost: 'other:8443' },
        source,
      ),
    ).toThrow(/does not match/);
    expect(() =>
      assertPrivateTransferConfirmed(
        ep,
        { explicitRemoteTransferConsent: true, endpointId: 'worker-1', endpointHost: '10.0.0.5:8443' },
        { ...source, sha256: 'bad' },
      ),
    ).toThrow(/hash/);
    expect(() =>
      assertPrivateTransferConfirmed(
        ep,
        { explicitRemoteTransferConsent: true, endpointId: 'worker-1', endpointHost: '10.0.0.5:8443' },
        source,
      ),
    ).not.toThrow();
    expect(privateComputeHeaders(ep, 'job-123')).toMatchObject({
      Authorization: `Bearer ${TOKEN}`,
      'X-FabPoser-Endpoint-Id': 'worker-1',
      'X-FabPoser-Job-Id': 'job-123',
    });
  });
  it('rejects stale worker results/progress and dangerous result manifest paths', () => {
    expect(() =>
      validateSeeThroughWorkerResultForJob(
        {
          protocolVersion: 1,
          jobId: 'old-job',
          status: 'succeeded',
          packageManifest: 'manifest.json',
          manifestSha256: SHA,
          layerCount: 2,
        },
        'job-123',
      ),
    ).toThrow(/Stale worker result/);
    const accepted = validateSeeThroughWorkerResultForJob(
      {
        protocolVersion: 1,
        jobId: 'job-123',
        status: 'succeeded',
        packageManifest: 'package/manifest.json',
        manifestSha256: SHA,
        layerCount: 2,
      },
      'job-123',
    );
    expect(accepted.layerCount).toBe(2);
    for (const badPath of ['https://evil/manifest.json', 'C:/manifest.json', 'a//manifest.json', './manifest.json', '../manifest.json']) {
      expect(() =>
        validateSeeThroughWorkerResult({
          protocolVersion: 1,
          jobId: 'job-123',
          status: 'succeeded',
          packageManifest: badPath,
          manifestSha256: SHA,
          layerCount: 1,
        }),
      ).toThrow(/job directory/);
    }
    expect(
      acceptSeeThroughWorkerProgress(
        { protocolVersion: 1, jobId: 'old-job', stage: 'depth', status: 'started', fraction: null },
        'job-123',
      ),
    ).toBeNull();
    expect(
      acceptSeeThroughWorkerProgress({ protocolVersion: 1, jobId: 'job-123', stage: 'depth', status: 'started', fraction: null }, 'job-123')
        ?.stage,
    ).toBe('depth');
  });
  it('sanitizes worker stats, verifies manifest bytes against the reported hash and rejects unsanitized stats', async () => {
    const bytes = new TextEncoder().encode('{"schemaVersion":1}');
    const hash = await sha256Hex(bytes);
    expect(await verifySeeThroughManifestHash(bytes, hash)).toBe(true);
    expect(await verifySeeThroughManifestHash(bytes, '0'.repeat(64))).toBe(false);
    expect(await verifySeeThroughManifestHash(bytes, 'bad')).toBe(false);
    const result = validateSeeThroughWorkerResult({
      protocolVersion: 1,
      jobId: 'job-123',
      status: 'succeeded',
      packageManifest: 'manifest.json',
      manifestSha256: hash,
      layerCount: 1,
      stats: {
        peakVramMb: 123,
        peakRamMb: -5,
        layerdiffTimeS: 12.5,
        totalTimeS: Number.POSITIVE_INFINITY,
        backend: 'local',
        quantization: 'nf4',
        arbitrarySecret: 'should not pass',
      },
    });
    expect(result.stats).toEqual({
      peakVramMb: 123,
      layerdiffTimeS: 12.5,
      backend: 'local',
      quantization: 'nf4',
    });
    expect(result.stats).not.toHaveProperty('arbitrarySecret');
  });
});
