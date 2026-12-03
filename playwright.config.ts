import { defineConfig, devices } from '@playwright/test';

const PORT = 4399;

// One real server with a throwaway database. The acceptance flow runs first and creates data;
// the orb journeys run next, then history, sessions and runs; the screenshot projects then capture every
// view at several sizes. Sessions are run by a stand-in program, never by Claude Code itself.
export default defineConfig({
  testDir: 'tests/e2e',
  workers: 1,
  reporter: 'list',
  use: { baseURL: `http://127.0.0.1:${PORT}` },
  webServer: {
    command: `rm -rf .e2e-data && ANTHROPIC_API_KEY= MC_DATA_DIR=.e2e-data MC_PORT=${PORT} MC_CLAUDE_BIN=tests/fixtures/fake-claude.mjs npx tsx server/index.ts`,
    url: `http://127.0.0.1:${PORT}/api/meta`,
    reuseExistingServer: false,
  },
  projects: [
    { name: 'flow', testMatch: 'flow.spec.ts', use: { viewport: { width: 1440, height: 900 } } },
    { name: 'orb', testMatch: 'orb.spec.ts', dependencies: ['flow'], use: { viewport: { width: 1440, height: 900 } } },
    { name: 'history', testMatch: 'phase4.spec.ts', dependencies: ['orb'], use: { viewport: { width: 1440, height: 900 } } },
    { name: 'sessions', testMatch: 'phase5.spec.ts', dependencies: ['history'], use: { viewport: { width: 1440, height: 900 } } },
    { name: 'runs', testMatch: 'phase6.spec.ts', dependencies: ['sessions'], use: { viewport: { width: 1440, height: 900 } } },
    { name: 'desktop', testMatch: 'screenshots.spec.ts', dependencies: ['runs'], use: { viewport: { width: 1440, height: 900 } } },
    { name: 'mobile', testMatch: 'screenshots.spec.ts', dependencies: ['runs'], use: { ...devices['Pixel 7'] } },
    { name: 'landscape', testMatch: 'screenshots.spec.ts', dependencies: ['runs'], use: { ...devices['Pixel 7 landscape'] } },
    { name: 'reduced-motion', testMatch: 'screenshots.spec.ts', dependencies: ['runs'], use: { viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' } },
  ],
});
