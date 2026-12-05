// Browser checks for the one-workspace layout (Phase 7.1), against the local Vercel stand-in with
// fixed GitHub data. Run from the repository root after `npm --prefix cloud run build`:
//   node cloud/scripts/browser-check.mjs
// Writes evidence/phase7_1-measurements.json and evidence/screenshots/phase7_1/. Exits 1 on any failure.
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium } from '@playwright/test';

const cloud = resolve('cloud');
const PHASE = process.env.EVIDENCE_PHASE ?? 'phase7_1'; // where this run's measurements and screenshots go
const shots = resolve(`evidence/screenshots/${PHASE}`);
mkdirSync(shots, { recursive: true });
const PUBLIC = 4411, LOCKED = 4412;

function serve(port, env) {
  const child = spawn('npx', ['tsx', join(cloud, 'scripts/local-vercel.ts'), cloud, String(port), '--fixture'], { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'inherit'] });
  return new Promise((ok) => child.stdout.on('data', (d) => String(d).includes('listening') && ok(child)));
}
const servers = await Promise.all([serve(PUBLIC, {}), serve(LOCKED, { MC_PASSCODE: 'check-passcode-123', GITHUB_TOKEN: 'fixture-token' })]);

process.on('exit', () => servers.forEach((s) => s.kill())); // a crash must not leave the servers running
const failures = [];
const check = (ok, what) => { if (!ok) failures.push(what); };
const step = (s) => console.error(`· ${s}`);
const base = `http://127.0.0.1:${PUBLIC}`;
const SIZES = [[1440, 900], [1280, 720], [1024, 768], [390, 844], [412, 915], [320, 568], [844, 390]];
const VIEWS = ['#/', '#/repo/cjordan24/Cosmatomic', '#/repo/cjordan24/ultronunited/handoff/HANDOFF_PHASE7.md', '#/tools', '#/tool/mcp-playwright',
  '#/agents', '#/agent/regression-controller', '#/agent/regression-controller/file', '#/agent/new', '#/kits', '#/settings'];

const b = await chromium.launch();
const errors = [];
const page = async (w, h) => {
  const p = await b.newPage({ viewport: { width: w, height: h } });
  p.setDefaultTimeout(8000);
  p.on('pageerror', (e) => errors.push(`${w}x${h} ${e.message}`));
  p.on('console', (m) => m.type() === 'error' && errors.push(`${w}x${h} ${m.text()}`));
  return p;
};
const measure = (p) => p.evaluate(() => {
  const prose = [...document.querySelectorAll('p, small, .notice')].filter((e) => !e.closest('pre, .reader, [role=alert], .error') && e.offsetParent);
  return {
    docHeight: document.documentElement.scrollHeight, viewport: innerHeight, overflowX: document.documentElement.scrollWidth - innerWidth,
    inspectors: document.querySelectorAll('.inspector').length, canvases: document.querySelectorAll('canvas').length,
    navLandmarks: document.querySelectorAll('nav').length, backdrop: !!document.querySelector('.orb-stage.backdrop'),
    proseBlocks: prose.length, proseWords: prose.map((e) => e.innerText.trim()).join(' ').split(/\s+/).filter(Boolean).length,
    textInputs: [...document.querySelectorAll('input:not([type=checkbox]):not([type=file]):not([type=radio]), textarea')].filter((e) => e.offsetParent).length,
    title: document.querySelector('.inspector h1')?.textContent ?? '',
  };
});

