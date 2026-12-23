// Capability-aware hardware registry. Classification is based on measured
// operation probes, installed model availability and runtime evidence — never
// on a GPU vendor name alone. The editor always remains available; AI paths
// are reported separately from desktop editing compatibility.

export type HardwareProfileId =
  | 'nvidia-supported-gpu'
  | 'amd-supported-gpu'
  | 'intel-gpu'
  | 'cpu-only'
  | 'low-memory'
  | 'unsupported-accelerator'
  | 'remote-compute-available'
  | 'no-inference-runtime';

export type HardwareProfileState =
  'vendor-certified' | 'capability-validated' | 'capability-validated-community' | 'experimental' | 'fallback' | 'unavailable';

export interface HardwareProfileEntry {
  id: HardwareProfileId;
  label: string;
  active: boolean;
  state: HardwareProfileState;
  detail: string;
}

export interface HardwareCapabilityInput {
  os: { name: string; version?: string; architecture: string };
  cpu: { logicalProcessors: number; architecture: string; features?: string[] };
  totalRamBytes: number;
  freeDiskBytes: number;
  gpus: Array<{
    name: string;
    vendor?: string;
    driverVersion?: string;
    adapterRamBytes?: number;
  }>;
  webglAvailable: boolean;
  webgpu: {
    adapterAvailable: boolean;
    validated: boolean;
    adapterName?: string;
    reason?: string;
  };
  onnx: {
    wasmAvailable: boolean;
    webgpuAvailable: boolean;
    modelInstalled: boolean;
  };
  nativeWorker?: {
    available: boolean;
    backend?: 'cuda' | 'rocm' | 'xpu' | 'cpu';
    evidence?: 'real-probe' | 'config-only';
    deviceName?: string;
    vendorListed?: boolean;
    vendorCertified?: boolean;
    quantization?: string;
    note?: string;
  };
}

export type AiBackend = 'cuda-worker' | 'rocm-worker' | 'xpu-worker' | 'onnx-webgpu' | 'onnx-wasm' | 'none';

export interface HardwareCapabilityReport {
  profiles: HardwareProfileEntry[];
  editor: { available: true; label: string; warnings: string[] };
  ai: {
    available: boolean;
    backend: AiBackend;
    label: string;
    warnings: string[];
  };
  warnings: string[];
  facts: {
    gpuNames: string[];
    hasGpu: boolean;
    lowMemory: boolean;
    webglAvailable: boolean;
    webgpuAdapterAvailable: boolean;
    webgpuValidated: boolean;
    modelInstalled: boolean;
    remoteComputeAvailable: boolean;
  };
}

export interface BrowserGraphicsProbe {
  webglAvailable: boolean;
  webgpuAdapterAvailable: boolean;
  webgpuAdapterName?: string;
  webgpuReason?: string;
  onnxWasmAvailable: boolean;
  onnxWebgpuAvailable: boolean;
}

export interface HardwareHostSignals {
  osDescription: string;
  osVersion?: string;
  osArchitecture: string;
  cpuName?: string;
  logicalProcessors: number;
  cpuFeatures?: string[];
  totalRamBytes: number;
  freeDiskBytes: number;
  gpus: Array<{ name: string; vendor?: string; driverVersion?: string; adapterRamBytes?: number }>;
}

export interface HardwareWorkerSignal {
  available: boolean;
  backend?: 'cuda' | 'rocm' | 'xpu' | 'cpu';
  evidence?: 'real-probe' | 'config-only';
  deviceName?: string;
  vendorListed?: boolean;
  /** Only true with an explicit matching vendor certification matrix in addition to a real probe. */
  vendorCertified?: boolean;
  quantization?: string;
}

