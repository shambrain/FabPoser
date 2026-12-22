// Actual Windows desktop (WebView2) validation for v0.6: launches the built
// FabPoser.Desktop.exe, verifies the native host bridge, reopens the saved
// reconstructed scene with derived AI-inferred layers, checks provenance and
// editability/undo/camera lock, verifies blocked worker/license/install UI, and
// confirms a v0.5.1 nested hierarchy project still reopens on the desktop host.
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const exe = join(root, 'desktop', 'FabPoser.Desktop', 'bin', 'Release', 'net10.0-windows', 'FabPoser.Desktop.exe');
const ev = join(root, 'docs', 'evidence');
const outDir = join(root, 'tests', 'e2e-output');
mkdirSync(ev, { recursive: true });
const port = 9234;
const proc = spawn(
  exe,
  [`--web-root=${join(root, 'dist')}`, `--log=${join(ev, 'v06-desktop-log.txt')}`, `--remote-debugging-port=${port}`],
  {
    stdio: 'ignore',
  },
);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let browser;
const summary = { startedAt: new Date().toISOString(), checks: [] };
const check = (name, pass, detail = '') => {
  summary.checks.push({ name, pass: Boolean(pass), detail: String(detail).slice(0, 300) });
  console.log(`${pass ? 'ok ' : 'FAIL'} ${name}${detail ? ' - ' + detail : ''}`);
  if (!pass) throw new Error(`CHECK FAILED: ${name} ${detail}`);
};
async function openProject(page, file) {
  await page.setInputFiles('[data-testid=project-file-input]', join(outDir, file));
  await page.waitForTimeout(350);
}
try {
  // WebView2 cold start on this host was observed taking up to ~45 s under load;
  // allow generous startup/navigation budgets while still failing on a real hang.
  for (let i = 0; i < 240; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/json/version`);
      if (r.ok) break;
    } catch {}
    await wait(500);
  }
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`, { timeout: 180000 });
  const ctx = browser.contexts()[0];
  let page = null;
  for (let i = 0; i < 240 && !page; i++) {
    page = ctx.pages().find((p) => p.url().includes('fabposer.local'));
    if (!page) await wait(500);
  }
  if (!page) throw new Error('FabPoser WebView2 page not found');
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

  const bridge = await page.evaluate(() => typeof window.chrome?.webview?.postMessage === 'function');
  check('actual desktop WebView2 loads FabPoser v0.6 build with native host bridge', bridge, `url ${page.url()}`);

  // Reconstructed project (synthetic normalized package fixture imported in browser E2E).
  await openProject(page, 'v06-reconstruction-saved.fposer');
  await page.click('[data-testid=mode-layers]');
  await page.waitForSelector('[data-testid=layer-tree]', { timeout: 10000 });
  const tree = await page.evaluate(() => ({
    group: document.querySelector('[data-testid=group-row-seethrough-root]')?.textContent || '',
    face: document.querySelector('[data-testid=layer-row-seethrough-face]')?.textContent || '',
    back: document.querySelector('[data-testid=layer-row-seethrough-back-hair]')?.textContent || '',
    front: document.querySelector('[data-testid=layer-row-seethrough-front-hair]')?.textContent || '',
    top: document.querySelector('[data-testid=layer-row-seethrough-topwear]')?.textContent || '',
    source: document.querySelector('[data-testid=layer-row-source]')?.textContent || '',
  }));
  check(
    'desktop reopens saved v4 reconstructed project with reconstruction group, derived AI layers and immutable source',
    tree.group.includes('See-through Reconstruction') &&
      tree.face.includes('Face') &&
      tree.back.includes('Back Hair') &&
      tree.front.includes('Front Hair') &&
      tree.top === '' &&
      tree.source.includes('Original composite'),
    JSON.stringify(tree),
  );
  await page.click('[data-testid=layer-select-seethrough-face]');
  await page.waitForTimeout(150);
  const inspectorBefore = await page.locator('[data-testid=layers-panel]').textContent();
  check(
    'desktop layer inspector exposes ai-inferred semantic-part provenance and restored transform x=5',
    inspectorBefore.includes('ai-inferred') &&
      inspectorBefore.includes('semantic-part') &&
      (await page.inputValue('[data-testid=layer-x]')) === '5',
    `x=${await page.inputValue('[data-testid=layer-x]')}`,
  );
  await page.fill('[data-testid=layer-x]', '9');
  await page.waitForTimeout(150);
  const editedX = await page.inputValue('[data-testid=layer-x]');
  await page.click('[data-testid=mode-undo-btn]');
  await page.waitForTimeout(150);
  const undoneX = await page.inputValue('[data-testid=layer-x]');
  check(
    'desktop edit + undo on derived semantic layer uses unified history',
    editedX === '9' && undoneX === '5',
    `${editedX} -> ${undoneX}`,
  );

  // v0.6.1 per-layer editing persistence + actual desktop pointer stroke/undo.
  await openProject(page, 'v061-layer-edits-saved.fposer');
  await page.waitForSelector('[data-testid=layer-panel]', { timeout: 10000 });
  const savedLayerText = await page.locator('[data-testid=layer-panel]').textContent();
  const preStrokeAlpha = (await page.locator('[data-testid=layer-asset-edited-alpha]').textContent()) || '';
  check(
    'desktop reopens v0.6.1 layer-local alpha/depth edits, asset hashes and transform (not global mask)',
    savedLayerText.includes('LAYER-LOCAL ALPHA') &&
      savedLayerText.includes('NOT the global/source mask') &&
      preStrokeAlpha.includes('alpha:edited') &&
      savedLayerText.includes('depth:edited') &&
      savedLayerText.includes('translate (18.0, -3.0)') &&
      savedLayerText.includes('ai-inferred'),
    preStrokeAlpha.slice(0, 70),
  );
  await page.click('[data-testid=layer-alpha-tool-erase]');
  const dCanvas = await page.locator('[data-testid=edit-canvas-el]').boundingBox();
  await page.mouse.move(dCanvas.x + dCanvas.width * 0.5, dCanvas.y + dCanvas.height * 0.5);
  await page.mouse.down();
  await page.mouse.move(dCanvas.x + dCanvas.width * 0.5, dCanvas.y + dCanvas.height * 0.54, { steps: 5 });
  await page.mouse.up();
  await page.waitForTimeout(400);
  const postStrokeAlpha = (await page.locator('[data-testid=layer-asset-edited-alpha]').textContent()) || '';
  await page.screenshot({ path: join(ev, 'v061-desktop-layer-editing.png') });
  await page.click('[data-testid=mode-undo-btn]');
  await page.waitForTimeout(250);
  const undoneStrokeAlpha = (await page.locator('[data-testid=layer-asset-edited-alpha]').textContent()) || '';
  check(
    'desktop pointer stroke edits only selected layer alpha, updates hash, and undo restores prior edited asset hash',
    postStrokeAlpha !== preStrokeAlpha && undoneStrokeAlpha === preStrokeAlpha && postStrokeAlpha.includes('alpha:edited'),
    `${preStrokeAlpha.slice(-18)} -> ${postStrokeAlpha.slice(-18)} -> ${undoneStrokeAlpha.slice(-18)}`,
  );

  // Camera lock round-trip on the reconstructed scene.
  await page.click('[data-testid=mode-camera]');
  await page.waitForTimeout(200);
  const lockBtn = page.locator('[data-testid=lock-view-btn]');
  await lockBtn.click();
  await page.waitForTimeout(120);
  const locked = (await lockBtn.getAttribute('aria-pressed')) === 'true';
  await page.screenshot({ path: join(ev, 'v06-desktop-reconstruction.png') });
  await lockBtn.click();
  await page.waitForTimeout(120);
  check('desktop camera lock/unlock works on reconstructed scene', locked && (await lockBtn.getAttribute('aria-pressed')) === 'false');

  // Reconstruction workflow + license/install gate on desktop host.
  await page.click('[data-testid=mode-reconstruct]');
  await page.waitForSelector('[data-testid=reconstruction-panel]');
  const blocker = (await page.locator('[data-testid=reconstruct-local-blocker]').textContent()) || '';
  await page.click('[data-testid=reconstruct-license-details] summary');
  const licenseText = (await page.locator('[data-testid=reconstruct-license-details]').textContent()) || '';
  const lockedBefore = (await page.locator('[data-testid=reconstruct-install-flow]').count()) === 0;
  await page.check('[data-testid=reconstruct-terms-ack]');
  const installText = (await page.locator('[data-testid=reconstruct-install-flow]').textContent()) || '';
  check(
    'desktop reconstruction panel shows blocked local runtime, pinned licenses and ack-gated manual install flow',
    blocker.includes('Python 3.12') &&
      licenseText.includes('OpenRAIL++-M') &&
      licenseText.includes('issues/43') &&
      lockedBefore &&
      installText.includes('worker.py preflight'),
    blocker.slice(0, 100),
  );
  await page.screenshot({ path: join(ev, 'v06-desktop-license.png') });

  // v0.5.1 regression on actual desktop host.
  await openProject(page, 'v051-hierarchy-saved.fposer');
  await page.waitForSelector('[data-testid=layer-tree]', { timeout: 10000 });
  const hierarchy = await page.evaluate(() => {
    const g1 = document.querySelector('[data-testid=group-row-group-1]');
    const g2 = document.querySelector('[data-testid=group-row-group-2]');
    const l3 = document.querySelector('[data-testid=layer-row-layer-3]');
    return {
      g1: g1?.textContent || '',
      g2: g2?.textContent || '',
      l3: l3?.textContent || '',
      g1Depth: g1?.getAttribute('data-depth'),
      g2Depth: g2?.getAttribute('data-depth'),
      l3Depth: l3?.getAttribute('data-depth'),
    };
  });
  check(
    'desktop regression: v0.5.1 nested hierarchy/group opacity project still reopens',
    hierarchy.g1.includes('Group 1') &&
      hierarchy.g1.includes('80%') &&
      hierarchy.g2.includes('Lighting FX') &&
      hierarchy.g2.includes('50%') &&
      hierarchy.l3.includes('Face cutout copy copy') &&
      hierarchy.g2Depth === '1' &&
      hierarchy.l3Depth === '2',
    JSON.stringify(hierarchy),
  );

  summary.finishedAt = new Date().toISOString();
  summary.summary = { total: summary.checks.length, passed: summary.checks.filter((c) => c.pass).length };
  writeFileSync(join(ev, 'v06-desktop-validation.json'), JSON.stringify(summary, null, 2));
  console.log('desktop v0.6 checks passed', summary.summary);
} finally {
  try {
    await browser?.close();
  } catch {}
  try {
    proc.kill();
  } catch {}
}