// A. Every view at every size: the document never scrolls, one inspector, one canvas, no navigation bar.
const rows = [];
for (const [w, h] of SIZES) {
  const p = await page(w, h);
  for (const v of VIEWS) {
    await p.goto(`${base}/${v}`);
    await p.waitForSelector('.inspector h1');
    await p.waitForTimeout(v === '#/' ? 600 : 150);
    const m = await measure(p);
    rows.push({ size: `${w}x${h}`, view: v, ...m });
    check(m.docHeight <= m.viewport + 1, `${w}x${h} ${v}: document ${m.docHeight}px > ${m.viewport}px`);
    check(m.overflowX <= 1, `${w}x${h} ${v}: horizontal overflow ${m.overflowX}px`);
    check(m.inspectors === 1 && m.canvases === 1 && m.navLandmarks === 0, `${w}x${h} ${v}: ${m.inspectors} inspectors, ${m.canvases} canvases, ${m.navLandmarks} nav`);
    if (['1440x900', '390x844', '844x390'].includes(`${w}x${h}`)) await p.screenshot({ path: join(shots, `${w}x${h}-${v.replace(/^#\//, '').replace(/\W+/g, '-') || 'core'}.png`) });
  }
  // C. At the core on a large enough stage, every orb control is at least 44 px and the four stations show.
  await p.goto(`${base}/#/`);
  await p.waitForSelector('.inspector h1');
  const orb = await p.evaluate(() => ({
    backdrop: !!document.querySelector('.orb-stage.backdrop'),
    small: [...document.querySelectorAll('.orb-stage button, .stations button')].filter((e) => { const r = e.getBoundingClientRect(); return r.width < 44 || r.height < 44; }).length,
    stations: document.querySelectorAll('.stations button').length,
  }));
  rows.push({ size: `${w}x${h}`, view: 'core-orb', ...orb });
  if (!orb.backdrop) check(orb.small === 0 && orb.stations === 4, `${w}x${h}: ${orb.small} orb targets under 44px, ${orb.stations} stations`);
  else check(await p.locator('select.goto').isVisible(), `${w}x${h}: backdrop orb without Go to`);
  await p.close();
}

