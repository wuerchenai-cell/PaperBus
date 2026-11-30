import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const rendererDir = fileURLToPath(new URL('../../src/renderer', import.meta.url));

export default defineConfig({
  root: rendererDir,
  base: './',
  resolve: { dedupe: ['react', 'react-dom'] },
  oxc: { jsx: { runtime: 'automatic' } },
  build: {
    outDir: '../../dist/renderer',
    emptyOutDir: true,
    rollupOptions: {
      input: {
        main: path.resolve(rendererDir, 'index.html'),
        noteWindow: path.resolve(rendererDir, 'note-window.html'),
      }
    }
  },
});
