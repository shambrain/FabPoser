import { describe, expect, it } from 'vitest';
import {
  SigningConfigError,
  DEFAULT_TIMESTAMP_URL,
  buildInnoSignToolCommand,
  buildSigntoolArgs,
  evaluatePeSignature,
  evaluateSignatureSet,
  readSigningConfig,
} from './signing.mjs';

function deps(overrides = {}) {
  return {
    existsSync: () => true,
    readFileSync: () =>
      JSON.stringify({
        Endpoint: 'https://weu.codesigning.azure.net',
        CodeSigningAccountName: 'fabposer-signing',
        CertificateProfileName: 'fabposer-public',
      }),
    findSigntool: () => 'C:\\Program Files (x86)\\Windows Kits\\10\\bin\\10.0.26100.0\\x64\\signtool.exe',
    ...overrides,
  };
}

const artifactEnv = {
  FABPOSER_SIGN_MODE: 'artifact-signing',
  FABPOSER_ARTIFACT_SIGNING_DLIB: 'C:\\Tools\\Azure.CodeSigning.Dlib.dll',
  FABPOSER_ARTIFACT_SIGNING_METADATA: 'C:\\Tools\\metadata.json',
  FABPOSER_SIGN_EXPECTED_SUBJECT: 'CN=FabPoser, O=FabPoser',
};

const certEnv = {
  FABPOSER_SIGN_MODE: 'cert-store',
  FABPOSER_SIGN_CERT_THUMBPRINT: 'ab'.repeat(20),
  FABPOSER_SIGN_EXPECTED_SUBJECT: 'CN=FabPoser, O=FabPoser',
};

