import { describe, expect, it, vi } from 'vitest';
import { generateQr, type QrEcc } from '../../src/lib/qr';
import { createQrScannerEngine, decodeRgbaWithPureJs } from '../../src/lib/qrDecoder';

function renderMatrixToRgba(matrix: boolean[][], scale = 6) {
  const size = matrix.length * scale;
  const data = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y++) {
    const row = matrix[Math.floor(y / scale)];
    for (let x = 0; x < size; x++) {
      const dark = row[Math.floor(x / scale)];
      const v = dark ? 0 : 255;
      const idx = (y * size + x) * 4;
      data[idx] = v;
      data[idx + 1] = v;
      data[idx + 2] = v;
      data[idx + 3] = 255;
    }
  }
  return { data, width: size, height: size };
}

describe('QR code generation', () => {
  it('generates SVG and boolean matrix across all ECC levels', () => {
    const levels: QrEcc[] = ['low', 'medium', 'quartile', 'high'];
    for (const ecc of levels) {
      const res = generateQr('https://realbeepmcjeep.github.io/rbmj-tools/', {
        ecc,
        border: 4,
      });
      expect(res.svg).toContain('<svg');
      expect(res.svg).toContain('</svg>');
      expect(res.matrix.length).toBeGreaterThan(21);
      expect(res.matrix.length).toBe(res.moduleCount);
      expect(res.matrix[0].length).toBe(res.moduleCount);
    }
  });

  it('respects quiet zone border size', () => {
    const b0 = generateQr('hello', { ecc: 'low', border: 0 });
    const b4 = generateQr('hello', { ecc: 'low', border: 4 });
    expect(b4.moduleCount).toBe(b0.moduleCount + 8);
  });

  it('throws cleanly when payload exceeds QR max capacity', () => {
    const huge = 'A'.repeat(5000);
    expect(() => generateQr(huge, { ecc: 'high', border: 2 })).toThrow();
  });
});

describe('Pure-JS QR decoder fallback and no-WASM engine selection', () => {
  it('decodes generated QR RGBA pixels in pure JS with WebAssembly undefined', () => {
    const originalWasm = globalThis.WebAssembly;
    try {
      // Simulate Firefox with javascript.options.wasm = false
      Reflect.deleteProperty(globalThis, 'WebAssembly');
      expect(typeof globalThis.WebAssembly).toBe('undefined');

      const payload = 'https://realbeepmcjeep.github.io/rbmj-tools/?mode=pure-js';
      const qr = generateQr(payload, { ecc: 'medium', border: 4 });
      const { data, width, height } = renderMatrixToRgba(qr.matrix, 6);

      const matches = decodeRgbaWithPureJs(data, width, height);
      expect(matches).toEqual([{ rawValue: payload, format: 'qr_code' }]);
    } finally {
      Object.defineProperty(globalThis, 'WebAssembly', {
        value: originalWasm,
        writable: true,
        configurable: true,
      });
    }
  });

  it('returns empty matches without throwing on a blank image', () => {
    const blank = new Uint8ClampedArray(120 * 120 * 4).fill(255);
    expect(decodeRgbaWithPureJs(blank, 120, 120)).toEqual([]);
  });

  it('prefers native BarcodeDetector when available and skips ZXing WASM', async () => {
    const loadZxingDetector = vi.fn();
    class FakeNativeDetector {
      static async getSupportedFormats() {
        return ['qr_code'];
      }
      async detect() {
        return [{ rawValue: 'native-hit', format: 'qr_code' }];
      }
    }

    const engine = await createQrScannerEngine({
      hasWebAssembly: () => true,
      getNativeDetectorCtor: () => FakeNativeDetector,
      loadZxingDetector,
    });

    expect(engine.kind).toBe('native');
    expect(engine.fallbackReason).toBeNull();
    expect(engine.label).toContain('Native BarcodeDetector');
    expect(loadZxingDetector).not.toHaveBeenCalled();
  });

  it('uses ZXing WASM when native BarcodeDetector is absent and WebAssembly is available', async () => {
    const loadZxingDetector = vi.fn(async () => ({
      detect: async () => [{ rawValue: 'wasm-hit', format: 'qr_code' }],
    }));

    const engine = await createQrScannerEngine({
      hasWebAssembly: () => true,
      getNativeDetectorCtor: () => undefined,
      loadZxingDetector,
    });

    expect(engine.kind).toBe('zxing-wasm');
    expect(engine.fallbackReason).toBeNull();
    expect(engine.label).toContain('ZXing WASM');
    expect(loadZxingDetector).toHaveBeenCalledTimes(1);
  });

  it('selects pure-JS fallback without touching ZXing when WebAssembly is disabled', async () => {
    const loadZxingDetector = vi.fn();

    const engine = await createQrScannerEngine({
      hasWebAssembly: () => false,
      getNativeDetectorCtor: () => undefined,
      loadZxingDetector,
    });

    expect(engine.kind).toBe('pure-js');
    expect(engine.fallbackReason).toBe('wasm-disabled');
    expect(engine.label).toContain('Pure JS fallback');
    expect(loadZxingDetector).not.toHaveBeenCalled();
  });

  it('falls back to pure-JS cleanly when ZXing WASM initialization rejects', async () => {
    const loadZxingDetector = vi.fn(async () => {
      throw new ReferenceError('WebAssembly is not defined');
    });

    const engine = await createQrScannerEngine({
      hasWebAssembly: () => true,
      getNativeDetectorCtor: () => undefined,
      loadZxingDetector,
    });

    expect(engine.kind).toBe('pure-js');
    expect(engine.fallbackReason).toBe('wasm-init-failed');
    expect(engine.label).toContain('Pure JS fallback');
    expect(loadZxingDetector).toHaveBeenCalledTimes(1);
  });
});
