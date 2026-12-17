// Local artwork evaluation harness for FabPoser (v0.5).
// Drives the built app with Playwright against user-authorized local art in
// FposerLabs/ and writes review exports ONLY to ignored tests/e2e-output/.
// It never installs, copies or uploads the source artwork into the repository.
import { chromium } from 'playwright-core';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const artRoot = join(root, 'FposerLabs');
const outDir = join(root, 'tests', 'e2e-output', 'artwork-eval');
const evDir = join(root, 'docs', 'evidence');
mkdirSync(outDir, { recursive: true });
mkdirSync(evDir, { recursive: true });
const URL = process.env.FABPOSER_URL || 'http://localhost:4173/';
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const sha = (b) => createHash('sha256').update(b).digest('hex');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const CORPUS = [
  {
    id: 'champ',
    relPath: 'champ.png',
    scenario: 'Opaque square illustration (RGB PNG, no alpha)',
    tags: ['opaque', '1024-square'],
  },
  {
    id: 'default-large',
    relPath: 'DEFAULT.png',
    scenario: 'Large opaque RGBA illustration (2164×2159)',
    tags: ['opaque', 'large', 'non-square'],
  },
  {
    id: 'full-test-wide',
    relPath: 'Full test by auto assignign and creating objects with masking.png',
    scenario: 'Wide opaque RGBA illustration (2063×1286)',
    tags: ['opaque', 'wide', 'large'],
  },
  {
    id: 'tempjet',
    relPath: 'tempjet.png',
    scenario: 'Transparent RGBA jet cutout (1024²)',
    tags: ['transparent', 'cutout'],
  },
  {
    id: 'sss2',
    relPath: 'sss2.png',
    scenario: 'Non-power-of-two transparent RGBA illustration (768²)',
    tags: ['transparent', '768-npot'],
  },
  {
    id: 'benjamin',
    relPath: 'rabbit with objects/Benjamin.png',
    scenario: 'Transparent character with objects (1024²)',
    tags: ['transparent', 'character'],
  },
  {
    id: 'hammer',
    relPath: 'rabbit with objects/hammer.png',
    scenario: 'Transparent character/prop with soft partial-alpha edges (1024²)',
    tags: ['transparent', 'partial-alpha', 'soft-edges'],
  },
];

function pngInfo(buf) {
  const b = Buffer.from(buf);
  if (b.readUInt32BE(0) !== 0x89504e47) throw new Error('not png');
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20), bit: b[24], colorType: b[25] };
}
async function download(page, action, count = 1, timeout = 90000) {
  const dls = [];
  const onDl = (d) => dls.push(d);
  page.on('download', onDl);
  await action();
  const end = Date.now() + timeout;
  while (dls.length < count && Date.now() < end) await page.waitForTimeout(100);
  page.off('download', onDl);
  if (dls.length < count) throw new Error(`Expected ${count} download(s), got ${dls.length}`);
  const files = [];
  for (const d of dls) files.push({ name: d.suggestedFilename(), bytes: readFileSync(await d.path()) });
  return files;
}
async function setExportDialog(page, formatTestId, opts = {}) {
  await page.click('[data-testid="export-btn"]');
  await page.waitForSelector('[data-testid="export-dialog"]');
  if (formatTestId) await page.click(`[data-testid="${formatTestId}"]`);
  if (opts.scope) await page.click(`[data-testid="export-scope-${opts.scope}"]`);
  if (opts.bg) await page.click(`[data-testid="export-bg-${opts.bg}"]`);
  if (opts.res) await page.click(`[data-testid="export-res-${opts.res}"]`);
}
async function runExport(page, formatTestId, opts = {}, count = 1) {
  await setExportDialog(page, formatTestId, opts);
  const files = await download(page, () => page.click('[data-testid="export-confirm-btn"]'), count);
  await page.waitForSelector('[data-testid="export-dialog"]', { state: 'detached' });
  return files;
}
const lineOf = async (page, testid) => ((await page.textContent(`[data-testid="${testid}"]`)) || '').trim();

