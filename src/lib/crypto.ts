/**
 * Shared AES-256-GCM + PBKDF2-SHA256 cryptographic core.
 * Used by both Password Encrypt/Decrypt tool and Notepad per-note lock.
 *
 * Binary Envelope (v1):
 * - Header (38 bytes, authenticated via AES-GCM additionalData / AAD):
 *   [0..4]   MAGIC = "RBMJ1" (5 bytes ASCII)
 *   [5]      version = 0x01 (1 byte)
 *   [6..9]   iterations (uint32 big-endian, 4 bytes)
 *   [10..25] salt (16 bytes random)
 *   [26..37] iv (12 bytes random)
 * - Body:
 *   [38..]   AES-256-GCM ciphertext + 16-byte authentication tag
 */

import { base64ToBytes, bytesToBase64 } from './base64';

export const ENVELOPE_MAGIC = new Uint8Array([0x52, 0x42, 0x4d, 0x4a, 0x31]); // "RBMJ1"
export const ENVELOPE_VERSION = 0x01;
export const HEADER_LENGTH = 38;
export const SALT_LENGTH = 16;
export const IV_LENGTH = 12;

export const DEFAULT_ITERATIONS = 600_000;
export const MIN_ITERATIONS = 100_000;
export const MAX_ITERATIONS = 5_000_000;

export interface ParsedEnvelopeHeader {
  version: number;
  iterations: number;
  salt: Uint8Array;
  iv: Uint8Array;
  headerBytes: Uint8Array;
  ciphertext: Uint8Array;
}

export interface DecryptedFilePayload {
  name: string;
  type: string;
  data: Uint8Array;
}

function getSubtle(): SubtleCrypto {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('Web Crypto API (crypto.subtle) is unavailable in this context.');
  }
  return subtle;
}

export function randomBytes(length: number): Uint8Array {
  const out = new Uint8Array(length);
  globalThis.crypto.getRandomValues(out);
  return out;
}

export function validateIterations(iterations: number): void {
  if (
    !Number.isInteger(iterations) ||
    iterations < MIN_ITERATIONS ||
    iterations > MAX_ITERATIONS
  ) {
    throw new Error(
      `Invalid KDF iterations (${iterations}). Must be an integer between ${MIN_ITERATIONS.toLocaleString()} and ${MAX_ITERATIONS.toLocaleString()}.`,
    );
  }
}

export function buildEnvelopeHeader(
  iterations: number,
  salt: Uint8Array,
  iv: Uint8Array,
): Uint8Array {
  validateIterations(iterations);
  if (salt.length !== SALT_LENGTH) {
    throw new Error(`Invalid salt length: expected ${SALT_LENGTH} bytes.`);
  }
  if (iv.length !== IV_LENGTH) {
    throw new Error(`Invalid IV length: expected ${IV_LENGTH} bytes.`);
  }

  const header = new Uint8Array(HEADER_LENGTH);
  header.set(ENVELOPE_MAGIC, 0);
  header[5] = ENVELOPE_VERSION;
  const view = new DataView(header.buffer, header.byteOffset, header.byteLength);
  view.setUint32(6, iterations, false); // big-endian
  header.set(salt, 10);
  header.set(iv, 26);
  return header;
}

export function parseEnvelope(envelope: Uint8Array): ParsedEnvelopeHeader {
  // Minimum valid size: 38-byte header + 16-byte GCM tag
  if (envelope.length < HEADER_LENGTH + 16) {
    throw new Error('Corrupted or truncated ciphertext envelope.');
  }

  for (let i = 0; i < ENVELOPE_MAGIC.length; i++) {
    if (envelope[i] !== ENVELOPE_MAGIC[i]) {
      throw new Error('Unrecognized ciphertext format (invalid magic header).');
    }
  }

  const version = envelope[5];
  if (version !== ENVELOPE_VERSION) {
    throw new Error(`Unsupported ciphertext envelope version: ${version}.`);
  }

  const view = new DataView(envelope.buffer, envelope.byteOffset, envelope.byteLength);
  const iterations = view.getUint32(6, false);
  validateIterations(iterations);

  const salt = envelope.slice(10, 26);
  const iv = envelope.slice(26, 38);
  const headerBytes = envelope.slice(0, HEADER_LENGTH);
  const ciphertext = envelope.slice(HEADER_LENGTH);

  return {
    version,
    iterations,
    salt,
    iv,
    headerBytes,
    ciphertext,
  };
}

export async function deriveKey(
  password: string,
  salt: Uint8Array,
  iterations: number = DEFAULT_ITERATIONS,
): Promise<CryptoKey> {
  validateIterations(iterations);
  if (salt.length !== SALT_LENGTH) {
    throw new Error(`Invalid salt length: expected ${SALT_LENGTH} bytes.`);
  }
  const subtle = getSubtle();
  const passwordBytes = new TextEncoder().encode(password);
  const baseKey = await subtle.importKey('raw', passwordBytes, 'PBKDF2', false, ['deriveKey']);
  return subtle.deriveKey(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt: salt as BufferSource,
      iterations,
    },
    baseKey,
    {
      name: 'AES-GCM',
      length: 256,
    },
    false,
    ['encrypt', 'decrypt'],
  );
}

/**
 * Encrypt raw bytes with an already-derived CryptoKey.
 * ALWAYS generates a fresh random 12-byte IV on every call.
 */