export async function probeBrowserGraphics(): Promise<BrowserGraphicsProbe> {
  let webglAvailable = false;
  try {
    const canvas = document.createElement('canvas');
    webglAvailable = Boolean(canvas.getContext('webgl2') || canvas.getContext('webgl'));
  } catch {
    webglAvailable = false;
  }
  const nav = navigator as Navigator & {
    gpu?: {
      requestAdapter?: () => Promise<{ info?: { vendor?: string; architecture?: string; device?: string; description?: string } } | null>;
    };
  };
  let webgpuAdapterAvailable = false;
  let webgpuAdapterName: string | undefined;
  let webgpuReason = 'WebGPU API is unavailable in this browser.';
  if (typeof nav.gpu?.requestAdapter === 'function') {
    try {
      const adapter = await nav.gpu.requestAdapter();
      if (adapter) {
        webgpuAdapterAvailable = true;
        const info = (adapter as { info?: { vendor?: string; architecture?: string; device?: string; description?: string } }).info;
        webgpuAdapterName =
          [info?.description, info?.vendor, info?.device, info?.architecture].filter(Boolean).join(' ') || 'WebGPU adapter';
        webgpuReason = 'Adapter probe only; a real model inference probe has not validated operations.';
      } else {
        webgpuReason = 'No WebGPU adapter was returned.';
      }
    } catch {
      webgpuReason = 'WebGPU adapter request failed.';
    }
  }
  return {
    webglAvailable,
    webgpuAdapterAvailable,
    ...(webgpuAdapterName ? { webgpuAdapterName } : {}),
    webgpuReason,
    onnxWasmAvailable: true,
    onnxWebgpuAvailable: Boolean(nav.gpu?.requestAdapter),
  };
}

export function hardwareInputFromSignals(
  host: HardwareHostSignals | null,
  options: {
    probe: BrowserGraphicsProbe;
    modelInstalled: boolean;
    worker?: HardwareWorkerSignal;
    webgpuValidated?: boolean;
    browserHints?: { platform?: string; hardwareConcurrency?: number; deviceMemoryGiB?: number };
  },
): HardwareCapabilityInput {
  if (host) {
    return {
      os: { name: host.osDescription, version: host.osVersion, architecture: host.osArchitecture },
      cpu: { logicalProcessors: host.logicalProcessors, architecture: host.osArchitecture, features: host.cpuFeatures },
      totalRamBytes: host.totalRamBytes,
      freeDiskBytes: host.freeDiskBytes,
      gpus: host.gpus,
      webglAvailable: options.probe.webglAvailable,
      webgpu: {
        adapterAvailable: options.probe.webgpuAdapterAvailable,
        validated: Boolean(options.webgpuValidated && options.probe.webgpuAdapterAvailable),
        adapterName: options.probe.webgpuAdapterName,
        reason: options.probe.webgpuReason,
      },
      onnx: {
        wasmAvailable: options.probe.onnxWasmAvailable,
        webgpuAvailable: options.probe.onnxWebgpuAvailable,
        modelInstalled: options.modelInstalled,
      },
      nativeWorker: options.worker,
    };
  }
  const hints = options.browserHints ?? {};
  return {
    os: { name: hints.platform || 'Browser environment', version: 'browser', architecture: 'unknown' },
    cpu: { logicalProcessors: hints.hardwareConcurrency || 1, architecture: 'unknown' },
    totalRamBytes: Math.max(1, hints.deviceMemoryGiB || 8) * GiB,
    freeDiskBytes: 0,
    gpus: options.probe.webgpuAdapterName ? [{ name: options.probe.webgpuAdapterName }] : [],
    webglAvailable: options.probe.webglAvailable,
    webgpu: {
      adapterAvailable: options.probe.webgpuAdapterAvailable,
      validated: Boolean(options.webgpuValidated && options.probe.webgpuAdapterAvailable),
      adapterName: options.probe.webgpuAdapterName,
      reason: options.probe.webgpuReason,
    },
    onnx: {
      wasmAvailable: options.probe.onnxWasmAvailable,
      webgpuAvailable: options.probe.onnxWebgpuAvailable,
      modelInstalled: options.modelInstalled,
    },
    nativeWorker: options.worker,
  };
}

const GiB = 1024 ** 3;
export const HARDWARE_LOW_MEMORY_THRESHOLD_BYTES = 8 * GiB;
export const HARDWARE_LOW_MEMORY_AI_MIN_RAM_BYTES = 6 * GiB;

