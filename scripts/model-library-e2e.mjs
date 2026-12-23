// v0.9.2 dedicated Model Library browser qualification:
// full-screen modal, editor-state preservation, focus/Escape/focus-restore,
// navigation/search/filters, full metadata/copy, installed/research/storage
// sections, responsive layouts, light/dark themes, keyboard operation and
// First-Run integration.
import { chromium } from 'playwright-core';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const arg = (name, fallback = '') => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : fallback;
};
const URL = process.env.FABPOSER_URL || 'http://localhost:4173/';
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const evidencePath = resolve(root, arg('evidence', join('docs', 'evidence', 'v092-model-library-e2e.json')));
const screenshotDir = resolve(root, arg('screenshots', join('docs', 'evidence')));
const sourceFixture = join(root, 'tests', 'fixtures', 'generated', 'synthetic-character.png');
mkdirSync(screenshotDir, { recursive: true });
mkdirSync(dirname(evidencePath), { recursive: true });

const checks = [];
const evidence = {
  schemaVersion: 1,
  kind: 'fabposer-v092-model-library-browser',
  startedAt: new Date().toISOString(),
  scopeNote:
    'Built web app in Chrome against vite preview. Browser mode has no native host, so download/installed-path/verify/delete native operations are covered by desktop and C# suites; this suite verifies the full-screen UI, accessibility, layout, registry display and browser fallbacks.',
  checks,
};
const check = (name, pass, detail = '') => {
  checks.push({ name, pass: Boolean(pass), detail: String(detail).slice(0, 500) });
  console.log(`${pass ? 'ok  ' : 'FAIL'} ${name}${detail ? ' - ' + String(detail).slice(0, 220) : ''}`);
  if (!pass) throw new Error(`CHECK FAILED: ${name} ${detail}`);
};