export async function encryptBytesWithKey(
  key: CryptoKey,
  salt: Uint8Array,
  iterations: number,
  plaintext: Uint8Array,
): Promise<Uint8Array> {
  const subtle = getSubtle();
  const iv = randomBytes(IV_LENGTH);
  const header = buildEnvelopeHeader(iterations, salt, iv);

  const encryptedBuffer = await subtle.encrypt(
    {
      name: 'AES-GCM',
      iv: iv as BufferSource,
      additionalData: header as BufferSource,
    },
    key,
    plaintext as BufferSource,
  );

  const encryptedBytes = new Uint8Array(encryptedBuffer);
  const out = new Uint8Array(HEADER_LENGTH + encryptedBytes.length);
  out.set(header, 0);
  out.set(encryptedBytes, HEADER_LENGTH);
  return out;
}

/**
 * Decrypt a binary envelope using an already-derived CryptoKey.
 */
export async function decryptBytesWithKey(
  key: CryptoKey,
  envelope: Uint8Array,
): Promise<Uint8Array> {
  const subtle = getSubtle();
  const parsed = parseEnvelope(envelope);
  try {
    const plainBuffer = await subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: parsed.iv as BufferSource,
        additionalData: parsed.headerBytes as BufferSource,
      },
      key,
      parsed.ciphertext as BufferSource,
    );
    return new Uint8Array(plainBuffer);
  } catch {
    throw new Error('Wrong password or corrupted ciphertext.');
  }
}

/**
 * Derived-key text helper for Notepad (returns Base64 envelope, fresh IV each call).
 */
export async function encryptWithKey(
  key: CryptoKey,
  salt: Uint8Array,
  iterations: number,
  plaintext: string,
): Promise<string> {
  const bytes = new TextEncoder().encode(plaintext);
  const envelope = await encryptBytesWithKey(key, salt, iterations, bytes);
  return bytesToBase64(envelope);
}

/**
 * Derived-key text helper for Notepad (decodes Base64 envelope -> UTF-8 string).
 */
export async function decryptWithKey(key: CryptoKey, encodedEnvelope: string): Promise<string> {
  const envelope = base64ToBytes(encodedEnvelope);
  const plainBytes = await decryptBytesWithKey(key, envelope);
  return new TextDecoder('utf-8').decode(plainBytes);
}

export async function encryptBytes(
  plaintext: Uint8Array,
  password: string,
  iterations: number = DEFAULT_ITERATIONS,
): Promise<Uint8Array> {
  if (!password) {
    throw new Error('Password is required.');
  }
  const salt = randomBytes(SALT_LENGTH);
  const key = await deriveKey(password, salt, iterations);
  return encryptBytesWithKey(key, salt, iterations, plaintext);
}

export async function decryptBytes(
  envelope: Uint8Array,
  password: string,
): Promise<Uint8Array> {
  if (!password) {
    throw new Error('Password is required.');
  }
  const parsed = parseEnvelope(envelope);
  const key = await deriveKey(password, parsed.salt, parsed.iterations);
  return decryptBytesWithKey(key, envelope);
}

export async function encryptText(
  plaintext: string,
  password: string,
  iterations: number = DEFAULT_ITERATIONS,
): Promise<string> {
  const bytes = new TextEncoder().encode(plaintext);
  const envelope = await encryptBytes(bytes, password, iterations);
  return bytesToBase64(envelope);
}

export async function decryptText(encodedEnvelope: string, password: string): Promise<string> {
  let envelope: Uint8Array;
  try {
    envelope = base64ToBytes(encodedEnvelope);
  } catch {
    throw new Error('Wrong password or corrupted ciphertext.');
  }
  const plainBytes = await decryptBytes(envelope, password);
  return new TextDecoder('utf-8').decode(plainBytes);
}

/**
 * File encryption format:
 * Inner payload = [4-byte uint32 BE metaLen][UTF-8 JSON { name, type }][raw file bytes]
 */
export async function encryptFilePayload(
  name: string,
  type: string,
  data: Uint8Array,
  password: string,
  iterations: number = DEFAULT_ITERATIONS,
): Promise<Uint8Array> {
  const metaJson = JSON.stringify({
    name: name || 'file',
    type: type || 'application/octet-stream',
  });
  const metaBytes = new TextEncoder().encode(metaJson);
  const inner = new Uint8Array(4 + metaBytes.length + data.length);
  const view = new DataView(inner.buffer, inner.byteOffset, inner.byteLength);
  view.setUint32(0, metaBytes.length, false);
  inner.set(metaBytes, 4);
  inner.set(data, 4 + metaBytes.length);

  return encryptBytes(inner, password, iterations);
}

export async function decryptFilePayload(
  envelope: Uint8Array,
  password: string,
): Promise<DecryptedFilePayload> {
  const inner = await decryptBytes(envelope, password);
  if (inner.length < 4) {
    throw new Error('Corrupted decrypted file payload.');
  }
  const view = new DataView(inner.buffer, inner.byteOffset, inner.byteLength);
  const metaLen = view.getUint32(0, false);
  if (metaLen > inner.length - 4 || metaLen > 1_000_000) {
    throw new Error('Corrupted file metadata header.');
  }
  const metaBytes = inner.slice(4, 4 + metaLen);
  let meta: { name?: unknown; type?: unknown };
  try {
    meta = JSON.parse(new TextDecoder('utf-8').decode(metaBytes));
  } catch {
    throw new Error('Corrupted file metadata JSON.');
  }
  const name = typeof meta.name === 'string' && meta.name.trim() ? meta.name : 'decrypted-file';
  const type = typeof meta.type === 'string' ? meta.type : 'application/octet-stream';
  const data = inner.slice(4 + metaLen);
  return { name, type, data };
}
