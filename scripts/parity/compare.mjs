// Tiefling parity & model comparison harness (v0.3).
// Requires: `npm run build`, preview server on :4173, and a prior live capture
// (scripts/parity/tiefling-live.mjs). Captures FabPoser depth outputs, raw
// 16-bit depth PNGs, canvas frames and model timings, computes numerical
// comparison metrics against the deployed Tiefling site, and builds a
// comparison sheet under docs/evidence/.
import { chromium } from 'playwright-core';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import { encodePng } from '../../src/lib/png.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const outDir = join(root, 'tests', 'parity-output');
const evidenceDir = join(root, 'docs', 'evidence');
mkdirSync(outDir, { recursive: true });
mkdirSync(evidenceDir, { recursive: true });
const fixture = join(root, 'tests', 'fixtures', 'generated', 'synthetic-character.png');
const liveDir = join(outDir, 'live-default');
const URL_BASE = process.env.FABPOSER_URL || 'http://localhost:4173/';
const sha = (b) => createHash('sha256').update(b).digest('hex');

// ---------- PNG decoding (8-bit RGBA/gray + 16-bit gray, filters 0..4) ----------
function decodePng(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input);
  let p = 8,
    w = 0,
    h = 0,
    bit = 8,
    ct = 6,
    interlace = 0;
  const idat = [];
  while (p + 8 <= buf.length) {
    const len = buf.readUInt32BE(p);
    const type = buf.toString('ascii', p + 4, p + 8);
    const data = buf.subarray(p + 8, p + 8 + len);
    if (type === 'IHDR') {
      w = data.readUInt32BE(0);
      h = data.readUInt32BE(4);
      bit = data[8];
      ct = data[9];
      interlace = data[12];
    } else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    p += 12 + len;
  }
  if (interlace !== 0) throw new Error('interlaced not supported');
  const channels = ct === 6 ? 4 : ct === 0 ? 1 : ct === 2 ? 3 : ct === 4 ? 2 : 0;
  const bytesPer = bit === 16 ? 2 : 1;
  const bpp = channels * bytesPer;
  const stride = w * bpp;
  const raw = inflateSync(Buffer.concat(idat));
  const out = new Uint8Array(stride * h);
  let prev = new Uint8Array(stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)];
    const src = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const cur = new Uint8Array(stride);
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? cur[i - bpp] : 0,
        b = prev[i],
        c = i >= bpp ? prev[i - bpp] : 0;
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
    out.set(cur, y * stride);
    prev = cur;
  }
  // Normalize to 0..1 Float32 using first channel / luminance.
  const vals = new Float32Array(w * h);
  if (bit === 16) {
    for (let i = 0; i < w * h; i++) vals[i] = ((out[i * 2] << 8) | out[i * 2 + 1]) / 65535;
  } else if (ct === 6 || ct === 2) {
    for (let i = 0; i < w * h; i++) vals[i] = out[i * channels] / 255;
  } else {
    for (let i = 0; i < w * h; i++) vals[i] = out[i * channels] / 255;
  }
  return { w, h, bitDepth: bit, colorType: ct, values: vals };
}

function pearson(a, b) {
  const n = Math.min(a.length, b.length);
  let ma = 0,
    mb = 0;
  for (let i = 0; i < n; i++) {
    ma += a[i];
    mb += b[i];
  }
  ma /= n;
  mb /= n;
  let num = 0,
    da = 0,
    db = 0;
  for (let i = 0; i < n; i++) {
    const x = a[i] - ma,
      y = b[i] - mb;
    num += x * y;
    da += x * x;
    db += y * y;
  }
  return num / Math.sqrt(da * db || 1);
}

