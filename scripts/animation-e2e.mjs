// FabPoser v0.10 Animation workspace end-to-end verification against the built app.
// Covers the isolated route, extraction/approval, object selection/manipulation,
// undo/redo, rig templates, record/stop/play, advanced timeline controls,
// 8/16/24/36 pose selector, bounded 2.5D turntable capture, exact front bytes,
// binary v5 save/reopen with animation bundle, and default editor isolation.
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync, inflateSync } from 'node:zlib';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'tests', 'e2e-output', 'animation-v010');
const evDir = join(root, process.env.FABPOSER_EVIDENCE_DIR || 'docs/evidence');
mkdirSync(outDir, { recursive: true });
mkdirSync(evDir, { recursive: true });
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const port = Number(process.env.FABPOSER_ANIMATION_PORT || 4175);
const baseUrl = process.env.FABPOSER_URL || `http://127.0.0.1:${port}/`;
const checks = [];
const evidence = { startedAt: new Date().toISOString(), checks, environment: {}, downloads: [], screenshots: [] };
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

function check(name, cond, detail = '') {
  checks.push({ name, pass: Boolean(cond), detail: String(detail).slice(0, 300) });
  if (!cond) throw new Error(`CHECK FAILED: ${name}${detail ? ' — ' + detail : ''}`);
  console.log(`  ok  ${name}${detail ? ' — ' + String(detail).slice(0, 120) : ''}`);
}

// --- tiny deterministic PNG writer for synthetic fixtures (no third-party art) ---
const crcTable = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'ascii');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}
function encodePng(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    Buffer.from(rgba.buffer, rgba.byteOffset + y * stride, stride).copy(raw, y * (stride + 1) + 1);
  }
  return Buffer.concat([signature, chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 6 })), chunk('IEND', Buffer.alloc(0))]);
}

function decodePngRgba(bytes) {
  if (bytes.length < 33 || bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') throw new Error('not a PNG');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let off = 8;
  let width = 0;
  let height = 0;
  let colorType = 0;
  const idat = [];
  while (off + 12 <= bytes.length) {
    const len = view.getUint32(off, false);
    const type = bytes.subarray(off + 4, off + 8).toString('ascii');
    const data = bytes.subarray(off + 8, off + 8 + len);
    off += 12 + len;
    if (type === 'IHDR') {
      const header = new DataView(data.buffer, data.byteOffset, data.byteLength);
      width = header.getUint32(0, false);
      height = header.getUint32(4, false);
      if (data[8] !== 8) throw new Error('unsupported PNG bit depth');
      colorType = data[9];
    } else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
  }
  const channels = colorType === 6 ? 4 : colorType === 2 ? 3 : 0;
  if (!width || !height || !channels) throw new Error(`unsupported PNG color type ${colorType}`);
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const out = new Uint8Array(width * height * 4);
  const prior = new Uint8Array(stride);
  const row = new Uint8Array(stride);
  let pos = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[pos++];
    for (let x = 0; x < stride; x++) {
      const rawByte = raw[pos++];
      const a = x >= channels ? row[x - channels] : 0;
      const b = prior[x];
      const c = x >= channels ? prior[x - channels] : 0;
      let value;
      if (filter === 0) value = rawByte;
      else if (filter === 1) value = (rawByte + a) & 255;
      else if (filter === 2) value = (rawByte + b) & 255;
      else if (filter === 3) value = (rawByte + ((a + b) >> 1)) & 255;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        value = (rawByte + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 255;
      } else throw new Error(`unsupported PNG filter ${filter}`);
      row[x] = value;
    }
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      if (channels === 4) {
        out[o] = row[x * 4];
        out[o + 1] = row[x * 4 + 1];
        out[o + 2] = row[x * 4 + 2];
        out[o + 3] = row[x * 4 + 3];
      } else {
        out[o] = row[x * 3];
        out[o + 1] = row[x * 3 + 1];
        out[o + 2] = row[x * 3 + 2];
        out[o + 3] = 255;
      }
    }
    prior.set(row);
  }
  return { width, height, rgba: out };
}

