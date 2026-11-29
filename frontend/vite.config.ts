import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules')) {
            if (id.includes('three') || id.includes('@mkkellogg/gaussian-splats-3d')) {
              return 'vendor-3d';
            }
            if (id.includes('xlsx')) {
              return 'vendor-excel';
            }
            if (id.includes('lucide-react')) {
              return 'vendor-icons';
            }
            if (id.includes('react') || id.includes('react-dom')) {
              return 'vendor-react';
            }
            return 'vendor-core';
          }
        }
      }
    },
    chunkSizeWarningLimit: 1200
  },
  server: {
    port: 5173,
    host: true,
    proxy: {
      '/uploads': {
        target: 'https://museumhcm.duckdns.org',
        changeOrigin: true,
        secure: false,
      },
      '/grafana': {
        target: 'https://museumhcm.duckdns.org',
        changeOrigin: true,
        secure: false,
        ws: false,
      }
    }
  }
});

