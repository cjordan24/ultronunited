// Phase 6 through the real UI: reading a run's plan, starting it, watching its units, reading what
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

const SHOTS = process.env.SHOT_DIR ?? 'evidence/screenshots/phase6';
const repo = realpathSync(mkdtempSync(join(tmpdir(), 'mc-run-')));
const git = (...args: string[]) => execFileSync('git', ['-C', repo, '-c', 'user.name=Sample Author', '-c', 'user.email=sample@example.invalid', ...args], { encoding: 'utf8' }).trim();
const mine = (text: string) => ({ text, source: 'user' });
const noOverflow = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
const missionNamed = async (page: Page, title: string) => (await (await page.request.get('/api/assignments')).json()).find((a: any) => a.title === title);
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
  await page.goto(`/#/mission/${mission.id}`);
  const panel = page.getByRole('region', { name: 'Session', exact: true });
  await expect(panel.getByRole('radio', { name: 'One session' })).toBeChecked();
  await panel.getByRole('radio', { name: 'Orchestrated run' }).check();
  const form = panel.getByRole('form', { name: 'Start an orchestrated run' });
  const units = form.getByRole('list', { name: 'Planned units' });
  await expect(units.getByRole('checkbox')).toHaveCount(2);
  await expect(units).toContainText('Frontend Implementer');
  await expect(units).toContainText('Add a CSV export button to the reports page');
  await expect(units).toContainText('Backend Implementer');
  await expect(units).toContainText('server/api.ts');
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

  // Unticking a unit changes what the run would create.
  await units.getByRole('checkbox').nth(1).uncheck();
  await expect(will).toContainText('Create 1 worktree under');
  await units.getByRole('checkbox').nth(1).check();
  await noOverflow(page);
  await page.screenshot({ path: `${SHOTS}/desktop-run-plan-full.png`, fullPage: true });

  // Without the confirmation the browser does not send the form, the API refuses, and Git has nothing new.
  await form.getByRole('button', { name: 'Start orchestrated run' }).click();
  expect(await (await page.request.get(`/api/assignments/${mission.id}/runs`)).json()).toEqual([]);
  expect((await page.request.post(`/api/assignments/${mission.id}/runs`, { data: { budgetUsd: 1, maxMinutes: 5, acknowledged: false } })).status()).toBe(400);
  expect(git('branch', '--list', 'mc/*')).toBe('');
});

