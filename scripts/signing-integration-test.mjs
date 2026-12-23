// v0.9.1 Signing integration test with an ephemeral, non-production self-signed
// development certificate. Proves: fail-closed unsigned production build,
// Signtool file signing, Inno Setup SignTool signing of installer/uninstaller,
// strict release-verify failure for untrusted dev cert, and explicit
// --development-certificate verification. NEVER labels this production signing.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scanAuthenticode } from './lib/authenticode.mjs';
import { defaultFindSigntool } from './lib/signing.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const arg = (name, fallback = '') => {
  const prefix = `--${name}=`;
  const eq = argv.find((a) => a.startsWith(prefix));
  if (eq !== undefined) return eq.slice(prefix.length);
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && i + 1 < argv.length ? argv[i + 1] : fallback;
};
const outDir = resolve(root, arg('out', join('tests', 'e2e-output', 'signing-integration')));
const evidencePath = resolve(root, arg('evidence', join('docs', 'evidence', 'v092-signing-integration.json')));
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const version = pkg.version;
const artifactName = `FabPoser-Setup-${version}-signing-test-x64.exe`;
const artifactPath = join(root, 'dist', 'installer', artifactName);
const installDir = join(outDir, 'install');
const UNINSTALL_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\{B6F5A7B4-9D2E-4A17-8F6D-4C8B5B5E6A71}_is1';
const subject = 'CN=FabPoser Development Test';
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const sanitize = (text) =>
  String(text || '')
    .split(root)
    .join('<repo>')
    .replace(/[A-Za-z]:\\Users\\[^\\\s"']+/gi, '<user>')
    .replace(/[A-Za-z]:\/Users\/[^/\s"']+/gi, '<user>');
const checks = [];
const evidence = {
  schemaVersion: 1,
  kind: 'fabposer-v092-signing-integration',
  startedAt: new Date().toISOString(),
  scopeNote:
    'Development-only self-signed certificate integration test of Signtool + Inno Setup SignTool + release:verify policy. This is NOT production signing; production signing credentials are pending. Ephemeral certificate is removed after the test.',
  productionReady: false,
  checks,
};
const check = (name, pass, detail = '') => {
  checks.push({ name, pass: Boolean(pass), detail: sanitize(String(detail)).slice(0, 500) });
  console.log(`${pass ? 'ok  ' : 'FAIL'} ${name}${detail ? ' - ' + sanitize(String(detail)).slice(0, 240) : ''}`);
  if (!pass) throw new Error(`CHECK FAILED: ${name} ${detail}`);
};

function run(command, args, options = {}) {
  return spawnSync(command, args, { cwd: root, encoding: 'utf8', timeout: 600000, ...options });
}
function regExists() {
  return run('reg', ['query', UNINSTALL_KEY]).status === 0;
}
function createDevCert() {
  const script = `$c = New-SelfSignedCertificate -Type CodeSigningCert -Subject '${subject}' -CertStoreLocation Cert:\\CurrentUser\\My -NotAfter (Get-Date).AddDays(2); [pscustomobject]@{ thumbprint = $c.Thumbprint; subject = $c.Subject } | ConvertTo-Json -Compress`;
  const res = run('powershell', ['-NoProfile', '-Command', script]);
  if (res.status !== 0) throw new Error(`Could not create development test certificate: ${res.stderr || res.stdout}`);
  return JSON.parse(res.stdout.trim());
}
function removeDevCert(thumbprint) {
  if (!thumbprint) return true;
  run('powershell', [
    '-NoProfile',
    '-Command',
    `Remove-Item -LiteralPath 'Cert:\\CurrentUser\\My\\${thumbprint}' -Force -ErrorAction SilentlyContinue`,
  ]);
  const exists = run('powershell', ['-NoProfile', '-Command', `Test-Path -LiteralPath 'Cert:\\CurrentUser\\My\\${thumbprint}'`]);
  return !/true/i.test(exists.stdout || '');
}

let certThumbprint = null;
let signedInstalled = false;
try {
  if (regExists()) {
    throw new Error('A per-user FabPoser installation already exists; refusing to run signing integration install/uninstall over it.');
  }
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  if (!existsSync(join(root, 'dist', 'index.html'))) throw new Error('dist/index.html is missing; run npm run build first.');
  const signtoolPath = process.env.FABPOSER_SIGNTOOL_PATH || defaultFindSigntool(process.env);
  if (!signtoolPath) throw new Error('signtool.exe was not found.');

  // 1. Production build must fail closed when no signing configuration and no
  // explicit unsigned development flag are present.
  const cleanEnv = { ...process.env };
  for (const key of Object.keys(cleanEnv)) {
    if (key.startsWith('FABPOSER_SIGN') || key.startsWith('FABPOSER_ALLOW_UNSIGNED') || key.startsWith('FABPOSER_ARTIFACT')) {
      delete cleanEnv[key];
    }
  }
  const failClosed = run(
    process.execPath,
    ['scripts/build-installer.mjs', '--skip-build', '--artifact-suffix=-should-fail', '--evidence', join(outDir, 'should-fail.json')],
    { env: cleanEnv },
  );
  check(
    'unsigned production build fails closed without explicit development mode',
    failClosed.status !== 0 && /Signing is required for production builds/i.test(`${failClosed.stdout}\n${failClosed.stderr}`),
    `exit=${failClosed.status}`,
  );

  // 2. Create ephemeral development cert, sign our app files + installer/uninstaller.
  const cert = createDevCert();
  certThumbprint = cert.thumbprint;
  check('ephemeral development code-signing certificate created in CurrentUser\\My', /^[0-9A-F]{40}$/.test(certThumbprint), certThumbprint);
  const signEnv = {
    ...cleanEnv,
    FABPOSER_SIGN_MODE: 'cert-store',
    FABPOSER_SIGN_CERT_THUMBPRINT: certThumbprint,
    FABPOSER_SIGN_STORE: 'CurrentUser',
    FABPOSER_SIGN_EXPECTED_SUBJECT: subject,
    FABPOSER_SIGNTOOL_PATH: signtoolPath,
  };
  const buildEvidencePath = join(outDir, 'dev-signed-build.json');
  const build = run(
    process.execPath,
    [
      'scripts/build-installer.mjs',
      '--skip-build',
      '--development-certificate',
      '--artifact-suffix=-signing-test',
      '--evidence',
      buildEvidencePath,
    ],
    { env: signEnv, stdio: 'pipe' },
  );
  evidence.buildExit = build.status;
  if (build.status !== 0) {
    throw new Error(`Development-signed build failed: ${sanitize(`${build.stdout}\n${build.stderr}`).slice(-1500)}`);
  }
  const buildEvidence = JSON.parse(readFileSync(buildEvidencePath, 'utf8'));
  check(
    'Signtool signs FabPoser.Desktop.exe/.dll and Inno Setup SignTool signs installer with SHA-256 + RFC 3161 timestamp',
    existsSync(artifactPath) &&
      buildEvidence.signing.mode === 'cert-store' &&
      buildEvidence.signing.developmentCertificateTest === true &&
      buildEvidence.signing.productionSigned === false &&
      buildEvidence.signing.signedFiles.length === 2 &&
      buildEvidence.signing.signedFiles.every((r) => r.ok && r.timestampOk && r.thumbprint === certThumbprint) &&
      buildEvidence.signing.installer?.ok === true &&
      buildEvidence.signing.installer?.timestampOk === true &&
      buildEvidence.artifact.codeSigned === true,
    `artifact=${artifactName} sha256=${buildEvidence.artifact.sha256.slice(0, 16)}…`,
  );
  evidence.devSignedArtifact = {
    relativePath: `dist/installer/${artifactName}`,
    bytes: statSync(artifactPath).size,
    sha256: sha(readFileSync(artifactPath)),
    subject,
    thumbprint: certThumbprint,
    timestampUrl: buildEvidence.signing.timestampUrl,
  };

  // 3. Strict release verification must reject the untrusted development cert.
  const strictVerifyPath = join(outDir, 'strict-verify.json');
  const strictVerify = run(
    process.execPath,
    [
      'scripts/release-verify.mjs',
      '--installer',
      `dist/installer/${artifactName}`,
      '--build-evidence',
      buildEvidencePath,
      '--evidence',
      strictVerifyPath,
    ],
    { env: signEnv },
  );
  const strictReport = existsSync(strictVerifyPath) ? JSON.parse(readFileSync(strictVerifyPath, 'utf8')) : null;
  check(
    'strict release:verify rejects an untrusted development certificate (fail-closed)',
    strictVerify.status !== 0 &&
      strictReport?.ok === false &&
      strictReport?.productionReady === false &&
      strictReport?.failures?.some(
        (f) => f.role === 'our-artifact' && /signature status UnknownError is not acceptable/i.test(f.reason || ''),
      ),
    `exit=${strictVerify.status} failures=${strictReport?.failures?.length ?? 'none'}`,
  );

  // 4. Explicit development-certificate mode verifies signer identity but marks
  // productionReady=false.
  const devVerifyPath = join(outDir, 'dev-verify.json');
  const devVerify = run(
    process.execPath,
    [
      'scripts/release-verify.mjs',
      '--development-certificate',
      '--installer',
      `dist/installer/${artifactName}`,
      '--build-evidence',
      buildEvidencePath,
      '--evidence',
      devVerifyPath,
    ],
    { env: signEnv },
  );
  const devVerifyReport = existsSync(devVerifyPath) ? JSON.parse(readFileSync(devVerifyPath, 'utf8')) : null;
  check(
    'explicit --development-certificate verification accepts pinned dev signer and marks productionReady=false',
    devVerify.status === 0 &&
      devVerifyReport?.ok === true &&
      devVerifyReport?.productionReady === false &&
      devVerifyReport?.certificateKind === 'development-test-only-untrusted-self-signed' &&
      devVerifyReport?.fileCounts?.ourArtifacts === 3 &&
      devVerifyReport?.fileCounts?.microsoftRuntime === 245,
    `exit=${devVerify.status} files=${devVerifyReport?.fileCounts?.ourArtifacts}/${devVerifyReport?.fileCounts?.microsoftRuntime}`,
  );

  // 5. Install the dev-signed installer, verify installed app + uninstaller
  // signatures, then uninstall and verify cleanup.
  const installLog = join(outDir, 'install.log');
  const install = run(
    artifactPath,
    ['/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', `/DIR=${installDir}`, '/TASKS=', `/LOG=${installLog}`],
    { timeout: 240000 },
  );
  signedInstalled = install.status === 0 && existsSync(join(installDir, 'unins000.exe'));
  check(
    'dev-signed installer completes per-user installation',
    signedInstalled,
    `exit=${install.status} installDir=${existsSync(installDir)}`,
  );
  const installedTargets = [
    join(installDir, 'FabPoser.Desktop.exe'),
    join(installDir, 'FabPoser.Desktop.dll'),
    join(installDir, 'unins000.exe'),
  ];
  for (const p of installedTargets) {
    if (!existsSync(p)) throw new Error(`Installed target missing: ${p}`);
  }
  const installedScan = scanAuthenticode(installedTargets);
  const uninstallerRow = installedScan.find((r) => r.path.toLowerCase().endsWith('unins000.exe'));
  check(
    'installed executable, managed DLL and Inno uninstaller are signed by the configured development certificate with timestamps',
    installedScan.every(
      (r) => r.subject === subject && String(r.thumbprint || '').toUpperCase() === certThumbprint && Boolean(r.timestampSubject),
    ),
    installedScan.map((r) => `${r.path.split(/[\\/]/).pop()}:${r.status}`).join(' '),
  );
  evidence.installedSignatures = installedScan.map((r) => ({
    file: r.path.split(/[\\/]/).pop(),
    status: r.status,
    subject: r.subject,
    thumbprint: r.thumbprint,
    timestampSubject: r.timestampSubject,
  }));
  evidence.uninstallerSignature = uninstallerRow
    ? { status: uninstallerRow.status, subject: uninstallerRow.subject, timestampSubject: uninstallerRow.timestampSubject }
    : null;

  const uninstall = run(
    join(installDir, 'unins000.exe'),
    ['/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', `/LOG=${join(outDir, 'uninstall.log')}`],
    { timeout: 180000 },
  );
  for (let i = 0; i < 60; i++) {
    if (!existsSync(join(installDir, 'unins000.exe')) && !existsSync(join(installDir, 'FabPoser.Desktop.exe'))) break;
    await wait(500);
  }
  signedInstalled = false;
  await wait(500);
  check(
    'dev-signed uninstaller removes installed app payload and uninstall registry metadata',
    uninstall.status === 0 &&
      !existsSync(join(installDir, 'FabPoser.Desktop.exe')) &&
      !existsSync(join(installDir, 'unins000.exe')) &&
      !regExists(),
    `uninstallExit=${uninstall.status} exe=${existsSync(join(installDir, 'FabPoser.Desktop.exe'))} reg=${regExists()}`,
  );

  evidence.finishedAt = new Date().toISOString();
  evidence.summary = { total: checks.length, passed: checks.filter((c) => c.pass).length };
  mkdirSync(dirname(evidencePath), { recursive: true });
  writeFileSync(evidencePath, JSON.stringify(evidence, null, 2) + '\n');
  console.log(`signing integration checks passed ${evidence.summary.passed}/${evidence.summary.total}; evidence ${evidencePath}`);
} catch (err) {
  evidence.finishedAt = new Date().toISOString();
  evidence.error = sanitize(err instanceof Error ? (err.stack ?? err.message) : String(err)).slice(0, 3000);
  evidence.summary = { total: checks.length, passed: checks.filter((c) => c.pass).length };
  mkdirSync(dirname(evidencePath), { recursive: true });
  writeFileSync(evidencePath, JSON.stringify(evidence, null, 2) + '\n');
  console.error(`SIGNING INTEGRATION FAILED: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
} finally {
  if (signedInstalled && existsSync(join(installDir, 'unins000.exe'))) {
    try {
      run(join(installDir, 'unins000.exe'), ['/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART'], { timeout: 180000 });
      await wait(1500);
    } catch {}
  }
  const removed = removeDevCert(certThumbprint);
  evidence.ephemeralCertificateRemoved = removed;
  if (!removed) console.error(`WARNING: development certificate ${certThumbprint} may still exist in CurrentUser\\My.`);
  // Update evidence with cert cleanup status if it was already written.
  try {
    if (existsSync(evidencePath)) {
      const current = JSON.parse(readFileSync(evidencePath, 'utf8'));
      current.ephemeralCertificateRemoved = removed;
      writeFileSync(evidencePath, JSON.stringify(current, null, 2) + '\n');
    }
  } catch {}
}
