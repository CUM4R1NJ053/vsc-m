import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';

export default defineConfig({
  plugins: [preact()],
  build: {
    // Android 10 shipped with System WebView ~Chromium 74-77; target chrome77 avoids syntax failures on un-updated devices.
    target: ['es2020', 'chrome77'],
    outDir: 'dist',
    emptyOutDir: true
  },
  server: {
    host: '127.0.0.1',
    port: 5173
  }
});
