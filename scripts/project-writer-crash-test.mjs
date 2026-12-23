// Runs the dedicated native ProjectFileWriter failure/crash/cleanup harness
// (real C# writer copied from desktop/FabPoser.Desktop/ProjectFileWriter.cs).
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const csproj = join(root, 'desktop', 'FabPoser.Desktop.ProjectWriterTests', 'FabPoser.Desktop.ProjectWriterTests.csproj');
const argv = process.argv.slice(2);
const evIndex = argv.indexOf('--evidence');
const evidence =
  evIndex >= 0 && argv[evIndex + 1] ? argv[evIndex + 1] : join(root, 'docs', 'evidence', 'v091-project-writer-recovery.json');
const build = spawnSync('dotnet', ['build', csproj, '-c', 'Release'], { encoding: 'utf8' });
if (build.status !== 0) {
  console.error(build.stdout);
  console.error(build.stderr);
  process.exit(build.status ?? 1);
}
const exe = join(
  root,
  'desktop',
  'FabPoser.Desktop.ProjectWriterTests',
  'bin',
  'Release',
  'net10.0-windows',
  'FabPoser.Desktop.ProjectWriterTests.exe',
);
const run = spawnSync(exe, ['--output', evidence], { encoding: 'utf8', timeout: 180000 });
process.stdout.write(run.stdout || '');
process.stderr.write(run.stderr || '');
if (run.status !== 0) {
  console.error(`project writer harness failed exit=${run.status}`);
  process.exit(run.status ?? 1);
}
const doc = JSON.parse(readFileSync(evidence, 'utf8'));
mkdirSync(dirname(evidence), { recursive: true });
writeFileSync(evidence, JSON.stringify(doc, null, 2) + '\n');
console.log(`project writer recovery checks passed ${doc.passed}/${doc.passed + doc.failed}`);
