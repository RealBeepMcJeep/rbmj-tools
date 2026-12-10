import { describe, expect, it } from 'vitest';
import { digestBytes, digestText, verifyHash } from '../../src/lib/hash';

describe('hash utilities (SHA-1 & SHA-256)', () => {
  it('matches known FIPS test vectors for empty string', async () => {
    const res = await digestText('');
    expect(res.sha1).toBe('da39a3ee5e6b4b0d3255bfef95601890afd80709');
    expect(res.sha256).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
  });

  it('matches known FIPS test vectors for "abc"', async () => {
    const res = await digestText('abc');
    expect(res.sha1).toBe('a9993e364706816aba3e25717850c26c9cd0d89d');
    expect(res.sha256).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });

  it('hashes raw Uint8Array binary payloads', async () => {
    const bytes = new Uint8Array([0x61, 0x62, 0x63]); // "abc"
    const res = await digestBytes(bytes);
    expect(res.sha256).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });

  it('verifies expected digests case-insensitively with trimming', async () => {
    const res = await digestText('abc');
    expect(verifyHash('', res)).toBe('empty');
    expect(verifyHash(`  ${res.sha256.toUpperCase()}  `, res)).toBe('match-sha256');
    expect(verifyHash(res.sha1.toUpperCase(), res)).toBe('match-sha1');
    expect(verifyHash('deadbeef', res)).toBe('mismatch');
  });
});
