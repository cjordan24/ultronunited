// The screen map in the one workspace: the program map opens on the screens, pictures a session left in the project's folder are
// collected, a region is pinned by dragging or by keyboard, the pin has a sheet with candidate files, and a change asked for there
// becomes a proposal whose handoff names the picture and the place. Real server, throwaway database, throwaway Git repository; the
// pictures are written by the test, as a session would. Nothing is started.
import { expect, test, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PNG } from 'pngjs';

test.describe.configure({ mode: 'serial' });

const SHOTS = process.env.SHOT_DIR ?? 'evidence/screenshots/screens';
const repo = realpathSync(mkdtempSync(join(tmpdir(), 'mc-screens-e2e-')));
const git = (...args: string[]) => execFileSync('git', ['-C', repo, '-c', 'user.name=Sample', '-c', 'user.email=sample@example.invalid', ...args], { encoding: 'utf8' }).trim();
const write = (rel: string, data: string | Buffer) => { mkdirSync(join(repo, rel, '..'), { recursive: true }); writeFileSync(join(repo, rel), data); };
let projectId = '';
const SIZES = [[1440, 900], [1280, 720], [1024, 768], [390, 844], [412, 915], [320, 568], [844, 390]] as const;

const picture = (w: number, h: number) => {
  const p = new PNG({ width: w, height: h });
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    const button = x > w * 0.4 && x < w * 0.6 && y > h * 0.3 && y < h * 0.4;
    p.data[i] = button ? 233 : 24 + ((x / w) * 40) | 0; p.data[i + 1] = button ? 187 : 28; p.data[i + 2] = button ? 78 : 44 + ((y / h) * 40) | 0; p.data[i + 3] = 255;
  }
  return PNG.sync.write(p);
};
const select = (page: Page) => page.addInitScript((p) => { localStorage.setItem('mc.project', p); localStorage.setItem('mc.motion', 'off'); }, projectId);
const hash = (page: Page, h: string) => page.evaluate((x) => { window.location.hash = x; }, h);
async function fits(page: Page, label: string) {
  const read = () => page.evaluate(() => ({ w: document.documentElement.scrollWidth, h: document.documentElement.scrollHeight, vw: innerWidth, vh: innerHeight }));
  await expect.poll(async () => { const d = await read(); return Math.max(d.w - d.vw, d.h - d.vh); }, { message: `${label}: document larger than the viewport`, timeout: 3000 }).toBeLessThanOrEqual(1);
}
const pins = async (page: Page) => ((await (await page.request.get(`/api/projects/${projectId}/program`)).json()).nodes as any[]).filter((n) => n.region);

test('set up a repository, a project and the pictures a session left', async ({ page }) => {
  write('package.json', JSON.stringify({ name: 'sample', scripts: { test: 'vitest run' } }));
  write('src/ui/Export.tsx', '// The export panel.\nexport function ExportPanel() { return (<div><button>Export report</button><button>Refresh</button></div>); }\n');
  write('src/ui/Toolbar.tsx', 'export function Toolbar() { return (<nav><button>Share</button></nav>); }\n');
  write('tests/unit/export.test.ts', "import { ExportPanel } from '../../src/ui/Export.tsx';\nExportPanel();\n");
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  git('add', '-A'); git('commit', '-q', '-m', 'Initial');
  write('audits/screens/desktop/home.png', picture(320, 200));
  write('audits/screens/mobile/home.png', picture(90, 200));
  write('audits/screens/screens.json', JSON.stringify({ commit: git('rev-parse', 'HEAD'), branch: 'main', command: 'node scripts/capture-screens.mjs', screens: [{ file: 'desktop/home.png', title: 'Home' }, { file: 'mobile/home.png', title: 'Home on a phone' }], skipped: [{ name: 'account', reason: 'Needs a sign-in' }] }));
  projectId = (await (await page.request.post('/api/projects', { data: { name: 'Screens Sample', path: repo } })).json()).id;
  expect((await page.request.patch(`/api/projects/${projectId}`, { data: { screenshotDir: 'audits/screens' } })).ok()).toBe(true);
});

