/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

// BASE_PATH lets the app live under a sub-path (e.g. GitHub Pages project sites: "/crate-digger/").
const base = process.env.BASE_PATH ?? '/';
// VITE_LITE=1 builds Crate Digger Lite, the shareable version (served at /app/lite/ next to the full app).
const lite = process.env.VITE_LITE === '1';

export default defineConfig({
  base,
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: lite ? 'Crate Digger Lite' : 'Crate Digger',
        short_name: lite ? 'Crate Digger' : 'Crate Digger',
        description: 'Discover now. Dig deeper later.',
        theme_color: '#1c1b19',
        background_color: '#1c1b19',
        display: 'standalone',
        orientation: 'portrait',
        id: base,
        // Catalyst serves a sub-folder's page only by its file name.
        start_url: lite ? `${base}index.html` : base,
        scope: base,
        // Reuse the open app window instead of starting another one.
        launch_handler: { client_mode: ['navigate-existing', 'auto'] },
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          { src: 'icon.svg', sizes: 'any', type: 'image/svg+xml' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        // The full app's worker must leave Lite (a separate app under /app/lite/) alone.
        navigateFallbackDenylist: lite ? [] : [/\/lite\//],
        // Never cache Spotify API traffic; album art is cached opportunistically.
        runtimeCaching: [
          {
            urlPattern: ({ url }) => url.hostname === 'i.scdn.co',
            handler: 'CacheFirst',
            options: {
              cacheName: 'artwork',
              expiration: { maxEntries: 400, maxAgeSeconds: 60 * 60 * 24 * 30 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
        ],
      },
    }),
  ],
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['src/test/setup.ts'],
    css: false,
  },
});
