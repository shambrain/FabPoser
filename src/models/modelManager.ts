import type { DepthModelDescriptor } from './registry';
import type { ModelInstallFile } from '../nativeHost';

export const MODEL_DISK_HEADROOM_BYTES = 32 * 1024 * 1024;
export const MODEL_PARTIAL_MAX_AGE_DAYS = 7;

export type ModelInstallState = 'installed' | 'downloadable' | 'excluded' | 'unavailable';

export function modelDiskRequirementBytes(model: DepthModelDescriptor): number {
  if (model.files.length > 0) return model.files.reduce((sum, file) => sum + file.bytes, 0);
  return Math.round(model.approxDownloadMB * 1024 * 1024);
}

export function formatModelBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return 'unknown size';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

export function modelInstallState(model: DepthModelDescriptor, installedModels: Record<string, boolean>): ModelInstallState {
  if (model.evaluationStatus !== 'integrated') return model.evaluationStatus;
  if (installedModels[model.id]) return 'installed';
  if (model.files.length > 0) return 'downloadable';
  return 'unavailable';
}

export function modelFilesForNative(model: DepthModelDescriptor): ModelInstallFile[] {
  return model.files.map((f) => ({ file: f.file, sha256: f.sha256, bytes: f.bytes }));
}

export type ModelPreflightResult =
  { ok: true } | { ok: false; code: 'excluded' | 'unavailable' | 'browser-only' | 'offline' | 'insufficient-disk'; message: string };

export function modelDownloadPreflight(
  model: DepthModelDescriptor,
  options: { nativeHost: boolean; online: boolean; freeDiskBytes?: number | null },
): ModelPreflightResult {
  if (model.evaluationStatus === 'excluded') {
    return { ok: false, code: 'excluded', message: 'This candidate is excluded from model downloads.' };
  }
  if (model.evaluationStatus !== 'integrated' || model.files.length === 0) {
    return { ok: false, code: 'unavailable', message: 'No validated download artifact exists for this model.' };
  }
  if (!options.nativeHost) {
    return {
      ok: false,
      code: 'browser-only',
      message: 'In-browser development uses the explicit CLI installer: npm run fetch:model.',
    };
  }
  if (!options.online) {
    return { ok: false, code: 'offline', message: 'Offline: verify your existing models or reconnect before downloading.' };
  }
  const required = modelDiskRequirementBytes(model) + MODEL_DISK_HEADROOM_BYTES;
  if (options.freeDiskBytes !== null && options.freeDiskBytes !== undefined && options.freeDiskBytes < required) {
    return {
      ok: false,
      code: 'insufficient-disk',
      message: `Not enough disk space: need ${formatModelBytes(required)} including headroom, ${formatModelBytes(options.freeDiskBytes)} free.`,
    };
  }
  return { ok: true };
}
