// M4 acceptance: the task manager inside the one workspace. These tests drive the real UI on a throwaway
// database and a throwaway Git repository. Sessions are tests/fixtures/fake-claude.mjs and desktop
// notifications go to tests/fixtures/fake-notify.mjs (playwright.config.ts), so nothing real is launched,
// shown or spent. Screenshots of states the stand-in produced are named "fixture".
import { expect, test, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test.describe.configure({ mode: 'serial' });

const SHOTS = process.env.SHOT_DIR ?? 'evidence/screenshots/m4';
const PORT = Number(process.env.E2E_PORT ?? 4499);
const DATA = PORT === 4499 ? '.e2e-data' : `.e2e-data-${PORT}`;
const FIXTURES = 'tests/fixtures/united';
const repo = realpathSync(mkdtempSync(join(tmpdir(), 'mc-m4-')));
const git = (...args: string[]) => execFileSync('git', ['-C', repo, '-c', 'user.name=Sample Author', '-c', 'user.email=sample@example.invalid', ...args], { encoding: 'utf8' }).trim();
const mine = (text: string) => ({ text, source: 'user' });
const SIZES = [[1440, 900], [1280, 720], [1024, 768], [390, 844], [412, 915], [320, 568], [844, 390]] as const;
let projectId = '';
let missionId = '';
let workflowId = '';
const stageIds: Record<string, string> = {};

const json = async (page: Page, path: string) => (await page.request.get(`/api${path}`)).json();
const inspector = (page: Page) => page.locator('.inspector');
const open = async (page: Page, hash: string) => { await page.goto(`/${hash}`); await expect(inspector(page)).toHaveCount(1); };
const stageHash = (key: string, view = 'stage') => `#/workflow/${workflowId}/${view}/${stageIds[key]}`;
const stageOf = async (page: Page, key: string) => (await json(page, `/workflows/${workflowId}`)).stages.find((s: any) => s.key === key);
async function fits(page: Page, label: string) {
  const read = () => page.evaluate(() => Math.max(document.documentElement.scrollWidth - window.innerWidth, document.documentElement.scrollHeight - window.innerHeight));
  await expect.poll(read, { message: `${label}: document larger than the viewport by (CSS px)`, timeout: 3000 }).toBeLessThanOrEqual(1);
}
async function decideMenu(page: Page, key: string) {
  const menu = page.locator('details.menu', { has: page.locator('summary', { hasText: `Decide ${key}` }) });
  if (!(await menu.evaluate((d) => (d as HTMLDetailsElement).open))) await menu.locator('summary').click();
}
async function decide(page: Page, key: string, evidence: string, button: string) {
  await decideMenu(page, key);
  const form = page.getByRole('form', { name: `Your decision on ${key}` });
  await form.getByLabel('Evidence').fill(evidence);
  await form.getByRole('button', { name: button }).click();
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(([p, m]) => { localStorage.setItem('mc.project', p); localStorage.setItem('mc.assignment', m); localStorage.setItem('mc.motion', 'off'); }, [projectId, missionId]);
});

test('set up a repository, a project and a Thorough mission', async ({ page }) => {
  mkdirSync(join(repo, 'src'));
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  writeFileSync(join(repo, 'package.json'), JSON.stringify({ name: 'united-sample' }));
  writeFileSync(join(repo, 'src/app.ts'), 'export const app = 1;\n');
  writeFileSync(join(repo, 'src/theme.ts'), 'export const theme = 1;\n');
  git('add', '-A'); git('commit', '-q', '-m', 'Initial');
  projectId = (await (await page.request.post('/api/projects', { data: { name: 'United Sample', path: repo } })).json()).id;
  const m = await (await page.request.post('/api/assignments', { data: { projectId, title: 'United Stage 1', originalPrompt: 'United website rebrand, stage 1' } })).json();
  await page.request.patch(`/api/assignments/${m.id}`, { data: { structure: { resourceProfile: 'thorough', sections: { tasks: [mine('Add the theme tokens to the app')], relevantFiles: [mine('src/app.ts'), mine('src/theme.ts')] } } } });
  missionId = m.id;
});

