// Captures every module from the running application, using the data the flow created.
// Runs once per viewport project (desktop dark, mobile light).
import { expect, test } from '@playwright/test';

const OUT = 'evidence/screenshots/phase2';

const MODULES: { key: string; heading: string; open?: RegExp; assignment?: string }[] = [
  { key: 'projects', heading: 'Projects', open: /Mission Control/ },
  { key: 'prompt-lab', heading: 'Prompt Lab', open: /Release export/ },
  { key: 'agent-hq', heading: 'Agent HQ', assignment: 'Release export' },
  { key: 'mission-monitor', heading: 'Mission Monitor' },
  { key: 'history', heading: 'History', open: /CSV export: final/ },
  { key: 'policies', heading: 'Rules & Policies' },
];

for (const m of MODULES) {
  test(`${m.key}`, async ({ page }, testInfo) => {
    await page.goto(`/#/${m.key}`);
    await expect(page.getByRole('heading', { level: 1, name: m.heading })).toBeVisible();
    if (m.open) await page.locator('.list').getByRole('button', { name: m.open }).click();
    if (m.assignment) {
      await page.getByLabel('Assignment').selectOption({ label: m.assignment });
      await page.getByTestId('team').locator('details summary').first().click();
    }
    await page.waitForLoadState('networkidle');

    // No horizontal overflow at this viewport.
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);

    await page.screenshot({ path: `${OUT}/${testInfo.project.name}-${m.key}.png`, fullPage: true });
  });
}
