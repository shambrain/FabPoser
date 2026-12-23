import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

export const STAGE_MANIFEST_SCHEMA_VERSION = 1;

export function walkStageFiles(root) {
  const out = [];
  const visit = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) visit(full);
      else if (entry.isFile()) out.push(full);
    }
  };
  if (!existsSync(root)) return out;
  visit(root);
  return out.sort((a, b) => relative(root, a).replace(/\\/g, '/').localeCompare(relative(root, b).replace(/\\/g, '/')));
}

export function computeStageManifest(root) {
  const files = walkStageFiles(root);
  const manifest = files.map((full) => {
    const bytes = statSync(full).size;
    const sha256 = createHash('sha256').update(readFileSync(full)).digest('hex');
    return { path: relative(root, full).replace(/\\/g, '/'), bytes, sha256 };
  });
  const hash = createHash('sha256');
  let totalBytes = 0;
  for (const entry of manifest) {
    hash.update(`${entry.path}\0${entry.bytes}\0${entry.sha256}\n`);
    totalBytes += entry.bytes;
  }
  return {
    schemaVersion: STAGE_MANIFEST_SCHEMA_VERSION,
    manifest,
    manifestSha256: hash.digest('hex'),
    fileCount: manifest.length,
    totalBytes,
  };
}

export function validateStageManifest(
  root,
  expectedManifest,
  expectedManifestSha256,
  expectedSchemaVersion = STAGE_MANIFEST_SCHEMA_VERSION,
) {
  const errors = [];
  if (expectedSchemaVersion !== STAGE_MANIFEST_SCHEMA_VERSION) {
    errors.push(`build evidence stage manifest schema version ${String(expectedSchemaVersion)} is unsupported`);
  }
  if (!Array.isArray(expectedManifest) || expectedManifest.length === 0) {
    return { ok: false, errors: ['build evidence is missing the staged file manifest'] };
  }
  if (typeof expectedManifestSha256 !== 'string' || !/^[0-9a-f]{64}$/.test(expectedManifestSha256)) {
    return { ok: false, errors: ['build evidence is missing a valid staged manifest SHA-256'] };
  }
  const expectedByPath = new Map();
  const expectedPaths = [];
  for (const entry of expectedManifest) {
    if (!entry || typeof entry !== 'object') {
      errors.push('build evidence staged manifest contains a malformed entry');
      continue;
    }
    const { path, bytes, sha256 } = entry;
    const validPath =
      typeof path === 'string' &&
      path.length > 0 &&
      path.length <= 1024 &&
      !path.startsWith('/') &&
      !path.includes('\\') &&
      !path.includes(':') &&
      !path.includes('\0') &&
      path.split('/').every((segment) => segment.length > 0 && segment !== '.' && segment !== '..');
    if (!validPath) {
      errors.push(`build evidence staged manifest has an invalid path: ${String(path)}`);
      continue;
    }
    if (!Number.isInteger(bytes) || bytes < 0) {
      errors.push(`build evidence staged manifest has invalid bytes for ${path}`);
      continue;
    }
    if (typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(sha256)) {
      errors.push(`build evidence staged manifest has invalid SHA-256 for ${path}`);
      continue;
    }
    if (expectedByPath.has(path)) {
      errors.push(`build evidence staged manifest has a duplicate path: ${path}`);
      continue;
    }
    expectedByPath.set(path, { path, bytes, sha256 });
    expectedPaths.push(path);
  }
  const sortedPaths = [...expectedPaths].sort((a, b) => a.localeCompare(b));
  if (expectedPaths.some((path, index) => path !== sortedPaths[index])) {
    errors.push('build evidence staged manifest entries are not in deterministic sorted order');
  }
  const expectedHash = createHash('sha256');
  for (const path of expectedPaths) {
    const entry = expectedByPath.get(path);
    expectedHash.update(`${entry.path}\0${entry.bytes}\0${entry.sha256}\n`);
  }
  if (expectedHash.digest('hex') !== expectedManifestSha256) {
    errors.push('build evidence manifest SHA-256 does not match its manifest entries');
  }
  if (!existsSync(root)) {
    return { ok: false, errors: [...errors, 'staged directory is missing'] };
  }
  const actual = computeStageManifest(root);
  const actualByPath = new Map(actual.manifest.map((entry) => [entry.path, entry]));
  for (const [path, expected] of expectedByPath) {
    const observed = actualByPath.get(path);
    if (!observed) {
      errors.push(`staged file is missing: ${path}`);
      continue;
    }
    if (observed.bytes !== expected.bytes) errors.push(`staged file size changed: ${path}`);
    else if (observed.sha256 !== expected.sha256) errors.push(`staged file content changed: ${path}`);
  }
  for (const path of actualByPath.keys()) {
    if (!expectedByPath.has(path)) errors.push(`unexpected staged file: ${path}`);
  }
  if (actual.manifestSha256 !== expectedManifestSha256) {
    errors.push('staged manifest SHA-256 does not match build evidence');
  }
  return { ok: errors.length === 0, errors, actual };
}
