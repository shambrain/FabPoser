import { describe, expect, it, vi } from 'vitest';
import { ModelDownloadManager, type ModelDownloadManagerDeps } from './modelDownloadManager';
import { getModel } from './registry';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeDeps(overrides: Partial<ModelDownloadManagerDeps> = {}): ModelDownloadManagerDeps {
  return {
    downloadFile: vi.fn(async (input, options) => {
      options?.onProgress?.({ loaded: input.expectedBytes, total: input.expectedBytes });
      return { fileName: input.fileName, bytes: input.expectedBytes, resumedFromBytes: 0 };
    }),
    completeInstall: vi.fn(async () => undefined),
    onInstalled: vi.fn(),
    ...overrides,
  };
}

describe('ModelDownloadManager', () => {
  it('preflights before touching the host and records actionable errors', async () => {
    const deps = makeDeps();
    const manager = new ModelDownloadManager(deps);
    const model = getModel('da2-vits-fp16')!;
    await manager.startInstall(model, { nativeHost: false, online: true, freeDiskBytes: 2 * 1024 ** 3 });
    expect(deps.downloadFile).not.toHaveBeenCalled();
    expect(manager.getSnapshot().active).toBeNull();
    expect(manager.getSnapshot().errorsByModel[model.id]).toContain('CLI installer');
    manager.dispose();
  });

  it('runs files sequentially, reports verifying/installed state and calls install completion', async () => {
    const events: string[] = [];
    const deps = makeDeps({
      downloadFile: vi.fn(async (input, options) => {
        events.push(`download:${input.fileName}`);
        options?.onProgress?.({ loaded: 10, total: input.expectedBytes });
        options?.onProgress?.({ loaded: input.expectedBytes, total: input.expectedBytes });
        return { fileName: input.fileName, bytes: input.expectedBytes, resumedFromBytes: 0 };
      }),
      completeInstall: vi.fn(async () => {
        events.push('complete');
      }),
      onInstalled: vi.fn(async () => {
        events.push('installed');
      }),
    });
    const manager = new ModelDownloadManager(deps);
    const phases: string[] = [];
    manager.subscribe(() => {
      const phase = manager.getSnapshot().active?.phase;
      if (phase) phases.push(phase);
    });
    const model = getModel('da3-small-onnx')!;
    const done = manager.startInstall(model, { nativeHost: true, online: true, freeDiskBytes: 2 * 1024 ** 3 });
    expect(manager.getSnapshot().active?.modelId).toBe('da3-small-onnx');
    await done;
    expect(events).toEqual(['download:model.onnx', 'download:model.onnx_data', 'complete', 'installed']);
    expect(phases).toContain('downloading');
    expect(phases).toContain('verifying');
    expect(manager.getSnapshot().active).toBeNull();
    expect(manager.getSnapshot().lastCompleted).toMatchObject({ modelId: 'da3-small-onnx' });
    expect(manager.getSnapshot().errorsByModel).toEqual({});
    manager.dispose();
  });

  it('cancels only on explicit cancel and keeps an actionable partial/resume message', async () => {
    const pending = deferred<{ fileName: string; bytes: number; resumedFromBytes: number }>();
    let seenSignal: AbortSignal | undefined;
    const manager = new ModelDownloadManager(
      makeDeps({
        downloadFile: vi.fn((_input, options) => {
          seenSignal = options?.signal;
          return pending.promise;
        }),
      }),
    );
    const model = getModel('da2-vits-fp16')!;
    const running = manager.startInstall(model, { nativeHost: true, online: true, freeDiskBytes: 2 * 1024 ** 3 });
    expect(seenSignal?.aborted).toBe(false);
    manager.cancel();
    expect(seenSignal?.aborted).toBe(true);
    pending.reject(Object.assign(new Error('Model download was cancelled.'), { name: 'AbortError' }));
    await running;
    expect(manager.getSnapshot().active).toBeNull();
    expect(manager.getSnapshot().errorsByModel[model.id]).toMatch(/partial.*resume/i);
    manager.dispose();
  });

  it('preserves one-active-download policy and does not abort when a subscriber unmounts', async () => {
    const pending = deferred<{ fileName: string; bytes: number; resumedFromBytes: number }>();
    const downloadFile = vi.fn((_input: unknown, options?: { signal?: AbortSignal }) => {
      expect(options?.signal?.aborted).toBe(false);
      return pending.promise;
    });
    const manager = new ModelDownloadManager(makeDeps({ downloadFile }));
    const model = getModel('da2-vits-fp16')!;
    const unsubscribe = manager.subscribe(() => undefined);
    const first = manager.startInstall(model, { nativeHost: true, online: true, freeDiskBytes: 2 * 1024 ** 3 });
    unsubscribe();
    const second = manager.startInstall(getModel('da3-small-onnx')!, {
      nativeHost: true,
      online: true,
      freeDiskBytes: 2 * 1024 ** 3,
    });
    expect(await second).toBe(false);
    expect(downloadFile).toHaveBeenCalledTimes(1);
    pending.resolve({ fileName: 'depthanythingv2_model_fp16.onnx', bytes: model.files[0].bytes, resumedFromBytes: 0 });
    await first;
    expect(manager.getSnapshot().lastCompleted?.modelId).toBe('da2-vits-fp16');
    manager.dispose();
  });

  it('records a failed download, then clears the error when a retry starts', async () => {
    let fail = true;
    const manager = new ModelDownloadManager(
      makeDeps({
        downloadFile: vi.fn(async () => {
          if (fail) throw new Error('download failed: network-error');
          return { fileName: 'depthanythingv2_model_fp16.onnx', bytes: 49642442, resumedFromBytes: 0 };
        }),
      }),
    );
    const model = getModel('da2-vits-fp16')!;
    await manager.startInstall(model, { nativeHost: true, online: true, freeDiskBytes: 2 * 1024 ** 3 });
    expect(manager.getSnapshot().errorsByModel[model.id]).toContain('network-error');
    fail = false;
    await manager.startInstall(model, { nativeHost: true, online: true, freeDiskBytes: 2 * 1024 ** 3 });
    expect(manager.getSnapshot().errorsByModel[model.id]).toBeUndefined();
    expect(manager.getSnapshot().lastCompleted?.modelId).toBe(model.id);
    manager.dispose();
  });
  it('does not report a committed installation as failed when the refresh callback throws', async () => {
    const manager = new ModelDownloadManager(
      makeDeps({
        onInstalled: vi.fn(async () => {
          throw new Error('refresh unavailable');
        }),
      }),
    );
    const model = getModel('da2-vits-fp16')!;
    const ok = await manager.startInstall(model, { nativeHost: true, online: true, freeDiskBytes: 2 * 1024 ** 3 });
    expect(ok).toBe(true);
    expect(manager.getSnapshot().errorsByModel).toEqual({});
    expect(manager.getSnapshot().lastCompleted?.modelId).toBe(model.id);
    manager.dispose();
  });
});
