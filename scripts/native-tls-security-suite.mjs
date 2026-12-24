// Native TLS security and altered-download negative suite through the actual
// built FabPoser.Desktop.exe/WebView2 native TLS bridge and actual paired
// worker protocol implementation (server.py mock mode only for negative
// protocol/download tests; this is NOT the real-inference acceptance test).
import { chromium } from 'playwright-core';
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import https from 'node:https';
import { createServer as createNetServer } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
function arg(name, fallback = '') {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : fallback;
}
const outDir = resolve(arg('out', join(root, 'tests', 'e2e-output', 'native-tls-security')));
const evidencePath = resolve(arg('evidence', join(root, 'docs', 'evidence', 'v081-native-tls-security-and-altered-download.json')));
const exe = join(root, 'desktop', 'FabPoser.Desktop', 'bin', 'Release', 'net10.0-windows', 'FabPoser.Desktop.exe');
const venvPython = join(process.env.TEMP || '', 'opencode', 'rocm-test-venv', 'Scripts', 'python.exe');
mkdirSync(outDir, { recursive: true });
mkdirSync(dirname(evidencePath), { recursive: true });
const certWork = join(outDir, `certs-${Date.now()}`);
const certResult = spawnSync(process.env.PYTHON || 'python', [join(root, 'scripts', 'make-tls-test-chain.py'), '--out-dir', certWork], {
  encoding: 'utf8',
});
if (certResult.status !== 0) throw new Error(certResult.stderr || certResult.stdout);
const certs = JSON.parse(certResult.stdout.trim());
const sha = (buf) => createHash('sha256').update(buf).digest('hex');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const checks = [];
const evidence = { startedAt: new Date().toISOString(), kind: 'v081-native-tls-security-and-altered-download', checks };
const check = (name, pass, detail = '') => {
  checks.push({ name, pass: Boolean(pass), detail: String(detail).slice(0, 600) });
  console.log(`${pass ? 'ok  ' : 'FAIL'} ${name}${detail ? ' - ' + detail : ''}`);
  if (!pass) throw new Error(`CHECK FAILED: ${name} ${detail}`);
};
async function freePort() {
  return await new Promise((resolvePort) => {
    const s = createNetServer();
    s.listen(0, '127.0.0.1', () => {
      const p = s.address().port;
      s.close(() => resolvePort(p));
    });
  });
}
function startHttps(cert, key, handler) {
  const server = https.createServer({ cert: readFileSync(cert), key: readFileSync(key) }, handler);
  return new Promise((res) => server.listen(0, '127.0.0.1', () => res(server)));
}
const servers = [];
let serverPy;
let desktop;
let browser;
const sanitize = (t) =>
  String(t || '')
    .split(root)
    .join('<repo>')
    .split(process.env.TEMP || '')
    .join('%TEMP%');

