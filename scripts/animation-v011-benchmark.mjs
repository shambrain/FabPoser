// FabPoser v0.11 honest performance measurements.
// 1) Pure skeletal math (rig/mesh construction + single-frame deformation) via Vite SSR.
// 2) Real built Animation Lab in Chromium: rig creation, recorded bone+camera
//    playback rAF cadence, single-frame export and JS heap.
// Public synthetic fixture results go to docs/evidence/v011-performance.json.
import { createServer } from 'vite';
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus, platform, release, arch, totalmem } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateAnimationFixtures } from './make-animation-fixtures.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'tests', 'e2e-output', 'v011-bench');
mkdirSync(outDir, { recursive: true });
const evidencePath = join(root, 'docs', 'evidence', 'v011-performance.json');
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const port = Number(process.env.FABPOSER_V011_BENCH_PORT || 4178);
const baseUrl = process.env.FABPOSER_URL || `http://127.0.0.1:${port}/`;
const sha = (buf) => createHash('sha256').update(buf).digest('hex');
const round = (v, digits = 3) => Math.round(v * 10 ** digits) / 10 ** digits;
function stats(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  const mean = sorted.reduce((a, b) => a + b, 0) / sorted.length;
  const pct = (p) => sorted[Math.min(sorted.length - 1, Math.floor(p * (sorted.length - 1)))];
  return {
    count: sorted.length,
    meanMs: round(mean),
    medianMs: round(pct(0.5)),
    p95Ms: round(pct(0.95)),
    maxMs: round(sorted[sorted.length - 1]),
    minMs: round(sorted[0]),
  };
}
const report = {
  startedAt: new Date().toISOString(),
  kind: 'fabposer-v011-performance',
  note: 'Measured on the local development machine, headless Chromium + Node; not extrapolated to other hardware. Canvas playback cadence measures displayed rAF cadence, including React state updates and Canvas2D redraws.',
  host: {
    platform: platform(),
    release: release(),
    arch: arch(),
    cpuModel: cpus()[0]?.model ?? 'unknown',
    cpuCount: cpus().length,
    totalMemGb: round(totalmem() / 1024 ** 3, 2),
  },
  node: {},
  browser: {},
};

