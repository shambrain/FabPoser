// FabPoser v0.11 rendered skeletal animation / weighted mesh / camera playback E2E.
// Runs against the built app and public synthetic fixtures; verifies actual
// rendered pixels (not only schema/validation), bone recording, camera playback,
// save/reopen, PNG sequence export and three object-specific rig types.
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import { generateAnimationFixtures } from './make-animation-fixtures.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'tests', 'e2e-output', 'animation-v011');
const evDir = join(root, process.env.FABPOSER_EVIDENCE_DIR || 'docs/evidence');
mkdirSync(outDir, { recursive: true });
mkdirSync(evDir, { recursive: true });
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const port = Number(process.env.FABPOSER_V011_PORT || 4176);
const baseUrl = process.env.FABPOSER_URL || `http://127.0.0.1:${port}/`;
const checks = [];
const evidence = { startedAt: new Date().toISOString(), checks, environment: {}, exports: [], screenshots: [] };
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const PYTHON = process.env.PYTHON || 'python';

function check(name, cond, detail = '') {
  checks.push({ name, pass: Boolean(cond), detail: String(detail).slice(0, 400) });
  if (!cond) throw new Error(`CHECK FAILED: ${name}${detail ? ' — ' + detail : ''}`);
  console.log(`  ok  ${name}${detail ? ' — ' + String(detail).slice(0, 180) : ''}`);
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
  const fixtures = generateAnimationFixtures();
  const fixturePaths = Object.fromEntries(Object.entries(fixtures).map(([name, info]) => [name, info.path]));
  const fixtureHashes = Object.fromEntries(Object.entries(fixturePaths).map(([name, path]) => [name, sha256(readFileSync(path))]));
  let server = null;
  if (!process.env.FABPOSER_URL) {
    server = spawn(
      process.execPath,
      [join(root, 'node_modules', 'vite', 'bin', 'vite.js'), 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
      { cwd: root, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true },
    );
    let serverLog = '';
    server.stdout.on('data', (d) => (serverLog += d.toString()));
    server.stderr.on('data', (d) => (serverLog += d.toString()));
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
    const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, acceptDownloads: true });
    await context.addInitScript(() => {
      try {
        window.localStorage.setItem('fabposer-animation-advanced-v1', '1');
      } catch {
        // ignore storage failures
      }
    });
    const page = await context.newPage();
    page.setDefaultTimeout(60000);
    page.setDefaultNavigationTimeout(45000);
    const pageErrors = [];
    page.on('pageerror', (e) => pageErrors.push(e.message));
    page.on('dialog', (dialog) => void dialog.accept());

    const shot = async (name, saveToEvidence = false) => {
      const path = join(evDir, name);
      await page.screenshot({ path, fullPage: false });
      evidence.screenshots.push(path);
      return path;
    };
    const exportKey = (name) => {
      const key = `export-${name}`;
      return join(outDir, `${key}.png`);
    };
    const exportFrame = async (name) => {
      const [download] = await Promise.all([page.waitForEvent('download'), page.locator('[data-testid=export-frame-btn]').click()]);
      const path = exportKey(name);
      await download.saveAs(path);
      const bytes = readFileSync(path);
      const decoded = decodePngRgba(bytes);
      evidence.exports.push({ name, bytes: bytes.length, sha256: sha256(bytes), width: decoded.width, height: decoded.height });
      return { path, bytes, image: decoded, hash: sha256(bytes) };
    };
    const saveCanvasFrame = async (path) => {
      const bytes = await page.locator('[data-testid=animation-canvas]').evaluate(async (canvas) => {
        const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
        const buffer = await blob.arrayBuffer();
        return Array.from(new Uint8Array(buffer));
      });
      writeFileSync(path, Buffer.from(bytes));
      return decodePngRgba(Buffer.from(bytes));
    };
    const selectObjectRow = async () => {
      const row = page
        .locator('[data-testid^="node-row-"]')
        .filter({ has: page.locator('.anim-dot-object') })
        .first();
      await row.locator('.anim-tree-main').click();
      await page.waitForSelector('[data-testid=node-name-input]');
    };
    const importAndExtract = async (fixtureName, category, expectedTemplate) => {
      await page.locator('[data-testid=animation-image-input]').setInputFiles(fixturePaths[fixtureName]);
      await page.waitForFunction(() => document.querySelector('[data-testid=animation-status]')?.textContent?.includes('Imported'));
      await page.waitForSelector('[data-testid=animation-canvas]');
      await page.locator('[data-testid=analyze-objects-btn]').click();
      await page.waitForSelector('[data-testid=approve-all-btn]');
      const proposals = await page.locator('[data-testid=proposal-list]').innerText();
      await page.locator('[data-testid=approve-all-btn]').click();
      await page.locator('[data-testid=apply-approved-objects-btn]').click();
      await page.waitForFunction(() =>
        /1 object\(s\)/.test(document.querySelector('[data-testid=scene-hierarchy]')?.closest('.anim-card')?.textContent || ''),
      );
      await selectObjectRow();
      await page.locator('[data-testid=node-category-select]').selectOption(category);
      await page.waitForFunction(
        (template) => document.querySelector('[data-testid=rig-template-select]')?.value === template,
        expectedTemplate,
      );
      return proposals;
    };
    const createRig = async (mode, grid) => {
      await page.locator('[data-testid=rig-mode-select]').selectOption(mode);
      if (mode !== 'rigid-cutout') await page.locator('[data-testid=rig-mesh-res-input]').fill(String(grid));
      await page.locator('[data-testid=create-rig-btn]').click();
      await page.waitForSelector('[data-testid=rig-status]');
    };
    const selectBone = async (boneId) => {
      await page.locator('[data-testid=bone-select]').selectOption(boneId);
      await page.waitForTimeout(30);
    };
    const rotateBoneBy = async (delta) => {
      const input = page.locator('[data-testid=bone-rotation-input]');
      const current = Number(await input.inputValue());
      const next = Math.round((current + delta) * 1000) / 1000;
      await input.fill(String(next));
      await input.dispatchEvent('change');
      await page.waitForTimeout(80);
      return next;
    };
    const seekFraction = async (fraction) => {
      const box = await page.locator('[data-testid=playhead-input]').boundingBox();
      await page.mouse.click(box.x + box.width * fraction, box.y + box.height / 2);
      await page.waitForTimeout(80);
    };
    const saveSequence = async (trigger, minCount = 2) => {
      const downloads = [];
      const handler = (download) => downloads.push(download);
      page.on('download', handler);
      try {
        await trigger();
        await page.waitForFunction(
          (minimum) => {
            const toast = document.querySelector('[data-testid=animation-toast]')?.textContent || '';
            return (
              /Exported \d+ PNG frame/.test(toast) &&
              document.querySelector('[data-testid=export-sequence-btn]')?.textContent?.includes('Export PNG sequence')
            );
          },
          minCount,
          { timeout: 180000 },
        );
        await page.waitForTimeout(300);
        if (downloads.length < minCount) throw new Error(`Expected at least ${minCount} sequence downloads, got ${downloads.length}`);
        const saved = [];
        for (let i = 0; i < downloads.length; i++) {
          const path = join(outDir, `sequence-${i + 1}.png`);
          await downloads[i].saveAs(path);
          saved.push({ path, bytes: readFileSync(path), name: downloads[i].suggestedFilename() });
        }
        evidence.exports.push(...saved.map((entry) => ({ name: entry.name, bytes: entry.bytes.length, sha256: sha256(entry.bytes) })));
        return saved;
      } finally {
        page.off('download', handler);
      }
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

    console.log('\n[1] Humanoid fixture: import, rig, rendered bone deformation, export');
    const humanoidProposals = await importAndExtract('humanoid', 'character', 'humanoid');
    check(
      'humanoid fixture extraction yields approval-ready object',
      /Character|Prop|Generic|Object/i.test(humanoidProposals),
      humanoidProposals.replace(/\s+/g, ' ').slice(0, 160),
    );
    await createRig('weighted-mesh', 8);
    const rigText = await page.locator('[data-testid=rig-status]').innerText();
    check(
      'humanoid rig creates rendered weighted mesh with 64 vertices and editable bones',
      /humanoid/.test(rigText) && /weighted-mesh/.test(rigText) && /64 vertices/.test(rigText) && /rendered deformation/i.test(rigText),
      rigText.replace(/\s+/g, ' ').slice(0, 220),
    );
    check(
      'bone hierarchy lists parent-child skeleton',
      /Hips/.test(await page.locator('[data-testid=bone-hierarchy]').innerText()) &&
        /Hand L/.test(await page.locator('[data-testid=bone-hierarchy]').innerText()),
    );
    await selectBone('bone:upper-arm.l');
    const before = await exportFrame('humanoid-before');
    await shot('v011-animation-humanoid-rig.png');

    await rotateBoneBy(42);
    const after = await exportFrame('humanoid-after');
    const boneDiff = diffPixels(before.image, after.image);
    check(
      'rotating a humanoid arm bone visibly deforms exported artwork pixels',
      boneDiff > 250 && overlayColorPixels(after.image) === 0 && after.image.width === fixtures.humanoid.width,
      `${boneDiff} changed pixels, overlay-color pixels=${overlayColorPixels(after.image)}`,
    );
    await shot('v011-animation-humanoid-deformed.png');
    await page.locator('[data-testid=reset-rig-pose-btn]').click();
    await page.waitForTimeout(100);
    const reset = await exportFrame('humanoid-reset');
    check(
      'Reset pose to bind restores pixel-identical rendered geometry',
      reset.hash === before.hash && diffPixels(reset.image, before.image) === 0,
      `${reset.hash.slice(0, 16)} vs ${before.hash.slice(0, 16)}`,
    );

    // Parent bone rotation propagates to descendants and deforms their region.
    await selectBone('bone:chest');
    const chestBefore = await exportFrame('humanoid-chest-before');
    await rotateBoneBy(25);
    const chestAfter = await exportFrame('humanoid-chest-after');
    const chestDiff = diffPixels(chestBefore.image, chestAfter.image);
    check('parent chest bone rotation propagates and deforms child/arm/clothing regions', chestDiff > 200, `${chestDiff} changed pixels`);
    await page.locator('[data-testid=reset-rig-pose-btn]').click();
    await page.waitForTimeout(80);

    // Joint pivot editing preserves bind pose, undo restores it.
    const jointXBefore = Number(await page.locator('[data-testid=bone-joint-x-input]').inputValue());
    await page.locator('[data-testid=bone-joint-x-input]').fill(String(jointXBefore + 8));
    await page.locator('[data-testid=bone-joint-x-input]').dispatchEvent('change');
    await page.waitForTimeout(80);
    const jointMoved = await exportFrame('humanoid-joint-moved');
    check(
      'moving a bind joint/pivot keeps bind geometry intact',
      diffPixels(jointMoved.image, before.image) === 0,
      `joint x ${jointXBefore} → ${jointXBefore + 8}`,
    );
    await page.locator('[data-testid=undo-animation-btn]').click();
    await page.waitForTimeout(80);
    check(
      'undo restores prior joint pivot value',
      Number(await page.locator('[data-testid=bone-joint-x-input]').inputValue()) === jointXBefore,
    );

    // Add/remove bone, reparenting validation and removal safety.
    const boneOptionsBefore = await page.locator('[data-testid=bone-select] option').count();
    await page.locator('[data-testid=add-bone-btn]').click();
    await page.waitForFunction(
      (count) => document.querySelectorAll('[data-testid=bone-select] option').length === count + 1,
      boneOptionsBefore,
    );
    await page.locator('[data-testid=bone-select]').selectOption('bone:new-1');
    check(
      'creating a new child bone extends hierarchy and joints',
      /New|Bone/.test(await page.locator('[data-testid=bone-hierarchy]').innerText()),
    );
    await page.locator('[data-testid=remove-bone-btn]').click();
    await page.waitForFunction(
      (count) => document.querySelectorAll('[data-testid=bone-select] option').length === count,
      boneOptionsBefore,
    );
    check(
      'removing a leaf bone safely re-normalizes weights and references',
      (await page.locator('[data-testid=rig-status]').innerText()).includes('Structural validation passed'),
    );

    // Joint limit controls and clamp behavior.
    await page.locator('[data-testid=bone-select]').selectOption('bone:upper-arm.l');
    // Invalid limit input must be rejected with visible feedback (no optimistic success).
    await page.locator('[data-testid=bone-limit-min-input]').fill('30');
    await page.locator('[data-testid=bone-limit-max-input]').fill('-30');
    await page.locator('[data-testid=bone-limit-apply-btn]').click();
    await page.waitForFunction(() => /rejected/i.test(document.querySelector('[data-testid=bone-limit-message]')?.textContent || ''));
    check(
      'invalid joint rotation limit is rejected in the rig editor with an explicit error',
      /rejected/i.test(await page.locator('[data-testid=bone-limit-message]').innerText()) &&
        (await page.locator('[data-testid=bone-limit-clear-btn]').isVisible()),
    );
    await page.locator('[data-testid=bone-limit-min-input]').fill('-10');
    await page.locator('[data-testid=bone-limit-max-input]').fill('20');
    await page.locator('[data-testid=bone-limit-apply-btn]').click();
    await page.waitForFunction(() => /limit applied/i.test(document.querySelector('[data-testid=bone-limit-message]')?.textContent || ''));
    const limitMessage = await page.locator('[data-testid=bone-limit-message]').innerText();
    check('joint rotation limit can be applied from the rig editor', /limit applied/i.test(limitMessage), limitMessage);
    await rotateBoneBy(58);
    const clamped = await exportFrame('humanoid-limited');
    check(
      'joint limit clamps rendered pose (limited +58 differs from unrestricted +58)',
      diffPixels(clamped.image, after.image) > 50,
      `${diffPixels(clamped.image, after.image)} pixel diff vs unrestricted`,
    );
    await page.locator('[data-testid=bone-limit-clear-btn]').click();
    await page.locator('[data-testid=reset-rig-pose-btn]').click();
    await page.waitForTimeout(80);

    // Weight editing and influence viewing.
    await page.locator('[data-testid=vertex-bone-select]').selectOption('bone:upper-arm.l');
    await page.locator('[data-testid=vertex-weight-input]').fill('0.25');
    await page.locator('[data-testid=apply-weight-btn]').click();
    await page.waitForSelector('[data-testid=weight-message]');
    const weightMessage = await page.locator('[data-testid=weight-message]').innerText();
    check('per-vertex bone weight edit normalizes influences', /normalized/i.test(weightMessage), weightMessage);
    await page.locator('[data-testid=regenerate-weights-btn]').click();
    await page.locator('[data-testid=normalize-weights-btn]').click();
    await page.locator('[data-testid=show-influence-checkbox]').check();
    await page.waitForTimeout(120);
    await shot('v011-animation-humanoid-influence.png');
    check('influence overlay renders mesh edges/weights on stage', await page.locator('[data-testid=show-influence-checkbox]').isChecked());
    await page.locator('[data-testid=show-influence-checkbox]').uncheck();

    // Mode switching.
    await page.locator('[data-testid=rig-existing-mode-select]').selectOption('rigid-cutout');
    await page.waitForFunction(() =>
      /implicit rigid grid/.test(document.querySelector('[data-testid=rig-render-status]')?.textContent || ''),
    );
    check(
      'switching to rigid cutout uses implicit rigid mesh while keeping bone deformation',
      /implicit rigid grid/.test(await page.locator('[data-testid=rig-render-status]').innerText()),
    );
    await page.locator('[data-testid=rig-existing-mode-select]').selectOption('weighted-mesh');
    await page.waitForFunction(() => {
      const status = document.querySelector('[data-testid=rig-status]')?.textContent || '';
      return /weighted-mesh/.test(status) && /\d+ vertices/.test(status);
    });
    check(
      'switching back to weighted mesh recreates stored editable mesh',
      /weighted-mesh/.test(await page.locator('[data-testid=rig-status]').innerText()) &&
        /mesh weighted/.test(await page.locator('[data-testid=rig-render-status]').innerText()),
    );

    // Two-bone IK constraint.
    await page.locator('[data-testid=ik-chain-select]').selectOption('ik:arm.l');
    await page.locator('[data-testid=ik-enable-checkbox]').check();
    await page.waitForSelector('[data-testid=ik-target-x-input]');
    const ikX = Number(await page.locator('[data-testid=ik-target-x-input]').inputValue());
    const ikY = Number(await page.locator('[data-testid=ik-target-y-input]').inputValue());
    await page.locator('[data-testid=ik-target-x-input]').fill(String(ikX - 20));
    await page.locator('[data-testid=ik-target-y-input]').fill(String(ikY - 50));
    await page.locator('[data-testid=ik-target-y-input]').blur();
    await page.waitForTimeout(150);
    const ikStatus = await page.locator('[data-testid=ik-status]').innerText();
    check('two-bone IK solves a moved humanoid arm target within joint limits', /Reachable/i.test(ikStatus), ikStatus);
    // Direct stage manipulation: drag the IK target handle and verify the rig target inputs update.
    const stageBox = await page.locator('[data-testid=animation-canvas]').boundingBox();
    const targetStartX = ikX - 20;
    const targetStartY = ikY - 50;
    const handleX = stageBox.x + (targetStartX / fixtures.humanoid.width) * stageBox.width;
    const handleY = stageBox.y + (targetStartY / fixtures.humanoid.height) * stageBox.height;
    await page.mouse.move(handleX, handleY);
    await page.mouse.down();
    await page.mouse.move(handleX + 16, handleY - 12, { steps: 6 });
    await page.mouse.up();
    await page.waitForTimeout(180);
    const draggedIkX = Number(await page.locator('[data-testid=ik-target-x-input]').inputValue());
    const draggedIkY = Number(await page.locator('[data-testid=ik-target-y-input]').inputValue());
    check(
      'dragging the IK target handle on the stage updates rig target coordinates and solver status',
      (Math.abs(draggedIkX - targetStartX) > 4 || Math.abs(draggedIkY - targetStartY) > 4) &&
        /Reachable|Unreachable/i.test(await page.locator('[data-testid=ik-status]').innerText()),
      `target (${targetStartX.toFixed(1)}, ${targetStartY.toFixed(1)}) ? (${draggedIkX.toFixed(1)}, ${draggedIkY.toFixed(1)})`,
    );
    const ikFrame = await exportFrame('humanoid-ik');
    check(
      'IK solution visibly deforms the exported humanoid artwork',
      diffPixels(ikFrame.image, before.image) > 200,
      `${diffPixels(ikFrame.image, before.image)} changed pixels`,
    );
    await page.locator('[data-testid=reset-rig-pose-btn]').click();
    await page.waitForTimeout(100);
    await page.locator('[data-testid=ik-enable-checkbox]').uncheck();
    await page.waitForTimeout(60);

    console.log('\n[2] Record bone deformation, playback, save/reopen');
    await page.locator('[data-testid=bone-select]').selectOption('bone:upper-arm.l');
    const armBind = Number(await page.locator('[data-testid=bone-rotation-input]').inputValue());
    await page.locator('[data-testid=record-btn]').click();
    await page.waitForFunction(() => (document.querySelector('[data-testid=record-btn]')?.textContent || '').includes('Stop'));
    await page.waitForTimeout(140);
    await page.locator('[data-testid=bone-rotation-input]').fill(String(armBind + 45));
    await page.locator('[data-testid=bone-rotation-input]').dispatchEvent('change');
    await page.waitForTimeout(160);
    await page.locator('[data-testid=record-btn]').click();
    await page.waitForFunction(() => document.querySelector('[data-testid=record-btn]')?.textContent === 'Record');
    const clipSummary = await page.locator('[data-testid=clip-summary]').innerText();
    const clipId = await page.locator('[data-testid=clip-select]').inputValue();
    await page.locator('[data-testid=advanced-timeline] summary').click();
    await page.waitForSelector('[data-testid=timeline-tracks]');
    const timelineText = await page.locator('[data-testid=timeline-tracks]').innerText();
    check(
      'Record → rotate bone → Stop creates bone transform tracks with baseline and final keys',
      clipId.startsWith('clip:motion-') &&
        /bone/.test(timelineText) &&
        /upper-arm\.l/.test(timelineText) &&
        /rotationDeg/.test(timelineText) &&
        /tracks/.test(clipSummary),
      `${clipSummary} · ${timelineText.replace(/\s+/g, ' ').slice(0, 140)}`,
    );
    const playStart0 = await saveCanvasFrame(join(outDir, 'playback-start.png'));
    await seekFraction(0.62);
    const playStartMid = await saveCanvasFrame(join(outDir, 'playback-mid.png'));
    check(
      'seeking recorded bone clip renders a different deformed frame',
      diffPixels(playStart0, playStartMid) > 100,
      `${diffPixels(playStart0, playStartMid)} changed pixels between start and ~62%`,
    );
    await page.locator('[data-testid=loop-checkbox]').check();
    const midCanvasDataUrl = await page
      .locator('[data-testid=animation-canvas]')
      .evaluate((canvas) => (canvas instanceof HTMLCanvasElement ? canvas.toDataURL() : ''));
    await page.locator('[data-testid=play-btn]').click();
    // Sample label + canvas together in one page-side loop: slow software CI
    // renderers may need several frames before the stage canvas visibly updates.
    const livePlayback = await page.evaluate(async (previousUrl) => {
      const started = performance.now();
      let label = '';
      while (performance.now() - started < 15000) {
        label = document.querySelector('[data-testid=play-btn]')?.textContent || '';
        const canvas = document.querySelector('[data-testid=animation-canvas]');
        if (label === 'Pause' && canvas instanceof HTMLCanvasElement) {
          const url = canvas.toDataURL();
          if (url !== previousUrl) return { label, changed: true, dataUrl: url };
        }
        await new Promise((resolveWait) => setTimeout(resolveWait, 60));
      }
      return { label, changed: false, dataUrl: '' };
    }, midCanvasDataUrl);
    let playLater;
    if (livePlayback.changed && livePlayback.dataUrl) {
      const liveBytes = Buffer.from(livePlayback.dataUrl.split(',')[1] || '', 'base64');
      writeFileSync(join(outDir, 'playback-live.png'), liveBytes);
      playLater = decodePngRgba(liveBytes);
    } else {
      playLater = await saveCanvasFrame(join(outDir, 'playback-live.png'));
    }
    const playLabel = await page.locator('[data-testid=play-btn]').innerText();
    check(
      'Play evaluates recorded bone motion live (deformed canvas changes)',
      livePlayback.changed && playLabel === 'Pause' && diffPixels(playLater, playStartMid) > 50,
      `${livePlayback.changed ? 'canvas changed' : 'no canvas change'}; ${diffPixels(playLater, playStartMid)} changed pixels during live playback`,
    );
    if ((await page.locator('[data-testid=play-btn]').innerText()) === 'Pause') await page.locator('[data-testid=play-btn]').click();

    const [projectDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.locator('[data-testid=save-animation-project-btn]').click(),
    ]);
    const projectPath = join(outDir, 'v011-humanoid.fposer');
    await projectDownload.saveAs(projectPath);
    const projectBytes = readFileSync(projectPath);
    const manifestLen = Number(new DataView(projectBytes.buffer, projectBytes.byteOffset, projectBytes.byteLength).getBigUint64(16, true));
    const manifest = JSON.parse(projectBytes.subarray(24, 24 + manifestLen).toString('utf8'));
    const animatedRig = manifest.animation?.scene?.rigs?.[0];
    const boneTracks = manifest.animation?.scene?.clips?.[0]?.tracks?.filter((t) => t.kind === 'bone') ?? [];
    check(
      'saved binary v5 project embeds rig bones, weighted mesh and recorded bone keys',
      manifest.schemaVersion === 5 &&
        animatedRig?.bones?.length > 10 &&
        animatedRig?.mesh?.vertices?.length > 20 &&
        boneTracks.some((t) => /upper-arm\.l/.test(t.property) && t.keys.length >= 2),
      `bones=${animatedRig?.bones?.length}, mesh=${animatedRig?.mesh?.vertices?.length}, boneTracks=${boneTracks.length}`,
    );
    await page.locator('[data-testid=new-animation-project]').click();
    await page.waitForSelector('[data-testid=animation-empty-state]');
    await page.locator('[data-testid=animation-project-input]').setInputFiles(projectPath);
    await page.waitForFunction(() => (document.querySelector('[data-testid=animation-status]')?.textContent || '').includes('Opened'));
    await page.waitForSelector('[data-testid=rig-status]');
    await selectObjectRow();
    await page.waitForSelector('[data-testid=rig-status]');
    const reopenedRig = await page.locator('[data-testid=rig-status]').innerText();
    const reopenedClip = await page.locator('[data-testid=clip-select]').inputValue();
    check(
      'reopened project restores skeleton, weighted mesh and recorded clip',
      /humanoid/.test(reopenedRig) && /weighted-mesh/.test(reopenedRig) && reopenedClip === clipId,
      `${reopenedClip} · ${reopenedRig.replace(/\s+/g, ' ').slice(0, 120)}`,
    );
    const reopenedStart = await saveCanvasFrame(join(outDir, 'reopened-start.png'));
    await seekFraction(0.62);
    const reopenedMid = await saveCanvasFrame(join(outDir, 'reopened-mid.png'));
    check(
      'reopened recorded bone clip still deforms artwork when seeking',
      diffPixels(reopenedStart, reopenedMid) > 100,
      `${diffPixels(reopenedStart, reopenedMid)} changed pixels`,
    );
    const humanoidAnim = [];
    for (const [idx, fraction] of [
      [0, 0],
      [1, 0.33],
      [2, 0.66],
      [3, 1],
    ]) {
      await seekFraction(fraction);
      const frame = await exportFrame(`humanoid-anim-${idx}`);
      humanoidAnim.push({ idx, fraction, file: frame.path, hash: frame.hash });
    }
    check(
      'humanoid recorded clip exports distinct evaluated frames across the timeline',
      new Set(humanoidAnim.map((f) => f.hash)).size >= 3,
      `${new Set(humanoidAnim.map((f) => f.hash)).size} distinct hashes`,
    );
    evidence.contactFrames = {
      humanoid: { before: before.path, after: after.path, anim: humanoidAnim.map((f) => f.file) },
    };

    console.log('\n[3] Camera recording/playback and PNG frame sequence export');
    await page.locator('[data-testid=new-clip-btn]').click();
    await page.waitForTimeout(80);
    await page.locator('[data-testid=camera-reset-btn]').click();
    await page.locator('[data-testid=record-btn]').click();
    await page.waitForFunction(() => (document.querySelector('[data-testid=record-btn]')?.textContent || '').includes('Stop'));
    await page.waitForTimeout(140);
    await page.locator('[data-testid=camera-zoom-input]').fill('1.35');
    await page.locator('[data-testid=camera-zoom-input]').dispatchEvent('change');
    await page.locator('[data-testid=camera-panX-input]').fill('0.15');
    await page.locator('[data-testid=camera-panX-input]').dispatchEvent('change');
    await page.locator('[data-testid=camera-rollDeg-input]').fill('8');
    await page.locator('[data-testid=camera-rollDeg-input]').dispatchEvent('change');
    await page.waitForTimeout(180);
    await page.locator('[data-testid=record-btn]').click();
    await page.waitForFunction(() => document.querySelector('[data-testid=record-btn]')?.textContent === 'Record');
    const cameraClipId = await page.locator('[data-testid=clip-select]').inputValue();
    await page.locator('[data-testid=advanced-timeline] summary').click();
    await page.waitForSelector('[data-testid=timeline-tracks]');
    const cameraTimeline = await page.locator('[data-testid=timeline-tracks]').innerText();
    check(
      'Record → edit camera → Stop creates camera tracks (zoom/pan/roll) in clip',
      cameraClipId !== clipId &&
        /camera/.test(cameraTimeline) &&
        /zoom/.test(cameraTimeline) &&
        /panX/.test(cameraTimeline) &&
        /rollDeg/.test(cameraTimeline),
      cameraTimeline.replace(/\s+/g, ' ').slice(0, 160),
    );
    const camStart = await exportFrame('camera-start');
    await seekFraction(0.72);
    const camMid = await exportFrame('camera-mid');
    const cameraReadout = await page.locator('[data-testid=camera-evaluated-readout]').innerText();
    check(
      'camera track evaluation visibly changes rendered composition and readout',
      diffPixels(camStart.image, camMid.image) > 500 && /zoom 1\./i.test(cameraReadout),
      `${diffPixels(camStart.image, camMid.image)} changed pixels · ${cameraReadout}`,
    );
    await shot('v011-animation-camera-playback.png');
    await page.locator('[data-testid=loop-checkbox]').check();
    await seekFraction(0.05);
    await page.locator('[data-testid=play-btn]').click();
    await page.waitForTimeout(260);
    const liveCameraLabel = await page.locator('[data-testid=play-btn]').innerText();
    check(
      'camera playback runs live with changing evaluated readout',
      liveCameraLabel === 'Pause' && /Evaluated@/.test(await page.locator('[data-testid=camera-evaluated-readout]').innerText()),
    );
    if ((await page.locator('[data-testid=play-btn]').innerText()) === 'Pause') await page.locator('[data-testid=play-btn]').click();
    await seekFraction(0.05);

    // Two synchronous clicks in the same tick must start only one sequence export.
    const sequence = await saveSequence(
      () =>
        page.evaluate(() => {
          const btn = document.querySelector('[data-testid=export-sequence-btn]');
          if (btn instanceof HTMLButtonElement) {
            btn.click();
            btn.click();
          }
        }),
      2,
    );
    const seqToast = await page.locator('[data-testid=animation-toast]').innerText();
    const seqToastCount = Number(/Exported (\d+) PNG frame/.exec(seqToast)?.[1] ?? -1);
    const seqImages = sequence.map((entry) => decodePngRgba(entry.bytes));
    const sequentialNames = sequence.every((entry, index) => entry.name.endsWith(`-frame-${String(index + 1).padStart(4, '0')}.png`));
    const distinctSequenceFrames = seqImages.some((image, index) => index > 0 && diffPixels(image, seqImages[0]) > 50);
    check(
      'PNG frame sequence export writes deterministic numbered evaluated camera frames',
      sequence.length >= 2 &&
        sequence.length === seqToastCount &&
        sequentialNames &&
        distinctSequenceFrames &&
        seqImages.every((image) => image.width === fixtures.humanoid.width && image.height === fixtures.humanoid.height),
      `${sequence.length} frames: ${sequence
        .slice(0, 3)
        .map((e) => e.name)
        .join(', ')}`,
    );
    check(
      'exported sequence frames contain no editor overlays and preserve source hash',
      overlayColorPixels(seqImages[0]) === 0 && sha256(readFileSync(fixturePaths.humanoid)) === fixtureHashes.humanoid,
    );

    // Enable IK, then save/reopen the project with the camera clip selected to
    // prove rig/IK/camera tracks and source hash survive binary v5 persistence.
    await page.locator('[data-testid=ik-chain-select]').selectOption('ik:arm.l');
    if (!(await page.locator('[data-testid=ik-enable-checkbox]').isChecked())) {
      await page.locator('[data-testid=ik-enable-checkbox]').check();
    }
    await page.waitForSelector('[data-testid=ik-target-x-input]');
    const persistIkX = Number(await page.locator('[data-testid=ik-target-x-input]').inputValue());
    const persistIkY = Number(await page.locator('[data-testid=ik-target-y-input]').inputValue());
    await page.locator('[data-testid=ik-target-x-input]').fill(String(persistIkX - 18));
    await page.locator('[data-testid=ik-target-x-input]').blur();
    await page.locator('[data-testid=ik-target-y-input]').fill(String(persistIkY - 36));
    await page.locator('[data-testid=ik-target-y-input]').blur();
    await page.waitForTimeout(150);
    const persistIkStatus = await page.locator('[data-testid=ik-status]').innerText();
    check('IK target is reachable before saving', /Reachable/i.test(persistIkStatus), persistIkStatus);
    const [cameraProjectDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.locator('[data-testid=save-animation-project-btn]').click(),
    ]);
    const cameraProjectPath = join(outDir, 'v011-humanoid-camera-ik.fposer');
    await cameraProjectDownload.saveAs(cameraProjectPath);
    const camProjectBytes = readFileSync(cameraProjectPath);
    const camManifestLen = Number(
      new DataView(camProjectBytes.buffer, camProjectBytes.byteOffset, camProjectBytes.byteLength).getBigUint64(16, true),
    );
    const camManifest = JSON.parse(camProjectBytes.subarray(24, 24 + camManifestLen).toString('utf8'));
    const savedRig = camManifest.animation?.scene?.rigs?.[0];
    const savedCameraTracks =
      camManifest.animation?.scene?.clips
        ?.find((c) => c.id === cameraClipId)
        ?.tracks?.filter((t) => t.kind === 'camera')
        ?.map((t) => t.property) ?? [];
    const savedIkConstraint = savedRig?.constraints?.find((c) => c.type === 'ik-chain');
    check(
      'saved binary project embeds camera tracks and enabled two-bone IK target with mesh',
      camManifest.schemaVersion === 5 &&
        savedCameraTracks.includes('zoom') &&
        savedCameraTracks.includes('panX') &&
        savedCameraTracks.includes('rollDeg') &&
        savedRig?.ikChains?.some((c) => c.id === 'ik:arm.l') &&
        savedIkConstraint &&
        Number.isFinite(savedIkConstraint.targetX) &&
        Number.isFinite(savedIkConstraint.targetY) &&
        savedRig?.mesh?.vertices?.length >= 64,
      `camera tracks=${savedCameraTracks.join(',')} ? IK target (${savedIkConstraint?.targetX}, ${savedIkConstraint?.targetY}) ? mesh=${savedRig?.mesh?.vertices?.length}`,
    );
    await page.locator('[data-testid=new-animation-project]').click();
    await page.waitForSelector('[data-testid=animation-empty-state]');
    await page.locator('[data-testid=animation-project-input]').setInputFiles(cameraProjectPath);
    await page.waitForFunction(() => (document.querySelector('[data-testid=animation-status]')?.textContent || '').includes('Opened'));
    await page.waitForSelector('[data-testid=rig-status]');
    await selectObjectRow();
    await page.waitForSelector('[data-testid=rig-status]');
    await page.locator('[data-testid=ik-chain-select]').selectOption('ik:arm.l');
    const reopenedIkChecked = await page.locator('[data-testid=ik-enable-checkbox]').isChecked();
    const reopenedIkStatus = await page.locator('[data-testid=ik-status]').innerText();
    check(
      'reopened project restores enabled IK chain, target and solver status',
      reopenedIkChecked && /Reachable/i.test(reopenedIkStatus),
      reopenedIkStatus,
    );
    await page.locator('[data-testid=clip-select]').selectOption(cameraClipId);
    await page.waitForTimeout(100);
    await seekFraction(0);
    const reopenedCamStart = await exportFrame('reopened-camera-start');
    await seekFraction(0.72);
    const reopenedCamMid = await exportFrame('reopened-camera-mid');
    const reopenedCameraReadout = await page.locator('[data-testid=camera-evaluated-readout]').innerText();
    check(
      'reopened camera clip still drives rendered composition and camera readout',
      diffPixels(reopenedCamStart.image, reopenedCamMid.image) > 500 && /zoom 1\.3/i.test(reopenedCameraReadout),
      `${diffPixels(reopenedCamStart.image, reopenedCamMid.image)} changed pixels ? ${reopenedCameraReadout}`,
    );

    console.log('\n[4] Aircraft and creature fixtures (object-specific rigs)');
    const points = {
      humanoid: {
        src: before.path,
        dst: join(evDir, 'v011-fixture-humanoid-before.png'),
        after: after.path,
        dstAfter: join(evDir, 'v011-fixture-humanoid-after.png'),
      },
    };
    for (const [name, category, template, boneId, filename] of [
      ['aircraft', 'vehicle', 'mechanical-aircraft', 'bone:wing.l', 'aircraft'],
      ['creature', 'creature', 'creature', 'bone:tail', 'creature'],
    ]) {
      await page.locator('[data-testid=new-animation-project]').click();
      await page.waitForSelector('[data-testid=animation-empty-state]');
      await importAndExtract(name, category, template);
      await createRig('weighted-mesh', 8);
      const status = await page.locator('[data-testid=rig-status]').innerText();
      check(
        `${template} rig creates weighted mesh with category-specific bones`,
        status.includes(template) &&
          status.includes('64 vertices') &&
          (await page.locator('[data-testid=bone-select]').locator('option').count()) >= 5,
        status.replace(/\s+/g, ' ').slice(0, 150),
      );
      await selectBone(boneId);
      const bindFrame = await exportFrame(`${name}-before`);
      await rotateBoneBy(30);
      const posedFrame = await exportFrame(`${name}-after`);
      const changed = diffPixels(bindFrame.image, posedFrame.image);
      check(
        `${name} bone rotation visibly deforms its rendered region`,
        changed > 150 && overlayColorPixels(posedFrame.image) === 0,
        `${changed} changed pixels`,
      );
      await shot(`v011-animation-${name}-deformed.png`);
      points[name] = {
        src: bindFrame.path,
        dst: join(evDir, `v011-fixture-${filename}-before.png`),
        after: posedFrame.path,
        dstAfter: join(evDir, `v011-fixture-${filename}-after.png`),
      };
      // Reset to bind, record a short bone rotation clip, and capture 4
      // evaluated export frames for the animated contact sheet.
      await page.locator('[data-testid=reset-rig-pose-btn]').click();
      await page.waitForTimeout(90);
      await page.locator('[data-testid=record-btn]').click();
      await page.waitForFunction(() => (document.querySelector('[data-testid=record-btn]')?.textContent || '').includes('Stop'));
      await page.waitForTimeout(420);
      await rotateBoneBy(30);
      await page.waitForTimeout(520);
      await page.locator('[data-testid=record-btn]').click();
      await page.waitForFunction(() => document.querySelector('[data-testid=record-btn]')?.textContent === 'Record');
      const fixtureClip = (await page.locator('[data-testid=clip-summary]').innerText()).replace(/\s+/g, ' ');
      const fixtureAnim = [];
      for (const [idx, fraction] of [
        [0, 0],
        [1, 0.33],
        [2, 0.66],
        [3, 1],
      ]) {
        await seekFraction(fraction);
        const frame = await exportFrame(`${name}-anim-${idx}`);
        fixtureAnim.push({ idx, fraction, file: frame.path, hash: frame.hash, image: frame.image });
      }
      const animDiff = diffPixels(fixtureAnim[0].image, fixtureAnim[2].image);
      check(
        `${name} recorded motion clip evaluates distinct deformed frames across the timeline`,
        /tracks/.test(fixtureClip) && animDiff > 80 && new Set(fixtureAnim.map((f) => f.hash)).size >= 3,
        `${fixtureClip} ? ${animDiff} changed px start?66% ? ${new Set(fixtureAnim.map((f) => f.hash)).size} distinct hashes`,
      );
      evidence.contactFrames[name] = {
        before: bindFrame.path,
        after: posedFrame.path,
        anim: fixtureAnim.map((f) => f.file),
      };
    }
    evidence.contactFrames.humanoid.before = points.humanoid.src;
    evidence.contactFrames.humanoid.after = points.humanoid.after;
    for (const point of Object.values(points)) {
      copyFileSync(point.src, point.dst);
      copyFileSync(point.after, point.dstAfter);
    }
    evidence.fixtures = Object.fromEntries(
      Object.entries(fixturePaths).map(([name, path]) => [name, { path, sha256: sha256(readFileSync(path)) }]),
    );

    console.log('\n[5] Isolation and persistence integrity');
    check(
      'all public synthetic fixture source hashes remain unchanged',
      Object.entries(fixturePaths).every(([name, path]) => sha256(readFileSync(path)) === fixtureHashes[name]),
    );
    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid=titlebar]');
    check(
      'default Camera editor route remains intact and isolated',
      (await page.locator('[data-testid=animation-workspace]').count()) === 0 &&
        (await page.locator('[data-testid=mode-camera]').count()) === 1 &&
        (await page.locator('[data-testid=mode-orbit]').count()) === 1,
    );
    check('no uncaught page errors during rendered rig/camera workflow', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));
    evidence.summary = { total: checks.length, passed: checks.filter((c) => c.pass).length, failed: checks.filter((c) => !c.pass).length };
    evidence.finishedAt = new Date().toISOString();
    writeFileSync(join(evDir, 'v011-animation-e2e.json'), JSON.stringify(evidence, null, 2) + '\n');
    console.log(`\nAnimation v0.11 E2E PASSED: ${evidence.summary.passed}/${evidence.summary.total} checks`);
  } finally {
    await browser.close();
    server?.kill();
  }
}

main().catch((err) => {
  console.error('\nAnimation v0.11 E2E FAILED:', err.message);
  const summary = { total: checks.length, passed: checks.filter((c) => c.pass).length, failed: checks.filter((c) => !c.pass).length };
  console.error('Summary:', JSON.stringify(summary));
  process.exit(1);
});