try {
  const healthHandler = (req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end('{"protocolVersion":1,"status":"ok","service":"security-test","workerVersion":"0.6.1","tlsRequired":true}');
  };
  const validServer = await startHttps(join(certs.dir, 'leaf.pem'), join(certs.dir, 'leaf.key'), healthHandler);
  const wrongHostServer = await startHttps(certs.wrongHost.cert, certs.wrongHost.key, healthHandler);
  const expiredServer = await startHttps(certs.expired.cert, certs.expired.key, healthHandler);
  const untrustedServer = await startHttps(certs.untrusted.cert, certs.untrusted.key, healthHandler);
  const interruptedServer = await startHttps(join(certs.dir, 'leaf.pem'), join(certs.dir, 'leaf.key'), (req) => {
    req.socket.destroy();
  });
  servers.push(validServer, wrongHostServer, expiredServer, untrustedServer, interruptedServer);
  const urlOf = (s) => `https://127.0.0.1:${s.address().port}`;

  // Actual paired worker server.py in MOCK mode: negative stale-job, revoked
  // pairing and altered-download checks only (never used for real inference).
  const mockPort = await freePort();
  const pairingToken = randomBytes(24).toString('base64url');
  const endpointId = 'security-mock-worker';
  const pairingPath = join(outDir, 'pairing.json');
  writeFileSync(pairingPath, JSON.stringify({ endpointId, workerName: 'Security Mock Protocol Worker', pairingToken }, null, 2));
  const jobsDir = join(outDir, `jobs-${Date.now()}`);
  mkdirSync(jobsDir, { recursive: true });
  const requestLog = join(outDir, 'mock-request.log');
  rmSync(requestLog, { force: true });
  const serverLog = join(outDir, 'mock-server.log');
  serverPy = spawn(
    venvPython,
    [
      join(root, 'worker', 'seethrough', 'server.py'),
      'serve',
      '--host',
      '127.0.0.1',
      '--port',
      String(mockPort),
      '--cert',
      join(certs.dir, 'leaf.pem'),
      '--key',
      join(certs.dir, 'leaf.key'),
      '--pairing-file',
      pairingPath,
      '--jobs-dir',
      jobsDir,
      '--mode',
      'mock',
      '--profile',
      'balanced',
      '--mock-delay-ms',
      '40',
      '--download-delay-ms',
      '0',
      '--tamper-download-file',
      'layers/00-face.png',
      '--request-log',
      requestLog,
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );
  let mockOutput = '';
  serverPy.stdout.on('data', (d) => (mockOutput += d.toString()));
  serverPy.stderr.on('data', (d) => (mockOutput += d.toString()));
  for (let i = 0; i < 100 && !mockOutput.includes('"listen"'); i++) await wait(100);
  check(
    'controlled mock protocol worker HTTPS server listening',
    mockOutput.includes('"listen"'),
    sanitize(mockOutput.split('\n')[0] || ''),
  );

  const port = await freePort();
  const logPath = join(outDir, 'desktop-security.log');
  desktop = spawn(
    exe,
    [`--web-root=${join(root, 'dist')}`, `--log=${logPath}`, `--remote-debugging-port=${port}`, `--tls-test-root=${certs.caPem}`],
    {
      stdio: 'ignore',
    },
  );
  let ready = false;
  for (let i = 0; i < 240; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/json/version`);
      if (r.ok) {
        ready = true;
        break;
      }
    } catch {}
    await wait(500);
  }
  check('desktop WebView2 diagnostic port opens', ready);
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`, { timeout: 120000 });
  const ctx = browser.contexts()[0];
  let page = null;
  for (let i = 0; i < 240 && !page; i++) {
    page = ctx.pages().find((p) => p.url().includes('fabposer.local'));
    if (!page) await wait(500);
  }
  if (!page) throw new Error('FabPoser desktop page not found');
  page.setDefaultTimeout(120000);
  await page.waitForSelector('[data-testid=empty-dropzone]', { timeout: 120000 });

  // Dismiss the optional v0.9 first-run setup dialog for pre-existing regression suites.
  await page
    .waitForFunction(
      () =>
        window.localStorage.getItem('fabposer-first-run-v090') !== null ||
        Boolean(document.querySelector('[data-testid="first-run-continue"]')),
      null,
      { timeout: 15000 },
    )
    .catch(() => undefined);
  const firstRunButton = page.locator('[data-testid=first-run-continue]');
  if (await firstRunButton.count()) {
    await firstRunButton.click();
    await page.waitForSelector('[data-testid=first-run-dialog]', { state: 'detached', timeout: 15000 }).catch(() => undefined);
  }

  // Install a page-side bridge helper that uses only production chrome.webview messages.
  await page.evaluate(() => {
    window.__nb = (opts) =>
      new Promise((resolve) => {
        const host = window.chrome.webview;
        const id = 'sec-' + Math.random().toString(36).slice(2) + Date.now().toString(36);
        const chunks = [];
        const onMessage = (event) => {
          const data = event.data;
          if (!data || data.id !== id) return;
          if (data.event === 'chunk') {
            const bin = atob(data.base64);
            const bytes = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
            chunks.push(bytes);
            return;
          }
          const finish = (result) => {
            host.removeEventListener('message', onMessage);
            resolve(result);
          };
          if (data.event === 'complete') {
            const total = chunks.reduce((s, c) => s + c.length, 0);
            const merged = new Uint8Array(total);
            let o = 0;
            for (const c of chunks) {
              merged.set(c, o);
              o += c.length;
            }
            finish({ kind: 'complete', status: data.status, headers: data.headers || {}, text: new TextDecoder().decode(merged) });
            return;
          }
          if (data.event === 'error') finish({ kind: 'error', code: data.code, error: data.error, status: data.status });
        };
        host.addEventListener('message', onMessage);
        host.postMessage({
          id,
          command: 'nativeTlsRequest',
          method: opts.method || 'GET',
          url: opts.url,
          headers: opts.headers || {},
          ...(opts.pinSha256 ? { pinSha256: opts.pinSha256 } : {}),
          timeoutMs: opts.timeoutMs || 15000,
          maxResponseBytes: opts.maxResponseBytes || 2097152,
        });
        const body = opts.bodyBase64 || '';
        if (body) {
          for (let i = 0; i < body.length; i += 180000) {
            host.postMessage({ id, command: 'nativeTlsBodyChunk', chunkBase64: body.slice(i, i + 180000) });
          }
        }
        host.postMessage({ id, command: 'nativeTlsBodyEnd' });
      });
  });
  const bridge = (opts) => page.evaluate((o) => window.__nb(o), opts);
  const authHeaders = (token, jobId, requestId) => ({
    Authorization: `Bearer ${token}`,
    'X-FabPoser-Endpoint-Id': endpointId,
    'X-FabPoser-Job-Id': jobId || 'security-job-0001',
    'X-FabPoser-Request-Id': requestId || `req-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    'X-FabPoser-Timestamp': String(Date.now()),
    Accept: 'application/json',
    'Content-Type': 'application/json',
  });

  // Certificate validation negatives through actual C# native TLS transport.
  const wrongPin = await bridge({ url: `${urlOf(validServer)}/v1/health`, pinSha256: 'f'.repeat(64) });
  check(
    'native TLS rejects wrong leaf pin',
    wrongPin.kind === 'error' && wrongPin.code === 'certificate-mismatch' && String(wrongPin.error).includes('pin-mismatch'),
    JSON.stringify(wrongPin).slice(0, 220),
  );
  const wrongHost = await bridge({ url: `${urlOf(wrongHostServer)}/v1/health`, pinSha256: certs.wrongHost.pin });
  check(
    'native TLS rejects wrong hostname certificate',
    wrongHost.kind === 'error' && wrongHost.code === 'certificate-mismatch' && String(wrongHost.error).includes('hostname-mismatch'),
    JSON.stringify(wrongHost).slice(0, 220),
  );
  const expired = await bridge({ url: `${urlOf(expiredServer)}/v1/health`, pinSha256: certs.expired.pin });
  check(
    'native TLS rejects expired certificate',
    expired.kind === 'error' && expired.code === 'certificate-mismatch' && /expired|not-yet-valid/i.test(String(expired.error)),
    JSON.stringify(expired).slice(0, 220),
  );
  const untrusted = await bridge({ url: `${urlOf(untrustedServer)}/v1/health`, pinSha256: certs.untrusted.pin });
  check(
    'native TLS rejects untrusted issuer',
    untrusted.kind === 'error' && untrusted.code === 'certificate-mismatch' && String(untrusted.error).includes('untrusted-issuer'),
    JSON.stringify(untrusted).slice(0, 220),
  );
  const interrupted = await bridge({ url: `${urlOf(interruptedServer)}/v1/health`, pinSha256: certs.pin, timeoutMs: 5000 });
  check(
    'native TLS maps interrupted connection to clean error',
    interrupted.kind === 'error' && ['network-error', 'timeout', 'invalid-request'].includes(interrupted.code),
    JSON.stringify(interrupted).slice(0, 220),
  );
  const recovered = await bridge({ url: `${urlOf(validServer)}/v1/health`, pinSha256: certs.pin });
  check(
    'native TLS transport remains usable after interrupted connection',
    recovered.kind === 'complete' && recovered.status === 200 && recovered.text.includes('"ok"'),
    JSON.stringify(recovered).slice(0, 160),
  );

  // Pair through the actual native transport to the actual server.py mock protocol worker.
  const mockUrl = `https://127.0.0.1:${mockPort}`;
  const pair = await bridge({
    method: 'POST',
    url: `${mockUrl}/v1/pair`,
    headers: authHeaders(pairingToken, 'pair-job-0001', 'req-pair-0001'),
    bodyBase64: Buffer.from(JSON.stringify({ protocolVersion: 1, clientName: 'FabPoser security suite' })).toString('base64'),
    pinSha256: certs.pin,
  });
  let sessionToken = '';
  try {
    sessionToken = JSON.parse(pair.text || '{}').sessionToken || '';
  } catch {}
  check(
    'native TLS pairing exchanges token for short-lived session',
    pair.kind === 'complete' && pair.status === 200 && /^[A-Za-z0-9._~+/=-]{24,256}$/.test(sessionToken),
    `status=${pair.status}`,
  );

  const jobId = 'security-job-0001';
  const requestBody = {
    protocolVersion: 1,
    jobId,
    source: { name: 'security-test.png', width: 64, height: 64, sha256: 'a'.repeat(64) },
    options: {
      backend: 'private-compute',
      upstreamRepository: 'https://github.com/shitagaki-lab/see-through',
      upstreamRevision: 'fc4440db7c076518e313f378e28b1504e9886a95',
      quantization: 'nf4',
      resolution: 512,
      depthResolution: 512,
      steps: 1,
      seed: 42,
      groupOffload: true,
      cpuOffload: true,
      maxLayers: 23,
      outputFormat: 'fabposer-seethrough-package',
      outputSchemaVersion: 1,
    },
    confirmation: { explicitRemoteTransferConsent: true, endpointHost: `127.0.0.1:${mockPort}`, endpointId },
  };
  const createJob = await bridge({
    method: 'POST',
    url: `${mockUrl}/v1/jobs`,
    headers: authHeaders(sessionToken, jobId, 'req-create-job-1'),
    bodyBase64: Buffer.from(JSON.stringify(requestBody)).toString('base64'),
    pinSha256: certs.pin,
  });
  check(
    'authenticated job creation works through native TLS',
    createJob.kind === 'complete' && createJob.status === 200 && createJob.text.includes('"created"'),
    `status=${createJob.status}`,
  );
  const del = await bridge({
    method: 'DELETE',
    url: `${mockUrl}/v1/jobs/${jobId}`,
    headers: authHeaders(sessionToken, jobId, 'req-delete-job-1'),
    pinSha256: certs.pin,
  });
  check(
    'job purge DELETE accepted through native TLS',
    del.kind === 'complete' && del.status === 200 && /"deleted"\s*:\s*true/.test(del.text),
    `status=${del.status} body=${sanitize(del.text).slice(0, 120)}`,
  );
  const stale = await bridge({
    method: 'GET',
    url: `${mockUrl}/v1/jobs/${jobId}`,
    headers: authHeaders(sessionToken, jobId, 'req-stale-job-1'),
    pinSha256: certs.pin,
  });
  check(
    'stale job identifier rejected after purge',
    stale.kind === 'complete' && stale.status === 404 && stale.text.includes('job-not-found'),
    `status=${stale.status} body=${sanitize(stale.text).slice(0, 120)}`,
  );
  const revoke = await bridge({
    method: 'DELETE',
    url: `${mockUrl}/v1/pair`,
    headers: authHeaders(sessionToken, 'pair-job-0002', 'req-revoke-pair-1'),
    pinSha256: certs.pin,
  });
  const afterRevoke = await bridge({
    method: 'GET',
    url: `${mockUrl}/v1/preflight`,
    headers: authHeaders(sessionToken, 'preflight-job-1', 'req-after-revoke-1'),
    pinSha256: certs.pin,
  });
  check(
    'revoked pairing token/session is rejected by worker',
    revoke.kind === 'complete' &&
      revoke.status === 200 &&
      afterRevoke.kind === 'complete' &&
      afterRevoke.status === 401 &&
      afterRevoke.text.includes('unauthenticated'),
    `revoke=${revoke.status} preflight=${afterRevoke.status}`,
  );

  // Altered download through the actual desktop UI against the mock protocol
  // worker configured to corrupt layers/00-face.png while the manifest keeps the
  // original SHA-256. Must fail verification and clean up the job.
  const sourceArt = join(process.env.TEMP || '', 'opencode', 'benchmark-corpus-v080', 'thumb_Cute girl.png');
  if (!existsSync(sourceArt)) throw new Error('local cute girl CC0 source missing');
  const servedSource = '__security_source.png';
  copyFileSync(sourceArt, join(root, 'dist', servedSource));
  await page.evaluate(
    async ({ url, name }) => {
      const resp = await fetch(url, { cache: 'no-store' });
      const blob = await resp.blob();
      const file = new File([blob], name, { type: 'image/png' });
      const dt = new DataTransfer();
      dt.items.add(file);
      const input = document.querySelector('[data-testid=image-file-input]');
      input.files = dt.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    },
    { url: `https://fabposer.local/${servedSource}`, name: 'thumb_Cute girl.png' },
  );
  await page.waitForFunction(() => (document.querySelector('[data-testid="source-name"]')?.textContent || '').includes('Cute girl'), null, {
    timeout: 60000,
  });
  await page.click('[data-testid=mode-reconstruct]');
  await page.waitForSelector('[data-testid=reconstruction-panel]');
  await page.click('[data-testid=reconstruct-backend-private]');
  await page.fill('[data-testid=reconstruct-endpoint-url]', mockUrl);
  await page.fill('[data-testid=reconstruct-endpoint-id]', endpointId);
  await page.fill('[data-testid=reconstruct-host-label]', 'Mock Security Worker');
  await page.fill('[data-testid=reconstruct-pairing-token]', pairingToken);
  await page.fill('[data-testid=reconstruct-cert-pin]', certs.pin);
  await page.selectOption('[data-testid=reconstruct-profile]', 'low');
  await page.check('[data-testid=reconstruct-pair-consent]');
  await page.click('[data-testid=reconstruct-connect-btn]');
  await page.waitForSelector('[data-testid=reconstruct-connection-state]', { timeout: 90000 });
  await page.waitForSelector('[data-testid=reconstruct-preflight-report]', { timeout: 60000 });
  await page.check('[data-testid=reconstruct-terms-ack]');
  await page.check('[data-testid=reconstruct-remote-consent]');
  await page.click('[data-testid=reconstruct-remote-start]');
  await page.waitForFunction(
    () =>
      Boolean(document.querySelector('[data-testid="reconstruct-job-error"]')) ||
      Boolean(document.querySelector('[data-testid="reconstruct-review"]')),
    null,
    { timeout: 180000 },
  );
  const altered = await page.evaluate(() => ({
    error: (document.querySelector('[data-testid="reconstruct-job-error"]')?.textContent || '').replace(/\s+/g, ' '),
    review: Boolean(document.querySelector('[data-testid="reconstruct-review"]')),
    status: (document.querySelector('[data-testid="reconstruct-job-status"]')?.textContent || '').replace(/\s+/g, ' ').slice(0, 400),
    toast: (document.querySelector('[data-testid="toast"]')?.textContent || '').replace(/\s+/g, ' '),
  }));
  await wait(1000);
  const remainingJobDirs = readdirSync(jobsDir).filter((n) => !n.startsWith('.'));
  check(
    'altered download file is rejected by manifest SHA-256 verification in desktop UI',
    altered.review === false && /hash.*does not match.*manifest/i.test(altered.error + ' ' + altered.toast),
    `${altered.error.slice(0, 180)} | toast=${altered.toast.slice(0, 120)}`,
  );
  check('failed altered download cleaned up remote job directory', remainingJobDirs.length === 0, JSON.stringify(remainingJobDirs));
  evidence.alteredDownloadUi = { ...altered, error: sanitize(altered.error), toast: sanitize(altered.toast) };
  evidence.requestLog = sanitize(existsSync(requestLog) ? readFileSync(requestLog, 'utf8') : '');
  evidence.finishedAt = new Date().toISOString();
  evidence.summary = { total: checks.length, passed: checks.filter((c) => c.pass).length };
  writeFileSync(evidencePath, JSON.stringify(evidence, null, 2) + '\n');
  console.log(`native TLS security suite passed ${evidence.summary.passed}/${evidence.summary.total}; evidence ${evidencePath}`);
} catch (err) {
  evidence.finishedAt = new Date().toISOString();
  evidence.error = sanitize(String(err?.stack || err)).slice(0, 3000);
  evidence.summary = { total: checks.length, passed: checks.filter((c) => c.pass).length };
  writeFileSync(evidencePath, JSON.stringify(evidence, null, 2) + '\n');
  console.error(`NATIVE TLS SECURITY SUITE FAILED: ${err?.message || err}`);
  process.exitCode = 1;
} finally {
  try {
    browser?.disconnect?.();
  } catch {}
  try {
    spawnSync('taskkill', ['/PID', String(desktop?.pid || 0), '/T', '/F'], { encoding: 'utf8', timeout: 15000 });
  } catch {}
  try {
    serverPy?.kill();
  } catch {}
  for (const s of servers)
    try {
      s.close();
    } catch {}
  try {
    rmSync(join(root, 'dist', '__security_source.png'), { force: true });
  } catch {}
  setTimeout(() => process.exit(process.exitCode ?? 0), 300);
}
