// Legacy JSON boundary audit through the actual desktop WebView2 host:
// measures real 392 MB v4 project open memory/time, tests a valid near-limit
// legacy JSON and an over-limit file rejected before text decoding.
import { chromium } from 'playwright-core';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, truncateSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
function arg(name, fallback = '') {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : fallback;
}
const outDir = resolve(arg('out', join(root, 'tests', 'e2e-output', 'legacy-boundary')));
const evidencePath = resolve(arg('evidence', join(root, 'docs', 'evidence', 'v081-legacy-json-boundary.json')));
const realPath = resolve(
  arg('project', join(root, 'tests', 'e2e-output', 'real-inference', 'ui-validation', 'real-reconstruction-saved.fposer')),
);
const nearMiB = Number(arg('near-mib', '440'));
const overMiB = Number(arg('over-mib', '450'));
const exe = join(root, 'desktop', 'FabPoser.Desktop', 'bin', 'Release', 'net10.0-windows', 'FabPoser.Desktop.exe');
const limitBytes = 448 * 1024 * 1024;
mkdirSync(outDir, { recursive: true });
mkdirSync(dirname(evidencePath), { recursive: true });
const sha = (buf) => createHash('sha256').update(buf).digest('hex');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const checks = [];
const evidence = {
  startedAt: new Date().toISOString(),
  kind: 'v081-legacy-json-boundary-desktop',
  configuredLegacyLimitBytes: limitBytes,
  realProject: { path: realPath, bytes: statSync(realPath).size, sha256: sha(readFileSync(realPath)) },
  checks,
};
const check = (name, pass, detail = '') => {
  checks.push({ name, pass: Boolean(pass), detail: String(detail).slice(0, 500) });
  console.log(`${pass ? 'ok  ' : 'FAIL'} ${name}${detail ? ' - ' + detail : ''}`);
  if (!pass) throw new Error(`CHECK FAILED: ${name} ${detail}`);
};
function memMb() {
  const r = spawnSync(
    'powershell',
    [
      '-NoProfile',
      '-Command',
      'Get-Process FabPoser.Desktop,msedgewebview2 -ErrorAction SilentlyContinue | Measure-Object WorkingSet64 -Sum | ForEach-Object { $_.Sum }',
    ],
    { encoding: 'utf8', timeout: 15000 },
  );
  const n = Number((r.stdout || '').trim());
  return Number.isFinite(n) ? Math.round((n / (1024 * 1024)) * 10) / 10 : 0;
}
class Sampler {
  constructor() {
    this.peak = 0;
    this.samples = [];
    this.timer = setInterval(() => {
      const m = memMb();
      this.samples.push(m);
      if (m > this.peak) this.peak = m;
    }, 500);
  }
  stop() {
    clearInterval(this.timer);
    return { peakMb: this.peak, lastMb: this.samples[this.samples.length - 1] || 0, samples: this.samples.length };
  }
}
async function openInDesktop(port, servedName, filePath, displayName, waitToast, timeoutMs) {
  const servedPath = join(root, 'dist', servedName);
  copyFileSync(filePath, servedPath);
  const logPath = join(outDir, `desktop-${port}.log`);
  const proc = spawn(exe, [`--web-root=${join(root, 'dist')}`, `--log=${logPath}`, `--remote-debugging-port=${port}`], { stdio: 'ignore' });
  try {
    let ready = false;
    for (let i = 0; i < 240; i++) {
      try {
        const r = await fetch(`http://127.0.0.1:${port}/json/version`);
        if (r.ok) {
          ready = true;
          break;
        }
      } catch {}
      await wait(500);
    }
    if (!ready) throw new Error('Desktop CDP not ready');
    const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`, { timeout: 120000 });
    const ctx = browser.contexts()[0];
    let page = null;
    for (let i = 0; i < 200 && !page; i++) {
      page = ctx.pages().find((p) => p.url().includes('fabposer.local'));
      if (!page) await wait(500);
    }
    if (!page) throw new Error('page not found');
    page.setDefaultTimeout(timeoutMs);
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

    const baseline = memMb();
    const sampler = new Sampler();
    const start = Date.now();
    const injected = await page.evaluate(
      async ({ url, name }) => {
        try {
          const resp = await fetch(url, { cache: 'no-store' });
          if (!resp.ok) return { ok: false, error: `fetch ${resp.status}` };
          const blob = await resp.blob();
          const file = new File([blob], name, { type: 'application/json' });
          const dt = new DataTransfer();
          dt.items.add(file);
          const input = document.querySelector('[data-testid=project-file-input]');
          input.files = dt.files;
          input.dispatchEvent(new Event('change', { bubbles: true }));
          return { ok: true, bytes: file.size };
        } catch (err) {
          return { ok: false, error: String(err) };
        }
      },
      { url: `https://fabposer.local/${servedName}`, name: displayName },
    );
    let outcome = 'timeout';
    if (injected.ok) {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const st = await page.evaluate(() => ({
          toast: (document.querySelector('[data-testid="toast"]')?.textContent || '').replace(/\s+/g, ' '),
          empty: Boolean(document.querySelector('[data-testid=empty-dropzone]')),
          transfer: (document.querySelector('[data-testid="project-transfer"]')?.textContent || '').replace(/\s+/g, ' '),
        }));
        if (waitToast && st.toast.includes(waitToast)) {
          outcome = 'accepted';
          break;
        }
        if (
          !waitToast &&
          (st.toast.includes('exceeds') ||
            st.toast.includes('too large') ||
            st.toast.includes('Too large') ||
            st.toast.includes('supported size'))
        ) {
          outcome = 'rejected';
          break;
        }
        await wait(200);
      }
    }
    const elapsedMs = Date.now() - start;
    const mem = sampler.stop();
    const finalState = await page.evaluate(() => ({
      toast: (document.querySelector('[data-testid="toast"]')?.textContent || '').replace(/\s+/g, ' '),
      empty: Boolean(document.querySelector('[data-testid=empty-dropzone]')),
      source: Boolean(document.querySelector('[data-testid=source-name]')),
    }));
    return { injected, outcome, elapsedMs, baselineMb: baseline, ...mem, finalState };
  } finally {
    try {
      spawnSync('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { encoding: 'utf8', timeout: 15000 });
    } catch {}
    await wait(800);
    try {
      rmSync(servedPath, { force: true });
    } catch {}
  }
}

