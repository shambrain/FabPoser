// Verifies release artifact signatures, publisher identity and runtime binaries.
// Fail-closed for production signing; explicit development modes are labeled in
// evidence and never reported as production-ready.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scanAuthenticode } from './lib/authenticode.mjs';
import { validateStageManifest } from './lib/stage-manifest.mjs';
import { SigningConfigError, evaluateSignatureSet, readSigningConfig } from './lib/signing.mjs';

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

function walkFiles(dir) {
  const out = [];
  const visit = (p) => {
    for (const e of readdirSync(p, { withFileTypes: true })) {
      const full = join(p, e.name);
      if (e.isDirectory()) visit(full);
      else out.push(full);
    }
  };
  if (existsSync(dir)) visit(dir);
  return out.sort();
}
function walkPeFiles(dir) {
  return walkFiles(dir).filter((p) => /\.(exe|dll)$/i.test(p));
}
const WEBVIEW2_PINS = {
  online: {
    fileName: 'MicrosoftEdgeWebview2Setup.exe',
    bytes: 2001120,
    sha256: '8d44f412d5e751fa5b8c894c4454897f575a9be2872d6a50a50df41bf9639309',
    version: null,
  },
  offline: {
    fileName: 'MicrosoftEdgeWebView2RuntimeInstallerX64.exe',
    bytes: 295200992,
    sha256: '3676000d661ef2532b384d985c4e508862f3f7c0426a9e7c66895c28d9f0c8ac',
    version: '1.3.329.19',
  },
};

function sanitizePath(filePath) {
  const rel = relative(root, filePath);
  if (rel && !rel.startsWith('..')) return rel.replace(/\\/g, '/');
  const parts = filePath.replace(/\\/g, '/').split('/');
  return `<external>/${parts.slice(-2).join('/')}`;
}

function sha256File(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const version = arg('version', pkg.version);
if (version !== pkg.version) throw new Error(`--version ${version} does not match package.json ${pkg.version}.`);

const devCertificate = has('development-certificate');
const allowUnsigned = has('allow-unsigned-development');
if (devCertificate && allowUnsigned) {
  throw new Error('Use either --development-certificate or --allow-unsigned-development, not both.');
}
const env = { ...process.env };
if (allowUnsigned) env.FABPOSER_ALLOW_UNSIGNED_DEVELOPMENT = '1';
if (devCertificate && !String(env.FABPOSER_SIGN_MODE || '').trim()) {
  throw new Error(
    '--development-certificate requires explicit FABPOSER_SIGN_MODE and certificate configuration so the dev signer identity is pinned.',
  );
}

let config;
try {
  config = readSigningConfig(env);
} catch (err) {
  if (err instanceof SigningConfigError) {
    console.error(`RELEASE VERIFY FAILED: ${err.message}`);
    process.exit(2);
  }
  throw err;
}
if (devCertificate && config.mode === 'unsigned') {
  throw new Error('--development-certificate cannot be used with an unsigned development build.');
}

const installerArg = arg('installer', join('dist', 'installer', `FabPoser-Setup-${version}-x64.exe`));
const installerPath = resolve(root, installerArg);
if (!existsSync(installerPath)) {
  console.error(`RELEASE VERIFY FAILED: installer artifact not found: ${sanitizePath(installerPath)}`);
  process.exit(2);
}
const buildEvidenceRel = arg('build-evidence', join('docs', 'evidence', 'v092-installer-build.json'));
const buildEvidencePath = resolve(root, buildEvidenceRel);
if (!existsSync(buildEvidencePath)) {
  console.error(`RELEASE VERIFY FAILED: build evidence not found: ${sanitizePath(buildEvidencePath)}`);
  process.exit(2);
}
const buildEvidence = JSON.parse(readFileSync(buildEvidencePath, 'utf8'));
if (buildEvidence.schemaVersion !== 1 || buildEvidence.kind !== 'fabposer-v092-windows-installer-build') {
  console.error('RELEASE VERIFY FAILED: build evidence schema/kind is invalid or unsupported.');
  process.exit(2);
}
const requestedWebview2Mode = arg('webview2-mode', '');
if (requestedWebview2Mode && requestedWebview2Mode.toLowerCase() !== String(buildEvidence.webview2Mode || '')) {
  console.error('RELEASE VERIFY FAILED: --webview2-mode does not match build evidence.');
  process.exit(2);
}
const webview2Mode = String(buildEvidence.webview2Mode || '');
const webview2Pin = WEBVIEW2_PINS[webview2Mode];
if (!webview2Pin) {
  console.error(`RELEASE VERIFY FAILED: build evidence has invalid webview2Mode "${webview2Mode}".`);
  process.exit(2);
}
const stageId = String(buildEvidence.staging?.stageId || '');
if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/.test(stageId)) {
  console.error('RELEASE VERIFY FAILED: build evidence is missing a valid isolated staging id (staging.stageId).');
  process.exit(2);
}
const expectedStageRootRel = `tests/e2e-output/installer/stages/${stageId}`;
const stageRootDir = resolve(root, arg('stage-root', expectedStageRootRel));
const stageAppDir = resolve(root, arg('stage-dir', join(stageRootDir, 'app')));
if (!existsSync(stageAppDir)) {
  console.error(`RELEASE VERIFY FAILED: staged app directory not found: ${sanitizePath(stageAppDir)}`);
  process.exit(2);
}
const stageWebView2Dir = resolve(root, arg('webview2-dir', join(stageRootDir, 'webview2')));
if (!existsSync(stageWebView2Dir)) {
  console.error(`RELEASE VERIFY FAILED: staged WebView2 directory not found: ${sanitizePath(stageWebView2Dir)}`);
  process.exit(2);
}
const stageRootPrefix = (stageRootDir.endsWith('\\') || stageRootDir.endsWith('/') ? stageRootDir : stageRootDir + '\\').toLowerCase();
const withinStageRoot = (candidate) => {
  const normalized = (candidate + '\\').toLowerCase();
  return normalized.startsWith(stageRootPrefix) && !normalized.includes('..');
};
if (!withinStageRoot(stageAppDir) || !withinStageRoot(stageWebView2Dir)) {
  console.error('RELEASE VERIFY FAILED: stage-dir/webview2-dir must remain inside the manifest-bound isolated stage root.');
  process.exit(2);
}

