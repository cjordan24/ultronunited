// Walks the Phase 1 acceptance criteria through the real UI, in order, against a real server.
import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';

const REPO = process.cwd(); // Mission Control registers its own repository
const PROMPT = 'Add a CSV export button to the reports page.\n\n  Keep the existing PDF export working.  ';

test.describe.configure({ mode: 'serial' });

test('six navigation areas, each stating what is implemented and planned', async ({ page }) => {
  await page.goto('/');
  const nav = page.getByRole('navigation', { name: 'Modules' });
  await expect(nav.getByRole('link')).toHaveCount(6);
  for (const name of ['Projects', 'Prompt Lab', 'Agent HQ', 'Mission Monitor', 'History', 'Rules & Policies']) {
    await nav.getByRole('link', { name, exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
    await expect(page.locator('.capabilities summary')).toContainText('planned');
  }
});

test('Mission Monitor shows no fabricated activity', async ({ page }) => {
  await page.goto('/#/mission-monitor');
  await expect(page.getByText('No sessions to show')).toBeVisible();
  await expect(page.locator('.capabilities')).toContainText('Not implemented yet');
  await expect(page.locator('.capabilities .badge.ok')).toHaveCount(0);
});

test('register a project, edit it, and reopen it after a reload', async ({ page }) => {
  await page.goto('/#/projects');
  await expect(page.getByText('No projects registered')).toBeVisible();
  await page.getByRole('button', { name: 'Register project' }).click();

  await page.getByLabel('Project name').fill('Bad');
  await page.getByLabel('Repository path').fill('/definitely/not/here');
  await page.getByRole('button', { name: 'Register', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('not an existing directory');

  await page.getByLabel('Project name').fill('Mission Control');
  await page.getByLabel('Repository path').fill(REPO);
  await page.getByRole('button', { name: 'Register', exact: true }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Mission Control' })).toBeVisible();
  await expect(page.locator('.facts')).toContainText('Playwright, Vitest');
  await expect(page.getByRole('cell', { name: 'vitest run' })).toBeVisible();

  await page.getByLabel('Active development phase').fill('Phase 1: Foundation');
  await page.getByLabel('Architecture summary').fill('React UI, node:http API, SQLite.');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('status')).toHaveText('Saved.');

  await page.reload();
  await expect(page.getByRole('heading', { level: 2, name: 'Mission Control' })).toBeVisible(); // reopened automatically
  await expect(page.getByLabel('Active development phase')).toHaveValue('Phase 1: Foundation');
  await expect(page.getByLabel('Architecture summary')).toHaveValue('React UI, node:http API, SQLite.');
});

test('view and edit global and project-specific policies', async ({ page }) => {
  await page.goto('/#/policies');
  await expect(page.locator('.rule')).toHaveCount(17);

  const rule = page.locator('.rule', { hasText: 'Reuse existing modules' });
  await rule.getByRole('button', { name: 'Edit' }).click();
  await rule.getByLabel('Detailed guidance').fill('Check src/ui.tsx before adding a component.');
  await rule.getByRole('button', { name: 'Save rule' }).click();
  await page.reload();
  await page.locator('.rule', { hasText: 'Reuse existing modules' }).getByRole('button', { name: 'Edit' }).click();
  await expect(page.getByLabel('Detailed guidance')).toHaveValue('Check src/ui.tsx before adding a component.');

  await page.getByLabel('Showing rules for').selectOption({ label: 'Project: Mission Control' });
  await expect(page.getByText('No project rules yet')).toBeVisible();
  await page.getByLabel('Title').fill('No new dependencies');
  await page.getByLabel('Rule', { exact: true }).fill('Do not add an npm dependency without approval.');
  await page.getByLabel('Category').selectOption('approval');
  await page.getByRole('button', { name: 'Add rule' }).click();
  await expect(page.locator('.rule')).toHaveCount(1);
  await expect(page.locator('.rule')).toContainText('Do not add an npm dependency without approval.');
});

test('inspect and export permanent agents', async ({ page }) => {
  await page.goto('/#/agent-hq');
  await expect(page.getByRole('list', { name: 'Permanent agents' }).getByRole('button')).toHaveCount(9);
  await page.getByRole('button', { name: /Regression Controller/ }).click();
  await expect(page.getByLabel('Agent Markdown export')).toContainText('name: regression-controller');

  const [md] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'Download regression-controller.md' }).click()]);
  expect(md.suggestedFilename()).toBe('regression-controller.md');
  expect(readFileSync(await md.path(), 'utf8')).toMatch(/^---\nname: regression-controller\n/);

  const [manifest] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'Download manifest (JSON)' }).click()]);
  expect(Object.keys(JSON.parse(readFileSync(await manifest.path(), 'utf8')).agents)).toHaveLength(9);
});

