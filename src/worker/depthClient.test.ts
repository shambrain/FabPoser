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
    const m = msg as Record<string, unknown>;
    this.posted.push(m);
    if (m.type === 'init') {
      queueMicrotask(() => this.emit({ protocol: DEPTH_PROTOCOL_VERSION, type: 'ready', generation: m.generation }));
    }
  }
  terminate() {
    this.terminated = true;
  }
  emit(data: unknown) {
    this.onmessage?.({ data });
  }
  get runs() {
    return this.posted.filter((m) => m.type === 'run');
  }
}

function fakeResult(jobId: string, generation: number, w: number, h: number) {
  return {
    protocol: DEPTH_PROTOCOL_VERSION,
    type: 'result',
    generation,
    jobId,
    width: w,
    height: h,
    depth: new Uint8Array(w * h).fill(120).buffer,
    rawFloat: new Float32Array(w * h).fill(0.5).buffer,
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
      outputDims: [1, 504, 504],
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

function makeClient(extra: Record<string, unknown> = {}) {
  const workers: FakeWorker[] = [];
  const client = new DepthClient({
    modelBaseUrl: 'https://fabposer.local/index.html',
    workerFactory: () => {
      const w = new FakeWorker();
      workers.push(w);
      return w as unknown as Worker;
    },
    ...extra,
  });
  return { client, workers };
}

const tick = () => new Promise((r) => setTimeout(r, 5));

describe('DepthClient v3 worker lifecycle', () => {
  it('performs init handshake, sends generation-tagged run request with pinned artifacts', async () => {
    const { client, workers } = makeClient();
    const progress: string[] = [];
    const handle = client.start(
      { rgba: new Uint8Array(16), width: 2, height: 2, modelId: 'da2-vits-fp16', inputSize: 512, fallbackModelId: 'da2-vits-quant' },
      (p) => progress.push(p.stage),
    );
    await tick();
    expect(workers.length).toBe(1);
    expect(workers[0].posted[0]).toMatchObject({ type: 'init', protocol: 3, generation: 1 });
    const req = workers[0].runs[0] as {
      protocol: number;
      generation: number;
      family: string;
      precision: string;
      preferWebgpu: boolean;
      primary: { url: string; sha256: string }[];
      fallback: { url: string; sha256: string }[];
    };
    expect(req.protocol).toBe(3);
    expect(req.generation).toBe(1);
    expect(req.family).toBe('da2');
    expect(req.precision).toBe('fp16');
    expect(req.preferWebgpu).toBe(true);
    expect(req.primary[0].url).toBe('https://fabposer.local/models/depthanythingv2_model_fp16.onnx');
    expect(req.primary[0].sha256).toBe(getModel('da2-vits-fp16')!.files[0].sha256);
    expect(req.fallback[0].sha256).toBe(getModel('da2-vits-quant')!.files[0].sha256);
    workers[0].emit({
      protocol: 3,
      type: 'progress',
      generation: 1,
      jobId: handle.jobId,
      stage: 'inference',
      fraction: 0.5,
      message: 'running',
    });
    workers[0].emit(fakeResult(handle.jobId, 1, 2, 2));
    const result = await handle.promise;
    expect(result.data[0]).toBe(120);
    expect(result.rawFloat.length).toBe(4);
    expect(progress).toEqual(['inference']);
    client.dispose();
  });

  it('ignores stale generations/jobs and cancels by terminating the worker', async () => {
    const { client, workers } = makeClient();
    const first = client.start(
      { rgba: new Uint8Array(4), width: 1, height: 1, modelId: 'da3-small-onnx', inputSize: 504 },
      () => undefined,
    );
    await tick();
    let settled = false;
    void first.promise.then(
      () => (settled = true),
      () => (settled = true),
    );
    workers[0].emit(fakeResult('stale-job', 1, 1, 1));
    await tick();
    expect(settled).toBe(false);
    client.cancelActive();
    await expect(first.promise).rejects.toBeInstanceOf(DepthJobCancelledError);
    expect(workers[0].terminated).toBe(true);
    const second = client.start(
      { rgba: new Uint8Array(4), width: 1, height: 1, modelId: 'da2-vits-quant', inputSize: 512 },
      () => undefined,
    );
    await tick();
    expect(workers.length).toBe(2);
    expect(workers[1].posted[0]).toMatchObject({ type: 'init', generation: 2 });
    expect((workers[1].runs[0] as { precision: string }).precision).toBe('int8-dynamic');
    // Old worker events (even with matching job id) and wrong generation events are dropped.
    workers[0].emit(fakeResult(second.jobId, 2, 1, 1));
    workers[1].emit(fakeResult(second.jobId, 1, 1, 1));
    let secondSettled = false;
    void second.promise.then(
      () => (secondSettled = true),
      () => (secondSettled = true),
    );
    await tick();
    expect(secondSettled).toBe(false);
    workers[1].emit(fakeResult(second.jobId, 2, 1, 1));
    await expect(second.promise).resolves.toMatchObject({ width: 1, height: 1 });
    client.dispose();
  });

  it('restarts the worker after fatal errors, keeps the session on recoverable errors and restarts on timeout', async () => {
    const { client, workers } = makeClient({ timeoutMs: 40 });
    const j1 = client.start({ rgba: new Uint8Array(4), width: 1, height: 1, modelId: 'da2-vits-quant', inputSize: 512 }, () => undefined);
    await tick();
    workers[0].emit({
      protocol: 3,
      type: 'error',
      generation: 1,
      jobId: j1.jobId,
      code: 'inference-failed',
      message: 'provider crashed',
      fatal: true,
    });
    await expect(j1.promise).rejects.toMatchObject({ fatal: true, code: 'inference-failed' });
    expect(workers[0].terminated).toBe(true);
    // Recoverable invalid-output keeps the healthy worker/session alive.
    const j2 = client.start({ rgba: new Uint8Array(4), width: 1, height: 1, modelId: 'da2-vits-quant', inputSize: 512 }, () => undefined);
    await tick();
    expect(workers.length).toBe(2);
    workers[1].emit({
      protocol: 3,
      type: 'error',
      generation: 2,
      jobId: j2.jobId,
      code: 'invalid-output',
      message: 'bad output',
      fatal: false,
    });
    await expect(j2.promise).rejects.toMatchObject({ fatal: false, code: 'invalid-output' });
    expect(workers[1].terminated).toBe(false);
    // Subsequent valid request reuses the same worker and generation.
    const j3 = client.start({ rgba: new Uint8Array(4), width: 1, height: 1, modelId: 'da2-vits-quant', inputSize: 512 }, () => undefined);
    await tick();
    expect(workers.length).toBe(2);
    workers[1].emit(fakeResult(j3.jobId, 2, 1, 1));
    await expect(j3.promise).resolves.toMatchObject({ width: 1, height: 1 });
    // Timeout rejects and terminates/restarts the worker.
    const j4 = client.start({ rgba: new Uint8Array(4), width: 1, height: 1, modelId: 'da2-vits-quant', inputSize: 512 }, () => undefined);
    await tick();
    await expect(j4.promise).rejects.toMatchObject({ code: 'timeout' });
    expect(workers[1].terminated).toBe(true);
    client.dispose();
  });

  it('times out init handshake, terminates the worker and creates a fresh generation on the next job', async () => {
    const workers: FakeWorker[] = [];
    let silentFirst = true;
    const client = new DepthClient({
      initTimeoutMs: 25,
      workerFactory: () => {
        const w = new FakeWorker();
        if (silentFirst) {
          silentFirst = false;
          w.postMessage = (msg: unknown) => {
            w.posted.push(msg as Record<string, unknown>);
            // never reply ready
          };
        }
        workers.push(w);
        return w as unknown as Worker;
      },
    });
    const first = client.start(
      { rgba: new Uint8Array(4), width: 1, height: 1, modelId: 'da2-vits-quant', inputSize: 512 },
      () => undefined,
    );
    await expect(first.promise).rejects.toMatchObject({ code: 'inference-failed', fatal: true });
    expect(workers[0].terminated).toBe(true);
    const second = client.start(
      { rgba: new Uint8Array(4), width: 1, height: 1, modelId: 'da2-vits-quant', inputSize: 512 },
      () => undefined,
    );
    await tick();
    expect(workers.length).toBe(2);
    expect(workers[1].posted[0]).toMatchObject({ type: 'init', generation: 2 });
    workers[1].emit(fakeResult(second.jobId, 2, 1, 1));
    await expect(second.promise).resolves.toMatchObject({ width: 1, height: 1 });
    client.dispose();
  });

  it('rejects unknown models and resolves DA3 external-data artifacts', async () => {
    const { client } = makeClient();
    const bad = client.start({ rgba: new Uint8Array(4), width: 1, height: 1, modelId: 'nope', inputSize: 504 }, () => undefined);
    await expect(bad.promise).rejects.toMatchObject({ code: 'model-invalid' });
    const da3 = getModel('da3-small-onnx')!;
    const arts = artifactsForModel(da3, 'https://fabposer.local/index.html');
    expect(arts.map((a) => a.file)).toEqual(['model.onnx', 'model.onnx_data']);
    expect(arts.map((a) => a.role)).toEqual(['model', 'external-data']);
    expect(arts[1].externalPath).toBe('model.onnx_data');
    expect(arts.every((a) => a.url.startsWith('https://fabposer.local/models/'))).toBe(true);
    const da2 = getModel('da2-vits-fp16')!;
    expect(artifactsForModel(da2, 'https://fabposer-models.local/')[0].url).toBe(
      'https://fabposer-models.local/depthanythingv2_model_fp16.onnx',
    );
    client.dispose();
  });
});
