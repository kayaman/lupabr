import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    // NF PWA-1: Workbox-backed service worker + Web App Manifest. autoUpdate
    // is the right default for a chat app — no "click to update" dialog;
    // new versions land on the next visit. We deliberately don't precache
    // the GeoJSON map asset (lazy, big) or any /ask responses; runtime
    // caching handles the few assets that benefit.
    VitePWA({
      // We'll surface a brand-spec update toast ourselves via
      // `virtual:pwa-register/react`, so opt out of the auto registrar
      // and the autoUpdate behavior. The component decides when to apply.
      registerType: 'prompt',
      injectRegister: false,
      includeAssets: ['icon.svg', 'icon-maskable.svg'],
      workbox: {
        // Keep the precache list tight; large lazy chunks stay runtime-cached
        // so first-load is fast and the html2canvas-pro chunk only ships when
        // the user actually triggers a share / per-block export.
        globPatterns: ['**/*.{js,css,html,svg,woff2}'],
        globIgnores: ['**/html2canvas-pro*.js', '**/workbox-*.js'],
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api\//],
        runtimeCaching: [
          {
            // NF-B-2 choropleth GeoJSON — cache-first, 30 days.
            urlPattern: /\/br-states-geo\.json$/,
            handler: 'CacheFirst',
            options: {
              cacheName: 'lupa-geo',
              expiration: { maxEntries: 4, maxAgeSeconds: 30 * 24 * 3600 },
            },
          },
          {
            // Public /trending response — stale-while-revalidate, 5 min.
            urlPattern: /\/trending(\?|$)/,
            handler: 'StaleWhileRevalidate',
            options: {
              cacheName: 'lupa-trending',
              expiration: { maxEntries: 4, maxAgeSeconds: 5 * 60 },
            },
          },
        ],
      },
      // Manifest is cast through a permissive record because share_target
      // (NF PWA-4) isn't in vite-plugin-pwa's ManifestOptions type yet.
      manifest: {
        id: '/',
        scope: '/',
        start_url: '/',
        name: 'Lupa Brasil',
        short_name: 'Lupa',
        description: 'Converse com os dados do Portal da Transparência.',
        lang: 'pt-BR',
        dir: 'ltr',
        display: 'standalone',
        display_override: ['window-controls-overlay', 'standalone'],
        orientation: 'portrait',
        theme_color: '#103670', // azul-700
        background_color: '#F7F9FC', // paper-50
        categories: ['government', 'news', 'utilities'],
        icons: [
          { src: '/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
          {
            src: '/icon-maskable.svg',
            sizes: 'any',
            type: 'image/svg+xml',
            purpose: 'maskable',
          },
        ],
        // App shortcuts surface in the long-press menu on Android, the
        // start-menu jump-list on Windows, and the dock right-click on macOS.
        shortcuts: [
          {
            name: 'Nova conversa',
            short_name: 'Nova',
            url: '/?new=1',
            description: 'Começar uma nova pergunta no Lupa.',
          },
        ],
        // NF PWA-4: Web Share Target. When another app shares text into Lupa
        // (Android Chrome share-sheet, Windows Share, ChromeOS share-tray),
        // we receive at /?ask=<text>. App.tsx decodes the param on mount.
        share_target: {
          action: '/',
          method: 'GET',
          params: { title: 'title', text: 'ask', url: 'url' },
        },
        // biome-ignore lint/suspicious/noExplicitAny: see comment above manifest:
      } as any,
      devOptions: { enabled: false },
    }),
  ],
  resolve: {
    alias: {
      '@design-system': resolve(__dirname, '../../design-system'),
    },
  },
  server: {
    port: 5174,
  },
  build: {
    outDir: 'dist',
    // V-1: never ship sourcemaps with the public bundle. Re-enable per-build via
    // a separate UPLOAD_SOURCEMAPS path if/when error tracking is wired.
    sourcemap: false,
  },
});