test('enter a prompt, structure it, and export the assignment with the original preserved', async ({ page }) => {
  await page.goto('/#/prompt-lab');
  await page.getByLabel('Title').fill('CSV export');
  await page.getByLabel('Project').selectOption({ label: 'Mission Control' });
  await page.getByLabel('Original prompt').fill(PROMPT);
  await page.getByRole('button', { name: 'Save prompt and start structuring' }).click();

  const saved = page.locator('pre[aria-label="Original prompt"]'); // the read-only saved prompt, not the entry textarea
  await expect(saved).toBeVisible();
  expect(await saved.textContent()).toBe(PROMPT); // leading/trailing whitespace intact
  // The project rule added earlier arrives as a recommendation, not as a user requirement.
  const approvals = page.locator('.section', { hasText: 'Conditions requiring user approval' });
  await expect(approvals.locator('.badge.mc')).toHaveCount(3);
  await expect(approvals).toContainText('Do not add an npm dependency without approval.');

  await page.getByLabel('Original user intent').fill('Let users download report data as CSV.');
  await page.getByLabel('Add to Explicit objectives').fill('Add a CSV export button to the reports page');
  await page.getByLabel('Add to Explicit objectives').press('Enter');
  await page.getByLabel('Add to Relevant source files').fill('server/app.ts');
  await page.getByLabel('Add to Relevant source files').press('Enter');
  await page.getByLabel('Add to Relevant source files').fill('server/does-not-exist.ts');
  await page.getByLabel('Add to Relevant source files').press('Enter');
  await page.getByRole('button', { name: 'Save assignment' }).click();
  await expect(page.getByRole('status')).toHaveText('Saved.');
  await expect(page.getByText('Found in repository', { exact: true })).toHaveCount(1);
  await expect(page.getByText('Not found in repository', { exact: true })).toHaveCount(1);

  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'Download Markdown' }).click()]);
  const md = readFileSync(await download.path(), 'utf8');
  expect(md).toContain(PROMPT);
  expect(md).toContain('**Stated by the user**\n- Add a CSV export button to the reports page');
  expect(md).toContain('server/does-not-exist.ts — NOT verified in repository');
  expect(md).toContain('**Recommended by Mission Control**');

  const [json] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'Download JSON' }).click()]);
  expect(JSON.parse(readFileSync(await json.path(), 'utf8')).assignment.originalPrompt).toBe(PROMPT);
});

test('create a handoff from the template and export it', async ({ page }) => {
  await page.goto('/#/history');
  await page.getByRole('button', { name: 'New handoff' }).click();
  await page.getByLabel('Title').fill('CSV export: final');
  await page.getByLabel('Template').selectOption('final');
  await page.getByLabel('Linked assignment').selectOption({ label: 'CSV export' });
  await page.getByRole('button', { name: 'Create handoff' }).click();

  await expect(page.getByLabel('Original objectives')).toHaveValue(/Add a CSV export button/);
  await expect(page.getByLabel('Test results')).toHaveValue(''); // nothing invented
  await page.getByLabel('Incomplete work').fill('Not started.');
  await page.getByRole('button', { name: 'Save handoff' }).click();
  await expect(page.getByRole('status')).toHaveText('Saved.');

  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'Download Markdown' }).click()]);
  const md = readFileSync(await download.path(), 'utf8');
  expect(md).toContain('## Incomplete work\n\nNot started.');
  expect(md).toContain('## Test results\n\n_Not recorded._');
});
