// Release signing policy shared by the installer builder and release:verify.
// Credentials never live here: Artifact Signing uses an external dlib + metadata
// file (no secrets), cert-store uses a certificate installed in the Windows
// certificate store (e.g. from a hardware token/HSM/managed deployment).
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

export const SIGNING_MODES = ['artifact-signing', 'cert-store'];
// SignTool rejects the HTTPS form of Microsoft's ACS timestamp endpoint
// (verified with Windows SDK 10.0.26100 signtool: "Invalid Timestamp URL").
// This exact Microsoft endpoint is the only permitted HTTP exception; all
// operator overrides must use HTTPS.
export const DEFAULT_TIMESTAMP_URL = 'http://timestamp.acs.microsoft.com';
const MICROSOFT_TIMESTAMP_EXCEPTION = 'http://timestamp.acs.microsoft.com';
const THUMBPRINT_RE = /^[0-9a-f]{40}$/i;
const SHA256_RE = /^[0-9a-f]{64}$/i;
const SAFE_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9-]{1,99}$/;
const OUR_PE_RE = /^(?:FabPoser\.Desktop\.(?:exe|dll)|FabPoser-Setup-[A-Za-z0-9._-]+\.exe|unins\d+\.exe)$/i;

export class SigningConfigError extends Error {
  constructor(message) {
    super(message);
    this.name = 'SigningConfigError';
  }
}

