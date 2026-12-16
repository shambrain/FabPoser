// Runs the real deployed Tiefling site (https://tiefling.app/) on a local image
// through its normal local processing workflow (drag & drop; no sharing/upload
// service is used). Captures generated depth, settings, timing and canvas frames.
// Usage: node scripts/parity/tiefling-live.mjs <image.png> <outDir> [depthmapSize] [queryExtra]
import { chromium } from 'playwright-core';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const imagePath = resolve(process.argv[2] || join(root, 'tests/fixtures/generated/synthetic-character.png'));
const outDir = resolve(process.argv[3] || join(root, 'tests/parity-output/live-default'));
const depthmapSize = process.argv[4] || '';
const extraQuery = process.argv[5] || '';
mkdirSync(outDir, { recursive: true });
const b64 = readFileSync(imagePath).toString('base64');
const fileName = imagePath.split(/[\\/]/).pop();

const browser = await chromium.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: true,
  args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist'],
});
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await context.newPage();
const logs = [];
const modelRequests = [];
const allRequests = [];
page.on('console', (m) => logs.push(`[${m.type()}] ${m.text()}`.slice(0, 400)));
page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));
page.on('request', (r) => {
  const u = r.url();
  if (/\.onnx/.test(u)) modelRequests.push(u);
  if (/tiefling\.app\/js\/worker\.js|onnxruntime|ort-wasm/.test(u)) allRequests.push(u);
});

const query = new URLSearchParams();
if (depthmapSize) query.set('depthmapSize', depthmapSize);
if (extraQuery)
  for (const kv of extraQuery.split('&')) {
    const [k, v] = kv.split('=');
    if (k) query.set(k, v ?? '');
  }
