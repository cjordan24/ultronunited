// Phase 6.1 acceptance: one workspace, one orb, one inspector. These tests drive the real UI on a
// throwaway database and a throwaway Git repository. Sessions are run by tests/fixtures/fake-claude.mjs
// (MC_CLAUDE_BIN in playwright.config.ts), so nothing real is launched and nothing is spent. States that
// exist only because the stand-in produced them are named "fixture" in the screenshots they leave.
import { expect, test, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test.describe.configure({ mode: 'serial' });

const SHOTS = process.env.SHOT_DIR ?? 'evidence/screenshots/phase6_1';
const MEASURES = process.env.MEASURE_FILE ?? 'evidence/phase6_1-measurements.json';
const repo = realpathSync(mkdtempSync(join(tmpdir(), 'mc-ws-')));
const git = (...args: string[]) => execFileSync('git', ['-C', repo, '-c', 'user.name=Sample Author', '-c', 'user.email=sample@example.invalid', ...args], { encoding: 'utf8' }).trim();
const mine = (text: string) => ({ text, source: 'user' });
const proposed = (text: string) => ({ text, source: 'mission-control' });
const LONG = 'Rework the reports page so that exports, filters and saved views share one toolbar, '.repeat(6).trim();
const SIZES = [[1440, 900], [1280, 720], [1024, 768], [390, 844], [412, 915], [320, 568], [844, 390]] as const;
const measures: Record<string, unknown> = {};
let projectId = '';
const ids: Record<string, string> = {};

const json = async (page: Page, path: string) => (await page.request.get(`/api${path}`)).json();
const select = (page: Page, mission: string) => page.addInitScript(([p, m]) => { localStorage.setItem('mc.project', p); if (m) localStorage.setItem('mc.assignment', m); else localStorage.removeItem('mc.assignment'); }, [projectId, mission]);
const inspector = (page: Page) => page.locator('.inspector');
const sameOrb = (page: Page) => page.evaluate(() => (window as any).__orb === document.querySelector('.orb-canvas') && document.querySelectorAll('.orb-canvas').length === 1);
// The mission's own sections in an export: everything between the intent and the scope-change requests.
const structured = (text: string) => text.slice(text.indexOf('## Original user intent'), text.indexOf('## Scope-change requests'));
const hash = (page: Page, h: string) => page.evaluate((x) => { window.location.hash = x; }, h);
// The document itself must not scroll: its scroll size stays within 1 CSS px of the viewport.
async function fits(page: Page, label: string) {
  const read = () => page.evaluate(() => ({ w: document.documentElement.scrollWidth, h: document.documentElement.scrollHeight, vw: window.innerWidth, vh: window.innerHeight }));
  // After a resize the workspace follows the visual viewport on its resize event, so the settled size is what is checked.
  await expect.poll(async () => { const d = await read(); return Math.max(d.w - d.vw, d.h - d.vh); }, { message: `${label}: document larger than the viewport by (CSS px)`, timeout: 3000 }).toBeLessThanOrEqual(1);
  return read();
}
// A control is reachable when it is on screen and a click at its centre would land on it.
const reachable = (page: Page, locator: ReturnType<Page['locator']>) => locator.click({ trial: true, timeout: 5000 });

test('set up a repository, a project and missions in each state', async ({ page }) => {
  for (const d of ['src', 'server']) mkdirSync(join(repo, d));
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  writeFileSync(join(repo, 'package.json'), JSON.stringify({ name: 'workspace-sample', scripts: { test: 'vitest run' } }));
  writeFileSync(join(repo, 'src/reports.tsx'), 'export const Reports = () => null;\n');
  writeFileSync(join(repo, 'server/api.ts'), 'export const api = 1;\n');
  git('add', '-A'); git('commit', '-q', '-m', 'Initial');
  projectId = (await (await page.request.post('/api/projects', { data: { name: 'Workspace Sample', path: repo } })).json()).id;
  const make = async (key: string, title: string, originalPrompt: string, sections: Record<string, unknown>) => {
    const created = await page.request.post('/api/assignments', { data: { projectId, title, originalPrompt } });
    expect(created.ok(), `created ${key}`).toBe(true);
    const mission = await created.json();
    await page.request.patch(`/api/assignments/${mission.id}`, { data: { structure: { sections } } });
    ids[key] = mission.id;
  };
  const team = { tasks: [mine('Add a CSV export button to the reports page'), mine('Add an export endpoint to the server')], relevantFiles: [mine('src/reports.tsx'), mine('server/api.ts')], approvalConditions: [mine('Ask before adding a dependency')] };
  await make('ready', 'Ready mission', 'FAKE:commit Add a CSV export.', team);
  await make('slow', 'Slow mission', 'FAKE:slow Add a CSV export.', team);
  await make('review', LONG.slice(0, 160), `${LONG}\n\n${'Line of a long pasted prompt.\n'.repeat(200)}`, {
    tasks: [mine('Add a CSV export button to the reports page'), ...Array.from({ length: 12 }, (_, i) => proposed(`Proposed task ${i + 1}: ${LONG.slice(0, 90)}`))],
    relevantFiles: [proposed('src/reports.tsx')], acceptanceCriteria: [proposed('The export downloads a file with one row per report')],
  });
  await page.request.post(`/api/assignments/${ids.review}/scope-requests`, { data: { description: 'Add a print stylesheet', reason: 'Asked for by support' } });
  expect(Object.keys(ids)).toHaveLength(3);
});

test('one orb and one inspector through core, field, agent, mission and every old address; selection and draft are kept', async ({ page }) => {
  await select(page, ids.ready);
  await page.goto('/');
  await expect(page.getByRole('region', { name: 'Core' })).toBeVisible();
  await page.evaluate(() => { (window as any).__orb = document.querySelector('.orb-canvas'); });
  const draft = 'A draft that must survive looking around.';
  await page.getByLabel('New prompt').fill(draft);
  const kept = async (label: string) => {
    expect(await sameOrb(page), `${label}: same mounted orb`).toBe(true);
    await expect(inspector(page), `${label}: one inspector`).toHaveCount(1);
    await expect(page.getByLabel('Current project')).toHaveValue(projectId);
    await expect(page.getByLabel('Current mission')).toHaveValue(ids.ready);
    await expect(page.getByLabel('New prompt')).toHaveValue(draft);
  };

  // The orb's own buttons are the navigation: a field, then an agent, then the core.
  await page.getByRole('list', { name: 'Functional fields' }).getByRole('button', { name: 'Verify' }).click();
  await expect(page.getByRole('region', { name: 'Verify field' })).toBeVisible();
  await kept('field');
  await page.getByRole('button', { name: /^Scope Controller, permanent agent/ }).click();
  await expect(page.getByRole('region', { name: 'Scope Controller inspector' })).toBeVisible();
  await kept('agent');
  await page.goBack();
  await expect(page.getByRole('region', { name: 'Verify field' })).toBeVisible();
  await page.goForward();
  await expect(page.getByRole('region', { name: 'Scope Controller inspector' })).toBeVisible();
  // The labelled alternative to the orb's buttons reaches the same places.
  await page.getByLabel('Go to').selectOption({ label: 'Memory' });
  await expect(page.getByRole('region', { name: 'Memory field' })).toBeVisible();
  await kept('go to');
  await page.getByRole('link', { name: 'Back to Core' }).click();
  await expect(page.getByRole('region', { name: 'Core' })).toBeVisible();

  // Addresses from before the single workspace open the matching inspector in place.
  for (const [old, name] of [['#/projects', 'Project inspector'], ['#/prompt-lab', 'Mission inspector'], ['#/agent-hq', 'Design & Build field'], ['#/mission-monitor', 'Verify field'],
    ['#/history', 'Memory field'], ['#/policies', 'Govern field'], [`#/mission/${ids.ready}`, 'Mission inspector'], ['#/field/release', 'Release field'], ['#/agent/visual-documentation', 'Visual Documentation Agent inspector']]) {
    await hash(page, old);
    await expect(page.getByRole('region', { name, exact: true })).toBeVisible();
    await kept(old);
  }
  await hash(page, '#/mission/new');
  await expect(page.getByRole('region', { name: 'Core' })).toBeVisible();
  await expect(page.getByLabel('New prompt')).toBeFocused();

  // Escape first leaves the field being typed in, then closes the inspector; the draft is untouched.
  await hash(page, '#/field/govern');
  await expect(page.getByRole('region', { name: 'Govern field' })).toBeVisible();
  await page.locator('.inspector-body').focus();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('region', { name: 'Core' })).toBeVisible();
  await kept('escape');

  // One primary destination: no navigation bar, no second orb, no page-level heading outside the inspector.
  await expect(page.getByRole('navigation')).toHaveCount(0);
  await expect(page.locator('.orb-canvas')).toHaveCount(1);
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
  measures.simpler = { primaryNavigationDestinations: 1, mainPanelsVisibleAtOnce: 1, duplicateOrbs: 0, navigationBars: 0 };
});

