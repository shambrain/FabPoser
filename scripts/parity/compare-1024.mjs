// Native 1024x1024 parity check: live Tiefling default (depthmapSize 1024,
// effective input 1024) vs FabPoser v0.3 default (DA2 FP16 WebGPU 1024,
// Tiefling-compat shader/defaults). Records metrics in docs/evidence/parity-1024.json.
import { chromium } from 'playwright-core';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const out = join(root, 'tests', 'parity-output');
const evidence = join(root, 'docs', 'evidence');
mkdirSync(out, { recursive: true });
const sha = (b) => createHash('sha256').update(b).digest('hex');

function parsePng(input) {
  const buf = Buffer.from(input);
  let p = 8,
    w = 0,
    h = 0,
    ct = 6,
    bit = 8;
  const idat = [];
  while (p + 8 <= buf.length) {
    const len = buf.readUInt32BE(p);
    const type = buf.toString('ascii', p + 4, p + 8);
    const d = buf.subarray(p + 8, p + 8 + len);
    if (type === 'IHDR') {
      w = d.readUInt32BE(0);
      h = d.readUInt32BE(4);
      bit = d[8];
      ct = d[9];
    } else if (type === 'IDAT') idat.push(d);
    else if (type === 'IEND') break;
    p += 12 + len;
  }
  const ch = ct === 6 ? 4 : ct === 0 ? 1 : ct === 2 ? 3 : 0;
  const bp = bit === 16 ? 2 : 1;
  const bpp = ch * bp;
  const stride = w * bpp;
  const raw = inflateSync(Buffer.concat(idat));
  const acc = new Uint8Array(stride * h);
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
    acc.set(cur, y * stride);
    prev = cur;
  }
  const vals = new Float32Array(w * h);
  if (bit === 16) for (let i = 0; i < w * h; i++) vals[i] = ((acc[i * 2] << 8) | acc[i * 2 + 1]) / 65535;
  else for (let i = 0; i < w * h; i++) vals[i] = acc[i * ch] / 255;
  return { w, h, bit, ct, vals };
}

function metrics(live, ours, mask, label) {
  const W = live.w;
  let n = 0,
    ma = 0,
    mb = 0;
  for (let y = 0; y < live.h; y++)
    for (let x = 0; x < W; x++) {
      if (mask && !mask(x, y)) continue;
      ma += live.vals[y * W + x];
      mb += ours.vals[y * W + x];
      n++;
    }
  ma /= n;
  mb /= n;
  let mae = 0,
    sq = 0,
    w5 = 0,
    num = 0,
    da = 0,
    db = 0;
  for (let y = 0; y < live.h; y++)
    for (let x = 0; x < W; x++) {
      if (mask && !mask(x, y)) continue;
      const a = live.vals[y * W + x],
        b = ours.vals[y * W + x];
      const d = Math.abs(a - b);
      mae += d;
      sq += d * d;
      if (d * 255 <= 5) w5++;
      const xa = a - ma,
        xb = b - mb;
      num += xa * xb;
      da += xa * xa;
      db += xb * xb;
    }
  return {
    label,
    pearson: Number((num / Math.sqrt(da * db || 1)).toFixed(4)),
    meanAbsDiff8bit: Number(((mae / n) * 255).toFixed(2)),
    rmse8bit: Number((Math.sqrt(sq / n) * 255).toFixed(2)),
    within5Pct: Number(((w5 / n) * 100).toFixed(1)),
  };
}

