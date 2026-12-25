// Model registry and provider-aware artifacts for FabPoser v0.3+.
import { SEETHROUGH_MODEL_PROVENANCE, SEETHROUGH_MODEL_REVISIONS, SEETHROUGH_MODEL_WEIGHT_FILES } from './seeThroughRegistryData.ts';
// Code licenses and weight licenses are recorded separately; every downloadable
// artifact is pinned by URL, byte size and SHA-256 and verified before use.
export type DepthModelFamily = 'da2' | 'da3';
export type DepthPrecision = 'fp16' | 'int8-dynamic' | 'fp32';
export type ModelPresetId = 'fast' | 'balanced' | 'quality' | 'anime' | 'custom';

export interface ModelFileRef {
  /** File name relative to the model's folder under public/models/. */
  file: string;
  url: string;
  bytes: number;
  sha256: string;
  /** Role in the ONNX load: main graph and optional external data tensor file. */
  role: 'model' | 'external-data';
  /** ORT external data path key (required for external-data files). */
  externalPath?: string;
}

export interface DepthModelDescriptor {
  id: string;
  preset: ModelPresetId | null;
  family: DepthModelFamily;
  name: string;
  variant: string;
  task: string;
  repository: string;
  revision: string;
  codeLicense: string;
  weightsLicense: string;
  precision: DepthPrecision;
  quantization: string;
  providers: ('webgpu' | 'wasm')[];
  /** Largest supported dynamic input sizes that have been validated by a real run. */
  inputSizes: number[];
  defaultInputSize: number;
  preprocess: 'da2-rgb01-letterbox' | 'da3-imagenet-square';
  outputConvention: string;
  approxDownloadMB: number;
  approxMemoryMB: number;
  files: ModelFileRef[];
  /** Optional descriptor for the provider fallback used when WebGPU validation fails. */
  fallbackModelId?: string;
  limitations: string[];
  /** Candidate/excluded models are listed for transparency and never auto-selected. */
  evaluationStatus: 'integrated' | 'unavailable' | 'excluded';
  evaluationReason?: string;
}

const TIEFLING_REV = '90095524e6f7b7b806e67a7379054c66d1b64a44';
const TIEFLING_RAW = `https://raw.githubusercontent.com/combatwombat/tiefling/${TIEFLING_REV}/site/public/models/`;

