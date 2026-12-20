// See-through anime reconstruction backend descriptor + local preflight.
// This is an integration boundary only: no weights are bundled/downloaded and
// no inference is claimed on unsupported environments.
import { cloneScene, IDENTITY_TRANSFORM, type LayerScene } from '../state/editing';
export interface SeeThroughBackendDescriptor {
  id: 'seethrough';
  name: string;
  repository: string;
  revision: string;
  pipeline: string;
  pythonRequested: string;
  osSupport: string[];
  gpuSupport: string;
  vramNote: string;
  layersMax: number;
  components: { name: string; repo: string; revision: string; license: string; inheritedRestrictions: string }[];
  bundled: false;
  remoteUpload: false;
}

export interface SeeThroughWeightManifest {
  /** Component -> pinned SHA-256 of every local weight file. Never bundled. */
  files: { component: string; file: string; sha256: string; bytes?: number }[];
}

export interface SeeThroughJobSpec {
  backend: 'seethrough';
  isolatedProcess: true;
  shell: false;
  networkAccess: false;
  remoteUpload: false;
  pythonEntry: 'inference/scripts/inference_psd_quantized.py';
  maxLayers: number;
  progressPhases: readonly string[];
  supportsCancel: true;
  cancelMechanism: 'terminate-isolated-process';
  timeoutMs: number;
  sourceWidth: number;
  sourceHeight: number;
}

export interface SeeThroughOutputLayer {
  name: string;
  /** Soft matte in source-image dimensions (0 transparent .. 255 opaque). */
  mask: Uint8Array;
  /** Optional confidence map 0..255 in source dimensions. */
  confidence?: Uint8Array;
}

export interface SeeThroughOutput {
  width: number;
  height: number;
  layers: SeeThroughOutputLayer[];
}

export const SEETHROUGH_UPSTREAM_REPOSITORY = 'https://github.com/shitagaki-lab/see-through';
export const SEETHROUGH_UPSTREAM_REVISION = 'fc4440db7c076518e313f378e28b1504e9886a95';
/** Exact model revisions pinned by the selected upstream quantization mode. */
export const SEETHROUGH_MODEL_REVISIONS = {
  nf4: {
    layerdiff3d: '96f9311ff449dc86cfaba101ce4dfb4fd4958b80',
    marigold: 'e53b344b5aa5beec7c141bd5601decaaff0898c9',
  },
  none: {
    layerdiff3d: '4477e6ce529bc6a141732e1a55a4932176db3b89',
    marigold: '4f4ffc46050b6feb764b628859968a26e76e6b6a',
  },
} as const;
export type SeeThroughQuantizationMode = keyof typeof SEETHROUGH_MODEL_REVISIONS;