async function measureNode() {
  const server = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });
  try {
    const sceneGraph = await server.ssrLoadModule('/src/animation/sceneGraph.ts');
    const rigTemplates = await server.ssrLoadModule('/src/animation/rigTemplates.ts');
    const rigEditing = await server.ssrLoadModule('/src/animation/rigEditing.ts');
    const recording = await server.ssrLoadModule('/src/animation/recording.ts');
    const evaluator = await server.ssrLoadModule('/src/animation/evaluator.ts');
    const SHA = 'b'.repeat(64);
    const makeScene = (size = 1024) => {
      const scene = sceneGraph.createAnimationScene({ id: 'scene:bench', width: size, height: size, sourceSha256: SHA });
      scene.nodes = [
        {
          id: 'node:subject',
          name: 'Subject',
          category: 'character',
          role: 'object',
          parentId: null,
          children: [],
          visible: true,
          locked: false,
          opacity: 1,
          transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1 },
          pivot: { x: size / 2, y: size / 2 },
          depth: 0.5,
          bounds: { x: 0, y: 0, width: size, height: size },
          sourceAssetId: 'source',
          derivedAssetIds: [],
          maskAssetId: null,
          depthAssetId: null,
          zIndex: 1,
          rigId: null,
          provenance: {
            kind: 'deterministic-heuristic',
            sourceAssetId: 'source',
            sourceSha256: SHA,
            operation: 'v0.11 benchmark',
            derivedFrom: ['source'],
          },
          confidence: 0.8,
          validationState: 'approved',
        },
      ];
      return scene;
    };

    // Rig template instantiation (no mesh) and full attach at 8/16 grid.
    const rigSamples = [];
    for (let i = 0; i < 40; i++) {
      const scene = makeScene(1024);
      const t = performance.now();
      rigTemplates.attachRigForNode(scene, 'node:subject', {
        rigId: `rig:bench-${i}`,
        templateId: 'humanoid',
        mode: 'weighted-mesh',
        meshResolution: 8,
      });
      rigSamples.push(performance.now() - t);
    }
    const meshSamples = {};
    for (const resolution of [8, 16]) {
      const scene = makeScene(1024);
      const rig = rigTemplates.createRigForNode(scene, 'node:subject', {
        rigId: `rig:mesh-${resolution}`,
        templateId: 'humanoid',
        mode: 'weighted-mesh',
        meshResolution: resolution,
      });
      const node = scene.nodes[0];
      const samples = [];
      for (let i = 0; i < 60; i++) {
        const t = performance.now();
        const mesh = rigTemplates.buildRigMesh(rig.id, node, rig.bones, 'weighted-mesh', resolution);
        samples.push(performance.now() - t);
        if (i === 0) {
          report.node[`mesh${resolution}Geometry`] = {
            vertices: mesh.vertices.length,
            triangles: mesh.triangles.length,
          };
        }
      }
      meshSamples[resolution] = stats(samples);
    }

    // Evaluation loop: weighted mesh + recorded arm bone + camera track.
    const evalSamples = {};
    for (const resolution of [8, 16]) {
      const scene = rigTemplates.attachRigForNode(makeScene(1024), 'node:subject', {
        rigId: 'rig:eval',
        templateId: 'humanoid',
        mode: 'weighted-mesh',
        meshResolution: resolution,
      });
      const bone = scene.rigs[0].bones.find((b) => b.id === 'bone:upper-arm.l');
      let recorded = recording.beginRecording(scene, { clipId: 'clip:bench', nodeIds: ['node:subject'], frameRate: 24 });
      recorded = rigEditing.setBonePose(recorded, 'rig:eval', 'bone:upper-arm.l', {
        rotationDeg: bone.rotationDeg + 45,
      });
      recorded = recording.recordBonePoseAt(recorded, 'clip:bench', 'rig:eval', 'bone:upper-arm.l', 1, ['rotationDeg']);
      recorded = recording.recordCameraPoseAt(recorded, 'clip:bench', 1, { ...recorded.camera, zoom: 1.35, panX: 0.1 }, ['zoom', 'panX']);
      recorded = recording.finalizeRecording(recorded, 'clip:bench', 1, ['node:subject', 'rig:eval']);
      // Warm-up + measure 240 deterministic frames x 4 rounds.
      for (let i = 0; i < 10; i++) evaluator.evaluateAnimation(recorded, 'clip:bench', i / 10);
      const samples = [];
      for (let round = 0; round < 4; round++) {
        for (let i = 0; i < 240; i++) {
          const t = performance.now();
          evaluator.evaluateAnimation(recorded, 'clip:bench', i / 240);
          samples.push(performance.now() - t);
        }
      }
      const deformedAtHalf = evaluator.evaluateAnimation(recorded, 'clip:bench', 0.5);
      const state = deformedAtHalf.rigs['rig:eval'];
      const sampleVertices = Object.values(state.deformedVertices);
      let finite = sampleVertices.every((v) => Number.isFinite(v.x) && Number.isFinite(v.y));
      if (!finite) throw new Error(`Non-finite deformation at mesh ${resolution}`);
      evalSamples[resolution] = {
        ...stats(samples),
        evaluatedFrames: samples.length,
        fpsEquivalentFromMean: round(1000 / (samples.reduce((a, b) => a + b, 0) / samples.length), 1),
        deformedVertices: sampleVertices.length,
        ikReach: state.ik ?? {},
        cameraZoomAtHalf: round(deformedAtHalf.camera.zoom, 4),
      };
    }
    report.node.rigConstruction = stats(rigSamples);
    report.node.meshConstruction = meshSamples;
    report.node.singleFrameDeformation = evalSamples;
    report.node.scope =
      'Node pure evaluation: includes FK skeleton, constraints, IK when enabled, LBS vertex skinning and camera evaluation; excludes Canvas2D triangle rasterization and PNG encoding.';
    for (const [k, v] of Object.entries(report.node)) {
      if (v?.meanMs !== undefined) console.log(`node ${k}: mean ${v.meanMs} ms median ${v.medianMs} ms p95 ${v.p95Ms} ms`);
    }
    for (const [res, v] of Object.entries(meshSamples)) console.log(`node mesh${res}: mean ${v.meanMs} ms`);
    for (const [res, v] of Object.entries(evalSamples))
      console.log(`node eval${res}: mean ${v.meanMs} ms (${v.fpsEquivalentFromMean} fps equiv)`);
  } finally {
    await server.close();
  }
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

