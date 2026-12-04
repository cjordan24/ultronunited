// Walks the Phase 1 and Phase 2 acceptance criteria through the real UI, in order, against a real server.
// The server runs with no API key, so every Phase 2 step here uses the deterministic path.
import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';

const REPO = process.cwd(); // Mission Control registers its own repository
const PROMPT = 'Add a CSV export button to the reports page.\n\n  Keep the existing PDF export working.  ';

test.describe.configure({ mode: 'serial' });

// Since Phase 6.1 there is one workspace. A fresh browser context starts with nothing selected, so
// each test picks its project and mission in the header, as a user returning to the app would.
type Page = import('@playwright/test').Page;
const inspector = (page: Page) => page.locator('.inspector');
const pickProject = (page: Page) => page.getByLabel('Current project').selectOption({ label: 'Mission Control' });
async function pickMission(page: Page, title: string): Promise<string> {
  await page.getByLabel('Current mission').selectOption({ label: title });
  await expect(page).toHaveURL(/#\/mission\/[0-9a-f-]{36}/);
  return page.url().match(/mission\/([0-9a-f-]{36})/)![1];
}
// Saves a prompt from the composer without analysis, under a title, and returns the new mission's id.
async function newMission(page: Page, title: string, prompt: string): Promise<string> {
  const dock = page.getByRole('form', { name: 'New mission' });
  await dock.getByLabel('New prompt').fill(prompt);
  await dock.locator('summary', { hasText: 'More' }).click();
  await dock.getByLabel('Mission title').fill(title);
  await dock.getByRole('button', { name: 'Save without analysis' }).click();
  await expect(page).toHaveURL(/#\/mission\/[0-9a-f-]{36}/);
  return page.url().match(/mission\/([0-9a-f-]{36})/)![1];
}
// Every page of a paged list, as one string of text.
async function allPages(page: Page, text: () => Promise<string>, label: string): Promise<string> {
  let out = await text();
  const next = page.getByRole('button', { name: `Next ${label}` });
  while (await next.count() && await next.isEnabled()) { await next.click(); out += '\n' + await text(); }
  return out;
}

test('one workspace: the six former areas resolve to inspectors, and the ledger states what is implemented', async ({ page }) => {
  await page.goto('/');
  // The six-link navigation bar is gone on purpose; the orb and the labelled "Go to" control replace it.
  await expect(page.getByRole('navigation', { name: 'Modules' })).toHaveCount(0);
  await expect(page.locator('.orb-canvas')).toHaveCount(1);
  for (const [path, label] of [['projects', 'Project inspector'], ['prompt-lab', 'Plan field'], ['agent-hq', 'Design & Build field'], ['mission-monitor', 'Verify field'], ['history', 'Memory field'], ['policies', 'Govern field']]) {
    await page.goto(`/#/${path}`);
    await expect(inspector(page)).toHaveCount(1);
    await expect(inspector(page)).toHaveAttribute('aria-label', label);
    await expect(page.locator('.orb-canvas')).toHaveCount(1);
  }
  // The capability ledger is no longer on every page: it opens on request, and still covers all six areas.
  await page.getByRole('button', { name: 'Settings' }).click();
  const ledger = page.getByRole('dialog', { name: 'Settings' }).locator('details', { hasText: 'What is implemented' });
  await expect(ledger.locator('summary')).toHaveText(/What is implemented · \d+ of \d+/);
  await ledger.locator('summary').click();
  for (const name of ['Projects', 'Prompt Lab', 'Agent HQ', 'Mission Monitor', 'History', 'Rules & Policies']) {
    await expect(ledger.getByRole('group', { name, exact: true }).locator('li').first()).toBeVisible();
  }
});

test('Mission Monitor shows no fabricated activity', async ({ page }) => {
  await page.goto('/#/mission-monitor');
  await expect(page.getByRole('list', { name: 'Verify' })).toContainText('none launched');
  await page.goto('/#/field/verify/activity');
  await expect(inspector(page)).toContainText('No session or orchestrated run has been launched.');
  // Six capabilities are real: planning status (Phase 2.1), what installed hooks record (Phase 3), managed sessions and
  // their measured usage (Phase 5) and orchestration (Phase 6), so nothing is left planned. The ledger is under Settings.
  await page.getByRole('button', { name: 'Settings' }).click();
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  await dialog.locator('summary', { hasText: 'What is implemented' }).click();
  const monitor = dialog.getByRole('group', { name: 'Mission Monitor' });
  await expect(monitor.locator('.badge.ok')).toHaveCount(6);
  for (const done of ['Planning status from stored records', 'Recorded test executions', 'Scope-violation detection', 'Managed Claude Code sessions', 'Measured token, cost, and duration', 'Worktree-isolated']) {
    await expect(monitor.locator('li', { hasText: done }).locator('.badge.ok')).toHaveCount(1);
  }
  await expect(monitor.locator('.badge.planned')).toHaveCount(0);
  await page.keyboard.press('Escape');
  // With no missions yet, the core reports nothing as running, passed or deployed, and nothing waiting.
  await page.goto('/#/');
  const core = page.getByRole('region', { name: 'Core' });
  await expect(page.getByLabel('Current mission').locator('option')).toHaveText(['No missions yet']);
  await expect(core.getByRole('list', { name: 'Outstanding decisions' })).toContainText('Nothing is waiting.');
  await expect(core).not.toContainText(/running|passed|failed|deployed/i);
  await expect(page.getByRole('button', { name: /^Stop/ })).toHaveCount(0);
});

test('register a project, edit it, and reopen it after a reload', async ({ page }) => {
  await page.goto('/#/projects');
  // With nothing registered the project inspector is the registration form itself.
  await expect(page.getByRole('form', { name: 'Register a local Git repository' })).toBeVisible();
  await expect(page.getByLabel('Current project').locator('option')).toHaveText(['All projects', 'Project details…', 'Register a project…']);

  await page.getByLabel('Project name').fill('Bad');
  await page.getByLabel('Repository path').fill('/definitely/not/here');
  await page.getByRole('button', { name: 'Register', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('not an existing directory');

  await page.getByLabel('Project name').fill('Mission Control');
  await page.getByLabel('Repository path').fill(REPO);
  await page.getByRole('button', { name: 'Register', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Mission Control' })).toBeVisible();
  await expect(page.getByLabel('Current project')).toHaveValue(/[0-9a-f-]{36}/); // registering selects it
  await page.getByRole('link', { name: /^Details/ }).click();
  await expect(page.locator('.facts')).toContainText('Playwright, Vitest');
  await expect(page.getByRole('cell', { name: 'vitest run' })).toBeVisible();

  await page.getByRole('link', { name: 'Back to Project' }).click();
  await page.getByRole('link', { name: /^Knowledge/ }).click();
  await page.getByLabel('Active development phase').fill('Phase 1: Foundation');
  await page.getByLabel('Architecture summary').fill('React UI, node:http API, SQLite.');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(inspector(page).getByRole('status')).toHaveText('Saved.');

  await page.reload();
  await expect(page.getByLabel('Current project').locator('option:checked')).toHaveText('Mission Control'); // reopened automatically
  await expect(page.getByLabel('Active development phase')).toHaveValue('Phase 1: Foundation');
  await expect(page.getByLabel('Architecture summary')).toHaveValue('React UI, node:http API, SQLite.');
});

test('view and edit global and project-specific policies', async ({ page }) => {
  await page.goto('/#/policies');
  await page.getByRole('link', { name: /^Global rules/ }).click();
  const list = page.getByRole('list', { name: 'Global rules' });
  await expect(list.locator('li').first()).toBeVisible();
  await expect(page.getByRole('group', { name: 'rule page pages' })).toContainText('17 in all');
  // Paged five at a time: every page together holds the seventeen rules.
  let count = await list.locator('li').count();
  const next = page.getByRole('button', { name: 'Next rule page' });
  while (await next.isEnabled()) { await next.click(); count += await list.locator('li').count(); }
  expect(count).toBe(17);

  // One rule is edited at a time, in its own editor.
  const previous = page.getByRole('button', { name: 'Previous rule page' });
  while (await previous.isEnabled()) await previous.click();
  await list.getByRole('link', { name: 'Reuse existing modules' }).click();
  await expect(page.locator('.rule')).toContainText('Global rule');
  await page.getByLabel('Detailed guidance').fill('Check src/ui.tsx before adding a component.');
  await Promise.all([page.waitForResponse((r) => r.request().method() === 'PATCH' && /\/api\/policies\//.test(r.url()) && r.ok()), page.getByRole('button', { name: 'Save rule' }).click()]);
  await page.reload();
  await expect(page.getByLabel('Detailed guidance')).toHaveValue('Check src/ui.tsx before adding a component.');

  await pickProject(page);
  await page.goto('/#/field/govern/rules/project');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Project rules · Mission Control'); // the scope is named
  await expect(page.getByText('No project rules yet')).toBeVisible();
  await page.getByRole('link', { name: 'Add a project rule' }).click();
  const form = page.getByRole('form', { name: 'Add a project rule' });
  await form.getByLabel('Title').fill('No new dependencies');
  await form.getByLabel('Rule', { exact: true }).fill('Do not add an npm dependency without approval.');
  await form.getByLabel('Category').selectOption('approval');
  await form.getByRole('button', { name: 'Add rule' }).click();
  const own = page.getByRole('list', { name: 'Project rules' });
  await expect(own.locator('li')).toHaveCount(1);
  await own.getByRole('link', { name: 'No new dependencies' }).click();
  await expect(page.locator('.rule')).toContainText('Project rule · Mission Control');
  await expect(page.getByLabel('Rule', { exact: true })).toHaveValue('Do not add an npm dependency without approval.');
});

test('inspect and export permanent agents', async ({ page }) => {
  await page.goto('/#/agent-hq');
  // There is one orb: the nine permanent agents are its own buttons, not a second constellation.
  await expect(page.locator('.orb-canvas')).toHaveCount(1);
  await expect(page.getByRole('list', { name: 'Agents', exact: true }).getByRole('button')).toHaveCount(9);
  await page.getByRole('list', { name: 'Agents', exact: true }).getByRole('button', { name: /Regression Controller/ }).click();
  await expect(page.getByRole('region', { name: 'Regression Controller inspector' })).toBeVisible();
  await page.locator('summary', { hasText: 'Claude Code agent file' }).click(); // the definition file is shown on request
  await expect(page.getByLabel('Agent Markdown export')).toContainText('name: regression-controller');

  const [md] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'Download regression-controller.md' }).click()]);
  expect(md.suggestedFilename()).toBe('regression-controller.md');
  expect(readFileSync(await md.path(), 'utf8')).toMatch(/^---\nname: regression-controller\n/);

  await page.goto('/#/field/build');
  const [manifest] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'Agent library manifest' }).click()]);
  expect(Object.keys(JSON.parse(readFileSync(await manifest.path(), 'utf8')).agents)).toHaveLength(9);
});

test('enter a prompt, structure it, and export the assignment with the original preserved', async ({ page }) => {
  await page.goto('/');
  await pickProject(page);
  const id = await newMission(page, 'CSV export', PROMPT);
  // The verbatim prompt has its own reader in the mission flow, and is repeated in the full editor.
  await page.goto(`/#/mission/${id}/read`);
  expect(await page.locator('pre[aria-label="Original prompt"]').textContent()).toBe(PROMPT);
  await page.goto(`/#/mission/${id}/edit`); // the full structured editor, opened on request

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
  await expect(inspector(page).getByRole('status')).toHaveText('Saved.');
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
  await pickProject(page);
  await page.getByRole('link', { name: 'New handoff' }).click();
  const form = page.getByRole('form', { name: 'New handoff' });
  await form.getByLabel('Title').fill('CSV export: final');
  await form.getByLabel('Template').selectOption('final');
  await form.getByLabel('Linked assignment').selectOption({ label: 'CSV export' });
  await form.getByRole('button', { name: 'Create handoff' }).click();

  await expect(page.getByLabel('Original objectives')).toHaveValue(/Add a CSV export button/);
  await expect(page.getByLabel('Test results')).toHaveValue(''); // nothing invented
  await page.getByLabel('Incomplete work').fill('Not started.');
  await page.getByRole('button', { name: 'Save handoff' }).click();
  await expect(inspector(page).getByRole('status')).toHaveText('Saved.');
  // It is stored and listed under Memory, one record opened at a time.
  await page.getByRole('link', { name: 'Back to Memory' }).click();
  await page.getByRole('link', { name: /^Handoffs/ }).click();
  await page.getByRole('list', { name: 'Handoffs' }).getByRole('link', { name: /CSV export: final/ }).click();
  await expect(page.getByLabel('Incomplete work')).toHaveValue('Not started.');

  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'Download Markdown' }).click()]);
  const md = readFileSync(await download.path(), 'utf8');
  expect(md).toContain('## Incomplete work\n\nNot started.');
  expect(md).toContain('## Test results\n\n_Not recorded._');
});