describe('release signing config', () => {
  it('fails closed when no signing config and no explicit unsigned development flag are provided', () => {
    expect(() => readSigningConfig({}, deps())).toThrow(SigningConfigError);
    expect(() => readSigningConfig({}, deps())).toThrow(/required for production builds/i);
  });

  it('accepts unsigned only with an explicit development flag and never combines it with a signing mode', () => {
    const cfg = readSigningConfig({ FABPOSER_ALLOW_UNSIGNED_DEVELOPMENT: '1' }, deps());
    expect(cfg).toMatchObject({ mode: 'unsigned', explicitUnsigned: true });
    expect(() => readSigningConfig({ ...certEnv, FABPOSER_ALLOW_UNSIGNED_DEVELOPMENT: '1' }, deps())).toThrow(/cannot be combined/i);
  });

  it('validates Artifact Signing metadata without accepting secret-like fields', () => {
    const cfg = readSigningConfig(artifactEnv, deps());
    expect(cfg).toMatchObject({
      mode: 'artifact-signing',
      dlibPath: 'C:\\Tools\\Azure.CodeSigning.Dlib.dll',
      metadataPath: 'C:\\Tools\\metadata.json',
      expectedSubject: 'CN=FabPoser, O=FabPoser',
      timestampUrl: DEFAULT_TIMESTAMP_URL,
    });
    expect(cfg.certificateKind).toBe('production');

    expect(() => readSigningConfig({ ...artifactEnv, FABPOSER_ARTIFACT_SIGNING_METADATA: '' }, deps())).toThrow(
      /FABPOSER_ARTIFACT_SIGNING_METADATA/,
    );
    const withSecret = deps({
      readFileSync: () =>
        JSON.stringify({
          Endpoint: 'https://weu.codesigning.azure.net',
          CodeSigningAccountName: 'fabposer-signing',
          CertificateProfileName: 'fabposer-public',
          ClientSecret: 'must-not-be-here',
        }),
    });
    expect(() => readSigningConfig(artifactEnv, withSecret)).toThrow(/unsupported metadata field/i);
    const httpEndpoint = deps({
      readFileSync: () =>
        JSON.stringify({
          Endpoint: 'http://weu.codesigning.azure.net',
          CodeSigningAccountName: 'fabposer-signing',
          CertificateProfileName: 'fabposer-public',
        }),
    });
    expect(() => readSigningConfig(artifactEnv, httpEndpoint)).toThrow(/HTTPS/i);
    expect(() => readSigningConfig({ ...artifactEnv, FABPOSER_SIGN_EXPECTED_SUBJECT: '' }, deps())).toThrow(
      /FABPOSER_SIGN_EXPECTED_SUBJECT/,
    );
    expect(() => readSigningConfig({ ...certEnv, FABPOSER_SIGN_TIMESTAMP_URL: 'http://timestamp.example.test' }, deps())).toThrow(/HTTPS/);
    const dollar = readSigningConfig(
      {
        ...certEnv,
        FABPOSER_SIGN_TIMESTAMP_URL: 'https://timestamp.example.test/$f$q',
        FABPOSER_SIGNTOOL_PATH: 'C:\\Tools\\$sign\\signtool.exe',
      },
      deps(),
    );
    const dollarInno = buildInnoSignToolCommand(dollar);
    expect(dollarInno.parameters).toContain('C:\\Tools\\$$sign\\signtool.exe');
    expect(dollarInno.parameters).toContain('https://timestamp.example.test/$$f$$q');
    expect(() => buildSigntoolArgs(dollar, 'bad\nfile.exe')).toThrow(/control characters/);
  });

  it('validates cert-store thumbprint/store and builds SHA-256 RFC3161 signtool arguments', () => {
    const cfg = readSigningConfig(certEnv, deps());
    expect(cfg).toMatchObject({
      mode: 'cert-store',
      thumbprint: 'AB'.repeat(20),
      store: 'CurrentUser',
      certificateKind: 'production',
    });
    const args = buildSigntoolArgs(cfg, 'C:\\stage\\FabPoser.Desktop.exe');
    expect(args).toEqual([
      'sign',
      '/v',
      '/fd',
      'SHA256',
      '/tr',
      DEFAULT_TIMESTAMP_URL,
      '/td',
      'SHA256',
      '/d',
      'FabPoser',
      '/sha1',
      'AB'.repeat(20),
      'C:\\stage\\FabPoser.Desktop.exe',
    ]);
    const machine = readSigningConfig({ ...certEnv, FABPOSER_SIGN_STORE: 'LocalMachine' }, deps());
    expect(buildSigntoolArgs(machine, 'file.exe')).toContain('/sm');
    expect(() => readSigningConfig({ ...certEnv, FABPOSER_SIGN_CERT_THUMBPRINT: 'xyz' }, deps())).toThrow(/40 hexadecimal/);
    expect(() => readSigningConfig({ ...certEnv, FABPOSER_SIGN_STORE: 'EvilStore' }, deps())).toThrow(/FABPOSER_SIGN_STORE/);
    expect(buildSigntoolArgs(cfg, 'file.exe').some((a) => /password|passwd|secret/i.test(a))).toBe(false);
  });

  it('builds Artifact Signing arguments with dlib/metadata and builder-independent Inno command', () => {
    const cfg = readSigningConfig(artifactEnv, deps());
    const args = buildSigntoolArgs(cfg, 'C:\\stage\\FabPoser.Desktop.exe');
    expect(args).toEqual([
      'sign',
      '/v',
      '/fd',
      'SHA256',
      '/tr',
      DEFAULT_TIMESTAMP_URL,
      '/td',
      'SHA256',
      '/d',
      'FabPoser',
      '/dlib',
      'C:\\Tools\\Azure.CodeSigning.Dlib.dll',
      '/dmdf',
      'C:\\Tools\\metadata.json',
      'C:\\stage\\FabPoser.Desktop.exe',
    ]);
    const inno = buildInnoSignToolCommand(cfg);
    expect(inno.name).toBe('fabposer');
    expect(inno.command).toContain('"C:\\Program Files (x86)\\Windows Kits\\10\\bin\\10.0.26100.0\\x64\\signtool.exe"');
    expect(inno.command).toContain('/fd SHA256');
    expect(inno.command).toContain('/tr "http://timestamp.acs.microsoft.com"');
    expect(inno.command).toContain('/td SHA256');
    expect(inno.command).toContain('/dlib "C:\\Tools\\Azure.CodeSigning.Dlib.dll"');
    expect(inno.command).toContain('/dmdf "C:\\Tools\\metadata.json"');
    expect(inno.command.endsWith(' $f')).toBe(true);
    expect(inno.parameters).toContain('/dmdf $qC:\\Tools\\metadata.json$q');
    expect(inno.parameters).toContain('/tr $qhttp://timestamp.acs.microsoft.com$q');
    expect(inno.parameters.endsWith(' $f')).toBe(true);
    expect(() => buildSigntoolArgs(readSigningConfig({ FABPOSER_ALLOW_UNSIGNED_DEVELOPMENT: '1' }, deps()), 'a.exe')).toThrow(
      /unsigned development/i,
    );
    expect(() => buildInnoSignToolCommand(readSigningConfig({ FABPOSER_ALLOW_UNSIGNED_DEVELOPMENT: '1' }, deps()))).toThrow(
      /unsigned development/i,
    );
  });
});

