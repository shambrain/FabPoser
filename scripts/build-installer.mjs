// Builds the self-contained Windows installer for FabPoser.
// Outputs:
//   dist/installer/FabPoser-Setup-<version>[-suffix]-x64.exe (ignored build artifact)
//   docs/evidence/v091-installer-build.json (metadata only)
// Signing is fail-closed: production builds require FABPOSER_SIGN_MODE config;
// explicit --unsigned-development is required for unsigned development builds.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scanAuthenticode } from './lib/authenticode.mjs';
import { computeStageManifest } from './lib/stage-manifest.mjs';
import { computeInstallerStageId } from './lib/stage-id.mjs';
import {
  SigningConfigError,
  buildInnoSignToolCommand,
  buildSigntoolArgs,
  evaluateSignatureSet,
  readSigningConfig,
} from './lib/signing.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const arg = (name, fallback = '') => {
  const prefix = `--${name}=`;
  const eq = argv.find((a) => a.startsWith(prefix));
  if (eq !== undefined) return eq.slice(prefix.length);
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && i + 1 < argv.length ? argv[i + 1] : fallback;
};
const has = (name) => argv.includes(`--${name}`);
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const version = arg('version', pkg.version);
const requestedVersion = arg('version', '');
const skipBuild = argv.includes('--skip-build');
const webview2Mode = arg('webview2-mode', 'online').toLowerCase();
if (webview2Mode !== 'online' && webview2Mode !== 'offline') {
  throw new Error('--webview2-mode must be online or offline.');
}
const evidencePath = resolve(
  root,
  arg('evidence', join('docs', 'evidence', webview2Mode === 'offline' ? 'v092-installer-offline-build.json' : 'v092-installer-build.json')),
);
const offlineDefaultSuffix = webview2Mode === 'offline' ? '-offline' : '';
const artifactSuffix = arg('artifact-suffix', offlineDefaultSuffix);
const developmentCertificate = has('development-certificate');
const unsignedFlag = has('unsigned-development');

const WEBVIEW2_URL = 'https://go.microsoft.com/fwlink/p/?LinkId=2124703';
const WEBVIEW2_SHA256 = '8d44f412d5e751fa5b8c894c4454897f575a9be2872d6a50a50df41bf9639309';
const WEBVIEW2_FILE = 'MicrosoftEdgeWebview2Setup.exe';
const STANDALONE_URL = 'https://go.microsoft.com/fwlink/?LinkId=2124701';
const STANDALONE_SHA256 = '3676000d661ef2532b384d985c4e508862f3f7c0426a9e7c66895c28d9f0c8ac';
const STANDALONE_BYTES = 295200992;
const STANDALONE_VERSION = '1.3.329.19';
const STANDALONE_FILE = 'MicrosoftEdgeWebView2RuntimeInstallerX64.exe';

// Release version must be consistent across package metadata, the desktop assembly
// and the web app before packaging.
if (requestedVersion && requestedVersion !== pkg.version) {
  throw new Error(
    `--version ${requestedVersion} does not match repository version ${pkg.version}. Bump package.json/APP_VERSION/csproj together.`,
  );
}
const csprojText = readFileSync(join(root, 'desktop', 'FabPoser.Desktop', 'FabPoser.Desktop.csproj'), 'utf8');
const csprojVersion = /<Version>([^<]+)<\/Version>/.exec(csprojText)?.[1];
const projectText = readFileSync(join(root, 'src', 'state', 'project.ts'), 'utf8');
const appVersion = /export const APP_VERSION = '([^']+)'/.exec(projectText)?.[1];
if (csprojVersion !== version || appVersion !== version) {
  throw new Error(
    `Version mismatch: installer=${version} csproj=${csprojVersion ?? 'missing'} APP_VERSION=${appVersion ?? 'missing'}. Update all three together.`,
  );
}