test('a project without a workflow says so, and checklists are imported only after a preview is confirmed', async ({ page }) => {
  await open(page, '#/workflow');
  await expect(inspector(page)).toHaveAttribute('aria-label', 'Task manager inspector');
  await expect(inspector(page)).toContainText('No workflow in this project');
  await page.getByRole('link', { name: 'Import checklists' }).click();
  await expect(inspector(page)).toHaveAttribute('aria-label', 'Import inspector');
  await page.getByLabel('Checklist files').setInputFiles(readdirSync(FIXTURES).map((f) => join(FIXTURES, f)));
  await page.getByRole('button', { name: 'Preview the import' }).click();
  const preview = page.getByRole('region', { name: 'Import preview' });
  await expect(preview).toContainText('creates a workflow');
  await expect(preview.getByRole('definition').first()).toContainText(/^111 \(/);
  expect(await json(page, `/projects/${projectId}/workflows`)).toEqual([]); // nothing stored by a preview
  await page.screenshot({ path: `${SHOTS}/desktop-import-preview.png` });
  await page.getByRole('button', { name: 'Confirm import' }).click(); // the confirmation box is required
  expect(await json(page, `/projects/${projectId}/workflows`)).toEqual([]);
  await preview.getByLabel(/Import exactly this preview/).check();
  await page.getByRole('button', { name: 'Confirm import' }).click();
  await expect(inspector(page)).toHaveAttribute('aria-label', 'Task manager inspector');
  workflowId = (await json(page, `/projects/${projectId}/workflows`))[0].id;
  for (const s of (await json(page, `/workflows/${workflowId}`)).stages) stageIds[s.key] = s.id;
  expect(Object.keys(stageIds)).toHaveLength(12);
});

test('the board shows every stage from its record, counts only verified tasks as done, and opens a stage from the keyboard', async ({ page }) => {
  const wf = await json(page, `/workflows/${workflowId}`);
  await open(page, `#/workflow/${workflowId}`);
  const facts = page.getByRole('definition');
  await expect(page.getByLabel('Workflow progress')).toContainText(`${wf.counts.verified} of 111 tasks`);
  await expect(page.getByLabel('Workflow progress')).toContainText('no stage unit is running');
  await expect(facts.first()).toBeVisible();
  const rows = page.getByRole('list', { name: 'Stages' }).getByRole('link');
  await expect(rows).toHaveCount(6);
  for (const s of wf.stages.slice(0, 6)) await expect(page.getByRole('link', { name: new RegExp(`^${s.key} .*${s.counts.verified} of ${s.counts.total} verified`) })).toBeVisible();
  await expect(rows.first()).toContainText('not assigned');
  await page.getByRole('button', { name: 'Next stage page' }).click();
  await expect(rows).toHaveCount(6);
  await expect(page.getByRole('list', { name: 'Owners' }).getByRole('link')).toHaveCount(wf.owners.length);
  await page.getByRole('button', { name: 'Previous stage page' }).click();
  await page.screenshot({ path: `${SHOTS}/desktop-board.png` });
  // Keyboard: focus the first stage and press Enter.
  await rows.first().focus();
  await page.keyboard.press('Enter');
  await expect(inspector(page)).toHaveAttribute('aria-label', 'Stage inspector');
  await page.keyboard.press('Escape'); // Escape closes the inspector, as everywhere in the workspace
  await expect(inspector(page)).toHaveAttribute('aria-label', 'Core');
});

test('the Director approves a start, marks a task ready and verifies it; a claim never counts as done', async ({ page }) => {
  await open(page, stageHash('B1'));
  await expect(inspector(page)).toContainText('start not approved');
  await page.locator('summary', { hasText: 'Approve start' }).click();
  const gate = page.getByRole('form', { name: 'Approve the start of B1' });
  await gate.getByLabel('Reason').fill('B confirms the snapshot first.');
  await gate.getByRole('button', { name: 'Record start approval' }).click();
  expect((await stageOf(page, 'B1')).status).toBe('pending'); // the approval box is required
  await gate.getByLabel(/I approve the start of B1/).check();
  await gate.getByRole('button', { name: 'Record start approval' }).click();
  await expect(page.locator('.inspector .eyebrow .badge')).toHaveText('Ready');
  await expect(inspector(page)).toContainText(/start approved/);

  const checklist = page.getByRole('list', { name: 'B1 checklist' });
  const row = checklist.locator('li.task').filter({ has: page.locator('.task-head strong', { hasText: /^B1\.02$/ }) });
  await decide(page, 'B1.02', 'B1-INFRASTRUCTURE.md#snapshot', 'Mark ready for verification');
  await expect(row.locator('.badge').first()).toHaveText('Claimed · awaiting verification');
  expect((await stageOf(page, 'B1')).counts.verified).toBe(0);
  // The core lists the claim as waiting on the Director; it is not counted as done anywhere.
  await open(page, '#/');
  await expect(page.getByRole('list', { name: 'Outstanding decisions' })).toContainText('1 claimed task to verify in “United”');
  await open(page, stageHash('B1'));
  await decide(page, 'B1.02', 'B1-INFRASTRUCTURE.md#snapshot', 'Verify');
  await expect(row.locator('.badge').first()).toHaveText('Verified complete');
  await expect(row).toContainText('B1-INFRASTRUCTURE.md#snapshot');
  // The Director reassigns a task; F's tasks stay with F, and the refusal is shown.
  await decideMenu(page, 'B1.03');
  const move = page.getByRole('form', { name: 'Reassign B1.03' });
  await move.getByLabel('Reassign to').selectOption('F');
  await move.getByLabel('Why').fill('Integration takes it.');
  await move.getByRole('button', { name: 'Reassign' }).click();
  await expect(page.getByRole('alert')).toContainText('Final integration tasks stay with F');
  await move.getByLabel('Reassign to').selectOption('C');
  await move.getByRole('button', { name: 'Reassign' }).click();
  const b103 = checklist.locator('li.task').filter({ has: page.locator('.task-head strong', { hasText: /^B1\.03$/ }) });
  await expect(b103).toContainText('reassigned to C');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.locator('summary', { hasText: 'Stage history' }).click();
  await expect(page.getByRole('list', { name: 'Stage history' })).toContainText('director · pending → ready');
  await page.screenshot({ path: `${SHOTS}/desktop-stage-checklist.png` });
});

test('a stage is assigned and launched only with the Director\'s confirmation; the header\'s Stop ends it and the stage is not moved', async ({ page }) => {
  await open(page, stageHash('B1'));
  await page.getByRole('link', { name: 'Assign' }).click();
  await expect(inspector(page)).toHaveAttribute('aria-label', 'Stage assignment inspector');
  const form = page.getByRole('form', { name: 'Stage assignment for B1' });
  await expect(form.getByLabel('Model')).toContainText('Opus 5.5 · configured, unverified');
  await form.getByLabel('Model').selectOption('claude-haiku-5-5');
  await form.getByLabel('Reason').fill('FAKE:slow B reads the repository');
  await form.getByLabel(/I approve this assignment/).check();
  await form.getByRole('button', { name: 'Approve assignment' }).click();
  await expect(inspector(page)).toHaveAttribute('aria-label', 'Stage inspector');
  await expect(page.getByLabel('Stage record')).toContainText('managed · read-only');
  await expect(page.getByLabel('Stage record')).toContainText('Haiku 5.5 · configured, unverified');
  const before = (await json(page, '/sessions')).length;

  await page.getByRole('link', { name: 'Launch plan' }).click();
  await expect(inspector(page)).toHaveAttribute('aria-label', 'Launch plan inspector');
  await expect(page.getByRole('group', { name: 'Before you can launch' })).toHaveCount(0);
  await expect(page.getByLabel('What would run')).toContainText('read-only: only LOCAL-USAGE.md, B1-INFRASTRUCTURE.md, FILE-OWNERSHIP.md');
  await expect(page.getByLabel('What would run')).toContainText('Nothing is queued.');
  await page.screenshot({ path: `${SHOTS}/desktop-launch-plan.png` });
  const launch = page.getByRole('form', { name: 'Launch B1' });
  await launch.getByRole('button', { name: 'Launch B1' }).click();
  expect((await json(page, '/sessions')).length).toBe(before); // not without the confirmation
  await launch.getByLabel(/I have read the plan/).check();
  await launch.getByRole('button', { name: 'Launch B1' }).click();
  await expect(inspector(page)).toHaveAttribute('aria-label', 'Stage inspector');
  const stop = page.getByRole('button', { name: 'Stop run' });
  await expect(stop).toBeVisible();
  await expect(page.getByLabel('Stage record')).toContainText('session running');
  await page.screenshot({ path: `${SHOTS}/desktop-stage-running-fixture.png` });
  // The one Stop stays in the header from every task-manager view.
  for (const view of ['', 'log', 'decisions', 'handoff']) { await open(page, `#/workflow/${workflowId}/${view}`); await expect(stop).toBeVisible(); }
  await stop.click();
  await expect(stop).toHaveCount(0);
  await open(page, stageHash('B1'));
  await expect(page.getByLabel('Stage record')).toContainText('Cancelled');
  expect((await stageOf(page, 'B1')).status).toBe('running'); // a Stop moves no stage
});

test('a finished read-only unit shows the model its session reported, and a session ending is not a stage result', async ({ page }) => {
  for (const k of ['A1']) await page.request.post(`/api/stages/${stageIds[k]}/gates`, { data: { kind: 'start', approved: true, reason: 'go' } });
  await page.request.post(`/api/stages/${stageIds.A1}/assignments`, { data: { execution: 'managed', access: 'read-only', assignmentId: missionId, model: 'claude-opus-5-5', effort: 'high', reason: 'FAKE:echomodel FAKE:commit', approved: true } });
  await open(page, stageHash('A1', 'launch'));
  await expect(page.getByLabel('What would run')).toContainText('Opus 5.5 · configured, unverified until a session reports it');
  await page.getByLabel(/I have read the plan/).check();
  await page.getByRole('button', { name: 'Launch A1' }).click();
  await expect(page.getByLabel('Stage record')).toContainText('Opus 5.5 · reported by the session', { timeout: 20000 });
  await expect(page.getByLabel('Stage record')).toContainText('Completed');
  expect((await stageOf(page, 'A1')).status).toBe('running');
  await page.screenshot({ path: `${SHOTS}/desktop-stage-reported-model-fixture.png` });
});

test('the shared log filters by stage, author and recipient, and the Director posts and resolves', async ({ page }) => {
  await open(page, `#/workflow/${workflowId}/log`);
  await expect(inspector(page)).toHaveAttribute('aria-label', 'Shared log inspector');
  await page.locator('summary', { hasText: 'Post as the Director' }).click();
  const post = page.getByRole('form', { name: 'Post to the shared log' });
  await post.getByLabel('Kind').selectOption('blocker');
  await post.getByLabel('To').selectOption('C');
  await post.getByLabel('Message').fill('C waits for the token contract.');
  await post.getByRole('button', { name: 'Post' }).click();
  const entries = page.getByRole('list', { name: 'Entries' });
  await expect(entries.getByRole('article').first()).toContainText('C waits for the token contract.');
  await expect(entries.getByRole('article').first()).toContainText('posted by the Director');
  await expect(entries.getByRole('article')).toHaveCount(2); // one imported entry and the Director's
  await page.getByLabel('Recipient').selectOption('C');
  await expect(entries.getByRole('article')).toHaveCount(1);
  for (const a of await entries.getByRole('article').all()) await expect(a.locator('.eyebrow')).toContainText('→ C');
  await page.getByLabel('Recipient').selectOption('');
  await page.getByRole('button', { name: 'Open items' }).click();
  await expect(page.getByRole('button', { name: 'Open items' })).toHaveAttribute('aria-pressed', 'true');
  await expect(entries.getByRole('article')).toHaveCount(1); // the imported update is not an open item
  for (const a of await entries.getByRole('article').all()) await expect(a.locator('.badge', { hasText: 'open' })).toBeVisible();
  const first = entries.getByRole('article').filter({ hasText: 'C waits for the token contract.' });
  const seq = (await first.getAttribute('aria-label'))!.match(/Entry (\d+)/)![1];
  await page.locator('summary', { hasText: `Resolve #${seq}` }).click();
  const resolve = page.getByRole('form', { name: `Resolve entry ${seq}` });
  await resolve.getByLabel('Reason').fill('Contract agreed.');
  await resolve.getByRole('button', { name: 'Resolve' }).click();
  await expect(first).toHaveCount(0); // resolved, so no longer an open item
  await page.getByRole('button', { name: 'Open items' }).click();
  await expect(entries.getByRole('article').filter({ hasText: 'C waits for the token contract.' }).locator('.badge', { hasText: 'resolved' })).toBeVisible();
  await page.getByLabel('Stage', { exact: true }).selectOption('B1');
  await expect(page.getByText('0 entries, newest first')).toBeVisible();
  await page.getByLabel('Stage', { exact: true }).selectOption('PROJECT');
  await expect(entries.getByRole('article')).toHaveCount(2);
  await page.getByLabel('Author').selectOption('B');
  await expect(entries.getByRole('article')).toHaveCount(0);
  await page.getByLabel('Author').selectOption('');
  await page.getByLabel('Stage', { exact: true }).selectOption('');
  await page.screenshot({ path: `${SHOTS}/desktop-shared-log.png` });
});

test('notifications keep a session ending apart from a stage result; read and acknowledged are recorded; desktop delivery is reported, never as seen', async ({ page }) => {
  await open(page, `#/workflow/${workflowId}/decisions`);
  await expect(inspector(page)).toHaveAttribute('aria-label', 'Decisions inspector');
  const list = page.getByRole('list', { name: 'Notifications' });
  await page.getByLabel('Show acknowledged notifications').check();
  await expect(list.getByRole('article', { name: /^Session finished/ }).first()).toContainText('not the stage\'s result');
  await expect(list.getByRole('article', { name: /^Session stopped/ }).first()).toContainText('nothing was started in its place');
  await page.getByLabel('Show acknowledged notifications').uncheck();
  const firstNote = list.getByRole('article').first();
  const name = await firstNote.getAttribute('aria-label');
  await firstNote.getByRole('button', { name: 'Mark read' }).click();
  await expect(list.getByRole('article', { name: name! }).getByRole('button', { name: 'Mark read' })).toHaveCount(0);
  await list.getByRole('article', { name: name! }).getByRole('button', { name: 'Acknowledge' }).click();
  await expect(list.getByRole('article', { name: name! })).toHaveCount(0);

  // Desktop delivery on, then a stage report from an agent with a credential: a partial stage is announced.
  await page.getByLabel(/Also hand notifications to macOS/).check();
  await expect.poll(async () => (await json(page, '/notification-settings')).desktop).toBe(true);
  await page.request.post(`/api/stages/${stageIds.C1}/gates`, { data: { kind: 'start', approved: true, reason: 'go' } });
  await page.request.post(`/api/stages/${stageIds.C1}/status`, { data: { status: 'running', reason: 'C works by hand.' } }); // a report is made while a stage is under way
  const cred = await (await page.request.post(`/api/workflows/${workflowId}/credentials`, { data: { owner: 'C', label: 'C by hand', mode: 'manual' } })).json();
  const r = await page.request.post('/api/agent/stages/C1/report', { headers: { Authorization: `Bearer ${cred.token}` }, data: { status: 'partial', reportPath: 'C1-FRONTEND.md', summary: 'Inventory half done.', resetSafe: false, reason: 'Waiting on B.', idempotencyKey: 'c1-partial-0001' } });
  expect(r.ok(), await r.text()).toBe(true);
  await open(page, `#/workflow/${workflowId}/decisions`);
  const partial = list.getByRole('article', { name: /^Stage partial/ });
  // Delivery is attempted after the record is made; the record shows its outcome once it is known.
  await expect.poll(async () => { await page.reload(); return partial.textContent(); }, { timeout: 10000 }).toContain('handed to macOS (not proof anyone saw it)');
  await expect(partial).toContainText('C1 (C)');
  await expect.poll(() => existsSync(join(DATA, 'notify-stand-in.log')) && readFileSync(join(DATA, 'notify-stand-in.log'), 'utf8')).toContain('display notification (item 2 of argv)');
  await expect(page.getByRole('link', { name: /Task manager decisions, [1-9]\d* unread notifications/ })).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/desktop-decisions-fixture.png` });
  await page.getByLabel(/Also hand notifications to macOS/).uncheck();
  await expect.poll(async () => (await json(page, '/notification-settings')).desktop).toBe(false);
  // The claim waiting on the Director is listed with the gates.
  await expect(page.getByRole('list', { name: 'Waiting on you' })).toBeVisible();
});

test('an owner\'s view shows their stages and credentials; a manual token is shown once and can be revoked', async ({ page }) => {
  await open(page, `#/workflow/${workflowId}/owner/C`);
  await expect(inspector(page)).toHaveAttribute('aria-label', 'Owner inspector');
  await expect(page.getByRole('list', { name: 'C\'s stages' }).getByRole('link')).toHaveCount((await json(page, `/workflows/${workflowId}`)).stages.filter((s: any) => s.ownerKey === 'C').length);
  await expect(page.getByLabel('Owner', { exact: true })).toContainText('a preference, applied only when you assign it');
  await page.screenshot({ path: `${SHOTS}/desktop-owner.png` });
  await page.locator('summary', { hasText: 'Issue a manual credential' }).click();
  const form = page.getByRole('form', { name: 'Issue a manual credential for C' });
  await form.getByLabel('Who holds it').fill('Agent C, Claude Desktop');
  await form.getByRole('button', { name: 'Issue credential' }).click();
  const token = page.getByLabel('Token for the session\'s environment, as MC_AGENT_TOKEN');
  await expect(token).toHaveValue(/^mct_[A-Za-z0-9_-]{43}$/);
  await page.getByRole('button', { name: 'Done, hide it' }).click();
  await expect(token).toHaveCount(0);
  await page.reload();
  await expect(page.locator('input[readonly]')).toHaveCount(0); // never shown again
  await page.getByRole('button', { name: 'Revoke Agent C, Claude Desktop' }).click();
  await expect(page.getByRole('list', { name: 'C\'s credentials' })).toContainText(/Agent C, Claude Desktop · manual · issued .* · revoked/);
});

test('the stage and final handoffs are read from records and start nothing', async ({ page }) => {
  const before = (await json(page, '/sessions')).length;
  await open(page, `#/workflow/${workflowId}/handoff/${stageIds.C1}`);
  await expect(page.getByLabel('Handoff text')).toContainText('## Open tasks');
  await expect(page.getByLabel('Handoff text')).not.toContainText('mct_');
  await open(page, `#/workflow/${workflowId}/handoff`);
  await expect(page.getByLabel('Handoff text')).toContainText('Mission Control does not merge, push or deploy.');
  await expect(page.getByRole('link', { name: 'Download Markdown' })).toHaveAttribute('href', `/api/workflows/${workflowId}/final-handoff.md`);
  await page.screenshot({ path: `${SHOTS}/desktop-final-handoff.png` });
  expect((await json(page, '/sessions')).length).toBe(before);
});

test('the Director approves a completion only once the stage awaits it; the stage then reads Complete', async ({ page }) => {
  // Set up through the API: the Director verifies C1's tasks (the task controls are tested above), and C reports.
  for (const t of (await stageOf(page, 'C1')).tasks) {
    if (t.status !== 'ready_for_verification' && t.status !== 'verified') expect((await page.request.post(`/api/tasks/${t.id}/status`, { data: { status: 'ready_for_verification', evidence: `C1-FRONTEND.md#${t.key}` } })).status()).toBe(200);
    if (t.status !== 'verified') expect((await page.request.post(`/api/tasks/${t.id}/status`, { data: { status: 'verified' } })).status()).toBe(200);
  }
  await open(page, stageHash('C1'));
  await expect(page.locator('summary', { hasText: 'Approve completion' })).toHaveCount(0); // not until the owner reports
  const cred = await (await page.request.post(`/api/workflows/${workflowId}/credentials`, { data: { owner: 'C', label: 'C completes C1', mode: 'manual' } })).json();
  const r = await page.request.post('/api/agent/stages/C1/report', { headers: { Authorization: `Bearer ${cred.token}` }, data: { status: 'complete', reportPath: 'C1-FRONTEND.md', summary: 'Inventory and plan saved.', resetSafe: true, idempotencyKey: 'c1-complete-0001' } });
  expect(r.status(), await r.text()).toBe(200);
  await open(page, stageHash('C1'));
  await expect(page.getByRole('heading', { level: 1 })).toContainText('C1');
  await page.locator('summary', { hasText: 'Approve completion' }).click();
  const form = page.getByRole('form', { name: 'Approve the completion of C1' });
  await expect(form.getByLabel('What you approve')).toHaveValue('C1-FRONTEND.md');
  await form.getByLabel('Reason').fill('Checked the inventory and plan.');
  await form.getByRole('button', { name: 'Record completion approval' }).click();
  expect((await stageOf(page, 'C1')).status).toBe('awaiting_approval'); // the box is required
  await form.getByLabel('I checked the evidence and approve C1 as complete.').check();
  await form.getByRole('button', { name: 'Record completion approval' }).click();
  await expect.poll(async () => (await stageOf(page, 'C1')).status).toBe('complete');
  await expect(page.locator('.inspector header')).toContainText('Complete');
  await expect(page.locator('summary', { hasText: 'Approve completion' })).toHaveCount(0);
  await page.request.post(`/api/credentials/${cred.credential.id}/revoke`, { data: { reason: 'test done' } });
});

test('every task-manager view fits without the document scrolling, at every tested size, and the old addresses still resolve', async ({ page }) => {
  const views: [string, string][] = [
    [`#/workflow/${workflowId}`, 'board'], [stageHash('B1'), 'stage'], [stageHash('B1', 'assign'), 'assign'], [stageHash('C1', 'launch'), 'launch'],
    [`#/workflow/${workflowId}/log`, 'log'], [`#/workflow/${workflowId}/decisions`, 'decisions'], [`#/workflow/${workflowId}/owner/A`, 'owner'], [`#/workflow/${workflowId}/handoff`, 'handoff'],
  ];
  for (const [w, h] of SIZES) {
    await page.setViewportSize({ width: w, height: h });
    for (const [hash, label] of views) {
      await open(page, hash);
      await expect(page.locator('.orb-canvas')).toHaveCount(1);
      await fits(page, `${label} at ${w}x${h}`);
      if (w === 390 && h === 844) await page.screenshot({ path: `${SHOTS}/mobile-${label}.png` });
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  // With no mission selected, as in the acceptance flow: Plan then shows its field rather than the selected mission.
  await page.evaluate(() => { localStorage.removeItem('mc.assignment'); window.dispatchEvent(new Event('mc:mc.assignment')); });
  for (const [path, label] of [['projects', 'Project inspector'], ['prompt-lab', 'Plan field'], ['agent-hq', 'Design & Build field'], ['mission-monitor', 'Verify field'], ['history', 'Memory field'], ['policies', 'Govern field']]) {
    await open(page, `#/${path}`);
    await expect(inspector(page)).toHaveAttribute('aria-label', label);
  }
  // The capability ledger lists the task manager, every entry implemented and tested.
  await page.getByRole('button', { name: 'Settings' }).click();
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  await dialog.locator('summary', { hasText: 'What is implemented' }).click();
  const tasks = dialog.getByRole('group', { name: 'Task manager', exact: true }).locator('li');
  await expect(tasks).toHaveCount(10);
  await expect(tasks.filter({ hasText: 'Planned' })).toHaveCount(0);
  await expect(tasks.filter({ hasText: 'Manual stages' })).toContainText('does not watch, limit or stop it');
  await dialog.getByRole('button', { name: 'Done' }).click();
  // Reachable from the labelled "Go to" control and from search, not only from the header.
  await open(page, '#/');
  await page.getByLabel('Go to').selectOption('workflow');
  await expect(inspector(page)).toHaveAttribute('aria-label', 'Task manager inspector');
});
