// Reopen the authoritative FabPoser project for the Krita GUI validation run,
// apply the same interactive edits made in Krita (Group 1 opacity 50%,
// Face cutout opacity 60%), capture the hierarchy and export a fresh ORA for
// pixel comparison with Krita's round-trip ORA.
import { chromium } from 'playwright-core';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'docs', 'evidence', 'v051-krita');
const project = join(root, 'tests', 'e2e-output', 'v051-hierarchy-saved.fposer');
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(String(e)));
await page.goto(process.env.FABPOSER_URL || 'http://localhost:4173/');
await page.setInputFiles('[data-testid=project-file-input]', project);
await page.waitForSelector('[data-testid=layers-panel]');
await page.waitForTimeout(250);
await page.click('[data-testid=mode-layers]');
await page.waitForSelector('[data-testid=layer-tree]');

async function setRange(testId, value) {
  await page.locator(`[data-testid=${testId}]`).evaluate((el, v) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(el, String(v));
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);
  await page.waitForTimeout(120);
}
// Group 1: 80% -> 50% (Krita wrote 0.498039; 50% is the UI intent).
await page.click('[data-testid=group-select-group-1]');
await setRange('group-opacity', 0.5);
// Face cutout (layer-1): 100% -> 60%.
await page.click('[data-testid=layer-select-layer-1]');
await setRange('layer-opacity-slider', 0.6);
await page.waitForTimeout(200);
await page.screenshot({ path: join(out, 'fabposer-reopened-hierarchy.png') });

const rows = await page.evaluate(() =>
  [...document.querySelectorAll('[data-testid="layer-tree"] .layer-row')].map((el) => ({
    id: el.getAttribute('data-testid'),
    depth: el.getAttribute('data-depth'),
    text: el.textContent,
  })),
);
const opacityTexts = {
  group1: await page.locator('[data-testid=group-row-group-1]').textContent(),
  group2: await page.locator('[data-testid=group-row-group-2]').textContent(),
  layer1: await page.locator('[data-testid=layer-row-layer-1]').textContent(),
};

await page.click('[data-testid=export-btn]');
await page.waitForSelector('[data-testid=export-dialog]');
await page.click('[data-testid=export-format-ora]');
const downloadPromise = page.waitForEvent('download');
await page.click('[data-testid=export-confirm-btn]');
const download = await downloadPromise;
const bytes = readFileSync(await download.path());
writeFileSync(join(out, 'fabposer-recomposed.ora'), bytes);
writeFileSync(
  join(out, 'fabposer-reopened-state.json'),
  JSON.stringify({ rows, opacityTexts, exported: download.suggestedFilename(), bytes: bytes.length, pageErrors }, null, 2),
);
await browser.close();
console.log(JSON.stringify({ rows: rows.length, opacityTexts, bytes: bytes.length, pageErrors }));
