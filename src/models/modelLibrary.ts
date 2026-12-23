import type { HardwareCapabilityReport, HardwareProfileState } from './hardwareCapability';
import { DEPTH_MODELS, SEETHROUGH_MODEL_REGISTRY } from './registry';
import type { DepthModelDescriptor } from './registry';
import { MODEL_DISK_HEADROOM_BYTES, modelDiskRequirementBytes } from './modelManager';

export type ModelLibrarySection = 'overview' | 'available' | 'installed' | 'research' | 'storage';
export type ModelLibraryCategory = 'depth' | 'worker-component';
export type ModelLibraryBaseStatus = 'available' | 'unavailable' | 'excluded' | 'requires-external-worker';
export type ModelLibraryStatusFilter = 'all' | 'installed' | 'available' | 'downloading' | 'partial' | 'unavailable' | 'excluded';
export type ModelLibraryProviderFilter = 'all' | 'webgpu' | 'wasm' | 'external-worker' | 'none';
export type ModelLibraryFamilyFilter = 'all' | 'da2' | 'da3' | 'research' | 'see-through';

export interface ModelLibraryFile {
  file: string;
  url?: string;
  bytes: number;
  sha256: string;
  role?: 'model' | 'external-data' | 'weights';
  externalPath?: string;
}

export interface ModelLibraryEntry {
  id: string;
  name: string;
  variant: string;
  task: string;
  family: string;
  category: ModelLibraryCategory;
  precision: string;
  quantization: string;
  providers: string[];
  inputSizes: number[];
  defaultInputSize: number;
  preprocess: string;
  outputConvention: string;
  repository: string;
  revision: string;
  codeLicense: string;
  weightsLicense: string;
  inheritedRestrictions?: string;
  licenseFile?: string;
  noticeFile?: string;
  approxDownloadMB: number;
  approxMemoryMB: number;
  files: ModelLibraryFile[];
  diskRequirementBytes: number;
  diskRequiredWithHeadroomBytes: number;
  limitations: string[];
  evaluationStatus: string;
  evaluationReason?: string;
  installable: boolean;
  installed: boolean;
  baseStatus: ModelLibraryBaseStatus;
  externalWorkerRequired: boolean;
}

export interface ModelLibraryFilter {
  query: string;
  status: ModelLibraryStatusFilter;
  family: ModelLibraryFamilyFilter;
  provider: ModelLibraryProviderFilter;
}

export interface ModelLibraryCounts {
  integrated: number;
  installed: number;
  available: number;
  activeDownloads: number;
  externalWorker: number;
  excludedOrUnavailable: number;
}

export interface ModelLibraryCompatibility {
  state: HardwareProfileState | 'requires-external-worker';
  label: string;
  detail: string;
}

function depthEntry(model: DepthModelDescriptor, installed: boolean): ModelLibraryEntry {
  const baseStatus: ModelLibraryBaseStatus =
    model.evaluationStatus === 'integrated' && model.files.length > 0
      ? 'available'
      : model.evaluationStatus === 'excluded'
        ? 'excluded'
        : 'unavailable';
  const downloadBytes = modelDiskRequirementBytes(model);
  const excludedResearch = model.evaluationStatus === 'excluded';
  return {
    id: model.id,
    name: model.name,
    variant: model.variant,
    task: model.task,
    family: excludedResearch ? 'research' : model.family,
    category: 'depth',
    precision: model.precision,
    quantization: model.quantization,
    providers: [...model.providers],
    inputSizes: [...model.inputSizes],
    defaultInputSize: model.defaultInputSize,
    preprocess: excludedResearch ? 'Not applicable (excluded from the in-app runtime)' : model.preprocess,
    outputConvention: model.outputConvention,
    repository: model.repository,
    revision: model.revision,
    codeLicense: model.codeLicense,
    weightsLicense: model.weightsLicense,
    approxDownloadMB: model.approxDownloadMB,
    approxMemoryMB: model.approxMemoryMB,
    files: model.files.map((file) => ({
      file: file.file,
      url: file.url,
      bytes: file.bytes,
      sha256: file.sha256,
      role: file.role,
      ...(file.externalPath ? { externalPath: file.externalPath } : {}),
    })),
    diskRequirementBytes: downloadBytes,
    diskRequiredWithHeadroomBytes: downloadBytes + MODEL_DISK_HEADROOM_BYTES,
    limitations: [...model.limitations],
    evaluationStatus: model.evaluationStatus,
    ...(model.evaluationReason ? { evaluationReason: model.evaluationReason } : {}),
    installable: model.evaluationStatus === 'integrated' && model.files.length > 0,
    installed,
    baseStatus,
    externalWorkerRequired: false,
  };
}