const PROFILE_DEFINITIONS: Record<HardwareProfileId, { label: string; detail: string }> = {
  'nvidia-supported-gpu': {
    label: 'NVIDIA GPU (validated)',
    detail: 'NVIDIA CUDA/WebGPU operation probe passed.',
  },
  'amd-supported-gpu': {
    label: 'AMD GPU (validated)',
    detail: 'AMD ROCm/WebGPU operation probe passed; vendor-listed status is reported separately.',
  },
  'intel-gpu': {
    label: 'Intel GPU (experimental)',
    detail: 'Intel XPU/ONNX/WebGPU operation probe passed; experimental provider, not vendor-certified for FabPoser.',
  },
  'cpu-only': {
    label: 'CPU-only system',
    detail: 'Full editing, save, reopen and export; ONNX WASM depth when the model is installed.',
  },
  'low-memory': {
    label: 'Low-memory system',
    detail: 'Editor remains usable; use smaller inputs and avoid large local diffusion pipelines.',
  },
  'unsupported-accelerator': {
    label: 'Unsupported/unvalidated accelerator',
    detail: 'GPU detected but no validated execution backend; no GPU acceleration is claimed.',
  },
  'remote-compute-available': {
    label: 'Remote compute available',
    detail: 'Explicitly paired private worker passed its real capability preflight.',
  },
  'no-inference-runtime': {
    label: 'No inference runtime ready',
    detail: 'Manual editing, custom depth, camera and export remain available.',
  },
};

function makeProfiles(activeIds: Set<HardwareProfileId>, states: Partial<Record<HardwareProfileId, HardwareProfileState>>) {
  return (Object.keys(PROFILE_DEFINITIONS) as HardwareProfileId[]).map((id) => ({
    id,
    label: PROFILE_DEFINITIONS[id].label,
    active: activeIds.has(id),
    state: states[id] ?? (activeIds.has(id) ? 'capability-validated' : 'unavailable'),
    detail: PROFILE_DEFINITIONS[id].detail,
  }));
}

function gpuVendor(input: HardwareCapabilityInput): 'nvidia' | 'amd' | 'intel' | null {
  const text = [input.webgpu.adapterName, ...input.gpus.map((g) => `${g.vendor ?? ''} ${g.name}`)].filter(Boolean).join(' ').toLowerCase();
  if (/nvidia|geforce|quadro|rtx|gtx/.test(text)) return 'nvidia';
  if (/amd|radeon|gfx\d|advanced micro devices/.test(text)) return 'amd';
  if (/intel|arc\b|iris|uhd graphics/.test(text)) return 'intel';
  return null;
}

