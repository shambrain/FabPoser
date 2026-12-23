// v0.9.2 live desktop Model Library test: actual built WebView2 desktop app,
// real pinned public model download from the registry URL, full-screen Model
// Library UI progress, explicit cancel, closing the library while a download
// continues, close/restart during download, ranged resume, SHA-256
// verification, integrity verification action, exact installed paths/storage,
// repeat state, corrupt-partial recovery, explicit deletion and user-data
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
const outDir = resolve(root, arg('out', join('tests', 'e2e-output', 'v092-model-download')));
const evidencePath = resolve(root, arg('evidence', join('docs', 'evidence', 'v092-live-desktop-model-download.json')));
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
const sentinelBytes = Buffer.from('FPOSBIN1 synthetic user project sentinel for model-library preservation test');
writeFileSync(sentinelProject, sentinelBytes);

const checks = [];
const evidence = {
  schemaVersion: 1,
  kind: 'fabposer-v092-live-desktop-model-download',
  startedAt: new Date().toISOString(),
  scopeNote:
    'Actual built FabPoser.Desktop.exe/WebView2 on the qualification host with isolated user data/model directories and real network access to the pinned public GitHub artifact. Not a clean-VM test; production installer signing is separate.',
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
    await page.waitForSelector('[data-testid=model-library]', { timeout: 15000 });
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
async function openModelLibrary(page, section) {
  if ((await page.locator('[data-testid=model-library]').count()) === 0) {
    await page.click('[data-testid=open-model-library]');
    await page.waitForSelector('[data-testid=model-library]', { timeout: 15000 });
  }
  if (section) {
    await page.click(`[data-testid=model-library-nav-${section}]`);
  }
}
async function cardStatus(page, id = MODEL_ID) {
  return (
    (await page
      .locator(`[data-testid=model-card-${id}]`)
      .getAttribute('data-status')
      .catch(() => '')) || ''
  );
}
async function waitCardStatus(page, status, timeoutMs = 240000, id = MODEL_ID) {
  await page.waitForFunction(
    ({ modelId, wanted }) => document.querySelector(`[data-testid="model-card-${modelId}"]`)?.getAttribute('data-status') === wanted,
    { modelId: id, wanted: status },
    { timeout: timeoutMs },
  );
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
      .evaluate((el) => Number(el.getAttribute('aria-valuenow') || 0))
      .catch(() => 0);
    if (value >= minBytes) return value;
    if (Date.now() - start > timeoutMs) return value;
    await wait(100);
  }
}

