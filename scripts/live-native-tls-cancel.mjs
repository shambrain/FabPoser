// Live loopback cancellation tests through actual desktop UI + native TLS:
// cancellation during upload and during real inference (actual server.py real
// mode) and during result download (actual server.py mock protocol mode with
// diagnostic throttling so the download window is deterministic). Verifies UI
// state, remote job directories/temp files and worker process cleanup.
import { chromium } from 'playwright-core';
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer as createNetServer } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
function arg(name, fallback = '') {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : fallback;
}
const outDir = resolve(arg('out', join(root, 'tests', 'e2e-output', 'native-tls-cancel')));
const evidencePath = resolve(arg('evidence', join(root, 'docs', 'evidence', 'v081-native-tls-cancellation.json')));
const exe = join(root, 'desktop', 'FabPoser.Desktop', 'bin', 'Release', 'net10.0-windows', 'FabPoser.Desktop.exe');
const venvPython = join(process.env.TEMP || '', 'opencode', 'rocm-test-venv', 'Scripts', 'python.exe');
const modelsDir = join(process.env.TEMP || '', 'opencode', 'seethrough-models');
const upstreamDir = join(process.env.TEMP || '', 'opencode', 'see-through-verify');
mkdirSync(outDir, { recursive: true });
mkdirSync(dirname(evidencePath), { recursive: true });
const certWork = join(outDir, `certs-${Date.now()}`);
const certResult = spawnSync('python', [join(root, 'scripts', 'make-tls-test-chain.py'), '--out-dir', certWork], { encoding: 'utf8' });
if (certResult.status !== 0) throw new Error(certResult.stderr || certResult.stdout);
const certs = JSON.parse(certResult.stdout.trim());
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const checks = [];
const evidence = { startedAt: new Date().toISOString(), kind: 'v081-native-tls-cancellation', checks, transcript: [] };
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
const sanitize = (t) =>
  String(t || '')
    .split(root)
    .join('<repo>')
    .split(process.env.TEMP || '')
    .join('%TEMP%');