test('the document never scrolls and the primary action is reachable at seven viewports, empty and full', async ({ page }) => {
  test.setTimeout(240_000);
  const views: [string, string, string | RegExp][] = [ // name, address, the control that must be reachable
    ['core', '', 'Save and run pre-pass'], ['review-long', `mission/${ids.review}/review`, /^Approve request/], ['scope', `mission/${ids.review}/scope`, 'Back to Review'],
    ['read-long-prompt', `mission/${ids.review}/read`, 'Back to Mission'], ['team', `mission/${ids.ready}/team`, 'Continue to export'], ['export', `mission/${ids.ready}/export`, 'Copy Claude Code prompt'],
    ['run', `mission/${ids.ready}/run`, 'Back to Export'], ['run-plan', `mission/${ids.ready}/run/orchestrated`, 'Back to Run'], ['build', 'field/build', 'Back to Core'], ['verify', 'field/verify', 'Back to Core'],
    ['memory', 'field/memory', 'New handoff'], ['govern-rules', 'field/govern/rules/global', 'Back to Govern'], ['agent', 'agent/visual-documentation', 'Edit agent'], ['project', 'project', 'Rescan'],
  ];
  const heights: Record<string, Record<string, number>> = {};
  for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height });
    for (const [name, address, control] of views) {
      const mission = address.includes(ids.review) ? ids.review : ids.ready;
      await page.goto('/');
      await page.evaluate(([p, m]) => { localStorage.setItem('mc.project', p); localStorage.setItem('mc.assignment', m); }, [projectId, mission]);
      await page.goto(`/#/${address}`);
      await page.reload();
      await expect(inspector(page)).toHaveCount(1);
      const target = control === 'Save and run pre-pass' ? page.getByRole('button', { name: control }) : page.locator('.inspector').getByRole(typeof control === 'string' && (/^Back to/.test(control) || control === 'Continue to export' || control === 'New handoff') ? 'link' : 'button', { name: control, exact: true }).first();
      await expect(target, `${width}x${height} ${name}: ${control}`).toBeVisible();
      await reachable(page, target);
      const d = await fits(page, `${width}x${height} ${name}`);
      (heights[`${width}x${height}`] ??= {})[name] = d.h;
      // The header's controls and the composer stay on screen in every view.
      for (const control of [page.getByLabel('Current project'), page.getByLabel('Current mission'), page.getByRole('button', { name: 'Settings' }), page.getByLabel('New prompt')]) await expect(control).toBeInViewport({ ratio: 1 });
    }
  }
  // Empty: no project, no mission, nothing registered in this browser's selection.
  for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height });
    await page.goto('/');
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await expect(page.getByRole('region', { name: 'Core' })).toBeVisible();
    await fits(page, `${width}x${height} empty`);
    await reachable(page, page.getByRole('button', { name: 'Save and run pre-pass' }));
  }
  measures.documentHeights = heights;
});

