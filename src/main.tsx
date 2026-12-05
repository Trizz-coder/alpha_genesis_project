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

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>
);