export const DEPTH_MODELS: DepthModelDescriptor[] = [
  {
    id: 'da2-vits-fp16',
    preset: 'fast',
    family: 'da2',
    name: 'Depth Anything V2 Small FP16',
    variant: 'vits · fp16 · WebGPU',
    task: 'General relative depth (fast, Tiefling WebGPU parity artifact)',
    repository: 'https://github.com/combatwombat/tiefling',
    revision: TIEFLING_REV,
    codeLicense: 'MIT (Tiefling)',
    weightsLicense: 'Apache-2.0 (Depth Anything V2 Small weights)',
    precision: 'fp16',
    quantization: 'FP16 weights, dynamic input shape',
    providers: ['webgpu'],
    inputSizes: [512, 768, 1024],
    defaultInputSize: 1024,
    preprocess: 'da2-rgb01-letterbox',
    outputConvention: 'Relative depth normalized min/max; bright = near (0 far .. 1 near)',
    approxDownloadMB: 47.3,
    approxMemoryMB: 1400,
    files: [
      {
        file: 'depthanythingv2_model_fp16.onnx',
        url: TIEFLING_RAW + 'depthanythingv2_model_fp16.onnx',
        bytes: 49642442,
        sha256: '2df6223f206b5164e21f664ace61dabeb9bb6a49b8b5a3e00510b4807d0f5b04',
        role: 'model',
      },
    ],
    limitations: ['WebGPU-only artifact (matches Tiefling upstream WebGPU path).', 'General model; flat anime regions can be ambiguous.'],
    evaluationStatus: 'integrated',
  },
  {
    id: 'da2-vits-quant',
    preset: 'fast',
    family: 'da2',
    name: 'Depth Anything V2 Small (quantized dynamic)',
    variant: 'vits · dynamic quantized · WASM',
    task: 'General relative depth (portable WASM fallback and Tiefling WASM parity artifact)',
    repository: 'https://github.com/combatwombat/tiefling',
    revision: TIEFLING_REV,
    codeLicense: 'MIT (Tiefling)',
    weightsLicense: 'Apache-2.0 (Depth Anything V2 Small weights)',
    precision: 'int8-dynamic',
    quantization: 'Dynamic INT8 quantization, dynamic input shape',
    providers: ['wasm'],
    inputSizes: [512, 768, 1024],
    defaultInputSize: 1024,
    preprocess: 'da2-rgb01-letterbox',
    outputConvention: 'Relative depth normalized min/max; bright = near',
    approxDownloadMB: 25.8,
    approxMemoryMB: 900,
    files: [
      {
        file: 'depthanythingv2-vits-dynamic-quant.onnx',
        url: TIEFLING_RAW + 'depthanythingv2-vits-dynamic-quant.onnx',
        bytes: 27084785,
        sha256: 'df4f0df54631836c9208a15395328d7d83900cd47592a58a578fcda8a87c4c22',
        role: 'model',
      },
    ],
    limitations: ['Quantized artifact; slightly lower fidelity than FP16.', 'WASM fallback is slower than WebGPU.'],
    evaluationStatus: 'integrated',
  },
  {
    id: 'da3-small-onnx',
    preset: 'balanced',
    family: 'da3',
    name: 'Depth Anything 3 Small (ONNX community export)',
    variant: '80M · fp32 · external-data ONNX',
    task: 'General relative depth with confidence map',
    repository: 'https://huggingface.co/onnx-community/depth-anything-v3-small',
    revision: '0b6a7f3bf5595f9950b91389e0da3a0de130324c',
    codeLicense: 'Apache-2.0 (Community ONNX export; upstream Depth Anything 3 Apache-2.0)',
    weightsLicense: 'Apache-2.0 (Depth Anything 3 Small, https://huggingface.co/depth-anything/DA3-SMALL)',
    precision: 'fp32',
    quantization: 'FP32 weights with external data file',
    providers: ['webgpu', 'wasm'],
    inputSizes: [504],
    defaultInputSize: 504,
    preprocess: 'da3-imagenet-square',
    outputConvention:
      'predicted_depth is inverse depth (higher = farther); inverted to FabPoser bright = near after min/max normalization; confidence returned separately',
    approxDownloadMB: 100.5,
    approxMemoryMB: 2300,
    files: [
      {
        file: 'model.onnx',
        url: 'https://huggingface.co/onnx-community/depth-anything-v3-small/resolve/0b6a7f3bf5595f9950b91389e0da3a0de130324c/onnx/model.onnx',
        bytes: 640691,
        sha256: '396008798244a074297fd88e450433b1357fc687f534939375c804ded86e7b2a',
        role: 'model',
      },
      {
        file: 'model.onnx_data',
        url: 'https://huggingface.co/onnx-community/depth-anything-v3-small/resolve/0b6a7f3bf5595f9950b91389e0da3a0de130324c/onnx/model.onnx_data',
        bytes: 104702464,
        sha256: '802bb24741e67f5bb2b369fc64d40afe11439cc895d676d658d65cfb75c9860f',
        role: 'external-data',
        externalPath: 'model.onnx_data',
      },
    ],
    limitations: [
      'Community export, not an official ByteDance release; validated numerically here only on synthetic fixtures.',
      'Fixed 504×504 square preprocessing (stretch, not letterbox).',
      '100 MB download + 2 files.',
    ],
    evaluationStatus: 'integrated',
  },
  {
    id: 'da3-mono-large-onnx',
    preset: 'quality',
    family: 'da3',
    name: 'Depth Anything 3 Mono-Large (350M)',
    variant: '350M · unvalidated',
    task: 'Higher-quality monocular depth candidate',
    repository: 'https://github.com/ByteDance-Seed/Depth-Anything-3',
    revision: 'main (inspected 2026-12-16; no official ONNX release)',
    codeLicense: 'Apache-2.0 (upstream code)',
    weightsLicense: 'See https://huggingface.co/depth-anything/DA3-LARGE (Apache-2.0 model card)',
    precision: 'fp32',
    quantization: 'none (no validated ONNX export)',
    providers: [],
    inputSizes: [],
    defaultInputSize: 0,
    preprocess: 'da3-imagenet-square',
    outputConvention: 'Unknown until ONNX export validated',
    approxDownloadMB: 1400,
    approxMemoryMB: 6000,
    files: [],
    limitations: ['No official ONNX artifact; PyTorch export requires heavy toolchain not installed here.'],
    evaluationStatus: 'unavailable',
    evaluationReason: 'No validated ONNX export exists in this environment; excluded from selectable presets.',
  },
  {
    id: 'seethrough-marigold-depth',
    preset: 'anime',
    family: 'da2',
    name: 'See-through Marigold anime depth (experimental)',
    variant: 'Diffusers/PyTorch · OpenRAIL++',
    task: 'Anime-finetuned pseudo-depth (specialist backend)',
    repository: 'https://huggingface.co/layerdifforg/seethroughv0.0.1_marigold',
    revision: '4f4ffc46050b6feb764b628859968a26e76e6b6a',
    codeLicense: 'Apache-2.0 (See-through code; https://github.com/shitagaki-lab/see-through)',
    weightsLicense:
      "Apache-2.0 for authors' contribution; weights inherit Marigold Depth v1.1 OpenRAIL++-M and Stable Diffusion 2 CreativeML OpenRAIL++-M use restrictions",
    precision: 'fp32',
    quantization: 'none',
    providers: [],
    inputSizes: [],
    defaultInputSize: 0,
    preprocess: 'da3-imagenet-square',
    outputConvention: 'Diffusion pseudo-depth (requires Stage-1 UNet/text encoder/vae)',
    approxDownloadMB: 4300,
    approxMemoryMB: 8000,
    files: [],
    limitations: [
      'Diffusers/PyTorch pipeline, not ONNX; requires a separately provisioned isolated Python 3.12 worker (upstream pins torch 2.8.0+cu128; validated local Windows route uses torch 2.14.0+rocm10.2.0 on AMD ROCm 10.2).',
      'NF4 variant: 24yearsold/seethroughv0.0.1_marigold_nf4 @ e53b344b5aa5beec7c141bd5601decaaff0898c9 (upstream REPO_MAP alias 24yearsold/seethroughv0.0.1_marigold @ 4f4ffc... shares the non-NF4 revision).',
      'Weights inherit OpenRAIL++-M / Attachment A use restrictions; never bundled or auto-downloaded. Full LICENSE/NOTICE are captured under docs/third-party/see-through.',
    ],
    evaluationStatus: 'excluded',
    evaluationReason:
      'Excluded from the in-browser ONNX model-manager benchmark: this is a Diffusers/PyTorch specialist pipeline that runs only in a separately provisioned isolated worker. The local worker capability path is validated on this Windows 10 + RX 6700 XT host via ROCm 10.2 (community capability validation, not an AMD-listed pair); explicit license acknowledgement and verified weights remain required.',
  },
  {
    id: 'marigold-v2',
    preset: null,
    family: 'da2',
    name: 'Marigold V2',
    variant: 'research benchmark',
    task: 'High-quality general depth benchmark',
    repository: 'https://huggingface.co/huawei-bayerlab/marigold-v2-0',
    revision: 'huawei-bayerlab/marigold-v2-0',
    codeLicense: 'Research code; see repository',
    weightsLicense: 'Apache-2.0 per model card (references Qwen image-edit base model terms)',
    precision: 'fp32',
    quantization: 'none',
    providers: [],
    inputSizes: [],
    defaultInputSize: 0,
    preprocess: 'da3-imagenet-square',
    outputConvention: 'Diffusion depth (research)',
    approxDownloadMB: 0,
    approxMemoryMB: 17000,
    files: [],
    limitations: ['Model card requires Linux/CUDA and ~17 GB GPU memory at 1024².'],
    evaluationStatus: 'excluded',
    evaluationReason:
      'Published requirements (Linux/CUDA, ~17 GB VRAM) exceed this Windows AMD 12 GB system; benchmark deferred to compatible hardware.',
  },
  {
    id: 'apple-depth-pro-2',
    preset: null,
    family: 'da2',
    name: 'Apple Depth Pro 2',
    variant: 'research only',
    task: 'Metric depth research model',
    repository: 'https://machinelearning.apple.com/research/depth-pro-2-monocular',
    revision: 'research page (2026)',
    codeLicense: 'Apple research license',
    weightsLicense: 'Non-commercial scientific research and academic development only',
    precision: 'fp32',
    quantization: 'none',
    providers: [],
    inputSizes: [],
    defaultInputSize: 0,
    preprocess: 'da3-imagenet-square',
    outputConvention: 'Metric depth (research)',
    approxDownloadMB: 0,
    approxMemoryMB: 0,
    files: [],
    limitations: ['Weights are restricted to non-commercial research/academic use; must not be bundled or distributed in FabPoser.'],
    evaluationStatus: 'excluded',
    evaluationReason: 'License restricts weights to non-commercial research; excluded from product dependencies and downloads.',
  },
];

