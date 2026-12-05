#!/usr/bin/env node
// The screen map on a real program, driven through the interface, by hand:
//   collect the pictures of its screens -> pin a region -> say the change -> choose its files -> propose -> workflow -> team -> handoff
// It starts its own server with a throwaway database and registers the repository read-only: the only thing it does to the program's
// folder is read it. It checks the repository's `git status` and HEAD before and after, and never starts a session or a run.
// Usage: node scripts/screens-demo.mjs [repo] [screenshot-folder] [screen] [out-dir]
import { chromium } from '@playwright/test';
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const repo = resolve(process.argv[2] ?? `${process.env.HOME}/Desktop/Codestar/Lodestar-Worktrees/lodestar-equipment`);
const folder = process.argv[3] ?? 'audits/phase42/screenshots/after';
const screen = process.argv[4] ?? '42-11-vision-camplot-desktop';
const out = resolve(process.argv[5] ?? 'evidence/screenshots/screens');
const port = 4414;
const base = `http://127.0.0.1:${port}`;
mkdirSync(out, { recursive: true });
const data = mkdtempSync(join(tmpdir(), 'mc-screens-demo-'));
const git = (...a) => execFileSync('git', ['-C', repo, ...a], { encoding: 'utf8' });
const before = { head: git('rev-parse', 'HEAD'), status: git('status', '--porcelain') };

const server = spawn('npx', ['tsx', 'server/index.ts'], { env: { ...process.env, MC_DATA_DIR: data, MC_PORT: String(port), ANTHROPIC_API_KEY: '' }, stdio: 'ignore' });
const stop = () => { server.kill('SIGTERM'); rmSync(data, { recursive: true, force: true }); };
process.on('exit', stop);
for (let i = 0; i < 60; i++) { try { if ((await fetch(`${base}/api/meta`)).ok) break; } catch { /* not up yet */ } await new Promise((r) => setTimeout(r, 250)); }

const api = async (m, p, b) => { const r = await fetch(`${base}/api${p}`, { method: m, headers: b ? { 'Content-Type': 'application/json' } : undefined, body: b ? JSON.stringify(b) : undefined }); const t = await r.text(); try { return JSON.parse(t); } catch { return t; } };
const project = await api('POST', '/projects', { name: 'Lodestar (Phase 42)', path: repo });
if (!project.id) { console.error('Could not register the repository:', project); process.exit(1); }
await api('PATCH', `/projects/${project.id}`, { screenshotDir: folder });
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); };

const browser = await chromium.launch();
const open = async (width, height) => {
  const context = await browser.newContext({ viewport: { width, height } });
  const page = await context.newPage();
  page.on('pageerror', (e) => console.log('PAGE ERROR', e.message));
  page.on('response', async (r) => { if (r.status() >= 400) console.log('HTTP', r.status(), r.url()); });
  await page.goto(base);
  await page.evaluate((id) => { localStorage.setItem('mc.project', id); localStorage.setItem('mc.motion', 'off'); }, project.id);
  await page.reload();
  return page;
};
const shot = (page, name) => page.screenshot({ path: join(out, `${name}.png`) });
const fits = async (page, label) => { const o = await page.evaluate(() => ({ h: document.documentElement.scrollHeight - innerHeight, w: document.documentElement.scrollWidth - innerWidth })); check(`${label}: the document does not scroll`, o.h <= 0 && o.w <= 0, JSON.stringify(o)); };

