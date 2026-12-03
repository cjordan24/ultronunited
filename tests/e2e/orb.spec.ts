// Phase 2.1: the orb as the way in. Runs after flow.spec.ts against the same server and data
// (project "Mission Control", missions "CSV export" and "Release export", an edited Scope Controller).
// The server has no API key, so nothing here can reach a model.
import { expect, test, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PROMPT = 'Add a dark mode toggle to the settings page in src/App.tsx.\n\nCapture screenshots of it.  Then deploy.  ';
const TITLE = 'Add a dark mode toggle to the settings page in src/App.tsx.';
test.describe.configure({ mode: 'serial' });

const noOverflow = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
const main = (page: Page) => page.getByRole('main');
const fields = (page: Page) => page.getByRole('list', { name: 'Functional fields' });
const agents = (page: Page) => page.getByRole('list', { name: 'Agents', exact: true });
const missionId = async (page: Page, title: string) => (await (await page.request.get('/api/assignments')).json()).find((a: any) => a.title === title).id as string;

test('the orb is the landing view: six fields, nine agents, a core, and one click to each destination', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'Mission Control' })).toBeVisible();
  await expect(fields(page).getByRole('button')).toHaveText([/Plan/, /Design & Build/, /Verify/, /Release/, /Memory/, /Govern/]);
  await expect(agents(page).getByRole('button')).toHaveCount(9);
  await expect(agents(page).getByRole('button', { name: /^Project Manager, coordinating core/ })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Temporary specialists on this mission' })).toHaveCount(0); // none without a selected mission
  await noOverflow(page);

  // Every node is a comfortable target and none sits on top of another.
  const boxes = await agents(page).getByRole('button').evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width, h: r.height }; }));
  for (const b of boxes) { expect(b.w).toBeGreaterThanOrEqual(44); expect(b.h).toBeGreaterThanOrEqual(44); }
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) expect(Math.hypot(boxes[i].x - boxes[j].x, boxes[i].y - boxes[j].y)).toBeGreaterThan(40);

  // One interaction from landing to each: a new mission, a field, an agent inspector.
  await main(page).getByRole('link', { name: '+ New mission' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'What should be done?' })).toBeVisible();
  await page.goto('/');
  await fields(page).getByRole('button', { name: 'Verify' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Verify' })).toBeVisible();
  await page.goto('/');
  await agents(page).getByRole('button', { name: /^Regression Controller/ }).click();
  await expect(page.getByRole('region', { name: 'Regression Controller inspector' })).toBeVisible();
});

