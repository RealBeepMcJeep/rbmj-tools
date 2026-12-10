import { useCallback, useEffect, useRef, useState, type DragEvent } from 'react';
import { CopyButton } from '../components/CopyButton';
import { ToolIcon } from '../components/Icons';
import { createQrScannerEngine, type QrScannerEngine } from '../lib/qrDecoder';

interface ScanEntry {
  id: string;
  value: string;
  format: string;
  source: 'camera' | 'image';
  timestamp: string;
}

function getSafeHttpUrl(value: string): string | null {
  try {
    const u = new URL(value.trim());
    if (u.protocol === 'http:' || u.protocol === 'https:') {
      return u.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export default function QrScanTool() {
  const [engine, setEngine] = useState<QrScannerEngine | null>(null);
  const [cameraState, setCameraState] = useState<'idle' | 'starting' | 'scanning' | 'paused'>('idle');
  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const [flash, setFlash] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [history, setHistory] = useState<ScanEntry[]>([]);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const enginePromiseRef = useRef<Promise<QrScannerEngine> | null>(null);
  const rafRef = useRef<number | null>(null);
  const pausedRef = useRef(false);
  const scanningRef = useRef(false);
  const startRequestIdRef = useRef(0);
  const lastValueRef = useRef<string | null>(null);
  const lastScanTimeRef = useRef<number>(0);

  const getEngine = useCallback(async () => {
    if (!enginePromiseRef.current) {
      enginePromiseRef.current = createQrScannerEngine();
    }
    const resolved = await enginePromiseRef.current;
    setEngine(resolved);
    return resolved;
  }, []);

  // Initialize best available scanner engine on mount (native -> ZXing WASM -> pure-JS fallback)
  useEffect(() => {
    let active = true;
    void getEngine()
      .then((resolved) => {
        if (active) setEngine(resolved);
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof Error ? err.message : 'Failed to initialize QR scanner.');
        }
      });
    return () => {
      active = false;
    };
  }, [getEngine]);

  const recordScan = useCallback((value: string, format: string, source: 'camera' | 'image') => {
    const now = Date.now();
    // Deduplicate consecutive identical camera reads within 2.5 seconds
    if (
      source === 'camera' &&
      lastValueRef.current === value &&
      now - lastScanTimeRef.current < 2500
    ) {
      return;
    }
    lastValueRef.current = value;
    lastScanTimeRef.current = now;

    setFlash(true);
    setTimeout(() => setFlash(false), 380);

    const entry: ScanEntry = {
      id: `${now}-${Math.random().toString(36).slice(2, 7)}`,
      value,
      format,
      source,
      timestamp: new Date(now).toLocaleTimeString(),
    };
    setHistory((prev) => [entry, ...prev].slice(0, 50));
  }, []);

  const stopCamera = useCallback(() => {
    startRequestIdRef.current += 1;
    scanningRef.current = false;
    pausedRef.current = false;
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraState('idle');
  }, []);

  // Always stop all MediaStreamTracks on unmount
  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, [stopCamera]);

  const refreshDevices = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const videoInputs = devices.filter((d) => d.kind === 'videoinput');
      setCameras(videoInputs);
    } catch {
      // ignore enumeration errors
    }
  }, []);

  const startCamera = useCallback(
    async (deviceIdOverride?: string) => {
      setError(null);
      if (!navigator.mediaDevices?.getUserMedia) {
        setError('Camera access is unavailable in this browser or context (requires HTTPS or localhost).');
        return;
      }

      stopCamera();
      const reqId = ++startRequestIdRef.current;
      setCameraState('starting');

      const chosenId = deviceIdOverride ?? selectedDeviceId;
      const videoConstraints: MediaTrackConstraints = chosenId
        ? { deviceId: { exact: chosenId } }
        : { facingMode: { ideal: 'environment' } };

      let acquiredStream: MediaStream | null = null;
      const releaseAcquired = () => {
        if (acquiredStream) {
          for (const track of acquiredStream.getTracks()) {
            track.stop();
          }
          if (videoRef.current && videoRef.current.srcObject === acquiredStream) {
            videoRef.current.srcObject = null;
          }
          if (streamRef.current === acquiredStream) {
            streamRef.current = null;
          }
          acquiredStream = null;
        }
      };

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: videoConstraints,
          audio: false,
        });
        acquiredStream = stream;

        if (startRequestIdRef.current !== reqId) {
          releaseAcquired();
          return;
        }

        const video = videoRef.current;
        if (!video) {
          releaseAcquired();
          stopCamera();
          return;
        }
        streamRef.current = stream;
        video.srcObject = stream;
        await video.play();

        if (startRequestIdRef.current !== reqId) {
          releaseAcquired();
          return;
        }

        await refreshDevices();
        if (startRequestIdRef.current !== reqId) {
          releaseAcquired();
          return;
        }

        const activeTrack = stream.getVideoTracks()[0];
        const activeDeviceId = activeTrack?.getSettings().deviceId;
        if (activeDeviceId && !chosenId) {
          setSelectedDeviceId(activeDeviceId);
        }

        const activeEngine = await getEngine();
        if (startRequestIdRef.current !== reqId) {
          releaseAcquired();
          return;
        }

        scanningRef.current = true;
        pausedRef.current = false;
        setCameraState('scanning');

        let busy = false;
        let lastFrameAt = 0;
        const minFrameIntervalMs = activeEngine.kind === 'pure-js' ? 150 : 0;

        const tick = async () => {
          if (!scanningRef.current || startRequestIdRef.current !== reqId) return;
          const now = performance.now();
          if (
            !pausedRef.current &&
            !busy &&
            video.readyState >= 2 &&
            now - lastFrameAt >= minFrameIntervalMs
          ) {
            busy = true;
            lastFrameAt = now;
            try {
              const results = await activeEngine.detectVideo(video);
              if (startRequestIdRef.current !== reqId) return;
              for (const r of results) {
                if (r.rawValue) {
                  recordScan(r.rawValue, r.format || 'qr_code', 'camera');
                }
              }
            } catch {
              // Ignore transient frame decode issues
            } finally {
              busy = false;
            }
          }
          if (scanningRef.current && startRequestIdRef.current === reqId) {
            rafRef.current = requestAnimationFrame(() => {
              void tick();
            });
          }
        };

        rafRef.current = requestAnimationFrame(() => {
          void tick();
        });
      } catch (err) {
        releaseAcquired();
        if (startRequestIdRef.current === reqId) {
          stopCamera();
          setError(
            err instanceof Error
              ? `Could not start camera: ${err.message}`
              : 'Could not start camera.',
          );
        }
      }
    },
    [getEngine, recordScan, refreshDevices, selectedDeviceId, stopCamera],
  );

  const togglePause = () => {
    if (cameraState === 'scanning') {
      pausedRef.current = true;
      videoRef.current?.pause();
      setCameraState('paused');
    } else if (cameraState === 'paused') {
      pausedRef.current = false;
      void videoRef.current?.play();
      setCameraState('scanning');
    }
  };

  const scanImageBlob = useCallback(
    async (blob: Blob) => {
      setError(null);
      try {
        const activeEngine = await getEngine();
        const bitmap = await createImageBitmap(blob);
        try {
          const results = await activeEngine.detectImage(bitmap);
          if (results.length === 0) {
            setError('No QR code was detected in that image.');
          } else {
            for (const r of results) {
              if (r.rawValue) {
                recordScan(r.rawValue, r.format || 'qr_code', 'image');
              }
            }
          }
        } finally {
          bitmap.close();
        }
      } catch (err) {
        setError(
          err instanceof Error ? `Failed to decode image: ${err.message}` : 'Failed to decode image.',
        );
      }
    },
    [getEngine, recordScan],
  );

  // Global paste handler for screenshots (Cmd/Ctrl+V)
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) {
            e.preventDefault();
            void scanImageBlob(file);
            return;
          }
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [scanImageBlob]);

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      void scanImageBlob(file);
    }
  };

  const latest = history[0] ?? null;
  const latestSafeUrl = latest ? getSafeHttpUrl(latest.value) : null;

  return (
    <div className="stack" style={{ gap: 18 }}>
      <div className="tool-header">
        <div>
          <h1 className="tool-title">
            <ToolIcon id="qr-scan" size={22} />
            QR Code Scanner
          </h1>
          <p className="tool-subtitle">
            Scan via camera, uploaded image, drag-and-drop, or clipboard paste (⌘V / Ctrl+V) 100%
            locally in your browser.
          </p>
        </div>
        <span
          className={`badge ${
            !engine ? '' : engine.kind === 'pure-js' ? 'badge-warning' : 'badge-success'
          }`}
          data-testid="qr-engine-badge"
        >
          {engine ? engine.label : 'Initializing Scanner...'}
        </span>
      </div>

      {engine?.kind === 'pure-js' && (
        <div className="alert alert-warning" role="status" data-testid="qr-wasm-warning">
          <strong>
            {engine.fallbackReason === 'wasm-init-failed'
              ? 'WebAssembly could not initialize — running in pure-JS fallback mode.'
              : 'WebAssembly is disabled in your browser — running in pure-JS fallback mode.'}
          </strong>{' '}
          QR scanning still works 100% locally via pure JavaScript, but performance is reduced and
          tolerance for low-light, blurry, or angled QR codes is lower than ZXing WebAssembly.
          Enabling WebAssembly (for example, setting{' '}
          <code className="mono">javascript.options.wasm = true</code> in Firefox{' '}
          <code className="mono">about:config</code> or adjusting site privacy settings) restores
          full speed.
        </div>
      )}

      {error && <div className="alert alert-error">{error}</div>}

      <div className="grid-2">
        <div className="card stack">
          <div className="card-title">
            <span>Live Camera Scanner</span>
            <span className="badge">{cameraState}</span>
          </div>

          <div className="scanner-video-wrap">
            <video ref={videoRef} playsInline muted autoPlay />
            <div className={`scanner-reticle${flash ? ' flash' : ''}`} />
            {cameraState === 'idle' && (
              <div
                style={{
                  position: 'absolute',
                  color: '#fff',
                  fontSize: 13,
                  background: 'rgba(0,0,0,0.65)',
                  padding: '8px 14px',
                  borderRadius: 8,
                }}
              >
                Camera stopped
              </div>
            )}
          </div>

          <div className="row" style={{ gap: 8 }}>
            {cameraState === 'idle' ? (
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => void startCamera()}
              >
                Start Camera
              </button>
            ) : (
              <>
                <button type="button" className="btn btn-secondary" onClick={togglePause}>
                  {cameraState === 'paused' ? 'Resume' : 'Pause'}
                </button>
                <button type="button" className="btn btn-danger" onClick={stopCamera}>
                  Stop Camera
                </button>
              </>
            )}

            {cameras.length > 0 && (
              <select
                className="select"
                style={{ width: 'auto', minWidth: 180, flex: 1 }}
                aria-label="Select camera"
                value={selectedDeviceId}
                onChange={(e) => {
                  const id = e.target.value;
                  setSelectedDeviceId(id);
                  if (cameraState !== 'idle') {
                    void startCamera(id);
                  }
                }}
              >
                {cameras.map((cam, idx) => (
                  <option key={cam.deviceId || idx} value={cam.deviceId}>
                    {cam.label || `Camera ${idx + 1}`}
                  </option>
                ))}
              </select>
            )}
          </div>
        </div>

        <div className="stack">
          <div className="card stack">
            <div className="card-title">
              <span>Scan from Image</span>
              <span className="badge">Drop · Pick · Paste</span>
            </div>

            <div
              className={`dropzone${dragging ? ' dragging' : ''}`}
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={handleDrop}
              onClick={() => document.getElementById('qr-file-input')?.click()}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  document.getElementById('qr-file-input')?.click();
                }
              }}
            >
              <div style={{ fontWeight: 600, marginBottom: 4 }}>
                Drop a QR image here, click to pick, or press ⌘V / Ctrl+V
              </div>
              <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                Supports PNG, JPEG, WebP, GIF, BMP screenshots — decoded 100% locally
              </div>
              <input
                id="qr-file-input"
                type="file"
                accept="image/*"
                style={{ display: 'none' }}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) {
                    void scanImageBlob(file);
                    e.target.value = '';
                  }
                }}
              />
            </div>

            {latest && (
              <div className="stack" style={{ gap: 8 }}>
                <div className="row-between">
                  <span className="badge badge-success">Latest Result ({latest.source})</span>
                  <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                    {latest.timestamp}
                  </span>
                </div>
                <pre
                  className="mono"
                  data-testid="qr-latest-result"
                  style={{
                    margin: 0,
                    padding: 12,
                    borderRadius: 8,
                    background: 'var(--bg-canvas)',
                    border: '1px solid var(--border-default)',
                    whiteSpace: 'pre-wrap',
                    wordBreak: 'break-all',
                  }}
                >
                  {latest.value}
                </pre>
                <div className="row">
                  <CopyButton text={latest.value} label="Copy Value" />
                  {latestSafeUrl && (
                    <a
                      href={latestSafeUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="btn btn-primary btn-sm"
                    >
                      Open URL
                    </a>
                  )}
                </div>
              </div>
            )}
          </div>

          <div className="card stack">
            <div className="card-title">
              <span>Scan History ({history.length})</span>
              {history.length > 0 && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => setHistory([])}
                >
                  Clear
                </button>
              )}
            </div>

            {history.length === 0 ? (
              <div style={{ color: 'var(--text-secondary)', fontSize: 13 }}>
                Scanned QR codes will appear here.
              </div>
            ) : (
              <div className="stack" style={{ maxHeight: 260, overflowY: 'auto', gap: 8 }}>
                {history.map((item) => {
                  const safeUrl = getSafeHttpUrl(item.value);
                  return (
                    <div
                      key={item.id}
                      style={{
                        padding: 10,
                        borderRadius: 8,
                        background: 'var(--bg-canvas)',
                        border: '1px solid var(--border-muted)',
                      }}
                    >
                      <div className="row-between" style={{ marginBottom: 4 }}>
                        <span className="badge">{item.source}</span>
                        <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                          {item.timestamp}
                        </span>
                      </div>
                      <div
                        className="mono"
                        style={{ wordBreak: 'break-all', fontSize: 12.5, marginBottom: 6 }}
                      >
                        {item.value}
                      </div>
                      <div className="row">
                        <CopyButton text={item.value} />
                        {safeUrl && (
                          <a
                            href={safeUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="btn btn-secondary btn-sm"
                          >
                            Open URL
                          </a>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
