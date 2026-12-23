// v0.9.2 installer staging negative-path qualification:
// - a build failure after staging starts removes only its own target artifact
//   and leaves no ambiguous variant artifact, stage or compile directory;
// - unrelated existing release artifacts stay byte-identical;
// - failure does not publish evidence claiming success.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { computeInstallerStageId } from './lib/stage-id.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const arg = (name, fallback = '') => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : fallback;
};
const evidencePath = resolve(root, arg('evidence', join('docs', 'evidence', 'v092-installer-staging-negative.json')));
const suffix = '-negative-stage-test';
const stageId = computeInstallerStageId({ version: '0.9.2', webview2Mode: 'online', artifactSuffix: suffix });
const artifactPath = join(root, 'dist', 'installer', `FabPoser-Setup-0.9.2${suffix}-x64.exe`);
const stageDir = join(root, 'tests', 'e2e-output', 'installer', 'stages', stageId);
const buildDir = join(root, 'tests', 'e2e-output', 'installer', 'artifacts', stageId);
const failureEvidence = join(root, 'tests', 'e2e-output', 'v092-staging-negative-failure-evidence.json');
const existingOnline = join(root, 'dist', 'installer', 'FabPoser-Setup-0.9.2-x64.exe');
const existingOffline = join(root, 'dist', 'installer', 'FabPoser-Setup-0.9.2-offline-x64.exe');
const sha = (path) => createHash('sha256').update(readFileSync(path)).digest('hex');
const sanitize = (text) =>
  String(text || '')
    .split(root)
    .join('<repo>')
    .replace(/[A-Za-z]:\\Users\\[^\\\s"']+/gi, '<user>')
    .replace(/[A-Za-z]:\/Users\/[^/\s"']+/gi, '<user>');

const checks = [];
const check = (name, pass, detail = '') => {
  checks.push({ name, pass: Boolean(pass), detail: sanitize(String(detail)).slice(0, 500) });
  console.log(`${pass ? 'ok  ' : 'FAIL'} ${name}${detail ? ' - ' + sanitize(String(detail)).slice(0, 220) : ''}`);
  if (!pass) throw new Error(`CHECK FAILED: ${name} ${detail}`);
};
const evidence = {
  schemaVersion: 1,
  kind: 'fabposer-v092-installer-staging-negative',
  startedAt: new Date().toISOString(),
  scopeNote:
    'Real build-installer invocation with an intentionally unavailable dotnet executable after staging cleanup began. Exercises local failure cleanup/isolation only; not a production signing or clean-VM test.',
  checks,
  observed: {},
};
try {
  rmSync(artifactPath, { force: true });
  rmSync(stageDir, { recursive: true, force: true });
  rmSync(buildDir, { recursive: true, force: true });
  rmSync(failureEvidence, { force: true });
  writeFileSync(failureEvidence, 'stale evidence from an earlier successful build must be removed');
  mkdirSync(dirname(artifactPath), { recursive: true });
  mkdirSync(stageDir, { recursive: true });
  mkdirSync(buildDir, { recursive: true });
  writeFileSync(artifactPath, 'stale ambiguous variant artifact must be removed');
  writeFileSync(join(stageDir, 'stale.txt'), 'stale stage');
  writeFileSync(join(buildDir, 'stale.txt'), 'stale build dir');
  const beforeOnline = existsSync(existingOnline) ? sha(existingOnline) : null;
  const beforeOffline = existsSync(existingOffline) ? sha(existingOffline) : null;
  evidence.observed.unrelatedArtifactsBefore = { online: beforeOnline, offline: beforeOffline };

  const result = spawnSync(
    process.execPath,
    [
      join(root, 'scripts', 'build-installer.mjs'),
      '--skip-build',
      '--unsigned-development',
      `--artifact-suffix=${suffix}`,
      `--evidence=${failureEvidence}`,
    ],
    {
      cwd: root,
      encoding: 'utf8',
      timeout: 120000,
      env: { ...process.env, PATH: 'C:\\Windows\\System32' },
    },
  );
  evidence.observed.exit = result.status;
  evidence.observed.stderrTail = sanitize(result.stderr || '').slice(-1200);
  evidence.observed.stdoutTail = sanitize(result.stdout || '').slice(-600);
  check(
    'staging build with unavailable dotnet exits non-zero and reports failure',
    result.status !== 0 && /dotnet|ENOENT|failed/i.test(`${result.stderr || ''}\n${result.stdout || ''}`),
    `exit=${result.status}`,
  );
  check(
    'failed staging build removes its own stale artifact, stage and compile directory',
    !existsSync(artifactPath) && !existsSync(stageDir) && !existsSync(buildDir),
    `artifact=${existsSync(artifactPath)} stage=${existsSync(stageDir)} buildDir=${existsSync(buildDir)}`,
  );
  check(
    'failed staging build removes stale success evidence from the same variant',
    !existsSync(failureEvidence),
    `staleEvidenceExists=${existsSync(failureEvidence)}`,
  );
  const afterOnline = existsSync(existingOnline) ? sha(existingOnline) : null;
  const afterOffline = existsSync(existingOffline) ? sha(existingOffline) : null;
  evidence.observed.unrelatedArtifactsAfter = { online: afterOnline, offline: afterOffline };
  check(
    'unrelated existing release artifacts remain byte-identical across the failed variant build',
    beforeOnline === afterOnline && beforeOffline === afterOffline,
    `onlineSame=${beforeOnline === afterOnline} offlineSame=${beforeOffline === afterOffline}`,
  );
  evidence.finishedAt = new Date().toISOString();
  evidence.summary = { total: checks.length, passed: checks.filter((c) => c.pass).length };
  mkdirSync(dirname(evidencePath), { recursive: true });
  writeFileSync(evidencePath, JSON.stringify(evidence, null, 2) + '\n');
  console.log(`installer staging negative checks passed ${evidence.summary.passed}/${evidence.summary.total}; evidence ${evidencePath}`);
} catch (error) {
  rmSync(artifactPath, { force: true });
  rmSync(stageDir, { recursive: true, force: true });
  rmSync(buildDir, { recursive: true, force: true });
  evidence.finishedAt = new Date().toISOString();
  evidence.error = sanitize(error instanceof Error ? (error.stack ?? error.message) : String(error)).slice(0, 3000);
  evidence.summary = { total: checks.length, passed: checks.filter((c) => c.pass).length };
  mkdirSync(dirname(evidencePath), { recursive: true });
  writeFileSync(evidencePath, JSON.stringify(evidence, null, 2) + '\n');
  console.error(`INSTALLER STAGING NEGATIVE FAILED: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
