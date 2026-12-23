import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

// FabPoser web editor build. The desktop host (desktop/FabPoser.Desktop) serves dist/.
export default defineConfig({
  plugins: [react()],
  base: './',
  server: { port: 5173, strictPort: true },
  preview: { port: 4173, strictPort: true },
  worker: { format: 'es' },
  optimizeDeps: { exclude: ['onnxruntime-web'] },
  build: { target: 'es2022', chunkSizeWarningLimit: 4000 },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'scripts/lib/**/*.test.mjs'],
    testTimeout: 30000,
  },
});