const startServer = (mode, port, endpointId, pairingToken, pairingPath, jobsDir, requestLog, extra) => {
  writeFileSync(pairingPath, JSON.stringify({ endpointId, workerName: `Cancel Test ${mode} Worker`, pairingToken }, null, 2));
  mkdirSync(jobsDir, { recursive: true });
  const proc = spawn(
    venvPython,
    [
      join(root, 'worker', 'seethrough', 'server.py'),
      'serve',
      '--host',
      '127.0.0.1',
      '--port',
      String(port),
      '--cert',
      join(certs.dir, 'leaf.pem'),
      '--key',
      join(certs.dir, 'leaf.key'),
      '--pairing-file',
      pairingPath,
      '--upstream-dir',
      upstreamDir,
      '--models-dir',
      modelsDir,
      '--jobs-dir',
      jobsDir,
      '--mode',
      mode,
      '--profile',
      'balanced',
      '--request-log',
      requestLog,
      ...extra,
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );
  let output = '';
  proc.stdout.on('data', (d) => (output += d.toString()));
  proc.stderr.on('data', (d) => (output += d.toString()));
  return { proc, getOutput: () => output };
};

// Padded valid CC0 PNG (large ancillary text chunk) so upload cancellation has a deterministic window.
const paddedPng = join(outDir, 'padded-angry-girl.png');
const srcPng = join(process.env.TEMP || '', 'opencode', 'benchmark-corpus-v080', 'Angry anime girl.png');
const padScript = `
from PIL import Image, PngImagePlugin
import sys
im = Image.open(sys.argv[1])
meta = PngImagePlugin.PngInfo()
meta.add_text('Comment', 'FabPoser upload-cancellation test padding ' * 150000)
im.save(sys.argv[2], pnginfo=meta)
`;
const padRun = spawnSync('python', ['-c', padScript, srcPng, paddedPng], { encoding: 'utf8' });
if (padRun.status !== 0) throw new Error(padRun.stderr || padRun.stdout);

let realServer;
let mockServer;
let desktop;
let browser;
try {
  const realPort = await freePort();
  const mockPort = await freePort();
  const pairingToken = randomBytes(24).toString('base64url');
  const realJobs = join(outDir, `real-jobs-${Date.now()}`);
  const mockJobs = join(outDir, `mock-jobs-${Date.now()}`);
  const realLog = join(outDir, 'real-request.log');
  const mockLog = join(outDir, 'mock-request.log');
  realServer = startServer('real', realPort, 'cancel-real-worker', pairingToken, join(outDir, 'pairing-real.json'), realJobs, realLog, [
    '--upload-delay-ms',
    '150',
  ]);
  mockServer = startServer('mock', mockPort, 'cancel-mock-worker', pairingToken, join(outDir, 'pairing-mock.json'), mockJobs, mockLog, [
    '--mock-delay-ms',
    '250',
    '--download-delay-ms',
    '2000',
  ]);
  for (let i = 0; i < 120; i++) {
    if (realServer.getOutput().includes('"listen"') && mockServer.getOutput().includes('"listen"')) break;
    await wait(100);
  }
  check(
    'real-mode and mock-mode cancellation test servers listening',
    realServer.getOutput().includes('"listen"') && mockServer.getOutput().includes('"listen"'),
  );

  const port = await freePort();
  const logPath = join(outDir, 'desktop-cancel.log');
  desktop = spawn(
    exe,
    [`--web-root=${join(root, 'dist')}`, `--log=${logPath}`, `--remote-debugging-port=${port}`, `--tls-test-root=${certs.caPem}`],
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
  if (!page) throw new Error('page not found');
  page.setDefaultTimeout(120000);
  page.on('console', (m) => {
    if (m.text().includes('DEBUG_CANCEL')) console.log('PAGE', m.text());
  });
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

  const servedSource = '__cancel_source.png';
  copyFileSync(paddedPng, join(root, 'dist', servedSource));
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
    { url: `https://fabposer.local/${servedSource}`, name: 'padded-angry-girl.png' },
  );
  await page.waitForFunction(
    () => (document.querySelector('[data-testid="source-name"]')?.textContent || '').includes('padded-angry-girl'),
    null,
    { timeout: 120000 },
  );
  await page.click('[data-testid=mode-reconstruct]');
  await page.waitForSelector('[data-testid=reconstruction-panel]');

  const connectWorker = async (workerUrl, endpointId, label) => {
    await page.click('[data-testid=reconstruct-backend-private]');
    await page.fill('[data-testid=reconstruct-endpoint-url]', workerUrl);
    await page.fill('[data-testid=reconstruct-endpoint-id]', endpointId);
    await page.fill('[data-testid=reconstruct-host-label]', label);
    await page.fill('[data-testid=reconstruct-pairing-token]', pairingToken);
    await page.fill('[data-testid=reconstruct-cert-pin]', certs.pin);
    await page.selectOption('[data-testid=reconstruct-profile]', 'low');
    const pairConsent = page.locator('[data-testid=reconstruct-pair-consent]');
    if (!(await pairConsent.isChecked())) await pairConsent.check();
    await page.click('[data-testid=reconstruct-connect-btn]');
    await page.waitForSelector('[data-testid=reconstruct-connection-state]', { timeout: 120000 });
    await page.waitForSelector('[data-testid=reconstruct-preflight-report]', { timeout: 120000 });
    const terms = page.locator('[data-testid=reconstruct-terms-ack]');
    if (!(await terms.isChecked())) await terms.check();
  };
  const setConsent = async () => {
    const consent = page.locator('[data-testid=reconstruct-remote-consent]');
    if (!(await consent.isChecked())) await consent.check();
  };
  const currentJobId = async () =>
    await page.evaluate(() => document.querySelector('[data-testid="reconstruct-job-status"] code')?.textContent || '');
  const statusText = async () =>
    await page.evaluate(() =>
      (document.querySelector('[data-testid="reconstruct-job-status"]')?.textContent || '').replace(/\s+/g, ' ').slice(0, 500),
    );
  const jobErrorText = async () =>
    await page.evaluate(() => (document.querySelector('[data-testid="reconstruct-job-error"]')?.textContent || '').replace(/\s+/g, ' '));
  const listJobs = (dir) => readdirSync(dir).filter((n) => !n.startsWith('.'));
  const clickCancel = async () => {
    const btn = page.locator('[data-testid=reconstruct-job-cancel]');
    const count = await btn.count();
    if (count > 0) {
      // Use DOM click on the real React button so re-rendering progress events cannot move the target mid-click.
      await btn.first().evaluate((el) => el.click());
      return `dom-click:${count}`;
    }
    await page.evaluate(() => document.querySelector('[data-testid=reconstruct-job-cancel]')?.click());
    return `dom-missing:${count}`;
  };

  // ---------------- Cancellation during upload (real-mode server) ----------------
  const realUrl = `https://127.0.0.1:${realPort}`;
  await connectWorker(realUrl, 'cancel-real-worker', 'Real Cancel Worker');
  await setConsent();
  await page.click('[data-testid=reconstruct-remote-start]');
  await page.waitForSelector('[data-testid=reconstruct-job-status]', { timeout: 30000 });
  const uploadJobId = await currentJobId();
  let sawUploading = false;
  for (let i = 0; i < 150; i++) {
    const text = await statusText();
    if (/uploading/i.test(text)) {
      sawUploading = true;
      break;
    }
    if (await page.locator('[data-testid=reconstruct-review]').count()) break;
    await wait(40);
  }
  const uploadCancelClick = await clickCancel();
  evidence.transcript.push({
    at: new Date().toISOString(),
    event: 'upload-cancel-clicked',
    jobId: uploadJobId,
    sawUploading,
    click: uploadCancelClick,
  });
  await wait(1500);
  const uploadStatus = await statusText();
  const uploadError = await jobErrorText();
  const uploadRemaining = listJobs(realJobs);
  check(
    'cancellation during upload aborts transfer and cleans remote job/temp files',
    sawUploading && /cancelled/i.test(uploadStatus + ' ' + uploadError) && uploadRemaining.length === 0,
    `sawUploading=${sawUploading} status=${uploadStatus.slice(0, 120)} remaining=${JSON.stringify(uploadRemaining)}`,
  );
  evidence.uploadCancel = {
    jobId: uploadJobId,
    status: sanitize(uploadStatus),
    error: sanitize(uploadError),
    remainingJobDirs: uploadRemaining,
  };

  // ---------------- Cancellation during real inference (real-mode server) ----------------
  await setConsent();
  await page.click('[data-testid=reconstruct-remote-start]');
  await page.waitForSelector('[data-testid=reconstruct-job-status]', { timeout: 30000 });
  const inferJobId = await currentJobId();
  let sawInferenceStage = false;
  for (let i = 0; i < 900; i++) {
    const progress = await page.evaluate(() =>
      (document.querySelector('[data-testid="reconstruct-job-progress"]')?.textContent || '').replace(/\s+/g, ' '),
    );
    if (/load-layerdiff|layerdiff|Building LayerDiff/i.test(progress)) {
      sawInferenceStage = true;
      break;
    }
    if (/failed|cancelled/i.test(await statusText())) break;
    await wait(500);
  }
  const inferCancelClick = await clickCancel();
  evidence.transcript.push({
    at: new Date().toISOString(),
    event: 'inference-cancel-clicked',
    jobId: inferJobId,
    sawInferenceStage,
    click: inferCancelClick,
  });
  let inferCleaned = false;
  for (let i = 0; i < 120; i++) {
    const txt = (await statusText()) + ' ' + (await jobErrorText());
    if (/cancelled/i.test(txt) && listJobs(realJobs).length === 0) {
      inferCleaned = true;
      break;
    }
    await wait(500);
  }
  await wait(1200);
  const inferStatus = await statusText();
  const inferError = await jobErrorText();
  const orphanProcesses = spawnSync(
    'powershell',
    [
      '-NoProfile',
      '-Command',
      "(Get-CimInstance Win32_Process -Filter \"Name='python.exe'\" | Where-Object { $_.CommandLine -like '*run_upstream_quantized.py*' }).Count",
    ],
    { encoding: 'utf8', timeout: 15000 },
  );
  const orphanCount = Number((orphanProcesses.stdout || '0').trim()) || 0;
  check(
    'cancellation during real inference stops upstream process and cleans remote job temp files',
    sawInferenceStage && inferCleaned && listJobs(realJobs).length === 0 && orphanCount === 0,
    `stage=${sawInferenceStage} cleaned=${inferCleaned} remaining=${JSON.stringify(listJobs(realJobs))} orphanProcesses=${orphanCount} status=${inferStatus.slice(0, 100)}`,
  );
  evidence.inferenceCancel = {
    jobId: inferJobId,
    sawInferenceStage,
    status: sanitize(inferStatus),
    error: sanitize(inferError),
    remainingJobDirs: listJobs(realJobs),
    orphanUpstreamProcesses: orphanCount,
  };

  // ---------------- Cancellation during download (mock protocol server, throttled) ----------------
  const mockUrl = `https://127.0.0.1:${mockPort}`;
  await connectWorker(mockUrl, 'cancel-mock-worker', 'Mock Cancel Worker');
  await setConsent();
  await page.click('[data-testid=reconstruct-remote-start]');
  await page.waitForSelector('[data-testid=reconstruct-job-status]', { timeout: 30000 });
  const downloadJobId = await currentJobId();
  let downloadStarted = false;
  for (let i = 0; i < 600; i++) {
    const logText = existsSync(mockLog) ? readFileSync(mockLog, 'utf8') : '';
    if (logText.includes(`/v1/jobs/${downloadJobId}/files/`)) {
      downloadStarted = true;
      break;
    }
    if (/failed|cancelled/i.test(await statusText())) break;
    await wait(100);
  }
  const downloadCancelClick = await clickCancel();
  evidence.transcript.push({
    at: new Date().toISOString(),
    event: 'download-cancel-clicked',
    jobId: downloadJobId,
    downloadStarted,
    click: downloadCancelClick,
  });
  let downloadCleaned = false;
  for (let i = 0; i < 120; i++) {
    const txt = (await statusText()) + ' ' + (await jobErrorText());
    if (/cancelled/i.test(txt) && listJobs(mockJobs).length === 0) {
      downloadCleaned = true;
      break;
    }
    await wait(300);
  }
  const downloadStatus = await statusText();
  const downloadError = await jobErrorText();
  const downloadReview = await page.locator('[data-testid=reconstruct-review]').count();
  check(
    'cancellation during result download aborts transfer, keeps review empty and cleans remote job files',
    downloadStarted && downloadCleaned && downloadReview === 0 && listJobs(mockJobs).length === 0,
    `started=${downloadStarted} cleaned=${downloadCleaned} review=${downloadReview} remaining=${JSON.stringify(listJobs(mockJobs))} status=${downloadStatus.slice(0, 100)}`,
  );
  evidence.downloadCancel = {
    jobId: downloadJobId,
    downloadStarted,
    status: sanitize(downloadStatus),
    error: sanitize(downloadError),
    remainingJobDirs: listJobs(mockJobs),
    reviewPresent: downloadReview > 0,
  };
  evidence.requestLogs = {
    real: sanitize(existsSync(realLog) ? readFileSync(realLog, 'utf8') : ''),
    mock: sanitize(existsSync(mockLog) ? readFileSync(mockLog, 'utf8') : ''),
  };
  evidence.finishedAt = new Date().toISOString();
  evidence.summary = { total: checks.length, passed: checks.filter((c) => c.pass).length };
  writeFileSync(evidencePath, JSON.stringify(evidence, null, 2) + '\n');
  console.log(`native TLS cancellation suite passed ${evidence.summary.passed}/${evidence.summary.total}; evidence ${evidencePath}`);
} catch (err) {
  evidence.finishedAt = new Date().toISOString();
  evidence.error = sanitize(String(err?.stack || err)).slice(0, 3000);
  evidence.summary = { total: checks.length, passed: checks.filter((c) => c.pass).length };
  writeFileSync(evidencePath, JSON.stringify(evidence, null, 2) + '\n');
  console.error(`NATIVE TLS CANCELLATION SUITE FAILED: ${err?.message || err}`);
  process.exitCode = 1;
} finally {
  try {
    browser?.disconnect?.();
  } catch {}
  try {
    spawnSync('taskkill', ['/PID', String(desktop?.pid || 0), '/T', '/F'], { encoding: 'utf8', timeout: 15000 });
  } catch {}
  try {
    realServer?.proc.kill();
  } catch {}
  try {
    mockServer?.proc.kill();
  } catch {}
  try {
    rmSync(join(root, 'dist', '__cancel_source.png'), { force: true });
  } catch {}
  setTimeout(() => process.exit(process.exitCode ?? 0), 300);
}