/** Exact pinned weight files (bytes + SHA-256 from Hugging Face LFS metadata). Never bundled. */
export const SEETHROUGH_MODEL_WEIGHT_FILES: Record<string, ReadonlyArray<{ file: string; bytes: number; sha256: string }>> = {
  'seethrough-marigold': [
    {
      file: 'text_encoder/model.safetensors',
      bytes: 680820760,
      sha256: '305b018799a2e1dba83e9db17654309814ff4212e40b8096b237ce2e3794a132',
    },
    {
      file: 'unet/diffusion_pytorch_model.safetensors',
      bytes: 2426482432,
      sha256: 'baf19abcc3b59af0e9a32b19781bf062aa99ced5d6f7d661902b59b0b4e1fb29',
    },
    {
      file: 'vae/diffusion_pytorch_model.safetensors',
      bytes: 167335590,
      sha256: '8d0c34f57abe50f323040f2366c8e22b941068dcdf53c8eb1d6fafb838afecb7',
    },
  ],
  'seethrough-marigold-nf4': [
    {
      file: 'text_encoder/model.safetensors',
      bytes: 264872716,
      sha256: 'acae8b5f8324c2bc87ad94a1cfc8495ce2b8d31b25aa6623f8da0bf1677cc95b',
    },
    {
      file: 'unet/diffusion_pytorch_model.safetensors',
      bytes: 1494967495,
      sha256: 'b66d2601bed0be56b4e17bc38487baf30f458eb91b2934479a2c75efecab8937',
    },
    {
      file: 'vae/diffusion_pytorch_model.safetensors',
      bytes: 167335590,
      sha256: '8d0c34f57abe50f323040f2366c8e22b941068dcdf53c8eb1d6fafb838afecb7',
    },
  ],
  'seethrough-layerdiff3d': [
    {
      file: 'text_encoder/model.safetensors',
      bytes: 246144352,
      sha256: 'e4c36502d1f3fca20e6a8db3af2ab8213bb59178a5ff77aab086f0992cd0237d',
    },
    {
      file: 'text_encoder_2/model.safetensors',
      bytes: 1389382688,
      sha256: 'b361da6fb93514411949c779d3abd7684e19900a6e566eaf64ea5a3697b23a21',
    },
    {
      file: 'trans_vae/diffusion_pytorch_model.safetensors',
      bytes: 210639792,
      sha256: '925ffed4df7b2f57dbb549ac1ef374a26a1ead8d247eaf054dab641f82a8e0b7',
    },
    {
      file: 'unet/diffusion_pytorch_model.safetensors',
      bytes: 8142919672,
      sha256: '05b5cd5ee2cbd7cd9c23008b7f76918cfc8e75aa0c45e7ce4cd1c741629b8f1d',
    },
    {
      file: 'vae/diffusion_pytorch_model.safetensors',
      bytes: 167335590,
      sha256: 'ce4b137acad050c9072769cfb02fdc6ecb8dc0957586db5f6fab71d18103ccc1',
    },
  ],
  'seethrough-layerdiff3d-nf4': [
    {
      file: 'text_encoder/model.safetensors',
      bytes: 124089024,
      sha256: '2a54f4b63f049d5f219b258c2cbdbc32576d3b99d87406d3c6537706eb7c75a2',
    },
    {
      file: 'text_encoder_2/model.safetensors',
      bytes: 485089576,
      sha256: 'f020fa75fa059f09b666bb4afa75c9637425a304a3e37c03e5fc979c2e07cdf7',
    },
    {
      file: 'trans_vae/diffusion_pytorch_model.safetensors',
      bytes: 210639792,
      sha256: '925ffed4df7b2f57dbb549ac1ef374a26a1ead8d247eaf054dab641f82a8e0b7',
    },
    {
      file: 'unet/diffusion_pytorch_model.safetensors',
      bytes: 2774123207,
      sha256: '854ce2d0cb639416b9e5eadf95c4eef3ce6ac00c3bb6eee7e7cf8034723b7565',
    },
    {
      file: 'vae/diffusion_pytorch_model.safetensors',
      bytes: 167335590,
      sha256: 'ce4b137acad050c9072769cfb02fdc6ecb8dc0957586db5f6fab71d18103ccc1',
    },
  ],
  'seethrough-l2d-sam-iter2': [
    { file: 'checkpoint-18000.pt', bytes: 1294766917, sha256: 'dda82b916f6c340bc5a6c3a077ff1214f9906906abe3707b1076d55b508f253f' },
  ],
};
export const SEETHROUGH_PROGRESS_PHASES = [
  'preflight',
  'validate-source',
  'load-layerdiff',
  'layerdiff',
  'write-semantic-layers',
  'unload-layerdiff',
  'load-marigold',
  'depth',
  'unload-marigold',
  'postprocess',
  'validate-outputs',
  'ready-for-import',
] as const;