let session = null;
try {
  const partPath = join(modelsDir, `${MODEL_FILE}.part`);
  const targetPath = join(modelsDir, MODEL_FILE);
  const installedJsonPath = join(modelsDir, 'installed.json');

  // 1. First run -> full-screen Model Library on a fresh cache.
  session = await launch('first-run', { firstRun: true });
  const page = session.page;
  const libraryBox = await page.locator('[data-testid=model-library]').boundingBox();
  const windowSize = await page.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight }));
  check(
    'first-run dialog opens the full-screen Model Library on a fresh profile',
    Boolean(session.firstRunText) &&
      session.firstRunText.includes('no model is downloaded automatically') &&
      Boolean(libraryBox) &&
      Math.round(libraryBox.width) === windowSize.w &&
      Math.round(libraryBox.height) === windowSize.h,
    `${session.firstRunText.slice(0, 180)} library=${Math.round(libraryBox?.width || 0)}x${Math.round(libraryBox?.height || 0)}`,
  );
  await page.waitForSelector(`[data-testid=model-card-${MODEL_ID}]`, { timeout: 15000 });
  check(
    'fresh Model Library lists the real model as AVAILABLE to install',
    (await cardStatus(page)) === 'AVAILABLE' && (await page.locator(`[data-testid=model-install-${MODEL_ID}]`).count()) === 1,
    `status=${await cardStatus(page)}`,
  );

  // 2. Exact metadata in card + details (full revision/SHA-256/licences/URL).
  const initialCard = ((await page.textContent(`[data-testid=model-card-${MODEL_ID}]`)) || '').replace(/\s+/g, ' ');
  const sourceText = ((await page.textContent(`[data-testid=model-source-${MODEL_ID}]`)) || '').replace(/\s+/g, ' ');
  await page.click(`[data-testid=model-details-${MODEL_ID}]`);
  await page.waitForSelector(`[data-testid=model-detail-panel-${MODEL_ID}]`, { timeout: 10000 });
  const detailText = ((await page.textContent(`[data-testid=model-detail-panel-${MODEL_ID}]`)) || '').replace(/\s+/g, ' ');
  const shaText = ((await page.textContent(`[data-testid=model-sha-${MODEL_ID}-0]`)) || '').trim();
  const revisionText = ((await page.textContent(`[data-testid=model-revision-${MODEL_ID}]`)) || '').trim();
  const metaClauses = {
    id: initialCard.includes(MODEL_ID),
    available: initialCard.includes('AVAILABLE'),
    revisionCard: initialCard.includes(MODEL_REVISION),
    diskLabel: initialCard.includes('Disk preflight'),
    diskPreflight: initialCard.includes('79.3 MB free (47.3 MB model + 32 MB headroom)'),
    weightsLicense: initialCard.includes('Apache-2.0 (Depth Anything V2 Small weights)'),
    memoryEstimate: initialCard.includes('~1400 MB peak (estimate)'),
    source: sourceText.includes(MODEL_URL),
    shaFull: shaText.includes(MODEL_SHA),
    revisionDetail: revisionText.includes(MODEL_REVISION),
    detailCodeLicense: detailText.includes('MIT (Tiefling)'),
    detailWeightsLicense: detailText.includes('Apache-2.0 (Depth Anything V2 Small weights)'),
    detailUrl: detailText.includes(MODEL_URL),
  };
  check(
    'Model Library shows exact id, full revision, full SHA-256, licences, source URL, disk preflight and memory estimate',
    Object.values(metaClauses).every(Boolean),
    JSON.stringify(metaClauses) + ' card=' + initialCard.slice(0, 600) + ' detail=' + detailText.slice(0, 600),
  );
  evidence.observed.initialCard = initialCard;
  evidence.observed.detailSha256 = shaText;
  evidence.observed.detailRevision = revisionText;

  // 3. Start real download; progress + concurrent install disabled.
  await clickInstall(page);
  const progress1 = await waitProgressBytes(page, 1);
  const otherInstall = page.locator('[data-testid=model-install-da3-small-onnx]');
  const otherCount = await otherInstall.count();
  const otherDisabled = otherCount === 1 && (await otherInstall.isDisabled());
  const cancelVisible = (await page.locator(`[data-testid=model-cancel-${MODEL_ID}]`).count()) === 1;
  const bannerText = ((await page.textContent('[data-testid=model-library-active-banner]')) || '').replace(/\s+/g, ' ');
  check(
    'real network download starts from the Model Library with progress, active banner and disabled concurrent install',
    progress1 >= 1 &&
      otherCount === 1 &&
      otherDisabled &&
      cancelVisible &&
      bannerText.includes('Closing the Model Library will not cancel it'),
    `progressBytes=${progress1} otherCount=${otherCount} otherInstallDisabled=${otherDisabled} cancelVisible=${cancelVisible}`,
  );

  // 4. Closing the Model Library during an active download must NOT cancel it.
  await page.click('[data-testid=model-library-back]');
  await page.waitForSelector('[data-testid=model-library]', { state: 'detached', timeout: 10000 });
  await page.waitForSelector('[data-testid=background-download-indicator]', { timeout: 10000 });
  const indicatorText = ((await page.textContent('[data-testid=background-download-indicator]')) || '').replace(/\s+/g, ' ');
  await wait(700);
  const backgroundStillRunning = (await page.locator('[data-testid=background-download-indicator]').count()) === 1;
  await page.click('[data-testid=background-download-open]');
  await page.waitForSelector('[data-testid=model-library]', { timeout: 10000 });
  await page.waitForSelector(`[data-testid=model-cancel-${MODEL_ID}]`, { timeout: 10000 });
  const progressAfterReopen = await waitProgressBytes(page, 1);
  check(
    'closing the Model Library leaves the download running in the background and reopening resumes live status',
    backgroundStillRunning &&
      indicatorText.includes('Depth Anything V2 Small FP16') &&
      progressAfterReopen >= progress1 &&
      !existsSync(installedJsonPath),
    `indicator=${indicatorText.slice(0, 120)} progressBefore=${progress1} afterReopen=${progressAfterReopen}`,
  );
  evidence.observed.progressBeforeHide = progress1;
  evidence.observed.progressAfterReopen = progressAfterReopen;

  // 5. UI cancel stops the real download and keeps a bounded partial file.
  await page.click(`[data-testid=model-cancel-${MODEL_ID}]`);
  await page.waitForFunction(
    (id) => (document.querySelector(`[data-testid="model-error-${id}"]`)?.textContent || '').toLowerCase().includes('cancel'),
    MODEL_ID,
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

  // 6. Restart the application during an active download (native cancel keeps partial).
  await page.click(`[data-testid=model-retry-${MODEL_ID}]`);
  await page.waitForSelector(`[data-testid=model-cancel-${MODEL_ID}]`, { timeout: 15000 });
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

  // 7. Relaunch, resume via Range, verify SHA/size and installed.json.
  session = await launch('resume');
  const page2 = session.page;
  await openModelLibrary(page2, 'installed');
  await page2.waitForFunction(
    () =>
      (document.querySelector('[data-testid="model-library-section-installed"]')?.textContent || '').includes('No models match this view'),
    null,
    { timeout: 15000 },
  );
  const installedCardsBefore = await page2.locator('[data-testid^="model-card-"]').count();
  check(
    'fresh relaunch shows no installed models before any install finishes',
    installedCardsBefore === 0,
    'installedCards=' + installedCardsBefore,
  );
  await page2.click('[data-testid=model-library-nav-available]');
  await page2.waitForSelector(`[data-testid=model-card-${MODEL_ID}]`, { timeout: 15000 });
  check(
    'partial download is discoverable in the Model Library as PARTIAL / RESUMABLE',
    (await cardStatus(page2)) === 'PARTIAL / RESUMABLE',
    `status=${await cardStatus(page2)}`,
  );
  await clickInstall(page2);
  await waitCardStatus(page2, 'INSTALLED', 240000);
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

  // 8. Installed state, exact path, verify action and storage page.
  const installedCard = ((await page2.textContent(`[data-testid=model-card-${MODEL_ID}]`)) || '').replace(/\s+/g, ' ');
  await page2.waitForSelector(`[data-testid=model-detail-panel-${MODEL_ID}]`, { timeout: 10000 });
  const installedPathText = ((await page2.textContent(`[data-testid=installed-path-${MODEL_ID}-0]`)) || '').trim();
  check(
    'installed model shows INSTALLED state, exact installed path, Verify action and no duplicate install',
    installedCard.includes('INSTALLED') &&
      installedPathText.includes(targetPath) &&
      (await page2.locator(`[data-testid=model-install-${MODEL_ID}]`).count()) === 0 &&
      (await page2.locator(`[data-testid=model-verify-${MODEL_ID}]`).count()) === 1 &&
      (await page2.locator(`[data-testid=model-delete-${MODEL_ID}]`).count()) === 1,
    `${installedCard.slice(0, 180)} | path=${installedPathText}`,
  );
  evidence.observed.installedPath = sanitize(installedPathText);

  await page2.click(`[data-testid=model-verify-${MODEL_ID}]`);
  await page2.waitForSelector(`[data-testid=model-verify-result-card-${MODEL_ID}]`, { timeout: 30000 });
  const verifyText = ((await page2.textContent(`[data-testid=model-verify-result-card-${MODEL_ID}]`)) || '').replace(/\s+/g, ' ');
  check(
    'Verify installation recomputes SHA-256/size and reports integrity verified on the real file',
    verifyText.includes('Integrity verified') && verifyText.includes('1 file(s) match pinned SHA-256 and sizes'),
    verifyText.slice(0, 160),
  );
  evidence.observed.verifyText = verifyText;

  await page2.click('[data-testid=model-library-nav-storage]');
  await page2.waitForSelector('[data-testid=model-library-storage-root]', { timeout: 10000 });
  const storageRoot = ((await page2.textContent('[data-testid=model-library-storage-root]')) || '').trim();
  const storageManifest = ((await page2.textContent('[data-testid=model-library-storage-manifest]')) || '').trim();
  const storageText = ((await page2.textContent('[data-testid=model-library-section-storage]')) || '').replace(/\s+/g, ' ');
  const storageButtons = await page2
    .locator('[data-testid=model-library-section-storage] button')
    .evaluateAll((buttons) => buttons.map((button) => (button.textContent || '').trim()));
  const fakeMoveButtons = storageButtons.filter((label) => /browse|move/i.test(label));
  check(
    'Storage & Paths shows exact host-reported cache root, installed file path, manifest and restart-only relocation without fake Browse/Move',
    storageRoot === modelsDir &&
      storageManifest === installedJsonPath &&
      storageText.includes(targetPath) &&
      storageText.includes('Restart-time configuration only in v0.9.2') &&
      storageText.includes('No fake Browse or Move control is offered') &&
      storageText.includes('Default path') &&
      storageText.includes(dataDir) &&
      fakeMoveButtons.length === 0,
    `root=${storageRoot} manifest=${storageManifest} fakeMove=${fakeMoveButtons.join(',')}`,
  );
  evidence.observed.storageRoot = sanitize(storageRoot);
  evidence.observed.storageManifest = sanitize(storageManifest);
  evidence.observed.storageButtons = storageButtons;

  await page2.click('[data-testid=model-library-nav-installed]');
  await page2.waitForSelector(`[data-testid=model-card-${MODEL_ID}]`, { timeout: 10000 });

  // 9. Explicit delete via confirmation; cancel first, then confirm; preserve sentinel.
  await page2.click(`[data-testid=model-delete-${MODEL_ID}]`);
  await page2.waitForSelector('[data-testid=model-delete-dialog]', { timeout: 10000 });
  const confirmText = ((await page2.textContent('[data-testid=model-delete-dialog]')) || '').replace(/\s+/g, ' ');
  check(
    'delete requires explicit confirmation, shows exact paths and explains saved projects keep embedded assets',
    confirmText.includes('Delete Depth Anything V2 Small FP16?') &&
      confirmText.includes('Saved FabPoser projects keep their embedded source, depth and scene assets and are not modified.') &&
      confirmText.includes(modelsDir) &&
      confirmText.includes(targetPath),
    confirmText.slice(0, 220),
  );
  await page2.click('[data-testid=model-delete-cancel]');
  await page2.waitForSelector('[data-testid=model-delete-dialog]', { state: 'detached', timeout: 10000 });
  const survivedCancel = existsSync(targetPath) && (await cardStatus(page2)) === 'INSTALLED';
  evidence.observed.modelCardBeforeDelete = installedCard;
  await page2.click(`[data-testid=model-delete-${MODEL_ID}]`);
  await page2.waitForSelector('[data-testid=model-delete-confirm]', { timeout: 10000 });
  await page2.click('[data-testid=model-delete-confirm]');
  await page2.waitForSelector(`[data-testid=model-card-${MODEL_ID}]`, { state: 'detached', timeout: 20000 });
  const installedAfterDelete = JSON.parse(readFileSync(installedJsonPath, 'utf8'));
  check(
    'confirmed delete removes only cached model files after a cancelled confirmation preserved them',
    survivedCancel &&
      !existsSync(targetPath) &&
      Object.keys(installedAfterDelete.models || {}).length === 0 &&
      existsSync(sentinelProject) &&
      readFileSync(sentinelProject).equals(sentinelBytes),
    `cancelPreserved=${survivedCancel} models=${Object.keys(installedAfterDelete.models || {}).join(',')} sentinel=${readFileSync(sentinelProject).equals(sentinelBytes)}`,
  );

  // 10. Corrupt partial with an invalid sidecar prefix hash must be discarded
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
  await page2.click('[data-testid=model-library-nav-available]');
  await page2.waitForSelector(`[data-testid=model-card-${MODEL_ID}]`, { timeout: 10000 });
  await clickInstall(page2);
  await waitProgressBytes(page2, 1);
  await waitCardStatus(page2, 'INSTALLED', 240000);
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
  console.log(`live desktop Model Library test passed ${evidence.summary.passed}/${evidence.summary.total}; evidence ${evidencePath}`);
} catch (err) {
  evidence.finishedAt = new Date().toISOString();
  evidence.error = sanitize(err instanceof Error ? (err.stack ?? err.message) : String(err)).slice(0, 3200);
  evidence.summary = { total: checks.length, passed: checks.filter((c) => c.pass).length };
  mkdirSync(dirname(evidencePath), { recursive: true });
  writeFileSync(evidencePath, JSON.stringify(evidence, null, 2) + '\n');
  console.error(`LIVE MODEL LIBRARY TEST FAILED: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
} finally {
  if (session) await close(session, 'cleanup');
}
