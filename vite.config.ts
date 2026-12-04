import { defineConfig } from 'vite';
import { resolve } from 'path';
import { fileURLToPath } from 'url';
import { cpSync } from 'node:fs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = resolve(__filename, '..');
const dist = resolve(__dirname, 'dist/public');

export default defineConfig({
  root: '.',
  base: '/',
  plugins: [{
    name: 'pdf-rendering-assets',
    writeBundle() {
      const vendor = resolve(__dirname, 'node_modules/pdfjs-dist');
      for (const directory of ['cmaps', 'standard_fonts', 'iccs', 'wasm']) {
        cpSync(resolve(vendor, directory), resolve(dist, 'assets/pdf', directory), { recursive: true });
      }
      cpSync(resolve(vendor, 'LICENSE'), resolve(dist, 'assets/pdf/LICENSE'));
    },
  }],
  build: {
    outDir: dist,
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
