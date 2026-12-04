import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: { host: '127.0.0.1', port: 5174, fs: { allow: ['..'] } },
  build: { outDir: 'dist' },
  test: { include: ['tests/**/*.test.ts'] },
});
