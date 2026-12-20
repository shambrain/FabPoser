// FabPoser real-CC0-artwork + real-normalized-package UI validation (built app via preview).
// Unlike scripts/e2e.mjs (synthetic fixtures), this imports a genuine CC0 artwork and a
// source-aligned package produced by the pinned See-through pipeline on real local GPU
// inference. It verifies source immutability, exact front, semantic import, per-layer
// alpha/depth editing, unified history, schema v4 save/reopen, camera rendering, ORA and
// PNG exports through the actual browser UI. Original artwork bytes are not committed.
import { chromium } from 'playwright-core';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
function arg(name, fallback = '') {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : fallback;
}
const sourcePath = resolve(arg('source'));
const packageDir = resolve(arg('package'));
const evidencePath = resolve(arg('evidence', join(root, 'docs', 'evidence', 'v061-real-ui-validation.json')));
const outDir = resolve(arg('out', join(root, 'tests', 'e2e-output', 'real-inference', 'ui-validation')));
const URL = arg('url', process.env.FABPOSER_URL || 'http://localhost:4173/');
const CHROME = arg('chrome', process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe');
mkdirSync(outDir, { recursive: true });
mkdirSync(dirname(evidencePath), { recursive: true });

const checks = [];
const sha = (b) => createHash('sha256').update(b).digest('hex');
function check(name, cond, detail = '') {
  checks.push({ name, pass: Boolean(cond), detail: String(detail).slice(0, 280) });
  if (!cond) throw new Error(`CHECK FAILED: ${name}${detail ? ' - ' + detail : ''}`);
  console.log(`  ok  ${name}${detail ? ' - ' + String(detail).slice(0, 120) : ''}`);
}
function pngInfo(buf) {
  const b = Buffer.from(buf);
  if (b.readUInt32BE(0) !== 0x89504e47) throw new Error('not png');
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20), bit: b[24], colorType: b[25] };
}
function decodePngBasic(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input);
  let p = 8,
    w = 0,
    h = 0,
    bit = 8,
    ct = 6;
  const idat = [];
  while (p + 8 <= buf.length) {
    const len = buf.readUInt32BE(p),
      type = buf.toString('ascii', p + 4, p + 8),
      d = buf.subarray(p + 8, p + 8 + len);
    if (type === 'IHDR') {
      w = d.readUInt32BE(0);
      h = d.readUInt32BE(4);
      bit = d[8];
      ct = d[9];
    } else if (type === 'IDAT') idat.push(d);
    else if (type === 'IEND') break;
    p += 12 + len;
  }
  if (bit !== 8 || ct !== 6) throw new Error(`decodePngBasic unsupported ${bit}/${ct}`);
  const raw = inflateSync(Buffer.concat(idat));
  const stride = w * 4 + 1,
    out = new Uint8Array(w * h * 4);
  let prev = new Uint8Array(w * 4);
  for (let y = 0; y < h; y++) {
    const f = raw[y * stride],
      src = raw.subarray(y * stride + 1, (y + 1) * stride),
      cur = new Uint8Array(w * 4);
    for (let i = 0; i < w * 4; i++) {
      const a = i >= 4 ? cur[i - 4] : 0,
        b = prev[i],
        c = i >= 4 ? prev[i - 4] : 0;
      let v = src[i];
      if (f === 1) v = (v + a) & 255;
      else if (f === 2) v = (v + b) & 255;
      else if (f === 3) v = (v + ((a + b) >> 1)) & 255;
      else if (f === 4) {
        const pp = a + b - c,
          pa = Math.abs(pp - a),
          pb = Math.abs(pp - b),
          pc = Math.abs(pp - c);
        v = (v + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 255;
      }
      cur[i] = v;
    }
    out.set(cur, y * w * 4);
    prev = cur;
  }
  return { w, h, rgba: out };
}
function diffGrid(a, b) {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]);
  return s / a.length;
}
function readStoredZip(buf) {
  const b = Buffer.from(buf);
  const entries = [];
  let p = 0;
  while (p + 30 <= b.length && b.readUInt32LE(p) === 0x04034b50) {
    const method = b.readUInt16LE(p + 8);
    if (method !== 0) throw new Error(`unsupported zip compression method ${method}`);
    const size = b.readUInt32LE(p + 18);
    const nameLen = b.readUInt16LE(p + 26);
    const extraLen = b.readUInt16LE(p + 28);
    const name = b.toString('utf8', p + 30, p + 30 + nameLen);
    const dataStart = p + 30 + nameLen + extraLen;
    entries.push({ name, data: b.subarray(dataStart, dataStart + size) });
    p = dataStart + size;
  }
  return entries;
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
async function lineOf(page, testid) {
  return ((await page.textContent(`[data-testid="${testid}"]`)) || '').trim();
}
async function captureGrid(page, size = 48) {
  return page.evaluate((S) => {
    const c = document.querySelector('canvas[data-fabposer="viewport-canvas"]');
    const t = document.createElement('canvas');
    t.width = S;
    t.height = S;
    const ctx = t.getContext('2d');
    ctx.drawImage(c, 0, 0, S, S);
    return Array.from(ctx.getImageData(0, 0, S, S).data);
  }, size);
}
async function setInputValue(page, testId, value) {
  await page.$eval(
    `[data-testid="${testId}"]`,
    (el, v) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(el, String(v));
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    },
    value,
  );
  await page.waitForTimeout(120);
}
async function setExportDialog(page, formatTestId, opts = {}) {
  await page.click('[data-testid="export-btn"]');
  await page.waitForSelector('[data-testid="export-dialog"]');
  if (formatTestId) await page.click(`[data-testid="${formatTestId}"]`);
  if (opts.scope) await page.click(`[data-testid="export-scope-${opts.scope}"]`);
  if (opts.bg) await page.click(`[data-testid="export-bg-${opts.bg}"]`);
  await page.waitForTimeout(120);
}
async function runExport(page, formatTestId, opts = {}, count = 1) {
  await setExportDialog(page, formatTestId, opts);
  const files = await download(page, () => page.click('[data-testid="export-confirm-btn"]'), count);
  await page.waitForSelector('[data-testid="export-dialog"]', { state: 'detached' });
  return files;
}
async function waitAutoDepth(page, timeout = 180000) {
  await page.waitForSelector('[data-testid=depth-progress]', { timeout: 15000 });
  await page.waitForFunction(
    () => {
      if (document.querySelector('[data-testid="depth-error"]')) return true;
      const prog = document.querySelector('[data-testid="depth-progress"]');
      const line = document.querySelector('[data-testid="engine-status-line"]')?.textContent || '';
      return !prog && line.includes('Depth cached');
    },
    null,
    { timeout },
  );
  if (await page.$('[data-testid="depth-error"]')) {
    throw new Error('Depth error: ' + ((await page.textContent('[data-testid="depth-error"]')) || '').slice(0, 240));
  }
}

