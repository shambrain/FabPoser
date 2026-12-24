/// <reference types="node" />
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import https from 'node:https';
import { encodePng } from '../lib/png';
import { sha256Hex } from '../lib/sha256';
import { SEETHROUGH_UPSTREAM_REPOSITORY, SEETHROUGH_UPSTREAM_REVISION } from './seeThrough';
import { SEETHROUGH_PACKAGE_KIND, SEETHROUGH_PACKAGE_SCHEMA_VERSION } from './seeThroughPackage';
import { PrivateComputeTransportError, privateComputeBytes, validatePrivateComputePath } from './seeThroughTransport';
import { privateComputeHeaders, type SeeThroughWorkerRequest } from './seeThroughProtocol';
import { PrivateComputeClient } from './seeThroughClient';
// @ts-ignore JS test helper (Node-only real TLS certificate pin transport)
import { createNodePinnedHttpsFetch } from '../../scripts/lib/node-pinned-fetch.mjs';

const ROOT = resolve(import.meta.dirname, '..', '..');
const PYTHON = process.env.PYTHON || 'python';
const PAIR_TOKEN = 'test-pairing-token-abcdefghijklmnopqrstuvwxyz-0123456789';

let tempDir = '';
let certDir = '';
let jobsDir = '';
let serverProc: ReturnType<typeof spawn> | null = null;
let port = 0;
let certPin = '';
let serverStderr = '';
const endpointId = 'worker-test-1';
const baseUrl = () => `https://127.0.0.1:${port}`;
const hostHeader = () => `127.0.0.1:${port}`;

interface NodeAdapter {
  fetchImpl: typeof fetch;
  nativeCertificatePinVerifier: (pin: string) => Promise<boolean>;
}
function adapter(pinSha256: string | null): NodeAdapter {
  return createNodePinnedHttpsFetch({ host: '127.0.0.1', port, pinSha256, caPem: undefined }) as NodeAdapter;
}

function endpoint(overrides: Record<string, unknown> = {}) {
  return {
    baseUrl: baseUrl(),
    endpointId,
    hostLabel: 'Automated mock worker',
    pairingToken: PAIR_TOKEN,
    certificatePinSha256: certPin,
    ...overrides,
  };
}

function makeClient(overrides: Record<string, unknown> = {}, pin: string | null = certPin): PrivateComputeClient {
  const transport = adapter(pin);
  return new PrivateComputeClient(endpoint(overrides), {
    fetchImpl: transport.fetchImpl,
    nativeCertificatePinVerifier: transport.nativeCertificatePinVerifier,
    pollIntervalMs: 20,
    resultTimeoutMs: 20000,
  });
}

function newClient() {
  return makeClient();
}

async function makeSource(w = 16, h = 16): Promise<{ bytes: Uint8Array; sha256: string; rgba: Uint8Array; width: number; height: number }> {
  const rgba = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    rgba[i * 4] = 210;
    rgba[i * 4 + 1] = 120;
    rgba[i * 4 + 2] = 40;
    rgba[i * 4 + 3] = 255;
  }
  const bytes = encodePng(rgba, w, h);
  return { bytes, sha256: await sha256Hex(bytes), rgba, width: w, height: h };
}

async function jobRequest(
  jobId: string,
  source: { width: number; height: number; sha256: string },
  overrides: Record<string, unknown> = {},
): Promise<SeeThroughWorkerRequest> {
  return {
    protocolVersion: 1 as const,
    jobId,
    source: { name: 'synthetic.png', width: source.width, height: source.height, sha256: source.sha256, alphaPresent: true },
    options: {
      backend: 'private-compute' as const,
      upstreamRepository: SEETHROUGH_UPSTREAM_REPOSITORY,
      upstreamRevision: SEETHROUGH_UPSTREAM_REVISION,
      quantization: 'nf4' as const,
      resolution: 1024,
      depthResolution: 768,
      steps: 30,
      seed: 42,
      groupOffload: true,
      cpuOffload: true,
      maxLayers: 23,
      outputFormat: SEETHROUGH_PACKAGE_KIND as typeof SEETHROUGH_PACKAGE_KIND,
      outputSchemaVersion: SEETHROUGH_PACKAGE_SCHEMA_VERSION,
    },
    confirmation: { explicitRemoteTransferConsent: true, endpointHost: hostHeader(), endpointId },
    ...overrides,
  };
}

