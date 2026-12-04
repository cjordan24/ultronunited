// Browser checks for the one-workspace layout (Phase 7.1), against the local Vercel stand-in with
// fixed GitHub data. Run from the repository root after `npm --prefix cloud run build`:
//   node cloud/scripts/browser-check.mjs
// Writes evidence/phase7_1-measurements.json and evidence/screenshots/phase7_1/. Exits 1 on any failure.
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium } from '@playwright/test';

const cloud = resolve('cloud');
const shots = resolve('evidence/screenshots/phase7_1');
mkdirSync(shots, { recursive: true });
const PUBLIC = 4411, LOCKED = 4412;

function serve(port, env) {
  const child = spawn('npx', ['tsx', join(cloud, 'scripts/local-vercel.ts'), cloud, String(port), '--fixture'], { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'inherit'] });
  return new Promise((ok) => child.stdout.on('data', (d) => String(d).includes('listening') && ok(child)));
}
const servers = await Promise.all([serve(PUBLIC, {}), serve(LOCKED, { MC_PASSCODE: 'check-passcode-123', GITHUB_TOKEN: 'fixture-token' })]);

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
  check((await p.locator('.rows li').count()) === 1, `${w}: Yours filter`);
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
writeFileSync('evidence/phase7_1-measurements.json', JSON.stringify(rows, null, 1));
const views = rows.filter((r) => r.view !== 'core-orb');
console.log(`views measured: ${views.length}; max document minus viewport: ${Math.max(...views.map((r) => r.docHeight - r.viewport))}px; max prose words in a view: ${Math.max(...views.map((r) => r.proseWords))}`);
console.log(failures.length ? `FAILED ${failures.length}:\n- ${failures.join('\n- ')}` : 'all checks passed');
process.exit(failures.length ? 1 : 0);
