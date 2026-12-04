// Phase 6 through the real UI (since Phase 6.1, the one workspace: the plan is a view of the mission
// inspector, a run's record is a view of the Verify field, and the only Stop control is in the header): reading a run's plan, starting it, watching its units, reading what
// each left on its branch, removing a worktree, and stopping a run. The server runs
// tests/fixtures/fake-claude.mjs in place of Claude Code (MC_CLAUDE_BIN in playwright.config.ts),
// so no real session is started and nothing is spent. Worktrees and branches are really made by
// Git, in a throwaway repository.
import { expect, test, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test.describe.configure({ mode: 'serial' });

const SHOTS = process.env.SHOT_DIR ?? 'evidence/screenshots/phase6_1'; // earlier sets are left as they were
const repo = realpathSync(mkdtempSync(join(tmpdir(), 'mc-run-')));
const git = (...args: string[]) => execFileSync('git', ['-C', repo, '-c', 'user.name=Sample Author', '-c', 'user.email=sample@example.invalid', ...args], { encoding: 'utf8' }).trim();
const mine = (text: string) => ({ text, source: 'user' });
// The document itself never scrolls, in either direction.
const noOverflow = async (page: Page) => expect(await page.evaluate(() => Math.max(document.documentElement.scrollWidth - window.innerWidth, document.documentElement.scrollHeight - window.innerHeight))).toBeLessThanOrEqual(1);
const missionNamed = async (page: Page, title: string) => (await (await page.request.get('/api/assignments')).json()).find((a: any) => a.title === title);
const latestRun = async (page: Page, missionId: string) => (await (await page.request.get(`/api/assignments/${missionId}/runs`)).json())[0];
const ROLES = ['Frontend Implementer', 'Backend Implementer'];
const runCard = (page: Page) => page.getByRole('article', { name: /^Run started/ });
// A run shows one unit's evidence at a time: its chip selects it.
const chip = (page: Page, role: string) => runCard(page).getByRole('list', { name: 'Units' }).getByRole('button', { name: new RegExp(`^${role}`) });
const openUnit = async (page: Page, role: string) => {
  await chip(page, role).click();
  await expect(runCard(page).getByRole('article')).toHaveCount(1);
  return runCard(page).getByRole('article', { name: `Unit ${role}` });
};
const ledger = async (page: Page) => {
  await page.getByRole('button', { name: 'Settings' }).click();
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  await dialog.getByText(/^What is implemented/).click();
  return dialog;
};
let head = '';

test('set up a repository and two missions with a two-agent team', async ({ page }) => {
  for (const d of ['src', 'server']) mkdirSync(join(repo, d));
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  writeFileSync(join(repo, 'package.json'), JSON.stringify({ name: 'run-sample', scripts: { test: 'vitest run' } }));
  writeFileSync(join(repo, 'src/reports.tsx'), 'export const Reports = () => null;\n');
  writeFileSync(join(repo, 'server/api.ts'), 'export const api = 1;\n');
  git('add', '-A'); git('commit', '-q', '-m', 'Initial');
  head = git('rev-parse', 'HEAD');
  const project = await (await page.request.post('/api/projects', { data: { name: 'Run Sample', path: repo } })).json();
  for (const [title, originalPrompt] of [['Run mission', 'FAKE:commit Add a CSV export.'], ['Slow run mission', 'FAKE:slow Add a CSV export.']]) {
    const mission = await (await page.request.post('/api/assignments', { data: { projectId: project.id, title, originalPrompt } })).json();
    await page.request.patch(`/api/assignments/${mission.id}`, { data: { structure: { sections: {
      tasks: [mine('Add a CSV export button to the reports page'), mine('Add an export endpoint to the server')],
      relevantFiles: [mine('src/reports.tsx'), mine('server/api.ts')], approvalConditions: [mine('Ask before adding a dependency')] } } } });
  }
});

test('the plan shows each unit before anything starts, and a run needs the confirmation', async ({ page }) => {
  const mission = await missionNamed(page, 'Run mission');
  // Running in Mission Control is the secondary path from the export step. Opening it, and opening a plan, starts nothing.
  await page.goto(`/#/mission/${mission.id}/export`);
  await page.getByRole('link', { name: 'Run in Mission Control' }).click();
  const ways = page.getByRole('list', { name: 'How to run this mission' });
  await expect(ways.getByRole('link', { name: /^One session/ })).toBeVisible(); // the two ways stay distinct
  await ways.getByRole('link', { name: /^Orchestrated run/ }).click();
  await expect(page).toHaveURL(new RegExp(`#/mission/${mission.id}/run/orchestrated$`));
  const form = page.getByRole('form', { name: 'Start an orchestrated run' });
  await expect(form).toContainText('The plan · 2 units of 2 selected');
  // Planned units are read one at a time.
  const units = form.getByRole('list', { name: 'Planned units' });
  const pages = form.getByRole('group', { name: 'unit pages' });
  await expect(pages).toContainText('1 of 2');
  await expect(units.getByRole('checkbox')).toHaveCount(1);
  await expect(units.getByRole('checkbox')).toBeChecked();
  const first = await units.innerText();
  await form.getByRole('button', { name: 'Next unit' }).click();
  await expect(pages).toContainText('2 of 2');
  await expect(units.getByRole('checkbox')).toHaveCount(1);
  await expect(units.getByRole('checkbox')).toBeChecked();
  const both = `${first}\n${await units.innerText()}`;
  for (const shown of ['Frontend Implementer', 'Add a CSV export button to the reports page', 'src/reports.tsx', 'Backend Implementer', 'Add an export endpoint to the server', 'server/api.ts']) expect(both).toContain(shown);
  await expect(form).toContainText('no model decides it');
  const will = form.getByRole('list', { name: 'What the run will do' });
  await expect(will).toContainText('Create 2 worktrees under');
  await expect(will).toContainText(`starting from main at ${head.slice(0, 10)}`);
  await expect(will).toContainText('Run at most 3 units at once');
  await expect(will).toContainText('the Regression Controller reviews its worktree in a read-only session');
  await expect(will).toContainText('git commit');
  await expect(form.getByRole('list', { name: 'Approval conditions for the run' })).toHaveText('Ask before adding a dependency');
  await expect(form.getByLabel('Spending limit for the run (USD)')).toHaveValue('2');
  await expect(form).not.toContainText(/dangerously|bypassPermissions/);

  // Unticking a unit changes what the run would create, and the choice is kept while the other unit is read.
  await units.getByRole('checkbox').uncheck();
  await expect(will).toContainText('Create 1 worktree under');
  await expect(form).toContainText('The plan · 1 unit of 2 selected');
  await form.getByRole('button', { name: 'Previous unit' }).click();
  await expect(units.getByRole('checkbox')).toBeChecked();
  await form.getByRole('button', { name: 'Next unit' }).click();
  await expect(units.getByRole('checkbox')).not.toBeChecked();
  await units.getByRole('checkbox').check();
  await expect(will).toContainText('Create 2 worktrees under');
  await noOverflow(page);
  await page.screenshot({ path: `${SHOTS}/desktop-run-plan.png` });

  // Without the confirmation the browser does not send the form, the API refuses, and Git has nothing new.
  await form.getByRole('button', { name: 'Start orchestrated run' }).click();
  expect(await (await page.request.get(`/api/assignments/${mission.id}/runs`)).json()).toEqual([]);
  expect((await page.request.post(`/api/assignments/${mission.id}/runs`, { data: { budgetUsd: 1, maxMinutes: 5, acknowledged: false } })).status()).toBe(400);
  expect(git('branch', '--list', 'mc/*')).toBe('');
});

test('a run shows each unit on its own branch with what it left, and has merged nothing', async ({ page }) => {
  const mission = await missionNamed(page, 'Run mission');
  await page.goto(`/#/mission/${mission.id}/run/orchestrated`);
  const form = page.getByRole('form', { name: 'Start an orchestrated run' });
  await form.getByRole('checkbox', { name: /I have read the plan/ }).check();
  await form.getByRole('button', { name: 'Start orchestrated run' }).click();

  // Starting opens the run's own record in the Verify field.
  await expect(page).toHaveURL(/#\/field\/verify\/run\/[0-9a-f-]+$/);
  const run = runCard(page);
  await expect(run.locator('.badge', { hasText: 'Completed' }).first()).toBeVisible({ timeout: 20000 });
  await expect(run).toContainText('Nothing has been merged');
  await expect(run.getByLabel('Run figures')).toContainText('$0.0492 of $2.00'); // four sessions reporting $0.0123 each
  for (const [role, file] of [['Frontend Implementer', 'src/reports.tsx'], ['Backend Implementer', 'server/api.ts']]) {
    await expect(chip(page, role)).toContainText('Completed');
    const unit = await openUnit(page, role);
    await expect(unit.locator('h3 .badge')).toHaveText('Completed');
    const left = unit.getByRole('group', { name: `What ${role} left` });
    await expect(left).toContainText('1 commit since the starting commit');
    await expect(left.getByRole('list', { name: 'Commits' })).toContainText(`Stand-in change to ${file}`);
    await expect(left.getByRole('list', { name: 'Changed files' })).toHaveText(`modified ${file}`);
    await expect(left.getByLabel('Trial merge')).toContainText('Would merge without a conflict');
    await expect(left).toContainText(/git merge mc\/[0-9a-f]{8}\//);
    await expect(unit).toContainText('Read-only review by the Regression Controller · Completed');
  }
  await expect(page.locator('.orb-canvas')).toBeVisible(); // the orb stays beside the inspector
  await expect(page.getByRole('button', { name: /^Stop/ })).toHaveCount(0); // nothing is running, so there is nothing to stop
  await noOverflow(page);
  await page.screenshot({ path: `${SHOTS}/desktop-run-completed-unit.png` });

  // The user's checkout is where it was: same commit, same branch, nothing changed, nothing installed.
  expect(git('rev-parse', 'HEAD')).toBe(head);
  expect(git('symbolic-ref', '--short', 'HEAD')).toBe('main');
  expect(git('status', '--porcelain')).toBe('');
  expect(git('branch', '--list', 'mc/*').split('\n')).toHaveLength(2);
  expect((await (await page.request.get(`/api/assignments/${mission.id}`)).json()).state).toBe('Completed');
});

test('removing a unit whose work exists nowhere else asks first, then removes the worktree and the branch', async ({ page }) => {
  const mission = await missionNamed(page, 'Run mission');
  // The Release field leads to the same record: branch results and worktree removal.
  await page.goto(`/#/mission/${mission.id}`);
  await expect(page.getByLabel('Current mission')).toHaveValue(mission.id); // the address selects the mission
  await page.goto('/#/field/release');
  await page.getByRole('link', { name: /^Branch results and worktree removal/ }).click();
  await expect(page).toHaveURL(new RegExp(`#/field/verify/run/${(await latestRun(page, mission.id)).id}$`));
  const unit = await openUnit(page, 'Backend Implementer');
  await unit.getByRole('button', { name: 'Remove worktree and branch' }).click();
  await expect(unit.getByRole('alert')).toContainText('1 commit on no other branch');
  expect(git('branch', '--list', 'mc/*').split('\n')).toHaveLength(2); // nothing was removed yet
  await unit.getByRole('button', { name: 'Delete this work and remove' }).click();
  await expect(unit).toContainText('were removed');
  expect(git('branch', '--list', 'mc/*').split('\n')).toHaveLength(1);
  expect(git('worktree', 'list').split('\n')).toHaveLength(2);

  // The other unit's branch can be merged by the user; after that, removing it loses nothing and does not ask.
  const front = await openUnit(page, 'Frontend Implementer');
  git('merge', '-q', '--no-edit', git('for-each-ref', '--format=%(refname:short)', 'refs/heads/mc'));
  await front.getByRole('button', { name: 'Read from Git again' }).click();
  await expect(front.getByLabel('Trial merge')).toContainText('Already merged');
  await front.getByRole('button', { name: 'Remove worktree and branch' }).click();
  await expect(front).toContainText('were removed');
  expect(git('branch', '--list', 'mc/*')).toBe('');
  expect(git('worktree', 'list').split('\n')).toHaveLength(1);
});

test('a run in progress is shown in Verify with its units, and the header\'s Stop run stops all of them', async ({ page }) => {
  const mission = await missionNamed(page, 'Slow run mission');
  const started = await page.request.post(`/api/assignments/${mission.id}/runs`, { data: { budgetUsd: 1, maxMinutes: 5, acknowledged: true } });
  expect(started.status()).toBe(200);
  await page.goto('/#/mission-monitor'); // the old address opens the Verify field
  await page.getByLabel('Current project').selectOption({ label: 'Run Sample' });
  const live = page.getByRole('status', { name: 'Recorded as running' });
  const stop = page.getByRole('button', { name: 'Stop run' });
  await expect(live).toContainText('Running');
  await expect(stop).toHaveCount(1); // the one Stop control, in the header
  await page.getByRole('link', { name: /^Sessions and runs/ }).click();
  // A unit's session is listed inside its run, not as a session of its own: this project has two runs,
  // no session launched on its own, and unit sessions in its records.
  const rows = page.getByRole('list', { name: 'Sessions and runs' }).getByRole('listitem');
  await expect(rows).toHaveCount(2);
  await expect(rows.filter({ hasText: /^Session/ })).toHaveCount(0);
  const project = (await (await page.request.get('/api/projects')).json()).find((p: any) => p.name === 'Run Sample');
  const stored = await (await page.request.get(`/api/sessions?projectId=${project.id}`)).json();
  expect(stored.length).toBeGreaterThanOrEqual(2);
  expect(stored.filter((s: any) => s.role === 'single')).toEqual([]);
  await rows.filter({ hasText: 'Slow run mission' }).filter({ hasText: 'Running' }).getByRole('link').click();
  const run = runCard(page);
  await expect(run).toContainText('Slow run mission');
  for (const role of ROLES) await expect(chip(page, role)).toContainText('Running');
  for (const role of ROLES) await expect((await openUnit(page, role)).locator('h3 .badge')).toHaveText('Running');
  await expect((await (await page.request.get(`/api/assignments/${mission.id}`)).json()).state).toBe('Running');
  await noOverflow(page);
  await page.screenshot({ path: `${SHOTS}/desktop-run-running-with-stop.png` });

  // Stop is reachable from an unrelated inspector, and stops every unit.
  await page.goto('/#/field/memory');
  await expect(stop).toBeInViewport();
  await stop.click();
  await expect(stop).toHaveCount(0);
  await expect(live).toHaveCount(0);
  await page.goBack();
  await expect(run.locator('.badge').first()).toHaveText('Cancelled');
  await expect(run).toContainText('Stopped by you.');
  for (const role of ROLES) await expect(chip(page, role)).toContainText('Cancelled');
  await expect((await openUnit(page, 'Frontend Implementer')).locator('h3 .badge')).toHaveText('Cancelled');
  await expect(run.getByLabel('Run figures')).toContainText('Not reported · 2 sessions reported none');
  // The mission's stored state, at the core.
  await page.getByLabel('Current mission').selectOption({ label: 'Slow run mission' });
  await page.goto('/#/');
  await expect(page.getByRole('region', { name: 'Core' }).getByLabel('Mission state').locator('.badge')).toHaveText('Cancelled');

  const dialog = await ledger(page);
  await expect(dialog.locator('li', { hasText: 'Worktree-isolated multi-agent orchestration' }).locator('.badge.ok')).toHaveCount(1);
  await expect(dialog.locator('li .badge.ok').first()).toBeVisible();
  await expect(dialog.locator('li .badge.planned')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Done' }).click();
  await noOverflow(page);

  // Nothing would be lost, so both are removed without asking; the repository has no trace of the run.
  await page.goto(`/#/field/verify/run/${(await latestRun(page, mission.id)).id}`);
  for (const role of ROLES) {
    const unit = await openUnit(page, role);
    await unit.getByRole('button', { name: 'Remove worktree and branch' }).click();
    await expect(unit).toContainText('were removed');
  }
  expect(git('branch', '--list', 'mc/*')).toBe('');
  expect(git('worktree', 'list').split('\n')).toHaveLength(1);
  expect(git('status', '--porcelain')).toBe('');
});

test('a run on a phone-sized screen: no document overflow, Stop and the selected unit within reach', async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 915 });
  const mission = await missionNamed(page, 'Slow run mission');
  expect((await page.request.post(`/api/assignments/${mission.id}/runs`, { data: { budgetUsd: 1, maxMinutes: 5, acknowledged: true } })).status()).toBe(200);
  const run = await latestRun(page, mission.id);
  await page.goto(`/#/field/verify/run/${run.id}`);
  await expect(runCard(page)).toBeVisible();
  const stop = page.getByRole('button', { name: 'Stop run' });
  await expect(stop).toBeInViewport();
  const unit = await openUnit(page, 'Backend Implementer');
  await expect(unit.locator('h3 .badge')).toHaveText('Running');
  await unit.scrollIntoViewIfNeeded(); // inside the inspector's own body; the document does not move
  await expect(unit.locator('h3')).toBeInViewport();
  await expect(stop).toBeInViewport();
  await noOverflow(page);
  await page.screenshot({ path: `${SHOTS}/mobile-run-running-with-stop.png` });

  await stop.click();
  await expect(chip(page, 'Backend Implementer')).toContainText('Cancelled');
  await expect(stop).toHaveCount(0);
  await noOverflow(page);
  for (const role of ROLES) {
    const left = await openUnit(page, role);
    await left.getByRole('button', { name: 'Remove worktree and branch' }).scrollIntoViewIfNeeded();
    await left.getByRole('button', { name: 'Remove worktree and branch' }).click();
    await expect(left).toContainText('were removed');
  }
  expect(git('branch', '--list', 'mc/*')).toBe('');
  expect(git('worktree', 'list').split('\n')).toHaveLength(1);
});
