import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  // Zama's SDK ships WebAssembly; keep it out of Vite's pre-bundling so it loads as published.
  optimizeDeps: { exclude: ['@fhevm/sdk'] },
  build: { target: 'es2022' },
});