let page;
try {
  page = await open(1440, 900);
  // 1. The address a person opens: the program map opens on the screens. Nothing is collected yet, and it says what to do.
  await page.goto(`${base}/#/program`);
  await page.getByRole('list', { name: 'From a picture to a change' }).waitFor();
  const inspector = page.getByRole('region', { name: 'Program inspector' });
  await inspector.getByRole('button', { name: /Collect \d+ pictures/ }).waitFor();
  const first = await page.locator('.screen-empty').innerText();
  check('before anything is collected the screens view says so and offers to collect', /No screen pictures yet/.test(first) && /Collect \d+ pictures/.test(first), first.replace(/\s+/g, ' ').slice(0, 90));
  check('the way from a picture to a change is shown as six steps', (await page.getByRole('list', { name: 'From a picture to a change' }).locator('li').count()) === 6);
  await fits(page, 'first run');
  await shot(page, '01-first-run');

  // 2. Collect the pictures (the existing screenshot store copies them; nothing is written in the program's folder).
  await inspector.getByRole('button', { name: /Collect \d+ pictures/ }).click();
  await page.getByRole('combobox', { name: 'Screen' }).waitFor();
  await page.getByRole('combobox', { name: 'Screen' }).selectOption(screen);
  await page.locator('.screen-frame img').first().waitFor();
  const stored = await api('GET', `/projects/${project.id}/screens`);
  check('the pictures were collected, one screen each', stored.screens.filter((s) => s.latest).length >= 10, `${stored.screens.length} screens`);
  check('the age of the pictures is not guessed when no commit is stated', stored.since.state === 'unknown' && stored.screens[0].latest.commit === null, stored.since.basis);
  const picture = await page.locator('.screen-frame img').first().evaluate((img) => ({ w: img.naturalWidth, h: img.naturalHeight }));
  check('the picture is shown at its own proportions', picture.w === 1440 && picture.h === 900, `${picture.w}x${picture.h}`);
  await fits(page, 'screens view');
  await shot(page, '02-screen-collected');

  // 3. Pin the Export to CamPlot button by dragging a box over it on the picture.
  await page.getByRole('button', { name: 'Draw a pin' }).click();
  const box = await page.locator('.screen-frame').boundingBox();
  const at = (fx, fy) => [box.x + box.width * fx, box.y + box.height * fy];
  await page.mouse.move(...at(0.447, 0.352));
  await page.mouse.down();
  await page.mouse.move(...at(0.52, 0.38), { steps: 6 });
  await page.mouse.move(...at(0.574, 0.399), { steps: 6 });
  await page.mouse.up();
  const sheet = page.getByRole('region', { name: / sheet$/ });
  await sheet.waitFor();
  const pinned = (await api('GET', `/projects/${project.id}/program`)).nodes.find((n) => n.region);
  check('the drag made a pin: a screen item on that picture, untested, and the user\'s', pinned && pinned.kind === 'ui' && pinned.status === 'untested' && pinned.origin === 'user' && pinned.region.screen === screen, JSON.stringify(pinned?.region));
  check('the pin lies where it was drawn', Math.abs(pinned.region.x - 0.447) < 0.01 && Math.abs(pinned.region.y - 0.352) < 0.01 && Math.abs(pinned.region.w - 0.127) < 0.01, JSON.stringify(pinned.region));
  check('the sheet shows the pinned area cut from the picture', (await sheet.locator('.pin-crop').count()) === 1);

  // 4. Say what it is and what to change. The candidate files come from the words written here.
  await sheet.getByLabel('Name').fill('Export to CamPlot button');
  await sheet.getByLabel('Purpose').fill('Sends the findings of a reviewed picture to CamPlot Studio as files.');
  await sheet.getByLabel('Desired change').fill('Add an "Import from CamPlot" button beside Export, which reads a file exported from CamPlot Studio and shows a preview before anything is applied.');
  await sheet.getByLabel('Priority').selectOption('high');
  await sheet.getByRole('button', { name: 'Save sheet' }).click();
  await sheet.getByText('Saved').waitFor();
  await page.getByLabel('Candidate files').waitFor();
  const cands = (await api('GET', `/program/nodes/${pinned.id}/candidates`));
  check('candidate files are offered from the pin\'s own words, each with its reason', cands.length > 0 && cands.every((c) => c.why), cands.slice(0, 3).map((c) => c.file).join(', '));
  check('Camplot source is among the candidates', cands.some((c) => /camplot/i.test(c.file)), cands.map((c) => c.file).join(', '));
  await sheet.getByRole('button', { name: /^Add / }).first().click();
  await sheet.getByRole('button', { name: 'Save sheet' }).click();
  await sheet.getByText('Saved').waitFor();
  await shot(page, '03-pin-sheet');

  // 5. Propose a change from the pin, build the workflow, see the team, read the handoff.
  await page.goto(`${base}/#/program/screens/${pinned.id}`);
  await page.getByRole('region', { name: /Export to CamPlot button sheet/ }).waitFor();
  await page.getByText('Propose change').click();
  await page.getByRole('button', { name: 'Improve this' }).click();
  const proposal = page.getByRole('form', { name: 'New proposal' });
  await proposal.waitFor();
  await proposal.getByLabel('Why').fill('The CamPlot export only goes one way; the user wants to bring a CamPlot export back.');
  await proposal.getByRole('button', { name: 'Create and build the workflow' }).click();
  await page.getByRole('list', { name: 'Tasks' }).waitFor();
  await page.getByRole('group', { name: /Workflow:/ }).waitFor();
  await fits(page, 'workflow');
  await shot(page, '04-workflow');
  await page.getByRole('link', { name: /Team/ }).first().click();
  await page.getByRole('list', { name: 'Recommended agents' }).waitFor();
  await page.getByRole('link', { name: 'Review and approve' }).click();
  await page.getByLabel('Claude Code prompt').waitFor();
  const prompt = await page.getByLabel('Claude Code prompt').innerText();
  check('the handoff says where on the screen the change is, and which picture to look at', /## On screen/.test(prompt) && prompt.includes(`screen \`${screen}\``) && prompt.includes(`${folder}/${screen}.png`), '');
  check('the handoff holds the wanted change in the user\'s words', prompt.includes('Import from CamPlot'));
  check('the handoff stays inside the chosen files and names tests', /## Scope/.test(prompt) && /## Tests/.test(prompt) && prompt.split('\n').length < 80, `${prompt.split('\n').length} lines`);
  await fits(page, 'approve');
  await shot(page, '05-handoff');
  writeFileSync(join(out, 'prompt.md'), prompt);

  // 6. The handoff that has a session in the program make the pictures again, written from this program's own scan.
  const capture = await api('GET', `/projects/${project.id}/screens/capture-handoff.md`);
  check('the capture handoff names the folder, forbids source edits and lists candidate screens', capture.includes(folder) && capture.includes('Change no source file') && /## Where to start/.test(capture), `${capture.split('\n').length} lines`);
  writeFileSync(join(out, 'capture-handoff.md'), capture);
  const approved = (await api('GET', '/assignments')).length;
  check('nothing was approved or started by the walk-through', approved === 0, `${approved} missions`);

  // 7. A small window and a phone: the document still never scrolls.
  const small = await open(1024, 700);
  await small.goto(`${base}/#/program/screens/${pinned.id}`);
  await small.locator('.screen-frame img').first().waitFor();
  await fits(small, '1024x700');
  await shot(small, '06-small-window');
  const phone = await open(390, 844);
  await phone.goto(`${base}/#/program/screens`);
  await phone.locator('.screen-frame img').first().waitFor();
  await fits(phone, 'phone');
  await shot(phone, '07-phone');
} catch (err) {
  check('the walk-through completed', false, String(err?.message ?? err).split('\n')[0] + ' @ ' + (String(err?.stack).match(/screens-demo.mjs:(\d+)/)?.[0] ?? ''));
  if (page) await shot(page, 'failure').catch(() => {});
}
await browser.close();

// The program's own folder was only read.
const after = { head: git('rev-parse', 'HEAD'), status: git('status', '--porcelain') };
check('the program\'s repository is unchanged: same commit, same status', after.head === before.head && after.status === before.status, `${before.head.slice(0, 7)}`);
writeFileSync(join(out, 'results.json'), JSON.stringify({ repo, folder, screen, head: before.head, results }, null, 2));
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
