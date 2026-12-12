import { Component, lazy, Suspense, useCallback, useEffect, useState, type ReactNode } from 'react';
import { Layout } from './components/Layout';
import { parseHashRoute, TOOL_BY_ID, type ToolRouteId } from './lib/routes';
import {
  applyThemeToDocument,
  getSavedThemeMode,
  resolveTheme,
  saveThemeMode,
  type ResolvedTheme,
  type ThemeMode,
} from './lib/theme';
import { ThemeContext } from './lib/themeContext';

const HomePage = lazy(() => import('./tools/HomePage'));
const QrGenerateTool = lazy(() => import('./tools/QrGenerateTool'));
const QrScanTool = lazy(() => import('./tools/QrScanTool'));
const HashTool = lazy(() => import('./tools/HashTool'));
const EncryptTool = lazy(() => import('./tools/EncryptTool'));
const DiceTool = lazy(() => import('./tools/DiceTool'));
const Base64Tool = lazy(() => import('./tools/Base64Tool'));
const GpgTool = lazy(() => import('./tools/GpgTool'));
const SqliteTool = lazy(() => import('./tools/SqliteTool'));
const NotepadTool = lazy(() => import('./tools/NotepadTool'));
const MobTargetTool = lazy(() => import('./tools/MobTargetTool'));

function RouteLoader() {
  return (
    <div className="route-loading" role="status" aria-live="polite">
      <div className="spinner" />
      <span>Loading tool...</span>
    </div>
  );
}

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  error: Error | null;
}

class RouteErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  render() {
    if (this.state.error) {
      return (
        <div className="card stack" style={{ maxWidth: 520, margin: '40px auto' }}>
          <strong style={{ fontSize: 16 }}>Unable to load this tool</strong>
          <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: 13.5 }}>
            If this tab was open across a new deployment, reloading will fetch the latest assets.
          </p>
          <div className="alert alert-error mono" style={{ fontSize: 12 }}>
            {this.state.error.message || 'Unexpected rendering error.'}
          </div>
          <div className="row">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => window.location.reload()}
            >
              Reload app
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  const [route, setRoute] = useState<ToolRouteId>(() => parseHashRoute(window.location.hash));
  const [themeMode, setThemeModeState] = useState<ThemeMode>(() => getSavedThemeMode());
  const [resolvedTheme, setResolvedTheme] = useState<ResolvedTheme>(() =>
    resolveTheme(getSavedThemeMode()),
  );

  const setThemeMode = useCallback((next: ThemeMode) => {
    setThemeModeState(next);
    saveThemeMode(next);
    const resolved = resolveTheme(next);
    setResolvedTheme(resolved);
    applyThemeToDocument(resolved);
  }, []);

  useEffect(() => {
    const resolved = resolveTheme(themeMode);
    setResolvedTheme(resolved);
    applyThemeToDocument(resolved);

    if (themeMode !== 'system' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: light)');
    const handler = () => {
      const r = resolveTheme('system');
      setResolvedTheme(r);
      applyThemeToDocument(r);
    };
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, [themeMode]);

  useEffect(() => {
    const onHashChange = () => {
      setRoute(parseHashRoute(window.location.hash));
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  useEffect(() => {
    document.title =
      route === 'home' ? 'rbmj-tools' : `${TOOL_BY_ID[route].name} · rbmj-tools`;
  }, [route]);

  const navigate = useCallback((id: ToolRouteId) => {
    const targetHash = id === 'home' ? '#/' : `#/${id}`;
    if (window.location.hash !== targetHash) {
      window.location.hash = targetHash;
    } else {
      setRoute(id);
    }
  }, []);

  const renderTool = () => {
    switch (route) {
      case 'home':
        return <HomePage onNavigate={navigate} />;
      case 'qr-generate':
        return <QrGenerateTool />;
      case 'qr-scan':
        return <QrScanTool />;
      case 'hash':
        return <HashTool />;
      case 'encrypt':
        return <EncryptTool />;
      case 'dice':
        return <DiceTool />;
      case 'base64':
        return <Base64Tool />;
      case 'gpg':
        return <GpgTool />;
      case 'sqlite':
        return <SqliteTool />;
      case 'notepad':
        return <NotepadTool />;
      case 'mob-target':
        return <MobTargetTool />;
    }
  };

  return (
    <ThemeContext.Provider value={{ mode: themeMode, resolved: resolvedTheme, setMode: setThemeMode }}>
      <Layout route={route} onNavigate={navigate}>
        <RouteErrorBoundary key={route}>
          <Suspense fallback={<RouteLoader />}>{renderTool()}</Suspense>
        </RouteErrorBoundary>
      </Layout>
    </ThemeContext.Provider>
  );
}
