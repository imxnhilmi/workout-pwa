/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';
import { driveApiVitePlugin } from './server/driveApiPlugin';
import { supabaseApiVitePlugin } from './server/supabaseApiPlugin';

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    driveApiVitePlugin(),
    supabaseApiVitePlugin(),
    VitePWA({
      registerType: 'autoUpdate',
      workbox: {
        clientsClaim: true,
        skipWaiting: true,
        cleanupOutdatedCaches: true,
      },
      manifest: {
        name: 'GymLog — Progressive Overload Tracker',
        short_name: 'GymLog',
        description: 'Offline-first progressive overload gym workout tracker',
        theme_color: '#0b0c0e',
        background_color: '#0b0c0e',
        display: 'standalone',
        orientation: 'portrait',
        icons: [
          {
            src: '/icon.svg',
            sizes: 'any',
            type: 'image/svg+xml',
            purpose: 'any maskable',
          },
        ],
      },
    }),
  ],
  test: {
    environment: 'jsdom',
    globals: true,
  },
});
