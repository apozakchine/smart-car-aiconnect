import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// The page and the API share one origin in development: /api goes to the server. That keeps the visitor cookie
// first party and lets a tunnel (for a phone) carry both with one address.
const api = process.env.API_URL ?? 'http://localhost:8787';

export default defineConfig({
  plugins: [react()],
  server: {
    host: true,
    port: 5173,
    // A tunnel's host name is not known in advance. Development only.
    allowedHosts: true,
    proxy: {
      '/api': { target: api, changeOrigin: false },
      '/.well-known': { target: api, changeOrigin: false },
    },
  },
});
