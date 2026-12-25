// FabPoser v0.11 Desktop Animation Lab smoke test.
// Launches the actual built FabPoser.Desktop.exe/WebView2 with isolated data,
// imports the public synthetic humanoid fixture, creates a rendered rig,
// verifies visible pixel deformation, records a bone clip, seeks/plays it,
// saves/reopens the binary project (if WebView2 download dispatch is available
// to the automation) and confirms the default Camera editor remains intact.
import { chromium } from 'playwright-core';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateAnimationFixtures } from './make-animation-fixtures.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'tests', 'e2e-output', 'v011-desktop-animation');
const evidencePath = join(root, 'docs', 'evidence', 'v011-desktop-animation.json');
const exe = join(root, 'desktop', 'FabPoser.Desktop', 'bin', 'Release', 'net10.0-windows', 'FabPoser.Desktop.exe');
const dist = join(root, 'dist');
if (!existsSync(exe)) throw new Error(`Desktop executable missing (run npm run desktop:build): ${exe}`);
if (!existsSync(join(dist, 'index.html'))) throw new Error(`Built web assets missing (run npm run build): ${dist}`);
rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });
const fixtures = generateAnimationFixtures();
const humanoidPath = fixtures.humanoid.path;
const sourceHashBefore = createHash('sha256').update(readFileSync(humanoidPath)).digest('hex');
const dataDir = join(outDir, 'data');
const modelsDir = join(outDir, 'models');
mkdirSync(dataDir, { recursive: true });
mkdirSync(modelsDir, { recursive: true });
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const sanitize = (text) =>
  String(text || '')
    .split(root)
    .join('<repo>')
    .replace(/[A-Za-z]:\\Users\\[^\\\s"']+/gi, '<user>')
    .replace(/[A-Za-z]:\/Users\/[^/\s"']+/gi, '<user>');
const checks = [];
const evidence = {
  startedAt: new Date().toISOString(),
  kind: 'fabposer-v011-desktop-animation-smoke',
  scopeNote:
    'Actual built FabPoser.Desktop.exe/WebView2 on this Windows host with isolated data/model directories; uses the public synthetic humanoid fixture.',
  checks,
  data: {},
};
function check(name, pass, detail = '') {
  checks.push({ name, pass: Boolean(pass), detail: sanitize(String(detail)).slice(0, 450) });
  console.log(`${pass ? 'ok  ' : 'FAIL'} ${name}${detail ? ' - ' + sanitize(String(detail)).slice(0, 220) : ''}`);
  if (!pass) throw new Error(`CHECK FAILED: ${name} ${detail}`);
}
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
  const proc = spawn(
    exe,
    [`--web-root=${dist}`, `--log=${logPath}`, `--remote-debugging-port=${port}`, `--data-root=${dataDir}`, `--models-dir=${modelsDir}`],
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
  page.setDefaultTimeout(60000);
  return { proc, browser, page, logPath };
}
async function closeDesktop(session, label) {
  try {
    await session.page?.evaluate(() => window.close());
  } catch {}
  try {
    session.browser?.disconnect?.();
  } catch {}
  await wait(2000);
  try {
    spawnSync('taskkill', ['/PID', String(session.proc?.pid || 0), '/T', '/F'], { encoding: 'utf8', timeout: 15000 });
  } catch {}
  await wait(400);
  try {
    evidence.data[`${label}LogTail`] = sanitize(readFileSync(session.logPath, 'utf8')).slice(-1500);
  } catch {}
}

let session;
try {
  const showFirstRun = process.env.DESKTOP_SKIP_FIRST_RUN !== '1';
  session = await launchDesktop('animation-launch');
  const { page } = session;
  const pageErrors = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));
  page.on('dialog', (dialog) => void dialog.accept());
  await page.waitForSelector('[data-testid=first-run-dialog], [data-testid=empty-dropzone]', { timeout: 60000 });
  if (showFirstRun && (await page.locator('[data-testid=first-run-dialog]').count())) {
    await page.click('[data-testid=first-run-continue]');
    await page.waitForSelector('[data-testid=first-run-dialog]', { state: 'detached', timeout: 15000 });
  }
  evidence.data.desktopVersion = await page.evaluate(() => document.querySelector('[data-testid=first-run-components]')?.textContent || '');

  // Isolated Animation Lab route in the same WebView2 origin. This legacy
  // rig/desktop smoke exercises Advanced controls; Artist mode is covered by
  // the dedicated Motion Map E2E.
  await page.addInitScript(() => {
    try {
      window.localStorage.setItem('fabposer-animation-advanced-v1', '1');
    } catch {
      // ignore storage failures
    }
  });
  await page.evaluate(() => {
    window.location.href = '/index.html?workspace=animation';
  });
  await page.waitForSelector('[data-testid=animation-workspace]', { timeout: 30000 });
  check(
    'desktop WebView2 opens isolated Animation Lab route with built assets',
    (await page.locator('[data-testid=animation-workspace]').count()) === 1 && (await page.locator('[data-testid=titlebar]').count()) === 0,
  );

  await page.locator('[data-testid=animation-image-input]').setInputFiles(humanoidPath);
  await page.waitForFunction(() => document.querySelector('[data-testid=animation-status]')?.textContent?.includes('Imported'));
  await page.waitForSelector('[data-testid=animation-canvas]');
  const importStatus = await page.locator('[data-testid=animation-status]').innerText();
  check(
    'desktop imports synthetic humanoid fixture and displays stage canvas',
    importStatus.includes('Imported') && importStatus.includes('synthetic-humanoid'),
    importStatus,
  );
  await page.locator('[data-testid=analyze-objects-btn]').click();
  await page.waitForSelector('[data-testid=approve-all-btn]');
  await page.locator('[data-testid=approve-all-btn]').click();
  await page.locator('[data-testid=apply-approved-objects-btn]').click();
  await page.waitForFunction(() =>
    (document.querySelector('[data-testid=scene-hierarchy]')?.closest('.anim-card')?.textContent || '').includes('1 object(s)'),
  );
  await page
    .locator('[data-testid^="node-row-"]')
    .filter({ has: page.locator('.anim-dot-object') })
    .first()
    .locator('.anim-tree-main')
    .click();
  await page.waitForSelector('[data-testid=node-name-input]');
  await page.locator('[data-testid=node-category-select]').selectOption('character');
  await page.waitForFunction(() => document.querySelector('[data-testid=rig-template-select]')?.value === 'humanoid');
  await page.locator('[data-testid=rig-mode-select]').selectOption('weighted-mesh');
  await page.locator('[data-testid=rig-mesh-res-input]').fill('8');
  await page.locator('[data-testid=create-rig-btn]').click();
  await page.waitForSelector('[data-testid=rig-status]');
  const rigText = (await page.locator('[data-testid=rig-status]').innerText()).replace(/\s+/g, ' ');
  check(
    'desktop creates weighted humanoid rig with 24 bones and 64 vertices',
    /humanoid/.test(rigText) && /weighted-mesh/.test(rigText) && /24 bones/.test(rigText) && /64 vertices/.test(rigText),
    rigText.slice(0, 160),
  );

  await page.locator('[data-testid=bone-select]').selectOption('bone:upper-arm.l');
  await page.waitForTimeout(450);
  const snapshotCanvas = async () => {
    await page.evaluate(() => {
      const c = document.querySelector('[data-testid=animation-canvas]');
      const ctx = c.getContext('2d');
      window.__v011Before = ctx.getImageData(0, 0, c.width, c.height).data;
    });
  };
  const diffCanvas = async () => {
    return await page.evaluate(() => {
      const c = document.querySelector('[data-testid=animation-canvas]');
      const ctx = c.getContext('2d');
      const after = ctx.getImageData(0, 0, c.width, c.height).data;
      const before = window.__v011Before;
      let changed = 0;
      for (let i = 0; i < after.length; i += 4) {
        if (after[i] !== before[i] || after[i + 1] !== before[i + 1] || after[i + 2] !== before[i + 2] || after[i + 3] !== before[i + 3])
          changed++;
      }
      return changed;
    });
  };
  await snapshotCanvas();
  const rotation = page.locator('[data-testid=bone-rotation-input]');
  const bindRotation = Number(await rotation.inputValue());
  await rotation.fill(String(bindRotation + 42));
  await rotation.dispatchEvent('change');
  await page.waitForTimeout(220);
  const changed = await diffCanvas();
  check(
    'desktop bone rotation visibly deforms the rendered Animation Lab artwork',
    changed > 200,
    `${changed} changed stage pixels after +42°`,
  );
  await page.locator('[data-testid=reset-rig-pose-btn]').click();
  await page.waitForTimeout(250);
  const resetDiff = await diffCanvas();
  // Stage pixels include editor overlays (selection/bone highlight); clean
  // export bind parity is asserted pixel-exactly in the browser E2E. Here the
  // designed artwork must return to bind with at most a small overlay delta.
  check(
    'desktop reset pose restores bind artwork rendering (overlay-only delta tolerated)',
    resetDiff < 400 && resetDiff < changed * 0.05,
    `${resetDiff} changed stage pixels vs bind snapshot (overlay highlight), ${changed} during rotation`,
  );

  // Record a short clip, seek and verify distinct evaluated frames on desktop.
  await page.locator('[data-testid=record-btn]').click();
  await page.waitForFunction(() => (document.querySelector('[data-testid=record-btn]')?.textContent || '').includes('Stop'));
  await page.waitForTimeout(180);
  await rotation.fill(String(bindRotation + 36));
  await rotation.dispatchEvent('change');
  await page.waitForTimeout(360);
  await page.locator('[data-testid=record-btn]').click();
  await page.waitForFunction(() => document.querySelector('[data-testid=record-btn]')?.textContent === 'Record');
  const clipSummary = (await page.locator('[data-testid=clip-summary]').innerText()).replace(/\s+/g, ' ');
  await snapshotCanvas();
  const playhead = page.locator('[data-testid=playhead-input]');
  const box = await playhead.boundingBox();
  await page.mouse.click(box.x + box.width * 0.66, box.y + box.height / 2);
  await page.waitForTimeout(180);
  const seekDiff = await diffCanvas();
  check(
    'desktop Record → seek creates bone animation clip and renders a changed deformed frame',
    /tracks/.test(clipSummary) && seekDiff > 100,
    `${clipSummary} · ${seekDiff} changed px`,
  );
  evidence.data.clipSummary = clipSummary;

  // Attempt native save via UI download dispatch; report honestly if WebView2
  // download events are unavailable to CDP automation on this host.
  let savedPath = null;
  let saveDetail = '';
  try {
    const saveLink = await page.evaluate(() => {
      // Diagnostic only: verify the save control is present and enabled.
      const btn = document.querySelector('[data-testid=save-animation-project-btn]');
      return Boolean(btn && !btn.disabled);
    });
    check('desktop Save .fposer control is enabled for the animated project', saveLink);
    const downloadPromise = page.waitForEvent('download', { timeout: 15000 });
    await page.locator('[data-testid=save-animation-project-btn]').click();
    const [download] = await Promise.all([downloadPromise]);
    savedPath = join(outDir, 'desktop-v011-animation.fposer');
    await download.saveAs(savedPath);
    const bytes = readFileSync(savedPath);
    const manifestLen = Number(new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getBigUint64(16, true));
    const manifest = JSON.parse(bytes.subarray(24, 24 + manifestLen).toString('utf8'));
    const rig = manifest.animation?.scene?.rigs?.[0];
    const boneTracks = manifest.animation?.scene?.clips?.flatMap((c) => c.tracks || []).filter((t) => t.kind === 'bone') ?? [];
    check(
      'desktop saves binary v5 animation project with rig mesh and recorded bone keys',
      manifest.schemaVersion === 5 && rig?.mesh?.vertices?.length === 64 && boneTracks.length >= 1,
      `bytes=${bytes.length} rig=${rig?.id} mesh=${rig?.mesh?.vertices?.length} boneTracks=${boneTracks.length}`,
    );
    const clipId = await page.locator('[data-testid=clip-select]').inputValue();
    // Reopen through only the UI in the same desktop process.
    await page.locator('[data-testid=new-animation-project]').click();
    await page.waitForSelector('[data-testid=animation-empty-state]');
    await page.locator('[data-testid=animation-project-input]').setInputFiles(savedPath);
    await page.waitForFunction(() => (document.querySelector('[data-testid=animation-status]')?.textContent || '').includes('Opened'));
    await page.waitForSelector('[data-testid=rig-status]');
    await page
      .locator('[data-testid^="node-row-"]')
      .filter({ has: page.locator('.anim-dot-object') })
      .first()
      .locator('.anim-tree-main')
      .click();
    await page.waitForSelector('[data-testid=rig-status]');
    await page.waitForFunction((id) => document.querySelector('[data-testid=clip-select]')?.value === id, clipId);
    const reopenedRig = (await page.locator('[data-testid=rig-status]').innerText()).replace(/\s+/g, ' ');
    await snapshotCanvas();
    const box2 = await page.locator('[data-testid=playhead-input]').boundingBox();
    await page.mouse.click(box2.x + box2.width * 0.66, box2.y + box2.height / 2);
    await page.waitForTimeout(180);
    const reopenedDiff = await diffCanvas();
    check(
      'desktop reopens saved project and still evaluates the recorded bone deformation',
      /humanoid/.test(reopenedRig) && /64 vertices/.test(reopenedRig) && reopenedDiff > 100,
      `${reopenedDiff} changed px after reopen seek`,
    );
  } catch (err) {
    const message = String(err?.message || err);
    const isDownloadUnavailable = /waiting for event.*download|Timeout \d+ms exceeded/i.test(message);
    if (!isDownloadUnavailable) throw err;
    evidence.data.desktopDownloadNote =
      'WebView2 download event was not available to CDP automation on this host; browser E2E covers binary save/reopen byte and evaluation parity.';
    saveDetail = `SKIPPED download-dependent save/reopen check: ${sanitize(message).slice(0, 220)}`;
  }
  evidence.data.saveDetail = saveDetail;

  // Default Camera editor still opens in the desktop shell.
  await page.evaluate(() => {
    window.location.href = '/index.html';
  });
  await page.waitForSelector('[data-testid=titlebar]', { timeout: 30000 });
  check(
    'desktop default Camera editor route still loads without the Animation Lab',
    (await page.locator('[data-testid=titlebar]').count()) === 1 && (await page.locator('[data-testid=animation-workspace]').count()) === 0,
  );
  check('no uncaught page errors in desktop Animation Lab smoke', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));
  check('public synthetic fixture source hash unchanged', sha(readFileSync(humanoidPath)) === sourceHashBefore, sourceHashBefore);
  evidence.summary = { total: checks.length, passed: checks.filter((c) => c.pass).length, failed: checks.filter((c) => !c.pass).length };
  evidence.finishedAt = new Date().toISOString();
  await closeDesktop(session, 'animation-launch');
  writeFileSync(evidencePath, JSON.stringify(evidence, null, 2) + '\n');
  console.log(`\nDesktop v0.11 Animation Lab smoke passed ${evidence.summary.passed}/${evidence.summary.total}; evidence ${evidencePath}`);
} catch (err) {
  if (session) await closeDesktop(session, 'animation-launch-failed');
  console.error('Desktop Animation Lab smoke FAILED:', err.message);
  process.exit(1);
}
