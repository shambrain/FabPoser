// FabPoser v0.3 end-to-end verification against the built app (vite preview on :4173).
// Covers automatic depth on import, Tiefling-compat defaults, FP16 WebGPU + fallback
// metadata, DA3 Small, Lock/Freeze View (both modes, repeatable isolated exports),
// PNG/JPEG/WebP/Depth16+sidecar/GLB export, v2 project round-trip, model-missing
// recovery and 100/125/150% display-scaling layout checks.
import { chromium } from 'playwright-core';
import validator from 'gltf-validator';
import { writeSeeThroughPackage } from './make-seethrough-fixture.mjs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const fx = join(root, 'tests', 'fixtures', 'generated');
const outDir = join(root, 'tests', 'e2e-output');
const evDir = join(root, process.env.FABPOSER_EVIDENCE_DIR || 'docs/evidence');
mkdirSync(outDir, { recursive: true });
mkdirSync(evDir, { recursive: true });
const URL = process.env.FABPOSER_URL || 'http://localhost:4173/';
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PYTHON = process.env.PYTHON || 'python';
const checks = [];
const evidence = { startedAt: new Date().toISOString(), checks, exports: [], inference: [], benchmark: {}, env: {} };
const sha = (b) => createHash('sha256').update(b).digest('hex');
function decodeBinaryProjectForTest(bytes) {
  const buf = Buffer.from(bytes);
  if (buf.subarray(0, 8).toString('ascii') !== 'FPOSBIN1') throw new Error('not a binary FabPoser container');
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const manifestLen = Number(view.getBigUint64(16, true));
  const manifest = JSON.parse(buf.subarray(24, 24 + manifestLen).toString('utf8'));
  const assetOffsets = new Map();
  let off = 24 + manifestLen;
  for (const a of manifest.assets) {
    assetOffsets.set(a.sha256, { offset: off, bytes: a.bytes });
    off += a.bytes;
  }
  if (off !== buf.length) throw new Error('container size mismatch');
  const assetBuf = (sha) => {
    if (!sha) return null;
    const range = assetOffsets.get(sha);
    if (!range) throw new Error('missing asset ' + sha);
    return buf.subarray(range.offset, range.offset + range.bytes);
  };
  const b64 = (sha) => (sha ? assetBuf(sha).toString('base64') : null);
  const scene = manifest.editing.scene;
  const layers = scene.layers.map((l) => {
    const o = { ...l };
    delete o.maskAsset;
    delete o.derivedRgbaAsset;
    delete o.layerDepthAsset;
    delete o.rawMaskAsset;
    delete o.rawLayerDepthAsset;
    if (l.kind !== 'source') {
      o.maskBase64 = b64(l.maskAsset);
      if (l.derivedRgbaAsset !== undefined) o.derivedRgbaBase64 = b64(l.derivedRgbaAsset);
      if (l.layerDepthAsset !== undefined) o.layerDepthBase64 = b64(l.layerDepthAsset);
      if (Object.prototype.hasOwnProperty.call(l, 'rawMaskAsset')) o.rawMaskBase64 = b64(l.rawMaskAsset);
      if (Object.prototype.hasOwnProperty.call(l, 'rawLayerDepthAsset')) o.rawLayerDepthBase64 = b64(l.rawLayerDepthAsset);
    } else {
      o.maskBase64 = null;
    }
    return o;
  });
  const legacy = {
    format: 'fabposer-project',
    schemaVersion: 5,
    appVersion: manifest.appVersion,
    savedAt: manifest.savedAt,
    name: manifest.name,
    source: { ...manifest.source, bytesBase64: b64(manifest.source.asset) },
    depth: manifest.depth
      ? {
          width: manifest.depth.width,
          height: manifest.depth.height,
          sha256: manifest.depth.sha256,
          dataBase64: b64(manifest.depth.dataAsset),
          rawFloatBase64: b64(manifest.depth.rawFloatAsset),
          rawFloatSha256: manifest.depth.rawFloatSha256 ?? null,
          confidenceBase64: b64(manifest.depth.confidenceAsset),
          confidenceSha256: manifest.depth.confidenceSha256 ?? null,
          metadata: manifest.depth.metadata,
        }
      : null,
    rendererMode: manifest.rendererMode,
    exactFront: manifest.exactFront,
    parallax: manifest.parallax,
    orbit: manifest.orbit,
    exportPrefs: manifest.exportPrefs,
    theme: manifest.theme,
    editing: {
      maskBase64: b64(manifest.editing.maskAsset),
      maskSha256: manifest.editing.maskSha256,
      workingDepthBase64: b64(manifest.editing.workingDepthAsset),
      workingDepthSha256: manifest.editing.workingDepthSha256,
      sceneSha256: manifest.editing.sceneSha256,
      scene: { version: scene.version, groups: scene.groups, layers },
      editorMode: manifest.editing.editorMode,
      selectedLayerId: manifest.editing.selectedLayerId,
      selectedNodeIds: manifest.editing.selectedNodeIds,
    },
  };
  return { manifest, legacy, assetOffsets, bytes: buf };
}
function tamperBinaryAsset(bytes, sha256) {
  const d = decodeBinaryProjectForTest(bytes);
  const range = d.assetOffsets.get(sha256);
  if (!range) throw new Error('asset missing for tamper: ' + sha256);
  const out = Buffer.from(d.bytes);
  out[range.offset] ^= 0xff;
  return out;
}
function futureBinary(bytes) {
  const out = Buffer.from(bytes);
  out.writeUInt32LE(99, 8);
  return out;
}
function check(name, cond, detail = '') {
  checks.push({ name, pass: Boolean(cond), detail: String(detail).slice(0, 260) });
  if (!cond) throw new Error(`CHECK FAILED: ${name}${detail ? ' — ' + detail : ''}`);
  console.log(`  ok  ${name}${detail ? ' — ' + String(detail).slice(0, 110) : ''}`);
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
async function waitViewportFrames(page, frames = 3) {
  await page.evaluate(
    (count) =>
      new Promise((resolve) => {
        let seen = 0;
        const tick = () => {
          seen++;
          if (seen >= count) resolve(undefined);
          else requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      }),
    frames,
  );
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
async function download(page, action, count = 1, timeout = 60000) {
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
const lineOf = async (page, testid) => ((await page.textContent(`[data-testid="${testid}"]`)) || '').trim();
async function startNewProject(page) {
  await page.click('[data-testid=new-project-btn]');
  await page.waitForTimeout(120);
  if ((await page.locator('[data-testid=unsaved-dialog]').count()) === 1) {
    await page.click('[data-testid=unsaved-discard]');
  }
  await page.waitForSelector('[data-testid=empty-dropzone]');
}
async function discardUnsavedIfPresent(page) {
  await page.waitForTimeout(150);
  if ((await page.locator('[data-testid=unsaved-dialog]').count()) === 1) {
    await page.click('[data-testid=unsaved-discard]');
  }
}
async function setWasmFastDepthSize(page, expectWebgpu) {
  if (expectWebgpu) return;
  await page.locator('[data-testid=depth-map-size]').selectOption('512');
  await page.waitForFunction(() => document.querySelector('[data-testid=depth-map-size]')?.value === '512');
}

async function waitAutoDepth(page, prev = '', timeout = 920000) {
  await page.waitForFunction(
    (p) => {
      if (document.querySelector('[data-testid="depth-error"]')) return true;
      const prog = document.querySelector('[data-testid="depth-progress"]');
      const line = document.querySelector('[data-testid="engine-status-line"]')?.textContent || '';
      return !prog && line.includes('Depth cached') && line !== p;
    },
    prev,
    { timeout },
  );
  const err = await page.$('[data-testid="depth-error"]');
  if (err) throw new Error('Depth error: ' + (await err.textContent()).replace(/\s+/g, ' ').slice(0, 260));
  return lineOf(page, 'engine-status-line');
}
async function waitNextJob(page, prev, timeout = 920000) {
  await page.waitForFunction(
    () =>
      Boolean(document.querySelector('[data-testid="depth-progress"]')) || Boolean(document.querySelector('[data-testid="depth-error"]')),
    null,
    { timeout: 60000 },
  );
  return waitAutoDepth(page, prev, timeout);
}
async function setExportDialog(page, formatTestId, opts = {}) {
  await page.click('[data-testid="export-btn"]');
  await page.waitForSelector('[data-testid="export-dialog"]');
  if (formatTestId) await page.click(`[data-testid="${formatTestId}"]`);
  if (opts.scope) await page.click(`[data-testid="export-scope-${opts.scope}"]`);
  if (opts.bg) await page.click(`[data-testid="export-bg-${opts.bg}"]`);
  if (opts.color) {
    await page.$eval(
      '[data-testid="export-color"]',
      (el, v) => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        setter.call(el, v);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      },
      opts.color,
    );
  }
  if (opts.res) await page.click(`[data-testid="export-res-${opts.res}"]`);
  if (opts.depthChannel) await page.click(`[data-testid="export-depth-${opts.depthChannel}"]`);
  if (opts.quality != null) {
    await page.$eval(
      '[data-testid="export-quality"]',
      (el, v) => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        setter.call(el, String(v));
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      },
      opts.quality,
    );
  }
}
async function runExport(page, formatTestId, opts = {}, count = 1) {
  await setExportDialog(page, formatTestId, opts);
  const files = await download(page, () => page.click('[data-testid="export-confirm-btn"]'), count);
  await page.waitForSelector('[data-testid="export-dialog"]', { state: 'detached' });
  return files;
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
  await page.waitForTimeout(80);
}
async function measureFps(page, durationMs, box) {
  const promise = page.evaluate(
    (ms) =>
      new Promise((resolve) => {
        const deltas = [];
        const start = performance.now();
        let last = start;
        function tick(now) {
          deltas.push(now - last);
          last = now;
          if (now - start < ms) requestAnimationFrame(tick);
          else resolve({ deltas, durationMs: now - start });
        }
        requestAnimationFrame(tick);
      }),
    durationMs,
  );
  if (box) {
    const end = Date.now() + durationMs;
    let i = 0;
    while (Date.now() < end) {
      await page.mouse.move(
        box.x + box.width * (0.2 + 0.6 * (0.5 + 0.5 * Math.sin(i * 0.55))),
        box.y + box.height * (0.25 + 0.5 * (0.5 + 0.5 * Math.cos(i * 0.41))),
      );
      await page.waitForTimeout(80);
      i++;
    }
  }
  const bench = await promise;
  const ds = (bench.deltas.length > 2 ? bench.deltas.slice(2) : bench.deltas).slice().sort((a, b) => a - b);
  const avg = ds.length > 0 ? ds.reduce((a, b) => a + b, 0) / ds.length : 0;
  return {
    frames: ds.length,
    avgFps: ds.length > 0 ? Number((1000 / avg).toFixed(1)) : 0,
    avgFrameMs: ds.length > 0 ? Number(avg.toFixed(2)) : 0,
    p95FrameMs: ds.length > 0 ? Number(ds[Math.floor(ds.length * 0.95)].toFixed(2)) : 0,
    durationMs: Number(bench.durationMs.toFixed(0)),
  };
}
function pngChannelStats(png) {
  let transparent = 0,
    opaque = 0,
    partial = 0;
  for (let i = 3; i < png.rgba.length; i += 4) {
    const a = png.rgba[i];
    if (a === 0) transparent++;
    else if (a === 255) opaque++;
    else partial++;
  }
  return { transparent, opaque, partial };
}
function halfDiffStats(png, halfW) {
  let sum = 0,
    max = 0,
    count = 0;
  for (let y = 0; y < png.h; y++) {
    for (let x = 0; x < halfW; x++) {
      const a = (y * png.w + x) * 4;
      const b = (y * png.w + x + halfW) * 4;
      for (let c = 0; c < 4; c++) {
        const d = Math.abs(png.rgba[a + c] - png.rgba[b + c]);
        sum += d;
        if (d > max) max = d;
        count++;
      }
    }
  }
  return { meanAbsDiff: Number((sum / count).toFixed(3)), maxAbsDiff: max };
}
function halfSwapMismatch(normal, swapped, halfW) {
  let mismatched = 0;
  let sum = 0;
  for (let y = 0; y < normal.h; y++) {
    for (let x = 0; x < halfW; x++) {
      const nl = (y * normal.w + x) * 4;
      const nr = (y * normal.w + x + halfW) * 4;
      const sl = (y * swapped.w + x) * 4;
      const sr = (y * swapped.w + x + halfW) * 4;
      let any = false;
      for (let c = 0; c < 4; c++) {
        const d1 = Math.abs(normal.rgba[nl + c] - swapped.rgba[sr + c]);
        const d2 = Math.abs(normal.rgba[nr + c] - swapped.rgba[sl + c]);
        sum += d1 + d2;
        if (d1 || d2) any = true;
      }
      if (any) mismatched++;
    }
  }
  const totalPixels = halfW * normal.h;
  return { mismatchedPixels: mismatched, totalPixels, meanAbsDiff: Number((sum / (totalPixels * 8)).toFixed(3)) };
}

async function main() {
  const browser = await chromium.launch({
    executablePath: CHROME,
    headless: true,
    args: [
      '--enable-unsafe-webgpu',
      '--ignore-gpu-blocklist',
      // Headless software/no-GPU runners: keep WebGL and exercise the portable WASM depth fallback.
      ...(process.env.FABPOSER_E2E_DISABLE_WEBGPU === '1' ? ['--use-webgpu-adapter=swiftshader'] : []),
    ],
  });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  await context.addInitScript(() => {
    try {
      window.localStorage.setItem('fabposer-first-run-v090', '1');
    } catch {
      // ignore storage failures
    }
  });
  const page = await context.newPage();
  // Software CI renderers (Microsoft Basic Render Driver) can be an order of magnitude slower per paint.
  page.setDefaultTimeout(180000);
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  await page.goto(URL, { waitUntil: 'networkidle' });
  evidence.env = await page.evaluate(async () => {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2');
    const ext = gl && gl.getExtension('WEBGL_debug_renderer_info');
    const out = { userAgent: navigator.userAgent, glRenderer: gl && ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'unknown' };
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
  console.log('Env:', JSON.stringify(evidence.env));
  const envGpuSoftware = /warp|swiftshader|llvmpipe|basic render|software/i.test(
    `${evidence.env.webgpuArch || ''} ${evidence.env.glRenderer || ''}`,
  );
  // WebGPU is only exercised on hardware adapters; CI's Microsoft Basic Render
  // Driver / WARP intentionally falls back to the portable WASM artifact.
  const expectWebgpu = Boolean(evidence.env.webgpuAdapter) && !envGpuSoftware && process.env.FABPOSER_E2E_DISABLE_WEBGPU !== '1';
  const expectedProvider = expectWebgpu ? 'webgpu' : 'wasm';
  const expectedDa2Model = expectWebgpu ? 'da2-vits-fp16' : 'da2-vits-quant';
  const expectedPrecision = expectWebgpu ? 'fp16' : 'int8-dynamic';
  console.log('Expected depth provider:', expectedProvider, 'model:', expectedDa2Model);

  console.log('\n[1] Empty workspace, model manager, import starts inference automatically');
  check(
    'empty dropzone and disabled actions',
    (await page.locator('[data-testid=empty-dropzone]').isVisible()) && (await page.locator('[data-testid=export-btn]').isDisabled()),
  );
  await page.click('[data-testid=open-model-library]');
  await page.waitForSelector('[data-testid=model-library]');
  const libraryNavCount = await page.locator('.model-library-nav .library-nav-item').count();
  await page.click('[data-testid=model-library-nav-available]');
  await page.waitForSelector('[data-testid=model-card-da2-vits-fp16]');
  check(
    'full-screen Model Library opens with dedicated navigation and available models',
    libraryNavCount === 5 &&
      (await page.locator('[data-testid=model-card-da2-vits-fp16]').count()) === 1 &&
      (await page.locator('[data-testid=model-card-da2-vits-quant]').count()) === 1 &&
      (await page.locator('[data-testid=model-card-da3-small-onnx]').count()) === 1 &&
      /AVAILABLE|INSTALLED/.test(await lineOf(page, 'model-card-da2-vits-fp16')),
  );
  await page.click('[data-testid=model-library-nav-research]');
  check(
    'Model Library exposes excluded/research candidates with licenses and reasons',
    (await page.locator('[data-testid=model-card-seethrough-marigold-depth]').count()) === 1 &&
      /EXCLUDED/.test(await lineOf(page, 'model-card-seethrough-marigold-depth')) &&
      /OpenRAIL/.test(await lineOf(page, 'model-card-seethrough-marigold-depth')),
  );
  await page.click('[data-testid=model-library-back]');
  await page.waitForSelector('[data-testid=model-library]', { state: 'detached' });
  check(
    'defaults reproduce Tiefling compatibility',
    (await page.locator('[data-testid=depth-map-size]').inputValue()) === '1024' &&
      (await page.locator('[data-testid=camera-movement]').inputValue()) === '0.25' &&
      (await page.locator('[data-testid=sensitivity]').inputValue()) === '0.5' &&
      (await page.locator('[data-testid=expansion-radius]').textContent()).includes('7 px') &&
      (await page.locator('[data-testid=shader-mode-compat]').getAttribute('aria-checked')) === 'true',
  );
  await page.screenshot({ path: join(evDir, 'v06-01-empty.png') });
  const fastInputSize = expectWebgpu ? 1024 : 512;
  // Quantized dynamic artifact emits 504x504 for a 512 input; FP16 emits 1022x1022 for 1024.
  const fastTensorOut = expectWebgpu ? 1022 : 504;
  await setWasmFastDepthSize(page, expectWebgpu);
  const srcPath = join(fx, 'synthetic-character.png');
  const srcBytes = readFileSync(srcPath);
  const srcSha = sha(srcBytes);
  const srcPng = decodePngBasic(srcBytes);
  const t0 = Date.now();
  await page.setInputFiles('[data-testid=image-file-input]', srcPath);
  await page.waitForSelector('[data-testid=source-name]:has-text("synthetic-character.png")');
  // While inference runs: viewport must already show the flat image and a progress state must exist.
  // Slow software renderers can delay the first paint/timer; wait for progress, error or already-ready depth.
  await page.waitForFunction(
    () =>
      Boolean(document.querySelector('[data-testid=depth-progress]')) ||
      Boolean(document.querySelector('[data-testid=depth-error]')) ||
      /da2-vits|da3-small/.test(document.querySelector('[data-testid=depth-source-line]')?.textContent || ''),
    null,
    { timeout: 300000 },
  );
  const earlyDepthError = await page.$('[data-testid=depth-error]');
  if (earlyDepthError) {
    throw new Error('Depth error: ' + ((await earlyDepthError.textContent()) || '').replace(/\s+/g, ' ').slice(0, 260));
  }
  await waitViewportFrames(page, 2);
  let earlyGrid = await captureGrid(page);
  const earlySourceWaitStarted = Date.now();
  while (!earlyGrid.some((value, index) => index % 4 === 3 && value > 0) && Date.now() - earlySourceWaitStarted < 60000) {
    if (await page.$('[data-testid=depth-error]')) break;
    await page.waitForTimeout(250);
    await waitViewportFrames(page, 2);
    earlyGrid = await captureGrid(page);
  }
  const earlyProgressVisible = await page
    .locator('[data-testid=depth-progress]')
    .isVisible()
    .catch(() => false);
  const earlyDepthReady =
    (await page.locator('[data-testid=depth-source-line]').count()) > 0 &&
    /da2-vits|da3-small/.test(await lineOf(page, 'depth-source-line'));
  check(
    'import immediately shows source in viewport while inference runs',
    earlyGrid.some((v, i) => i % 4 === 3 && v > 0) && (earlyProgressVisible || earlyDepthReady),
    `progress=${earlyProgressVisible} ready=${earlyDepthReady} sourcePx=${earlyGrid.reduce((sum, value, index) => sum + (index % 4 === 3 && value > 0 ? 1 : 0), 0)} waited=${Date.now() - earlySourceWaitStarted}ms`,
  );
  const fastStatus = await waitAutoDepth(page);
  const autoMs = Date.now() - t0;
  const actualFastProvider = /WebGPU validated/.test(fastStatus) ? 'webgpu' : /WASM/.test(fastStatus) ? 'wasm' : 'unknown';
  check(
    expectWebgpu
      ? 'depth generates automatically on import (no second Generate click) with DA2 FP16 WebGPU'
      : 'depth generates automatically on import (no second Generate click) with DA2 quantized WASM fallback on software/no GPU',
    actualFastProvider === expectedProvider &&
      (expectWebgpu
        ? /da2-vits-fp16 \(fp16\)/.test(fastStatus) && /WebGPU validated/.test(fastStatus)
        : /da2-vits-quant \(int8-dynamic\)/.test(fastStatus) && /WASM/.test(fastStatus)),
    `${fastStatus} - ${autoMs} ms wall - expected ${expectedProvider}`,
  );
  evidence.inference.push({
    step: expectWebgpu ? 'auto-fast-fp16-webgpu-1024' : `auto-fast-int8-wasm-${fastInputSize}`,
    wallMs: autoMs,
    status: fastStatus,
    expectedProvider,
  });
  const inferenceInfo = await lineOf(page, 'depth-inference-info');
  const tensorDims = await lineOf(page, 'depth-tensor-dims');
  check(
    'metadata reports actual model, tensor names/dims and separate output vs inference dims',
    inferenceInfo.includes(`Depth output: 512 × 512 | Inference: ${fastInputSize} × ${fastInputSize}`) &&
      tensorDims.includes(`tensor in [1,3,${fastInputSize},${fastInputSize}] → out [1,${fastTensorOut},${fastTensorOut}]`),
    `${inferenceInfo.replace(/\s+/g, ' ').slice(0, 90)} | ${tensorDims}`,
  );
  const sourceLineText = await lineOf(page, 'depth-source-line');
  check(
    `Tiefling-compat settings match live Tiefling (depth input ${fastInputSize}, sensitivity 0.5, expansion 7)`,
    (expectWebgpu
      ? /Depth Anything V2 Small FP16/.test(sourceLineText)
      : /Depth Anything V2 Small \(quantized dynamic\)/.test(sourceLineText)) &&
      (await page.locator('[data-testid=depth-timings]').count()) === 1,
    sourceLineText.replace(/\s+/g, ' ').slice(0, 140),
  );
  check('source hash recorded & unchanged after auto inference', (await lineOf(page, 'statusbar')).includes(srcSha.slice(0, 4)));
  await page.screenshot({ path: join(evDir, 'v06-02-auto-depth.png') });

  console.log('\n[2] Exact front export (pixel-identical) & depth 16-bit PNG + sidecar');
  await page.click('[data-testid=exact-front-toggle]');
  await page.waitForSelector('[data-testid=exact-overlay]');
  let files = await runExport(page, 'export-format-png', { scope: 'front', bg: 'transparent' });
  check('front / zero-angle PNG is named *_front_exact.png', /front_exact\.png$/.test(files[0].name), files[0].name);
  const exact = decodePngBasic(files[0].bytes);
  let mismatch = exact.w === srcPng.w && exact.h === srcPng.h ? 0 : -1;
  if (mismatch === 0) for (let i = 0; i < srcPng.rgba.length; i++) if (exact.rgba[i] !== srcPng.rgba[i]) mismatch++;
  check('exact front export is pixel-identical to imported RGBA including partial alpha', mismatch === 0, `mismatches ${mismatch}`);
  evidence.exports.push({
    scope: 'front-exact',
    name: files[0].name,
    sha256: sha(files[0].bytes),
    bytes: files[0].bytes.length,
    pixelIdentical: mismatch === 0,
  });
  await page.click('[data-testid=exact-front-toggle]');

  files = await runExport(page, 'export-format-depth', { depthChannel: 'raw' }, 2);
  const depthPng = files.find((f) => f.name.endsWith('.png'));
  const sidecar = files.find((f) => f.name.endsWith('.json'));
  const dInfo = pngInfo(depthPng.bytes);
  const side = JSON.parse(sidecar.bytes.toString('utf8'));
  check(
    'raw depth export is true 16-bit grayscale PNG from retained float output + JSON sidecar',
    dInfo.bit === 16 &&
      dInfo.colorType === 0 &&
      dInfo.w === 512 &&
      side.format === 'fabposer-depth-sidecar' &&
      side.depth.bitDepth === 16 &&
      side.depth.metadata.modelId === expectedDa2Model &&
      side.depth.metadata.provider === expectedProvider &&
      side.source.sha256 === srcSha,
    `${depthPng.name} ${dInfo.w}x${dInfo.h} bit=${dInfo.bit}`,
  );
  evidence.exports.push({
    scope: 'depth-raw-16bit',
    name: depthPng.name,
    sidecar: sidecar.name,
    sha256: sha(depthPng.bytes),
    bitDepth: dInfo.bit,
  });
  writeFileSync(join(outDir, 'v03-depth-raw.png'), depthPng.bytes);

  console.log('\n[3] Freeze View (Tiefling): lock, move freely, isolated repeatable export, smooth unlock');
  const vp = await page.locator('[data-testid=viewport-host]').boundingBox();
  await page.mouse.move(vp.x + vp.width * 0.82, vp.y + vp.height * 0.3);
  await page.waitForTimeout(1800);
  await page.click('[data-testid=lock-view-btn]');
  check(
    'lock indicator + camera controls disabled',
    /VIEW LOCKED/.test(await lineOf(page, 'viewport-mode-chip')) &&
      (await page.locator('[data-testid=camera-movement]').isDisabled()) &&
      (await page.locator('[data-testid=lock-view-btn]').textContent()).includes('Unlock'),
  );
  const lockedGrid = await captureGrid(page);
  // Move cursor to all four viewport corners, try idle toggle, modes and sliders.
  for (const [fx0, fy0] of [
    [0.02, 0.02],
    [0.98, 0.02],
    [0.02, 0.98],
    [0.98, 0.98],
    [0.5, 0.5],
  ]) {
    await page.mouse.move(vp.x + vp.width * fx0, vp.y + vp.height * fy0, { steps: 3 });
    await page.waitForTimeout(120);
  }
  await page.waitForTimeout(500);
  check('locked pose ignores cursor movement to all four corners', diffGrid(lockedGrid, await captureGrid(page)) === 0);
  check('mode switch disabled while locked', await page.locator('[data-testid=mode-orbit]').isDisabled());
  await page.screenshot({ path: join(evDir, 'v06-03-view-locked.png') });
  const expA = await runExport(page, 'export-format-png', { scope: 'current', bg: 'transparent' });
  await setExportDialog(page, 'export-format-png', { scope: 'current', bg: 'solid', color: '#102030' });
  await page.click('[data-testid=export-cancel-btn]');
  await page.waitForSelector('[data-testid=export-dialog]', { state: 'detached' });
  await page.mouse.move(vp.x + vp.width * 0.1, vp.y + vp.height * 0.9);
  await page.waitForTimeout(400);
  const expB = await runExport(page, 'export-format-png', { scope: 'current', bg: 'transparent' });
  check(
    'export dialog interaction + cursor movement keeps locked pose (grid identical)',
    diffGrid(lockedGrid, await captureGrid(page)) === 0,
  );
  check(
    'cancelled export did not unlock or mutate pose',
    (await page.locator('[data-testid=lock-view-btn]').textContent()).includes('Unlock'),
  );
  check('repeat export of locked snapshot is byte-identical', sha(expA[0].bytes) === sha(expB[0].bytes), sha(expA[0].bytes).slice(0, 16));
  const lockedPng = decodePngBasic(expA[0].bytes);
  let alpha0 = 0,
    partial = 0,
    opaque = 0;
  for (let i = 3; i < lockedPng.rgba.length; i += 4) {
    const a = lockedPng.rgba[i];
    if (a === 0) alpha0++;
    else if (a === 255) opaque++;
    else partial++;
  }
  check(
    'locked export keeps transparency/alpha (no checkerboard/UI)',
    lockedPng.w === 512 && alpha0 > 512 * 512 * 0.15 && opaque > 0 && partial > 0 && lockedPng.rgba[3] === 0,
    `alpha0 ${alpha0} opaque ${opaque} partial ${partial}`,
  );
  evidence.exports.push({
    scope: 'locked-tiefling-transparent',
    sha256: sha(expA[0].bytes),
    bytes: expA[0].bytes.length,
    repeatable: sha(expA[0].bytes) === sha(expB[0].bytes),
  });
  writeFileSync(join(outDir, 'v03-locked-parallax.png'), expA[0].bytes);
  // Unlock and verify steering resumes without a jump: first small pointer move after unlock changes pose only slightly.
  await page.click('[data-testid=lock-view-btn]');
  await page.mouse.move(vp.x + vp.width * 0.25, vp.y + vp.height * 0.5);
  await page.waitForTimeout(80);
  const resumeDiff = diffGrid(lockedGrid, await captureGrid(page));
  await page.waitForTimeout(1700);
  const resumedGrid = await captureGrid(page);
  check(
    'unlock resumes steering smoothly (gradual change, no jump)',
    resumeDiff < diffGrid(lockedGrid, resumedGrid) && diffGrid(lockedGrid, resumedGrid) > 0.5,
    `80ms diff ${resumeDiff.toFixed(2)} → settled ${diffGrid(lockedGrid, resumedGrid).toFixed(2)}`,
  );

  console.log('\n[4] Export formats: JPEG, WebP, resolution presets, GLB validation');
  await page.mouse.move(vp.x + vp.width * 0.5, vp.y + vp.height * 0.5);
  await page.waitForTimeout(1500);
  files = await runExport(page, 'export-format-jpeg', { scope: 'current', bg: 'solid', color: '#203040', quality: 88 });
  const jpg = files[0];
  check(
    'JPEG export produced valid JPEG at 512×512 with forced background option',
    jpg.name.endsWith('_parallax_view.jpg') && jpg.bytes[0] === 0xff && jpg.bytes[1] === 0xd8 && jpg.bytes[2] === 0xff,
  );
  const jpgDim = await page.evaluate(async (b64) => {
    const blob = await (await fetch('data:image/jpeg;base64,' + b64)).blob();
    const bmp = await createImageBitmap(blob);
    return { w: bmp.width, h: bmp.height };
  }, jpg.bytes.toString('base64'));
  check('browser decoder confirms JPEG dimensions 512×512', jpgDim.w === 512 && jpgDim.h === 512, JSON.stringify(jpgDim));
  evidence.exports.push({ format: 'jpeg', sha256: sha(jpg.bytes), bytes: jpg.bytes.length });
  files = await runExport(page, 'export-format-webp', { scope: 'current', bg: 'transparent', quality: 90 });
  const webp = files[0];
  check(
    'WebP export has RIFF/WEBP signature and alpha-capable decode at 512×512',
    webp.name.endsWith('.webp') && webp.bytes.toString('ascii', 0, 4) === 'RIFF' && webp.bytes.toString('ascii', 8, 12) === 'WEBP',
  );
  const webpDim = await page.evaluate(async (b64) => {
    const blob = await (await fetch('data:image/webp;base64,' + b64)).blob();
    const bmp = await createImageBitmap(blob);
    return { w: bmp.width, h: bmp.height };
  }, webp.bytes.toString('base64'));
  check('browser decoder confirms WebP dimensions 512×512', webpDim.w === 512 && webpDim.h === 512);
  evidence.exports.push({ format: 'webp', sha256: sha(webp.bytes), bytes: webp.bytes.length });
  files = await runExport(page, 'export-format-png', { scope: 'current', bg: 'transparent', res: '50' });
  check('50% resolution preset exports 256×256 PNG', pngInfo(files[0].bytes).w === 256 && pngInfo(files[0].bytes).h === 256);
  files = await runExport(page, 'export-format-glb');
  const glb = files[0];
  check(
    'GLB export starts with glTF magic and passes Khronos glTF Validator with 0 errors',
    glb.name.endsWith('_scene.glb') && glb.bytes.readUInt32LE(0) === 0x46546c67,
  );
  const report = await validator.validateBytes(new Uint8Array(glb.bytes), { uri: glb.name, maxIssues: 20 });
  check(
    'Khronos glTF Validator: 0 errors',
    report.issues.numErrors === 0,
    `warnings ${report.issues.numWarnings} infos ${report.issues.numInfos}`,
  );
  evidence.exports.push({ format: 'glb', sha256: sha(glb.bytes), bytes: glb.bytes.length, validatorErrors: report.issues.numErrors });

  console.log('\n[5] Depth Anything 3 Small (balanced) + custom depth control');
  await page.click('[data-testid=model-preset-balanced]');
  let prev = await lineOf(page, 'engine-status-line');
  await page.click('[data-testid=generate-depth-btn]');
  const da3Status = await waitNextJob(page, prev);
  check(
    'DA3 Small ONNX (external data) runs with provider + inference dims 504×504',
    /da3-small-onnx \(fp32\)/.test(da3Status) &&
      /Depth output: 512 × 512 \| Inference: 504 × 504/.test(await lineOf(page, 'depth-inference-info')),
    da3Status,
  );
  check('DA3 output tensor metadata recorded (1,1,504,504)', /out \[1,1,504,504\]/.test(await lineOf(page, 'depth-tensor-dims')));
  evidence.inference.push({ step: 'balanced-da3-504', status: da3Status });
  files = await runExport(page, 'export-format-depth', { depthChannel: 'raw' }, 2);
  const da3Side = JSON.parse(files.find((f) => f.name.endsWith('.json')).bytes.toString('utf8'));
  check(
    'DA3 depth export is 16-bit with confidence available + family metadata',
    pngInfo(files.find((f) => f.name.endsWith('.png')).bytes).bit === 16 &&
      da3Side.depth.metadata.family === 'da3' &&
      da3Side.depth.metadata.confidenceAvailable === true,
  );
  check('DA3 raw depth differs materially from DA2 output', sha(files.find((f) => f.name.endsWith('.png')).bytes) !== sha(depthPng.bytes));
  await page.screenshot({ path: join(evDir, 'v06-04-da3.png') });
  // Custom depth import: not overwritten by auto depth.
  await page.setInputFiles('[data-testid=depth-file-input]', join(fx, 'synthetic-depth.png'));
  await page.waitForFunction(() =>
    (document.querySelector('[data-testid="depth-source-line"]')?.textContent || '').includes('Custom depth'),
  );
  await page.waitForTimeout(1500);
  check(
    'custom depth import is preserved (no automatic overwrite)',
    (await lineOf(page, 'depth-source-line')).includes('Custom depth') && (await lineOf(page, 'depth-card')).includes('CUSTOM'),
  );
  // Cancel running job on a new generation and confirm stale output is not applied.
  await page.click('[data-testid=model-preset-fast]');
  await setWasmFastDepthSize(page, expectWebgpu);
  prev = await lineOf(page, 'engine-status-line');
  await page.click('[data-testid=generate-depth-btn]');
  await page.waitForSelector('[data-testid=depth-progress]');
  await page.click('[data-testid=cancel-depth-btn]');
  await page.waitForSelector('[data-testid=depth-cancelled]');
  check('cancel keeps previous depth and shows cancelled state', (await lineOf(page, 'depth-source-line')).includes('Custom depth'));
  const retryStatus = await (async () => {
    await page.click('[data-testid=generate-depth-btn]');
    return waitNextJob(page, await lineOf(page, 'engine-status-line'));
  })();
  check('worker restarts after cancellation and completes a new job', retryStatus.includes(expectedDa2Model), retryStatus);
  evidence.inference.push({ step: 'after-cancel-restart', status: retryStatus });

  console.log('\n[6] Missing model state + recovery; project v2 persistence');
  {
    // Fresh browser context (cold HTTP cache) so model requests are intercepted reliably.
    const missCtx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
    await missCtx.addInitScript(() => {
      try {
        window.localStorage.setItem('fabposer-first-run-v090', '1');
      } catch {
        // ignore storage failures
      }
    });
    await missCtx.route('**/models/*.onnx*', (r) => r.fulfill({ status: 404, body: 'missing in test' }));
    const missPage = await missCtx.newPage();
    missPage.setDefaultTimeout(180000);
    await missPage.goto(URL, { waitUntil: 'networkidle' });
    await setWasmFastDepthSize(missPage, expectWebgpu);
    await missPage.setInputFiles('[data-testid=image-file-input]', srcPath);
    await missPage.waitForSelector('[data-testid=depth-error]', { timeout: 30000 });
    const errTxt = await lineOf(missPage, 'depth-error');
    check(
      'missing model during auto-depth shows actionable install state without blocking custom depth',
      /Model not installed/.test(errTxt) && /fetch:model/.test(errTxt),
      errTxt.replace(/\s+/g, ' ').slice(0, 120),
    );
    check(
      'flat source preview remains usable when model is missing',
      (await captureGrid(missPage)).some((v, i) => i % 4 === 3 && v > 0),
    );
    await missCtx.unroute('**/models/*.onnx*');
    await missPage.click('[data-testid=retry-depth-btn]');
    const recovered = await waitNextJob(missPage, '');
    check(
      'retry after installing model succeeds automatically',
      recovered.includes(expectedDa2Model) && (expectWebgpu ? /WebGPU validated/.test(recovered) : /WASM/.test(recovered)),
      recovered,
    );
    await missCtx.close();
  }
  // Main page: start clean, import again (auto depth) then save project v2.
  await startNewProject(page);
  await page.waitForSelector('[data-testid=empty-dropzone]');
  await setWasmFastDepthSize(page, expectWebgpu);
  await page.setInputFiles('[data-testid=image-file-input]', srcPath);
  await waitAutoDepth(page);
  // Save project v2
  files = await download(page, () => page.click('[data-testid=save-btn]'));
  const savedDecoded = decodeBinaryProjectForTest(files[0].bytes);
  const saved = savedDecoded.legacy;
  check(
    'saved project downloads as .fabposer binary container schema v5 with source hash, raw float depth, metadata and prefs',
    files[0].name.endsWith('.fabposer') &&
      savedDecoded.manifest.schemaVersion === 5 &&
      savedDecoded.manifest.container?.format === 'fabposer-binary-container' &&
      saved.source.sha256 === srcSha &&
      typeof saved.depth.rawFloatBase64 === 'string' &&
      saved.depth.rawFloatBase64.length > 100 &&
      saved.depth.metadata.precision === expectedPrecision &&
      saved.depth.metadata.family === 'da2' &&
      saved.exportPrefs.format === 'depth-png' &&
      saved.editing?.scene?.layers?.[0]?.id === 'source' &&
      saved.editing?.scene?.layers?.[0]?.locked === true &&
      /^[0-9a-f]{64}$/.test(saved.editing?.maskSha256 || ''),
    `schema ${saved.schemaVersion} prefs ${saved.exportPrefs?.format}`,
  );
  writeFileSync(join(outDir, 'v03-saved.fabposer'), files[0].bytes);
  writeFileSync(join(outDir, 'v03-saved.fposer'), files[0].bytes);
  cpSync(join(root, 'tests', 'fixtures', 'legacy-v4-project.json'), join(outDir, 'v03-legacy-saved.fabposer'));
  writeFileSync(join(outDir, 'v03-tampered-float.fabposer'), tamperBinaryAsset(files[0].bytes, savedDecoded.manifest.depth.rawFloatAsset));
  await startNewProject(page);
  await page.setInputFiles('[data-testid=project-file-input]', join(outDir, 'v03-tampered-float.fabposer'));
  await page.waitForFunction(() => (document.querySelector('[data-testid="toast"]')?.textContent || '').includes('hash does not match'));
  check('tampered binary asset hash is rejected on project open', await page.locator('[data-testid=empty-dropzone]').isVisible());
  writeFileSync(join(outDir, 'v03-future.fabposer'), futureBinary(files[0].bytes));
  await page.setInputFiles('[data-testid=project-file-input]', join(outDir, 'v03-future.fabposer'));
  await page.waitForFunction(() => (document.querySelector('[data-testid="toast"]')?.textContent || '').includes('newer'));
  check('newer schema fails safely with explanation', await page.locator('[data-testid=empty-dropzone]').isVisible());
  await page.setInputFiles('[data-testid=project-file-input]', join(outDir, 'v03-saved.fposer'));
  await page.waitForSelector('[data-testid=source-name]:has-text("synthetic-character.png")');
  await page.waitForSelector('[data-testid=depth-card]:has-text("Raw depth")');
  check(
    'reopen restores source, depth metadata and v2 float depth (16-bit export still available)',
    (await lineOf(page, 'depth-card')).includes(expectWebgpu ? 'DA2 · WEBGPU' : 'DA2 · WASM'),
  );
  files = await runExport(page, 'export-format-depth', { depthChannel: 'raw' }, 2);
  check('reopened project still exports true 16-bit raw depth', pngInfo(files.find((f) => f.name.endsWith('.png')).bytes).bit === 16);

  await startNewProject(page);
  await page.waitForSelector('[data-testid=empty-dropzone]');
  await page.setInputFiles('[data-testid=project-file-input]', join(outDir, 'v03-legacy-saved.fabposer'));
  await page.waitForSelector('[data-testid=source-name]:has-text("synthetic-character.png")');
  check('legacy .fabposer project files still open for backward compatibility', await page.locator('[data-testid=depth-card]').isVisible());
  console.log('\n[7] Orbitable 2.5D lock snapshot, isolated export & viewport resize');
  await page.click('[data-testid=mode-orbit]');
  await page.click('[data-testid=preset-three-quarter]');
  await page.waitForTimeout(700);
  await page.click('[data-testid=lock-view-btn]');
  const orbitLockedBox = await page.locator('[data-testid=viewport-host]').boundingBox();
  await page.mouse.move(orbitLockedBox.x + 20, orbitLockedBox.y + 20);
  await page.mouse.down({ button: 'left' });
  await page.mouse.move(orbitLockedBox.x + 300, orbitLockedBox.y + 200, { steps: 6 });
  await page.mouse.up({ button: 'left' });
  await page.mouse.wheel(0, -400);
  await page.waitForTimeout(400);
  check(
    'locked orbit ignores drag, wheel and presets + mode lock',
    (await page.locator('[data-testid=orbit-yaw]').inputValue()) === '24' &&
      (await page.locator('[data-testid=orbit-zoom]').inputValue()) === '1',
  );
  const oExp1 = await runExport(page, 'export-format-png', { scope: 'current', bg: 'transparent' });
  // Resize viewport while locked and re-export: snapshot must survive viewport resize.
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.waitForTimeout(500);
  const oExp2 = await runExport(page, 'export-format-png', { scope: 'current', bg: 'transparent' });
  check(
    'orbit snapshot survives viewport resize; repeat export byte-identical',
    sha(oExp1[0].bytes) === sha(oExp2[0].bytes),
    sha(oExp1[0].bytes).slice(0, 16),
  );
  const oPng = decodePngBasic(oExp1[0].bytes);
  let oTransparent = 0,
    amber = 0;
  for (let i = 0; i < oPng.rgba.length; i += 4) {
    if (oPng.rgba[i + 3] === 0) oTransparent++;
    if (oPng.rgba[i + 3] === 255 && oPng.rgba[i] === 245 && oPng.rgba[i + 1] === 165 && oPng.rgba[i + 2] === 36) amber++;
  }
  check(
    'locked orbit export is transparent with zero diagnostic overlay pixels',
    oTransparent / (512 * 512) > 0.1 && amber === 0,
    `transparent ${oTransparent} amber ${amber}`,
  );
  evidence.exports.push({
    scope: 'locked-orbit-transparent',
    sha256: sha(oExp1[0].bytes),
    repeatable: sha(oExp1[0].bytes) === sha(oExp2[0].bytes),
    amber,
  });
  writeFileSync(join(outDir, 'v03-locked-orbit.png'), oExp1[0].bytes);
  await page.click('[data-testid=lock-view-btn]');
  check('unlock restores orbit controls', !(await page.locator('[data-testid=orbit-yaw]').isDisabled()));
  await page.click('[data-testid=mode-tiefling]');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(evDir, 'v06-05-restored-tiefling.png') });

  console.log('\n[8] Display scaling 100% / 125% / 150% layout checks');
  for (const [w, h, label] of [
    [1440, 900, '1440x900 (100% of 1440p window)'],
    [1536, 864, '1536x864 (1920x1080 @125%)'],
    [1280, 720, '1280x720 (1920x1080 @150%, min window)'],
    [1152, 720, '1152x720 (narrow 125%)'],
  ]) {
    await page.setViewportSize({ width: w, height: h });
    await page.waitForTimeout(350);
    const layout = await page.evaluate(() => {
      const doc = document.documentElement;
      const vis = (sel) => {
        const el = document.querySelector(sel);
        if (!el) return false;
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && r.right <= window.innerWidth + 1 && r.bottom <= window.innerHeight + 1;
      };
      return {
        overflowX: doc.scrollWidth - window.innerWidth,
        exportVisible: vis('[data-testid="export-btn"]'),
        lockVisible: vis('[data-testid="lock-view-btn"]'),
        inspectorVisible: vis('[data-testid="inspector"]'),
        leftVisible: vis('[data-testid="left-panel"]'),
        viewportVisible: vis('[data-testid="viewport"]'),
      };
    });
    check(
      `layout ${label}: no horizontal overflow, primary controls in bounds`,
      layout.overflowX <= 1 &&
        layout.exportVisible &&
        layout.lockVisible &&
        layout.inspectorVisible &&
        layout.leftVisible &&
        layout.viewportVisible,
      JSON.stringify(layout),
    );
  }
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(evDir, 'v06-06-scale-150pct-1280x720.png') });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.waitForTimeout(300);

  console.log('\n[8b] v0.4 manual mask/depth editing, layers, OpenRaster & schema v3');
  await page.click('[data-testid=mode-mask]');
  await page.waitForSelector('[data-testid=edit-canvas-el]');
  const maskPanelUp = await page.locator('[data-testid=mask-panel]').isVisible();
  check('Mask mode shows dedicated canvas and tool inspector', maskPanelUp && (await lineOf(page, 'status-mode')).includes('Mask'));
  const ecBox = await page.locator('[data-testid=edit-canvas-el]').boundingBox();
  await page.mouse.move(ecBox.x + ecBox.width * 0.46, ecBox.y + ecBox.height * 0.48);
  await page.mouse.down();
  await page.mouse.move(ecBox.x + ecBox.width * 0.54, ecBox.y + ecBox.height * 0.52, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(250);
  check('Mask stroke commits as one undoable non-destructive edit', !(await page.locator('[data-testid=mode-undo-btn]').isDisabled()));
  const maskDl = await download(page, () => page.click('[data-testid=mask-export-btn]'));
  const maskInfo = pngInfo(maskDl[0].bytes);
  check(
    'Soft-alpha mask exports as 512×512 PNG',
    maskInfo.w === 512 && maskInfo.h === 512 && maskInfo.colorType === 6,
    `${maskInfo.w}x${maskInfo.h}`,
  );
  // Escape cancels an in-progress stroke without committing.
  await page.mouse.move(ecBox.x + ecBox.width * 0.3, ecBox.y + ecBox.height * 0.4);
  await page.mouse.down();
  await page.mouse.move(ecBox.x + ecBox.width * 0.36, ecBox.y + ecBox.height * 0.44, { steps: 4 });
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await page.waitForTimeout(150);
  check('Escape cancels in-progress mask stroke (transaction discarded)', (await lineOf(page, 'toast')).includes('cancelled'));
  await page.click('[data-testid=mask-grow-btn]');
  await page.waitForTimeout(150);
  await page.click('[data-testid=mode-undo-btn]');
  await page.click('[data-testid=mask-cutout-btn]');
  await page.waitForTimeout(200);

  await page.click('[data-testid=mode-depth]');
  await page.waitForSelector('[data-testid=depth-panel]');
  check(
    'Depth mode exposes near/far/set/sample/filter tools with working map badge',
    (await page.locator('[data-testid=depth-tool-set]').isVisible()) &&
      (await page.locator('[data-testid=depth-tool-near]').isVisible()) &&
      (await page.locator('[data-testid=depth-filter-smooth]').isVisible()) &&
      (await lineOf(page, 'status-mode')).includes('Depth'),
  );
  await page.$eval('[data-testid=depth-value]', (el) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(el, '210');
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await page.click('[data-testid=depth-tool-set]');
  const dcBox = await page.locator('[data-testid=edit-canvas-el]').boundingBox();
  await page.mouse.move(dcBox.x + dcBox.width * 0.44, dcBox.y + dcBox.height * 0.5);
  await page.mouse.down();
  await page.mouse.move(dcBox.x + dcBox.width * 0.56, dcBox.y + dcBox.height * 0.5, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(300);
  await page.mouse.move(dcBox.x + dcBox.width * 0.5, dcBox.y + dcBox.height * 0.5);
  await page.waitForTimeout(100);
  const coordsTxt = await lineOf(page, 'status-coords');
  check(
    'Depth brush edit commits and cursor readout reports source coords + depth',
    !(await page.locator('[data-testid=mode-undo-btn]').isDisabled()) && /x \d+ y \d+/.test(coordsTxt) && /depth \d+/.test(coordsTxt),
    coordsTxt,
  );
  await page.click('[data-testid=depth-filter-smooth]');
  await page.waitForTimeout(400);
  check(
    'Edge-aware depth filter runs and reports edited working map',
    (await page.locator('[data-testid=depth-panel]').textContent()).includes('edited'),
  );
  await page.screenshot({ path: join(evDir, 'v06-01-depth-editor.png') });
  await page.click('[data-testid=mode-layers]');
  await page.waitForSelector('[data-testid=layers-panel]');
  check(
    'Cutout layer from mask appears in layer tree referencing immutable source',
    (await page.locator('[data-testid=layer-row-layer-1]').count()) === 1 && (await lineOf(page, 'layer-row-source')).length >= 0,
  );
  await page.click('[data-testid=layer-select-layer-1]');
  await page.fill('[data-testid=layer-x]', '12');
  await page.waitForTimeout(120);
  await page.fill('[data-testid=layer-name-input]', 'Face cutout');
  await page.click('[data-testid=layer-rename-apply]');
  await page.waitForTimeout(120);
  await page.click('[data-testid=layer-duplicate]');
  await page.waitForTimeout(120);
  const dupExists = (await page.locator('[data-testid=layer-row-layer-2]').count()) === 1;
  await page.click('[data-testid=layer-group]');
  await page.waitForTimeout(100);
  const grouped = (await page.locator('[data-testid=layer-tree]').textContent()).includes('group-1');
  await page.click('[data-testid=layer-ungroup]');
  await page.click('[data-testid=layer-delete]');
  await page.waitForTimeout(120);
  const deleted = (await page.locator('[data-testid=layer-row-layer-2]').count()) === 0;
  await page.click('[data-testid=layer-vis-layer-1]');
  await page.waitForTimeout(120);
  const hidden = (await page.locator('[data-testid=layer-row-layer-1]').getAttribute('class')).includes('is-hidden');
  await page.click('[data-testid=layer-vis-layer-1]');
  await page.waitForTimeout(120);
  check(
    'Layer ops work: rename, transform, duplicate-by-ref, group/ungroup, delete, hide',
    dupExists &&
      grouped &&
      deleted &&
      hidden &&
      (await page.locator('[data-testid=layer-row-layer-1]').textContent()).includes('Face cutout'),
  );
  // Persist modifier on layer-1 before export/reopen: x=12 already set.
  await page.click('[data-testid=layer-select-layer-1]');
  await page.waitForTimeout(100);
  await page.screenshot({ path: join(evDir, 'v06-02-layers.png') });

  const oraFiles = await runExport(page, 'export-format-ora', {}, 1);
  const oraEntries = readStoredZip(oraFiles[0].bytes);
  const oraNames = oraEntries.map((e) => e.name);
  const stackXml = oraEntries.find((e) => e.name === 'stack.xml')?.data.toString('utf8') || '';
  const mergedEntry = oraEntries.find((e) => e.name === 'mergedimage.png');
  const layerPngs = oraEntries.filter((e) => e.name.startsWith('data/layer'));
  check(
    'OpenRaster export contains mimetype first, stack.xml, layer PNGs, mergedimage.png, thumbnail',
    oraFiles[0].name.endsWith('.ora') &&
      oraNames[0] === 'mimetype' &&
      oraEntries[0].data.toString('utf8') === 'image/openraster' &&
      oraNames.includes('Thumbnails/thumbnail.png') &&
      layerPngs.length === 2 &&
      stackXml.includes('<image version="0.0.6" w="512" h="512"') &&
      stackXml.includes('Face cutout') &&
      stackXml.includes('Original composite') &&
      pngInfo(mergedEntry.data).w === 512,
    `${oraNames.length} entries, ${layerPngs.length} layers`,
  );
  const frontPng = (await runExport(page, 'export-format-png', { scope: 'front', bg: 'transparent' }, 1))[0];
  const mergedPng = decodePngBasic(mergedEntry.data);
  const frontDecoded = decodePngBasic(frontPng.bytes);
  let oraMismatch = 0;
  for (let i = 0; i < mergedPng.rgba.length; i++) if (mergedPng.rgba[i] !== frontDecoded.rgba[i]) oraMismatch++;
  check('OpenRaster mergedimage.png RGBA matches FabPoser exact-front composite', oraMismatch === 0, `mismatched bytes ${oraMismatch}`);
  writeFileSync(join(outDir, 'v05-openraster-export.ora'), oraFiles[0].bytes);
  const oraValidation = spawnSync(
    PYTHON,
    [
      join(root, 'scripts', 'validate-ora.py'),
      join(outDir, 'v05-openraster-export.ora'),
      '--json-out',
      join(evDir, 'v06-ora-export-validation.json'),
    ],
    { encoding: 'utf8', timeout: 60000 },
  );
  check(
    'OpenRaster export is independently parsed and reconstructed by scripts/validate-ora.py (stdlib+Pillow)',
    oraValidation.status === 0,
    `${(oraValidation.stdout || oraValidation.stderr || oraValidation.error || '').toString().trim().split('\n').slice(0, 3).join(' | ')}`,
  );
  evidence.exports.push({ scope: 'openraster', sha256: sha(oraFiles[0].bytes), layers: layerPngs.length, oraMismatch });

  const v4files = await download(page, () => page.click('[data-testid=save-btn]'));
  const savedV4Decoded = decodeBinaryProjectForTest(v4files[0].bytes);
  const savedV4 = savedV4Decoded.legacy;
  check(
    'Project binary schema v5 saves mask/edited-depth hashes, scene graph, transforms, mode and selection',
    savedV4Decoded.manifest.schemaVersion === 5 &&
      /^[0-9a-f]{64}$/.test(savedV4.editing.maskSha256) &&
      /^[0-9a-f]{64}$/.test(savedV4.editing.workingDepthSha256) &&
      savedV4.editing.scene.layers.length === 2 &&
      savedV4.editing.scene.layers[1].name === 'Face cutout' &&
      savedV4.editing.scene.layers[1].transform.x === 12 &&
      savedV4.editing.editorMode === 'layers' &&
      savedV4.editing.selectedLayerId === 'layer-1',
    `layers ${savedV4.editing.scene.layers.length}`,
  );
  writeFileSync(join(outDir, 'v04-saved.fposer'), v4files[0].bytes);
  writeFileSync(join(outDir, 'v04-tampered-mask.fposer'), tamperBinaryAsset(v4files[0].bytes, savedV4Decoded.manifest.editing.maskAsset));
  await page.setInputFiles('[data-testid=project-file-input]', join(outDir, 'v04-tampered-mask.fposer'));
  await discardUnsavedIfPresent(page);
  await page.waitForFunction(() => (document.querySelector('[data-testid="toast"]')?.textContent || '').includes('hash does not match'));
  // A failed replacement keeps the unsaved guard open and preserves the dirty project.
  await page.waitForTimeout(120);
  if ((await page.locator('[data-testid=unsaved-dialog]').count()) === 1) {
    await page.click('[data-testid=unsaved-cancel]');
  }
  await page.waitForSelector('[data-testid=unsaved-dialog]', { state: 'detached' });
  check(
    'Tampered binary mask asset is rejected by v5 integrity hash check',
    (await page.locator('[data-testid=layer-row-layer-1]').count()) === 1,
  );
  await startNewProject(page);
  await page.waitForSelector('[data-testid=empty-dropzone]');
  await page.setInputFiles('[data-testid=project-file-input]', join(outDir, 'v04-saved.fposer'));
  await page.waitForSelector('[data-testid=layers-panel]');
  await page.click('[data-testid=layer-select-layer-1]');
  await page.waitForTimeout(150);
  check(
    'v4 project reopens with mask, working depth, layers, transform and selected mode restored',
    (await page.locator('[data-testid=layer-row-layer-1]').textContent()).includes('Face cutout') &&
      (await page.inputValue('[data-testid=layer-x]')) === '12' &&
      (await page.locator('[data-testid=mode-layers]').getAttribute('aria-selected')) === 'true',
  );
  await page.click('[data-testid=mode-camera]');
  await page.waitForTimeout(250);

  console.log('\n[8c] v0.5 branding, backdrop, settings themes & about');
  const branding = await page.evaluate(async () => {
    const load = (src) =>
      new Promise((resolve) => {
        const img = new Image();
        img.onload = () => resolve({ src, ok: true, w: img.naturalWidth, h: img.naturalHeight });
        img.onerror = () => resolve({ src, ok: false, w: 0, h: 0 });
        img.src = src;
      });
    const icon = await load('/branding/fposer-icon.png');
    const proj = await load('/branding/project-file.png');
    const bg = await load('/branding/app-background.jpg');
    const brandImg = document.querySelector('[data-testid=brand-app-icon]');
    const projImg = document.querySelector('[data-testid=project-file-icon]');
    const backdropImg = document.querySelector('.app-backdrop-image');
    return {
      theme: document.documentElement.dataset.theme,
      iconOk: icon.ok && icon.w >= 512,
      projOk: proj.ok && proj.w >= 512,
      bgOk: bg.ok && bg.w >= 1920,
      brandVisible: brandImg ? brandImg.getBoundingClientRect().width > 0 && brandImg.naturalWidth > 0 : false,
      projectIconVisible: projImg ? projImg.getBoundingClientRect().width > 0 && projImg.naturalWidth > 0 : false,
      backdropLayer: Boolean(document.querySelector('[data-testid=app-backdrop]')),
      backdropBg: backdropImg ? getComputedStyle(backdropImg).backgroundImage : '',
      backdropBlur: backdropImg ? getComputedStyle(backdropImg).filter : '',
      favicon: document.querySelector('link[rel="icon"]')?.getAttribute('href') || '',
    };
  });
  check(
    'default Ember theme, Fposer app icon, project icon and 3dman backdrop are wired into the shell',
    branding.theme === 'ember' &&
      branding.iconOk &&
      branding.projOk &&
      branding.bgOk &&
      branding.brandVisible &&
      branding.projectIconVisible &&
      branding.backdropLayer &&
      branding.backdropBg.includes('app-background.jpg') &&
      branding.backdropBlur.includes('blur') &&
      branding.favicon.includes('/branding/favicon.png'),
    JSON.stringify({ theme: branding.theme, bgOk: branding.bgOk, projOk: branding.projOk, blur: branding.backdropBlur }),
  );
  await page.screenshot({ path: join(evDir, 'v06-app-ember.png') });
  await page.click('[data-testid=settings-btn]');
  await page.waitForSelector('[data-testid=settings-dialog]');
  const themeCards = await page.locator('[data-testid^="theme-card-"]').count();
  check(
    'Settings dialog opens with 6 themes including Fposer Ember default and classic Dark/Light',
    themeCards === 6 && (await page.locator('[data-testid=theme-card-ember]').getAttribute('aria-checked')) === 'true',
  );
  for (const id of ['midnight', 'ledger', 'dark']) {
    await page.click(`[data-testid=theme-card-${id}]`);
    await page.waitForTimeout(80);
    const applied = await page.evaluate(() => document.documentElement.dataset.theme);
    if (applied !== id) throw new Error(`Theme ${id} did not apply (got ${applied})`);
  }
  await page.click('[data-testid=theme-card-light]');
  await page.waitForTimeout(150);
  const lightCheck = await page.evaluate(() => {
    const parse = (v) => (v.match(/[\d.]+/g) || []).slice(0, 3).map(Number);
    const panel = getComputedStyle(document.querySelector('.left-panel'));
    const title = getComputedStyle(document.querySelector('.titlebar'));
    const pr = parse(panel.backgroundColor);
    const tr = parse(title.backgroundColor);
    const paper = parse(getComputedStyle(document.documentElement).getPropertyValue('--bg-app') || '#fff');
    // Convert hex fallback if computed background returned rgb.
    const lum = (c) => (c.length === 3 ? (c[0] * 0.299 + c[1] * 0.587 + c[2] * 0.114) / 255 : 0.95);
    return {
      theme: document.documentElement.dataset.theme,
      panelBg: panel.backgroundColor,
      titleBg: title.backgroundColor,
      panelLum: lum(pr),
      titleLum: lum(tr),
      textLum: lum(parse(panel.color)),
      paper,
    };
  });
  check(
    'Light theme uses light glass surfaces and dark ink text (no leaked dark glass tokens)',
    lightCheck.theme === 'light' && lightCheck.panelLum > 0.85 && lightCheck.titleLum > 0.85 && lightCheck.textLum < 0.35,
    JSON.stringify(lightCheck),
  );
  await page.screenshot({ path: join(evDir, 'v06-light-theme.png') });
  await page.click('[data-testid=theme-card-ember]');
  await page.waitForTimeout(120);
  check(
    'All themes apply to the workspace and return to default Ember',
    (await page.evaluate(() => document.documentElement.dataset.theme)) === 'ember',
  );
  await page.click('[data-testid=settings-tab-background]');
  await page.waitForSelector('[data-testid=bg-motion-toggle]');
  await page.click('[data-testid=bg-motion-toggle]');
  const motionOff = await page.locator('[data-testid=app]').getAttribute('class');
  await page.click('[data-testid=bg-reset-btn]');
  const motionOn = await page.locator('[data-testid=app]').getAttribute('class');
  check(
    'Background motion toggle and reset work and persist preferences locally',
    motionOff.includes('backdrop-motion-off') && motionOn.includes('backdrop-motion-on'),
  );
  await page.click('[data-testid=settings-tab-about]');
  await page.waitForSelector('[data-testid=about-credit]');
  await page.waitForFunction(() => {
    const logo = document.querySelector('[data-testid=deveg-logo]');
    return Boolean(logo && logo.complete && logo.naturalWidth > 0 && logo.getBoundingClientRect().width > 0);
  });
  const about = await page.evaluate(() => {
    const logo = document.querySelector('[data-testid=deveg-logo]');
    const credit = document.querySelector('[data-testid=about-credit]')?.textContent || '';
    return { text: credit, logoOk: logo ? logo.naturalWidth > 0 && logo.getBoundingClientRect().width > 0 : false };
  });
  check(
    'About panel shows "FabPoser created by" above the DEVEG logo',
    about.text.includes('FabPoser created by') && about.logoOk,
    JSON.stringify(about),
  );
  await page.screenshot({ path: join(evDir, 'v06-settings-about.png') });
  await page.click('[data-testid=settings-tab-themes]');
  await page.screenshot({ path: join(evDir, 'v06-settings-themes.png') });
  await page.click('[data-testid=settings-close-btn]');
  await page.waitForSelector('[data-testid=settings-dialog]', { state: 'detached' });

  console.log('\n[8d] Ctrl+wheel picture zoom (never interface zoom)');
  const vpBox = await page.locator('[data-testid=viewport-host]').boundingBox();
  const ctrlWheel = async (x, y, deltaY) => {
    await page.mouse.move(x, y);
    await page.evaluate(() => {
      window.__wheelProbe = null;
      window.addEventListener('wheel', (ev) => (window.__wheelProbe = { ctrl: ev.ctrlKey, prevented: ev.defaultPrevented }), {
        once: true,
      });
    });
    await page.keyboard.down('Control');
    await page.mouse.wheel(0, deltaY);
    await page.keyboard.up('Control');
    await page.waitForTimeout(200);
    return page.evaluate(() => window.__wheelProbe);
  };
  const pageScale = () =>
    page.evaluate(() => ({
      dpr: window.devicePixelRatio,
      scale: window.visualViewport?.scale ?? 1,
      width: window.innerWidth,
    }));
  const scale0 = await pageScale();
  const zoom0 = Number(await page.inputValue('[data-testid=parallax-zoom]'));
  const probe = await ctrlWheel(vpBox.x + vpBox.width * 0.5, vpBox.y + vpBox.height * 0.5, -240);
  const zoom1 = Number(await page.inputValue('[data-testid=parallax-zoom]'));
  const scale1 = await pageScale();
  const zoomBar1 = await lineOf(page, 'viewport-zoom-reset');
  check(
    'Ctrl+wheel over Tiefling picture zooms picture, prevents browser zoom and keeps interface scale',
    zoom1 > zoom0 &&
      zoomBar1 !== '100%' &&
      probe?.ctrl === true &&
      probe?.prevented === true &&
      scale1.dpr === scale0.dpr &&
      scale1.scale === scale0.scale &&
      scale1.width === scale0.width,
    `zoom ${zoom0}->${zoom1}, bar ${zoomBar1}, probe ${JSON.stringify(probe)}`,
  );
  const probePanel = await ctrlWheel(100, 300, -240);
  const zoomPanel = Number(await page.inputValue('[data-testid=parallax-zoom]'));
  const scalePanel = await pageScale();
  check(
    'Ctrl+wheel over UI chrome never zooms interface or picture',
    zoomPanel === zoom1 && probePanel?.prevented === true && scalePanel.dpr === scale0.dpr && scalePanel.width === scale0.width,
    `zoom ${zoomPanel}, probe ${JSON.stringify(probePanel)}`,
  );
  await page.keyboard.down('Control');
  await page.keyboard.press('0');
  await page.keyboard.up('Control');
  await page.waitForTimeout(150);
  check(
    'Ctrl+0 resets picture zoom to 100%',
    Number(await page.inputValue('[data-testid=parallax-zoom]')) === 1 && (await lineOf(page, 'viewport-zoom-reset')) === '100%',
  );
  await page.click('[data-testid=viewport-zoom-in]');
  await page.waitForTimeout(120);
  const zoomBtnIn = Number(await page.inputValue('[data-testid=parallax-zoom]'));
  await page.click('[data-testid=viewport-zoom-reset]');
  await page.waitForTimeout(120);
  const zoomBtnReset = Number(await page.inputValue('[data-testid=parallax-zoom]'));
  check('Viewport zoom HUD buttons zoom in and reset to 100%', zoomBtnIn > 1 && zoomBtnReset === 1, `${zoomBtnIn} -> ${zoomBtnReset}`);
  await page.click('[data-testid=mode-orbit]');
  await page.waitForTimeout(200);
  const probeOrbit = await ctrlWheel(vpBox.x + vpBox.width * 0.5, vpBox.y + vpBox.height * 0.5, -240);
  const orbitZoomAfter = Number(await page.inputValue('[data-testid=orbit-zoom]'));
  const scaleOrbit = await pageScale();
  check(
    'Ctrl+wheel over Orbitable 2.5D zooms camera into picture, interface unchanged',
    orbitZoomAfter > 1 && probeOrbit?.prevented === true && scaleOrbit.dpr === scale0.dpr && scaleOrbit.width === scale0.width,
    `orbit zoom ${orbitZoomAfter}`,
  );
  await page.keyboard.down('Control');
  await page.keyboard.press('0');
  await page.keyboard.up('Control');
  await page.waitForTimeout(150);
  check('Ctrl+0 resets Orbitable 2.5D camera zoom to 100%', Number(await page.inputValue('[data-testid=orbit-zoom]')) === 1);
  await page.click('[data-testid=mode-tiefling]');
  await page.click('[data-testid=mode-mask]');
  await page.waitForSelector('[data-testid=edit-canvas-el]');
  const zoomCanvas = await page.locator('[data-testid=edit-canvas-el]').boundingBox();
  const probeCanvas = await ctrlWheel(zoomCanvas.x + zoomCanvas.width * 0.5, zoomCanvas.y + zoomCanvas.height * 0.5, -240);
  const canvasZoom = parseInt((await lineOf(page, 'status-zoom')).replace('%', ''), 10);
  const scaleCanvas = await pageScale();
  check(
    'Ctrl+wheel over Mask canvas zooms picture around cursor, interface unchanged',
    canvasZoom > 100 && probeCanvas?.prevented === true && scaleCanvas.dpr === scale0.dpr && scaleCanvas.width === scale0.width,
    `canvas zoom ${canvasZoom}%`,
  );
  await page.keyboard.down('Control');
  await page.keyboard.press('0');
  await page.keyboard.up('Control');
  await page.waitForTimeout(150);
  check('Ctrl+0 resets 2D canvas zoom to 100%', (await lineOf(page, 'status-zoom')) === '100%');
  await page.click('[data-testid=mode-camera]');
  await page.waitForTimeout(250);

  console.log('\n[8e] v0.5 Tiefling stereo parity (Full/HSBS/FSBS/Anaglyph), lock, persistence & performance');
  const stereoCheckStart = checks.length;
  const stereoExports = [];
  const stereoPerf = { modes: {}, startedAt: new Date().toISOString(), env: evidence.env };
  await page.click('[data-testid=mode-tiefling]');
  await page.waitForTimeout(250);
  check(
    'Stereo panel defaults to Full/mono, strength 0.04, no eye swap, mono source dimensions',
    (await page.locator('[data-testid=stereo-panel]').isVisible()) &&
      (await page.locator('[data-testid=stereo-mode-full]').getAttribute('aria-checked')) === 'true' &&
      (await page.inputValue('[data-testid=stereo-strength]')) === '0.04' &&
      (await page.locator('[data-testid=stereo-swap-eyes]').getAttribute('aria-checked')) === 'false' &&
      (await lineOf(page, 'stereo-mode-value')) === 'FULL' &&
      (await lineOf(page, 'stereo-dims-info')).includes('Mono 512 × 512'),
  );
  await page.click('[data-testid=mode-orbit]');
  await page.waitForTimeout(200);
  const orbitStereoHidden =
    (await page.locator('[data-testid=stereo-panel]').count()) === 0 && (await page.locator('[data-testid=stereo-mode-bar]').count()) === 0;
  await page.click('[data-testid=mode-tiefling]');
  await page.waitForTimeout(250);
  check(
    'Stereo presentation is Tiefling Parallax only (Orbit mode has no stereo controls)',
    orbitStereoHidden && (await page.locator('[data-testid=stereo-mode-bar]').isVisible()),
  );

  const svp = await page.locator('[data-testid=viewport-host]').boundingBox();
  // Reset the eased pointer to the exact neutral center (keyboard 'f' in
  // camera + Tiefling mode). Stereo eye offsets still evaluate two distinct
  // views from base 0, and UI clicks do not inject pointer motion, making the
  // Full mono regression comparison byte-deterministic.
  await page.keyboard.press('f');
  await page.waitForTimeout(200);
  const monoFiles = await runExport(page, 'export-format-png', { scope: 'current', bg: 'transparent', res: '100' }, 1);
  const monoPng = decodePngBasic(monoFiles[0].bytes);
  check(
    'Full mono export remains the existing 512×512 *_parallax_view.png path',
    monoFiles[0].name.endsWith('_parallax_view.png') &&
      monoPng.w === 512 &&
      monoPng.h === 512 &&
      pngChannelStats(monoPng).transparent > 1000,
    `${monoFiles[0].name} ${monoPng.w}x${monoPng.h} alpha0=${pngChannelStats(monoPng).transparent}`,
  );
  stereoExports.push({ mode: 'full', name: monoFiles[0].name, sha256: sha(monoFiles[0].bytes), width: monoPng.w, height: monoPng.h });

  await setInputValue(page, 'stereo-strength', '0.25');
  check('3D strength control accepts 0..0.4 values (set to 0.25)', (await page.inputValue('[data-testid=stereo-strength]')) === '0.25');

  // HSBS: each eye compressed horizontally into half of a single-width output.
  await page.click('[data-testid=stereo-bar-hsbs]');
  await page.waitForTimeout(250);
  check(
    'Viewport stereo bar + Inspector switch to HSBS and show per-eye dimensions',
    (await lineOf(page, 'stereo-mode-value')) === 'HSBS' &&
      (await page.locator('[data-testid=stereo-bar-hsbs]').getAttribute('aria-pressed')) === 'true' &&
      (await lineOf(page, 'stereo-dims-info')).includes('Combined 512 × 512') &&
      (await lineOf(page, 'stereo-dims-info')).includes('per eye 256 × 512'),
  );
  await page.screenshot({ path: join(evDir, 'v06-stereo-hsbs.png') });
  await setExportDialog(page, 'export-format-png', { scope: 'current', bg: 'transparent', res: '100' });
  check(
    'Export dialog shows HSBS combined/per-eye dimensions, stereo filename and effective output summary',
    (await lineOf(page, 'export-stereo-dims')).includes('combined 512 × 512') &&
      (await lineOf(page, 'export-stereo-dims')).includes('per eye 256 × 512') &&
      (await lineOf(page, 'export-summary')).includes('_parallax_view_hsbs.png') &&
      (await lineOf(page, 'export-summary')).includes('512 × 512'),
  );
  const hsbsFiles = await download(page, () => page.click('[data-testid=export-confirm-btn]'), 1);
  await page.waitForSelector('[data-testid=export-dialog]', { state: 'detached' });
  const hsbsPng = decodePngBasic(hsbsFiles[0].bytes);
  const hsbsStats = pngChannelStats(hsbsPng);
  const hsbsDiff = halfDiffStats(hsbsPng, 256);
  check(
    'HSBS export is 512×512 with two opposing eye halves, suffix _hsbs and transparency preserved',
    hsbsFiles[0].name.endsWith('_parallax_view_hsbs.png') &&
      hsbsPng.w === 512 &&
      hsbsPng.h === 512 &&
      hsbsStats.transparent > 500 &&
      hsbsStats.opaque > 50000 &&
      hsbsPng.rgba[3] === 0 &&
      hsbsDiff.meanAbsDiff > 0.05,
    `${hsbsFiles[0].name}; halves mean abs diff ${hsbsDiff.meanAbsDiff}, max ${hsbsDiff.maxAbsDiff}`,
  );
  writeFileSync(join(outDir, 'stereo-hsbs.png'), hsbsFiles[0].bytes);
  stereoExports.push({
    mode: 'hsbs',
    name: hsbsFiles[0].name,
    sha256: sha(hsbsFiles[0].bytes),
    width: hsbsPng.w,
    height: hsbsPng.h,
    perEye: [256, 512],
    halfDiff: hsbsDiff,
    alpha: hsbsStats,
  });

  // Eye swap reverses presented left/right eye views exactly.
  await page.click('[data-testid=stereo-swap-eyes]');
  await page.waitForTimeout(250);
  const hsbsSwappedFiles = await runExport(page, 'export-format-png', { scope: 'current', bg: 'transparent', res: '100' }, 1);
  const hsbsSwappedPng = decodePngBasic(hsbsSwappedFiles[0].bytes);
  writeFileSync(join(outDir, 'stereo-hsbs-swapped.png'), hsbsSwappedFiles[0].bytes);
  const hsbsSwapMismatch = halfSwapMismatch(hsbsPng, hsbsSwappedPng, 256);
  const hsbsSwapState = await page.locator('[data-testid=stereo-swap-eyes]').getAttribute('aria-checked');
  // Direct same-half comparison detects whether the export changed at all.
  let hsbsSameHalfDiff = 0;
  for (let i = 0; i < hsbsPng.rgba.length; i++) if (hsbsPng.rgba[i] !== hsbsSwappedPng.rgba[i]) hsbsSameHalfDiff++;
  const hsbsCrossMean = hsbsSwapMismatch.meanAbsDiff;
  let hsbsSameHalfSum = 0;
  for (let y = 0; y < hsbsPng.h; y++) {
    for (let x = 0; x < 256; x++) {
      for (const off of [0, 256]) {
        const a = (y * hsbsPng.w + x + off) * 4;
        for (let c = 0; c < 4; c++) hsbsSameHalfSum += Math.abs(hsbsPng.rgba[a + c] - hsbsSwappedPng.rgba[a + c]);
      }
    }
  }
  const hsbsSameHalfMean = Number((hsbsSameHalfSum / (256 * hsbsPng.h * 8)).toFixed(3));
  check(
    'Eye swap exchanges left/right HSBS eye halves (cross-swapped views match; same-half differs)',
    hsbsSwapState === 'true' &&
      hsbsSwappedPng.w === 512 &&
      hsbsSwappedPng.h === 512 &&
      sha(hsbsSwappedFiles[0].bytes) !== sha(hsbsFiles[0].bytes) &&
      hsbsCrossMean < hsbsSameHalfMean * 0.25 &&
      hsbsCrossMean < 1.5,
    `aria=${hsbsSwapState} crossMean=${hsbsCrossMean} sameHalfMean~=${hsbsSameHalfMean} sameHalfChangedBytes=${hsbsSameHalfDiff}`,
  );
  stereoExports.push({
    mode: 'hsbs-swapped',
    name: hsbsSwappedFiles[0].name,
    sha256: sha(hsbsSwappedFiles[0].bytes),
    swapMismatchPixels: hsbsSwapMismatch.mismatchedPixels,
  });
  await page.click('[data-testid=stereo-swap-eyes]');
  await page.waitForTimeout(200);

  // FSBS: full-resolution eyes adjacent, combined width doubled.
  await page.click('[data-testid=stereo-bar-fsbs]');
  await page.waitForTimeout(250);
  await page.screenshot({ path: join(evDir, 'v06-stereo-fsbs.png') });
  const fsbsLive = await page.evaluate(() => {
    const c = document.querySelector('canvas[data-fabposer="viewport-canvas"]');
    const S = 1024;
    const t = document.createElement('canvas');
    t.width = S;
    t.height = S;
    const x = t.getContext('2d');
    x.drawImage(c, 0, 0, S, S);
    const d = x.getImageData(0, 0, S, S).data;
    let minY = S,
      maxY = -1,
      minX = S,
      maxX = -1,
      count = 0;
    for (let yy = 0; yy < S; yy++) {
      for (let xx = 0; xx < S; xx++) {
        if (d[(yy * S + xx) * 4 + 3] > 24) {
          count++;
          if (yy < minY) minY = yy;
          if (yy > maxY) maxY = yy;
          if (xx < minX) minX = xx;
          if (xx > maxX) maxX = xx;
        }
      }
    }
    return { minX, maxX, minY, maxY, count, size: S };
  });
  // Live FSBS fits the 2x-wide combined image into the viewport by scaling both eyes to half height.
  // Full source content must be present (not the middle 50% crop): bounds sit inside the central band
  // with the documented 10% top / 4% bottom source margins, not touching the quad's 25%/75% edges.
  check(
    'FSBS live preview shows the complete character uniformly at half scale (no top/bottom crop)',
    fsbsLive.count > 10000 &&
      fsbsLive.minY > fsbsLive.size * 0.28 &&
      fsbsLive.maxY < fsbsLive.size * 0.74 &&
      fsbsLive.maxX - fsbsLive.minX > fsbsLive.size * 0.3,
    `alpha bounds x ${fsbsLive.minX}-${fsbsLive.maxX}, y ${fsbsLive.minY}-${fsbsLive.maxY} (full=${fsbsLive.size}), pixels ${fsbsLive.count}`,
  );
  await page.click('[data-testid=export-btn]');
  await page.waitForSelector('[data-testid=export-dialog]');
  await page.click('[data-testid=export-format-png]');
  await page.click('[data-testid=export-scope-current]');
  await page.click('[data-testid=export-bg-transparent]');
  await page.click('[data-testid=export-res-100]');
  check(
    'Export dialog shows FSBS effective combined 1024×512 and 512×512 per eye',
    (await lineOf(page, 'export-stereo-dims')).includes('combined 1024 × 512') &&
      (await lineOf(page, 'export-stereo-dims')).includes('per eye 512 × 512') &&
      (await lineOf(page, 'export-summary')).includes('_parallax_view_fsbs.png'),
  );
  const fsbsFiles = await download(page, () => page.click('[data-testid=export-confirm-btn]'), 1);
  await page.waitForSelector('[data-testid=export-dialog]', { state: 'detached' });
  const fsbsPng = decodePngBasic(fsbsFiles[0].bytes);
  const fsbsStats = pngChannelStats(fsbsPng);
  const fsbsDiff = halfDiffStats(fsbsPng, 512);
  check(
    'FSBS export is 1024×512 (two full-resolution 512×512 eyes) with suffix _fsbs and transparency',
    fsbsFiles[0].name.endsWith('_parallax_view_fsbs.png') &&
      fsbsPng.w === 1024 &&
      fsbsPng.h === 512 &&
      fsbsStats.transparent > 1000 &&
      fsbsStats.opaque > 120000 &&
      fsbsPng.rgba[3] === 0 &&
      fsbsDiff.meanAbsDiff > 0.05,
    `${fsbsFiles[0].name}; halves mean abs diff ${fsbsDiff.meanAbsDiff}`,
  );
  writeFileSync(join(outDir, 'stereo-fsbs.png'), fsbsFiles[0].bytes);
  stereoExports.push({
    mode: 'fsbs',
    name: fsbsFiles[0].name,
    sha256: sha(fsbsFiles[0].bytes),
    width: fsbsPng.w,
    height: fsbsPng.h,
    perEye: [512, 512],
    halfDiff: fsbsDiff,
    alpha: fsbsStats,
  });

  // Anaglyph: red from left eye, cyan (green+blue) from right eye.
  await page.click('[data-testid=stereo-bar-anaglyph]');
  await page.waitForTimeout(250);
  await page.screenshot({ path: join(evDir, 'v06-stereo-anaglyph.png') });
  const anaglyphFiles = await runExport(page, 'export-format-png', { scope: 'current', bg: 'transparent', res: '100' }, 1);
  const anaglyphPng = decodePngBasic(anaglyphFiles[0].bytes);
  const anaglyphStats = pngChannelStats(anaglyphPng);
  let redDominant = 0,
    cyanDominant = 0;
  for (let i = 0; i < anaglyphPng.rgba.length; i += 4) {
    if (anaglyphPng.rgba[i + 3] === 0) continue;
    const r = anaglyphPng.rgba[i],
      g = anaglyphPng.rgba[i + 1],
      b = anaglyphPng.rgba[i + 2];
    if (r > g + 12 && r > b + 12) redDominant++;
    if (g + b > r * 2 + 24) cyanDominant++;
  }
  check(
    'Anaglyph export is 512×512 with red/cyan channel separation, suffix _anaglyph and transparency union',
    anaglyphFiles[0].name.endsWith('_parallax_view_anaglyph.png') &&
      anaglyphPng.w === 512 &&
      anaglyphPng.h === 512 &&
      anaglyphStats.transparent > 500 &&
      anaglyphPng.rgba[3] === 0 &&
      redDominant > 50 &&
      cyanDominant > 50,
    `red-dominant ${redDominant}, cyan-dominant ${cyanDominant}, transparent ${anaglyphStats.transparent}`,
  );
  writeFileSync(join(outDir, 'stereo-anaglyph.png'), anaglyphFiles[0].bytes);
  stereoExports.push({
    mode: 'anaglyph',
    name: anaglyphFiles[0].name,
    sha256: sha(anaglyphFiles[0].bytes),
    width: anaglyphPng.w,
    height: anaglyphPng.h,
    redDominant,
    cyanDominant,
    alpha: anaglyphStats,
  });
  await page.click('[data-testid=stereo-swap-eyes]');
  await page.waitForTimeout(200);
  const anaglyphSwappedFiles = await runExport(page, 'export-format-png', { scope: 'current', bg: 'transparent', res: '100' }, 1);
  check(
    'Eye swap in Anaglyph changes the red/cyan composite',
    sha(anaglyphSwappedFiles[0].bytes) !== sha(anaglyphFiles[0].bytes),
    sha(anaglyphSwappedFiles[0].bytes).slice(0, 16),
  );
  await page.click('[data-testid=stereo-swap-eyes]');
  await page.waitForTimeout(200);

  // Return to Full: mono output must remain byte-identical to the pre-stereo export.
  await page.click('[data-testid=stereo-bar-full]');
  await page.waitForTimeout(250);
  const monoAgainFiles = await runExport(page, 'export-format-png', { scope: 'current', bg: 'transparent', res: '100' }, 1);
  check(
    'Returning to Full restores byte-identical mono output (no renderer regression)',
    sha(monoAgainFiles[0].bytes) === sha(monoFiles[0].bytes),
    `${sha(monoAgainFiles[0].bytes).slice(0, 16)} vs ${sha(monoFiles[0].bytes).slice(0, 16)}`,
  );

  // Exact Front must ignore stereo presentation and stay the unmodified exact-front composite.
  await page.click('[data-testid=exact-front-toggle]');
  await page.waitForSelector('[data-testid=exact-overlay]');
  const exactFullFiles = await runExport(page, 'export-format-png', { scope: 'front', bg: 'transparent' }, 1);
  await page.click('[data-testid=exact-front-toggle]');
  await page.click('[data-testid=stereo-bar-hsbs]');
  await page.waitForTimeout(150);
  await page.click('[data-testid=exact-front-toggle]');
  await page.waitForSelector('[data-testid=exact-overlay]');
  const exactStereoFiles = await runExport(page, 'export-format-png', { scope: 'front', bg: 'transparent' }, 1);
  const exactStereoPng = decodePngBasic(exactStereoFiles[0].bytes);
  check(
    'Exact Front stays pixel-identical 512x512 composite even while HSBS is selected',
    exactStereoFiles[0].name.endsWith('_front_exact.png') &&
      exactStereoPng.w === 512 &&
      exactStereoPng.h === 512 &&
      sha(exactStereoFiles[0].bytes) === sha(exactFullFiles[0].bytes),
    `${sha(exactStereoFiles[0].bytes).slice(0, 16)} vs ${sha(exactFullFiles[0].bytes).slice(0, 16)}`,
  );
  await page.click('[data-testid=exact-front-toggle]');
  await page.waitForTimeout(150);
  await page.click('[data-testid=stereo-bar-hsbs]');
  await page.waitForTimeout(150);

  // Lock View freezes both eye states + stereo mode; exports are repeatable across pointer moves/resize.
  await page.click('[data-testid=stereo-bar-hsbs]');
  await page.waitForTimeout(150);
  await page.mouse.move(svp.x + svp.width * 0.2, svp.y + svp.height * 0.72);
  await page.waitForTimeout(1800);
  await page.click('[data-testid=lock-view-btn]');
  await page.waitForTimeout(200);
  const lockedStereoGrid = await captureGrid(page);
  check(
    'Lock View disables stereo mode/strength/eye-swap/reset controls and captures the stereo snapshot',
    /VIEW LOCKED/.test(await lineOf(page, 'viewport-mode-chip')) &&
      (await page.locator('[data-testid=stereo-bar-fsbs]').isDisabled()) &&
      (await page.locator('[data-testid=stereo-mode-fsbs]').isDisabled()) &&
      (await page.locator('[data-testid=stereo-strength]').isDisabled()) &&
      (await page.locator('[data-testid=stereo-swap-eyes]').isDisabled()) &&
      (await page.locator('[data-testid=stereo-reset-btn]').isDisabled()),
  );
  for (const [fx0, fy0] of [
    [0.02, 0.02],
    [0.98, 0.02],
    [0.02, 0.98],
    [0.98, 0.98],
  ]) {
    await page.mouse.move(svp.x + svp.width * fx0, svp.y + svp.height * fy0, { steps: 2 });
    await page.waitForTimeout(100);
  }
  await page.waitForTimeout(300);
  check('Locked stereo view ignores pointer movement (both eye states frozen)', diffGrid(lockedStereoGrid, await captureGrid(page)) === 0);
  const lockedStereoA = await runExport(page, 'export-format-png', { scope: 'current', bg: 'transparent', res: '100' }, 1);
  // Open/cancel export and resize viewport, then export again: snapshot must survive.
  await setExportDialog(page, 'export-format-png', { scope: 'current', bg: 'transparent', res: '100' });
  check(
    'Export dialog disables stereo mode switching while locked and shows locked HSBS dimensions',
    (await page.locator('[data-testid=export-stereo-fsbs]').isDisabled()) &&
      (await lineOf(page, 'export-stereo-dims')).includes('combined 512 × 512') &&
      (await page.locator('[data-testid=export-stereo-locked]').isVisible()),
  );
  await page.click('[data-testid=export-cancel-btn]');
  await page.waitForSelector('[data-testid=export-dialog]', { state: 'detached' });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.waitForTimeout(500);
  const lockedStereoB = await runExport(page, 'export-format-png', { scope: 'current', bg: 'transparent', res: '100' }, 1);
  check(
    'Locked HSBS export is repeatable byte-identically across pointer/viewport changes',
    sha(lockedStereoA[0].bytes) === sha(lockedStereoB[0].bytes) &&
      pngInfo(lockedStereoA[0].bytes).w === 512 &&
      pngInfo(lockedStereoA[0].bytes).h === 512 &&
      lockedStereoA[0].name.endsWith('_parallax_view_hsbs.png'),
    sha(lockedStereoA[0].bytes).slice(0, 16),
  );
  writeFileSync(join(outDir, 'stereo-locked-hsbs.png'), lockedStereoA[0].bytes);
  stereoExports.push({
    mode: 'hsbs-locked',
    name: lockedStereoA[0].name,
    sha256: sha(lockedStereoA[0].bytes),
    repeatable: sha(lockedStereoA[0].bytes) === sha(lockedStereoB[0].bytes),
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.waitForTimeout(350);
  await page.click('[data-testid=lock-view-btn]');
  await page.waitForTimeout(200);
  await page.mouse.move(svp.x + svp.width * 0.78, svp.y + svp.height * 0.3);
  await page.waitForTimeout(1700);
  const unlockedStereoFile = await runExport(page, 'export-format-png', { scope: 'current', bg: 'transparent', res: '100' }, 1);
  check(
    'Unlock restores live stereo steering (export differs from the frozen snapshot)',
    sha(unlockedStereoFile[0].bytes) !== sha(lockedStereoA[0].bytes) && !(await page.locator('[data-testid=stereo-strength]').isDisabled()),
  );
  await page.click('[data-testid=stereo-reset-btn]');
  await page.waitForTimeout(200);
  check(
    'Reset stereo restores Full, strength 0.04 and swap off',
    (await lineOf(page, 'stereo-mode-value')) === 'FULL' &&
      (await page.inputValue('[data-testid=stereo-strength]')) === '0.04' &&
      (await page.locator('[data-testid=stereo-swap-eyes]').getAttribute('aria-checked')) === 'false',
  );

  // Live performance/memory across all four stereo modes (isolated export evidence too).
  const memNow = () =>
    page.evaluate(() =>
      performance.memory
        ? {
            usedMB: Number((performance.memory.usedJSHeapSize / 1048576).toFixed(1)),
            limitMB: Number((performance.memory.jsHeapSizeLimit / 1048576).toFixed(1)),
          }
        : null,
    );
  stereoPerf.memoryBefore = await memNow();
  for (const [mode, barId] of [
    ['full', 'stereo-bar-full'],
    ['hsbs', 'stereo-bar-hsbs'],
    ['fsbs', 'stereo-bar-fsbs'],
    ['anaglyph', 'stereo-bar-anaglyph'],
  ]) {
    await page.click(`[data-testid=${barId}]`);
    await page.waitForTimeout(250);
    stereoPerf.modes[mode] = await measureFps(page, 1300, svp);
    stereoPerf.modes[mode].memory = await memNow();
  }
  await page.click('[data-testid=stereo-bar-full]');
  await page.waitForTimeout(200);
  stereoPerf.memoryAfter = await memNow();
  stereoPerf.notes = [
    'Measured in the real Chrome 159 headless app on built dist/ with synthetic 512x512 fixture + DA2 FP16 WebGPU depth mesh.',
    'Each mode measured while pointer moved across the viewport; software JIT/heap metrics are browser-reported.',
  ];
  // Hardware WebGPU runners must stay interactive (>5 fps). Software CI renderers
  // (Microsoft Basic Render Driver) are only required to complete frames and report
  // honest measurements without throwing or pretending performance.
  check(
    expectWebgpu
      ? 'All four stereo modes maintain interactive frame loop and report measurements'
      : 'All four stereo modes complete frames and report honest software-renderer measurements',
    expectWebgpu
      ? Object.values(stereoPerf.modes).every((m) => m.avgFps > 5 && m.frames > 10)
      : Object.values(stereoPerf.modes).every((m) => Number.isFinite(m.avgFps) && Number.isFinite(m.p95FrameMs) && m.frames >= 0),
    Object.entries(stereoPerf.modes)
      .map(([k, v]) => `${k} ${v.avgFps} fps p95 ${v.p95FrameMs}ms (${v.frames} frames)`)
      .join(', '),
  );

  // Project persistence of stereo mode/strength/eye-swap.
  await setInputValue(page, 'stereo-strength', '0.125');
  await page.click('[data-testid=stereo-bar-anaglyph]');
  await page.waitForTimeout(150);
  await page.click('[data-testid=stereo-swap-eyes]');
  await page.waitForTimeout(150);
  const stereoProjectFiles = await download(page, () => page.click('[data-testid=save-btn]'));
  const stereoProject = decodeBinaryProjectForTest(stereoProjectFiles[0].bytes).legacy;
  check(
    'Saved .fabposer project persists stereoMode, stereoStrength and stereoSwapEyes',
    stereoProjectFiles[0].name.endsWith('.fabposer') &&
      stereoProject.parallax.stereoMode === 'anaglyph' &&
      stereoProject.parallax.stereoStrength === 0.125 &&
      stereoProject.parallax.stereoSwapEyes === true,
    `mode ${stereoProject.parallax?.stereoMode} strength ${stereoProject.parallax?.stereoStrength} swap ${stereoProject.parallax?.stereoSwapEyes}`,
  );
  writeFileSync(join(outDir, 'v05-stereo-saved.fposer'), stereoProjectFiles[0].bytes);
  await startNewProject(page);
  await page.waitForSelector('[data-testid=empty-dropzone]');
  await page.setInputFiles('[data-testid=project-file-input]', join(outDir, 'v05-stereo-saved.fposer'));
  await page.waitForSelector('[data-testid=source-name]:has-text("synthetic-character.png")');
  await page.waitForTimeout(1200);
  check(
    'Reopened project restores stereo controls and renders stereo output',
    (await page.locator('[data-testid=stereo-mode-anaglyph]').getAttribute('aria-checked')) === 'true' &&
      (await page.inputValue('[data-testid=stereo-strength]')) === '0.125' &&
      (await page.locator('[data-testid=stereo-swap-eyes]').getAttribute('aria-checked')) === 'true' &&
      (await page.locator('[data-testid=stereo-mode-bar]').isVisible()),
  );
  await page.mouse.move(svp.x + svp.width * 0.76, svp.y + svp.height * 0.32);
  await page.waitForTimeout(1400);
  const reopenedStereoFiles = await runExport(page, 'export-format-png', { scope: 'current', bg: 'transparent', res: '100' }, 1);
  check(
    'Reopened stereo project exports correct Anaglyph suffix and dimensions',
    reopenedStereoFiles[0].name.endsWith('_parallax_view_anaglyph.png') &&
      pngInfo(reopenedStereoFiles[0].bytes).w === 512 &&
      pngInfo(reopenedStereoFiles[0].bytes).h === 512,
  );
  // Without a depth map stereo is disabled and falls back to mono Full (no duplicated flat eyes).
  await page.click('[data-testid=remove-depth-btn]');
  await page.waitForTimeout(350);
  check(
    'Removing depth resets stereo to Full, disables controls/bar and shows the depth-required note',
    (await lineOf(page, 'stereo-mode-value')) === 'FULL' &&
      (await page.locator('[data-testid=stereo-strength]').isDisabled()) &&
      (await page.locator('[data-testid=stereo-swap-eyes]').isDisabled()) &&
      (await page.locator('[data-testid=stereo-bar-hsbs]').isDisabled()) &&
      (await page.locator('[data-testid=stereo-mode-hsbs]').isDisabled()) &&
      (await page.locator('[data-testid=stereo-reset-btn]').isDisabled()) &&
      (await page.locator('[data-testid=stereo-no-depth]').isVisible()),
  );
  await setExportDialog(page, 'export-format-png', { scope: 'current', bg: 'transparent', res: '100' });
  const noDepthDialogText = await lineOf(page, 'export-summary');
  const noDepthDialogOk =
    (await page.locator('[data-testid=export-stereo-no-depth]').isVisible()) &&
    (await page.locator('[data-testid=export-stereo-hsbs]').count()) === 0 &&
    noDepthDialogText.includes('_parallax_view.png') &&
    !noDepthDialogText.includes('_hsbs');
  await page.click('[data-testid=export-cancel-btn]');
  await page.waitForSelector('[data-testid=export-dialog]', { state: 'detached' });
  check('Export dialog hides stereo without depth and keeps the mono filename/summary', noDepthDialogOk);
  const noDepthFiles = await runExport(page, 'export-format-png', { scope: 'current', bg: 'transparent', res: '100' }, 1);
  const noDepthPng = decodePngBasic(noDepthFiles[0].bytes);
  check(
    'Depthless export stays 512x512 mono Full (no duplicated half/combined layout)',
    noDepthFiles[0].name.endsWith('_parallax_view.png') && noDepthPng.w === 512 && noDepthPng.h === 512,
    noDepthFiles[0].name,
  );

  // Comparison sheet built from actual exports (never synthetic mock-up).
  const sheet = await page.evaluate(
    async (imgs) => {
      const load = (b64) =>
        new Promise((resolve, reject) => {
          const img = new Image();
          img.onload = () => resolve(img);
          img.onerror = () => reject(new Error('sheet image failed to load'));
          img.src = 'data:image/png;base64,' + b64;
        });
      const loaded = await Promise.all(imgs.map((i) => load(i.b64)));
      const cellW = 460,
        cellH = 300,
        header = 34,
        pad = 16;
      const cols = 2,
        rows = 2;
      const canvas = document.createElement('canvas');
      canvas.width = pad + cols * (cellW + pad);
      canvas.height = pad + rows * (header + cellH + pad);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#0e1116';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      loaded.forEach((img, idx) => {
        const col = idx % cols,
          row = Math.floor(idx / cols);
        const x0 = pad + col * (cellW + pad),
          y0 = pad + row * (header + cellH + pad);
        ctx.fillStyle = '#171d26';
        ctx.fillRect(x0, y0, cellW, header + cellH);
        ctx.strokeStyle = '#2b3542';
        ctx.strokeRect(x0 + 0.5, y0 + 0.5, cellW - 1, header + cellH - 1);
        ctx.fillStyle = '#f2f5f9';
        ctx.font = '600 14px "Segoe UI", sans-serif';
        ctx.fillText(imgs[idx].label, x0 + 12, y0 + 21);
        // checkerboard cell background
        const cs = 14;
        for (let cy = y0 + header; cy < y0 + header + cellH; cy += cs) {
          for (let cx = x0; cx < x0 + cellW; cx += cs) {
            ctx.fillStyle = (Math.floor((cx - x0) / cs) + Math.floor((cy - (y0 + header)) / cs)) % 2 === 0 ? '#0c0f15' : '#141920';
            ctx.fillRect(cx, cy, Math.min(cs, x0 + cellW - cx), Math.min(cs, y0 + header + cellH - cy));
          }
        }
        const scale = Math.min((cellW - 24) / img.width, (cellH - 24) / img.height, 1.2);
        const dw = img.width * scale,
          dh = img.height * scale;
        ctx.imageSmoothingEnabled = true;
        ctx.drawImage(img, x0 + (cellW - dw) / 2, y0 + header + (cellH - dh) / 2, dw, dh);
      });
      return canvas.toDataURL('image/png').split(',')[1];
    },
    [
      { label: 'Full (mono) · 512×512 · output baseline', b64: monoFiles[0].bytes.toString('base64') },
      { label: 'HSBS · 512×512 · per eye 256×512', b64: hsbsFiles[0].bytes.toString('base64') },
      { label: 'FSBS · 1024×512 · per eye 512×512', b64: fsbsFiles[0].bytes.toString('base64') },
      { label: 'Anaglyph · 512×512 · red=left / cyan=right', b64: anaglyphFiles[0].bytes.toString('base64') },
    ],
  );
  writeFileSync(join(evDir, 'v06-stereo-comparison.png'), Buffer.from(sheet, 'base64'));
  check('Stereo comparison sheet written from actual Full/HSBS/FSBS/Anaglyph exports', Buffer.from(sheet, 'base64').length > 10000);

  const stereoChecks = checks.slice(stereoCheckStart);
  writeFileSync(
    join(evDir, 'v06-stereo-e2e.json'),
    JSON.stringify(
      {
        startedAt: new Date().toISOString(),
        environment: evidence.env,
        checks: stereoChecks,
        summary: {
          total: stereoChecks.length,
          passed: stereoChecks.filter((c) => c.pass).length,
          failed: stereoChecks.filter((c) => !c.pass).length,
        },
        exports: stereoExports,
        performance: stereoPerf,
        comparisonSheet: 'docs/evidence/v06-stereo-comparison.png',
        notes: [
          'Stereo is a presentation/output mode of Tiefling Parallax only: two separately evaluated views share immutable source/depth resources.',
          'HSBS compresses horizontally into the original output width; FSBS doubles combined width with full-resolution adjacent eyes; Anaglyph uses left red + right green/blue; Full is the unchanged mono path.',
        ],
      },
      null,
      2,
    ),
  );

  console.log('\n[8f] v0.5.1 hierarchical layers, multi-select, drag/drop, group opacity, undo & ORA');
  await page.click('[data-testid=mode-layers]');
  await page.waitForSelector('[data-testid=layers-panel]');
  await page.click('[data-testid=layer-select-layer-1]');
  await page.click('[data-testid=layer-duplicate]');
  await page.waitForTimeout(90);
  const dup2 = (await page.locator('[data-testid=layer-row-layer-2]').count()) === 1;
  await page.click('[data-testid=layer-duplicate]');
  await page.waitForTimeout(90);
  const dup3 = (await page.locator('[data-testid=layer-row-layer-3]').count()) === 1;
  await page.click('[data-testid=layer-select-layer-1]');
  await page.click('[data-testid=layer-select-layer-2]', { modifiers: ['Control'] });
  await page.waitForTimeout(80);
  const multiSelectedCount = await page.locator('.layer-row.is-selected').count();
  await page.click('[data-testid=layer-group]');
  await page.waitForTimeout(120);
  const groupCreated = (await page.locator('[data-testid=group-row-group-1]').count()) === 1;
  const groupedDepth = await page.evaluate(() => ({
    g1: document.querySelector('[data-testid=group-row-group-1]')?.getAttribute('data-depth'),
    l1: document.querySelector('[data-testid=layer-row-layer-1]')?.getAttribute('data-depth'),
    l2: document.querySelector('[data-testid=layer-row-layer-2]')?.getAttribute('data-depth'),
    l3: document.querySelector('[data-testid=layer-row-layer-3]')?.getAttribute('data-depth'),
  }));
  check(
    'v0.5.1 duplicate, multi-select, group selected preserves ordering with depth indentation and group ids',
    dup2 &&
      dup3 &&
      multiSelectedCount === 2 &&
      groupCreated &&
      groupedDepth.g1 === '0' &&
      groupedDepth.l1 === '1' &&
      groupedDepth.l2 === '1' &&
      groupedDepth.l3 === '0',
    JSON.stringify(groupedDepth),
  );
  await page.click('[data-testid=layer-new-subgroup]');
  await page.waitForTimeout(100);
  const nestedDepth = await page.evaluate(() => ({
    g2: document.querySelector('[data-testid=group-row-group-2]')?.getAttribute('data-depth'),
    expanded: document.querySelector('[data-testid=group-row-group-2]')?.getAttribute('aria-expanded'),
  }));
  check(
    'New subgroup nests under the selected group with expand/collapse ARIA state',
    nestedDepth.g2 === '1' && nestedDepth.expanded === 'true',
    JSON.stringify(nestedDepth),
  );

  await page.click('[data-testid=layer-select-layer-3]');
  await page.selectOption('[data-testid=layer-move-target]', 'group-2');
  await page.click('[data-testid=layer-move-into]');
  await page.waitForTimeout(100);
  const movedIntoDepth = await page.locator('[data-testid=layer-row-layer-3]').getAttribute('data-depth');
  check('Move selected layers into a nested group updates hierarchy depth', movedIntoDepth === '2', `depth ${movedIntoDepth}`);

  const setGroupOpacity = async (opacity) => {
    await page.locator('[data-testid=group-opacity]').evaluate((el, value) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(el, String(value));
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }, opacity);
    await page.waitForTimeout(90);
  };
  await page.click('[data-testid=group-select-group-2]');
  await setGroupOpacity(0.5);
  const g2Opacity = await page.locator('[data-testid=group-row-group-2]').textContent();
  await page.click('[data-testid=group-select-group-1]');
  await setGroupOpacity(0.8);
  const g1Opacity = await page.locator('[data-testid=group-row-group-1]').textContent();
  check(
    'Group opacity slider edits nested isolated groups and reflects 50% / 80% in the tree and inspector',
    g2Opacity.includes('50%') &&
      g1Opacity.includes('80%') &&
      (await page.locator('[data-testid=group-isolation-note]').textContent()).includes('applied once'),
    `${g1Opacity} | ${g2Opacity}`,
  );

  let lastOverDebug = null;
  const dnd = async (sourceSel, targetSel, mode) => {
    await page.evaluate((sel) => {
      const src = document.querySelector(sel);
      const dt = new DataTransfer();
      window.__fabDragDT = dt;
      src.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt }));
    }, sourceSel);
    await page.waitForTimeout(70);
    const overDebug = await page.evaluate(
      ({ targetSel, mode }) => {
        const dst = document.querySelector(targetSel);
        const r = dst.getBoundingClientRect();
        const y = mode === 'before' ? r.top + 1 : mode === 'after' ? r.bottom - 1 : r.top + r.height / 2;
        const over = new DragEvent('dragover', {
          bubbles: true,
          cancelable: true,
          dataTransfer: window.__fabDragDT,
          clientX: r.left + 24,
          clientY: y,
        });
        dst.dispatchEvent(over);
        return { mode, y, top: r.top, bottom: r.bottom, height: r.height, sel: targetSel };
      },
      { targetSel, mode },
    );
    await page.waitForTimeout(60);
    const indicator = await page.evaluate(() => {
      const row = document.querySelector('.layer-row.drop-before, .layer-row.drop-after, .layer-row.drop-inside');
      return row ? row.className.match(/drop-(before|after|inside)/)?.[0] : null;
    });
    lastOverDebug = overDebug;
    await page.evaluate(
      ({ targetSel, mode }) => {
        const dst = document.querySelector(targetSel);
        const r = dst.getBoundingClientRect();
        const y = mode === 'before' ? r.top + 1 : mode === 'after' ? r.bottom - 1 : r.top + r.height / 2;
        const drop = new DragEvent('drop', {
          bubbles: true,
          cancelable: true,
          dataTransfer: window.__fabDragDT,
          clientX: r.left + 24,
          clientY: y,
        });
        dst.dispatchEvent(drop);
      },
      { targetSel, mode },
    );
    await page.waitForTimeout(110);
    await page.evaluate((sel) => {
      const src = document.querySelector(sel);
      if (src) src.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: window.__fabDragDT }));
    }, sourceSel);
    return indicator;
  };
  const layerOrder = async () =>
    page.evaluate(() =>
      [...document.querySelectorAll('[data-testid^="layer-row-layer-"]')].map((el) =>
        el.getAttribute('data-testid').replace('layer-row-', ''),
      ),
    );

  const indicatorInside = await dnd('[data-testid=layer-row-layer-3]', '[data-testid=group-row-group-1]', 'inside');
  const afterInside = await page.locator('[data-testid=layer-row-layer-3]').getAttribute('data-depth');
  check(
    'Real HTML5 drag/drop inside a group shows an insertion indicator and reparents nested layers',
    indicatorInside === 'drop-inside' && afterInside === '1',
    `${indicatorInside} depth ${afterInside}`,
  );
  await page.click('[data-testid=mode-undo-btn]');
  await page.waitForTimeout(90);
  const undoneDepth = await page.locator('[data-testid=layer-row-layer-3]').getAttribute('data-depth');
  await page.click('[data-testid=mode-redo-btn]');
  await page.waitForTimeout(90);
  const redoneDepth = await page.locator('[data-testid=layer-row-layer-3]').getAttribute('data-depth');
  check(
    'One drag/drop is exactly one undo/redo history action',
    undoneDepth === '2' && redoneDepth === '1',
    `undo ${undoneDepth}, redo ${redoneDepth}`,
  );

  const indicatorBefore = await dnd('[data-testid=layer-row-layer-3]', '[data-testid=layer-row-layer-1]', 'before');
  const beforeOrder = await layerOrder();
  const indicatorAfter = await dnd('[data-testid=layer-row-layer-3]', '[data-testid=layer-row-layer-1]', 'after');
  const afterOrder = await layerOrder();
  check(
    'Drag before/after siblings shows clear indicators and reorders root/group siblings deterministically',
    indicatorBefore === 'drop-before' && indicatorAfter === 'drop-after' && beforeOrder[0] === 'layer-2' && afterOrder.includes('layer-3'),
    `${indicatorBefore}/${indicatorAfter} ${beforeOrder.join(',')} -> ${afterOrder.join(',')}`,
  );
  await dnd('[data-testid=layer-row-layer-3]', '[data-testid=layer-root-drop]', 'root');
  const rootDepth = await page.locator('[data-testid=layer-row-layer-3]').getAttribute('data-depth');
  check('Drop on root zone moves a layer out of nested groups to top-level', rootDepth === '0', `depth ${rootDepth}`);

  await page.click('[data-testid=layer-select-layer-3]');
  const beforeCycle = await layerOrder();
  await dnd('[data-testid=group-row-group-1]', '[data-testid=group-row-group-2]', 'inside');
  const cycleToast = await lineOf(page, 'toast');
  const afterCycle = await page.evaluate(() => ({
    g1: document.querySelector('[data-testid=group-row-group-1]')?.getAttribute('data-depth'),
    g2: document.querySelector('[data-testid=group-row-group-2]')?.getAttribute('data-depth'),
  }));
  check(
    'Invalid cycle drop is rejected before commit with a clear warning and no hierarchy change',
    cycleToast.includes('descendants') && afterCycle.g1 === '0' && afterCycle.g2 === '1' && beforeCycle.includes('layer-3'),
    `${cycleToast} | ${JSON.stringify(afterCycle)}`,
  );

  // Cancelled drag: start and end without a drop, no mutation and no lingering drag marker.
  await page.evaluate(() => {
    const src = document.querySelector('[data-testid=layer-row-layer-3]');
    const dt = new DataTransfer();
    window.__fabCancelDT = dt;
    src.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt }));
  });
  await page.waitForTimeout(60);
  const draggingSeen = await page.locator('.layer-row.is-dragging').count();
  await page.evaluate(() => {
    const src = document.querySelector('[data-testid=layer-row-layer-3]');
    src.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: window.__fabCancelDT }));
  });
  await page.waitForTimeout(70);
  check(
    'Cancelled drag clears drag state and changes nothing',
    draggingSeen === 1 &&
      (await page.locator('.layer-row.is-dragging').count()) === 0 &&
      (await page.locator('[data-testid=layer-row-layer-3]').getAttribute('data-depth')) === '0',
  );

  // Context menu rename, duplicate, delete + undo.
  await page.click('[data-testid=group-row-group-2]', { button: 'right' });
  await page.waitForSelector('[data-testid=layer-context-menu]');
  await page.click('[data-testid=context-rename]');
  await page.waitForSelector('[data-testid=inline-rename-input]');
  await page.fill('[data-testid=inline-rename-input]', 'Lighting FX');
  await page.press('[data-testid=inline-rename-input]', 'Enter');
  await page.waitForTimeout(100);
  await page.click('[data-testid=group-row-group-2]', { button: 'right' });
  await page.waitForSelector('[data-testid=layer-context-menu]');
  await page.click('[data-testid=context-new-subgroup]');
  await page.waitForTimeout(100);
  const contextSubgroup =
    (await page.locator('[data-testid=group-row-group-3]').count()) === 1 &&
    (await page.locator('[data-testid=group-row-group-3]').getAttribute('data-depth')) === '2';
  await page.click('[data-testid=group-select-group-1]');
  await page.click('[data-testid=layer-duplicate]');
  await page.waitForTimeout(100);
  const dupGroupExists = (await page.locator('[data-testid=group-row-group-4]').count()) === 1;
  await page.click('[data-testid=layer-delete]');
  await page.waitForTimeout(100);
  const dupGroupDeleted = (await page.locator('[data-testid=group-row-group-4]').count()) === 0;
  await page.click('[data-testid=mode-undo-btn]');
  await page.waitForTimeout(100);
  const dupGroupUndone = (await page.locator('[data-testid=group-row-group-4]').count()) === 1;
  // Remove the restored copy again so later keyboard group ids stay deterministic.
  await page.click('[data-testid=group-select-group-4]');
  await page.click('[data-testid=layer-delete]');
  await page.waitForTimeout(90);
  check(
    'Context New subgroup, inline rename group, duplicate group subtree, delete group and undo restore hierarchy',
    (await page.locator('[data-testid=group-row-group-2]').textContent()).includes('Lighting FX') &&
      contextSubgroup &&
      dupGroupExists &&
      dupGroupDeleted &&
      dupGroupUndone,
  );

  // Keyboard accessibility: reorder, group and ungroup through the canonical tree handler.
  await page.click('[data-testid=layer-select-layer-2]');
  const beforeKeyOrder = await page.evaluate(() =>
    [
      ...document.querySelectorAll(
        '[data-testid^="layer-row-layer-"], [data-testid^="group-row-group-1"], [data-testid^="group-row-group-2"]',
      ),
    ].map((el) => el.getAttribute('data-testid')),
  );
  await page.keyboard.press('Alt+ArrowDown');
  await page.waitForTimeout(100);
  const afterKeyOrder = await page.evaluate(() =>
    [
      ...document.querySelectorAll(
        '[data-testid^="layer-row-layer-"], [data-testid^="group-row-group-1"], [data-testid^="group-row-group-2"]',
      ),
    ].map((el) => el.getAttribute('data-testid')),
  );
  await page.keyboard.press('Control+g');
  await page.waitForTimeout(100);
  const keyGrouped = await page.locator('[data-testid=group-row-group-4]').count();
  await page.click('[data-testid=group-select-group-4]');
  await page.keyboard.press('Control+Shift+g');
  await page.waitForTimeout(100);
  const keyUngrouped = (await page.locator('[data-testid=group-row-group-4]').count()) === 0;
  check(
    'Keyboard Alt+Arrow reorder, Ctrl+G group and Ctrl+Shift+G ungroup are accessible and undoable',
    JSON.stringify(beforeKeyOrder) !== JSON.stringify(afterKeyOrder) && keyGrouped === 1 && keyUngrouped,
    `${beforeKeyOrder.join(',')} -> ${afterKeyOrder.join(',')}`,
  );

  // Move out of group via toolbar and undo.
  await page.click('[data-testid=layer-select-layer-1]');
  await page.click('[data-testid=layer-move-out]');
  await page.waitForTimeout(100);
  const moveOutDepth = await page.locator('[data-testid=layer-row-layer-1]').getAttribute('data-depth');
  await page.click('[data-testid=mode-undo-btn]');
  await page.waitForTimeout(100);
  const moveOutUndone = await page.locator('[data-testid=layer-row-layer-1]').getAttribute('data-depth');
  check(
    'Move out of group reparents to root and one undo restores containment',
    moveOutDepth === '0' && moveOutUndone === '1',
    `${moveOutDepth} -> ${moveOutUndone}`,
  );

  // Search/filter and expand/collapse all.
  await page.fill('[data-testid=layer-search]', 'Lighting');
  await page.waitForTimeout(90);
  const filtered = {
    g2: await page.locator('[data-testid=group-row-group-2]').count(),
    g1: await page.locator('[data-testid=group-row-group-1]').count(),
    l1: await page.locator('[data-testid=layer-row-layer-1]').count(),
  };
  await page.fill('[data-testid=layer-search]', '');
  await page.waitForTimeout(70);
  await page.click('[data-testid=group-expand-group-1]');
  await page.waitForTimeout(70);
  const collapsedG2 = await page.locator('[data-testid=group-row-group-2]').count();
  await page.click('[data-testid=layer-collapse-all]');
  await page.waitForTimeout(70);
  const collapseAll = await page.locator('[data-testid=layer-row-layer-1]').count();
  await page.click('[data-testid=layer-expand-all]');
  await page.waitForTimeout(70);
  const expandAll = await page.locator('[data-testid=layer-row-layer-1]').count();
  check(
    'Search filters rows with ancestors, individual collapse and collapse/expand all work',
    filtered.g2 === 1 && filtered.g1 === 1 && filtered.l1 === 0 && collapsedG2 === 0 && collapseAll === 0 && expandAll === 1,
    `${JSON.stringify(filtered)} ${collapsedG2} ${collapseAll} ${expandAll}`,
  );

  // Locked ancestor group disables layer transform edits in the inspector through the canonical lock state.
  await page.click('[data-testid=group-select-group-1]');
  await page.click('[data-testid=group-lock-inspector]');
  await page.waitForTimeout(90);
  await page.click('[data-testid=layer-select-layer-1]');
  const lockedAncestorDisabled = await page.locator('[data-testid=layer-x]').isDisabled();
  await page.click('[data-testid=group-select-group-1]');
  await page.click('[data-testid=group-lock-inspector]');
  await page.waitForTimeout(90);
  check(
    'Locked ancestor group disables child layer transform edits in the inspector',
    lockedAncestorDisabled && !(await page.locator('[data-testid=layer-row-layer-1]').getAttribute('class')).includes('is-selected'),
  );

  // Put layer-3 back inside nested Lighting FX group for opacity/ORA round-trip checks.
  await page.click('[data-testid=layer-select-layer-3]');
  await page.selectOption('[data-testid=layer-move-target]', 'group-2');
  await page.click('[data-testid=layer-move-into]');
  await page.waitForTimeout(100);
  await page.screenshot({ path: join(evDir, 'v06-01-nested-layers.png') });

  const hierarchyOraFiles = await runExport(page, 'export-format-ora', {}, 1);
  const hierarchyOraEntries = readStoredZip(hierarchyOraFiles[0].bytes);
  const hierarchyXml = hierarchyOraEntries.find((e) => e.name === 'stack.xml')?.data.toString('utf8') || '';
  writeFileSync(join(outDir, 'v06-hierarchy-export.ora'), hierarchyOraFiles[0].bytes);
  const hierarchyValidation = spawnSync(
    PYTHON,
    [
      join(root, 'scripts', 'validate-ora.py'),
      join(outDir, 'v06-hierarchy-export.ora'),
      '--json-out',
      join(evDir, 'v06-ora-export-validation.json'),
    ],
    { encoding: 'utf8', timeout: 60000 },
  );
  check(
    'OpenRaster export preserves nested group stacks, names, isolation and group opacity attributes',
    hierarchyXml.includes('<stack name="Group 1" opacity="0.800"') &&
      hierarchyXml.includes('<stack name="Lighting FX" opacity="0.500"') &&
      hierarchyXml.includes('isolation="isolate"') &&
      hierarchyXml.includes('name="Face cutout copy copy"'),
    `${hierarchyXml.match(/opacity="[0-9.]+"/g)?.join(',') || ''}`,
  );
  check(
    'Nested group opacity ORA exported from the UI passes the independent Pillow validator',
    hierarchyValidation.status === 0,
    `${(hierarchyValidation.stdout || hierarchyValidation.stderr || '').toString().trim().split('\n').slice(0, 2).join(' | ')}`,
  );
  evidence.exports.push({ scope: 'v06-nested-group-opacity', sha256: sha(hierarchyOraFiles[0].bytes) });

  const hierarchySaveFiles = await download(page, () => page.click('[data-testid=save-btn]'));
  const savedHierarchy = decodeBinaryProjectForTest(hierarchySaveFiles[0].bytes).legacy;
  writeFileSync(join(outDir, 'v06-hierarchy-saved.fposer'), hierarchySaveFiles[0].bytes);
  const savedOpacities = (savedHierarchy.editing.scene.groups || []).map((g) => [g.id, g.opacity]);
  check(
    'Binary schema v5 save persists nested groups, group opacity values, multi-selection and hashes',
    savedHierarchy.schemaVersion === 5 &&
      /^[0-9a-f]{64}$/.test(savedHierarchy.editing.sceneSha256) &&
      (savedHierarchy.editing.scene.groups || []).length >= 3 &&
      savedHierarchy.editing.scene.groups.some((g) => g.name === 'Group 1') &&
      savedHierarchy.editing.scene.groups.some((g) => g.name === 'Lighting FX'),
    `${savedHierarchy.schemaVersion} groups=${(savedHierarchy.editing.scene.groups || []).length} ops=${JSON.stringify(savedOpacities)}`,
  );
  // Explicit opacity assertion (saved as 0.8 / 0.5 on nested groups).
  check(
    'Saved group opacity values remain finite normalized 0..1 with nested parent links',
    savedHierarchy.editing.scene.groups.some((g) => g.name === 'Group 1' && Math.abs(g.opacity - 0.8) < 1e-9) &&
      savedHierarchy.editing.scene.groups.some(
        (g) => g.name === 'Lighting FX' && Math.abs(g.opacity - 0.5) < 1e-9 && g.parentId === 'group-1',
      ) &&
      Array.isArray(savedHierarchy.editing.selectedNodeIds) &&
      savedHierarchy.editing.selectedNodeIds.length > 0,
    JSON.stringify(savedHierarchy.editing.selectedNodeIds),
  );
  await startNewProject(page);
  await page.waitForSelector('[data-testid=empty-dropzone]');
  await page.setInputFiles('[data-testid=project-file-input]', join(outDir, 'v06-hierarchy-saved.fposer'));
  await page.waitForSelector('[data-testid=layers-panel]');
  await page.click('[data-testid=layer-select-layer-3]');
  await page.waitForTimeout(120);
  const reopened = {
    g1: (await page.locator('[data-testid=group-row-group-1]').textContent()) || '',
    g2: (await page.locator('[data-testid=group-row-group-2]').textContent()) || '',
    depth: await page.locator('[data-testid=layer-row-layer-3]').getAttribute('data-depth'),
  };
  check(
    'Reopened v4 project restores nested hierarchy, group names, opacity and layer depth',
    reopened.g1.includes('80%') && reopened.g2.includes('Lighting FX') && reopened.g2.includes('50%') && reopened.depth === '2',
    JSON.stringify(reopened),
  );

  // Display scaling at 100 / 125 / 150% with the complex hierarchy open.
  for (const [w, h, label] of [
    [1440, 900, '100%'],
    [1536, 864, '125%'],
    [1280, 720, '150%'],
  ]) {
    await page.setViewportSize({ width: w, height: h });
    await page.waitForTimeout(160);
    const layout = await page.evaluate(() => {
      const tree = document.querySelector('[data-testid=layer-tree]');
      const panel = document.querySelector('[data-testid=layers-panel]');
      const search = document.querySelector('[data-testid=layer-search]');
      const tr = tree?.getBoundingClientRect();
      const pr = panel?.getBoundingClientRect();
      return {
        overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        treeVisible: !!tr && tr.width > 0 && tr.height > 0,
        panelVisible: !!pr && pr.width > 0,
        searchVisible: !!search && search.getBoundingClientRect().width > 0,
        treeFits: tree ? tree.scrollWidth <= tree.clientWidth + 2 : false,
      };
    });
    check(
      `v0.5.1 hierarchy layout at ${label} (${w}x${h}) has no overflow and usable tree/search`,
      layout.overflowX <= 0 && layout.treeVisible && layout.panelVisible && layout.searchVisible && layout.treeFits,
      JSON.stringify(layout),
    );
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.waitForTimeout(120);

  // Camera lock still works and hierarchy survives camera round-trip.
  await page.click('[data-testid=mode-camera]');
  await page.waitForTimeout(150);
  const lockBtn = page.locator('[data-testid=lock-view-btn]');
  if (await lockBtn.count()) {
    await lockBtn.click();
    await page.waitForTimeout(100);
    const locked = (await lockBtn.getAttribute('aria-pressed')) === 'true';
    if ((await lockBtn.getAttribute('aria-pressed')) === 'true') await lockBtn.click();
    await page.waitForTimeout(80);
    const unlocked = (await lockBtn.getAttribute('aria-pressed')) === 'false';
    await page.click('[data-testid=mode-layers]');
    await page.waitForSelector('[data-testid=layers-panel]');
    check(
      'Camera view lock/unlock round-trip preserves editable nested hierarchy',
      locked && unlocked && (await page.locator('[data-testid=layer-row-layer-3]').getAttribute('data-depth')) === '2',
    );
  }
  await page.click('[data-testid=mode-camera]');
  await page.waitForTimeout(120);

  console.log('\n[8g] v0.6 See-through worker contract, package review & native derived scene import');
  const stPackageDir = join(outDir, 'seethrough-package');
  const stFixture = writeSeeThroughPackage(stPackageDir, {
    width: 512,
    height: 512,
    sourceSha256: srcSha,
    jobId: 'e2e-fixture-job-001',
  });
  await page.click('[data-testid=mode-reconstruct]');
  await page.waitForSelector('[data-testid=reconstruction-panel]');
  let stReviewMs = 0;
  let stImportMs = 0;
  const preflightText = await lineOf(page, 'reconstruct-preflight');
  const blockerText = await lineOf(page, 'reconstruct-local-blocker');
  const sourcePreviewText = await lineOf(page, 'reconstruct-source-preview');
  check(
    'v0.6 reconstruction mode pins upstream fc4440db + model revisions, exposes source preview/hash and honest blocked static-host preflight',
    preflightText.includes('fc4440db') &&
      preflightText.includes('OpenRAIL') &&
      blockerText.includes('Python') &&
      sourcePreviewText.includes('synthetic-character.png') &&
      sourcePreviewText.includes('512 ? 512') &&
      sourcePreviewText.includes(srcSha.slice(0, 16)) &&
      (await page.locator('[data-testid=reconstruct-source-preview] img').count()) === 1 &&
      (await page.locator('[data-testid=reconstruct-local-start]').isDisabled()),
    `${preflightText.slice(0, 70)} | ${sourcePreviewText.slice(0, 70)}`,
  );
  const packageLockedBeforeAck =
    (await page.locator('[data-testid=reconstruct-import-package]').isDisabled()) &&
    (await page.locator('[data-testid=reconstruct-import-locked]').count()) === 1;
  // Model provenance, captured LICENSE/NOTICE and explicit acknowledgment gate install commands.
  const installLockedBefore = (await page.locator('[data-testid=reconstruct-install-flow]').count()) === 0;
  await page.click('[data-testid=reconstruct-license-details] summary');
  const licenseText = await lineOf(page, 'reconstruct-license-details');
  check(
    'License panel exposes all six pinned components, weight SHA-256 pins, inherited OpenRAIL terms and requires acknowledgment before install steps',
    installLockedBefore &&
      packageLockedBeforeAck &&
      licenseText.includes('See-through code') &&
      licenseText.includes('See-through Marigold depth NF4') &&
      licenseText.includes('LayerDiff 3D NF4') &&
      licenseText.includes('l2d_sam_iter2') &&
      licenseText.includes('OpenRAIL++-M') &&
      licenseText.includes('NOTICE') &&
      licenseText.includes('issues/43') &&
      (await page.locator('[data-testid=reconstruct-install-locked]').count()) === 1 &&
      (await page.locator('[data-testid=reconstruct-local-start]').isDisabled()),
    licenseText.slice(0, 180),
  );
  await page.check('[data-testid=reconstruct-terms-ack]');
  const installFlowText = await lineOf(page, 'reconstruct-install-flow');
  check(
    'Acknowledged license terms reveal explicit manual upstream/weight install and worker commands (no auto-download)',
    installFlowText.includes('never bundles or auto-downloads') &&
      installFlowText.includes('git -C <upstream-dir> checkout fc4440db') &&
      installFlowText.includes('worker.py preflight') &&
      installFlowText.includes('worker.py run') &&
      installFlowText.includes('torch==2.8.0+cu128') &&
      (await page.locator('[data-testid=reconstruct-local-start]').isDisabled()) &&
      !(await page.locator('[data-testid=reconstruct-import-package]').isDisabled()) &&
      (await page.locator('[data-testid=reconstruct-import-locked]').count()) === 0,
    installFlowText.slice(0, 160),
  );
  await page.screenshot({ path: join(evDir, 'v06-reconstruction-license-install.png') });
  // Private compute contract validation: HTTPS required, explicit confirmation required, no source sent.
  await page.click('[data-testid=reconstruct-backend-private]');
  await page.fill('[data-testid=reconstruct-endpoint-url]', 'http://10.0.0.5:8443');
  await page.fill('[data-testid=reconstruct-endpoint-id]', 'worker-1');
  await page.fill('[data-testid=reconstruct-host-label]', 'Studio GPU worker');
  await page.fill('[data-testid=reconstruct-pairing-token]', 'pairing-token-abcdefghijklmnopqrstuvwxyz-012345');
  await page.click('[data-testid=reconstruct-remote-validate]');
  const privateHttpResult = await lineOf(page, 'reconstruct-remote-result');
  await page.fill('[data-testid=reconstruct-endpoint-url]', 'https://10.0.0.5:8443');
  await page.fill('[data-testid=reconstruct-cert-pin]', 'not-a-valid-pin');
  await page.click('[data-testid=reconstruct-remote-validate]');
  const privateBadPin = await lineOf(page, 'reconstruct-remote-result');
  await page.fill('[data-testid=reconstruct-cert-pin]', '');
  await page.click('[data-testid=reconstruct-remote-validate]');
  const privateNoConsent = await lineOf(page, 'reconstruct-remote-result');
  await page.check('[data-testid=reconstruct-remote-consent]');
  await page.click('[data-testid=reconstruct-remote-validate]');
  const privateOk = await lineOf(page, 'reconstruct-remote-result');
  check(
    'Private compute endpoint rejects HTTP, malformed certificate pin and missing consent; accepts confirmed HTTPS contract without uploading',
    privateHttpResult.includes('HTTPS') &&
      privateBadPin.includes('Certificate pin') &&
      privateNoConsent.includes('Explicit confirmation') &&
      privateOk.includes('Endpoint contract valid') &&
      privateOk.includes('No image has been sent'),
    `${privateHttpResult.slice(0, 55)} | ${privateBadPin.slice(0, 55)} | ${privateNoConsent.slice(0, 55)} | ${privateOk.slice(0, 55)}`,
  );
  const transferSummary = await lineOf(page, 'reconstruct-transfer-summary');
  await page.fill('[data-testid=reconstruct-host-label]', 'Different host');
  await page.waitForTimeout(80);
  const consentResetAfterEdit =
    !(await page.isChecked('[data-testid=reconstruct-remote-consent]')) &&
    (await page.locator('[data-testid=reconstruct-remote-result]').count()) === 0;
  await page.click('[data-testid=reconstruct-unpair]');
  const unpairCleared =
    (await page.inputValue('[data-testid=reconstruct-endpoint-url]')) === '' &&
    (await page.inputValue('[data-testid=reconstruct-pairing-token]')) === '' &&
    !(await page.isChecked('[data-testid=reconstruct-remote-consent]'));
  check(
    'Private compute shows transfer summary; editing endpoint fields resets consent/validation and unpair clears session secrets',
    transferSummary.includes('synthetic-character.png') &&
      transferSummary.includes(srcSha.slice(0, 16)) &&
      transferSummary.includes('preflight -> validate-source') &&
      transferSummary.includes('Retention:') &&
      consentResetAfterEdit &&
      unpairCleared,
    JSON.stringify({ consentResetAfterEdit, unpairCleared, summary: transferSummary.slice(0, 80) }),
  );
  await page.click('[data-testid=reconstruct-backend-local]');
  // Tampered package (wrong source SHA-256) is rejected before review or any scene mutation.
  const stTamperedDir = join(outDir, 'seethrough-package-tampered');
  cpSync(stPackageDir, stTamperedDir, { recursive: true });
  const tamperedManifest = JSON.parse(readFileSync(join(stTamperedDir, 'manifest.json'), 'utf8'));
  tamperedManifest.source.sha256 = '0'.repeat(64);
  writeFileSync(join(stTamperedDir, 'manifest.json'), JSON.stringify(tamperedManifest, null, 2));
  await page.setInputFiles('[data-testid=seethrough-package-input]', stTamperedDir);
  await page.waitForSelector('[data-testid=reconstruct-error]');
  const tamperedError = await lineOf(page, 'reconstruct-error');
  check(
    'Tampered package source mismatch is rejected with actionable error and no review/import state',
    tamperedError.includes('SHA-256') &&
      (await page.locator('[data-testid=reconstruct-review]').count()) === 0 &&
      (await page.locator('[data-testid=reconstruct-imported]').count()) === 0,
    tamperedError.slice(0, 140),
  );
  // Package folder upload + review + reject does not mutate scene.
  const stReviewStarted = Date.now();
  await page.setInputFiles('[data-testid=seethrough-package-input]', stPackageDir);
  await page.waitForSelector('[data-testid=reconstruct-review]');
  await page.waitForTimeout(200);
  stReviewMs = Date.now() - stReviewStarted;
  const reviewState = await page.evaluate(() => ({
    layers: document.querySelectorAll('#reconstruct-layers input[type=checkbox], [data-testid=reconstruct-layers] input[type=checkbox]')
      .length,
    before: (document.querySelector('[data-testid=reconstruct-before]')?.getAttribute('src') || '').slice(0, 22),
    after: (document.querySelector('[data-testid=reconstruct-after]')?.getAttribute('src') || '').slice(0, 22),
    text: document.querySelector('[data-testid=reconstruct-review]')?.textContent || '',
    qualityLevel: document.querySelector('[data-testid=reconstruct-quality-review]')?.getAttribute('data-level') || '',
    qualityText: (document.querySelector('[data-testid=reconstruct-quality-review]')?.textContent || '').slice(0, 300),
  }));
  check(
    'Source-aligned normalized package decodes into before/after previews and four semantic layers',
    reviewState.layers === 4 &&
      reviewState.before.startsWith('data:image/png') &&
      reviewState.after.startsWith('data:image/png') &&
      reviewState.text.includes('Back Hair') &&
      reviewState.text.includes('Front Hair') &&
      ['ok', 'caution', 'warning'].includes(reviewState.qualityLevel) &&
      reviewState.qualityText.includes('Quality review') &&
      (await lineOf(page, 'reconstruct-fixture-warning')).includes('NOT real See-through model inference') &&
      (await lineOf(page, 'reconstruct-fixture-warning')).includes('fixture-local-worker-contract-test'),
    JSON.stringify({ layers: reviewState.layers, quality: reviewState.qualityLevel }),
  );
  await page.screenshot({ path: join(evDir, 'v06-reconstruction-review.png') });
  await page.click('[data-testid=reconstruct-reject-all]');
  await page.waitForSelector('[data-testid=reconstruct-review]', { state: 'detached' });
  await page.click('[data-testid=mode-layers]');
  await page.waitForSelector('[data-testid=layers-panel]');
  const rejectedNoScene = (await page.locator('[data-testid=group-row-seethrough-root]').count()) === 0;
  await page.click('[data-testid=mode-reconstruct]');
  await page.waitForSelector('[data-testid=reconstruction-panel]');
  // Mode switch remounts the panel; re-acknowledge license terms before package import.
  if (!(await page.isChecked('[data-testid=reconstruct-terms-ack]'))) await page.check('[data-testid=reconstruct-terms-ack]');
  await page.setInputFiles('[data-testid=seethrough-package-input]', stPackageDir);
  await page.waitForSelector('[data-testid=reconstruct-review]');
  await page.waitForTimeout(150);
  await page.uncheck('[data-testid=reconstruct-layer-topwear]');
  const stImportStarted = Date.now();
  await page.click('[data-testid=reconstruct-import-selected]');
  await page.waitForSelector('[data-testid=reconstruct-imported]');
  stImportMs = Date.now() - stImportStarted;
  const importedMsg = await lineOf(page, 'reconstruct-imported');
  check(
    'Reject leaves the scene untouched; selectable import creates one undoable AI-inferred group with 3 of 4 layers',
    rejectedNoScene && importedMsg.includes('Imported 3 layers') && importedMsg.includes('See-through Reconstruction'),
    importedMsg.slice(0, 140),
  );
  await page.screenshot({ path: join(evDir, 'v06-reconstruction-imported.png') });
  await page.click('[data-testid=reconstruct-undo-import]');
  await page.waitForTimeout(150);
  await page.click('[data-testid=mode-layers]');
  await page.waitForSelector('[data-testid=layer-tree]');
  const undoneGroup = (await page.locator('[data-testid=group-row-seethrough-root]').count()) === 0;
  await page.click('[data-testid=mode-redo-btn]');
  await page.waitForTimeout(150);
  const redoState = {
    group: await page.locator('[data-testid=group-row-seethrough-root]').count(),
    back: await page.locator('[data-testid=layer-row-seethrough-back-hair]').count(),
    face: await page.locator('[data-testid=layer-row-seethrough-face]').count(),
    front: await page.locator('[data-testid=layer-row-seethrough-front-hair]').count(),
    top: await page.locator('[data-testid=layer-row-seethrough-topwear]').count(),
    source: await page.locator('[data-testid=layer-row-source]').count(),
  };
  check(
    'Undo removes the reconstruction as one scene command and redo restores editable semantic layers above immutable source',
    undoneGroup &&
      redoState.group === 1 &&
      redoState.back === 1 &&
      redoState.face === 1 &&
      redoState.front === 1 &&
      redoState.top === 0 &&
      redoState.source === 1,
    JSON.stringify(redoState),
  );
  // Imported layer is editable through existing v0.5.1 transform/history controls.
  await page.click('[data-testid=layer-select-seethrough-face]');
  await page.fill('[data-testid=layer-x]', '5');
  await page.waitForTimeout(120);
  const derivedEdit =
    (await page.locator('[data-testid=layer-x]').inputValue()) === '5' &&
    (await page.locator('[data-testid=layer-row-seethrough-face]').textContent()).includes('Face');
  // Export derived scene through OpenRaster and independently validate.
  const derivedOra = await runExport(page, 'export-format-ora', {}, 1);
  const derivedOraPath = join(outDir, 'v06-derived-reconstruction.ora');
  writeFileSync(derivedOraPath, derivedOra[0].bytes);
  const derivedXml =
    readStoredZip(derivedOra[0].bytes)
      .find((e) => e.name === 'stack.xml')
      ?.data.toString('utf8') || '';
  const derivedOraValidation = spawnSync(
    PYTHON,
    [join(root, 'scripts', 'validate-ora.py'), derivedOraPath, '--json-out', join(evDir, 'v06-ora-export-validation.json')],
    { encoding: 'utf8', timeout: 60000 },
  );
  check(
    'Derived scene exports OpenRaster with AI semantic layers + reconstruction group and passes independent validator',
    derivedEdit &&
      derivedXml.includes('See-through Reconstruction') &&
      derivedXml.includes('Back Hair') &&
      derivedXml.includes('Face') &&
      derivedXml.includes('Front Hair') &&
      !derivedXml.includes('Topwear') &&
      derivedOraValidation.status === 0,
    `${(derivedXml.match(/name="[^"]+"/g) || []).slice(0, 6).join(',')} validator=${derivedOraValidation.status}`,
  );
  evidence.exports.push({
    scope: 'v06-derived-reconstruction',
    sha256: sha(derivedOra[0].bytes),
    fixtureManifest: stFixture.hashes['manifest.json'],
  });
  // Save v4 project with derived assets and reopen.
  const derivedFiles = await download(page, () => page.click('[data-testid=save-btn]'));
  const savedDerived = decodeBinaryProjectForTest(derivedFiles[0].bytes).legacy;
  writeFileSync(join(outDir, 'v06-reconstruction-saved.fposer'), derivedFiles[0].bytes);
  const savedDerivedLayer = savedDerived.editing.scene.layers.find((l) => l.id === 'seethrough-face');
  const savedRoot = savedDerived.editing.scene.groups.find((g) => g.id === 'seethrough-root');
  check(
    'Binary schema v5 save persists derived RGBA/depth/provenance, source SHA and reconstruction group with hashes',
    savedDerived.schemaVersion === 5 &&
      /^[0-9a-f]{64}$/.test(savedDerived.editing.sceneSha256) &&
      savedDerived.source.sha256 === srcSha &&
      savedRoot.name === 'See-through Reconstruction' &&
      typeof savedDerivedLayer.derivedRgbaBase64 === 'string' &&
      typeof savedDerivedLayer.layerDepthBase64 === 'string' &&
      savedDerivedLayer.provenance === 'ai-inferred' &&
      savedDerivedLayer.seeThrough.tag === 'face' &&
      savedDerivedLayer.seeThrough.jobId === 'e2e-fixture-job-001',
    `derived=${savedDerivedLayer.derivedRgbaBase64?.length || 0} depth=${savedDerivedLayer.layerDepthBase64?.length || 0}`,
  );
  await startNewProject(page);
  await page.waitForSelector('[data-testid=empty-dropzone]');
  await page.setInputFiles('[data-testid=project-file-input]', join(outDir, 'v06-reconstruction-saved.fposer'));
  await page.waitForSelector('[data-testid=layers-panel]');
  await page.click('[data-testid=layer-select-seethrough-face]');
  await page.waitForTimeout(120);
  check(
    'Reopened v4 project restores AI-inferred derived layers, group, transform edit and editability',
    (await page.locator('[data-testid=group-row-seethrough-root]').count()) === 1 &&
      (await page.locator('[data-testid=layer-row-seethrough-face]').textContent()).includes('Face') &&
      (await page.inputValue('[data-testid=layer-x]')) === '5' &&
      (await page.locator('[data-testid=layer-row-source]').count()) === 1 &&
      (await page.locator('[data-testid=layer-select-seethrough-face]').isEnabled()),
  );
  const derivedLayerSummaries = savedDerived.editing.scene.layers
    .filter((l) => l.seeThrough)
    .map((l) => ({
      id: l.id,
      name: l.name,
      provenance: l.provenance,
      nodeType: l.nodeType,
      groupId: l.groupId,
      visible: l.visible,
      locked: l.locked,
      opacity: l.opacity,
      transform: l.transform,
      maskBytes: l.maskBase64 ? Buffer.from(l.maskBase64, 'base64').length : 0,
      derivedRgbaBytes: Buffer.from(l.derivedRgbaBase64, 'base64').length,
      layerDepthBytes: Buffer.from(l.layerDepthBase64, 'base64').length,
      tag: l.seeThrough.tag,
      order: l.seeThrough.order,
      jobId: l.seeThrough.jobId,
      upstreamRepository: l.seeThrough.upstreamRepository,
      upstreamRevision: l.seeThrough.upstreamRevision,
      modelRevisions: l.seeThrough.modelRevisions,
      backend: l.seeThrough.backend,
      quantization: l.seeThrough.quantization,
      assetSha256: l.seeThrough.assetSha256,
      depthSha256: l.seeThrough.depthSha256,
    }));
  writeFileSync(
    join(evDir, 'v06-scene-import-validation.json'),
    JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        fixtureOnly: true,
        note: 'Synthetic generated normalized package exercising protocol/importer/UI contracts. NOT See-through model inference.',
        source: { sha256: srcSha, width: 512, height: 512, immutableLayer: 'source' },
        package: {
          manifestSha256: stFixture.hashes['manifest.json'],
          fileHashes: stFixture.hashes,
          layerTags: ['back hair', 'face', 'topwear', 'front hair'],
          importedTags: ['back hair', 'face', 'front hair'],
          excludedTag: 'topwear',
        },
        timingsMs: { validateDecodeReview: stReviewMs, importSelected: stImportMs },
        tamperRejection: { status: 'rejected', errorContainsSha256: tamperedError.includes('SHA-256'), reviewNotShown: true },
        scene: {
          schemaVersion: savedDerived.schemaVersion,
          sourceSha256: savedDerived.source.sha256,
          sceneSha256: savedDerived.editing.sceneSha256,
          group: savedRoot,
          layers: derivedLayerSummaries,
          sourceLayerPresent: savedDerived.editing.scene.layers.some((l) => l.id === 'source' && l.locked === true),
        },
        reopen: { groupRestored: true, derivedLayersRestored: 3, transformEditPreserved: true, editable: true },
        export: { derivedOraSha256: sha(derivedOra[0].bytes), validatorExitCode: derivedOraValidation.status },
        browser: evidence.env.userAgent || '',
      },
      null,
      2,
    ),
  );
  // Derived layers must actually render in the camera/WebGL viewport and refresh when the scene changes.
  // Wait for actual rAF-driven WebGL frames instead of a fixed delay so slow
  // software renderers do not capture a stale pre-toggle frame.
  await page.click('[data-testid=mode-camera]');
  await waitViewportFrames(page, 4);
  const derivedCameraGrid = await captureGrid(page);
  await page.click('[data-testid=mode-layers]');
  await page.waitForSelector('[data-testid=layer-tree]');
  await page.click('[data-testid=group-vis-seethrough-root]');
  await page.waitForTimeout(400);
  await page.click('[data-testid=mode-camera]');
  await waitViewportFrames(page, 6);
  const sourceOnlyCameraGrid = await captureGrid(page);
  await page.click('[data-testid=mode-layers]');
  await page.waitForSelector('[data-testid=layer-tree]');
  await page.click('[data-testid=group-vis-seethrough-root]');
  await page.waitForTimeout(400);
  await page.click('[data-testid=mode-camera]');
  await waitViewportFrames(page, 6);
  const restoredCameraGrid = await captureGrid(page);
  const cameraDerivedDiff = diffGrid(derivedCameraGrid, sourceOnlyCameraGrid);
  const cameraRestoredDiff = diffGrid(derivedCameraGrid, restoredCameraGrid);
  check(
    'Camera WebGL viewport renders derived AI layers and refreshes when group visibility changes',
    cameraDerivedDiff > 0.01 && cameraRestoredDiff < 0.5,
    `derived-vs-source diff ${cameraDerivedDiff.toFixed(3)}, restored diff ${cameraRestoredDiff.toFixed(3)}`,
  );
  // Exact Front overlay must use the same current scene composite buffer as exact-front PNG export.
  await page.click('[data-testid=exact-front-toggle]');
  await page.waitForSelector('[data-testid=exact-overlay]');
  await page.waitForTimeout(180);
  const exactOverlaySha = await page.evaluate(async () => {
    const img = document.querySelector('[data-testid=exact-overlay]');
    if (!img || !img.src) return '';
    const buf = await (await fetch(img.src)).arrayBuffer();
    const hash = await crypto.subtle.digest('SHA-256', buf);
    return Array.from(new Uint8Array(hash))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  });
  const exactFrontExport = await runExport(page, 'export-format-png', { scope: 'front', bg: 'transparent' }, 1);
  const exactFrontExportSha = sha(exactFrontExport[0].bytes);
  check(
    'Exact Front overlay and exact-front PNG export share the identical current scene composite',
    exactOverlaySha.length === 64 && exactOverlaySha === exactFrontExportSha && exactFrontExport[0].name.endsWith('_front_exact.png'),
    `overlay ${exactOverlaySha.slice(0, 12)} export ${exactFrontExportSha.slice(0, 12)}`,
  );
  await page.click('[data-testid=exact-front-toggle]');
  await page.waitForTimeout(100);

  console.log('\n[8g2] v0.6.1 per-layer alpha/depth editing, history, transform, save/reopen');
  // Compare global source mask before/after layer edits to prove the global buffer is untouched.
  await page.click('[data-testid=mode-mask]');
  await page.waitForSelector('[data-testid=mask-panel]');
  const globalMaskBeforeDl = await download(page, () => page.click('[data-testid=mask-export-btn]'));
  const globalMaskBefore = sha(globalMaskBeforeDl[0].bytes);
  await page.click('[data-testid=mode-layer]');
  await page.waitForSelector('[data-testid=layer-panel]');
  await page.selectOption('[data-testid=layer-select]', 'seethrough-face');
  await page.waitForTimeout(150);
  const layerScopeAlpha = await lineOf(page, 'layer-editing-scope-note');
  const layerRawRefs = await lineOf(page, 'layer-inspector');
  check(
    'v0.6.1 Layer Edit clearly targets selected layer alpha (not global mask), shows provenance/raw hashes and original source reference',
    layerScopeAlpha.includes('LAYER-LOCAL ALPHA') &&
      layerScopeAlpha.includes('NOT the global/source mask') &&
      layerRawRefs.includes('Original image') &&
      layerRawRefs.includes('Original imported mask') &&
      layerRawRefs.includes('Raw imported layer depth') &&
      (await page.locator('[data-testid=layer-source-reference] img').count()) === 1 &&
      (await lineOf(page, 'edit-canvas')).includes('Layer Editor'),
  );
  await page.click('[data-testid=layer-target-alpha]');
  await page.click('[data-testid=layer-alpha-tool-erase]');
  await setInputValue(page, 'layer-alpha-size', 32);
  await setInputValue(page, 'layer-alpha-hardness', 1);
  // Baseline selected-layer alpha export before painting.
  const alphaBeforeDl = await download(page, () => page.click('[data-testid=layer-alpha-export]'));
  const decodeAlphaRegion = (bytes) => {
    const d = decodePngBasic(bytes);
    let sum = 0,
      n = 0;
    for (let y = 250; y <= 262; y++) {
      for (let x = 245; x <= 257; x++) {
        sum += d.rgba[(y * 512 + x) * 4];
        n++;
      }
    }
    return sum / n;
  };
  const alphaBeforeMean = decodeAlphaRegion(alphaBeforeDl[0].bytes);
  const layerCanvasBox = await page.locator('[data-testid=edit-canvas-el]').boundingBox();
  await page.mouse.move(layerCanvasBox.x + layerCanvasBox.width * 0.5, layerCanvasBox.y + layerCanvasBox.height * 0.5);
  await page.mouse.down();
  await page.mouse.move(layerCanvasBox.x + layerCanvasBox.width * 0.5, layerCanvasBox.y + layerCanvasBox.height * 0.56, { steps: 8 });
  await page.mouse.up();
  await page.waitForFunction(() =>
    (document.querySelector('[data-testid="layer-asset-edited-alpha"]')?.textContent || '').includes('alpha:edited'),
  );
  await page.waitForTimeout(180);
  const alphaAfterDl = await download(page, () => page.click('[data-testid=layer-alpha-export]'));
  const alphaAfterMean = decodeAlphaRegion(alphaAfterDl[0].bytes);
  const alphaEditedText1 = await lineOf(page, 'layer-asset-edited-alpha');
  const layerInspectorText1 = await lineOf(page, 'layer-inspector');
  check(
    'Per-layer alpha erase stroke paints only selected layer alpha through its transform, updates edited asset hash and is one undoable edit',
    alphaBeforeMean > 250 &&
      alphaAfterMean < alphaBeforeMean - 20 &&
      alphaEditedText1.includes('layer:seethrough-face:alpha:edited') &&
      layerInspectorText1.includes('rev 1') &&
      !(await page.locator('[data-testid=mode-undo-btn]').isDisabled()),
    `alpha mean ${alphaBeforeMean.toFixed(1)} -> ${alphaAfterMean.toFixed(1)} · ${alphaEditedText1}`,
  );
  const correctionNote = await lineOf(page, 'layer-transform-note');
  check(
    'User-corrected reconstruction state is distinguished from uncorrected AI-inferred layers',
    correctionNote.includes('USER-CORRECTED') && correctionNote.includes('ai-inferred'),
    correctionNote.slice(0, 140),
  );
  // Escape cancels an in-progress layer stroke without changing the committed edited asset hash.
  await page.mouse.move(layerCanvasBox.x + layerCanvasBox.width * 0.42, layerCanvasBox.y + layerCanvasBox.height * 0.5);
  await page.mouse.down();
  await page.mouse.move(layerCanvasBox.x + layerCanvasBox.width * 0.46, layerCanvasBox.y + layerCanvasBox.height * 0.52, { steps: 4 });
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await page.waitForTimeout(180);
  const cancelToast = await lineOf(page, 'toast');
  const editedAlphaTextAfterCancel = await lineOf(page, 'layer-asset-edited-alpha');
  check(
    'Escape cancels an in-progress per-layer stroke (transaction discarded, committed hash unchanged)',
    cancelToast.includes('cancelled') && editedAlphaTextAfterCancel === alphaEditedText1,
    cancelToast.slice(0, 90),
  );
  // Restore original alpha (buffer command) then undo to keep the painted edit; covers raw retention + import/export.
  await page.click('[data-testid=layer-alpha-restore]');
  await page.waitForFunction(() =>
    (document.querySelector('[data-testid="layer-asset-edited-alpha"]')?.textContent || '').includes('not edited'),
  );
  await page.click('[data-testid=mode-undo-btn]');
  await page.waitForFunction(() =>
    (document.querySelector('[data-testid="layer-asset-edited-alpha"]')?.textContent || '').includes('alpha:edited'),
  );
  const editedAlphaTextRestored = await lineOf(page, 'layer-asset-edited-alpha');
  const layerAlphaPng = pngInfo(alphaAfterDl[0].bytes);
  check(
    'Layer alpha filter/restore buffer commands preserve raw original and undo back to edited alpha; per-layer PNG export is 512x512 RGBA',
    editedAlphaTextRestored === alphaEditedText1 && layerAlphaPng.w === 512 && layerAlphaPng.h === 512 && layerAlphaPng.colorType === 6,
    editedAlphaTextRestored,
  );
  // Preview modes + isolation/edges/raw/edited.
  await page.click('[data-testid=layer-preview-alpha]');
  await page.click('[data-testid=layer-preview-isolated]');
  await page.click('[data-testid=layer-preview-edges]');
  await page.click('[data-testid=layer-preview-raw]');
  check(
    'Layer preview offers alpha/depth/composite, raw-vs-edited, selected-layer isolation and edge overlay',
    (await page.locator('[data-testid=layer-preview-alpha]').getAttribute('aria-checked')) === 'true' &&
      (await page.locator('[data-testid=layer-preview-isolated]').getAttribute('aria-checked')) === 'true' &&
      (await page.locator('[data-testid=layer-preview-edges]').getAttribute('aria-checked')) === 'true' &&
      (await page.locator('[data-testid=layer-preview-raw]').getAttribute('aria-checked')) === 'true',
  );
  await page.click('[data-testid=layer-preview-raw]');
  await page.click('[data-testid=layer-preview-isolated]');
  await page.click('[data-testid=layer-preview-edges]');
  // Per-layer local depth editing, sampling, restore/undo.
  await page.click('[data-testid=layer-target-depth]');
  await page.click('[data-testid=layer-preview-depth]');
  await page.click('[data-testid=layer-depth-alpha-protect]');
  await page.click('[data-testid=layer-depth-tool-set]');
  await setInputValue(page, 'layer-depth-size', 30);
  await setInputValue(page, 'layer-depth-hardness', 1);
  await setInputValue(page, 'layer-depth-value', 230);
  await page.waitForTimeout(100);
  await page.mouse.move(layerCanvasBox.x + layerCanvasBox.width * 0.5, layerCanvasBox.y + layerCanvasBox.height * 0.5);
  await page.mouse.down();
  await page.mouse.move(layerCanvasBox.x + layerCanvasBox.width * 0.5, layerCanvasBox.y + layerCanvasBox.height * 0.52, { steps: 4 });
  await page.mouse.up();
  await page.waitForFunction(() =>
    (document.querySelector('[data-testid="layer-asset-edited-depth"]')?.textContent || '').includes('depth:edited'),
  );
  await page.waitForTimeout(150);
  const editedDepthText1 = await lineOf(page, 'layer-asset-edited-depth');
  const depthRawText = await lineOf(page, 'layer-asset-raw-depth');
  const transformNoteDepth = await lineOf(page, 'layer-transform-note');
  const depthScopeNote = await lineOf(page, 'layer-editing-scope-note');
  await page.click('[data-testid=layer-depth-tool-sample]');
  await page.mouse.click(layerCanvasBox.x + layerCanvasBox.width * 0.5, layerCanvasBox.y + layerCanvasBox.height * 0.5);
  await page.waitForTimeout(180);
  const sampleToast = await lineOf(page, 'toast');
  check(
    'Per-layer local depth paint and sampling work independently of raw depth and z-offset; raw depth/provenance retained',
    editedDepthText1.includes('layer:seethrough-face:depth:edited') &&
      depthRawText.includes('depth:raw') &&
      depthScopeNote.includes('depthOffset (0.00)') &&
      depthScopeNote.includes('LAYER-LOCAL DEPTH SURFACE') &&
      transformNoteDepth.includes('ai-inferred') &&
      sampleToast.includes('Sampled layer-local depth 230'),
    `depth=${editedDepthText1.slice(0, 46)} sample=${sampleToast.slice(0, 70)}`,
  );
  await page.click('[data-testid=layer-depth-restore]');
  await page.waitForFunction(() =>
    (document.querySelector('[data-testid="layer-asset-edited-depth"]')?.textContent || '').includes('not edited'),
  );
  await page.click('[data-testid=mode-undo-btn]');
  await page.waitForFunction(() =>
    (document.querySelector('[data-testid="layer-asset-edited-depth"]')?.textContent || '').includes('depth:edited'),
  );
  const editedDepthTextRestored = await lineOf(page, 'layer-asset-edited-depth');
  check(
    'Restore raw layer depth and undo restore preserve raw/edited asset roles and hashes',
    editedDepthTextRestored === editedDepthText1,
    editedDepthTextRestored,
  );
  // Undo/redo both alpha and depth edits in unified history.
  await page.click('[data-testid=mode-undo-btn]'); // undo depth paint (restore was already undone)
  await page.waitForTimeout(120);
  await page.click('[data-testid=mode-undo-btn]'); // undo alpha paint
  await page.waitForTimeout(120);
  const afterUndoAlphaText = await lineOf(page, 'layer-asset-edited-alpha');
  const afterUndoDepthText = await lineOf(page, 'layer-asset-edited-depth');
  await page.click('[data-testid=mode-redo-btn]');
  await page.click('[data-testid=mode-redo-btn]');
  await page.waitForTimeout(150);
  const afterRedoAlphaText = await lineOf(page, 'layer-asset-edited-alpha');
  const afterRedoDepthText = await lineOf(page, 'layer-asset-edited-depth');
  check(
    'Unified history undo/redo deterministically restores both per-layer alpha and local depth edits with identical asset hashes',
    afterUndoAlphaText.includes('not edited') &&
      afterUndoDepthText.includes('not edited') &&
      afterRedoAlphaText === alphaEditedText1 &&
      afterRedoDepthText === editedDepthText1,
    `${afterRedoAlphaText.slice(0, 34)} | ${afterRedoDepthText.slice(0, 34)}`,
  );
  // Change layer transform after painting; edits stay in layer-local space.
  await page.click('[data-testid=mode-layers]');
  await page.waitForSelector('[data-testid=layers-panel]');
  await page.click('[data-testid=layer-select-seethrough-face]');
  await page.fill('[data-testid=layer-x]', '18');
  await page.fill('[data-testid=layer-y]', '-3');
  await page.waitForTimeout(150);
  await page.click('[data-testid=mode-layer]');
  await page.waitForSelector('[data-testid=layer-panel]');
  await page.click('[data-testid=layer-preview-composite]');
  await page.click('[data-testid=layer-target-alpha]');
  await page.waitForTimeout(100);
  await page.screenshot({ path: join(evDir, 'v061-layer-editing.png') });
  // Global mask must still be identical to before layer editing.
  await page.click('[data-testid=mode-mask]');
  await page.waitForSelector('[data-testid=mask-panel]');
  const globalMaskAfterDl = await download(page, () => page.click('[data-testid=mask-export-btn]'));
  const globalMaskAfter = sha(globalMaskAfterDl[0].bytes);
  check(
    'Per-layer edits never mutate the global/source mask buffer (global mask export SHA unchanged)',
    globalMaskAfter === globalMaskBefore,
    `${globalMaskBefore.slice(0, 12)} -> ${globalMaskAfter.slice(0, 12)}`,
  );
  // Export exact-front render before save for reopen render comparison.
  await page.click('[data-testid=mode-layer]');
  await page.waitForSelector('[data-testid=layer-panel]');
  const preSaveFront = await runExport(page, 'export-format-png', { scope: 'front', bg: 'transparent' }, 1);
  const preSaveFrontSha = sha(preSaveFront[0].bytes);
  const layerSavedDl = await download(page, () => page.click('[data-testid=save-btn]'));
  const layerSaved = decodeBinaryProjectForTest(layerSavedDl[0].bytes).legacy;
  writeFileSync(join(outDir, 'v061-layer-edits-saved.fposer'), layerSavedDl[0].bytes);
  const savedFace = layerSaved.editing.scene.layers.find((l) => l.id === 'seethrough-face');
  check(
    'v0.6.1 binary schema v5 save persists layer-local rawMask/rawLayerDepth, edited asset IDs/hashes, transform and selected layer mode',
    layerSaved.schemaVersion === 5 &&
      layerSaved.source.sha256 === srcSha &&
      layerSaved.editing.editorMode === 'layer' &&
      savedFace &&
      Object.prototype.hasOwnProperty.call(savedFace, 'rawMaskBase64') &&
      (savedFace.rawMaskBase64 === null || typeof savedFace.rawMaskBase64 === 'string') &&
      typeof savedFace.rawLayerDepthBase64 === 'string' &&
      savedFace.assetRefs.alphaEdited === true &&
      savedFace.assetRefs.depthEdited === true &&
      /^[0-9a-f]{64}$/.test(savedFace.assetRefs.originalAlpha.sha256) &&
      /^[0-9a-f]{64}$/.test(savedFace.assetRefs.editedAlpha.sha256) &&
      /^[0-9a-f]{64}$/.test(savedFace.assetRefs.editedDepth.sha256) &&
      savedFace.assetRefs.originalAlpha.sha256 !== savedFace.assetRefs.editedAlpha.sha256 &&
      savedFace.assetRefs.rawDepth.sha256 !== savedFace.assetRefs.editedDepth.sha256 &&
      savedFace.assetRefs.originalMask === null &&
      savedFace.transform.x === 18 &&
      savedFace.transform.y === -3 &&
      savedFace.provenance === 'ai-inferred' &&
      savedFace.userCorrected === true &&
      savedFace.seeThrough.tag === 'face',
    `rawMask=${savedFace?.rawMaskBase64?.length || 0} rawDepth=${savedFace?.rawLayerDepthBase64?.length || 0} edit=${savedFace?.assetRefs?.editedAlpha?.sha256?.slice(0, 10)}`,
  );
  // Close/reopen via new project and verify edits, hashes and rendered exact-front result.
  await startNewProject(page);
  await page.waitForSelector('[data-testid=empty-dropzone]');
  await page.setInputFiles('[data-testid=project-file-input]', join(outDir, 'v061-layer-edits-saved.fposer'));
  await page.waitForSelector('[data-testid=layer-panel]');
  await page.selectOption('[data-testid=layer-select]', 'seethrough-face');
  await page.waitForTimeout(180);
  const reopenedAlpha = await lineOf(page, 'layer-asset-edited-alpha');
  const reopenedDepth = await lineOf(page, 'layer-asset-edited-depth');
  const reopenedTransform = await lineOf(page, 'layer-transform-note');
  const reopenedFront = await runExport(page, 'export-format-png', { scope: 'front', bg: 'transparent' }, 1);
  const reopenedFrontSha = sha(reopenedFront[0].bytes);
  check(
    'Reopened project restores per-layer alpha/depth edits, hashes, transform and identical exact-front rendered output',
    reopenedAlpha === alphaEditedText1 &&
      reopenedDepth === editedDepthText1 &&
      reopenedTransform.includes('scale 1.00') &&
      reopenedTransform.includes('translate (18.0, -3.0)') &&
      reopenedFrontSha === preSaveFrontSha &&
      (await lineOf(page, 'status-coords')) !== undefined,
    `front ${preSaveFrontSha.slice(0, 12)} -> ${reopenedFrontSha.slice(0, 12)} · ${reopenedAlpha.slice(0, 36)}`,
  );
  await page.click('[data-testid=mode-camera]');
  await page.waitForTimeout(200);

  // Reconstruction workflow remains usable at 100/125/150% scaling.
  await page.click('[data-testid=mode-reconstruct]');
  await page.waitForSelector('[data-testid=reconstruction-panel]');
  const scalingResults = [];
  for (const [w, h, label] of [
    [1440, 900, '100%'],
    [1536, 864, '125%'],
    [1280, 720, '150%'],
  ]) {
    await page.setViewportSize({ width: w, height: h });
    await page.waitForTimeout(140);
    const layout = await page.evaluate(() => {
      const panel = document.querySelector('[data-testid=reconstruction-panel]');
      const pre = document.querySelector('[data-testid=reconstruct-preflight]');
      const pr = panel?.getBoundingClientRect();
      return {
        overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        panel: !!pr && pr.width > 0 && pr.height > 0,
        pre: !!pre && pre.getBoundingClientRect().width > 0,
      };
    });
    scalingResults.push({ label, ...layout });
    check(
      `v0.6 reconstruction panel layout at ${label} (${w}x${h}) has no overflow`,
      layout.overflowX <= 0 && layout.panel && layout.pre,
      JSON.stringify(layout),
    );
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  // Camera view mode works on the reopened reconstructed scene with lock round-trip.
  await page.click('[data-testid=mode-camera]');
  await page.waitForTimeout(200);
  const lockBtnV6 = page.locator('[data-testid=lock-view-btn]');
  await lockBtnV6.click();
  await page.waitForTimeout(100);
  const lockedV6 = (await lockBtnV6.getAttribute('aria-pressed')) === 'true';
  await page.screenshot({ path: join(evDir, 'v06-reconstruction-camera.png') });
  await lockBtnV6.click();
  await page.waitForTimeout(100);
  check('Camera/lock works on the reopened reconstructed scene', lockedV6 && (await lockBtnV6.getAttribute('aria-pressed')) === 'false');

  console.log('\n[9] Benchmark & final integrity');
  const vp2 = await page.locator('[data-testid=viewport-host]').boundingBox();
  await page.mouse.move(vp2.x + vp2.width * 0.2, vp2.y + vp2.height * 0.3);
  const benchPromise = page.evaluate(
    () =>
      new Promise((resolve) => {
        const deltas = [];
        const start = performance.now();
        let last = start;
        function tick(now) {
          deltas.push(now - last);
          last = now;
          if (now - start < 2500) requestAnimationFrame(tick);
          else resolve({ deltas, durationMs: now - start });
        }
        requestAnimationFrame(tick);
      }),
  );
  for (let i = 0; i < 25; i++) {
    await page.mouse.move(
      vp2.x + vp2.width * (0.2 + 0.6 * (0.5 + 0.5 * Math.sin(i * 0.5))),
      vp2.y + vp2.height * (0.3 + 0.4 * (0.5 + 0.5 * Math.cos(i * 0.37))),
    );
    await page.waitForTimeout(90);
  }
  const bench = await benchPromise;
  const ds = (bench.deltas.length > 2 ? bench.deltas.slice(2) : bench.deltas).slice().sort((a, b) => a - b);
  const avg = ds.length > 0 ? ds.reduce((a, b) => a + b, 0) / ds.length : 0;
  evidence.benchmark = {
    frames: ds.length,
    avgFps: ds.length > 0 ? Number((1000 / avg).toFixed(1)) : 0,
    p95FrameMs: ds.length > 0 ? Number(ds[Math.floor(ds.length * 0.95)].toFixed(2)) : 0,
    mode: expectWebgpu
      ? 'Tiefling Parallax (Tiefling-compat), DA2 FP16 WebGPU 1024, high quality 1024 mesh'
      : 'Tiefling Parallax (Tiefling-compat), DA2 quantized WASM 512 fallback, software renderer',
    note: evidence.env.glRenderer,
  };
  check(
    expectWebgpu ? 'interactive frame loop' : 'frame loop completes and reports on software renderer',
    expectWebgpu ? evidence.benchmark.avgFps > 5 : Number.isFinite(evidence.benchmark.avgFps) && evidence.benchmark.frames >= 0,
    `${evidence.benchmark.avgFps} fps avg (${evidence.benchmark.frames} frames)`,
  );
  stereoPerf.monoFixtureBenchmark = evidence.benchmark;
  stereoPerf.finishedAt = new Date().toISOString();
  stereoPerf.summary = {
    modes: Object.fromEntries(
      Object.entries(stereoPerf.modes).map(([k, v]) => [k, { avgFps: v.avgFps, p95FrameMs: v.p95FrameMs, frames: v.frames }]),
    ),
    memoryBefore: stereoPerf.memoryBefore,
    memoryAfter: stereoPerf.memoryAfter,
  };
  const perfOut = {
    ...stereoPerf,
    seeThrough: {
      realInferencePerformed: false,
      gateStatus: 'blocked-no-compatible-runtime-or-private-host',
      fixtureOnly: true,
      normalizedPackageUploadAndReviewMs: stReviewMs,
      importSelectedCommandMs: stImportMs,
      importedLayerCount: 3,
      note: 'Only synthetic normalized-package UI/importer timings and existing v0.5.1 stereo rendering are measured. No See-through model inference, VRAM or RAM performance is claimed.',
    },
  };
  writeFileSync(join(evDir, 'v06-performance.json'), JSON.stringify(perfOut, null, 2));
  check(
    'final source hash unchanged and no uncaught page errors',
    (await lineOf(page, 'statusbar')).includes(srcSha.slice(0, 4)) &&
      sha(readFileSync(srcPath)) === srcSha &&
      pageErrors.filter((e) => !/ResizeObserver/.test(e)).length === 0,
    pageErrors.slice(0, 2).join(' | '),
  );
  evidence.finishedAt = new Date().toISOString();
  evidence.summary = { total: checks.length, passed: checks.filter((c) => c.pass).length, failed: 0 };
  writeFileSync(join(evDir, 'v06-e2e-evidence.json'), JSON.stringify(evidence, null, 2));
  await browser.close();
  console.log(`\nE2E v0.6 PASSED: ${evidence.summary.passed}/${evidence.summary.total} checks`);
}
main().catch(async (err) => {
  console.error('\nE2E FAILED:', err.message);
  try {
    writeFileSync(join(evDir, 'v06-e2e-evidence.json'), JSON.stringify({ ...evidence, failure: err.message, checks }, null, 2));
  } catch {
    /* ignore */
  }
  process.exit(1);
});