test('a run shows each unit on its own branch with what it left, and has merged nothing', async ({ page }) => {
  const mission = await missionNamed(page, 'Run mission');
  await page.goto(`/#/mission/${mission.id}`);
  const panel = page.getByRole('region', { name: 'Session', exact: true });
  await panel.getByRole('radio', { name: 'Orchestrated run' }).check();
  const form = panel.getByRole('form', { name: 'Start an orchestrated run' });
  await form.getByRole('checkbox', { name: /I have read the plan/ }).check();
  await form.getByRole('button', { name: 'Start orchestrated run' }).click();

  const run = panel.getByRole('article', { name: /^Run started/ });
  await expect(run.locator('.badge', { hasText: 'Completed' }).first()).toBeVisible({ timeout: 20000 });
  await expect(run).toContainText('Nothing has been merged');
  await expect(run.getByLabel('Run figures')).toContainText('$0.0492 of $2.00'); // four sessions reporting $0.0123 each
  for (const [role, file] of [['Frontend Implementer', 'src/reports.tsx'], ['Backend Implementer', 'server/api.ts']]) {
    const unit = run.getByRole('article', { name: `Unit ${role}` });
    await expect(unit.locator('h3 .badge')).toHaveText('Completed');
    const left = unit.getByRole('group', { name: `What ${role} left` });
    await expect(left).toContainText('1 commit since the starting commit');
    await expect(left.getByRole('list', { name: 'Commits' })).toContainText(`Stand-in change to ${file}`);
    await expect(left.getByRole('list', { name: 'Changed files' })).toHaveText(`modified ${file}`);
    await expect(left.getByLabel('Trial merge')).toContainText('Would merge without a conflict');
    await expect(left).toContainText(/git merge mc\/[0-9a-f]{8}\//);
    await expect(unit).toContainText('Read-only review by the Regression Controller · Completed');
  }
  await expect(page.locator('.orbit-title')).toBeVisible();
  await noOverflow(page);
  await page.screenshot({ path: `${SHOTS}/desktop-run-completed-full.png`, fullPage: true });

  // The user's checkout is where it was: same commit, same branch, nothing changed, nothing installed.
  expect(git('rev-parse', 'HEAD')).toBe(head);
  expect(git('symbolic-ref', '--short', 'HEAD')).toBe('main');
  expect(git('status', '--porcelain')).toBe('');
  expect(git('branch', '--list', 'mc/*').split('\n')).toHaveLength(2);
  expect((await (await page.request.get(`/api/assignments/${mission.id}`)).json()).state).toBe('Completed');
});

test('removing a unit whose work exists nowhere else asks first, then removes the worktree and the branch', async ({ page }) => {
  const mission = await missionNamed(page, 'Run mission');
  await page.goto(`/#/mission/${mission.id}`);
  const run = page.getByRole('region', { name: 'Session', exact: true }).getByRole('article', { name: /^Run started/ });
  const unit = run.getByRole('article', { name: 'Unit Backend Implementer' });
  await unit.getByRole('button', { name: 'Remove worktree and branch' }).click();
  await expect(unit.getByRole('alert')).toContainText('1 commit on no other branch');
  expect(git('branch', '--list', 'mc/*').split('\n')).toHaveLength(2); // nothing was removed yet
  await unit.getByRole('button', { name: 'Delete this work and remove' }).click();
  await expect(unit).toContainText('were removed');
  expect(git('branch', '--list', 'mc/*').split('\n')).toHaveLength(1);
  expect(git('worktree', 'list').split('\n')).toHaveLength(2);

  // The other unit's branch can be merged by the user; after that, removing it loses nothing and does not ask.
  const front = run.getByRole('article', { name: 'Unit Frontend Implementer' });
  git('merge', '-q', '--no-edit', git('for-each-ref', '--format=%(refname:short)', 'refs/heads/mc'));
  await front.getByRole('button', { name: 'Read from Git again' }).click();
  await expect(front.getByLabel('Trial merge')).toContainText('Already merged');
  await front.getByRole('button', { name: 'Remove worktree and branch' }).click();
  await expect(front).toContainText('were removed');
  expect(git('branch', '--list', 'mc/*')).toBe('');
  expect(git('worktree', 'list').split('\n')).toHaveLength(1);
});

test('a run in progress is shown in Mission Monitor with its units, and Stop run stops all of them', async ({ page }) => {
  const mission = await missionNamed(page, 'Slow run mission');
  const started = await page.request.post(`/api/assignments/${mission.id}/runs`, { data: { budgetUsd: 1, maxMinutes: 5, acknowledged: true } });
  expect(started.status()).toBe(200);
  await page.goto('/#/mission-monitor');
  const runs = page.getByRole('region', { name: 'Orchestrated runs' });
  const run = runs.getByRole('article', { name: /^Run started/ }).first();
  await expect(run).toContainText('Slow run mission');
  await expect(run.getByRole('article', { name: 'Unit Frontend Implementer' }).locator('h3 .badge')).toHaveText('Running');
  await expect(run.getByRole('article', { name: 'Unit Backend Implementer' }).locator('h3 .badge')).toHaveText('Running');
  await expect(page.getByRole('region', { name: 'Planning status' }).locator('li', { has: page.getByRole('link', { name: 'Slow run mission', exact: true }) }).locator('.badge').first()).toHaveText('Running');
  // A unit's session is listed inside its run, not as a session of its own.
  await expect(page.getByRole('region', { name: 'Sessions', exact: true }).getByRole('article')).toHaveCount(2); // the two Phase 5 sessions, as before
  await page.screenshot({ path: `${SHOTS}/desktop-mission-monitor-run-running-full.png`, fullPage: true });

  await run.getByRole('button', { name: 'Stop run' }).click();
  await expect(run.locator('.badge').first()).toHaveText('Cancelled');
  await expect(run).toContainText('Stopped by you.');
  await expect(run.getByRole('article', { name: 'Unit Frontend Implementer' }).locator('h3 .badge')).toHaveText('Cancelled');
  await expect(run.getByRole('button', { name: 'Stop run' })).toHaveCount(0);
  await expect(run.getByLabel('Run figures')).toContainText('Not reported · 2 sessions reported none');

  await page.locator('.capabilities summary').click();
  await expect(page.locator('.capabilities li', { hasText: 'Worktree-isolated multi-agent orchestration' }).locator('.badge.ok')).toHaveCount(1);
  await expect(page.locator('.capabilities .badge.planned')).toHaveCount(0);
  await noOverflow(page);
  await page.screenshot({ path: `${SHOTS}/desktop-mission-monitor-run-stopped-full.png`, fullPage: true });

  // Nothing would be lost, so both are removed without asking; the repository has no trace of the run.
  for (const role of ['Frontend Implementer', 'Backend Implementer']) {
    const unit = run.getByRole('article', { name: `Unit ${role}` });
    await unit.getByRole('button', { name: 'Remove worktree and branch' }).click();
    await expect(unit).toContainText('were removed');
  }
  expect(git('branch', '--list', 'mc/*')).toBe('');
  expect(git('worktree', 'list').split('\n')).toHaveLength(1);
  expect(git('status', '--porcelain')).toBe('');
});

test('a run on a phone-sized screen', async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 915 });
  const mission = await missionNamed(page, 'Run mission');
  await page.goto(`/#/mission/${mission.id}`);
  await expect(page.getByRole('region', { name: 'Session', exact: true }).getByRole('article', { name: /^Run started/ })).toBeVisible();
  await noOverflow(page);
  await page.screenshot({ path: `${SHOTS}/mobile-run-full.png`, fullPage: true });
});
