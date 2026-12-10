import decodeQR from 'qr/decode.js';
import { isWebAssemblyAvailable } from './wasmSupport';

export type QrEngineKind = 'native' | 'zxing-wasm' | 'pure-js';
export type QrFallbackReason = 'wasm-disabled' | 'wasm-init-failed' | null;

export interface QrDecodeMatch {
  rawValue: string;
  format: string;
}

export interface QrScannerEngine {
  readonly kind: QrEngineKind;
  readonly fallbackReason: QrFallbackReason;
  readonly label: string;
  detectImage(source: ImageBitmap): Promise<QrDecodeMatch[]>;
  detectVideo(video: HTMLVideoElement): Promise<QrDecodeMatch[]>;
}

interface NativeBarcodeResult {
  rawValue?: string;
  format?: string;
}

interface NativeBarcodeDetectorLike {
  detect(source: ImageBitmapSource): Promise<NativeBarcodeResult[]>;
}

interface NativeBarcodeDetectorConstructor {
  new (options?: { formats?: string[] }): NativeBarcodeDetectorLike;
  getSupportedFormats?: () => Promise<string[]>;
}

export interface CreateQrScannerOptions {
  /** Override for unit tests */
  hasWebAssembly?: () => boolean;
  /** Override for unit tests */
  getNativeDetectorCtor?: () => NativeBarcodeDetectorConstructor | undefined;
  /** Override for unit tests */
  loadZxingDetector?: () => Promise<NativeBarcodeDetectorLike>;
}

const MAX_PURE_JS_VIDEO_DIM = 1280;

/**
 * Pure-JS QR code decoder powered by `paulmillr/qr` (`qr/decode.js`) with zero WebAssembly.
 * Returns an empty array when no QR code is found in the pixel buffer.
 */
export function decodeRgbaWithPureJs(
  data: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
): QrDecodeMatch[] {
  if (width <= 0 || height <= 0 || data.length < width * height * 4) {
    return [];
  }
  try {
    const value = decodeQR({ width, height, data });
    if (typeof value === 'string' && value.length > 0) {
      return [{ rawValue: value, format: 'qr_code' }];
    }
    return [];
  } catch {
    return [];
  }
}

function createCanvasReader() {
  let canvas: HTMLCanvasElement | null = null;
  let ctx: CanvasRenderingContext2D | null = null;

  return function extractRgba(
    source: CanvasImageSource,
    srcWidth: number,
    srcHeight: number,
    maxDim?: number,
  ): { data: Uint8ClampedArray; width: number; height: number } | null {
    if (srcWidth <= 0 || srcHeight <= 0) return null;

    let targetWidth = srcWidth;
    let targetHeight = srcHeight;
    if (maxDim && Math.max(srcWidth, srcHeight) > maxDim) {
      const scale = maxDim / Math.max(srcWidth, srcHeight);
      targetWidth = Math.max(1, Math.round(srcWidth * scale));
      targetHeight = Math.max(1, Math.round(srcHeight * scale));
    }

    if (!canvas) {
      canvas = document.createElement('canvas');
    }
    if (canvas.width !== targetWidth) canvas.width = targetWidth;
    if (canvas.height !== targetHeight) canvas.height = targetHeight;

    if (!ctx) {
      ctx = canvas.getContext('2d', { willReadFrequently: true });
    }
    if (!ctx) return null;

    // Composite onto white so transparent QR PNGs maintain crisp contrast
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, targetWidth, targetHeight);
    ctx.drawImage(source, 0, 0, targetWidth, targetHeight);

    const imageData = ctx.getImageData(0, 0, targetWidth, targetHeight);
    return {
      data: imageData.data,
      width: targetWidth,
      height: targetHeight,
    };
  };
}

export function createPureJsQrEngine(fallbackReason: QrFallbackReason): QrScannerEngine {
  const readCanvas = createCanvasReader();
  const label =
    fallbackReason === 'wasm-init-failed'
      ? 'Scanner engine: Pure JS fallback (WASM unavailable)'
      : 'Scanner engine: Pure JS fallback (WebAssembly disabled)';

  return {
    kind: 'pure-js',
    fallbackReason,
    label,
    async detectImage(source: ImageBitmap): Promise<QrDecodeMatch[]> {
      const pixels = readCanvas(source, source.width, source.height);
      if (!pixels) return [];
      return decodeRgbaWithPureJs(pixels.data, pixels.width, pixels.height);
    },
    async detectVideo(video: HTMLVideoElement): Promise<QrDecodeMatch[]> {
      const w = video.videoWidth;
      const h = video.videoHeight;
      if (w <= 0 || h <= 0) return [];
      const pixels = readCanvas(video, w, h, MAX_PURE_JS_VIDEO_DIM);
      if (!pixels) return [];
      return decodeRgbaWithPureJs(pixels.data, pixels.width, pixels.height);
    },
  };
}

