// v0.9.2 browser data-safety qualification:
// - save status distinguishes dirty/download-requested/recovery states and
//   never treats a browser download as a confirmed save;
// - dirty replacement guard protects New/Open/import flows;
// - autosave writes a bounded IndexedDB recovery snapshot and serializes with
//   an explicit manual save;
// - reload discovers the recovery prompt, recovers through the normal parser
//   while keeping the project unsaved, rejects corrupt snapshots honestly, and
//   discards only on explicit action.
import { chromium } from 'playwright-core';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const arg = (name, fallback = '') => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : fallback;
};
const URL = process.env.FABPOSER_URL || 'http://localhost:4173/';
const CHROME = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const evidencePath = resolve(root, arg('evidence', join('docs', 'evidence', 'v092-data-safety-e2e.json')));
const sourceFixture = join(root, 'tests', 'fixtures', 'generated', 'synthetic-character.png');
mkdirSync(dirname(evidencePath), { recursive: true });

const checks = [];
const evidence = {
  schemaVersion: 1,
  kind: 'fabposer-v092-data-safety-browser',
  startedAt: new Date().toISOString(),
  scopeNote:
    'Browser development mode against vite preview (no native host). Native recovery ACLs, atomic writes, close guard and save dialog paths are verified by the desktop and C# suites.',
  checks,
};
const check = (name, pass, detail = '') => {
  checks.push({ name, pass: Boolean(pass), detail: String(detail).slice(0, 600) });
  console.log(`${pass ? 'ok  ' : 'FAIL'} ${name}${detail ? ' - ' + String(detail).slice(0, 240) : ''}`);
  if (!pass) throw new Error(`CHECK FAILED: ${name} ${detail}`);
};
const statusText = async (page) => ((await page.textContent('[data-testid=status-primary]')) || '').trim();
const titleSubtitle = async (page) => ((await page.textContent('[data-testid=project-subtitle]')) || '').trim();