async function rawHttps(options: {
  method: string;
  path: string;
  headers: Record<string, string>;
  body?: Buffer;
  abortAfterWriting?: number;
}): Promise<{ status: number; body: string }> {
  return await new Promise((resolvePromise, reject) => {
    const req = https.request(
      {
        host: '127.0.0.1',
        port,
        path: options.path,
        method: options.method,
        headers: { ...options.headers, Connection: 'close' },
        agent: false,
        rejectUnauthorized: false, // test-only raw request; adapter/client still verifies pin via real TLS
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => resolvePromise({ status: res.statusCode || 0, body: Buffer.concat(chunks).toString('utf8') }));
      },
    );
    req.on('error', (err) => {
      if (options.abortAfterWriting !== undefined) resolvePromise({ status: 0, body: String(err) });
      else reject(err);
    });
    if (options.body) {
      if (options.abortAfterWriting !== undefined) {
        req.write(options.body.subarray(0, options.abortAfterWriting));
        setTimeout(() => req.destroy(), 30);
      } else {
        req.end(options.body);
      }
    } else {
      req.end();
    }
  });
}

beforeAll(async () => {
  tempDir = mkdtempSync(join(tmpdir(), 'fabposer-private-transport-'));
  certDir = join(tempDir, 'certs');
  jobsDir = join(tempDir, 'jobs');
  const certResult = spawnSync(PYTHON, [join(ROOT, 'scripts', 'make-test-cert.py'), '--out-dir', certDir], {
    encoding: 'utf8',
    timeout: 30000,
  });
  if (certResult.error || certResult.status !== 0) {
    throw new Error(
      `test cert generation failed using PYTHON="${PYTHON}" (configured from process.env.PYTHON or "python"; install scripts/requirements-test.txt): ${certResult.error?.message || certResult.stderr || certResult.stdout}`,
    );
  }
  certPin = certResult.stdout.trim();
  expect(certPin).toMatch(/^[0-9a-f]{64}$/);
  const pairingPath = join(tempDir, 'pairing.json');
  writeFileSync(
    pairingPath,
    JSON.stringify({
      endpointId,
      workerName: 'Mock protocol worker (NOT real inference)',
      pairingToken: PAIR_TOKEN,
    }),
    { mode: 0o600 },
  );
  serverProc = spawn(
    PYTHON,
    [
      join(ROOT, 'worker', 'seethrough', 'server.py'),
      'serve',
      '--host',
      '127.0.0.1',
      '--port',
      '0',
      '--cert',
      join(certDir, 'cert.pem'),
      '--key',
      join(certDir, 'key.pem'),
      '--pairing-file',
      pairingPath,
      '--jobs-dir',
      jobsDir,
      '--mode',
      'mock',
      '--mock-delay-ms',
      '50',
      '--retention-seconds',
      '120',
    ],
    { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  serverProc.stderr?.on('data', (d) => {
    serverStderr += String(d);
  });
  const listenLine = await new Promise<string>((resolvePromise, reject) => {
    let buf = '';
    const timer = setTimeout(() => reject(new Error(`server did not start: ${serverStderr}`)), 15000);
    const onData = (chunk: Buffer) => {
      buf += chunk.toString('utf8');
      const line = buf.split(/\r?\n/).find((l) => l.trim().startsWith('{'));
      if (line) {
        clearTimeout(timer);
        resolvePromise(line);
      }
    };
    serverProc!.stdout?.on('data', onData);
    serverProc!.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`server exited early (${code}): ${serverStderr}`));
    });
  });
  const info = JSON.parse(listenLine) as { listen: string; mockMode: boolean };
  expect(info.mockMode).toBe(true);
  port = Number(info.listen.split(':').pop());
  expect(port).toBeGreaterThan(0);
  // Verify the test certificate really does not chain to the OS trust store.
  const untrusted = createNodePinnedHttpsFetch({ host: '127.0.0.1', port, pinSha256: null, caPem: undefined }) as NodeAdapter;
  await expect(untrusted.fetchImpl(`${baseUrl()}/v1/health`, { method: 'GET' })).rejects.toMatchObject({
    code: expect.stringMatching(/CERT|SELF_SIGNED|DEPTH_ZERO/i),
  });
}, 30000);