export const INTEGRATED_MODELS = DEPTH_MODELS.filter((m) => m.evaluationStatus === 'integrated');
export const DOWNLOADABLE_MODEL_IDS = INTEGRATED_MODELS.map((m) => m.id);

export function getModel(id: string): DepthModelDescriptor | undefined {
  return DEPTH_MODELS.find((m) => m.id === id);
}

export function modelsForPreset(preset: ModelPresetId): DepthModelDescriptor[] {
  return DEPTH_MODELS.filter((m) => m.preset === preset && m.evaluationStatus === 'integrated');
}

export function defaultInputSizeFor(modelId: string, tieflingCompat: boolean): number {
  const m = getModel(modelId);
  if (!m || m.evaluationStatus !== 'integrated') return 0;
  if (m.family === 'da3') return 504;
  return tieflingCompat ? 1024 : 512;
}

export function inputSizesFor(modelId: string): number[] {
  return getModel(modelId)?.inputSizes ?? [];
}

export interface InstalledModelsManifest {
  generatedAt: string;
  models: Record<string, { files: { file: string; bytes: number; sha256: string }[]; installedAt: string }>;
}

export function findFile(model: DepthModelDescriptor, role: 'model' | 'external-data'): ModelFileRef | undefined {
  return model.files.find((f) => f.role === role);
}

