import { defineConfig } from 'vite';

// GitHub Pages serves the site from /<repo>/, so the base path is set at build time.
export default defineConfig({
  base: process.env.AIHUB_BASE ?? '/',
  server: { host: '127.0.0.1', port: 5173 },
});
