import { defineConfig } from 'vitest/config';

export default defineConfig({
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
