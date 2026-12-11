import { defineConfig, devices } from '@playwright/test';

// E2E_PORT lets one spec be worked on beside another: each port gets its own server and throwaway database.
const PORT = Number(process.env.E2E_PORT ?? 4499); // the legacy installation's suite uses 4399
const DATA = PORT === 4499 ? '.e2e-data' : `.e2e-data-${PORT}`;

// One real server with a throwaway database. The acceptance flow runs first and creates data;
// the orb journeys run next, then history, sessions and runs; the screenshot projects then capture every
// view at several sizes. The workspace spec (Phase 6.1) runs after the runs spec and before the captures; the task manager (M4) runs last of the journeys. Sessions are run by a stand-in program, never by Claude Code itself.
export default defineConfig({
  testDir: 'tests/e2e',
  workers: 1,
  reporter: 'list',
  use: { baseURL: `http://127.0.0.1:${PORT}` },
  webServer: {
    command: `rm -rf ${DATA} && ANTHROPIC_API_KEY= MC_DATA_DIR=${DATA} MC_PORT=${PORT} MC_CLAUDE_BIN=tests/fixtures/fake-claude.mjs MC_NOTIFY_BIN=tests/fixtures/fake-notify.mjs npx tsx server/index.ts`,
    url: `http://127.0.0.1:${PORT}/api/meta`,
    reuseExistingServer: false,
  },
  projects: [
    { name: 'flow', testMatch: 'flow.spec.ts', use: { viewport: { width: 1440, height: 900 } } },
    { name: 'orb', testMatch: 'orb.spec.ts', dependencies: ['flow'], use: { viewport: { width: 1440, height: 900 } } },
    { name: 'history', testMatch: 'phase4.spec.ts', dependencies: ['orb'], use: { viewport: { width: 1440, height: 900 } } },
    { name: 'sessions', testMatch: 'phase5.spec.ts', dependencies: ['history'], use: { viewport: { width: 1440, height: 900 } } },
    { name: 'runs', testMatch: 'phase6.spec.ts', dependencies: ['sessions'], use: { viewport: { width: 1440, height: 900 } } },
    { name: 'workspace', testMatch: 'phase6_1.spec.ts', dependencies: ['runs'], use: { viewport: { width: 1440, height: 900 } } },
    { name: 'program', testMatch: 'program.spec.ts', dependencies: ['workspace'], use: { viewport: { width: 1440, height: 900 } } },
    { name: 'screens', testMatch: 'screens.spec.ts', dependencies: ['program'], use: { viewport: { width: 1440, height: 900 } } },
    { name: 'manager', testMatch: 'manager.spec.ts', dependencies: ['screens'], use: { viewport: { width: 1440, height: 900 } } },
    { name: 'desktop', testMatch: 'screenshots.spec.ts', dependencies: ['workspace'], use: { viewport: { width: 1440, height: 900 } } },
    { name: 'mobile', testMatch: 'screenshots.spec.ts', dependencies: ['workspace'], use: { ...devices['Pixel 7'] } },
    { name: 'landscape', testMatch: 'screenshots.spec.ts', dependencies: ['workspace'], use: { ...devices['Pixel 7 landscape'] } },
    { name: 'reduced-motion', testMatch: 'screenshots.spec.ts', dependencies: ['workspace'], use: { viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' } },
  ],
});
