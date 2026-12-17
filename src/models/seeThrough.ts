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
  pythonEntry: 'inference/scripts/inference_psd.py';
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

export const SEETHROUGH_PROGRESS_PHASES = ['preflight', 'load', 'depth', 'layerdiff', 'parse', 'extract', 'validate', 'import'] as const;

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
    pythonEntry: 'inference/scripts/inference_psd.py',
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
  repository: 'https://github.com/shitagaki-lab/see-through',
  revision: 'main inspected 2026-12-17 (pipeline inference/scripts/inference_psd.py)',
  pipeline:
    'Anime Marigold pseudo-depth + LayerDiff 3D transparent layer generation + body-part parsing + PSD extraction; separate head/body continuous stages',
  pythonRequested: 'Python 3.12 + PyTorch/Diffusers in an isolated environment',
  osSupport: ['Linux (CUDA/ROCm as validated upstream)', 'Windows 11 with AMD ROCm only where the official matrix lists the GPU'],
  gpuSupport:
    'NVIDIA CUDA (default ~12–16 GB VRAM at 1280) or group-offload (~10 GB); AMD ROCm matrix currently lists Windows 11 only and does not list RX 6700 XT',
  vramNote: 'RX 6700 XT 12 GB is not a validated ROCm target on Windows 10; no support is claimed here',
  layersMax: 23,
  components: [
    {
      name: 'See-through code',
      repo: 'https://github.com/shitagaki-lab/see-through',
      revision: 'main inspected 2026-12-17',
      license: 'Apache-2.0',
      inheritedRestrictions: 'None for the code itself; model weights have separate terms',
    },
    {
      name: 'See-through anime Marigold depth',
      repo: 'https://huggingface.co/layerdifforg/seethroughv0.0.1_marigold',
      revision: 'layerdifforg/seethroughv0.0.1_marigold',
      license: "Apache-2.0 for authors' own contribution",
      inheritedRestrictions: 'Inherits OpenRAIL++-M use-based restrictions from Marigold v1.1 and Stable Diffusion 2',
    },
    {
      name: 'LayerDiff 3D',
      repo: 'https://huggingface.co/layerdifforg/seethroughv0.0.2_layerdiff3d',
      revision: 'layerdifforg/seethroughv0.0.2_layerdiff3d',
      license: "Apache-2.0 for authors' own contribution",
      inheritedRestrictions:
        'Inherits CreativeML Open RAIL++-M and Open RAIL-M use-based restrictions; commercial use permitted subject to those restrictions',
    },
    {
      name: 'Body-part parser',
      repo: 'https://huggingface.co/24yearsold/l2d_sam_iter2',
      revision: '24yearsold/l2d_sam_iter2',
      license: 'Apache-2.0',
      inheritedRestrictions: 'Verify LICENSE/NOTICE at pinned revision before distribution',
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
