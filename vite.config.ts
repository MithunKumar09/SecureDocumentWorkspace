import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const projectRoot = path.dirname(fileURLToPath(import.meta.url));
const clientRoot = path.join(projectRoot, 'client');
const posixRoot = projectRoot.split(path.sep).join('/');

// Static isolation (plan §4.3): Vite serves only the client, the shared contracts and
// installed dependencies. Private storage, server sources, env files, evidence,
// transcripts and Git metadata are outside the allow list and explicitly denied.
export default defineConfig({
  root: clientRoot,
  publicDir: false,
  envDir: clientRoot,
  envPrefix: 'VITE_PUBLIC_',
  plugins: [react()],
  server: {
    host: 'localhost',
    port: 5173,
    strictPort: true,
    fs: {
      strict: true,
      allow: [clientRoot, path.join(projectRoot, 'shared'), path.join(projectRoot, 'node_modules')],
      deny: [
        '.env',
        '.env.*',
        '*.{crt,pem}',
        '**/.git/**',
        `${posixRoot}/var/**`,
        `${posixRoot}/server/**`,
        `${posixRoot}/tests/**`,
        `${posixRoot}/evidence/**`,
        `${posixRoot}/transcripts/**`,
        `${posixRoot}/dist/server/**`,
      ],
    },
    proxy: {
      '/api': { target: 'http://127.0.0.1:3001', changeOrigin: false },
    },
  },
  build: {
    outDir: path.join(projectRoot, 'dist', 'client'),
    emptyOutDir: true,
    sourcemap: false,
  },
});