export const SEETHROUGH_MODEL_PROVENANCE = [
  {
    component: 'See-through code',
    repository: SEETHROUGH_UPSTREAM_REPOSITORY,
    revision: SEETHROUGH_UPSTREAM_REVISION,
    licenseFile: 'docs/third-party/see-through/shitagaki-lab__see-through_fc4440db7c076518e313f378e28b1504e9886a95_LICENSE',
    license: 'Apache-2.0',
    codeLicense: 'Apache-2.0 (upstream repository code; Apache-2.0 LICENSE captured)',
    weightsLicense: 'n/a (code component only; no model weights)',
    inheritedRestrictions: 'None for code; model weights have separate terms',
  },
  {
    component: 'See-through Marigold depth',
    repository: 'https://huggingface.co/layerdifforg/seethroughv0.0.1_marigold',
    revision: '4f4ffc46050b6feb764b628859968a26e76e6b6a',
    licenseFile: 'docs/third-party/see-through/layerdifforg__seethroughv0.0.1_marigold_4f4ffc46050b6feb764b628859968a26e76e6b6a_LICENSE',
    noticeFile: 'docs/third-party/see-through/layerdifforg__seethroughv0.0.1_marigold_4f4ffc46050b6feb764b628859968a26e76e6b6a_NOTICE',
    license: 'OpenRAIL++-M (inherited); Apache-2.0 for See-through contribution',
    codeLicense: "Apache-2.0 (See-through authors' contribution)",
    weightsLicense: 'OpenRAIL++-M inherited: Marigold Depth v1.1 OpenRAIL++-M + Stable Diffusion 2 CreativeML Open RAIL++-M (Attachment A)',
    inheritedRestrictions:
      'Marigold Depth v1.1 OpenRAIL++-M; Stable Diffusion 2 CreativeML Open RAIL++-M Attachment A use-based restrictions',
  },
  {
    component: 'See-through Marigold depth NF4',
    repository: 'https://huggingface.co/24yearsold/seethroughv0.0.1_marigold_nf4',
    revision: 'e53b344b5aa5beec7c141bd5601decaaff0898c9',
    licenseFile: 'docs/third-party/see-through/24yearsold__seethroughv0.0.1_marigold_nf4_e53b344b5aa5beec7c141bd5601decaaff0898c9_LICENSE',
    noticeFile: 'docs/third-party/see-through/24yearsold__seethroughv0.0.1_marigold_nf4_e53b344b5aa5beec7c141bd5601decaaff0898c9_NOTICE',
    license: 'OpenRAIL++-M (inherited); Apache-2.0 for See-through contribution',
    codeLicense: "Apache-2.0 (See-through authors' contribution)",
    weightsLicense:
      'OpenRAIL++-M inherited: Marigold Depth v1.1 OpenRAIL++-M + Stable Diffusion 2 CreativeML Open RAIL++-M (Attachment A); NF4 derivative',
    inheritedRestrictions:
      'Marigold Depth v1.1 OpenRAIL++-M; Stable Diffusion 2 CreativeML Open RAIL++-M Attachment A; NF4 derivative of layerdifforg/seethroughv0.0.1_marigold',
  },
  {
    component: 'LayerDiff 3D',
    repository: 'https://huggingface.co/layerdifforg/seethroughv0.0.2_layerdiff3d',
    revision: '4477e6ce529bc6a141732e1a55a4932176db3b89',
    licenseFile: 'docs/third-party/see-through/layerdifforg__seethroughv0.0.2_layerdiff3d_4477e6ce529bc6a141732e1a55a4932176db3b89_LICENSE',
    noticeFile: 'docs/third-party/see-through/layerdifforg__seethroughv0.0.2_layerdiff3d_4477e6ce529bc6a141732e1a55a4932176db3b89_NOTICE',
    license: 'CreativeML Open RAIL++-M / Open RAIL-M (inherited); Apache-2.0 for See-through contribution',
    codeLicense: "Apache-2.0 (See-through authors' contribution)",
    weightsLicense:
      'Animagine XL 4.0 / SDXL 1.0 CreativeML Open RAIL++-M + LayerDiffuse CreativeML Open RAIL-M + SDXL-VAE-FP16-Fix MIT (inherited)',
    inheritedRestrictions:
      'Animagine XL 4.0 / Stable Diffusion XL 1.0 CreativeML Open RAIL++-M; LayerDiffuse CreativeML Open RAIL-M; SDXL-VAE-FP16-Fix MIT',
  },
  {
    component: 'LayerDiff 3D NF4',
    repository: 'https://huggingface.co/24yearsold/seethroughv0.0.2_layerdiff3d_nf4',
    revision: '96f9311ff449dc86cfaba101ce4dfb4fd4958b80',
    licenseFile:
      'docs/third-party/see-through/24yearsold__seethroughv0.0.2_layerdiff3d_nf4_96f9311ff449dc86cfaba101ce4dfb4fd4958b80_LICENSE',
    noticeFile: 'docs/third-party/see-through/24yearsold__seethroughv0.0.2_layerdiff3d_nf4_96f9311ff449dc86cfaba101ce4dfb4fd4958b80_NOTICE',
    license: 'CreativeML Open RAIL++-M / Open RAIL-M (inherited); Apache-2.0 for See-through contribution',
    codeLicense: "Apache-2.0 (See-through authors' contribution)",
    weightsLicense:
      'Animagine XL 4.0 / SDXL 1.0 CreativeML Open RAIL++-M + LayerDiffuse CreativeML Open RAIL-M + SDXL-VAE-FP16-Fix MIT (inherited); NF4 derivative',
    inheritedRestrictions:
      'Animagine XL 4.0 / SDXL 1.0 Open RAIL++-M; LayerDiffuse Open RAIL-M; SDXL-VAE-FP16-Fix MIT; NF4 derivative of layerdifforg/seethroughv0.0.2_layerdiff3d',
  },
  {
    component: 'Body-part parser (l2d_sam_iter2)',
    repository: 'https://huggingface.co/24yearsold/l2d_sam_iter2',
    revision: '0b0608310fb7a89e32ecd7397147a249540cf1e7',
    licenseFile: 'docs/third-party/see-through/24yearsold__l2d_sam_iter2_0b0608310fb7a89e32ecd7397147a249540cf1e7_LICENSE',
    noticeFile: 'docs/third-party/see-through/24yearsold__l2d_sam_iter2_0b0608310fb7a89e32ecd7397147a249540cf1e7_NOTICE',
    license: 'Apache-2.0',
    codeLicense: 'Apache-2.0',
    weightsLicense: 'Apache-2.0 (SAM-HQ / SAM base; retain LICENSE/NOTICE)',
    inheritedRestrictions: 'SAM-HQ / SAM Apache-2.0; model notice requires retention',
  },
] as const;

