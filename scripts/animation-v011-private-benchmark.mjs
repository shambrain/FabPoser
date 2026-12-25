// Private 1024x1024 representative-scene performance measurement on FposerLabs artwork.
// Writes only below ignored FposerLabs/Reports/v011-corpus.
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'FposerLabs', 'Reports', 'v011-corpus');
mkdirSync(outDir, { recursive: true });
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const port = Number(process.env.FABPOSER_V011_PRIV_BENCH_PORT || 4179);
const baseUrl = process.env.FABPOSER_URL || `http://127.0.0.1:${port}/`;
const assetPath = join(root, 'FposerLabs', 'champ.png');
const sha = (b) => createHash('sha256').update(b).digest('hex');
const round = (v, d = 2) => Math.round(v * 10 ** d) / 10 ** d;
const report = {
  startedAt: new Date().toISOString(),
  kind: 'fabposer-v011-private-performance',
  asset: { relativePath: 'FposerLabs/champ.png', sha256: sha(readFileSync(assetPath)), bytes: readFileSync(assetPath).length },
  note: 'Headless Chromium on the local machine; effective update FPS counts playhead/state changes that trigger actual stage redraws. Not extrapolated to other hardware.',
  runs: [],
};
let server = null;
if (!process.env.FABPOSER_URL) {
  server = spawn(
    process.execPath,
    [join(root, 'node_modules', 'vite', 'bin', 'vite.js'), 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
    { cwd: root, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true },
  );
  for (let i = 0; i < 120; i++) {
    try {
      if ((await fetch(baseUrl)).ok) break;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
}
const browser = await chromium.launch({
  executablePath: CHROME,
  headless: true,
  args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist'],
});
try {
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, acceptDownloads: true });
  await context.addInitScript(() => {
    try {
      window.localStorage.setItem('fabposer-animation-advanced-v1', '1');
    } catch {
      // ignore storage failures
    }
  });
  const page = await context.newPage();
  page.setDefaultTimeout(45000);
  page.on('dialog', (d) => void d.accept());
  await page.goto(`${baseUrl}?workspace=animation`, { waitUntil: 'networkidle' });
  const setRange = async (selector, value) => {
    await page.locator(selector).evaluate((el, v) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(el, String(v));
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }, value);
  };
  for (const grid of [8, 16]) {
    await page.locator('[data-testid=new-animation-project]').click();
    await page.waitForSelector('[data-testid=animation-empty-state]');
    await page.locator('[data-testid=animation-image-input]').setInputFiles(assetPath);
    await page.waitForFunction(() => document.querySelector('[data-testid=animation-status]')?.textContent?.includes('Imported'));
    await page.waitForSelector('[data-testid=animation-canvas]');
    const preview = page.locator('[data-testid=animation-source-preview]');
    const box = await preview.boundingBox();
    await page.mouse.click(box.x + 4, box.y + 4);
    await page.waitForFunction(() => document.querySelector('[data-testid=key-enabled-checkbox]')?.checked === true);
    await setRange('[data-testid=key-tolerance-input]', 0.08);
    await setRange('[data-testid=key-softness-input]', 0.04);
    await page.locator('[data-testid=hole-radius-input]').fill('64');
    await page.locator('[data-testid=preview-mode-after]').click();
    await page.waitForTimeout(250);
    await page.locator('[data-testid=analyze-objects-btn]').click();
    await page.waitForSelector('[data-testid=proposal-list]');
    await page.locator('[data-testid=approve-all-btn]').click();
    await page.locator('[data-testid=apply-approved-objects-btn]').click();
    await page.waitForFunction(() =>
      (document.querySelector('[data-testid=scene-hierarchy]')?.closest('.anim-card')?.textContent || '').includes('object(s)'),
    );
    const bgRow = page.locator('[data-testid^="node-row-"]').filter({ hasText: 'Reconstructed background' }).first();
    if ((await bgRow.count()) > 0) await bgRow.locator('[data-testid^="toggle-visible-"]').click();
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
    await page.locator('[data-testid=rig-mesh-res-input]').fill(String(grid));
    const tRig = performance.now();
    await page.locator('[data-testid=create-rig-btn]').click();
    await page.waitForSelector('[data-testid=rig-status]');
    const rigClickMs = round(performance.now() - tRig);
    const status = (await page.locator('[data-testid=rig-status]').innerText()).replace(/\s+/g, ' ').slice(0, 150);
    const heapAfterRig = await page.evaluate(() => Math.round((performance.memory.usedJSHeapSize / 1024 ** 2) * 100) / 100);

    await page.locator('[data-testid=bone-select]').selectOption('bone:upper-arm.l');
    const rotation = page.locator('[data-testid=bone-rotation-input]');
    const bind = Number(await rotation.inputValue());
    await page.locator('[data-testid=record-btn]').click();
    await page.waitForFunction(() => (document.querySelector('[data-testid=record-btn]')?.textContent || '').includes('Stop'));
    await page.waitForTimeout(160);
    await rotation.fill(String(bind + 40));
    await rotation.dispatchEvent('change');
    await page.locator('[data-testid=camera-zoom-input]').fill('1.25');
    await page.locator('[data-testid=camera-zoom-input]').dispatchEvent('change');
    await page.locator('[data-testid=camera-panX-input]').fill('0.08');
    await page.locator('[data-testid=camera-panX-input]').dispatchEvent('change');
    await page.waitForTimeout(320);
    await page.locator('[data-testid=record-btn]').click();
    await page.waitForFunction(() => document.querySelector('[data-testid=record-btn]')?.textContent === 'Record');
    const clip = (await page.locator('[data-testid=clip-summary]').innerText()).replace(/\s+/g, ' ');
    const heapAfterRecord = await page.evaluate(() => Math.round((performance.memory.usedJSHeapSize / 1024 ** 2) * 100) / 100);

    await page.locator('[data-testid=loop-checkbox]').check();
    const playback = await page.evaluate(async () => {
      const btn = document.querySelector('[data-testid=play-btn]');
      const slider = document.querySelector('[data-testid=playhead-input]');
      const rafTimes = [];
      const playheads = [];
      let running = true;
      const sample = (now) => {
        if (!running) return;
        rafTimes.push(now);
        if (slider instanceof HTMLInputElement) playheads.push(Number(slider.value));
        requestAnimationFrame(sample);
      };
      const start = performance.now();
      btn?.click();
      requestAnimationFrame(sample);
      await new Promise((r) => setTimeout(r, 3000));
      running = false;
      const elapsed = performance.now() - start;
      if ((document.querySelector('[data-testid=play-btn]')?.textContent || '').includes('Pause')) {
        document.querySelector('[data-testid=play-btn]')?.click();
      }
      const intervals = [];
      for (let i = 1; i < rafTimes.length; i++) intervals.push(rafTimes[i] - rafTimes[i - 1]);
      const sorted = [...intervals].sort((a, b) => a - b);
      const pct = (p) => sorted[Math.min(sorted.length - 1, Math.floor(p * (sorted.length - 1)))] ?? 0;
      let changes = 0;
      for (let i = 1; i < playheads.length; i++) if (playheads[i] !== playheads[i - 1]) changes++;
      return {
        elapsedMs: Math.round(elapsed),
        rAFEffectiveFps: Math.round((rafTimes.length / elapsed) * 1000 * 100) / 100,
        frameIntervalMedianMs: Math.round(pct(0.5) * 100) / 100,
        frameIntervalP95Ms: Math.round(pct(0.95) * 100) / 100,
        frameIntervalMaxMs: Math.round(sorted[sorted.length - 1] * 100) / 100,
        playheadChanges: changes,
        effectivePlaybackUpdateFps: Math.round((changes / elapsed) * 1000 * 100) / 100,
      };
    });
    const exports = [];
    for (let i = 0; i < 3; i++) {
      const t = performance.now();
      const [download] = await Promise.all([page.waitForEvent('download'), page.locator('[data-testid=export-frame-btn]').click()]);
      await download.saveAs(join(outDir, `perf-${grid}-export-${i}.png`));
      exports.push(round(performance.now() - t, 1));
    }
    const heapAfter = await page.evaluate(() => Math.round((performance.memory.usedJSHeapSize / 1024 ** 2) * 100) / 100);
    const run = {
      grid,
      resolution: '1024x1024',
      rigClickToStatusMs: rigClickMs,
      rigStatus: status,
      recordedClip: clip,
      playback,
      singleFrameExportMs: exports,
      singleFrameExportMeanMs: round(exports.reduce((a, b) => a + b, 0) / exports.length, 1),
      heapMb: { afterImportRig: heapAfterRig, afterRecord: heapAfterRecord, afterPlaybackExport: heapAfter },
      targetMet24Fps: playback.effectivePlaybackUpdateFps >= 24,
    };
    report.runs.push(run);
    console.log(
      `private 1024/grid${grid}: rig ${rigClickMs} ms · effective playback ${playback.effectivePlaybackUpdateFps} fps (rAF ${playback.rAFEffectiveFps}) · export mean ${run.singleFrameExportMeanMs} ms · target ${run.targetMet24Fps ? 'MET' : 'NOT MET'}`,
    );
  }
  report.finishedAt = new Date().toISOString();
  writeFileSync(join(outDir, 'performance-private.json'), JSON.stringify(report, null, 2) + '\n');
  const md = [
    '# FabPoser v0.11 private 1024x1024 performance measurement',
    '',
    `Asset: \`${report.asset.relativePath}\` · SHA-256 \`${report.asset.sha256}\` · ${report.asset.bytes} bytes`,
    `Environment: ${report.note}`,
    '',
    '| Mesh grid | Rig click→status | Effective playback updates/s | rAF cadence/s | Export PNG mean | Heap after rig / record / playback | 24 FPS target |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    ...report.runs.map(
      (r) =>
        `| ${r.grid} (${r.grid * r.grid} verts) | ${r.rigClickToStatusMs} ms | ${r.playback.effectivePlaybackUpdateFps} | ${r.playback.rAFEffectiveFps} | ${r.singleFrameExportMeanMs} ms | ${r.heapMb.afterImportRig} / ${r.heapMb.afterRecord} / ${r.heapMb.afterPlaybackExport} MB | ${r.targetMet24Fps ? 'met' : 'NOT met'} |`,
    ),
    '',
    'Measured on headless Chromium against the actual built Animation Lab; outputs remain under ignored FposerLabs/Reports/v011-corpus.',
    '',
  ].join('\n');
  writeFileSync(join(outDir, 'performance-private.md'), md);
  console.log('Private performance report:', relative(root, outDir));
} finally {
  await browser.close();
  server?.kill();
}