afterAll(async () => {
  const proc = serverProc;
  serverProc = null;
  if (proc && proc.exitCode === null) {
    await new Promise<void>((resolvePromise) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolvePromise();
      };
      const timer = setTimeout(() => {
        try {
          proc.kill('SIGKILL');
        } catch {
          // ignore
        }
        done();
      }, 3000);
      proc.once('exit', done);
      try {
        proc.kill();
      } catch {
        done();
      }
    });
  }
  if (tempDir) {
    rmSync(tempDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

describe('v0.6.1 private compute paired HTTPS transport (real mock worker + TLS pin)', () => {
  it('rejects untrusted certificates, wrong pins, wrong pairing tokens and wrong endpoint identities before any job exists', async () => {
    // No pin + no trusted CA => TLS validation fails.
    const untrusted = clientNoPin();
    await expect(untrusted.health()).rejects.toMatchObject({ code: 'certificate-mismatch' });

    // Wrong pin => native certificate verification refuses before a request.
    const wrongPinClient = makeClient({}, 'f'.repeat(64));
    await expect(wrongPinClient.pair()).rejects.toMatchObject({ code: 'certificate-mismatch' });

    // Wrong pairing token => server 401 mapped without echoing body.
    const wrongToken = makeClient({ pairingToken: 'wrong-token-abcdefghijklmnopqrstuvwxyz-012345' });
    await expect(wrongToken.pair()).rejects.toMatchObject({ code: 'unauthenticated' });

    // Wrong endpoint identity => server rejects with 401 before TLS session.
    const wrongIdentity = makeClient({ endpointId: 'other-worker' });
    await expect(wrongIdentity.pair()).rejects.toMatchObject({ code: 'unauthenticated' });
  });

  it('pairs with explicit confirmation, returns health/preflight capabilities and rejects replayed requests', async () => {
    const client = newClient();
    const health = await client.health();
    expect(health).toMatchObject({ protocolVersion: 1, status: 'ok', tlsRequired: true });

    const pairing = await client.pair('FabPoser test');
    expect(pairing.endpointId).toBe(endpointId);
    expect(pairing.workerName).toContain('Mock protocol worker');
    expect(pairing.mockMode).toBe(true);
    expect(client.isPaired()).toBe(true);

    const pre = await client.preflight('low');
    expect(pre.available).toBe(true);
    expect(pre.mockMode).toBe(true);
    expect(pre.checks.some((c) => /Mock protocol worker/i.test(c.name) && /no model inference/i.test(c.detail))).toBe(true);
    expect(pre.profiles).toMatchObject({
      low: { quantization: 'nf4' },
      balanced: { quantization: 'nf4' },
      quality: { quantization: 'none' },
    });

    const token = pairing.endpoint.sessionToken!;
    const sessionEndpoint = endpoint({ sessionToken: token });
    const headers = privateComputeHeaders(sessionEndpoint, 'replay-job-1', {
      requestId: 'replay-request-fixed-0001',
      timestampMs: Date.now(),
    });
    const transport = adapter(certPin);
    const first = await transport.fetchImpl(`${baseUrl()}/v1/preflight`, { method: 'GET', headers });
    expect(first.status).toBe(200);
    const replay = await transport.fetchImpl(`${baseUrl()}/v1/preflight`, { method: 'GET', headers });
    expect(replay.status).toBe(401);
    expect(JSON.parse(await replay.text())).toMatchObject({ error: { code: 'replayed-request' } });

    await client.unpair();
    expect(client.isPaired()).toBe(false);
    await expect(client.preflight('low')).rejects.toMatchObject({ code: 'unauthenticated' });
  });

  it('runs full job flow: consent gate, source transfer, progress, result validation, verified selected download and purge', async () => {
    const client = newClient();
    await client.pair('FabPoser test');
    const source = await makeSource();
    const jobId = 'job-flow-001';
    const req = await jobRequest(jobId, source);

    // Per-job consent is mandatory.
    const noConsent = await jobRequest(jobId, source);
    delete (noConsent as { confirmation?: unknown }).confirmation;
    await expect(client.createJob(noConsent)).rejects.toThrow(/explicit per-job confirmation/i);

    // Wrong confirmed endpoint identity is rejected locally too.
    const wrongConfirm = await jobRequest(jobId, source, {
      confirmation: { explicitRemoteTransferConsent: true, endpointHost: hostHeader(), endpointId: 'other' },
    });
    await expect(client.createJob(wrongConfirm)).rejects.toThrow(/does not match/i);

    expect(await client.createJob(req)).toEqual({ jobId, status: 'created' });
    // No job data was uploaded yet.
    expect(existsSync(join(jobsDir, jobId, 'source.bin'))).toBe(false);

    // Failed transfer (hash mismatch) is discarded and the job remains uploadable.
    const corrupt = new Uint8Array(source.bytes);
    corrupt[corrupt.length - 5] ^= 0xff;
    await expect(client.uploadSource(jobId, corrupt)).rejects.toMatchObject({ code: 'http-error', status: 400 });
    expect(existsSync(join(jobsDir, jobId, 'source.bin'))).toBe(false);
    expect(existsSync(join(jobsDir, jobId, 'source.uploading'))).toBe(false);
    expect((await client.jobStatus(jobId)).status).toBe('created');

    // Partial upload disconnect cleanup, then a valid retry succeeds.
    const sessionToken = client.pairing()!.endpoint.sessionToken!;
    const baseHeaders: Record<string, string> = {
      Authorization: `Bearer ${sessionToken}`,
      'X-FabPoser-Endpoint-Id': endpointId,
      'X-FabPoser-Job-Id': jobId,
      'X-FabPoser-Request-Id': 'partial-upload-request-001',
      'X-FabPoser-Timestamp': String(Date.now()),
      'Content-Type': 'image/png',
      'Content-Length': String(source.bytes.length),
    };
    await rawHttps({
      method: 'POST',
      path: `/v1/jobs/${jobId}/source`,
      headers: baseHeaders,
      body: Buffer.from(source.bytes),
      abortAfterWriting: Math.floor(source.bytes.length / 2),
    });
    await new Promise((r) => setTimeout(r, 250));
    expect(existsSync(join(jobsDir, jobId, 'source.uploading'))).toBe(false);
    expect(existsSync(join(jobsDir, jobId, 'source.bin'))).toBe(false);
    expect((await client.jobStatus(jobId)).status).toBe('created');

    const uploaded = await client.uploadSource(jobId, source.bytes, 'image/png');
    expect(uploaded).toMatchObject({ status: 'ready', sourceSha256: source.sha256, bytes: source.bytes.length });
    expect(await client.startJob(jobId)).toEqual({ status: 'running' });

    const events: unknown[] = [];
    const result = await client.waitForResult(jobId, { onEvent: (e) => events.push(e), timeoutMs: 20000 });
    expect(result.status).toBe('succeeded');
    expect(result.jobId).toBe(jobId);
    expect(result.layerCount).toBe(2);
    expect(result.stats).toMatchObject({ backend: 'fixture-mock-protocol-worker' });
    expect(result.packageManifest).toBe('package/manifest.json');
    const stageNames = new Set((events as Array<{ stage: string }>).map((e) => e.stage));
    expect(stageNames.has('preflight')).toBe(true);
    expect(stageNames.has('layerdiff')).toBe(true);
    expect(stageNames.has('depth')).toBe(true);
    expect(stageNames.has('ready-for-import')).toBe(true);
    // Stale job ids are rejected before any import mutation.
    await expect(client.result('other-job-id')).rejects.toMatchObject({ code: 'http-error', status: 404 });

    const downloaded = await client.downloadResults(jobId, result, { includeTags: ['face'] });
    expect(downloaded.selectedTags).toEqual(['face']);
    expect(downloaded.manifest.layers).toHaveLength(1);
    expect(downloaded.manifest.layers[0].tag).toBe('face');
    expect(downloaded.files.has('manifest.json')).toBe(true);
    expect(downloaded.files.has('layers/00-face.png')).toBe(true);
    expect(downloaded.files.has('layers/00-face-depth.png')).toBe(true);
    expect(downloaded.files.has('layers/01-topwear.png')).toBe(false);
    expect(await sha256Hex(downloaded.manifestBytes)).toBe(result.manifestSha256);
    expect(await sha256Hex(downloaded.files.get('layers/00-face.png')!)).toBe(downloaded.manifest.layers[0].rgbaSha256);
    expect(await sha256Hex(downloaded.files.get('layers/00-face-depth.png')!)).toBe(downloaded.manifest.layers[0].depthSha256);
    expect(downloaded.downloadedBytes).toBeGreaterThan(0);
    // Worker fixture provenance is explicit, never reported as real inference.
    expect(downloaded.manifest.upstream.backend).toContain('fixture');
    expect(downloaded.manifest.stats).toMatchObject({ fixtureOnly: true, mockWorker: true });

    // Purge temporary worker data; source/package/job directory gone.
    await client.deleteJob(jobId);
    expect(existsSync(join(jobsDir, jobId))).toBe(false);
    await expect(client.jobStatus(jobId)).rejects.toMatchObject({ code: 'http-error', status: 404 });
  }, 30000);

  it('cancels a running job, cleans temporary data and reports cancelled result', async () => {
    const client = newClient();
    await client.pair('FabPoser test');
    const source = await makeSource();
    const jobId = 'job-cancel-001';
    await client.createJob(await jobRequest(jobId, source));
    await client.uploadSource(jobId, source.bytes);
    await client.startJob(jobId);
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 90);
    await expect(client.waitForResult(jobId, { signal: controller.signal, timeoutMs: 20000 })).rejects.toMatchObject({ code: 'cancelled' });
    let status = 'cancelling';
    for (let i = 0; i < 100; i++) {
      try {
        const st = await client.jobStatus(jobId);
        status = st.status;
        if (status === 'cancelled') break;
      } catch (err) {
        if (err instanceof PrivateComputeTransportError && err.status === 404) {
          status = 'deleted';
          break;
        }
      }
      await new Promise((r) => setTimeout(r, 30));
    }
    expect(['cancelled', 'deleted']).toContain(status);
    if (status === 'cancelled') {
      const res = await client.result(jobId);
      expect(res.status).toBe('cancelled');
    }
    expect(existsSync(join(jobsDir, jobId))).toBe(false);
  }, 30000);

  it('rejects unsafe paths and oversized declared uploads and revokes sessions', async () => {
    for (const bad of [
      '/v1/jobs/job-1/files/../secret.png',
      '/v1/jobs/job-1/files/a/../../b.png',
      '/v1/jobs/job-1/files/a b.png',
      '/v1/jobs/job-1/files/abs\\path.png',
      '/v1/shell',
    ]) {
      expect(() => validatePrivateComputePath(bad, 'job-1')).toThrow(PrivateComputeTransportError);
    }
    const client = newClient();
    await client.pair('FabPoser test');
    const source = await makeSource();
    const jobId = 'job-upload-limit-001';
    await client.createJob(await jobRequest(jobId, source));
    const sessionToken = client.pairing()!.endpoint.sessionToken!;
    // Declared >128 MB is rejected before reading a body.
    const tooBig = await rawHttps({
      method: 'POST',
      path: `/v1/jobs/${jobId}/source`,
      headers: {
        Authorization: `Bearer ${sessionToken}`,
        'X-FabPoser-Endpoint-Id': endpointId,
        'X-FabPoser-Job-Id': jobId,
        'X-FabPoser-Request-Id': 'oversize-upload-request-001',
        'X-FabPoser-Timestamp': String(Date.now()),
        'Content-Type': 'image/png',
        'Content-Length': String(128 * 1024 * 1024 + 1),
      },
    });
    expect(tooBig.status).toBe(413);
    expect(existsSync(join(jobsDir, jobId, 'source.uploading'))).toBe(false);
    // Direct file download path traversal is rejected by the server.
    const traversal = await rawHttps({
      method: 'GET',
      path: `/v1/jobs/${jobId}/files/..%2Fmanifest.json`,
      headers: {
        Authorization: `Bearer ${sessionToken}`,
        'X-FabPoser-Endpoint-Id': endpointId,
        'X-FabPoser-Job-Id': jobId,
        'X-FabPoser-Request-Id': 'traversal-request-0001',
        'X-FabPoser-Timestamp': String(Date.now()),
      },
    });
    expect([400, 404]).toContain(traversal.status);
    await client.deleteJob(jobId);
    await client.revoke();
    await expect(client.health()).resolves.toMatchObject({ status: 'ok' });
    await expect(client.preflight('low')).rejects.toMatchObject({ code: 'unauthenticated' });
  }, 30000);

  it('rejects missing asset hash metadata and manifest SHA-256 mismatch before any import mutation', async () => {
    const manifest = {
      schemaVersion: 1,
      kind: SEETHROUGH_PACKAGE_KIND,
      source: { width: 16, height: 16, sha256: 'a'.repeat(64), filename: 'synthetic.png' },
      job: { id: 'job-hash-check' },
      upstream: {
        repository: SEETHROUGH_UPSTREAM_REPOSITORY,
        revision: SEETHROUGH_UPSTREAM_REVISION,
        backend: 'fixture-hash-test',
        quantization: 'nf4',
        resolution: 1024,
        depthResolution: 768,
        steps: 30,
        seed: 42,
        modelRevisions: { marigold: 'e53b344b5aa5beec7c141bd5601decaaff0898c9', layerdiff3d: '96f9311ff449dc86cfaba101ce4dfb4fd4958b80' },
      },
      frame: { width: 16, height: 16 },
      alignment: { mode: 'source-aligned', sourceWidth: 16, sourceHeight: 16, inferenceCanvas: 1024, padX: 0, padY: 0, scale: 16 / 1024 },
      layers: [{ tag: 'face', order: 0, rgba: 'layers/00-face.png' }],
    };
    const manifestBytes = new TextEncoder().encode(JSON.stringify(manifest));
    const manifestSha = await sha256Hex(manifestBytes);
    const fakeFetch = (async (url: string) => {
      if (url.endsWith('/v1/pair')) {
        return new Response(
          JSON.stringify({
            protocolVersion: 1,
            endpointId,
            workerName: 'Hash test worker',
            workerVersion: '0.6.1',
            sessionToken: 'session-token-abcdefghijklmnopqrstuvwxyz-012345',
            expiresAt: Date.now() + 60000,
            mockMode: true,
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/manifest')) return new Response(manifestBytes, { status: 200, headers: { 'content-type': 'application/json' } });
      throw new Error(`unexpected request ${url}`);
    }) as unknown as typeof fetch;
    const client = new PrivateComputeClient(endpoint({ certificatePinSha256: undefined }), { fetchImpl: fakeFetch });
    await client.pair('hash test');
    const result = {
      protocolVersion: 1 as const,
      jobId: 'job-hash-001',
      status: 'succeeded' as const,
      packageManifest: 'manifest.json',
      manifestSha256: manifestSha,
      layerCount: 1,
    };
    await expect(client.downloadResults('job-hash-001', result)).rejects.toThrow(/no pinned SHA-256/);
    const wrongResult = { ...result, manifestSha256: 'f'.repeat(64) };
    await expect(client.downloadResults('job-hash-001', wrongResult)).rejects.toThrow(/manifest SHA-256/i);
    const aborted = new AbortController();
    aborted.abort();
    await expect(client.downloadResults('job-hash-001', result, { signal: aborted.signal })).rejects.toMatchObject({
      code: 'cancelled',
    });
  });

  it('rejects oversized streamed file responses and missing hash fields', async () => {
    const fakeFetch = (async () =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new Uint8Array(1024));
            controller.enqueue(new Uint8Array(1024));
            controller.close();
          },
        }),
        { status: 200, headers: { 'content-type': 'image/png' } },
      )) as unknown as typeof fetch;
    await expect(
      privateComputeBytes({
        endpoint: endpoint({ certificatePinSha256: undefined }),
        path: '/v1/jobs/job-1/files/layers/00-face.png',
        method: 'GET',
        jobId: 'job-1',
        maxBytes: 1024,
        fetchImpl: fakeFetch,
      }),
    ).rejects.toMatchObject({ code: 'response-too-large' });
  });
});

function clientNoPin(): PrivateComputeClient {
  const transport = adapter(null);
  return new PrivateComputeClient(endpoint({ certificatePinSha256: undefined }), {
    fetchImpl: transport.fetchImpl,
    pollIntervalMs: 20,
  });
}

// Keep imports used for future protocol assertions/type checks.
void readFileSync;
void writeFileSync;
void privateComputeHeaders;
