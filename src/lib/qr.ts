import encodeQR, { type ErrorCorrection } from 'qr';

export type QrEcc = ErrorCorrection;

export interface QrGenerateOptions {
  ecc: QrEcc;
  border: number;
  invert?: boolean;
}

export interface QrResult {
  svg: string;
  matrix: boolean[][];
  moduleCount: number;
  byteLength: number;
}

export function generateQr(text: string, opts: QrGenerateOptions): QrResult {
  const byteLength = new TextEncoder().encode(text).length;
  if (!text) {
    throw new Error('Enter text or a URL to generate a QR code.');
  }

  const border = Math.max(0, Math.min(12, Math.floor(opts.border)));
  const rawSvg = encodeQR(text, 'svg', { ecc: opts.ecc, border });
  const matrix = encodeQR(text, 'raw', { ecc: opts.ecc, border });

  // Ensure crisp explicit colors & background rect in SVG so standalone SVG downloads always have a quiet zone
  const fg = opts.invert ? '#ffffff' : '#000000';
  const bg = opts.invert ? '#0d1117' : '#ffffff';

  const viewBoxMatch = /viewBox="0 0 (\d+) (\d+)"/.exec(rawSvg);
  const size = viewBoxMatch ? Number(viewBoxMatch[1]) : matrix.length;
  const styledSvg = rawSvg
    .replace(/<svg([^>]*)>/, `<svg$1 shape-rendering="crispEdges"><rect width="${size}" height="${size}" fill="${bg}"/>`)
    .replace(/<path /g, `<path fill="${fg}" `);

  return {
    svg: styledSvg,
    matrix,
    moduleCount: matrix.length,
    byteLength,
  };
}

export function renderQrMatrixToCanvas(
  matrix: boolean[][],
  pixelSize: number,
  invert = false,
): HTMLCanvasElement {
  const modules = matrix.length;
  const canvas = document.createElement('canvas');
  canvas.width = pixelSize;
  canvas.height = pixelSize;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D context is unavailable.');
  }

  const fg = invert ? '#ffffff' : '#000000';
  const bg = invert ? '#0d1117' : '#ffffff';
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, pixelSize, pixelSize);

  const scale = pixelSize / modules;
  ctx.fillStyle = fg;
  for (let y = 0; y < modules; y++) {
    const row = matrix[y];
    for (let x = 0; x < modules; x++) {
      if (row[x]) {
        const px = Math.floor(x * scale);
        const py = Math.floor(y * scale);
        const pw = Math.ceil((x + 1) * scale) - px;
        const ph = Math.ceil((y + 1) * scale) - py;
        ctx.fillRect(px, py, pw, ph);
      }
    }
  }
  return canvas;
}

export function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Failed to encode PNG image.'));
    }, 'image/png');
  });
}