test('small screen: the composer and its action stay visible when the keyboard takes half the screen, and the layout comes back', async ({ page }) => {
  await select(page, ids.ready);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/#/mission/${ids.ready}/review`);
  await expect(page.getByRole('region', { name: 'Mission inspector' })).toBeVisible();
  await page.evaluate(() => { (window as any).__orb = document.querySelector('.orb-canvas'); });
  await page.getByLabel('New prompt').focus();
  await page.setViewportSize({ width: 390, height: 460 }); // what is left above an on-screen keyboard
  await fits(page, 'keyboard open');
  await expect(page.getByLabel('New prompt')).toBeInViewport({ ratio: 1 });
  await reachable(page, page.getByRole('button', { name: 'Save and run pre-pass' }));
  await expect(page.locator('.orb-canvas')).toBeVisible(); // the orb draws back to a compact core; it does not leave
  await page.screenshot({ path: `${SHOTS}/mobile-keyboard-open.png` });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('.inspector-body').click({ position: { x: 5, y: 5 } });
  await expect(page.getByRole('region', { name: 'Mission inspector' })).toBeVisible();
  expect(await sameOrb(page)).toBe(true);
  await fits(page, 'keyboard dismissed');
  // Rotation keeps the same inspector and the same orb.
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(page.getByRole('region', { name: 'Mission inspector' })).toBeVisible();
  expect(await sameOrb(page)).toBe(true);
  await fits(page, 'rotated');
  await reachable(page, page.getByRole('button', { name: 'Approve' }).or(page.getByRole('link', { name: 'Continue to export' })).first());
});