async function waitAutoDepth(page, prevLine, timeout = 150000) {
  await page.waitForFunction(
    (prev) => {
      if (document.querySelector('[data-testid="depth-error"]')) return true;
      const prog = document.querySelector('[data-testid="depth-progress"]');
      const line = document.querySelector('[data-testid="engine-status-line"]')?.textContent || '';
      return !prog && line.includes('Depth cached') && line !== prev;
    },
    prevLine,
    { timeout },
  );
  const err = await page.$('[data-testid="depth-error"]');
  if (err) throw new Error('Depth error: ' + (await err.textContent()).replace(/\s+/g, ' ').slice(0, 260));
}

async function main() {
  const missing = CORPUS.filter((c) => !existsSync(join(artRoot, c.relPath)));
  if (missing.length) throw new Error(`Missing local corpus files (not committed): ${missing.map((m) => m.relPath).join(', ')}`);
  const browser = await chromium.launch({
    executablePath: CHROME,
    headless: true,
    args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist'],
  });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const page = await context.newPage();
  page.setDefaultTimeout(60000);
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  await page.goto(URL, { waitUntil: 'networkidle' });
  const env = await page.evaluate(async () => {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2');
    const ext = gl && gl.getExtension('WEBGL_debug_renderer_info');
    const out = {
      userAgent: navigator.userAgent,
      glRenderer: gl && ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'unknown',
    };
    if (navigator.gpu) {
      try {
        const a = await navigator.gpu.requestAdapter();
        out.webgpuAdapter = Boolean(a);
        out.webgpuVendor = a?.info?.vendor;
        out.webgpuArch = a?.info?.architecture;
      } catch (e) {
        out.webgpuErr = String(e);
      }
    }
    return out;
  });
  const results = {
    startedAt: new Date().toISOString(),
    evaluator: 'scripts/evaluate-artwork.mjs (real built app via Playwright + Chrome)',
    authorizationNote:
      'User-supplied local art under FposerLabs/ was explicitly authorized for local evaluation. Originals and review sheets are NOT committed or redistributed; review exports live under ignored tests/e2e-output/artwork-eval/.',
    environment: env,
    corpusExcluded: [
      { path: 'FposerLabs/projectfile.png', reason: 'Branding/project icon asset, not an illustration evaluation target.' },
      {
        path: 'FposerLabs/GenerateImage_lxs2vhmh_parallax_view.png',
        reason: 'Existing app parallax export, not a source illustration.',
      },
    ],
    items: [],
  };

  for (const item of CORPUS) {
    const srcPath = join(artRoot, item.relPath);
    const srcBytes = readFileSync(srcPath);
    const srcSha = sha(srcBytes);
    const beforeStat = statSync(srcPath);
    console.log(`\n[evaluate] ${item.id} (${item.relPath}) ${srcSha.slice(0, 12)}...`);
    if (!(await page.locator('[data-testid=empty-dropzone]').isVisible())) {
      await page.click('[data-testid=new-project-btn]');
      await page.waitForSelector('[data-testid=empty-dropzone]');
    }
    const prevLine = await lineOf(page, 'engine-status-line');
    const t0 = Date.now();
    await page.setInputFiles('[data-testid=image-file-input]', srcPath);
    await page.waitForFunction(
      (name) => (document.querySelector('[data-testid="source-name"]')?.textContent || '').includes(name),
      basename(item.relPath),
      { timeout: 60000 },
    );
    await waitAutoDepth(page, prevLine);
    const depthWallMs = Date.now() - t0;
    await page.waitForTimeout(1200);
    const appInfo = await page.evaluate(() => {
      const src = document.querySelector('[data-testid="source-name"]')?.textContent || '';
      const status = document.querySelector('[data-testid="statusbar"]')?.textContent || '';
      const depth = document.querySelector('[data-testid="depth-source-line"]')?.textContent || '';
      return { sourceName: src.trim(), status: status.replace(/\s+/g, ' ').trim(), depthLabel: depth.replace(/\s+/g, ' ').trim() };
    });
    const depthStatus = await lineOf(page, 'engine-status-line');
    const depthInfo = await lineOf(page, 'depth-inference-info');
    const appScreenshot = join(outDir, `${item.id}-app.png`);
    await page.screenshot({ path: appScreenshot });
    console.log(`  depth ready in ${depthWallMs} ms; ${depthStatus}`);

    // 1) Exact front native export (will be pixel-compared against the original by build-artwork-sheets.py).
    await page.click('[data-testid=exact-front-toggle]');
    await page.waitForSelector('[data-testid=exact-overlay]');
    const frontFile = (await runExport(page, 'export-format-png', { scope: 'front', bg: 'transparent' }, 1))[0];
    writeFileSync(join(outDir, `${item.id}-front.png`), frontFile.bytes);
    const frontInfo = pngInfo(frontFile.bytes);
    await page.click('[data-testid=exact-front-toggle]');
    await page.waitForTimeout(150);

    // 2) Full/parallax export at 50% resolution (keeps local sheets bounded; output dims recorded).
    const vp = await page.locator('[data-testid=viewport-host]').boundingBox();
    await page.mouse.move(vp.x + vp.width * 0.8, vp.y + vp.height * 0.3);
    await page.waitForTimeout(1600);
    const fullFile = (await runExport(page, 'export-format-png', { scope: 'current', bg: 'transparent', res: '50' }, 1))[0];
    writeFileSync(join(outDir, `${item.id}-parallax.png`), fullFile.bytes);
    console.log(`  parallax exported ${fullFile.name} ${fullFile.bytes.length} bytes`);

    // 3) Stereo HSBS and Anaglyph exports at 50%.
    await page.click('[data-testid=stereo-bar-hsbs]');
    await page.waitForTimeout(200);
    const hsbsFile = (await runExport(page, 'export-format-png', { scope: 'current', bg: 'transparent', res: '50' }, 1))[0];
    writeFileSync(join(outDir, `${item.id}-hsbs.png`), hsbsFile.bytes);
    await page.click('[data-testid=stereo-bar-anaglyph]');
    await page.waitForTimeout(200);
    const anaglyphFile = (await runExport(page, 'export-format-png', { scope: 'current', bg: 'transparent', res: '50' }, 1))[0];
    writeFileSync(join(outDir, `${item.id}-anaglyph.png`), anaglyphFile.bytes);
    await page.click('[data-testid=stereo-bar-full]');
    await page.waitForTimeout(150);

    // 4) Orbitable 2.5D three-quarter export at 50%.
    await page.click('[data-testid=mode-orbit]');
    await page.waitForTimeout(150);
    await page.click('[data-testid=preset-three-quarter]');
    await page.waitForTimeout(600);
    const orbitFile = (await runExport(page, 'export-format-png', { scope: 'current', bg: 'transparent', res: '50' }, 1))[0];
    writeFileSync(join(outDir, `${item.id}-orbit.png`), orbitFile.bytes);
    const orbitWarning = (await page.locator('[data-testid=viewport-orbit-banner]').count()) > 0;
    const orbitYaw = await page.inputValue('[data-testid=orbit-yaw]');
    const orbitPitch = await page.inputValue('[data-testid=orbit-pitch]');
    await page.click('[data-testid=mode-tiefling]');
    await page.waitForTimeout(200);
    console.log(`  stereo + orbit exports complete (orbit yaw ${orbitYaw} pitch ${orbitPitch}, warning ${orbitWarning})`);

    // Quick interactive FPS sample in Tiefling full mode.
    await page.mouse.move(vp.x + vp.width * 0.75, vp.y + vp.height * 0.28);
    const fpsPromise = page.evaluate(
      () =>
        new Promise((resolve) => {
          const deltas = [];
          const start = performance.now();
          let last = start;
          function tick(now) {
            deltas.push(now - last);
            last = now;
            if (now - start < 900) requestAnimationFrame(tick);
            else resolve(deltas);
          }
          requestAnimationFrame(tick);
        }),
    );
    const deltas = await fpsPromise;
    const ds = deltas.slice(2).sort((a, b) => a - b);
    const avgMs = ds.reduce((a, b) => a + b, 0) / ds.length;
    const fps = Number((1000 / avgMs).toFixed(1));

    const afterBytes = readFileSync(srcPath);
    const afterStat = statSync(srcPath);
    const sourceHashUnchanged =
      sha(afterBytes) === srcSha && beforeStat.size === afterStat.size && beforeStat.mtimeMs === afterStat.mtimeMs;

    const local = {
      ...item,
      source: {
        relPath: `FposerLabs/${item.relPath}`,
        bytes: srcBytes.length,
        sha256: srcSha,
        sourceHashUnchanged,
        mtimeUnchanged: beforeStat.mtimeMs === afterStat.mtimeMs,
      },
      license: {
        status: 'user-supplied project-local art / evaluation-only',
        authorization:
          'Present in local FposerLabs/ workspace and authorized for this local evaluation; no third-party license is asserted and originals are not redistributed or committed.',
      },
      app: {
        sourceName: appInfo.sourceName,
        depthLabel: appInfo.depthLabel,
        depthStatus,
        depthInfo,
        depthWallMs,
        orbitWarning,
        orbitYaw: Number(orbitYaw),
        orbitPitch: Number(orbitPitch),
        fps,
        pageErrors: [...pageErrors],
        screenshot: `tests/e2e-output/artwork-eval/${item.id}-app.png`,
      },
      exports: {
        front: {
          name: frontFile.name,
          width: frontInfo.w,
          height: frontInfo.h,
          bytes: frontFile.bytes.length,
          sha256: sha(frontFile.bytes),
          path: `tests/e2e-output/artwork-eval/${item.id}-front.png`,
        },
        parallax: {
          name: fullFile.name,
          width: pngInfo(fullFile.bytes).w,
          height: pngInfo(fullFile.bytes).h,
          bytes: fullFile.bytes.length,
          sha256: sha(fullFile.bytes),
          path: `tests/e2e-output/artwork-eval/${item.id}-parallax.png`,
        },
        hsbs: {
          name: hsbsFile.name,
          width: pngInfo(hsbsFile.bytes).w,
          height: pngInfo(hsbsFile.bytes).h,
          bytes: hsbsFile.bytes.length,
          sha256: sha(hsbsFile.bytes),
          path: `tests/e2e-output/artwork-eval/${item.id}-hsbs.png`,
        },
        anaglyph: {
          name: anaglyphFile.name,
          width: pngInfo(anaglyphFile.bytes).w,
          height: pngInfo(anaglyphFile.bytes).h,
          bytes: anaglyphFile.bytes.length,
          sha256: sha(anaglyphFile.bytes),
          path: `tests/e2e-output/artwork-eval/${item.id}-anaglyph.png`,
        },
        orbit: {
          name: orbitFile.name,
          width: pngInfo(orbitFile.bytes).w,
          height: pngInfo(orbitFile.bytes).h,
          bytes: orbitFile.bytes.length,
          sha256: sha(orbitFile.bytes),
          path: `tests/e2e-output/artwork-eval/${item.id}-orbit.png`,
        },
      },
    };
    results.items.push(local);
    console.log(`  source unchanged=${sourceHashUnchanged}; fps ${fps}; errors ${pageErrors.length}`);
  }
  results.finishedAt = new Date().toISOString();
  results.pageErrors = pageErrors;
  results.summary = {
    illustrations: results.items.length,
    sourceHashUnchangedCount: results.items.filter((i) => i.source.sourceHashUnchanged).length,
    totalPageErrors: pageErrors.length,
  };
  writeFileSync(join(outDir, 'results.json'), JSON.stringify(results, null, 2));
  writeFileSync(join(evDir, 'v05-artwork-eval-results.json'), JSON.stringify(results, null, 2));
  await browser.close();
  console.log(
    `\nArtwork evaluation finished: ${results.summary.illustrations} illustrations, ${results.summary.sourceHashUnchangedCount} unchanged, ${pageErrors.length} page errors.`,
  );
}

main().catch((err) => {
  console.error('Artwork evaluation failed:', err);
  process.exit(1);
});
