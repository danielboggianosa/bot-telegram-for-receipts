import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';
import { execSync } from 'node:child_process';

// Versión visible en el panel: la del package.json raíz más el commit (Vercel lo da en una variable).
const readVersion = (path) => {
  try { return JSON.parse(readFileSync(new URL(path, import.meta.url))).version; } catch { return null; }
};
const version = readVersion('../package.json') || readVersion('./package.json') || '0.0.0';
const commit = (process.env.VERCEL_GIT_COMMIT_SHA || (() => {
  try { return execSync('git rev-parse HEAD').toString(); } catch { return ''; }
})()).trim().slice(0, 7);

export default defineConfig({
  plugins: [react()],
  define: { __APP_VERSION__: JSON.stringify(commit ? `v${version} · ${commit}` : `v${version}`) },
  server: { proxy: { '/api': 'http://localhost:3000' } },
  test: { environment: 'jsdom', setupFiles: ['./test/setup.js'] },
});