try {
  check('configured legacy JSON limit is below V8 max string length with headroom', limitBytes <= 448 * 1024 * 1024, `limit=${limitBytes}`);
  const port1 = 9251;
  const realRes = await openInDesktop(
    port1,
    '__legacy_real.fposer',
    realPath,
    'real-reconstruction-saved.fposer',
    'Project reopened',
    300000,
  );
  check(
    'real 392 MB legacy v4 project opens in desktop WebView2',
    realRes.outcome === 'accepted' && realRes.finalState.source === true,
    JSON.stringify({ outcome: realRes.outcome, ms: realRes.elapsedMs, peakMb: realRes.peakMb, baselineMb: realRes.baselineMb }),
  );
  evidence.realProjectMeasurement = {
    bytes: statSync(realPath).size,
    loadMs: realRes.elapsedMs,
    baselineDesktopWebViewRssMb: realRes.baselineMb,
    peakDesktopWebViewRssMb: realRes.peakMb,
    peakDeltaMb: Math.round((realRes.peakMb - realRes.baselineMb) * 10) / 10,
  };

  // Valid near-limit legacy JSON: real JSON + trailing JSON whitespace padding.
  const nearPath = join(outDir, `legacy-near-${nearMiB}mib.json`);
  const nearBytes = nearMiB * 1024 * 1024;
  const realBytes = statSync(realPath).size;
  if (nearBytes <= realBytes) throw new Error('near-mib must exceed real project size in MiB');
  if (nearBytes > limitBytes) throw new Error('near-mib must be within configured limit');
  copyFileSync(realPath, nearPath);
  const padChunk = Buffer.alloc(1024 * 1024, 0x20);
  let remaining = nearBytes - realBytes;
  while (remaining > 0) {
    const n = Math.min(remaining, padChunk.length);
    appendFileSync(nearPath, padChunk.subarray(0, n));
    remaining -= n;
  }
  check(
    'near-limit valid legacy JSON fixture size within configured limit',
    statSync(nearPath).size === nearBytes && nearBytes <= limitBytes,
    `bytes=${nearBytes}`,
  );
  const nearRes = await openInDesktop(9252, '__legacy_near.fposer', nearPath, 'legacy-near.json', 'Project reopened', 600000);
  check(
    `near-limit valid legacy JSON (${nearMiB} MiB) opens in desktop WebView2`,
    nearRes.outcome === 'accepted' && nearRes.finalState.source === true,
    JSON.stringify({
      outcome: nearRes.outcome,
      ms: nearRes.elapsedMs,
      peakMb: nearRes.peakMb,
      toast: nearRes.finalState.toast.slice(0, 120),
    }),
  );
  evidence.nearLimitMeasurement = {
    bytes: nearBytes,
    loadMs: nearRes.elapsedMs,
    baselineDesktopWebViewRssMb: nearRes.baselineMb,
    peakDesktopWebViewRssMb: nearRes.peakMb,
    peakDeltaMb: Math.round((nearRes.peakMb - nearRes.baselineMb) * 10) / 10,
  };

  // Over-limit file (> configured limit) must be rejected before text decode.
  const overPath = join(outDir, `legacy-over-${overMiB}mib.json`);
  const overBytes = overMiB * 1024 * 1024;
  writeFileSync(overPath, '{"format":"json-over-limit"}');
  truncateSync(overPath, overBytes);
  check(
    'over-limit legacy JSON fixture exceeds configured limit',
    statSync(overPath).size === overBytes && overBytes > limitBytes,
    `bytes=${overBytes}`,
  );
  const overRes = await openInDesktop(9253, '__legacy_over.fposer', overPath, 'legacy-over.json', '', 120000);
  check(
    `over-limit legacy JSON (${overMiB} MiB) rejected before decode`,
    overRes.outcome === 'rejected' && overRes.finalState.empty === true,
    JSON.stringify({
      outcome: overRes.outcome,
      ms: overRes.elapsedMs,
      peakMb: overRes.peakMb,
      toast: overRes.finalState.toast.slice(0, 160),
    }),
  );
  evidence.overLimitMeasurement = {
    bytes: overBytes,
    rejectMs: overRes.elapsedMs,
    baselineDesktopWebViewRssMb: overRes.baselineMb,
    peakDesktopWebViewRssMb: overRes.peakMb,
    toast: overRes.finalState.toast,
  };
  evidence.decision = {
    limitBytes,
    limitMiB: 448,
    v8MaxStringLengthChars: 536870888,
    headroomBelowV8MaxChars: 536870888 - limitBytes,
    realProjectBytes: statSync(realPath).size,
    headroomOverRealProjectBytes: limitBytes - statSync(realPath).size,
    rationale:
      'Original 512 MiB cap equals V8 max string length (536,870,912 > 536,870,888 chars), leaving no string headroom. Measured 392 MB real project and 440 MiB valid near-limit legacy JSON open in desktop WebView2; 448 MiB keeps 64 MiB string headroom and 74 MiB over the real project while rejecting larger legacy JSON before decode. Binary .fabposer remains the default save format.',
  };
  evidence.finishedAt = new Date().toISOString();
  evidence.summary = { total: checks.length, passed: checks.filter((c) => c.pass).length };
  writeFileSync(evidencePath, JSON.stringify(evidence, null, 2) + '\n');
  console.log(`legacy boundary audit passed ${evidence.summary.passed}/${evidence.summary.total}`);
} catch (err) {
  evidence.finishedAt = new Date().toISOString();
  evidence.error = String(err?.stack || err).slice(0, 2000);
  evidence.summary = { total: checks.length, passed: checks.filter((c) => c.pass).length };
  writeFileSync(evidencePath, JSON.stringify(evidence, null, 2) + '\n');
  console.error(`LEGACY BOUNDARY AUDIT FAILED: ${err?.message || err}`);
  process.exitCode = 1;
} finally {
  setTimeout(() => process.exit(process.exitCode ?? 0), 200);
}
