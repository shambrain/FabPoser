// Actual Windows desktop (WebView2) validation for v0.5.1: connects to the
// real FabPoser.Desktop process over WebView2 remote debugging, reopens the
// complex nested project, checks the hierarchy, camera view lock, then reopens
// the stereo project and checks stereo mode + lock behavior. Saves screenshots
// and a JSON summary under docs/evidence/.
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
const port = 9233;
const proc = spawn(exe, [`--web-root=${join(root, 'dist')}`, `--log=${join(ev, 'v051-desktop-interactive-log.txt')}`], {
  env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}` },
  stdio: 'ignore',
});
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let browser;
let summary = { startedAt: new Date().toISOString(), checks: [] };
const check = (name, pass, detail = '') => {
  summary.checks.push({ name, pass: Boolean(pass), detail: String(detail).slice(0, 240) });
  console.log(`${pass ? 'ok ' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
  if (!pass) throw new Error(`CHECK FAILED: ${name} ${detail}`);
};
async function setRange(page, testId, value) {
  await page.locator(`[data-testid=${testId}]`).evaluate((el, v) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(el, String(v));
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);
  await page.waitForTimeout(120);
}
try {
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/json/version`);
      if (r.ok) break;
    } catch {}
    await wait(500);
  }
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  const ctx = browser.contexts()[0];
  let page = null;
  for (let i = 0; i < 30 && !page; i++) {
    page = ctx.pages().find((p) => p.url().includes('fabposer.local'));
    if (!page) await wait(500);
  }
  if (!page) throw new Error('FabPoser WebView2 page not found');
  await page.waitForSelector('[data-testid=empty-dropzone]', { timeout: 20000 });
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
  check('actual desktop WebView2 loads FabPoser with native host bridge', bridge, `url ${page.url()}`);

  await page.setInputFiles('[data-testid=project-file-input]', join(outDir, 'v051-hierarchy-saved.fposer'));
  await page.waitForSelector('[data-testid=layers-panel]');
  await page.waitForTimeout(300);
  const rows = await page.evaluate(() =>
    [...document.querySelectorAll('[data-testid="layer-tree"] .layer-row')].map((el) => ({
      id: el.getAttribute('data-testid'),
      depth: el.getAttribute('data-depth'),
      text: el.textContent.trim(),
    })),
  );
  const treeText = rows.map((r) => `${r.id}@${r.depth}:${r.text}`).join(' | ');
  check(
    'desktop complex nested tree reopens with groups, subgroup, layer depth and opacity badges',
    rows.some((r) => r.id === 'group-row-group-1' && r.depth === '0' && r.text.includes('Group 1') && r.text.includes('80%')) &&
      rows.some((r) => r.id === 'group-row-group-2' && r.depth === '1' && r.text.includes('Lighting FX') && r.text.includes('50%')) &&
      rows.some((r) => r.id === 'layer-row-layer-3' && r.depth === '2') &&
      rows.some((r) => r.id === 'group-row-group-3' && r.depth === '2'),
    treeText,
  );
  // Multi-select two adjacent layers and verify grouping works on actual desktop host, then undo.
  await page.click('[data-testid=layer-select-layer-1]');
  await page.click('[data-testid=layer-select-layer-2]', { modifiers: ['Control'] });
  const multi = await page.locator('.layer-row.is-selected').count();
  await page.click('[data-testid=layer-group]');
  await page.waitForTimeout(120);
  const group4 = await page.locator('[data-testid=group-row-group-4]').count();
  await page.click('[data-testid=mode-undo-btn]');
  await page.waitForTimeout(120);
  const undone = await page.locator('[data-testid=group-row-group-4]').count();
  check('desktop multi-selection group + undo via unified history', multi === 2 && group4 === 1 && undone === 0, `multi ${multi}`);

  // Change group opacity and verify inspector/tree reflect it.
  await page.click('[data-testid=group-select-group-1]');
  await setRange(page, 'group-opacity', 0.65);
  const g1Text = await page.locator('[data-testid=group-row-group-1]').textContent();
  check('desktop group opacity slider updates isolated group state', g1Text.includes('65%'), g1Text);
  await page.screenshot({ path: join(ev, 'v051-desktop-hierarchy.png') });

  // Camera mode + view lock round-trip keeps tree editable.
  await page.click('[data-testid=mode-camera]');
  await page.waitForTimeout(150);
  await page.click('[data-testid=lock-view-btn]');
  await page.waitForTimeout(120);
  const locked = (await page.locator('[data-testid=lock-view-btn]').getAttribute('aria-pressed')) === 'true';
  await page.screenshot({ path: join(ev, 'v051-desktop-camera-locked.png') });
  await page.click('[data-testid=lock-view-btn]');
  await page.waitForTimeout(120);
  const unlocked = (await page.locator('[data-testid=lock-view-btn]').getAttribute('aria-pressed')) === 'false';
  await page.click('[data-testid=mode-layers]');
  await page.waitForSelector('[data-testid=layer-tree]');
  check(
    'desktop camera lock/unlock works and complex tree + 65% group opacity survive round-trip',
    locked && unlocked && (await page.locator('[data-testid=group-row-group-1]').textContent()).includes('65%'),
  );

  // Reopen stereo project with depth; verify stereo controls/lock on actual desktop host.
  await page.setInputFiles('[data-testid=project-file-input]', join(outDir, 'v05-stereo-saved.fposer'));
  await page.waitForSelector('[data-testid=mode-camera]');
  await page.waitForTimeout(300);
  await page.click('[data-testid=mode-camera]');
  await page.waitForTimeout(200);
  const stereoBefore = await page.evaluate(() => ({
    dialog:
      document
        .querySelector('[data-testid=stereo-bar], [data-testid=stereo-panel], [data-testid=stereo-controls]')
        ?.textContent?.slice(0, 180) || '',
    lockDisabled: document.querySelector('[data-testid=lock-view-btn]')?.hasAttribute('disabled') ?? null,
  }));
  // Open export dialog to verify stereo mode controls are present and switchable.
  await page.click('[data-testid=export-btn]');
  await page.waitForSelector('[data-testid=export-dialog]');
  const modesEnabled = await page.evaluate(() => {
    const ids = ['export-stereo-full', 'export-stereo-hsbs', 'export-stereo-fsbs', 'export-stereo-anaglyph'];
    return ids.map((id) => {
      const el = document.querySelector(`[data-testid="${id}"]`);
      return el ? { id, exists: true, disabled: el.hasAttribute('disabled') } : { id, exists: false };
    });
  });
  const stereoText = (await page.locator('[data-testid=export-dialog]').textContent()) || '';
  await page.click('[data-testid=export-cancel-btn]').catch(async () => {
    await page.keyboard.press('Escape');
  });
  await page.waitForTimeout(150);
  await page.click('[data-testid=lock-view-btn]');
  await page.waitForTimeout(150);
  await page.click('[data-testid=export-btn]');
  await page.waitForSelector('[data-testid=export-dialog]');
  const lockState = await page.evaluate(() => {
    const el = document.querySelector('[data-testid=export-stereo-hsbs]');
    const dialogText = document.querySelector('[data-testid=export-dialog]')?.textContent || '';
    return { hsbsDisabled: el ? el.hasAttribute('disabled') : null, mentionsLocked: /locked/i.test(dialogText) };
  });
  await page.screenshot({ path: join(ev, 'v051-desktop-stereo-locked.png') });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(120);
  await page.click('[data-testid=lock-view-btn]');
  const someModeExists = modesEnabled.some((m) => m.exists);
  check(
    'desktop stereo project shows enabled stereo modes and lock disables stereo changes while locked',
    stereoBefore.lockDisabled === false &&
      someModeExists &&
      /stereo|HSBS|FSBS|Anaglyph|Full|Mono/i.test(stereoText) &&
      lockState.hsbsDisabled === true &&
      lockState.mentionsLocked,
    JSON.stringify({ stereoBefore, modesEnabled, lockState, text: stereoText.slice(0, 80) }),
  );
  summary.finishedAt = new Date().toISOString();
  summary.summary = { total: summary.checks.length, passed: summary.checks.filter((c) => c.pass).length };
  summary.rows = rows;
  writeFileSync(join(ev, 'v051-desktop-validation.json'), JSON.stringify(summary, null, 2));
  console.log('desktop v0.5.1 checks passed', summary.summary);
} finally {
  try {
    await browser?.close();
  } catch {}
  try {
    proc.kill();
  } catch {}
}