function workerEntry(component: (typeof SEETHROUGH_MODEL_REGISTRY)[number]): ModelLibraryEntry {
  const files: ModelLibraryFile[] = component.weightFiles.map((file) => ({
    file: file.file,
    bytes: file.bytes,
    sha256: file.sha256,
    role: 'weights',
  }));
  const downloadBytes = files.reduce((sum, file) => sum + file.bytes, 0);
  const isCodeOnly = component.key === 'seethrough-code';
  return {
    id: `worker:${component.key}`,
    name: component.component,
    variant: isCodeOnly ? 'Worker source / manual deployment' : 'Pinned weights / manual worker installation',
    task: 'See-through anime reconstruction worker component',
    family: 'see-through',
    category: 'worker-component',
    precision: 'n/a',
    quantization: 'n/a',
    providers: [],
    inputSizes: [],
    defaultInputSize: 0,
    preprocess: 'n/a',
    outputConvention: 'External private worker package output',
    repository: component.repository,
    revision: component.revision,
    codeLicense: component.codeLicense,
    weightsLicense: component.weightsLicense,
    inheritedRestrictions: component.inheritedRestrictions,
    licenseFile: component.licenseFile,
    ...(component.noticeFile ? { noticeFile: component.noticeFile } : {}),
    approxDownloadMB: Math.round((downloadBytes / 1024 ** 2) * 10) / 10,
    approxMemoryMB: 0,
    files,
    diskRequirementBytes: downloadBytes,
    diskRequiredWithHeadroomBytes: downloadBytes + MODEL_DISK_HEADROOM_BYTES,
    limitations: [
      isCodeOnly
        ? 'See-through source code runs only in a separately provisioned isolated worker; no in-app installer is offered.'
        : 'Weights are never downloaded or bundled by FabPoser; install explicitly inside a separately provisioned worker after licence review.',
      `Install policy: ${component.installPolicy}.`,
    ],
    evaluationStatus: 'external-worker',
    evaluationReason: `${component.inheritedRestrictions} Manual-only worker policy; not installed by Model Library.`,
    installable: false,
    installed: false,
    baseStatus: 'requires-external-worker',
    externalWorkerRequired: true,
  };
}

/** Build the complete discoverable catalogue from the authoritative registries. */
export function buildModelLibraryEntries(installedIds: Record<string, boolean> = {}): ModelLibraryEntry[] {
  return [
    ...DEPTH_MODELS.map((model) => depthEntry(model, Boolean(installedIds[model.id]))),
    ...SEETHROUGH_MODEL_REGISTRY.map(workerEntry),
  ];
}

function searchHaystack(entry: ModelLibraryEntry): string {
  return [
    entry.name,
    entry.id,
    entry.variant,
    entry.task,
    entry.family,
    entry.category,
    entry.precision,
    entry.quantization,
    entry.providers.join(' '),
    entry.repository,
    entry.revision,
    entry.codeLicense,
    entry.weightsLicense,
    entry.inheritedRestrictions ?? '',
    entry.evaluationReason ?? '',
    ...entry.limitations,
    ...entry.files.map((f) => `${f.file} ${f.sha256}`),
  ]
    .join('\n')
    .toLowerCase();
}

function matchesProvider(entry: ModelLibraryEntry, provider: ModelLibraryProviderFilter): boolean {
  if (provider === 'all') return true;
  if (provider === 'external-worker') return entry.externalWorkerRequired;
  if (provider === 'none') return entry.providers.length === 0 && !entry.externalWorkerRequired;
  return entry.providers.includes(provider);
}

export function filterModelLibraryEntries(
  entries: ModelLibraryEntry[],
  filter: ModelLibraryFilter,
  downloadingIds: ReadonlySet<string> = new Set(),
  partialIds: ReadonlySet<string> = new Set(),
  installedIds?: ReadonlySet<string>,
): ModelLibraryEntry[] {
  const terms = filter.query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return entries.filter((entry) => {
    const installed = installedIds ? installedIds.has(entry.id) : entry.installed;
    const downloading = downloadingIds.has(entry.id);
    const partial = partialIds.has(entry.id);
    if (installed && !entry.installed) entry = { ...entry, installed: true };
    const status = filter.status;
    if (status === 'installed' && !installed) return false;
    if (status === 'available' && !(entry.installable && !installed && !downloading && !partial)) return false;
    if (status === 'downloading' && !downloading) return false;
    if (status === 'partial' && !partial) return false;
    if (status === 'unavailable' && entry.baseStatus !== 'unavailable') return false;
    if (status === 'excluded' && entry.baseStatus !== 'excluded' && entry.baseStatus !== 'requires-external-worker') return false;
    if (filter.family !== 'all' && entry.family !== filter.family) return false;
    if (!matchesProvider(entry, filter.provider)) return false;
    if (terms.length > 0) {
      const haystack = searchHaystack(entry);
      if (!terms.every((term) => haystack.includes(term))) return false;
    }
    return true;
  });
}

