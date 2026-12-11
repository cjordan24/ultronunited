// Phase 2.1, updated for Phase 6.1: the orb as the one workspace. Runs after flow.spec.ts against the
// same server and data when the whole suite runs; on its own it creates what it needs from that spec
// (project "Mission Control", its project rule, an edited Scope Controller) through the API.
// The server has no API key, so nothing here can reach a model.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PROMPT = 'Add a dark mode toggle to the settings page in src/App.tsx.\n\nCapture screenshots of it.  Then deploy.  ';
const TITLE = 'Add a dark mode toggle to the settings page in src/App.tsx.';
test.describe.configure({ mode: 'serial' });

const noOverflow = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
// The document itself never scrolls: only an inspector's own body may.
const fitsViewport = async (page: Page) => { const [w, h] = await page.evaluate(() => [document.documentElement.scrollWidth - innerWidth, document.documentElement.scrollHeight - innerHeight]); expect(w).toBeLessThanOrEqual(1); expect(h).toBeLessThanOrEqual(1); };
const fields = (page: Page) => page.getByRole('list', { name: 'Functional fields' });
const agents = (page: Page) => page.getByRole('list', { name: 'Agents', exact: true });
const specialists = (page: Page) => page.getByRole('list', { name: 'Temporary specialists on this mission' });
const goTo = (page: Page) => page.getByLabel('Go to');
const missionId = async (page: Page, title: string) => (await (await page.request.get('/api/assignments')).json()).find((a: any) => a.title === title).id as string;
// One orb for every view: the canvas element seen first must be the one still on screen.
const rememberOrb = (page: Page) => page.evaluate(() => { (window as any).__orb = document.querySelector('.orb-canvas'); });
const sameOrb = async (page: Page) => expect(await page.evaluate(() => !!(window as any).__orb && (window as any).__orb === document.querySelector('.orb-canvas'))).toBe(true);
// Lists are shown a page at a time. Visits every page of one, calling `each` on each.
async function everyPage(page: Page, label: string, each: () => Promise<void>) {
  for (;;) {
    await each();
    const next = page.getByRole('button', { name: `Next ${label}` });
    if (!(await next.count()) || (await next.isDisabled())) break;
    await next.click();
  }
}
const selectMission = async (page: Page, title: string) => { await page.goto(`/#/mission/${await missionId(page, title)}`); await expect(page.getByLabel('Current mission')).toHaveValue(/.+/); };

// What flow.spec.ts leaves behind and this spec builds on. Reused when it is already there.
test.beforeAll(async ({ request }) => {
  const projects = await (await request.get('/api/projects')).json();
  const project = projects.find((p: any) => p.name === 'Mission Control') ?? await (await request.post('/api/projects', { data: { name: 'Mission Control', path: process.cwd() } })).json();
  const rules = await (await request.get(`/api/policies?projectId=${project.id}`)).json();
  if (!rules.some((r: any) => r.rule === 'Do not add an npm dependency without approval.')) {
    await request.post('/api/policies', { data: { projectId: project.id, title: 'No new dependencies', rule: 'Do not add an npm dependency without approval.', category: 'approval' } });
  }
  const scope = (await (await request.get('/api/agents')).json()).find((a: any) => a.id === 'scope-controller');
  if (!scope.edited) await request.patch('/api/agents/scope-controller', { data: { description: 'Rules on whether a change is inside the approved assignment.' } });
});

test('the orb is the landing view: six fields, nine agents, a core, and one click to each destination', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'Mission Control' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Core', exact: true })).toBeVisible();
  await expect(fields(page).getByRole('button')).toHaveText([/Plan/, /Design & Build/, /Verify/, /Release/, /Memory/, /Govern/]);
  await expect(agents(page).getByRole('button')).toHaveCount(9);
  await expect(agents(page).getByRole('button', { name: /^Project Manager, coordinating core/ })).toBeVisible();
  await expect(specialists(page)).toHaveCount(0); // none without a selected mission
  await expect(page.locator('.orb-stage')).toHaveCount(1); // one orb, and no second one anywhere
  await expect(page.getByRole('navigation')).toHaveCount(0); // the orb is the navigation: no separate bar of pages
  await noOverflow(page);
  await fitsViewport(page);
  await rememberOrb(page);

  // Every node is a comfortable target and none sits on top of another.
  const boxes = await agents(page).getByRole('button').evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width, h: r.height }; }));
  for (const b of boxes) { expect(b.w).toBeGreaterThanOrEqual(44); expect(b.h).toBeGreaterThanOrEqual(44); }
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) expect(Math.hypot(boxes[i].x - boxes[j].x, boxes[i].y - boxes[j].y)).toBeGreaterThan(40);

  // A new mission needs no interaction at all: the composer is on the landing view. A field and an agent are one each.
  await expect(page.getByLabel('New prompt')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save and run pre-pass' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save and run pre-pass' })).toHaveCount(1); // one way to start a mission, not several
  await fields(page).getByRole('button', { name: 'Verify' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Verify' })).toBeVisible();
  await agents(page).getByRole('button', { name: /^Regression Controller/ }).click(); // straight from one selection to the next: the orb is still there
  await expect(page.getByRole('region', { name: 'Regression Controller inspector' })).toBeVisible();
  await expect(page.locator('.inspector')).toHaveCount(1); // one inspector at a time
  await sameOrb(page);
});

