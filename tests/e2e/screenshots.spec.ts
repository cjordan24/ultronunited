// Phase 6.1 evidence: viewport-sized captures of the single workspace in each state, from the
// running application, using the project and missions the workspace spec (phase6_1.spec.ts) created.
// Runs once per project: desktop, mobile (portrait), landscape, and desktop with reduced motion.
// These are viewport captures on purpose: the document no longer scrolls, so there is no longer page.
// Earlier sets (phase1 … phase6) are left as they are.
import { expect, test } from '@playwright/test';

const OUT = process.env.SHOT_DIR ?? 'evidence/screenshots/phase6_1';
const READY = 'Ready mission';
const REVIEW = /^Rework the reports page/;
const SOME = ['desktop', 'mobile'];

const VIEWS: { name: string; path: string; ready: string; mission: 'ready' | 'review' | 'none'; only?: string[] }[] = [
  { name: 'core-composer', path: '', ready: 'Core', mission: 'ready' },
  { name: 'core-no-mission', path: '', ready: 'Core', mission: 'none', only: SOME },
  { name: 'prompt-step', path: 'mission/:id/prompt', ready: 'Mission inspector', mission: 'ready', only: SOME },
  { name: 'model-analysis-consent', path: 'mission/:id/analyse', ready: 'Mission inspector', mission: 'ready', only: ['desktop'] },
  { name: 'review', path: 'mission/:id/review', ready: 'Mission inspector', mission: 'review' },
  { name: 'team', path: 'mission/:id/team', ready: 'Mission inspector', mission: 'ready' },
  { name: 'export-ready', path: 'mission/:id/export', ready: 'Mission inspector', mission: 'ready' },
  { name: 'pending-scope-approval', path: 'mission/:id/review', ready: 'Mission inspector', mission: 'review', only: SOME },
  { name: 'focused-shared-agent', path: 'agent/visual-documentation', ready: 'Visual Documentation Agent inspector', mission: 'ready' },
  { name: 'field-build', path: 'field/build', ready: 'Design & Build field', mission: 'ready', only: SOME },
  { name: 'field-verify', path: 'field/verify', ready: 'Verify field', mission: 'ready', only: SOME },
  { name: 'field-release', path: 'field/release', ready: 'Release field', mission: 'ready', only: SOME },
  { name: 'memory', path: 'field/memory', ready: 'Memory field', mission: 'ready', only: SOME },
  { name: 'govern', path: 'field/govern', ready: 'Govern field', mission: 'ready', only: SOME },
  { name: 'rules', path: 'field/govern/rules/global', ready: 'Govern field', mission: 'ready', only: SOME },
  { name: 'project-selector', path: 'project', ready: 'Project inspector', mission: 'ready', only: SOME },
  { name: 'run-chooser', path: 'mission/:id/run', ready: 'Mission inspector', mission: 'ready', only: SOME },
  { name: 'run-plan', path: 'mission/:id/run/orchestrated', ready: 'Mission inspector', mission: 'ready', only: SOME },
];

for (const v of VIEWS) {
  test(v.name, async ({ page }, testInfo) => {
    const project = testInfo.project.name;
    test.skip(!!v.only && !v.only.includes(project), 'Layout does not differ at this size.');
    const missions = await (await page.request.get('/api/assignments')).json();
    const ready = missions.find((a: any) => a.title === READY);
    const mission = v.mission === 'review' ? missions.find((a: any) => REVIEW.test(a.title)) : ready;
    expect(mission, 'the workspace spec ran first and left its missions').toBeTruthy();
    // The selected project and mission are ordinary saved choices; set them as a user would have.
    await page.addInitScript(([projectId, missionId]) => { localStorage.setItem('mc.project', projectId); if (missionId) localStorage.setItem('mc.assignment', missionId); else localStorage.removeItem('mc.assignment'); },
      [mission.projectId, v.mission === 'none' ? '' : mission.id]);
    await page.goto(`/#/${v.path.replace(':id', mission.id)}`);
    await expect(page.getByRole('region', { name: v.ready, exact: true })).toBeVisible();
    await expect(page.locator('.orb-canvas')).toHaveCount(1);
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(900); // let the orb settle on its focus before the still is taken

    const over = await page.evaluate(() => [document.documentElement.scrollWidth - window.innerWidth, document.documentElement.scrollHeight - window.innerHeight]);
    expect(over[0], 'document wider than the viewport by').toBeLessThanOrEqual(1);
    expect(over[1], 'document taller than the viewport by').toBeLessThanOrEqual(1);
    await page.screenshot({ path: `${OUT}/${project}-${v.name}.png` });
  });
}