const appAllFiles = walkFiles(stageAppDir);
const appFileBytes = appAllFiles.reduce((sum, f) => sum + statSync(f).size, 0);
const expectedWebView2File = join(stageWebView2Dir, webview2Pin.fileName);
const webview2Files = walkPeFiles(stageWebView2Dir);
if (!existsSync(expectedWebView2File)) {
  console.error(`RELEASE VERIFY FAILED: expected ${webview2Mode} WebView2 artifact is missing from staged webview2 directory.`);
  process.exit(2);
}
const actualWebView2Sha = sha256File(expectedWebView2File);
const actualWebView2Bytes = statSync(expectedWebView2File).size;
if (actualWebView2Sha !== webview2Pin.sha256 || actualWebView2Bytes !== webview2Pin.bytes) {
  console.error(
    `RELEASE VERIFY FAILED: staged ${webview2Mode} WebView2 artifact does not match the pinned SHA-256/size (${actualWebView2Bytes} bytes, ${actualWebView2Sha}).`,
  );
  process.exit(2);
}
if (webview2Files.length !== 1 || resolve(webview2Files[0]) !== resolve(expectedWebView2File)) {
  console.error('RELEASE VERIFY FAILED: staged WebView2 directory contains unexpected executable files.');
  process.exit(2);
}
const bindingErrors = [];
const manifestCheck = validateStageManifest(
  stageRootDir,
  buildEvidence.staging?.manifest,
  buildEvidence.staging?.manifestSha256,
  buildEvidence.staging?.manifestSchemaVersion,
);
if (!manifestCheck.ok) {
  bindingErrors.push(...manifestCheck.errors.slice(0, 8));
}
if (resolve(root, String(buildEvidence.staging?.stageRootRelative || '')).toLowerCase() !== stageRootDir.toLowerCase()) {
  bindingErrors.push('build evidence stage root does not match the isolated staging directory');
}
if (
  manifestCheck.actual &&
  (buildEvidence.staging?.manifestFileCount !== manifestCheck.actual.fileCount ||
    buildEvidence.staging?.manifestTotalBytes !== manifestCheck.actual.totalBytes)
) {
  bindingErrors.push('build evidence staged manifest counts/bytes do not match the stage');
}
const installerBytes = statSync(installerPath).size;
const installerSha = sha256File(installerPath);
if (buildEvidence.version !== version) bindingErrors.push('build evidence version mismatch');
if (resolve(root, String(buildEvidence.artifact?.relativePath || '')).toLowerCase() !== installerPath.toLowerCase()) {
  bindingErrors.push('installer path does not match build evidence artifact');
}
if (buildEvidence.artifact?.bytes !== installerBytes || buildEvidence.artifact?.sha256 !== installerSha) {
  bindingErrors.push('installer size/SHA-256 does not match build evidence');
}
if (buildEvidence.staging?.appFileCount !== appAllFiles.length || buildEvidence.staging?.appBytes !== appFileBytes) {
  bindingErrors.push('staged app file count/bytes do not match build evidence');
}
if (
  buildEvidence.staging?.webView2?.fileName !== webview2Pin.fileName ||
  buildEvidence.staging?.webView2?.sha256 !== webview2Pin.sha256 ||
  buildEvidence.staging?.webView2?.bytes !== webview2Pin.bytes
) {
  bindingErrors.push('staged WebView2 provenance does not match build evidence');
}
if (bindingErrors.length > 0) {
  console.error(`RELEASE VERIFY FAILED: artifact/build binding failed: ${bindingErrors.join('; ')}`);
  process.exit(2);
}

