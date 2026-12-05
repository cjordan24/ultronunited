#!/usr/bin/env node
// The complete workflow on a real repository, driven through the interface, by hand:
//   inspect functions -> visualise relationships -> propose an edit -> generate a workflow -> recommend agents -> produce the Claude Code handoff
// It starts its own server with a throwaway database, registers the repository (read-only), and never starts a session or a run.
// It checks the repository's `git status` and HEAD before and after. Usage: node scripts/program-demo.mjs [repo] [out-dir]
import { chromium } from '@playwright/test';
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const repo = resolve(process.argv[2] ?? `${process.env.HOME}/Desktop/Codestar/Lodestar Prod`);
const out = resolve(process.argv[3] ?? 'evidence/screenshots/program');
const port = 4412;
const base = `http://127.0.0.1:${port}`;
mkdirSync(out, { recursive: true });
const data = mkdtempSync(join(tmpdir(), 'mc-demo-'));
const git = (...a) => execFileSync('git', ['-C', repo, ...a], { encoding: 'utf8' });
const before = { head: git('rev-parse', 'HEAD'), status: git('status', '--porcelain') };

const server = spawn('npx', ['tsx', 'server/index.ts'], { env: { ...process.env, MC_DATA_DIR: data, MC_PORT: String(port), ANTHROPIC_API_KEY: '' }, stdio: 'ignore' });
const stop = () => { server.kill('SIGTERM'); rmSync(data, { recursive: true, force: true }); };
process.on('exit', stop);
for (let i = 0; i < 60; i++) { try { if ((await fetch(`${base}/api/meta`)).ok) break; } catch { /* not up yet */ } await new Promise((r) => setTimeout(r, 250)); }

const api = async (m, p, b) => { const r = await fetch(`${base}/api${p}`, { method: m, headers: b ? { 'Content-Type': 'application/json' } : undefined, body: b ? JSON.stringify(b) : undefined }); const t = await r.text(); try { return JSON.parse(t); } catch { return t; } };
const project = await api('POST', '/projects', { name: 'Lodestar General', path: repo });
if (!project.id) { console.error('Could not register the repository:', project); process.exit(1); }
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); };

