// Optional Windows desktop (WebView2) validation against a genuine saved
// schema-v4 project produced from the real CC0 See-through package workflow.
// Reuses the built FabPoser.Desktop.exe and the real saved project under the
// git-ignored tests/e2e-output/real-inference/ui-validation directory.
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const sanitizeText = (value) =>
  String(value ?? '')
    .split(root)
    .join('<repo>')
    .split(process.env.TEMP || '')
    .join('%TEMP%')
    .split(process.env.USERPROFILE || '')
    .join('%USERPROFILE%');
const sanitizeEvidence = (value) =>
  Array.isArray(value)
    ? value.map(sanitizeEvidence)
    : value && typeof value === 'object'
      ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, sanitizeEvidence(item)]))
      : typeof value === 'string'
        ? sanitizeText(value)
        : value;
const args = process.argv.slice(2);
function arg(name, fallback = '') {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : fallback;
}
const projectPath = resolve(
  arg('project', join(root, 'tests', 'e2e-output', 'real-inference', 'ui-validation', 'real-reconstruction-saved.fposer')),
);
const evidencePath = resolve(arg('evidence', join(root, 'docs', 'evidence', 'v061-real-desktop-validation.json')));
const outDir = resolve(arg('out', join(root, 'tests', 'e2e-output', 'real-inference', 'ui-validation')));
const exe = join(root, 'desktop', 'FabPoser.Desktop', 'bin', 'Release', 'net10.0-windows', 'FabPoser.Desktop.exe');
mkdirSync(outDir, { recursive: true });
mkdirSync(dirname(evidencePath), { recursive: true });
if (!existsSync(projectPath)) throw new Error(`Saved real project missing: ${projectPath}`);
const projectSha = createHash('sha256').update(readFileSync(projectPath)).digest('hex');
const port = 9235;
const savePath = resolve(arg('save', join(outDir, 'real-desktop-migrated.fabposer')));
rmSync(savePath, { force: true });
const logPath = join(outDir, 'desktop-real-log.txt');
// Playwright CDP rejects setInputFiles payloads above 50 MB; this 392 MB real
// project is served same-origin from the dist virtual-host mapping and injected
// as a File via DataTransfer to exercise the exact same change handler.
const servedName = '__fabposer_real_validation_project.fposer';
const servedPath = join(root, 'dist', servedName);
copyFileSync(projectPath, servedPath);
const proc = spawn(
  exe,
  [`--web-root=${join(root, 'dist')}`, `--log=${logPath}`, `--remote-debugging-port=${port}`, `--smoke-project-save-path=${savePath}`],
  { stdio: 'ignore' },
);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const checks = [];
const summary = {
  startedAt: new Date().toISOString(),
  kind: 'real-package-desktop-validation',
  project: projectPath,
  projectSha256: projectSha,
  checks,
};
const check = (name, pass, detail = '') => {
  checks.push({ name, pass: Boolean(pass), detail: sanitizeText(detail).slice(0, 320) });
  console.log(`${pass ? 'ok ' : 'FAIL'} ${name}${detail ? ' - ' + detail : ''}`);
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
  check('desktop WebView2 diagnostic debugging port opens', ready);
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`, { timeout: 180000 });
  const ctx = browser.contexts()[0];
  let page = null;
  for (let i = 0; i < 300 && !page; i++) {
    page = ctx.pages().find((p) => p.url().includes('fabposer.local'));
    if (!page) await wait(500);
  }
  if (!page) throw new Error('FabPoser WebView2 page not found');
  page.setDefaultTimeout(240000);
  await page.waitForSelector('[data-testid=empty-dropzone]', { timeout: 240000 });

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

  const bridge = await page.evaluate(() => typeof window.chrome?.webview?.postMessage === 'function');
  check('desktop host loads built app with native host bridge', bridge, page.url());

  const loadStart = Date.now();
  const injected = await page.evaluate(
    async ({ url, name }) => {
      try {
        const resp = await fetch(url, { cache: 'no-store' });
        if (!resp.ok) return { ok: false, error: `fetch ${resp.status}` };
        const buf = await resp.arrayBuffer();
        const file = new File([buf], name, { type: 'application/json' });
        const dt = new DataTransfer();
        dt.items.add(file);
        const input = document.querySelector('[data-testid=project-file-input]');
        if (!input) return { ok: false, error: 'input missing' };
        input.files = dt.files;
        input.dispatchEvent(new Event('change', { bubbles: true }));
        return { ok: true, bytes: file.size };
      } catch (err) {
        return { ok: false, error: String(err) };
      }
    },
    { url: `https://fabposer.local/${servedName}`, name: 'real-reconstruction-saved.fposer' },
  );
  check('desktop can read the 392 MB real project through the same-origin host mapping', injected.ok, JSON.stringify(injected));
  await page.waitForSelector('[data-testid=layer-panel]', { timeout: 300000 });
  const loadMs = Date.now() - loadStart;
  await page.waitForTimeout(700);
  const layerModeState = await page.evaluate(() => {
    const panel = document.querySelector('[data-testid=layer-panel]')?.textContent || '';
    return {
      panelText: panel.slice(0, 1600),
      alphaText: document.querySelector('[data-testid=layer-asset-edited-alpha]')?.textContent || '',
      depthText: document.querySelector('[data-testid=layer-asset-edited-depth]')?.textContent || '',
      transformNote: document.querySelector('[data-testid=layer-transform-note]')?.textContent || '',
    };
  });
  check(
    'desktop real saved project opens in Layer Edit with edited face alpha/depth asset hashes, provenance and transform x=5',
    layerModeState.panelText.includes('LAYER-LOCAL ALPHA') &&
      layerModeState.alphaText.includes('layer:seethrough-face:alpha:edited') &&
      layerModeState.depthText.includes('layer:seethrough-face:depth:edited') &&
      layerModeState.transformNote.includes('ai-inferred') &&
      layerModeState.transformNote.includes('translate (5.0, 0.0)'),
    `loadMs=${loadMs} alpha=${layerModeState.alphaText.slice(0, 34)} note=${layerModeState.transformNote.slice(0, 64)}`,
  );
  await page.click('[data-testid=mode-layers]');
  await page.waitForSelector('[data-testid=layer-tree]', { timeout: 60000 });
  await page.waitForTimeout(400);
  const state = await page.evaluate(() => {
    const rows = Array.from(document.querySelectorAll('[data-testid^="layer-row-seethrough-"]'));
    return {
      group: document.querySelectorAll('[data-testid=group-row-seethrough-root]').length,
      semanticRows: rows.length,
      rows: rows.map((r) => r.getAttribute('data-testid')),
      source: document.querySelectorAll('[data-testid=layer-row-source]').length,
    };
  });
  check(
    'desktop real saved project exposes reconstruction group, 14 editable semantic layers and immutable source',
    state.group === 1 && state.semanticRows === 14 && state.source === 1 && state.rows.includes('layer-row-seethrough-face'),
    `rows=${state.semanticRows} group=${state.group} source=${state.source}`,
  );
  await page.click('[data-testid=layer-select-seethrough-face]');
  await page.waitForTimeout(300);
  const xBefore = await page.inputValue('[data-testid=layer-x]');
  await page.fill('[data-testid=layer-x]', '7');
  await page.waitForTimeout(300);
  const editedX = await page.inputValue('[data-testid=layer-x]');
  await page.click('[data-testid=mode-undo-btn]');
  await page.waitForTimeout(300);
  const undoneX = await page.inputValue('[data-testid=layer-x]');
  const derivedRow = (await page.locator('[data-testid=layer-row-seethrough-face]').textContent()) || '';
  check(
    'desktop edit + unified undo on real semantic layer works and remains editable',
    xBefore === '5' && editedX === '7' && undoneX === '5' && derivedRow.includes('Face'),
    `${xBefore} -> ${editedX} -> ${undoneX}`,
  );
  await page.click('[data-testid=mode-camera]');
  await page.waitForTimeout(500);
  const lockBtn = page.locator('[data-testid=lock-view-btn]');
  await lockBtn.click();
  await page.waitForTimeout(200);
  const locked = (await lockBtn.getAttribute('aria-pressed')) === 'true';
  await lockBtn.click();
  await page.waitForTimeout(200);
  check('desktop camera/lock works on the real reconstructed scene', locked && (await lockBtn.getAttribute('aria-pressed')) === 'false');
  const shot = join(outDir, 'desktop-real-reconstructed.png');
  await page.screenshot({ path: shot });
  summary.screenshot = shot;
  summary.loadMs = loadMs;

  // Native WebView2 streaming save: v0.7 JSON project migrated in memory and
  // written as a binary v5 container through the intercepted WebResourceRequested
  // stream endpoint (no base64/giant JSON message).
  const saveStart = Date.now();
  await page.click('[data-testid=save-btn]');
  await page.waitForSelector('[data-testid=project-transfer]', { timeout: 30000 });
  await page.waitForSelector('[data-testid=project-transfer]', { state: 'detached', timeout: 300000 });
  await page.waitForFunction(
    () => (document.querySelector('[data-testid="toast"]')?.textContent || '').includes('saved atomically'),
    null,
    { timeout: 30000 },
  );
  const saveMs = Date.now() - saveStart;
  check(
    'desktop native streaming save writes the migrated binary container',
    existsSync(savePath) && statSync(savePath).size > 100 * 1024 * 1024,
    `path=${savePath} bytes=${existsSync(savePath) ? statSync(savePath).size : 0}`,
  );
  const savedBytes = readFileSync(savePath);
  const magic = savedBytes.subarray(0, 8).toString('ascii');
  const manifestLen = Number(new DataView(savedBytes.buffer, savedBytes.byteOffset, savedBytes.byteLength).getBigUint64(16, true));
  const savedManifest = JSON.parse(savedBytes.subarray(24, 24 + manifestLen).toString('utf8'));
  check(
    'desktop saved container is valid binary schema v5 with 14 reconstructed layers and no base64 manifest fields',
    magic === 'FPOSBIN1' &&
      savedManifest.schemaVersion === 5 &&
      savedManifest.container?.format === 'fabposer-binary-container' &&
      savedManifest.editing?.scene?.layers?.length === 15 &&
      savedManifest.assets?.length > 20 &&
      !savedBytes
        .subarray(24, 24 + manifestLen)
        .toString('utf8')
        .match(/Base64|base64/),
    `magic=${magic} bytes=${savedBytes.length} assets=${savedManifest.assets?.length} layers=${savedManifest.editing?.scene?.layers?.length}`,
  );
  summary.nativeSave = {
    path: savePath,
    bytes: savedBytes.length,
    saveMs,
    assetCount: savedManifest.assets.length,
    manifestBytes: manifestLen,
  };
  summary.finishedAt = new Date().toISOString();
  summary.summary = { total: checks.length, passed: checks.filter((c) => c.pass).length };
  writeFileSync(evidencePath, JSON.stringify(sanitizeEvidence(summary), null, 2));
  console.log(`desktop real-package validation passed ${summary.summary.passed}/${summary.summary.total}; evidence ${evidencePath}`);
} catch (err) {
  summary.finishedAt = new Date().toISOString();
  summary.error = sanitizeText(String(err?.stack || err)).slice(0, 1600);
  summary.summary = { total: checks.length, passed: checks.filter((c) => c.pass).length };
  writeFileSync(evidencePath, JSON.stringify(sanitizeEvidence(summary), null, 2));
  console.error(`DESKTOP REAL VALIDATION FAILED: ${err?.message || err}`);
  process.exitCode = 1;
} finally {
  try {
    await browser?.close();
  } catch {}
  try {
    proc.kill();
  } catch {}
  try {
    rmSync(servedPath, { force: true });
  } catch {}
}
