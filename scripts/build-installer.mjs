// Builds the self-contained Windows installer for FabPoser.
// Outputs:
//   dist/installer/FabPoser-Setup-<version>-x64.exe (ignored build artifact)
//   docs/evidence/v090-installer-build.json (metadata only)
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const arg = (name, fallback = '') => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && i + 1 < argv.length ? argv[i + 1] : fallback;
};
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const version = arg('version', pkg.version);
const requestedVersion = arg('version', '');
const skipBuild = argv.includes('--skip-build');
const evidencePath = resolve(root, arg('evidence', join('docs', 'evidence', 'v090-installer-build.json')));
const WEBVIEW2_URL = 'https://go.microsoft.com/fwlink/p/?LinkId=2124703';
const WEBVIEW2_SHA256 = '8d44f412d5e751fa5b8c894c4454897f575a9be2872d6a50a50df41bf9639309';

// Release version must be consistent across package metadata, the desktop assembly
// and the web app before packaging. The 0.8.9 upgrade fixture was built separately
// before this assertion existed; normal builds only accept the repository version.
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
const outRoot = join(root, 'tests', 'e2e-output', 'installer');
const stageRoot = join(outRoot, 'stage');
const stageApp = join(stageRoot, 'app');
const stageWeb = join(stageApp, 'web');
const stageWebView2 = join(stageRoot, 'webview2');
const cacheRoot = join(outRoot, 'cache');
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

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
async function ensureWebView2Bootstrapper() {
  mkdirSync(cacheRoot, { recursive: true });
  const cached = join(cacheRoot, 'MicrosoftEdgeWebview2Setup.exe');
  const wasCached = existsSync(cached);
  let bytes;
  let finalUrl = null;
  let retrievedAt = null;
  if (wasCached) {
    bytes = readFileSync(cached);
  } else {
    console.log(`Downloading official WebView2 Evergreen bootstrapper: ${WEBVIEW2_URL}`);
    retrievedAt = new Date().toISOString();
    let current = WEBVIEW2_URL;
    for (let redirects = 0; ; redirects++) {
      const res = await fetch(current, { redirect: 'manual' });
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location');
        if (!loc || redirects >= 5) throw new Error(`WebView2 bootstrapper download redirected unexpectedly (HTTP ${res.status}).`);
        current = new URL(loc, current).href;
        if (!current.startsWith('https://')) throw new Error('WebView2 bootstrapper download left HTTPS.');
        continue;
      }
      if (!res.ok) throw new Error(`WebView2 bootstrapper download failed: HTTP ${res.status}`);
      bytes = Buffer.from(await res.arrayBuffer());
      finalUrl = current;
      break;
    }
    writeFileSync(cached, bytes);
  }
  const actual = sha256(bytes);
  if (actual !== WEBVIEW2_SHA256) {
    throw new Error(
      `WebView2 bootstrapper hash mismatch: expected ${WEBVIEW2_SHA256}, got ${actual}. If Microsoft updated the official bootstrapper, verify it explicitly before changing the pin.`,
    );
  }
  // Record Authenticode provenance in addition to the pinned hash. Hash pin was
  // obtained by downloading the official Microsoft fwlink and recording its
  // SHA-256; the signature signer is checked to be Microsoft Corporation.
  let signature = null;
  try {
    const sig = spawnSync(
      'powershell',
      [
        '-NoProfile',
        '-Command',
        `$s = Get-AuthenticodeSignature -LiteralPath '${cached.replace(/'/g, "''")}'; [pscustomobject]@{ status = [string]$s.Status; subject = [string]$s.SignerCertificate.Subject; thumbprint = [string]$s.SignerCertificate.Thumbprint } | ConvertTo-Json -Compress`,
      ],
      { cwd: root, encoding: 'utf8', timeout: 30000 },
    );
    if (sig.status === 0 && sig.stdout.trim()) signature = JSON.parse(sig.stdout.trim());
  } catch {
    signature = null;
  }
  if (signature && !/O=Microsoft Corporation/i.test(signature.subject || '')) {
    throw new Error(`WebView2 bootstrapper signer is not Microsoft Corporation: ${signature.subject || 'unknown'}`);
  }
  mkdirSync(stageWebView2, { recursive: true });
  writeFileSync(join(stageWebView2, 'MicrosoftEdgeWebview2Setup.exe'), bytes);
  return {
    url: WEBVIEW2_URL,
    resolvedUrl: finalUrl,
    sha256: actual,
    bytes: bytes.length,
    cachedBeforeBuild: wasCached,
    retrievedAt: wasCached ? null : retrievedAt,
    retrievedAtNote: wasCached ? 'pre-existing verified cache entry; original retrieval time not recorded' : retrievedAt,
    authenticode: signature,
    hashPinOrigin:
      'Recorded from the official Microsoft WebView2 Evergreen bootstrapper fwlink on this qualification host; verify signer and hash together before updating.',
  };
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

  rmSync(stageRoot, { recursive: true, force: true });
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

  const webview = await ensureWebView2Bootstrapper();

  // Stage license texts, captured upstream LICENSE/NOTICE files and the worker
  // source/deploy templates explicitly so every shipped installer file is
  // inspected by the same forbidden-file scan before Inno Setup runs.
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
  const stageFiles = walkFiles(stageApp);
  const webFiles = walkFiles(stageWeb);
  const forbiddenWeb = webFiles.filter((f) => /\.(onnx|safetensors|pt|pth|gguf|exe|msi)$/i.test(f));
  if (forbiddenWeb.length > 0) throw new Error(`Staged web assets contain forbidden files: ${forbiddenWeb.slice(0, 5).join(', ')}`);
  const appBytes = stageFiles.reduce((sum, f) => sum + statSync(f).size, 0);
  const webBytes = webFiles.reduce((sum, f) => sum + statSync(f).size, 0);

  const iscc = isccPath();
  console.log(`Compiling Inno Setup installer ${version} with ${iscc}...`);
  run(iscc, ['/Q', `/DMyAppVersion=${version}`, `/DMyAppVersionNumeric=${numericVersion(version)}`, join('installer', 'FabPoser.iss')], {
    stdio: 'inherit',
  });
  const artifactName = `FabPoser-Setup-${version}-x64.exe`;
  const artifact = join(root, 'dist', 'installer', artifactName);
  if (!existsSync(artifact)) throw new Error(`Installer artifact missing: ${artifact}`);
  const artifactBytes = statSync(artifact).size;
  const artifactSha = sha256(readFileSync(artifact));
  const evidence = {
    schemaVersion: 1,
    kind: 'fabposer-v090-windows-installer-build',
    startedAt,
    finishedAt: new Date().toISOString(),
    version,
    numericVersion: numericVersion(version),
    artifact: {
      relativePath: `dist/installer/${artifactName}`,
      bytes: artifactBytes,
      sha256: artifactSha,
      codeSigned: false,
    },
    staging: {
      appFileCount: stageFiles.length,
      appBytes,
      webFileCount: webFiles.length,
      webBytes,
      webView2Bootstrapper: webview,
      modelsOrWeightsIncluded: false,
      secretsOrCertsIncluded: false,
      licenseFiles: readdirSync(stageLicenses).sort(),
      thirdPartyCapturedFiles: readdirSync(stageThirdParty).sort(),
      workerFiles,
      workerDeployFiles,
      selfContainedDotnet: true,
      runtimeIdentifier: 'win-x64',
      tooling: { iscc: 'Inno Setup 6 ISCC.exe', innoSetupMajor: 6, dotnetSdk: run('dotnet', ['--version']).stdout.trim() },
    },
    scopeNote:
      'Installer built and host lifecycle-tested locally. Code signing and disposable clean-VM clean-machine validation were not available on this host and remain pending.',
  };
  mkdirSync(dirname(evidencePath), { recursive: true });
  writeFileSync(evidencePath, JSON.stringify(evidence, null, 2) + '\n');
  console.log(
    `Installer built: ${evidence.artifact.relativePath} (${artifactBytes} bytes, sha256 ${artifactSha})\nEvidence: ${evidencePath}`,
  );
} catch (err) {
  console.error(err instanceof Error ? err.stack || err.message : String(err));
  process.exit(1);
}
