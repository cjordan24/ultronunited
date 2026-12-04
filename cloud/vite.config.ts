import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // The orb is imported from ../src/orb. Resolve React only from this package, so there is one copy,
  // and so the build works on Vercel where the repository root has no node_modules.
  resolve: { dedupe: ['react', 'react-dom'] },
  server: { host: '127.0.0.1', port: 5174, fs: { allow: ['..'] } },
  build: { outDir: 'dist' },
  test: { include: ['tests/**/*.test.ts'] },
});
