import { useEffect, useState, type DragEvent } from 'react';
import { CopyButton } from '../components/CopyButton';
import { ToolIcon } from '../components/Icons';
import { formatBytes } from '../lib/download';
import { digestBytes, digestText, verifyHash, type HashResults } from '../lib/hash';

const LARGE_FILE_BYTES = 500 * 1024 * 1024; // 500 MB

export default function HashTool() {
  const [mode, setMode] = useState<'text' | 'file'>('text');
  const [text, setText] = useState('');
  const [uppercase, setUppercase] = useState(false);
  const [expected, setExpected] = useState('');
  const [results, setResults] = useState<HashResults | null>(null);
  const [fileInfo, setFileInfo] = useState<{ name: string; size: number } | null>(null);
  const [hashing, setHashing] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (mode !== 'text') return;
    let active = true;
    setError(null);
    digestText(text)
      .then((res) => {
        if (active) setResults(res);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Hashing failed.');
      });
    return () => {
      active = false;
    };
  }, [mode, text]);

  const handleFile = async (file: File) => {
    setError(null);
    setFileInfo({ name: file.name, size: file.size });
    setHashing(true);
    try {
      const buf = await file.arrayBuffer();
      const res = await digestBytes(new Uint8Array(buf));
      setResults(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to hash file.');
      setResults(null);
    } finally {
      setHashing(false);
    }
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void handleFile(file);
  };

  const fmt = (h: string | undefined) => (!h ? '' : uppercase ? h.toUpperCase() : h.toLowerCase());
  const verifyStatus = verifyHash(expected, results);

  return (
    <div className="stack" style={{ gap: 18 }}>
      <div className="tool-header">
        <div>
          <h1 className="tool-title">
            <ToolIcon id="hash" size={22} />
            SHA-1 &amp; SHA-256 Hasher
          </h1>
          <p className="tool-subtitle">
            Compute and verify cryptographic digests locally with the native Web Crypto API.
          </p>
        </div>

        <div className="row">
          <div className="segmented" role="tablist" aria-label="Hash input mode">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'text'}
              className={mode === 'text' ? 'active' : ''}
              onClick={() => setMode('text')}
            >
              Text
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'file'}
              className={mode === 'file' ? 'active' : ''}
              onClick={() => {
                setMode('file');
                setResults(null);
                setFileInfo(null);
              }}
            >
              File
            </button>
          </div>
          <label className="row" style={{ fontSize: 13, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={uppercase}
              onChange={(e) => setUppercase(e.target.checked)}
            />
            <span>UPPERCASE</span>
          </label>
        </div>
      </div>

      {error && <div className="alert alert-error">{error}</div>}

      <div className="card stack">
        {mode === 'text' ? (
          <div>
            <div className="row-between" style={{ marginBottom: 6 }}>
              <label htmlFor="hash-text-input" className="field-label" style={{ margin: 0 }}>
                Input Text (UTF-8)
              </label>
              <span className="badge">{new TextEncoder().encode(text).length} bytes</span>
            </div>
            <textarea
              id="hash-text-input"
              className="textarea mono"
              rows={5}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Type or paste text to hash..."
            />
          </div>
        ) : (
          <div className="stack">
            <div
              className={`dropzone${dragging ? ' dragging' : ''}`}
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={handleDrop}
              onClick={() => document.getElementById('hash-file-input')?.click()}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  document.getElementById('hash-file-input')?.click();
                }
              }}
            >
              <div style={{ fontWeight: 600, marginBottom: 4 }}>
                Drop a file here or click to choose
              </div>
              <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                Hashed entirely in browser memory — never uploaded
              </div>
              <input
                id="hash-file-input"
                type="file"
                style={{ display: 'none' }}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) {
                    void handleFile(file);
                    e.target.value = '';
                  }
                }}
              />
            </div>

            {fileInfo && (
              <div className="row-between">
                <div>
                  <strong>{fileInfo.name}</strong>{' '}
                  <span style={{ color: 'var(--text-secondary)' }}>
                    ({formatBytes(fileInfo.size)} · {fileInfo.size.toLocaleString()} bytes)
                  </span>
                </div>
                {hashing && <span className="badge badge-accent">Hashing...</span>}
              </div>
            )}

            {fileInfo && fileInfo.size > LARGE_FILE_BYTES && (
              <div className="alert alert-warning">
                Large file detected (&gt;500 MB): native Web Crypto loads the file into RAM as an
                ArrayBuffer, which may take a few seconds or hit browser memory limits.
              </div>
            )}
          </div>
        )}
      </div>

      <div className="card stack">
        <div className="stack" style={{ gap: 10 }}>
          <div>
            <div className="row-between" style={{ marginBottom: 6 }}>
              <span className="field-label" style={{ margin: 0 }}>
                SHA-256
              </span>
              <CopyButton text={fmt(results?.sha256)} />
            </div>
            <input
              type="text"
              readOnly
              className="input mono"
              data-testid="hash-sha256-output"
              value={fmt(results?.sha256)}
              placeholder="—"
              aria-label="SHA-256 output"
            />
          </div>

          <div>
            <div className="row-between" style={{ marginBottom: 6 }}>
              <span className="field-label" style={{ margin: 0 }}>
                SHA-1
              </span>
              <CopyButton text={fmt(results?.sha1)} />
            </div>
            <input
              type="text"
              readOnly
              className="input mono"
              data-testid="hash-sha1-output"
              value={fmt(results?.sha1)}
              placeholder="—"
              aria-label="SHA-1 output"
            />
          </div>
        </div>
      </div>

      <div className="card stack">
        <div className="row-between">
          <label htmlFor="hash-verify-input" className="field-label" style={{ margin: 0 }}>
            Compare / Verify Expected Digest
          </label>
          {verifyStatus === 'match-sha256' && (
            <span className="badge badge-success" data-testid="hash-verify-badge">
              Match (SHA-256)
            </span>
          )}
          {verifyStatus === 'match-sha1' && (
            <span className="badge badge-success" data-testid="hash-verify-badge">
              Match (SHA-1)
            </span>
          )}
          {verifyStatus === 'mismatch' && (
            <span className="badge badge-danger" data-testid="hash-verify-badge">
              Mismatch
            </span>
          )}
        </div>
        <input
          id="hash-verify-input"
          type="text"
          className="input mono"
          value={expected}
          onChange={(e) => setExpected(e.target.value)}
          placeholder="Paste an expected SHA-1 or SHA-256 hex digest to verify..."
        />
      </div>
    </div>
  );
}