test('a field opens into its agents; a shared agent is one definition in every field; back and home work', async ({ page }) => {
  await page.goto('/');
  await fields(page).getByRole('button', { name: 'Design & Build' }).click();
  await expect(page).toHaveURL(/#\/field\/build$/);
  const build = page.getByRole('list', { name: 'Agents in Design & Build' });
  await expect(build.getByRole('button')).toHaveText([/UI\/UX Director/, /Software Architect/, /Visual Documentation Agent/]);
  await expect(build).toContainText('Permanent definition · also in Verify');
  await expect(agents(page)).toHaveCount(0); // the orb is a backdrop here, not a second set of controls

  await build.getByRole('button', { name: /Visual Documentation Agent/ }).click();
  await expect(page).toHaveURL(/#\/agent\/visual-documentation$/);
  const inspector = page.getByRole('region', { name: 'Visual Documentation Agent inspector' });
  await expect(inspector).toContainText('no live execution connected');
  await expect(inspector.getByRole('list', { name: 'Related agents' })).toContainText('UI/UX Director · named in a definition');
  await expect(inspector.getByRole('list', { name: 'Related agents' })).toContainText('inferred from shared roles');

  // Reached through the other field, it is the same agent at the same address.
  await page.goto('/#/field/verify');
  await page.getByRole('list', { name: 'Agents in Verify' }).getByRole('button', { name: /Visual Documentation Agent/ }).click();
  await expect(page).toHaveURL(/#\/agent\/visual-documentation$/);
  await expect(inspector).toContainText('visual-documentation'); // its single identifier

  await page.goBack();
  await expect(page.getByRole('heading', { level: 1, name: 'Verify' })).toBeVisible();
  await page.goForward();
  await page.getByRole('button', { name: /Return to Verify$/ }).click(); // the hub steps back up one level
  await expect(page).toHaveURL(/#\/field\/verify$/);
  await page.getByRole('link', { name: '← Overview' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Mission Control' })).toBeVisible();
  await page.reload(); // a direct address restores the view
  await page.goto('/#/field/govern');
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'Govern' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Govern field' })).toContainText('By hooks, where a mission is installed');
});

test('keyboard and search reach everything; dialogs close with Escape', async ({ page }) => {
  await page.goto('/');
  await agents(page).getByRole('button', { name: /^Scope Controller/ }).focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#\/agent\/scope-controller$/);

  await page.keyboard.press('Control+k');
  const search = page.getByRole('dialog', { name: 'Search' });
  await expect(search).toBeVisible();
  await page.keyboard.type('regression');
  await expect(search.getByRole('list', { name: 'Results' }).getByRole('button')).toHaveText([/Agent\s+Regression Controller/]);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#\/agent\/regression-controller$/);
  await expect(search).toHaveCount(0);

  await page.getByRole('button', { name: 'Search' }).click();
  await page.keyboard.type('history');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 1, name: 'History' })).toBeVisible();

  await page.getByRole('button', { name: 'Settings' }).click();
  const settings = page.getByRole('dialog', { name: 'Settings' });
  await expect(settings).toContainText('not configured. Only the pre-pass is available');
  await expect(settings.getByLabel('Default analysis model')).toHaveValue('claude-sonnet-5-5');
  await expect(settings.getByLabel('Spending cap per model call (USD)')).toHaveValue('1.00');
  await page.keyboard.press('Escape');
  await expect(settings).toHaveCount(0);
});

test('an agent is canonical across views: the edit made in Agent HQ shows on the orb, and supervisors still cannot get Edit or Write', async ({ page }) => {
  await page.goto('/#/agent/scope-controller');
  const inspector = page.getByRole('region', { name: 'Scope Controller inspector' });
  await expect(inspector.locator('.badge.user', { hasText: 'Edited' })).toBeVisible();
  await expect(inspector.getByLabel('Agent Markdown export')).toContainText('description: "Rules on whether a change is inside the approved assignment."');
  await inspector.getByRole('button', { name: 'Edit agent' }).click();
  await expect(inspector.getByRole('checkbox', { name: 'Edit', exact: true })).toBeDisabled();
  await expect(inspector.getByRole('checkbox', { name: 'Write', exact: true })).toBeDisabled();
  await inspector.getByRole('button', { name: 'Cancel' }).click();
  const direct = await page.request.patch('/api/agents/scope-controller', { data: { tools: ['Read', 'Write'] } });
  expect(direct.status()).toBe(400);
});

test('mission flow from the orb: prompt, pre-pass, review by explicit accept or decline, team, export', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Current project').selectOption({ label: 'Mission Control' });
  await main(page).getByRole('link', { name: '+ New mission' }).click();
  await expect(page.getByLabel('Project', { exact: true })).toHaveValue(/.+/); // the selected project carries over
  await page.getByLabel('Original prompt').fill(PROMPT);
  await page.getByRole('button', { name: 'Save and run pre-pass' }).click();

  await expect(page.getByRole('heading', { level: 1, name: TITLE })).toBeVisible();
  expect(await page.locator('pre[aria-label="Original prompt"]').textContent()).toBe(PROMPT); // byte for byte, whitespace included
  await expect(page.getByRole('button', { name: 'Analyse with model' })).toBeDisabled(); // no key: no paid call is possible
  await expect(page.getByLabel('Model for analysis').locator('option')).toHaveText([/^Sonnet 5\.5 · est\. \$/, /^Haiku 5\.5 · est\. \$/]);
  await expect(page.getByRole('region', { name: 'Analysis' })).toContainText('No API key is configured');
  await expect(page.getByTestId('last-analysis')).toHaveText('Last run: pre-pass, 2 recommendations added.');

  // Looking at a recommendation is not accepting it: nothing is in the mission and there is no team.
  const tasks = page.getByRole('region', { name: 'Tasks', exact: true });
  const approvals = page.getByRole('region', { name: 'Approvals' });
  await expect(tasks.locator('li.pending')).toContainText('src/App.tsx');
  await expect(tasks.locator('li.in')).toHaveCount(0);
  await expect(approvals.locator('li.pending')).toHaveCount(4); // two constitution rules, the project rule, the "deploy" flag
  await expect(page.getByRole('region', { name: 'Team' })).toContainText('No team yet');
  const id = await missionId(page, TITLE);
  expect((await (await page.request.get(`/api/assignments/${id}/team`)).json()).specialists).toEqual([]);

  await tasks.getByRole('button', { name: 'Accept: src/App.tsx' }).click();
  await expect(tasks.locator('li.in')).toContainText('found in repository');
  await approvals.getByRole('button', { name: /^Decline: Ask before deploying/ }).click();
  await expect(approvals.locator('li.pending')).toHaveCount(3);
  await approvals.getByRole('button', { name: /^Accept: Do not add an npm dependency/ }).click();
  await expect(approvals.locator('li.in')).toHaveCount(1);

  for (const task of ['Add a dark mode toggle to the settings page', 'Capture screenshots of the settings page']) {
    await tasks.getByLabel('Add to Tasks').fill(task);
    await tasks.getByLabel('Add to Tasks').press('Enter');
    await expect(tasks.locator('li.in', { hasText: task })).toBeVisible();
  }

  // The team is the factory's: one specialist for the UI task, and none for screenshot work,
  // which the permanent Visual Documentation Agent already covers.
  const team = page.getByTestId('mission-team');
  await expect(team.getByRole('list', { name: 'Specialists on this mission' }).getByRole('listitem')).toHaveText([/^Frontend Implementer: 1 task matches/]);
  await expect(team.getByRole('list', { name: 'Specialists not created for this mission' })).toContainText('Screenshot Capturer: "Capture screenshots of the settings page" is already a responsibility of the Visual Documentation Agent');
  await expect(team.getByRole('list', { name: 'Standing agents on this mission' })).toContainText('Visual Documentation Agent');
  expect(await (await page.request.get(`/api/assignments/${id}/team`)).json()).toMatchObject({ maxAgents: 3, uncovered: [] });

  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'Deployment instructions' }).click()]);
  const text = readFileSync(await download.path(), 'utf8');
  expect(text).toContain('nothing has been launched');
  expect(text).toContain('frontend-implementer-');

  // The specialist is on the orb because the factory produced it, and it is marked temporary.
  const specialists = page.getByRole('list', { name: 'Temporary specialists on this mission' });
  await expect(specialists.getByRole('button')).toHaveCount(1);
  await specialists.getByRole('button', { name: /^Frontend Implementer, temporary specialist/ }).click();
  await expect(page).toHaveURL(/#\/agent\/frontend-implementer-[0-9a-f]{8}$/);
  await expect(page.getByRole('region', { name: 'Frontend Implementer inspector' })).toContainText('not launched');
  await expect(page.getByRole('list', { name: 'What Frontend Implementer does' })).toContainText('Add a dark mode toggle to the settings page');
  await page.goto('/');
  await expect(page.getByRole('list', { name: 'Temporary specialists on this mission' }).getByRole('button')).toHaveCount(1);

  // Nothing above called a model, and the stored prompt is unchanged.
  const runs = await (await page.request.get(`/api/assignments/${id}/analyses`)).json();
  expect(runs.map((r: any) => [r.kind, r.usage])).toEqual([['prepass', null]]);
  expect((await (await page.request.get(`/api/assignments/${id}`)).json()).originalPrompt).toBe(PROMPT);
});

