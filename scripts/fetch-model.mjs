// Explicit, verified model installer / cache manager (CLI).
// Usage:
//   npm run fetch:model                 -> Fast models (DA2 Small FP16 + quantized)
//   npm run fetch:model -- all          -> all integrated models (adds DA3 Small, ~100 MB)
//   npm run fetch:model -- da3-small-onnx da2-vits-fp16
//   npm run fetch:model -- --models-dir <dir> [ids|all]
//   npm run fetch:model -- --models-dir <dir> --remove <model-id>
// Downloads only pinned URLs from the registry, resumes interrupted transfers with
// HTTP Range, verifies byte size + SHA-256, and writes installed.json. In the
// installed desktop app the same cache can be managed from the Model Manager UI.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync, createWriteStream } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { DEPTH_MODELS, DOWNLOADABLE_MODEL_IDS } from '../src/models/registry.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
let outDir = join(root, 'public', 'models');
let removeId = null;
const idsArg = [];
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--models-dir') {
    if (!argv[i + 1]) {
      console.error('--models-dir requires a path');
      process.exit(1);
    }
    outDir = resolve(argv[++i]);
  } else if (a.startsWith('--models-dir=')) {
    outDir = resolve(a.slice('--models-dir='.length));
  } else if (a === '--remove') {
    if (!argv[i + 1]) {
      console.error('--remove requires a model id');
      process.exit(1);
    }
    removeId = argv[++i];
  } else if (!a.startsWith('--')) {
    idsArg.push(a);
  }
}
mkdirSync(outDir, { recursive: true });
const SAFE_FILE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/;
const MAX_MODEL_FILE_BYTES = 512 * 1024 * 1024;
const PINNED_HOSTS = new Set([
  'raw.githubusercontent.com',
  'github.com',
  'huggingface.co',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
]);
function isAllowedModelUrl(raw) {
  let u;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.protocol !== 'https:' || u.username || u.password || u.fragment) return false;
  const host = u.hostname.toLowerCase();
  return PINNED_HOSTS.has(host) || host.endsWith('.huggingface.co') || host.endsWith('.hf.co') || host.endsWith('.githubusercontent.com');
}
async function fetchAllowedModel(url, headers) {
  let current = url;
  if (!isAllowedModelUrl(current)) throw new Error('Model URL is not an allowlisted pinned HTTPS source.');
  for (let redirects = 0; ; redirects++) {
    const res = await fetch(current, { redirect: 'manual', headers });
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      res.body?.cancel?.().catch(() => undefined);
      if (!loc || redirects >= 5) throw new Error('Model download redirected too many times.');
      current = new URL(loc, current).href;
      if (!isAllowedModelUrl(current)) throw new Error('Model download redirected outside allowlisted HTTPS hosts.');
      continue;
    }
    return res;
  }
}

function sha256File(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function readInstalled() {
  const installedPath = join(outDir, 'installed.json');
  let installed = { generatedAt: new Date().toISOString(), models: {} };
  if (existsSync(installedPath)) {
    try {
      const parsed = JSON.parse(readFileSync(installedPath, 'utf8'));
      if (parsed && typeof parsed === 'object') {
        installed = parsed;
        if (!installed.models || typeof installed.models !== 'object') installed.models = {};
      }
    } catch {
      // start fresh
    }
  }
  return installed;
}

function writeInstalled(installed) {
  installed.generatedAt = new Date().toISOString();
  writeFileSync(join(outDir, 'installed.json'), JSON.stringify(installed, null, 2) + '\n');
}

if (removeId) {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(removeId)) {
    console.error('Invalid model id');
    process.exit(1);
  }
  const installed = readInstalled();
  const entry = installed.models[removeId];
  if (!entry) {
    console.error(`Model is not installed in ${outDir}: ${removeId}`);
    process.exit(1);
  }
  const files = Array.isArray(entry.files) ? entry.files.map((f) => f?.file) : [];
  for (const file of files) {
    if (typeof file !== 'string' || !SAFE_FILE.test(file) || file.includes('..')) {
      console.error('Installed metadata contains an unsafe file name; refusing to delete anything.');
      process.exit(1);
    }
  }
  for (const file of files) {
    for (const path of [join(outDir, file), join(outDir, file + '.part')]) {
      if (existsSync(path)) rmSync(path, { force: true });
    }
  }
  delete installed.models[removeId];
  writeInstalled(installed);
  console.log(`Removed ${removeId} from ${outDir}`);
  process.exit(0);
}