const browser = await chromium.launch({
  executablePath: CHROME,
  headless: true,
  args: ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist'],
});
let context;
const pageErrors = [];
try {
  // ---------------- Scenario A: browser download is not a confirmed save ----------------
  context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  await context.addInitScript(() => {
    try {
      window.localStorage.setItem('fabposer-first-run-v090', '1');
    } catch {
      /* ignore */
    }
    const origClick = HTMLAnchorElement.prototype.click;
    window.__dsDownloads = [];
    HTMLAnchorElement.prototype.click = function () {
      if (this.download) window.__dsDownloads.push({ name: this.download, at: performance.now() });
      return origClick.apply(this, arguments);
    };
  });
  await context.route('**/models/**', (route) => route.abort());
  let page = await context.newPage();
  page.setDefaultTimeout(25000);
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.goto(URL, { waitUntil: 'networkidle' });
  await page.setInputFiles('[data-testid=image-file-input]', sourceFixture);
  await page.waitForSelector('[data-testid=source-name]:has-text("synthetic-character.png")');
  await page.waitForFunction(() => {
    const txt = document.querySelector('[data-testid="status-primary"]')?.textContent || '';
    return txt.includes('Unsaved changes') || txt.includes('recovery snapshot');
  });
  const initialStatus = await statusText(page);

  const firstDownloadPromise = page.waitForEvent('download');
  await page.click('[data-testid=save-btn]');
  const firstDownload = await firstDownloadPromise;
  await page.waitForFunction(
    () => (document.querySelector('[data-testid="status-primary"]')?.textContent || '').includes('Download requested'),
    null,
    { timeout: 15000 },
  );
  const downloadStatus = await statusText(page);
  const downloadSubtitle = await titleSubtitle(page);
  const savedBytes = await firstDownload.path();
  check(
    'browser save triggers a real download but stays dirty in Download-requested state, never Saved locally',
    firstDownload.suggestedFilename().endsWith('.fabposer') &&
      Boolean(savedBytes) &&
      downloadStatus === 'Download requested — confirm in browser' &&
      downloadSubtitle.includes('Download requested — confirm in browser') &&
      !downloadStatus.includes('Saved locally') &&
      !downloadSubtitle.includes('Saved locally'),
    `file=${firstDownload.suggestedFilename()} status=${downloadStatus} subtitle=${downloadSubtitle}`,
  );
  evidence.observed = { initialStatus, downloadStatus, downloadSubtitle };

  // New project while browser-dirty must guard; choosing Save must not lose data
  // and must explain that the download is unconfirmed.
  await page.click('[data-testid=new-project-btn]');
  await page.waitForSelector('[data-testid=unsaved-dialog]');
  const guardTitle = ((await page.textContent('#unsaved-dialog-title')) || '').trim();
  const secondDownloadPromise = page.waitForEvent('download');
  await page.click('[data-testid=unsaved-save]');
  const secondDownload = await secondDownloadPromise;
  await page.waitForFunction(
    () =>
      (document.querySelector('[data-testid=unsaved-dialog]')?.textContent || '').includes(
        'Browser download was only requested, not confirmed',
      ),
    null,
    { timeout: 15000 },
  );
  const guardErrorText = ((await page.textContent('[data-testid=unsaved-dialog]')) || '').replace(/\s+/g, ' ');
  const stillHasSource = await page.locator('[data-testid=source-name]').count();
  check(
    'dirty New/Open guard intercepts replacement and explains an unconfirmed browser download instead of discarding',
    guardTitle === 'Start a new project?' &&
      secondDownload.suggestedFilename().endsWith('.fabposer') &&
      stillHasSource === 1 &&
      guardErrorText.includes(
        'Browser download was only requested, not confirmed. Choose Discard changes to continue, or Cancel to keep editing.',
      ),
    guardErrorText.slice(0, 260),
  );
  await page.click('[data-testid=unsaved-cancel]');
  await page.waitForSelector('[data-testid=unsaved-dialog]', { state: 'detached' });
  check(
    'cancelling the unsaved guard preserves the editor session and dirty state',
    (await page.locator('[data-testid=source-name]').count()) === 1 && (await statusText(page)).includes('Download requested'),
    await statusText(page),
  );
  // Explicit discard allows replacement and clears the browser recovery slot.
  await page.click('[data-testid=new-project-btn]');
  await page.waitForSelector('[data-testid=unsaved-dialog]');
  await page.click('[data-testid=unsaved-discard]');
  await page.waitForSelector('[data-testid=empty-dropzone]');
  const idbAfterDiscard = await page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open('fabposer-recovery-v1', 1);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const tx = db.transaction('recovery', 'readonly');
    const value = await new Promise((resolve, reject) => {
      const req = tx.objectStore('recovery').get('autosave-v1');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return value ? { bytes: value.bytes, projectName: value.projectName } : null;
  });
  check(
    'explicitly discarding the guard abandons the project and leaves no recovery snapshot',
    idbAfterDiscard === null,
    JSON.stringify(idbAfterDiscard),
  );
  await context.close();
  context = null;

  // ---------------- Scenario B: autosave, serialization and recovery ----------------
  context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  await context.addInitScript(() => {
    try {
      window.localStorage.setItem('fabposer-first-run-v090', '1');
    } catch {
      /* ignore */
    }
    const realSetInterval = window.setInterval.bind(window);
    window.setInterval = (fn, ms, ...args) => realSetInterval(fn, ms === 15000 ? 900 : ms, ...args);
    window.__ds = { statuses: [], recoveryStartedAt: [], recoveryCompleteAt: [], downloads: [], saveClicks: [] };
    const origDigest = crypto.subtle.digest.bind(crypto.subtle);
    crypto.subtle.digest = (...args) =>
      new Promise((resolve, reject) => {
        setTimeout(() => origDigest(...args).then(resolve, reject), 350);
      });
    const origTransaction = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function (stores, mode, options) {
      const tx = origTransaction.call(this, stores, mode, options);
      const list = Array.isArray(stores) ? stores : [stores];
      if (mode === 'readwrite' && list.includes('recovery')) {
        window.__ds.recoveryStartedAt.push({ at: performance.now(), count: window.__ds.recoveryCompleteAt.length });
        tx.addEventListener('complete', () => window.__ds.recoveryCompleteAt.push(performance.now()));
      }
      return tx;
    };
    const origClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      if (this.download) {
        window.__ds.downloads.push({
          name: this.download,
          at: performance.now(),
          recoveryCount: window.__ds.recoveryCompleteAt.length,
        });
      }
      return origClick.apply(this, arguments);
    };
    document.addEventListener(
      'click',
      (event) => {
        const target = event.target && event.target.closest ? event.target.closest('[data-testid=save-btn]') : null;
        if (target) {
          window.__ds.saveClicks.push({
            at: performance.now(),
            recoveryCount: window.__ds.recoveryCompleteAt.length,
            status: (document.querySelector('[data-testid="status-primary"]')?.textContent || '').trim(),
          });
        }
      },
      true,
    );
    const attachObserver = () => {
      const el = document.querySelector('[data-testid="status-primary"]');
      if (!el) {
        setTimeout(attachObserver, 40);
        return;
      }
      const record = () => {
        const text = (el.textContent || '').trim();
        const last = window.__ds.statuses[window.__ds.statuses.length - 1];
        if (!last || last.text !== text) window.__ds.statuses.push({ text, at: performance.now() });
      };
      new MutationObserver(record).observe(el, { childList: true, subtree: true, characterData: true });
      record();
    };
    attachObserver();
  });
  await context.route('**/models/**', (route) => route.abort());
  page = await context.newPage();
  page.setDefaultTimeout(25000);
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.goto(URL, { waitUntil: 'networkidle' });
  await page.setInputFiles('[data-testid=image-file-input]', sourceFixture);
  await page.waitForSelector('[data-testid=source-name]:has-text("synthetic-character.png")');
  await page.waitForFunction(
    () => (document.querySelector('[data-testid="status-primary"]')?.textContent || '').includes('recovery snapshot saved'),
    null,
    { timeout: 25000 },
  );
  const recoveryStatus = await statusText(page);
  const recoveryRecord = await page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open('fabposer-recovery-v1', 1);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const tx = db.transaction('recovery', 'readonly');
    const value = await new Promise((resolve, reject) => {
      const req = tx.objectStore('recovery').get('autosave-v1');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    let magic = '';
    if (value?.blob) magic = await value.blob.slice(0, 8).text();
    db.close();
    return value
      ? { bytes: value.bytes, size: value.blob?.size, schemaVersion: value.schemaVersion, projectName: value.projectName, magic }
      : null;
  });
  check(
    'autosave writes a bounded schema-v1 recovery snapshot to IndexedDB while leaving the project dirty',
    recoveryStatus === 'Unsaved changes · recovery snapshot saved' &&
      recoveryRecord &&
      recoveryRecord.schemaVersion === 1 &&
      recoveryRecord.bytes > 0 &&
      recoveryRecord.size === recoveryRecord.bytes &&
      recoveryRecord.projectName === 'synthetic-character.png' &&
      recoveryRecord.magic === 'FPOSBIN1',
    JSON.stringify({ recoveryStatus, recoveryRecord }),
  );
  evidence.observed.autosave = { recoveryStatus, recoveryRecord };
  await page.click('[data-testid=new-project-btn]');
  await page.waitForSelector('[data-testid=unsaved-dialog]');
  check(
    'autosave never clears the unsaved guard — dirty New still prompts',
    ((await page.textContent('#unsaved-dialog-title')) || '').trim() === 'Start a new project?',
  );
  await page.click('[data-testid=unsaved-cancel]');
  await page.waitForSelector('[data-testid=unsaved-dialog]', { state: 'detached' });

  // Manual save during an in-flight autosave must wait for that autosave to
  // complete, then request exactly one download; the browser result stays
  // unconfirmed and dirty.
  await page.waitForFunction(
    () => (document.querySelector('[data-testid="status-primary"]')?.textContent || '').includes('Autosaving recovery'),
    null,
    { timeout: 20000 },
  );
  const thirdDownloadPromise = page.waitForEvent('download');
  await page.click('[data-testid=save-btn]');
  const thirdDownload = await thirdDownloadPromise;
  await page.waitForFunction(
    () => (document.querySelector('[data-testid="status-primary"]')?.textContent || '').includes('Download requested'),
    null,
    { timeout: 20000 },
  );
  const serialize = await page.evaluate(() => {
    const d = window.__ds;
    const click = d.saveClicks[d.saveClicks.length - 1];
    const download = d.downloads[d.downloads.length - 1];
    const completes = d.recoveryCompleteAt || [];
    const started = d.recoveryStartedAt || [];
    return {
      click,
      download,
      completes,
      downloadCount: d.downloads.length,
      recoveryStartsDuringManual: click && download ? started.filter((x) => x.at > click.at && x.at < download.at).length : -1,
      recoveryCompletesDuringManual: click && download ? completes.filter((x) => x > click.at && x < download.at).length : -1,
      statuses: d.statuses.map((s) => s.text),
      recoveryInFlightAtClick: Boolean(click && click.status.includes('Autosaving')),
    };
  });
  const finalStatus = await statusText(page);
  const serializeClauses = {
    suggested: thirdDownload.suggestedFilename().endsWith('.fabposer'),
    inFlight: serialize.recoveryInFlightAtClick,
    oneDownload: serialize.downloadCount === 1,
    noStarts: serialize.recoveryStartsDuringManual === 0,
    noCompletes: serialize.recoveryCompletesDuringManual === 0,
    downloadName: serialize.download.name.endsWith('.fabposer'),
    autoStatus: serialize.statuses.some((s) => s.includes('Autosaving recovery')),
    savingStatus: serialize.statuses.some((s) => s.includes('Saving project')),
    finalStatus: finalStatus.startsWith('Download requested'),
  };
  check(
    'manual save during an in-flight autosave settles that autosave without overlapping recovery writes, then requests exactly one unconfirmed download',
    Object.values(serializeClauses).every(Boolean),
    JSON.stringify({
      clauses: serializeClauses,
      finalStatus,
      suggested: thirdDownload.suggestedFilename(),
      click: serialize.click,
      download: serialize.download,
      statuses: serialize.statuses.slice(-12),
    }),
  );
  evidence.observed.serialization = serialize;

  // Reload into recovery prompt. Close without beforeunload to simulate a new session.
  await page.close({ runBeforeUnload: false });
  page = await context.newPage();
  page.setDefaultTimeout(25000);
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.goto(URL, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid=recovery-dialog]', { timeout: 20000 });
  const recoveryDialogText = ((await page.textContent('[data-testid=recovery-dialog]')) || '').replace(/\s+/g, ' ');
  const firstRunHidden = (await page.locator('[data-testid=first-run-dialog]').count()) === 0;
  check(
    'fresh session discovers the recovery snapshot, suppresses First-Run while prompting and explains non-destructive recovery',
    recoveryDialogText.includes('Recover unsaved work?') &&
      recoveryDialogText.includes('synthetic-character.png') &&
      recoveryDialogText.includes('never silently overwrite a saved destination') &&
      firstRunHidden,
    recoveryDialogText.slice(0, 260),
  );
  const recoverFocus = await page.evaluate(() => document.activeElement?.getAttribute('data-testid') || '');
  check('recovery dialog moves focus to the primary Recover action', recoverFocus === 'recovery-recover', `focus=${recoverFocus}`);
  await page.click('[data-testid=recovery-recover]');
  await page.waitForSelector('[data-testid=recovery-dialog]', { state: 'detached', timeout: 20000 });
  await page.waitForSelector('[data-testid=source-name]:has-text("synthetic-character.png")', { timeout: 15000 });
  const recoveredStatus = await statusText(page);
  await page.click('[data-testid=new-project-btn]');
  await page.waitForSelector('[data-testid=unsaved-dialog]');
  check(
    'recovered work loads through the normal parser and remains unsaved/dirty (guard still protects it)',
    recoveredStatus.includes('Unsaved changes') && !recoveredStatus.includes('Saved locally'),
    recoveredStatus,
  );
  await page.click('[data-testid=unsaved-cancel]');
  await page.waitForSelector('[data-testid=unsaved-dialog]', { state: 'detached' });
  // Close without allowing the accelerated autosave to overwrite the injected corrupt snapshot.
  await page.close({ runBeforeUnload: false });

  // Inject a corrupt recovery blob and verify it fails honestly without loading.
  page = await context.newPage();
  page.setDefaultTimeout(25000);
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.goto(URL, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid=model-library]', { state: 'detached' }).catch(() => undefined);
  await page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open('fabposer-recovery-v1', 1);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const tx = db.transaction('recovery', 'readwrite');
    tx.objectStore('recovery').put(
      {
        schemaVersion: 1,
        blob: new Blob([new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])]),
        bytes: 8,
        projectName: 'corrupt-snapshot.fabposer',
        savedAtUtc: new Date().toISOString(),
      },
      'autosave-v1',
    );
    await new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  });
  await page.close({ runBeforeUnload: false });
  page = await context.newPage();
  page.setDefaultTimeout(25000);
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.goto(URL, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid=recovery-dialog]', { timeout: 20000 });
  const corruptName = ((await page.textContent('[data-testid=recovery-dialog]')) || '').includes('corrupt-snapshot.fabposer');
  await page.click('[data-testid=recovery-recover]');
  await page.waitForSelector('[data-testid=recovery-error]', { timeout: 15000 });
  const corruptError = ((await page.textContent('[data-testid=recovery-error]')) || '').replace(/\s+/g, ' ');
  const corruptDialogCount = await page.locator('[data-testid=recovery-dialog]').count();
  const corruptSourceLabel = ((await page.textContent('[data-testid=source-name]')) || '').trim();
  const corruptEmptyVisible = await page.locator('[data-testid=empty-dropzone]').isVisible();
  check(
    'corrupt recovery data is rejected by the normal project parser with an explicit error and no source loaded',
    corruptName && corruptDialogCount === 1 && corruptSourceLabel === 'No image loaded' && corruptEmptyVisible && corruptError.length > 10,
    JSON.stringify({
      corruptName,
      corruptDialogCount,
      corruptSourceLabel,
      corruptEmptyVisible,
      corruptError,
      dialog: ((await page.textContent('[data-testid=recovery-dialog]')) || '').slice(0, 300),
    }),
  );
  // Explicit discard clears the corrupt slot and ends in an empty workspace.
  await page.click('[data-testid=recovery-discard]');
  await page.waitForSelector('[data-testid=recovery-dialog]', { state: 'detached', timeout: 15000 });
  await page.waitForSelector('[data-testid=empty-dropzone]');
  const idbAfterCorruptDiscard = await page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open('fabposer-recovery-v1', 1);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const tx = db.transaction('recovery', 'readonly');
    const value = await new Promise((resolve, reject) => {
      const req = tx.objectStore('recovery').get('autosave-v1');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return value ?? null;
  });
  check(
    'explicit Discard snapshot clears the corrupt recovery slot and starts with an empty workspace',
    idbAfterCorruptDiscard === null && (await page.locator('[data-testid=empty-dropzone]').count()) === 1,
  );
  await context.close();
  context = null;

  check('no uncaught page errors during data-safety flows', pageErrors.length === 0, pageErrors.join(' | '));
  evidence.finishedAt = new Date().toISOString();
  evidence.summary = { total: checks.length, passed: checks.filter((c) => c.pass).length };
  writeFileSync(evidencePath, JSON.stringify(evidence, null, 2) + '\n');
  console.log(`data-safety browser checks passed ${evidence.summary.passed}/${evidence.summary.total}; evidence ${evidencePath}`);
} catch (error) {
  evidence.error = String(error?.stack || error).slice(0, 3000);
  evidence.finishedAt = new Date().toISOString();
  evidence.summary = { total: checks.length, passed: checks.filter((c) => c.pass).length };
  writeFileSync(evidencePath, JSON.stringify(evidence, null, 2) + '\n');
  console.error(`DATA SAFETY E2E FAILED: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
} finally {
  await context?.close();
  await browser.close();
}