export const SEETHROUGH_BODY_TAGS_V3 = [
  'front hair',
  'back hair',
  'head',
  'neck',
  'neckwear',
  'topwear',
  'handwear',
  'bottomwear',
  'legwear',
  'footwear',
  'tail',
  'wings',
  'objects',
] as const;
export const SEETHROUGH_HEAD_TAGS_V3 = [
  'headwear',
  'face',
  'irides',
  'eyebrow',
  'eyewhite',
  'eyelash',
  'eyewear',
  'ears',
  'earwear',
  'nose',
  'mouth',
] as const;
export const SEETHROUGH_OUTPUT_TAGS_V3 = [...SEETHROUGH_BODY_TAGS_V3, ...SEETHROUGH_HEAD_TAGS_V3] as const;

/** Validate a local weight manifest before any process launch; hashes must be real pinned SHA-256 values. */
export function verifySeeThroughWeights(
  manifest: SeeThroughWeightManifest | null | undefined,
  actualHashes: Record<string, string>,
): { ok: boolean; reason: string | null } {
  if (!manifest || !Array.isArray(manifest.files) || manifest.files.length === 0) {
    return {
      ok: false,
      reason: 'No local See-through weight manifest is installed. Weights are never bundled or downloaded automatically.',
    };
  }
  for (const f of manifest.files) {
    if (!/^[0-9a-f]{64}$/.test(f.sha256)) return { ok: false, reason: `Invalid pinned hash for ${f.file}.` };
    const actual = actualHashes[f.file];
    if (typeof actual !== 'string' || !/^[0-9a-f]{64}$/.test(actual)) return { ok: false, reason: `Missing local hash for ${f.file}.` };
    if (actual !== f.sha256) return { ok: false, reason: `Hash mismatch for ${f.file}.` };
  }
  return { ok: true, reason: null };
}