export function defaultFindSigntool(env = process.env) {
  const direct = env.FABPOSER_SIGNTOOL_PATH;
  if (direct && existsSync(direct)) return direct;
  const base = join(env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Windows Kits', '10', 'bin');
  if (!existsSync(base)) return null;
  const versions = readdirSync(base, { withFileTypes: true })
    .filter((e) => e.isDirectory() && /^\d+\.\d+\.\d+\.\d+$/.test(e.name))
    .map((e) => e.name)
    .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  for (const version of versions) {
    const candidate = join(base, version, 'x64', 'signtool.exe');
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

function requireEnv(env, name) {
  const value = String(env[name] ?? '').trim();
  if (!value) throw new SigningConfigError(`${name} is required for this signing mode.`);
  return value;
}

function validateTimestampUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new SigningConfigError('FABPOSER_SIGN_TIMESTAMP_URL must be a valid RFC 3161 timestamp URL.');
  }
  if (url.protocol === 'http:' && !(url.hostname === 'timestamp.acs.microsoft.com' && (url.pathname === '/' || url.pathname === ''))) {
    throw new SigningConfigError(
      'FABPOSER_SIGN_TIMESTAMP_URL must use HTTPS (except the exact Microsoft http://timestamp.acs.microsoft.com endpoint required by SignTool).',
    );
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new SigningConfigError('FABPOSER_SIGN_TIMESTAMP_URL must use HTTPS.');
  }
  if (url.username || url.password) {
    throw new SigningConfigError('FABPOSER_SIGN_TIMESTAMP_URL must not contain credentials.');
  }
  if (url.protocol === 'http:') return MICROSOFT_TIMESTAMP_EXCEPTION;
  return url.pathname === '/' && !url.search && !url.hash ? url.origin : url.href;
}

function readArtifactSigningMetadata(metadataPath, readFileSyncFn) {
  let raw;
  try {
    raw = readFileSyncFn(metadataPath, 'utf8');
  } catch (err) {
    throw new SigningConfigError(`Could not read Artifact Signing metadata file: ${err instanceof Error ? err.message : String(err)}`);
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new SigningConfigError('Artifact Signing metadata file is not valid JSON.');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new SigningConfigError('Artifact Signing metadata file must contain a JSON object.');
  }
  const allowed = new Set(['Endpoint', 'CodeSigningAccountName', 'CertificateProfileName', 'CorrelationId']);
  for (const key of Object.keys(parsed)) {
    if (!allowed.has(key))
      throw new SigningConfigError(`Unsupported metadata field "${key}" in Artifact Signing metadata; secrets do not belong in this file.`);
  }
  let endpoint;
  try {
    endpoint = new URL(String(parsed.Endpoint || ''));
  } catch {
    throw new SigningConfigError('Artifact Signing metadata Endpoint must be a valid URL.');
  }
  if (endpoint.protocol !== 'https:') throw new SigningConfigError('Artifact Signing metadata Endpoint must use HTTPS.');
  const account = String(parsed.CodeSigningAccountName || '').trim();
  const profile = String(parsed.CertificateProfileName || '').trim();
  if (!SAFE_NAME_RE.test(account)) throw new SigningConfigError('Artifact Signing metadata CodeSigningAccountName is invalid.');
  if (!SAFE_NAME_RE.test(profile)) throw new SigningConfigError('Artifact Signing metadata CertificateProfileName is invalid.');
  if (parsed.CorrelationId !== undefined) {
    if (
      typeof parsed.CorrelationId !== 'string' ||
      parsed.CorrelationId.length > 100 ||
      /[\u0000-\u001f\u007f]/.test(parsed.CorrelationId)
    ) {
      throw new SigningConfigError('Artifact Signing metadata CorrelationId is invalid.');
    }
  }
  return { endpoint: endpoint.href, accountName: account, profileName: profile };
}

export function readSigningConfig(env = process.env, deps = {}) {
  const exists = deps.existsSync ?? existsSync;
  const read = deps.readFileSync ?? readFileSync;
  const find = deps.findSigntool ?? defaultFindSigntool;
  const explicitUnsigned = String(env.FABPOSER_ALLOW_UNSIGNED_DEVELOPMENT ?? '') === '1';
  const mode = String(env.FABPOSER_SIGN_MODE ?? '')
    .trim()
    .toLowerCase();

  if (!mode) {
    if (explicitUnsigned) {
      return {
        mode: 'unsigned',
        explicitUnsigned: true,
        certificateKind: 'unsigned-development',
        reason: String(env.FABPOSER_UNSIGNED_REASON || '').trim() || 'explicit unsigned development build',
      };
    }
    throw new SigningConfigError(
      'Signing is required for production builds. Set FABPOSER_SIGN_MODE=artifact-signing or cert-store, or explicitly set FABPOSER_ALLOW_UNSIGNED_DEVELOPMENT=1 for an unsigned development build.',
    );
  }
  if (explicitUnsigned) {
    throw new SigningConfigError('FABPOSER_ALLOW_UNSIGNED_DEVELOPMENT cannot be combined with a signing mode.');
  }
  if (!SIGNING_MODES.includes(mode)) {
    throw new SigningConfigError(`FABPOSER_SIGN_MODE must be one of ${SIGNING_MODES.join(', ')}.`);
  }

  const signtoolPath = String(env.FABPOSER_SIGNTOOL_PATH ?? '').trim() || find(env);
  if (!signtoolPath || !exists(signtoolPath)) {
    throw new SigningConfigError('signtool.exe was not found. Install the Windows SDK or set FABPOSER_SIGNTOOL_PATH.');
  }
  const expectedSubject = requireEnv(env, 'FABPOSER_SIGN_EXPECTED_SUBJECT');
  const timestampUrl = validateTimestampUrl(String(env.FABPOSER_SIGN_TIMESTAMP_URL || DEFAULT_TIMESTAMP_URL).trim());

  if (mode === 'artifact-signing') {
    const dlibPath = requireEnv(env, 'FABPOSER_ARTIFACT_SIGNING_DLIB');
    const metadataPath = requireEnv(env, 'FABPOSER_ARTIFACT_SIGNING_METADATA');
    if (!exists(dlibPath)) throw new SigningConfigError('FABPOSER_ARTIFACT_SIGNING_DLIB does not exist.');
    if (!exists(metadataPath)) throw new SigningConfigError('FABPOSER_ARTIFACT_SIGNING_METADATA does not exist.');
    const metadata = readArtifactSigningMetadata(metadataPath, read);
    return {
      mode,
      certificateKind: 'production',
      signtoolPath,
      dlibPath,
      metadataPath,
      metadata,
      expectedSubject,
      timestampUrl,
    };
  }

  const thumbprint = requireEnv(env, 'FABPOSER_SIGN_CERT_THUMBPRINT').replace(/\s+/g, '').toUpperCase();
  if (!THUMBPRINT_RE.test(thumbprint)) {
    throw new SigningConfigError('FABPOSER_SIGN_CERT_THUMBPRINT must be a 40 hexadecimal SHA-1 certificate thumbprint.');
  }
  const store = String(env.FABPOSER_SIGN_STORE || 'CurrentUser').trim();
  if (store !== 'CurrentUser' && store !== 'LocalMachine') {
    throw new SigningConfigError('FABPOSER_SIGN_STORE must be CurrentUser or LocalMachine.');
  }
  return {
    mode,
    certificateKind: 'production',
    signtoolPath,
    thumbprint,
    store,
    expectedSubject,
    timestampUrl,
  };
}

export function buildSigntoolArgs(config, file, description = 'FabPoser') {
  if (!config || config.mode === 'unsigned') {
    throw new SigningConfigError('Cannot build signing arguments for an unsigned development build.');
  }
  if (!file || typeof file !== 'string') throw new SigningConfigError('A file path is required for signing.');
  assertNoControlChars(file, 'Signing file path');
  assertNoControlChars(description, 'Signing description');
  const base = ['sign', '/v', '/fd', 'SHA256', '/tr', config.timestampUrl, '/td', 'SHA256', '/d', description];
  if (config.mode === 'artifact-signing') {
    return [...base, '/dlib', config.dlibPath, '/dmdf', config.metadataPath, file];
  }
  return [...base, '/sha1', config.thumbprint, ...(config.store === 'LocalMachine' ? ['/sm'] : []), file];
}

function assertNoControlChars(value, label) {
  const s = String(value);
  if (/[\u0000-\u001f\u007f]/.test(s)) throw new SigningConfigError(`${label} contains control characters.`);
  return s;
}

function escapeInnoValue(value) {
  const s = assertNoControlChars(value, 'Signing command value');
  // Inno Setup uses $q/$f/$p/$$ sequences inside SignTool directives; double
  // literal dollar signs from user/config values so they cannot inject tokens.
  return s.replace(/\$/g, '$$$$');
}

export function buildInnoSignToolCommand(config) {
  if (!config || config.mode === 'unsigned') {
    throw new SigningConfigError('Inno Setup SignTool cannot be configured for an unsigned development build.');
  }
  const q = (s) => `$q${escapeInnoValue(s)}$q`;
  const parts = [
    q(config.signtoolPath),
    'sign',
    '/v',
    '/fd',
    'SHA256',
    '/tr',
    q(config.timestampUrl),
    '/td',
    'SHA256',
    '/d',
    q('FabPoser'),
  ];
  if (config.mode === 'artifact-signing') {
    parts.push('/dlib', q(config.dlibPath), '/dmdf', q(config.metadataPath), '$f');
  } else {
    parts.push('/sha1', escapeInnoValue(config.thumbprint));
    if (config.store === 'LocalMachine') parts.push('/sm');
    parts.push('$f');
  }
  const parameters = parts.join(' ');
  return {
    name: 'fabposer',
    // `parameters` uses Inno Setup's $q quote token and $f filename token; the
    // script writes it into a generated SignTool directive inside [Setup].
    parameters,
    command: parameters.replace(/\$q/g, '"'),
  };
}

export function isOurArtifactPath(path) {
  const base =
    String(path || '')
      .replace(/\\/g, '/')
      .split('/')
      .pop() || '';
  return OUR_PE_RE.test(base);
}

function normalizeSubject(subject) {
  return String(subject || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function isMicrosoftSubject(subject) {
  return /\bo=microsoft corporation\b/i.test(String(subject || ''));
}

function isUntrustedChainMessage(message) {
  return /not trusted|untrusted|root certificate|chain processed/i.test(String(message || ''));
}

export function evaluatePeSignature(record, config, options = {}) {
  const path = String(record?.path || '');
  const status = String(record?.status || '');
  const subject = String(record?.subject || '');
  const thumbprint = String(record?.thumbprint || '').toUpperCase();
  const timestampSubject = String(record?.timestampSubject || '');
  const our = isOurArtifactPath(path);

  if (config?.mode === 'unsigned') {
    if (our) {
      const ok = status === 'NotSigned';
      return {
        ok,
        role: 'unsigned-development',
        productionReady: false,
        certificateKind: 'unsigned-development',
        reason: ok ? 'unsigned development build (explicit)' : `expected unsigned development artifact, found ${status || 'unknown'}`,
      };
    }
    const msOk = status === 'Valid' && isMicrosoftSubject(subject);
    return {
      ok: msOk,
      role: 'microsoft-runtime',
      productionReady: false,
      certificateKind: 'microsoft',
      reason: msOk
        ? 'Microsoft-signed runtime binary'
        : `Microsoft runtime binary is not validly Microsoft-signed (${status || 'unknown'})`,
    };
  }

  if (!our) {
    const msOk = status === 'Valid' && isMicrosoftSubject(subject);
    return {
      ok: msOk,
      role: 'microsoft-runtime',
      productionReady: msOk,
      certificateKind: 'microsoft',
      reason: msOk ? 'Microsoft-signed runtime binary' : `expected Valid Microsoft signature, found ${status || 'unknown'} ${subject}`,
    };
  }

  const subjectOk = normalizeSubject(subject) === normalizeSubject(config.expectedSubject);
  const thumbOk = !config.thumbprint || thumbprint === config.thumbprint;
  const timestampOk = Boolean(timestampSubject.trim());
  const devRequested = options.developmentCertificate === true;
  let statusOk = false;
  let certificateKind = config.certificateKind || 'production';
  if (status === 'Valid') {
    statusOk = true;
    certificateKind = devRequested ? 'development-test-trusted' : 'production';
  } else if (devRequested && status === 'UnknownError' && isUntrustedChainMessage(record.statusMessage)) {
    statusOk = true;
    certificateKind = 'development-test-untrusted';
  }
  const reasons = [];
  if (!subjectOk) reasons.push(`subject mismatch (expected ${config.expectedSubject})`);
  if (!thumbOk) reasons.push('certificate thumbprint mismatch');
  if (!timestampOk) reasons.push('missing RFC 3161 timestamp');
  if (!statusOk) reasons.push(`signature status ${status || 'unknown'} is not acceptable`);
  const ok = subjectOk && thumbOk && timestampOk && statusOk;
  return {
    ok,
    role: 'our-artifact',
    productionReady: ok && certificateKind === 'production',
    certificateKind,
    subjectOk,
    thumbOk,
    timestampOk,
    statusOk,
    reason: ok ? `signed by ${subject}` : reasons.join('; '),
  };
}

export function evaluateSignatureSet(records, config, options = {}) {
  const evaluated = records.map((record) => ({
    ...record,
    ...evaluatePeSignature(record, config, options),
  }));
  const failures = evaluated.filter((record) => !record.ok);
  const mode = config?.mode ?? 'unknown';
  const productionReady =
    failures.length === 0 &&
    mode !== 'unsigned' &&
    options.developmentCertificate !== true &&
    evaluated.some((r) => r.role === 'our-artifact');
  return {
    ok: failures.length === 0,
    productionReady,
    mode,
    certificateKind:
      options.developmentCertificate === true
        ? 'development-test-only-untrusted-self-signed'
        : mode === 'unsigned'
          ? 'unsigned-development'
          : 'production',
    records: evaluated,
    failures,
  };
}