// ---------- Phase 2 ----------
const P2_PROMPT = 'Add a CSV export button to the reports page, wired up in server/app.ts and server/nope.ts. Then deploy it.';

test('analyse a prompt with no API key: pre-pass findings arrive as recommendations until accepted', async ({ page }) => {
  await page.goto('/');
  await pickProject(page);
  const id = await newMission(page, 'Release export', P2_PROMPT);
  await page.goto(`/#/mission/${id}/edit`);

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
  await expect(inspector(page).getByRole('status')).toHaveText('Saved.');
  expect(await page.locator('pre[aria-label="Original prompt"]').textContent()).toBe(P2_PROMPT);
});

test('raise, approve, and decline scope-change requests, with each outcome in the export', async ({ page }) => {
  await page.goto('/#/prompt-lab');
  const id = await pickMission(page, 'Release export');
  await page.goto(`/#/mission/${id}/edit`);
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
  const id = await pickMission(page, 'Release export');
  await page.goto('/#/agent-hq'); // the former Agent HQ address: the Design & Build field, holding the mission's team
  const team = page.getByTestId('team');
  const members = page.getByRole('list', { name: 'Team members' });
  await expect(members.locator('li').first()).toBeVisible();
  // The CSV button is front-end work; the Excel export approved through a scope request is server-side work.
  const everyone = await allPages(page, () => members.innerText(), 'team page');
  expect(everyone).toMatch(/Frontend Implementer/);
  expect(everyone).toMatch(/Backend Implementer/);
  expect(everyone).toContain('1 task matches the Frontend Implementer template');
  expect(everyone).toContain('Regression Controller');
  await team.locator('summary', { hasText: 'Specialists not created' }).click();
  await expect(team.getByRole('list', { name: 'Specialists not created' })).toContainText('Test Runner: "Run the regression tests" is already a responsibility of the Regression Controller');

  // Selecting a specialist opens the one agent inspector, with its assigned tasks and its file.
  await page.goto('/#/agent-hq');
  const backend = members.getByRole('link', { name: /Backend Implementer/ });
  const nextPage = page.getByRole('button', { name: 'Next team page' });
  while (!(await backend.count()) && await nextPage.count() && await nextPage.isEnabled()) await nextPage.click();
  await backend.click();
  await expect(page.getByRole('list', { name: 'Assigned tasks' })).toContainText('Add an Excel export too');
  await page.goto('/#/agent-hq');
  const frontend = members.getByRole('link', { name: /Frontend Implementer/ });
  while (!(await frontend.count()) && await nextPage.count() && await nextPage.isEnabled()) await nextPage.click();
  await frontend.click();
  const [spec] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: /^Download frontend-implementer-[0-9a-f]{8}\.md$/ }).click()]);
  expect(readFileSync(await spec.path(), 'utf8')).toMatch(/^---\nname: frontend-implementer-[0-9a-f]{8}\n/);

  await page.goto(`/#/mission/${id}/export`);
  await page.locator('.inspector-foot summary', { hasText: 'Downloads' }).click();
  const [deploy] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'Deployment instructions' }).click()]);
  const text = readFileSync(await deploy.path(), 'utf8');
  expect(text).toMatch(/^## Subagent Deployment Instructions\n/);
  expect(text).toContain('nothing has been launched');
  expect(text).toContain('- Test Runner: ');
});

