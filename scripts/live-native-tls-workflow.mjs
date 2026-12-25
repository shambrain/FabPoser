// Real loopback integration: actual FabPoser.Desktop.exe/WebView2 + actual C#
// NativeTlsTransport + actual paired worker server.py in REAL mode executing
// the pinned upstream See-through pipeline on a licensed CC0 benchmark image.
// Label: real loopback integration on one Windows machine; NOT production
// remote-host/network validation and NOT a second physical machine.
import { chromium } from 'playwright-core';
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
function arg(name, fallback = '') {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : fallback;
}
const outDir = resolve(arg('out', join(root, 'tests', 'e2e-output', 'live-native-tls')));
const evidencePath = resolve(arg('evidence', join(root, 'docs', 'evidence', 'v081-live-loopback-native-tls.json')));
const exe = join(root, 'desktop', 'FabPoser.Desktop', 'bin', 'Release', 'net10.0-windows', 'FabPoser.Desktop.exe');
const venvPython = join(process.env.TEMP || '', 'opencode', 'rocm-test-venv', 'Scripts', 'python.exe');
const modelsDir = join(process.env.TEMP || '', 'opencode', 'seethrough-models');
const upstreamDir = join(process.env.TEMP || '', 'opencode', 'see-through-verify');
const corpusPath = join(root, 'docs', 'evidence', 'v080-evaluation-corpus.json');
const corpus = JSON.parse(readFileSync(corpusPath, 'utf8'));
const artwork = corpus.artworks.find((a) => a.id === 'corpus-girl-in-sailor-fuku-publicdomainq');
if (!artwork) throw new Error('Benchmark artwork metadata missing');
const sourcePath = join(process.env.TEMP || '', 'opencode', 'benchmark-corpus-v080', artwork.filename);
if (!existsSync(sourcePath)) throw new Error(`Source missing: ${sourcePath}`);
mkdirSync(outDir, { recursive: true });
mkdirSync(dirname(evidencePath), { recursive: true });

const sha = (buf) => createHash('sha256').update(buf).digest('hex');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const checks = [];
const evidence = {
  startedAt: new Date().toISOString(),
  kind: 'v081-real-loopback-native-tls-workflow',
  scopeNote:
    'Real loopback integration test on a single Windows 10 host: actual built FabPoser.Desktop.exe/WebView2, actual C# NativeTlsTransport with chain/hostname validation and leaf DER SHA-256 pin, actual paired worker server.py in REAL mode executing the pinned upstream See-through pipeline on a CC0 benchmark image. Not production remote-host validation; no second physical machine was tested.',
  artwork: {
    id: artwork.id,
    filename: artwork.filename,
    license: artwork.license,
    licenseUrl: artwork.licenseUrl,
    sourcePage: artwork.sourcePage,
    sha256: artwork.sha256,
    bytes: artwork.bytes,
    dimensions: artwork.dimensions,
    title: artwork.title,
  },
  checks,
  transcript: [],
};
const check = (name, pass, detail = '') => {
  const safeDetail = sanitize(String(detail));
  checks.push({ name, pass: Boolean(pass), detail: safeDetail.slice(0, 500) });
  console.log(`${pass ? 'ok  ' : 'FAIL'} ${name}${safeDetail ? ' - ' + safeDetail : ''}`);
  if (!pass) throw new Error(`CHECK FAILED: ${name} ${safeDetail}`);
};

async function freePort() {
  return await new Promise((resolvePort, reject) => {
    const s = createServer();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const p = s.address().port;
      s.close(() => resolvePort(p));
    });
  });
}

