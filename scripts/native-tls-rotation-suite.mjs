// v0.9.0 native-TLS certificate-rotation integration suite.
// Uses the built desktop WebView2 C# native TLS bridge and actual worker
// server.py (mock protocol mode only; no inference) with controlled test certs.
import { chromium } from 'playwright-core';
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import https from 'node:https';
import { createServer as createNetServer } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const arg = (name, fallback = '') => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : fallback;
};
const outDir = resolve(arg('out', join(root, 'tests', 'e2e-output', 'native-tls-rotation')));
const evidencePath = resolve(arg('evidence', join(root, 'docs', 'evidence', 'v090-native-tls-rotation.json')));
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
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const checks = [];
const evidence = {
  startedAt: new Date().toISOString(),
  kind: 'fabposer-v090-native-tls-certificate-rotation',
  scopeNote:
    'Actual built desktop/WebView2 + C# NativeTlsTransport + actual worker server.py in mock protocol mode with controlled single-host certificates. Not production remote-host, public-CA or second-machine validation.',
  checks,
};
const check = (name, pass, detail = '') => {
  checks.push({
    name,
    pass: Boolean(pass),
    detail: sanitize(String(detail))
      .replace(/"sessionToken"\s*:\s*"[^"]+"/g, '"sessionToken":"<redacted>"')
      .slice(0, 500),
  });
  console.log(`${pass ? 'ok  ' : 'FAIL'} ${name}${detail ? ' - ' + String(detail).slice(0, 220) : ''}`);
  if (!pass) throw new Error(`CHECK FAILED: ${name} ${detail}`);
};
const sanitize = (text) =>
  String(text || '')
    .split(root)
    .join('<repo>')
    .split(process.env.TEMP || '')
    .join('%TEMP%');
