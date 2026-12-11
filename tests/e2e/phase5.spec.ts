// Phase 5 through the real UI: launching a session for a mission, reading its record, stopping
// one, and the final handoff that starts from it. Since Phase 6.1 all of it is in the one workspace:
// the launch form is a view of the mission inspector, a session's record is a view of the Verify
// field, and the only Stop control is in the header. The server runs tests/fixtures/fake-claude.mjs in
// place of Claude Code (MC_CLAUDE_BIN in playwright.config.ts), so no real session is started and
// nothing is spent. The stand-in changes no file.
import { expect, test, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test.describe.configure({ mode: 'serial' });

const SHOTS = process.env.SHOT_DIR ?? 'evidence/screenshots/phase6_1'; // earlier sets are left as they were
const repo = realpathSync(mkdtempSync(join(tmpdir(), 'mc-session-')));
const mine = (text: string) => ({ text, source: 'user' });
// The document itself never scrolls, in either direction.
const noOverflow = async (page: Page) => expect(await page.evaluate(() => Math.max(document.documentElement.scrollWidth - window.innerWidth, document.documentElement.scrollHeight - window.innerHeight))).toBeLessThanOrEqual(1);
const sessionCard = (page: Page) => page.getByRole('article', { name: /^Session started/ });
const ledger = async (page: Page) => {
  await page.getByRole('button', { name: 'Settings' }).click();
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  await dialog.getByText(/^What is implemented/).click();
  return dialog;
};
const missionNamed = async (page: Page, title: string) => (await (await page.request.get('/api/assignments')).json()).find((a: any) => a.title === title);

test('set up a repository and two missions', async ({ page }) => {
  mkdirSync(join(repo, 'src'));
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  writeFileSync(join(repo, 'package.json'), JSON.stringify({ name: 'session-sample', scripts: { test: 'vitest run' } }));
  writeFileSync(join(repo, 'src/reports.tsx'), 'export const Reports = () => null;\n');
  writeFileSync(join(repo, '.gitignore'), '.claude/\n');
  execFileSync('git', ['-C', repo, 'add', '-A']);
  execFileSync('git', ['-C', repo, '-c', 'user.name=Sample Author', '-c', 'user.email=sample@example.invalid', 'commit', '-q', '-m', 'Initial']);
  const project = await (await page.request.post('/api/projects', { data: { name: 'Session Sample', path: repo } })).json();
  for (const [title, originalPrompt] of [['Session mission', 'Add a CSV export button.'], ['Slow session mission', 'FAKE:slow Add a CSV export button.']]) {
    const mission = await (await page.request.post('/api/assignments', { data: { projectId: project.id, title, originalPrompt } })).json();
    await page.request.patch(`/api/assignments/${mission.id}`, { data: { structure: { sections: {
      tasks: [mine('Add a CSV export button to the reports page')], relevantFiles: [mine('src/reports.tsx')], approvalConditions: [mine('Ask before adding a dependency')] } } } });
  }
});

test('a session cannot be launched until enforcement is installed; then the launch shows what it will run and needs a confirmation', async ({ page }) => {
  const mission = await missionNamed(page, 'Session mission');
  // Running in Mission Control is the secondary path from the export step; opening it starts nothing.
  await page.goto(`/#/mission/${mission.id}/export`);
  await page.getByRole('link', { name: 'Run in Mission Control' }).click();
  await page.getByRole('link', { name: /^One session/ }).click();
  await expect(page).toHaveURL(new RegExp(`#/mission/${mission.id}/run/session$`));
  expect(await (await page.request.get(`/api/assignments/${mission.id}/sessions`)).json()).toEqual([]);
  const panel = page.getByRole('region', { name: 'Session', exact: true });
  await expect(panel.getByRole('list', { name: 'Before you can launch' })).toContainText('Enforcement for this mission is not installed');
  await expect(panel.getByRole('button', { name: 'Launch session' })).toHaveCount(0);
  await expect(page.locator('.orb-canvas')).toBeVisible(); // the orb stays beside the inspector

  await page.getByRole('region', { name: 'Enforcement' }).getByRole('button', { name: 'Install into this project' }).click();
  const form = panel.getByRole('form', { name: 'Launch a session' });
  await expect(form).toBeVisible();
  await expect(form.getByLabel('Model')).toHaveValue('claude-sonnet-5-5');
  await expect(form.getByLabel('Spending limit (USD)')).toHaveValue('2');
  await expect(form.getByLabel('Time limit (minutes)')).toHaveValue('30');
  await expect(form.getByRole('list', { name: 'Approval conditions' })).toHaveText('Ask before adding a dependency');
  await expect(form.getByRole('list', { name: 'Limits on this session' })).toContainText('after 5 actions blocked by hooks, or if it starts more than 3 different subagents');
  await expect(form.getByRole('list', { name: 'Limits on this session' })).toContainText('npm test');
  await form.getByText('Exactly what will be run').click();
  await expect(form.getByLabel('Session prompt')).toContainText('Add a CSV export button.');
  await expect(form).toContainText('--permission-mode acceptEdits --max-budget-usd 2');
  await expect(form).not.toContainText(/dangerously|bypassPermissions/);

  // The confirmation is required: without it the browser does not send the form, and no session exists.
  await form.getByRole('button', { name: 'Launch session' }).click();
  expect(await (await page.request.get(`/api/assignments/${mission.id}/sessions`)).json()).toEqual([]);
  expect((await page.request.post(`/api/assignments/${mission.id}/sessions`, { data: { budgetUsd: 1, maxMinutes: 5, acknowledged: false } })).status()).toBe(400);
  await noOverflow(page);
});

test('launch a session: its events arrive, and its cost, tokens and duration are the reported and measured ones', async ({ page }) => {
  const mission = await missionNamed(page, 'Session mission');
  await page.goto(`/#/mission/${mission.id}/run/session`);
  const panel = page.getByRole('region', { name: 'Session', exact: true });
  const form = panel.getByRole('form', { name: 'Launch a session' });
  await form.getByLabel('Spending limit (USD)').fill('0.5');
  await form.getByLabel('Model').selectOption({ label: 'Haiku 5.5' });
  await form.getByRole('checkbox').check();
  await form.getByRole('button', { name: 'Launch session' }).click();

  // The launch opens the session's own record in the Verify field.
  await expect(page).toHaveURL(/#\/field\/verify\/session\/[0-9a-f-]+$/);
  const card = sessionCard(page);
  await expect(card.locator('.badge', { hasText: 'Completed' })).toBeVisible();
  await expect(card).toContainText('Haiku 5.5 · Edit files · Claude Code 2.1.335-fake');
  const figures = card.getByLabel('Measured usage');
  await expect(figures).toContainText('Cost$0.0123 of $0.50');
  await expect(figures).toContainText('Tokens3,330 in · 70 out');
  await expect(figures).toContainText('Turns4');
  await expect(figures).toContainText('Subagentsregression-controller · limit 3');
  await expect(figures).toContainText('Blocked by hooks0 · limit 5');
  await expect(figures).toContainText(/Duration\d+ s · limit 30 min/);
  await expect(card.getByRole('list', { name: 'Actions Claude Code refused' })).toContainText('curl https://example.invalid');

  // The list is already open if the page saw the session while it ran; otherwise open it as a user would.
  await expect(card.getByText(/^Events · 9$/)).toBeVisible();
  if (!(await card.locator('details', { hasText: 'Events ·' }).evaluate((d) => (d as HTMLDetailsElement).open))) await card.getByText(/^Events · 9$/).click();
  const events = card.getByRole('list', { name: 'Session events' }).getByRole('listitem');
  await expect(events).toHaveText([/Claude Code 2\.1\.335-fake started/, /I will add the export button\./, /Write src\/reports\.tsx done/, /Edit src\/other\.ts refused or failed/, /Bash npm test done/,
    /Subagent started regression-controller: Check for regressions done/, /regression-controller Read src\/billing\.ts done/, /All done\./, /The session reported that it finished\./]);
  await expect(page.locator('body')).not.toContainText('SECRET');
  await noOverflow(page);
  await page.screenshot({ path: `${SHOTS}/desktop-session-completed.png` });

  // The stand-in changed nothing, and neither did Mission Control (.claude is ignored by this repository).
  expect(execFileSync('git', ['-C', repo, 'status', '--porcelain'], { encoding: 'utf8' })).toBe('');
  // One session at a time: the launch form is back, because this one has ended.
  await page.goto(`/#/mission/${mission.id}/run/session`);
  await expect(panel.getByRole('button', { name: 'Launch session' })).toBeVisible();
});

test('Verify lists the session from its stored record, the core shows the mission\'s stored state, and the ledger marks supervision implemented', async ({ page }) => {
  await page.goto('/#/mission-monitor'); // the old address opens the Verify field
  await page.getByLabel('Current project').selectOption({ label: 'Session Sample' });
  await expect(page.getByRole('region', { name: 'Verify field' })).toBeVisible();
  await page.getByRole('link', { name: /^Sessions and runs/ }).click();
  const rows = page.getByRole('list', { name: 'Sessions and runs' }).getByRole('listitem');
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('Session · Session mission');
  await expect(rows).toContainText('Completed');
  await expect(page.getByText('No session or orchestrated run has been launched.')).toHaveCount(0);
  await rows.getByRole('link').click();
  await expect(sessionCard(page)).toContainText('Session mission');
  await expect(sessionCard(page).locator('.badge', { hasText: 'Completed' })).toBeVisible();
  await noOverflow(page);
  await page.screenshot({ path: `${SHOTS}/desktop-verify-session-record.png` });

  // The mission's stored state, at the core.
  await page.getByLabel('Current mission').selectOption({ label: 'Session mission' });
  await page.goto('/#/');
  await expect(page.getByRole('region', { name: 'Core' }).getByLabel('Mission state').locator('.badge')).toHaveText('Completed');

  const dialog = await ledger(page);
  for (const done of ['Managed Claude Code sessions with live event stream', 'Measured token, cost, and duration tracking against budgets']) {
    await expect(dialog.locator('li', { hasText: done }).locator('.badge.ok')).toHaveCount(1);
  }
  await expect(dialog.locator('li', { hasText: 'Worktree-isolated' }).locator('.badge.ok')).toHaveCount(1); // planned until Phase 6 shipped it
});

test('a running session is shown as running and stops when told to', async ({ page }) => {
  const first = await missionNamed(page, 'Session mission');
  const slow = await missionNamed(page, 'Slow session mission');
  const { install } = await (await page.request.get(`/api/assignments/${first.id}/enforcement`)).json();
  await page.request.post(`/api/installs/${install.id}/uninstall`, { data: {} });
  await page.request.post(`/api/assignments/${slow.id}/install`, { data: {} });

  await page.goto(`/#/mission/${slow.id}/run/session`);
  const panel = page.getByRole('region', { name: 'Session', exact: true });
  const form = panel.getByRole('form', { name: 'Launch a session' });
  await form.getByRole('checkbox').check();
  await form.getByRole('button', { name: 'Launch session' }).click();

  await expect(page).toHaveURL(/#\/field\/verify\/session\/[0-9a-f-]+$/);
  const record = page.url();
  const card = sessionCard(page);
  const live = page.getByRole('status', { name: 'Recorded as running' });
  const stop = page.getByRole('button', { name: 'Stop session' });
  await expect(card.locator('.badge', { hasText: 'Running' })).toBeVisible();
  await expect(live).toContainText('Running');
  await expect(stop).toHaveCount(1); // the one Stop control, in the header
  await expect(card.getByLabel('Measured usage')).toContainText('CostReported when the session ends');
  await expect(card.getByLabel('Measured usage')).toContainText('DurationStill running');
  await expect(card.getByRole('list', { name: 'Session events' })).toContainText('Working slowly.'); // arrived while it runs, without a reload
  await expect(card.getByLabel('Measured usage')).toContainText('so far');
  await page.screenshot({ path: `${SHOTS}/desktop-session-running.png` });
  // Stop stays in view whatever the inspector shows: here, the mission's own launch view.
  await page.goto(`/#/mission/${slow.id}/run/session`);
  await expect(stop).toBeVisible();
  await expect(panel.getByRole('list', { name: 'Before you can launch' })).toContainText('already running');
  // What the session depends on cannot be removed underneath it.
  await page.getByRole('region', { name: 'Enforcement' }).getByRole('button', { name: 'Uninstall enforcement' }).click();
  await expect(page.getByRole('region', { name: 'Enforcement' }).getByRole('alert')).toContainText('A session is running');
  await page.goto('/#/field/memory');
  await expect(stop).toBeInViewport();

  await stop.click();
  await page.goto(record);
  await expect(card.locator('.badge', { hasText: 'Cancelled' })).toBeVisible();
  await expect(card).toContainText('Stopped by you.');
  await expect(card.getByLabel('Measured usage')).toContainText('CostNot reported');
  await expect(stop).toHaveCount(0);
  await expect(live).toHaveCount(0);
  await noOverflow(page);

  const active = (await (await page.request.get(`/api/assignments/${slow.id}/enforcement`)).json()).install;
  expect((await page.request.post(`/api/installs/${active.id}/uninstall`, { data: {} })).ok()).toBe(true);
});

test('a final handoff starts with what the session reported, and claims nothing else', async ({ page }) => {
  await page.goto('/#/history'); // the old address opens the Memory field
  await page.getByLabel('Current project').selectOption({ label: 'Session Sample' });
  const dialog = await ledger(page);
  await expect(dialog.locator('li', { hasText: 'populated from recorded execution evidence' }).locator('.badge.ok')).toHaveCount(1);
  await dialog.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('link', { name: 'New handoff' }).click();
  const form = page.getByRole('form', { name: 'New handoff' });
  await form.getByLabel('Title', { exact: true }).fill('Session mission: final');
  await form.getByLabel('Template').selectOption('final');
  await form.getByLabel('Linked assignment').selectOption({ label: 'Session mission' });
  await form.getByRole('button', { name: 'Create handoff' }).click();
  await expect(page).toHaveURL(/#\/field\/memory\/handoff\/[0-9a-f-]+$/);
  await expect(page.getByLabel('Resource usage')).toHaveValue(/Completed, model claude-haiku-5-5 \(reported by the session\), \d+ s, 4 turns, \$0\.0123 reported by Claude Code against a limit of \$0\.50, 3330 input and 70 output tokens \(from a session record\)/);
  await expect(page.getByLabel('Changed files')).toHaveValue(/^- `src\/reports\.tsx` .*\(from a session record\)$/);
  await expect(page.getByLabel('Agent assignments')).toHaveValue(/`regression-controller` was started in the session/);
  await expect(page.getByLabel('Actual completed work')).toHaveValue('');
  await expect(page.getByLabel('Deviations from the original plan')).toHaveValue('');
});