// B, D, E, F, G, I, J on desktop and phone.
for (const [w, h] of [[1440, 900], [390, 844]]) {
  const p = await page(w, h);
  const title = () => p.locator('.inspector h1').textContent();
  // Waits for the inspector to show `want`; navigation re-renders asynchronously.
  const isTitle = (want) => p.waitForFunction((t) => document.querySelector('.inspector h1')?.textContent === t, want, { timeout: 4000 }).then(() => true, () => false);
  await p.goto(`${base}/#/`);
  await p.waitForSelector('.inspector h1');
  // I. Needs attention is counted from the fixture: one PR (Cosmatomic) and one failed run (codestar).
  check(await p.waitForFunction(() => document.querySelector('.ws-head select')?.textContent.includes('need attention'), null, { timeout: 5000 }).then(() => true, () => false)
    && (await p.locator('.ws-head select').first().textContent()).includes('2 need attention'), `${w}: attention count`);

  step('B. The orb canvas' + (typeof w === 'undefined' ? '' : ' ' + w));
  // B. The orb canvas is the same element across every kind of navigation.
  await p.evaluate(() => { document.querySelector('canvas').dataset.mark = 'one'; });
  const orbOn = !(await p.evaluate(() => !!document.querySelector('.orb-stage.backdrop')));
  if (orbOn) {
    await p.getByRole('button', { name: /^Regression Controller,/ }).click();
    check(await isTitle('Regression Controller'), `${w}: orb node opens its agent`);
    // With an inspector open on a phone the orb becomes a backdrop (no stations); Go to carries navigation.
    await p.waitForTimeout(400); // the stage resize is observed after the inspector opens
    if (await p.evaluate(() => !document.querySelector('.orb-stage.backdrop'))) {
      await p.getByRole('button', { name: 'Discover', exact: true }).click();
      check(await isTitle('Discover'), `${w}: Discover station`);
    } else {
      check(await p.locator('select.goto').isVisible(), `${w}: backdrop orb without Go to`);
    }
  }
  await p.locator('select.goto').selectOption('agents');
  check(await isTitle('Bot farm'), `${w}: Go to Bot farm`);
  check(await p.evaluate(() => document.querySelector('canvas')?.dataset.mark === 'one'), `${w}: orb remounted`);

  step('D. The Phase 7.0' + (typeof w === 'undefined' ? '' : ' ' + w));
  // D. The Phase 7.0 addresses resolve to the matching inspector.
  for (const [old, want] of [['#/home', 'Monitor'], ['#/discover', 'Discover'], ['#/agents', 'Bot farm'], ['#/new', 'New project'], ['#/settings', 'Settings']]) {
    await p.goto(`${base}/${old}`);
    await p.waitForSelector('.inspector h1');
    check(await isTitle(want), `${w}: ${old} opened ${await title()}`);
  }

  step('E. Save a tool' + (typeof w === 'undefined' ? '' : ' ' + w));
  // E. Save a tool, start a kit from it, fill the brief, export one prompt with the expected files.
  await p.goto(`${base}/#/tool/mcp-playwright`);
  await p.getByRole('button', { name: '☆ Save' }).click();
  await p.goto(`${base}/#/tools`);
  await p.getByRole('button', { name: 'New project with 1 saved' }).click();
  await p.getByLabel('Name').fill('Check project');
  await p.getByLabel('Goal').fill('Exercise the kit flow.');
  await p.getByLabel('Acceptance criteria').fill('It exports');
  await p.getByRole('link', { name: /Tools →/ }).click();
  await p.locator('.picks').waitFor();
  check(await p.getByRole('button', { name: '✓ 1', exact: true }).isVisible(), `${w}: saved tool preselected`);
  await p.getByRole('link', { name: /Agents →/ }).click();
  await p.locator('.picks').waitFor();
  await p.waitForTimeout(200);
  check((await p.locator('.orb-node.dim').count()) > 0 || (await p.evaluate(() => !!document.querySelector('.orb-stage.backdrop'))), `${w}: kit agents not lit on the orb`);
  await p.getByRole('link', { name: /Export →/ }).click();
  await p.locator('.rows .file code').first().waitFor();
  const files = await p.locator('.rows .file code').allTextContents();
  check(JSON.stringify(files) === JSON.stringify(['CLAUDE.md', 'BRIEF.md', '.mcp.json', '.claude/agents/project-manager.md', '.claude/agents/regression-controller.md', '.claude/agents/scope-controller.md']), `${w}: kit files ${files}`);
  check(await p.getByRole('button', { name: 'Copy Claude Code prompt' }).isVisible(), `${w}: copy prompt button`);
  check((await p.locator('p.warn').count()) === 0, `${w}: export says something is missing`);
  await p.screenshot({ path: join(shots, `${w}x${h}-kit-export.png`) });
  const m = await measure(p);
  check(m.docHeight <= m.viewport + 1, `${w}: kit export document ${m.docHeight}`);
  await p.reload();
  await p.waitForSelector('.inspector h1');
  check(await isTitle('Check project'), `${w}: kit not kept after reload`);

  step('F. Duplicate' + (typeof w === 'undefined' ? '' : ' ' + w));
  // F. Duplicate a standard agent, rename it, save it.
  await p.goto(`${base}/#/agent/regression-controller`);
  await p.locator('summary', { hasText: 'More' }).click();
  await p.getByRole('button', { name: 'Duplicate' }).click();
  await p.getByLabel('Title').fill('Fast regression');
  await p.getByRole('button', { name: 'Save' }).click();
  await p.waitForTimeout(100);
  check(await isTitle('Fast regression'), `${w}: duplicate saved (${await title()})`);
  await p.goto(`${base}/#/agents`);
  await p.getByRole('button', { name: 'Yours' }).click();
  check((await p.locator('.bots li').count()) === 1, `${w}: Yours filter`);
  await p.screenshot({ path: join(shots, `${w}x${h}-agents-yours.png`) });

  step('G. A handoff' + (typeof w === 'undefined' ? '' : ' ' + w));
  // G. A handoff opens from the repository inspector and scrolls only inside the inspector.
  await p.goto(`${base}/#/repo/cjordan24/ultronunited`);
  await p.getByRole('link', { name: 'HANDOFF_PHASE7.md' }).click();
  await p.waitForSelector('pre.reader');
  const scroll = await p.evaluate(() => { const b = document.querySelector('.inspector-body'); return { inner: b.scrollHeight > b.clientHeight, doc: document.documentElement.scrollHeight - innerHeight }; });
  check(scroll.inner && scroll.doc <= 1, `${w}: handoff reader scroll ${JSON.stringify(scroll)}`);
  await p.close();
}