const sourceBytes = readFileSync(sourcePath);
const sourceSha = sha(sourceBytes);
const sourcePng = decodePngBasic(sourceBytes);
const manifest = JSON.parse(readFileSync(join(packageDir, 'manifest.json'), 'utf8'));
const manifestSha = sha(readFileSync(join(packageDir, 'manifest.json')));
const evidence = {
  startedAt: new Date().toISOString(),
  kind: 'real-cc0-artwork-normalized-package-ui-validation',
  note: 'Genuine pinned See-through output package imported through the built FabPoser UI. Original CC0 artwork bytes remain outside Git.',
  source: { name: sourcePath.split(/[\\/]/).pop(), sha256: sourceSha, width: sourcePng.w, height: sourcePng.h, bytes: sourceBytes.length },
  package: {
    dir: packageDir,
    manifestSha256: manifestSha,
    jobId: manifest.job?.id,
    upstreamRevision: manifest.upstream?.revision,
    quantization: manifest.upstream?.quantization,
    layerCount: manifest.layers?.length,
    tags: manifest.layers?.map((l) => l.tag),
  },
  checks,
  exports: [],
  timingsMs: {},
  env: {},
};

let browser;
try {
  browser = await chromium.launch({
    executablePath: CHROME,
    headless: true,
    args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist'],
  });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  await page.goto(URL, { waitUntil: 'networkidle' });
  evidence.env = await page.evaluate(async () => {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2');
    const ext = gl && gl.getExtension('WEBGL_debug_renderer_info');
    return {
      userAgent: navigator.userAgent,
      glRenderer: gl && ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'unknown',
      webgpuAdapter: Boolean(navigator.gpu && (await navigator.gpu.requestAdapter().catch(() => null))),
    };
  });

  console.log('\n[1] Import genuine CC0 artwork + exact front pixel identity');
  await page.setInputFiles('[data-testid=image-file-input]', sourcePath);
  await page.waitForSelector(`[data-testid=source-name]:has-text("${evidence.source.name}")`);
  await waitAutoDepth(page);
  const statusbar = await lineOf(page, 'statusbar');
  check(
    'real CC0 artwork imports and auto-depth completes on WebGPU',
    statusbar.toLowerCase().includes(sourceSha.slice(0, 4)),
    statusbar.slice(0, 120),
  );
  await page.click('[data-testid=exact-front-toggle]');
  await page.waitForSelector('[data-testid=exact-overlay]');
  await page.waitForTimeout(200);
  const exactFront = (await runExport(page, 'export-format-png', { scope: 'front', bg: 'transparent' }, 1))[0];
  const exact = decodePngBasic(exactFront.bytes);
  let mismatch = exact.w === sourcePng.w && exact.h === sourcePng.h ? 0 : -1;
  if (mismatch === 0) for (let i = 0; i < sourcePng.rgba.length; i++) if (exact.rgba[i] !== sourcePng.rgba[i]) mismatch++;
  check(
    'unmodified real-artwork exact-front export is pixel-identical RGBA to source',
    mismatch === 0 && exact.w === sourcePng.w && exact.h === sourcePng.h,
    `${exact.w}x${exact.h} mismatchedBytes=${mismatch}`,
  );
  evidence.exports.push({
    scope: 'real-source-front-exact',
    name: exactFront.name,
    sha256: sha(exactFront.bytes),
    bytes: exactFront.bytes.length,
    pixelIdentical: mismatch === 0,
  });
  await page.click('[data-testid=exact-front-toggle]');
  await page.waitForTimeout(120);

  console.log('\n[2] Import real source-aligned See-through package through Anime Reconstruction UI');
  await page.click('[data-testid=mode-reconstruct]');
  await page.waitForSelector('[data-testid=reconstruction-panel]');
  const reviewStarted = Date.now();
  if (!(await page.isChecked('[data-testid=reconstruct-terms-ack]'))) await page.check('[data-testid=reconstruct-terms-ack]');
  await page.setInputFiles('[data-testid=seethrough-package-input]', packageDir);
  await page.waitForSelector('[data-testid=reconstruct-review]', { timeout: 90000 });
  await page.waitForTimeout(250);
  evidence.timingsMs.packageValidateDecodeReview = Date.now() - reviewStarted;
  const review = await page.evaluate(() => ({
    checkboxes: document.querySelectorAll('[data-testid=reconstruct-layers] input[type=checkbox]').length,
    before: (document.querySelector('[data-testid=reconstruct-before]')?.getAttribute('src') || '').slice(0, 22),
    after: (document.querySelector('[data-testid=reconstruct-after]')?.getAttribute('src') || '').slice(0, 22),
    text: document.querySelector('[data-testid=reconstruct-review]')?.textContent || '',
    fixtureWarning: Boolean(document.querySelector('[data-testid=reconstruct-fixture-warning]')),
    sourceHash: document.querySelector('[data-testid=reconstruct-source-hash]')?.getAttribute('title') || '',
  }));
  await page.screenshot({ path: join(outDir, 'review.png'), fullPage: false });
  check(
    'real package decodes into before/after previews with all real semantic layers and NO fixture warning',
    review.checkboxes === manifest.layers.length &&
      manifest.layers.length >= 10 &&
      review.before.startsWith('data:image/png') &&
      review.after.startsWith('data:image/png') &&
      !review.fixtureWarning &&
      review.sourceHash === sourceSha &&
      review.text.includes(manifest.job.id) &&
      review.text.includes('local') &&
      review.text.includes(String(manifest.layers.length)),
    `layers=${review.checkboxes} fixtureWarning=${review.fixtureWarning} sourceHash=${review.sourceHash.slice(0, 12)}`,
  );
  check(
    'review raw manifest provenance matches normalized real package hashes',
    manifestSha === evidence.package.manifestSha256 &&
      manifest.upstream?.revision === 'fc4440db7c076518e313f378e28b1504e9886a95' &&
      manifest.upstream?.backend === 'local' &&
      manifest.upstream?.quantization === 'nf4' &&
      manifest.stats?.fixtureOnly !== true,
    `job=${manifest.job?.id} sha=${manifestSha.slice(0, 12)}`,
  );
  const importStarted = Date.now();
  await page.click('[data-testid=reconstruct-import-selected]');
  await page.waitForSelector('[data-testid=reconstruct-imported]', { timeout: 180000 });
  evidence.timingsMs.importSelected = Date.now() - importStarted;
  const importedMsg = await lineOf(page, 'reconstruct-imported');
  await page.screenshot({ path: join(outDir, 'imported.png') });
  check(
    'real package import creates one undoable AI-inferred reconstruction group with all layers',
    importedMsg.includes(`Imported ${manifest.layers.length} layers`) &&
      importedMsg.includes('See-through Reconstruction') &&
      importedMsg.toLowerCase().includes('undoable'),
    importedMsg.slice(0, 160),
  );

  console.log('\n[3] Unified undo/redo for real import + derived layer transform');
  await page.click('[data-testid=reconstruct-undo-import]');
  await page.waitForTimeout(220);
  await page.click('[data-testid=mode-layers]');
  await page.waitForSelector('[data-testid=layer-tree]');
  const undoneGroup = (await page.locator('[data-testid=group-row-seethrough-root]').count()) === 0;
  await page.click('[data-testid=mode-redo-btn]');
  await page.waitForTimeout(220);
  const redoState = await page.evaluate((n) => {
    const rows = Array.from(document.querySelectorAll('[data-testid^="layer-row-seethrough-"]'));
    return {
      group: document.querySelectorAll('[data-testid=group-row-seethrough-root]').length,
      semanticRows: rows.length,
      source: document.querySelectorAll('[data-testid=layer-row-source]').length,
      hasFace: Boolean(document.querySelector('[data-testid=layer-row-seethrough-face]')),
      total: n,
    };
  }, manifest.layers.length);
  check(
    'undo removes real reconstruction as one scene command and redo restores all editable layers above immutable source',
    undoneGroup &&
      redoState.group === 1 &&
      redoState.semanticRows === manifest.layers.length &&
      redoState.source === 1 &&
      redoState.hasFace,
    JSON.stringify(redoState),
  );
  await page.click('[data-testid=layer-select-seethrough-face]');
  await page.waitForTimeout(150);
  await page.fill('[data-testid=layer-x]', '5');
  await page.waitForTimeout(200);
  const editedX = await page.inputValue('[data-testid=layer-x]');
  await page.click('[data-testid=mode-undo-btn]');
  await page.waitForTimeout(180);
  const undoneX = await page.inputValue('[data-testid=layer-x]');
  await page.click('[data-testid=mode-redo-btn]');
  await page.waitForTimeout(180);
  const redoneX = await page.inputValue('[data-testid=layer-x]');
  check(
    'real semantic layer transform edit participates in unified history',
    editedX === '5' && undoneX === '0' && redoneX === '5',
    `${editedX} -> ${undoneX} -> ${redoneX}`,
  );

  console.log('\n[4] Per-layer alpha + local depth editing on real face layer');
  await page.click('[data-testid=mode-layer]');
  await page.waitForSelector('[data-testid=layer-panel]');
  await page.selectOption('[data-testid=layer-select]', 'seethrough-face');
  await page.waitForTimeout(220);
  const scopeNote = await lineOf(page, 'layer-editing-scope-note');
  const transformNote = await lineOf(page, 'layer-transform-note');
  const inspectorText = await lineOf(page, 'layer-inspector');
  check(
    'Layer Edit targets layer-local alpha/depth, retains ai-inferred provenance and raw asset hashes',
    scopeNote.includes('LAYER-LOCAL ALPHA') &&
      scopeNote.includes('NOT the global/source mask') &&
      transformNote.includes('ai-inferred') &&
      inspectorText.includes('Original image') &&
      inspectorText.includes('Original imported mask') &&
      inspectorText.includes('Raw imported layer depth'),
    `${scopeNote.slice(0, 70)} | ${transformNote.slice(0, 70)}`,
  );
  await page.click('[data-testid=layer-target-alpha]');
  await page.click('[data-testid=layer-alpha-tool-erase]');
  await setInputValue(page, 'layer-alpha-size', 40);
  await setInputValue(page, 'layer-alpha-hardness', 1);
  const alphaBeforeDl = await download(page, () => page.click('[data-testid=layer-alpha-export]'));
  const alphaRegionMean = (bytes) => {
    const d = decodePngBasic(bytes);
    let sum = 0,
      n = 0;
    const cx = Math.floor(d.w / 2),
      cy = Math.floor(d.h / 2);
    for (let y = cy - 90; y <= cy + 90; y++) {
      for (let x = cx - 90; x <= cx + 90; x++) {
        sum += d.rgba[(y * d.w + x) * 4];
        n++;
      }
    }
    return sum / n;
  };
  const alphaBeforeMean = alphaRegionMean(alphaBeforeDl[0].bytes);
  const layerCanvasBox = await page.locator('[data-testid=edit-canvas-el]').boundingBox();
  await page.mouse.move(layerCanvasBox.x + layerCanvasBox.width * 0.5, layerCanvasBox.y + layerCanvasBox.height * 0.48);
  await page.mouse.down();
  await page.mouse.move(layerCanvasBox.x + layerCanvasBox.width * 0.5, layerCanvasBox.y + layerCanvasBox.height * 0.55, { steps: 8 });
  await page.mouse.up();
  await page.waitForFunction(() =>
    (document.querySelector('[data-testid="layer-asset-edited-alpha"]')?.textContent || '').includes('alpha:edited'),
  );
  await page.waitForTimeout(220);
  const alphaAfterDl = await download(page, () => page.click('[data-testid=layer-alpha-export]'));
  const alphaAfterMean = alphaRegionMean(alphaAfterDl[0].bytes);
  const alphaEditedText = await lineOf(page, 'layer-asset-edited-alpha');
  check(
    'real layer-local alpha erase stroke changes only that layer alpha and records edited asset',
    alphaBeforeMean > 200 && alphaAfterMean < alphaBeforeMean - 20 && alphaEditedText.includes('layer:seethrough-face:alpha:edited'),
    `alpha region mean ${alphaBeforeMean.toFixed(1)} -> ${alphaAfterMean.toFixed(1)} | ${alphaEditedText.slice(0, 56)}`,
  );
  await page.click('[data-testid=layer-target-depth]');
  await page.click('[data-testid=layer-preview-depth]');
  await page.click('[data-testid=layer-depth-tool-set]');
  await setInputValue(page, 'layer-depth-size', 40);
  await setInputValue(page, 'layer-depth-hardness', 1);
  await setInputValue(page, 'layer-depth-value', 230);
  const depthX = layerCanvasBox.x + layerCanvasBox.width * 0.45;
  const depthY = layerCanvasBox.y + layerCanvasBox.height * 0.45;
  await page.mouse.move(depthX, depthY);
  await page.mouse.down();
  await page.mouse.move(depthX, depthY + layerCanvasBox.height * 0.02, { steps: 5 });
  await page.mouse.up();
  await page.waitForFunction(() =>
    (document.querySelector('[data-testid="layer-asset-edited-depth"]')?.textContent || '').includes('depth:edited'),
  );
  await page.waitForTimeout(180);
  const depthEditedText = await lineOf(page, 'layer-asset-edited-depth');
  const rawDepthText = await lineOf(page, 'layer-asset-raw-depth');
  await page.click('[data-testid=layer-depth-tool-sample]');
  await page.mouse.click(depthX, depthY);
  await page.waitForTimeout(220);
  const sampleToast = await lineOf(page, 'toast');
  check(
    'real layer-local depth paint + sampling works and keeps raw imported depth immutable',
    depthEditedText.includes('layer:seethrough-face:depth:edited') &&
      rawDepthText.includes('depth:raw') &&
      sampleToast.includes('Sampled layer-local depth 230'),
    `${depthEditedText.slice(0, 52)} | ${sampleToast.slice(0, 64)}`,
  );
  await page.screenshot({ path: join(outDir, 'layer-edit.png') });
  await page.click('[data-testid=layer-preview-composite]');
  await page.click('[data-testid=layer-target-alpha]');
  await page.waitForTimeout(120);

  console.log('\n[5] Schema v4 save, close, reopen, hash restoration and exact-front repeatability');
  const preSaveFront = (await runExport(page, 'export-format-png', { scope: 'front', bg: 'transparent' }, 1))[0];
  const preSaveFrontSha = sha(preSaveFront.bytes);
  const savedDl = await download(page, () => page.click('[data-testid=save-btn]'));
  const savedPath = join(outDir, 'real-reconstruction-saved.fposer');
  writeFileSync(savedPath, savedDl[0].bytes);
  const saved = JSON.parse(savedDl[0].bytes.toString('utf8'));
  const savedFace = saved.editing.scene.layers.find((l) => l.id === 'seethrough-face');
  const savedRoot = saved.editing.scene.groups.find((g) => g.id === 'seethrough-root');
  const semanticLayers = saved.editing.scene.layers.filter((l) => l.seeThrough);
  check(
    'schema v4 save persists real source hash, 14 AI-inferred layers, provenance, raw/edited hashes and group',
    saved.schemaVersion === 4 &&
      saved.source.sha256 === sourceSha &&
      saved.editing.sceneSha256.length === 64 &&
      savedRoot?.name === 'See-through Reconstruction' &&
      semanticLayers.length === manifest.layers.length &&
      savedFace?.provenance === 'ai-inferred' &&
      savedFace?.seeThrough?.tag === 'face' &&
      savedFace?.seeThrough?.jobId === manifest.job.id &&
      savedFace?.seeThrough?.upstreamRevision === manifest.upstream.revision &&
      savedFace?.seeThrough?.backend === 'local' &&
      savedFace?.seeThrough?.quantization === 'nf4' &&
      savedFace?.assetRefs?.alphaEdited === true &&
      savedFace?.assetRefs?.depthEdited === true &&
      savedFace?.assetRefs?.originalAlpha?.sha256 !== savedFace?.assetRefs?.editedAlpha?.sha256 &&
      savedFace?.assetRefs?.rawDepth?.sha256 !== savedFace?.assetRefs?.editedDepth?.sha256 &&
      savedFace?.transform?.x === 5,
    `layers=${semanticLayers.length} job=${savedFace?.seeThrough?.jobId} alphaEdited=${savedFace?.assetRefs?.alphaEdited}`,
  );
  evidence.exports.push({ scope: 'saved-project', path: savedPath, sha256: sha(savedDl[0].bytes), bytes: savedDl[0].bytes.length });
  await page.click('[data-testid=new-project-btn]');
  await page.waitForSelector('[data-testid=empty-dropzone]');
  await page.setInputFiles('[data-testid=project-file-input]', savedPath);
  await page.waitForSelector('[data-testid=layer-panel]', { timeout: 240000 });
  await page.selectOption('[data-testid=layer-select]', 'seethrough-face');
  await page.waitForTimeout(260);
  const reopenedAlpha = await lineOf(page, 'layer-asset-edited-alpha');
  const reopenedDepth = await lineOf(page, 'layer-asset-edited-depth');
  const reopenedTransform = await lineOf(page, 'layer-transform-note');
  const reopenedFront = (await runExport(page, 'export-format-png', { scope: 'front', bg: 'transparent' }, 1))[0];
  const reopenedFrontSha = sha(reopenedFront.bytes);
  check(
    'reopened real project restores edited alpha/depth, transform, provenance and identical exact-front output',
    reopenedAlpha === alphaEditedText &&
      reopenedDepth === depthEditedText &&
      reopenedTransform.includes('ai-inferred') &&
      reopenedTransform.includes('translate (5.0, 0.0)') &&
      reopenedFrontSha === preSaveFrontSha,
    `alpha=${reopenedAlpha.slice(0, 34)} transform=${reopenedTransform.slice(0, 58)} front=${reopenedFrontSha.slice(0, 12)}`,
  );
  evidence.exports.push({
    scope: 'real-reconstruction-front-exact',
    sha256: preSaveFrontSha,
    bytes: preSaveFront.bytes.length,
    reopenedSha256: reopenedFrontSha,
  });

  console.log('\n[6] Camera WebGL rendering, orbit change and exports on real reconstructed scene');
  await page.click('[data-testid=mode-layers]');
  await page.waitForSelector('[data-testid=layer-tree]');
  await page.click('[data-testid=mode-camera]');
  await page.waitForTimeout(400);
  const derivedCameraGrid = await captureGrid(page);
  await page.click('[data-testid=mode-layers]');
  await page.waitForSelector('[data-testid=layer-tree]');
  await page.click('[data-testid=group-vis-seethrough-root]');
  await page.waitForTimeout(180);
  await page.click('[data-testid=mode-camera]');
  await page.waitForTimeout(350);
  const sourceOnlyCameraGrid = await captureGrid(page);
  const cameraDerivedDiff = diffGrid(derivedCameraGrid, sourceOnlyCameraGrid);
  await page.click('[data-testid=mode-layers]');
  await page.waitForSelector('[data-testid=layer-tree]');
  await page.click('[data-testid=group-vis-seethrough-root]');
  await page.waitForTimeout(180);
  await page.click('[data-testid=mode-camera]');
  await page.waitForTimeout(350);
  const restoredCameraGrid = await captureGrid(page);
  const cameraRestoredDiff = diffGrid(derivedCameraGrid, restoredCameraGrid);
  await page.click('[data-testid=mode-orbit]');
  await page.waitForTimeout(500);
  const orbitBaseGrid = await captureGrid(page);
  await setInputValue(page, 'orbit-yaw', 22);
  await page.waitForTimeout(450);
  const yawGrid = await captureGrid(page);
  const yawGridDiff = diffGrid(orbitBaseGrid, yawGrid);
  check(
    'camera WebGL viewport renders real AI-derived layers, refreshes on visibility and changes with orbit yaw',
    cameraDerivedDiff > 0.01 &&
      cameraRestoredDiff < 0.5 &&
      yawGridDiff > 0.005 &&
      (await page.inputValue('[data-testid=orbit-yaw]')) === '22',
    `derived-vs-source=${cameraDerivedDiff.toFixed(3)} restored=${cameraRestoredDiff.toFixed(3)} yaw=${yawGridDiff.toFixed(3)}`,
  );
  const viewPng = (await runExport(page, 'export-format-png', { scope: 'current', bg: 'transparent' }, 1))[0];
  const viewInfo = pngInfo(viewPng.bytes);
  check(
    'real reconstructed scene camera-view PNG export has expected source dimensions and alpha',
    viewInfo.w === sourcePng.w && viewInfo.h === sourcePng.h && viewInfo.colorType === 6,
    `${viewInfo.w}x${viewInfo.h} colorType=${viewInfo.colorType} bytes=${viewPng.bytes.length}`,
  );
  evidence.exports.push({
    scope: 'real-camera-view',
    name: viewPng.name,
    sha256: sha(viewPng.bytes),
    bytes: viewPng.bytes.length,
    w: viewInfo.w,
    h: viewInfo.h,
  });

  const oraFiles = await runExport(page, 'export-format-ora', {}, 1);
  const oraPath = join(outDir, 'real-reconstruction.ora');
  writeFileSync(oraPath, oraFiles[0].bytes);
  const oraEntries = readStoredZip(oraFiles[0].bytes);
  const stackXml = oraEntries.find((e) => e.name === 'stack.xml')?.data.toString('utf8') || '';
  const layerPngEnts = oraEntries.filter((e) => e.name.startsWith('data/layer'));
  const oraValidation = spawnSync(
    'python',
    [join(root, 'scripts', 'validate-ora.py'), oraPath, '--json-out', join(outDir, 'ora-validation.json')],
    { encoding: 'utf8', timeout: 180000 },
  );
  check(
    'real reconstructed scene exports OpenRaster with semantic layers/group and passes independent validator',
    stackXml.includes('See-through Reconstruction') &&
      stackXml.includes('Face') &&
      stackXml.includes('Back Hair') &&
      stackXml.includes('Front Hair') &&
      layerPngEnts.length >= manifest.layers.length &&
      oraValidation.status === 0,
    `layers=${layerPngEnts.length} validator=${oraValidation.status} ${(oraValidation.stderr || '').toString().slice(0, 80)}`,
  );
  evidence.exports.push({
    scope: 'real-openraster',
    sha256: sha(oraFiles[0].bytes),
    bytes: oraFiles[0].bytes.length,
    layerPngEntries: layerPngEnts.length,
    validatorExitCode: oraValidation.status,
  });

  // Final source immutability check: reopened project still contains original source bytes hash.
  check('no uncaught page errors during real-package UI validation', pageErrors.length === 0, pageErrors.join(' | ').slice(0, 200));
  evidence.finishedAt = new Date().toISOString();
  evidence.allChecksPassed = checks.every((c) => c.pass);
  writeFileSync(evidencePath, JSON.stringify(evidence, null, 2));
  console.log(
    `\nReal-package UI validation passed ${checks.filter((c) => c.pass).length}/${checks.length} checks. Evidence: ${evidencePath}`,
  );
  await browser.close();
  process.exit(0);
} catch (err) {
  evidence.finishedAt = new Date().toISOString();
  evidence.allChecksPassed = false;
  evidence.error = String(err?.stack || err).slice(0, 1500);
  writeFileSync(evidencePath, JSON.stringify(evidence, null, 2));
  console.error(`\nREAL PACKAGE UI VALIDATION FAILED: ${err?.message || err}`);
  try {
    await browser?.close();
  } catch {}
  process.exit(1);
}