async function measureBrowser() {
  const fixtures = generateAnimationFixtures();
  const fixtureBytes = readFileSync(fixtures.humanoid.path);
  const fixtureSha = sha(fixtureBytes);
  let server = null;
  if (!process.env.FABPOSER_URL) {
    server = spawn(
      process.execPath,
      [join(root, 'node_modules', 'vite', 'bin', 'vite.js'), 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
      { cwd: root, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true },
    );
    await waitForServer(baseUrl);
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
    page.setDefaultTimeout(45000);
    page.on('dialog', (dialog) => void dialog.accept());
    await page.goto(`${baseUrl}?workspace=animation`, { waitUntil: 'networkidle' });
    report.browser.environment = await page.evaluate(() => {
      const c = document.createElement('canvas');
      const gl = c.getContext('webgl2') || c.getContext('webgl');
      const ext = gl && gl.getExtension('WEBGL_debug_renderer_info');
      return {
        userAgent: navigator.userAgent,
        glRenderer: gl && ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'unknown',
        webgpu: typeof navigator.gpu !== 'undefined',
        heapSupported: Boolean(performance.memory),
      };
    });
    const heapMb = async () =>
      page.evaluate(() => (performance.memory ? Math.round((performance.memory.usedJSHeapSize / 1024 ** 2) * 100) / 100 : null));
    const heapBefore = await heapMb();

    const importFixture = async () => {
      await page.locator('[data-testid=animation-image-input]').setInputFiles(fixtures.humanoid.path);
      await page.waitForFunction(() => document.querySelector('[data-testid=animation-status]')?.textContent?.includes('Imported'));
      await page.waitForSelector('[data-testid=animation-canvas]');
      await page.locator('[data-testid=analyze-objects-btn]').click();
      await page.waitForSelector('[data-testid=approve-all-btn]');
      await page.locator('[data-testid=approve-all-btn]').click();
      await page.locator('[data-testid=apply-approved-objects-btn]').click();
      await page.waitForFunction(() =>
        (document.querySelector('[data-testid=scene-hierarchy]')?.closest('.anim-card')?.textContent || '').includes('1 object(s)'),
      );
      await page
        .locator('[data-testid^="node-row-"]')
        .filter({ has: page.locator('.anim-dot-object') })
        .first()
        .locator('.anim-tree-main')
        .click();
      await page.waitForSelector('[data-testid=node-name-input]');
    };

    const measureRig = async (resolution) => {
      await page.locator('[data-testid=new-animation-project]').click();
      await page.waitForSelector('[data-testid=animation-empty-state]');
      await importFixture();
      await page.locator('[data-testid=node-category-select]').selectOption('character');
      await page.waitForFunction(() => document.querySelector('[data-testid=rig-template-select]')?.value === 'humanoid');
      await page.locator('[data-testid=rig-mode-select]').selectOption('weighted-mesh');
      await page.locator('[data-testid=rig-mesh-res-input]').fill(String(resolution));
      const samples = [];
      for (let i = 0; i < 1; i++) {
        const t = performance.now();
        await page.locator('[data-testid=create-rig-btn]').click();
        await page.waitForSelector('[data-testid=rig-status]');
        samples.push(performance.now() - t);
      }
      const status = (await page.locator('[data-testid=rig-status]').innerText()).replace(/\s+/g, ' ').slice(0, 160);
      return { rigClickToRenderedStatusMs: round(samples[0], 2), status };
    };

    report.browser.rigCreation512 = await measureRig(8);
    console.log(`browser rig creation (512/grid8) click→status: ${report.browser.rigCreation512.rigClickToRenderedStatusMs} ms`);

    // Record a 1s-ish arm + camera clip and keep looping for playback cadence.
    await page.locator('[data-testid=bone-select]').selectOption('bone:upper-arm.l');
    const rotation = page.locator('[data-testid=bone-rotation-input]');
    const startRotation = Number(await rotation.inputValue());
    await page.locator('[data-testid=record-btn]').click();
    await page.waitForFunction(() => (document.querySelector('[data-testid=record-btn]')?.textContent || '').includes('Stop'));
    await page.waitForTimeout(160);
    await rotation.fill(String(startRotation + 46));
    await rotation.dispatchEvent('change');
    await page.locator('[data-testid=camera-zoom-input]').fill('1.3');
    await page.locator('[data-testid=camera-zoom-input]').dispatchEvent('change');
    await page.locator('[data-testid=camera-panX-input]').fill('0.12');
    await page.locator('[data-testid=camera-panX-input]').dispatchEvent('change');
    await page.waitForTimeout(300);
    await page.locator('[data-testid=record-btn]').click();
    await page.waitForFunction(() => document.querySelector('[data-testid=record-btn]')?.textContent === 'Record');
    report.browser.recordedClip = (await page.locator('[data-testid=clip-summary]').innerText()).replace(/\s+/g, ' ');
    const heapAfterRig = await heapMb();

    // Playback cadence measured from requestAnimationFrame timestamps in-page
    // while the real React/Canvas2D stage plays the clip in a loop.
    await page.locator('[data-testid=loop-checkbox]').check();
    const playback = await page.evaluate(async () => {
      const btn = document.querySelector('[data-testid=play-btn]');
      const slider = document.querySelector('[data-testid=playhead-input]');
      const canvas = document.querySelector('[data-testid=animation-canvas]');
      const rafTimes = [];
      const playheadSamples = [];
      const canvasSignatures = [];
      let running = true;
      const proto = CanvasRenderingContext2D.prototype;
      const origDraw = proto.drawImage;
      const origClip = proto.clip;
      const origRestore = proto.restore;
      let drawImageMs = 0;
      let drawImageCalls = 0;
      let clipMs = 0;
      let clipCalls = 0;
      let restoreMs = 0;
      proto.drawImage = function (...args) {
        const t = performance.now();
        const result = origDraw.apply(this, args);
        drawImageMs += performance.now() - t;
        drawImageCalls++;
        return result;
      };
      proto.clip = function (...args) {
        const t = performance.now();
        const result = origClip.apply(this, args);
        clipMs += performance.now() - t;
        clipCalls++;
        return result;
      };
      proto.restore = function (...args) {
        const t = performance.now();
        const result = origRestore.apply(this, args);
        restoreMs += performance.now() - t;
        return result;
      };
      const sample = (now) => {
        if (!running) return;
        rafTimes.push(now);
        if (slider instanceof HTMLInputElement) playheadSamples.push(Number(slider.value));
        if (canvas && rafTimes.length % 8 === 1) {
          const ctx = canvas.getContext('2d');
          if (ctx) {
            const data = ctx.getImageData(Math.floor(canvas.width / 2) - 20, Math.floor(canvas.height / 2) - 20, 40, 40).data;
            let sum = 0;
            for (let i = 0; i < data.length; i += 4)
              sum = (sum * 31 + data[i] + data[i + 1] * 3 + data[i + 2] * 7 + data[i + 3] * 11) >>> 0;
            canvasSignatures.push(sum);
          }
        }
        requestAnimationFrame(sample);
      };
      const start = performance.now();
      btn?.click();
      requestAnimationFrame(sample);
      await new Promise((r) => setTimeout(r, 2600));
      running = false;
      const elapsed = performance.now() - start;
      proto.drawImage = origDraw;
      proto.clip = origClip;
      proto.restore = origRestore;
      if ((document.querySelector('[data-testid=play-btn]')?.textContent || '').includes('Pause')) {
        document.querySelector('[data-testid=play-btn]')?.click();
      }
      const intervals = [];
      for (let i = 1; i < rafTimes.length; i++) intervals.push(rafTimes[i] - rafTimes[i - 1]);
      const sorted = [...intervals].sort((a, b) => a - b);
      const pct = (p) => sorted[Math.min(sorted.length - 1, Math.floor(p * (sorted.length - 1)))] ?? 0;
      let changedPlayhead = 0;
      for (let i = 1; i < playheadSamples.length; i++) if (playheadSamples[i] !== playheadSamples[i - 1]) changedPlayhead++;
      let canvasChanges = 0;
      for (let i = 1; i < canvasSignatures.length; i++) if (canvasSignatures[i] !== canvasSignatures[i - 1]) canvasChanges++;
      return {
        elapsedMs: Math.round(elapsed),
        rafCount: rafTimes.length,
        rAFEffectiveFps: Math.round((rafTimes.length / elapsed) * 1000 * 100) / 100,
        frameIntervalMedianMs: Math.round(pct(0.5) * 100) / 100,
        frameIntervalP95Ms: Math.round(pct(0.95) * 100) / 100,
        frameIntervalMaxMs: Math.round(sorted[sorted.length - 1] * 100) / 100,
        playheadChanges: changedPlayhead,
        effectivePlaybackUpdateFps: Math.round((changedPlayhead / elapsed) * 1000 * 100) / 100,
        canvasSampleChanges: canvasChanges,
        canvasSamples: canvasSignatures.length,
        playheadStart: playheadSamples[0],
        playheadEnd: playheadSamples[playheadSamples.length - 1],
        drawImageCalls,
        drawImageTotalMs: Math.round(drawImageMs * 10) / 10,
        drawImageMeanMs: drawImageCalls > 0 ? Math.round((drawImageMs / drawImageCalls) * 1000) / 1000 : null,
        clipCalls,
        clipTotalMs: Math.round(clipMs * 10) / 10,
        restoreTotalMs: Math.round(restoreMs * 10) / 10,
        drawNote:
          'Synchronous time spent inside wrapped CanvasRenderingContext2D.drawImage/clip/restore during playback; excludes React reconciliation and deferred rasterization.',
      };
    });
    report.browser.playback512 = playback;
    console.log(
      `browser playback 512/grid8: rAF ${playback.rAFEffectiveFps} fps · median interval ${playback.frameIntervalMedianMs} ms · p95 ${playback.frameIntervalP95Ms} ms · canvas changes ${playback.canvasSampleChanges}/${playback.canvasSamples}`,
    );
    const heapAfterPlayback = await heapMb();

    // Time single-frame PNG export (click -> download event saved).
    const exportSamples = [];
    for (let i = 0; i < 4; i++) {
      const t = performance.now();
      const [download] = await Promise.all([page.waitForEvent('download'), page.locator('[data-testid=export-frame-btn]').click()]);
      await download.saveAs(join(outDir, `bench-export-${i}.png`));
      exportSamples.push(performance.now() - t);
    }
    report.browser.singleFrameExport512 = stats(exportSamples);
    console.log(`browser single-frame export 512: mean ${report.browser.singleFrameExport512.meanMs} ms`);

    // Sequence export timing: count frames produced and elapsed wall time.
    const seqStart = performance.now();
    let seqDownloads = 0;
    const onDownload = () => seqDownloads++;
    page.on('download', onDownload);
    await page.locator('[data-testid=export-sequence-btn]').click();
    await page.waitForFunction(
      () =>
        /Exported \d+ PNG frame/.test(document.querySelector('[data-testid=animation-toast]')?.textContent || '') &&
        document.querySelector('[data-testid=export-sequence-btn]')?.textContent?.includes('Export PNG sequence'),
      null,
      { timeout: 60000 },
    );
    await page.waitForTimeout(200);
    page.off('download', onDownload);
    report.browser.sequenceExport512 = {
      frames: seqDownloads,
      elapsedMs: round(performance.now() - seqStart, 1),
      msPerFrame: seqDownloads > 0 ? round((performance.now() - seqStart) / seqDownloads, 1) : null,
      note: 'Includes intentional 90 ms inter-download spacing plus Canvas/PNG encoding and browser download dispatch.',
    };
    console.log(`browser sequence export 512: ${seqDownloads} frames in ${report.browser.sequenceExport512.elapsedMs} ms`);

    // Grid 16 playback comparison on a fresh rig/project.
    await page.locator('[data-testid=new-animation-project]').click();
    await page.waitForSelector('[data-testid=animation-empty-state]');
    report.browser.rigCreation512Grid16 = await measureRig(16);
    await page.locator('[data-testid=bone-select]').selectOption('bone:upper-arm.l');
    const rotation16 = page.locator('[data-testid=bone-rotation-input]');
    const bind16 = Number(await rotation16.inputValue());
    await page.locator('[data-testid=record-btn]').click();
    await page.waitForFunction(() => (document.querySelector('[data-testid=record-btn]')?.textContent || '').includes('Stop'));
    await page.waitForTimeout(140);
    await rotation16.fill(String(bind16 + 46));
    await rotation16.dispatchEvent('change');
    await page.waitForTimeout(260);
    await page.locator('[data-testid=record-btn]').click();
    await page.waitForFunction(() => document.querySelector('[data-testid=record-btn]')?.textContent === 'Record');
    await page.locator('[data-testid=loop-checkbox]').check();
    const playback16 = await page.evaluate(async () => {
      const btn = document.querySelector('[data-testid=play-btn]');
      const slider = document.querySelector('[data-testid=playhead-input]');
      const rafTimes = [];
      const playheadSamples = [];
      let running = true;
      const sample = (now) => {
        if (!running) return;
        rafTimes.push(now);
        if (slider instanceof HTMLInputElement) playheadSamples.push(Number(slider.value));
        requestAnimationFrame(sample);
      };
      const start = performance.now();
      btn?.click();
      requestAnimationFrame(sample);
      await new Promise((r) => setTimeout(r, 2200));
      running = false;
      const elapsed = performance.now() - start;
      if ((document.querySelector('[data-testid=play-btn]')?.textContent || '').includes('Pause')) {
        document.querySelector('[data-testid=play-btn]')?.click();
      }
      const intervals = [];
      for (let i = 1; i < rafTimes.length; i++) intervals.push(rafTimes[i] - rafTimes[i - 1]);
      const sorted = [...intervals].sort((a, b) => a - b);
      const pct = (p) => sorted[Math.min(sorted.length - 1, Math.floor(p * (sorted.length - 1)))] ?? 0;
      let changedPlayhead = 0;
      for (let i = 1; i < playheadSamples.length; i++) if (playheadSamples[i] !== playheadSamples[i - 1]) changedPlayhead++;
      return {
        elapsedMs: Math.round(elapsed),
        rAFEffectiveFps: Math.round((rafTimes.length / elapsed) * 1000 * 100) / 100,
        frameIntervalMedianMs: Math.round(pct(0.5) * 100) / 100,
        frameIntervalP95Ms: Math.round(pct(0.95) * 100) / 100,
        frameIntervalMaxMs: Math.round(sorted[sorted.length - 1] * 100) / 100,
        playheadChanges: changedPlayhead,
        effectivePlaybackUpdateFps: Math.round((changedPlayhead / elapsed) * 1000 * 100) / 100,
      };
    });
    report.browser.playback512Grid16 = playback16;
    console.log(
      `browser playback 512/grid16: rAF ${playback16.rAFEffectiveFps} fps · median ${playback16.frameIntervalMedianMs} ms · p95 ${playback16.frameIntervalP95Ms} ms`,
    );
    const heapAfterGrid16 = await heapMb();

    report.browser.memory = {
      heapBeforeImportMb: heapBefore,
      heapAfterRigAndRecordMb: heapAfterRig,
      heapAfterPlaybackMb: heapAfterPlayback,
      heapAfterGrid16Mb: heapAfterGrid16,
      scope: 'performance.memory.usedJSHeapSize in this headless Chromium process; excludes GPU/compositor memory and is not a leak proof.',
    };
    report.browser.fixture = {
      path: 'tests/fixtures/generated/animation/synthetic-humanoid.png',
      sha256: fixtureSha,
      bytes: fixtureBytes.length,
    };
    if (sha(readFileSync(fixtures.humanoid.path)) !== fixtureSha) throw new Error('Public fixture changed during benchmark');
    report.target = {
      targetFps: 24,
      playbackTargetMet512Grid8: playback.effectivePlaybackUpdateFps >= 24,
      playbackTargetMet512Grid16: playback16.effectivePlaybackUpdateFps >= 24,
      note: 'Playback target uses effective evaluated pose/render updates per second (playhead state changes that redraw the stage), not the browser rAF scheduling cadence. Headless Chromium rAF is capped near 60 Hz; React+Canvas2D redraw cost determines effective update rate.',
    };
  } finally {
    await browser.close();
    server?.kill();
  }
}

try {
  await measureNode();
  await measureBrowser();
  report.finishedAt = new Date().toISOString();
  writeFileSync(evidencePath, JSON.stringify(report, null, 2) + '\n');
  console.log(`Performance evidence written: ${evidencePath}`);
} catch (err) {
  console.error('Benchmark failed:', err);
  process.exitCode = 1;
}