function compareDepth(a, b, labelA, labelB) {
  if (a.w !== b.w || a.h !== b.h) throw new Error(`Depth size mismatch ${a.w}x${a.h} vs ${b.w}x${b.h}`);
  const n = a.w * a.h;
  let mae = 0,
    sq = 0,
    within5 = 0,
    max = 0;
  for (let i = 0; i < n; i++) {
    const d = Math.abs(a.values[i] - b.values[i]);
    mae += d;
    sq += d * d;
    if (d * 255 <= 5) within5++;
    if (d > max) max = d;
  }
  return {
    pair: `${labelA} vs ${labelB}`,
    pearson: Number(pearson(a.values, b.values).toFixed(4)),
    meanAbsDiff8bit: Number(((mae / n) * 255).toFixed(2)),
    rmse8bit: Number((Math.sqrt(sq / n) * 255).toFixed(2)),
    maxDiff8bit: Number((max * 255).toFixed(1)),
    within5Of255Pct: Number(((within5 / n) * 100).toFixed(1)),
  };
}

function diffPng(a, b) {
  const rgba = new Uint8Array(a.w * a.h * 4);
  for (let i = 0; i < a.w * a.h; i++) {
    const d = Math.abs(a.values[i] - b.values[i]);
    const v = Math.min(1, d * 3);
    rgba[i * 4] = Math.round(v * 255);
    rgba[i * 4 + 1] = Math.round(Math.max(0, v - 0.5) * 255);
    rgba[i * 4 + 2] = Math.round(Math.min(1, Math.max(0, 1 - v)) * 40);
    rgba[i * 4 + 3] = 255;
  }
  return encodePng(rgba, a.w, a.h);
}

// ---------- FabPoser capture ----------
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist'],
});
const result = { startedAt: new Date().toISOString(), live: null, capture: {}, metrics: [], steps: [] };
const liveMeta = JSON.parse(readFileSync(join(liveDir, 'tiefling-live-result.json'), 'utf8'));
result.live = {
  settings: liveMeta.settings,
  modelRequests: liveMeta.modelRequests,
  generationWallMs: liveMeta.generationWallMs,
  depthImage: liveMeta.depthImage,
  finished: liveMeta.finished,
};
result.fixtureSource =
  'tests/fixtures/generated/synthetic-character.png (512x512 synthetic; the user-screenshot 2048x1593 source is not available locally)';
result.fixtureSha256 = sha(readFileSync(fixture));

