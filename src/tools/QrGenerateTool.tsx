import { useMemo, useState } from 'react';
import { IconCheck, IconCopy, IconDownload, ToolIcon } from '../components/Icons';
import { downloadText, triggerDownload } from '../lib/download';
import {
  canvasToPngBlob,
  generateQr,
  renderQrMatrixToCanvas,
  type QrEcc,
} from '../lib/qr';

const ECC_OPTIONS: Array<{ value: QrEcc; label: string }> = [
  { value: 'low', label: 'Low (7%)' },
  { value: 'medium', label: 'Medium (15%)' },
  { value: 'quartile', label: 'Quartile (25%)' },
  { value: 'high', label: 'High (30%)' },
];

export default function QrGenerateTool() {
  const [text, setText] = useState('https://realbeepmcjeep.github.io/rbmj-tools/');
  const [ecc, setEcc] = useState<QrEcc>('medium');
  const [border, setBorder] = useState(4);
  const [pngSize, setPngSize] = useState(1024);
  const [invert, setInvert] = useState(false);
  const [copyStatus, setCopyStatus] = useState<'idle' | 'copied' | 'error'>('idle');

  const byteLength = useMemo(() => new TextEncoder().encode(text).length, [text]);

  const generated = useMemo(() => {
    if (!text) return { result: null, error: null };
    try {
      return { result: generateQr(text, { ecc, border, invert }), error: null };
    } catch (err) {
      return {
        result: null,
        error:
          err instanceof Error
            ? `Input exceeds QR capacity or cannot be encoded: ${err.message}`
            : 'Unable to encode QR code.',
      };
    }
  }, [text, ecc, border, invert]);

  const handleDownloadSvg = () => {
    if (!generated.result) return;
    downloadText(generated.result.svg, 'qrcode.svg', 'image/svg+xml;charset=utf-8');
  };

  const handleDownloadPng = async () => {
    if (!generated.result) return;
    const canvas = renderQrMatrixToCanvas(generated.result.matrix, pngSize, invert);
    const blob = await canvasToPngBlob(canvas);
    triggerDownload(blob, `qrcode-${pngSize}px.png`);
  };

  const handleCopyPng = async () => {
    if (!generated.result) return;
    try {
      if (!navigator.clipboard || typeof ClipboardItem === 'undefined') {
        throw new Error('Clipboard image copy is not supported in this browser.');
      }
      const canvas = renderQrMatrixToCanvas(generated.result.matrix, pngSize, invert);
      const blob = await canvasToPngBlob(canvas);
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      setCopyStatus('copied');
      setTimeout(() => setCopyStatus('idle'), 1800);
    } catch {
      setCopyStatus('error');
      setTimeout(() => setCopyStatus('idle'), 2600);
    }
  };

  return (
    <div className="stack" style={{ gap: 18 }}>
      <div className="tool-header">
        <div>
          <h1 className="tool-title">
            <ToolIcon id="qr-generate" size={22} />
            QR Code Generator
          </h1>
          <p className="tool-subtitle">
            Generate crisp SVG &amp; PNG QR codes completely offline with paulmillr/qr.
          </p>
        </div>
      </div>

      <div className="grid-2">
        <div className="card stack">
          <div>
            <div className="row-between" style={{ marginBottom: 6 }}>
              <label htmlFor="qr-text-input" className="field-label" style={{ margin: 0 }}>
                Text or URL
              </label>
              <span className="badge">
                {text.length} chars · {byteLength} UTF-8 bytes
              </span>
            </div>
            <textarea
              id="qr-text-input"
              className="textarea mono"
              rows={5}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Enter URL, Wi-Fi string, text, or payload..."
            />
          </div>

          <div className="grid-2" style={{ gap: 12 }}>
            <div>
              <label htmlFor="qr-ecc-select" className="field-label">
                Error Correction
              </label>
              <select
                id="qr-ecc-select"
                className="select"
                value={ecc}
                onChange={(e) => setEcc(e.target.value as QrEcc)}
              >
                {ECC_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="qr-png-size" className="field-label">
                PNG Resolution
              </label>
              <select
                id="qr-png-size"
                className="select"
                value={pngSize}
                onChange={(e) => setPngSize(Number(e.target.value))}
              >
                <option value={256}>256 × 256 px</option>
                <option value={512}>512 × 512 px</option>
                <option value={1024}>1024 × 1024 px</option>
                <option value={2048}>2048 × 2048 px</option>
              </select>
            </div>
          </div>

          <div>
            <div className="row-between" style={{ marginBottom: 4 }}>
              <label htmlFor="qr-border-range" className="field-label" style={{ margin: 0 }}>
                Quiet Zone (Border): {border} modules
              </label>
              {border < 2 && <span className="badge badge-warning">Low margin may hurt scanning</span>}
            </div>
            <input
              id="qr-border-range"
              type="range"
              min={0}
              max={10}
              value={border}
              onChange={(e) => setBorder(Number(e.target.value))}
              style={{ width: '100%' }}
            />
          </div>

          <label className="row" style={{ cursor: 'pointer', fontSize: 13 }}>
            <input
              type="checkbox"
              checked={invert}
              onChange={(e) => setInvert(e.target.checked)}
            />
            <span>Invert colors (light modules on dark background)</span>
          </label>

          {invert && (
            <div className="alert alert-warning">
              Warning: Inverted QR codes fail on some older camera scanners. Standard dark-on-white
              is strongly recommended for reliable scanning.
            </div>
          )}

          {generated.error && <div className="alert alert-error">{generated.error}</div>}
        </div>

        <div className="card stack" style={{ alignItems: 'center', justifyContent: 'center' }}>
          {generated.result ? (
            <>
              <div
                className="qr-stage"
                style={{
                  background: invert ? '#0d1117' : '#ffffff',
                  width: '100%',
                  maxWidth: 340,
                }}
                data-testid="qr-svg-preview"
                // SVG is deterministically generated by paulmillr/qr, zero user HTML
                dangerouslySetInnerHTML={{ __html: generated.result.svg }}
              />
              <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                Grid: {generated.result.moduleCount} × {generated.result.moduleCount} modules
              </div>
              <div className="row" style={{ justifyContent: 'center' }}>
                <button type="button" className="btn btn-primary" onClick={handleDownloadPng}>
                  <IconDownload />
                  <span>Download PNG</span>
                </button>
                <button type="button" className="btn btn-secondary" onClick={handleDownloadSvg}>
                  <IconDownload />
                  <span>Download SVG</span>
                </button>
                <button type="button" className="btn btn-secondary" onClick={handleCopyPng}>
                  {copyStatus === 'copied' ? <IconCheck /> : <IconCopy />}
                  <span>
                    {copyStatus === 'copied'
                      ? 'PNG Copied'
                      : copyStatus === 'error'
                        ? 'Clipboard Blocked'
                        : 'Copy PNG'}
                  </span>
                </button>
              </div>
            </>
          ) : (
            <div style={{ padding: 48, textAlign: 'center', color: 'var(--text-secondary)' }}>
              Enter text on the left to generate a live QR code.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
