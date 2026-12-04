// Phase 4 through the real UI: Git history, comparison, the project record, screenshots and the
// feature inventory, in a throwaway repository. The PNG files are written by this test with pngjs,
// standing in for files a session saved; Mission Control collects them and never makes one.
import { expect, test, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PNG } from 'pngjs';

test.describe.configure({ mode: 'serial' });

// Since the single workspace (Phase 6.1) these captures go to that phase's folder, so the Phase 4 set is kept as it was.
const SHOTS = process.env.SHOT_DIR ?? 'evidence/screenshots/phase6_1';
const repo = realpathSync(mkdtempSync(join(tmpdir(), 'mc-history-')));
const g = (...args: string[]) => execFileSync('git', ['-C', repo, '-c', 'user.name=Sample Author', '-c', 'user.email=sample@example.invalid', ...args], { encoding: 'utf8' }).trim();
const noOverflow = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

// A plain page-like picture: a dark canvas, a header bar, and optionally a red button.
function picture(withButton: boolean): Buffer {
  const image = new PNG({ width: 320, height: 200 });
  for (let y = 0; y < 200; y++) for (let x = 0; x < 320; x++) {
    const button = withButton && x >= 220 && x < 300 && y >= 60 && y < 90;
    image.data.set(button ? [210, 40, 50, 255] : y < 36 ? [60, 50, 30, 255] : [22, 20, 26, 255], (y * 320 + x) * 4);
  }
  return PNG.sync.write(image);
}

// Every view is one inspector in the single workspace; the project is chosen in the header.
async function select(page: Page, path = 'field/memory') {
  await page.goto(`/#/${path}`);
  await page.getByLabel('Current project').selectOption({ label: 'History Sample' });
}

test('set up a repository with a rename, a tag, a handoff file and saved screenshots', async ({ page }) => {
  mkdirSync(join(repo, 'src'), { recursive: true });
  mkdirSync(join(repo, 'shots'));
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  writeFileSync(join(repo, 'package.json'), JSON.stringify({ name: 'history-sample', scripts: { test: 'vitest run' }, main: 'src/main.ts' }));
  writeFileSync(join(repo, 'src/main.ts'), "import { total } from './billing';\nexport const run = () => total(1);\n");
  writeFileSync(join(repo, 'src/billing.ts'), 'export function total(n: number) { return n * 2; }\n'.repeat(1) + '// billing rules\n'.repeat(20));
  g('add', '-A'); g('commit', '-q', '-m', 'Add billing');
  g('tag', 'v1.0.0');
  g('mv', 'src/billing.ts', 'src/invoicing.ts');
  writeFileSync(join(repo, 'src/main.ts'), "import { total } from './invoicing';\nexport const run = () => total(1);\n");
  writeFileSync(join(repo, 'src/invoicing-old.ts'), 'export function total(n: number) { return n + n; }\n');
  writeFileSync(join(repo, 'HANDOFF_PHASE1.md'), '# Handoff\n\n## Decisions\n- Billing was renamed to invoicing to match the product wording.\n\n## Known bugs\n- Totals are doubled for refunds.\n');
  g('add', '-A'); g('commit', '-q', '-m', 'Rename billing to invoicing <script>alert(1)</script>');
  g('tag', 'v1.1.0');
  writeFileSync(join(repo, 'shots/home.png'), picture(false));

  const res = await page.request.post('/api/projects', { data: { name: 'History Sample', path: repo } });
  expect(res.ok()).toBe(true);
  const project = await res.json();
  await page.request.post('/api/assignments', { data: { projectId: project.id, title: 'Invoicing rework', originalPrompt: 'Rework invoicing.' } });
  const mission = (await (await page.request.get('/api/assignments')).json()).find((a: any) => a.title === 'Invoicing rework');
  await page.request.patch(`/api/assignments/${mission.id}`, { data: { structure: { sections: { relevantFiles: [{ text: 'src/invoicing.ts', source: 'user' }] } } } });
});