test('prompt to copied Claude Code prompt: action counts, canonical content, and nothing started', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.addInitScript((p) => { localStorage.setItem('mc.project', p); localStorage.removeItem('mc.assignment'); }, projectId);
  const started = async () => (await json(page, '/audit')).filter((e: any) => /session|install|run/.test(e.action)).length;
  const before = { sessions: (await json(page, '/sessions')).length, runs: (await json(page, '/runs')).length, status: git('status', '--porcelain'), branches: git('branch', '--list'), started: await started() };
  let actions = 0;
  const act = async (locator: ReturnType<Page['locator']>) => { await locator.click(); actions++; };

  // A prompt with nothing in it for the pre-pass to find: no file, no identifier, no approval-sensitive wording.
  // The pre-pass still proposes the two standing approval rules as approval conditions, as it always has, so
  // some decisions are always offered. Continuing without deciding is allowed: what is undecided is left out and named.
  await page.goto('/');
  const PROMPT = 'Tidy the wording of the help text.\n  Keep it short.  ';
  await page.getByLabel('New prompt').fill(PROMPT);
  await act(page.getByRole('button', { name: 'Save and run pre-pass' }));
  await expect(page.getByTestId('review-counts')).toContainText('0 tasks accepted · 2 to decide');
  await expect(page.getByRole('region', { name: 'Decision' })).toContainText('2 remaining');
  const toPrepass = actions;
  await act(page.getByRole('link', { name: 'Continue to export' }));
  await act(page.getByRole('button', { name: 'Copy Claude Code prompt' }));
  await expect(page.getByTestId('copy-status')).toContainText('Nothing was installed or launched');
  const plain = (await json(page, '/assignments')).find((a: any) => a.originalPrompt === PROMPT);
  expect(plain, 'the prompt is stored exactly as typed').toBeTruthy();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toBe(await (await page.request.get(`/api/assignments/${plain.id}/claude-prompt.md`)).text());
  expect(copied).toContain(PROMPT);
  // Nothing was accepted silently: both proposals are still proposals, and the prompt says they were left out.
  expect(Object.values(plain.structure.sections).flat().filter((i: any) => i.source === 'user')).toEqual([]);
  expect(copied).toContain('2 recommendations from Mission Control had been neither accepted nor declined.');
  expect(structured(copied), 'no section lists anything, because nothing was accepted').not.toMatch(/^- /m);
  expect(copied).not.toContain('Recommended by Mission Control');
  await expect(page.getByTestId('copy-status')).toContainText(`Copied ${copied.length.toLocaleString('en-US')} characters`);
  // With no accepted task the export says so plainly; it does not pretend to be ready.
  await expect(page.getByRole('region', { name: 'Export' })).toContainText('Not ready');
  await expect(page.getByRole('list', { name: 'Unresolved' })).toContainText('No task is accepted yet.');
  expect(toPrepass, 'actions from the workspace to the free pre-pass, typing excluded').toBeLessThanOrEqual(2);
  expect(actions - toPrepass, 'further actions to the copied prompt').toBeLessThanOrEqual(3);

  // With recommendations and a team: nothing proposed is copied until it is accepted, one decision at a time.
  let steps = 0;
  const step = async (locator: ReturnType<Page['locator']>) => { await locator.click(); steps++; };
  await page.getByLabel('New prompt').fill('Add a CSV export button to the reports page in src/reports.tsx, then deploy it.');
  await step(page.getByRole('button', { name: 'Save and run pre-pass' }));
  const decision = page.getByRole('region', { name: 'Decision' });
  await expect(decision).toContainText('remaining');
  const rich = (await json(page, '/assignments')).find((a: any) => a.originalPrompt.startsWith('Add a CSV export button to the reports page in src/reports.tsx'));
  const proposedTexts = Object.values(rich.structure.sections).flat().map((i: any) => i.text) as string[];
  expect(proposedTexts.length).toBeGreaterThan(0);
  const early = await (await page.request.get(`/api/assignments/${rich.id}/claude-prompt.md`)).text();
  expect(early).toContain('## Unresolved when this prompt was copied');
  expect(early).toContain(`${proposedTexts.length} recommendation${proposedTexts.length === 1 ? '' : 's'} from Mission Control`);
  expect(early).not.toContain('Recommended by Mission Control');
  expect(structured(early), 'an undecided recommendation is in no section of the prompt').not.toMatch(/^- /m);
  // Declining one and accepting the rest are separate, explicit actions.
  await step(decision.getByRole('button', { name: /^Decline: / }));
  await expect(page.getByTestId('review-counts')).toContainText(`${proposedTexts.length - 1} to decide`);
  for (let i = 1; i < proposedTexts.length; i++) {
    await step(decision.getByRole('button', { name: /^Accept: / }));
    await expect(page.getByTestId('review-counts')).toContainText(`${proposedTexts.length - 1 - i} to decide`);
  }
  await page.getByLabel('Add your own').fill('Add a CSV export button to the reports page');
  await page.getByLabel('Add your own').press('Enter'); steps++;
  const team = page.getByRole('list', { name: 'Team' });
  await expect(team.getByRole('link').first()).toBeVisible();
  // The mission's actual team is what the orb marks; an agent that is only defined is not marked.
  const members = (await json(page, `/assignments/${rich.id}/team`));
  expect(members.permanent.length + members.specialists.length).toBeGreaterThan(0);
  if (await page.locator('.orb-stage:not(.backdrop)').count()) {
    await expect(page.locator('.orb-node.team')).toHaveCount(members.permanent.length + members.specialists.length);
    await expect(page.getByRole('button', { name: new RegExp(`^${members.permanent[0].title}, .*on the selected mission's team`) })).toBeVisible();
  }
  await page.screenshot({ path: `${SHOTS}/desktop-review-team.png` });
  await step(page.getByRole('link', { name: 'Continue to export' }));
  await expect(page.getByRole('region', { name: 'Export' })).toContainText('Ready');
  await page.screenshot({ path: `${SHOTS}/desktop-export-ready.png` });
  await step(page.getByRole('button', { name: 'Copy Claude Code prompt' }));
  await expect(page.getByTestId('copy-status')).toContainText('Nothing was installed or launched');
  const full = await page.evaluate(() => navigator.clipboard.readText());
  // One coherent prompt made of the canonical exports: the deployment instructions verbatim, and the mission Markdown's own sections.
  const deployment = await (await page.request.get(`/api/assignments/${rich.id}/team/deployment.md`)).text();
  const markdown = await (await page.request.get(`/api/assignments/${rich.id}/export.md`)).text();
  expect(full).toContain(deployment.trimEnd());
  expect(full).toContain(markdown.slice(0, markdown.indexOf('## Original user intent')));
  expect(full).toContain('## Standing rules');
  expect(full).toContain('## Conditions requiring user approval');
  expect(structured(full)).toContain('- Add a CSV export button to the reports page');
  expect(full).toContain('Agent files are supplied separately.');
  expect(full).not.toContain('## Unresolved when this prompt was copied');
  expect(full).not.toContain('Recommended by Mission Control');
  expect((full.match(/## Subagent Deployment Instructions/g) ?? []).length, 'instructions are not duplicated').toBe(1);
  // Every separate export is still one menu away.
  await page.getByText('Downloads', { exact: true }).click();
  for (const name of ['Preview the prompt', 'Claude Code prompt (.md)', 'Deployment instructions', 'Team manifest', 'Mission as Markdown', 'Mission as JSON', 'Agent library manifest']) await expect(page.getByRole('link', { name })).toBeVisible();
  await expect(page.getByRole('link', { name: /^Agent file: / })).toHaveCount(members.permanent.length + members.specialists.length);
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'Deployment instructions' }).click()]);
  expect(download.suggestedFilename()).toMatch(/^deployment-.*\.md$/);

  // Composing, reviewing, copying and downloading started nothing and wrote nothing into the repository.
  expect((await json(page, '/sessions')).length).toBe(before.sessions);
  expect((await json(page, '/runs')).length).toBe(before.runs);
  for (const m of [plain, rich]) expect((await json(page, `/assignments/${m.id}/enforcement`)).install).toBeNull();
  expect(git('status', '--porcelain')).toBe(before.status);
  expect(git('branch', '--list')).toBe(before.branches);
  expect(existsSync(join(repo, '.claude'))).toBe(false);
  expect(await started(), 'no session, install or run was recorded').toBe(before.started);
  measures.flow = {
    withoutDeciding: { actionsToPrepass: toPrepass, furtherActionsToCopy: actions - toPrepass, total: actions, pageChanges: 0, note: 'The pre-pass always proposes the two standing approval rules; copying without deciding leaves them out and names them.' },
    withDecisions: { decisions: proposedTexts.length, actions: steps, pageChanges: 0, note: 'Save and run pre-pass, one action per decision, one task added (Enter), Continue to export, Copy.' },
  };
});

