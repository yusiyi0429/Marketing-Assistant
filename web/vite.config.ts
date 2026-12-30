import { resolve } from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { API_PORT, WEB_DIST, WEB_PORT } from '../src/config.ts';

const api = `http://127.0.0.1:${API_PORT}`;

export default defineConfig({
  appType: 'mpa', // 没有的地址就是 404，不拿工作台顶上
  plugins: [react(), tailwindcss()],
  // 两个入口：客户经理工作台，本体平台。开发时 /ontology 由 Vite 找到 ontology.html
  build: { outDir: WEB_DIST, emptyOutDir: true, rolldownOptions: { input: ['index.html', 'ontology.html'].map((page) => resolve(import.meta.dirname, page)) } },
  server: {
    host: '127.0.0.1',
    port: WEB_PORT,
    strictPort: true,
    proxy: { '/api': api, '/healthz': api },
    fs: { allow: ['..'] }, // 和服务共用 src/api.ts
  },
});
