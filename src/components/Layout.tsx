import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { TOOLS, TOOL_BY_ID, type ToolRouteId } from '../lib/routes';
import { useTheme } from '../lib/themeContext';
import {
  IconClose,
  IconMenu,
  IconMonitor,
  IconMoon,
  IconSearch,
  IconShield,
  IconSidebarToggle,
  IconSun,
  ToolIcon,
} from './Icons';

interface LayoutProps {
  route: ToolRouteId;
  onNavigate: (id: ToolRouteId) => void;
  children: ReactNode;
}

const CATEGORIES: Array<'Data & Notes' | 'Encoding & QR' | 'Cryptography' | 'MUD & AI'> = [
  'Data & Notes',
  'Encoding & QR',
  'Cryptography',
  'MUD & AI',
];

export function Layout({ route, onNavigate, children }: LayoutProps) {
  const { mode, setMode } = useTheme();
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('rbmj-sidebar-collapsed') === '1';
    } catch {
      return false;
    }
  });
  const [mobileOpen, setMobileOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [selectedIdx, setSelectedIdx] = useState(0);
  const paletteInputRef = useRef<HTMLInputElement | null>(null);

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem('rbmj-sidebar-collapsed', next ? '1' : '0');
      } catch {
        // ignore
      }
      return next;
    });
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((open) => !open);
        setQuery('');
        setSelectedIdx(0);
      } else if (e.key === 'Escape') {
        setPaletteOpen(false);
        setMobileOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    if (paletteOpen) {
      setTimeout(() => paletteInputRef.current?.focus(), 20);
    }
  }, [paletteOpen]);

  const filteredTools = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return TOOLS;
    return TOOLS.filter(
      (t) =>
        t.name.toLowerCase().includes(q) ||
        t.description.toLowerCase().includes(q) ||
        t.category.toLowerCase().includes(q) ||
        t.keywords.some((k) => k.includes(q)),
    );
  }, [query]);

  const handleGo = (id: ToolRouteId) => {
    onNavigate(id);
    setMobileOpen(false);
    setPaletteOpen(false);
    setQuery('');
  };

  const currentTitle = route === 'home' ? 'rbmj-tools' : TOOL_BY_ID[route].name;
  const isFullWidth = route === 'notepad';

  return (
    <div className="app-shell">
      <header className="mobile-topbar">
        <div className="row" style={{ gap: 8 }}>
          <button
            type="button"
            className="btn btn-ghost btn-icon"
            aria-label="Open navigation menu"
            onClick={() => setMobileOpen(true)}
          >
            <IconMenu />
          </button>
          <a
            href="#/"
            className="brand"
            onClick={(e) => {
              e.preventDefault();
              handleGo('home');
            }}
          >
            <span className="brand-mark">rt</span>
            <span>{currentTitle}</span>
          </a>
        </div>
        <button
          type="button"
          className="btn btn-ghost btn-icon"
          aria-label="Search tools"
          onClick={() => {
            setPaletteOpen(true);
            setQuery('');
            setSelectedIdx(0);
          }}
        >
          <IconSearch size={18} />
        </button>
      </header>

      {mobileOpen && (
        <div
          className="mobile-overlay"
          onClick={() => setMobileOpen(false)}
          aria-hidden="true"
        />
      )}

      <aside
        className={`sidebar${collapsed ? ' collapsed' : ''}${mobileOpen ? ' mobile-open' : ''}`}
        aria-label="Tool navigation"
      >
        <div className="sidebar-header">
          <a
            href="#/"
            className="brand"
            title="rbmj-tools Home"
            onClick={(e) => {
              e.preventDefault();
              handleGo('home');
            }}
          >
            <span className="brand-mark">rt</span>
            {!collapsed && <span>rbmj-tools</span>}
          </a>
          <button
            type="button"
            className="btn btn-ghost btn-icon"
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            onClick={() => {
              if (mobileOpen) {
                setMobileOpen(false);
              } else {
                toggleCollapsed();
              }
            }}
          >
            {mobileOpen ? <IconClose /> : <IconSidebarToggle />}
          </button>
        </div>

        {!collapsed && (
          <div className="sidebar-search-wrap">
            <button
              type="button"
              className="sidebar-search-btn"
              onClick={() => {
                setPaletteOpen(true);
                setQuery('');
                setSelectedIdx(0);
              }}
            >
              <IconSearch />
              <span>Quick jump...</span>
              <span className="kbd">⌘K</span>
            </button>
          </div>
        )}

        <nav className="sidebar-nav">
          <a
            href="#/"
            className={`nav-item${route === 'home' ? ' active' : ''}`}
            title="All Tools"
            onClick={(e) => {
              e.preventDefault();
              handleGo('home');
            }}
          >
            <ToolIcon id="home" />
            {!collapsed && <span>All Tools</span>}
          </a>

          {CATEGORIES.map((category) => (
            <div key={category}>
              {!collapsed && <div className="nav-section-label">{category}</div>}
              {TOOLS.filter((t) => t.category === category).map((tool) => (
                <a
                  key={tool.id}
                  href={tool.path}
                  className={`nav-item${route === tool.id ? ' active' : ''}`}
                  title={tool.name}
                  onClick={(e) => {
                    e.preventDefault();
                    handleGo(tool.id);
                  }}
                >
                  <ToolIcon id={tool.id} />
                  {!collapsed && <span>{tool.shortName}</span>}
                </a>
              ))}
            </div>
          ))}
        </nav>

        <div className="sidebar-footer">
          {!collapsed && (
            <div className="privacy-badge" title="Everything runs locally in your browser">
              <IconShield />
              <span>100% local · no server</span>
            </div>
          )}
          <div className="theme-switcher" role="group" aria-label="Theme">
            <button
              type="button"
              className={`theme-btn${mode === 'light' ? ' active' : ''}`}
              onClick={() => setMode('light')}
              title="Light theme"
              aria-label="Light theme"
            >
              <IconSun />
              {!collapsed && <span>Light</span>}
            </button>
            <button
              type="button"
              className={`theme-btn${mode === 'dark' ? ' active' : ''}`}
              onClick={() => setMode('dark')}
              title="Dark theme"
              aria-label="Dark theme"
            >
              <IconMoon />
              {!collapsed && <span>Dark</span>}
            </button>
            <button
              type="button"
              className={`theme-btn${mode === 'system' ? ' active' : ''}`}
              onClick={() => setMode('system')}
              title="System theme"
              aria-label="System theme"
            >
              <IconMonitor />
              {!collapsed && <span>Auto</span>}
            </button>
          </div>
        </div>
      </aside>

      <main className="main-area">
        <div className={`page-container${isFullWidth ? ' full-width' : ''}`}>{children}</div>
      </main>

      {paletteOpen && (
        <div
          className="modal-backdrop"
          onClick={() => setPaletteOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Quick tool search"
        >
          <div className="modal-box" onClick={(e) => e.stopPropagation()}>
            <div className="palette-input-wrap">
              <IconSearch size={17} />
              <input
                ref={paletteInputRef}
                type="text"
                className="palette-input"
                placeholder="Jump to a tool..."
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setSelectedIdx(0);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    setSelectedIdx((i) => Math.min(i + 1, Math.max(0, filteredTools.length - 1)));
                  } else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    setSelectedIdx((i) => Math.max(i - 1, 0));
                  } else if (e.key === 'Enter' && filteredTools[selectedIdx]) {
                    e.preventDefault();
                    handleGo(filteredTools[selectedIdx].id);
                  }
                }}
              />
              <span className="kbd">ESC</span>
            </div>
            <div className="palette-list">
              {filteredTools.length === 0 ? (
                <div style={{ padding: '18px', textAlign: 'center', color: 'var(--text-secondary)' }}>
                  No matching tools.
                </div>
              ) : (
                filteredTools.map((tool, idx) => (
                  <button
                    key={tool.id}
                    type="button"
                    className={`palette-item${idx === selectedIdx ? ' selected' : ''}`}
                    onMouseEnter={() => setSelectedIdx(idx)}
                    onClick={() => handleGo(tool.id)}
                  >
                    <span className="tool-card-icon" style={{ width: 30, height: 30 }}>
                      <ToolIcon id={tool.id} size={16} />
                    </span>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 600, fontSize: 13.5 }}>{tool.name}</div>
                      <div
                        style={{
                          fontSize: 12,
                          color: 'var(--text-secondary)',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {tool.description}
                      </div>
                    </div>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