const fixture = join(root, 'tests', 'fixtures', 'generated', 'synthetic-character-1024.png');
const live = parsePng(readFileSync(join(out, 'live-1024', 'tiefling-depth-output.png')));
const browser = await chromium.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist'],
});
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
const page = await context.newPage();
await page.goto('http://localhost:4173/', { waitUntil: 'networkidle' });
await page.setInputFiles('[data-testid=image-file-input]', fixture);
const t0 = Date.now();
await page.waitForFunction(
  () =>
    !document.querySelector('[data-testid="depth-progress"]') &&
    (document.querySelector('[data-testid="engine-status-line"]')?.textContent || '').includes('Depth cached'),
  null,
  { timeout: 120000 },
);
const status = ((await page.textContent('[data-testid="engine-status-line"]')) || '').trim();
const inferenceInfo = ((await page.textContent('[data-testid="depth-inference-info"]')) || '').trim();
const autoWallMs = Date.now() - t0;
await page.click('[data-testid="export-btn"]');
await page.waitForSelector('[data-testid="export-dialog"]');
await page.click('[data-testid="export-format-depth"]');
await page.click('[data-testid="export-depth-raw"]');
const dls = [];
page.on('download', (d) => dls.push(d));
await page.click('[data-testid="export-confirm-btn"]');
for (let i = 0; i < 60 && dls.length < 2; i++) await page.waitForTimeout(150);
const pngPath = join(out, 'fabposer-1024-depth_raw_16bit.png');
let sidecarPath = '';
for (const d of dls) {
  if (d.suggestedFilename().endsWith('.png')) await d.saveAs(pngPath);
  else {
    sidecarPath = join(out, 'fabposer-1024-sidecar.json');
    await d.saveAs(sidecarPath);
  }
}
await context.close();
await browser.close();

const ours = parsePng(readFileSync(pngPath));
const sidecar = sidecarPath ? JSON.parse(readFileSync(sidecarPath, 'utf8')) : null;
// Live Tiefling (1024 input -> 1022 output placed at top-left of 1024 canvas) leaves a 2px zero border.
let liveBorderZero = true;
for (let y = 0; y < 1024; y++) for (let x = 1022; x < 1024; x++) if (live.vals[y * 1024 + x] > 0.001) liveBorderZero = false;
// Resample live 1022x1022 region to 1024 to neutralise the upstream missing-rescale artifact.
const up = new Float32Array(1024 * 1024);
for (let y = 0; y < 1024; y++)
  for (let x = 0; x < 1024; x++) {
    const fx = Math.min(1021, Math.max(0, ((x + 0.5) * 1022) / 1024 - 0.5));
    const fy = Math.min(1021, Math.max(0, ((y + 0.5) * 1022) / 1024 - 0.5));
    const x0 = Math.floor(fx),
      y0 = Math.floor(fy),
      x1 = Math.min(1021, x0 + 1),
      y1 = Math.min(1021, y0 + 1),
      tx = fx - x0,
      ty = fy - y0;
    const a = live.vals[y0 * 1024 + x0],
      b = live.vals[y0 * 1024 + x1],
      c = live.vals[y1 * 1024 + x0],
      d = live.vals[y1 * 1024 + x1];
    up[y * 1024 + x] = a + (b - a) * tx + (c + (d - c) * tx - (a + (b - a) * tx)) * ty;
  }
const liveUp = { w: 1024, h: 1024, vals: up };
const report = {
  fixture: 'tests/fixtures/generated/synthetic-character-1024.png',
  fixtureSha256: sha(readFileSync(fixture)),
  live: {
    sourceDims: '1024x1024',
    effectiveTieflingInput: 1024,
    depthOutput: { w: live.w, h: live.h, bit: live.bit, ct: live.ct },
    zeroBorderRightBottomPx: liveBorderZero ? 2 : 0,
    note: 'Upstream places 1022x1022 model output at top-left of a 1024 canvas without rescaling; border pixels are zero.',
  },
  fabposer: {
    statusLine: status,
    inferenceInfo,
    autoWallMs,
    depth: { w: ours.w, h: ours.h, bit: ours.bit, ct: ours.ct },
    sha256: sha(readFileSync(pngPath)),
    sidecarModel: sidecar?.depth?.metadata?.modelId,
    sidecarPrecision: sidecar?.depth?.metadata?.precision,
    sidecarProvider: sidecar?.depth?.metadata?.provider,
    sidecarOutputDims: sidecar?.depth?.metadata?.outputDims,
    sidecarBitDepth: sidecar?.depth?.bitDepth,
  },
  metrics: [
    metrics(live, ours, null, 'live Tiefling 1024 (as rendered, incl. 2px zero border) vs FabPoser DA2 FP16 WebGPU 1024'),
    metrics(live, ours, (x, y) => x < 1022 && y < 1022, 'excluding live zero border (x<1022,y<1022)'),
    metrics(liveUp, ours, null, 'live 1022 region resampled to 1024 vs FabPoser proper inverse-letterbox 1024'),
  ],
};
writeFileSync(join(evidence, 'parity-1024.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
