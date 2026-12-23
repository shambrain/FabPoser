import { describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { computeStageManifest, validateStageManifest } from './stage-manifest.mjs';

describe('stage manifest binding', () => {
  it('produces a deterministic sorted manifest and detects modified, missing and extra files', () => {
    const root = mkdtempSync(join(tmpdir(), 'fabposer-stage-manifest-'));
    try {
      mkdirSync(join(root, 'app', 'web'), { recursive: true });
      writeFileSync(join(root, 'app', 'FabPoser.Desktop.exe'), 'exe');
      writeFileSync(join(root, 'app', 'web', 'index.html'), '<html/>');
      const first = computeStageManifest(root);
      const second = computeStageManifest(root);
      expect(first.manifest).toEqual(second.manifest);
      expect(first.manifest.map((entry) => entry.path)).toEqual(['app/FabPoser.Desktop.exe', 'app/web/index.html']);
      expect(first.manifestSha256).toMatch(/^[0-9a-f]{64}$/);
      expect(validateStageManifest(root, first.manifest, first.manifestSha256).ok).toBe(true);
      expect(validateStageManifest(root, first.manifest, '0'.repeat(64)).errors.some((e) => /manifest SHA-256/i.test(e))).toBe(true);
      expect(validateStageManifest(root, first.manifest, 'short').errors.some((e) => /valid staged manifest SHA-256/i.test(e))).toBe(true);
      expect(validateStageManifest(root, [], first.manifestSha256).errors.some((e) => /missing the staged file manifest/i.test(e))).toBe(
        true,
      );
      expect(validateStageManifest(root, first.manifest, first.manifestSha256, 2).errors.some((e) => /schema version/i.test(e))).toBe(true);
      expect(
        validateStageManifest(root, [...first.manifest, first.manifest[0]], first.manifestSha256).errors.some((e) =>
          /duplicate path/i.test(e),
        ),
      ).toBe(true);
      expect(
        validateStageManifest(root, [...first.manifest].reverse(), first.manifestSha256).errors.some((e) => /sorted order/i.test(e)),
      ).toBe(true);

      writeFileSync(join(root, 'app', 'web', 'index.html'), '<html>changed</html>');
      expect(validateStageManifest(root, first.manifest, first.manifestSha256).errors.some((e) => /changed/.test(e))).toBe(true);
      writeFileSync(join(root, 'app', 'web', 'index.html'), '<html/>');
      writeFileSync(join(root, 'extra.txt'), 'extra');
      expect(validateStageManifest(root, first.manifest, first.manifestSha256).errors.some((e) => /extra/.test(e))).toBe(true);
      rmSync(join(root, 'extra.txt'));
      rmSync(join(root, 'app', 'web', 'index.html'));
      expect(validateStageManifest(root, first.manifest, first.manifestSha256).errors.some((e) => /missing/.test(e))).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