async function runSession(forceWasm) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(URL_BASE + (forceWasm ? '?forceWasm=1' : ''), { waitUntil: 'networkidle' });

  const waitReady = async (prevText, timeout = 120000) => {
    await page.waitForFunction(
      (prev) => {
        const err = document.querySelector('[data-testid="depth-error"]');
        const prog = document.querySelector('[data-testid="depth-progress"]');
        const line = document.querySelector('[data-testid="engine-status-line"]')?.textContent || '';
        return Boolean(err) || (!prog && line.includes('Depth cached') && line !== prev);
      },
      prevText,
      { timeout },
    );
    const err = await page.$('[data-testid="depth-error"]');
    if (err) throw new Error('Depth error: ' + (await err.textContent()).replace(/\s+/g, ' ').slice(0, 300));
    return (await page.textContent('[data-testid="engine-status-line"]')) || '';
  };

  const exportDepth = async (label) => {
    await page.click('[data-testid="export-btn"]');
    await page.waitForSelector('[data-testid="export-dialog"]');
    await page.click('[data-testid="export-format-depth"]');
    await page.click('[data-testid="export-depth-raw"]');
    const downloads = [];
    const onDl = (d) => downloads.push(d);
    page.on('download', onDl);
    await page.click('[data-testid="export-confirm-btn"]');
    for (let i = 0; i < 60 && downloads.length < 2; i++) await page.waitForTimeout(150);
    page.off('download', onDl);
    if (downloads.length < 2) throw new Error(`Expected PNG + sidecar downloads, got ${downloads.length}`);
    const files = [];
    for (const d of downloads) {
      const name = d.suggestedFilename();
      const target = join(outDir, `${label}__${name}`);
      await d.saveAs(target);
      files.push({ name, path: target, bytes: readFileSync(target).length });
    }
    await page.waitForSelector('[data-testid="export-dialog"]', { state: 'detached' });
    return files;
  };

  const captureFrames = async (label) => {
    const box = await page.locator('[data-testid="viewport-host"]').boundingBox();
    const frames = {};
    for (const [name, fx, fy] of [
      ['center', 0.5, 0.5],
      ['left', 0.15, 0.3],
      ['right', 0.85, 0.7],
    ]) {
      await page.mouse.move(box.x + box.width * fx, box.y + box.height * fy);
      await page.waitForTimeout(2400);
      const dataUrl = await page.evaluate(() => {
        const c = document.querySelector('canvas[data-fabposer="viewport-canvas"]');
        const t = document.createElement('canvas');
        t.width = c.width;
        t.height = c.height;
        t.getContext('2d').drawImage(c, 0, 0);
        return t.toDataURL('image/png');
      });
      const file = join(outDir, `${label}-canvas-${name}.png`);
      writeFileSync(file, Buffer.from(dataUrl.split(',')[1], 'base64'));
      frames[name] = file;
    }
    return { frames, box };
  };

  const readDetails = async () => ({
    statusLine: ((await page.textContent('[data-testid="engine-status-line"]')) || '').trim(),
    depthCard: ((await page.textContent('[data-testid="depth-card"]')) || '').replace(/\s+/g, ' ').trim(),
    sourceLine: ((await page.textContent('[data-testid="depth-source-line"]')) || '').replace(/\s+/g, ' ').trim(),
    settings: await page.evaluate(() => ({
      depthMapSize: document.querySelector('[data-testid="depth-map-size"]')?.value,
      cameraMovement: document.querySelector('[data-testid="camera-movement"]')?.value,
      sensitivity: document.querySelector('[data-testid="sensitivity"]')?.value,
      expansion: document.querySelector('[data-testid="expansion-radius"]')?.textContent,
      shaderModeCompat: Boolean(document.querySelector('[data-testid="shader-mode-compat"]')?.getAttribute('aria-checked') === 'true'),
      qualityHigh: Boolean(document.querySelector('[data-testid="quality-high"]')?.getAttribute('aria-checked') === 'true'),
    })),
    inferenceInfo: ((await page.textContent('[data-testid="depth-inference-info"]').catch(() => '')) || '').trim(),
  });

  const t0 = Date.now();
  await page.setInputFiles('[data-testid="image-file-input"]', fixture);
  const defaultStatus = await waitReady('');
  const stepDefault = {
    label: forceWasm ? 'fast-quant-wasm-1024' : 'fast-fp16-webgpu-1024',
    preset: 'fast',
    size: 1024,
    forceWasm,
    autoStartWallMs: Date.now() - t0,
    status: defaultStatus,
    ...(await readDetails()),
  };
  const dlDefault = await exportDepth(stepDefault.label);
  stepDefault.depthPng = dlDefault[0].path;
  stepDefault.sidecarPng = dlDefault[1].path;
  const framesDefault = await captureFrames(stepDefault.label);
  stepDefault.frames = framesDefault.frames;
  result.steps.push(stepDefault);
  const captures = { [stepDefault.label]: stepDefault };

  const runStep = async (label, preset, size) => {
    if (preset === 'balanced') await page.click('[data-testid="model-preset-balanced"]');
    else await page.click('[data-testid="model-preset-fast"]');
    const sel = await page.$('[data-testid="depth-map-size"]');
    if (sel && size) {
      const opts = await page.$$eval('[data-testid="depth-map-size"] option', (els) => els.map((e) => e.value));
      if (opts.includes(String(size))) await page.selectOption('[data-testid="depth-map-size"]', String(size));
    }
    const prev = (await page.textContent('[data-testid="engine-status-line"]')) || '';
    const t = Date.now();
    await page.click('[data-testid="generate-depth-btn"]');
    const status = await waitReady(prev);
    const step = { label, preset, size, forceWasm, generateWallMs: Date.now() - t, status, ...(await readDetails()) };
    const dl = await exportDepth(label);
    step.depthPng = dl[0].path;
    step.sidecarPng = dl[1].path;
    step.frames = (await captureFrames(label)).frames;
    result.steps.push(step);
    captures[label] = step;
    return step;
  };

  if (!forceWasm) {
    await runStep('fast-fp16-webgpu-512', 'fast', 512);
    await runStep('fast-fp16-webgpu-768', 'fast', 768);
    await runStep('balanced-da3-webgpu-504', 'balanced', 504);
  } else {
    await runStep('balanced-da3-wasm-504', 'balanced', 504);
  }
  await context.close();
  return { captures, errors };
}