test('Git history: nothing until it is read, then every commit with its identifier, a rename shown as a rename, and the diff on request', async ({ page }) => {
  await select(page, 'field/memory/git');
  const panel = page.getByRole('region', { name: 'Git history' });
  await expect(panel).toContainText('History has not been read for this project yet.');
  await expect(panel.getByRole('list', { name: 'Commits' })).toHaveCount(0);

  await panel.getByRole('button', { name: 'Read Git history' }).click();
  const commits = panel.getByRole('list', { name: 'Commits' });
  await expect(commits.locator('> li')).toHaveCount(2);
  const head = g('rev-parse', 'HEAD');
  const newest = commits.locator('> li').first();
  await expect(newest).toContainText('Rename billing to invoicing <script>alert(1)</script>'); // shown as text
  await expect(newest).toContainText(head.slice(0, 10));
  await expect(newest).toContainText('Sample Author');
  await expect(newest).toContainText('v1.1.0');
  await expect(panel).not.toContainText('example.invalid');

  await newest.getByText('4 changed files').click();
  await expect(newest.getByRole('list', { name: `Files changed in ${head.slice(0, 10)}` })).toContainText('Renamed src/billing.ts → src/invoicing.ts');
  await newest.getByRole('button', { name: /Read the diff/ }).click();
  await expect(panel.getByRole('region', { name: 'Commit diff' })).toContainText('rename from src/billing.ts');
  await noOverflow(page);
  expect(g('status', '--porcelain')).toBe('?? shots/'); // reading changed nothing in the repository
});

test('compare two releases: changed files, the rename, and the mission whose accepted file is touched', async ({ page }) => {
  await select(page, 'field/memory/git');
  const compare = page.getByRole('region', { name: 'Compare' });
  await expect(compare.getByLabel('From')).toHaveValue('v1.0.0');
  await expect(compare.getByLabel('To')).toHaveValue('v1.1.0');
  await compare.getByRole('button', { name: 'Compare' }).click();
  const result = compare.getByRole('region', { name: 'Comparison result' });
  await expect(result).toContainText('1 commit · 4 changed files');
  const row = result.getByRole('row', { name: /src\/billing\.ts → src\/invoicing\.ts/ });
  await expect(row).toContainText('Renamed');
  await expect(result.getByRole('table', { name: 'Changed files' })).not.toContainText('Deleted');
  await expect(result.getByRole('link', { name: 'Invoicing rework' })).toBeVisible();

  await compare.getByLabel('From').fill('--output=x');
  await compare.getByRole('button', { name: 'Compare' }).click();
  await expect(compare.getByRole('alert')).toContainText('Not a commit, tag or branch name.');
});

test('project record: candidates come from the handoff file, a record exists only once added, and a commit basis is checked', async ({ page }) => {
  await select(page, 'field/memory/records');
  const panel = page.getByRole('region', { name: 'Project record' });
  await expect(panel).toContainText('No records yet.');
  await panel.getByRole('button', { name: 'Find candidates in handoff files' }).click();
  const candidates = panel.getByRole('list', { name: 'Record candidates' });
  await expect(candidates.getByRole('listitem')).toHaveCount(2);
  await expect(candidates).toContainText('Candidate · Known bug');
  await expect(panel).toContainText('No records yet.'); // offering is not recording

  await candidates.getByRole('button', { name: 'Add as a record: Totals are doubled for refunds.' }).click();
  await expect(candidates.getByRole('listitem')).toHaveCount(1);
  const bugs = panel.getByRole('list', { name: 'Known bugs' });
  await expect(bugs).toContainText('Rests on handoff HANDOFF_PHASE1.md');
  await expect(bugs).toContainText('Added by you from a handoff candidate');

  await panel.getByRole('button', { name: 'Add a record' }).click();
  await panel.getByLabel('Summary').fill('Totals stay server-side');
  await panel.getByLabel('Rests on').selectOption('commit');
  await panel.getByLabel('Commit, tag or branch').fill('no-such-commit');
  await panel.getByRole('button', { name: 'Save record' }).click();
  await expect(panel.getByRole('alert')).toContainText('is not a commit in this repository');
  await panel.getByLabel('Commit, tag or branch').fill('v1.0.0');
  await panel.getByRole('button', { name: 'Save record' }).click();
  const decisions = panel.getByRole('list', { name: 'Architectural decisions' });
  await expect(decisions).toContainText(`Rests on commit ${g('rev-parse', 'v1.0.0').slice(0, 10)}`);
  await expect(decisions).toContainText('Entered by you');
});