test('a field opens into its agents; a shared agent is one definition in every field; back and home work', async ({ page }) => {
  await page.goto('/');
  await rememberOrb(page);
  await fields(page).getByRole('button', { name: 'Design & Build' }).click();
  await expect(page).toHaveURL(/#\/field\/build$/);
  const panel = page.getByRole('region', { name: 'Design & Build field' });
  await panel.getByText(/^Agents here · 3$/).click();
  const build = page.getByRole('list', { name: 'Agents in Design & Build' });
  await expect(build.getByRole('link')).toHaveText([/UI\/UX Director/, /Software Architect/, /Visual Documentation Agent/]);
  await expect(panel).toContainText('A shared agent is one definition shown in more than one field.');
  await expect(agents(page).getByRole('button')).toHaveCount(9); // the same orb stays operable beside the field: it is not replaced by a second view
  await sameOrb(page);

  await build.getByRole('link', { name: /Visual Documentation Agent/ }).click();
  await expect(page).toHaveURL(/#\/agent\/visual-documentation$/);
  const inspector = page.getByRole('region', { name: 'Visual Documentation Agent inspector' });
  await expect(inspector).toContainText('A definition, not a running process');
  await expect(inspector).toContainText('Verify · Design & Build'); // one agent, placed in both fields
  await inspector.getByText(/^Related agents · \d+$/).click();
  await expect(inspector.getByRole('list', { name: 'Related agents' })).toContainText('UI/UX Director · named in a definition');
  await expect(inspector.getByRole('list', { name: 'Related agents' })).toContainText('inferred from shared roles');

  // Reached through the other field, it is the same agent at the same address.
  await page.goto('/#/field/verify');
  await page.getByRole('region', { name: 'Verify field' }).getByText(/^Agents here · \d+$/).click();
  await page.getByRole('list', { name: 'Agents in Verify' }).getByRole('link', { name: /Visual Documentation Agent/ }).click();
  await expect(page).toHaveURL(/#\/agent\/visual-documentation$/);
  await expect(inspector).toContainText('visual-documentation'); // its single identifier

  await page.goBack();
  await expect(page.getByRole('heading', { level: 1, name: 'Verify' })).toBeVisible();
  await page.goForward();
  await expect(inspector).toBeVisible();
  await inspector.getByRole('link', { name: 'Back to Verify' }).click(); // the one back control steps up one level
  await expect(page).toHaveURL(/#\/field\/verify$/);
  await page.getByRole('link', { name: 'Back to Core' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Mission Control' })).toBeVisible();
  await sameOrb(page); // nothing above was a page change
  await page.goto('/#/field/govern');
  await page.reload(); // a direct address restores the view
  await expect(page.getByRole('heading', { level: 1, name: 'Govern' })).toBeVisible();
  const govern = page.getByRole('region', { name: 'Govern field' });
  await expect(govern.getByRole('link', { name: /Global rules/ })).toContainText(/\d+ of 17 enabled/);
  await expect(govern).toContainText('No mission is selected, so only rules are shown.');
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

  const settings = page.getByRole('dialog', { name: 'Settings' });
  await page.getByRole('button', { name: 'Settings' }).click();
  await settings.getByRole('button', { name: 'Search…' }).click(); // search is also reachable without the shortcut
  await page.keyboard.type('memory');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 1, name: 'Memory' })).toBeVisible();

  // The labelled alternative to the orb's own buttons carries every destination.
  await expect(goTo(page).locator('option')).toHaveCount(1 + 6 + 9 + 1 + 1 + 1); // core, fields, agents, project, program map, task manager (M4)
  await goTo(page).selectOption({ label: 'Verify' });
  await expect(page).toHaveURL(/#\/field\/verify$/);
  await goTo(page).selectOption({ label: 'Project Historian' });
  await expect(page.getByRole('region', { name: 'Project Historian inspector' })).toBeVisible();
  // Escape leaves a control first, then closes the inspector back to the core.
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(/#\/$/);
  await expect(page.getByRole('region', { name: 'Core', exact: true })).toBeVisible();

  // Addresses from before the single workspace open the inspector that now holds that function.
  for (const [old, region] of [['projects', 'Project inspector'], ['prompt-lab', 'Plan field'], ['agent-hq', 'Design & Build field'], ['mission-monitor', 'Verify field'], ['history', 'Memory field'], ['policies', 'Govern field']]) {
    await page.goto(`/#/${old}`);
    await expect(page.getByRole('region', { name: region, exact: true })).toBeVisible();
    await expect(page.locator('.inspector')).toHaveCount(1);
  }

  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(settings).toContainText('not configured. Only the pre-pass is available');
  await expect(settings.getByLabel('Default analysis model')).toHaveValue('claude-sonnet-5-5');
  await expect(settings.getByLabel('Spending cap per model call (USD)')).toHaveValue('1.00');
  await page.keyboard.press('Escape');
  await expect(settings).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Govern field' })).toBeVisible(); // closing a dialog does not also close the inspector
});

test('an agent is canonical across views: the edit made earlier shows on the orb, and supervisors still cannot get Edit or Write', async ({ page }) => {
  await page.goto('/#/agent/scope-controller');
  const inspector = page.getByRole('region', { name: 'Scope Controller inspector' });
  await expect(inspector.locator('.badge.user', { hasText: 'Edited' })).toBeVisible();
  await expect(inspector.getByLabel('Agent Markdown export')).toContainText('description: "Rules on whether a change is inside the approved assignment."');
  await expect(inspector.getByRole('textbox')).toHaveCount(0); // the definition is edited only on request
  await inspector.getByRole('button', { name: 'Edit agent' }).click();
  await expect(inspector.getByRole('checkbox', { name: 'Edit', exact: true })).toBeDisabled();
  await expect(inspector.getByRole('checkbox', { name: 'Write', exact: true })).toBeDisabled();
  await inspector.getByRole('button', { name: 'Cancel' }).click();
  const direct = await page.request.patch('/api/agents/scope-controller', { data: { tools: ['Read', 'Write'] } });
  expect(direct.status()).toBe(400);
});

test('mission flow from the orb: prompt, pre-pass, review by explicit accept or decline, team, export', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/');
  await rememberOrb(page);
  await page.getByLabel('Current project').selectOption({ label: 'Mission Control' });
  await expect(page.getByRole('form', { name: 'New mission' })).toContainText('Saved exactly as typed to Mission Control.'); // the selected project carries over
  await page.getByLabel('New prompt').fill(PROMPT);
  await page.getByRole('button', { name: 'Save and run pre-pass' }).click();

  await expect(page.getByRole('heading', { level: 1, name: TITLE })).toBeVisible();
  const id = await missionId(page, TITLE);
  const flow = page.getByRole('region', { name: 'Mission inspector' });
  await expect(page.getByLabel('Current mission')).toHaveValue(id);
  await expect(page.getByLabel('New prompt')).toHaveValue(''); // the draft became the mission
  await expect(flow.getByRole('list', { name: 'Mission steps' }).locator('[aria-current="step"]')).toHaveText(/Review & team/);
  await sameOrb(page);

  await page.goto(`/#/mission/${id}/read`);
  expect(await page.locator('pre[aria-label="Original prompt"]').textContent()).toBe(PROMPT); // byte for byte, whitespace included
  await page.goto(`/#/mission/${id}/analyse`);
  await expect(page.getByRole('button', { name: 'Analyse with model' })).toBeDisabled(); // no key: no paid call is possible
  await expect(page.getByLabel('Model for analysis').locator('option')).toHaveText([/^Sonnet 5\.5/, /^Haiku 5\.5/]);
  const analysis = page.getByRole('region', { name: 'Analysis' });
  await expect(analysis).toContainText(/Estimated cost\s*\$[\d.]+ to \$[\d.]+/); // model, estimate and cap are on screen before any call
  await expect(analysis).toContainText(/Spending cap\s*\$1\.00 for this one call/);
  await expect(analysis).toContainText('No API key is configured');
  await page.goto(`/#/mission/${id}/prompt`);
  await expect(page.getByTestId('last-analysis')).toHaveText('Last run: pre-pass, 2 recommendations added.');

  // Looking at a recommendation is not accepting it: nothing is in the mission and there is no team.
  await page.goto(`/#/mission/${id}/review`);
  const decision = page.getByRole('region', { name: 'Decision' });
  const counts = page.getByTestId('review-counts');
  await expect(decision).toContainText('src/App.tsx');
  await expect(decision).toContainText('Recommended');
  await expect(decision).toContainText('5 remaining'); // the file, two constitution rules, the project rule, the "deploy" flag
  await expect(decision.getByRole('button', { name: /^Accept: / })).toHaveCount(1); // one decision on screen at a time
  await expect(counts).toHaveText(/0 tasks accepted · 5 to decide · team of 0/);
  await expect(flow).toContainText('No team yet');
  const scope = page.getByRole('list', { name: 'Scope items' });
  const show = page.getByLabel('Show', { exact: true });
  await page.goto(`/#/mission/${id}/scope`);
  await show.selectOption('user');
  await expect(scope).toHaveText('Nothing here.');
  await show.selectOption('mission-control');
  await expect(scope.getByRole('listitem')).toHaveCount(5);
  await expect(scope.getByRole('listitem').filter({ hasText: 'Conditions requiring user approval' })).toHaveCount(4);
  expect((await (await page.request.get(`/api/assignments/${id}/team`)).json()).specialists).toEqual([]);

  await page.goto(`/#/mission/${id}/review`);
  await decision.getByRole('button', { name: 'Accept: src/App.tsx' }).click();
  await expect(decision).toContainText('4 remaining');
  await expect(decision).not.toContainText('src/App.tsx'); // the next decision replaces it
  await page.goto(`/#/mission/${id}/scope`);
  await show.selectOption('user');
  await expect(scope.getByRole('listitem')).toHaveText([/src\/App\.tsx.*found in repository.*Yours/]);
  await show.selectOption('mission-control');
  await scope.getByRole('button', { name: /^Decline: Ask before deploying/ }).click();
  await expect(scope.getByRole('listitem')).toHaveCount(3);
  await scope.getByRole('button', { name: /^Accept: Do not add an npm dependency/ }).click();
  await expect(scope.getByRole('listitem')).toHaveCount(2);
  await show.selectOption('user');
  await expect(scope.getByRole('listitem').filter({ hasText: 'Conditions requiring user approval' })).toHaveText([/Do not add an npm dependency.*Yours/]);

  await page.goto(`/#/mission/${id}/review`);
  await expect(page.getByLabel('Add to')).toHaveValue('tasks');
  let n = 0;
  for (const task of ['Add a dark mode toggle to the settings page', 'Capture screenshots of the settings page']) {
    await page.getByLabel('Add your own').fill(task);
    await page.getByLabel('Add your own').press('Enter');
    await expect(counts).toContainText(`${++n} task${n === 1 ? '' : 's'} accepted`);
  }
  await expect(counts).toContainText('2 to decide'); // adding work of your own accepts nothing that was only proposed

  // The team is the factory's: one specialist for the UI task, and none for screenshot work,
  // which the permanent Visual Documentation Agent already covers.
  await expect(counts).toContainText('team of 5');
  await expect(page.getByTestId('mission-team')).toContainText('Visual Documentation Agent'); // a preview: four names and a way to the rest
  await page.getByTestId('mission-team').getByRole('link', { name: '1 more team members' }).click();
  await expect(page).toHaveURL(new RegExp(`#/mission/${id}/team$`));
  const team = page.getByTestId('team');
  const members = team.getByRole('list', { name: 'Team members' });
  const seen: string[] = [];
  // Read the first page only once it has rendered. The address changes before the inspector does, and a read that lands in between sees no members, then pages past the first.
  await expect(members.getByRole('listitem').first()).toBeVisible();
  await everyPage(page, 'team page', async () => { seen.push(...await members.getByRole('listitem').allInnerTexts()); });
  expect(seen.filter((t) => /Temporary/.test(t))).toEqual([expect.stringMatching(/^Frontend Implementer\s+Temporary · from a template\s+1 task matches/)]);
  expect(seen.some((t) => /^Visual Documentation Agent\s+Permanent/.test(t))).toBe(true);
  await team.getByText('Specialists not created · 1').click();
  await expect(team.getByRole('list', { name: 'Specialists not created' })).toContainText('Screenshot Capturer: "Capture screenshots of the settings page" is already a responsibility of the Visual Documentation Agent');
  await expect(team).toContainText('1 of at most 3 temporary · 0 uncovered');
  expect(await (await page.request.get(`/api/assignments/${id}/team`)).json()).toMatchObject({ maxAgents: 3, uncovered: [] });

  // Export: one prompt to copy, and every separate file one menu away. Copying starts nothing.
  await flow.getByRole('link', { name: 'Continue to export' }).click();
  await expect(page).toHaveURL(new RegExp(`#/mission/${id}/export$`));
  await expect(page.getByRole('region', { name: 'Export' })).toContainText('2 recommendations undecided: left out of the prompt.');
  await flow.getByRole('button', { name: 'Copy Claude Code prompt' }).click();
  await expect(page.getByTestId('copy-status')).toHaveText(/^Copied [\d,]+ characters\. Nothing was installed or launched\.$/);
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toContain(PROMPT); // the original prompt, verbatim
  expect(copied).toContain('frontend-implementer-');
  expect(copied).toContain('Do not add an npm dependency without approval.'); // accepted
  expect(copied).not.toContain('Ask before deploying'); // declined
  expect(copied).toContain('2 recommendations from Mission Control had been neither accepted nor declined.');
  await flow.locator('summary', { hasText: 'Downloads' }).click();
  const [download] = await Promise.all([page.waitForEvent('download'), flow.getByRole('link', { name: 'Deployment instructions' }).click()]);
  const text = readFileSync(await download.path(), 'utf8');
  expect(text).toContain('nothing has been launched');
  expect(text).toContain('frontend-implementer-');
  expect(await (await page.request.get('/api/sessions')).json()).toEqual([]); // copying and exporting launched nothing
  expect(await (await page.request.get('/api/runs')).json()).toEqual([]);

  // The specialist is on the orb because the factory produced it, and it is marked temporary.
  await expect(specialists(page).getByRole('button')).toHaveCount(1);
  await specialists(page).getByRole('button', { name: /^Frontend Implementer, temporary specialist/ }).click();
  await expect(page).toHaveURL(/#\/agent\/frontend-implementer-[0-9a-f]{8}$/);
  await expect(page.getByRole('region', { name: 'Frontend Implementer inspector' })).toContainText('not launched');
  await expect(page.getByRole('region', { name: 'Frontend Implementer inspector' })).toContainText('1 task matches'); // why it was selected
  await expect(page.getByRole('list', { name: 'Assigned tasks' })).toContainText('Add a dark mode toggle to the settings page');
  await sameOrb(page); // prompt to export to agent, all beside the one orb
  await page.goto('/');
  await expect(specialists(page).getByRole('button')).toHaveCount(1);
  // Assigned is said in words, not by colour: a team member's name carries it, a bystander's does not.
  await expect(agents(page).getByRole('button', { name: /^Visual Documentation Agent/ })).toHaveAccessibleName(/on the selected mission's team$/);
  await expect(agents(page).getByRole('button', { name: /^Project Historian/ })).not.toHaveAccessibleName(/team|running/);

  // Nothing above called a model, and the stored prompt is unchanged.
  const runs = await (await page.request.get(`/api/assignments/${id}/analyses`)).json();
  expect(runs.map((r: any) => [r.kind, r.usage])).toEqual([['prepass', null]]);
  expect((await (await page.request.get(`/api/assignments/${id}`)).json()).originalPrompt).toBe(PROMPT);
});

test('a pending scope decision surfaces at the core and is final once made', async ({ page }) => {
  const id = await missionId(page, TITLE);
  const raised = await (await page.request.post(`/api/assignments/${id}/scope-requests`, { data: { description: 'Also restyle the login page', reason: 'It should match dark mode' } })).json();
  await page.goto('/');
  await page.getByLabel('Current project').selectOption({ label: 'Mission Control' });
  const waiting = page.getByRole('region', { name: 'Core', exact: true }).getByRole('list', { name: 'Outstanding decisions' });
  await expect(waiting).toContainText('Scope-change request: Also restyle the login page');
  await waiting.getByRole('link', { name: 'Scope-change request' }).click();
  await expect(page).toHaveURL(new RegExp(`#/mission/${id}/review$`));

  const decision = page.getByRole('region', { name: 'Decision' });
  await expect(decision).toContainText('Awaiting decision');
  await expect(decision).toContainText('It should match dark mode');
  await decision.getByRole('button', { name: 'Approve request: Also restyle the login page' }).click();
  await expect(decision).not.toContainText('Also restyle the login page');
  await expect(page.getByTestId('review-counts')).toContainText('3 tasks accepted');
  await page.goto(`/#/mission/${id}/scope`);
  await page.getByLabel('Show', { exact: true }).selectOption('user');
  const scope = page.getByRole('list', { name: 'Scope items' });
  await expect(scope.getByRole('listitem').filter({ hasText: 'Also restyle the login page' })).toHaveText(/added by an approved scope request.*Yours/);
  // The full editor keeps the request's record: approved, with nothing left to press.
  await page.goto(`/#/mission/${id}/edit`);
  const requests = page.getByRole('list', { name: 'Scope-change requests' });
  await expect(requests.getByRole('listitem')).toHaveText([/Also restyle the login page.*Approved/]);
  await expect(requests.getByRole('button')).toHaveCount(0);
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
  const missions = page.getByLabel('Current mission');
  await page.getByLabel('Current project').selectOption({ label: 'Second Repo' });
  await expect(missions.locator('option')).toHaveText(['No mission selected', 'Second repo mission']);
  await expect(specialists(page)).toHaveCount(0);
  await page.getByLabel('Current project').selectOption({ label: 'Mission Control' });
  await expect(missions).toContainText(TITLE);
  await expect(missions).not.toContainText('Second repo mission');
  // With a mission and its team on the orb, changing project takes both away: the other project's team does not follow.
  await missions.selectOption({ label: TITLE });
  await expect(specialists(page).getByRole('button')).toHaveCount(1);
  await page.getByLabel('Current project').selectOption({ label: 'Second Repo' });
  await expect(missions).toHaveValue('');
  await expect(specialists(page)).toHaveCount(0);
  await page.getByLabel('Current project').selectOption({ label: 'Mission Control' });
  await page.goto('/#/mission-monitor'); // an old address: the same scope applies in the inspector it opens
  await expect(page.getByRole('region', { name: 'Verify field' })).toBeVisible();
  await page.goto('/#/field/memory/timeline');
  await everyPage(page, 'timeline page', async () => { await expect(page.getByRole('region', { name: 'Timeline' })).not.toContainText('Second repo mission'); });
  await page.getByLabel('Current project').selectOption({ label: 'All projects' });
  await page.goto('/#/');
  await expect(missions).toContainText('Second repo mission');
  await expect(missions).toContainText(TITLE);
  await page.getByLabel('Current project').selectOption({ label: 'Mission Control' });
});

test('Verify, Memory and Govern show stored records only, with nothing presented as execution', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Current project').selectOption({ label: 'Mission Control' });
  await selectMission(page, TITLE);
  const id = await missionId(page, TITLE);
  await page.goto('/#/mission-monitor');
  const verify = page.getByRole('region', { name: 'Verify field' });
  await expect(verify.getByRole('link', { name: /Sessions and runs/ })).toContainText('none launched');
  await verify.getByRole('link', { name: /Sessions and runs/ }).click();
  await expect(verify).toContainText('No session or orchestrated run has been launched.');
  await expect(page.getByRole('status', { name: 'Recorded as running' })).toHaveCount(0); // no Stop control without a running record
  await expect(page.getByRole('button', { name: /^Stop/ })).toHaveCount(0);

  // Where the mission stands, from its records: analysed once, a team defined, recommendations still to review.
  await page.goto(`/#/mission/${id}/prompt`);
  await expect(page.getByTestId('last-analysis')).toHaveText('Last run: pre-pass, 2 recommendations added.');
  await page.goto('/#/');
  const core = page.getByRole('region', { name: 'Core', exact: true });
  await expect(core.getByLabel('Mission state')).toContainText(/3 tasks accepted · team of \d+ · Draft/);
  await expect(core.getByLabel('Mission state')).not.toContainText('team of 0');
  await expect(core.getByRole('list', { name: 'Outstanding decisions' })).toContainText('2 recommendations to review');
  await expect(core).not.toContainText(/running|passed|failed|deployed|exported/i);
  await expect(agents(page).getByRole('button', { name: /recorded as running/ })).toHaveCount(0); // a definition or an assignment is never shown as executing

  await page.goto('/#/history');
  await expect(page.getByRole('region', { name: 'Memory field' })).toBeVisible();
  await page.goto('/#/field/memory/timeline');
  const events = page.getByRole('region', { name: 'Timeline' }).getByRole('list', { name: `Events for ${TITLE}` });
  await expect(events.getByRole('listitem')).toHaveText([/Prompt saved$/, /Pre-pass: 2 recommendations added$/, /Scope change requested: Also restyle the login page$/, /Scope change approved: Also restyle the login page$/]);
  await page.goto('/#/field/memory/audit');
  const audit = page.getByRole('table', { name: 'Audit log' });
  await expect(audit).toBeVisible();
  await everyPage(page, 'audit page', async () => { await expect(audit).not.toContainText('dark mode'); }); // still no prompt or request text in the log

  await page.goto('/#/policies');
  await page.getByRole('region', { name: 'Govern field' }).getByRole('link', { name: /Global rules/ }).click();
  const rules = page.getByRole('list', { name: 'Global rules' });
  await expect(page.getByRole('heading', { level: 1, name: 'Global rules' })).toBeVisible(); // the scope is named
  await expect(page.getByRole('group', { name: 'rule page pages' })).toContainText('17 in all');
  let total = 0, approval = 0;
  await everyPage(page, 'rule page', async () => { total += await rules.getByRole('listitem').count(); approval += await rules.getByRole('listitem').filter({ hasText: /approval ·/ }).count(); });
  expect([total, approval]).toEqual([17, 2]);
  await page.goto('/#/field/govern/profiles');
  await expect(page.getByRole('region', { name: 'Govern field' })).toContainText('Advisory, with two exceptions: the retry limit is enforced by hooks where a mission\'s enforcement is installed');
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
  await page.getByRole('region', { name: 'Memory field' }).getByText(/^Agents here · \d+$/).click();
  await expect(page.getByRole('list', { name: 'Agents in Memory' })).toContainText('Project Historian');
});

test.describe('phone', () => {
  test.use({ viewport: { width: 412, height: 839 }, hasTouch: true });

  test('portrait: touch targets, the orb draws back for an inspector, and every destination stays reachable', async ({ page }) => {
    await page.goto('/');
    await noOverflow(page);
    await fitsViewport(page);
    await rememberOrb(page);
    await expect(agents(page).getByRole('button')).toHaveCount(9);
    for (const box of await agents(page).getByRole('button').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().toJSON()))) { expect(box.width).toBeGreaterThanOrEqual(44); expect(box.height).toBeGreaterThanOrEqual(44); }
    await expect(page.getByRole('navigation')).toHaveCount(0); // no tab bar competing with the orb
    await fields(page).getByRole('button', { name: 'Verify' }).tap();
    await expect(page.getByRole('heading', { level: 1, name: 'Verify' })).toBeVisible();
    await noOverflow(page);
    await fitsViewport(page);
    const panel = page.getByRole('region', { name: 'Verify field' });
    await expect(panel).toBeVisible();
    // With the inspector open the same orb stays on screen as a backdrop, and "Go to" carries its destinations.
    await expect(page.locator('.orb-stage.backdrop')).toBeVisible();
    await expect(page.locator('.orb-stage')).toHaveAttribute('aria-hidden', 'true');
    await expect(agents(page)).toHaveCount(0);
    await sameOrb(page);
    const inView = async (target: Locator) => { const b = (await target.boundingBox())!; expect(b.y).toBeGreaterThanOrEqual(0); expect(b.y + b.height).toBeLessThanOrEqual(839); expect(b.height).toBeGreaterThanOrEqual(44); };
    await inView(panel.getByRole('link', { name: 'Back to Core' }));
    await inView(goTo(page));
    await inView(page.getByRole('button', { name: 'Save and run pre-pass' })); // the composer is not covered by the inspector
    await goTo(page).selectOption({ label: 'Regression Controller' });
    await expect(page).toHaveURL(/#\/agent\/regression-controller$/);
    await expect(page.getByRole('region', { name: 'Regression Controller inspector' })).toBeVisible();
    await goTo(page).selectOption({ label: 'Govern' });
    await expect(page.getByRole('heading', { level: 1, name: 'Govern' })).toBeVisible();
    await noOverflow(page);
    await page.getByRole('link', { name: 'Back to Core' }).tap();
    await expect(agents(page).getByRole('button')).toHaveCount(9); // back at the core the orb is operable again
    await sameOrb(page);
    await fitsViewport(page);
  });

  test('landscape: the orb and the mission review fit without sideways scrolling', async ({ page }) => {
    await page.setViewportSize({ width: 839, height: 412 });
    await page.goto('/');
    await noOverflow(page);
    await fitsViewport(page);
    await expect(page.locator('.orb-stage')).toBeVisible(); // side by side with the inspector; too small here for separate 44px targets, so "Go to" carries them
    await expect(page.locator('.orb-stage')).toHaveClass(/backdrop/);
    await goTo(page).selectOption({ label: 'UI/UX Director' });
    await expect(page.getByRole('region', { name: 'UI/UX Director inspector' })).toBeVisible();
    await page.goto(`/#/mission/${await missionId(page, TITLE)}`);
    await expect(page.getByRole('heading', { level: 1, name: TITLE })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Decision' }).getByRole('button', { name: /^Accept: / })).toBeInViewport({ ratio: 1 }); // the decision and its action need no scrolling
    await noOverflow(page);
    await fitsViewport(page);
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

  const install = `/#/mission/${mission.id}/run/session`; // enforcement sits with the one-session launch, and under Verify
  await page.goto(install);
  const panel = page.getByRole('region', { name: 'Enforcement' });
  const verify = page.getByRole('region', { name: 'Verify field' });
  await expect(panel).toContainText('Not installed');
  await expect(panel.getByRole('list', { name: 'Files an install would write' }).getByRole('listitem')).toHaveText([/regression-controller\.md.*new file/, /ui-ux-director\.md.*new file/, /frontend-implementer-.*new file/, /mission-control\.sh.*new file/, /settings\.local\.json.*new file/]);
  await expect(panel).toContainText('are allowed only in: src/reports.tsx');
  await page.goto(`/#/mission/${mission.id}/export`); // opening the export, the run choice and the plan writes nothing
  await page.goto(`/#/mission/${mission.id}/run`);
  await page.goto(install);
  await expect(panel).toContainText('Not installed');
  expect(existsSync(join(repo, '.claude'))).toBe(false);

  await panel.getByRole('button', { name: 'Install into this project' }).click();
  await expect(panel.locator('.badge.ok', { hasText: 'Installed' })).toBeVisible();
  expect(existsSync(join(repo, '.claude/hooks/mission-control.sh'))).toBe(true);
  await page.goto('/#/field/verify/blocked');
  await expect(verify).toContainText('No action has been blocked.');
  await page.goto('/#/field/verify/tests');
  await expect(verify).toContainText('No test command has been recorded.');

  // What a session's hooks would send. The script that sends it is covered by the unit tests.
  const { install: installed } = await (await page.request.get(`/api/assignments/${mission.id}/enforcement`)).json();
  const hook = (kind: string, data: object) => page.request.post(`/api/hooks/${installed.id}/${kind}`, { data: { cwd: repo, ...data } });
  const denied = await (await hook('pre', { tool_name: 'Edit', tool_input: { file_path: join(repo, 'src/billing.ts') } })).json();
  expect(denied.hookSpecificOutput.permissionDecision).toBe('deny');
  for (let i = 0; i < 2; i++) await hook('post', { hook_event_name: 'PostToolUseFailure', tool_name: 'Bash', tool_input: { command: 'npm test' }, error: 'Exit code 1' });

  await page.reload();
  await page.goto('/#/field/verify/blocked');
  await expect(verify.getByRole('list', { name: 'Blocked actions' }).getByRole('listitem')).toHaveText([/src\/billing\.ts.*main session.*Out of scope/]);
  await page.goto(`/#/mission/${mission.id}/review`);
  const decision = page.getByRole('region', { name: 'Decision' });
  await expect(decision).toContainText('Blocked by a hook · awaiting decision');
  await decision.getByRole('button', { name: 'Approve request: src/billing.ts' }).click();
  await expect(decision).toHaveCount(0);
  await page.goto(install);
  await expect(panel).toContainText('are allowed only in: src/reports.tsx src/billing.ts');
  expect(await (await hook('pre', { tool_name: 'Edit', tool_input: { file_path: join(repo, 'src/billing.ts') } })).json()).toEqual({});

  await page.goto('/#/field/verify/tests');
  const runs = verify.getByRole('list', { name: 'Recorded test runs' });
  await expect(runs.getByRole('listitem')).toHaveCount(2);
  await expect(runs.getByRole('listitem').first()).toContainText('exit status 1');
  await expect(runs.getByRole('combobox').first()).toHaveValue('pre-existing');
  expect((await (await hook('pre', { tool_name: 'Bash', tool_input: { command: 'npm test' } })).json()).hookSpecificOutput.permissionDecisionReason).toContain('retry limit is 1');
  await verify.getByLabel('Reason for running it again').fill('Freed the port the tests need.');
  await verify.getByRole('button', { name: 'Record reason' }).click();
  await expect(verify).toContainText('allowing one more run: Freed the port the tests need.');
  expect(await (await hook('pre', { tool_name: 'Bash', tool_input: { command: 'npm test' } })).json()).toEqual({});
  await runs.getByRole('combobox').first().selectOption('environment');
  await expect(runs.getByRole('listitem').first()).toContainText('Set by the user.');
  await noOverflow(page);

  // The Verify field's summary of the same stored hook records (an old Mission Monitor address opens it).
  await page.goto('/#/mission-monitor');
  await expect(verify.getByRole('link', { name: /^Enforcement/ })).toContainText('installed');
  await expect(verify.getByRole('link', { name: /^Enforcement/ })).not.toContainText('not installed');
  await expect(verify.getByRole('link', { name: /Test runs recorded by hooks/ })).toContainText('2');
  await expect(verify.getByRole('link', { name: /Blocked actions/ })).toContainText('2'); // the out-of-scope edit, and the test command refused at its retry limit
  await expect(verify.getByRole('link', { name: /Sessions and runs/ })).toContainText('none launched'); // hook records are not shown as a session
  await expect(page.getByRole('status', { name: 'Recorded as running' })).toHaveCount(0);

  // Editing an agent on the team makes the installed copy out of date; one click rewrites it.
  await page.request.patch('/api/agents/regression-controller', { data: { purpose: 'Prove the change works, and say so plainly.' } });
  await page.goto(install);
  await page.reload();
  await expect(panel).toContainText('installed agent files are out of date');
  await panel.getByRole('button', { name: 'Update installed files' }).click();
  await expect(panel).not.toContainText('out of date');
  expect(readFileSync(join(repo, '.claude/agents/regression-controller.md'), 'utf8')).toContain('and say so plainly');
  await page.request.post('/api/agents/regression-controller/reset');
  await expect(panel).toContainText('2 test commands recorded'); // records carry over
  await page.reload();
  await panel.getByRole('button', { name: 'Update installed files' }).click(); // back to the built-in definition
  await expect(panel).not.toContainText('out of date');
  await panel.getByRole('button', { name: 'Uninstall enforcement' }).click();
  await expect(panel.getByRole('list', { name: 'Uninstall result' }).getByRole('listitem')).toHaveText(Array(5).fill(/: Removed\.$/));
  await expect(panel).toContainText('Not installed');
  expect(existsSync(join(repo, '.claude'))).toBe(false);
  expect(execFileSync('git', ['-C', repo, 'status', '--porcelain'], { encoding: 'utf8' })).toBe('');
  await panel.getByRole('link', { name: '2 blocked or detected' }).click(); // the records outlive the install
  await expect(verify.getByRole('list', { name: 'Blocked actions' })).toBeVisible();

  await page.goto('/#/policies');
  await page.getByRole('region', { name: 'Govern field' }).getByRole('link', { name: /Global rules/ }).click();
  const rules = page.getByRole('list', { name: 'Global rules' });
  await expect(rules).toBeVisible();
  let enforced = 0, advisory = 0;
  await everyPage(page, 'rule page', async () => { enforced += await rules.getByText('checked by hooks where installed').count(); advisory += await rules.getByText('advisory instruction').count(); });
  expect([enforced, advisory]).toEqual([3, 14]); // checked rules and advisory instructions stay told apart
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
  writeFileSync('evidence/phase6_1-orb-measurements.json', JSON.stringify({ note: 'Headless Chromium on the build machine, 1440x900, orb overview idle for 3 seconds. Browser frame callbacks per second; the orb itself repaints at most every 30 ms.', ...measured }, null, 2) + '\n');
  expect(measured.fps).toBeGreaterThan(0);
});