test('the program map opens on the screens, says what to do, and collects the pictures', async ({ page }) => {
  await select(page);
  await page.goto('/#/program');
  const steps = page.getByRole('list', { name: 'From a picture to a change' });
  await expect(steps.locator('li')).toHaveCount(6);
  await expect(steps.locator('li[aria-current="step"]')).toContainText('Collect');
  await expect(page.locator('.screen-empty')).toContainText('No screen pictures yet');
  const inspector = page.getByRole('region', { name: 'Program inspector' });
  await expect(inspector).toContainText('audits/screens');
  await expect(inspector).toContainText('Code now');
  await page.screenshot({ path: `${SHOTS}/e2e-01-first-run.png` });
  const head = git('rev-parse', 'HEAD').slice(0, 7);
  await expect(inspector.getByLabel('Commit these pictures were taken at')).toHaveValue(head); // filled in from the capture file, and shown before anything is recorded
  await inspector.getByRole('button', { name: 'Collect 2 pictures' }).click();
  await expect(page.locator('.screen-frame img').first()).toBeVisible();
  await expect(steps.locator('li[aria-current="step"]')).toContainText('Pin');
  await expect(page.getByRole('combobox', { name: 'Screen' }).locator('option')).toHaveCount(2);
  // What the session wrote in its capture file is shown as stated, with the skipped screen and its reason; the age is counted by Git.
  await expect(page.locator('.screen-bar')).toContainText('Code unchanged since');
  await inspector.locator('summary', { hasText: 'Screens the session skipped' }).click();
  await expect(inspector).toContainText('Needs a sign-in');
  await expect(page.locator('.screen-bar')).toContainText(`Taken at ${head}`); // recorded because collecting with that field filled in states it
  await fits(page, 'screens');
  await page.screenshot({ path: `${SHOTS}/e2e-02-collected.png` });
});

test('a region is pinned by dragging, or by keyboard, and every pin is a link with a sheet', async ({ page }) => {
  await select(page);
  await page.goto('/#/program/screens');
  await page.locator('.screen-frame img').first().waitFor();
  await page.getByRole('button', { name: 'Draw a pin' }).click();
  const box = (await page.locator('.screen-frame').boundingBox())!;
  const at = (fx: number, fy: number) => [box.x + box.width * fx, box.y + box.height * fy] as const;
  await page.mouse.move(...at(0.4, 0.3));
  await page.mouse.down();
  await page.mouse.move(...at(0.5, 0.35), { steps: 5 });
  await page.mouse.move(...at(0.6, 0.4), { steps: 5 });
  await page.mouse.up();
  await expect(page.getByRole('region', { name: 'Pin 1 sheet' })).toBeVisible();
  const [first] = await pins(page);
  expect(first).toMatchObject({ kind: 'ui', origin: 'user', status: 'untested', region: { screen: 'desktop/home' } });
  expect(Math.abs(first.region.x - 0.4)).toBeLessThan(0.02);
  expect(Math.abs(first.region.w - 0.2)).toBeLessThan(0.02);
  await expect(page.getByRole('link', { name: 'Pin: Pin 1' })).toBeVisible();
  // The keyboard path: the picture takes focus while drawing, and Enter places a pin in the middle.
  await page.getByRole('button', { name: 'Draw a pin' }).click();
  await page.getByRole('group', { name: /Screen picture/ }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('region', { name: 'Pin 2 sheet' })).toBeVisible();
  expect(await pins(page)).toHaveLength(2);
  // Its place can be written as numbers.
  const sheet = page.getByRole('region', { name: 'Pin 2 sheet' });
  await sheet.locator('summary', { hasText: 'Place on the screen' }).click();
  await sheet.getByLabel('Left %').fill('10');
  await sheet.getByRole('button', { name: 'Save sheet' }).click();
  await sheet.getByText('Saved').waitFor();
  expect((await pins(page)).find((p) => p.name === 'Pin 2').region.x).toBeCloseTo(0.1, 2);
  // A region outside the picture is refused, with the reason.
  await sheet.getByLabel('Width %').fill('99');
  await sheet.getByRole('button', { name: 'Save sheet' }).click();
  await expect(sheet.getByRole('alert')).toContainText(/inside the screen/i);
  await page.screenshot({ path: `${SHOTS}/e2e-03-pins.png` });
});

