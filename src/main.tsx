import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/global.css';
import App from './App';
import { applyThemeToDocument, getSavedThemeMode, resolveTheme } from './lib/theme';

applyThemeToDocument(resolveTheme(getSavedThemeMode()));

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