async function waitHttpReady(port, timeoutMs = 60000) {
  const start = Date.now();
  for (;;) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/json/version`);
      if (r.ok) return true;
    } catch {}
    if (Date.now() - start > timeoutMs) return false;
    await wait(500);
  }
}

async function waitUntil(fn, timeoutMs, label) {
  const start = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - start > timeoutMs) throw new Error(`Timeout waiting for ${label}`);
    await wait(1500);
  }
}

const certWork = join(outDir, `certs-${Date.now()}`);
const certResult = spawnSync(process.env.PYTHON || 'python', [join(root, 'scripts', 'make-tls-test-chain.py'), '--out-dir', certWork], {
  encoding: 'utf8',
});
if (certResult.status !== 0) throw new Error(certResult.stderr || certResult.stdout);
const certs = JSON.parse(certResult.stdout.trim());
const serverPort = await freePort();
const serverUrl = `https://127.0.0.1:${serverPort}`;
const pairingToken = randomBytes(24).toString('base64url');
const endpointId = 'live-loopback-worker';
const pairingPath = join(outDir, 'pairing.json');
writeFileSync(pairingPath, JSON.stringify({ endpointId, workerName: 'Live Loopback RX 6700 XT Worker', pairingToken }, null, 2));
const jobsDir = join(outDir, `jobs-${Date.now()}`);
mkdirSync(jobsDir, { recursive: true });
const requestLog = join(outDir, 'worker-request.log');
rmSync(requestLog, { force: true });
const serverLog = join(outDir, 'worker-server.log');
const server = spawn(
  venvPython,
  [
    join(root, 'worker', 'seethrough', 'server.py'),
    'serve',
    '--host',
    '127.0.0.1',
    '--port',
    String(serverPort),
    '--cert',
    join(certs.dir, 'leaf.pem'),
    '--key',
    join(certs.dir, 'leaf.key'),
    '--pairing-file',
    pairingPath,
    '--upstream-dir',
    upstreamDir,
    '--models-dir',
    modelsDir,
    '--jobs-dir',
    jobsDir,
    '--mode',
    'real',
    '--profile',
    'balanced',
    '--request-log',
    requestLog,
    '--verbose',
  ],
  { stdio: ['ignore', 'pipe', 'pipe'] },
);
let serverOutput = '';
server.stdout.on('data', (d) => (serverOutput += d.toString()));
server.stderr.on('data', (d) => (serverOutput += d.toString()));

const servedSourceName = '__live_source.png';
const servedSourcePath = join(root, 'dist', servedSourceName);
copyFileSync(sourcePath, servedSourcePath);
const desktopPort = await freePort();
const smokeSave = join(outDir, 'stream-save-output.bin');
rmSync(smokeSave, { force: true });
const desktopLog = join(outDir, 'desktop-live.log');
let desktop;
let browser;
let page;
const sanitize = (text) => {
  const temp = process.env.TEMP || '';
  let out = String(text || '')
    .split(root)
    .join('<repo>');
  if (temp) out = out.split(temp).join('%TEMP%');
  out = out
    .replace(/[A-Za-z]:\\Users\\[^\\\s"']+\\AppData\\Local\\Temp/gi, '%TEMP%')
    .replace(/[A-Za-z]:\/Users\/[^/\s"']+\/AppData\/Local\/Temp/gi, '%TEMP%')
    .replace(/file:\/\/\/[A-Za-z]:\/Users\/[^/\s"']+/gi, 'file:///<user>')
    .replace(/[A-Za-z]:\\Users\\[^\\\s"']+/gi, '<user>')
    .replace(/[A-Za-z]:\/Users\/[^/\s"']+/gi, '<user>');
  return out;
};

try {
  // Wait for worker HTTPS service to print its listen line.
  await waitUntil(() => serverOutput.includes('"listen"'), 30000, 'worker server listen');
  const listenLine = serverOutput.split('\n').find((l) => l.includes('"listen"'));
  evidence.worker = {
    server: sanitize(listenLine || ''),
    endpointId,
    url: serverUrl,
    mode: 'real',
    profileRequestedByUi: 'low',
    upstreamDir: sanitize(upstreamDir),
    modelsDir: sanitize(modelsDir),
    certPinSha256: certs.pin,
    testRootScope: '--tls-test-root honored only for loopback URI by desktop native transport',
  };
  check(
    'real-mode loopback worker HTTPS server listening',
    Boolean(listenLine && serverUrl.startsWith('https://127.0.0.1:')),
    sanitize(listenLine || ''),
  );

  desktop = spawn(
    exe,
    [
      `--web-root=${join(root, 'dist')}`,
      `--log=${desktopLog}`,
      `--remote-debugging-port=${desktopPort}`,
      `--tls-test-root=${certs.caPem}`,
      `--smoke-project-save-path=${smokeSave}`,
    ],
    { stdio: 'ignore' },
  );
  if (!(await waitHttpReady(desktopPort, 60000))) throw new Error('Desktop CDP did not open');
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${desktopPort}`, { timeout: 120000 });
  const ctx = browser.contexts()[0];
  page = null;
  for (let i = 0; i < 200 && !page; i++) {
    page = ctx.pages().find((p) => p.url().includes('fabposer.local'));
    if (!page) await wait(500);
  }
  if (!page) throw new Error('FabPoser desktop page not found');
  page.setDefaultTimeout(120000);
  await page.waitForSelector('[data-testid=empty-dropzone]', { timeout: 120000 });

  // Dismiss the optional v0.9 first-run setup dialog for pre-existing regression suites.
  await page
    .waitForFunction(
      () =>
        window.localStorage.getItem('fabposer-first-run-v090') !== null ||
        Boolean(document.querySelector('[data-testid="first-run-continue"]')),
      null,
      { timeout: 15000 },
    )
    .catch(() => undefined);
  const firstRunButton = page.locator('[data-testid=first-run-continue]');
  if (await firstRunButton.count()) {
    await firstRunButton.click();
    await page.waitForSelector('[data-testid=first-run-dialog]', { state: 'detached', timeout: 15000 }).catch(() => undefined);
  }

  check(
    'built desktop app loads with native host bridge',
    await page.evaluate(() => typeof window.chrome?.webview?.postMessage === 'function'),
  );

  // Import real CC0 benchmark image through the actual image input.
  const sourceInjected = await page.evaluate(
    async ({ url, name }) => {
      const resp = await fetch(url, { cache: 'no-store' });
      if (!resp.ok) return { ok: false, error: `fetch ${resp.status}` };
      const blob = await resp.blob();
      const file = new File([blob], name, { type: 'image/png' });
      const dt = new DataTransfer();
      dt.items.add(file);
      const input = document.querySelector('[data-testid=image-file-input]');
      if (!input) return { ok: false, error: 'image input missing' };
      input.files = dt.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
      return { ok: true, bytes: file.size };
    },
    { url: `https://fabposer.local/${servedSourceName}`, name: artwork.filename },
  );
  check(
    'real licensed benchmark image imported through desktop UI',
    sourceInjected.ok && sourceInjected.bytes === artwork.bytes,
    JSON.stringify(sourceInjected),
  );
  await page.waitForFunction(
    (name) => (document.querySelector('[data-testid="source-name"]')?.textContent || '').includes(name),
    artwork.filename,
    { timeout: 60000 },
  );
  await page.click('[data-testid=mode-reconstruct]');
  await page.waitForSelector('[data-testid=reconstruction-panel]', { timeout: 30000 });
  const sourceHashText = await page.evaluate(
    () => document.querySelector('[data-testid="reconstruct-source-hash"]')?.getAttribute('title') || '',
  );
  check('UI source SHA-256 matches licensed benchmark input', sourceHashText === artwork.sha256, sourceHashText.slice(0, 16));
  // Wait for automatic local depth job to finish so it does not compete with the remote worker job.
  await page
    .waitForFunction(
      () => {
        const line = document.querySelector('[data-testid="engine-status-line"]')?.textContent || '';
        const toast = document.querySelector('[data-testid="toast"]')?.textContent || '';
        return (
          line.includes('Depth cached') || toast.includes('Depth ready') || Boolean(document.querySelector('[data-testid="depth-card"]'))
        );
      },
      null,
      { timeout: 120000 },
    )
    .catch(() => undefined);

  await page.click('[data-testid=reconstruct-backend-private]');
  await page.waitForSelector('[data-testid=reconstruct-private-panel]');
  await page.fill('[data-testid=reconstruct-endpoint-url]', serverUrl);
  await page.fill('[data-testid=reconstruct-endpoint-id]', endpointId);
  await page.fill('[data-testid=reconstruct-host-label]', 'Loopback Test Worker');
  await page.fill('[data-testid=reconstruct-pairing-token]', pairingToken);
  await page.fill('[data-testid=reconstruct-cert-pin]', certs.pin);
  await page.selectOption('[data-testid=reconstruct-profile]', 'low');
  await page.check('[data-testid=reconstruct-pair-consent]');
  await page.click('[data-testid=reconstruct-connect-btn]');
  await page.waitForTimeout(3500);
  evidence.connectDiagnostic = await page.evaluate(() => ({
    result: (document.querySelector('[data-testid="reconstruct-remote-result"]')?.textContent || '').replace(/\s+/g, ' '),
    toast: (document.querySelector('[data-testid="toast"]')?.textContent || '').replace(/\s+/g, ' '),
    state: (document.querySelector('[data-testid="reconstruct-connection-state"]')?.textContent || '').replace(/\s+/g, ' '),
    urlValue: document.querySelector('[data-testid="reconstruct-endpoint-url"]')?.value || '',
    idValue: document.querySelector('[data-testid="reconstruct-endpoint-id"]')?.value || '',
    pinLength: (document.querySelector('[data-testid="reconstruct-cert-pin"]')?.value || '').length,
    consent: Boolean(document.querySelector('[data-testid="reconstruct-pair-consent"]')?.checked),
    buttonDisabled: Boolean(document.querySelector('[data-testid="reconstruct-connect-btn"]')?.disabled),
    buttonText: (document.querySelector('[data-testid="reconstruct-connect-btn"]')?.textContent || '').trim(),
  }));
  console.log('connect diagnostic', JSON.stringify(evidence.connectDiagnostic));
  await page.waitForSelector('[data-testid=reconstruct-connection-state]', { timeout: 90000 });
  const connectionState = (await page.textContent('[data-testid=reconstruct-connection-state]')) || '';
  check(
    'desktop paired with real worker over native TLS (not mock)',
    connectionState.includes('Private worker paired') &&
      connectionState.includes('Live Loopback RX 6700 XT Worker') &&
      !connectionState.includes('MOCK'),
    connectionState.replace(/\s+/g, ' ').slice(0, 180),
  );
  await page.waitForSelector('[data-testid=reconstruct-preflight-report]', { timeout: 180000 });
  const preflightText = ((await page.textContent('[data-testid=reconstruct-preflight-report]')) || '').replace(/\s+/g, ' ');
  check(
    'real worker preflight returned AMD ROCm probe/capability report',
    preflightText.includes('worker ready') && /AMD Radeon RX 6700 XT|gfx1031|ROCm/i.test(preflightText),
    preflightText.slice(0, 220),
  );
  evidence.preflightReportText = sanitize(preflightText).slice(0, 4000);

  await page.check('[data-testid=reconstruct-terms-ack]');
  await page.check('[data-testid=reconstruct-remote-consent]');
  await page.click('[data-testid=reconstruct-remote-validate]');
  await page.waitForFunction(
    () => (document.querySelector('[data-testid="reconstruct-remote-result"]')?.textContent || '').includes('Endpoint contract valid'),
    null,
    { timeout: 30000 },
  );
  const contractText = (await page.textContent('[data-testid=reconstruct-remote-result]')) || '';
  check(
    'UI explicit per-job consent and native TLS endpoint contract validated before sending artwork',
    contractText.includes('No image has been sent') && contractText.includes('desktop native TLS transport'),
    contractText.replace(/\s+/g, ' ').slice(0, 220),
  );
  evidence.transcript.push({
    at: new Date().toISOString(),
    event: 'ui-preflight-consent-validated',
    preflight: sanitize(preflightText).slice(0, 600),
  });

  const jobsBefore = readdirSync(jobsDir).filter((n) => !n.startsWith('.'));
  check('no remote job directory exists before explicit job start', jobsBefore.length === 0, JSON.stringify(jobsBefore));
  const jobStart = Date.now();
  await page.click('[data-testid=reconstruct-remote-start]');
  await page.waitForSelector('[data-testid=reconstruct-job-status]', { timeout: 30000 });
  const jobIdFromUi = await page.evaluate(() => document.querySelector('[data-testid="reconstruct-job-status"] code')?.textContent || '');
  check('UI created isolated real job with unique id', /^ui-[a-z0-9]+-[a-z0-9]+$/.test(jobIdFromUi), jobIdFromUi);
  evidence.jobId = jobIdFromUi;
  evidence.transcript.push({ at: new Date().toISOString(), event: 'job-started', jobId: jobIdFromUi });

  // Poll structured progress while the real upstream pipeline runs.
  const deadline = Date.now() + 100 * 60 * 1000;
  let lastProgress = '';
  let candidateReady = false;
  while (Date.now() < deadline) {
    const state = await page.evaluate(() => ({
      review: Boolean(document.querySelector('[data-testid="reconstruct-review"]')),
      statusCard: (document.querySelector('[data-testid="reconstruct-job-status"]')?.textContent || '').replace(/\s+/g, ' ').slice(0, 500),
      progress: (document.querySelector('[data-testid="reconstruct-job-progress"]')?.textContent || '').replace(/\s+/g, ' '),
      error: (document.querySelector('[data-testid="reconstruct-job-error"]')?.textContent || '').replace(/\s+/g, ' '),
      toast: (document.querySelector('[data-testid="toast"]')?.textContent || '').replace(/\s+/g, ' '),
      eventList: Array.from(document.querySelectorAll('[data-testid="reconstruct-job-events"] li')).map((el) =>
        (el.textContent || '').replace(/\s+/g, ' ').slice(0, 220),
      ),
    }));
    const progressText = state.progress || state.statusCard;
    if (progressText && progressText !== lastProgress) {
      lastProgress = progressText;
      evidence.transcript.push({
        at: new Date().toISOString(),
        elapsedMs: Date.now() - jobStart,
        event: 'ui-progress',
        text: sanitize(progressText).slice(0, 300),
      });
      console.log(`[live job +${Math.round((Date.now() - jobStart) / 1000)}s] ${progressText.slice(0, 140)}`);
    }
    if (state.review) {
      candidateReady = true;
      evidence.transcript.push({
        at: new Date().toISOString(),
        elapsedMs: Date.now() - jobStart,
        event: 'ui-candidate-ready',
        events: state.eventList,
      });
      break;
    }
    if (state.error || /failed/i.test(state.statusCard)) {
      evidence.transcript.push({
        at: new Date().toISOString(),
        elapsedMs: Date.now() - jobStart,
        event: 'ui-job-failed',
        text: sanitize(state.statusCard + ' ' + state.error),
      });
      throw new Error(`Real remote job failed/cancelled: ${state.statusCard} ${state.error} ${state.toast}`);
    }
    await wait(2500);
  }
  check('real upstream See-through job reached review state through UI', candidateReady, `elapsedMs=${Date.now() - jobStart}`);
  evidence.job = { jobId: jobIdFromUi, elapsedMs: Date.now() - jobStart, wallSeconds: Math.round((Date.now() - jobStart) / 100) / 10 };

  // Read and verify the actual server-side normalized package while job temp data still exists.
  const jobDir = join(jobsDir, jobIdFromUi);
  const pkgDir = join(jobDir, 'package');
  check('worker job directory and normalized package exist before import', existsSync(join(pkgDir, 'manifest.json')), sanitize(jobDir));
  const manifestBytes = readFileSync(join(pkgDir, 'manifest.json'));
  const manifest = JSON.parse(manifestBytes.toString('utf8'));
  const manifestSha = sha(manifestBytes);
  let packageAllHashesOk =
    manifest.source?.sha256 === artwork.sha256 &&
    ['local', 'private-compute'].includes(manifest.upstream?.backend) &&
    manifest.upstream?.quantization === 'nf4';
  const layerHashes = [];
  for (const layer of manifest.layers || []) {
    for (const key of ['rgba', 'depth', 'mask']) {
      if (!layer[key]) continue;
      const filePath = join(pkgDir, layer[key]);
      const expected = key === 'rgba' ? layer.rgbaSha256 : key === 'depth' ? layer.depthSha256 : layer.maskSha256;
      const actual = existsSync(filePath) ? sha(readFileSync(filePath)) : null;
      const ok = Boolean(actual && expected && actual === expected);
      if (!ok) packageAllHashesOk = false;
      layerHashes.push({ path: layer[key], ok, bytes: existsSync(filePath) ? statSync(filePath).size : 0 });
    }
  }
  const rawDir = join(jobDir, 'work', 'upstream');
  const rawPsd = existsSync(rawDir) ? readdirSync(rawDir).filter((n) => n.endsWith('.psd')) : [];
  let packageBytes = 0;
  for (const entry of readdirSync(pkgDir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      for (const name of readdirSync(join(pkgDir, entry.name))) packageBytes += statSync(join(pkgDir, entry.name, name)).size;
    } else packageBytes += statSync(join(pkgDir, entry.name)).size;
  }
  evidence.package = {
    layerCount: manifest.layers?.length || 0,
    tags: (manifest.layers || []).map((l) => l.tag),
    manifestSha256: manifestSha,
    manifestBytes: manifestBytes.length,
    packageBytes,
    upstream: manifest.upstream,
    alignment: manifest.alignment,
    rawPsdFiles: rawPsd,
    allAssetHashesVerified: packageAllHashesOk,
    assetHashCount: layerHashes.length,
  };
  check(
    'real worker package has verified manifest, source hash, NF4 provenance, layer assets and raw PSD output',
    packageAllHashesOk &&
      ['local', 'private-compute'].includes(manifest.upstream?.backend) &&
      manifest.upstream?.quantization === 'nf4' &&
      manifest.upstream?.revision === 'fc4440db7c076518e313f378e28b1504e9886a95' &&
      (manifest.layers?.length || 0) >= 2 &&
      rawPsd.length >= 1,
    `layers=${manifest.layers?.length} manifest=${manifestSha.slice(0, 12)} rawPsd=${rawPsd.length}`,
  );
  const reviewInfo = await page.evaluate(() => ({
    text: (document.querySelector('[data-testid="reconstruct-review"]')?.textContent || '').replace(/\s+/g, ' ').slice(0, 900),
    fixtureWarning: Boolean(document.querySelector('[data-testid="reconstruct-fixture-warning"]')),
    resultSummary: (document.querySelector('[data-testid="reconstruct-job-result-summary"]')?.textContent || '').replace(/\s+/g, ' '),
    layers: document.querySelectorAll('[data-testid="reconstruct-layers"] li').length,
  }));
  check(
    'UI review shows verified real package (not fixture/mock) and matches server manifest hash',
    reviewInfo.fixtureWarning === false &&
      reviewInfo.text.includes('fc4440db') &&
      reviewInfo.layers === (manifest.layers?.length || 0) &&
      reviewInfo.resultSummary.includes(manifestSha),
    `layers=${reviewInfo.layers} summary=${reviewInfo.resultSummary.slice(0, 120)}`,
  );
  evidence.uiReview = { ...reviewInfo, text: sanitize(reviewInfo.text) };

  // Explicit import into scene; import triggers DELETE purge of remote job data.
  await page.click('[data-testid=reconstruct-import-selected]');
  await page.waitForSelector('[data-testid=reconstruct-imported]', { timeout: 120000 });
  await waitUntil(() => !existsSync(jobDir), 30000, 'remote job cleanup after import');
  check(
    'importing reconstruction purged remote job directory and temporary files',
    !existsSync(jobDir) && readdirSync(jobsDir).filter((n) => !n.startsWith('.')).length === 0,
    `jobsDir=${readdirSync(jobsDir).join(',')}`,
  );
  let requestLogText = existsSync(requestLog) ? readFileSync(requestLog, 'utf8') : '';
  check(
    'worker request log records authenticated DELETE purge',
    requestLogText.includes(`DELETE\t/v1/jobs/${jobIdFromUi}\t200`),
    sanitize(requestLogText.split('\n').filter(Boolean).slice(-6).join(' | ')),
  );
  evidence.workerRequestLog = sanitize(requestLogText);

  // Verify scene contains imported AI-inferred layers above immutable source.
  await page.click('[data-testid=mode-layers]');
  await page.waitForSelector('[data-testid=layer-tree]', { timeout: 30000 });
  const sceneState = await page.evaluate(() => ({
    source: Boolean(document.querySelector('[data-testid=layer-row-source]')),
    derived: document.querySelectorAll('[data-testid^="layer-row-seethrough-"]').length,
    groups: document.querySelectorAll('[data-testid^="group-row-seethrough-"]').length,
  }));
  check(
    'imported reconstruction layers appear above immutable source in layer tree',
    sceneState.source && sceneState.derived === manifest.layers.length && sceneState.groups >= 1,
    JSON.stringify(sceneState),
  );

  // Save via native streaming endpoint, then close project and reopen saved container.
  const saveStart = Date.now();
  await page.click('[data-testid=save-btn]');
  await page.waitForSelector('[data-testid=project-transfer]', { timeout: 30000 });
  await page.waitForSelector('[data-testid=project-transfer]', { state: 'detached', timeout: 240000 });
  await page.waitForFunction(
    () => (document.querySelector('[data-testid="toast"]')?.textContent || '').includes('saved atomically'),
    null,
    { timeout: 60000 },
  );
  const saveMs = Date.now() - saveStart;
  const savedPath = join(outDir, 'live-reconstructed.fabposer');
  copyFileSync(smokeSave, savedPath);
  const savedBytes = readFileSync(savedPath);
  const manifestLen = Number(savedBytes.readBigUInt64LE(16));
  const savedManifest = JSON.parse(savedBytes.subarray(24, 24 + manifestLen).toString('utf8'));
  check(
    'native streaming save wrote binary v5 project containing imported reconstruction',
    existsSync(savedPath) &&
      savedBytes.subarray(0, 8).toString('ascii') === 'FPOSBIN1' &&
      savedManifest.schemaVersion === 5 &&
      savedManifest.editing.scene.layers.length >= manifest.layers.length + 1,
    `bytes=${savedBytes.length} layers=${savedManifest.editing.scene.layers.length} saveMs=${saveMs}`,
  );
  // Reopen through the project-open input path. At 125% Windows display scaling
  // the responsive title bar hides New, but project open remains available.
  const servedSaved = '__live_saved.fabposer';
  copyFileSync(savedPath, join(root, 'dist', servedSaved));
  const reopenInjected = await page.evaluate(
    async ({ url, name }) => {
      const resp = await fetch(url, { cache: 'no-store' });
      const blob = await resp.blob();
      const file = new File([blob], name, { type: 'application/octet-stream' });
      const dt = new DataTransfer();
      dt.items.add(file);
      const input = document.querySelector('[data-testid=project-file-input]');
      input.files = dt.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
      return { ok: true, bytes: file.size };
    },
    { url: `https://fabposer.local/${servedSaved}`, name: 'live-reconstructed.fabposer' },
  );
  await page.waitForFunction(
    () => (document.querySelector('[data-testid="toast"]')?.textContent || '').includes('Project reopened'),
    null,
    { timeout: 120000 },
  );
  await page.click('[data-testid=mode-layers]');
  await page.waitForSelector('[data-testid=layer-tree]', { timeout: 60000 });
  const reopenedState = await page.evaluate(() => ({
    source: Boolean(document.querySelector('[data-testid=layer-row-source]')),
    derived: document.querySelectorAll('[data-testid^="layer-row-seethrough-"]').length,
    groups: document.querySelectorAll('[data-testid^="group-row-seethrough-"]').length,
  }));
  check(
    'saved project reopened with source and imported reconstruction layers/groups restored',
    reopenInjected.ok && reopenedState.source && reopenedState.derived === manifest.layers.length && reopenedState.groups >= 1,
    JSON.stringify(reopenedState),
  );
  evidence.saveReopen = {
    savedBytes: savedBytes.length,
    savedManifestBytes: manifestLen,
    savedSceneLayers: savedManifest.editing.scene.layers.length,
    saveMs,
    reopenedDerivedLayers: reopenedState.derived,
    reopenedGroups: reopenedState.groups,
  };
  evidence.requestLogAfterAll = sanitize(existsSync(requestLog) ? readFileSync(requestLog, 'utf8') : '');
  evidence.finishedAt = new Date().toISOString();
  evidence.summary = { total: checks.length, passed: checks.filter((c) => c.pass).length };
  try {
    writeFileSync(serverLog, sanitize(serverOutput));
  } catch {}
  writeFileSync(evidencePath, JSON.stringify(evidence, null, 2) + '\n');
  console.log(
    `live real loopback native TLS workflow passed ${evidence.summary.passed}/${evidence.summary.total}; evidence ${evidencePath}`,
  );
} catch (err) {
  evidence.finishedAt = new Date().toISOString();
  evidence.error = sanitize(String(err?.stack || err)).slice(0, 3000);
  evidence.summary = { total: checks.length, passed: checks.filter((c) => c.pass).length };
  try {
    evidence.workerOutput = sanitize(serverOutput).slice(-4000);
    evidence.desktopLogTail = sanitize(readFileSync(desktopLog, 'utf8')).slice(-3000);
    writeFileSync(serverLog, sanitize(serverOutput));
  } catch {}
  writeFileSync(evidencePath, JSON.stringify(evidence, null, 2) + '\n');
  console.error(`LIVE NATIVE TLS WORKFLOW FAILED: ${err?.message || err}`);
  process.exitCode = 1;
} finally {
  try {
    browser?.disconnect?.();
  } catch {}
  try {
    spawnSync('taskkill', ['/PID', String(desktop?.pid || 0), '/T', '/F'], { encoding: 'utf8', timeout: 15000 });
  } catch {}
  try {
    server.kill();
  } catch {}
  try {
    rmSync(servedSourcePath, { force: true });
    rmSync(join(root, 'dist', '__live_saved.fabposer'), { force: true });
  } catch {}
  setTimeout(() => process.exit(process.exitCode ?? 0), 300);
}