test('edit a permanent agent; supervisors cannot be given Edit or Write; the change is in the audit log', async ({ page }) => {
  await page.goto('/#/agent-hq');
  await page.getByRole('list', { name: 'Agents', exact: true }).getByRole('button', { name: /Scope Controller/ }).click();
  await page.getByRole('button', { name: 'Edit agent' }).click(); // the definition is edited only on request
  await expect(page.getByRole('checkbox', { name: 'Edit', exact: true })).toBeDisabled();
  await expect(page.getByRole('checkbox', { name: 'Write', exact: true })).toBeDisabled();
  await page.getByLabel('Description').fill('Rules on whether a change is inside the approved assignment.');
  await page.getByRole('button', { name: 'Save agent' }).click();
  await expect(page.getByLabel('Agent Markdown export')).toContainText('description: "Rules on whether a change is inside the approved assignment."');

  await page.reload();
  await expect(page.getByRole('region', { name: 'Scope Controller inspector' })).toBeVisible(); // the address restores the selection
  await expect(inspector(page).locator('.badge.user', { hasText: 'Edited' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Edit agent' })).toBeVisible();

  await page.goto('/#/history');
  await page.getByRole('link', { name: /^Audit log/ }).click();
  const table = page.getByRole('table', { name: 'Audit log' });
  await expect(table.getByRole('row').nth(1)).toBeVisible();
  const log = await allPages(page, () => table.innerText(), 'audit page');
  expect(log).toContain('PATCH /api/agents/scope-controller');
  expect(log).toContain('POST /api/scope-requests/:id/decide');
  expect(log).not.toContain('CSV export button'); // no prompt text in the log
});