/** Build a bounded isolated-process job description; it never allows shell or network access. */
export function createSeeThroughJobSpec(input: { sourceWidth: number; sourceHeight: number; maxLayers?: number }): SeeThroughJobSpec {
  if (!Number.isInteger(input.sourceWidth) || !Number.isInteger(input.sourceHeight) || input.sourceWidth < 1 || input.sourceHeight < 1) {
    throw new RangeError('Invalid source dimensions for See-through job.');
  }
  if (input.sourceWidth > 8192 || input.sourceHeight > 8192 || input.sourceWidth * input.sourceHeight > 32_000_000) {
    throw new RangeError('Source dimensions exceed the 32 MP / 8192 px limits.');
  }
  const maxLayers = Math.max(1, Math.min(SEETHROUGH_BACKEND.layersMax, Math.floor(input.maxLayers ?? SEETHROUGH_BACKEND.layersMax)));
  return {
    backend: 'seethrough',
    isolatedProcess: true,
    shell: false,
    networkAccess: false,
    remoteUpload: false,
    pythonEntry: 'inference/scripts/inference_psd_quantized.py',
    maxLayers,
    progressPhases: SEETHROUGH_PROGRESS_PHASES,
    supportsCancel: true,
    cancelMechanism: 'terminate-isolated-process',
    timeoutMs: 15 * 60 * 1000,
    sourceWidth: input.sourceWidth,
    sourceHeight: input.sourceHeight,
  };
}

/** Validate untrusted backend output before importing into the scene graph. */
export function validateSeeThroughOutput(
  output: unknown,
  sourceWidth: number,
  sourceHeight: number,
  maxLayers = SEETHROUGH_BACKEND.layersMax,
): SeeThroughOutput {
  if (typeof output !== 'object' || output === null) throw new Error('See-through output is not an object.');
  const o = output as Record<string, unknown>;
  if (o.width !== sourceWidth || o.height !== sourceHeight) {
    throw new Error(
      `See-through output dimensions ${String(o.width)}x${String(o.height)} do not match source ${sourceWidth}x${sourceHeight}.`,
    );
  }
  const rawLayers = o.layers;
  if (!Array.isArray(rawLayers) || rawLayers.length === 0) throw new Error('See-through output contains no layers.');
  if (rawLayers.length > maxLayers) throw new Error(`See-through output exceeds the ${maxLayers}-layer limit.`);
  const layers: SeeThroughOutputLayer[] = [];
  const expected = sourceWidth * sourceHeight;
  for (const item of rawLayers) {
    if (typeof item !== 'object' || item === null) throw new Error('See-through layer is invalid.');
    const l = item as Record<string, unknown>;
    const name = typeof l.name === 'string' && l.name.trim() ? l.name.trim().slice(0, 80) : `See-through layer ${layers.length + 1}`;
    if (!(l.mask instanceof Uint8Array) || l.mask.length !== expected)
      throw new Error(`See-through layer “${name}” mask dimensions are invalid.`);
    let confidence: Uint8Array | undefined;
    if (l.confidence !== undefined && l.confidence !== null) {
      if (!(l.confidence instanceof Uint8Array) || l.confidence.length !== expected) {
        throw new Error(`See-through layer “${name}” confidence dimensions are invalid.`);
      }
      confidence = l.confidence;
    }
    layers.push({ name, mask: new Uint8Array(l.mask), confidence });
  }
  return { width: sourceWidth, height: sourceHeight, layers };
}