const outRoot = join(root, 'tests', 'e2e-output', 'installer');
const stageId = computeInstallerStageId({ version, webview2Mode, artifactSuffix, offlineDefaultSuffix });
const stageRoot = join(outRoot, 'stages', stageId);
const stageApp = join(stageRoot, 'app');
const stageWeb = join(stageApp, 'web');
const stageWebView2 = join(stageRoot, 'webview2');
const cacheRoot = join(outRoot, 'cache');
const generatedDir = join(outRoot, 'generated', stageId);
const artifactBuildDir = join(outRoot, 'artifacts', stageId);
const artifactName = `FabPoser-Setup-${version}${artifactSuffix}-x64.exe`;
const finalArtifactPath = join(root, 'dist', 'installer', artifactName);
function removeVariantStageAndBuild() {
  rmSync(stageRoot, { recursive: true, force: true });
  rmSync(generatedDir, { recursive: true, force: true });
  rmSync(artifactBuildDir, { recursive: true, force: true });
}
function removeFailedVariantOutputs() {
  removeVariantStageAndBuild();
  rmSync(finalArtifactPath, { force: true });
  rmSync(evidencePath, { force: true });
}

// Clear this variant's previous artifact/evidence/stage before any build work
// (including signing-config validation) so a failure can never leave an
// ambiguous stale artifact or success record.
removeFailedVariantOutputs();

const signingEnv = { ...process.env };
if (unsignedFlag) {
  if (String(signingEnv.FABPOSER_ALLOW_UNSIGNED_DEVELOPMENT ?? '') !== '1') {
    signingEnv.FABPOSER_ALLOW_UNSIGNED_DEVELOPMENT = '1';
  }
  if (!String(signingEnv.FABPOSER_UNSIGNED_REASON ?? '').trim()) {
    signingEnv.FABPOSER_UNSIGNED_REASON = 'explicit --unsigned-development build';
  }
}
if (developmentCertificate && unsignedFlag) {
  throw new Error('--development-certificate cannot be combined with --unsigned-development.');
}
let signingConfig;
try {
  signingConfig = readSigningConfig(signingEnv);
} catch (err) {
  if (err instanceof SigningConfigError) {
    console.error(`SIGNING CONFIG ERROR: ${err.message}`);
    process.exit(2);
  }
  throw err;
}
if (developmentCertificate && signingConfig.mode === 'unsigned') {
  throw new Error('--development-certificate requires a configured signing mode.');
}

