// v0.9.1 live desktop model-manager test: actual built WebView2 desktop app,
// real pinned public model download from the registry URL, UI progress, cancel,
// close/restart during download, ranged resume, SHA-256 verification, repeat
// state, corrupt-partial UI error recovery, explicit deletion and user-data
// preservation. Uses isolated data/model directories; no weights committed.
import { chromium } from 'playwright-core';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const arg = (name, fallback = '') => {
  const prefix = `--${name}=`;
  const eq = argv.find((a) => a.startsWith(prefix));
  if (eq !== undefined) return eq.slice(prefix.length);
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && i + 1 < argv.length ? argv[i + 1] : fallback;
};
const outDir = resolve(root, arg('out', join('tests', 'e2e-output', 'v091-model-download')));
const evidencePath = resolve(root, arg('evidence', join('docs', 'evidence', 'v091-live-desktop-model-download.json')));
const exe = join(root, 'desktop', 'FabPoser.Desktop', 'bin', 'Release', 'net10.0-windows', 'FabPoser.Desktop.exe');
const MODEL_ID = 'da2-vits-fp16';
const MODEL_FILE = 'depthanythingv2_model_fp16.onnx';
const MODEL_BYTES = 49642442;
const MODEL_SHA = '2df6223f206b5164e21f664ace61dabeb9bb6a49b8b5a3e00510b4807d0f5b04';
const MODEL_REVISION = '90095524e6f7b7b806e67a7379054c66d1b64a44';
const MODEL_URL =
  'https://raw.githubusercontent.com/combatwombat/tiefling/90095524e6f7b7b806e67a7379054c66d1b64a44/site/public/models/depthanythingv2_model_fp16.onnx';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const sanitize = (text) =>
  String(text || '')
    .split(root)
    .join('<repo>')
    .replace(/[A-Za-z]:\\Users\\[^\\\s"']+/gi, '<user>')
    .replace(/[A-Za-z]:\/Users\/[^/\s"']+/gi, '<user>');
if (!existsSync(exe)) throw new Error(`Desktop executable missing: ${exe}`);
rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });
const dataDir = join(outDir, 'data');
const modelsDir = join(outDir, 'models');
const projectsDir = join(dataDir, 'Projects');
mkdirSync(modelsDir, { recursive: true });
mkdirSync(projectsDir, { recursive: true });
const sentinelProject = join(projectsDir, 'preserved-user-project.fabposer');
const sentinelBytes = Buffer.from('FPOSBIN1 synthetic user project sentinel for model-manager preservation test');
writeFileSync(sentinelProject, sentinelBytes);

const checks = [];
const evidence = {
  schemaVersion: 1,
  kind: 'fabposer-v091-live-desktop-model-download',
  startedAt: new Date().toISOString(),
  scopeNote:
    'Actual built FabPoser.Desktop.exe/WebView2 on the qualification host with isolated user data/model directories and real network access to the pinned public Hugging Face/GitHub artifact. Not a clean-VM test; production installer signing is separate.',
  model: { id: MODEL_ID, file: MODEL_FILE, bytes: MODEL_BYTES, sha256: MODEL_SHA, revision: MODEL_REVISION, source: MODEL_URL },
  checks,
  observed: {},
};
const check = (name, pass, detail = '') => {
  checks.push({ name, pass: Boolean(pass), detail: sanitize(String(detail)).slice(0, 500) });
  console.log(`${pass ? 'ok  ' : 'FAIL'} ${name}${detail ? ' - ' + sanitize(String(detail)).slice(0, 260) : ''}`);
  if (!pass) throw new Error(`CHECK FAILED: ${name} ${detail}`);
};
async function freePort() {
  return await new Promise((resolvePort, reject) => {
    const s = createServer();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const p = s.address().port;
      s.close(() => resolvePort(p));
    });
  });
}
async function waitHttpReady(port, timeoutMs = 60000) {
  const start = Date.now();
  for (;;) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/json/version`);
      if (r.ok) return true;
    } catch {}
    if (Date.now() - start > timeoutMs) return false;
    await wait(400);
  }
}
async function launch(label, { firstRun = false } = {}) {
  const port = await freePort();
  const logPath = join(outDir, `${label}.log`);
  rmSync(logPath, { force: true });
  const proc = spawn(
    exe,
    [
      `--web-root=${join(root, 'dist')}`,
      `--log=${logPath}`,
      `--remote-debugging-port=${port}`,
      `--data-root=${dataDir}`,
      `--models-dir=${modelsDir}`,
    ],
    { stdio: 'ignore' },
  );
  if (!(await waitHttpReady(port))) throw new Error(`Desktop CDP did not open for ${label}`);
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`, { timeout: 120000 });
  const ctx = browser.contexts()[0];
  let page = null;
  for (let i = 0; i < 240 && !page; i++) {
    page = ctx.pages().find((p) => p.url().includes('fabposer.local'));
    if (!page) await wait(400);
  }
  if (!page) throw new Error(`FabPoser page not found for ${label}`);
  page.setDefaultTimeout(120000);
  if (firstRun) {
    await page.waitForSelector('[data-testid=first-run-dialog]', { timeout: 60000 });
    const firstRunText = ((await page.textContent('[data-testid=first-run-dialog]')) || '').replace(/\s+/g, ' ');
    await page.click('[data-testid=first-run-open-models]');
    await page.waitForSelector('[data-testid=first-run-dialog]', { state: 'detached', timeout: 15000 });
    return { proc, browser, page, logPath, firstRunText };
  }
  await page.waitForSelector('[data-testid=empty-dropzone]', { timeout: 60000 });
  return { proc, browser, page, logPath };
}
async function close(session, label) {
  try {
    await session.page?.evaluate(() => window.close());
  } catch {}
  try {
    session.browser?.disconnect?.();
  } catch {}
  await wait(2500);
  try {
    spawnSync('taskkill', ['/PID', String(session.proc?.pid || 0), '/T', '/F'], { encoding: 'utf8', timeout: 15000 });
  } catch {}
  await wait(500);
  evidence.observed[`${label}LogTail`] = sanitize(readFileSync(session.logPath, 'utf8')).slice(-1800);
}
async function openModelManager(page) {
  const details = page.locator('[data-testid=model-manager]');
  if (!(await details.evaluate((el) => el.open))) await page.click('[data-testid=model-manager] summary');
  await page.waitForSelector(`[data-testid=model-row-${MODEL_ID}]`, { timeout: 15000 });
}
async function clickInstall(page) {
  await page.click(`[data-testid=model-install-${MODEL_ID}]`);
  await page.waitForSelector(`[data-testid=model-cancel-${MODEL_ID}]`, { timeout: 15000 });
}
async function waitProgressBytes(page, minBytes = 1, timeoutMs = 120000) {
  const start = Date.now();
  for (;;) {
    const value = await page
      .locator(`[data-testid=model-progress-${MODEL_ID}]`)
      .evaluate((el) => (typeof el.value === 'number' ? el.value : Number(el.getAttribute('value') || 0)))
      .catch(() => 0);
    if (value >= minBytes) return value;
    if (Date.now() - start > timeoutMs) return value;
    await wait(100);
  }
}
async function waitInstalled(page, timeoutMs = 240000) {
  await page.waitForFunction(
    (id) => {
      const text = document.querySelector(`[data-testid="model-row-${id}"]`)?.textContent || '';
      return text.includes('INSTALLED') && !text.includes('NOT INSTALLED');
    },
    MODEL_ID,
    { timeout: timeoutMs },
  );
}
async function waitNotInstalled(page, timeoutMs = 60000) {
  await page.waitForFunction(
    (id) => (document.querySelector(`[data-testid="model-row-${id}"]`)?.textContent || '').includes('NOT INSTALLED'),
    MODEL_ID,
    { timeout: timeoutMs },
  );
}

