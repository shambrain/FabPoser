// v0.9.2 live desktop data-safety qualification:
// native autosave into the fixed ACL-private recovery slot, dirty close guard
// (cancel), abrupt process termination after autosave, recovery prompt and load
// through the normal parser while staying unsaved, explicit atomic save to a
// pre-existing destination (recovery never touches the destination), saved
// state/recovery cleanup, close-guard Save and Discard flows, corrupt native
// recovery rejection, private recovery ACL and preservation of user data.
import { chromium } from 'playwright-core';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const arg = (name, fallback = '') => {
  const prefix = `--${name}=`;
  const eq = argv.find((a) => a.startsWith(prefix));
  if (eq !== undefined) return eq.slice(prefix.length);
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && i + 1 < argv.length ? argv[i + 1] : fallback;
};
const outDir = resolve(root, arg('out', join('tests', 'e2e-output', 'v092-data-safety-desktop')));
const evidencePath = resolve(root, arg('evidence', join('docs', 'evidence', 'v092-desktop-data-safety.json')));
const exe = join(root, 'desktop', 'FabPoser.Desktop', 'bin', 'Release', 'net10.0-windows', 'FabPoser.Desktop.exe');
const fixture = join(root, 'tests', 'fixtures', 'generated', 'synthetic-character.png');
const fixture2 = join(root, 'tests', 'fixtures', 'generated', 'synthetic-character-1024.png');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const sanitize = (text) =>
  String(text || '')
    .split(root)
    .join('<repo>')
    .replace(/[A-Za-z]:\\Users\\[^\\\s"']+/gi, '<user>')
    .replace(/[A-Za-z]:\/Users\/[^/\s"']+/gi, '<user>');
if (!existsSync(exe)) throw new Error(`Desktop executable missing: ${exe}`);
rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });
const dataDir = join(outDir, 'data');
const modelsDir = join(outDir, 'models');
const projectsDir = join(dataDir, 'Projects');
const recoveryDir = join(dataDir, 'Recovery');
const recoveryFile = join(recoveryDir, 'autosave-v1.fabposer');
const recoveryMeta = join(recoveryDir, 'autosave-v1.json');
const smokePath = join(outDir, 'explicit-save.fabposer');
mkdirSync(modelsDir, { recursive: true });
mkdirSync(projectsDir, { recursive: true });
const sentinelProject = join(projectsDir, 'preserved-user-project.fabposer');
const sentinelBytes = Buffer.from('FPOSBIN1 synthetic user project sentinel for data-safety test');
writeFileSync(sentinelProject, sentinelBytes);
const previousDestinationBytes = Buffer.from('previous user destination must survive recovery autosave');
writeFileSync(smokePath, previousDestinationBytes);

const checks = [];
const evidence = {
  schemaVersion: 1,
  kind: 'fabposer-v092-desktop-data-safety',
  startedAt: new Date().toISOString(),
  scopeNote:
    'Actual built FabPoser.Desktop.exe/WebView2 on the qualification host with isolated data/model/output directories. Abrupt termination is an intentional process kill simulating a crash; it is not a literal VHD disk-full or electrical power-loss test. Native ACL checks are also covered exhaustively by FabPoser.Desktop.SecurityTests.',
  paths: {
    dataDir: sanitize(dataDir),
    recoveryFile: sanitize(recoveryFile),
    recoveryMeta: sanitize(recoveryMeta),
    explicitSaveDestination: sanitize(smokePath),
    preservedUserProject: sanitize(sentinelProject),
  },
  checks,
  observed: {},
};
const check = (name, pass, detail = '') => {
  checks.push({ name, pass: Boolean(pass), detail: sanitize(String(detail)).slice(0, 700) });
  console.log(`${pass ? 'ok  ' : 'FAIL'} ${name}${detail ? ' - ' + sanitize(String(detail)).slice(0, 280) : ''}`);
  if (!pass) throw new Error(`CHECK FAILED: ${name} ${detail}`);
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
    await wait(400);
  }
}
async function launch(label) {
  const port = await freePort();
  const logPath = join(outDir, `${label}.log`);
  rmSync(logPath, { force: true });
  const proc = spawn(
    exe,
    [
      `--web-root=${join(root, 'dist')}`,
      `--log=${logPath}`,
      `--remote-debugging-port=${port}`,
      `--data-root=${dataDir}`,
      `--models-dir=${modelsDir}`,
      `--smoke-project-save-path=${smokePath}`,
    ],
    { stdio: 'ignore' },
  );
  if (!(await waitHttpReady(port))) throw new Error(`Desktop CDP did not open for ${label}`);
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`, { timeout: 120000 });
  const ctx = browser.contexts()[0];
  let page = null;
  for (let i = 0; i < 240 && !page; i++) {
    page = ctx.pages().find((p) => p.url().includes('fabposer.local'));
    if (!page) await wait(400);
  }
  if (!page) throw new Error(`FabPoser page not found for ${label}`);
  page.setDefaultTimeout(120000);
  return { proc, browser, page, logPath, port };
}
function killHard(session) {
  try {
    session.browser?.disconnect?.();
  } catch {}
  try {
    spawnSync('taskkill', ['/PID', String(session.proc?.pid || 0), '/T', '/F'], { encoding: 'utf8', timeout: 15000 });
  } catch {}
}
function waitForExit(proc, timeoutMs = 20000) {
  if (!proc || proc.exitCode !== null) return Promise.resolve(true);
  return new Promise((resolveExit) => {
    const timer = setTimeout(() => resolveExit(false), timeoutMs);
    proc.once('exit', () => {
      clearTimeout(timer);
      resolveExit(true);
    });
  });
}
async function finishGraceful(session, label, timeoutMs = 20000) {
  const exited = await waitForExit(session.proc, timeoutMs);
  if (!exited) {
    killHard(session);
    throw new Error(`${label}: desktop process did not exit within ${timeoutMs} ms`);
  }
  try {
    session.browser?.disconnect?.();
  } catch {}
  await wait(300);
  evidence.observed[`${label}LogTail`] = sanitize(readFileSync(session.logPath, 'utf8')).slice(-1800);
}
const statusText = async (page) => ((await page.textContent('[data-testid=status-primary]')) || '').trim();
async function waitDirtyStatus(page, timeout = 30000) {
  await page.waitForFunction(
    () => {
      const t = document.querySelector('[data-testid="status-primary"]')?.textContent || '';
      return (t.includes('Unsaved changes') || t.includes('recovery snapshot saved')) && !t.includes('Generating depth');
    },
    null,
    { timeout },
  );
}
function parseProjectHeader(path) {
  const bytes = readFileSync(path);
  if (bytes.subarray(0, 8).toString('ascii') !== 'FPOSBIN1') return { magic: bytes.subarray(0, 8).toString('ascii') };
  const manifestLen = Number(bytes.readBigUInt64LE(16));
  const manifest = JSON.parse(bytes.subarray(24, 24 + manifestLen).toString('utf8'));
  return {
    magic: 'FPOSBIN1',
    bytes: bytes.length,
    schemaVersion: manifest.schemaVersion,
    appVersion: manifest.appVersion,
    name: manifest.name,
    sourceSha256: manifest.source?.sha256,
    sha256: sha(bytes),
  };
}
function readRecoveryAcl(dir) {
  const escaped = dir.replace(/'/g, "''");
  const ps = `$acl = Get-Acl -LiteralPath '${escaped}'; @($acl.Access | ForEach-Object { @{ Identity = $_.IdentityReference.Value; Type = $_.AccessControlType.ToString(); Rights = $_.FileSystemRights.ToString(); Inherited = $_.IsInherited } }) | ConvertTo-Json -Compress`;
  const result = spawnSync('powershell.exe', ['-NoProfile', '-Command', ps], { encoding: 'utf8', timeout: 30000 });
  if (result.status !== 0) return { error: sanitize(result.stderr || result.stdout).slice(0, 400) };
  try {
    const text = String(result.stdout || '')
      .replace(/^\uFEFF/, '')
      .trim();
    const parsed = JSON.parse(text);
    const entries = Array.isArray(parsed) ? parsed : [parsed];
    return {
      entries: entries.map((e) => ({
        identity: /^(NT AUTHORITY|BUILTIN)\\/i.test(String(e.Identity || '')) ? String(e.Identity || '') : '<current-user>',
        type: String(e.Type || ''),
        rights: String(e.Rights || ''),
        inherited: Boolean(e.Inherited),
      })),
    };
  } catch (err) {
    return { error: `${err.message}: ${sanitize(result.stdout).slice(0, 300)}` };
  }
}

let session = null;
try {
  // 1. First launch, import source, native autosave into fixed recovery slot.
  session = await launch('autosave-first-launch');
  let page = session.page;
  await page.waitForSelector('[data-testid=first-run-dialog]', { timeout: 60000 });
  await page.click('[data-testid=first-run-continue]');
  await page.waitForSelector('[data-testid=empty-dropzone]');
  check(
    'fresh native profile contains no recovery snapshot or destination overwrite before work starts',
    !existsSync(recoveryFile) &&
      !existsSync(recoveryMeta) &&
      readFileSync(smokePath).equals(previousDestinationBytes) &&
      readFileSync(sentinelProject).equals(sentinelBytes),
  );
  await page.setInputFiles('[data-testid=image-file-input]', fixture);
  await page.waitForSelector('[data-testid=source-name]:has-text("synthetic-character.png")');
  await waitDirtyStatus(page);
  const statusBeforeAutosave = await statusText(page);
  await page.waitForFunction(
    () => (document.querySelector('[data-testid="status-primary"]')?.textContent || '').includes('recovery snapshot saved'),
    null,
    { timeout: 30000 },
  );
  const autosaveStatus = await statusText(page);
  const recoveryExists = existsSync(recoveryFile);
  const meta = existsSync(recoveryMeta) ? JSON.parse(readFileSync(recoveryMeta, 'utf8')) : null;
  const recoveryBytes = existsSync(recoveryFile) ? statSync(recoveryFile).size : 0;
  const recoveryParsed = existsSync(recoveryFile) ? parseProjectHeader(recoveryFile) : null;
  const recoveryDirEntries = existsSync(recoveryDir) ? readdirSync(recoveryDir) : [];
  const acl = readRecoveryAcl(recoveryDir);
  evidence.observed.acl = acl;
  await page.waitForFunction(() => Boolean(document.title));
  check(
    'native autosave writes a bounded schema-v5 FPOSBIN1 snapshot plus metadata to the fixed Recovery path, not the destination or user project folder',
    statusBeforeAutosave.includes('Unsaved changes') &&
      autosaveStatus === 'Unsaved changes · recovery snapshot saved' &&
      recoveryExists &&
      recoveryBytes > 1000 &&
      recoveryParsed?.schemaVersion === 5 &&
      recoveryParsed?.magic === 'FPOSBIN1' &&
      meta?.schemaVersion === 1 &&
      meta?.kind === 'fabposer-autosave' &&
      typeof meta?.projectName === 'string' &&
      meta.projectName.includes('synthetic-character') &&
      meta?.bytes === recoveryBytes &&
      recoveryDirEntries.sort().join(',') === 'autosave-v1.fabposer,autosave-v1.json' &&
      readFileSync(smokePath).equals(previousDestinationBytes) &&
      readFileSync(sentinelProject).equals(sentinelBytes),
    `status=${autosaveStatus} bytes=${recoveryBytes} meta=${JSON.stringify(meta)} entries=${recoveryDirEntries.join(',')}`,
  );
  evidence.observed.autosave = { statusBeforeAutosave, autosaveStatus, recoveryBytes, meta, recoveryParsed, recoveryDirEntries };
  check(
    'native Recovery directory has a protected least-privilege ACL (no inherited broad Users/Everyone access)',
    acl?.entries?.length >= 1 &&
      acl.entries.every((e) => !e.inherited) &&
      acl.entries.every(
        (e) => !/\\(Users|Everyone|Authenticated Users)$/i.test(e.identity) && !/Everyone|Authenticated Users/i.test(e.identity),
      ) &&
      acl.entries.some((e) => /SYSTEM$/i.test(e.identity)),
    JSON.stringify(acl),
  );

  // 2. Dirty close guard: native window close is cancelled and UI dialog appears; Cancel keeps app alive.
  await page.evaluate(() => window.close());
  await page.waitForSelector('[data-testid=unsaved-dialog]', { timeout: 15000 });
  const closeDialogTitle = ((await page.textContent('#unsaved-dialog-title')) || '').trim();
  const closeDialogText = ((await page.textContent('[data-testid=unsaved-dialog]')) || '').replace(/\s+/g, ' ');
  const stillAlive = await page.evaluate(() => Boolean(document.querySelector('[data-testid=app]')));
  await page.click('[data-testid=unsaved-cancel]');
  await page.waitForSelector('[data-testid=unsaved-dialog]', { state: 'detached', timeout: 10000 });
  const sourceAfterCancel = ((await page.textContent('[data-testid=source-name]')) || '').trim();
  check(
    'closing a dirty native window is blocked by the host and opens the unsaved-changes dialog; Cancel keeps the app and source intact',
    stillAlive &&
      closeDialogTitle === 'Close FabPoser with unsaved changes?' &&
      closeDialogText.includes('This project has changes that have not been saved to a destination file') &&
      sourceAfterCancel === 'synthetic-character.png' &&
      session.proc.exitCode === null,
    `title=${closeDialogTitle} alive=${stillAlive}`,
  );

  // 3. Abrupt termination preserves the last complete autosave (crash simulation).
  killHard(session);
  session = null;
  await wait(1000);
  const recoveryAfterKill = existsSync(recoveryFile) ? parseProjectHeader(recoveryFile) : null;
  check(
    'abrupt process termination after autosave leaves the complete recovery snapshot and metadata intact for the next session',
    recoveryAfterKill?.magic === 'FPOSBIN1' &&
      recoveryAfterKill?.schemaVersion === 5 &&
      JSON.parse(readFileSync(recoveryMeta, 'utf8'))?.kind === 'fabposer-autosave' &&
      readFileSync(smokePath).equals(previousDestinationBytes),
    `recovery=${JSON.stringify(recoveryAfterKill)}`,
  );

  // 4. Relaunch shows recovery prompt; destination remains untouched until explicit save.
  session = await launch('recovery-relaunch');
  page = session.page;
  await page.waitForSelector('[data-testid=recovery-dialog]', { timeout: 60000 });
  const recoveryDialogText = ((await page.textContent('[data-testid=recovery-dialog]')) || '').replace(/\s+/g, ' ');
  const recoveryMetaVisible = JSON.parse(readFileSync(recoveryMeta, 'utf8'));
  check(
    'relaunch discovers the native recovery snapshot and prompts with project name, size and non-destructive wording',
    recoveryDialogText.includes('Recover unsaved work?') &&
      recoveryDialogText.includes(String(recoveryMetaVisible.projectName)) &&
      recoveryDialogText.includes(`${Number(recoveryMetaVisible.bytes).toLocaleString()} bytes`) &&
      recoveryDialogText.includes('never silently overwrite a saved destination') &&
      readFileSync(smokePath).equals(previousDestinationBytes) &&
      readFileSync(sentinelProject).equals(sentinelBytes),
    recoveryDialogText.slice(0, 300),
  );
  await page.click('[data-testid=recovery-recover]');
  await page.waitForSelector('[data-testid=recovery-dialog]', { state: 'detached', timeout: 30000 });
  await page.waitForSelector('[data-testid=source-name]:has-text("synthetic-character.png")', { timeout: 15000 });
  await waitDirtyStatus(page);
  const recoveredStatus = await statusText(page);
  const recoveredSourceMeta = await page.locator('[data-testid=source-name]').getAttribute('title');
  check(
    'recovering loads the snapshot through the normal project parser and keeps it explicitly unsaved/dirty',
    recoveredStatus.includes('Unsaved changes') &&
      !recoveredStatus.includes('Saved locally') &&
      recoveredSourceMeta === 'synthetic-character.png' &&
      existsSync(recoveryFile) &&
      readFileSync(smokePath).equals(previousDestinationBytes),
    `status=${recoveredStatus} source=${recoveredSourceMeta}`,
  );

  // 5. Explicit save replaces the pre-existing destination atomically, marks saved and clears recovery.
  const preSaveStatus = await statusText(page);
  await page.click('[data-testid=save-btn]');
  await page.waitForFunction(
    () => {
      const t = document.querySelector('[data-testid="status-primary"]')?.textContent || '';
      return t.includes('Saved locally');
    },
    null,
    { timeout: 30000 },
  );
  await page.waitForFunction(() => !document.querySelector('[data-testid=project-transfer]'), null, { timeout: 15000 });
  const savedStatus = await statusText(page);
  const savedHeader = parseProjectHeader(smokePath);
  let recoveryClearedAfterSave = false;
  for (let i = 0; i < 80; i++) {
    if (!existsSync(recoveryFile) && !existsSync(recoveryMeta)) {
      recoveryClearedAfterSave = true;
      break;
    }
    await wait(100);
  }
  if (!recoveryClearedAfterSave) recoveryClearedAfterSave = !existsSync(recoveryFile) && !existsSync(recoveryMeta);
  const sourceAfterSave = ((await page.textContent('[data-testid=source-name]')) || '').trim();
  check(
    'explicit Save atomically replaces the pre-existing destination (only now), marks Saved locally and clears the recovery slot',
    preSaveStatus.includes('Unsaved changes') &&
      savedStatus === 'Saved locally' &&
      savedHeader.magic === 'FPOSBIN1' &&
      savedHeader.schemaVersion === 5 &&
      savedHeader.bytes > 1000 &&
      !readFileSync(smokePath).equals(previousDestinationBytes) &&
      recoveryClearedAfterSave &&
      sourceAfterSave === 'synthetic-character.png' &&
      readFileSync(sentinelProject).equals(sentinelBytes),
    `saved=${savedStatus} header=${JSON.stringify({ ...savedHeader, sha256: savedHeader.sha256?.slice(0, 12) })} cleared=${recoveryClearedAfterSave}`,
  );
  evidence.observed.explicitSave = { preSaveStatus, savedStatus, savedHeader, recoveryClearedAfterSave };

  // After a confirmed save, New does not prompt and leaves no recovery file.
  // At the host's default 125%-scaled inner width the responsive CSS hides the third
  // file action; trigger the same New handler programmatically (browser E2E clicks it visibly).
  await page.evaluate(() => document.querySelector('[data-testid=new-project-btn]')?.click());

  await page.waitForSelector('[data-testid=empty-dropzone]');
  const newDialogCount = await page.locator('[data-testid=unsaved-dialog]').count();
  check(
    'after a confirmed save, New project proceeds without guard and still leaves no recovery snapshot',
    newDialogCount === 0 && !existsSync(recoveryFile) && !existsSync(recoveryMeta),
  );

  // 6. Close guard Save path: dirty close -> Save -> native exit after atomic write.
  const savedHashBeforeSecond = sha(readFileSync(smokePath));
  await page.setInputFiles('[data-testid=image-file-input]', fixture2);
  await page.waitForSelector('[data-testid=source-name]:has-text("synthetic-character-1024.png")');
  await waitDirtyStatus(page);
  await page.evaluate(() => window.close());
  await page.waitForSelector('[data-testid=unsaved-dialog]', { timeout: 15000 });
  const closeSaveTitle = ((await page.textContent('#unsaved-dialog-title')) || '').trim();
  await page.click('[data-testid=unsaved-save]');
  const closeSaveExited = await waitForExit(session.proc, 25000);
  if (!closeSaveExited) killHard(session);
  try {
    session.browser.disconnect();
  } catch {}
  const savedHashAfterSecond = sha(readFileSync(smokePath));
  const secondHeader = parseProjectHeader(smokePath);
  evidence.observed.closeSaveLogTail = sanitize(readFileSync(session.logPath, 'utf8')).slice(-1200);
  session = null;
  check(
    'close guard Save writes the new project atomically to the destination, clears recovery and then exits the desktop host',
    closeSaveExited &&
      closeSaveTitle === 'Close FabPoser with unsaved changes?' &&
      savedHashAfterSecond !== savedHashBeforeSecond &&
      secondHeader.magic === 'FPOSBIN1' &&
      secondHeader.sourceSha256 === sha(readFileSync(fixture2)) &&
      !existsSync(recoveryFile) &&
      !existsSync(recoveryMeta),
    `exited=${closeSaveExited} oldHash=${savedHashBeforeSecond.slice(0, 12)} newHash=${savedHashAfterSecond.slice(0, 12)} source=${secondHeader.sourceSha256?.slice(0, 12)}`,
  );

  // 7. Close guard Discard path: dirty close -> Discard -> exits without touching destination.
  session = await launch('discard-close');
  page = session.page;
  await page.waitForSelector('[data-testid=empty-dropzone]', { timeout: 60000 });
  await page.setInputFiles('[data-testid=image-file-input]', fixture);
  await page.waitForSelector('[data-testid=source-name]:has-text("synthetic-character.png")');
  await wait(600);
  const destinationBeforeDiscard = sha(readFileSync(smokePath));
  await page.evaluate(() => window.close());
  await page.waitForSelector('[data-testid=unsaved-dialog]', { timeout: 15000 });
  await page.click('[data-testid=unsaved-discard]');
  const discardExited = await waitForExit(session.proc, 25000);
  if (!discardExited) killHard(session);
  try {
    session.browser.disconnect();
  } catch {}
  const destinationAfterDiscard = sha(readFileSync(smokePath));
  evidence.observed.discardCloseLogTail = sanitize(readFileSync(session.logPath, 'utf8')).slice(-1200);
  session = null;
  check(
    'close guard Discard exits without writing and leaves the existing destination and user project data untouched',
    discardExited && destinationAfterDiscard === destinationBeforeDiscard && readFileSync(sentinelProject).equals(sentinelBytes),
    `exited=${discardExited} destinationUnchanged=${destinationAfterDiscard === destinationBeforeDiscard}`,
  );

  // 8. Corrupt native recovery file is rejected honestly and can be explicitly discarded.
  mkdirSync(recoveryDir, { recursive: true });
  const corruptBytes = Buffer.from('not a valid fabposer project container');
  writeFileSync(recoveryFile, corruptBytes);
  writeFileSync(
    recoveryMeta,
    JSON.stringify({
      schemaVersion: 1,
      kind: 'fabposer-autosave',
      projectName: 'corrupt-native.fabposer',
      bytes: corruptBytes.length,
      savedAtUtc: new Date().toISOString(),
    }),
  );
  session = await launch('corrupt-recovery');
  page = session.page;
  await page.waitForSelector('[data-testid=recovery-dialog]', { timeout: 60000 });
  const corruptDialogText = ((await page.textContent('[data-testid=recovery-dialog]')) || '').replace(/\s+/g, ' ');
  await page.click('[data-testid=recovery-recover]');
  await page.waitForSelector('[data-testid=recovery-error]', { timeout: 15000 });
  const corruptErrorText = ((await page.textContent('[data-testid=recovery-error]')) || '').replace(/\s+/g, ' ');
  const sourceAfterCorrupt = ((await page.textContent('[data-testid=source-name]')) || '').trim();
  const emptyVisible = await page.locator('[data-testid=empty-dropzone]').isVisible();
  await page.click('[data-testid=recovery-discard]');
  await page.waitForSelector('[data-testid=recovery-dialog]', { state: 'detached', timeout: 15000 });
  await page.waitForSelector('[data-testid=empty-dropzone]');
  check(
    'corrupt native recovery file is rejected by the normal project parser, shows an explicit error and can be discarded explicitly',
    corruptDialogText.includes('corrupt-native.fabposer') &&
      corruptErrorText.includes('failed project validation') &&
      sourceAfterCorrupt === 'No image loaded' &&
      emptyVisible &&
      !existsSync(recoveryFile) &&
      !existsSync(recoveryMeta) &&
      readFileSync(sentinelProject).equals(sentinelBytes),
    `error=${corruptErrorText.slice(0, 180)}`,
  );
  await page.evaluate(() => window.close());
  await finishGraceful(session, 'corrupt-recovery-clean-exit');
  session = null;

  evidence.finishedAt = new Date().toISOString();
  evidence.summary = { total: checks.length, passed: checks.filter((c) => c.pass).length };
  mkdirSync(dirname(evidencePath), { recursive: true });
  writeFileSync(evidencePath, JSON.stringify(evidence, null, 2) + '\n');
  console.log(`desktop data-safety test passed ${evidence.summary.passed}/${evidence.summary.total}; evidence ${evidencePath}`);
} catch (err) {
  evidence.finishedAt = new Date().toISOString();
  evidence.error = sanitize(err instanceof Error ? (err.stack ?? err.message) : String(err)).slice(0, 3500);
  evidence.summary = { total: checks.length, passed: checks.filter((c) => c.pass).length };
  mkdirSync(dirname(evidencePath), { recursive: true });
  writeFileSync(evidencePath, JSON.stringify(evidence, null, 2) + '\n');
  console.error(`DESKTOP DATA SAFETY TEST FAILED: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
} finally {
  if (session) {
    killHard(session);
    await wait(500);
  }
}