let ids;
if (idsArg.length === 0) ids = ['da2-vits-fp16', 'da2-vits-quant'];
else if (idsArg.includes('all')) ids = [...DOWNLOADABLE_MODEL_IDS];
else ids = idsArg;
for (const id of ids) {
  if (!DOWNLOADABLE_MODEL_IDS.includes(id)) {
    console.error(`Unknown or non-downloadable model id: ${id}`);
    console.error(`Available: ${DOWNLOADABLE_MODEL_IDS.join(', ')}, all`);
    process.exit(1);
  }
}

async function downloadVerified(ref) {
  if (!SAFE_FILE.test(ref.file)) throw new Error(`Unsafe model file name in registry: ${ref.file}`);
  const outFile = join(outDir, ref.file);
  if (existsSync(outFile) && statSync(outFile).size === ref.bytes && sha256File(outFile) === ref.sha256) {
    console.log(`  verified existing ${ref.file}`);
    return;
  }
  if (existsSync(outFile)) {
    console.warn(`  existing ${ref.file} failed verification; re-downloading`);
    rmSync(outFile, { force: true });
  }
  const tmp = outFile + '.part';
  let existing = existsSync(tmp) ? statSync(tmp).size : 0;
  if (existing > ref.bytes) {
    rmSync(tmp, { force: true });
    existing = 0;
  }
  let res;
  try {
    const headers = existing > 0 ? { Range: `bytes=${existing}-` } : undefined;
    res = await fetchAllowedModel(ref.url, headers);
  } catch (err) {
    throw new Error(`Download failed for ${ref.file} (partial kept for resume): ${err instanceof Error ? err.message : String(err)}`);
  }
  let append = false;
  if (res.status === 206 && existing > 0) {
    const contentRange = res.headers.get('content-range') || '';
    if (!contentRange.startsWith(`bytes ${existing}-`)) {
      res.body?.cancel?.().catch(() => undefined);
      throw new Error(`Unexpected partial range for ${ref.file}: ${contentRange}`);
    }
    append = true;
  } else if (res.status === 416 && existing === ref.bytes) {
    if (sha256File(tmp) === ref.sha256) {
      renameSync(tmp, outFile);
      console.log(`  installed ${ref.file} (${ref.bytes} bytes, sha256 ${ref.sha256.slice(0, 12)}…)`);
      return;
    }
    rmSync(tmp, { force: true });
    throw new Error(`Partial ${ref.file} failed verification and was removed; retry.`);
  } else if (res.status === 200) {
    existing = 0;
  } else {
    res.body?.cancel?.().catch(() => undefined);
    if (res.status < 500) rmSync(tmp, { force: true });
    throw new Error(`Download failed for ${ref.file}: HTTP ${res.status}`);
  }
  if (!res.body) throw new Error(`Download failed for ${ref.file}: empty body`);
  const declared = Number(res.headers.get('content-length') || '0');
  if (Number.isFinite(declared) && declared > 0 && existing + declared > ref.bytes) {
    rmSync(tmp, { force: true });
    throw new Error(`Download for ${ref.file} exceeds the pinned byte size.`);
  }
  if (existing > 0) console.log(`  resuming ${ref.file} from ${existing} bytes`);
  try {
    const stream = Readable.fromWeb(res.body);
    await pipeline(stream, createWriteStream(tmp, append ? { flags: 'a' } : undefined));
  } catch (err) {
    throw new Error(`Download interrupted for ${ref.file} (partial kept for resume): ${err instanceof Error ? err.message : String(err)}`);
  }
  const actualBytes = statSync(tmp).size;
  if (actualBytes > MAX_MODEL_FILE_BYTES) {
    rmSync(tmp, { force: true });
    throw new Error(`Downloaded ${ref.file} exceeds the model file size limit.`);
  }
  const actualSha = sha256File(tmp);
  if (actualBytes !== ref.bytes || actualSha !== ref.sha256) {
    rmSync(tmp, { force: true });
    throw new Error(
      `Verification failed for ${ref.file}: expected ${ref.bytes} bytes ${ref.sha256}, got ${actualBytes} bytes ${actualSha}`,
    );
  }
  renameSync(tmp, outFile);
  console.log(`  installed ${ref.file} (${actualBytes} bytes, sha256 ${actualSha.slice(0, 12)}…)`);
}

const installed = readInstalled();
for (const id of ids) {
  const model = DEPTH_MODELS.find((m) => m.id === id);
  console.log(`\n${model.name} (${model.approxDownloadMB} MB, ${model.weightsLicense})`);
  for (const f of model.files) {
    await downloadVerified(f);
  }
  installed.models[id] = {
    revision: model.revision,
    files: model.files.map((f) => ({ file: f.file, bytes: f.bytes, sha256: f.sha256 })),
    installedAt: new Date().toISOString(),
  };
}
writeInstalled(installed);
console.log('\ninstalled.json updated:', Object.keys(installed.models).join(', '));
