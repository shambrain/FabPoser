// Node-only HTTPS fetch + real native certificate-pin verification helper for
// automated private-transport tests. The production browser/WebView2 build uses
// the OS TLS stack and an injected native pin verifier hook; this helper gives
// Node tests a real TLS socket that verifies the leaf certificate fingerprint and
// hostname identity before allowing a request or response.
import https from 'node:https';
import tls from 'node:tls';
import { readFileSync } from 'node:fs';

function normalizeFingerprint(value) {
  return String(value || '')
    .replace(/^sha256:/i, '')
    .replace(/[^0-9a-fA-F]/g, '')
    .toLowerCase();
}

function certificateError(message, code = 'ERR_CERT_AUTHORITY_INVALID') {
  const err = new Error(message);
  err.code = code;
  return err;
}

function verifyPeerCertificate(socket, host, expectedPin) {
  const cert = socket.getPeerCertificate(true);
  if (!cert || !cert.raw) throw certificateError('TLS peer did not present a certificate.');
  const fingerprint = normalizeFingerprint(cert.fingerprint256 || '');
  if (!fingerprint) throw certificateError('TLS peer certificate fingerprint is unavailable.');
  if (expectedPin && fingerprint !== normalizeFingerprint(expectedPin)) {
    throw certificateError(
      `Certificate pin mismatch: expected ${normalizeFingerprint(expectedPin)}, got ${fingerprint}.`,
      'ERR_CERT_PIN_MISMATCH',
    );
  }
  const identityError = tls.checkServerIdentity(host, cert);
  if (identityError) {
    throw certificateError(`Certificate hostname identity mismatch: ${identityError.message}`, 'ERR_CERT_COMMON_NAME_INVALID');
  }
  return fingerprint;
}

export function createNodePinnedHttpsFetch({ host, port, pinSha256, caPem } = {}) {
  const expectedPin = pinSha256 ? normalizeFingerprint(pinSha256) : null;
  const ca = caPem || (caPem === null ? null : undefined);

  async function probePin(pin) {
    const wanted = normalizeFingerprint(pin);
    if (!wanted) return false;
    return await new Promise((resolve) => {
      const socket = tls.connect({
        host,
        port,
        servername: /^\d+\.\d+\.\d+\.\d+$/.test(host) ? undefined : host,
        rejectUnauthorized: false, // pin verification below is the trust decision for self-signed test certs
        timeout: 5000,
      });
      let settled = false;
      const finish = (ok) => {
        if (settled) return;
        settled = true;
        try {
          socket.destroy();
        } catch {
          // ignore
        }
        resolve(ok);
      };
      socket.once('secureConnect', () => {
        try {
          const fp = verifyPeerCertificate(socket, host, wanted);
          finish(fp === wanted);
        } catch {
          finish(false);
        }
      });
      socket.once('error', () => finish(false));
      socket.once('timeout', () => finish(false));
    });
  }

  function fetchImpl(url, init = {}) {
    return new Promise((resolve, reject) => {
      const target = new URL(url);
      if (init.redirect === 'error' && target.protocol !== 'https:') {
        reject(new Error('Only HTTPS is allowed.'));
        return;
      }
      const method = init.method || 'GET';
      const headers = { ...(init.headers || {}), Connection: 'close' };
      let body;
      if (init.body !== undefined && init.body !== null) {
        if (typeof init.body === 'string') body = Buffer.from(init.body, 'utf8');
        else if (init.body instanceof Uint8Array) body = Buffer.from(init.body);
        else if (init.body instanceof ArrayBuffer) body = Buffer.from(new Uint8Array(init.body));
        else body = Buffer.from(String(init.body));
        headers['Content-Length'] = String(body.length);
      }
      const requestOptions = {
        host: target.hostname,
        port: target.port || 443,
        path: target.pathname + target.search,
        method,
        headers,
        agent: false,
        ...(expectedPin ? { rejectUnauthorized: false } : ca ? { ca, rejectUnauthorized: true } : { rejectUnauthorized: true }),
      };
      let settled = false;
      const fail = (err) => {
        if (settled) return;
        settled = true;
        reject(err);
      };
      const req = https.request(requestOptions, (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          if (settled) return;
          settled = true;
          const responseHeaders = {};
          for (const [k, v] of Object.entries(res.headers)) {
            if (Array.isArray(v)) responseHeaders[k] = v.join(', ');
            else if (v !== undefined) responseHeaders[k] = String(v);
          }
          resolve(new Response(Buffer.concat(chunks), { status: res.statusCode || 500, headers: responseHeaders }));
        });
        res.on('error', (err) => fail(err));
      });
      req.on('socket', (socket) => {
        if (!(socket instanceof tls.TLSSocket)) return;
        const verify = () => {
          try {
            verifyPeerCertificate(socket, host || target.hostname, expectedPin);
          } catch (err) {
            req.destroy(err);
            fail(err);
          }
        };
        if (socket.secureConnecting) socket.once('secureConnect', verify);
        else verify();
      });
      req.on('error', (err) => fail(err));
      if (init.signal) {
        const onAbort = () => {
          const err = Object.assign(new Error('Operation aborted'), { name: 'AbortError' });
          req.destroy(err);
          fail(err);
        };
        if (init.signal.aborted) onAbort();
        else init.signal.addEventListener('abort', onAbort, { once: true });
      }
      if (body) req.write(body);
      req.end();
    });
  }

  return {
    fetchImpl,
    nativeCertificatePinVerifier: async (pin) => await probePin(pin),
  };
}

export function loadTestCertFiles(dir) {
  return {
    certPem: readFileSync(`${dir}/cert.pem`, 'utf8'),
    keyPem: readFileSync(`${dir}/key.pem`, 'utf8'),
  };
}
