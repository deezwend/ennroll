import { checkProject } from './scripts/ui-guard.mjs';
import { defineConfig } from 'vite';

export default defineConfig({
  clearScreen: false,
  plugins: [{
    name: 'ennroll-ui-guard',
    buildStart() { checkProject(); },
    handleHotUpdate() { checkProject(); },
  }],
  worker: { format: 'es' },
  server: {
    port: 1420,
    strictPort: true,
    watch: {
      ignored: ['**/src-tauri/**'],
    },
  },
  build: {
    target: 'esnext',
    outDir: 'dist',
    emptyOutDir: true,
  },
});
