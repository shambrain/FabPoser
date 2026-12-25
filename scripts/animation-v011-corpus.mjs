// FabPoser v0.11 private-corpus rendered deformation inspection.
// Runs the built Animation Lab in a real browser against private FposerLabs
// artwork, writes ONLY below FposerLabs/Reports/v011-corpus, and verifies the
// private source bytes/hashes stay unchanged. Never commits private artwork.
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'FposerLabs', 'Reports', 'v011-corpus');
mkdirSync(outDir, { recursive: true });
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const port = Number(process.env.FABPOSER_V011_CORPUS_PORT || 4177);
const baseUrl = process.env.FABPOSER_URL || `http://127.0.0.1:${port}/`;
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const report = {
  startedAt: new Date().toISOString(),
  kind: 'fabposer-v011-private-corpus-deformation',
  scopeNote:
    'Private FposerLabs artwork inspected locally in the built Animation Lab. Outputs stay under ignored FposerLabs/Reports/v011-corpus; no private artwork is copied into Git.',
  environment: {},
  assets: [],
  checks: [],
};
const checks = report.checks;
function check(name, cond, detail = '') {
  checks.push({ name, pass: Boolean(cond), detail: String(detail).slice(0, 500) });
  if (!cond) throw new Error(`CHECK FAILED: ${name}${detail ? ' — ' + detail : ''}`);
  console.log(`  ok  ${name}${detail ? ' — ' + String(detail).slice(0, 200) : ''}`);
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

function alphaStats(image) {
  let transparent = 0;
  let opaque = 0;
  let partial = 0;
  for (let i = 3; i < image.rgba.length; i += 4) {
    const a = image.rgba[i];
    if (a === 0) transparent++;
    else if (a === 255) opaque++;
    else partial++;
  }
  return { transparent, opaque, partial };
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

const ASSETS = [
  {
    name: 'champ',
    label: 'Private character illustration (opaque white backdrop, keyed in-app)',
    relPath: 'champ.png',
    keyed: true,
    previewClick: 'corner',
    category: 'character',
    template: 'humanoid',
    boneId: 'bone:upper-arm.l',
    rotationDelta: 34,
    expectedKey: '#ffffff',
  },
  {
    name: 'tempjet',
    label: 'Private mechanical/aircraft illustration (existing alpha)',
    relPath: 'tempjet.png',
    keyed: false,
    category: 'vehicle',
    template: 'mechanical-aircraft',
    boneId: 'bone:wing.l',
    rotationDelta: 24,
  },
];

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

let browser;
try {
  browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist'] });
  const context = await browser.newContext({ viewport: { width: 1720, height: 1080 }, acceptDownloads: true });
  await context.addInitScript(() => {
    try {
      window.localStorage.setItem('fabposer-animation-advanced-v1', '1');
    } catch {
      // ignore storage failures
    }
  });
  const page = await context.newPage();
  page.setDefaultTimeout(45000);
  page.on('dialog', (dialog) => void dialog.accept());
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));

  await page.goto(`${baseUrl}?workspace=animation`, { waitUntil: 'networkidle' });
  report.environment = await page.evaluate(() => {
    const c = document.createElement('canvas');
    const gl = c.getContext('webgl2') || c.getContext('webgl');
    const ext = gl && gl.getExtension('WEBGL_debug_renderer_info');
    return {
      userAgent: navigator.userAgent,
      glRenderer: gl && ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'unknown',
      webgpu: typeof navigator.gpu !== 'undefined',
      memoryLimitMb: performance.memory ? Math.round(performance.memory.jsHeapSizeLimit / (1024 * 1024)) : null,
    };
  });

  const setRange = async (selector, value) => {
    await page.locator(selector).evaluate((el, v) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(el, String(v));
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }, value);
  };
  const exportFrame = async (filename) => {
    const [download] = await Promise.all([page.waitForEvent('download'), page.locator('[data-testid=export-frame-btn]').click()]);
    const path = join(outDir, filename);
    await download.saveAs(path);
    const bytes = readFileSync(path);
    const image = decodePngRgba(bytes);
    return {
      path,
      relPath: relative(root, path).replace(/\\/g, '/'),
      bytes: bytes.length,
      sha256: sha256(bytes),
      width: image.width,
      height: image.height,
      image,
    };
  };

  for (const asset of ASSETS) {
    console.log(`\n[${asset.name}] ${asset.label}`);
    const sourcePath = join(root, 'FposerLabs', asset.relPath);
    if (!existsSync(sourcePath)) throw new Error(`Missing private asset: ${sourcePath}`);
    const sourceBytesBefore = readFileSync(sourcePath);
    const sourceShaBefore = sha256(sourceBytesBefore);
    const entry = {
      name: asset.name,
      relativePath: `FposerLabs/${asset.relPath}`,
      sourceSha256Before: sourceShaBefore,
      sourceBytes: sourceBytesBefore.length,
      label: asset.label,
      keyedInApp: asset.keyed,
      exports: [],
      screenshots: [],
    };
    report.assets.push(entry);

    await page.locator('[data-testid=new-animation-project]').click();
    await page.waitForSelector('[data-testid=animation-empty-state]');
    await page.locator('[data-testid=animation-image-input]').setInputFiles(sourcePath);
    await page.waitForFunction(() => document.querySelector('[data-testid=animation-status]')?.textContent?.includes('Imported'));
    await page.waitForSelector('[data-testid=animation-canvas]');
    entry.importStatus = await page.locator('[data-testid=animation-status]').innerText();

    if (asset.keyed) {
      const preview = page.locator('[data-testid=animation-source-preview]');
      const box = await preview.boundingBox();
      await page.mouse.click(box.x + 4, box.y + 4);
      await page.waitForFunction(() => document.querySelector('[data-testid=key-enabled-checkbox]')?.checked === true);
      entry.sampledKey = await page.locator('[data-testid=key-color-input]').inputValue();
      await setRange('[data-testid=key-tolerance-input]', 0.08);
      await setRange('[data-testid=key-softness-input]', 0.04);
      await page.locator('[data-testid=hole-radius-input]').fill('64');
      await page.locator('[data-testid=preview-mode-after]').click();
      await page.waitForTimeout(250);
      check(
        `${asset.name} white backdrop sampled and alpha key enabled without modifying source`,
        entry.sampledKey.toLowerCase() === asset.expectedKey && (await page.locator('[data-testid=key-enabled-checkbox]').isChecked()),
        entry.sampledKey,
      );
    }

    await page.locator('[data-testid=analyze-objects-btn]').click();
    await page.waitForSelector('[data-testid=proposal-list]');
    const proposalCount = await page.locator('[data-testid^="proposal-proposal:"]').count();
    const metrics = await page.locator('[data-testid=extraction-metrics]').innerText();
    entry.extraction = { proposalCount, metrics: metrics.replace(/\s+/g, ' ').slice(0, 300) };
    console.log(`  proposals=${proposalCount} · ${entry.extraction.metrics}`);
    check(`${asset.name} extraction yields at least one approvable object proposal`, proposalCount >= 1, metrics.slice(0, 160));
    await page.locator('[data-testid=approve-all-btn]').click();
    await page.locator('[data-testid=apply-approved-objects-btn]').click();
    await page.waitForFunction(() =>
      (document.querySelector('[data-testid=scene-hierarchy]')?.closest('.anim-card')?.textContent || '').includes('object(s)'),
    );

    // Hide the reconstructed background plate so exported frames are transparent
    // and isolate the rigged foreground artwork for visual inspection.
    const bgRow = page.locator('[data-testid^="node-row-"]').filter({ hasText: 'Reconstructed background' }).first();
    if ((await bgRow.count()) > 0) {
      await bgRow.locator('[data-testid^="toggle-visible-"]').click();
      await page.waitForTimeout(150);
    }

    // Select the largest/first foreground object row.
    const rows = page.locator('[data-testid^="node-row-"]').filter({ has: page.locator('.anim-dot-object') });
    const rowCount = await rows.count();
    if (rowCount === 0) throw new Error('No derived object row after extraction');
    await rows.first().locator('.anim-tree-main').click();
    await page.waitForSelector('[data-testid=node-name-input]');
    entry.objectRows = rowCount;
    const categoryValue = asset.category;
    await page.locator('[data-testid=node-category-select]').selectOption(categoryValue);
    await page.waitForFunction((t) => document.querySelector('[data-testid=rig-template-select]')?.value === t, asset.template);

    const t0 = performance.now();
    await page.locator('[data-testid=rig-mode-select]').selectOption('weighted-mesh');
    await page.locator('[data-testid=rig-mesh-res-input]').fill('8');
    await page.locator('[data-testid=create-rig-btn]').click();
    await page.waitForSelector('[data-testid=rig-status]');
    const rigCreateMs = Number((performance.now() - t0).toFixed(2));
    const rigText = (await page.locator('[data-testid=rig-status]').innerText()).replace(/\s+/g, ' ');
    entry.rig = {
      template: asset.template,
      mode: 'weighted-mesh',
      meshResolution: 8,
      createMsIncludingSettle: rigCreateMs,
      statusText: rigText,
    };
    console.log(`  rig created in ${rigCreateMs} ms · ${rigText.slice(0, 150)}`);
    check(
      `${asset.name} creates a rendered weighted-mesh rig for its category`,
      rigText.includes(asset.template) && /64 vertices/.test(rigText) && /Structural validation passed/.test(rigText),
      rigText,
    );

    await page.locator('[data-testid=bone-select]').selectOption(asset.boneId);
    await page.waitForTimeout(80);
    const before = await exportFrame(`${asset.name}-before.png`);
    await page.screenshot({ path: join(outDir, `${asset.name}-stage-bind.png`) });
    entry.screenshots.push(`${asset.name}-stage-bind.png`);
    entry.exports.push({ ...before, image: undefined, role: 'bind-export' });

    const rotationInput = page.locator('[data-testid=bone-rotation-input]');
    const bindRotation = Number(await rotationInput.inputValue());
    const posed = Math.round((bindRotation + asset.rotationDelta) * 1000) / 1000;
    await rotationInput.fill(String(posed));
    await rotationInput.dispatchEvent('change');
    await page.waitForTimeout(250);
    const after = await exportFrame(`${asset.name}-after.png`);
    await page.screenshot({ path: join(outDir, `${asset.name}-stage-deformed.png`) });
    entry.screenshots.push(`${asset.name}-stage-deformed.png`);
    entry.exports.push({ ...after, image: undefined, role: 'deformed-export' });
    const changed = diffPixels(before.image, after.image);
    const beforeAlpha = alphaStats(before.image);
    const afterAlpha = alphaStats(after.image);
    entry.deformation = {
      boneId: asset.boneId,
      bindRotationDeg: bindRotation,
      posedRotationDeg: posed,
      changedPixels: changed,
      totalPixels: before.image.width * before.image.height,
      changedFraction: Number((changed / (before.image.width * before.image.height)).toFixed(4)),
      beforeAlpha: { transparent: beforeAlpha.transparent, opaque: beforeAlpha.opaque, partial: beforeAlpha.partial },
      afterAlpha: { transparent: afterAlpha.transparent, opaque: afterAlpha.opaque, partial: afterAlpha.partial },
    };
    console.log(`  ${asset.boneId}: ${changed} changed px (${entry.deformation.changedFraction * 100}%)`);
    check(
      `${asset.name} ${asset.boneId} rotation visibly deforms the exported artwork`,
      before.image.width === after.image.width &&
        before.image.height === after.image.height &&
        changed > 500 &&
        afterAlpha.transparent > afterAlpha.partial &&
        afterAlpha.transparent > 0,
      `${changed} changed pixels; alpha transparent/partial/opaque ${afterAlpha.transparent}/${afterAlpha.partial}/${afterAlpha.opaque}`,
    );

    // Influence mesh screenshot.
    await page.locator('[data-testid=show-influence-checkbox]').check();
    await page.waitForTimeout(180);
    await page.screenshot({ path: join(outDir, `${asset.name}-stage-influence.png`) });
    entry.screenshots.push(`${asset.name}-stage-influence.png`);
    await page.locator('[data-testid=show-influence-checkbox]').uncheck();

    // Record a short deformation clip and export evaluated frames at three times.
    await page.locator('[data-testid=reset-rig-pose-btn]').click();
    await page.waitForTimeout(100);
    await page.locator('[data-testid=record-btn]').click();
    await page.waitForFunction(() => (document.querySelector('[data-testid=record-btn]')?.textContent || '').includes('Stop'));
    await page.waitForTimeout(160);
    await rotationInput.fill(String(posed));
    await rotationInput.dispatchEvent('change');
    await page.waitForTimeout(180);
    await page.locator('[data-testid=record-btn]').click();
    await page.waitForFunction(() => document.querySelector('[data-testid=record-btn]')?.textContent === 'Record');
    entry.recordedClip = await page.locator('[data-testid=clip-summary]').innerText();
    const clipSummary = entry.recordedClip.replace(/\s+/g, ' ');

    const playhead = page.locator('[data-testid=playhead-input]');
    const seekFraction = async (fraction) => {
      const box = await playhead.boundingBox();
      await page.mouse.click(box.x + box.width * fraction, box.y + box.height / 2);
      await page.waitForTimeout(140);
    };
    const playFrames = [];
    for (const [idx, fraction] of [0, 0.33, 0.66].entries()) {
      await seekFraction(fraction);
      const frame = await exportFrame(`${asset.name}-recorded-${idx}.png`);
      playFrames.push({ ...frame, image: undefined, role: `recorded-frame-${idx}`, fraction });
      entry.exports.push(playFrames[playFrames.length - 1]);
    }
    const distinctRecorded = diffPixels(decodePngRgba(readFileSync(playFrames[0].path)), decodePngRgba(readFileSync(playFrames[2].path)));
    entry.animation = { clipSummary, distinctPixelsStartToTwoThirds: distinctRecorded };
    check(
      `${asset.name} recorded bone clip evaluates distinct deformed frames when seeking`,
      /tracks/.test(clipSummary) && distinctRecorded > 500,
      `${clipSummary} · ${distinctRecorded} changed px start→66%`,
    );

    const sourceBytesAfter = readFileSync(sourcePath);
    entry.sourceSha256After = sha256(sourceBytesAfter);
    check(
      `${asset.name} private source bytes/SHA-256 remain unchanged`,
      entry.sourceSha256After === entry.sourceSha256Before && sourceBytesAfter.length === sourceBytesBefore.length,
      sourceShaBefore,
    );
  }

  check('no uncaught page errors in private corpus run', pageErrors.length === 0, pageErrors.slice(0, 3).join(' | '));
  report.summary = { total: checks.length, passed: checks.filter((c) => c.pass).length, failed: checks.filter((c) => !c.pass).length };
  report.finishedAt = new Date().toISOString();
  writeFileSync(join(outDir, 'corpus-v011-manifest.json'), JSON.stringify(report, null, 2) + '\n');
  const md = [
    '# FabPoser v0.11 private corpus rendered-deformation report',
    '',
    `Started: ${report.startedAt} · Finished: ${report.finishedAt}`,
    `Environment: ${report.environment.glRenderer || 'unknown'} · WebGPU: ${report.environment.webgpu}`,
    `Checks: ${report.summary.passed}/${report.summary.total} passed`,
    '',
    'Scope: actual built Animation Lab in Chromium against private FposerLabs artwork; outputs kept in ignored FposerLabs/Reports/v011-corpus. Not AI segmentation/pose: classical alpha/colour-key extraction plus generic template rigs and deterministic LBS/Canvas2D deformation.',
    '',
    ...report.assets.flatMap((asset) => [
      `## ${asset.name} — ${asset.label}`,
      '',
      `- Source: \`${asset.relativePath}\` · SHA-256 \`${asset.sourceSha256Before}\` (rechecked before/after: ${asset.sourceSha256Before === asset.sourceSha256After ? 'unchanged' : 'CHANGED'})`,
      `- Import/extraction: ${asset.extraction?.proposalCount ?? 0} proposal(s), ${asset.objectRows ?? 0} object row(s); sampled key ${asset.sampledKey ?? '(existing alpha)'}`,
      `- Rig: ${asset.rig?.template} / ${asset.rig?.mode} / grid ${asset.rig?.meshResolution} · create+settle ${asset.rig?.createMsIncludingSettle} ms`,
      `- Deformation: ${asset.deformation?.boneId} ${asset.deformation?.bindRotationDeg}° → ${asset.deformation?.posedRotationDeg}° · ${asset.deformation?.changedPixels} px changed (${((asset.deformation?.changedFraction ?? 0) * 100).toFixed(2)}%)`,
      `- Alpha (deformed export): transparent ${asset.deformation?.afterAlpha?.transparent} · partial ${asset.deformation?.afterAlpha?.partial} · opaque ${asset.deformation?.afterAlpha?.opaque}`,
      `- Recorded clip: ${asset.animation?.clipSummary} · start→66% diff ${asset.animation?.distinctPixelsStartToTwoThirds} px`,
      `- Screenshots: ${asset.screenshots.map((s) => `\`${s}\``).join(', ')}`,
      '',
    ]),
    '## Honest limitations',
    '',
    '- Templates are category-proportional scaffolding, not artist-fitted anatomy/pivots; private-asset alignment is approximate until joints are edited.',
    '- Deformation is linear blend skinning on a regular image-space grid; it warps source pixels (no generated hidden regions, no learned pose).',
    '- Keying a white/dark backdrop is a classical colour key and can leave halos/holes at fine edges.',
    '',
  ].join('\n');
  writeFileSync(join(outDir, 'corpus-v011-report.md'), md);
  console.log(
    `\nPrivate corpus inspection passed ${report.summary.passed}/${report.summary.total} checks; outputs: ${relative(root, outDir)}`,
  );
} finally {
  await browser?.close();
  server?.kill();
}