test('screenshots: collected from the named folder, no commit assumed, a changed capture is different with its region, an unchanged one adds nothing', async ({ page }, testInfo) => {
  await select(page, 'field/memory/screenshots');
  const panel = page.getByRole('region', { name: 'Screenshots' });
  await expect(panel).toContainText("Name this project's screenshot folder");
  await expect(panel).toContainText('No screenshots have been collected for this project.');

  await page.goto('/#/project/knowledge');
  await page.getByLabel('Screenshot folder').fill('../elsewhere');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Must be a folder inside the repository');
  await page.getByLabel('Screenshot folder').fill('shots');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Saved.')).toBeVisible();

  await page.goto('/#/field/memory/screenshots');
  await panel.getByRole('button', { name: /Collect from/ }).click();
  await expect(panel).toContainText('Collected 1 new capture; 0 unchanged');
  const captures = panel.getByRole('list', { name: 'Captures of home' });
  await expect(captures.getByRole('listitem')).toHaveCount(1);
  await expect(captures).toContainText('Baseline');
  await expect(captures).toContainText('No commit recorded'); // never assigned one
  await expect(captures).toContainText('320 × 200 px image');
  // The picture shown is the collected file itself, served from Mission Control's copy.
  const shown = await page.request.get(await captures.getByRole('img').getAttribute('src') as string);
  expect((await shown.body()).equals(picture(false))).toBe(true);

  await panel.getByRole('button', { name: /Collect from/ }).click();
  await expect(panel).toContainText('Collected 0 new captures; 1 unchanged');
  await expect(captures.getByRole('listitem')).toHaveCount(1);

  // The session saves the screen again after a change; this time the user states the commit and the mission.
  writeFileSync(join(repo, 'shots/home.png'), picture(true));
  await panel.getByLabel('Commit these were captured at').fill('v1.1.0');
  await panel.getByLabel('Mission').selectOption({ label: 'Invoicing rework' });
  await panel.getByRole('button', { name: /Collect from/ }).click();
  await expect(captures.getByRole('listitem')).toHaveCount(2);
  await expect(captures.getByRole('listitem').first()).toContainText(`Commit ${g('rev-parse', 'v1.1.0').slice(0, 10)}`);

  await captures.getByRole('button', { name: 'Compare with baseline' }).click();
  const comparison = panel.getByRole('region', { name: 'Screenshot comparison' });
  await expect(comparison).toContainText('Different');
  await expect(comparison).toContainText('2,400 of 64,000 pixels differ (3.75%)');
  await expect(comparison).toContainText('Changed region: 80 × 30 px, starting 220 px from the left and 60 px from the top.');
  await expect(comparison).toContainText('This is not a screenshot.');
  await expect(comparison.getByRole('img', { name: 'Changed pixels marked in red over the compared screenshot' })).toBeVisible();
  await comparison.scrollIntoViewIfNeeded();
  await noOverflow(page);
  if (testInfo.project.name === 'history') await page.screenshot({ path: `${SHOTS}/desktop-memory-screenshot-comparison.png` });

  // Filtering by mission and by "no commit" gives the two galleries.
  await panel.getByLabel('Show').selectOption({ label: 'Mission: Invoicing rework' });
  await expect(captures.getByRole('listitem')).toHaveCount(1);
  await panel.getByLabel('Show').selectOption({ label: 'No commit recorded (1)' });
  await expect(captures.getByRole('listitem')).toHaveCount(1);
  await expect(captures).toContainText('Baseline');
});

test('feature inventory: scan candidates can be added; duplicate and obsolete results are labelled candidates with evidence', async ({ page }) => {
  await select(page, 'project/inventory');
  const panel = page.getByRole('region', { name: 'Feature inventory' });
  await expect(panel).toContainText('Nothing listed yet.');
  await panel.getByRole('button', { name: 'Scan for candidates' }).click();
  await expect(panel).toContainText('Scanned 3 source files.');
  await panel.getByRole('button', { name: 'Add npm run test to the inventory' }).click();
  await expect(panel.getByRole('table', { name: 'Features' })).toContainText('npm run test');
  await expect(panel.getByRole('table', { name: 'Features' })).toContainText('From the scan, by you');
  await expect(panel.getByRole('list', { name: 'Inventory candidates' })).not.toContainText('npm run test');

  await panel.getByText(/Possible duplicates · 2 candidates/).click();
  const duplicates = panel.getByRole('list', { name: 'Duplicate candidates' });
  await expect(duplicates.getByRole('listitem')).toHaveCount(2);
  await expect(duplicates).toContainText('Candidate · Same exported name');
  await expect(duplicates).toContainText('The name "total" is exported by 2 files.');
  await panel.getByText(/Possibly obsolete · 1 candidate/).click();
  const obsolete = panel.getByRole('list', { name: 'Obsolete candidates' });
  await expect(obsolete).toContainText('Candidate · No importer found');
  await expect(obsolete).toContainText('src/invoicing-old.ts');
  await expect(panel).not.toContainText(/\bis a duplicate\b|\bis obsolete\b|\bunused\b/i); // never stated as a finding

  await panel.getByRole('button', { name: 'Add a feature' }).click();
  await panel.getByLabel('Feature', { exact: true }).fill('Invoice totals');
  await panel.getByRole('button', { name: 'Save feature' }).click();
  await expect(panel.getByRole('table', { name: 'Features' })).toContainText('Invoice totals');
  await noOverflow(page);
});

