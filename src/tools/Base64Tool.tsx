import { useMemo, useState, type DragEvent } from 'react';
import { CopyButton } from '../components/CopyButton';
import { IconDownload, ToolIcon } from '../components/Icons';
import {
  base64ToBytes,
  bytesToBase64,
  decodeTextBase64,
  encodeTextBase64,
  stripDataUriPrefix,
} from '../lib/base64';
import { downloadText, formatBytes, triggerDownload } from '../lib/download';

export default function Base64Tool() {
  const [tab, setTab] = useState<'text' | 'file'>('text');

  // Text mode
  const [direction, setDirection] = useState<'encode' | 'decode'>('encode');
  const [textInput, setTextInput] = useState('');
  const [urlSafe, setUrlSafe] = useState(false);
  const [padding, setPadding] = useState(true);

  // File mode
  const [fileSubMode, setFileSubMode] = useState<'to-b64' | 'from-b64'>('to-b64');
  const [includeDataUri, setIncludeDataUri] = useState(false);
  const [fileBase64, setFileBase64] = useState('');
  const [fileMeta, setFileMeta] = useState<{ name: string; size: number; type: string } | null>(
    null,
  );
  const [decodeInput, setDecodeInput] = useState('');
  const [decodeFilename, setDecodeFilename] = useState('decoded.bin');
  const [fileError, setFileError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);

  const textResult = useMemo(() => {
    if (!textInput) return { output: '', error: null };
    try {
      if (direction === 'encode') {
        return {
          output: encodeTextBase64(textInput, { urlSafe, padding }),
          error: null,
        };
      }
      const { base64 } = stripDataUriPrefix(textInput);
      return {
        output: decodeTextBase64(base64),
        error: null,
      };
    } catch (err) {
      return {
        output: '',
        error: err instanceof Error ? err.message : 'Malformed Base64 input.',
      };
    }
  }, [textInput, direction, urlSafe, padding]);

  const handleSwap = () => {
    if (textResult.error) return;
    setTextInput(textResult.output);
    setDirection((d) => (d === 'encode' ? 'decode' : 'encode'));
  };

  const encodeFile = async (file: File) => {
    setFileError(null);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const b64 = bytesToBase64(bytes);
      setFileMeta({ name: file.name, size: file.size, type: file.type || 'application/octet-stream' });
      setFileBase64(b64);
    } catch (err) {
      setFileError(err instanceof Error ? err.message : 'Failed to read file.');
    }
  };

  const formattedFileBase64 = useMemo(() => {
    if (!fileBase64) return '';
    if (includeDataUri && fileMeta) {
      return `data:${fileMeta.type};base64,${fileBase64}`;
    }
    return fileBase64;
  }, [fileBase64, includeDataUri, fileMeta]);

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    const f = e.dataTransfer.files?.[0];
    if (f) void encodeFile(f);
  };

  const handleDecodeDownload = () => {
    setFileError(null);
    try {
      const { mime, base64 } = stripDataUriPrefix(decodeInput);
      const bytes = base64ToBytes(base64);
      triggerDownload(
        new Blob([bytes as BlobPart], { type: mime || 'application/octet-stream' }),
        decodeFilename.trim() || 'decoded.bin',
      );
    } catch (err) {
      setFileError(err instanceof Error ? err.message : 'Invalid Base64 data.');
    }
  };

  return (
    <div className="stack" style={{ gap: 18 }}>
      <div className="tool-header">
        <div>
          <h1 className="tool-title">
            <ToolIcon id="base64" size={22} />
            Base64 Encode / Decode
          </h1>
          <p className="tool-subtitle">
            UTF-8 safe Base64 and URL-safe Base64 for text and binary files.
          </p>
        </div>

        <div className="segmented" role="tablist" aria-label="Base64 mode">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'text'}
            className={tab === 'text' ? 'active' : ''}
            onClick={() => setTab('text')}
          >
            Text
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'file'}
            className={tab === 'file' ? 'active' : ''}
            onClick={() => setTab('file')}
          >
            File
          </button>
        </div>
      </div>

      {tab === 'text' ? (
        <div className="card stack">
          <div className="row-between">
            <div className="row">
              <div className="segmented" role="tablist" aria-label="Encode or decode">
                <button
                  type="button"
                  role="tab"
                  aria-selected={direction === 'encode'}
                  className={direction === 'encode' ? 'active' : ''}
                  onClick={() => setDirection('encode')}
                >
                  Encode
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={direction === 'decode'}
                  className={direction === 'decode' ? 'active' : ''}
                  onClick={() => setDirection('decode')}
                >
                  Decode
                </button>
              </div>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={handleSwap}
                disabled={!textResult.output}
              >
                Swap ⇄
              </button>
            </div>

            {direction === 'encode' && (
              <div className="row" style={{ gap: 14, fontSize: 13 }}>
                <label className="row" style={{ cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={urlSafe}
                    onChange={(e) => setUrlSafe(e.target.checked)}
                  />
                  <span>URL-safe (- / _)</span>
                </label>
                <label className="row" style={{ cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={padding}
                    onChange={(e) => setPadding(e.target.checked)}
                  />
                  <span>Include = padding</span>
                </label>
              </div>
            )}
          </div>

          {textResult.error && <div className="alert alert-error">{textResult.error}</div>}

          <div className="grid-2">
            <div>
              <div className="row-between" style={{ marginBottom: 6 }}>
                <label htmlFor="b64-text-in" className="field-label" style={{ margin: 0 }}>
                  {direction === 'encode' ? 'Plaintext (UTF-8)' : 'Base64 Input'}
                </label>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => setTextInput('')}
                >
                  Clear
                </button>
              </div>
              <textarea
                id="b64-text-in"
                className="textarea mono"
                rows={9}
                value={textInput}
                onChange={(e) => setTextInput(e.target.value)}
                placeholder={
                  direction === 'encode'
                    ? 'Enter text, JSON, or emoji...'
                    : 'Paste Standard or URL-safe Base64...'
                }
              />
            </div>

            <div>
              <div className="row-between" style={{ marginBottom: 6 }}>
                <label htmlFor="b64-text-out" className="field-label" style={{ margin: 0 }}>
                  {direction === 'encode' ? 'Base64 Output' : 'Decoded UTF-8 Text'}
                </label>
                <CopyButton text={textResult.output} />
              </div>
              <textarea
                id="b64-text-out"
                readOnly
                className="textarea mono"
                rows={9}
                data-testid="b64-text-output"
                value={textResult.output}
                placeholder="Output updates live..."
              />
            </div>
          </div>
        </div>
      ) : (
        <div className="card stack">
          <div className="segmented" style={{ alignSelf: 'flex-start' }}>
            <button
              type="button"
              className={fileSubMode === 'to-b64' ? 'active' : ''}
              onClick={() => {
                setFileSubMode('to-b64');
                setFileError(null);
              }}
            >
              File ⇒ Base64
            </button>
            <button
              type="button"
              className={fileSubMode === 'from-b64' ? 'active' : ''}
              onClick={() => {
                setFileSubMode('from-b64');
                setFileError(null);
              }}
            >
              Base64 ⇒ File
            </button>
          </div>

          {fileError && <div className="alert alert-error">{fileError}</div>}

          {fileSubMode === 'to-b64' ? (
            <div className="stack">
              <div
                className={`dropzone${dragging ? ' dragging' : ''}`}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={handleDrop}
                onClick={() => document.getElementById('b64-file-in')?.click()}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    document.getElementById('b64-file-in')?.click();
                  }
                }}
              >
                <div style={{ fontWeight: 600, marginBottom: 4 }}>
                  Drop a file here or click to encode to Base64
                </div>
                <input
                  id="b64-file-in"
                  type="file"
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) {
                      void encodeFile(f);
                      e.target.value = '';
                    }
                  }}
                />
              </div>

              {fileMeta && (
                <div className="row-between">
                  <div>
                    <strong>{fileMeta.name}</strong> ({formatBytes(fileMeta.size)}, {fileMeta.type})
                  </div>
                  <div className="row">
                    <label className="row" style={{ fontSize: 13, cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={includeDataUri}
                        onChange={(e) => setIncludeDataUri(e.target.checked)}
                      />
                      <span>Include data: URI prefix</span>
                    </label>
                    <CopyButton text={formattedFileBase64} />
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() =>
                        downloadText(formattedFileBase64, `${fileMeta.name}.base64.txt`)
                      }
                    >
                      <IconDownload />
                      <span>Download .txt</span>
                    </button>
                  </div>
                </div>
              )}

              <textarea
                readOnly
                className="textarea mono"
                rows={8}
                value={formattedFileBase64}
                placeholder="Encoded Base64 string appears here..."
                aria-label="Encoded file Base64"
              />
            </div>
          ) : (
            <div className="stack">
              <div>
                <label htmlFor="b64-decode-filename" className="field-label">
                  Output Filename
                </label>
                <input
                  id="b64-decode-filename"
                  type="text"
                  className="input"
                  value={decodeFilename}
                  onChange={(e) => setDecodeFilename(e.target.value)}
                  placeholder="decoded.bin"
                />
              </div>
              <div>
                <label htmlFor="b64-decode-data" className="field-label">
                  Base64 (or data:...;base64,...) Payload
                </label>
                <textarea
                  id="b64-decode-data"
                  className="textarea mono"
                  rows={8}
                  value={decodeInput}
                  onChange={(e) => setDecodeInput(e.target.value)}
                  placeholder="Paste Base64 data to decode and download..."
                />
              </div>
              <div className="row">
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={!decodeInput.trim()}
                  onClick={handleDecodeDownload}
                >
                  <IconDownload />
                  <span>Decode &amp; Download File</span>
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