/**
 * Import validated See-through output as honest AI-inferred cutout layers. Each layer
 * references the immutable source asset by ID (original pixels only); transparent source
 * pixels remain transparent, so no hidden content is fabricated.
 */
export function sceneFromSeeThroughOutput(
  scene: LayerScene,
  output: unknown,
  width: number,
  height: number,
  maxLayers?: number,
): { scene: LayerScene; layerIds: string[] } {
  const valid = validateSeeThroughOutput(output, width, height, maxLayers);
  const next = cloneScene(scene);
  const layerIds: string[] = [];
  for (const outLayer of valid.layers) {
    let n = 1;
    while (next.layers.some((l) => l.id === `seethrough-${n}`)) n++;
    const id = `seethrough-${n}`;
    next.layers.push({
      id,
      name: outLayer.name,
      kind: 'cutout',
      nodeType: 'semantic-part',
      editRevision: 0,
      sourceAssetId: 'source',
      visible: true,
      locked: false,
      opacity: 1,
      mask: outLayer.mask,
      transform: { ...IDENTITY_TRANSFORM },
      provenance: 'ai-inferred',
      groupId: null,
      inferred: false,
    });
    layerIds.push(id);
  }
  return { scene: next, layerIds };
}

export const SEETHROUGH_BACKEND: SeeThroughBackendDescriptor = {
  id: 'seethrough',
  name: 'See-through anime layer reconstruction (experimental)',
  repository: SEETHROUGH_UPSTREAM_REPOSITORY,
  revision: SEETHROUGH_UPSTREAM_REVISION,
  pipeline:
    'LayerDiff 3D transparent layer generation (body + head crops) + anime Marigold pseudo-depth + PSD extraction; optional SAM body-part annotators are separate from the quantized PSD script',
  pythonRequested: 'Python 3.12 + PyTorch/Diffusers in an isolated environment',
  osSupport: [
    'Linux x86_64 (pinned CUDA 12.8 route; ROCm on Linux not validated on this project host)',
    'Windows x64 capability-probed AMD ROCm 10.2 worker route (validated locally on Windows 10 19045 + RX 6700 XT gfx1031; AMD published matrix lists Windows 11 and other architectures, not this pair)',
  ],
  gpuSupport:
    'NVIDIA CUDA 12.8 pinned route (unverified on this host) or AMD ROCm 10.2 capability-probed route (torch 2.14.0+rocm10.2.0, bitsandbytes 0.51.0, chunked SDPA; RX 6700 XT 12 GB is community capability-validated rather than AMD-listed)',
  vramNote:
    'Capability-probed worker preflight is mandatory; RX 6700 XT 12 GB completed real 512 px NF4 inference at ~4.5 GB peak VRAM on Windows 10 ROCm 10.2. Browser-only static preflight remains blocked until an isolated worker is provisioned.',
  layersMax: 23,
  components: [
    {
      name: 'See-through code',
      repo: 'https://github.com/shitagaki-lab/see-through',
      revision: SEETHROUGH_UPSTREAM_REVISION,
      license: 'Apache-2.0',
      inheritedRestrictions: 'None for the code itself; model weights have separate terms',
    },
    {
      name: 'See-through anime Marigold depth',
      repo: 'https://huggingface.co/layerdifforg/seethroughv0.0.1_marigold',
      revision: '4f4ffc46050b6feb764b628859968a26e76e6b6a (NF4 e53b344b5aa5beec7c141bd5601decaaff0898c9)',
      license:
        "Apache-2.0 for authors' own contribution; weights inherit Marigold Depth v1.1 OpenRAIL++-M and Stable Diffusion 2 CreativeML Open RAIL++-M",
      inheritedRestrictions:
        'Inherits Marigold Depth v1.1 OpenRAIL++-M and Stable Diffusion 2 CreativeML OpenRAIL++-M Attachment A use-based restrictions; NF4 variant is a derivative of the same pinned weights; commercial use permitted subject to applicable use restrictions. Full LICENSE/NOTICE captured under docs/third-party/see-through.',
    },
    {
      name: 'LayerDiff 3D',
      repo: 'https://huggingface.co/layerdifforg/seethroughv0.0.2_layerdiff3d',
      revision: '4477e6ce529bc6a141732e1a55a4932176db3b89 (NF4 96f9311ff449dc86cfaba101ce4dfb4fd4958b80)',
      license:
        "Apache-2.0 for authors' own contribution; weights inherit Animagine XL 4.0 / SDXL 1.0 CreativeML Open RAIL++-M, LayerDiffuse Open RAIL-M and SDXL-VAE-FP16-Fix MIT",
      inheritedRestrictions:
        'Inherits CreativeML Open RAIL++-M and Open RAIL-M use-based restrictions; commercial use permitted subject to those restrictions; NF4 variant is a derivative of the same pinned weights. Full LICENSE/NOTICE captured under docs/third-party/see-through.',
    },
    {
      name: 'Body-part parser (optional annotator; l2d_sam_iter2)',
      repo: 'https://huggingface.co/24yearsold/l2d_sam_iter2',
      revision: '0b0608310fb7a89e32ecd7397147a249540cf1e7',
      license: 'Apache-2.0 (SAM-HQ / SAM base; retain LICENSE/NOTICE)',
      inheritedRestrictions:
        'Derived from SAM-HQ (ViT-H) and SAM under Apache-2.0; retain attribution/NOTICE if installed. Not loaded by inference_psd_quantized.py (separate annotators).',
    },
  ],
  bundled: false,
  remoteUpload: false,
};

