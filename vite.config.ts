import preact from '@preact/preset-vite';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [preact()],
  build: {
    // Android 10 shipped with System WebView ~Chromium 74-77; target chrome77 avoids syntax failures on un-updated devices.
    target: ['es2020', 'chrome77'],
    outDir: 'dist',
    emptyOutDir: true
  },
  server: {
    host: true, // Escucha en 0.0.0.0 (todas las interfaces de red) para LAN
    port: 5173
  }
});
