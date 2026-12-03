// Walks the Phase 1 and Phase 2 acceptance criteria through the real UI, in order, against a real server.
// The server runs with no API key, so every Phase 2 step here uses the deterministic path.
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
  // Five capabilities are real: planning status (Phase 2.1), what installed hooks record (Phase 3) and,
  // since Phase 5, managed sessions and their measured usage. Orchestration is still marked planned.
  await expect(page.locator('.capabilities .badge.ok')).toHaveCount(5);
  for (const done of ['Planning status from stored records', 'Recorded test executions', 'Scope-violation detection', 'Managed Claude Code sessions', 'Measured token, cost, and duration']) {
    await expect(page.locator('.capabilities li', { hasText: done }).locator('.badge.ok')).toHaveCount(1);
  }
  await expect(page.locator('.capabilities .badge.planned')).toHaveCount(1);
  for (const planned of ['Worktree-isolated']) {
    await expect(page.locator('.capabilities li', { hasText: planned }).locator('.badge.planned')).toHaveCount(1);
  }
  // With no hooks installed anywhere, nothing is reported as having happened.
  await expect(page.getByRole('region', { name: 'Hook records' })).toContainText('No hook has reported anything.');
  // With no missions yet, the planning panel is empty and reports nothing as running, passed or deployed.
  const planning = page.getByRole('region', { name: 'Planning status' });
  await expect(planning).toContainText('No missions yet.');
  await expect(planning).not.toContainText(/running|passed|failed|deployed/i);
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
  await page.getByLabel('Project', { exact: true }).selectOption({ label: 'Mission Control' }); // exact: the top bar also has a "Current project" switcher (Phase 2.1)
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

// ---------- Phase 2 ----------
const P2_PROMPT = 'Add a CSV export button to the reports page, wired up in server/app.ts and server/nope.ts. Then deploy it.';

test('analyse a prompt with no API key: pre-pass findings arrive as recommendations until accepted', async ({ page }) => {
  await page.goto('/#/prompt-lab');
  await page.getByRole('button', { name: 'New assignment' }).click();
  await page.getByLabel('Title').fill('Release export');
  await page.getByLabel('Project', { exact: true }).selectOption({ label: 'Mission Control' }); // exact: the top bar also has a "Current project" switcher (Phase 2.1)
  await page.getByLabel('Original prompt').fill(P2_PROMPT);
  await page.getByRole('button', { name: 'Save prompt and start structuring' }).click();

  await expect(page.getByText('No API key is configured')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Analyse with model' })).toBeDisabled();
  await expect(page.getByLabel('Model', { exact: true }).locator('option')).toHaveText([/^Sonnet 5\.5: about \$.+ \(default\)$/, /^Haiku 5\.5: about \$/]);

  await page.getByRole('button', { name: 'Run pre-pass (no model)' }).click();
  await expect(page.getByTestId('analysis-status')).toHaveText('Pre-pass finished: 2 recommendations added.');
  const findings = page.locator('.section', { hasText: 'Latest pre-pass findings' });
  await expect(findings.getByText('Found in repository', { exact: true })).toHaveCount(1);
  await expect(findings.getByText('Not found in repository', { exact: true })).toHaveCount(1);
  await expect(findings).toContainText('“deploy”: Ask before deploying or releasing anything.');
  const runs = page.locator('.section', { hasText: 'Analysis runs' });
  await expect(runs.getByRole('row')).toHaveCount(2);
  await expect(runs).toContainText('No model call');

  // The verified file is a recommendation, not a requirement, until it is accepted.
  const files = page.locator('.section', { hasText: 'Relevant source files' }).first();
  await expect(files.locator('li')).toHaveCount(1);
  await expect(files.locator('li')).toContainText('server/app.ts');
  await expect(files.locator('.badge.mc')).toHaveCount(1);
  await files.getByRole('button', { name: 'Accept' }).click();
  await expect(files.locator('.badge.user')).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Run pre-pass (no model)' })).toBeDisabled(); // unsaved edits come first

  for (const task of ['Add a CSV export button to the reports page', 'Run the regression tests']) {
    await page.getByLabel('Add to Proposed implementation tasks').fill(task);
    await page.getByLabel('Add to Proposed implementation tasks').press('Enter');
  }
  await page.getByRole('button', { name: 'Save assignment' }).click();
  await expect(page.getByRole('status')).toHaveText('Saved.');
  expect(await page.locator('pre[aria-label="Original prompt"]').textContent()).toBe(P2_PROMPT);
});

test('raise, approve, and decline scope-change requests, with each outcome in the export', async ({ page }) => {
  await page.goto('/#/prompt-lab');
  await page.locator('.list').getByRole('button', { name: /Release export/ }).click();
  const panel = page.locator('.panel', { hasText: 'Scope-change requests' });
  await expect(panel.getByText('No requests raised.')).toBeVisible();

  for (const [work, reason] of [['Add an Excel export too', 'Finance asked for it'], ['Redesign the reports page', 'It looks dated']]) {
    await panel.getByLabel('Requested work').fill(work);
    await panel.getByLabel('Reason').fill(reason);
    await panel.getByRole('button', { name: 'Raise request' }).click();
    await expect(panel.locator('li', { hasText: work })).toContainText('Awaiting decision');
  }
  await panel.locator('li', { hasText: 'Add an Excel export too' }).getByRole('button', { name: 'Approve' }).click();
  await panel.locator('li', { hasText: 'Redesign the reports page' }).getByRole('button', { name: 'Decline' }).click();
  await expect(panel.locator('li', { hasText: 'Add an Excel export too' })).toContainText('Approved');
  await expect(panel.locator('li', { hasText: 'Redesign the reports page' })).toContainText('Declined');

  const tasks = page.locator('.section', { hasText: 'Proposed implementation tasks' }).first();
  await expect(tasks.locator('li', { hasText: 'Add an Excel export too' }).getByText('Scope request')).toBeVisible();
  await expect(tasks).not.toContainText('Redesign the reports page');

  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'Download Markdown' }).click()]);
  const md = readFileSync(await download.path(), 'utf8');
  expect(md).toContain(P2_PROMPT);
  expect(md).toMatch(/- Add an Excel export too \(added by approved scope-change request [0-9a-f]{8}\)/);
  expect(md).toMatch(/\*\*APPROVED\*\* · request/);
  expect(md).toMatch(/\*\*DECLINED\*\* · request[^\n]*\n- Requested work: Redesign the reports page/);
});