test('a pending scope decision and proposed work are told apart from accepted work, one item at a time', async ({ page }) => {
  await select(page, ids.review);
  await page.goto(`/#/mission/${ids.review}`);
  const decision = page.getByRole('region', { name: 'Decision' });
  await expect(decision).toContainText('Scope-change request · 15 remaining');
  await expect(decision).toContainText('Add a print stylesheet');
  await expect(decision.getByText('Awaiting decision')).toBeVisible();
  await expect(decision.getByRole('button')).toHaveCount(4); // approve, decline, previous, next: one item on screen
  await page.screenshot({ path: `${SHOTS}/desktop-pending-scope-approval.png` });
  await decision.getByRole('button', { name: 'Next decision' }).click();
  await expect(decision.getByText('Recommended', { exact: true })).toBeVisible();
  // The full list tells yours from proposed, a page at a time.
  await page.locator('.inspector').getByText('More', { exact: true }).click();
  await page.getByRole('link', { name: 'Accepted and proposed scope' }).click();
  const items = page.getByRole('list', { name: 'Scope items' });
  await expect(items.getByRole('listitem')).toHaveCount(5);
  await expect(items.getByText('Yours', { exact: true })).toHaveCount(1);
  await page.getByLabel('Show').selectOption('mission-control');
  await expect(items.getByText('Recommended', { exact: true })).toHaveCount(5);
  // The core names what is waiting, and the long title and prompt are clipped with the whole text one step away.
  await page.getByRole('link', { name: 'Back to Review' }).click();
  await page.getByRole('link', { name: 'Back to Core' }).click();
  await expect(page.getByRole('list', { name: 'Outstanding decisions' })).toContainText('Scope-change request: Add a print stylesheet');
  await page.goto(`/#/mission/${ids.review}/read`);
  await expect(page.getByLabel('Original prompt')).toContainText('Line of a long pasted prompt.');
  await fits(page, 'long prompt reader');
});