function normalizeMatches(results: NativeBarcodeResult[]): QrDecodeMatch[] {
  const matches: QrDecodeMatch[] = [];
  for (const r of results) {
    if (r.rawValue) {
      matches.push({
        rawValue: r.rawValue,
        format: r.format || 'qr_code',
      });
    }
  }
  return matches;
}

function getDefaultNativeDetectorCtor(): NativeBarcodeDetectorConstructor | undefined {
  const maybe = (globalThis as { BarcodeDetector?: unknown }).BarcodeDetector;
  return typeof maybe === 'function' ? (maybe as NativeBarcodeDetectorConstructor) : undefined;
}

let zxingModulePromise: Promise<NativeBarcodeDetectorLike> | null = null;

async function loadLocalZxingDetector(): Promise<NativeBarcodeDetectorLike> {
  if (!zxingModulePromise) {
    zxingModulePromise = (async () => {
      const [{ BarcodeDetector, prepareZXingModule }, { default: zxingReaderWasmUrl }] =
        await Promise.all([
          import('barcode-detector/ponyfill'),
          import('zxing-wasm/reader/zxing_reader.wasm?url'),
        ]);

      await prepareZXingModule({
        overrides: {
          locateFile: (path: string, prefix: string) =>
            path.endsWith('.wasm') ? zxingReaderWasmUrl : prefix + path,
        },
        fireImmediately: true,
      });

      return new BarcodeDetector({ formats: ['qr_code'] });
    })().catch((err) => {
      zxingModulePromise = null;
      throw err;
    });
  }
  return zxingModulePromise;
}

function wrapDetectorEngine(
  kind: 'native' | 'zxing-wasm',
  label: string,
  detector: NativeBarcodeDetectorLike,
  pureJsBackup: QrScannerEngine,
): QrScannerEngine {
  return {
    kind,
    fallbackReason: null,
    label,
    async detectImage(source: ImageBitmap): Promise<QrDecodeMatch[]> {
      try {
        const matches = normalizeMatches(await detector.detect(source));
        if (matches.length > 0) return matches;
        // If native detector found nothing, give pure-JS a quick secondary pass for crisp digital QRs
        if (kind === 'native') {
          return await pureJsBackup.detectImage(source);
        }
        return [];
      } catch {
        return await pureJsBackup.detectImage(source);
      }
    },
    async detectVideo(video: HTMLVideoElement): Promise<QrDecodeMatch[]> {
      try {
        return normalizeMatches(await detector.detect(video));
      } catch {
        return [];
      }
    },
  };
}

/**
 * Selects the best QR scanner engine:
 * 1. Native `BarcodeDetector` (if present and supports `qr_code`)
 * 2. Locally bundled ZXing WASM (`barcode-detector/ponyfill`), only if `WebAssembly` is available
 * 3. Pure-JS `qr/decode.js` fallback (zero WebAssembly)
 */
export async function createQrScannerEngine(
  opts: CreateQrScannerOptions = {},
): Promise<QrScannerEngine> {
  const hasWasm = opts.hasWebAssembly ?? isWebAssemblyAvailable;
  const getNativeCtor = opts.getNativeDetectorCtor ?? getDefaultNativeDetectorCtor;
  const loadZxing = opts.loadZxingDetector ?? loadLocalZxingDetector;

  const pureJsBackup = createPureJsQrEngine(null);

  // 1. Try native browser BarcodeDetector first (no WASM required)
  const NativeCtor = getNativeCtor();
  if (NativeCtor) {
    try {
      const supported = NativeCtor.getSupportedFormats
        ? await NativeCtor.getSupportedFormats()
        : ['qr_code'];
      if (supported.includes('qr_code')) {
        const detector = new NativeCtor({ formats: ['qr_code'] });
        return wrapDetectorEngine(
          'native',
          'Scanner engine: Native BarcodeDetector',
          detector,
          pureJsBackup,
        );
      }
    } catch {
      // Fall through to ZXing WASM or pure-JS fallback
    }
  }

  // 2. If WebAssembly is disabled/unavailable, immediately use pure-JS fallback
  if (!hasWasm()) {
    return createPureJsQrEngine('wasm-disabled');
  }

  // 3. Load locally bundled ZXing WASM, falling back to pure-JS on any init failure
  try {
    const detector = await loadZxing();
    return wrapDetectorEngine(
      'zxing-wasm',
      'Scanner engine: ZXing WASM (Local)',
      detector,
      pureJsBackup,
    );
  } catch {
    return createPureJsQrEngine('wasm-init-failed');
  }
}