test('a pending scope decision surfaces at the core and is final once made', async ({ page }) => {
  const id = await missionId(page, TITLE);
  const raised = await (await page.request.post(`/api/assignments/${id}/scope-requests`, { data: { description: 'Also restyle the login page', reason: 'It should match dark mode' } })).json();
  await page.goto('/');
  await page.getByRole('link', { name: 'Project context and decisions →' }).click();
  await expect(page).toHaveURL(/#\/agent\/project-manager$/);
  const waiting = page.getByRole('list', { name: 'Outstanding decisions' });
  await expect(waiting).toContainText('Scope-change request: Also restyle the login page');
  await waiting.getByRole('link', { name: 'Scope-change request' }).click();

  const scope = page.getByRole('region', { name: 'Scope decisions' });
  await expect(scope).toContainText('Awaiting decision');
  await scope.getByRole('button', { name: 'Approve request: Also restyle the login page' }).click();
  await expect(scope).toContainText('Approved');
  await expect(scope.getByRole('button')).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Tasks', exact: true }).locator('li.in', { hasText: 'Also restyle the login page' })).toContainText('added by an approved scope request');
  expect((await page.request.post(`/api/scope-requests/${raised.id}/decide`, { data: { decision: 'declined' } })).status()).toBe(409);
  expect((await (await page.request.get(`/api/assignments/${id}`)).json()).originalPrompt).toBe(PROMPT);
});

test('switching project never mixes missions', async ({ page }) => {
  const other = realpathSync(mkdtempSync(join(tmpdir(), 'mc-orb-')));
  writeFileSync(join(other, 'README.md'), '# other\n');
  execFileSync('git', ['init', '-q', '-b', 'main', other]);
  const project = await (await page.request.post('/api/projects', { data: { name: 'Second Repo', path: other } })).json();
  await page.request.post('/api/assignments', { data: { projectId: project.id, title: 'Second repo mission', originalPrompt: 'Tidy the README.' } });

  await page.goto('/');
  const missions = page.getByRole('list', { name: 'Missions' });
  await page.getByLabel('Current project').selectOption({ label: 'Second Repo' });
  await expect(missions.getByRole('link')).toHaveText([/Second repo mission/]);
  await expect(page.getByRole('list', { name: 'Temporary specialists on this mission' })).toHaveCount(0); // the other project's team does not follow
  await page.getByLabel('Current project').selectOption({ label: 'Mission Control' });
  await expect(missions).toContainText(TITLE);
  await expect(missions).not.toContainText('Second repo mission');
  await page.goto('/#/mission-monitor');
  await expect(page.getByRole('region', { name: 'Planning status' })).not.toContainText('Second repo mission');
  await page.getByLabel('Current project').selectOption({ label: 'All projects' });
  await page.goto('/#/');
  await expect(missions).toContainText('Second repo mission');
  await page.getByLabel('Current project').selectOption({ label: 'Mission Control' });
});

test('Mission Monitor and History show stored records only, with nothing presented as execution', async ({ page }) => {
  await page.goto('/#/mission-monitor');
  await expect(page.getByText('No sessions to show')).toBeVisible();
  const planning = page.getByRole('region', { name: 'Planning status' });
  const milestones = planning.getByRole('list', { name: `Milestones for ${TITLE}` });
  await expect(milestones).toContainText('Analysed (1 run)');
  await expect(milestones).toContainText('Team defined');
  await expect(milestones).toContainText('recommendations to review');
  await expect(planning).not.toContainText(/running|passed|failed|deployed|exported/i);

  await page.goto('/#/history');
  const events = page.getByRole('region', { name: 'Timeline' }).getByRole('list', { name: `Events for ${TITLE}` });
  await expect(events.getByRole('listitem')).toHaveText([/Prompt saved$/, /Pre-pass: 2 recommendations added$/, /Scope change requested: Also restyle the login page$/, /Scope change approved: Also restyle the login page$/]);
  await expect(page.getByRole('table', { name: 'Audit log' })).not.toContainText('dark mode'); // still no prompt or request text in the log

  await page.goto('/#/policies');
  await expect(page.locator('.rule')).toHaveCount(17);
  await expect(page.getByRole('group', { name: 'approval rules' }).locator('.rule')).toHaveCount(2);
  await expect(page.getByText('Advisory · retry limit enforced where installed')).toBeVisible();
});

test('the orb stays usable with motion off and with no canvas at all', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await expect(page.locator('.orb-stage')).toHaveClass(/still/);
  await expect(agents(page).getByRole('button')).toHaveCount(9);
  await page.waitForLoadState('networkidle'); // the first paint and any layout settling are not motion
  const changes = await page.evaluate(() => new Promise<number>((resolve) => {
    const canvas = document.querySelector('canvas')!;
    const frames: string[] = [];
    const sample = () => { frames.push(canvas.toDataURL()); if (frames.length < 4) setTimeout(sample, 400); else resolve(frames.slice(1).filter((f, i) => f !== frames[i]).length); };
    setTimeout(sample, 400);
  }));
  expect(changes).toBe(0); // four samples over 1.2 seconds are identical: nothing moves while idle
  await agents(page).getByRole('button', { name: /^Project Historian/ }).click();
  await expect(page.getByRole('region', { name: 'Project Historian inspector' })).toBeVisible();

  await page.addInitScript(() => { HTMLCanvasElement.prototype.getContext = () => null; });
  await page.goto('/#/');
  await page.reload();
  await expect(agents(page).getByRole('button')).toHaveCount(9);
  await fields(page).getByRole('button', { name: 'Memory' }).click();
  await expect(page.getByRole('list', { name: 'Agents in Memory' })).toContainText('Project Historian');
});