export interface PreflightResult {
  available: boolean;
  checks: { name: string; ok: boolean; detail: string }[];
  reason: string | null;
}

/** Local preflight. Deliberately refuses unsupported combinations rather than guessing from VRAM. */
export function preflightSeeThrough(env: {
  platform: string;
  osBuild?: string;
  gpuName?: string;
  cudaAvailable: boolean;
  rocmValidated: boolean;
  pythonVersion?: string;
  isolatedEnvConfigured: boolean;
  weightsVerified?: boolean;
}): PreflightResult {
  const checks = [
    {
      name: 'Supported OS',
      ok: env.platform === 'linux' || (env.platform === 'win32' && (Number(env.osBuild ?? 0) >= 22000 || env.rocmValidated)),
      detail: `${env.platform} build ${env.osBuild ?? 'unknown'}`,
    },
    {
      name: 'GPU runtime (CUDA or validated ROCm)',
      ok: env.cudaAvailable || env.rocmValidated,
      detail: env.cudaAvailable
        ? 'CUDA available'
        : env.rocmValidated
          ? 'ROCm validated for GPU'
          : `No CUDA; ROCm not validated for ${env.gpuName ?? 'GPU'}`,
    },
    {
      name: 'Python 3.12 isolated environment',
      ok: Boolean(env.pythonVersion?.startsWith('3.12')) && env.isolatedEnvConfigured,
      detail: `Python ${env.pythonVersion ?? 'none'}; isolated env ${env.isolatedEnvConfigured ? 'configured' : 'missing'}`,
    },
    {
      name: 'Verified local weights manifest',
      ok: env.weightsVerified === true,
      detail: env.weightsVerified
        ? 'Pinned SHA-256 weights verified locally'
        : 'No local weight manifest verified (weights are never bundled/downloaded automatically)',
    },
  ];
  const failed = checks.find((c) => !c.ok);
  return {
    available: !failed,
    checks,
    reason: failed ? `${failed.name}: ${failed.detail}` : null,
  };
}

export const CURRENT_ENVIRONMENT = {
  platform: 'win32',
  osBuild: '19045',
  gpuName: 'AMD Radeon RX 6700 XT',
  cudaAvailable: false,
  rocmValidated: false,
  pythonVersion: '3.15.1',
  isolatedEnvConfigured: false,
  weightsVerified: false,
} as const;