test('agent factory builds a justified team and declines a duplicate of a permanent agent', async ({ page }) => {
  await page.goto('/#/agent-hq');
  await page.getByLabel('Assignment').selectOption({ label: 'Release export' });
  const team = page.getByTestId('team');
  // The CSV button is front-end work; the Excel export approved through a scope request is server-side work.
  await expect(team.locator('details summary')).toContainText([/Frontend Implementer/, /Backend Implementer/]);
  await team.locator('details summary').first().click();
  await expect(team.locator('details').first()).toContainText('1 task matches the Frontend Implementer template');
  await team.locator('details summary').nth(1).click();
  await expect(team.locator('details').nth(1)).toContainText('Add an Excel export too');
  await expect(team.getByRole('list', { name: 'Specialists not created' })).toContainText('Test Runner: "Run the regression tests" is already a responsibility of the Regression Controller');
  await expect(team.getByRole('list', { name: 'Team: standing agents' })).toContainText('Regression Controller');

  const [spec] = await Promise.all([page.waitForEvent('download'), team.getByRole('link', { name: /^Download frontend-implementer-[0-9a-f]{8}\.md$/ }).click()]);
  expect(readFileSync(await spec.path(), 'utf8')).toMatch(/^---\nname: frontend-implementer-[0-9a-f]{8}\n/);
  const [deploy] = await Promise.all([page.waitForEvent('download'), team.getByRole('link', { name: 'Download Subagent Deployment Instructions' }).click()]);
  const text = readFileSync(await deploy.path(), 'utf8');
  expect(text).toMatch(/^## Subagent Deployment Instructions\n/);
  expect(text).toContain('nothing has been launched');
  expect(text).toContain('- Test Runner: ');
});

test('edit a permanent agent; supervisors cannot be given Edit or Write; the change is in the audit log', async ({ page }) => {
  await page.goto('/#/agent-hq');
  await page.getByRole('list', { name: 'Permanent agents' }).getByRole('button', { name: /Scope Controller/ }).click();
  await page.getByRole('button', { name: 'Edit agent' }).click();
  await expect(page.getByRole('checkbox', { name: 'Edit', exact: true })).toBeDisabled();
  await expect(page.getByRole('checkbox', { name: 'Write', exact: true })).toBeDisabled();
  await page.getByLabel('Description').fill('Rules on whether a change is inside the approved assignment.');
  await page.getByRole('button', { name: 'Save agent' }).click();
  await expect(page.getByLabel('Agent Markdown export')).toContainText('description: "Rules on whether a change is inside the approved assignment."');

  await page.reload();
  await page.getByRole('list', { name: 'Permanent agents' }).getByRole('button', { name: /Scope Controller/ }).click();
  await expect(page.locator('.panel .badge.user', { hasText: 'Edited' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Edit agent' })).toBeVisible();

  await page.goto('/#/history');
  const log = page.getByRole('table', { name: 'Audit log' });
  await expect(log).toContainText('PATCH /api/agents/scope-controller');
  await expect(log).toContainText('POST /api/scope-requests/:id/decide');
  await expect(log).not.toContainText('CSV export button'); // no prompt text in the log
});