test('a pin\'s sheet offers candidate files; a change from it reaches a handoff that names the picture and the place', async ({ page }) => {
  await select(page);
  const [pin] = await pins(page);
  await page.goto(`/#/program/screens/${pin.id}`);
  const sheet = page.getByRole('region', { name: 'Pin 1 sheet' });
  await expect(sheet.locator('.pin-crop')).toBeVisible();
  await sheet.getByLabel('Name').fill('Export report button');
  await sheet.getByLabel('Desired change').fill('Make the Export report button larger and add an Import button beside it.');
  await sheet.getByRole('button', { name: 'Save sheet' }).click();
  const named = page.getByRole('region', { name: 'Export report button sheet' });
  await named.getByText('Saved').waitFor();
  const candidates = named.getByLabel('Candidate files');
  await expect(candidates).toContainText('src/ui/Export.tsx');
  await expect(candidates).not.toContainText('tests/');
  await candidates.getByRole('button', { name: 'Add src/ui/Export.tsx' }).click();
  await named.getByRole('button', { name: 'Save sheet' }).click();
  await expect(named.getByText('Saved')).toBeVisible();
  await page.screenshot({ path: `${SHOTS}/e2e-04-sheet.png` });
  await named.getByText('Propose change').click();
  await named.getByRole('button', { name: 'Improve this' }).click();
  const form = page.getByRole('form', { name: 'New proposal' });
  await form.getByLabel('Why').fill('The button is too small to find.');
  await form.getByRole('button', { name: 'Create and build the workflow' }).click();
  await expect(page.getByRole('list', { name: 'Tasks' })).toBeVisible();
  await page.getByRole('link', { name: /Team/ }).first().click();
  await page.getByRole('link', { name: 'Review and approve' }).click();
  const prompt = page.getByLabel('Claude Code prompt');
  await expect(prompt).toContainText('## On screen');
  await expect(prompt).toContainText('screen `desktop/home`');
  await expect(prompt).toContainText('audits/screens/desktop/home.png');
  await expect(prompt).toContainText('node scripts/capture-screens.mjs');
  await expect(prompt).toContainText('Import button');
  // The steps now read from stored facts: a proposal exists, so approving is next.
  await page.goto('/#/program/screens');
  await expect(page.getByRole('list', { name: 'From a picture to a change' }).locator('li[aria-current="step"]')).toContainText('Approve');
  // Nothing was approved or started.
  expect(await (await page.request.get('/api/assignments')).json()).toEqual(expect.not.arrayContaining([expect.objectContaining({ title: expect.stringContaining('Export report button') })]));
  await page.screenshot({ path: `${SHOTS}/e2e-05-approve-next.png` });
});

test('Git counts what changed since the capture, and the freshness says only that', async ({ page }) => {
  write('src/ui/Toolbar.tsx', 'export function Toolbar() { return (<nav><button>Share</button><button>Print</button></nav>); }\n');
  await select(page);
  await page.goto('/#/program/screens');
  await page.getByRole('region', { name: 'Program inspector' }).getByRole('button', { name: 'Check for changes' }).click();
  await expect(page.locator('.screen-bar .badge')).toContainText('1 commit'.replace('1 commit', '0 commits'));
  await expect(page.locator('.screen-bar .badge')).toContainText('1 file changed since');
  const badge = await page.locator('.screen-bar .badge').getAttribute('title');
  expect(badge).toContain('cannot say whether any screen looks different');
  await page.getByRole('region', { name: 'Program inspector' }).locator('summary', { hasText: 'Files changed since the capture' }).click();
  await expect(page.getByRole('region', { name: 'Program inspector' })).toContainText('src/ui/Toolbar.tsx');
});

test('the document never scrolls on the screens at any tested size', async ({ page }) => {
  const [pin] = await pins(page);
  await select(page);
  for (const [w, h] of SIZES) {
    await page.setViewportSize({ width: w, height: h });
    for (const addr of ['#/program/screens', `#/program/screens/${pin.id}`]) {
      await page.goto('/');
      await hash(page, addr);
      await page.locator('.screen-frame img').first().waitFor();
      await fits(page, `${addr.slice(10, 25)} at ${w}x${h}`);
      await page.screenshot({ path: `${SHOTS}/e2e-size-${w}x${h}${addr.length > 18 ? '-pin' : ''}.png` });
      const frame = (await page.locator('.screen-frame').boundingBox())!;
      expect(frame.width, `the picture is visible at ${w}x${h}`).toBeGreaterThan(60);
    }
  }
});
