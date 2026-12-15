// SHA-256 helper used for immutable source hashing and derived asset integrity.
export async function sha256Hex(input: Uint8Array | ArrayBuffer): Promise<string> {
  const data = input instanceof Uint8Array ? input : new Uint8Array(input);
  const copy = new Uint8Array(data.byteLength);
  copy.set(data);
  const digest = await crypto.subtle.digest('SHA-256', copy.buffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function shortHash(hash: string, head = 4, tail = 4): string {
  if (hash.length <= head + tail + 1) return hash;
  return `${hash.slice(0, head)}…${hash.slice(-tail)}`;
}
