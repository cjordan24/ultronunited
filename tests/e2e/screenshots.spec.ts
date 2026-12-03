// Phase 2.1 evidence: viewport-sized captures of every view from the running application, using the
// data the flow and orb specs created. Runs once per project: desktop, mobile (portrait), landscape,
// and desktop with reduced motion. Long forms are also captured full-page on desktop.
import { expect, test } from '@playwright/test';

const OUT = process.env.SHOT_DIR ?? 'evidence/screenshots/phase2.1'; // set SHOT_DIR to keep an earlier set intact
const MISSION = 'Add a dark mode toggle to the settings page in src/App.tsx.';

const VIEWS: { name: string; path: string; ready: string | RegExp; only?: string[]; full?: boolean; mission?: boolean }[] = [
  { name: 'overview', path: '', ready: 'Mission Control', mission: true },
  { name: 'field-plan', path: 'field/plan', ready: 'Plan', only: ['desktop', 'mobile'] },
  { name: 'field-build', path: 'field/build', ready: 'Design & Build', mission: true },
  { name: 'field-verify', path: 'field/verify', ready: 'Verify', only: ['desktop', 'mobile'] },
  { name: 'field-release', path: 'field/release', ready: 'Release', only: ['desktop', 'mobile'] },
  { name: 'field-memory', path: 'field/memory', ready: 'Memory', only: ['desktop', 'mobile'] },
  { name: 'field-govern', path: 'field/govern', ready: 'Govern', only: ['desktop', 'mobile'] },
  { name: 'agent-shared', path: 'agent/visual-documentation', ready: 'Visual Documentation Agent', mission: true },
  { name: 'core-decisions', path: 'agent/project-manager', ready: 'Project Manager', only: ['desktop', 'mobile'], mission: true },
  { name: 'mission-new', path: 'mission/new', ready: 'What should be done?', only: ['desktop', 'mobile'] },
  { name: 'mission-review', path: 'mission/:id', ready: MISSION, full: true },
  { name: 'agent-hq', path: 'agent-hq', ready: 'Agent HQ', only: ['desktop', 'mobile'], full: true },
  { name: 'prompt-lab', path: 'prompt-lab', ready: 'Prompt Lab', only: ['desktop', 'mobile'] },
  { name: 'projects', path: 'projects', ready: 'Projects', only: ['desktop', 'mobile'] },
  { name: 'mission-monitor', path: 'mission-monitor', ready: 'Mission Monitor', only: ['desktop', 'mobile'], full: true },
  { name: 'history', path: 'history', ready: 'History', only: ['desktop', 'mobile'], full: true },
  { name: 'policies', path: 'policies', ready: 'Rules & Policies', only: ['desktop', 'mobile'] },
];

for (const v of VIEWS) {
  test(v.name, async ({ page }, testInfo) => {
    const project = testInfo.project.name;
    test.skip(!!v.only && !v.only.includes(project), 'Layout does not differ at this size.');
    const missions = await (await page.request.get('/api/assignments')).json();
    const mission = missions.find((a: any) => a.title === MISSION);
    // The selected project and mission are ordinary saved choices; set them as a user would have.
    await page.addInitScript(([projectId, missionId]) => { localStorage.setItem('mc.project', projectId); if (missionId) localStorage.setItem('mc.assignment', missionId); else localStorage.removeItem('mc.assignment'); },
      [mission.projectId, v.mission || v.path.includes(':id') ? mission.id : '']);
    await page.goto(`/#/${v.path.replace(':id', mission.id)}`);
    await expect(page.getByRole('heading', { level: 1, name: v.ready })).toBeVisible();
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(900); // let the view settle on its focus before the still is taken

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);

    await page.screenshot({ path: `${OUT}/${project}-${v.name}.png` });
    if (v.full && project === 'desktop') await page.screenshot({ path: `${OUT}/${project}-${v.name}-full.png`, fullPage: true });
  });
}

test('mission-team', async ({ page }, testInfo) => {
  test.skip(!['desktop', 'mobile'].includes(testInfo.project.name), 'Layout does not differ at this size.');
  const mission = (await (await page.request.get('/api/assignments')).json()).find((a: any) => a.title === MISSION);
  await page.goto(`/#/mission/${mission.id}`);
  const team = page.getByRole('region', { name: 'Team' });
  await expect(team.getByTestId('mission-team')).toBeVisible();
  await team.scrollIntoViewIfNeeded();
  await page.waitForTimeout(900);
  await page.screenshot({ path: `${OUT}/${testInfo.project.name}-mission-team.png` });
});

test('pending-scope-decision', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Captured once.');
  const mission = (await (await page.request.get('/api/assignments')).json()).find((a: any) => a.title === 'Release export');
  // A real open request, raised through the same endpoint the app uses.
  await page.request.post(`/api/assignments/${mission.id}/scope-requests`, { data: { description: 'Add a print stylesheet', reason: 'Asked for by support' } });
  await page.goto(`/#/mission/${mission.id}`);
  const scope = page.getByRole('region', { name: 'Scope decisions' });
  await expect(scope).toContainText('Awaiting decision');
  await scope.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${OUT}/desktop-pending-scope-decision.png` });
});

test('mission-enforcement', async ({ page }, testInfo) => {
  test.skip(!['desktop', 'mobile'].includes(testInfo.project.name), 'Layout does not differ at this size.');
  // The mission the orb spec enforced in its throwaway repository; its hook records are still stored.
  const mission = (await (await page.request.get('/api/assignments')).json()).find((a: any) => a.title === 'Enforced mission');
  await page.goto(`/#/mission/${mission.id}`);
  const panel = page.getByRole('region', { name: 'Enforcement' });
  await expect(panel.getByRole('list', { name: 'Recorded test runs' })).toBeVisible();
  await panel.scrollIntoViewIfNeeded();
  await page.waitForTimeout(600);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  await page.screenshot({ path: `${OUT}/${testInfo.project.name}-mission-enforcement.png` });
});
