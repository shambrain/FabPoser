import type { DepthModelDescriptor } from './registry';
import type { ModelDownloadProgress, ModelInstallFile } from '../nativeHost';
import { modelDiskRequirementBytes, modelDownloadPreflight, modelFilesForNative } from './modelManager';

export type ModelDownloadPhase = 'downloading' | 'verifying' | 'installed' | 'cancelled' | 'error';

export interface ActiveModelDownload {
  modelId: string;
  modelName: string;
  phase: ModelDownloadPhase;
  loaded: number;
  total: number;
  fileIndex: number;
  fileCount: number;
  currentFile?: string;
}

export interface CompletedModelInstall {
  modelId: string;
  modelName: string;
  completedAt: string;
}

export interface ModelDownloadManagerSnapshot {
  active: ActiveModelDownload | null;
  errorsByModel: Record<string, string>;
  lastCompleted: CompletedModelInstall | null;
}

export interface ModelDownloadStartOptions {
  nativeHost: boolean;
  online: boolean;
  freeDiskBytes?: number | null;
}

export interface ModelDownloadManagerDeps {
  downloadFile: (
    input: { url: string; fileName: string; sha256: string; expectedBytes: number; modelId?: string },
    options: { signal?: AbortSignal; onProgress?: (progress: ModelDownloadProgress) => void },
  ) => Promise<{ fileName: string; bytes: number; resumedFromBytes: number }>;
  completeInstall: (modelId: string, revision: string, license: string, files: ModelInstallFile[]) => Promise<void>;
  onInstalled?: () => void | Promise<void>;
}

function abortError(): Error {
  const error = new Error('Model download was cancelled.') as Error & { name?: string };
  error.name = 'AbortError';
  return error;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Application-scoped model download owner. Subscribers (including the Model
 * Library overlay) may mount and unmount freely; only an explicit cancel or
 * application disposal aborts an active download.
 */
export class ModelDownloadManager {
  private readonly deps: ModelDownloadManagerDeps;
  private readonly listeners = new Set<() => void>();
  private active: ActiveModelDownload | null = null;
  private controller: AbortController | null = null;
  private errorsByModel: Record<string, string> = {};
  private lastCompleted: CompletedModelInstall | null = null;
  private snapshot: ModelDownloadManagerSnapshot = {
    active: null,
    errorsByModel: this.errorsByModel,
    lastCompleted: null,
  };
  private disposed = false;

  constructor(deps: ModelDownloadManagerDeps) {
    this.deps = deps;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): ModelDownloadManagerSnapshot => this.snapshot;

  private emit(): void {
    this.snapshot = {
      active: this.active ? { ...this.active } : null,
      errorsByModel: { ...this.errorsByModel },
      lastCompleted: this.lastCompleted ? { ...this.lastCompleted } : null,
    };
    for (const listener of [...this.listeners]) {
      try {
        listener();
      } catch {
        // A broken subscriber must not abort or corrupt a running download.
      }
    }
  }

  private setActive(patch: Partial<ActiveModelDownload>): void {
    if (!this.active) return;
    this.active = { ...this.active, ...patch };
    this.emit();
  }

  async startInstall(model: DepthModelDescriptor, options: ModelDownloadStartOptions): Promise<boolean> {
    if (this.disposed) return false;
    const preflight = modelDownloadPreflight(model, {
      nativeHost: options.nativeHost,
      online: options.online,
      freeDiskBytes: options.freeDiskBytes ?? null,
    });
    if (!preflight.ok) {
      this.errorsByModel = { ...this.errorsByModel, [model.id]: preflight.message };
      this.emit();
      return false;
    }
    if (this.active) {
      this.errorsByModel = {
        ...this.errorsByModel,
        [model.id]: `Another model download is active (${this.active.modelName}). Cancel it or wait for completion before starting this install.`,
      };
      this.emit();
      return false;
    }
    const controller = new AbortController();
    this.controller = controller;
    const total = modelDiskRequirementBytes(model);
    delete this.errorsByModel[model.id];
    this.active = {
      modelId: model.id,
      modelName: model.name,
      phase: 'downloading',
      loaded: 0,
      total,
      fileIndex: 0,
      fileCount: model.files.length,
      currentFile: model.files[0]?.file,
    };
    this.emit();
    let done = 0;
    try {
      for (let index = 0; index < model.files.length; index++) {
        if (controller.signal.aborted) throw abortError();
        const file = model.files[index];
        this.setActive({
          phase: 'downloading',
          loaded: done,
          total,
          fileIndex: index,
          currentFile: file.file,
        });
        await this.deps.downloadFile(
          {
            url: file.url,
            fileName: file.file,
            sha256: file.sha256,
            expectedBytes: file.bytes,
            modelId: model.id,
          },
          {
            signal: controller.signal,
            onProgress: (progress) => {
              if (controller.signal.aborted || this.controller !== controller) return;
              this.setActive({ loaded: Math.min(total, done + progress.loaded), total });
            },
          },
        );
        done += file.bytes;
        if (controller.signal.aborted) throw abortError();
        this.setActive({ loaded: done, total });
      }
      this.setActive({ phase: 'verifying', loaded: total, total });
      await this.deps.completeInstall(model.id, model.revision, model.weightsLicense, modelFilesForNative(model));
      try {
        await this.deps.onInstalled?.();
      } catch {
        // Installation metadata is already committed; a refresh callback error
        // must not be reported as an installation failure.
      }
      this.lastCompleted = { modelId: model.id, modelName: model.name, completedAt: new Date().toISOString() };
      this.active = null;
      this.controller = null;
      this.emit();
      return true;
    } catch (error) {
      const cancelled =
        controller.signal.aborted || (error instanceof Error && (error.name === 'AbortError' || /cancel/i.test(error.message)));
      this.errorsByModel = {
        ...this.errorsByModel,
        [model.id]: cancelled ? 'Download cancelled; partial file kept for resume.' : `Model installation failed: ${errorMessage(error)}`,
      };
      this.active = null;
      this.controller = null;
      this.emit();
      return false;
    } finally {
      if (this.controller === controller) this.controller = null;
    }
  }

  cancel(): void {
    if (!this.active || !this.controller) return;
    if (this.active.phase !== 'downloading') return;
    this.controller.abort();
  }

  /** Abort only when the owning application is being disposed/torn down. */
  dispose(): void {
    this.disposed = true;
    try {
      this.controller?.abort();
    } catch {
      // ignore
    }
    this.controller = null;
    this.active = null;
    this.listeners.clear();
  }
}
