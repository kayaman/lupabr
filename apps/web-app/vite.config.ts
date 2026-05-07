import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@design-system': resolve(__dirname, '../../design-system'),
    },
  },
  server: {
    port: 5174,
  },
  build: {
    outDir: 'dist',
    // V-1: never ship sourcemaps with the public bundle. Re-enable per-build via
    // a separate UPLOAD_SOURCEMAPS path if/when error tracking is wired.
    sourcemap: false,
  },
});
