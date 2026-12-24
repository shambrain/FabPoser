// v0.9 desktop validation: first-run setup, hardware info, user model cache
// interception/deletion, manual editing without a model, binary save, relaunch
// and project reopen. Uses the actual built FabPoser.Desktop.exe/WebView2.
import { chromium } from 'playwright-core';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'tests', 'e2e-output', 'v09-desktop');
const evidencePath = join(root, 'docs', 'evidence', 'v092-desktop-first-run.json');
const sourceFixture = join(root, 'tests', 'fixtures', 'generated', 'synthetic-character.png');
const packageVersion = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
const exe = join(root, 'desktop', 'FabPoser.Desktop', 'bin', 'Release', 'net10.0-windows', 'FabPoser.Desktop.exe');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const sanitize = (text) =>
  String(text || '')
    .split(root)
    .join('<repo>')
    .replace(/[A-Za-z]:\\Users\\[^\\\s"']+/gi, '<user>')
    .replace(/[A-Za-z]:\/Users\/[^/\s"']+/gi, '<user>');
if (!existsSync(sourceFixture)) throw new Error(`Missing fixture: ${sourceFixture}`);
rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });
const dataDir = join(outDir, 'data');
const modelsDir = join(outDir, 'models');
const projectsDir = join(dataDir, 'Projects');
mkdirSync(modelsDir, { recursive: true });
mkdirSync(projectsDir, { recursive: true });

const sentinelProject = join(projectsDir, 'keep-user-project.fabposer');
const sentinelBytes = Buffer.from('user project sentinel - must survive model deletion and app close');
writeFileSync(sentinelProject, sentinelBytes);
const catalog = JSON.parse(readFileSync(join(root, 'desktop', 'FabPoser.Desktop', 'model-catalog.json'), 'utf8'));
const pinnedQuant = catalog.models['da2-vits-quant'];
const quantFile = pinnedQuant.files[0];
const dummyModel = Buffer.from('dummy model bytes for cache deletion test');
writeFileSync(join(modelsDir, quantFile.file), dummyModel);
writeFileSync(
  join(modelsDir, 'installed.json'),
  JSON.stringify(
    {
      generatedAt: new Date().toISOString(),
      models: {
        'da2-vits-quant': {
          revision: pinnedQuant.revision,
          files: [
            {
              file: quantFile.file,
              bytes: quantFile.bytes,
              sha256: quantFile.sha256,
            },
          ],
          installedAt: new Date().toISOString(),
        },
      },
    },
    null,
    2,
  ),
);
const smokeProject = join(outDir, 'v09-saved.fabposer');
const servedSource = '__v09_source.png';
const servedSaved = '__v09_saved.fabposer';
copyFileSync(sourceFixture, join(root, 'dist', servedSource));

const checks = [];
const evidence = {
  startedAt: new Date().toISOString(),
  kind: 'fabposer-v092-desktop-first-run-manual-workflow',
  scopeNote:
    'Actual built FabPoser.Desktop.exe/WebView2 on this Windows host with isolated user data and model directories. Clean-machine and second-PC validation are separate pending items.',
  checks,
  data: {},
};
const check = (name, pass, detail = '') => {
  checks.push({ name, pass: Boolean(pass), detail: sanitize(String(detail)).slice(0, 450) });
  console.log(`${pass ? 'ok  ' : 'FAIL'} ${name}${detail ? ' - ' + sanitize(String(detail)).slice(0, 240) : ''}`);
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
async function launchDesktop(label) {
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
      ...(label === 'first-launch' ? [`--smoke-project-save-path=${smokeProject}`] : []),
    ],
    { stdio: 'ignore' },
  );
  if (!(await waitHttpReady(port))) throw new Error('Desktop CDP did not open');
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`, { timeout: 120000 });
  const ctx = browser.contexts()[0];
  let page = null;
  for (let i = 0; i < 200 && !page; i++) {
    page = ctx.pages().find((p) => p.url().includes('fabposer.local'));
    if (!page) await wait(400);
  }
  if (!page) throw new Error('FabPoser desktop page not found');
  page.setDefaultTimeout(120000);
  return { proc, browser, page, logPath };
}
async function closeDesktop(session, label) {
  try {
    await session.page?.evaluate(() => window.close());
  } catch {}
  try {
    session.browser?.disconnect?.();
  } catch {}
  // Give WebView2 a moment to close gracefully and flush localStorage before fallback termination.
  await wait(2500);
  try {
    spawnSync('taskkill', ['/PID', String(session.proc?.pid || 0), '/T', '/F'], { encoding: 'utf8', timeout: 15000 });
  } catch {}
  await wait(500);
  evidence.data[`${label}LogTail`] = sanitize(readFileSync(session.logPath, 'utf8')).slice(-1500);
}

let first;
let second;
try {
  first = await launchDesktop('first-launch');
  const { page } = first;
  await page.waitForSelector('[data-testid=first-run-dialog]', { timeout: 60000 });
  const firstRun = await page.evaluate(() => ({
    text: (document.querySelector('[data-testid="first-run-dialog"]')?.textContent || '').replace(/\s+/g, ' '),
    components: (document.querySelector('[data-testid="first-run-components"]')?.textContent || '').replace(/\s+/g, ' '),
    hardware: (document.querySelector('[data-testid="first-run-hardware"]')?.textContent || '').replace(/\s+/g, ' '),
    ai: (document.querySelector('[data-testid="first-run-ai-status"]')?.textContent || '').replace(/\s+/g, ' '),
    profiles: Array.from(document.querySelectorAll('[data-testid^="first-run-profile-"]')).map((el) => el.textContent || ''),
  }));
  check(
    'first run shows component checks, app version and desktop host/WebView2 status',
    firstRun.components.includes(packageVersion) &&
      firstRun.components.includes('Native Windows host bridge ready') &&
      /WebView2|\d+\.\d+\.\d+\.\d+/.test(firstRun.components) &&
      firstRun.components.includes('integrated models installed'),
    firstRun.components.slice(0, 280),
  );
  check(
    'first run reports OS/CPU/RAM/GPU and capability profiles without claiming unvalidated GPU acceleration',
    firstRun.hardware.includes('Windows') &&
      firstRun.hardware.includes('CPU') &&
      firstRun.hardware.includes('Memory') &&
      firstRun.hardware.includes('GPU') &&
      firstRun.profiles.length > 0 &&
      !/NVIDIA GPU \(validated\)|AMD GPU \(validated\)|Intel GPU \(validated\)/.test(firstRun.profiles.join(' ')),
    `profiles=${firstRun.profiles.join(',')} ai=${firstRun.ai}`,
  );
  check(
    'first run offers manual/CPU continuation and explicit Model Library path',
    firstRun.text.includes('Continue in manual / CPU mode') &&
      firstRun.text.includes('Open Model Library') &&
      firstRun.text.includes('no model is downloaded automatically'),
    firstRun.ai.slice(0, 220),
  );
  evidence.data.firstRun = firstRun;

  await page.click('[data-testid=first-run-continue]');
  await page.waitForSelector('[data-testid=first-run-dialog]', { state: 'detached', timeout: 15000 });
  const dismissed = await page.evaluate(() => window.localStorage.getItem('fabposer-first-run-v090'));
  check('continuing manual mode dismisses first run and persists onboarding completion', dismissed === '1', String(dismissed));

  // Model Library reflects models served from the separate user cache.
  await page.click('[data-testid=open-model-library]');
  await page.waitForSelector('[data-testid=model-library]', { timeout: 15000 });
  await page.click('[data-testid=model-library-nav-installed]');
  await page.waitForSelector('[data-testid=model-card-da2-vits-quant]', { timeout: 15000 });
  await page.waitForSelector('[data-testid=model-detail-panel-da2-vits-quant]', { timeout: 15000 });
  await page.waitForSelector('[data-testid=installed-path-da2-vits-quant-0]', { timeout: 15000 });
  const modelRow = ((await page.textContent('[data-testid="model-card-da2-vits-quant"]')) || '').replace(/\s+/g, ' ');
  const modelLibraryText = ((await page.textContent('[data-testid="model-library"]')) || '').replace(/\s+/g, ' ');
  check(
    'Model Library serves user-cache installed.json and shows revision, size, checksum and paths',
    modelRow.includes('INSTALLED') &&
      /Revision/i.test(modelRow) &&
      /MB|GB/.test(modelRow) &&
      modelLibraryText.includes('SHA-256') &&
      modelLibraryText.includes('depthanythingv2-vits-dynamic-quant.onnx') &&
      modelLibraryText.includes(modelsDir),
    modelRow.slice(0, 300),
  );
  await page.click('[data-testid=model-library-nav-available]');
  check(
    'Model Library exposes explicit verified install actions for missing desktop models',
    (await page.locator('[data-testid=model-install-da3-small-onnx]').count()) === 1 &&
      (await page.locator('[data-testid=model-install-da2-vits-quant]').count()) === 0,
  );

  await page.click('[data-testid=model-library-nav-installed]');
  await page.waitForSelector('[data-testid=model-card-da2-vits-quant]');
  await page.click('[data-testid=model-delete-da2-vits-quant]');
  await page.waitForSelector('[data-testid=model-delete-dialog]', { timeout: 10000 });
  const confirmText = ((await page.textContent('[data-testid="model-delete-dialog"]')) || '').replace(/\s+/g, ' ');
  check(
    'model deletion requires explicit confirmation and explains saved projects keep embedded assets',
    confirmText.includes('Delete Depth Anything V2 Small (quantized dynamic)?') &&
      confirmText.includes('Saved FabPoser projects keep their embedded source, depth and scene assets and are not modified.') &&
      confirmText.includes(modelsDir),
    confirmText.slice(0, 240),
  );
  evidence.data.modelRowBeforeDelete = modelRow;
  await page.click('[data-testid=model-delete-confirm]');
  await page.waitForSelector('[data-testid=model-card-da2-vits-quant]', { state: 'detached', timeout: 20000 });
  const installedAfterDelete = JSON.parse(readFileSync(join(modelsDir, 'installed.json'), 'utf8'));
  check(
    'confirmed delete removes only cached model files and preserves unrelated user project data',
    !existsSync(join(modelsDir, quantFile.file)) &&
      Object.keys(installedAfterDelete.models || {}).length === 0 &&
      existsSync(sentinelProject) &&
      readFileSync(sentinelProject).equals(sentinelBytes),
    `models=${Object.keys(installedAfterDelete.models || {}).join(',')} sentinel=${readFileSync(sentinelProject, 'utf8').slice(0, 20)}`,
  );
  await page.click('[data-testid=model-library-back]');
  await page.waitForSelector('[data-testid=model-library]', { state: 'detached' });

  // Manual editing workflow without any installed model.
  const sourceBytes = readFileSync(sourceFixture);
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
    },
    { url: `https://fabposer.local/${servedSource}`, name: 'synthetic-character.png' },
  );
  await page.waitForFunction(
    () => (document.querySelector('[data-testid="source-name"]')?.textContent || '').includes('synthetic-character.png'),
    null,
    { timeout: 60000 },
  );
  const sourceMeta = ((await page.textContent('[data-testid="source-meta"]')) || '').replace(/\s+/g, ' ');
  check(
    'manual workflow imports and displays an image without a model or supported GPU',
    sourceMeta.includes('512') && sourceMeta.includes('PNG') && !(await page.locator('[data-testid=first-run-dialog]').count()),
    sourceMeta.slice(0, 200),
  );
  await page.click('[data-testid=mode-layers]');
  await page.waitForSelector('[data-testid=layer-tree]', { timeout: 30000 });
  check(
    'manual layer workspace remains usable when automatic depth model is unavailable',
    (await page.locator('[data-testid=layer-row-source]').count()) === 1,
  );
  await page.click('[data-testid=save-btn]');
  await page.waitForFunction(
    () => (document.querySelector('[data-testid="toast"]')?.textContent || '').includes('saved atomically'),
    null,
    { timeout: 60000 },
  );
  const saved = readFileSync(smokeProject);
  evidence.data.savedProject = { bytes: saved.length, magic: saved.subarray(0, 8).toString('ascii'), sourceSha256: sha(sourceBytes) };
  check(
    'manual-mode project saves through native streaming endpoint as a binary container',
    saved.subarray(0, 8).toString('ascii') === 'FPOSBIN1' && saved.length > 1000,
    JSON.stringify(evidence.data.savedProject),
  );
  await closeDesktop(first, 'first-launch');
  first = null;

  // Relaunch with the same user data: onboarding does not reappear; saved project reopens.
  second = await launchDesktop('second-launch');
  const page2 = second.page;
  await page2.waitForSelector('[data-testid=empty-dropzone]', { timeout: 60000 });
  await wait(1200);
  const relaunchState = await page2.evaluate(() => ({
    dialog: Boolean(document.querySelector('[data-testid="first-run-dialog"]')),
    flag: window.localStorage.getItem('fabposer-first-run-v090'),
  }));
  check(
    'relaunch skips first-run dialog because onboarding flag is persisted in user data',
    relaunchState.dialog === false && relaunchState.flag === '1',
    JSON.stringify(relaunchState),
  );
  copyFileSync(smokeProject, join(root, 'dist', servedSaved));
  await page2.evaluate(
    async ({ url, name }) => {
      const resp = await fetch(url, { cache: 'no-store' });
      const blob = await resp.blob();
      const file = new File([blob], name, { type: 'application/octet-stream' });
      const dt = new DataTransfer();
      dt.items.add(file);
      const input = document.querySelector('[data-testid=project-file-input]');
      input.files = dt.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    },
    { url: `https://fabposer.local/${servedSaved}`, name: 'v09-saved.fabposer' },
  );
  await page2.waitForFunction(
    () => (document.querySelector('[data-testid="toast"]')?.textContent || '').includes('Project reopened'),
    null,
    { timeout: 60000 },
  );
  await page2.click('[data-testid=mode-layers]');
  await page2.waitForSelector('[data-testid=layer-tree]', { timeout: 30000 });
  check(
    'saved manual project reopens after desktop relaunch with source restored',
    (await page2.locator('[data-testid=layer-row-source]').count()) === 1 &&
      existsSync(sentinelProject) &&
      readFileSync(sentinelProject).equals(sentinelBytes),
  );
  await closeDesktop(second, 'second-launch');
  second = null;

  evidence.finishedAt = new Date().toISOString();
  evidence.summary = { total: checks.length, passed: checks.filter((c) => c.pass).length };
  writeFileSync(evidencePath, JSON.stringify(evidence, null, 2) + '\n');
  console.log(`desktop first-run/manual validation passed ${evidence.summary.passed}/${evidence.summary.total}; evidence ${evidencePath}`);
} catch (err) {
  evidence.finishedAt = new Date().toISOString();
  evidence.error = sanitize(err instanceof Error ? (err.stack ?? err.message) : String(err)).slice(0, 2500);
  evidence.summary = { total: checks.length, passed: checks.filter((c) => c.pass).length };
  writeFileSync(evidencePath, JSON.stringify(evidence, null, 2) + '\n');
  console.error(`DESKTOP V09 VALIDATION FAILED: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
} finally {
  if (first) await closeDesktop(first, 'first-launch');
  if (second) await closeDesktop(second, 'second-launch');
  rmSync(join(root, 'dist', servedSource), { force: true });
  rmSync(join(root, 'dist', servedSaved), { force: true });
}