export function classifyHardwareCapabilities(input: HardwareCapabilityInput): HardwareCapabilityReport {
  const activeIds = new Set<HardwareProfileId>();
  const states: Partial<Record<HardwareProfileId, HardwareProfileState>> = {};
  const warnings: string[] = [];
  const aiWarnings: string[] = [];
  const editorWarnings: string[] = [];
  const osText = `${input.os.name} ${input.os.version ?? ''}`;
  if (/Windows 10/i.test(osText)) {
    warnings.push(
      'Windows 10 detected. Windows 10 22H2 Home/Pro standard support ended 2025-10-14 and consumer ESU ended 2026-10-13; treat 22H2 Home/Pro as a compatibility target only. Paid/commercial ESU or LTSC status is not assumed; verify security-update status separately.',
    );
  }
  const hasGpu = input.gpus.length > 0 || input.webgpu.adapterAvailable;
  const lowMemory = input.totalRamBytes < HARDWARE_LOW_MEMORY_THRESHOLD_BYTES;
  const worker = input.nativeWorker;
  const workerValidated = Boolean(worker?.available && worker.evidence === 'real-probe' && worker.backend && worker.backend !== 'cpu');

  let aiAvailable = false;
  let aiBackend: AiBackend = 'none';

  if (lowMemory) {
    activeIds.add('low-memory');
    states['low-memory'] = 'fallback';
    warnings.push(
      `Low memory detected (${(input.totalRamBytes / GiB).toFixed(1)} GiB RAM); use smaller inputs, quantized WASM depth or a paired worker.`,
    );
  }
  if (!input.webglAvailable) {
    editorWarnings.push(
      'WebGL acceleration was not available; editing, project handling, save/reopen and export still work, but interactive camera preview may be limited.',
    );
  }

  if (workerValidated && worker?.backend) {
    activeIds.add('remote-compute-available');
    states['remote-compute-available'] = worker.vendorCertified
      ? 'vendor-certified'
      : worker.vendorListed
        ? 'capability-validated'
        : 'capability-validated-community';
    if (worker.backend === 'cuda') {
      activeIds.add('nvidia-supported-gpu');
      states['nvidia-supported-gpu'] = worker.vendorCertified ? 'vendor-certified' : 'capability-validated';
      aiBackend = 'cuda-worker';
    } else if (worker.backend === 'rocm') {
      activeIds.add('amd-supported-gpu');
      states['amd-supported-gpu'] = worker.vendorCertified
        ? 'vendor-certified'
        : worker.vendorListed
          ? 'capability-validated'
          : 'capability-validated-community';
      aiBackend = 'rocm-worker';
    } else if (worker.backend === 'xpu') {
      activeIds.add('intel-gpu');
      states['intel-gpu'] = worker.vendorCertified ? 'vendor-certified' : 'experimental';
      aiBackend = 'xpu-worker';
    }
    aiAvailable = true;
  } else if (input.webgpu.validated && input.onnx.webgpuAvailable && input.onnx.modelInstalled) {
    const vendor = gpuVendor(input);
    if (vendor === 'nvidia') {
      activeIds.add('nvidia-supported-gpu');
      states['nvidia-supported-gpu'] = 'capability-validated';
    } else if (vendor === 'amd') {
      activeIds.add('amd-supported-gpu');
      states['amd-supported-gpu'] = 'capability-validated-community';
    } else if (vendor === 'intel') {
      activeIds.add('intel-gpu');
      states['intel-gpu'] = 'experimental';
    }
    aiBackend = 'onnx-webgpu';
    aiAvailable = true;
  }

  if (!aiAvailable) {
    if (hasGpu) {
      activeIds.add('unsupported-accelerator');
      states['unsupported-accelerator'] = 'fallback';
      if (input.webgpu.adapterAvailable && !input.webgpu.validated) {
        aiWarnings.push(
          `GPU detected (${input.webgpu.adapterName ?? input.gpus[0]?.name ?? 'unknown'}), but its WebGPU operation probe is not validated${input.webgpu.reason ? `: ${input.webgpu.reason}` : '.'} No GPU acceleration is claimed; using CPU/manual fallback.`,
        );
      } else if (!workerValidated && input.gpus.length > 0) {
        aiWarnings.push(
          `GPU detected (${input.gpus[0].name}) but no validated CUDA/ROCm/XPU/WebGPU inference backend is available. No GPU acceleration is claimed; using CPU/manual fallback.`,
        );
      }
    } else if (!worker?.available) {
      activeIds.add('cpu-only');
      states['cpu-only'] = 'fallback';
    }

    const memoryAllowsLocalAi = input.totalRamBytes >= HARDWARE_LOW_MEMORY_AI_MIN_RAM_BYTES;
    if (input.onnx.wasmAvailable && input.onnx.modelInstalled && memoryAllowsLocalAi) {
      aiBackend = 'onnx-wasm';
      aiAvailable = true;
    } else {
      if (input.onnx.wasmAvailable && !input.onnx.modelInstalled) {
        aiWarnings.push('Depth model is not installed; explicit model installation is required before automatic depth generation.');
      }
      if (memoryAllowsLocalAi && !input.onnx.wasmAvailable && !input.onnx.webgpuAvailable) {
        aiWarnings.push('No ONNX Runtime provider is available; manual editing and custom depth remain available.');
      }
      activeIds.add('no-inference-runtime');
      states['no-inference-runtime'] = 'unavailable';
    }
  }

  if (input.onnx.modelInstalled === false && aiAvailable && aiBackend.endsWith('-worker')) {
    aiWarnings.push('Local depth model is not installed; the paired remote worker can run See-through reconstruction.');
  }

  const allWarnings = [...warnings, ...aiWarnings];
  const widget = {
    profiles: makeProfiles(activeIds, states),
    editor: {
      available: true as const,
      label: 'Full manual editing, project save/reopen and export',
      warnings: editorWarnings,
    },
    ai: {
      available: aiAvailable,
      backend: aiBackend,
      label: aiAvailable
        ? aiBackend === 'onnx-wasm'
          ? 'CPU ONNX Runtime WASM depth'
          : aiBackend === 'onnx-webgpu'
            ? 'ONNX Runtime WebGPU depth'
            : `Paired worker (${aiBackend.replace('-worker', '').toUpperCase()})`
        : 'Manual/custom-depth mode',
      warnings: aiWarnings,
    },
    warnings: allWarnings,
    facts: {
      gpuNames: input.gpus.map((g) => g.name),
      hasGpu,
      lowMemory,
      webglAvailable: input.webglAvailable,
      webgpuAdapterAvailable: input.webgpu.adapterAvailable,
      webgpuValidated: input.webgpu.validated,
      modelInstalled: input.onnx.modelInstalled,
      remoteComputeAvailable: Boolean(worker?.available),
    },
  };
  return widget;
}
