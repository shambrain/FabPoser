import { describe, expect, it } from 'vitest';
import { DepthClient, DepthJobCancelledError, artifactsForModel } from './depthClient';
import { getModel } from '../models/registry';
import { DEPTH_PROTOCOL_VERSION } from './depthProtocol';

class FakeWorker {
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onerror: ((e: { message: string }) => void) | null = null;
  onmessageerror: (() => void) | null = null;
  posted: Record<string, unknown>[] = [];
  terminated = false;
  postMessage(msg: unknown) {
    this.posted.push(msg as Record<string, unknown>);
  }
  terminate() {
    this.terminated = true;
  }
  emit(data: unknown) {
    this.onmessage?.({ data });
  }
}

function fakeResult(jobId: string, w: number, h: number) {
  const depth = new Uint8Array(w * h).fill(120);
  const rawFloat = new Float32Array(w * h).fill(0.5);
  return {
    protocol: DEPTH_PROTOCOL_VERSION,
    type: 'result',
    jobId,
    width: w,
    height: h,
    depth: depth.buffer,
    rawFloat: rawFloat.buffer,
    confidence: null,
    info: {
      family: 'da2',
      artifactId: 'da2-vits-fp16:model',
      modelId: 'da2-vits-fp16',
      precision: 'fp16',
      sha256: 'x',
      provider: 'webgpu',
      providerValidated: true,
      providerNote: 'validated',
      webgpuAttempted: true,
      webgpuFailure: null,
      inputName: 'pixel_values',
      outputName: 'predicted_depth',
      inputDims: [1, 3, 512, 512],
      outputDims: [1, 1, 512, 512],
      inputSize: 512,
      inferenceWidth: 512,
      inferenceHeight: 512,
      outputWidth: w,
      outputHeight: h,
      fetchMs: 1,
      hashMs: 1,
      sessionMs: 2,
      inferenceMs: 3,
      postprocessMs: 1,
      durationMs: 8,
      confidenceAvailable: false,
      stats: { min: 0, max: 1, constant: false, nonFiniteCount: 0 },
    },
  };
}

describe('DepthClient v2 protocol', () => {
  it('builds registry-grounded artifact URLs with pinned hashes and fallback artifact set', async () => {
    const workers: FakeWorker[] = [];
    const client = new DepthClient({
      modelBaseUrl: 'https://fabposer.local/index.html',
      workerFactory: () => {
        const w = new FakeWorker();
        workers.push(w);
        return w as unknown as Worker;
      },
    });
    const progress: string[] = [];
    const handle = client.start(
      { rgba: new Uint8Array(4 * 4), width: 2, height: 2, modelId: 'da2-vits-fp16', inputSize: 512, fallbackModelId: 'da2-vits-quant' },
      (p) => progress.push(p.stage),
    );
    expect(workers.length).toBe(1);
    const req = workers[0].posted[0] as {
      protocol: number;
      type: string;
      family: string;
      precision: string;
      inputSize: number;
      preferWebgpu: boolean;
      primary: { artifactId: string; url: string; sha256: string }[];
      fallback: { artifactId: string; url: string; sha256: string }[];
    };
    expect(req.protocol).toBe(2);
    expect(req.family).toBe('da2');
    expect(req.precision).toBe('fp16');
    expect(req.inputSize).toBe(512);
    expect(req.preferWebgpu).toBe(true);
    expect(req.primary[0].url).toBe('https://fabposer.local/models/depthanythingv2_model_fp16.onnx');
    expect(req.primary[0].sha256).toBe(getModel('da2-vits-fp16')!.files[0].sha256);
    expect(req.fallback[0].url).toBe('https://fabposer.local/models/depthanythingv2-vits-dynamic-quant.onnx');
    expect(req.fallback[0].sha256).toBe(getModel('da2-vits-quant')!.files[0].sha256);

    workers[0].emit({ protocol: 2, type: 'progress', jobId: handle.jobId, stage: 'inference', fraction: 0.5, message: 'running' });
    workers[0].emit(fakeResult(handle.jobId, 2, 2));
    const result = await handle.promise;
    expect(result.data.length).toBe(4);
    expect(result.data[0]).toBe(120);
    expect(result.rawFloat.length).toBe(4);
    expect(result.info.provider).toBe('webgpu');
    expect(progress).toEqual(['inference']);
  });

  it('drops stale job messages and cancels by terminating/restarting the worker', async () => {
    const workers: FakeWorker[] = [];
    const client = new DepthClient({
      workerFactory: () => {
        const w = new FakeWorker();
        workers.push(w);
        return w as unknown as Worker;
      },
    });
    const first = client.start(
      { rgba: new Uint8Array(4), width: 1, height: 1, modelId: 'da3-small-onnx', inputSize: 504 },
      () => undefined,
    );
    expect(first.jobId).toBeTruthy();
    // Stale result for an unknown job id is dropped without resolving.
    let settled = false;
    void first.promise.then(
      () => (settled = true),
      () => (settled = true),
    );
    workers[0].emit(fakeResult('stale-job-id', 1, 1));
    await Promise.resolve();
    expect(settled).toBe(false);
    client.cancelActive();
    await expect(first.promise).rejects.toBeInstanceOf(DepthJobCancelledError);
    expect(workers[0].terminated).toBe(true);
    const second = client.start(
      { rgba: new Uint8Array(4), width: 1, height: 1, modelId: 'da2-vits-quant', inputSize: 512 },
      () => undefined,
    );
    expect(workers.length).toBe(2);
    expect((workers[1].posted[0] as { precision: string }).precision).toBe('int8-dynamic');
    // Old worker cannot affect the new job.
    workers[0].emit(fakeResult(second.jobId, 1, 1));
    let secondSettled = false;
    void second.promise.then(() => (secondSettled = true));
    await Promise.resolve();
    expect(secondSettled).toBe(false);
    workers[1].emit(fakeResult(second.jobId, 1, 1));
    await expect(second.promise).resolves.toMatchObject({ width: 1, height: 1 });
    client.dispose();
  });

  it('rejects unknown models and DA3 artifacts include both external-data files', async () => {
    const workers: FakeWorker[] = [];
    const client = new DepthClient({
      modelBaseUrl: 'https://fabposer.local/',
      workerFactory: () => {
        const w = new FakeWorker();
        workers.push(w);
        return w as unknown as Worker;
      },
    });
    const bad = client.start({ rgba: new Uint8Array(4), width: 1, height: 1, modelId: 'nope', inputSize: 504 }, () => undefined);
    await expect(bad.promise).rejects.toMatchObject({ code: 'model-invalid' });
    const da3 = getModel('da3-small-onnx')!;
    const arts = artifactsForModel(da3, 'https://fabposer.local/index.html');
    expect(arts.map((a) => a.file)).toEqual(['model.onnx', 'model.onnx_data']);
    expect(arts.map((a) => a.role)).toEqual(['model', 'external-data']);
    expect(arts[1].externalPath).toBe('model.onnx_data');
    expect(arts.every((a) => a.url.startsWith('https://fabposer.local/models/'))).toBe(true);
  });
});
