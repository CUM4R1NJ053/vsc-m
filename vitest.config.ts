import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const ahpdSdkEntry = fileURLToPath(
  new URL('./node_modules/@ahpd/sdk/dist/index.js', import.meta.url)
);

export default defineConfig({
  resolve: {
    // Always load compiled dist/index.js instead of the package's broken "development" src/ entry.
    alias: {
      '@ahpd/sdk': ahpdSdkEntry
    }
  },
  test: {
    include: ['src/**/*.test.ts', 'host/**/*.test.mjs'],
    exclude: [
      '**/node_modules/**',
      'tools/**',
      'host/ignored/**',
      'dist/**',
      'android/**'
    ]
  }
});
