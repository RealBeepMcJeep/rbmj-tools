import { useState, type DragEvent } from 'react';
import { CopyButton } from '../components/CopyButton';
import { IconLock, IconUnlock, ToolIcon } from '../components/Icons';
import {
  DEFAULT_ITERATIONS,
  decryptFilePayload,
  decryptText,
  encryptFilePayload,
  encryptText,
} from '../lib/crypto';
import { formatBytes, triggerDownload } from '../lib/download';

export default function EncryptTool() {
  const [tab, setTab] = useState<'text' | 'file'>('text');
  const [action, setAction] = useState<'encrypt' | 'decrypt'>('encrypt');

  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // Text mode
  const [textInput, setTextInput] = useState('');
  const [textOutput, setTextOutput] = useState('');

  // File mode
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);
  const [fileStatus, setFileStatus] = useState<string | null>(null);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const runTextAction = async () => {
    setError(null);
    if (!password) {
      setError('Please enter a password.');
      return;
    }
    if (!textInput) {
      setError(action === 'encrypt' ? 'Enter plaintext to encrypt.' : 'Paste ciphertext to decrypt.');
      return;
    }

    setBusy(true);
    try {
      if (action === 'encrypt') {
        const encrypted = await encryptText(textInput, password);
        setTextOutput(encrypted);
      } else {
        const plain = await decryptText(textInput, password);
        setTextOutput(plain);
      }
    } catch (err) {
      setTextOutput('');
      setError(err instanceof Error ? err.message : 'Wrong password or corrupted ciphertext.');
    } finally {
      setBusy(false);
    }
  };

  const runFileAction = async () => {
    setError(null);
    setFileStatus(null);
    if (!password) {
      setError('Please enter a password.');
      return;
    }
    if (!selectedFile) {
      setError('Please select a file first.');
      return;
    }

    setBusy(true);
    try {
      const bytes = new Uint8Array(await selectedFile.arrayBuffer());
      if (action === 'encrypt') {
        const encrypted = await encryptFilePayload(
          selectedFile.name,
          selectedFile.type,
          bytes,
          password,
        );
        const outName = `${selectedFile.name || 'encrypted'}.rbmj.enc`;
        triggerDownload(
          new Blob([encrypted as BlobPart], { type: 'application/octet-stream' }),
          outName,
        );
        setFileStatus(`Encrypted and downloaded as "${outName}" (${formatBytes(encrypted.length)}).`);
      } else {
        const restored = await decryptFilePayload(bytes, password);
        triggerDownload(
          new Blob([restored.data as BlobPart], { type: restored.type }),
          restored.name,
        );
        setFileStatus(
          `Decrypted and downloaded original file "${restored.name}" (${formatBytes(restored.data.length)}).`,
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Wrong password or corrupted ciphertext.');
    } finally {
      setBusy(false);
    }
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    const f = e.dataTransfer.files?.[0];
    if (f) {
      setSelectedFile(f);
      setFileStatus(null);
      setError(null);
    }
  };

  return (
    <div className="stack" style={{ gap: 18 }}>
      <div className="tool-header">
        <div>
          <h1 className="tool-title">
            <ToolIcon id="encrypt" size={22} />
            Password Encrypt / Decrypt
          </h1>
          <p className="tool-subtitle">
            AES-256-GCM authenticated encryption with PBKDF2-SHA256 (
            {DEFAULT_ITERATIONS.toLocaleString()} iterations), random salt &amp; IV, and AAD header
            protection. Passwords never leave RAM.
          </p>
        </div>

        <div className="row">
          <div className="segmented" role="tablist" aria-label="Target type">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'text'}
              className={tab === 'text' ? 'active' : ''}
              onClick={() => {
                setTab('text');
                setError(null);
              }}
            >
              Text
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'file'}
              className={tab === 'file' ? 'active' : ''}
              onClick={() => {
                setTab('file');
                setError(null);
              }}
            >
              File
            </button>
          </div>

          <div className="segmented" role="tablist" aria-label="Operation">
            <button
              type="button"
              role="tab"
              aria-selected={action === 'encrypt'}
              className={action === 'encrypt' ? 'active' : ''}
              onClick={() => {
                setAction('encrypt');
                setError(null);
                setFileStatus(null);
              }}
            >
              Encrypt
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={action === 'decrypt'}
              className={action === 'decrypt' ? 'active' : ''}
              onClick={() => {
                setAction('decrypt');
                setError(null);
                setFileStatus(null);
              }}
            >
              Decrypt
            </button>
          </div>
        </div>
      </div>

      <div className="card stack">
        <div>
          <label htmlFor="enc-password" className="field-label">
            Password
          </label>
          <div className="row">
            <input
              id="enc-password"
              type={showPassword ? 'text' : 'password'}
              className="input"
              style={{ flex: 1 }}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter strong passphrase..."
              autoComplete="off"
            />
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setShowPassword((s) => !s)}
            >
              {showPassword ? 'Hide' : 'Show'}
            </button>
          </div>
        </div>

        {error && (
          <div className="alert alert-error" data-testid="encrypt-error">
            {error}
          </div>
        )}
        {fileStatus && <div className="alert alert-success">{fileStatus}</div>}

        {tab === 'text' ? (
          <div className="grid-2">
            <div className="stack">
              <div className="row-between">
                <label htmlFor="enc-text-input" className="field-label" style={{ margin: 0 }}>
                  {action === 'encrypt' ? 'Plaintext' : 'Encrypted Ciphertext (Base64)'}
                </label>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => {
                    setTextInput('');
                    setTextOutput('');
                    setError(null);
                  }}
                >
                  Clear
                </button>
              </div>
              <textarea
                id="enc-text-input"
                className="textarea mono"
                rows={8}
                spellCheck={false}
                autoCorrect="off"
                autoCapitalize="off"
                value={textInput}
                onChange={(e) => setTextInput(e.target.value)}
                placeholder={
                  action === 'encrypt'
                    ? 'Enter secret message...'
                    : 'Paste Base64 RBMJ1 encrypted payload...'
                }
              />
              <div className="row">
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={busy}
                  onClick={() => void runTextAction()}
                >
                  {action === 'encrypt' ? <IconLock /> : <IconUnlock />}
                  <span>
                    {busy
                      ? 'Working...'
                      : action === 'encrypt'
                        ? 'Encrypt Text'
                        : 'Decrypt Text'}
                  </span>
                </button>
              </div>
            </div>

            <div className="stack">
              <div className="row-between">
                <label htmlFor="enc-text-output" className="field-label" style={{ margin: 0 }}>
                  {action === 'encrypt' ? 'Encrypted Output' : 'Decrypted Plaintext'}
                </label>
                <div className="row">
                  <CopyButton text={textOutput} />
                  {textOutput && (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => {
                        setTextInput(textOutput);
                        setTextOutput('');
                        setAction((a) => (a === 'encrypt' ? 'decrypt' : 'encrypt'));
                        setError(null);
                      }}
                    >
                      Use as Input
                    </button>
                  )}
                </div>
              </div>
              <textarea
                id="enc-text-output"
                readOnly
                className="textarea mono"
                rows={8}
                spellCheck={false}
                data-testid="encrypt-text-output"
                value={textOutput}
                placeholder="Result appears here..."
              />
            </div>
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
              onClick={() => document.getElementById('enc-file-input')?.click()}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  document.getElementById('enc-file-input')?.click();
                }
              }}
            >
              <div style={{ fontWeight: 600, marginBottom: 4 }}>
                {action === 'encrypt'
                  ? 'Drop any file to encrypt (.rbmj.enc)'
                  : 'Drop a .rbmj.enc file to decrypt'}
              </div>
              <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                Original filename and MIME type are encrypted inside the payload and restored on
                decrypt.
              </div>
              <input
                id="enc-file-input"
                type="file"
                style={{ display: 'none' }}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) {
                    setSelectedFile(f);
                    setFileStatus(null);
                    setError(null);
                  }
                }}
              />
            </div>

            {selectedFile && (
              <div className="row-between">
                <div>
                  Selected: <strong>{selectedFile.name}</strong> ({formatBytes(selectedFile.size)})
                </div>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={busy}
                  onClick={() => void runFileAction()}
                >
                  {action === 'encrypt' ? <IconLock /> : <IconUnlock />}
                  <span>
                    {busy
                      ? 'Working...'
                      : action === 'encrypt'
                        ? 'Encrypt & Download'
                        : 'Decrypt & Restore'}
                  </span>
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
