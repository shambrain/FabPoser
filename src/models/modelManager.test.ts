import { describe, expect, it } from 'vitest';
import { getModel } from './registry';
import {
  MODEL_DISK_HEADROOM_BYTES,
  formatModelBytes,
  modelDiskRequirementBytes,
  modelDownloadPreflight,
  modelInstallState,
} from './modelManager';

describe('model manager policy', () => {
  it('sums pinned file sizes and formats disk estimates', () => {
    const da3 = getModel('da3-small-onnx')!;
    expect(modelDiskRequirementBytes(da3)).toBe(104702464 + 640691);
    expect(formatModelBytes(104702464)).toBe('99.9 MB');
    expect(formatModelBytes(2 * 1024 ** 3)).toBe('2.00 GB');
  });

  it('reports installed, downloadable, excluded and unavailable states', () => {
    const da2 = getModel('da2-vits-quant')!;
    expect(modelInstallState(da2, {})).toBe('downloadable');
    expect(modelInstallState(da2, { 'da2-vits-quant': true })).toBe('installed');
    expect(modelInstallState(getModel('seethrough-marigold-depth')!, {})).toBe('excluded');
    const unavailable = { ...da2, id: 'unavailable-no-files', evaluationStatus: 'integrated' as const, files: [] };
    expect(modelInstallState(unavailable, {})).toBe('unavailable');
  });

  it('requires explicit desktop host, online state and disk headroom before a download', () => {
    const model = getModel('da3-small-onnx')!;
    const required = modelDiskRequirementBytes(model);
    expect(
      modelDownloadPreflight(model, {
        nativeHost: false,
        online: true,
        freeDiskBytes: required * 2,
      }),
    ).toMatchObject({ ok: false, code: 'browser-only' });
    expect(
      modelDownloadPreflight(model, {
        nativeHost: true,
        online: false,
        freeDiskBytes: required * 2,
      }),
    ).toMatchObject({ ok: false, code: 'offline' });
    expect(
      modelDownloadPreflight(model, {
        nativeHost: true,
        online: true,
        freeDiskBytes: required + MODEL_DISK_HEADROOM_BYTES - 1,
      }),
    ).toMatchObject({ ok: false, code: 'insufficient-disk' });
    expect(
      modelDownloadPreflight(model, {
        nativeHost: true,
        online: true,
        freeDiskBytes: required + MODEL_DISK_HEADROOM_BYTES,
      }),
    ).toEqual({ ok: true });
    expect(
      modelDownloadPreflight(getModel('seethrough-marigold-depth')!, {
        nativeHost: true,
        online: true,
        freeDiskBytes: 100 * 1024 ** 3,
      }),
    ).toMatchObject({ ok: false, code: 'excluded' });
  });
});