function latestMtime(dir, filter = () => true) {
  let latest = 0;
  const visit = (p) => {
    const st = statSync(p);
    if (st.isDirectory()) {
      for (const e of readdirSync(p, { withFileTypes: true })) visit(join(p, e.name));
    } else if (filter(p)) latest = Math.max(latest, st.mtimeMs);
  };
  visit(dir);
  return latest;
}
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
function sanitizeEvidenceText(text) {
  return String(text || '')
    .split(root)
    .join('<repo>')
    .replace(/[A-Za-z]:\\Users\\[^\\\s"']+/gi, '<user>')
    .replace(/[A-Za-z]:\/Users\/[^/\s"']+/gi, '<user>');
}
function sanitizeSigningRecord(record) {
  return record
    ? {
        ...record,
        path: sanitizeEvidenceText(record.path || ''),
        statusMessage: sanitizeEvidenceText(record.statusMessage || ''),
        reason: sanitizeEvidenceText(record.reason || ''),
      }
    : record;
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd: root, encoding: 'utf8', ...options });
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} failed (${result.status})\n${result.stdout || ''}\n${result.stderr || ''}`);
  }
  return result;
}
function walkFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(p));
    else out.push(p);
  }
  return out;
}
function numericVersion(v) {
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(v);
  if (!m) throw new Error(`Version is not numeric semver: ${v}`);
  return `${m[1]}.${m[2]}.${m[3]}.0`;
}
function isccPath() {
  const candidates = [
    process.env.ISCC_PATH,
    join(process.env.LOCALAPPDATA || '', 'Programs', 'Inno Setup 6', 'ISCC.exe'),
    'C:\\Program Files (x86)\\Inno Setup 6\\ISCC.exe',
    'C:\\Program Files\\Inno Setup 6\\ISCC.exe',
  ].filter(Boolean);
  const found = candidates.find((p) => existsSync(p));
  if (!found) throw new Error('Inno Setup 6 ISCC.exe was not found. Install Inno Setup 6 or set ISCC_PATH.');
  return found;
}
function inspectWindowsBinary(path) {
  const script = `
    $s = Get-AuthenticodeSignature -LiteralPath '${path.replace(/'/g, "''")}'
    $v = (Get-Item -LiteralPath '${path.replace(/'/g, "''")}').VersionInfo
    [pscustomobject]@{
      status = [string]$s.Status
      statusMessage = [string]$s.StatusMessage
      subject = if ($null -ne $s.SignerCertificate) { [string]$s.SignerCertificate.Subject } else { '' }
      thumbprint = if ($null -ne $s.SignerCertificate) { [string]$s.SignerCertificate.Thumbprint } else { '' }
      timestampSubject = if ($null -ne $s.TimeStamperCertificate) { [string]$s.TimeStamperCertificate.Subject } else { '' }
      fileVersion = [string]$v.FileVersion
      productVersion = [string]$v.ProductVersion
      productName = [string]$v.ProductName
    } | ConvertTo-Json -Compress
  `;
  const sig = spawnSync('powershell', ['-NoProfile', '-Command', script], { cwd: root, encoding: 'utf8', timeout: 30000 });
  if (sig.status !== 0 || !sig.stdout.trim()) throw new Error(`Could not inspect Windows binary metadata: ${path}`);
  return JSON.parse(sig.stdout.trim());
}
async function downloadVerified(url, cached, expectedSha, expectedBytes, label) {
  const wasCached = existsSync(cached);
  let bytes;
  let finalUrl = null;
  let retrievedAt = null;
  if (wasCached) {
    bytes = readFileSync(cached);
  } else {
    console.log(`Downloading official ${label}: ${url}`);
    retrievedAt = new Date().toISOString();
    let current = url;
    for (let redirects = 0; ; redirects++) {
      const res = await fetch(current, { redirect: 'manual' });
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location');
        if (!loc || redirects >= 6) throw new Error(`${label} download redirected unexpectedly (HTTP ${res.status}).`);
        current = new URL(loc, current).href;
        if (!current.startsWith('https://')) throw new Error(`${label} download left HTTPS.`);
        continue;
      }
      if (!res.ok) throw new Error(`${label} download failed: HTTP ${res.status}`);
      const declaredLength = Number(res.headers.get('content-length') || '0');
      if (Number.isFinite(declaredLength) && declaredLength > 0 && declaredLength !== expectedBytes) {
        throw new Error(`${label} download content-length ${declaredLength} does not match expected ${expectedBytes}.`);
      }
      bytes = Buffer.from(await res.arrayBuffer());
      if (bytes.length > expectedBytes) throw new Error(`${label} download exceeds expected byte size.`);
      finalUrl = current;
      break;
    }
  }
  const actual = sha256(bytes);
  if (bytes.length !== expectedBytes || actual !== expectedSha) {
    if (wasCached) {
      try {
        rmSync(cached, { force: true });
      } catch {
        /* best effort; verification failure still fails closed */
      }
    }
    throw new Error(
      `${label} verification mismatch: expected ${expectedBytes} bytes SHA-256 ${expectedSha}, got ${bytes.length} bytes ${actual}. Verify the official Microsoft download explicitly before updating the pin.`,
    );
  }
  // Write cache only after size/hash verification (atomic temp rename).
  if (!wasCached) {
    const tmp = `${cached}.${process.pid}.tmp`;
    try {
      writeFileSync(tmp, bytes);
      renameSync(tmp, cached);
    } finally {
      try {
        rmSync(tmp, { force: true });
      } catch {
        /* best effort */
      }
    }
  }
  return { bytes, actual, wasCached, finalUrl, retrievedAt };
}
async function ensureWebView2OnlineBootstrapper() {
  mkdirSync(cacheRoot, { recursive: true });
  const cached = join(cacheRoot, WEBVIEW2_FILE);
  const fetched = await downloadVerified(WEBVIEW2_URL, cached, WEBVIEW2_SHA256, 2001120, 'WebView2 Evergreen bootstrapper');
  const info = inspectWindowsBinary(cached);
  if (info.status !== 'Valid' || !/O=Microsoft Corporation/i.test(info.subject || '')) {
    throw new Error(`WebView2 bootstrapper is not validly Microsoft-signed: ${info.status} ${info.subject}`);
  }
  mkdirSync(stageWebView2, { recursive: true });
  writeFileSync(join(stageWebView2, WEBVIEW2_FILE), fetched.bytes);
  return {
    role: 'Evergreen bootstrapper (online downloader, ~2 MB)',
    fileName: WEBVIEW2_FILE,
    url: WEBVIEW2_URL,
    resolvedUrl: fetched.finalUrl,
    sha256: fetched.actual,
    bytes: fetched.bytes.length,
    cachedBeforeBuild: fetched.wasCached,
    retrievedAt: fetched.wasCached ? null : fetched.retrievedAt,
    retrievedAtNote: fetched.wasCached ? 'pre-existing verified cache entry' : fetched.retrievedAt,
    authenticode: info,
    hashPinOrigin:
      'Recorded from the official Microsoft WebView2 Evergreen bootstrapper fwlink on the qualification host; verify signer and hash together before updating.',
  };
}
async function ensureWebView2OfflineStandalone() {
  mkdirSync(cacheRoot, { recursive: true });
  const cached = join(cacheRoot, STANDALONE_FILE);
  const preDownloaded = join(root, 'tests', 'e2e-output', 'webview2-download', STANDALONE_FILE);
  if (!existsSync(cached) && existsSync(preDownloaded)) {
    cpSync(preDownloaded, cached);
  }
  const fetched = await downloadVerified(
    STANDALONE_URL,
    cached,
    STANDALONE_SHA256,
    STANDALONE_BYTES,
    'WebView2 Evergreen Standalone Installer (x64)',
  );
  const info = inspectWindowsBinary(cached);
  if (info.status !== 'Valid' || !/O=Microsoft Corporation/i.test(info.subject || '')) {
    throw new Error(`WebView2 standalone installer is not validly Microsoft-signed: ${info.status} ${info.subject}`);
  }
  if (info.fileVersion !== STANDALONE_VERSION) {
    throw new Error(`Unexpected WebView2 standalone installer version ${info.fileVersion}; pinned ${STANDALONE_VERSION}.`);
  }
  mkdirSync(stageWebView2, { recursive: true });
  writeFileSync(join(stageWebView2, STANDALONE_FILE), fetched.bytes);
  return {
    role: 'Evergreen Standalone Installer x64 (full offline runtime installer, ~295 MB)',
    fileName: STANDALONE_FILE,
    url: STANDALONE_URL,
    resolvedUrl: fetched.finalUrl,
    sha256: fetched.actual,
    bytes: fetched.bytes.length,
    fileVersion: info.fileVersion,
    cachedBeforeBuild: fetched.wasCached,
    retrievedAt: fetched.wasCached ? null : fetched.retrievedAt,
    retrievedAtNote: fetched.wasCached ? 'pre-existing verified cache entry' : fetched.retrievedAt,
    authenticode: {
      status: info.status,
      statusMessage: info.statusMessage,
      subject: info.subject,
      thumbprint: info.thumbprint,
      timestampSubject: info.timestampSubject,
    },
    hashPinOrigin:
      'Official Microsoft Evergreen Standalone Installer x64 fwlink LinkId=2124701 resolved to Microsoft download host; SHA-256/size/Authenticode signer/version verified on the qualification host.',
  };
}
function stageSigning() {
  const signedFiles = [];
  if (signingConfig.mode === 'unsigned') return signedFiles;
  for (const name of ['FabPoser.Desktop.exe', 'FabPoser.Desktop.dll']) {
    const file = join(stageApp, name);
    run(signingConfig.signtoolPath, buildSigntoolArgs(signingConfig, file), { stdio: 'inherit' });
    signedFiles.push(file);
  }
  const scanned = scanAuthenticode(signedFiles);
  const evaluated = evaluateSignatureSet(
    scanned.map((row) => ({ ...row, path: relative(root, row.path).replace(/\\/g, '/') })),
    signingConfig,
    { developmentCertificate },
  );
  if (!evaluated.ok) {
    throw new Error(`Signed application files failed verification: ${evaluated.failures.map((f) => `${f.path}: ${f.reason}`).join(' | ')}`);
  }
  return evaluated.records;
}

const startedAt = new Date().toISOString();
try {
  if (!skipBuild) {
    console.log('Building web assets...');
    run('npm', ['run', 'build'], { shell: true, stdio: 'inherit' });
  }
  if (!existsSync(join(root, 'dist', 'index.html'))) throw new Error('dist/index.html is missing; run npm run build.');
  if (skipBuild) {
    const distMtime = statSync(join(root, 'dist', 'index.html')).mtimeMs;
    const sourceMtime = Math.max(
      latestMtime(join(root, 'src')),
      latestMtime(join(root, 'public')),
      statSync(join(root, 'package.json')).mtimeMs,
      statSync(join(root, 'index.html')).mtimeMs,
    );
    if (distMtime + 1000 < sourceMtime) {
      throw new Error('dist/ is older than source files; run npm run build before --skip-build.');
    }
  }

  removeFailedVariantOutputs();
  mkdirSync(stageApp, { recursive: true });
  console.log('Publishing self-contained .NET 10 win-x64 desktop app...');
  run(
    'dotnet',
    [
      'publish',
      join('desktop', 'FabPoser.Desktop', 'FabPoser.Desktop.csproj'),
      '-c',
      'Release',
      '-r',
      'win-x64',
      '--self-contained',
      'true',
      '-p:PublishReadyToRun=false',
      '-p:DebugType=None',
      '-p:DebugSymbols=false',
      `-p:Version=${version}`,
      '-o',
      stageApp,
    ],
    { stdio: 'inherit' },
  );
  if (!existsSync(join(stageApp, 'FabPoser.Desktop.exe'))) throw new Error('Published desktop executable is missing.');

  // Copy built web assets, never model weights or developer-only model folders.
  cpSync(join(root, 'dist'), stageWeb, {
    recursive: true,
    filter: (src) => {
      const relPath = relative(join(root, 'dist'), src).replace(/\\/g, '/');
      if (relPath === 'models' || relPath.startsWith('models/')) return false;
      if (relPath === 'installer' || relPath.startsWith('installer/')) return false;
      const base = relPath.split('/').pop() || '';
      if (base.startsWith('__')) return false;
      return true;
    },
  });
  if (!existsSync(join(stageWeb, 'index.html'))) throw new Error('Staged web/index.html is missing.');

  const webview = webview2Mode === 'offline' ? await ensureWebView2OfflineStandalone() : await ensureWebView2OnlineBootstrapper();

  // Stage license texts, captured upstream LICENSE/NOTICE files, docs and worker
  // source/deploy templates explicitly so every shipped installer file is scanned.
  const stageLicenses = join(stageRoot, 'licenses');
  cpSync(join(root, 'licenses'), stageLicenses, { recursive: true });
  mkdirSync(join(stageRoot, 'docs'), { recursive: true });
  cpSync(join(root, 'THIRD-PARTY-NOTICES.md'), join(stageRoot, 'docs', 'THIRD-PARTY-NOTICES.md'));
  cpSync(join(root, 'README.md'), join(stageRoot, 'docs', 'README.md'));
  const stageThirdParty = join(stageRoot, 'docs', 'third-party', 'see-through');
  cpSync(join(root, 'docs', 'third-party', 'see-through'), stageThirdParty, { recursive: true });
  mkdirSync(join(stageRoot, 'docs', 'evidence'), { recursive: true });
  cpSync(join(root, 'docs', 'evidence', 'v06-model-manifest.json'), join(stageRoot, 'docs', 'evidence', 'v06-model-manifest.json'));
  const stageWorker = join(stageRoot, 'worker', 'seethrough');
  mkdirSync(join(stageWorker, 'deploy'), { recursive: true });
  const workerFiles = readdirSync(join(root, 'worker', 'seethrough'), { withFileTypes: true })
    .filter(
      (e) =>
        e.isFile() && (e.name === 'model_pins.json' || e.name === 'README.md' || (e.name.endsWith('.py') && !e.name.startsWith('test_'))),
    )
    .map((e) => e.name)
    .sort();
  for (const name of workerFiles) {
    cpSync(join(root, 'worker', 'seethrough', name), join(stageWorker, name));
  }
  const workerDeployFiles = [
    'Dockerfile',
    'docker-compose.yml',
    'install-worker.sh',
    'requirements-rocm102-win.txt',
    'requirements-torch-cu128.txt',
    'upstream-requirements-inference-bnb.txt',
    'upstream-requirements.txt',
  ];
  for (const name of workerDeployFiles) {
    cpSync(join(root, 'worker', 'seethrough', 'deploy', name), join(stageWorker, 'deploy', name));
  }

  const allStagedFiles = walkFiles(stageRoot);
  const forbidden = allStagedFiles.filter(
    (f) =>
      /\.(onnx|safetensors|pt|pth|gguf|bin)$/i.test(f) ||
      /[\\/]models[\\/]/i.test(relative(stageRoot, f)) ||
      /(^|[\\/])(installed\.json|pairing\.json|[^\\/]+\.(key|pem|p12|pfx))$/i.test(relative(stageRoot, f)),
  );
  if (forbidden.length > 0)
    throw new Error(`Installer staging must not contain weights, secrets or model caches: ${forbidden.slice(0, 5).join(', ')}`);
  const signedFileRecords = stageSigning();
  const stageFiles = walkFiles(stageApp);
  const webFiles = walkFiles(stageWeb);
  const forbiddenWeb = webFiles.filter((f) => /\.(onnx|safetensors|pt|pth|gguf|exe|msi)$/i.test(f));
  if (forbiddenWeb.length > 0) throw new Error(`Staged web assets contain forbidden files: ${forbiddenWeb.slice(0, 5).join(', ')}`);
  const appBytes = stageFiles.reduce((sum, f) => sum + statSync(f).size, 0);
  const webBytes = webFiles.reduce((sum, f) => sum + statSync(f).size, 0);
  const stageManifest = computeStageManifest(stageRoot);

  const iscc = isccPath();
  mkdirSync(generatedDir, { recursive: true });
  const generatedIss = join(generatedDir, 'FabPoser.iss');
  let sourceIss = readFileSync(join(root, 'installer', 'FabPoser.iss'), 'utf8');
  const defines = [
    `/DMyAppVersion=${version}`,
    `/DMyAppVersionNumeric=${numericVersion(version)}`,
    `/DMyWebView2InstallerName=${webview.fileName}`,
    `/DMyWebView2Mode=${webview2Mode}`,
    `/DStageDir=${stageRoot.replace(/\\/g, '/')}`,
    `/DMyOutputDir=${artifactBuildDir.replace(/\\/g, '/')}`,
    `/DMySetupIconFile=${join(root, 'desktop', 'FabPoser.Desktop', 'Assets', 'fposer-icon.ico').replace(/\\/g, '/')}`,
    `/DMyLicenseFile=${join(root, 'THIRD-PARTY-NOTICES.md').replace(/\\/g, '/')}`,
  ];
  if (artifactSuffix) defines.push(`/DMyAppArtifactSuffix=${artifactSuffix}`);
  if (signingConfig.mode !== 'unsigned') {
    const innoSign = buildInnoSignToolCommand(signingConfig);
    sourceIss = sourceIss.replace('; FABPOSER_SIGNTOOL_DIRECTIVE', `SignTool=${innoSign.name} ${innoSign.parameters}`);
    writeFileSync(generatedIss, sourceIss);
    console.log(`Compiling signed Inno Setup installer ${version} (mode=${signingConfig.mode}, webview2=${webview2Mode})...`);
    run(iscc, ['/Q', ...defines, `/S${innoSign.name}=$p`, generatedIss], {
      stdio: 'inherit',
    });
  } else {
    writeFileSync(generatedIss, sourceIss);
    console.log(`Compiling explicit unsigned development Inno Setup installer ${version} (webview2=${webview2Mode})...`);
    run(iscc, ['/Q', ...defines, generatedIss], { stdio: 'inherit' });
  }
  const artifact = join(artifactBuildDir, artifactName);
  if (!existsSync(artifact)) throw new Error(`Installer artifact missing: ${artifact}`);
  const artifactBytes = statSync(artifact).size;
  const artifactSha = sha256(readFileSync(artifact));

  let signingEvidence;
  let installerRecord;
  if (signingConfig.mode === 'unsigned') {
    const scan = scanAuthenticode([artifact, join(stageApp, 'FabPoser.Desktop.exe'), join(stageApp, 'FabPoser.Desktop.dll')]);
    const evaluated = evaluateSignatureSet(
      scan.map((row) => ({ ...row, path: relative(root, row.path).replace(/\\/g, '/') })),
      signingConfig,
    );
    installerRecord = { ...evaluated.records[0], path: `dist/installer/${artifactName}` };
    if (!evaluated.ok) {
      throw new Error(
        `Unsigned development artifacts were unexpectedly signed or changed: ${evaluated.failures.map((f) => f.reason).join(' | ')}`,
      );
    }
    signingEvidence = {
      mode: 'unsigned',
      certificateKind: evaluated.certificateKind,
      explicitUnsigned: true,
      developmentCertificateTest: false,
      productionSigned: false,
      productionSigningPending: true,
      expectedPublisher: null,
      timestampUrl: null,
      signedFiles: evaluated.records.map(sanitizeSigningRecord),
      installer: sanitizeSigningRecord(installerRecord),
      scopeNote: 'Explicit unsigned development build. Not production signed; public release requires configured production signing.',
    };
  } else {
    const installerScan = scanAuthenticode([artifact]);
    const installerEvaluated = evaluateSignatureSet(
      installerScan.map((row) => ({ ...row, path: relative(root, row.path).replace(/\\/g, '/') })),
      signingConfig,
      { developmentCertificate },
    );
    if (!installerEvaluated.ok) {
      throw new Error(
        `Installer signature verification failed: ${installerEvaluated.failures.map((f) => `${f.path}: ${f.reason}`).join(' | ')}`,
      );
    }
    installerRecord = { ...installerEvaluated.records[0], path: `dist/installer/${artifactName}` };
    signingEvidence = {
      mode: signingConfig.mode,
      certificateKind: installerEvaluated.certificateKind,
      explicitUnsigned: false,
      developmentCertificateTest: developmentCertificate,
      productionSigned: installerEvaluated.productionReady && signedFileRecords.every((r) => r.certificateKind === 'production'),
      productionSigningPending: developmentCertificate,
      expectedPublisher: signingConfig.expectedSubject,
      timestampUrl: signingConfig.timestampUrl,
      signedFiles: signedFileRecords.map(sanitizeSigningRecord),
      installer: sanitizeSigningRecord(installerRecord),
      scopeNote: developmentCertificate
        ? 'Signed with an ephemeral self-signed development certificate to verify SignTool/Inno Setup integration. NOT production trusted; production signing credentials remain pending.'
        : 'Signed with configured signing identity; verify Signtool/Inno Setup outputs and configured publisher identity.',
    };
  }

  const offline = webview2Mode === 'offline';
  const evidence = {
    schemaVersion: 1,
    kind: 'fabposer-v092-windows-installer-build',
    startedAt,
    finishedAt: new Date().toISOString(),
    version,
    numericVersion: numericVersion(version),
    webview2Mode,
    artifact: {
      relativePath: `dist/installer/${artifactName}`,
      bytes: artifactBytes,
      sha256: artifactSha,
      codeSigned: signingConfig.mode !== 'unsigned',
      productionSigned: Boolean(signingEvidence.productionSigned),
    },
    signing: signingEvidence,
    staging: {
      stageId,
      stageRootRelative: `tests/e2e-output/installer/stages/${stageId}`,
      manifestSchemaVersion: stageManifest.schemaVersion,
      manifestSha256: stageManifest.manifestSha256,
      manifestFileCount: stageManifest.fileCount,
      manifestTotalBytes: stageManifest.totalBytes,
      manifest: stageManifest.manifest,
      appFileCount: stageFiles.length,
      appBytes,
      webFileCount: webFiles.length,
      webBytes,
      webView2: webview,
      modelsOrWeightsIncluded: false,
      secretsOrCertsIncluded: false,
      licenseFiles: readdirSync(stageLicenses).sort(),
      thirdPartyCapturedFiles: readdirSync(stageThirdParty).sort(),
      workerFiles,
      workerDeployFiles,
      selfContainedDotnet: true,
      runtimeIdentifier: 'win-x64',
      tooling: {
        iscc: 'Inno Setup 6 ISCC.exe',
        innoSetupMajor: 6,
        signtool: signingConfig.mode === 'unsigned' ? null : 'Windows SDK signtool.exe',
        dotnetSdk: run('dotnet', ['--version']).stdout.trim(),
      },
    },
    scopeNote: `Installer built for ${webview2Mode} WebView2 variant using isolated stage ${stageId}. ${
      signingEvidence.productionSigned
        ? 'Production signing verification passed for this build identity.'
        : 'NOT production signed (explicit unsigned development build or development-certificate test); production signing credentials and clean-VM clean-machine validation remain pending.'
    } Host lifecycle results are recorded separately in v092-installer-lifecycle.json; a disposable clean-machine VM with a missing WebView2 Runtime was not available.`,
  };
  mkdirSync(dirname(evidencePath), { recursive: true });
  mkdirSync(dirname(finalArtifactPath), { recursive: true });
  // Publish evidence first, then the artifact as the final commit point. A
  // crash between the two leaves evidence without the release artifact (which
  // release:verify rejects) rather than an unreferenced artifact; any caught
  // failure removes both.
  const tempEvidencePath = `${evidencePath}.${process.pid}.tmp`;
  try {
    writeFileSync(tempEvidencePath, JSON.stringify(evidence, null, 2) + '\n');
    renameSync(tempEvidencePath, evidencePath);
    renameSync(artifact, finalArtifactPath);
  } catch (publishError) {
    try {
      rmSync(tempEvidencePath, { force: true });
    } catch {
      /* best effort */
    }
    try {
      rmSync(evidencePath, { force: true });
    } catch {
      /* best effort */
    }
    try {
      rmSync(finalArtifactPath, { force: true });
    } catch {
      /* best effort */
    }
    throw publishError;
  }
  try {
    rmSync(artifactBuildDir, { recursive: true, force: true });
  } catch {
    /* best effort */
  }
  console.log(
    `Installer built: ${evidence.artifact.relativePath} (${artifactBytes} bytes, sha256 ${artifactSha}) signed=${evidence.artifact.codeSigned} productionSigned=${evidence.artifact.productionSigned} webview2=${webview2Mode} stage=${stageId}\nEvidence: ${evidencePath}`,
  );
} catch (err) {
  removeFailedVariantOutputs();
  console.error(err instanceof Error ? err.stack || err.message : String(err));
  process.exit(1);
}
