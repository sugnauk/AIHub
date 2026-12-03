import { defineConfig } from 'vite';
import { execSync } from 'node:child_process';
import pkg from '../../package.json';

// Version shown in the top bar: major.minor from package.json, then the Pages deploy number.
const [major, minor] = pkg.version.split('.');
const build = process.env.GITHUB_RUN_NUMBER ?? 'dev';
const sha = process.env.GITHUB_SHA?.slice(0, 7) ?? (() => { try { return execSync('git rev-parse --short HEAD').toString().trim(); } catch { return 'local'; } })();
const VERSION = { version: `${major}.${minor}.${build}`, sha, builtAt: new Date().toISOString() };

// GitHub Pages serves the site from /<repo>/, so the base path is set at build time.
export default defineConfig({
  base: process.env.AIHUB_BASE ?? '/',
  server: { host: '127.0.0.1', port: 5173 },
  define: { __AIHUB_VERSION__: JSON.stringify(VERSION) },
  plugins: [{
    name: 'aihub-version-file',
    // version.json lets an open dashboard notice that a newer version has been deployed
    generateBundle() { this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify(VERSION) }); },
  }],
});
