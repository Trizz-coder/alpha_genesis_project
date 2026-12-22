import {Buffer} from 'buffer';
if (typeof globalThis.Buffer === 'undefined') {
  globalThis.Buffer = Buffer;
}
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import {ErrorBoundary} from './components/ErrorBoundary.tsx';
import './index.css';

function isExtensionWalletNoise(reasonOrMsg: unknown, filename?: string): boolean {
  if (filename && /^(chrome|moz|safari)-extension:\/\//i.test(filename)) {
    return true;
  }
  const msg =
    reasonOrMsg instanceof Error
      ? `${reasonOrMsg.message}\n${reasonOrMsg.stack || ''}`
      : typeof reasonOrMsg === 'object' && reasonOrMsg !== null && 'message' in reasonOrMsg
        ? String((reasonOrMsg as {message: unknown}).message)
        : String(reasonOrMsg || '');
  return (
    msg.includes('Failed to connect to MetaMask') ||
    /^(chrome|moz|safari)-extension:\/\//im.test(msg) ||
    msg.includes('chrome-extension://')
  );
}

window.addEventListener('unhandledrejection', (event) => {
  if (isExtensionWalletNoise(event.reason)) {
    event.preventDefault();
  }
});

window.addEventListener('error', (event) => {
  if (isExtensionWalletNoise(event.error || event.message, event.filename)) {
    event.preventDefault();
  }
});

// In-tab keepalive (free hosting, no external pinger): while this tab is
// visible and the user has interacted in the last 20 minutes, ping health
// every 9 minutes so the free Render instance does not fall asleep
// mid-session and make the next AI chat wait through a wake-up. Stops
// when the tab is hidden/idle, so it does not burn free instance hours.
{
  let lastActiveAt = Date.now();
  const markActive = () => { lastActiveAt = Date.now(); };
  window.addEventListener('pointerdown', markActive, { passive: true });
  window.addEventListener('keydown', markActive);
  window.setInterval(() => {
    if (document.visibilityState !== 'visible') return;
    if (Date.now() - lastActiveAt > 20 * 60 * 1000) return;
    void import('./services/apiRequest.ts')
      .then(({ apiRequest }) =>
        apiRequest('/api/health', { wakeUpDelaysMs: [], timeoutMs: 15_000 }),
      )
      .catch(() => { /* wake-up handling lives in the AI client */ });
  }, 9 * 60 * 1000);
}

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>
);

