// v0.9.2 Windows installer lifecycle validation on the current host.
// Installs a real per-user Inno Setup build into an isolated directory, launches
// the installed app (first-run/manual save/project association), upgrades from
// a 0.9.0 installer-version fixture, uninstalls, and verifies user data survival.
// This is NOT a clean-machine/VM test; that remains pending.
import { chromium } from 'playwright-core';
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer as createNetServer } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const arg = (name, fallback = '') => {
  const prefix = `--${name}=`;
  const eq = args.find((a) => a.startsWith(prefix));
  if (eq !== undefined) return eq.slice(prefix.length);
  const i = args.indexOf(`--${name}`);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : fallback;
};
const outRoot = resolve(root, arg('out', join('tests', 'e2e-output', 'installer', 'lifecycle')));
const evidencePath = resolve(root, arg('evidence', join('docs', 'evidence', 'v092-installer-lifecycle.json')));
const oldInstaller = resolve(
  root,
  arg('old-installer', join('tests', 'e2e-output', 'installer', 'fixtures', 'FabPoser-Setup-0.9.0-x64.exe')),
);
const newInstaller = resolve(root, arg('new-installer', join('dist', 'installer', 'FabPoser-Setup-0.9.2-x64.exe')));
const sourceFixture = join(root, 'tests', 'fixtures', 'generated', 'synthetic-character.png');
const setupLogDir = join(outRoot, 'logs');
const installDir = join(outRoot, 'install');
const dataRoot = join(outRoot, 'appdata');
const modelsDir = join(outRoot, 'models');
const savedProject = join(outRoot, 'Saved Project è', 'installed manual save.fabposer');
const UNINSTALL_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\{B6F5A7B4-9D2E-4A17-8F6D-4C8B5B5E6A71}_is1';
const APP_ID = 'FabPoser.Project';

