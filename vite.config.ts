import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

// Dev: Vite serves the UI on 5173 and proxies /api to the local backend.
// Production: `npm start` builds to dist/, which the backend serves itself.
export default defineConfig({
  plugins: [react()],
  server: { host: '127.0.0.1', port: 5173, proxy: { '/api': 'http://127.0.0.1:4317' } },
  test: { include: ['tests/unit/**/*.test.ts'] },
});
