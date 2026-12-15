// Downloads the pinned Depth Anything V2 Small (quantized, dynamic) ONNX model
// from the inspected Tiefling upstream revision, verifies its SHA-256 and
// stores it under public/models/ (git-ignored). No model binary is committed.
import { createHash } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, renameSync, rmSync, statSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const MODEL = {
  id: 'depth-anything-v2-small-quant-dynamic',
  file: 'depthanythingv2-vits-dynamic-quant.onnx',
  url: 'https://raw.githubusercontent.com/combatwombat/tiefling/90095524e6f7b7b806e67a7379054c66d1b64a44/site/public/models/depthanythingv2-vits-dynamic-quant.onnx',
  sha256: 'df4f0df54631836c9208a15395328d7d83900cd47592a58a578fcda8a87c4c22',
  bytes: 27084785,
  license: 'Apache-2.0 (Depth Anything V2 Small weights; ONNX adaptation via Tiefling upstream, MIT)',
  revision: '90095524e6f7b7b806e67a7379054c66d1b64a44',
};
const outDir = join(root, 'public', 'models');
const outFile = join(outDir, MODEL.file);
mkdirSync(outDir, { recursive: true });

function sha256(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}
if (existsSync(outFile) && sha256(outFile) === MODEL.sha256) {
  console.log('Model already present and verified:', outFile);
  process.exit(0);
}
console.log('Downloading', MODEL.url);
const res = await fetch(MODEL.url);
if (!res.ok || !res.body) throw new Error(`Download failed: HTTP ${res.status}`);
const tmp = outFile + '.partial';
await pipeline(Readable.fromWeb(res.body), createWriteStream(tmp));
const hash = sha256(tmp);
if (hash !== MODEL.sha256) {
  rmSync(tmp, { force: true });
  throw new Error(`SHA-256 mismatch: expected ${MODEL.sha256}, got ${hash}`);
}
renameSync(tmp, outFile);
console.log('Verified', MODEL.file, statSync(outFile).size, 'bytes', hash);
