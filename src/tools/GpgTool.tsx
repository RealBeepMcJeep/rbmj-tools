import { useEffect, useState, type DragEvent } from 'react';
import { CopyButton } from '../components/CopyButton';
import { IconDownload, IconTrash, ToolIcon } from '../components/Icons';
import { downloadText } from '../lib/download';
import {
  gpgEncryptMessage,
  gpgSignMessage,
  inspectArmoredKey,
  type GpgKeySummary,
} from '../lib/gpg';

function KeySummaryCard({ summary }: { summary: GpgKeySummary }) {
  return (
    <div
      style={{
        padding: 12,
        borderRadius: 8,
        background: 'var(--bg-canvas)',
        border: '1px solid var(--border-default)',
        fontSize: 12.5,
      }}
      data-testid="gpg-key-summary"
    >
      <div className="row-between" style={{ marginBottom: 6 }}>
        <strong>{summary.primaryUserId}</strong>
        <div className="row" style={{ gap: 6 }}>
          <span className={`badge ${summary.isPrivate ? 'badge-warning' : 'badge-accent'}`}>
            {summary.isPrivate ? 'Private Key' : 'Public Key'}
          </span>
          <span className={`badge ${summary.expired ? 'badge-danger' : 'badge-success'}`}>
            {summary.expired ? 'Expired' : `Expires: ${summary.expires}`}
          </span>
        </div>
      </div>
      <div className="mono" style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
        <div>Fingerprint: {summary.fingerprint}</div>
        <div>
          Key ID: {summary.keyId} · Algorithm: {summary.algorithm} · Created: {summary.created}
        </div>
      </div>
    </div>
  );
}

