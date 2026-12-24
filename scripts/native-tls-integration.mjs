// Native Windows TLS transport integration tests.
// Generates controlled test certificates, starts local HTTPS servers with
// correct/wrong-host/expired/untrusted certificates, and runs the actual C#
// NativeTlsTransport + ProjectFileWriter code used by the desktop host.
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import https from 'node:https';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const work = mkdtempSync(join(tmpdir(), 'fabposer-native-tls-'));
const certResult = spawnSync(
  process.env.PYTHON || 'python',
  [join(root, 'scripts', 'make-tls-test-chain.py'), '--out-dir', join(work, 'certs')],
  {
    encoding: 'utf8',
  },
);
if (certResult.status !== 0) {
  console.error(certResult.stderr || certResult.stdout);
  process.exit(1);
}
const certs = JSON.parse(certResult.stdout.trim());
const servers = [];
function startServer(certPath, keyPath, handler) {
  const server = https.createServer({ cert: readFileSync(certPath), key: readFileSync(keyPath) }, handler);
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}
const health = (req, res) => {
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end('{"ok":true}');
};
try {
  const main = await startServer(join(certs.dir, 'leaf.pem'), join(certs.dir, 'leaf.key'), (req, res) => {
    if (req.url === '/v1/health') return health(req, res);
    if (req.url === '/v1/auth-check') {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end('');
      return;
    }
    if (req.url === '/v1/large') {
      res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
      res.end(Buffer.alloc(5000, 7));
      return;
    }
    if (req.url === '/v1/slow') {
      const timer = setTimeout(() => health(req, res), 5000);
      req.on('close', () => clearTimeout(timer));
      return;
    }
    if (req.url === '/v1/redirect') {
      res.writeHead(302, { Location: '/v1/health' });
      res.end();
      return;
    }
    if (req.url === '/v1/echo' && req.method === 'POST') {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        const body = Buffer.concat(chunks);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            bytes: body.length,
            authorized: req.headers.authorization === 'Bearer test-secret-token',
            profile: req.headers['x-fabposer-profile'] ?? null,
            endpointId: req.headers['x-fabposer-endpoint-id'] ?? null,
            jobId: req.headers['x-fabposer-job-id'] ?? null,
            requestId: req.headers['x-fabposer-request-id'] ?? null,
            timestamp: req.headers['x-fabposer-timestamp'] ?? null,
          }),
        );
      });
      return;
    }
    res.writeHead(404);
    res.end();
  });
  const wrong = await startServer(certs.wrongHost.cert, certs.wrongHost.key, health);
  const expired = await startServer(certs.expired.cert, certs.expired.key, health);
  const untrusted = await startServer(certs.untrusted.cert, certs.untrusted.key, health);
  servers.push(main, wrong, expired, untrusted);
  const url = (s) => `https://127.0.0.1:${s.address().port}`;
  const outPath = join(root, 'docs', 'evidence', 'v080-native-tls-validation.json');
  const run = spawn(
    'dotnet',
    [
      'run',
      '--project',
      join(root, 'desktop', 'FabPoser.Desktop.NativeTlsTests', 'FabPoser.Desktop.NativeTlsTests.csproj'),
      '-c',
      'Release',
      '--',
      '--base-url',
      url(main),
      '--wrong-host-url',
      url(wrong),
      '--expired-url',
      url(expired),
      '--untrusted-url',
      url(untrusted),
      '--ca-pem',
      certs.caPem,
      '--pin',
      certs.pin,
      '--output',
      outPath,
    ],
    { cwd: root, stdio: 'inherit' },
  );
  const code = await new Promise((resolve) => run.on('exit', resolve));
  if (code !== 0) process.exitCode = 1;
  else console.log('native TLS integration tests passed; evidence:', outPath);
} finally {
  for (const s of servers) s.close();
  // Keep certificate files only for the duration of the test.
  try {
    rmSync(work, { recursive: true, force: true });
  } catch {}
}