async function freePort() {
  return await new Promise((resolvePort, reject) => {
    const s = createNetServer();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const p = s.address().port;
      s.close(() => resolvePort(p));
    });
  });
}
async function startWorker(label, { cert, key, nextCert, sessionTtl } = {}) {
  const port = await freePort();
  const pairingPath = join(outDir, 'pairing.json');
  const token = randomBytes(24).toString('base64url');
  writeFileSync(
    pairingPath,
    JSON.stringify({ endpointId: 'rotation-worker', workerName: 'Rotation Test Worker', pairingToken: token }, null, 2),
  );
  const jobsDir = join(outDir, `jobs-${label}-${Date.now()}`);
  mkdirSync(jobsDir, { recursive: true });
  const cli = [
    join(root, 'worker', 'seethrough', 'server.py'),
    'serve',
    '--host',
    '127.0.0.1',
    '--port',
    String(port),
    '--cert',
    cert ?? join(certs.dir, 'leaf.pem'),
    '--key',
    key ?? join(certs.dir, 'leaf.key'),
    '--pairing-file',
    pairingPath,
    '--jobs-dir',
    jobsDir,
    '--mode',
    'mock',
    '--mock-delay-ms',
    '1',
    ...(nextCert ? ['--next-cert', nextCert] : []),
    ...(sessionTtl ? ['--session-ttl-seconds', String(sessionTtl)] : []),
  ];
  const proc = spawn(venvPython, cli, { stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  proc.stdout.on('data', (d) => (output += d.toString()));
  proc.stderr.on('data', (d) => (output += d.toString()));
  for (let i = 0; i < 150 && !output.includes('"listen"'); i++) await wait(100);
  if (!output.includes('"listen"')) throw new Error(`${label} server did not start: ${output.slice(-400)}`);
  return { proc, port, url: `https://127.0.0.1:${port}`, token, label };
}
function stopWorker(server) {
  try {
    server?.proc?.kill();
  } catch {}
}
function startHttps(cert, key) {
  const server = https.createServer({ cert: readFileSync(cert), key: readFileSync(key) }, (_req, res) => {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end('{"protocolVersion":1,"error":{"code":"not-found","message":"not found"}}');
  });
  return new Promise((res) => server.listen(0, '127.0.0.1', () => res(server)));
}

const activeServers = [];
const rawServers = [];
let desktop;
let browser;
let requestCounter = 0;
const endpointId = 'rotation-worker';

try {
  const serverA = await startWorker('cert-a', {
    nextCert: certs.replacement.cert,
    sessionTtl: 120,
  });
  activeServers.push(serverA);
  const serverB = await startWorker('cert-b', {
    cert: certs.replacement.cert,
    key: certs.replacement.key,
    sessionTtl: 120,
  });
  activeServers.push(serverB);
  const serverShort = await startWorker('short-ttl', { sessionTtl: 1 });
  activeServers.push(serverShort);

  const wrongHostHttps = await startHttps(certs.wrongHost.cert, certs.wrongHost.key);
  const expiredHttps = await startHttps(certs.expired.cert, certs.expired.key);
  const untrustedHttps = await startHttps(certs.untrusted.cert, certs.untrusted.key);
  rawServers.push(wrongHostHttps, expiredHttps, untrustedHttps);

  const port = await freePort();
  const logPath = join(outDir, 'desktop-rotation.log');
  desktop = spawn(
    exe,
    [
      `--web-root=${join(root, 'dist')}`,
      `--log=${logPath}`,
      `--remote-debugging-port=${port}`,
      `--tls-test-root=${certs.caPem}`,
      `--data-root=${join(outDir, 'data')}`,
    ],
    { stdio: 'ignore' },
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
    await wait(400);
  }
  check('desktop WebView2 diagnostic port opens', ready);
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`, { timeout: 120000 });
  const ctx = browser.contexts()[0];
  let page = null;
  for (let i = 0; i < 240 && !page; i++) {
    page = ctx.pages().find((p) => p.url().includes('fabposer.local'));
    if (!page) await wait(400);
  }
  if (!page) throw new Error('FabPoser desktop page not found');
  page.setDefaultTimeout(60000);
  await page.waitForSelector('[data-testid=empty-dropzone]', { timeout: 60000 });
  await page.evaluate(() => {
    try {
      window.localStorage.setItem('fabposer-first-run-v090', '1');
      document.querySelector('[data-testid=first-run-dialog]')?.remove();
    } catch {}
  });

  const nativeCall = (payload) =>
    page.evaluate(
      (p) =>
        new Promise((resolve) => {
          const host = window.chrome.webview;
          const id = 'rot-' + Math.random().toString(36).slice(2);
          const chunks = [];
          const finish = (r) => {
            host.removeEventListener('message', onMessage);
            resolve(r);
          };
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
            if (data.event === 'complete') {
              const total = chunks.reduce((s, c) => s + c.length, 0);
              const merged = new Uint8Array(total);
              let off = 0;
              for (const c of chunks) {
                merged.set(c, off);
                off += c.length;
              }
              finish({ kind: 'complete', status: data.status, body: new TextDecoder().decode(merged) });
              return;
            }
            if (data.event === 'error') finish({ kind: 'error', code: data.code, error: data.error });
          };
          host.addEventListener('message', onMessage);
          const bodyBytes = p.body ? new TextEncoder().encode(p.body) : new Uint8Array(0);
          host.postMessage({
            id,
            command: 'nativeTlsRequest',
            method: p.method,
            url: p.url,
            headers: p.headers || {},
            ...(p.pin ? { pinSha256: p.pin } : {}),
            timeoutMs: 15000,
            maxResponseBytes: 65536,
            bodySize: bodyBytes.length,
          });
          if (bodyBytes.length > 0) {
            let binary = '';
            for (const b of bodyBytes) binary += String.fromCharCode(b);
            host.postMessage({ id, command: 'nativeTlsBodyChunk', chunkBase64: btoa(binary) });
          }
          host.postMessage({ id, command: 'nativeTlsBodyEnd' });
        }),
      payload,
    );

  const call = async ({ baseUrl, pin, method = 'GET', path, session, extraHeaders = {}, body, requestId }) => {
    const headers = {
      'X-FabPoser-Request-Id': requestId || `rotation-req-${Date.now()}-${++requestCounter}`,
      'X-FabPoser-Timestamp': String(Date.now()),
      'X-FabPoser-Endpoint-Id': endpointId,
      ...(session ? { Authorization: `Bearer ${session}` } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...extraHeaders,
    };
    return await nativeCall({ url: `${baseUrl}${path}`, pin, method, headers, body });
  };
  const jsonBody = (r) => {
    try {
      return JSON.parse(r.body || '{}');
    } catch {
      return {};
    }
  };
  const pairWith = async (server, pin) => {
    const r = await call({
      baseUrl: server.url,
      pin,
      method: 'POST',
      path: '/v1/pair',
      body: JSON.stringify({ protocolVersion: 1, clientName: 'Rotation Suite' }),
      extraHeaders: { Authorization: `Bearer ${server.token}` },
    });
    return { response: r, json: jsonBody(r) };
  };
  const pairedA = await pairWith(serverA, certs.pin);
  check(
    'valid initial certificate pairs over native TLS and yields a short-lived session',
    pairedA.response.kind === 'complete' && pairedA.response.status === 200 && typeof pairedA.json.sessionToken === 'string',
    JSON.stringify(pairedA.json).slice(0, 180),
  );
  const sessionA = pairedA.json.sessionToken;

  const unauthRotation = await call({ baseUrl: serverA.url, pin: certs.pin, path: '/v1/trust/rotation' });
  check(
    'unauthenticated certificate-rotation request is rejected',
    unauthRotation.kind === 'complete' && unauthRotation.status === 401 && jsonBody(unauthRotation).error?.code === 'unauthenticated',
    unauthRotation.body?.slice(0, 180),
  );

  const rotationReqId = `rotation-req-fixed-${Date.now()}`;
  const rotation = await call({
    baseUrl: serverA.url,
    pin: certs.pin,
    path: '/v1/trust/rotation',
    session: sessionA,
    requestId: rotationReqId,
  });
  const rotationJson = jsonBody(rotation);
  check(
    'authenticated session retrieves the operator-configured next certificate pin',
    rotation.kind === 'complete' &&
      rotation.status === 200 &&
      rotationJson.protocolVersion === 1 &&
      rotationJson.currentPinSha256 === certs.pin &&
      rotationJson.nextPinSha256 === certs.replacement.pin,
    JSON.stringify(rotationJson).slice(0, 220),
  );
  const replay = await call({
    baseUrl: serverA.url,
    pin: certs.pin,
    path: '/v1/trust/rotation',
    session: sessionA,
    requestId: rotationReqId,
  });
  check(
    'replayed rotation request is rejected',
    replay.kind === 'complete' && replay.status === 401 && /replay/i.test(jsonBody(replay).error?.code || ''),
    replay.body?.slice(0, 160),
  );

  const wrongPin = await call({ baseUrl: serverA.url, pin: 'f'.repeat(64), path: '/v1/trust/rotation', session: sessionA });
  check(
    'rotation request with changed client pin is rejected as certificate-mismatch',
    wrongPin.kind === 'error' && wrongPin.code === 'certificate-mismatch' && /pin-mismatch/i.test(wrongPin.error || ''),
    JSON.stringify(wrongPin).slice(0, 180),
  );

  // Interrupted rotation: old pin remains valid and the server continues to advertise the same next pin.
  const rotationAgain = await call({ baseUrl: serverA.url, pin: certs.pin, path: '/v1/trust/rotation', session: sessionA });
  check(
    'interrupted rotation leaves current pin/session valid and next pin unchanged',
    rotationAgain.kind === 'complete' && rotationAgain.status === 200 && jsonBody(rotationAgain).nextPinSha256 === certs.replacement.pin,
    JSON.stringify(jsonBody(rotationAgain)).slice(0, 180),
  );

  const wrongHost = await call({
    baseUrl: `https://127.0.0.1:${wrongHostHttps.address().port}`,
    pin: certs.wrongHost.pin,
    path: '/v1/trust/rotation',
  });
  check(
    'wrong-hostname certificate is rejected with actionable hostname mismatch',
    wrongHost.kind === 'error' && wrongHost.code === 'certificate-mismatch' && /hostname-mismatch/i.test(wrongHost.error || ''),
    JSON.stringify(wrongHost).slice(0, 160),
  );
  const expired = await call({
    baseUrl: `https://127.0.0.1:${expiredHttps.address().port}`,
    pin: certs.expired.pin,
    path: '/v1/trust/rotation',
  });
  check(
    'expired certificate is rejected with actionable expiry error',
    expired.kind === 'error' && expired.code === 'certificate-mismatch' && /expired|not-yet-valid/i.test(expired.error || ''),
    JSON.stringify(expired).slice(0, 160),
  );
  const untrusted = await call({
    baseUrl: `https://127.0.0.1:${untrustedHttps.address().port}`,
    pin: certs.untrusted.pin,
    path: '/v1/trust/rotation',
  });
  check(
    'untrusted issuer certificate is rejected',
    untrusted.kind === 'error' && untrusted.code === 'certificate-mismatch' && /untrusted|validation/i.test(untrusted.error || ''),
    JSON.stringify(untrusted).slice(0, 160),
  );

  // Server B presents the replacement certificate (same endpoint id/pairing token).
  const oldPinOnB = await call({ baseUrl: serverB.url, pin: certs.pin, path: '/v1/trust/rotation' });
  check(
    'changed server certificate is rejected while trusting only the old pin',
    oldPinOnB.kind === 'error' && oldPinOnB.code === 'certificate-mismatch' && /pin-mismatch/i.test(oldPinOnB.error || ''),
    JSON.stringify(oldPinOnB).slice(0, 160),
  );
  const pairedB = await pairWith(serverB, certs.replacement.pin);
  check(
    'valid replacement certificate works once its pin is trusted',
    pairedB.response.kind === 'complete' && pairedB.response.status === 200 && typeof pairedB.json.sessionToken === 'string',
    JSON.stringify(pairedB.json).slice(0, 180),
  );
  const oldPairOnB = await pairWith(serverB, certs.pin);
  check(
    'old pin is rejected after server certificate replacement',
    oldPairOnB.response.kind === 'error' && oldPairOnB.response.code === 'certificate-mismatch',
    JSON.stringify(oldPairOnB.response).slice(0, 160),
  );

  const sessionB = pairedB.json.sessionToken;
  const revoke = await call({
    baseUrl: serverB.url,
    pin: certs.replacement.pin,
    path: '/v1/pair',
    method: 'DELETE',
    session: sessionB,
  });
  const revokedUse = await call({ baseUrl: serverB.url, pin: certs.replacement.pin, path: '/v1/trust/rotation', session: sessionB });
  check(
    'revoked pairing rejects subsequent authenticated rotation access',
    revoke.kind === 'complete' &&
      revoke.status === 200 &&
      revokedUse.kind === 'complete' &&
      revokedUse.status === 401 &&
      jsonBody(revokedUse).error?.code === 'unauthenticated',
    `${revoke.body?.slice(0, 80)} | ${revokedUse.body?.slice(0, 120)}`,
  );

  const pairedShort = await pairWith(serverShort, certs.pin);
  await wait(1600);
  const expiredSession = await call({
    baseUrl: serverShort.url,
    pin: certs.pin,
    path: '/v1/trust/rotation',
    session: pairedShort.json.sessionToken,
  });
  check(
    'expired pairing session is rejected with unauthenticated error',
    pairedShort.response.status === 200 &&
      expiredSession.kind === 'complete' &&
      expiredSession.status === 401 &&
      jsonBody(expiredSession).error?.code === 'unauthenticated',
    expiredSession.body?.slice(0, 160),
  );

  evidence.finishedAt = new Date().toISOString();
  evidence.summary = { total: checks.length, passed: checks.filter((c) => c.pass).length };
  writeFileSync(evidencePath, JSON.stringify(evidence, null, 2) + '\n');
  console.log(
    `native TLS certificate rotation suite passed ${evidence.summary.passed}/${evidence.summary.total}; evidence ${evidencePath}`,
  );
} catch (err) {
  evidence.finishedAt = new Date().toISOString();
  evidence.error = sanitize(err instanceof Error ? (err.stack ?? err.message) : String(err)).slice(0, 3000);
  evidence.summary = { total: checks.length, passed: checks.filter((c) => c.pass).length };
  writeFileSync(evidencePath, JSON.stringify(evidence, null, 2) + '\n');
  console.error(`NATIVE TLS ROTATION SUITE FAILED: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
} finally {
  try {
    browser?.disconnect?.();
  } catch {}
  try {
    spawnSync('taskkill', ['/PID', String(desktop?.pid || 0), '/T', '/F'], { encoding: 'utf8', timeout: 15000 });
  } catch {}
  for (const s of activeServers) stopWorker(s);
  for (const s of rawServers) {
    try {
      s.close();
    } catch {}
  }
}