/**
 * Exact individual See-through provenance for the PINNED upstream revision.
 * Every entry is excluded from downloadable/automatic installs: weights are
 * installed explicitly by the user after reviewing the captured LICENSE/NOTICE
 * terms and satisfying inherited OpenRAIL obligations. No weights are bundled.
 */
export interface SeeThroughRegistryComponent {
  key: string;
  component: string;
  repository: string;
  revision: string;
  codeLicense: string;
  weightsLicense: string;
  inheritedRestrictions: string;
  licenseFile: string;
  noticeFile?: string;
  weightFiles: ReadonlyArray<{ file: string; bytes: number; sha256: string }>;
  bundled: false;
  automaticDownload: false;
  installPolicy: 'explicit-pinned-manual-only';
}

const SEETHROUGH_COMPONENT_KEYS: Record<string, string> = {
  'See-through code': 'seethrough-code',
  'See-through Marigold depth': 'seethrough-marigold',
  'See-through Marigold depth NF4': 'seethrough-marigold-nf4',
  'LayerDiff 3D': 'seethrough-layerdiff3d',
  'LayerDiff 3D NF4': 'seethrough-layerdiff3d-nf4',
  'Body-part parser (l2d_sam_iter2)': 'seethrough-l2d-sam-iter2',
};

export const SEETHROUGH_MODEL_REGISTRY: SeeThroughRegistryComponent[] = SEETHROUGH_MODEL_PROVENANCE.map((component) => {
  const key = SEETHROUGH_COMPONENT_KEYS[component.component] ?? component.component.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  return {
    key,
    component: component.component,
    repository: component.repository,
    revision: component.revision,
    codeLicense: component.codeLicense,
    weightsLicense: component.weightsLicense,
    inheritedRestrictions: component.inheritedRestrictions,
    licenseFile: component.licenseFile,
    ...('noticeFile' in component && component.noticeFile ? { noticeFile: component.noticeFile } : {}),
    weightFiles: SEETHROUGH_MODEL_WEIGHT_FILES[key] ?? [],
    bundled: false,
    automaticDownload: false,
    installPolicy: 'explicit-pinned-manual-only',
  };
});

export { SEETHROUGH_MODEL_REVISIONS };
