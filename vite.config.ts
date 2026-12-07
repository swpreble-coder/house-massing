import { defineConfig } from 'vitest/config';

export default defineConfig(({ command }) => ({
  // GitHub Pages serves this repo at /house-massing/. Dev and tests stay at /.
  base: command === 'build' ? '/house-massing/' : '/',
  server: {
    host: '127.0.0.1',
    port: 5173,
  },
  build: {
    chunkSizeWarningLimit: 800,
  },
  test: {
    environment: 'node',
    root: '.',
    exclude: ['tests/e2e/**', 'node_modules/**', 'dist/**'],
  },
}));