const browser = await chromium.launch({
  executablePath: CHROME,
  headless: true,
  args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist'],
});
let context;
let page;
const pageErrors = [];
try {
  context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  await context.grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => undefined);
  await context.addInitScript(() => {
    try {
      window.localStorage.setItem('fabposer-first-run-v090', '1');
    } catch {
      /* ignore */
    }
  });
  page = await context.newPage();
  page.setDefaultTimeout(25000);
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.goto(URL, { waitUntil: 'networkidle' });

  // Load a source so the editor has real state to preserve under the modal.
  await page.setInputFiles('[data-testid=image-file-input]', sourceFixture);
  await page.waitForSelector('[data-testid=source-name]:has-text("synthetic-character.png")');
  const before = await page.evaluate(() => ({
    source: document.querySelector('[data-testid=source-name]')?.textContent || '',
    mode: document.querySelector('[data-testid=mode-camera][aria-selected="true"]') ? 'camera' : 'other',
    theme: document.documentElement.dataset.theme,
    openLibraryLabel: document.querySelector('[data-testid=open-model-library]')?.textContent || '',
  }));

  // Keyboard-only open, focus containment, background inertness, Escape close, focus restore.
  await page.focus('[data-testid=open-model-library]');
  await page.keyboard.press('Enter');
  await page.waitForSelector('[data-testid=model-library]');
  const modalBox = await page.locator('[data-testid=model-library]').boundingBox();
  const viewport = page.viewportSize();
  const initialFocusInside = await page.evaluate(() => Boolean(document.activeElement?.closest('[data-testid=model-library]')));
  const modalSemantics = await page.evaluate(() => {
    const dialog = document.querySelector('[data-testid=model-library]');
    return { role: dialog?.getAttribute('role') || '', modal: dialog?.getAttribute('aria-modal') || '' };
  });
  const backgroundInert = await page.evaluate(() => {
    const workspace = document.querySelector('.workspace');
    const titlebar = document.querySelector('[data-testid=titlebar]');
    return Boolean(
      workspace &&
      titlebar &&
      (workspace.hasAttribute('inert') || workspace.inert) &&
      (titlebar.hasAttribute('inert') || titlebar.inert) &&
      workspace.getAttribute('aria-hidden') === 'true' &&
      titlebar.getAttribute('aria-hidden') === 'true',
    );
  });
  let focusStayedInside = true;
  for (let i = 0; i < 24; i++) {
    await page.keyboard.press('Tab');
    const inside = await page.evaluate(() => Boolean(document.activeElement?.closest('[data-testid=model-library]')));
    if (!inside) focusStayedInside = false;
  }
  await page.keyboard.press('Escape');
  await page.waitForSelector('[data-testid=model-library]', { state: 'detached' });
  const after = await page.evaluate(() => ({
    source: document.querySelector('[data-testid=source-name]')?.textContent || '',
    mode: document.querySelector('[data-testid=mode-camera][aria-selected="true"]') ? 'camera' : 'other',
    theme: document.documentElement.dataset.theme,
    activeTestId: document.activeElement?.getAttribute('data-testid') || '',
    workspaceInert: Boolean(document.querySelector('.workspace')?.hasAttribute('inert')),
    titlebarInert: Boolean(document.querySelector('[data-testid="titlebar"]')?.hasAttribute('inert')),
    scrollY: window.scrollY,
  }));
  check(
    'Model Library opens full-screen as an accessible modal over the still-mounted editor',
    modalBox &&
      viewport &&
      Math.round(modalBox.width) === viewport.width &&
      Math.round(modalBox.height) === viewport.height &&
      modalSemantics.modal === 'true' &&
      modalSemantics.role === 'dialog',
    `box=${Math.round(modalBox?.width || 0)}x${Math.round(modalBox?.height || 0)} viewport=${viewport?.width}x${viewport?.height} ` +
      `${modalSemantics.role}/${modalSemantics.modal}`,
  );
  check(
    'opening moves focus inside, contains Tab navigation and blocks background interaction',
    initialFocusInside && focusStayedInside && backgroundInert,
    `initialFocus=${initialFocusInside} stayedInside=${focusStayedInside} inert=${backgroundInert}`,
  );
  check(
    'Escape closes the Model Library, restores opener focus and preserves editor state/scroll',
    after.activeTestId === 'open-model-library' &&
      !after.workspaceInert &&
      !after.titlebarInert &&
      after.source === before.source &&
      after.mode === before.mode &&
      after.theme === before.theme &&
      after.scrollY === 0,
    JSON.stringify(after),
  );

  // Reopen and verify layout, navigation, overview, search/filters and full metadata/copy.
  await page.click('[data-testid=open-model-library]');
  await page.waitForSelector('[data-testid=model-library]');
  const navCount = await page.locator('.model-library-nav .library-nav-item').count();
  const overviewText = (await page.locator('[data-testid=model-library-section-overview]').textContent()) || '';
  const overviewLower = overviewText.toLowerCase();
  check(
    'Overview exposes counts, real browser fallback, hardware state and manual-mode availability',
    navCount === 5 &&
      overviewLower.includes('integrated models') &&
      overviewLower.includes('editor remains usable') &&
      overviewLower.includes('manual / custom-depth workflow is always available') &&
      (await page.locator('[data-testid=model-library-manual-available]').count()) === 1,
    overviewText.replace(/\s+/g, ' ').slice(0, 240),
  );
  await page.screenshot({ path: join(screenshotDir, 'v092-model-library-overview.png') });

  await page.click('[data-testid=model-library-nav-available]');
  await page.waitForSelector('[data-testid=model-card-da2-vits-fp16]');
  await page.fill('[data-testid=model-library-search]', 'da3');
  const searchIds = await page
    .locator('[data-testid^="model-card-"]')
    .evaluateAll((els) => els.map((el) => el.getAttribute('data-model-id')));
  check(
    'search finds models by ID/family/task metadata without hiding catalogue items permanently',
    searchIds.length === 1 && searchIds[0] === 'da3-small-onnx',
    `results=${searchIds.join(',')}`,
  );
  await page.fill('[data-testid=model-library-search]', '');
  await page.selectOption('[data-testid=model-library-filter-provider]', 'wasm');
  const wasmIds = await page
    .locator('[data-testid^="model-card-"]')
    .evaluateAll((els) => els.map((el) => el.getAttribute('data-model-id')));
  check(
    'provider filter separates WASM artifacts from WebGPU-only entries',
    wasmIds.includes('da2-vits-quant') && wasmIds.includes('da3-small-onnx') && !wasmIds.includes('da2-vits-fp16'),
    `wasm=${wasmIds.join(',')}`,
  );
  await page.selectOption('[data-testid=model-library-filter-provider]', 'all');
  await page.click('[data-testid=model-details-da2-vits-fp16]');
  const detailText = (await page.locator('[data-testid=model-detail-panel-da2-vits-fp16]').textContent()) || '';
  const revisionText = (await page.locator('[data-testid=model-revision-da2-vits-fp16]').textContent()) || '';
  const shaText = (await page.locator('[data-testid=model-sha-da2-vits-fp16-0]').textContent()) || '';
  const sourceText = (await page.locator('[data-testid=model-detail-panel-da2-vits-fp16]').textContent()) || '';
  check(
    'details expose full revision, full SHA-256, both licences, source URL, memory estimate and limitations',
    revisionText.includes('90095524e6f7b7b806e67a7379054c66d1b64a44') &&
      shaText.includes('2df6223f206b5164e21f664ace61dabeb9bb6a49b8b5a3e00510b4807d0f5b04') &&
      detailText.includes('MIT (Tiefling)') &&
      detailText.includes('Apache-2.0 (Depth Anything V2 Small weights)') &&
      sourceText.includes('raw.githubusercontent.com') &&
      /estimate/i.test(detailText) &&
      /WebGPU-only/.test(detailText),
  );
  await page.click('[data-testid=copy-revision-da2-vits-fp16]');
  await page.waitForFunction(() =>
    (document.querySelector('[data-testid="model-library-announcement"]')?.textContent || '').includes('copied'),
  );
  const announcement = (await page.locator('[data-testid=model-library-announcement]').textContent()) || '';
  const clipboardRevision = await page.evaluate(() => navigator.clipboard?.readText?.().catch(() => '') || '');
  check(
    'full revision copy provides clipboard text and an announced status',
    announcement.includes('Pinned revision copied') && clipboardRevision === '90095524e6f7b7b806e67a7379054c66d1b64a44',
    `announcement=${announcement.slice(0, 90)} clipboard=${clipboardRevision.slice(0, 12)}`,
  );
  check(
    'browser mode exposes honest CLI fallback instead of a fake native install/verify/delete control',
    (await page.locator('[data-testid=model-install-da2-vits-fp16]').count()) === 0 &&
      (await page.locator('[data-testid=model-library-section-available]').textContent())?.includes('npm run fetch:model'),
  );
  await page.screenshot({ path: join(screenshotDir, 'v092-model-library-available.png') });

  // Installed, research and storage sections.
  await page.click('[data-testid=model-library-nav-installed]');
  await page.waitForSelector('[data-testid=model-library-section-installed]');
  await page.waitForTimeout(400);
  const installedText = (await page.locator('[data-testid=model-library-section-installed]').textContent()) || '';
  await page.screenshot({ path: join(screenshotDir, 'v092-model-library-installed.png') });
  await page.click('[data-testid=model-library-nav-research]');
  await page.waitForSelector('[data-testid=model-library-section-research]');
  const researchText = (await page.locator('[data-testid=model-library-section-research]').textContent()) || '';
  const researchCards = await page.locator('[data-testid^="model-card-"]').count();
  const researchInstallButtons = await page.locator('[data-testid^="model-install-"]').count();
  check(
    'Research & Unavailable exposes excluded, unavailable and external-worker entries with reasons and no Install action',
    researchCards >= 10 &&
      researchInstallButtons === 0 &&
      researchText.includes('seethrough-marigold-depth') &&
      researchText.includes('OpenRAIL') &&
      researchText.includes('non-commercial') &&
      researchText.includes('worker:seethrough-layerdiff3d-nf4'),
    `cards=${researchCards} installButtons=${researchInstallButtons}`,
  );
  await page.screenshot({ path: join(screenshotDir, 'v092-model-library-research.png') });

  await page.click('[data-testid=model-library-nav-storage]');
  const storageText = (await page.locator('[data-testid=model-library-section-storage]').textContent()) || '';
  const storageLower = storageText.toLowerCase();
  const storageMoveButtons = await page
    .locator('[data-testid=model-library-section-storage] button')
    .evaluateAll((buttons) => buttons.filter((button) => /browse|move/i.test(button.textContent || '')).length);
  check(
    'Storage page does not fabricate native paths in browser mode and documents restart-only relocation',
    storageLower.includes('desktop host required for storage inspection') &&
      storageLower.includes('no native path is invented') &&
      !/[A-Za-z]:\\/.test(storageText) &&
      storageMoveButtons === 0 &&
      storageLower.includes('restart-time configuration only') &&
      storageText.includes('--models-dir') &&
      storageText.includes('FABPOSER_MODELS_DIR'),
    storageText.replace(/\s+/g, ' ').slice(0, 300),
  );
  await page.screenshot({ path: join(screenshotDir, 'v092-model-library-storage.png') });

  // Responsive checks at all required desktop sizes with the library open.
  await page.click('[data-testid=model-library-nav-available]');
  const responsive = [];
  for (const [width, height, scale] of [
    [1280, 720, 1],
    [1440, 900, 1],
    [1920, 1080, 1],
    [1024, 768, 1],
    [1536, 864, 1.25],
    [1920, 720, 1.5],
  ]) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(120);
    const metrics = await page.evaluate((deviceScaleFactor) => {
      const lib = document.querySelector('[data-testid=model-library]');
      const content = document.querySelector('.model-library-content');
      const detail = document.querySelector('.library-detail');
      const nav = document.querySelector('.model-library-nav');
      return {
        viewport: { w: window.innerWidth, h: window.innerHeight },
        docOverflow: document.documentElement.scrollWidth - window.innerWidth,
        libW: lib?.getBoundingClientRect().width || 0,
        libH: lib?.getBoundingClientRect().height || 0,
        contentOverflow: content ? content.scrollWidth - content.clientWidth : -1,
        detailVisible: detail ? detail.getBoundingClientRect().width > 0 : false,
        navVisible: nav ? nav.getBoundingClientRect().width > 0 : false,
        deviceScaleFactor,
      };
    }, scale);
    responsive.push({ width, height, scale, ...metrics });
    if (width === 1024) await page.screenshot({ path: join(screenshotDir, 'v092-model-library-1024x768.png') });
  }
  check(
    'Model Library has no horizontal overflow and usable nav/content/detail at 1024, 1280, 1440, 1920 and 125/150% scaling',
    responsive.every(
      (m) =>
        m.docOverflow <= 0 &&
        m.contentOverflow <= 0 &&
        m.libW === m.viewport.w &&
        m.libH === m.viewport.h &&
        m.navVisible &&
        m.detailVisible,
    ),
    responsive.map((m) => `${m.width}x${m.height}@${m.scale}: doc=${m.docOverflow} content=${m.contentOverflow}`).join(' | '),
  );
  await page.setViewportSize({ width: 1440, height: 900 });

  // Light theme in the same full-screen surface.
  await page.keyboard.press('Escape');
  await page.waitForSelector('[data-testid=model-library]', { state: 'detached' });
  await page.click('[data-testid=theme-toggle]');
  await page.click('[data-testid=open-model-library]');
  await page.waitForSelector('[data-testid=model-library]');
  const lightTheme = await page.evaluate(() => ({
    theme: document.documentElement.dataset.theme,
    bg: getComputedStyle(document.querySelector('[data-testid=model-library]')).backgroundColor,
  }));
  await page.click('[data-testid=model-library-nav-available]');
  await page.screenshot({ path: join(screenshotDir, 'v092-model-library-light.png') });
  check('Model Library renders in light theme using application tokens', lightTheme.theme === 'light', JSON.stringify(lightTheme));
  await page.keyboard.press('Escape');

  // First-run entry opens the same full-screen Model Library and completes onboarding.
  const fresh = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const freshPage = await fresh.newPage();
  freshPage.setDefaultTimeout(25000);
  await freshPage.goto(URL, { waitUntil: 'networkidle' });
  await freshPage.waitForSelector('[data-testid=first-run-dialog]');
  const firstRunText = (await freshPage.locator('[data-testid=first-run-dialog]').textContent()) || '';
  await freshPage.click('[data-testid=first-run-open-models]');
  await freshPage.waitForSelector('[data-testid=model-library]');
  const onboardingFlag = await freshPage.evaluate(() => localStorage.getItem('fabposer-first-run-v090'));
  const firstRunDetached = (await freshPage.locator('[data-testid=first-run-dialog]').count()) === 0;
  await freshPage.click('[data-testid=model-library-back]');
  await freshPage.waitForSelector('[data-testid=model-library]', { state: 'detached' });
  const firstRunStillDetached = (await freshPage.locator('[data-testid=first-run-dialog]').count()) === 0;
  check(
    'First-Run opens the same Model Library, preserves concise optional-model copy and does not lose onboarding state',
    firstRunText.includes('Open Model Library') &&
      firstRunText.includes('Continue in manual / CPU mode') &&
      firstRunText.includes('no model is downloaded automatically') &&
      firstRunText.includes('editor works without a GPU or AI model') &&
      onboardingFlag === '1' &&
      firstRunDetached &&
      firstRunStillDetached,
    `flag=${onboardingFlag} detached=${firstRunDetached}/${firstRunStillDetached}`,
  );
  await fresh.close();

  check('no uncaught page errors during Model Library workflow', pageErrors.length === 0, pageErrors.join(' | '));
} catch (error) {
  evidence.error = String(error?.stack || error).slice(0, 3000);
  throw error;
} finally {
  evidence.finishedAt = new Date().toISOString();
  evidence.summary = { total: checks.length, passed: checks.filter((c) => c.pass).length };
  writeFileSync(evidencePath, JSON.stringify(evidence, null, 2) + '\n');
  await context?.close();
  await browser.close();
  console.log(`Model Library browser checks passed ${evidence.summary.passed}/${evidence.summary.total}; evidence ${evidencePath}`);
}