/** Map native partial file names (with or without .part) to catalogue model ids. */
export function modelIdsWithPartials(entries: ModelLibraryEntry[], partialFiles: readonly string[]): Set<string> {
  const stems = new Set(partialFiles.map((file) => (file.endsWith('.part') ? file.slice(0, -5) : file)));
  return new Set(entries.filter((entry) => entry.files.some((file) => stems.has(file.file))).map((entry) => entry.id));
}

export function modelLibraryCounts(
  entries: ModelLibraryEntry[],
  installedIds: ReadonlySet<string> = new Set(),
  activeDownloadIds: ReadonlySet<string> = new Set(),
  partialIds: ReadonlySet<string> = new Set(),
): ModelLibraryCounts {
  const integrated = entries.filter((entry) => entry.category === 'depth' && entry.evaluationStatus === 'integrated');
  const installed = integrated.filter((entry) => entry.installed || installedIds.has(entry.id));
  const activeDownloads = integrated.filter((entry) => activeDownloadIds.has(entry.id));
  const available = integrated.filter(
    (entry) =>
      entry.installable && !entry.installed && !installedIds.has(entry.id) && !activeDownloadIds.has(entry.id) && !partialIds.has(entry.id),
  );
  return {
    integrated: integrated.length,
    installed: installed.length,
    available: available.length,
    activeDownloads: activeDownloads.length,
    externalWorker: entries.filter((entry) => entry.externalWorkerRequired).length,
    excludedOrUnavailable: entries.filter(
      (entry) => entry.baseStatus === 'excluded' || entry.baseStatus === 'unavailable' || entry.baseStatus === 'requires-external-worker',
    ).length,
  };
}

export function modelCompatibilityFor(entry: ModelLibraryEntry, report: HardwareCapabilityReport): ModelLibraryCompatibility {
  if (entry.externalWorkerRequired) {
    return {
      state: 'requires-external-worker',
      label: 'Requires external worker',
      detail: 'Runs only in a separately provisioned private worker; never installed by the in-app Model Library.',
    };
  }
  if (entry.baseStatus === 'excluded') {
    return { state: 'unavailable', label: 'Excluded / research only', detail: entry.evaluationReason ?? 'Not available for installation.' };
  }
  if (entry.baseStatus === 'unavailable') {
    return { state: 'unavailable', label: 'Unavailable', detail: entry.evaluationReason ?? 'No validated artifact is available.' };
  }
  if (entry.providers.includes('webgpu') && report.facts.webgpuValidated) {
    return {
      state: 'capability-validated',
      label: 'WebGPU validated on this host',
      detail: 'Real operation validation passed in this environment; vendor certification is not implied.',
    };
  }
  if (entry.providers.includes('wasm')) {
    return {
      state: 'fallback',
      label: entry.providers.includes('webgpu') ? 'WASM fallback available' : 'CPU WASM fallback',
      detail: entry.providers.includes('webgpu')
        ? 'WebGPU has not been operation-validated here; ONNX Runtime WASM fallback is supported.'
        : 'Runs through ONNX Runtime WASM on CPU; WebGPU is not used.',
    };
  }
  if (report.facts.webgpuAdapterAvailable) {
    return {
      state: 'experimental',
      label: 'WebGPU adapter detected — validation pending',
      detail: 'A real model operation must pass before this model is treated as validated on this host.',
    };
  }
  return {
    state: 'unavailable',
    label: 'Requires WebGPU',
    detail: 'No WebGPU adapter is currently validated; install a WASM-capable model or use custom depth.',
  };
}

export const MODEL_LIBRARY_SECTIONS: ReadonlyArray<{ id: ModelLibrarySection; label: string; description: string }> = [
  { id: 'overview', label: 'Overview', description: 'Readiness, storage and quick status' },
  { id: 'available', label: 'Available Models', description: 'Integrated verified downloads' },
  { id: 'installed', label: 'Installed Models', description: 'Local files, integrity and removal' },
  { id: 'research', label: 'Research & Unavailable', description: 'Excluded and external-worker candidates' },
  { id: 'storage', label: 'Storage & Paths', description: 'Exact cache location and disk usage' },
];
