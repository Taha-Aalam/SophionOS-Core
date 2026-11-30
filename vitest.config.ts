import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  test: {
    globals: true,
    environment: 'node',
    setupFiles: ['./tests/setup.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'html'],
    },
    exclude: [
      '**/node_modules/**',
      '**/dist/**',
      '**/.next/**',
      '**/.claude/**',
      // ops/ holds the self-hosted Postgres gateway, whose test file is a
      // node:test suite (node --test), not a vitest one. Mirrors the cloud
      // repo's vitest config, which carries the same exclude for the same
      // reason.
      '**/ops/**',
      // Gitignored motion projects — separate packages, not app tests.
      '**/videos/**',
    ],
    testTimeout: 30000,
  },
});
