// Program intelligence: the incremental scan, the user's sheets, the rule-based recommendations, proposals kept apart from
// the program, the workflow and its team, the approval gate, and the outcome check. Real server, real SQLite file, real Git
// repository, no model. Reading and planning must leave the managed repository byte-identical.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../server/app.ts';

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'mc-prog-')));
const repo = join(tmp, 'sample-repo');
let app: ReturnType<typeof createApp>;
let base = '';
let pid = '';

async function api(method: string, path: string, body?: unknown) {
  const res = await fetch(base + path, { method, headers: body === undefined ? undefined : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json: any;
  try { json = JSON.parse(text); } catch { /* a text export */ }
  return { status: res.status, json, text };
}
const write = (rel: string, text: string) => { mkdirSync(join(repo, rel, '..'), { recursive: true }); writeFileSync(join(repo, rel), text); };
const commit = (msg: string) => { execFileSync('git', ['-C', repo, 'add', '-A']); execFileSync('git', ['-C', repo, '-c', 'user.name=Sample', '-c', 'user.email=sample@example.invalid', 'commit', '-q', '-m', msg]); };
// Every file and every byte of it, .git included: reading and planning must not change any of it.
function hashTree(dir: string): string {
  const h = createHash('sha1');
  const walk = (d: string) => { for (const name of readdirSync(d).sort()) { const p = join(d, name); if (statSync(p).isDirectory()) walk(p); else h.update(p).update(readFileSync(p)); } };
  walk(dir);
  return h.digest('hex');
}
const graph = async () => (await api('GET', `/api/projects/${pid}/program`)).json;
const node = async (key: string) => (await graph()).nodes.find((n: any) => n.key === key);

beforeAll(async () => {
  write('package.json', JSON.stringify({ name: 'sample', scripts: { test: 'vitest run', 'test:e2e': 'playwright test' }, devDependencies: { vitest: '1' } }));
  // A screen with labelled controls, two more that repeat one of them, and a crowded one.
  write('src/ui/Panel.tsx', `// The report panel: shows the latest report and lets the user export it.\nexport function Panel() {\n  return (<div><button>Export report</button><button>Refresh</button><button aria-label="Close panel">x</button></div>);\n}\n`);
  write('src/ui/Toolbar.tsx', `export function Toolbar() {\n  return (<nav><button>Export report</button><button>Share</button></nav>);\n}\n`);
  write('src/ui/Menu.tsx', `export function Menu() {\n  return (<menu><button>Export report</button></menu>);\n}\n`);
  write('src/ui/Crowded.tsx', `export function Crowded() {\n  return (<div>${Array.from({ length: 15 }, (_, i) => `<button>Action number ${'abcdefghijklmno'[i]}x</button>`).join('')}</div>);\n}\n`);
  // A server file with a route table in this project's own style.
  write('src/api/routes.ts', `// The HTTP routes.\nimport { analyse } from '../core/vision.ts';\nconst routes = [\n  ['GET', /^\\/api\\/reports$/, () => analyse()],\n  ['POST', new RegExp(\`^/api/reports/\${ID}$\`), () => 1],\n];\nexport function listRoutes() { return routes; }\n`);
  // Two modules that import each other, and one name exported twice.
  write('src/core/vision.ts', `// Reads an image and returns what is in it.\nexport function analyse() { return 1; }\nexport function normalizeLabels() { return []; }\n`);
  write('src/core/shots.ts', `import { listRoutes } from '../api/routes.ts';\n// Plans camera shots.\nexport function planShots() { return listRoutes(); }\nexport function normalizeLabels() { return []; }\n`);
  write('src/legacy/vision.old.ts', `export function oldAnalyse() { return 0; }\n`);
  // A lower layer that reaches up into the application.
  write('src/shared/types.ts', `import { Panel } from '../ui/Panel.tsx';\nexport const shared = Panel;\n`);
  write('src/ui/load.ts', `export const a = () => fetch('/api/reports');\n`);
  write('tests/unit/vision.test.ts', `import { analyse } from '../../src/core/vision.ts';\nanalyse();\n`);
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  commit('Initial');
  app = createApp({ dbFile: join(tmp, 'data', 'mc.db'), llm: null });
  await new Promise<void>((r) => app.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
  pid = (await api('POST', '/api/projects', { name: 'Sample', path: repo })).json.id;
});
afterAll(async () => {
  await new Promise((r) => app.server.close(r));
  app.db.close();
  rmSync(tmp, { recursive: true, force: true });
});

describe('the scan', () => {
  it('finds modules, functions, screens and services, from the source, and changes nothing in the repository', async () => {
    const before = hashTree(repo);
    expect((await graph()).nodes).toEqual([]); // nothing until it is asked for
    const r = (await api('POST', `/api/projects/${pid}/program/refresh`)).json;
    expect(r).toMatchObject({ read: 11, reused: 0, added: 11, changed: 0, removed: 0, truncated: false });
    const g = await graph();
    const kinds = (k: string) => g.nodes.filter((n: any) => n.kind === k).map((n: any) => n.key);
    expect(kinds('module')).toEqual(expect.arrayContaining(['module:src/ui', 'module:src/core', 'module:src/api', 'module:tests/unit']));
    expect(kinds('function')).toEqual(expect.arrayContaining(['fn:src/core/vision.ts#analyse', 'fn:src/ui/Panel.tsx#Panel']));
    expect(kinds('ui')).toEqual(expect.arrayContaining(['ui:src/ui/Panel.tsx', 'ui:src/ui/Toolbar.tsx']));
    // Controls and routes are read from the source, and an aria-label counts.
    expect((await node('ui:src/ui/Panel.tsx')).surface).toEqual(expect.arrayContaining(['Export report', 'Refresh', 'Close panel']));
    expect((await node('service:src/api/routes.ts')).surface).toEqual(expect.arrayContaining(['GET /api/reports', 'POST /api/reports/:id']));
    // The file's own opening comment is the derived purpose, kept apart from anything the user writes.
    expect(await node('ui:src/ui/Panel.tsx')).toMatchObject({ derivedPurpose: expect.stringContaining('report panel'), purpose: '', status: 'untested', origin: 'scan' });
    expect(hashTree(repo)).toBe(before);
  });

  it('relates modules by their real imports and links tests to what they import', async () => {
    const g = await graph();
    expect(g.edges).toEqual(expect.arrayContaining([expect.objectContaining({ from: 'module:src/api', to: 'module:src/core', evidence: 'src/api/routes.ts imports src/core/vision.ts' })]));
    expect((await node('module:src/core')).usedBy).toContain('module:tests/unit');
    expect((await node('fn:src/core/vision.ts#analyse')).tests).toEqual([{ file: 'tests/unit/vision.test.ts', by: 'import' }]);
    expect((await node('fn:src/core/vision.ts#analyse')).usedBy).toEqual(expect.arrayContaining(['src/api/routes.ts']));
  });

  it('reads only what changed, and keeps the user\'s sheet through a refresh', async () => {
    const id = (await node('fn:src/core/vision.ts#analyse')).id;
    const sheet = await api('PATCH', `/api/program/nodes/${id}`, { purpose: 'Finds the objects in a photo.', desired: 'Return boxes in image coordinates', priority: 'high', issues: ['Slow on large images'], improvements: ['Cache by image hash'] });
    expect(sheet.json).toMatchObject({ purpose: 'Finds the objects in a photo.', priority: 'high', issues: [{ text: 'Slow on large images', source: 'user' }] });
    expect((await api('POST', `/api/projects/${pid}/program/refresh`)).json).toMatchObject({ read: 0, reused: 11, added: 0, changed: 0, removed: 0 });
    write('src/core/vision.ts', `// Reads an image and returns what is in it.\nexport function analyse() { return 2; }\nexport function normalizeLabels() { return []; }\nexport function detectEdges() { return 0; }\n`);
    const r = (await api('POST', `/api/projects/${pid}/program/refresh`)).json;
    expect(r).toMatchObject({ read: 1, reused: 10, changed: 1, added: 0, removed: 0, changedFiles: ['src/core/vision.ts'] });
    expect(await node('fn:src/core/vision.ts#detectEdges')).toMatchObject({ status: 'untested' });
    expect(await node('fn:src/core/vision.ts#analyse')).toMatchObject({ purpose: 'Finds the objects in a photo.', desired: 'Return boxes in image coordinates', priority: 'high', improvements: ['Cache by image hash'] });
  });

  it('keeps a sheet when its source goes, as not found in the source, and drops one with nothing in it', async () => {
    write('src/core/vision.ts', `// Reads an image and returns what is in it.\nexport function normalizeLabels() { return []; }\nexport function detectEdges() { return 0; }\n`);
    const r = (await api('POST', `/api/projects/${pid}/program/refresh`)).json;
    expect(r.changed).toBe(1);
    expect(await node('fn:src/core/vision.ts#analyse')).toMatchObject({ present: false, purpose: 'Finds the objects in a photo.' });
    write('src/core/vision.ts', `// Reads an image and returns what is in it.\nexport function analyse() { return 2; }\nexport function normalizeLabels() { return []; }\nexport function detectEdges() { return 0; }\n`);
    await api('POST', `/api/projects/${pid}/program/refresh`);
    expect(await node('fn:src/core/vision.ts#analyse')).toMatchObject({ present: true, purpose: 'Finds the objects in a photo.' });
  });
});

describe('sheets and what counts as verified', () => {
  it('will not mark something verified without saying what shows it', async () => {
    const id = (await node('ui:src/ui/Toolbar.tsx')).id;
    expect((await api('PATCH', `/api/program/nodes/${id}`, { status: 'verified' })).status).toBe(400);
    const ok = await api('PATCH', `/api/program/nodes/${id}`, { status: 'verified', evidence: 'Opened it and pressed Share: the dialog opens.' });
    expect(ok.json).toMatchObject({ status: 'verified', evidence: expect.stringContaining('Share') });
    expect(ok.json.verifiedAt).toBeTruthy();
    // Something found in the source is never "planned", and its name and files come from the source.
    expect((await api('PATCH', `/api/program/nodes/${id}`, { status: 'planned' })).status).toBe(400);
    expect((await api('PATCH', `/api/program/nodes/${id}`, { name: 'Renamed' })).status).toBe(400);
  });

  it('drops a verified node back to untested when its source changes, and says why', async () => {
    write('src/ui/Toolbar.tsx', `export function Toolbar() {\n  return (<nav><button>Export report</button><button>Share</button><button>Print</button></nav>);\n}\n`);
    await api('POST', `/api/projects/${pid}/program/refresh`);
    expect(await node('ui:src/ui/Toolbar.tsx')).toMatchObject({ status: 'untested', verifiedAt: null, evidence: expect.stringContaining('its source has changed since') });
  });

  it('holds planned nodes the source does not have, apart from the scan', async () => {
    const made = await api('POST', `/api/projects/${pid}/program/nodes`, { name: 'CamPlot', kind: 'module', purpose: 'Plots cameras from a photo.', files: ['src/camplot/plot.ts'] });
    expect(made.json).toMatchObject({ status: 'planned', origin: 'user', key: expect.stringMatching(/^planned:/) });
    await api('POST', `/api/projects/${pid}/program/refresh`);
    expect(await node(made.json.key)).toMatchObject({ status: 'planned', present: true });
    expect((await api('PATCH', `/api/program/nodes/${made.json.id}`, { files: ['src/camplot/plot.ts', 'src/camplot/index.ts'], name: 'CamPlot module' })).json).toMatchObject({ name: 'CamPlot module' });
    // A scanned node cannot be deleted by hand; a planned one can.
    expect((await api('DELETE', `/api/program/nodes/${(await node('ui:src/ui/Panel.tsx')).id}`)).status).toBe(400);
  });
});

describe('recommendations', () => {
  let recs: any[] = [];
  it('are candidates from fixed rules, each with its evidence', async () => {
    recs = (await api('POST', `/api/projects/${pid}/program/analyse`, {})).json.recommendations;
    const rule = (r: string) => recs.filter((x) => x.rule === r);
    expect(rule('same-export').map((x) => x.title)).toContain('“normalizeLabels” is exported by 2 files');
    expect(rule('similar-name')).toHaveLength(1);
    expect(rule('import-cycle')[0]).toMatchObject({ category: 'architecture', suggested: 'improve', targetKeys: ['module:src/api', 'module:src/core'] });
    expect(rule('inverted-layer').map((x) => x.title)).toEqual(['src/core imports from src/api', 'src/shared imports from src/ui']);
    expect(rule('repeated-control')[0]).toMatchObject({ category: 'ui-clutter', title: '“Export report” appears on 3 screens', suggested: 'consolidate' });
    expect(rule('crowded-screen')[0].title).toBe('Crowded shows 15 labelled controls');
    expect(rule('no-importer').map((x) => x.title)).toContain('Nothing imports src/legacy/vision.old.ts');
    for (const r of recs) { expect(r.evidence.length).toBeGreaterThan(20); expect(r.id).toMatch(/^[0-9a-f]{12}$/); expect(r.targetKeys.length).toBeGreaterThan(0); }
    expect(recs.map((r) => r.id)).toEqual((await api('POST', `/api/projects/${pid}/program/analyse`, {})).json.recommendations.map((r: any) => r.id)); // stable
  });

  it('look only at the selection when there is one', async () => {
    const some = (await api('POST', `/api/projects/${pid}/program/analyse`, { keys: ['ui:src/ui/Crowded.tsx'] })).json.recommendations;
    // The screen itself, and nothing about other files or modules. (Nothing imports it, which is also worth a look.)
    expect(some.map((r: any) => r.rule)).toEqual(['crowded-screen', 'no-importer']);
    expect(some.every((r: any) => r.targetKeys.length === 1 && r.targetKeys[0] === 'ui:src/ui/Crowded.tsx')).toBe(true);
    const module = (await api('POST', `/api/projects/${pid}/program/analyse`, { keys: ['module:src/core'] })).json.recommendations;
    expect(module.map((r: any) => r.rule)).toEqual(expect.arrayContaining(['import-cycle', 'inverted-layer']));
  });

  it('make one proposal each, tagged as Mission Control\'s, and never twice', async () => {
    const r = recs.find((x) => x.rule === 'import-cycle');
    const body = { kind: r.suggested, title: r.title, targets: r.targetKeys, origin: 'mission-control', evidence: [r.evidence], basis: r.id };
    const a = await api('POST', `/api/projects/${pid}/proposals`, body);
    const b = await api('POST', `/api/projects/${pid}/proposals`, body);
    expect(a.json).toMatchObject({ status: 'draft', origin: 'mission-control', basis: r.id });
    expect(b.json.id).toBe(a.json.id);
    expect((await api('POST', `/api/projects/${pid}/program/analyse`, {})).json.recommendations.find((x: any) => x.id === r.id).proposalId).toBe(a.json.id);
  });
});

describe('proposals stay apart from the program until they are approved', () => {
  const missions = async () => (await api('GET', '/api/assignments')).json.length;
  let consolidate: any;

  it('are checked: what they name must be in the program, and each kind needs what it needs', async () => {
    const t = ['fn:src/core/vision.ts#normalizeLabels', 'fn:src/core/shots.ts#normalizeLabels'];
    expect((await api('POST', `/api/projects/${pid}/proposals`, { kind: 'remove', title: 'x', targets: ['fn:nope.ts#x'] })).status).toBe(400);
    expect((await api('POST', `/api/projects/${pid}/proposals`, { kind: 'remove', title: 'x' })).status).toBe(400);
    expect((await api('POST', `/api/projects/${pid}/proposals`, { kind: 'consolidate', title: 'x', targets: [t[0]] })).status).toBe(400);
    expect((await api('POST', `/api/projects/${pid}/proposals`, { kind: 'replace', title: 'x', targets: [t[0]] })).status).toBe(400);
    expect((await api('POST', `/api/projects/${pid}/proposals`, { kind: 'add', title: 'x' })).status).toBe(400);
    consolidate = (await api('POST', `/api/projects/${pid}/proposals`, { kind: 'consolidate', title: 'One normalizeLabels', rationale: 'Two copies drift apart.', targets: t })).json;
    expect(consolidate).toMatchObject({ status: 'draft', origin: 'user', workflow: null, assignmentId: null });
  });

  it('change no node, no mission and no file while they are only proposals', async () => {
    const before = { tree: hashTree(repo), nodes: JSON.stringify((await graph()).nodes), missions: await missions() };
    await api('PATCH', `/api/proposals/${consolidate.id}`, { title: 'One normalizeLabels, kept in core', priority: 'medium' });
    const w = await api('POST', `/api/proposals/${consolidate.id}/workflow`);
    expect(w.json.proposal.status).toBe('planned');
    await api('GET', `/api/proposals/${consolidate.id}/plan`);
    await api('GET', `/api/proposals/${consolidate.id}/prompt.md`);
    expect({ tree: hashTree(repo), nodes: JSON.stringify((await graph()).nodes), missions: await missions() }).toEqual(before);
  });

  it('become an ordered workflow with files, protected behaviour, tests and acceptance criteria', async () => {
    const p = (await api('GET', `/api/projects/${pid}/proposals`)).json.find((x: any) => x.id === consolidate.id);
    const w = p.workflow;
    expect(w.tasks.map((t: any) => t.id)).toEqual(['t1', 't2', 't3', 't4']);
    expect(w.tasks[0].title).toContain('merge the behaviour of normalizeLabels into it');
    expect(w.tasks[1].dependsOn).toEqual(['t1']);
    expect(w.tasks[3].title).toMatch(/^Add tests for/);
    expect(w.tests[0]).toMatchObject({ command: 'npm test' });
    expect(w.acceptance).toEqual(expect.arrayContaining(['No import of normalizeLabels, normalizeLabels remains in the program', '`npm test` exits with status 0 and the run is recorded', 'Only the files listed in the tasks changed']));
    expect(w.exclusions).toContain('Adding a dependency, framework or build step');
  });

  it('is edited like any list, and a workflow that cannot be carried out is refused', async () => {
    const w = (await api('GET', `/api/projects/${pid}/proposals`)).json.find((x: any) => x.id === consolidate.id).workflow;
    const loop = { ...w, tasks: w.tasks.map((t: any) => (t.id === 't1' ? { ...t, dependsOn: ['t2'] } : t)) };
    expect((await api('PATCH', `/api/proposals/${consolidate.id}`, { workflow: loop })).status).toBe(400);
    const gone = { ...w, tasks: w.tasks.map((t: any) => (t.id === 't2' ? { ...t, dependsOn: ['t9'] } : t)) };
    expect((await api('PATCH', `/api/proposals/${consolidate.id}`, { workflow: gone })).status).toBe(400);
    const edited = { ...w, tasks: w.tasks.map((t: any) => (t.id === 't3' ? { ...t, title: 'Delete the second copy' } : t)) };
    expect((await api('PATCH', `/api/proposals/${consolidate.id}`, { workflow: edited })).json.workflow.tasks[2].title).toBe('Delete the second copy');
  });

  it('recommends the smallest team, and shows what runs together and what waits', async () => {
    const ui = (await api('POST', `/api/projects/${pid}/proposals`, { kind: 'improve', title: 'Declutter the crowded screen', rationale: 'Fifteen buttons is too many.', targets: ['ui:src/ui/Crowded.tsx'] })).json;
    await api('POST', `/api/proposals/${ui.id}/workflow`);
    const plan = (await api('GET', `/api/proposals/${ui.id}/plan`)).json;
    // One UI task: a frontend specialist, and the Regression Controller to run the tests. No test writer: no test imports the screen.
    expect(plan.profile).toBe('economy');
    expect(plan.tasks).toHaveLength(1);
    expect(plan.tasks[0]).toMatchObject({ agent: { kind: 'specialist', title: 'Frontend Implementer' }, level: 0, waitsFor: [] });
    expect(plan.team.map((m: any) => m.agentId)).toEqual(expect.arrayContaining(['regression-controller']));

    const two = (await api('POST', `/api/projects/${pid}/proposals`, { kind: 'improve', title: 'Tidy the two screens', rationale: 'Both are noisy.', targets: ['ui:src/ui/Crowded.tsx', 'ui:src/ui/Menu.tsx', 'service:src/api/routes.ts'] })).json;
    await api('POST', `/api/proposals/${two.id}/workflow`);
    const p2 = (await api('GET', `/api/proposals/${two.id}/plan`)).json;
    const by = Object.fromEntries(p2.tasks.map((t: any) => [t.files[0], t]));
    // Different files and different agents can run side by side; two tasks for the same agent cannot.
    expect(by['src/api/routes.ts'].agent.title).toBe('Backend Implementer');
    expect(by['src/ui/Crowded.tsx'].level).toBe(0);
    expect(by['src/api/routes.ts'].level).toBe(0);
    expect(by['src/ui/Menu.tsx']).toMatchObject({ level: 1, waitsFor: [by['src/ui/Crowded.tsx'].id] });
    expect(p2.levels[0]).toHaveLength(2);
  });
});

describe('approval creates the mission, and nothing before it does', () => {
  let proposal: any;
  it('needs an explicit approval in the request', async () => {
    proposal = (await api('POST', `/api/projects/${pid}/proposals`, { kind: 'replace', title: 'Replace the old vision with CamPlot', rationale: 'CamPlot plots from the same analysis.', targets: ['fn:src/core/vision.ts#detectEdges'], newName: 'CamPlot', files: ['src/camplot/plot.ts'] })).json;
    expect((await api('POST', `/api/proposals/${proposal.id}/approve`, { approved: true })).status).toBe(409); // no workflow yet
    await api('POST', `/api/proposals/${proposal.id}/workflow`);
    const before = (await api('GET', '/api/assignments')).json.length;
    expect((await api('POST', `/api/proposals/${proposal.id}/approve`, {})).status).toBe(400); // not approved: the body must say so
    expect((await api('POST', `/api/proposals/${proposal.id}/approve`, { approved: false })).status).toBe(400);
    expect((await api('GET', '/api/assignments')).json).toHaveLength(before);
  });

  it('turns the workflow into a mission whose every item is the user\'s, with the concise prompt kept as written', async () => {
    const tree = hashTree(repo);
    const done = (await api('POST', `/api/proposals/${proposal.id}/approve`, { approved: true })).json;
    expect(done.proposal).toMatchObject({ status: 'approved', assignmentId: done.assignmentId });
    const m = (await api('GET', `/api/assignments/${done.assignmentId}`)).json;
    expect(m.originalPrompt).toContain('# Replace the old vision with CamPlot');
    expect(m.originalPrompt).toContain('## Tasks, in order');
    expect(m.originalPrompt.split('\n').length).toBeLessThan(60); // concise
    const s = m.structure.sections;
    expect(s.tasks.map((i: any) => i.source)).toEqual(Array(s.tasks.length).fill('user'));
    expect(s.relevantFiles.map((i: any) => i.text)).toContain('src/camplot/plot.ts');
    expect(s.acceptanceCriteria.length).toBeGreaterThan(1);
    expect(s.testingStrategy[0].text).toContain('npm test');
    expect(s.approvalConditions.map((i: any) => i.text)).toEqual(expect.arrayContaining(['Ask before adding a dependency', 'Ask before deleting a file']));
    expect(m.state).toBe('Draft'); // approved, not started
    expect((await api('GET', `/api/handoffs`)).json.find((h: any) => h.assignmentId === done.assignmentId)).toMatchObject({ kind: 'initial' });
    // The existing export uses it as is: the team is the one the planner showed.
    const prompt = (await api('GET', `/api/assignments/${done.assignmentId}/claude-prompt.md`)).text;
    expect(prompt).toContain('## Subagent Deployment Instructions');
    expect(hashTree(repo)).toBe(tree);
    // No session or run was started by approving.
    expect((await api('GET', `/api/assignments/${done.assignmentId}/sessions`)).json).toEqual([]);
    expect((await api('GET', `/api/assignments/${done.assignmentId}/runs`)).json).toEqual([]);
    // Approved work is locked into its mission.
    expect((await api('PATCH', `/api/proposals/${proposal.id}`, { title: 'again' })).status).toBe(409);
    expect((await api('DELETE', `/api/proposals/${proposal.id}`)).status).toBe(409);
    expect((await api('POST', `/api/proposals/${proposal.id}/approve`, { approved: true })).status).toBe(409);
  });
});

describe('the outcome', () => {
  it('changes the inventory only on recorded evidence AND a real change in the project\'s folder', async () => {
    const p = (await api('GET', `/api/projects/${pid}/proposals`)).json.find((x: any) => x.status === 'approved');
    // Nothing is recorded: the check says what is missing and changes nothing.
    const none = (await api('POST', `/api/proposals/${p.id}/outcome`)).json;
    expect(none.status).toBe('approved');
    expect(none.outcome).toMatchObject({ verified: false, merged: false });
    expect(none.outcome.missing).toEqual(expect.arrayContaining([expect.stringContaining('No run or session'), expect.stringContaining('No passing test run')]));

    // What the supervisor and the hooks would have recorded: a session that ended Completed, and a passing test run.
    const t = new Date().toISOString();
    app.db.prepare(`INSERT INTO sessions (id, project_id, assignment_id, status, model, permission_mode, budget_usd, max_minutes, max_agents, block_limit, started_at, ended_at, role)
      VALUES ('00000000-0000-4000-8000-000000000001', ?, ?, 'Completed', 'sonnet', 'acceptEdits', 1, 10, 3, 5, ?, ?, 'single')`).run(pid, p.assignmentId, t, t);
    app.db.prepare(`INSERT INTO test_runs (id, assignment_id, at, command, agent, passed, exit_status, fingerprint) VALUES ('00000000-0000-4000-8000-000000000002', ?, ?, 'npm test', NULL, 1, 0, 'x')`).run(p.assignmentId, t);
    // Verified, but the files have not changed in the project's folder yet (the work sits on a branch): still not in the program.
    const early = (await api('POST', `/api/proposals/${p.id}/outcome`)).json;
    expect(early.status).toBe('approved');
    expect(early.outcome).toMatchObject({ verified: true, merged: false });
    expect(early.outcome.missing[0]).toContain('has changed in the project');

    // Now the work reaches the project's folder.
    write('src/camplot/plot.ts', `// Plots camera positions from an analysed photo.\nexport function plotCameras() { return []; }\n`);
    const done = (await api('POST', `/api/proposals/${p.id}/outcome`)).json;
    expect(done.status).toBe('implemented');
    expect(done.outcome).toMatchObject({ verified: true, merged: true, changedFiles: ['src/camplot/plot.ts'] });
    expect(await node('fn:src/camplot/plot.ts#plotCameras')).toMatchObject({ status: 'verified', evidence: expect.stringContaining('1 passing test run recorded (npm test)') });
    // The planned CamPlot node is not touched by a different proposal; the one this proposal named is verified.
    expect(await node('fn:src/core/vision.ts#detectEdges')).toMatchObject({ status: 'verified' });
  });
});

describe('another program, and files exchanged with it', () => {
  let external: any;
  let proposal: any;
  it('is recorded as an external program: not scanned, not planned, and its interfaces are assumed until a real file confirms them', async () => {
    const made = await api('POST', `/api/projects/${pid}/program/nodes`, {
      name: 'PlotTool', kind: 'external', link: 'https://example.invalid/app', purpose: 'Draws camera plots.',
      interfaces: [{ direction: 'receive', format: 'CSV inventory', note: 'from its page text' }, { direction: 'send', format: 'PDF plot' }],
    });
    external = made.json;
    expect(external).toMatchObject({ kind: 'external', status: 'untested', origin: 'user', files: [], link: 'https://example.invalid/app' });
    expect(external.key).toMatch(/^external:/);
    expect(external.interfaces.map((i: any) => i.status)).toEqual(['assumed', 'assumed']); // nothing is confirmed by being written down
    await api('POST', `/api/projects/${pid}/program/refresh`);
    expect(await node(external.key)).toMatchObject({ kind: 'external', present: true }); // a refresh leaves it alone
    const edited = await api('PATCH', `/api/program/nodes/${external.id}`, { interfaces: [{ direction: 'both', format: '.plot project', note: 'read from a real export', status: 'verified' }] });
    expect(edited.json.interfaces).toEqual([{ direction: 'both', format: '.plot project', note: 'read from a real export', status: 'verified' }]);
    await api('PATCH', `/api/program/nodes/${external.id}`, { interfaces: made.json.interfaces });
    // It is listed in the graph but takes no part in the orb's modules or in the import graph.
    expect((await graph()).edges.some((e: any) => e.from === external.key || e.to === external.key)).toBe(false);
  });

  it('a connection needs both an external program and something in this one', async () => {
    const mine = 'fn:src/core/vision.ts#analyse';
    expect((await api('POST', `/api/projects/${pid}/proposals`, { kind: 'connect', title: 'x', targets: [mine] })).status).toBe(400);
    expect((await api('POST', `/api/projects/${pid}/proposals`, { kind: 'connect', title: 'x', targets: [external.key] })).status).toBe(400);
    const made = await api('POST', `/api/projects/${pid}/proposals`, { kind: 'connect', title: 'Exchange with PlotTool', rationale: 'Send detected marks to the plot, and take its plots back.', targets: [mine, external.key] });
    expect(made.status).toBe(200);
    proposal = made.json;
    // The exchange handoff waits for a workflow, and only exists for a connection.
    expect((await api('GET', `/api/proposals/${proposal.id}/exchange.md`)).status).toBe(409);
  });

  it('plans the contract first, then the code, with a test file named where this project keeps its tests', async () => {
    const w = (await api('POST', `/api/proposals/${proposal.id}/workflow`)).json;
    expect(w.warnings.join(' ')).toContain('assumed, not confirmed from a real exported file');
    const tasks = w.proposal.workflow.tasks;
    expect(tasks[0].title).toMatch(/^Write the exchange contract for PlotTool/);
    expect(tasks[0].files).toEqual(['docs/exchange/plottool.md']);
    expect(tasks.some((t: any) => /exporter/.test(t.title) && t.dependsOn.includes('t1'))).toBe(true);
    expect(tasks.some((t: any) => /importer/.test(t.title) && /preview/.test(t.title))).toBe(true);
    const last = tasks[tasks.length - 1];
    expect(last.title).toMatch(/round trip with a real exported sample file/);
    expect(last.files).toContain('tests/unit/plottool.test.ts'); // where the project's tests are, in their style
    expect(w.proposal.workflow.acceptance.join(' ')).toContain('shown by importing it there (the user does this step)');
    expect(w.proposal.workflow.tasks.every((t: any) => t.files.every((f: string) => !f.startsWith('/')))).toBe(true);
  });

  it('writes a handoff for the other program\'s session that says what is unknown and asks for no credential', async () => {
    const res = await api('GET', `/api/proposals/${proposal.id}/exchange.md`);
    expect(res.status).toBe(200);
    const md = res.text;
    expect(md).toContain('# Exchange handoff: Sample and PlotTool');
    expect(md).toContain('There is no live connection.');
    expect(md).toContain('| PlotTool | CSV inventory | the other takes it in; this program writes it | **assumed** | from its page text |');
    expect(md).toContain('nothing confirmed from a real exported file');
    expect(md).toContain('Ask the user for one.');
    expect(md).toContain('Never store, ask for or log a password, token or login');
    expect(md).toContain('apply nothing until the user confirms');
    expect(md).toContain('## Tasks, in order');
    expect(md).toContain('real exported sample');
    expect(md).not.toContain('\n\n\n');
  });

  it('is approved like any proposal: one mission, nothing started, the repository untouched', async () => {
    const tree = hashTree(repo);
    const before = (await api('GET', '/api/assignments')).json.length;
    const done = (await api('POST', `/api/proposals/${proposal.id}/approve`, { approved: true })).json;
    expect(done.proposal.status).toBe('approved');
    expect((await api('GET', '/api/assignments')).json).toHaveLength(before + 1);
    expect(hashTree(repo)).toBe(tree);
  });
});
