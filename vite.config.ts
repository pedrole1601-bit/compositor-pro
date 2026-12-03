import { defineConfig } from 'vite';
import { resolve } from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = resolve(__filename, '..');

export default defineConfig({
  root: '.',
  base: '/',
  build: {
    outDir: resolve(__dirname, 'dist/public'),
    emptyOutDir: true,
    rollupOptions: {
      input: {
        telao: resolve(__dirname, 'index.html'),
        painel: resolve(__dirname, 'src/painel/painel.html'),
        apresentar: resolve(__dirname, 'src/show/operator.html'),
        projecao: resolve(__dirname, 'src/show/projection.html'),
        espelho: resolve(__dirname, 'src/show/mirror.html'),
        controle: resolve(__dirname, 'src/show/remote.html'),
        palco: resolve(__dirname, 'src/show/stage.html'),
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:3000',
      '/uploads': 'http://localhost:3000',
      '/video': 'http://localhost:3000',
      '/show-live': { target: 'ws://localhost:3000', ws: true },
      '/legacy-live': { target: 'ws://localhost:3000', ws: true },
    },
  },
  resolve: {
    alias: {
      '@shared': resolve(__dirname, 'src/shared'),
    },
  },
});