step('K. Agent orbs (Phase 7.2)');
// K. The Bot Farm is a grid of orbs, one per agent, and the same orbs pick a kit's team.
const STANDARD = ['Project Manager', 'UI/UX Director', 'Regression Controller', 'Software Architect', 'Visual Documentation Agent', 'Project Historian', 'Resource Controller', 'Scope Controller', 'Integration and Release Manager'];
const seeded = {
  agents: [{ id: 'api-tester', title: 'API Tester', description: 'Checks the API against its tests and records failures.', purpose: 'Run the API tests.', tools: ['Read'], readOnly: true, model: 'haiku', activation: [], responsibilities: ['Run the tests', 'Record failing tests and evidence'], exclusions: [], reportFormat: [], completionCriteria: [], deterministicFirst: null }],
  kits: [{ id: 'kit-orbs', name: 'Orb kit', goal: 'g', stack: '', repo: '', firstPhase: '', rules: [], acceptance: ['a'], toolIds: [], agentIds: ['project-manager', 'regression-controller', 'scope-controller'], createdAt: '2026-12-04T00:00:00Z', updatedAt: '2026-12-04T00:00:00Z' }],
  savedTools: [],
};
const orbMeasure = (p) => p.evaluate(() => {
  const body = document.querySelector('.inspector-body');
  const tiles = [...document.querySelectorAll('.bots .bot')];
  const grid = document.querySelector('.bots');
  return {
    bodyOverflow: body.scrollHeight - body.clientHeight, docOverflow: document.documentElement.scrollHeight - innerHeight,
    tiles: tiles.length, small: tiles.filter((t) => { const r = t.getBoundingClientRect(); return r.width < 44 || r.height < 44; }).length,
    clipped: tiles.filter((t) => { const r = t.getBoundingClientRect(), g = body.getBoundingClientRect(); return r.bottom > g.bottom + 1 || r.right > g.right + 1; }).length,
    orb: grid ? getComputedStyle(grid).getPropertyValue('--orb') : '', canvases: document.querySelectorAll('canvas').length,
  };
});
for (const [w, h] of SIZES) {
  const p = await page(w, h);
  await p.addInitScript((s) => localStorage.setItem('mc-cloud/v1', JSON.stringify(s)), seeded);
  for (const v of ['#/agents', '#/kit/kit-orbs/agents']) {
    await p.goto(`${base}/${v}`);
    await p.waitForSelector('.bots .bot');
    await p.waitForTimeout(350);
    const m = await orbMeasure(p);
    rows.push({ size: `${w}x${h}`, view: `orbs ${v}`, ...m });
    check(m.tiles >= 1 && m.tiles <= 9, `${w}x${h} ${v}: ${m.tiles} tiles on a page`);
    check(m.small === 0, `${w}x${h} ${v}: ${m.small} orb tiles under 44px`);
    check(m.clipped === 0, `${w}x${h} ${v}: ${m.clipped} tiles outside the inspector`);
    check(m.bodyOverflow <= 1 && m.docOverflow <= 1, `${w}x${h} ${v}: inspector overflows by ${m.bodyOverflow}px, document by ${m.docOverflow}px`);
    check(m.canvases === 1, `${w}x${h} ${v}: ${m.canvases} canvases`);
    if (v === '#/agents' && ['1440x900', '390x844'].includes(`${w}x${h}`)) check(m.tiles === 9, `${w}x${h}: expected 3 x 3, got ${m.tiles}`);
  }
  // The agent inspector carries a larger version of the same orb and still doesn't scroll.
  await p.goto(`${base}/#/agent/regression-controller`);
  await p.waitForSelector('.agent-hero .agent-orb');
  const big = await p.evaluate(() => { const o = document.querySelector('.agent-hero .agent-orb').getBoundingClientRect(), b = document.querySelector('.inspector-body'); return { size: Math.round(o.width), over: b.scrollHeight - b.clientHeight }; });
  check(big.size >= 64 && big.over <= 1, `${w}x${h}: agent inspector orb ${big.size}px, overflow ${big.over}px`);
  await p.close();
}
for (const [w, h] of [[1440, 900], [390, 844]]) {
  const p = await page(w, h);
  await p.addInitScript((s) => localStorage.setItem('mc-cloud/v1', JSON.stringify(s)), seeded);
  const isTitle = (want) => p.waitForFunction((t) => document.querySelector('.inspector h1')?.textContent === t, want, { timeout: 4000 }).then(() => true, () => false);
  // Every agent is reachable through the grid's pages, with its name under its orb; clicking one opens its inspector.
  await p.goto(`${base}/#/agents`);
  await p.waitForSelector('.bots .bot');
  const seen = new Set();
  for (let i = 0; i < 4; i++) {
    for (const n of await p.locator('.bots .bot-name').allTextContents()) seen.add(n);
    const next = p.getByRole('button', { name: 'Next page' });
    if (!(await next.count()) || (await next.isDisabled())) break;
    await next.click();
  }
  check(STANDARD.every((n) => seen.has(n)) && seen.has('API Tester'), `${w}: agents in the grid: ${[...seen].join(', ')}`);
  await p.getByRole('button', { name: 'Previous page' }).click().catch(() => undefined);
  await p.getByRole('button', { name: 'Standard' }).click();
  check((await p.locator('.bots li').count()) === 9, `${w}: Standard filter shows ${await p.locator('.bots li').count()}`);
  await p.getByRole('link', { name: 'Software Architect' }).click();
  check(await isTitle('Software Architect'), `${w}: tile opens the agent inspector`);
  check((await p.locator('.agent-hero .agent-orb[data-kind="framework"]').count()) === 1, `${w}: inspector orb kind`);
  // The custom agent takes the structure its own wording fits (tests and evidence: scanning rings).
  await p.goto(`${base}/#/agent/api-tester`);
  await p.waitForSelector('.agent-hero .agent-orb');
  check((await p.locator('.agent-hero .agent-orb').getAttribute('data-kind')) === 'scan', `${w}: custom agent kind`);
  // Existing actions still work from the inspector: copy file, download, duplicate, edit, delete.
  await p.locator('summary', { hasText: 'More' }).click();
  for (const name of ['View file', 'Duplicate', 'Edit', 'Delete']) check(await p.getByRole(name === 'View file' ? 'link' : name === 'Edit' ? 'link' : 'button', { name }).isVisible(), `${w}: ${name} available`);
  check(await p.getByRole('button', { name: 'Copy file' }).isVisible() && await p.getByRole('button', { name: 'Download' }).isVisible(), `${w}: copy and download`);
  // Bot Farm export and import are still there.
  await p.goto(`${base}/#/agents`);
  check(await p.getByRole('button', { name: 'Export' }).isVisible() && await p.getByRole('button', { name: 'Import' }).isVisible() && await p.getByRole('link', { name: 'New agent' }).isVisible(), `${w}: new, export, import`);
  // The kit's Agents step: the team is lit, the rest soft, and a tile toggles an agent.
  await p.goto(`${base}/#/kit/kit-orbs/agents`);
  await p.waitForSelector('.bots .bot');
  const picked = () => p.evaluate(() => ({ on: document.querySelectorAll('.bots .bot[aria-pressed="true"]').length, marks: document.querySelectorAll('.bot-check').length, lit: document.querySelectorAll('.agent-orb[data-state="selected"]').length }));
  const before = await picked();
  check(before.on === 3 && before.marks === 3 && before.lit === 3, `${w}: selected tiles ${JSON.stringify(before)}`);
  await p.locator('.bots .bot', { hasText: 'UI/UX Director' }).click();
  await p.waitForTimeout(150);
  const after = await picked();
  check(after.on === 4 && after.marks === 4, `${w}: toggling a tile ${JSON.stringify(after)}`);
  const saved = await p.evaluate(() => JSON.parse(localStorage.getItem('mc-cloud/v1')).kits[0].agentIds);
  check(saved.length === 4 && saved.includes('ui-ux-director'), `${w}: kit agents kept ${saved}`);
  await p.getByRole('link', { name: /Export →/ }).click();
  await p.locator('.rows .file code').first().waitFor();
  const files = await p.locator('.rows .file code').allTextContents();
  check(files.includes('.claude/agents/ui-ux-director.md') && files.includes('CLAUDE.md') && await p.getByRole('button', { name: 'Copy Claude Code prompt' }).isVisible(), `${w}: kit export ${files}`);
  await p.close();
}
{
  // Reduced motion stops every orb animation.
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  const p = await ctx.newPage();
  await p.goto(`${base}/#/agents`);
  await p.waitForSelector('.bots .bot');
  const names = await p.evaluate(() => [...new Set([...document.querySelectorAll('.agent-orb *')].map((e) => getComputedStyle(e).animationName))]);
  check(names.length === 1 && names[0] === 'none', `reduced motion: animations ${names}`);
  await ctx.close();
}
{
  const p = await page(1440, 900);
  await p.goto(`${base}/#/agents`);
  await p.waitForSelector('.bots .bot');
  const names = await p.evaluate(() => [...new Set([...document.querySelectorAll('.agent-orb *')].map((e) => getComputedStyle(e).animationName))].filter((n) => n !== 'none'));
  check(names.length > 0, 'motion on: no orb animation runs');
  await p.close();
}

