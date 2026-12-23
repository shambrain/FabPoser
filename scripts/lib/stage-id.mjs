import { createHash } from 'node:crypto';

/**
 * Deterministic installer stage identity. Each WebView2 variant and suffix gets
 * an isolated stage directory, compile directory and staged manifest. Custom
 * suffixes include a raw-value hash so sanitization/case aliases cannot collide.
 */
export function computeInstallerStageId({ version, webview2Mode, artifactSuffix = '', offlineDefaultSuffix = '-offline' }) {
  if (!version || !/^[0-9A-Za-z][0-9A-Za-z._-]*$/.test(version)) {
    throw new Error(`Invalid installer version for stage id: ${version}`);
  }
  if (webview2Mode !== 'online' && webview2Mode !== 'offline') {
    throw new Error(`Invalid WebView2 mode for stage id: ${webview2Mode}`);
  }
  const rawSuffix = artifactSuffix === offlineDefaultSuffix ? '' : String(artifactSuffix || '');
  if (rawSuffix.length > 64) throw new Error('Invalid installer stage id: artifact suffix is too long.');
  const clean = rawSuffix
    .trim()
    .replace(/^[-_]+/, '')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  const suffixPart = rawSuffix ? `${clean || 'variant'}-${createHash('sha256').update(rawSuffix).digest('hex').slice(0, 8)}` : '';
  const stageId = [version, webview2Mode, suffixPart].filter(Boolean).join('-');
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/.test(stageId)) {
    throw new Error(`Invalid installer stage id: ${stageId}`);
  }
  return stageId;
}
