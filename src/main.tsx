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

// Service worker: manual registration + forced update checks.
// The PWA precaches only icons/manifest (see vite.config.ts); the app
// shell and JS always come from the network so deploys show up on the
// next load instead of trapping visitors on a stale cached bundle.
// updateViaCache:'none' makes the browser fetch sw.js fresh (never
// from HTTP cache) on every update check, and we check on load, tab
// focus/visibility, back-online, and every 5 minutes while open.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  const hadController = Boolean(navigator.serviceWorker.controller);
  let updateBannerShown = false;
  const showUpdateBanner = () => {
    if (updateBannerShown) return;
    updateBannerShown = true;
    // Hidden tab: nothing to lose, reload straight into the new build.
    if (document.visibilityState === 'hidden') {
      window.location.reload();
      return;
    }
    const banner = document.createElement('div');
    banner.setAttribute('role', 'status');
    banner.style.cssText =
      'position:fixed;left:50%;transform:translateX(-50%);bottom:16px;z-index:99999;' +
      'display:flex;gap:12px;align-items:center;padding:12px 16px;border-radius:14px;' +
      'background:rgba(11,15,25,0.92);color:#e2e8f0;border:1px solid rgba(103,232,249,0.45);' +
      'font:600 14px system-ui,sans-serif;box-shadow:0 12px 40px rgba(0,0,0,0.5);max-width:92vw';
    const text = document.createElement('span');
    text.textContent = 'A new version of Alpha Genesis is ready.';
    const reloadBtn = document.createElement('button');
    reloadBtn.type = 'button';
    reloadBtn.textContent = 'Reload now';
    reloadBtn.style.cssText =
      'padding:8px 14px;border-radius:10px;border:0;cursor:pointer;' +
      'background:#22d3ee;color:#082f3a;font:700 14px system-ui,sans-serif;min-height:40px';
    reloadBtn.addEventListener('click', () => window.location.reload());
    const laterBtn = document.createElement('button');
    laterBtn.type = 'button';
    laterBtn.textContent = 'Later';
    laterBtn.style.cssText =
      'padding:8px 10px;border-radius:10px;border:1px solid rgba(148,163,184,0.5);cursor:pointer;' +
      'background:transparent;color:#cbd5e1;font:600 14px system-ui,sans-serif;min-height:40px';
    laterBtn.addEventListener('click', () => banner.remove());
    banner.append(text, reloadBtn, laterBtn);
    document.body.appendChild(banner);
  };
  // A new SW taking control means a deploy landed while this (old)
  // page is open. First-ever install has no prior controller: ignore.
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadController) showUpdateBanner();
  });
  window.addEventListener('load', () => {
    void navigator.serviceWorker
      .register('/sw.js', { scope: '/', updateViaCache: 'none' })
      .then((registration) => {
        const checkForUpdate = () => {
          void registration.update().catch(() => { /* offline/waking: next check retries */ });
        };
        checkForUpdate();
        window.setInterval(checkForUpdate, 5 * 60 * 1000);
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') checkForUpdate();
        });
        window.addEventListener('focus', checkForUpdate);
        window.addEventListener('online', checkForUpdate);
      })
      .catch(() => { /* SW unsupported/blocked: app still runs network-only */ });
  });
}

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>
);