let session = null;
try {
  const partPath = join(modelsDir, `${MODEL_FILE}.part`);
  const targetPath = join(modelsDir, MODEL_FILE);
  const installedJsonPath = join(modelsDir, 'installed.json');

  // 1. First run -> Model Manager with fresh cache; check explicit metadata UI.
  session = await launch('first-run', { firstRun: true });
  const page = session.page;
  check(
    'first-run dialog opens Model Manager on a fresh profile',
    Boolean(session.firstRunText) && session.firstRunText.includes('no model is downloaded automatically'),
    session.firstRunText.slice(0, 220),
  );
  await page.waitForSelector(`[data-testid=model-row-${MODEL_ID}]`, { timeout: 15000 });
  const initialRow = ((await page.textContent(`[data-testid=model-row-${MODEL_ID}]`)) || '').replace(/\s+/g, ' ');
  const sourceText = ((await page.textContent(`[data-testid=model-source-${MODEL_ID}]`)) || '').replace(/\s+/g, ' ');
  const diskText = ((await page.textContent(`[data-testid=model-disk-${MODEL_ID}]`)) || '').replace(/\s+/g, ' ');
  check(
    'model manager shows exact model id, revision, SHA-256, license, source URL and disk preflight',
    initialRow.includes('NOT INSTALLED') &&
      initialRow.includes(MODEL_REVISION) &&
      initialRow.includes('2df6223f206b') &&
      initialRow.includes('Apache-2.0') &&
      sourceText.includes(MODEL_URL) &&
      diskText.includes('Disk preflight') &&
      diskText.includes('headroom') &&
      diskText.includes('47.3 MB'),
    `${initialRow.slice(0, 220)} | ${diskText}`,
  );
  evidence.observed.initialRow = initialRow;
  evidence.observed.sourceText = sourceText;
  evidence.observed.diskPreflightText = diskText;

  // 2. Start real download; observe progress + disabled concurrent install buttons; cancel via UI.
  await clickInstall(page);
  const progress1 = await waitProgressBytes(page, 1);
  const otherInstall = page.locator('[data-testid=model-install-da3-small-onnx]');
  const otherCount = await otherInstall.count();
  const otherDisabled = otherCount === 1 && (await otherInstall.isDisabled());
  const cancelVisible = (await page.locator(`[data-testid=model-cancel-${MODEL_ID}]`).count()) === 1;
  check(
    'real network download starts from the desktop UI with progress and disables concurrent install actions',
    progress1 >= 1 && otherCount === 1 && otherDisabled && cancelVisible,
    `progressBytes=${progress1} otherCount=${otherCount} otherInstallDisabled=${otherDisabled} cancelVisible=${cancelVisible}`,
  );
  await page.click(`[data-testid=model-cancel-${MODEL_ID}]`);
  await page.waitForFunction(
    () => (document.querySelector('[data-testid="model-manager-error"]')?.textContent || '').toLowerCase().includes('cancel'),
    null,
    { timeout: 30000 },
  );
  await page.waitForSelector(`[data-testid=model-install-${MODEL_ID}]`, { timeout: 30000 });
  const partialAfterCancel = existsSync(partPath) ? statSync(partPath).size : 0;
  evidence.observed.partialAfterCancel = partialAfterCancel;
  check(
    'UI cancel stops the real download and keeps a bounded partial file for resume',
    partialAfterCancel > 0 && partialAfterCancel < MODEL_BYTES && !existsSync(targetPath) && !existsSync(installedJsonPath),
    `partial=${partialAfterCancel}/${MODEL_BYTES} target=${existsSync(targetPath)}`,
  );

  // 3. Restart the application during an active download (window close triggers native cancel).
  await clickInstall(page);
  const progress2 = await waitProgressBytes(page, Math.min(MODEL_BYTES - 1, partialAfterCancel + 65536));
  await wait(250);
  await close(session, 'restart-during-download');
  session = null;
  const partialAfterRestart = existsSync(partPath) ? statSync(partPath).size : 0;
  evidence.observed.progressBeforeRestart = progress2;
  evidence.observed.partialAfterRestart = partialAfterRestart;
  check(
    'closing/restarting the app during an active download keeps the partial for ranged resume',
    partialAfterRestart > 0 && partialAfterRestart < MODEL_BYTES && !existsSync(targetPath),
    `progress=${progress2} partial=${partialAfterRestart}`,
  );

  // 4. Relaunch, resume via Range, verify SHA/size and installed.json.
  session = await launch('resume');
  const page2 = session.page;
  await openModelManager(page2);
  await waitNotInstalled(page2);
  await clickInstall(page2);
  await waitInstalled(page2);
  const finalBytes = existsSync(targetPath) ? readFileSync(targetPath) : Buffer.alloc(0);
  const finalSha = sha(finalBytes);
  const installedJson = JSON.parse(readFileSync(installedJsonPath, 'utf8'));
  const logText = readFileSync(session.logPath, 'utf8');
  const downloadMatch = /model-downloaded file=([^\s]+) bytes=(\d+) resumedFrom=(\d+)/.exec(logText);
  const resumedFrom = downloadMatch ? Number(downloadMatch[3]) : -1;
  evidence.observed.resumedFrom = resumedFrom;
  evidence.observed.finalBytes = finalBytes.length;
  evidence.observed.finalSha256 = finalSha;
  evidence.observed.installedModel = installedJson.models?.[MODEL_ID] ?? null;
  check(
    'relaunch resumes the real download with HTTP Range, verifies SHA-256 and records installed metadata',
    finalBytes.length === MODEL_BYTES &&
      finalSha === MODEL_SHA &&
      !existsSync(partPath) &&
      resumedFrom > 0 &&
      installedJson.models?.[MODEL_ID]?.revision === MODEL_REVISION &&
      installedJson.models?.[MODEL_ID]?.files?.[0]?.sha256 === MODEL_SHA &&
      installedJson.models?.[MODEL_ID]?.files?.[0]?.bytes === MODEL_BYTES,
    `bytes=${finalBytes.length} sha=${finalSha.slice(0, 12)} resumedFrom=${resumedFrom} log=${downloadMatch?.[0] || 'none'}`,
  );
  const installedRow = ((await page2.textContent(`[data-testid=model-row-${MODEL_ID}]`)) || '').replace(/\s+/g, ' ');
  check(
    'installed model shows INSTALLED state and no duplicate install action',
    installedRow.includes('INSTALLED') &&
      (await page2.locator(`[data-testid=model-install-${MODEL_ID}]`).count()) === 0 &&
      (await page2.locator(`[data-testid=model-delete-${MODEL_ID}]`).count()) === 1,
    installedRow.slice(0, 220),
  );

  // 5. Explicit delete via confirmation; preserves user project sentinel.
  await page2.click(`[data-testid=model-delete-${MODEL_ID}]`);
  await page2.waitForSelector(`[data-testid=model-delete-confirm-${MODEL_ID}]`, { timeout: 10000 });
  const confirmText = ((await page2.textContent(`[data-testid=model-row-${MODEL_ID}]`)) || '').replace(/\s+/g, ' ');
  check(
    'delete requires explicit confirmation and explains saved projects keep embedded depth assets',
    confirmText.includes('Delete cached weights?') && confirmText.includes('Saved projects keep their depth assets'),
    confirmText.slice(0, 220),
  );
  await page2.click(`[data-testid=model-delete-confirm-${MODEL_ID}]`);
  await waitNotInstalled(page2);
  check(
    'confirmed delete removes only the cached model and preserves unrelated user project data',
    !existsSync(targetPath) &&
      !existsSync(partPath) &&
      Object.keys(JSON.parse(readFileSync(installedJsonPath, 'utf8')).models || {}).length === 0 &&
      readFileSync(sentinelProject).equals(sentinelBytes),
    `target=${existsSync(targetPath)} sentinel=${readFileSync(sentinelProject).equals(sentinelBytes)}`,
  );

  // 6. Corrupt partial with an invalid sidecar prefix hash must be discarded
  // before Range resume, instead of appending untrusted bytes; fresh download succeeds.
  const corruptPartial = Buffer.alloc(4096, 0x5a);
  writeFileSync(partPath, corruptPartial);
  const partialMetaPath = partPath + '.meta';
  writeFileSync(
    partialMetaPath,
    JSON.stringify({
      ExpectedSha256: MODEL_SHA,
      ExpectedBytes: MODEL_BYTES,
      VerifiedBytes: 4096,
      PrefixSha256: '0'.repeat(64),
    }),
  );
  await clickInstall(page2);
  await waitProgressBytes(page2, 1);
  await waitInstalled(page2, 240000);
  const retryLog = readFileSync(session.logPath, 'utf8');
  const retryDownloads = [...retryLog.matchAll(/model-downloaded file=([^\s]+) bytes=(\d+) resumedFrom=(\d+)/g)];
  const lastDownload = retryDownloads.at(-1);
  const retryResumedFrom = lastDownload ? Number(lastDownload[3]) : -1;
  const retryBytes = readFileSync(targetPath);
  evidence.observed.corruptPartialResumedFrom = retryResumedFrom;
  check(
    'corrupt partial/meta hash mismatch is discarded before network resume and fresh verified install succeeds',
    retryBytes.length === MODEL_BYTES &&
      sha(retryBytes) === MODEL_SHA &&
      retryResumedFrom === 0 &&
      !existsSync(partPath) &&
      !existsSync(partialMetaPath) &&
      existsSync(installedJsonPath),
    `bytes=${retryBytes.length} sha=${sha(retryBytes).slice(0, 12)} resumedFrom=${retryResumedFrom} meta=${existsSync(partialMetaPath)}`,
  );

  await close(session, 'final-installed');
  session = null;
  evidence.finishedAt = new Date().toISOString();
  evidence.summary = { total: checks.length, passed: checks.filter((c) => c.pass).length };
  mkdirSync(dirname(evidencePath), { recursive: true });
  writeFileSync(evidencePath, JSON.stringify(evidence, null, 2) + '\n');
  console.log(`live desktop model-manager test passed ${evidence.summary.passed}/${evidence.summary.total}; evidence ${evidencePath}`);
} catch (err) {
  evidence.finishedAt = new Date().toISOString();
  evidence.error = sanitize(err instanceof Error ? (err.stack ?? err.message) : String(err)).slice(0, 3200);
  evidence.summary = { total: checks.length, passed: checks.filter((c) => c.pass).length };
  mkdirSync(dirname(evidencePath), { recursive: true });
  writeFileSync(evidencePath, JSON.stringify(evidence, null, 2) + '\n');
  console.error(`LIVE MODEL MANAGER TEST FAILED: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
} finally {
  if (session) await close(session, 'cleanup');
}
