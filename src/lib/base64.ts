/**
 * Pure UTF-8 safe Base64 encode/decode with Standard and URL-safe variants,
 * chunked byte conversion to avoid call-stack limits on large buffers.
 */

const CHUNK_SIZE = 0x8000;

export interface Base64Options {
  urlSafe?: boolean;
  padding?: boolean;
}

export function bytesToBase64(bytes: Uint8Array, opts: Base64Options = {}): string {
  const { urlSafe = false, padding = true } = opts;
  let binary = '';
  for (let i = 0; i < bytes.length; i += CHUNK_SIZE) {
    const chunk = bytes.subarray(i, Math.min(i + CHUNK_SIZE, bytes.length));
    let s = '';
    for (let j = 0; j < chunk.length; j++) {
      s += String.fromCharCode(chunk[j]);
    }
    binary += s;
  }
  let b64 = btoa(binary);
  if (urlSafe) {
    b64 = b64.replace(/\+/g, '-').replace(/\//g, '_');
  }
  if (!padding) {
    b64 = b64.replace(/=+$/, '');
  }
  return b64;
}

export function base64ToBytes(input: string): Uint8Array {
  // Strip optional data URI prefix if present (caller can also strip explicitly)
  const stripped = input.replace(/\s+/g, '');
  if (stripped.length === 0) {
    return new Uint8Array(0);
  }

  // Convert URL-safe chars to standard Base64
  let normalized = stripped.replace(/-/g, '+').replace(/_/g, '/');

  // Validate character set first
  if (!/^[A-Za-z0-9+/=]*$/.test(normalized)) {
    throw new Error('Invalid Base64: contains illegal characters.');
  }

  // Check padding position and count
  const firstPad = normalized.indexOf('=');
  if (firstPad !== -1 && !/^={1,2}$/.test(normalized.slice(firstPad))) {
    throw new Error('Invalid Base64: misplaced padding characters.');
  }

  const mod = normalized.length % 4;
  if (mod === 1) {
    throw new Error('Invalid Base64: impossible length (mod 4 === 1).');
  }
  if (mod === 2) {
    normalized += '==';
  } else if (mod === 3) {
    normalized += '=';
  }

  let binary: string;
  try {
    binary = atob(normalized);
  } catch {
    throw new Error('Invalid Base64 string.');
  }

  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function encodeTextBase64(text: string, opts: Base64Options = {}): string {
  const bytes = new TextEncoder().encode(text);
  return bytesToBase64(bytes, opts);
}

export function decodeTextBase64(b64: string): string {
  const bytes = base64ToBytes(b64);
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
}

export function stripDataUriPrefix(input: string): { mime: string | null; base64: string } {
  const trimmed = input.trim();
  const match = /^data:([^;,]*);base64,(.*)$/s.exec(trimmed);
  if (match) {
    return { mime: match[1] || null, base64: match[2] };
  }
  return { mime: null, base64: trimmed };
}
