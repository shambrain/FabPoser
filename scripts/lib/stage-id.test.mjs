import { describe, expect, it } from 'vitest';
import { computeInstallerStageId } from './stage-id.mjs';

describe('installer stage id isolation', () => {
  it('separates online, offline and custom variants deterministically', () => {
    expect(computeInstallerStageId({ version: '0.9.2', webview2Mode: 'online' })).toBe('0.9.2-online');
    expect(computeInstallerStageId({ version: '0.9.2', webview2Mode: 'offline', artifactSuffix: '-offline' })).toBe('0.9.2-offline');
    expect(computeInstallerStageId({ version: '0.9.2', webview2Mode: 'online', artifactSuffix: '-signing-test' })).toMatch(
      /^0\.9\.2-online-signing-test-[0-9a-f]{8}$/,
    );
    expect(computeInstallerStageId({ version: '0.9.2', webview2Mode: 'offline', artifactSuffix: '-custom' })).toMatch(
      /^0\.9\.2-offline-custom-[0-9a-f]{8}$/,
    );
    expect(computeInstallerStageId({ version: '0.9.2', webview2Mode: 'online', artifactSuffix: ' evil/path ' })).toMatch(
      /^0\.9\.2-online-evil-path-[0-9a-f]{8}$/,
    );
    const aliases = ['foo', '-foo', 'foo+bar', 'foo-bar', 'Foo'].map((artifactSuffix) =>
      computeInstallerStageId({ version: '0.9.2', webview2Mode: 'online', artifactSuffix }),
    );
    expect(new Set(aliases).size).toBe(aliases.length);
  });

  it('rejects invalid versions, modes and overlong stage ids', () => {
    expect(() => computeInstallerStageId({ version: '../0.9.2', webview2Mode: 'online' })).toThrow(/version/i);
    expect(() => computeInstallerStageId({ version: '0.9.2', webview2Mode: 'hybrid' })).toThrow(/WebView2/i);
    expect(() => computeInstallerStageId({ version: '0.9.2', webview2Mode: 'online', artifactSuffix: '-' + 'x'.repeat(100) })).toThrow(
      /stage id/i,
    );
  });
});
