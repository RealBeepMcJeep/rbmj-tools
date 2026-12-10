import { describe, expect, it } from 'vitest';
import {
  base64ToBytes,
  bytesToBase64,
  decodeTextBase64,
  encodeTextBase64,
  stripDataUriPrefix,
} from '../../src/lib/base64';

describe('base64 utilities', () => {
  it('encodes and decodes ASCII strings', () => {
    expect(encodeTextBase64('hello world')).toBe('aGVsbG8gd29ybGQ=');
    expect(decodeTextBase64('aGVsbG8gd29ybGQ=')).toBe('hello world');
    expect(encodeTextBase64('')).toBe('');
    expect(decodeTextBase64('')).toBe('');
  });

  it('encodes and decodes UTF-8 and emoji safely', () => {
    const sample = 'rbmj-tools 🔐 日本語 🚀 café';
    const encoded = encodeTextBase64(sample);
    expect(decodeTextBase64(encoded)).toBe(sample);
  });

  it('supports URL-safe Base64 with and without padding', () => {
    // Bytes producing '+' and '/' in standard Base64: 0xfb, 0xff, 0xbf -> "+/+/"
    const bytes = new Uint8Array([0xfb, 0xff, 0xbf, 0x01]);
    const std = bytesToBase64(bytes);
    expect(std).toContain('+');
    expect(std).toContain('/');
    expect(std).toMatch(/==$/);

    const urlPadded = bytesToBase64(bytes, { urlSafe: true, padding: true });
    expect(urlPadded).not.toContain('+');
    expect(urlPadded).not.toContain('/');
    expect(urlPadded).toContain('-');
    expect(urlPadded).toContain('_');
    expect(urlPadded).toMatch(/==$/);

    const urlUnpadded = bytesToBase64(bytes, { urlSafe: true, padding: false });
    expect(urlUnpadded).not.toContain('=');

    expect(base64ToBytes(urlPadded)).toEqual(bytes);
    expect(base64ToBytes(urlUnpadded)).toEqual(bytes);
  });

  it('handles large binary buffers without stack overflow', () => {
    const large = new Uint8Array(120_000);
    for (let i = 0; i < large.length; i++) {
      large[i] = i & 0xff;
    }
    const b64 = bytesToBase64(large);
    const decoded = base64ToBytes(b64);
    expect(decoded.length).toBe(large.length);
    expect(decoded[0]).toBe(0);
    expect(decoded[119_999]).toBe(119_999 & 0xff);
  });

  it('throws clear errors on malformed Base64', () => {
    expect(() => base64ToBytes('not!valid@base64')).toThrow(/illegal characters/i);
    expect(() => base64ToBytes('abcde')).toThrow(/impossible length/i);
    expect(() => base64ToBytes('ab=c')).toThrow(/misplaced padding/i);
  });

  it('strips data URI prefixes cleanly', () => {
    const res = stripDataUriPrefix('data:image/png;base64,iVBORw0KGgo=');
    expect(res).toEqual({ mime: 'image/png', base64: 'iVBORw0KGgo=' });
  });
});
