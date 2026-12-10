/**
 * Native Web Crypto SHA-1 & SHA-256 hashing helpers.
 */

export interface HashResults {
  sha1: string;
  sha256: string;
}

export function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

export async function digestBytes(data: Uint8Array): Promise<HashResults> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('Web Crypto API (crypto.subtle) is unavailable.');
  }
  const source = data as BufferSource;
  const [sha1Buf, sha256Buf] = await Promise.all([
    subtle.digest('SHA-1', source),
    subtle.digest('SHA-256', source),
  ]);
  return {
    sha1: bytesToHex(new Uint8Array(sha1Buf)),
    sha256: bytesToHex(new Uint8Array(sha256Buf)),
  };
}

export async function digestText(text: string): Promise<HashResults> {
  return digestBytes(new TextEncoder().encode(text));
}

export type HashVerifyStatus = 'empty' | 'match-sha1' | 'match-sha256' | 'mismatch';

export function verifyHash(expectedInput: string, results: HashResults | null): HashVerifyStatus {
  const normalized = expectedInput.trim().toLowerCase();
  if (!normalized || !results) return 'empty';
  if (normalized === results.sha256.toLowerCase()) return 'match-sha256';
  if (normalized === results.sha1.toLowerCase()) return 'match-sha1';
  return 'mismatch';
}