test('the Memory field counts what is stored, a final handoff takes no test results it was not given, and the ledger says what is real', async ({ page }) => {
  await select(page);
  await page.goto('/#/field/memory');
  const field = page.getByRole('region', { name: 'Memory field' });
  await expect(field).toContainText('Commits read2');
  await expect(field).toContainText('Decisions, bugs and failed approaches2');
  await expect(field).toContainText('Screenshots collected2');
  await expect(field).toContainText('Handoffs0');
  // The field holds its own actions: a row opens that record list in the same inspector, with no page change.
  await field.getByRole('link', { name: /Commits read/ }).click();
  await expect(page).toHaveURL(/#\/field\/memory\/git$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Git history' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Git history' }).getByRole('list', { name: 'Commits' }).locator('> li')).toHaveCount(2);

  // The four Phase 4 capabilities and the handoff pre-fill are marked implemented. (Since Phase 5, so is the item that followed them.)
  // The ledger is no longer on every page: it opens on request from Settings.
  await page.getByRole('button', { name: 'Settings' }).click();
  const settings = page.getByRole('dialog', { name: 'Settings' });
  await settings.getByText(/What is implemented/).click();
  for (const done of ['Git history reading', 'Architectural decision records', 'Screenshot baselines', 'Final handoffs start with the test runs']) {
    await expect(settings.locator('li', { hasText: done }).locator('.badge.ok')).toHaveCount(1);
  }
  await expect(settings.locator('li', { hasText: 'populated from recorded execution evidence' }).locator('.badge.ok')).toHaveCount(1);
  await settings.getByRole('button', { name: 'Done' }).click();

  await page.goto('/#/field/memory');
  await page.getByRole('link', { name: 'New handoff' }).click();
  const form = page.getByRole('form', { name: 'New handoff' });
  await form.getByLabel('Title').fill('Invoicing: final');
  await form.getByLabel('Template').selectOption('final');
  await form.getByLabel('Linked assignment').selectOption({ label: 'Invoicing rework' });
  await form.getByRole('button', { name: 'Create handoff' }).click();
  await expect(page).toHaveURL(/#\/field\/memory\/handoff\//);
  await expect(page.getByRole('heading', { level: 1, name: 'Invoicing: final' })).toBeVisible();
  await expect(page.getByLabel('Test results')).toHaveValue(''); // no hook recorded a run for this mission
  await expect(page.getByLabel('Unresolved failures')).toHaveValue('');
  await noOverflow(page);

  // The handoff is now counted, and found by the field's search.
  await page.goto('/#/field/memory');
  await expect(field).toContainText('Handoffs1');
  await page.getByLabel('Search memory').fill('invoicing');
  const results = field.getByRole('list', { name: 'Search results' });
  await expect(results.getByRole('link', { name: /Invoicing: final/ })).toBeVisible();
  await expect(results.getByRole('link', { name: /Rename billing to invoicing/ })).toBeVisible();
  await page.getByLabel('Search memory').fill('');
  await page.screenshot({ path: `${SHOTS}/desktop-memory.png` });

  await page.goto('/#/field/memory/git');
  await expect(page.getByRole('region', { name: 'Git history' }).getByRole('list', { name: 'Commits' })).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/desktop-memory-git-history.png` });
  await page.goto('/#/project/inventory');
  await page.getByRole('region', { name: 'Feature inventory' }).getByRole('button', { name: 'Scan for candidates' }).click();
  await expect(page.getByRole('region', { name: 'Feature inventory' })).toContainText('Scanned 3 source files.');
  await noOverflow(page);
  await page.screenshot({ path: `${SHOTS}/desktop-project-inventory.png` });
});