const sha = (buf) => createHash('sha256').update(buf).digest('hex');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const sanitize = (text) =>
  String(text || '')
    .split(root)
    .join('<repo>')
    .replace(/[A-Za-z]:\\Users\\[^\\\s"']+/gi, '<user>')
    .replace(/[A-Za-z]:\/Users\/[^/\s"']+/gi, '<user>');
const checks = [];
const evidence = {
  startedAt: new Date().toISOString(),
  kind: 'fabposer-v092-windows-installer-lifecycle',
  scopeNote:
    'Actual non-admin per-user Inno Setup install/upgrade/uninstall on the development Windows 10 host with isolated install/data directories. Not a disposable clean-VM/clean-machine test; code signing and WebView2-missing bootstrapper execution were not exercised.',
  upgradeFixtureNote:
    'The 0.9.0 installer fixture carries the retained v0.9.1 payload with 0.9.0 installer/registry metadata; it validates Inno Setup upgrade mechanics, data preservation and transition from the published v0.9.0 release layout, not a historical v0.8.1 migration or a v0.9.2-payload downgrade fixture.',
  checks,
};
const check = (name, pass, detail = '') => {
  checks.push({ name, pass: Boolean(pass), detail: sanitize(String(detail)).slice(0, 600) });
  console.log(`${pass ? 'ok  ' : 'FAIL'} ${name}${detail ? ' - ' + sanitize(String(detail)).slice(0, 260) : ''}`);
  if (!pass) throw new Error(`CHECK FAILED: ${name} ${detail}`);
};
function run(command, commandArgs, options = {}) {
  return spawnSync(command, commandArgs, { cwd: root, encoding: 'utf8', ...options });
}
function regQuery(key, valueName = null) {
  const res = run('reg', ['query', key, ...(valueName === null ? [] : valueName === '' ? ['/ve'] : ['/v', valueName])]);
  if (res.status !== 0) return null;
  if (valueName === null) return res.stdout;
  for (const line of res.stdout.split(/\r?\n/)) {
    const m = line.match(/^\s*(.*?)\s+REG_(?:SZ|EXPAND_SZ|DWORD|QWORD)\s+(.*)$/);
    if (!m) continue;
    const name = m[1].trim();
    if ((valueName === '' && name === '(Default)') || name.toLowerCase() === valueName.toLowerCase()) {
      return m[2].trim() === '(value not set)' ? null : m[2].trim();
    }
  }
  return null;
}
function regKeyExists(key) {
  return run('reg', ['query', key]).status === 0;
}
function shortcutPaths() {
  const programs = join(process.env.APPDATA || '', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'FabPoser', 'FabPoser.lnk');
  const desktopCandidates = [
    join(process.env.USERPROFILE || '', 'Desktop', 'FabPoser.lnk'),
    join(process.env.OneDrive || '', 'Desktop', 'FabPoser.lnk'),
  ].filter((p) => p && !p.startsWith('\\Desktop'));
  return { startMenu: programs, desktop: desktopCandidates.find((p) => existsSync(p)) || desktopCandidates[0] };
}
async function freePort() {
  return await new Promise((resolvePort, reject) => {
    const s = createNetServer();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const p = s.address().port;
      s.close(() => resolvePort(p));
    });
  });
}
async function waitHttpReady(port, timeoutMs = 90000) {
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
async function launchInstalled(label, extraArgs = [], smokePath = null) {
  const port = await freePort();
  const logPath = join(setupLogDir, `${label}.desktop.log`);
  const exe = join(installDir, 'FabPoser.Desktop.exe');
  if (!existsSync(exe)) throw new Error(`Installed executable missing: ${exe}`);
  const proc = spawn(
    exe,
    [
      '--packaged',
      '--test-diagnostics',
      `--data-root=${dataRoot}`,
      `--models-dir=${modelsDir}`,
      `--log=${logPath}`,
      `--remote-debugging-port=${port}`,
      ...(smokePath ? [`--smoke-project-save-path=${smokePath}`] : []),
      ...extraArgs,
    ],
    { stdio: 'ignore', cwd: installDir },
  );
  if (!(await waitHttpReady(port))) throw new Error('Installed app CDP did not open');
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`, { timeout: 120000 });
  const ctx = browser.contexts()[0];
  let page = null;
  for (let i = 0; i < 240 && !page; i++) {
    page = ctx.pages().find((p) => p.url().includes('fabposer.local'));
    if (!page && ctx.pages().length > 0) page = ctx.pages().find((p) => !p.url().startsWith('devtools'));
    if (!page) await wait(400);
  }
  if (!page) throw new Error('Installed FabPoser page not found');
  page.setDefaultTimeout(120000);
  return { proc, browser, page, logPath };
}
async function closeInstalled(session) {
  try {
    await session.page?.evaluate(() => window.close());
  } catch {}
  try {
    session.browser?.disconnect?.();
  } catch {}
  await wait(1500);
  try {
    if (session.proc?.pid) run('taskkill', ['/PID', String(session.proc.pid), '/T', '/F']);
  } catch {}
  await wait(300);
}

let oldInstalled = false;
let sentinelModelPath = null;
let sentinelProjectPath = null;
let sentinelModelSha = null;
let sentinelProjectSha = null;
const desktopSessions = [];

try {
  if (!existsSync(oldInstaller)) throw new Error(`Missing old installer fixture: ${oldInstaller}`);
  if (!existsSync(newInstaller)) throw new Error(`Missing new installer: ${newInstaller}`);
  if (!existsSync(sourceFixture)) throw new Error(`Missing fixture: ${sourceFixture}`);
  if (regKeyExists(UNINSTALL_KEY)) {
    throw new Error('A FabPoser installation already exists for this user; refusing to overwrite or uninstall an existing user install.');
  }
  rmSync(outRoot, { recursive: true, force: true });
  mkdirSync(outRoot, { recursive: true });
  mkdirSync(setupLogDir, { recursive: true });
  mkdirSync(installDir, { recursive: true });
  mkdirSync(dataRoot, { recursive: true });
  mkdirSync(modelsDir, { recursive: true });
  mkdirSync(dirname(savedProject), { recursive: true });

  const isAdmin = (() => {
    const res = run('powershell', [
      '-NoProfile',
      '-Command',
      '([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)',
    ]);
    return /true/i.test(res.stdout || '');
  })();
  check('lifecycle validation runs without administrator privileges', isAdmin === false, `isAdmin=${isAdmin}`);
  const webviewPv =
    regQuery('HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\EdgeUpdate\\Clients\\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}', 'pv') ||
    regQuery('HKCU\\Software\\Microsoft\\EdgeUpdate\\Clients\\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}', 'pv');
  evidence.webView2RuntimePv = webviewPv;
  check('host WebView2 Runtime detected by installer prerequisite check', Boolean(webviewPv && webviewPv !== '0.0.0.0'), webviewPv || '');

  // User-data sentinels outside the install directory must survive install/upgrade/uninstall.
  const realUserDataRoot = join(process.env.LOCALAPPDATA || '', 'FabPoser');
  mkdirSync(join(realUserDataRoot, 'Models'), { recursive: true });
  mkdirSync(join(realUserDataRoot, 'Projects'), { recursive: true });
  const suffix = `${Date.now()}-${randomBytes(4).toString('hex')}`;
  sentinelModelPath = join(realUserDataRoot, 'Models', `v092-lifecycle-cache-${suffix}.onnx`);
  sentinelProjectPath = join(realUserDataRoot, 'Projects', `v092-lifecycle-project-${suffix}.fabposer`);
  const modelBytes = Buffer.from('v090 user model cache sentinel — uninstall must preserve');
  const projectBytes = Buffer.from('v090 user project sentinel — uninstall must preserve');
  writeFileSync(sentinelModelPath, modelBytes);
  writeFileSync(sentinelProjectPath, projectBytes);
  sentinelModelSha = sha(modelBytes);
  sentinelProjectSha = sha(projectBytes);
  evidence.userDataSentinels = {
    modelRelative: 'Models/' + sentinelModelPath.split(/[\\/]/).pop(),
    projectRelative: 'Projects/' + sentinelProjectPath.split(/[\\/]/).pop(),
  };

  // 1. Install old version fixture silently per-user.
  const oldLog = join(setupLogDir, 'install-0.9.0.log');
  const installOld = run(
    oldInstaller,
    ['/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', `/DIR=${installDir}`, '/TASKS=startmenuicon,desktopicon', `/LOG=${oldLog}`],
    { timeout: 180000 },
  );
  oldInstalled = installOld.status === 0;
  check(
    'silent per-user install of 0.9.0 upgrade fixture succeeds without elevation',
    installOld.status === 0 && existsSync(join(installDir, 'FabPoser.Desktop.exe')) && existsSync(join(installDir, 'web', 'index.html')),
    `exit=${installOld.status} stderr=${(installOld.stderr || '').slice(0, 120)}`,
  );
  const installedFiles = [];
  function walk(dir, base = dir) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, entry.name);
      if (entry.isDirectory()) walk(p, base);
      else installedFiles.push(p);
    }
  }
  walk(installDir);
  const stagedForbidden = installedFiles.filter((f) => /\.(onnx|safetensors|pt|pth|gguf)$/i.test(f) || /[\\/]models[\\/]/i.test(f));
  check(
    'installed payload contains no model weights; model cache and user data stay outside the install directory',
    stagedForbidden.length === 0 && !existsSync(join(installDir, 'web', 'models')),
    `files=${installedFiles.length} forbidden=${stagedForbidden.length}`,
  );
  const uninstallString = regQuery(UNINSTALL_KEY, 'UninstallString') || '';
  const installLocation = (regQuery(UNINSTALL_KEY, 'InstallLocation') || '').replace(/^"|"$/g, '').replace(/[\\/]+$/, '');
  check(
    'uninstall registry metadata records 0.9.0 and per-user install location',
    regQuery(UNINSTALL_KEY, 'DisplayVersion') === '0.9.0' &&
      (regQuery(UNINSTALL_KEY, 'DisplayName') || '').startsWith('FabPoser') &&
      /unins\d+\.exe/i.test(uninstallString) &&
      installLocation.toLowerCase() === installDir.toLowerCase(),
    `DisplayVersion=${regQuery(UNINSTALL_KEY, 'DisplayVersion')} InstallLocation=${sanitize(installLocation)} UninstallString=${sanitize(uninstallString).slice(0, 100)}`,
  );
  const associationFposer = regQuery('HKCU\\Software\\Classes\\.fposer', '');
  const associationFabposer = regQuery('HKCU\\Software\\Classes\\.fabposer', '');
  const commandValue = regQuery('HKCU\\Software\\Classes\\FabPoser.Project\\shell\\open\\command', '') || '';
  const expectedCommand = `"${join(installDir, 'FabPoser.Desktop.exe')}" --packaged --project-file="%1"`;
  check(
    'project file associations .fposer/.fabposer and exact quoted open command registered per-user',
    associationFposer === APP_ID && associationFabposer === APP_ID && commandValue.toLowerCase() === expectedCommand.toLowerCase(),
    `fposer=${associationFposer} command=${commandValue.slice(0, 180)} expected=${expectedCommand.slice(0, 180)}`,
  );
  const shortcuts = shortcutPaths();
  check(
    'Start Menu and optional Desktop shortcuts created',
    existsSync(shortcuts.startMenu) && existsSync(join(shortcuts.desktop || '')),
    `start=${sanitize(shortcuts.startMenu)} desktop=${sanitize(shortcuts.desktop || '')}`,
  );

  // 2. Launch installed app, complete first-run, import manual image, save project.
  const firstSession = await launchInstalled('installed-first-run', [], savedProject);
  desktopSessions.push(firstSession);
  await firstSession.page.waitForSelector('[data-testid=first-run-dialog]', { timeout: 60000 });
  const installedFirstRun = await firstSession.page.evaluate(() => ({
    text: (document.querySelector('[data-testid="first-run-dialog"]')?.textContent || '').replace(/\s+/g, ' '),
    title: document.title,
    url: location.href,
  }));
  check(
    'installed app starts, resolves installed web content and shows first-run setup',
    installedFirstRun.url === 'https://fabposer.local/index.html' &&
      installedFirstRun.text.includes('Welcome to FabPoser') &&
      /FabPoser v0\.9\.\d+ loaded/.test(installedFirstRun.text) &&
      installedFirstRun.text.includes('Continue in manual / CPU mode'),
    `${installedFirstRun.url} text=${installedFirstRun.text.slice(0, 220)}`,
  );
  await firstSession.page.click('[data-testid=first-run-continue]');
  await firstSession.page.waitForSelector('[data-testid=first-run-dialog]', { state: 'detached', timeout: 15000 });
  const fixtureB64 = readFileSync(sourceFixture).toString('base64');
  await firstSession.page.evaluate((b64) => {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const file = new File([bytes], 'synthetic-character.png', { type: 'image/png' });
    const dt = new DataTransfer();
    dt.items.add(file);
    const input = document.querySelector('[data-testid=image-file-input]');
    input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }, fixtureB64);
  await firstSession.page.waitForFunction(
    () => (document.querySelector('[data-testid="source-name"]')?.textContent || '').includes('synthetic-character.png'),
    null,
    { timeout: 60000 },
  );
  await firstSession.page.click('[data-testid=mode-layers]');
  await firstSession.page.waitForSelector('[data-testid=layer-tree]', { timeout: 30000 });
  await firstSession.page.click('[data-testid=save-btn]');
  await firstSession.page.waitForFunction(
    () => (document.querySelector('[data-testid="toast"]')?.textContent || '').includes('saved atomically'),
    null,
    { timeout: 60000 },
  );
  const savedBytes = readFileSync(savedProject);
  evidence.installedManualSave = { bytes: savedBytes.length, magic: savedBytes.subarray(0, 8).toString('ascii') };
  check(
    'installed manual/CPU workflow imports image, opens layer workspace and saves binary v5 project',
    savedBytes.subarray(0, 8).toString('ascii') === 'FPOSBIN1' &&
      savedBytes.length > 1000 &&
      !existsSync(join(installDir, 'web', 'models')),
    JSON.stringify(evidence.installedManualSave),
  );
  await closeInstalled(firstSession);

  // 3. Launch via --project-file (what the registered shell association invokes) and verify open.
  const assocSession = await launchInstalled('installed-project-association', [`--project-file=${savedProject}`]);
  desktopSessions.push(assocSession);
  await assocSession.page.waitForSelector('[data-testid=empty-dropzone]', { timeout: 60000 });
  await assocSession.page.waitForFunction(
    () =>
      (document.querySelector('[data-testid="toast"]')?.textContent || '').includes('Project reopened') &&
      (document.querySelector('[data-testid="source-name"]')?.textContent || '').includes('synthetic-character.png'),
    null,
    { timeout: 60000 },
  );
  const associationOpened = await assocSession.page.evaluate(() => ({
    source: (document.querySelector('[data-testid="source-name"]')?.textContent || '').trim(),
    firstRun: Boolean(document.querySelector('[data-testid="first-run-dialog"]')),
    toast: (document.querySelector('[data-testid="toast"]')?.textContent || '').replace(/\s+/g, ' '),
  }));
  check(
    'registered project association command opens the saved project in the installed app',
    associationOpened.source.includes('synthetic-character.png') && associationOpened.firstRun === false,
    JSON.stringify(associationOpened).slice(0, 240),
  );
  await closeInstalled(assocSession);

  // 4. Upgrade in place to 0.9.2.
  const newLog = join(setupLogDir, 'upgrade-0.9.2.log');
  const upgrade = run(
    newInstaller,
    ['/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', `/DIR=${installDir}`, '/TASKS=startmenuicon,desktopicon', `/LOG=${newLog}`],
    { timeout: 180000 },
  );
  check(
    'in-place upgrade to 0.9.2 succeeds and updates installed files',
    upgrade.status === 0 &&
      existsSync(join(installDir, 'FabPoser.Desktop.exe')) &&
      existsSync(join(installDir, 'web', 'index.html')) &&
      regQuery(UNINSTALL_KEY, 'DisplayVersion') === '0.9.2' &&
      (() => {
        const webAssets = join(installDir, 'web', 'assets');
        if (!existsSync(webAssets)) return false;
        return readdirSync(webAssets)
          .filter((f) => /^index-.*\.js$/.test(f))
          .some((f) => readFileSync(join(webAssets, f), 'utf8').includes('0.9.2'));
      })(),
    `exit=${upgrade.status} DisplayVersion=${regQuery(UNINSTALL_KEY, 'DisplayVersion')}`,
  );
  const shortcutsAfterUpgrade = shortcutPaths();
  check(
    'upgrade preserves file associations, shortcuts and user model/project sentinels',
    regQuery('HKCU\\Software\\Classes\\.fposer', '') === APP_ID &&
      existsSync(shortcutsAfterUpgrade.startMenu) &&
      existsSync(sentinelModelPath) &&
      existsSync(sentinelProjectPath) &&
      sha(readFileSync(sentinelModelPath)) === sentinelModelSha &&
      sha(readFileSync(sentinelProjectPath)) === sentinelProjectSha,
    `assoc=${regQuery('HKCU\\Software\\Classes\\.fposer', '')}`,
  );

  // Quick startup after upgrade verifies the installed payload still launches.
  const postUpgrade = await launchInstalled('post-upgrade-startup');
  desktopSessions.push(postUpgrade);
  await postUpgrade.page.waitForSelector('[data-testid=empty-dropzone]', { timeout: 60000 });
  const postUpgradeState = await postUpgrade.page.evaluate(() => ({
    firstRun: Boolean(document.querySelector('[data-testid="first-run-dialog"]')),
    title: document.title,
  }));
  check(
    'upgraded installed app launches with persisted onboarding state',
    postUpgradeState.firstRun === false && postUpgradeState.title.includes('FabPoser'),
    JSON.stringify(postUpgradeState),
  );
  await closeInstalled(postUpgrade);

  // 5. Uninstall and verify complete cleanup of app/registry/shortcuts while user data survives.
  const uninstaller = join(installDir, 'unins000.exe');
  const uninstallLog = join(setupLogDir, 'uninstall.log');
  const uninstall = run(uninstaller, ['/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', `/LOG=${uninstallLog}`], { timeout: 120000 });
  let installDirGone = false;
  for (let i = 0; i < 60; i++) {
    const leftovers = ['FabPoser.Desktop.exe', 'web', 'worker', 'licenses', 'docs', 'unins000.exe'].filter((name) =>
      existsSync(join(installDir, name)),
    );
    if (leftovers.length === 0) {
      installDirGone = true;
      break;
    }
    await wait(500);
  }
  const uninstallLeftovers = ['FabPoser.Desktop.exe', 'web', 'worker', 'licenses', 'docs', 'unins000.exe'].filter((name) =>
    existsSync(join(installDir, name)),
  );
  check(
    'silent uninstall removes installed executable, web content, worker/license payload and uninstaller files',
    uninstall.status === 0 && installDirGone,
    `exit=${uninstall.status} leftovers=${uninstallLeftovers.join(',') || 'none'}`,
  );
  await wait(800);
  const shortcutsAfterUninstall = shortcutPaths();
  check(
    'uninstall removes per-user associations, ProgID, capabilities, registration and shortcuts',
    !regKeyExists(UNINSTALL_KEY) &&
      !regQuery('HKCU\\Software\\Classes\\.fposer', '') &&
      !regQuery('HKCU\\Software\\Classes\\.fabposer', '') &&
      !regKeyExists('HKCU\\Software\\Classes\\FabPoser.Project') &&
      !regKeyExists('HKCU\\Software\\FabPoser\\Capabilities') &&
      !regQuery('HKCU\\Software\\RegisteredApplications', 'FabPoser') &&
      !existsSync(shortcutsAfterUninstall.startMenu) &&
      !existsSync(shortcutsAfterUninstall.desktop || ''),
    `uninstallKey=${regKeyExists(UNINSTALL_KEY)} assoc=${regQuery('HKCU\\Software\\Classes\\.fposer', '')} progId=${regKeyExists('HKCU\\Software\\Classes\\FabPoser.Project')} caps=${regKeyExists('HKCU\\Software\\FabPoser\\Capabilities')}`,
  );
  check(
    'uninstall preserves user projects and model cache outside the install directory',
    existsSync(sentinelModelPath) &&
      existsSync(sentinelProjectPath) &&
      sha(readFileSync(sentinelModelPath)) === sentinelModelSha &&
      sha(readFileSync(sentinelProjectPath)) === sentinelProjectSha &&
      existsSync(savedProject),
    `modelPreserved=${existsSync(sentinelModelPath)} projectPreserved=${existsSync(sentinelProjectPath)}`,
  );
  oldInstalled = false;
  evidence.finishedAt = new Date().toISOString();
  evidence.summary = { total: checks.length, passed: checks.filter((c) => c.pass).length };
  writeFileSync(evidencePath, JSON.stringify(evidence, null, 2) + '\n');
  console.log(`installer lifecycle checks passed ${evidence.summary.passed}/${evidence.summary.total}; evidence ${evidencePath}`);
} catch (err) {
  evidence.finishedAt = new Date().toISOString();
  evidence.error = sanitize(err instanceof Error ? (err.stack ?? err.message) : String(err)).slice(0, 3000);
  evidence.summary = { total: checks.length, passed: checks.filter((c) => c.pass).length };
  writeFileSync(evidencePath, JSON.stringify(evidence, null, 2) + '\n');
  console.error(`INSTALLER LIFECYCLE FAILED: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
} finally {
  for (const session of desktopSessions) await closeInstalled(session);
  try {
    if (oldInstalled && existsSync(join(installDir, 'unins000.exe'))) {
      run(join(installDir, 'unins000.exe'), ['/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART'], { timeout: 120000 });
      await wait(2000);
    }
  } catch {}
  for (const p of [sentinelModelPath, sentinelProjectPath]) {
    try {
      if (p && existsSync(p)) rmSync(p, { force: true });
    } catch {}
  }
}