const gpuSession = await runSession(false);
const wasmSession = await runSession(true);
result.capture = { ...gpuSession.captures, ...wasmSession.captures };
result.pageErrors = [...gpuSession.errors, ...wasmSession.errors];

// ---------- numerical comparisons against live Tiefling ----------
const liveDepth = decodePng(readFileSync(join(liveDir, 'tiefling-depth-output.png')));
result.liveDepth = {
  w: liveDepth.w,
  h: liveDepth.h,
  bitDepth: liveDepth.bitDepth,
  colorType: liveDepth.colorType,
  note: 'Live Tiefling canvas depth output PNG (8-bit RGBA, raw before expansion)',
};
const decoded = {};
for (const [label, step] of Object.entries(result.capture)) {
  const pngBytes = readFileSync(step.depthPng);
  const dec = decodePng(pngBytes);
  decoded[label] = dec;
  const sidecar = existsSync(step.sidecarPng) ? JSON.parse(readFileSync(step.sidecarPng, 'utf8')) : null;
  step.depthExport = {
    w: dec.w,
    h: dec.h,
    bitDepth: dec.bitDepth,
    colorType: dec.colorType,
    sha256: sha(pngBytes),
    sidecarBitDepth: sidecar?.depth?.bitDepth,
    sidecarModel: sidecar?.depth?.metadata?.modelId,
    sidecarProvider: sidecar?.depth?.metadata?.provider,
  };
  result.metrics.push(compareDepth(liveDepth, dec, 'Live Tiefling (fp16 WebGPU 1024)', `FabPoser ${label}`));
  if (dec.w === liveDepth.w) {
    const diffFile = join(outDir, `diff-live-vs-${label}.png`);
    writeFileSync(diffFile, diffPng(liveDepth, dec));
    step.diffImage = diffFile;
  }
}
// Model-to-model and resolution comparisons within FabPoser.
if (decoded['fast-fp16-webgpu-1024'] && decoded['fast-fp16-webgpu-512'])
  result.metrics.push(
    compareDepth(decoded['fast-fp16-webgpu-1024'], decoded['fast-fp16-webgpu-512'], 'FabPoser fp16 1024', 'FabPoser fp16 512'),
  );
if (decoded['fast-fp16-webgpu-1024'] && decoded['fast-fp16-webgpu-768'])
  result.metrics.push(
    compareDepth(decoded['fast-fp16-webgpu-1024'], decoded['fast-fp16-webgpu-768'], 'FabPoser fp16 1024', 'FabPoser fp16 768'),
  );
if (decoded['fast-fp16-webgpu-1024'] && decoded['balanced-da3-webgpu-504'])
  result.metrics.push(
    compareDepth(decoded['fast-fp16-webgpu-1024'], decoded['balanced-da3-webgpu-504'], 'FabPoser DA2 fp16 1024', 'FabPoser DA3 Small 504'),
  );