describe('release signature evaluation', () => {
  const cfg = readSigningConfig(certEnv, deps());
  const validOur = {
    path: 'FabPoser.Desktop.exe',
    status: 'Valid',
    subject: 'CN=FabPoser, O=FabPoser',
    thumbprint: 'AB'.repeat(20),
    timestampSubject: 'CN=Microsoft Public RSA Time Stamping Authority, O=Microsoft Corporation',
  };
  const validMs = {
    path: 'System.Runtime.dll',
    status: 'Valid',
    subject: 'CN=Microsoft Corporation, O=Microsoft Corporation, L=Redmond, S=Washington, C=US',
    thumbprint: '1C74821BF8D0EC04326C05EAED18ADB3841B44F9',
  };

  it('requires our executable/dll/installer/uninstaller to match expected publisher, thumbprint, timestamp and Valid status', () => {
    expect(evaluatePeSignature(validOur, cfg).ok).toBe(true);
    for (const path of ['FabPoser.Desktop.dll', 'FabPoser-Setup-0.9.1-x64.exe', 'unins000.exe']) {
      expect(evaluatePeSignature({ ...validOur, path }, cfg).ok).toBe(true);
    }
    expect(evaluatePeSignature({ ...validOur, subject: 'CN=Impostor, O=Evil' }, cfg)).toMatchObject({ ok: false });
    expect(evaluatePeSignature({ ...validOur, thumbprint: 'CD'.repeat(20) }, cfg)).toMatchObject({ ok: false });
    expect(evaluatePeSignature({ ...validOur, status: 'NotSigned', subject: '', thumbprint: '' }, cfg)).toMatchObject({
      ok: false,
    });
    expect(evaluatePeSignature({ ...validOur, timestampSubject: '' }, cfg)).toMatchObject({ ok: false });
  });

  it('accepts valid Microsoft-signed runtime binaries and rejects unknown or unsigned third-party PE files', () => {
    expect(evaluatePeSignature(validMs, cfg)).toMatchObject({ ok: true, role: 'microsoft-runtime' });
    expect(evaluatePeSignature({ ...validMs, subject: 'CN=Third Party, O=Other' }, cfg).ok).toBe(false);
    expect(evaluatePeSignature({ ...validMs, status: 'NotSigned' }, cfg).ok).toBe(false);
  });

  it('allows self-signed development certificate signatures only with the explicit dev-certificate option and never marks them production-ready', () => {
    const devCfg = readSigningConfig(certEnv, deps());
    const untrusted = {
      ...validOur,
      status: 'UnknownError',
      statusMessage: 'A certificate chain processed, but terminated in a root certificate which is not trusted by the trust provider.',
    };
    const strict = evaluatePeSignature(untrusted, devCfg);
    expect(strict.ok).toBe(false);
    const dev = evaluatePeSignature(untrusted, devCfg, { developmentCertificate: true });
    expect(dev.ok).toBe(true);
    expect(dev.certificateKind).toBe('development-test-untrusted');
    const set = evaluateSignatureSet(
      [
        { ...untrusted, path: 'FabPoser.Desktop.exe' },
        { ...validMs, path: 'System.Runtime.dll' },
      ],
      devCfg,
      { developmentCertificate: true },
    );
    expect(set.ok).toBe(true);
    expect(set.productionReady).toBe(false);
  });

  it('evaluates a complete set fail-closed and distinguishes explicit unsigned development builds', () => {
    const good = evaluateSignatureSet(
      [
        { ...validOur, path: 'FabPoser.Desktop.exe' },
        { ...validMs, path: 'System.Runtime.dll' },
        {
          ...validMs,
          path: 'FabPoser-Setup-0.9.1-x64.exe',
          subject: validOur.subject,
          thumbprint: validOur.thumbprint,
          timestampSubject: validOur.timestampSubject,
        },
      ],
      cfg,
    );
    expect(good.ok).toBe(true);
    expect(good.productionReady).toBe(true);
    const bad = evaluateSignatureSet(
      [
        { ...validOur, path: 'FabPoser.Desktop.exe' },
        { ...validMs, path: 'System.Runtime.dll', status: 'NotSigned', subject: '' },
      ],
      cfg,
    );
    expect(bad.ok).toBe(false);
    expect(bad.productionReady).toBe(false);
    expect(bad.failures).toHaveLength(1);

    const unsignedCfg = readSigningConfig({ FABPOSER_ALLOW_UNSIGNED_DEVELOPMENT: '1' }, deps());
    const unsigned = evaluateSignatureSet(
      [
        { path: 'FabPoser.Desktop.exe', status: 'NotSigned', subject: '', thumbprint: '' },
        { path: 'FabPoser.Desktop.dll', status: 'NotSigned', subject: '', thumbprint: '' },
        { ...validMs, path: 'System.Runtime.dll' },
      ],
      unsignedCfg,
    );
    expect(unsigned.ok).toBe(true);
    expect(unsigned.productionReady).toBe(false);
    expect(unsigned.records.filter((r) => r.role === 'unsigned-development')).toHaveLength(2);
  });
});