const browser = await chromium.launch();
const open = async (width, height) => {
  const context = await browser.newContext({ viewport: { width, height } });
  const page = await context.newPage();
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
  // 1. Inspect: the program, as found in the source.
  await page.goto(`${base}/#/program/orbs`);
  await page.getByRole('list', { name: 'Modules' }).waitFor({ state: 'attached' });
  const overview = page.getByRole('region', { name: 'Program inspector' });
  await overview.getByLabel('Program counts').waitFor();
  const counts = await overview.getByLabel('Program counts').innerText();
  check('the scan found modules, screens, services and functions', /\d+ modules/.test(counts) && /\d+ functions/.test(counts), counts.replace(/\s+/g, ' '));
  await fits(page, 'orbs view');
  await shot(page, '01-orbs-and-inventory');

  // 2. Inspect one screen: search, open its sheet, edit it.
  await page.getByLabel('Search the program').fill('workspaces/zen.js');
  await page.locator('.inv a', { hasText: 'Screen' }).first().click();
  const sheet = page.getByRole('region', { name: /zen sheet/ });
  await sheet.waitFor();
  check('the sheet shows the source\'s own words for its purpose', (await sheet.innerText()).includes('The Z.E.N. workspace'));
  await sheet.getByLabel('Desired change').fill('Offer to plot cameras from a reviewed photo analysis.');
  await sheet.getByLabel('Priority').selectOption('medium');
  await sheet.getByLabel('Known issues').fill('A reviewed photo analysis cannot be sent to a shot plan from here.');
  await sheet.getByRole('button', { name: 'Save sheet' }).click();
  await sheet.getByText('Saved').waitFor();
  await shot(page, '02-sheet');

  // 3. Visualise: the branching tree and the module flowchart.
  const nodes = (await api('GET', `/projects/${project.id}/program`)).nodes;
  const id = (key) => nodes.find((n) => n.key === key)?.id;
  await page.goto(`${base}/#/program/tree/${id('module:core/studio')}`);
  await page.getByRole('list', { name: /Inside/ }).waitFor();
  await fits(page, 'tree view');
  await shot(page, '03-tree');
  await page.goto(`${base}/#/program/flow/${id('module:core/studio')}`);
  await page.getByRole('group', { name: 'Module dependencies' }).waitFor();
  await shot(page, '04-module-flowchart');

  // 4. Propose: CamPlot is another program (a website), so it is recorded as one, with what its public pages say it takes in and gives out.
  // Everything about it is marked assumed: no real exported file has been read.
  await page.goto(`${base}/#/program/orbs/node`);
  const form = page.getByRole('form', { name: 'New planned item' });
  await form.getByLabel('Kind').selectOption('external');
  await form.getByLabel('Name').fill('CamPlot');
  await form.getByLabel('What it is for').fill('Camera plots for film, TV and live events: coverage cones, ground plans, camera reports. A separate website.');
  await form.getByLabel('Where it is').fill('https://camplot.studio/app');
  await form.getByLabel('What it takes in and gives out').fill([
    'receive | PDF ground plan | homepage: ground plans from PDF | assumed',
    'receive | CSV or PDF inventory | wording on the app page only | assumed',
    'both | .camplot project file | wording on the app page only | assumed',
    'send | PDF export | wording on the app page only | assumed',
    'send | JPEG export | wording on the app page only | assumed',
  ].join('\n'));
  await form.getByRole('button', { name: 'Add as planned' }).click();
  await page.getByRole('region', { name: /CamPlot sheet/ }).waitFor();
  const camplot = await page.getByRole('region', { name: /CamPlot sheet/ }).innerText();
  check('another program is recorded as external, not scanned, with its interfaces marked assumed', camplot.toLowerCase().includes('external program') && camplot.includes('5 of 5 not confirmed'), camplot.match(/\d of \d not confirmed[^\n]*/)?.[0] ?? '');
  await shot(page, '05-external-camplot');

  const tick = async (term, label) => { await page.getByLabel('Search the program').fill(term); await page.getByLabel(`Tick ${label}`).first().check(); };
  await page.goto(`${base}/#/program/orbs`);
  await tick('analysis.js#toMarks', 'toMarks'); await tick('shots.js#fromScene', 'fromScene'); await tick('CamPlot', 'CamPlot'); await tick('workspaces/zen.js', 'zen');
  await page.getByLabel('Search the program').fill('');
  check('four items are ticked', (await page.locator('.ws-left [role=status]').innerText()).includes('4 ticked'));
  await page.getByRole('link', { name: 'New proposal' }).click();
  const proposal = page.getByRole('form', { name: 'New proposal' });
  await proposal.getByLabel('Kind of change').selectOption('connect');
  await proposal.getByLabel('Why').fill('Send what Z.E.N. Vision found in a reviewed photo to CamPlot as a plot, and read a CamPlot export back into the shot plan.');
  await proposal.getByRole('button', { name: 'Create and build the workflow' }).click();

  // 5. The workflow: editable tasks, in order, with the flowchart.
  await page.getByRole('list', { name: 'Tasks' }).waitFor();
  await page.getByRole('group', { name: /Workflow:/ }).waitFor();
  const tasks = await page.getByRole('list', { name: 'Tasks' }).locator('> li').count();
  check('the workflow has tasks', tasks >= 3, `${tasks} tasks`);
  await fits(page, 'workflow flowchart');
  await shot(page, '06-workflow');

  // 6. The team: the smallest that covers the tasks, and what runs together.
  await page.getByRole('link', { name: /Team/ }).first().click();
  await page.getByRole('region', { name: 'Agents that change files' }).waitFor();
  await page.getByRole('list', { name: 'Recommended agents' }).waitFor();
  const team = await page.getByRole('region', { name: 'Agents that change files' }).innerText();
  check('a team is recommended from the tasks', team.length > 0, team.replace(/\s+/g, ' ').slice(0, 160));
  await shot(page, '07-team');

  // 7. The handoff: the concise prompt, then the approval that creates the mission. Nothing starts.
  await page.getByRole('link', { name: 'Review and approve' }).click();
  await page.getByLabel('Claude Code prompt').waitFor();
  const prompt = await page.getByLabel('Claude Code prompt').innerText();
  check('the prompt is concise and names the tasks, tests and limits', /## Tasks, in order/.test(prompt) && /## Tests/.test(prompt) && prompt.split('\n').length < 70, `${prompt.split('\n').length} lines`);
  await shot(page, '08-approve');
  const missionsBefore = (await api('GET', '/assignments')).length;
  await page.getByLabel(/I approve this workflow/).check();
  await page.getByRole('button', { name: 'Approve and create the mission' }).click();
  await page.getByRole('link', { name: /Open the mission/ }).waitFor();
  const missions = await api('GET', '/assignments');
  check('approving created exactly one mission and started nothing', missions.length === missionsBefore + 1 && (await api('GET', `/assignments/${missions[0].id}/sessions`)).length === 0 && (await api('GET', `/assignments/${missions[0].id}/runs`)).length === 0);
  await page.getByRole('button', { name: 'Check the outcome' }).click();
  await page.getByLabel('Outcome').waitFor();
  check('the outcome check reports what is missing instead of marking anything verified', (await page.getByLabel('Outcome').innerText()).includes('Not verified'));
  await shot(page, '09-approved-and-outcome');
  const handoff = (await api('GET', '/handoffs')).find((h) => h.assignmentId === missions[0].id);
  check('a handoff was written from the mission', !!handoff);
  if (handoff) writeFileSync(join(out, 'handoff.md'), await api('GET', `/handoffs/${handoff.id}/export.md`));
  writeFileSync(join(out, 'prompt.md'), prompt);
  const proposalId = (await api('GET', `/projects/${project.id}/proposals`))[0].id;
  const exchange = await api('GET', `/proposals/${proposalId}/exchange.md`);
  writeFileSync(join(out, 'exchange-handoff.md'), exchange);
  check('the exchange handoff says what is unknown and asks for no credential', exchange.includes('nothing confirmed from a real exported file') && exchange.includes('Never store, ask for or log a password'), `${exchange.split('\n').length} lines`);

  // 8. The same on a phone.
  const phone = await open(390, 844);
  await phone.goto(`${base}/#/program/orbs`);
  // On a stage this small the orb is a backdrop and the inventory carries the same destinations.
  await phone.getByRole('toolbar', { name: 'Program view' }).waitFor();
  await phone.getByRole('region', { name: 'Program inspector' }).getByLabel('Program counts').waitFor();
  await fits(phone, 'phone orbs');
  await shot(phone, '10-phone-orbs');
  await phone.getByRole('toolbar', { name: 'Program view' }).getByRole('button', { name: 'Inventory' }).click();
  await shot(phone, '11-phone-inventory');
} catch (err) {
  if (page) await shot(page, 'failure').catch(() => {});
  check('the walk-through ran to the end', false, String(err.stack).split('\n').filter((l) => /program-demo|waiting for|locator/.test(l)).slice(0, 4).join(' | '));
} finally {
  await browser.close();
  stop();
}
const after = { head: git('rev-parse', 'HEAD'), status: git('status', '--porcelain') };
check('the repository was not changed: same HEAD and the same git status', after.head === before.head && after.status === before.status);
writeFileSync(join(out, 'results.json'), JSON.stringify(results, null, 2));
process.exit(results.every((r) => r.ok) ? 0 : 1);
