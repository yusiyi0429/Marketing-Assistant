import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { API_PORT, WEB_PORT } from '../src/config.ts';

const api = `http://127.0.0.1:${API_PORT}`;

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: '127.0.0.1',
    port: WEB_PORT,
    strictPort: true,
    proxy: { '/api': api, '/healthz': api },
    fs: { allow: ['..'] }, // 和服务共用 src/api.ts
  },
});
