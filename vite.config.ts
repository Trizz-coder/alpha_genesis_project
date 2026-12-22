import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';
import {nodePolyfills} from 'vite-plugin-node-polyfills';
import {VitePWA} from 'vite-plugin-pwa';
import wasm from 'vite-plugin-wasm';

export default defineConfig(() => {
  return {
    build: {
      target: 'esnext',
    },
    plugins: [
      wasm(),
      nodePolyfills({
        globals: {
          Buffer: true,
          process: true,
        },
        protocolImports: true,
      }),
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'autoUpdate',
        // Registration is manual in src/main.tsx so we can force update
        // checks (load/focus/visible/online/interval) with
        // updateViaCache:'none' instead of relying on the injected
        // registerSW.js, which left visitors on a stale bundle.
        injectRegister: false,
        // (icons/manifest precached via workbox.globPatterns below)
        manifest: {
          id: '/',
          name: 'Alpha Genesis Crypto & Protocol Suite',
          short_name: 'AlphaGenesis',
          description:
            'Cross-platform cryptocurrency wallet, DEX AMM, staking, lending, DAO governance, and multi-chain Substrate/ILP/EVM bridge.',
          theme_color: '#0B0F19',
          background_color: '#0B0F19',
          display: 'standalone',
          start_url: '/',
          scope: '/',
          icons: [
            {
              src: '/pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          // Take over immediately on deploy and drop old precaches, so
          // visitors don't keep running a stale bundle (with old retry
          // behaviour) after frequent pushes. Existing installs migrate:
          // the new sw.js is served no-cache at the same URL, activates
          // via skipWaiting/clientsClaim, and cleanupOutdatedCaches
          // deletes the old ~9.7MB app precache.
          skipWaiting: true,
          clientsClaim: true,
          cleanupOutdatedCaches: true,
          // Precache ONLY PWA icons + manifest. index.html and JS/CSS
          // are deliberately NOT precached: precaching the shell is
          // what trapped visitors on an old bundle (old error wording
          // surviving hard-refresh). The shell always comes from the
          // network (server serves it no-cache; SPA fallback handles
          // routes), so a deploy is visible on the next load.
          // (the plugin itself adds manifest.webmanifest + the
          // manifest icons to the precache; listing them here too
          // would duplicate entries)
          globPatterns: ['icon.svg', 'apple-touch-icon.png'],
          // No offline navigation fallback to a cached index.html.
          // (Explicit undefined overrides the plugin's index.html
          // default.) Navigations are NetworkOnly below.
          navigateFallback: undefined,
          runtimeCaching: [
            {
              urlPattern: ({ url }) => url.pathname.startsWith('/api/') || url.pathname.startsWith('/ws/'),
              handler: 'NetworkOnly',
            },
            {
              // Page loads always hit the network for the fresh shell.
              urlPattern: ({ request }) => request.mode === 'navigate',
              handler: 'NetworkOnly',
            },
            {
              // Content-hashed build assets are immutable by name, so
              // runtime-caching them is safe and fast: a new deploy's
              // fresh index.html references new hashes, never these.
              urlPattern: ({ url }) => url.pathname.startsWith('/assets/'),
              handler: 'CacheFirst',
              options: {
                cacheName: 'alpha-genesis-hashed-assets',
                expiration: { maxEntries: 120, maxAgeSeconds: 30 * 24 * 60 * 60 },
                cacheableResponse: { statuses: [0, 200] },
              },
            },
          ],
        },
        devOptions: {
          enabled: true,
          type: 'module',
        },
      }),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