step('H. With a passcode');
// H. With a passcode set, the monitor asks for it; a wrong one is refused; the right one shows the rows.
{
  const p = await page(1440, 900);
  const before = errors.length;
  await p.goto(`http://127.0.0.1:${LOCKED}/#/`);
  await p.waitForSelector('.inspector h1');
  check((await p.locator('.inspector h1').textContent()) === 'Sign in', 'locked: sign-in shown');
  await p.screenshot({ path: join(shots, '1440x900-sign-in.png') });
  await p.getByLabel('Passcode').fill('wrong');
  await p.getByRole('button', { name: 'Sign in' }).click();
  await p.getByText('Wrong passcode.').waitFor();
  await p.getByLabel('Passcode').fill('check-passcode-123');
  await p.getByRole('button', { name: 'Sign in' }).click();
  await p.waitForSelector('.rows a');
  check((await p.locator('.rows li').count()) === 3, 'locked: rows after sign-in');
  const extra = errors.splice(before);
  check(extra.every((e) => /401 \(Unauthorized\)/.test(e)) && extra.length <= 1, `locked: unexpected errors ${extra.join(' | ')}`);
  check(await p.getByText('Signed in').isVisible(), 'locked: signed-in badge');
  await p.close();
}

await b.close();
for (const s of servers) s.kill();
check(errors.length === 0, `console errors: ${errors.join(' | ')}`);
writeFileSync(`evidence/${PHASE}-measurements.json`, JSON.stringify(rows, null, 1));
const views = rows.filter((r) => r.view !== 'core-orb' && !String(r.view).startsWith('orbs '));
console.log(`views measured: ${views.length}; max document minus viewport: ${Math.max(...views.map((r) => r.docHeight - r.viewport))}px; max prose words in a view: ${Math.max(...views.map((r) => r.proseWords))}`);
console.log(failures.length ? `FAILED ${failures.length}:\n- ${failures.join('\n- ')}` : 'all checks passed');
process.exit(failures.length ? 1 : 0);
