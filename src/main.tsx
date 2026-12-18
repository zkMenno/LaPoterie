import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import { App } from './App';
import { AppErrorBoundary } from './components/AppErrorBoundary';
import { ConfirmHost } from './components/ConfirmDialog';

// After a deploy, an open tab still points at the old hashed chunks, which no longer exist.
// Opening Design mode (lazy CatalogDrawer / DesignToolbar) then failed and React unmounted
// everything: a white page until refresh. Vite emits `vite:preloadError` for that case: reload
// once to get the new build. The sessionStorage guard stops a reload loop if the chunk is truly broken.
const RELOAD_KEY = 'lp-chunk-reload-at';
window.addEventListener('vite:preloadError', (event) => {
  // No working storage = no loop guard: do not reload, let the error boundary show its Reload card.
  try {
    const last = Number(sessionStorage.getItem(RELOAD_KEY) || 0);
    if (Date.now() - last < 30_000) return;
    sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
  } catch {
    return;
  }
  event.preventDefault();
  window.location.reload();
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppErrorBoundary>
      <App />
      <ConfirmHost />
    </AppErrorBoundary>
  </StrictMode>
);
