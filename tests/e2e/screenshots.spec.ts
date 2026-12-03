// Captures every module from the running application, using the data the flow created.
// Runs once per viewport project (desktop dark, mobile light).
import { expect, test } from '@playwright/test';

const OUT = 'evidence/screenshots/phase1';

const MODULES: { key: string; heading: string; open?: RegExp }[] = [
  { key: 'projects', heading: 'Projects', open: /Mission Control/ },
  { key: 'prompt-lab', heading: 'Prompt Lab', open: /CSV export/ },
  { key: 'agent-hq', heading: 'Agent HQ' },
  { key: 'mission-monitor', heading: 'Mission Monitor' },
  { key: 'history', heading: 'History', open: /CSV export: final/ },
  { key: 'policies', heading: 'Rules & Policies' },
];

for (const m of MODULES) {
  test(`${m.key}`, async ({ page }, testInfo) => {
    await page.goto(`/#/${m.key}`);
    await expect(page.getByRole('heading', { level: 1, name: m.heading })).toBeVisible();
    if (m.open) await page.locator('.list').getByRole('button', { name: m.open }).click();
    await page.waitForLoadState('networkidle');

    // No horizontal overflow at this viewport.
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);

    await page.screenshot({ path: `${OUT}/${testInfo.project.name}-${m.key}.png`, fullPage: true });
  });
}
