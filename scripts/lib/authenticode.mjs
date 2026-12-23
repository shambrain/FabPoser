import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Inspect Authenticode signatures for a bounded list of PE files in one
 * PowerShell invocation. Returns records with status, signer subject/thumbprint
 * and timestamp certificate metadata. Read-only.
 */
export function scanAuthenticode(paths, options = {}) {
  if (!Array.isArray(paths) || paths.length === 0) return [];
  const spawn = options.spawnSyncFn ?? spawnSync;
  const work = mkdtempSync(join(tmpdir(), 'fabposer-auth-scan-'));
  try {
    const listPath = join(work, 'paths.json');
    writeFileSync(listPath, JSON.stringify(paths), 'utf8');
    const ps1 = join(dirname(fileURLToPath(import.meta.url)), 'authenticode-scan.ps1');
    const result = spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ps1, listPath], {
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      timeout: options.timeoutMs ?? 180000,
      windowsHide: true,
    });
    if (result.status !== 0) {
      throw new Error(`Authenticode scan failed (${result.status}): ${String(result.stderr || result.stdout || '').slice(0, 500)}`);
    }
    const text = String(result.stdout || '').trim();
    if (!text) throw new Error('Authenticode scan returned no output.');
    const parsed = JSON.parse(text);
    const rows = Array.isArray(parsed) ? parsed : [parsed];
    const byPath = new Map(rows.map((row) => [String(row.path), row]));
    return paths.map((p) => {
      const row = byPath.get(p);
      if (!row) throw new Error('Authenticode scan did not return a record for a requested file.');
      return {
        path: p,
        status: String(row.status || 'Unknown'),
        statusMessage: String(row.statusMessage || ''),
        subject: String(row.subject || ''),
        thumbprint: String(row.thumbprint || ''),
        timestampSubject: String(row.timestampSubject || ''),
        timestampThumbprint: String(row.timestampThumbprint || ''),
        fileVersion: String(row.fileVersion || ''),
        productVersion: String(row.productVersion || ''),
      };
    });
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
