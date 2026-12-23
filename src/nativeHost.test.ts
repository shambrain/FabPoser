import { describe, expect, it, vi } from 'vitest';
import {
  completeModelInstall,
  deleteModelFileSet,
  downloadModelFile,
  getHostEnvironment,
  getModelLibraryInfo,
  openModelDirectory,
  verifyModelInstall,
  type HostEnvironmentInfo,
  type ModelDownloadProgress,
  type ModelLibraryInfo,
  type ModelVerificationResult,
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
      defaultModelsRoot: 'C:/data/Models',
      modelsRootIsDefault: true,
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

  it('requests model library info, verification and safe directory open', async () => {
    const library: ModelLibraryInfo = {
      modelsRoot: 'C:/data/Models',
      installedManifestPath: 'C:/data/Models/installed.json',
      freeDiskBytes: 123456789,
      totalInstalledBytes: 49642442,
      models: [
        {
          modelId: 'da2-vits-fp16',
          revision: '90095524e6f7b7b806e67a7379054c66d1b64a44',
          installedAt: '2026-12-23T00:00:00Z',
          license: 'Apache-2.0',
          totalInstalledBytes: 49642442,
          files: [
            {
              file: 'depthanythingv2_model_fp16.onnx',
              path: 'C:/data/Models/depthanythingv2_model_fp16.onnx',
              expectedBytes: 49642442,
              actualBytes: 49642442,
              exists: true,
              sha256: 'a'.repeat(64),
            },
          ],
        },
      ],
      partials: [
        {
          file: 'x.onnx.part',
          path: 'C:/data/Models/x.onnx.part',
          bytes: 100,
          hasVerifiedSidecar: true,
          verifiedBytes: 100,
        },
      ],
      metadataErrors: [],
    };
    const verification: ModelVerificationResult = {
      modelId: 'da2-vits-fp16',
      ok: true,
      verifiedAt: '2026-12-23T00:00:01Z',
      files: [
        {
          file: 'depthanythingv2_model_fp16.onnx',
          path: 'C:/data/Models/depthanythingv2_model_fp16.onnx',
          expectedSha256: 'a'.repeat(64),
          actualSha256: 'a'.repeat(64),
          expectedBytes: 49642442,
          actualBytes: 49642442,
          ok: true,
          error: '',
        },
      ],
      errors: [],
    };
    const { posted } = installFakeHost((message, emit) => {
      if (message.command === 'modelLibraryInfo') emit({ id: message.id, ok: true, library });
      if (message.command === 'modelVerify') emit({ id: message.id, ok: true, verification });
      if (message.command === 'modelOpenDirectory') emit({ id: message.id, ok: true });
    });
    try {
      expect(await getModelLibraryInfo()).toEqual(library);
      expect(await verifyModelInstall('da2-vits-fp16')).toEqual(verification);
      await openModelDirectory();
      expect(posted.map((m) => m.command)).toEqual(['modelLibraryInfo', 'modelVerify', 'modelOpenDirectory']);
      expect(posted[1]).toMatchObject({ modelId: 'da2-vits-fp16' });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('returns null library info outside the desktop host and rejects unsafe missing replies', async () => {
    vi.stubGlobal('window', undefined);
    try {
      expect(await getModelLibraryInfo()).toBeNull();
      await expect(verifyModelInstall('da2-vits-fp16')).rejects.toMatchObject({ code: 'invalid-request' });
      await expect(openModelDirectory()).rejects.toMatchObject({ code: 'invalid-request' });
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
