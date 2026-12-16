// Explicit, verified model installer.
// Usage:
//   npm run fetch:model                 -> Fast models (DA2 Small FP16 + quantized)
//   npm run fetch:model -- all          -> all integrated models (adds DA3 Small, ~100 MB)
//   npm run fetch:model -- da3-small-onnx da2-vits-fp16
// Downloads only pinned URLs from the registry, verifies byte size + SHA-256,
// installs into public/models/ (git-ignored) and writes installed.json.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync, createWriteStream } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { DEPTH_MODELS, DOWNLOADABLE_MODEL_IDS } from '../src/models/registry.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'public', 'models');
mkdirSync(outDir, { recursive: true });

const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
let ids;
if (args.length === 0) ids = ['da2-vits-fp16', 'da2-vits-quant'];
else if (args.includes('all')) ids = [...DOWNLOADABLE_MODEL_IDS];
else ids = args;
for (const id of ids) {
  if (!DOWNLOADABLE_MODEL_IDS.includes(id)) {
    console.error(`Unknown or non-downloadable model id: ${id}`);
    console.error(`Available: ${DOWNLOADABLE_MODEL_IDS.join(', ')}, all`);
    process.exit(1);
  }
}

function sha256File(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

async function downloadVerified(ref) {
  const outFile = join(outDir, ref.file);
  if (existsSync(outFile) && sha256File(outFile) === ref.sha256 && statSync(outFile).size === ref.bytes) {
    console.log(`  verified existing ${ref.file}`);
    return;
  }
  if (existsSync(outFile)) {
    console.warn(`  existing ${ref.file} failed verification; re-downloading`);
    rmSync(outFile, { force: true });
  }
  const tmp = outFile + '.partial';
  const res = await fetch(ref.url, { redirect: 'follow' });
  if (!res.ok || !res.body) throw new Error(`Download failed for ${ref.file}: HTTP ${res.status}`);
  const stream = Readable.fromWeb(res.body);
  await pipeline(stream, createWriteStream(tmp));
  const actualSha = sha256File(tmp);
  const actualBytes = statSync(tmp).size;
  if (actualBytes !== ref.bytes || actualSha !== ref.sha256) {
    rmSync(tmp, { force: true });
    throw new Error(
      `Verification failed for ${ref.file}: expected ${ref.bytes} bytes ${ref.sha256}, got ${actualBytes} bytes ${actualSha}`,
    );
  }
  renameSync(tmp, outFile);
  console.log(`  installed ${ref.file} (${actualBytes} bytes, sha256 ${actualSha.slice(0, 12)}…)`);
}

const installedPath = join(outDir, 'installed.json');
let installed = { generatedAt: new Date().toISOString(), models: {} };
if (existsSync(installedPath)) {
  try {
    installed = JSON.parse(readFileSync(installedPath, 'utf8'));
    if (!installed.models) installed.models = {};
  } catch {
    // start fresh
  }
}

for (const id of ids) {
  const model = DEPTH_MODELS.find((m) => m.id === id);
  console.log(`\n${model.name} (${model.approxDownloadMB} MB, ${model.weightsLicense})`);
  for (const f of model.files) {
    // Files are stored flat by their basename; external-data path keys are sent separately to ORT.
    await downloadVerified(f);
  }
  installed.models[id] = {
    files: model.files.map((f) => ({ file: f.file, bytes: f.bytes, sha256: f.sha256 })),
    installedAt: new Date().toISOString(),
  };
}
installed.generatedAt = new Date().toISOString();
writeFileSync(installedPath, JSON.stringify(installed, null, 2));
console.log('\ninstalled.json updated:', Object.keys(installed.models).join(', '));