test('opening the run views starts nothing, and a run still needs its plan read and its confirmation ticked', async ({ page }) => {
  await select(page, ids.slow);
  const count = async () => ({ sessions: (await json(page, '/sessions')).length, runs: (await json(page, '/runs')).length, worktrees: git('worktree', 'list').split('\n').length, install: (await json(page, `/assignments/${ids.slow}/enforcement`)).install });
  const before = await count();
  await page.goto(`/#/mission/${ids.slow}/export`);
  await page.getByRole('link', { name: 'Run in Mission Control' }).click();
  await expect(page.getByRole('list', { name: 'How to run this mission' })).toBeVisible();
  await page.getByRole('link', { name: /^One session/ }).click();
  // Enforcement is previewed, not installed, and there is no launch form until it is.
  await expect(page.getByRole('region', { name: 'Enforcement' })).toContainText('Not installed');
  await expect(page.getByRole('list', { name: 'Files an install would write' })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Before you can launch' })).toContainText('install them first');
  await expect(page.getByRole('form', { name: 'Launch a session' })).toHaveCount(0);
  await page.getByRole('link', { name: 'Back to Run' }).click();
  await page.getByRole('link', { name: /^Orchestrated run/ }).click();
  const form = page.getByRole('form', { name: 'Start an orchestrated run' });
  await expect(form.getByRole('list', { name: 'Planned units' }).getByRole('listitem').first()).toBeVisible();
  await expect(form.getByRole('list', { name: 'What the run will do' })).toContainText('Create 2 worktrees');
  await page.screenshot({ path: `${SHOTS}/desktop-run-plan.png` });
  expect(await count()).toEqual(before);
  // Pressing Start without the confirmation is refused by the form itself: nothing is created.
  await form.getByRole('button', { name: 'Start orchestrated run' }).click();
  await expect(form).toBeVisible();
  expect(await count()).toEqual(before);
});

test('a run in progress: Stop is reachable from every inspector, the orb marks only recorded running units, and results open one unit at a time (fixture)', async ({ page }) => {
  test.setTimeout(120_000);
  await select(page, ids.slow);
  await page.goto(`/#/mission/${ids.slow}/run/orchestrated`);
  const form = page.getByRole('form', { name: 'Start an orchestrated run' });
  await form.getByRole('checkbox', { name: /I have read the plan/ }).check();
  await form.getByRole('button', { name: 'Start orchestrated run' }).click();
  // Starting takes the user to the run's own record.
  await expect(page).toHaveURL(/#\/field\/verify\/run\//);
  const stop = page.getByRole('button', { name: 'Stop run' });
  await expect(stop).toBeVisible();
  await expect(page.getByRole('status', { name: 'Recorded as running' })).toContainText('Running');
  await expect(page.locator('.orb-node.running').first()).toBeVisible();
  const run = (await json(page, '/runs')).find((r: any) => r.assignmentId === ids.slow);
  const running = run.units.filter((u: any) => u.status === 'Running').length;
  expect(running).toBeGreaterThan(0);
  await expect(page.locator('.orb-node.running')).toHaveCount(running);
  await expect(page.getByRole('button', { name: /its unit is recorded as running/ })).toHaveCount(running);
  await expect(page.getByRole('list', { name: 'Run figures' }).or(page.getByLabel('Run figures'))).toContainText('Reported as each session ends');
  await page.screenshot({ path: `${SHOTS}/desktop-active-run-with-stop-fixture.png` });
  // Stop stays in view and usable whatever is selected, at desktop and phone sizes.
  for (const address of ['#/field/memory', '#/agent/scope-controller', '#/project', `#/mission/${ids.ready}/review`, '#/']) {
    await hash(page, address);
    await expect(stop).toBeInViewport({ ratio: 1 });
    await reachable(page, stop);
  }
  await expect(page.getByRole('region', { name: 'Core' }).getByRole('status')).toContainText('running');
  await page.setViewportSize({ width: 390, height: 844 });
  await hash(page, '#/field/govern');
  await expect(stop).toBeInViewport({ ratio: 1 });
  await fits(page, 'phone, run in progress');
  await page.screenshot({ path: `${SHOTS}/mobile-active-run-with-stop-fixture.png` });
  await page.setViewportSize({ width: 1440, height: 900 });
  await stop.click();
  await expect(stop).toHaveCount(0);
  await expect(page.locator('.orb-node.running')).toHaveCount(0);
  const ended = (await json(page, `/runs/${run.id}`));
  expect(ended.status).not.toBe('Running');
  // A stopped session reports no cost, and the record says so instead of estimating one.
  await page.goto(`/#/field/verify/run/${run.id}`);
  await expect(page.getByLabel('Run figures')).toContainText(/Not reported|reported none/);
  await expect(page.getByRole('list', { name: 'Units' }).getByRole('button')).toHaveCount(ended.units.length);
  await expect(page.getByRole('article', { name: /^Unit / })).toHaveCount(1); // one unit's evidence at a time
  await page.getByRole('list', { name: 'Units' }).getByRole('button').nth(1).click();
  await expect(page.getByRole('article', { name: /^Unit / })).toHaveCount(1);
  await expect(page.getByRole('list', { name: 'Units' }).getByRole('button').nth(1)).toHaveAttribute('aria-pressed', 'true');
  await fits(page, 'stopped run');
  await page.screenshot({ path: `${SHOTS}/desktop-stopped-run-unit-fixture.png` });
});

test('a completed unit: commits, files, read-only review and trial merge for the selected unit; nothing merged (fixture)', async ({ page }) => {
  test.setTimeout(120_000);
  await select(page, ids.ready);
  const head = git('rev-parse', 'HEAD');
  await page.goto(`/#/mission/${ids.ready}/run/orchestrated`);
  const form = page.getByRole('form', { name: 'Start an orchestrated run' });
  await form.getByRole('checkbox', { name: /I have read the plan/ }).check();
  await form.getByRole('button', { name: 'Start orchestrated run' }).click();
  await expect(page).toHaveURL(/#\/field\/verify\/run\//);
  await expect(page.getByRole('button', { name: 'Stop run' })).toHaveCount(0, { timeout: 60_000 });
  const unit = page.getByRole('article', { name: /^Unit / });
  await expect(unit).toHaveCount(1);
  await expect(unit.getByRole('list', { name: 'Commits' })).toBeVisible({ timeout: 30_000 });
  await expect(unit.getByLabel('Trial merge')).toContainText('computed by Git without writing to the repository');
  await expect(unit).toContainText('Mission Control does not merge.');
  await expect(unit.getByRole('button', { name: 'Remove worktree and branch' })).toBeVisible();
  expect(git('rev-parse', 'HEAD'), 'the checkout has not moved').toBe(head);
  expect(git('status', '--porcelain')).toBe('');
  await fits(page, 'completed run');
  await page.screenshot({ path: `${SHOTS}/desktop-completed-unit-results-fixture.png` });
  await page.setViewportSize({ width: 390, height: 844 });
  await fits(page, 'completed run, phone');
  await page.screenshot({ path: `${SHOTS}/mobile-completed-unit-results-fixture.png` });
});

test('keyboard only, with motion off: the orb is operable, focus is visible, and state is never carried by colour alone', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await select(page, ids.ready);
  await page.goto('/');
  await expect(page.locator('.orb-stage.still')).toBeVisible();
  const plan = page.getByRole('list', { name: 'Functional fields' }).getByRole('button', { name: 'Govern' });
  await plan.focus();
  expect(await plan.evaluate((el) => getComputedStyle(el).outlineStyle !== 'none' || el.matches(':focus-visible'))).toBe(true);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('region', { name: 'Govern field' })).toBeVisible();
  await expect(plan).toHaveAttribute('aria-pressed', 'true');
  // Tab order reaches the inspector's Back control; Enter returns to the core.
  await page.getByRole('link', { name: 'Back to Core' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('region', { name: 'Core' })).toBeVisible();
  // Defined, as against on the team: said in words on the agent and on its orb button.
  await page.goto('/#/agent/visual-documentation');
  const state = page.getByTestId('agent-assignment');
  await expect(state).toContainText(/On this mission's team|Defined · not on the selected mission's team/);
  await expect(page.getByRole('region', { name: 'Visual Documentation Agent inspector' })).toContainText('A definition, not a running process');
  await expect(page.locator('.orb-node.running')).toHaveCount(0); // nothing is recorded as running now, so nothing is marked
  // The current step and readiness carry a text or symbol cue as well as colour.
  await page.goto(`/#/mission/${ids.ready}/export`);
  await expect(page.getByRole('list', { name: 'Mission steps' }).locator('[aria-current="step"]')).toHaveText(/Export/);
  await expect(page.getByRole('region', { name: 'Export' })).toContainText('✓ Ready');
  await page.screenshot({ path: `${SHOTS}/desktop-reduced-motion-export.png` });
  // Touch targets: the inspector's and header's buttons, links-as-buttons and selects are at least 44 CSS px tall on a phone.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/#/mission/${ids.review}/review`);
  await expect(page.getByRole('region', { name: 'Decision' })).toBeVisible();
  const small = await page.evaluate(() => [...document.querySelectorAll('.ws-head select, .ws-head button, .inspector .btn, .inspector select, .ws-dock .btn')]
    .filter((el) => (el as HTMLElement).offsetParent !== null).map((el) => ({ text: (el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 30), h: Math.round(el.getBoundingClientRect().height) })).filter((x) => x.h < 44));
  expect(small).toEqual([]);
});

test.afterAll(() => {
  measures.baseline = 'evidence/phase6_1-baseline.json';
  measures.viewports = SIZES.map(([w, h]) => `${w}x${h}`);
  writeFileSync(MEASURES, JSON.stringify(measures, null, 2) + '\n');
});
