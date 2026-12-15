// Copies the ONNX Runtime Web WASM/JS runtime files into public/ort so the
// app runs fully offline after install. Run automatically by `npm install`
// via the postinstall hook (see package.json) or manually.
import { cpSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'node_modules', 'onnxruntime-web', 'dist');
const dst = join(root, 'public', 'ort');
if (!existsSync(src)) {
  console.error('onnxruntime-web is not installed; run npm install first.');
  process.exit(1);
}
mkdirSync(dst, { recursive: true });
const wanted = [
  'ort-wasm-simd-threaded.jsep.mjs',
  'ort-wasm-simd-threaded.jsep.wasm',
  'ort-wasm-simd-threaded.mjs',
  'ort-wasm-simd-threaded.wasm',
  'ort-wasm-simd-threaded.asyncify.mjs',
  'ort-wasm-simd-threaded.asyncify.wasm',
];
for (const f of wanted) {
  const p = join(src, f);
  if (existsSync(p)) cpSync(p, join(dst, f));
}
console.log('Copied ONNX Runtime Web runtime files to public/ort');
