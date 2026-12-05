// Program intelligence in the one workspace: the program map around the same orb, the inventory, the sheets, the proposal and its
// workflow, the team, the approval gate, and the viewport rules. Real server, throwaway database, throwaway Git repository. Nothing is
// started: approving creates a mission and the tests assert that no session or run exists afterwards.
import { expect, test, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test.describe.configure({ mode: 'serial' });

const SHOTS = process.env.SHOT_DIR ?? 'evidence/screenshots/program';
const repo = realpathSync(mkdtempSync(join(tmpdir(), 'mc-prog-e2e-')));
const git = (...args: string[]) => execFileSync('git', ['-C', repo, '-c', 'user.name=Sample', '-c', 'user.email=sample@example.invalid', ...args], { encoding: 'utf8' }).trim();
const write = (rel: string, text: string) => { mkdirSync(join(repo, rel, '..'), { recursive: true }); writeFileSync(join(repo, rel), text); };
let projectId = '';
const SIZES = [[1440, 900], [1280, 720], [1024, 768], [390, 844], [412, 915], [320, 568], [844, 390]] as const;

const select = (page: Page) => page.addInitScript((p) => { localStorage.setItem('mc.project', p); localStorage.setItem('mc.motion', 'off'); }, projectId);
const nodes = async (page: Page) => (await (await page.request.get(`/api/projects/${projectId}/program`)).json()).nodes as { id: string; key: string; status: string }[];
const hash = (page: Page, h: string) => page.evaluate((x) => { window.location.hash = x; }, h);
async function fits(page: Page, label: string) {
  const read = () => page.evaluate(() => ({ w: document.documentElement.scrollWidth, h: document.documentElement.scrollHeight, vw: innerWidth, vh: innerHeight }));
  await expect.poll(async () => { const d = await read(); return Math.max(d.w - d.vw, d.h - d.vh); }, { message: `${label}: document larger than the viewport`, timeout: 3000 }).toBeLessThanOrEqual(1);
}

test('set up a repository and a project', async ({ page }) => {
  write('package.json', JSON.stringify({ name: 'sample', scripts: { test: 'vitest run' } }));
  write('src/ui/Panel.tsx', '// The report panel: shows the latest report and lets the user export it.\nexport function Panel() { return (<div><button>Export report</button><button>Refresh</button></div>); }\n');
  write('src/ui/Toolbar.tsx', 'export function Toolbar() { return (<nav><button>Export report</button><button>Share</button></nav>); }\n');
  write('src/core/vision.ts', '// Reads an image and returns what is in it.\nexport function analyse() { return 1; }\nexport function normalizeLabels() { return []; }\n');
  write('src/core/shots.ts', "import { analyse } from './vision.ts';\n// Plans camera shots.\nexport function planShots() { return analyse(); }\nexport function normalizeLabels() { return []; }\n");
  write('tests/unit/vision.test.ts', "import { analyse } from '../../src/core/vision.ts';\nanalyse();\n");
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  git('add', '-A'); git('commit', '-q', '-m', 'Initial');
  projectId = (await (await page.request.post('/api/projects', { data: { name: 'Program Sample', path: repo } })).json()).id;
  expect(projectId).toBeTruthy();
});

test('one orb and one inspector from the core through every program view; no navigation bar; old addresses still open', async ({ page }) => {
  await select(page);
  await page.goto('/');
  await expect(page.getByRole('region', { name: 'Core' })).toBeVisible();
  await page.evaluate(() => { (window as any).__orb = document.querySelector('.orb-canvas'); });
  const same = () => page.evaluate(() => (window as any).__orb === document.querySelector('.orb-canvas') && document.querySelectorAll('.orb-canvas').length === 1);
  // The core's menu and the labelled "Go to" control both lead in.
  await page.locator('.inspector-foot summary', { hasText: 'More' }).click();
  await page.getByRole('link', { name: 'Program map and planner' }).click();
  await expect(page.getByRole('list', { name: 'From a picture to a change' })).toBeVisible(); // the program map opens on the screens
  await page.getByRole('toolbar', { name: 'Program view' }).getByRole('button', { name: 'Orbs' }).click();
  await expect(page.getByRole('region', { name: 'Program inspector' }).getByLabel('Program counts')).toBeVisible();
  expect(await same(), 'same orb in the program view').toBe(true);
  await expect(page.locator('.inspector')).toHaveCount(1);
  await expect(page.getByRole('toolbar', { name: 'Program view' })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Modules' }).getByRole('button')).not.toHaveCount(0);
  for (const view of ['Tree', 'Flow', 'Orbs']) {
    await page.getByRole('toolbar', { name: 'Program view' }).getByRole('button', { name: view }).click();
    expect(await same(), `same orb in ${view}`).toBe(true);
    await expect(page.locator('.inspector')).toHaveCount(1);
  }
  await expect(page.getByRole('navigation')).toHaveCount(0);
  // An orb module opens its sheet, in the same inspector.
  await page.getByRole('list', { name: 'Modules' }).getByRole('button', { name: /^src\/core, module/ }).click();
  await expect(page.getByRole('region', { name: 'src/core sheet' })).toBeVisible();
  expect(await same()).toBe(true);
  await page.getByLabel('Go to').selectOption({ label: 'Core' });
  await expect(page.getByRole('region', { name: 'Core' })).toBeVisible();
  for (const [old, name] of [['#/projects', 'Project inspector'], ['#/history', 'Memory field'], ['#/policies', 'Govern field']]) {
    await hash(page, old);
    await expect(page.getByRole('region', { name, exact: true })).toBeVisible();
    expect(await same(), old).toBe(true);
  }
  // Without a project there is nothing to map, and the workspace says so instead of drawing an empty map.
  await page.addInitScript(() => localStorage.removeItem('mc.project'));
  await page.evaluate(() => localStorage.removeItem('mc.project'));
  await page.reload();
  await hash(page, '#/program/orbs');
  await expect(page.getByText('Choose a project in the header')).toBeVisible();
  await expect(page.getByRole('toolbar', { name: 'Program view' })).toHaveCount(0);
});

test('inspect, edit a sheet, and refresh by reading only what changed', async ({ page }) => {
  await select(page);
  await page.goto('/#/program/orbs');
  const overview = page.getByRole('region', { name: 'Program inspector' });
  await expect(overview.getByLabel('Program counts')).toContainText('modules');
  await page.getByLabel('Search the program').fill('analyse');
  await page.locator('.inv a', { hasText: 'Function' }).first().click();
  const sheet = page.getByRole('region', { name: 'analyse sheet' });
  await expect(sheet).toBeVisible();
  await expect(sheet).toContainText('Untested');
  await sheet.getByLabel('Purpose').fill('Finds what is in a photo.');
  await sheet.getByLabel('Desired change').fill('Return boxes in image coordinates.');
  await sheet.getByLabel('Priority').selectOption('high');
  await sheet.getByRole('button', { name: 'Save sheet' }).click();
  await expect(sheet.getByText('Saved')).toBeVisible();
  await page.reload();
  await expect(page.getByRole('region', { name: 'analyse sheet' }).getByLabel('Purpose')).toHaveValue('Finds what is in a photo.');
  // Marking it verified needs evidence; without it the control is disabled.
  await page.locator('summary', { hasText: 'Mark verified' }).click();
  await expect(page.getByRole('button', { name: 'Mark verified' })).toBeDisabled();
  await page.getByLabel('What shows it works').fill('Ran the analysis on a sample photo.');
  await page.getByRole('button', { name: 'Mark verified' }).click();
  await expect(page.getByRole('region', { name: 'analyse sheet' })).toContainText('Verified');
  // One file changes on disk: the check reads one file and reuses the rest.
  write('src/core/vision.ts', '// Reads an image and returns what is in it.\nexport function analyse() { return 2; }\nexport function normalizeLabels() { return []; }\nexport function detectEdges() { return 0; }\n');
  await hash(page, '#/program/orbs');
  await page.getByRole('button', { name: 'Check for changes' }).click();
  await expect(page.getByLabel('Program counts')).toContainText('1 read, 4 reused');
  // The verified function's source changed, so it is no longer verified, and the sheet says why.
  await page.getByLabel('Search the program').fill('analyse');
  await page.locator('.inv a', { hasText: 'Function' }).first().click();
  await expect(page.getByRole('region', { name: 'analyse sheet' })).toContainText('its source has changed since');
  await expect(page.getByRole('region', { name: 'analyse sheet' })).toContainText('Untested');
});

test('propose, build the workflow, see the team, approve: nothing starts', async ({ page }) => {
  await select(page);
  const before = (await (await page.request.get('/api/assignments')).json()).length;
  await page.goto('/#/program/orbs');
  await page.getByLabel('Search the program').fill('normalizeLabels');
  const boxes = page.getByLabel(/^Tick normalizeLabels/);
  await expect(boxes).toHaveCount(2); // the same name, exported by two files
  await boxes.nth(0).check();
  await boxes.nth(1).check();
  await expect(page.locator('.ws-left [role=status]')).toContainText('2 ticked');
  await page.getByRole('link', { name: 'New proposal' }).click();
  const form = page.getByRole('form', { name: 'New proposal' });
  await form.getByLabel('Kind of change').selectOption('consolidate');
  await form.getByLabel('Why').fill('Two copies drift apart.');
  await form.getByRole('button', { name: 'Create and build the workflow' }).click();
  await expect(page.getByRole('list', { name: 'Tasks' })).toBeVisible();
  await expect(page.getByRole('group', { name: /^Workflow:/ })).toBeVisible();
  expect(await page.getByRole('list', { name: 'Tasks' }).locator('> li').count()).toBeGreaterThanOrEqual(3);
  // The workflow is editable; a circle of waits is refused by the server and shown.
  await page.getByLabel('t1 waits for').getByLabel('t2').check();
  await page.getByRole('group', { name: 't2 waits for' }).getByLabel('t1').check();
  await page.getByRole('button', { name: 'Save the workflow' }).click();
  await expect(page.getByRole('alert')).toContainText('wait for each other');
  await page.getByRole('group', { name: 't2 waits for' }).getByLabel('t1').uncheck();
  await page.getByLabel('t1 waits for').getByLabel('t2').uncheck();
  await page.getByLabel('Title of t1').fill('Keep one normalizeLabels in core and merge the other into it');
  await page.getByRole('button', { name: 'Save the workflow' }).click();
  await expect(page.getByLabel('Title of t1')).toHaveValue(/^Keep one/);
  // The team and the order.
  await page.getByRole('link', { name: 'See the team' }).click();
  await expect(page.getByRole('list', { name: 'Order of work' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Agents', exact: true })).toContainText('Recommended');
  await expect(page.getByRole('region', { name: 'Agents', exact: true })).toContainText('Regression Controller');
  // The approval is gated by an explicit tick, and creates exactly one mission.
  await page.getByRole('link', { name: 'Review and approve' }).click();
  await expect(page.getByLabel('Claude Code prompt')).toContainText('## Tasks, in order');
  const approve = page.getByRole('button', { name: 'Approve and create the mission' });
  await expect(approve).toBeDisabled();
  expect((await (await page.request.get('/api/assignments')).json()).length).toBe(before);
  await page.getByLabel(/I approve this workflow/).check();
  await approve.click();
  await expect(page.getByRole('link', { name: /Open the mission/ })).toBeVisible();
  const missions = await (await page.request.get('/api/assignments')).json();
  expect(missions.length).toBe(before + 1);
  expect(await (await page.request.get(`/api/assignments/${missions[0].id}/sessions`)).json()).toEqual([]);
  expect(await (await page.request.get(`/api/assignments/${missions[0].id}/runs`)).json()).toEqual([]);
  await expect(page.getByRole('region', { name: 'Agents', exact: true })).toContainText('Assigned');
  await expect(page.getByRole('region', { name: 'Agents', exact: true })).toContainText('No session or run has started');
  // The outcome check reports what is missing and verifies nothing.
  await page.getByRole('button', { name: 'Check the outcome' }).click();
  await expect(page.getByLabel('Outcome')).toContainText('Not verified');
  expect((await nodes(page)).filter((n) => n.status === 'verified')).toHaveLength(0);
  // The repository is exactly as it was committed, apart from the one file this test changed itself.
  expect(git('status', '--porcelain')).toBe('M src/core/vision.ts');
});

test('the document never scrolls and every view is reachable at seven viewports', async ({ page }) => {
  test.setTimeout(180_000);
  await select(page);
  const proposals = await (await page.request.get(`/api/projects/${projectId}/proposals`)).json();
  const all = await nodes(page);
  const module = all.find((n) => n.key === 'module:src/core')!.id;
  const views = [['orbs', ''], ['tree', module], ['flow', proposals[0].id], ['flow', module], ['orbs', module], ['orbs', 'analysis']] as const;
  for (const [w, h] of SIZES) {
    await page.setViewportSize({ width: w, height: h });
    for (const [view, id] of views) {
      await page.goto(`/#/program/${view}${id ? `/${id}` : ''}`);
      await page.reload();
      await expect(page.getByRole('toolbar', { name: 'Program view' })).toBeVisible();
      await fits(page, `${w}x${h} ${view}${id ? ' ' + id.slice(0, 4) : ''}`);
      // The view switch is a real button and reachable at any size.
      await page.getByRole('toolbar', { name: 'Program view' }).getByRole('button', { name: 'Tree' }).click({ trial: true });
    }
    if (w === 1440 || w === 390 || w === 844) {
      for (const [name, hashAddr] of [['orbs', '#/program/orbs'], ['workflow', `#/program/flow/${proposals[0].id}/workflow`], ['sheet', `#/program/tree/${module}`]]) {
        await page.goto('/' + hashAddr); await page.reload();
        await expect(page.getByRole('toolbar', { name: 'Program view' })).toBeVisible();
        await page.waitForTimeout(400);
        mkdirSync(SHOTS, { recursive: true });
        await page.screenshot({ path: join(SHOTS, `e2e-${w}x${h}-${name}.png`) });
      }
    }
  }
});