const url = 'https://tiefling.app/' + (query.toString() ? '?' + query.toString() : '');
const meta = { url, imagePath: fileName, startedAt: new Date().toISOString() };
try {
  const resp = await page.goto(url, { waitUntil: 'load', timeout: 60000 });
  meta.httpStatus = resp?.status();
  await page.waitForFunction(() => Boolean(window.Alpine) && Boolean(document.querySelector('[x-data]')?._x_dataStack), null, {
    timeout: 30000,
  });
  // Avoid the random example image fetching/generating: drop our local image immediately.
  await page.waitForTimeout(800);
  const t0 = Date.now();
  await page.evaluate(
    ({ b64, name }) => {
      const bin = atob(b64);
      const arr = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      const file = new File([arr], name, { type: 'image/png' });
      const dt = new DataTransfer();
      dt.items.add(file);
      const target = document.querySelector('canvas') || document.body;
      target.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
      target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
    },
    { b64, name: fileName },
  );

  let stateLog = [];
  let last = '';
  let finished = false;
  for (let i = 0; i < 240; i++) {
    await page.waitForTimeout(500);
    const snap = await page.evaluate(() => {
      const el = document.querySelector('[x-data]');
      const d = el && el._x_dataStack ? el._x_dataStack[0] : null;
      if (!d) return null;
      return {
        state: d.state,
        generating: d.generating,
        inputW: d.inputImage?.width,
        inputH: d.inputImage?.height,
        depthmapDataURL: d.depthmapDataURL ? String(d.depthmapDataURL).slice(0, 120) : null,
        hasDepthmap: Boolean(d.depthmapDataURL),
        focus: d.focus,
        baseMouseSensitivity: d.baseMouseSensitivity,
        expandDepthmapRadius: d.expandDepthmapRadius,
        depthmapSize: d.depthmapSize,
        devicePixelRatio: d.devicePixelRatio,
        error: d.error || null,
      };
    });
    if (snap) {
      const brief = `${snap.state ?? '?'}/${snap.inputW ?? '-'}x${snap.inputH ?? '-'}/depth:${snap.hasDepthmap}/gen:${snap.generating}`;
      if (brief !== last) {
        stateLog.push({ t: Date.now() - t0, ...snap, depthmapDataURL: undefined });
        last = brief;
      }
      if (snap.hasDepthmap && !snap.generating && snap.state === 'idle') {
        meta.generationWallMs = Date.now() - t0;
        meta.settings = snap;
        finished = true;
        break;
      }
    }
  }
  meta.stateLog = stateLog;
  meta.modelRequests = [...new Set(modelRequests)];
  meta.runtimeRequests = [...new Set(allRequests)];
  meta.logs = logs.slice(-20);
  if (!finished) {
    meta.finished = false;
    meta.pageText = (await page.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 400);
  } else {
    meta.finished = true;
    // Save generated depth map image from the app's depthmapDataURL.
    const depthInfo = await page.evaluate(async () => {
      const el = document.querySelector('[x-data]');
      const d = el._x_dataStack[0];
      let url = d.depthmapDataURL;
      // If it's a blob URL, fetch it; if it's a data URL, fetch works too.
      const res = await fetch(url);
      const buf = new Uint8Array(await res.arrayBuffer());
      let bin = '';
      for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
      btoa(bin);
      const img = d.depthmapImage;
      return {
        b64: btoa(bin),
        type: res.headers.get('content-type'),
        w: img?.width || img?.naturalWidth,
        h: img?.height || img?.naturalHeight,
      };
    });
    writeFileSync(join(outDir, 'tiefling-depth-output.png'), Buffer.from(depthInfo.b64, 'base64'));
    meta.depthImage = { width: depthInfo.w, height: depthInfo.h, type: depthInfo.type, bytes: Buffer.from(depthInfo.b64, 'base64').length };
    // Capture canvas frames at controlled pointer positions.
    const canvasInfo = await page.evaluate(() => {
      const c = document.querySelector('canvas');
      const r = c.getBoundingClientRect();
      return { cssWidth: r.width, cssHeight: r.height, left: r.left, top: r.top, pixelWidth: c.width, pixelHeight: c.height };
    });
    meta.canvas = canvasInfo;
    const captureCanvas = async (name) => {
      const dataUrl = await page.evaluate(() => {
        const c = document.querySelector('canvas');
        const t = document.createElement('canvas');
        t.width = c.width;
        t.height = c.height;
        t.getContext('2d').drawImage(c, 0, 0);
        return t.toDataURL('image/png');
      });
      const buf = Buffer.from(dataUrl.split(',')[1], 'base64');
      writeFileSync(join(outDir, name), buf);
      return buf.length;
    };
    await page.mouse.move(canvasInfo.left + canvasInfo.cssWidth * 0.5, canvasInfo.top + canvasInfo.cssHeight * 0.5);
    await page.waitForTimeout(2600);
    meta.frames = {};
    meta.frames.center = await captureCanvas('tiefling-canvas-center.png');
    await page.mouse.move(canvasInfo.left + canvasInfo.cssWidth * 0.15, canvasInfo.top + canvasInfo.cssHeight * 0.3);
    await page.waitForTimeout(2600);
    meta.frames.left = await captureCanvas('tiefling-canvas-left.png');
    await page.mouse.move(canvasInfo.left + canvasInfo.cssWidth * 0.85, canvasInfo.top + canvasInfo.cssHeight * 0.7);
    await page.waitForTimeout(2600);
    meta.frames.right = await captureCanvas('tiefling-canvas-right.png');
    await page.screenshot({ path: join(outDir, 'tiefling-page.png') });
  }
} catch (err) {
  meta.error = String(err).slice(0, 600);
  meta.logs = logs.slice(-20);
  await page.screenshot({ path: join(outDir, 'tiefling-error.png') }).catch(() => {});
}
meta.finishedAt = new Date().toISOString();
writeFileSync(join(outDir, 'tiefling-live-result.json'), JSON.stringify(meta, null, 2));
console.log(
  JSON.stringify(
    {
      finished: meta.finished,
      generationWallMs: meta.generationWallMs,
      settings: meta.settings,
      modelRequests: meta.modelRequests,
      depthImage: meta.depthImage,
      frames: meta.frames,
      error: meta.error,
      stateLog: meta.stateLog?.slice(-4),
      logs: meta.logs?.slice(-4),
    },
    null,
    1,
  ),
);
await browser.close();
process.exit(meta.finished ? 0 : 1);
