// Bridge to the optional Windows WebView2 host (desktop/FabPoser.Desktop).
// In a plain browser, saving falls back to a normal local file download.
import { base64ToBytes, bytesToBase64 } from './lib/base64';

interface WebViewHost {
  postMessage(message: unknown): void;
  addEventListener(type: 'message', listener: (event: { data: unknown }) => void): void;
  removeEventListener(type: 'message', listener: (event: { data: unknown }) => void): void;
}

interface HostResponse {
  id: string;
  ok: boolean;
  cancelled?: boolean;
  path?: string;
  error?: string;
}

function getWebView(): WebViewHost | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { chrome?: { webview?: WebViewHost } };
  return w.chrome?.webview ?? null;
}

export function isNativeHost(): boolean {
  return getWebView() !== null;
}

export function bridgeAvailable(): boolean {
  const w = window as unknown as { chrome?: { webview?: { postMessage?: unknown } } };
  return typeof w.chrome?.webview?.postMessage === 'function';
}

let seq = 0;

/**
 * Save bytes to a user-chosen local file. With the desktop host, the native
 * Save dialog is used and the host writes atomically; otherwise the browser
 * downloads the file locally. Returns the chosen path/name, or null if cancelled.
 */
export async function saveLocalFile(suggestedName: string, bytes: Uint8Array, mime: string): Promise<string | null> {
  const host = getWebView();
  if (host) {
    return new Promise<string | null>((resolve, reject) => {
      const id = `save-${++seq}-${Date.now()}`;
      const onMessage = (event: { data: unknown }) => {
        const data = event.data as HostResponse | null;
        if (!data || data.id !== id) return;
        host.removeEventListener('message', onMessage);
        if (data.ok) resolve(data.path ?? suggestedName);
        else if (data.cancelled) resolve(null);
        else reject(new Error(data.error || 'The desktop host could not write the file.'));
      };
      host.addEventListener('message', onMessage);
      try {
        host.postMessage({
          id,
          command: 'saveFile',
          suggestedName,
          mime,
          base64: bytesToBase64(bytes),
        });
      } catch (err) {
        host.removeEventListener('message', onMessage);
        reject(err instanceof Error ? err : new Error('Failed to contact the desktop host.'));
        return;
      }
      window.setTimeout(() => {
        host.removeEventListener('message', onMessage);
        reject(new Error('The desktop host did not respond to the save request.'));
      }, 30000);
    });
  }
  // Browser fallback: local download, no network.
  const blob = new Blob([bytes.slice().buffer as ArrayBuffer], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = suggestedName;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10000);
  return suggestedName;
}

export { base64ToBytes };