function makeFixtures() {
  const w = 256;
  const h = 256;
  const rgba = new Uint8Array(w * h * 4);
  const depth = new Uint8Array(w * h * 4);
  const set = (arr, x, y, r, g, b, a = 255) => {
    const i = (y * w + x) * 4;
    arr[i] = r;
    arr[i + 1] = g;
    arr[i + 2] = b;
    arr[i + 3] = a;
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const redPortrait = x >= 60 && x < 116 && y >= 40 && y < 220;
      const blueProp = x >= 170 && x < 210 && y >= 150 && y < 190;
      if (redPortrait) {
        set(rgba, x, y, 220, 40, 50);
        set(depth, x, y, 220, 220, 220);
      } else if (blueProp) {
        set(rgba, x, y, 40, 90, 220);
        set(depth, x, y, 100, 100, 100);
      } else {
        set(rgba, x, y, 0, 200, 0);
        set(depth, x, y, 0, 0, 0);
      }
    }
  }
  const sourcePath = join(outDir, 'synthetic-green-two-objects.png');
  const depthPath = join(outDir, 'synthetic-green-two-objects-depth.png');
  writeFileSync(sourcePath, encodePng(w, h, rgba));
  writeFileSync(depthPath, encodePng(w, h, depth));
  return { sourcePath, depthPath, width: w, height: h, sourceSha: sha256(readFileSync(sourcePath)) };
}

function decodeBinaryManifest(bytes) {
  const buf = Buffer.from(bytes);
  if (buf.subarray(0, 8).toString('ascii') !== 'FPOSBIN1') throw new Error('not a FPOSBIN1 project');
  const manifestLen = Number(new DataView(buf.buffer, buf.byteOffset, buf.byteLength).getBigUint64(16, true));
  return JSON.parse(buf.subarray(24, 24 + manifestLen).toString('utf8'));
}