export default function GpgTool() {
  const [tab, setTab] = useState<'encrypt' | 'sign'>('encrypt');

  // Encrypt state
  const [publicKeyText, setPublicKeyText] = useState('');
  const [pubSummary, setPubSummary] = useState<GpgKeySummary | null>(null);
  const [pubError, setPubError] = useState<string | null>(null);
  const [encMessage, setEncMessage] = useState('');
  const [encOutput, setEncOutput] = useState('');
  const [encBusy, setEncBusy] = useState(false);
  const [encError, setEncError] = useState<string | null>(null);

  // Sign state (RAM-only: NEVER persisted to storage, cleared on unmount)
  const [privateKeyText, setPrivateKeyText] = useState('');
  const [privSummary, setPrivSummary] = useState<GpgKeySummary | null>(null);
  const [privError, setPrivError] = useState<string | null>(null);
  const [passphrase, setPassphrase] = useState('');
  const [showPassphrase, setShowPassphrase] = useState(false);
  const [signMode, setSignMode] = useState<'cleartext' | 'detached'>('cleartext');
  const [signMessage, setSignMessage] = useState('');
  const [signOutput, setSignOutput] = useState('');
  const [signBusy, setSignBusy] = useState(false);
  const [signError, setSignError] = useState<string | null>(null);

  // Ensure private key and passphrase are cleared from component memory on unmount
  useEffect(() => {
    return () => {
      setPrivateKeyText('');
      setPassphrase('');
      setPrivSummary(null);
    };
  }, []);

  // Inspect public key automatically
  useEffect(() => {
    if (!publicKeyText.trim()) {
      setPubSummary(null);
      setPubError(null);
      return;
    }
    let active = true;
    inspectArmoredKey(publicKeyText)
      .then((info) => {
        if (!active) return;
        setPubSummary(info);
        setPubError(null);
      })
      .catch((err) => {
        if (!active) return;
        setPubSummary(null);
        setPubError(err instanceof Error ? err.message : 'Invalid PGP key.');
      });
    return () => {
      active = false;
    };
  }, [publicKeyText]);

  // Inspect private key automatically
  useEffect(() => {
    if (!privateKeyText.trim()) {
      setPrivSummary(null);
      setPrivError(null);
      return;
    }
    let active = true;
    inspectArmoredKey(privateKeyText)
      .then((info) => {
        if (!active) return;
        if (!info.isPrivate) {
          setPrivSummary(null);
          setPrivError('That looks like a public key. Paste an armored PGP PRIVATE KEY block.');
          return;
        }
        setPrivSummary(info);
        setPrivError(null);
      })
      .catch((err) => {
        if (!active) return;
        setPrivSummary(null);
        setPrivError(err instanceof Error ? err.message : 'Invalid PGP private key.');
      });
    return () => {
      active = false;
    };
  }, [privateKeyText]);

  const readDroppedKey = async (e: DragEvent<HTMLTextAreaElement>, setter: (s: string) => void) => {
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    e.preventDefault();
    const content = await file.text();
    setter(content);
  };

  const handleEncrypt = async () => {
    setEncError(null);
    if (!publicKeyText.trim()) {
      setEncError('Paste or drop a recipient PGP public key.');
      return;
    }
    if (!encMessage) {
      setEncError('Enter a message to encrypt.');
      return;
    }
    setEncBusy(true);
    try {
      const armored = await gpgEncryptMessage(publicKeyText, encMessage);
      setEncOutput(armored);
    } catch (err) {
      setEncOutput('');
      setEncError(err instanceof Error ? err.message : 'PGP encryption failed.');
    } finally {
      setEncBusy(false);
    }
  };

  const handleSign = async () => {
    setSignError(null);
    if (!privateKeyText.trim()) {
      setSignError('Paste or drop an armored PGP private key.');
      return;
    }
    if (!signMessage) {
      setSignError('Enter a message to sign.');
      return;
    }
    setSignBusy(true);
    try {
      const signed = await gpgSignMessage(privateKeyText, signMessage, {
        passphrase,
        detached: signMode === 'detached',
      });
      setSignOutput(signed);
    } catch (err) {
      setSignOutput('');
      setSignError(err instanceof Error ? err.message : 'PGP signing failed.');
    } finally {
      setSignBusy(false);
    }
  };

  const clearPrivateKey = () => {
    setPrivateKeyText('');
    setPassphrase('');
    setPrivSummary(null);
    setPrivError(null);
    setSignError(null);
  };

  return (
    <div className="stack" style={{ gap: 18 }}>
      <div className="tool-header">
        <div>
          <h1 className="tool-title">
            <ToolIcon id="gpg" size={22} />
            GPG Encrypt &amp; Sign
          </h1>
          <p className="tool-subtitle">
            Client-side OpenPGP encryption and signing powered by OpenPGP.js. Private keys stay
            strictly in RAM and are never saved to storage.
          </p>
        </div>

        <div className="segmented" role="tablist" aria-label="GPG operation">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'encrypt'}
            className={tab === 'encrypt' ? 'active' : ''}
            onClick={() => setTab('encrypt')}
          >
            Encrypt (Public Key)
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'sign'}
            className={tab === 'sign' ? 'active' : ''}
            onClick={() => setTab('sign')}
          >
            Sign (Private Key)
          </button>
        </div>
      </div>

      {tab === 'encrypt' ? (
        <div className="grid-2">
          <div className="card stack">
            <div>
              <div className="row-between" style={{ marginBottom: 6 }}>
                <label htmlFor="gpg-pub-key" className="field-label" style={{ margin: 0 }}>
                  Recipient Public Key (.asc / .pub)
                </label>
                <label className="btn btn-secondary btn-sm" style={{ cursor: 'pointer' }}>
                  Load File
                  <input
                    type="file"
                    accept=".asc,.pub,.gpg,.txt"
                    style={{ display: 'none' }}
                    onChange={async (e) => {
                      const f = e.target.files?.[0];
                      if (f) setPublicKeyText(await f.text());
                    }}
                  />
                </label>
              </div>
              <textarea
                id="gpg-pub-key"
                className="textarea mono"
                rows={6}
                value={publicKeyText}
                onChange={(e) => setPublicKeyText(e.target.value)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => void readDroppedKey(e, setPublicKeyText)}
                placeholder="-----BEGIN PGP PUBLIC KEY BLOCK----- (or drag & drop a .asc file)"
              />
            </div>

            {pubError && <div className="alert alert-error">{pubError}</div>}
            {pubSummary && <KeySummaryCard summary={pubSummary} />}

            <div>
              <label htmlFor="gpg-enc-msg" className="field-label">
                Plaintext Message
              </label>
              <textarea
                id="gpg-enc-msg"
                className="textarea mono"
                rows={6}
                value={encMessage}
                onChange={(e) => setEncMessage(e.target.value)}
                placeholder="Write message to encrypt..."
              />
            </div>

            {encError && <div className="alert alert-error">{encError}</div>}

            <div className="row">
              <button
                type="button"
                className="btn btn-primary"
                disabled={encBusy || !pubSummary}
                onClick={() => void handleEncrypt()}
              >
                {encBusy ? 'Encrypting...' : 'Encrypt Message'}
              </button>
            </div>
          </div>

          <div className="card stack">
            <div className="row-between">
              <label htmlFor="gpg-enc-out" className="field-label" style={{ margin: 0 }}>
                Encrypted PGP Message
              </label>
              <div className="row">
                <CopyButton text={encOutput} />
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={!encOutput}
                  onClick={() => downloadText(encOutput, 'message.asc')}
                >
                  <IconDownload />
                  <span>Download .asc</span>
                </button>
              </div>
            </div>
            <textarea
              id="gpg-enc-out"
              readOnly
              className="textarea mono"
              rows={18}
              value={encOutput}
              placeholder="-----BEGIN PGP MESSAGE-----"
            />
          </div>
        </div>
      ) : (
        <div className="grid-2">
          <div className="card stack">
            <div className="alert alert-warning">
              <strong>RAM-only security:</strong> Your private key and passphrase live exclusively in
              memory for this view and are wiped automatically when you leave the page.
            </div>

            <div>
              <div className="row-between" style={{ marginBottom: 6 }}>
                <label htmlFor="gpg-priv-key" className="field-label" style={{ margin: 0 }}>
                  Armored Private Key (.asc)
                </label>
                <div className="row">
                  <label className="btn btn-secondary btn-sm" style={{ cursor: 'pointer' }}>
                    Load File
                    <input
                      type="file"
                      accept=".asc,.key,.gpg,.txt"
                      style={{ display: 'none' }}
                      onChange={async (e) => {
                        const f = e.target.files?.[0];
                        if (f) setPrivateKeyText(await f.text());
                      }}
                    />
                  </label>
                  <button
                    type="button"
                    className="btn btn-danger btn-sm"
                    disabled={!privateKeyText && !passphrase}
                    onClick={clearPrivateKey}
                  >
                    <IconTrash />
                    <span>Clear Key from Memory</span>
                  </button>
                </div>
              </div>
              <textarea
                id="gpg-priv-key"
                className="textarea mono"
                rows={6}
                spellCheck={false}
                autoCorrect="off"
                autoCapitalize="off"
                value={privateKeyText}
                onChange={(e) => setPrivateKeyText(e.target.value)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => void readDroppedKey(e, setPrivateKeyText)}
                placeholder="-----BEGIN PGP PRIVATE KEY BLOCK-----"
              />
            </div>

            {privError && <div className="alert alert-error">{privError}</div>}
            {privSummary && <KeySummaryCard summary={privSummary} />}

            {privSummary && !privSummary.isDecrypted && (
              <div>
                <label htmlFor="gpg-passphrase" className="field-label">
                  Private Key Passphrase (key is passphrase-protected)
                </label>
                <div className="row">
                  <input
                    id="gpg-passphrase"
                    type={showPassphrase ? 'text' : 'password'}
                    className="input"
                    style={{ flex: 1 }}
                    value={passphrase}
                    onChange={(e) => setPassphrase(e.target.value)}
                    placeholder="Enter key passphrase..."
                    autoComplete="off"
                  />
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => setShowPassphrase((s) => !s)}
                  >
                    {showPassphrase ? 'Hide' : 'Show'}
                  </button>
                </div>
              </div>
            )}

            <div className="row-between">
              <span className="field-label" style={{ margin: 0 }}>
                Signature Format
              </span>
              <div className="segmented">
                <button
                  type="button"
                  className={signMode === 'cleartext' ? 'active' : ''}
                  onClick={() => setSignMode('cleartext')}
                >
                  Cleartext Signed
                </button>
                <button
                  type="button"
                  className={signMode === 'detached' ? 'active' : ''}
                  onClick={() => setSignMode('detached')}
                >
                  Detached Signature
                </button>
              </div>
            </div>

            <div>
              <label htmlFor="gpg-sign-msg" className="field-label">
                Message to Sign
              </label>
              <textarea
                id="gpg-sign-msg"
                className="textarea mono"
                rows={5}
                value={signMessage}
                onChange={(e) => setSignMessage(e.target.value)}
                placeholder="Enter text to sign..."
              />
            </div>

            {signError && <div className="alert alert-error">{signError}</div>}

            <div className="row">
              <button
                type="button"
                className="btn btn-primary"
                disabled={signBusy || !privSummary}
                onClick={() => void handleSign()}
              >
                {signBusy ? 'Signing...' : 'Sign Message'}
              </button>
            </div>
          </div>

          <div className="card stack">
            <div className="row-between">
              <label htmlFor="gpg-sign-out" className="field-label" style={{ margin: 0 }}>
                {signMode === 'cleartext' ? 'Cleartext Signed Message' : 'Detached PGP Signature'}
              </label>
              <div className="row">
                <CopyButton text={signOutput} />
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={!signOutput}
                  onClick={() =>
                    downloadText(
                      signOutput,
                      signMode === 'cleartext' ? 'signed-message.asc' : 'signature.sig',
                    )
                  }
                >
                  <IconDownload />
                  <span>{signMode === 'cleartext' ? 'Download .asc' : 'Download .sig'}</span>
                </button>
              </div>
            </div>
            <textarea
              id="gpg-sign-out"
              readOnly
              className="textarea mono"
              rows={18}
              value={signOutput}
              placeholder={
                signMode === 'cleartext'
                  ? '-----BEGIN PGP SIGNED MESSAGE-----'
                  : '-----BEGIN PGP SIGNATURE-----'
              }
            />
          </div>
        </div>
      )}
    </div>
  );
}