test.describe('phone', () => {
  test.use({ viewport: { width: 412, height: 839 }, hasTouch: true });

  test('portrait: touch targets, a foldable inspector sheet, and the tab bar always reachable', async ({ page }) => {
    await page.goto('/');
    await noOverflow(page);
    await expect(agents(page).getByRole('button')).toHaveCount(9);
    await page.getByRole('list', { name: 'Fields' }).getByRole('link', { name: 'Verify' }).tap();
    await expect(page.getByRole('heading', { level: 1, name: 'Verify' })).toBeVisible();
    await noOverflow(page);
    const sheet = page.locator('.orbit-side.sheet');
    await expect(sheet.getByRole('region', { name: 'Verify field' })).toBeVisible();
    await sheet.getByRole('button', { name: 'Hide details' }).tap();
    await expect(sheet.getByRole('region', { name: 'Verify field' })).toBeHidden();
    await expect(sheet.getByRole('button', { name: 'Show details' })).toHaveAttribute('aria-expanded', 'false');
    await page.getByRole('list', { name: 'Agents in Verify' }).getByRole('button', { name: /Regression Controller/ }).tap();
    await expect(page).toHaveURL(/#\/agent\/regression-controller$/);
    await page.getByRole('navigation', { name: 'Modules' }).getByRole('link', { name: 'Rules' }).tap(); // not covered by the sheet
    await expect(page.getByRole('heading', { level: 1, name: 'Rules & Policies' })).toBeVisible();
    await noOverflow(page);
  });

  test('landscape: the orb and the mission review fit without sideways scrolling', async ({ page }) => {
    await page.setViewportSize({ width: 839, height: 412 });
    await page.goto('/');
    await noOverflow(page);
    await agents(page).getByRole('button', { name: /^UI\/UX Director/ }).tap();
    await expect(page.getByRole('region', { name: 'UI/UX Director inspector' })).toBeVisible();
    await page.goto(`/#/mission/${await missionId(page, TITLE)}`);
    await expect(page.getByRole('heading', { level: 1, name: TITLE })).toBeVisible();
    await noOverflow(page);
  });
});

// Phase 3. A throwaway repository is used: the "Mission Control" project is this repository itself,
// and enforcement must never be installed into it by a test.
test('enforcement: preview, install, a blocked edit becomes a scope decision, test runs are recorded, uninstall restores the repository', async ({ page }) => {
  const repo = realpathSync(mkdtempSync(join(tmpdir(), 'mc-enforce-')));
  mkdirSync(join(repo, 'src'));
  writeFileSync(join(repo, 'src', 'reports.tsx'), 'export {};\n');
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  execFileSync('git', ['-C', repo, 'add', '.']);
  execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '-m', 'init']);
  const project = await (await page.request.post('/api/projects', { data: { name: 'Enforced Repo', path: repo } })).json();
  const mission = await (await page.request.post('/api/assignments', { data: { projectId: project.id, title: 'Enforced mission', originalPrompt: 'Add a CSV export button.' } })).json();
  const mine = (text: string) => ({ text, source: 'user' });
  await page.request.patch(`/api/assignments/${mission.id}`, { data: { structure: { resourceProfile: 'economy', sections: { tasks: [mine('Add a CSV export button to the reports page')], relevantFiles: [mine('src/reports.tsx')] } } } });

  await page.goto(`/#/mission/${mission.id}`);
  const panel = page.getByRole('region', { name: 'Enforcement' });
  await expect(panel).toContainText('Not installed');
  await expect(panel.getByRole('list', { name: 'Files an install would write' }).getByRole('listitem')).toHaveText([/regression-controller\.md.*new file/, /ui-ux-director\.md.*new file/, /frontend-implementer-.*new file/, /mission-control\.sh.*new file/, /settings\.local\.json.*new file/]);
  await expect(panel).toContainText('are allowed only in: src/reports.tsx');
  expect(existsSync(join(repo, '.claude'))).toBe(false); // looking at the plan writes nothing

  await panel.getByRole('button', { name: 'Install into this project' }).click();
  await expect(panel.locator('.badge.ok', { hasText: 'Installed' })).toBeVisible();
  expect(existsSync(join(repo, '.claude/hooks/mission-control.sh'))).toBe(true);
  await expect(panel).toContainText('No action has been blocked.');
  await expect(panel).toContainText('No test command has been recorded.');

  // What a session's hooks would send. The script that sends it is covered by the unit tests.
  const { install } = await (await page.request.get(`/api/assignments/${mission.id}/enforcement`)).json();
  const hook = (kind: string, data: object) => page.request.post(`/api/hooks/${install.id}/${kind}`, { data: { cwd: repo, ...data } });
  const denied = await (await hook('pre', { tool_name: 'Edit', tool_input: { file_path: join(repo, 'src/billing.ts') } })).json();
  expect(denied.hookSpecificOutput.permissionDecision).toBe('deny');
  for (let i = 0; i < 2; i++) await hook('post', { hook_event_name: 'PostToolUseFailure', tool_name: 'Bash', tool_input: { command: 'npm test' }, error: 'Exit code 1' });

  await page.reload();
  await expect(panel.getByRole('list', { name: 'Blocked actions' }).getByRole('listitem')).toHaveText([/src\/billing\.ts.*main session.*Out of scope/]);
  const scope = page.getByRole('region', { name: 'Scope decisions' });
  await expect(scope).toContainText('Blocked by a hook · awaiting decision');
  await scope.getByRole('button', { name: 'Approve request: src/billing.ts' }).click();
  await expect(panel).toContainText('are allowed only in: src/reports.tsx src/billing.ts');
  expect(await (await hook('pre', { tool_name: 'Edit', tool_input: { file_path: join(repo, 'src/billing.ts') } })).json()).toEqual({});

  const runs = panel.getByRole('list', { name: 'Recorded test runs' });
  await expect(runs.getByRole('listitem')).toHaveCount(2);
  await expect(runs.getByRole('listitem').first()).toContainText('exit status 1');
  await expect(runs.getByRole('combobox').first()).toHaveValue('pre-existing');
  expect((await (await hook('pre', { tool_name: 'Bash', tool_input: { command: 'npm test' } })).json()).hookSpecificOutput.permissionDecisionReason).toContain('retry limit is 1');
  await panel.getByLabel('Reason for running it again').fill('Freed the port the tests need.');
  await panel.getByRole('button', { name: 'Record reason' }).click();
  await expect(panel).toContainText('allowing one more run: Freed the port the tests need.');
  expect(await (await hook('pre', { tool_name: 'Bash', tool_input: { command: 'npm test' } })).json()).toEqual({});
  await runs.getByRole('combobox').first().selectOption('environment');
  await expect(runs.getByRole('listitem').first()).toContainText('Set by the user.');
  await noOverflow(page);

  await page.goto('/#/mission-monitor');
  const records = page.getByRole('region', { name: 'Hook records' });
  await expect(records).toContainText('Enforced mission');
  await expect(records).toContainText('Enforcement installed');
  await expect(records.getByRole('list', { name: 'Recorded test runs' }).getByRole('listitem')).toHaveCount(2);
  await expect(page.getByRole('region', { name: 'Planning status' })).not.toContainText(/running|passed|failed|deployed|exported/i);

  // Editing an agent on the team makes the installed copy out of date; one click rewrites it.
  await page.request.patch('/api/agents/regression-controller', { data: { purpose: 'Prove the change works, and say so plainly.' } });
  await page.goto(`/#/mission/${mission.id}`);
  await expect(panel).toContainText('installed agent files are out of date');
  await panel.getByRole('button', { name: 'Update installed files' }).click();
  await expect(panel).not.toContainText('out of date');
  expect(readFileSync(join(repo, '.claude/agents/regression-controller.md'), 'utf8')).toContain('and say so plainly');
  await page.request.post('/api/agents/regression-controller/reset');
  await expect(panel.getByRole('list', { name: 'Recorded test runs' }).getByRole('listitem')).toHaveCount(2); // records carry over
  await page.reload();
  await panel.getByRole('button', { name: 'Update installed files' }).click(); // back to the built-in definition
  await expect(panel).not.toContainText('out of date');
  await panel.getByRole('button', { name: 'Uninstall enforcement' }).click();
  await expect(panel.getByRole('list', { name: 'Uninstall result' }).getByRole('listitem')).toHaveText(Array(5).fill(/: Removed\.$/));
  await expect(panel).toContainText('Not installed');
  expect(existsSync(join(repo, '.claude'))).toBe(false);
  expect(execFileSync('git', ['-C', repo, 'status', '--porcelain'], { encoding: 'utf8' })).toBe('');
  await expect(panel.getByRole('list', { name: 'Blocked actions' })).toBeVisible(); // the records outlive the install

  await page.goto('/#/policies');
  await expect(page.getByText('Enforced by hooks where installed')).toHaveCount(3);
});

test('measured: idle frame rate and page weight of the overview (recorded, not a target)', async ({ page }) => {
  await page.goto('/');
  await expect(agents(page).getByRole('button')).toHaveCount(9);
  const measured = await page.evaluate(() => new Promise<{ fps: number; domNodes: number; canvasPixels: number }>((resolve) => {
    let n = 0;
    const start = performance.now();
    const tick = () => { n++; if (performance.now() - start < 3000) requestAnimationFrame(tick); else { const c = document.querySelector('canvas')!; resolve({ fps: Math.round(n / 3), domNodes: document.querySelectorAll('*').length, canvasPixels: c.width * c.height }); } };
    requestAnimationFrame(tick);
  }));
  writeFileSync('evidence/phase2.1-measurements.json', JSON.stringify({ note: 'Headless Chromium on the build machine, 1440x900, orb overview idle for 3 seconds. Browser frame callbacks per second; the orb itself repaints at most every 30 ms.', ...measured }, null, 2) + '\n');
  expect(measured.fps).toBeGreaterThan(0);
});
