// Pinned model registry for the first automatic-depth adapter.
// Model weights are NOT committed to Git; run `npm run fetch:model` to download
// the pinned revision into public/models/ and verify its SHA-256.
export const DEPTH_MODEL = {
  id: 'depth-anything-v2-small-quant-dynamic',
  label: 'Depth Anything V2 Small (quantized, dynamic)',
  file: 'depthanythingv2-vits-dynamic-quant.onnx',
  url: './models/depthanythingv2-vits-dynamic-quant.onnx',
  sourceUrl:
    'https://raw.githubusercontent.com/combatwombat/tiefling/90095524e6f7b7b806e67a7379054c66d1b64a44/site/public/models/depthanythingv2-vits-dynamic-quant.onnx',
  sha256: 'df4f0df54631836c9208a15395328d7d83900cd47592a58a578fcda8a87c4c22',
  bytes: 27084785,
  revision: '90095524e6f7b7b806e67a7379054c66d1b64a44',
  license: 'Depth Anything V2 Small weights: Apache-2.0. Quantized ONNX export redistributed by Tiefling (MIT) at the pinned revision.',
  upstream: 'https://github.com/combatwombat/tiefling',
} as const;