if (decoded['fast-fp16-webgpu-1024'] && decoded['fast-quant-wasm-1024'])
  result.metrics.push(
    compareDepth(decoded['fast-fp16-webgpu-1024'], decoded['fast-quant-wasm-1024'], 'FabPoser fp16 WebGPU 1024', 'FabPoser INT8 WASM 1024'),
  );

// ---------- comparison sheet ----------
const toDataUrl = (p) => `data:image/png;base64,${readFileSync(p).toString('base64')}`;
const sheet = await browser.newPage({ viewport: { width: 1500, height: 1100 } });
const m = (label) => result.metrics.find((x) => x.pair.startsWith(label));
const cell = (title, src, sub = '') =>
  `<figure><img src="${src}" alt="${title}"/><figcaption><b>${title}</b><br/><span>${sub}</span></figcaption></figure>`;
const html = `<!doctype html><html><head><meta charset="utf-8"><style>
body{margin:0;padding:20px 24px;background:#0e1116;color:#e6ecf3;font-family:'Segoe UI',sans-serif;width:1500px;box-sizing:border-box}
h1{margin:0 0 4px;font-size:20px}p.sub{margin:0 0 14px;color:#8d99a8;font-size:11px}
h2{margin:14px 0 8px;font-size:12px;letter-spacing:1px;color:#7c8798;text-transform:uppercase}
.grid{display:grid;grid-template-columns:repeat(4,1fr);gap:12px}
figure{margin:0;background:#171d26;border:1px solid #242c38;border-radius:8px;overflow:hidden}
figure img{display:block;width:100%;height:210px;object-fit:contain;background:#0b0e13}
figcaption{padding:7px 9px;font-size:10.5px;line-height:1.4;color:#c9d3df} figcaption span{color:#7c8798}
.metrics{display:grid;grid-template-columns:1fr;gap:4px;font-size:11px;background:#10151c;border:1px solid #242c38;border-radius:8px;padding:10px 12px;line-height:1.5}
.row{display:grid;grid-template-columns:repeat(3,1fr);gap:12px}
code{color:#ffb08a}
</style></head><body>
<h1>FabPoser v0.3 — Tiefling parity &amp; model comparison</h1>
<p class="sub">Fixture: <code>${result.fixtureSource}</code> · SHA-256 <code>${result.fixtureSha256}</code> · Live Tiefling settings: ${JSON.stringify(liveMeta.settings)} · live model: ${(liveMeta.modelRequests || []).join(', ')} · live generation wall ${liveMeta.generationWallMs} ms</p>
<h2>Raw depth maps (before expansion)</h2>
<div class="grid">
${cell('Original source (512×512)', toDataUrl(fixture))}
${cell('Live Tiefling — raw depth (deployed app)', toDataUrl(join(liveDir, 'tiefling-depth-output.png')), 'fp16 WebGPU 1024 · 512×512 output')}
${cell('FabPoser — DA2 Small FP16 (WebGPU 1024, Tiefling-compat defaults)', toDataUrl(result.capture['fast-fp16-webgpu-1024'].depthPng), result.capture['fast-fp16-webgpu-1024'].inferenceInfo)}
${cell('FabPoser — DA3 Small FP32 (504×504)', toDataUrl(result.capture['balanced-da3-webgpu-504'].depthPng), result.capture['balanced-da3-webgpu-504'].inferenceInfo)}
${cell('Diff: live vs FabPoser fp16 1024 (red = larger)', toDataUrl(result.capture['fast-fp16-webgpu-1024'].diffImage), JSON.stringify(m('Live Tiefling')))}
${cell('FabPoser — DA2 FP16 (512×512)', toDataUrl(result.capture['fast-fp16-webgpu-512'].depthPng), result.capture['fast-fp16-webgpu-512'].inferenceInfo)}
${cell('FabPoser — DA2 FP16 (768×768)', toDataUrl(result.capture['fast-fp16-webgpu-768'].depthPng), result.capture['fast-fp16-webgpu-768'].inferenceInfo)}
${cell('FabPoser — DA2 INT8 (WASM 1024, fallback path)', toDataUrl(result.capture['fast-quant-wasm-1024'].depthPng), result.capture['fast-quant-wasm-1024'].inferenceInfo)}
</div>
<h2>Viewport frames at pointer center / left / right (live Tiefling vs FabPoser Tiefling-compat)</h2>
<div class="row">
${cell('Live Tiefling — center', toDataUrl(join(liveDir, 'tiefling-canvas-center.png')), '1440×900 canvas, fp16 WebGPU, sensitivity 0.5, focus 0.25, expansion 7')}
${cell('FabPoser v0.3 — center', toDataUrl(result.capture['fast-fp16-webgpu-1024'].frames.center), 'Tiefling-compat shader, DA2 fp16 1024, sensitivity 0.5, focus 0.25, expansion 7')}
${cell('FabPoser v0.3 — orbit DA3? (not applicable)', toDataUrl(result.capture['balanced-da3-webgpu-504'].frames.center), 'DA3 depth + same Tiefling-compat renderer')}
${cell('Live Tiefling — left pointer', toDataUrl(join(liveDir, 'tiefling-canvas-left.png')), 'raw viewport frame')}
${cell('FabPoser v0.3 — left pointer', toDataUrl(result.capture['fast-fp16-webgpu-1024'].frames.left), 'raw viewport canvas (872×814 CSS)')}
${cell('FabPoser v0.3 — right pointer', toDataUrl(result.capture['fast-fp16-webgpu-1024'].frames.right), 'raw viewport canvas (872×814 CSS)')}
</div>
<h2>Numerical metrics</h2>
<div class="metrics">
${result.metrics.map((x) => `<div><b>${x.pair}</b> — Pearson r = ${x.pearson}, mean |Δ| = ${x.meanAbsDiff8bit}/255, RMSE = ${x.rmse8bit}/255, max Δ = ${x.maxDiff8bit}, within 5/255 = ${x.within5Of255Pct}%</div>`).join('')}
</div>
<h2>Timings (from FabPoser UI / sidecar)</h2>
<div class="metrics">
${result.steps.map((s) => `<div><b>${s.label}</b> — ${s.statusLine} · ${s.inferenceInfo || ''} · wall ${s.autoStartWallMs ?? s.generateWallMs} ms · export ${s.depthExport?.bitDepth}-bit${s.depthExport?.sidecarModel ? ' · sidecar model ' + s.depthExport.sidecarModel + ' (' + s.depthExport.sidecarProvider + ')' : ''}</div>`).join('')}
</div>
</body></html>`;
await sheet.setContent(html, { waitUntil: 'load' });
await sheet.evaluate(() =>
  Promise.all(
    Array.from(document.images).map((i) =>
      i.complete
        ? null
        : new Promise((r) => {
            i.onload = i.onerror = r;
          }),
    ),
  ),
);
await sheet.waitForTimeout(300);
await sheet.screenshot({ path: join(evidenceDir, 'parity-comparison-sheet.png'), fullPage: true });
await sheet.close();
await browser.close();
result.finishedAt = new Date().toISOString();
writeFileSync(join(outDir, 'parity-report.json'), JSON.stringify(result, null, 2));
writeFileSync(join(evidenceDir, 'parity-report.json'), JSON.stringify(result, null, 2));
console.log('Captured steps:', result.steps.map((s) => `${s.label}: ${s.statusLine} | ${s.inferenceInfo || ''}`).join('\n  '));
console.log('\nMetrics:');
for (const x of result.metrics)
  console.log(`  ${x.pair}: r=${x.pearson} MAE=${x.meanAbsDiff8bit} RMSE=${x.rmse8bit} within5=${x.within5Of255Pct}%`);
console.log('\nSheet:', join(evidenceDir, 'parity-comparison-sheet.png'));
if (result.pageErrors.length) console.log('Page errors:', result.pageErrors);
