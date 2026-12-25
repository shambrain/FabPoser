// Actual desktop WebView2 native TLS bridge integration test.
// Starts a local controlled-certificate HTTPS server, launches the built
// FabPoser.Desktop.exe with a test-only CA root flag and CDP diagnostics, and
// exercises the production chrome.webview nativeTls* message bridge + C#
// NativeTlsTransport through the real WebView2 boundary.
import { chromium } from 'playwright-core';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import https from 'node:https';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const work = mkdtempSync(join(tmpdir(), 'fabposer-desktop-native-tls-'));
const certResult = spawnSync(
  process.env.PYTHON || 'python',
  [join(root, 'scripts', 'make-tls-test-chain.py'), '--out-dir', join(work, 'certs')],
  {
    encoding: 'utf8',
  },
);
if (certResult.status !== 0) throw new Error(certResult.stderr || certResult.stdout);
const certs = JSON.parse(certResult.stdout.trim());
const server = https.createServer(
  { cert: readFileSync(join(certs.dir, 'leaf.pem')), key: readFileSync(join(certs.dir, 'leaf.key')) },
  (req, res) => {
    if (req.url === '/v1/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"ok":true,"from":"desktop-native-tls"}');
      return;
    }
    if (req.url === '/v1/echo' && req.method === 'POST') {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        const body = Buffer.concat(chunks);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ bytes: body.length, auth: req.headers.authorization === 'Bearer desktop-secret' }));
      });
      return;
    }
    res.writeHead(404);
    res.end();
  },
);
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const baseUrl = `https://127.0.0.1:${server.address().port}`;
const port = 9236;
const exe = join(root, 'desktop', 'FabPoser.Desktop', 'bin', 'Release', 'net10.0-windows', 'FabPoser.Desktop.exe');
const logPath = join(work, 'desktop-native-tls.log');
const proc = spawn(
  exe,
  [`--web-root=${join(root, 'dist')}`, `--log=${logPath}`, `--remote-debugging-port=${port}`, `--tls-test-root=${certs.caPem}`],
  { stdio: 'ignore' },
);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const checks = [];
const evidence = { startedAt: new Date().toISOString(), kind: 'desktop-webview2-native-tls-bridge', checks };
const check = (name, pass, detail = '') => {
  checks.push({ name, pass: Boolean(pass), detail: String(detail).slice(0, 320) });
  console.log(`${pass ? 'ok  ' : 'FAIL'} ${name}${detail ? ' - ' + detail : ''}`);
  if (!pass) throw new Error(`CHECK FAILED: ${name} ${detail}`);
};
let browser;
try {
  let ready = false;
  for (let i = 0; i < 300; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/json/version`);
      if (r.ok) {
        ready = true;
        break;
      }
    } catch {}
    await wait(500);
  }
  check('desktop diagnostic port opens', ready);
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`, { timeout: 180000 });
  const ctx = browser.contexts()[0];
  let page = null;
  for (let i = 0; i < 300 && !page; i++) {
    page = ctx.pages().find((p) => p.url().includes('fabposer.local'));
    if (!page) await wait(500);
  }
  if (!page) throw new Error('FabPoser WebView2 page not found');
  page.setDefaultTimeout(180000);
  await page.waitForSelector('[data-testid=empty-dropzone]', { timeout: 180000 });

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

  const bridgeCall = (args) =>
    page.evaluate(
      ({ baseUrl, pin, wrongPin, mode }) =>
        new Promise((resolve) => {
          const host = window.chrome.webview;
          const id = 'tls-test-' + Math.random().toString(36).slice(2);
          const chunks = [];
          const finish = (result) => {
            host.removeEventListener('message', onMessage);
            resolve(result);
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
              let o = 0;
              for (const c of chunks) {
                merged.set(c, o);
                o += c.length;
              }
              finish({ kind: 'complete', status: data.status, headers: data.headers, body: new TextDecoder().decode(merged) });
              return;
            }
            if (data.event === 'error') finish({ kind: 'error', code: data.code, error: data.error, status: data.status });
          };
          host.addEventListener('message', onMessage);
          if (mode === 'health') {
            host.postMessage({
              id,
              command: 'nativeTlsRequest',
              method: 'GET',
              url: baseUrl + '/v1/health',
              headers: {},
              pinSha256: pin,
              timeoutMs: 10000,
              maxResponseBytes: 65536,
            });
            host.postMessage({ id, command: 'nativeTlsBodyEnd' });
          } else if (mode === 'wrongPin') {
            host.postMessage({
              id,
              command: 'nativeTlsRequest',
              method: 'GET',
              url: baseUrl + '/v1/health',
              headers: {},
              pinSha256: wrongPin,
              timeoutMs: 10000,
              maxResponseBytes: 65536,
            });
            host.postMessage({ id, command: 'nativeTlsBodyEnd' });
          } else if (mode === 'echo') {
            host.postMessage({
              id,
              command: 'nativeTlsRequest',
              method: 'POST',
              url: baseUrl + '/v1/echo',
              headers: { Authorization: 'Bearer desktop-secret', 'Content-Type': 'application/octet-stream' },
              pinSha256: pin,
              timeoutMs: 10000,
              maxResponseBytes: 65536,
            });
            const bytes = new TextEncoder().encode('desktop-native-tls-body-'.repeat(100));
            host.postMessage({ id, command: 'nativeTlsBodyChunk', chunkBase64: btoa(String.fromCharCode(...bytes)) });
            host.postMessage({ id, command: 'nativeTlsBodyEnd' });
          }
        }),
      { baseUrl, pin: certs.pin, wrongPin: 'f'.repeat(64), mode: args.mode },
    );

  const health = await bridgeCall({ mode: 'health' });
  check(
    'WebView2 bridge -> native TLS accepts controlled chain + matching leaf pin',
    health.kind === 'complete' && health.status === 200 && health.body.includes('desktop-native-tls'),
    JSON.stringify(health).slice(0, 160),
  );
  const wrong = await bridgeCall({ mode: 'wrongPin' });
  check(
    'WebView2 bridge -> native TLS rejects changed pin',
    wrong.kind === 'error' && wrong.code === 'certificate-mismatch' && wrong.error.includes('pin-mismatch'),
    JSON.stringify(wrong).slice(0, 180),
  );
  const echo = await bridgeCall({ mode: 'echo' });
  const echoJson = echo.kind === 'complete' ? JSON.parse(echo.body) : {};
  check(
    'WebView2 bridge -> native TLS streams chunked POST body and auth header',
    echo.kind === 'complete' && echo.status === 200 && echoJson.bytes === 2400 && echoJson.auth === true,
    JSON.stringify(echoJson),
  );
  evidence.finishedAt = new Date().toISOString();
  evidence.summary = { total: checks.length, passed: checks.filter((c) => c.pass).length };
  mkdirSync(join(root, 'docs', 'evidence'), { recursive: true });
  writeFileSync(join(root, 'docs', 'evidence', 'v080-desktop-native-tls-validation.json'), JSON.stringify(evidence, null, 2) + '\n');
  console.log('desktop native TLS bridge validation passed', evidence.summary);
} finally {
  try {
    await browser?.close();
  } catch {}
  try {
    proc.kill();
  } catch {}
  server.close();
  try {
    rmSync(work, { recursive: true, force: true });
  } catch {}
}
