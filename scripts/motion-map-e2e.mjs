// FabPoser v0.11 Motion Map artist-first vertical-slice E2E.
// Runs against the built app and public synthetic humanoid fixture in the
// default Artist mode: quick rig, direct semantic hand drag through existing
// two-bone IK, contextual bend + Stay in Place, body movement with planted
// contact, binary v5 save/reopen and continued editing, Advanced rig-editor
// interoperability, and source hash immutability. No bone hierarchy is opened
// during the artist workflow.
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import { generateAnimationFixtures } from './make-animation-fixtures.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'tests', 'e2e-output', 'motion-map');
const evDir = join(root, process.env.FABPOSER_EVIDENCE_DIR || 'docs/evidence');
mkdirSync(outDir, { recursive: true });
mkdirSync(evDir, { recursive: true });
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const port = Number(process.env.FABPOSER_MOTION_MAP_PORT || 4180);
const baseUrl = process.env.FABPOSER_URL || `http://127.0.0.1:${port}/`;
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

const checks = [];
const evidence = {
  startedAt: new Date().toISOString(),
  kind: 'fabposer-v011-motion-map-artist-e2e',
  checks,
  environment: {},
  exports: [],
  screenshots: [],
  manifestSummary: {},
};

function check(name, condition, detail = '') {
  checks.push({ name, pass: Boolean(condition), detail: String(detail).slice(0, 450) });
  if (!condition) throw new Error(`CHECK FAILED: ${name}${detail ? ` — ${String(detail).slice(0, 250)}` : ''}`);
  console.log(`  ok  ${name}${detail ? ` — ${String(detail).slice(0, 160)}` : ''}`);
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

function diffPixels(a, b) {
  if (a.width !== b.width || a.height !== b.height) return Number.MAX_SAFE_INTEGER;
  let count = 0;
  for (let i = 0; i < a.rgba.length; i += 4) {
    if (a.rgba[i] !== b.rgba[i] || a.rgba[i + 1] !== b.rgba[i + 1] || a.rgba[i + 2] !== b.rgba[i + 2] || a.rgba[i + 3] !== b.rgba[i + 3]) {
      count++;
    }
  }
  return count;
}

function overlayColorPixels(image) {
  const colors = [
    [142, 202, 230],
    [255, 122, 69],
    [255, 209, 102],
    [79, 190, 108],
  ];
  let count = 0;
  for (let i = 0; i < image.rgba.length; i += 4) {
    for (const [r, g, b] of colors) {
      if (image.rgba[i] === r && image.rgba[i + 1] === g && image.rgba[i + 2] === b) count++;
    }
  }
  return count;
}

async function waitForServer(url, timeoutMs = 30000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {
      // retry
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Preview server did not become ready at ${url}`);
}

function readManifest(bytes) {
  const manifestLen = Number(new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getBigUint64(16, true));
  return JSON.parse(bytes.subarray(24, 24 + manifestLen).toString('utf8'));
}

function numberText(value) {
  return Number(value);
}

async function main() {
  const fixtures = generateAnimationFixtures();
  const fixturePath = fixtures.humanoid.path;
  const fixtureSha = sha256(readFileSync(fixturePath));
  let server = null;
  if (!process.env.FABPOSER_URL) {
    server = spawn(
      process.execPath,
      [join(root, 'node_modules', 'vite', 'bin', 'vite.js'), 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
      { cwd: root, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true },
    );
    let serverLog = '';
    server.stdout.on('data', (chunk) => (serverLog += chunk.toString()));
    server.stderr.on('data', (chunk) => (serverLog += chunk.toString()));
    await waitForServer(baseUrl).catch((error) => {
      console.error(serverLog.slice(-2000));
      throw error;
    });
  }
  const browser = await chromium.launch({
    executablePath: CHROME,
    headless: true,
    args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist'],
  });
  try {
    const context = await browser.newContext({ viewport: { width: 1720, height: 1080 }, acceptDownloads: true });
    const page = await context.newPage();
    page.setDefaultTimeout(180000);
    page.setDefaultNavigationTimeout(60000);
    const pageErrors = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    page.on('dialog', (dialog) => void dialog.accept());

    const shot = async (name) => {
      const path = join(evDir, name);
      await page.screenshot({ path, fullPage: false });
      evidence.screenshots.push(relative(root, path).replace(/\\/g, '/'));
      return path;
    };
    const exportFrame = async (name) => {
      const [download] = await Promise.all([page.waitForEvent('download'), page.locator('[data-testid=export-frame-btn]').click()]);
      const path = join(outDir, `export-${name}.png`);
      await download.saveAs(path);
      const bytes = readFileSync(path);
      const image = decodePngRgba(bytes);
      const entry = { name, bytes: bytes.length, sha256: sha256(bytes), width: image.width, height: image.height };
      evidence.exports.push(entry);
      return { path, bytes, image, hash: entry.sha256 };
    };
    const stageBox = async () => {
      const box = await page.locator('[data-testid=animation-canvas]').boundingBox();
      if (!box) throw new Error('Stage canvas has no bounding box.');
      return box;
    };
    const sourcePixelToClient = (box, x, y, width, height) => ({
      x: box.x + (x / width) * box.width,
      y: box.y + (y / height) * box.height,
    });
    const dragOnStage = async (fromLocal, deltaLocal, width, height) => {
      const box = await stageBox();
      const from = sourcePixelToClient(box, fromLocal.x, fromLocal.y, width, height);
      const delta = { x: (deltaLocal.x / width) * box.width, y: (deltaLocal.y / height) * box.height };
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(from.x + delta.x, from.y + delta.y, { steps: 8 });
      await page.mouse.up();
      await page.waitForTimeout(220);
    };
    const handleDataset = async (handleTestId) => {
      const locator = page.locator(`[data-testid="${handleTestId}"]`);
      const sceneX = numberText(await locator.getAttribute('data-scene-x'));
      const sceneY = numberText(await locator.getAttribute('data-scene-y'));
      return {
        x: sceneX,
        y: sceneY,
        sceneX,
        sceneY,
        bendSign: numberText(await locator.getAttribute('data-bend-sign')),
        stayInPlace: (await locator.getAttribute('data-stay-in-place')) === 'true',
      };
    };
    const readTargetInputs = async () => ({
      x: numberText(await page.locator('[data-testid=motion-handle-target-x-input]').inputValue()),
      y: numberText(await page.locator('[data-testid=motion-handle-target-y-input]').inputValue()),
    });
    const selectObjectRow = async () => {
      const row = page
        .locator('[data-testid^="node-row-"]')
        .filter({ has: page.locator('.anim-dot-object') })
        .first();
      await row.locator('.anim-tree-main').click();
      await page.waitForSelector('[data-testid=node-name-input]');
    };
    const openProjectFile = async (path) => {
      await page.locator('[data-testid=new-animation-project]').click();
      await page.waitForSelector('[data-testid=animation-empty-state]');
      await page.locator('[data-testid=animation-project-input]').setInputFiles(path);
      await page.waitForFunction(() => (document.querySelector('[data-testid=animation-status]')?.textContent || '').includes('Opened'));
      await page.waitForSelector('[data-testid=animation-canvas]');
      await selectObjectRow();
    };
    const setAdvancedMode = async (enabled) => {
      await page.locator('[data-testid=animation-settings-btn]').click();
      await page.waitForSelector('[data-testid=animation-settings-panel]');
      const checkbox = page.locator('[data-testid=advanced-controls-checkbox]');
      if ((await checkbox.isChecked()) !== enabled) await checkbox.click();
      await page.locator('[data-testid=animation-settings-close-btn]').click();
      await page.waitForFunction(
        (expected) => (document.querySelector('[data-testid=animation-mode-badge]')?.textContent || '').includes(expected),
        enabled ? 'Advanced' : 'Artist',
      );
    };

    await page.goto(`${baseUrl}?workspace=animation`, { waitUntil: 'networkidle' });
    evidence.environment = await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
      const ext = gl && gl.getExtension('WEBGL_debug_renderer_info');
      return {
        userAgent: navigator.userAgent,
        glRenderer: gl && ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'unknown',
        webgpu: typeof navigator.gpu !== 'undefined',
        advancedPreference: window.localStorage.getItem('fabposer-animation-advanced-v1'),
      };
    });
    console.log('Environment:', JSON.stringify(evidence.environment));

    console.log('\n[1] Default Artist mode, import/extract, quick Motion Map setup with no bone hierarchy');
    check(
      'workspace opens in Artist mode by default',
      (await page.locator('[data-testid=animation-mode-badge]').innerText()).includes('Artist') &&
        evidence.environment.advancedPreference !== '1',
      `badge=${await page.locator('[data-testid=animation-mode-badge]').innerText()} pref=${evidence.environment.advancedPreference}`,
    );
    await page.locator('[data-testid=animation-image-input]').setInputFiles(fixturePath);
    await page.waitForFunction(() => (document.querySelector('[data-testid=animation-status]')?.textContent || '').includes('Imported'));
    await page.waitForSelector('[data-testid=animation-canvas]');
    await page.locator('[data-testid=analyze-objects-btn]').click();
    await page.waitForSelector('[data-testid=approve-all-btn]');
    await page.locator('[data-testid=approve-all-btn]').click();
    await page.locator('[data-testid=apply-approved-objects-btn]').click();
    await page.waitForFunction(() =>
      /1 object\(s\)/.test(document.querySelector('[data-testid=scene-hierarchy]')?.closest('.anim-card')?.textContent || ''),
    );
    await selectObjectRow();
    await page.waitForSelector('[data-testid=motion-quick-rig-btn]');
    check(
      'compatible character shows interactive Motion Map setup without Advanced controls',
      (await page.locator('[data-testid=motion-quick-rig-btn]').innerText()).includes('Humanoid') &&
        (await page.locator('[data-testid=bone-hierarchy]').count()) === 0 &&
        (await page.locator('[data-testid=rig-status]').count()) === 0,
    );
    await page.locator('[data-testid=motion-quick-rig-btn]').click();
    await page.waitForSelector('[data-testid=motion-handle-hand-l]');
    const handleButtons = page.locator('.anim-motion-handle');
    const handleLabels = await handleButtons.allInnerTexts();
    check(
      'quick setup creates stable Body, Head, Hand and Foot controls on the artwork',
      (await handleButtons.count()) === 6 &&
        ['Body', 'Head', 'Left Hand', 'Right Hand', 'Left Foot', 'Right Foot'].every((label) =>
          handleLabels.some((text) => text.includes(label)),
        ),
      handleLabels.map((label) => label.replace(/\s+/g, ' ')).join(' | '),
    );
    check(
      'Motion Profile version and hidden hierarchy are explicit in Artist mode',
      /version 1/.test(await page.locator('[data-testid=motion-map-status]').innerText()) &&
        /Left Hand/.test(await page.locator('[data-testid=motion-handle-context]').innerText()) &&
        (await page.locator('[data-testid=bone-hierarchy]').count()) === 0 &&
        (await page.locator('[data-testid=advanced-timeline]').count()) === 0,
      await page.locator('[data-testid=motion-map-status]').innerText(),
    );
    await shot('v011-motion-map-artist.png');

    console.log('\n[2] Drag the semantic Left Hand control; existing two-bone IK bends the arm');
    const canvasInfo = { width: 512, height: 512 };
    const beforeHand = await exportFrame('motion-before-hand-drag');
    const handStart = await readTargetInputs();
    const handFrom = await handleDataset('motion-handle-hand-l');
    await dragOnStage(handFrom, { x: -18, y: -26 }, canvasInfo.width, canvasInfo.height);
    await page.waitForFunction(
      ({ startX, startY }) => {
        const xInput = document.querySelector('[data-testid=motion-handle-target-x-input]');
        const yInput = document.querySelector('[data-testid=motion-handle-target-y-input]');
        if (!(xInput instanceof HTMLInputElement) || !(yInput instanceof HTMLInputElement)) return false;
        return Math.abs(Number(xInput.value) - startX) > 4 || Math.abs(Number(yInput.value) - startY) > 4;
      },
      { startX: handStart.x, startY: handStart.y },
    );
    const handEnd = await readTargetInputs();
    const handStatus = await page.locator('[data-testid=motion-handle-readout]').innerText();
    const afterHand = await exportFrame('motion-after-hand-drag');
    const handChangedPixels = diffPixels(beforeHand.image, afterHand.image);
    check(
      'dragging the hand on the canvas moves the IK target and reaches it visibly',
      Math.abs(handEnd.x - handStart.x) > 8 &&
        Math.abs(handEnd.y - handStart.y) > 8 &&
        /Reachable/i.test(handStatus) &&
        handChangedPixels > 250 &&
        overlayColorPixels(afterHand.image) === 0,
      `target (${handStart.x.toFixed(1)}, ${handStart.y.toFixed(1)}) → (${handEnd.x.toFixed(1)}, ${handEnd.y.toFixed(1)}); ${handStatus}; ${handChangedPixels} changed exported pixels`,
    );
    await shot('v011-motion-map-hand-dragged.png');

    console.log('\n[3] Contextual bend control and Stay in Place');
    const bendBefore = numberText(await page.locator('[data-testid=motion-bend-toggle-btn]').getAttribute('data-bend-sign'));
    await page.locator('[data-testid=motion-bend-toggle-btn]').click();
    await page.waitForFunction(
      () => document.querySelector('[data-testid=motion-bend-toggle-btn]')?.getAttribute('data-bend-sign') === '-1',
    );
    const bendAfter = numberText(await page.locator('[data-testid=motion-bend-toggle-btn]').getAttribute('data-bend-sign'));
    check(
      'contextual bend-direction control flips the semantic handle preference',
      bendBefore === 1 &&
        bendAfter === -1 &&
        (await page.locator('[data-testid=motion-handle-hand-l]').getAttribute('data-bend-sign')) === '-1',
      `${bendBefore} → ${bendAfter}`,
    );

    await page.locator('[data-testid=motion-stay-in-place-toggle]').check();
    await page.waitForFunction(
      () => document.querySelector('[data-testid=motion-handle-hand-l]')?.getAttribute('data-stay-in-place') === 'true',
    );
    const pinnedBefore = await handleDataset('motion-handle-hand-l');
    check(
      'Stay in Place pins the selected hand contact in scene/source pixels',
      /Planted/i.test(await page.locator('[data-testid=motion-handle-hand-l]').innerText()) &&
        (await page.locator('[data-testid=motion-stay-in-place-toggle]').isChecked()),
      `contact (${pinnedBefore.sceneX.toFixed(1)}, ${pinnedBefore.sceneY.toFixed(1)})`,
    );

    await page.locator('[data-testid=motion-handle-body]').click();
    await page.waitForFunction(() => document.querySelector('[data-testid=motion-handle-context]')?.textContent?.includes('Body'));
    const bodyBefore = await handleDataset('motion-handle-body');
    await dragOnStage(bodyBefore, { x: 8, y: -6 }, canvasInfo.width, canvasInfo.height);
    await page.waitForFunction(
      ({ beforeX, beforeY }) => {
        const body = document.querySelector('[data-testid="motion-handle-body"]');
        if (!body) return false;
        return (
          Math.abs(Number(body.getAttribute('data-scene-x')) - beforeX) > 4 ||
          Math.abs(Number(body.getAttribute('data-scene-y')) - beforeY) > 4
        );
      },
      { beforeX: bodyBefore.sceneX, beforeY: bodyBefore.sceneY },
    );
    const bodyAfter = await handleDataset('motion-handle-body');
    const pinnedAfter = await handleDataset('motion-handle-hand-l');
    await page.locator('[data-testid=motion-handle-hand-l]').click();
    await page.waitForFunction(() => document.querySelector('[data-testid=motion-handle-context]')?.textContent?.includes('Left Hand'));
    const expectedPinnedLocal = { x: handEnd.x - 8, y: handEnd.y + 6 };
    await page.waitForFunction(
      ({ expectedX, expectedY }) => {
        const xInput = document.querySelector('[data-testid=motion-handle-target-x-input]');
        const yInput = document.querySelector('[data-testid=motion-handle-target-y-input]');
        if (!(xInput instanceof HTMLInputElement) || !(yInput instanceof HTMLInputElement)) return false;
        return Math.abs(Number(xInput.value) - expectedX) < 0.6 && Math.abs(Number(yInput.value) - expectedY) < 0.6;
      },
      { expectedX: expectedPinnedLocal.x, expectedY: expectedPinnedLocal.y },
    );
    const bodyMovedPinnedTarget = await readTargetInputs();
    const pinnedReadout = await page.locator('[data-testid=motion-handle-readout]').innerText();
    const afterBodyExport = await exportFrame('motion-after-body-move');
    check(
      'Stay in Place keeps the planted hand fixed while the Body control moves the character',
      Math.abs(bodyAfter.sceneX - bodyBefore.sceneX - 8) < 1.2 &&
        Math.abs(bodyAfter.sceneY - bodyBefore.sceneY + 6) < 1.2 &&
        Math.abs(pinnedAfter.sceneX - pinnedBefore.sceneX) < 0.25 &&
        Math.abs(pinnedAfter.sceneY - pinnedBefore.sceneY) < 0.25 &&
        (await page.locator('[data-testid=motion-stay-in-place-toggle]').isChecked()) &&
        Math.abs(bodyMovedPinnedTarget.x - expectedPinnedLocal.x) < 0.6 &&
        Math.abs(bodyMovedPinnedTarget.y - expectedPinnedLocal.y) < 0.6 &&
        (Math.abs(bodyMovedPinnedTarget.x - handEnd.x) > 4 || Math.abs(bodyMovedPinnedTarget.y - handEnd.y) > 4) &&
        /Reachable/i.test(pinnedReadout) &&
        !/Unreachable|unsupported/i.test(pinnedReadout) &&
        diffPixels(afterHand.image, afterBodyExport.image) > 250,
      `body (${bodyBefore.sceneX.toFixed(1)}, ${bodyBefore.sceneY.toFixed(1)}) → (${bodyAfter.sceneX.toFixed(1)}, ${bodyAfter.sceneY.toFixed(1)}); planted (${pinnedAfter.sceneX.toFixed(1)}, ${pinnedAfter.sceneY.toFixed(1)}); local target (${handEnd.x.toFixed(1)}, ${handEnd.y.toFixed(1)}) → (${bodyMovedPinnedTarget.x.toFixed(1)}, ${bodyMovedPinnedTarget.y.toFixed(1)}); ${pinnedReadout}`,
    );

    console.log('\n[4] Binary v5 save/reopen preserves Motion Profile and user corrections');
    const [projectDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.locator('[data-testid=save-animation-project-btn]').click(),
    ]);
    const projectPath = join(outDir, 'motion-map.fposer');
    await projectDownload.saveAs(projectPath);
    const projectBytes = readFileSync(projectPath);
    const manifest = readManifest(projectBytes);
    const profile = manifest.animation?.scene?.motionProfiles?.[0];
    const handHandle = profile?.handles?.find((entry) => entry.id === 'mhandle:hand.l');
    const rig = manifest.animation?.scene?.rigs?.[0];
    const ikConstraint = rig?.constraints?.find((entry) => entry.type === 'ik-chain' && entry.targetSocketId === 'socket:hand.l');
    evidence.manifestSummary = {
      schemaVersion: manifest.schemaVersion,
      profileSchema: profile?.schema,
      profileVersion: profile?.version,
      handleCount: profile?.handles?.length,
      handHandle: handHandle
        ? {
            role: handHandle.role,
            solver: handHandle.solver,
            chainId: handHandle.chainId,
            bendSign: handHandle.bendSign,
            stayInPlace: handHandle.stayInPlace,
            contactAnchor: handHandle.contactAnchor,
            contactSpace: handHandle.contactSpace,
            userCorrected: handHandle.userCorrected,
          }
        : null,
      ikConstraint: ikConstraint
        ? {
            targetX: ikConstraint.targetX,
            targetY: ikConstraint.targetY,
            bendSign: ikConstraint.bendSign,
          }
        : null,
    };
    check(
      'saved binary v5 project embeds the versioned Motion Profile and corrections',
      manifest.schemaVersion === 5 &&
        profile?.schema === 'fabposer-motion-profile' &&
        profile?.version === 1 &&
        profile?.id === `mprofile:${rig?.id?.replace(/^rig:/, '')}` &&
        profile?.handles?.length === 6 &&
        handHandle?.role === 'hand' &&
        handHandle?.solver === 'two-bone-ik' &&
        handHandle?.chainId === 'ik:arm.l' &&
        handHandle?.bendSign === -1 &&
        handHandle?.stayInPlace === true &&
        handHandle?.contactSpace === 'scene-source-pixels-y-down' &&
        Number.isFinite(handHandle?.contactAnchor?.x) &&
        Number.isFinite(handHandle?.contactAnchor?.y) &&
        ikConstraint?.bendSign === -1 &&
        profile?.provenance?.sourceSha256 === manifest.source.sha256,
      JSON.stringify(evidence.manifestSummary),
    );
    const beforeSaveExport = afterBodyExport;

    await openProjectFile(projectPath);
    await page.waitForSelector('[data-testid=motion-handle-hand-l]');
    check(
      'reopened project stays in Artist mode with Motion Map controls and hidden bone hierarchy',
      (await page.locator('[data-testid=animation-mode-badge]').innerText()).includes('Artist') &&
        (await page.locator('[data-testid=motion-handle-hand-l]').count()) === 1 &&
        (await page.locator('[data-testid=bone-hierarchy]').count()) === 0 &&
        (await page.locator('[data-testid=rig-status]').count()) === 0,
    );
    await page.locator('[data-testid=motion-handle-hand-l]').click();
    await page.waitForFunction(() => document.querySelector('[data-testid=motion-handle-context]')?.textContent?.includes('Left Hand'));
    const reopenedTarget = await readTargetInputs();
    const reopenedHand = await handleDataset('motion-handle-hand-l');
    const reopenedReadout = await page.locator('[data-testid=motion-handle-readout]').innerText();
    const reopenedExport = await exportFrame('motion-reopened');
    check(
      'reopen restores bend preference, planted contact and continued editing state',
      reopenedHand.bendSign === -1 &&
        reopenedHand.stayInPlace === true &&
        (await page.locator('[data-testid=motion-stay-in-place-toggle]').isChecked()) &&
        Math.abs(reopenedHand.sceneX - pinnedBefore.sceneX) < 0.25 &&
        Math.abs(reopenedHand.sceneY - pinnedBefore.sceneY) < 0.25 &&
        /Reachable/i.test(reopenedReadout) &&
        !/Unreachable|unsupported/i.test(reopenedReadout) &&
        diffPixels(reopenedExport.image, beforeSaveExport.image) === 0,
      `bend=${reopenedHand.bendSign} planted=${reopenedHand.stayInPlace} local target saved=(${reopenedTarget.x.toFixed(1)}, ${reopenedTarget.y.toFixed(1)}) ${reopenedReadout} reopened export hash equal=${reopenedExport.hash === beforeSaveExport.hash}`,
    );
    await shot('v011-motion-map-reopened.png');

    // Continue editing directly on the reopened artwork without Advanced.
    const resumedBefore = await readTargetInputs();
    const reopenedFrom = await handleDataset('motion-handle-hand-l');
    await dragOnStage(reopenedFrom, { x: 9, y: 7 }, canvasInfo.width, canvasInfo.height);
    await page.waitForFunction(
      ({ startX, startY }) => {
        const xInput = document.querySelector('[data-testid=motion-handle-target-x-input]');
        const yInput = document.querySelector('[data-testid=motion-handle-target-y-input]');
        if (!(xInput instanceof HTMLInputElement) || !(yInput instanceof HTMLInputElement)) return false;
        return Math.abs(Number(xInput.value) - startX) > 3 || Math.abs(Number(yInput.value) - startY) > 3;
      },
      { startX: resumedBefore.x, startY: resumedBefore.y },
    );
    const resumedAfter = await readTargetInputs();
    const resumedExport = await exportFrame('motion-reopened-continued-edit');
    const resumedHand = await handleDataset('motion-handle-hand-l');
    check(
      'artist can continue editing the reopened project directly on the artwork',
      (Math.abs(resumedAfter.x - resumedBefore.x) > 4 || Math.abs(resumedAfter.y - resumedBefore.y) > 4) &&
        (Math.abs(resumedHand.sceneX - reopenedHand.sceneX) > 4 || Math.abs(resumedHand.sceneY - reopenedHand.sceneY) > 4) &&
        diffPixels(reopenedExport.image, resumedExport.image) > 150 &&
        /Reachable|Unreachable/i.test(await page.locator('[data-testid=motion-handle-readout]').innerText()),
      `local target (${resumedBefore.x.toFixed(1)}, ${resumedBefore.y.toFixed(1)}) → (${resumedAfter.x.toFixed(1)}, ${resumedAfter.y.toFixed(1)}); ${diffPixels(reopenedExport.image, resumedExport.image)} changed pixels`,
    );

    console.log('\n[5] Advanced controls expose the existing rig editor on the same project');
    await setAdvancedMode(true);
    await page.waitForSelector('[data-testid=rig-panel]');
    const hierarchyText = await page.locator('[data-testid=bone-hierarchy]').innerText();
    const boneOptions = await page.locator('[data-testid=bone-select] option').count();
    const advancedBefore = await exportFrame('motion-advanced-before-bone-edit');
    await page.locator('[data-testid=bone-select]').selectOption('bone:head');
    const rotationInput = page.locator('[data-testid=bone-rotation-input]');
    const rotationValue = Number(await rotationInput.inputValue());
    await rotationInput.fill(String(rotationValue + 18));
    await rotationInput.dispatchEvent('change');
    await page.waitForTimeout(160);
    const advancedAfter = await exportFrame('motion-advanced-after-bone-edit');
    check(
      'Advanced controls show the existing bone hierarchy/editor and still edit the same rig',
      (await page.locator('[data-testid=advanced-timeline]').count()) === 1 &&
        boneOptions >= 10 &&
        /Hips/.test(hierarchyText) &&
        /Hand L/.test(hierarchyText) &&
        diffPixels(advancedBefore.image, advancedAfter.image) > 150,
      `${boneOptions} bones; ${diffPixels(advancedBefore.image, advancedAfter.image)} changed pixels after +18° bone edit`,
    );
    await shot('v011-motion-map-advanced.png');

    await setAdvancedMode(false);
    await page.waitForSelector('[data-testid=motion-handle-hand-l]');
    const afterModeSwitchHand = await handleDataset('motion-handle-hand-l');
    check(
      'returning to Artist mode hides bones again without converting or discarding Motion Profile data',
      (await page.locator('[data-testid=bone-hierarchy]').count()) === 0 &&
        (await page.locator('[data-testid=motion-handle-hand-l]').count()) === 1 &&
        afterModeSwitchHand.bendSign === -1 &&
        afterModeSwitchHand.stayInPlace === true,
      `bend=${afterModeSwitchHand.bendSign} planted=${afterModeSwitchHand.stayInPlace}`,
    );

    console.log('\n[6] Source immutability, settings search and route isolation');
    await page.locator('[data-testid=animation-settings-btn]').click();
    await page.waitForSelector('[data-testid=animation-settings-panel]');
    await page.locator('[data-testid=advanced-settings-search]').fill('weights');
    const filteredSettings = await page.locator('[data-testid=advanced-settings-list]').innerText();
    check(
      'Settings exposes searchable Advanced controls and the Artist return path',
      /weights/i.test(filteredSettings) &&
        !/timeline/i.test(filteredSettings) &&
        (await page.locator('[data-testid=return-artist-mode-btn]').isVisible()),
      filteredSettings.replace(/\s+/g, ' ').slice(0, 160),
    );
    await page.locator('[data-testid=animation-settings-close-btn]').click();
    check(
      'public synthetic fixture source hash remains unchanged after Motion Map workflow',
      sha256(readFileSync(fixturePath)) === fixtureSha,
      fixtureSha,
    );
    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid=titlebar]');
    check(
      'default Camera editor route remains intact and isolated from Animation Lab',
      (await page.locator('[data-testid=animation-workspace]').count()) === 0 &&
        (await page.locator('[data-testid=mode-camera]').count()) === 1,
    );
    check('no uncaught page errors during Motion Map artist workflow', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));

    evidence.summary = {
      total: checks.length,
      passed: checks.filter((item) => item.pass).length,
      failed: checks.filter((item) => !item.pass).length,
    };
    evidence.finishedAt = new Date().toISOString();
    evidence.artifacts = {
      project: relative(root, projectPath).replace(/\\/g, '/'),
      fixture: relative(root, fixturePath).replace(/\\/g, '/'),
    };
    writeFileSync(join(evDir, 'v011-motion-map-e2e.json'), JSON.stringify(evidence, null, 2) + '\n');
    console.log(`\nMotion Map artist E2E PASSED: ${evidence.summary.passed}/${evidence.summary.total} checks`);
  } finally {
    await browser.close();
    server?.kill();
  }
}

main().catch((error) => {
  console.error('\nMotion Map artist E2E FAILED:', error.message);
  const summary = {
    total: checks.length,
    passed: checks.filter((item) => item.pass).length,
    failed: checks.filter((item) => !item.pass).length,
  };
  console.error('Summary:', JSON.stringify(summary));
  try {
    writeFileSync(
      join(evDir, 'v011-motion-map-e2e.json'),
      JSON.stringify({ ...evidence, summary, finishedAt: new Date().toISOString(), error: error.message }, null, 2) + '\n',
    );
  } catch {
    // ignore evidence write failure during failure path
  }
  process.exit(1);
});
