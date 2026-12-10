import { useEffect, useId, useRef, useState } from 'react';
import { IconDownload } from '../components/Icons';
import { downloadText, triggerDownload } from '../lib/download';
import type { ResolvedTheme } from '../lib/theme';

let mermaidLoaderPromise: Promise<typeof import('mermaid').default> | null = null;
let lastInitializedTheme: ResolvedTheme | null = null;

async function getMermaid(theme: ResolvedTheme) {
  if (!mermaidLoaderPromise) {
    mermaidLoaderPromise = import('mermaid').then((m) => m.default);
  }
  const mermaid = await mermaidLoaderPromise;
  if (lastInitializedTheme !== theme) {
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      theme: theme === 'dark' ? 'dark' : 'default',
      suppressErrorRendering: true,
    });
    lastInitializedTheme = theme;
  }
  return mermaid;
}

async function svgToPngBlob(svgMarkup: string, isDark: boolean): Promise<Blob> {
  const parser = new DOMParser();
  const doc = parser.parseFromString(svgMarkup, 'image/svg+xml');
  const svgEl = doc.documentElement;
  let width = 800;
  let height = 500;
  const vb = svgEl.getAttribute('viewBox');
  if (vb) {
    const parts = vb.split(/[\s,]+/).map(Number);
    if (parts.length === 4 && parts[2] > 0 && parts[3] > 0) {
      width = Math.ceil(parts[2]);
      height = Math.ceil(parts[3]);
    }
  }
  const scale = 2;
  const canvas = document.createElement('canvas');
  canvas.width = Math.min(4096, Math.max(200, width * scale));
  canvas.height = Math.min(4096, Math.max(200, height * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable.');
  ctx.fillStyle = isDark ? '#0d1117' : '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const svgBlob = new Blob([svgMarkup], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(svgBlob);
  try {
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('Failed to rasterize SVG.'));
      img.src = url;
    });
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Failed to create PNG.'));
      }, 'image/png');
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

interface MermaidPreviewProps {
  code: string;
  theme: ResolvedTheme;
  compact?: boolean;
}

export default function MermaidPreview({ code, theme, compact = false }: MermaidPreviewProps) {
  const rawId = useId().replace(/[^a-zA-Z0-9]/g, '');
  const renderCountRef = useRef(0);
  const [svg, setSvg] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);

  useEffect(() => {
    const trimmed = code.trim();
    if (!trimmed) {
      setSvg('');
      setError(null);
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const mermaid = await getMermaid(theme);
        // Validate first so incomplete syntax while typing never pollutes the DOM or throws uncaught errors
        await mermaid.parse(trimmed, { suppressErrors: false });
        const uniqueId = `mmd-${rawId}-${++renderCountRef.current}`;
        const rendered = await mermaid.render(uniqueId, trimmed);
        if (!cancelled) {
          setSvg(rendered.svg);
          setError(null);
        }
      } catch (err) {
        if (!cancelled) {
          const msg = err instanceof Error ? err.message : 'Invalid Mermaid syntax';
          setError(msg.split('\n')[0]);
        }
      }
    }, compact ? 60 : 250);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [code, theme, rawId, compact]);

  const handleDownloadPng = async () => {
    if (!svg) return;
    try {
      const blob = await svgToPngBlob(svg, theme === 'dark');
      triggerDownload(blob, 'diagram.png');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'PNG export failed.');
    }
  };

  if (compact) {
    return (
      <div style={{ margin: '12px 0' }} data-testid="markdown-mermaid-diagram">
        {svg ? (
          <div
            className="mermaid-canvas"
            style={{ minHeight: 120 }}
            // Rendered by Mermaid in securityLevel: 'strict'
            dangerouslySetInnerHTML={{ __html: svg }}
          />
        ) : null}
        {error && (
          <div className="alert alert-warning" style={{ marginTop: 6, fontSize: 12 }}>
            Mermaid syntax: {error}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="mermaid-viewport" data-testid="mermaid-preview">
      <div className="row-between">
        <div className="row">
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => setZoom((z) => Math.max(0.4, Math.round((z - 0.15) * 100) / 100))}
          >
            −
          </button>
          <span className="badge mono">{Math.round(zoom * 100)}%</span>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => setZoom((z) => Math.min(3, Math.round((z + 0.15) * 100) / 100))}
          >
            +
          </button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setZoom(1)}>
            Reset
          </button>
        </div>

        <div className="row">
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={!svg}
            onClick={() => downloadText(svg, 'diagram.svg', 'image/svg+xml;charset=utf-8')}
          >
            <IconDownload />
            <span>SVG</span>
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={!svg}
            onClick={() => void handleDownloadPng()}
          >
            <IconDownload />
            <span>PNG</span>
          </button>
        </div>
      </div>

      {error && (
        <div
          className="alert alert-warning"
          style={{ padding: '7px 10px', fontSize: 12 }}
          data-testid="mermaid-error-bar"
        >
          Syntax notice (showing last valid diagram): {error}
        </div>
      )}

      <div className="mermaid-canvas">
        {svg ? (
          <div
            style={{
              transform: `scale(${zoom})`,
              transformOrigin: 'center center',
              transition: 'transform 0.12s ease',
            }}
            data-testid="mermaid-svg-container"
            dangerouslySetInnerHTML={{ __html: svg }}
          />
        ) : (
          <div style={{ color: 'var(--text-secondary)', fontSize: 13 }}>
            Type a Mermaid diagram (e.g. <code>flowchart LR; A--&gt;B</code>) to see a live preview.
          </div>
        )}
      </div>
    </div>
  );
}
