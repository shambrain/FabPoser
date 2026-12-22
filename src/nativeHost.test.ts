import { describe, expect, it, vi } from 'vitest';
import {
  completeModelInstall,
  deleteModelFileSet,
  downloadModelFile,
  getHostEnvironment,
  type HostEnvironmentInfo,
  type ModelDownloadProgress,
} from './nativeHost';

type Listener = (event: { data: unknown }) => void;

function installFakeHost(handler: (message: Record<string, unknown>, emit: (data: unknown) => void) => void) {
  const posted: Array<Record<string, unknown>> = [];
  let listener: Listener | null = null;
  const host = {
    postMessage(message: Record<string, unknown>) {
      posted.push(message);
      handler(message, (data) => listener?.({ data }));
    },
    addEventListener(_type: 'message', fn: Listener) {
      listener = fn;
    },
    removeEventListener() {
      listener = null;
    },
  };
  vi.stubGlobal('window', { chrome: { webview: host } });
  return { posted };
}

describe('native host environment and model bridge', () => {
  it('returns null environment outside the desktop host', async () => {
    vi.stubGlobal('window', undefined);
    try {
      expect(await getHostEnvironment()).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('requests and returns desktop host environment information', async () => {
    const info: HostEnvironmentInfo = {
      platform: 'windows-desktop',
      appVersion: '0.9.0',
      osDescription: 'Windows 10 Pro',
      osVersion: '22H2',
      osArchitecture: 'x64',
      cpuName: 'Test CPU',
      logicalProcessors: 8,
      cpuFeatures: ['x64', 'avx2'],
      totalRamBytes: 16 * 1024 ** 3,
      freeDiskBytes: 100 * 1024 ** 3,
      webView2Version: '159.0.0',
      modelsBaseUrl: 'https://fabposer-models.local/',
      appRoot: 'C:/app/',
      webRoot: 'C:/app/web',
      dataRoot: 'C:/data',
      modelsRoot: 'C:/data/Models',
      packaged: true,
      gpus: [{ name: 'Test GPU', vendor: 'Test', driverVersion: '1.0' }],
    };
    const { posted } = installFakeHost((message, emit) => {
      if (message.command === 'getHostInfo') emit({ id: message.id, ok: true, info });
    });
    try {
      expect(await getHostEnvironment()).toEqual(info);
      expect(posted).toHaveLength(1);
      expect(posted[0]).toMatchObject({ command: 'getHostInfo' });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('streams model download progress and returns the completed file summary', async () => {
    const progress: ModelDownloadProgress[] = [];
    const { posted } = installFakeHost((message, emit) => {
      if (message.command !== 'modelDownload') return;
      emit({ id: message.id, event: 'progress', loaded: 50, total: 100 });
      emit({ id: message.id, event: 'progress', loaded: 100, total: 100 });
      emit({ id: message.id, ok: true, path: 'model.onnx', bytes: 100, resumedFromBytes: 50 });
    });
    try {
      const result = await downloadModelFile(
        {
          url: 'https://huggingface.co/model.onnx',
          fileName: 'model.onnx',
          sha256: 'a'.repeat(64),
          expectedBytes: 100,
          modelId: 'model-a',
        },
        { onProgress: (p) => progress.push(p) },
      );
      expect(result).toMatchObject({ fileName: 'model.onnx', bytes: 100, resumedFromBytes: 50 });
      expect(progress.map((p) => p.loaded)).toEqual([50, 100]);
      expect(posted[0]).toMatchObject({
        command: 'modelDownload',
        url: 'https://huggingface.co/model.onnx',
        fileName: 'model.onnx',
        sha256: 'a'.repeat(64),
        expectedBytes: 100,
        modelId: 'model-a',
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('surfaces host model errors with their code and cancels active downloads on signal abort', async () => {
    installFakeHost((message, emit) => {
      if (message.command === 'modelDownload') emit({ id: message.id, ok: false, code: 'hash-mismatch', error: 'bad hash' });
    });
    try {
      await expect(
        downloadModelFile({
          url: 'https://huggingface.co/model.onnx',
          fileName: 'model.onnx',
          sha256: 'a'.repeat(64),
          expectedBytes: 100,
        }),
      ).rejects.toMatchObject({ code: 'hash-mismatch', message: 'bad hash' });
    } finally {
      vi.unstubAllGlobals();
    }

    const controller = new AbortController();
    const { posted } = installFakeHost(() => {
      // Keep the download pending until abort.
    });
    try {
      const pending = downloadModelFile(
        {
          url: 'https://huggingface.co/model.onnx',
          fileName: 'model.onnx',
          sha256: 'a'.repeat(64),
          expectedBytes: 100,
        },
        { signal: controller.signal },
      );
      const downloadId = posted.find((m) => m.command === 'modelDownload')?.id;
      controller.abort();
      await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
      expect(posted.some((m) => m.command === 'modelCancel' && m.targetId === downloadId)).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('sends complete and delete model commands', async () => {
    const { posted } = installFakeHost((message, emit) => {
      if (message.command === 'modelComplete' || message.command === 'modelDelete') {
        emit({ id: message.id, ok: true });
      }
    });
    try {
      await completeModelInstall('model-a', 'rev-a', 'Apache-2.0', [{ file: 'model.onnx', sha256: 'a'.repeat(64), bytes: 100 }]);
      await deleteModelFileSet('model-a');
      expect(posted[0]).toMatchObject({
        command: 'modelComplete',
        modelId: 'model-a',
        revision: 'rev-a',
        license: 'Apache-2.0',
        modelFiles: [{ file: 'model.onnx', sha256: 'a'.repeat(64), bytes: 100 }],
      });
      expect(posted[1]).toMatchObject({ command: 'modelDelete', modelId: 'model-a' });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
