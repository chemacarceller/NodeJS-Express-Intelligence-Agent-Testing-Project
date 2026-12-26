import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'path';
import { fileURLToPath } from 'url';

// Recreate __dirname in an ES Module environment to resolve file paths
const __dirname = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig({

  // Set the project root directory to the current folder
  root: __dirname,
  
  // Enable the official Vite plugin for React (handles JSX and Fast Refresh)
  plugins: [react()],
  
  // Disable copying static assets from a public directory (useful when integrating into an existing backend)
  publicDir: false, 
  
  build: {

    // Output compiled files directly into the backend's public/react folder
    outDir: resolve(__dirname, '../public/react'),
    
    // Clear the output directory before each build to remove outdated files
    emptyOutDir: true,
    
    rollupOptions: {
      
      // Define specific entry points instead of a standard index.html
      input: {
        DashBoardView: resolve(__dirname, 'src/DashBoardView.jsx'),
      },
      // Customize output filenames without content hashes for predictable backend imports
      output: {
        entryFileNames: '[name].js',
        chunkFileNames: 'shared-[name].js',
        assetFileNames: '[name].[ext]',
      },
    },
  },
});