const appPeFiles = walkPeFiles(stageAppDir);
const allStagedFiles = walkFiles(stageRootDir);
const stagedPeFiles = allStagedFiles.filter((p) => /\.(exe|dll)$/i.test(p));
const allFiles = [installerPath, ...stagedPeFiles];
const scanned = scanAuthenticode(allFiles);
const view2Row = scanned.find((row) => resolve(row.path) === resolve(expectedWebView2File));
if (!view2Row) throw new Error('WebView2 signature record missing from scan.');
if (
  view2Row.status !== 'Valid' ||
  !/O=Microsoft Corporation/i.test(view2Row.subject) ||
  (webview2Pin.version && view2Row.fileVersion !== webview2Pin.version)
) {
  console.error(
    `RELEASE VERIFY FAILED: WebView2 artifact signature/version check failed (${view2Row.status}; ${view2Row.subject}; version ${view2Row.fileVersion}).`,
  );
  process.exit(2);
}
const records = scanned.map((row) => ({
  ...row,
  path: sanitizePath(row.path),
}));

const result = evaluateSignatureSet(records, config, { developmentCertificate: devCertificate });
const buildDevCertTest = buildEvidence.signing?.developmentCertificateTest === true;
const buildProductionSigned =
  buildEvidence.artifact?.productionSigned === true && buildEvidence.signing?.productionSigned === true && !buildDevCertTest;
const productionReady = Boolean(result.productionReady && buildProductionSigned);
const fileCounts = {
  ourArtifacts: result.records.filter((r) => r.role === 'our-artifact').length,
  microsoftRuntime: result.records.filter((r) => r.role === 'microsoft-runtime').length,
  unsignedDevelopment: result.records.filter((r) => r.role === 'unsigned-development').length,
};
const evidence = {
  schemaVersion: 1,
  kind: 'fabposer-v092-release-signature-verification',
  generatedAt: new Date().toISOString(),
  version,
  signingMode: config.mode,
  certificateKind: result.certificateKind,
  productionReady,
  ok: result.ok,
  timestampUrl: config.mode === 'unsigned' ? null : config.timestampUrl,
  expectedPublisher: config.mode === 'unsigned' ? null : config.expectedSubject,
  expectedThumbprint: config.mode === 'cert-store' ? config.thumbprint : null,
  buildEvidence: sanitizePath(buildEvidencePath),
  webview2Mode,
  stageId,
  stageManifest: {
    root: sanitizePath(stageRootDir),
    fileCount: manifestCheck.actual?.fileCount ?? 0,
    totalBytes: manifestCheck.actual?.totalBytes ?? 0,
    manifestSha256: manifestCheck.actual?.manifestSha256 ?? null,
  },
  webview2: {
    fileName: webview2Pin.fileName,
    bytes: actualWebView2Bytes,
    sha256: actualWebView2Sha,
    fileVersion: view2Row.fileVersion,
    signer: view2Row.subject,
  },
  artifact: {
    path: sanitizePath(installerPath),
    bytes: installerBytes,
    sha256: installerSha,
  },
  stageApp: {
    path: sanitizePath(stageAppDir),
    allFiles: appAllFiles.length,
    bytes: appFileBytes,
    peFiles: appPeFiles.length,
  },
  webview2Files: webview2Files.map(sanitizePath),
  fileCounts,
  failures: result.failures.map((f) => ({ path: f.path, role: f.role, reason: f.reason })),
  records: result.records.map((r) => ({
    path: r.path,
    role: r.role,
    status: r.status,
    certificateKind: r.certificateKind,
    subject: r.subject,
    thumbprint: r.thumbprint,
    timestampSubject: r.timestampSubject,
    ok: r.ok,
    reason: r.reason,
  })),
};
const evidencePath = arg('evidence', '');
if (evidencePath) {
  const full = resolve(root, evidencePath);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, JSON.stringify(evidence, null, 2) + '\n');
}
console.log(
  `release:verify ${result.ok ? 'PASS' : 'FAIL'} mode=${config.mode} kind=${result.certificateKind} productionReady=${productionReady} files=${allFiles.length} our=${fileCounts.ourArtifacts} microsoft=${fileCounts.microsoftRuntime} unsignedDev=${fileCounts.unsignedDevelopment} failures=${result.failures.length}`,
);
if (!result.ok) {
  for (const failure of result.failures.slice(0, 10)) console.error(`  FAIL ${failure.path}: ${failure.reason}`);
  process.exit(1);
}
if (!productionReady) {
  console.warn('WARNING: signature verification passed for an explicit non-production mode; this is not a production-signed release.');
}
if (evidencePath) console.log(`Evidence: ${resolve(root, evidencePath)}`);
