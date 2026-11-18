import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'path';
import { fileURLToPath } from 'url';

const __dirname = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig({
  root: __dirname,
  plugins: [react()],
  publicDir: false, 
  build: {
    outDir: resolve(__dirname, '../public/react'),
    emptyOutDir: true,
    rollupOptions: {
      input: {
        IADashboardView: resolve(__dirname, 'src/IADashboardView.jsx'),
      },
      output: {
        entryFileNames: '[name].js',
        chunkFileNames: 'shared-[name].js',
        assetFileNames: '[name].[ext]',
      },
    },
  },
});