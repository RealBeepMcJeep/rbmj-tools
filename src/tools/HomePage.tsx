import { useState } from 'react';
import { IconSearch, IconShield, ToolIcon } from '../components/Icons';
import { TOOLS, type ToolRouteId } from '../lib/routes';

interface HomePageProps {
  onNavigate: (id: ToolRouteId) => void;
}

export default function HomePage({ onNavigate }: HomePageProps) {
  const [filter, setFilter] = useState('');
  const q = filter.trim().toLowerCase();
  const visible = q
    ? TOOLS.filter(
        (t) =>
          t.name.toLowerCase().includes(q) ||
          t.description.toLowerCase().includes(q) ||
          t.category.toLowerCase().includes(q) ||
          t.keywords.some((k) => k.includes(q)),
      )
    : TOOLS;

  return (
    <div className="stack" style={{ gap: 20 }}>
      <div className="home-hero">
        <div className="row-between" style={{ alignItems: 'flex-end', gap: 16 }}>
          <div>
            <h1>rbmj-tools</h1>
            <p>
              Fast, offline-capable, 100% client-side utilities. Zero tracking, zero network calls,
              zero server uploads.
            </p>
          </div>
          <div className="privacy-badge">
            <IconShield />
            <span>Runs entirely in your browser</span>
          </div>
        </div>
      </div>

      <div style={{ position: 'relative', maxWidth: 420 }}>
        <span
          style={{
            position: 'absolute',
            left: 11,
            top: '50%',
            transform: 'translateY(-50%)',
            color: 'var(--text-muted)',
            display: 'inline-flex',
            pointerEvents: 'none',
          }}
        >
          <IconSearch />
        </span>
        <input
          type="search"
          className="input"
          style={{ paddingLeft: 34 }}
          placeholder="Filter tools (e.g. qr, gpg, sqlite, markdown)..."
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          aria-label="Filter tools"
        />
      </div>

      <div className="tool-card-grid">
        {visible.map((tool) => (
          <a
            key={tool.id}
            href={tool.path}
            className="tool-card"
            onClick={(e) => {
              e.preventDefault();
              onNavigate(tool.id);
            }}
          >
            <div className="tool-card-head">
              <span className="tool-card-icon">
                <ToolIcon id={tool.id} size={18} />
              </span>
              <div>
                <h3>{tool.name}</h3>
                <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>{tool.category}</span>
              </div>
            </div>
            <p>{tool.description}</p>
          </a>
        ))}
      </div>

      {visible.length === 0 && (
        <div className="card" style={{ textAlign: 'center', color: 'var(--text-secondary)' }}>
          No tools matched &ldquo;{filter}&rdquo;.
        </div>
      )}
    </div>
  );
}