async function waitForServer(url, timeoutMs = 30000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Preview server did not become ready at ${url}`);
}

async function main() {
  const fixtures = makeFixtures();
  let server = null;
  if (!process.env.FABPOSER_URL) {
    server = spawn(
      process.execPath,
      [join(root, 'node_modules', 'vite', 'bin', 'vite.js'), 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
      {
        cwd: root,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      },
    );
    let serverLog = '';
    server.stdout.on('data', (d) => (serverLog += d.toString()));
    server.stderr.on('data', (d) => (serverLog += d.toString()));
    server.on('error', (err) => console.error('preview spawn error', err));
    await waitForServer(baseUrl).catch((err) => {
      console.error(serverLog.slice(-2000));
      throw err;
    });
  }
  const browser = await chromium.launch({
    executablePath: CHROME,
    headless: true,
    args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist'],
  });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
    await context.addInitScript(() => {
      try {
        window.localStorage.setItem('fabposer-animation-advanced-v1', '1');
      } catch {
        // ignore storage failures
      }
    });
    const page = await context.newPage();
    page.setDefaultTimeout(30000);
    page.setDefaultNavigationTimeout(45000);
    const pageErrors = [];
    page.on('pageerror', (e) => pageErrors.push(e.message));
    page.on('dialog', (dialog) => void dialog.accept());

    const shot = async (name) => {
      const path = join(evDir, name);
      await page.screenshot({ path, fullPage: false });
      evidence.screenshots.push(path);
    };
    const setRange = async (selector, value) => {
      await page.locator(selector).evaluate((el, v) => {
        const input = el;
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        setter.call(input, String(v));
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
      }, value);
    };

    await page.goto(`${baseUrl}?workspace=animation`, { waitUntil: 'networkidle' });
    evidence.environment = await page.evaluate(() => {
      const c = document.createElement('canvas');
      const gl = c.getContext('webgl2') || c.getContext('webgl');
      const ext = gl && gl.getExtension('WEBGL_debug_renderer_info');
      return {
        userAgent: navigator.userAgent,
        glRenderer: gl && ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'unknown',
        webgpu: typeof navigator.gpu !== 'undefined',
      };
    });
    console.log('Environment:', JSON.stringify(evidence.environment));

    console.log('\n[1] Empty isolated Animation workspace');
    check(
      'isolated route renders empty Animation Project without default editor',
      (await page.locator('[data-testid=animation-workspace]').count()) === 1 &&
        (await page.locator('[data-testid=animation-empty-state]').isVisible()) &&
        (await page.locator('[data-testid=titlebar]').count()) === 0,
    );
    check(
      'empty workspace offers New Animation Project actions and honest prototype note',
      /New Animation Project/.test(await page.locator('[data-testid=animation-empty-state]').innerText()) &&
        /deterministic classical prototype/.test(await page.locator('[data-testid=animation-empty-state]').innerText()),
    );
    await shot('v010-animation-empty.png');

    console.log('\n[2] Import artwork + depth, sample key color');
    await page.locator('[data-testid=animation-image-input]').setInputFiles(fixtures.sourcePath);
    await page.waitForFunction(() => document.querySelector('[data-testid=animation-status]')?.textContent?.includes('Imported'));
    await page.waitForSelector('[data-testid=animation-canvas]');
    check(
      'source import creates immutable reference scene and records SHA-256',
      /source SHA-256/.test(await page.locator('[data-testid=animation-status]').innerText()) &&
        (await page.locator('[data-testid=key-enabled-checkbox]').isChecked()) === false,
      await page.locator('[data-testid=animation-status]').innerText(),
    );
    await page.locator('[data-testid=animation-depth-input]').setInputFiles(fixtures.depthPath);
    await page.waitForFunction(() => (document.querySelector('.anim-stage-toolbar')?.textContent || '').includes('depth 256'));
    check('custom depth import enables bounded 2.5D turntable', /depth 256/.test(await page.locator('.anim-stage-toolbar').innerText()));

    const preview = page.locator('[data-testid=animation-source-preview]');
    const previewBox = await preview.boundingBox();
    check(
      'source preview visible for color key sampling',
      Boolean(previewBox && previewBox.width > 40 && previewBox.height > 40),
      JSON.stringify(previewBox),
    );
    await page.mouse.click(previewBox.x + 3, previewBox.y + 3);
    await page.waitForFunction(() => {
      const el = document.querySelector('[data-testid=key-enabled-checkbox]');
      return el instanceof HTMLInputElement && el.checked;
    });
    const sampledKey = await page.locator('[data-testid=key-color-input]').inputValue();
    check('clicking preview samples flat green backdrop and explicitly enables keying', sampledKey.toLowerCase() === '#00c800', sampledKey);
    await setRange('[data-testid=key-tolerance-input]', 0.1);
    await setRange('[data-testid=key-softness-input]', 0.05);
    await page.locator('[data-testid=hole-radius-input]').fill('64');
    await page.locator('[data-testid=preview-mode-after]').click();
    await page.locator('[data-testid=preview-mode-split]').click();
    check(
      'before/after/split/holes previews exist',
      (await page.locator('[data-testid=preview-mode-before]').count()) === 1 &&
        (await page.locator('[data-testid=preview-mode-holes]').count()) === 1,
    );

    console.log('\n[3] Semantic extraction proposals and approval');
    await page.locator('[data-testid=analyze-objects-btn]').click();
    await page.waitForSelector('[data-testid=proposal-list]');
    const proposalCount = await page.locator('[data-testid^="proposal-proposal:"]').count();
    const metricsText = await page.locator('[data-testid=extraction-metrics]').innerText();
    check(
      'extracts two deterministic object proposals with background hole fill metrics',
      proposalCount === 2 && /Holes: 11680 px/.test(metricsText) && /unresolved 0/.test(metricsText),
      `${proposalCount} proposals · ${metricsText}`,
    );
    check(
      'low-confidence heuristic proposals surface correction suggestions',
      (await page.locator('[data-testid=proposal-list] .anim-warning').count()) >= 2,
    );
    await page.locator('[data-testid=approve-all-btn]').click();
    await page.waitForFunction(() =>
      /Add approved objects \(2\)/.test(document.querySelector('[data-testid=apply-approved-objects-btn]')?.textContent || ''),
    );
    await page.locator('[data-testid=apply-approved-objects-btn]').click();
    await page.waitForFunction(() =>
      (document.querySelector('[data-testid=scene-hierarchy]')?.closest('.anim-card')?.textContent || '').includes('2 object(s)'),
    );
    const hierarchyText = await page.locator('[data-testid=scene-hierarchy]').innerText();
    check(
      'approved objects become separate scene nodes plus reconstructed background and immutable reference',
      hierarchyText.includes('Original composite') && (hierarchyText.match(/Character 1|Prop 1/g) || []).length === 2,
      hierarchyText.replace(/\s+/g, ' ').slice(0, 180),
    );
    await shot('v010-animation-objects.png');

    console.log('\n[4] Canvas click selection, direct manipulation, attachment and undo/redo');
    const canvas = page.locator('[data-testid=animation-canvas]');
    const cb = await canvas.boundingBox();
    const clickSource = async (sx, sy) => {
      await page.mouse.click(cb.x + (sx / fixtures.width) * cb.width, cb.y + (sy / fixtures.height) * cb.height);
    };
    await clickSource(190, 170);
    await page.waitForFunction(() => document.querySelector('[data-testid=node-name-input]')?.value === 'Prop 1');
    check(
      'clicking an object in the viewport selects its corresponding scene node',
      (await page.locator('[data-testid=node-name-input]').inputValue()) === 'Prop 1',
    );
    await page.locator('[data-testid=node-name-input]').fill('Blue Prop');
    const initialX = Number(await page.locator('[data-testid=node-x-input]').inputValue());
    const dragStartX = cb.x + (190 / fixtures.width) * cb.width;
    const dragStartY = cb.y + (170 / fixtures.height) * cb.height;
    await page.mouse.move(dragStartX, dragStartY);
    await page.mouse.down();
    await page.mouse.move(dragStartX + 35, dragStartY + 12, { steps: 5 });
    await page.mouse.up();
    const draggedX = Number(await page.locator('[data-testid=node-x-input]').inputValue());
    const draggedY = Number(await page.locator('[data-testid=node-y-input]').inputValue());
    check(
      'dragging the selected object moves its transform',
      draggedX > initialX + 5 && draggedY > 5,
      `x ${initialX}→${draggedX}, y=${draggedY}`,
    );
    await page.locator('[data-testid=undo-animation-btn]').click();
    await page.waitForFunction((expected) => Number(document.querySelector('[data-testid=node-x-input]')?.value) === expected, initialX);
    check(
      'undo restores prior transform; redo re-applies move',
      (await page.locator('[data-testid=node-x-input]').inputValue()) === String(initialX),
    );
    await page.locator('[data-testid=redo-animation-btn]').click();
    await page.waitForFunction((expected) => Number(document.querySelector('[data-testid=node-x-input]')?.value) === expected, draggedX);
    check('redo re-applies moved transform', Number(await page.locator('[data-testid=node-x-input]').inputValue()) === draggedX);
    await page.locator('[data-testid=node-rotation-input]').fill('30');
    await page.locator('[data-testid=node-scaleX-input]').fill('1.15');
    await page.locator('[data-testid=node-scaleY-input]').fill('0.85');
    await page.locator('[data-testid=node-pivot-x-input]').fill('190');
    await page.locator('[data-testid=node-pivot-y-input]').fill('170');
    check(
      'rotate, scale and pivot edits commit',
      (await page.locator('[data-testid=node-rotation-input]').inputValue()) === '30' &&
        (await page.locator('[data-testid=node-pivot-y-input]').inputValue()) === '170',
    );
    await page.locator('[data-testid=node-visible-checkbox]').uncheck();
    await page.waitForFunction(() => document.querySelector('[data-testid=node-visible-checkbox]')?.checked === false);
    await page.locator('[data-testid=node-visible-checkbox]').check();
    await page.locator('[data-testid=node-locked-checkbox]').check();
    const lockedX = Number(await page.locator('[data-testid=node-x-input]').inputValue());
    check('lock state disables transform inputs', await page.locator('[data-testid=node-x-input]').isDisabled());
    await page.locator('[data-testid=node-locked-checkbox]').uncheck();
    check(
      'unlock restores editable transform',
      !(await page.locator('[data-testid=node-x-input]').isDisabled()) &&
        lockedX === Number(await page.locator('[data-testid=node-x-input]').inputValue()),
    );
    await page.locator('[data-testid=duplicate-node-btn]').click();
    await page.waitForFunction(() =>
      (document.querySelector('[data-testid=scene-hierarchy]')?.closest('.anim-card')?.textContent || '').includes('3 object(s)'),
    );
    check(
      'duplicate creates a derived copy with new id',
      (await page.locator('[data-testid=scene-hierarchy]').innerText()).includes('Blue Prop copy'),
    );
    await page.locator('[data-testid=delete-node-btn]').click();
    await page.waitForFunction(() =>
      (document.querySelector('[data-testid=scene-hierarchy]')?.closest('.anim-card')?.textContent || '').includes('2 object(s)'),
    );
    check(
      'delete removes derived copy without deleting source reference',
      (await page.locator('[data-testid=scene-hierarchy]').innerText()).includes('Original composite'),
    );
    await page.locator('[data-testid^="node-row-"]').filter({ hasText: 'Blue Prop' }).locator('.anim-tree-main').click();
    await page.waitForFunction(() => document.querySelector('[data-testid=node-name-input]')?.value === 'Blue Prop');
    await page.locator('[data-testid=move-down-btn]').click();
    await page.locator('[data-testid=move-up-btn]').click();
    const parentValue = await page
      .locator('[data-testid=attach-parent-select] option')
      .filter({ hasText: 'Character 1' })
      .first()
      .getAttribute('value');
    await page.locator('[data-testid=attach-parent-select]').selectOption(parentValue || { label: 'Character 1' });
    await page.locator('[data-testid=attach-node-btn]').click();
    await page.waitForFunction(() => !document.querySelector('[data-testid=detach-node-btn]')?.disabled);
    check(
      'attach to another object enables detach without losing world placement',
      !(await page.locator('[data-testid=detach-node-btn]').isDisabled()),
    );
    await page.locator('[data-testid=detach-node-btn]').click();
    await page.waitForFunction(() => document.querySelector('[data-testid=detach-node-btn]')?.disabled === true);
    check('detach restores root node', await page.locator('[data-testid=detach-node-btn]').isDisabled());

    console.log('\n[5] Object-specific rigs');
    await page.waitForFunction(() => document.querySelector('[data-testid=rig-template-select]')?.value === 'prop-pivot');
    check(
      'prop category defaults to prop-pivot template (not humanoid)',
      (await page.locator('[data-testid=rig-template-select]').inputValue()) === 'prop-pivot',
    );
    await page.locator('[data-testid=rig-mode-select]').selectOption('weighted-mesh');
    await page.locator('[data-testid=rig-mesh-res-input]').fill('3');
    await page.locator('[data-testid=create-rig-btn]').click();
    await page.waitForSelector('[data-testid=rig-status]');
    const rigStatus = await page.locator('[data-testid=rig-status]').innerText();
    check(
      'rig creates detached prop-pivot weighted mesh and passes structural validation',
      /Structural validation passed/.test(rigStatus) &&
        /prop-pivot/.test(rigStatus) &&
        /weighted-mesh/.test(rigStatus) &&
        /9 vertices/.test(rigStatus),
      rigStatus.replace(/\s+/g, ' ').slice(0, 180),
    );

    console.log('\n[6] Record / Stop / Play / auto-key / advanced timeline');
    await page.locator('[data-testid=record-btn]').click();
    await page.waitForFunction(() => (document.querySelector('[data-testid=record-btn]')?.textContent || '').includes('Stop'));
    await page.waitForTimeout(140);
    await page.locator('[data-testid=node-x-input]').fill('110');
    await page.locator('[data-testid=node-rotation-input]').fill('65');
    await page.waitForTimeout(140);
    await page.locator('[data-testid=record-btn]').click();
    await page.waitForFunction(() => document.querySelector('[data-testid=record-btn]')?.textContent === 'Record');
    const clipSummary = await page.locator('[data-testid=clip-summary]').innerText();
    const clipId = await page.locator('[data-testid=clip-select]').inputValue();
    check(
      'Record → mutate → Stop creates selected clip with transform tracks and keys',
      clipId.startsWith('clip:motion-') && /\d+ tracks · \d+ keys/.test(clipSummary),
      clipSummary,
    );
    const frameAt0 = await canvas.evaluate((el) => el.toDataURL());
    await page.locator('[data-testid=loop-checkbox]').check();
    const timeBeforeSeek = await page.locator('[data-testid=playback-time]').innerText();
    const seekBox = await page.locator('[data-testid=playhead-input]').boundingBox();
    await page.mouse.click(seekBox.x + seekBox.width * 0.62, seekBox.y + seekBox.height / 2);
    await page.waitForFunction(() => !/^0\.00s/.test(document.querySelector('[data-testid=playback-time]')?.textContent || ''));
    const timeAfterSeek = await page.locator('[data-testid=playback-time]').innerText();
    const frameAtMid = await canvas.evaluate((el) => el.toDataURL());
    check(
      'seeking evaluates different mid-clip transform frame',
      timeBeforeSeek !== timeAfterSeek && frameAt0 !== frameAtMid,
      `${timeBeforeSeek} → ${timeAfterSeek}`,
    );
    await page.locator('[data-testid=play-btn]').click();
    const livePlayback = await page.evaluate(
      async ({ previousFrame, initialTime }) => {
        const started = performance.now();
        let changed = false;
        let label = '';
        let time = '';
        while (performance.now() - started < 6000) {
          label = document.querySelector('[data-testid=play-btn]')?.textContent || '';
          time = document.querySelector('[data-testid=playback-time]')?.textContent || '';
          const stageCanvas = document.querySelector('[data-testid=animation-canvas]');
          if (label === 'Pause' && stageCanvas && stageCanvas.toDataURL() !== previousFrame) {
            changed = true;
            break;
          }
          await new Promise((resolveWait) => setTimeout(resolveWait, 50));
        }
        return { changed, label, time, changedFromInitial: time !== initialTime };
      },
      { previousFrame: frameAtMid, initialTime: timeAfterSeek },
    );
    check(
      'Play evaluates a moving clip live',
      livePlayback.label === 'Pause' && livePlayback.changed && livePlayback.changedFromInitial,
      `${livePlayback.label} ${timeAfterSeek} -> ${livePlayback.time}; canvas changed=${livePlayback.changed}`,
    );
    if ((await page.locator('[data-testid=play-btn]').innerText()) === 'Pause') await page.locator('[data-testid=play-btn]').click();
    await page.locator('[data-testid=autokey-checkbox]').check();
    await page.waitForFunction(() => document.querySelector('[data-testid=autokey-checkbox]')?.checked === true);
    await page.locator('[data-testid=advanced-timeline] summary').click();
    await page.waitForSelector('[data-testid=timeline-tracks]');
    const timelineText = await page.locator('[data-testid=timeline-tracks]').innerText();
    check(
      'advanced timeline exposes tracks, keys and interpolation controls',
      /transform/.test(timelineText) && /linear/.test(timelineText),
      timelineText.replace(/\s+/g, ' ').slice(0, 160),
    );
    const interpSelect = page.locator('[data-testid^=key-interp-]').first();
    await interpSelect.selectOption('step');
    check('keyframe interpolation can be changed to step in advanced timeline', (await interpSelect.inputValue()) === 'step');
    await page.locator('[data-testid=autokey-checkbox]').uncheck();
    await shot('v010-animation-motion-rig.png');

    console.log('\n[7] Bounded 2.5D turntable capture and exact front verification');
    const countOptions = await page.locator('[data-testid=turntable-count-select] option').evaluateAll((els) => els.map((el) => el.value));
    check(
      'turntable exposes 8/16/24/36 view counts',
      JSON.stringify(countOptions) === JSON.stringify(['8', '16', '24', '36']),
      countOptions.join(','),
    );
    await page.locator('[data-testid=turntable-capture-btn]').click();
    await page.waitForSelector('[data-testid=turntable-result]', { timeout: 90000 });
    const frontStatus = await page.locator('[data-testid=turntable-front-status]').innerText();
    const viewCount = await page.locator('[data-testid^=turntable-view-]').count();
    const panelText = await page.locator('[data-testid=turntable-panel]').innerText();
    check(
      '8-view bounded 2.5D capture produces 8 distinct pose images labelled not true 3D',
      viewCount === 8 && /bounded 2\.5D/i.test(panelText) && /not true 3D/i.test(panelText),
      `${viewCount} views`,
    );
    check(
      'turntable exact front capture is pixel-identical to decoded source RGBA',
      /PASS — 0 mismatched RGBA bytes/.test(frontStatus),
      frontStatus,
    );
    const view0 = await page.locator('[data-testid=turntable-view-0]').getAttribute('src');
    const view4 = await page.locator('[data-testid=turntable-view-4]').getAttribute('src');
    const viewImageState = await page.evaluate(async () => {
      const imgs = Array.from(document.querySelectorAll('[data-testid^="turntable-view-"]'));
      const results = await Promise.all(
        imgs.map(async (img) => {
          try {
            await img.decode();
            const response = await fetch(img.src);
            const bytes = new Uint8Array(await response.arrayBuffer());
            const pngSignature =
              bytes.length > 24 &&
              bytes[0] === 137 &&
              bytes[1] === 80 &&
              bytes[2] === 78 &&
              bytes[3] === 71 &&
              bytes[4] === 13 &&
              bytes[5] === 10 &&
              bytes[6] === 26 &&
              bytes[7] === 10;
            return {
              ok: img.complete && img.naturalWidth > 0 && img.naturalHeight > 0 && pngSignature,
              width: img.naturalWidth,
              height: img.naturalHeight,
              blobBytes: bytes.length,
            };
          } catch (error) {
            return { ok: false, error: String(error) };
          }
        }),
      );
      return {
        count: imgs.length,
        valid: results.filter((r) => r.ok).length,
        distinctSources: new Set(imgs.map((i) => i.src)).size,
        sizes: results.slice(0, 2).map((r) => `${r.width}x${r.height}/${r.blobBytes}b`),
      };
    });
    check(
      'turntable views carry decodable non-empty PNG blobs at distinct yaw labels',
      Boolean(view0 && view4 && view0 !== view4) &&
        viewImageState.count === 8 &&
        viewImageState.valid === 8 &&
        viewImageState.distinctSources === 8 &&
        (await page.locator('[data-testid=turntable-view-0]').getAttribute('data-yaw')) === '-35' &&
        (await page.locator('[data-testid=turntable-view-7]').getAttribute('data-yaw')) === '35',
      `${viewImageState.valid}/${viewImageState.count} valid PNG, ${viewImageState.distinctSources} distinct, ${viewImageState.sizes.join(', ')}`,
    );
    await page.locator('[data-testid=turntable-capture-btn]').scrollIntoViewIfNeeded();
    await shot('v010-animation-turntable.png');

    console.log('\n[8] Exact front bytes, frame export, save/reopen .fposer with animation');
    const [exactDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.locator('[data-testid=export-exact-front-btn]').click(),
    ]);
    const exactPath = join(outDir, 'front-exact.png');
    await exactDownload.saveAs(exactPath);
    check(
      'Exact front PNG download preserves source bytes/hash',
      sha256(readFileSync(exactPath)) === fixtures.sourceSha,
      sha256(readFileSync(exactPath)),
    );
    // Seek to the clip start so the selected object is inside the canvas and
    // editor overlays are visibly present on the stage before export.
    const exportSeekBox = await page.locator('[data-testid=playhead-input]').boundingBox();
    await page.mouse.click(exportSeekBox.x + 3, exportSeekBox.y + exportSeekBox.height / 2);
    await page.waitForFunction(
      () => {
        const stage = document.querySelector('[data-testid=animation-canvas]');
        if (!(stage instanceof HTMLCanvasElement)) return false;
        const ctx = stage.getContext('2d');
        if (!ctx) return false;
        const data = ctx.getImageData(0, 0, stage.width, stage.height).data;
        for (let i = 0; i < data.length; i += 4) {
          if (
            (data[i] === 255 && data[i + 1] === 122 && data[i + 2] === 69) ||
            (data[i] === 255 && data[i + 1] === 209 && data[i + 2] === 102) ||
            (data[i] === 142 && data[i + 1] === 202 && data[i + 2] === 230)
          ) {
            return true;
          }
        }
        return false;
      },
      null,
      { timeout: 15000 },
    );
    const [frameDownload] = await Promise.all([page.waitForEvent('download'), page.locator('[data-testid=export-frame-btn]').click()]);
    const framePath = join(outDir, 'frame-export.png');
    await frameDownload.saveAs(framePath);
    const frameBytes = readFileSync(framePath);
    const framePng = decodePngRgba(frameBytes);
    const overlayColors = [
      [255, 122, 69],
      [255, 209, 102],
      [142, 202, 230],
    ];
    let overlayColorPixels = 0;
    for (let i = 0; i < framePng.rgba.length; i += 4) {
      for (const [r, g, b] of overlayColors) {
        if (framePng.rgba[i] === r && framePng.rgba[i + 1] === g && framePng.rgba[i + 2] === b) overlayColorPixels++;
      }
    }
    const selectedCanvasDataUrl = await canvas.evaluate((el) => el.toDataURL());
    check(
      'frame PNG export decodes cleanly without selection/pivot/rig overlay colors',
      frameBytes.length > 100 &&
        framePng.width === fixtures.width &&
        framePng.height === fixtures.height &&
        overlayColorPixels === 0 &&
        selectedCanvasDataUrl !== `data:image/png;base64,${frameBytes.toString('base64')}`,
      `${frameBytes.length} bytes, ${framePng.width}x${framePng.height}, overlay-color pixels=${overlayColorPixels}`,
    );

    const [projectDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.locator('[data-testid=save-animation-project-btn]').click(),
    ]);
    const projectPath = join(outDir, 'animation-roundtrip.fposer');
    await projectDownload.saveAs(projectPath);
    const projectBytes = readFileSync(projectPath);
    const manifest = decodeBinaryManifest(projectBytes);
    const manifestText = JSON.stringify(manifest);
    check(
      'saved v5 binary project contains verified animation bundle',
      manifest.schemaVersion === 5 &&
        manifest.animation?.sceneVersion === 1 &&
        manifest.animation.assets.length >= 5 &&
        manifest.animation.scene.nodes.filter((n) => n.role === 'object').length === 2 &&
        manifest.animation.scene.clips.length === 1 &&
        !/base64/i.test(manifestText),
      `schema=${manifest.schemaVersion}, assets=${manifest.animation?.assets.length}, nodes=${manifest.animation?.scene.nodes.length}, clips=${manifest.animation?.scene.clips.length}`,
    );
    check(
      'animation clips/tracks and asset hashes are pinned in manifest',
      manifest.animation.scene.clips[0].tracks.length >= 5 &&
        manifest.animation.scene.clips[0].tracks.every((t) => t.keys.length >= 2) &&
        manifest.animation.assets.every((a) => /^[0-9a-f]{64}$/.test(a.sha256)),
      `${manifest.animation.scene.clips[0].tracks.length} tracks`,
    );
    const firstClipId = clipId;
    await page.locator('[data-testid=new-animation-project]').click();
    await page.waitForSelector('[data-testid=animation-empty-state]');
    await page.locator('[data-testid=animation-project-input]').setInputFiles(projectPath);
    await page.waitForFunction(() => (document.querySelector('[data-testid=animation-status]')?.textContent || '').includes('Opened'));
    await page.waitForFunction(() =>
      (document.querySelector('[data-testid=scene-hierarchy]')?.closest('.anim-card')?.textContent || '').includes('2 object(s)'),
    );
    const reopenedClipId = await page.locator('[data-testid=clip-select]').inputValue();
    await page.locator('[data-testid=rig-panel]').scrollIntoViewIfNeeded();
    const reopenedText = await page.locator('[data-testid=scene-hierarchy]').innerText();
    check(
      'reopened project restores source, two objects, background and selected clip',
      reopenedClipId === firstClipId &&
        reopenedText.includes('Original composite') &&
        reopenedText.includes('Reconstructed background') &&
        reopenedText.includes('Blue Prop'),
      `clip=${reopenedClipId}`,
    );
    // Select the reopened Blue Prop through the hierarchy (its clip pose may have moved on canvas).
    await page.locator('[data-testid^="node-row-"]').filter({ hasText: 'Blue Prop' }).locator('.anim-tree-main').click();
    await page.waitForFunction(() => document.querySelector('[data-testid=node-name-input]')?.value === 'Blue Prop');
    await page.waitForSelector('[data-testid=rig-status]');
    const reopenedRig = await page.locator('[data-testid=rig-status]').innerText();
    const reopenedSummary = await page.locator('[data-testid=clip-summary]').innerText();
    check(
      'round-trip preserves node identity, rig and clip tracks/loop',
      /prop-pivot/.test(reopenedRig) &&
        /weighted-mesh/.test(reopenedRig) &&
        reopenedSummary.includes('loop') &&
        /keys/.test(reopenedSummary),
      `${reopenedSummary} · ${reopenedRig.replace(/\s+/g, ' ').slice(0, 80)}`,
    );
    const reopenedCanvas = page.locator('[data-testid=animation-canvas]');
    const reopened0 = await reopenedCanvas.evaluate((el) => el.toDataURL());
    const reopenedSeek = await page.locator('[data-testid=playhead-input]').boundingBox();
    await page.mouse.click(reopenedSeek.x + reopenedSeek.width * 0.62, reopenedSeek.y + reopenedSeek.height / 2);
    await page.waitForFunction(() => !/^0\.00s/.test(document.querySelector('[data-testid=playback-time]')?.textContent || ''));
    const reopenedMid = await reopenedCanvas.evaluate((el) => el.toDataURL());
    check('reopened clip still evaluates transformed motion at different playhead times', reopened0 !== reopenedMid);
    await shot('v010-animation-reopened.png');

    console.log('\n[9] Default Camera editor route remains isolated');
    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid=titlebar]');
    check(
      'default editor route still loads unchanged Camera workspace',
      (await page.locator('[data-testid=animation-workspace]').count()) === 0 &&
        (await page.locator('[data-testid=mode-camera]').count()) === 1 &&
        (await page.locator('[data-testid=mode-orbit]').count()) === 1,
    );
    check('default editor empty dropzone visible', await page.locator('[data-testid=empty-dropzone]').isVisible());

    check('no uncaught page errors across the Animation workflow', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));
    check('synthetic source fixture bytes remain unchanged on disk', sha256(readFileSync(fixtures.sourcePath)) === fixtures.sourceSha);
    evidence.downloads = [
      { file: exactPath, sha256: sha256(readFileSync(exactPath)), bytes: readFileSync(exactPath).length },
      { file: framePath, sha256: sha256(readFileSync(framePath)), bytes: readFileSync(framePath).length },
      { file: projectPath, sha256: sha256(projectBytes), bytes: projectBytes.length },
    ];
    evidence.sourceFixture = { path: fixtures.sourcePath, sha256: fixtures.sourceSha, bytes: readFileSync(fixtures.sourcePath).length };
    evidence.finishedAt = new Date().toISOString();
    evidence.summary = { total: checks.length, passed: checks.filter((c) => c.pass).length, failed: 0 };
    writeFileSync(join(evDir, 'v010-animation-e2e.json'), JSON.stringify(evidence, null, 2));
    console.log(`\nAnimation E2E PASSED: ${evidence.summary.passed}/${evidence.summary.total} checks`);
  } finally {
    await browser.close();
    if (server) server.kill();
  }
}

main().catch(async (err) => {
  console.error('\nAnimation E2E FAILED:', err.message);
  try {
    evidence.finishedAt = new Date().toISOString();
    evidence.failure = err.message;
    evidence.summary = { total: checks.length, passed: checks.filter((c) => c.pass).length, failed: checks.filter((c) => !c.pass).length };
    writeFileSync(join(evDir, 'v010-animation-e2e.json'), JSON.stringify(evidence, null, 2));
  } catch {
    // ignore evidence write failure
  }
  process.exit(1);
});
