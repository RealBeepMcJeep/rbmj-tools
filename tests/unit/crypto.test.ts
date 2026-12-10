import { describe, expect, it } from 'vitest';
import { base64ToBytes } from '../../src/lib/base64';
import {
  decryptFilePayload,
  decryptText,
  decryptWithKey,
  deriveKey,
  encryptFilePayload,
  encryptText,
  encryptWithKey,
  parseEnvelope,
  randomBytes,
  SALT_LENGTH,
} from '../../src/lib/crypto';

// Use 100_000 iterations in unit tests (valid lower bound) to keep test suite fast while testing real PBKDF2
const TEST_ITERATIONS = 100_000;

describe('shared AES-256-GCM + PBKDF2 crypto core', () => {
  it('encrypts and decrypts UTF-8 text round-trip with unique salt & IV per call', async () => {
    const secret = 'Top secret payload 🔐 line1\nline2';
    const ct1 = await encryptText(secret, 'hunter2!', TEST_ITERATIONS);
    const ct2 = await encryptText(secret, 'hunter2!', TEST_ITERATIONS);

    expect(ct1).not.toBe(ct2);
    expect(ct1).not.toContain('Top secret');

    const h1 = parseEnvelope(base64ToBytes(ct1));
    const h2 = parseEnvelope(base64ToBytes(ct2));
    expect(h1.salt).not.toEqual(h2.salt);
    expect(h1.iv).not.toEqual(h2.iv);
    expect(h1.iterations).toBe(TEST_ITERATIONS);

    expect(await decryptText(ct1, 'hunter2!')).toBe(secret);
    expect(await decryptText(`  ${ct2}\n`, 'hunter2!')).toBe(secret);
  });

  it('rejects wrong password cleanly', async () => {
    const ct = await encryptText('hello', 'correct-password', TEST_ITERATIONS);
    await expect(decryptText(ct, 'wrong-password')).rejects.toThrow(
      /wrong password or corrupted ciphertext/i,
    );
  });

  it('rejects tampered header/AAD bytes', async () => {
    const ct = await encryptText('integrity check', 'pass123', TEST_ITERATIONS);
    const raw = base64ToBytes(ct);
    // Flip a bit in the salt (part of the 38-byte AAD header)
    raw[12] ^= 0x01;
    const tampered = Buffer.from(raw).toString('base64');
    await expect(decryptText(tampered, 'pass123')).rejects.toThrow(
      /wrong password or corrupted ciphertext/i,
    );
  });

  it('rejects out-of-bounds KDF iterations to prevent downgrade or DoS', async () => {
    const ct = await encryptText('bounds check', 'pass123', TEST_ITERATIONS);
    const raw = base64ToBytes(ct);
    const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);

    // Too low (1000)
    view.setUint32(6, 1000, false);
    expect(() => parseEnvelope(raw)).toThrow(/invalid kdf iterations/i);

    // Too high (50_000_000)
    view.setUint32(6, 50_000_000, false);
    expect(() => parseEnvelope(raw)).toThrow(/invalid kdf iterations/i);
  });

  it('encrypts and restores file metadata (name + mime) and raw bytes', async () => {
    const payload = new Uint8Array([0, 1, 2, 255, 128, 42]);
    const enc = await encryptFilePayload(
      'report-2026.pdf',
      'application/pdf',
      payload,
      'file-pass',
      TEST_ITERATIONS,
    );
    const restored = await decryptFilePayload(enc, 'file-pass');
    expect(restored.name).toBe('report-2026.pdf');
    expect(restored.type).toBe('application/pdf');
    expect(restored.data).toEqual(payload);
  });

  it('generates a fresh random 12-byte IV on every encryptWithKey call', async () => {
    const salt = randomBytes(SALT_LENGTH);
    const key = await deriveKey('notepad-pw', salt, TEST_ITERATIONS);

    const save1 = await encryptWithKey(key, salt, TEST_ITERATIONS, 'Draft 1');
    const save2 = await encryptWithKey(key, salt, TEST_ITERATIONS, 'Draft 1');

    const h1 = parseEnvelope(base64ToBytes(save1));
    const h2 = parseEnvelope(base64ToBytes(save2));
    expect(h1.salt).toEqual(h2.salt);
    expect(h1.iv).not.toEqual(h2.iv);

    expect(await decryptWithKey(key, save1)).toBe('Draft 1');
    expect(await decryptWithKey(key, save2)).toBe('Draft 1');
  });
});
