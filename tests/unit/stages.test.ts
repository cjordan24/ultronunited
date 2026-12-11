// M3 tests: stage orchestration on the one scheduler. Per-unit models and effort, read-only units, the
// Director's stage assignments, launches that start nothing by themselves, continuity of a preserved branch,
// the concurrency cap, Stop and restart, managed credentials that live only in a session's environment,
// durable notifications with a stand-in desktop adapter, and the stage and final handoffs.
// Real server, real SQLite file, a real throwaway Git repository. Each session is the stand-in
// tests/fixtures/fake-claude.mjs: no real session is started, no model is called, nothing is spent.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LaunchInput, RunInput } from '../../shared/schemas.ts';
import { createApp } from '../../server/app.ts';

const here = dirname(fileURLToPath(import.meta.url));
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'mc-m3-')));
const FAKE = join(tmp, 'stage-stand-in.mjs'); // its own name, so other test files looking for the stand-in's processes do not see these
const NOTIFY = join(tmp, 'notify-stand-in.mjs');
const NOTIFY_LOG = join(tmp, 'notify.log');
const NOTIFY_FAIL = join(tmp, 'notify.fail');
const repo = join(tmp, 'united repo');
const dataDir = join(tmp, 'data');
const fixtures = join(here, '../fixtures/united');
const files = readdirSync(fixtures).map((name) => ({ name, content: readFileSync(join(fixtures, name), 'utf8') }));
let app: ReturnType<typeof createApp>;
let base: string;
let projectId: string;
let workflowId: string;
let thorough: string;
let balanced: string;

async function api(method: string, path: string, body?: unknown, token?: string, url = base) {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(url + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json: any;
  try { json = JSON.parse(text); } catch { /* Markdown */ }
  return { status: res.status, json, text };
}
const user = (text: string) => ({ text, source: 'user' });
const g = (cwd: string, ...args: string[]) => execFileSync('git', ['-C', cwd, '-c', 'user.name=Test', '-c', 'user.email=t@example.invalid', ...args], { encoding: 'utf8' }).trim();
const workflow = async () => (await api('GET', `/api/workflows/${workflowId}`)).json;
const stage = async (k: string) => (await workflow()).stages.find((s: any) => s.key === k);
const task = async (k: string) => (await workflow()).stages.flatMap((s: any) => s.tasks).find((t: any) => t.key === k);
const LAUNCH = { budgetUsd: 1, maxMinutes: 240, acknowledged: true };
const sessionsCount = () => (app.db.prepare('SELECT COUNT(*) AS n FROM sessions').get() as any).n as number;
const notes = async (kind?: string) => ((await api('GET', `/api/notifications?workflowId=${workflowId}&limit=500`)).json as any[]).filter((n) => !kind || n.kind === kind);

async function assign(k: string, body: object) {
  const r = await api('POST', `/api/stages/${(await stage(k)).id}/assignments`, { execution: 'managed', access: 'read-only', assignmentId: thorough, model: 'claude-sonnet-5-5', reason: 'test', approved: true, ...body });
  expect(r.status, r.text).toBe(200);
  return r.json;
}
async function launch(k: string, body: object = {}) {
  return api('POST', `/api/stages/${(await stage(k)).id}/launch`, { ...LAUNCH, ...body });
}
async function verify(k: string, evidence = `evidence for ${k}`) {
  const t = await task(k);
  if (t.status !== 'ready_for_verification') expect((await api('POST', `/api/tasks/${t.id}/status`, { status: 'ready_for_verification', evidence })).status).toBe(200);
  expect((await api('POST', `/api/tasks/${t.id}/status`, { status: 'verified' })).status).toBe(200);
}
async function until<T>(check: () => Promise<T | undefined | false>, timeoutMs = 15000): Promise<T> {
  for (const start = Date.now(); Date.now() - start < timeoutMs;) {
    const v = await check();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 40));
  }
  throw new Error('The expected state was not reached in time.');
}
const unitEnded = (unitId: string) => until(async () => {
  const u = app.db.prepare('SELECT * FROM run_units WHERE id = ?').get(unitId) as any;
  return !['Pending', 'Running', 'Verifying'].includes(u.status) && u;
});
const installOf = (unitId: string) => (app.db.prepare('SELECT install_id FROM run_units WHERE id = ?').get(unitId) as any).install_id as string;
const hook = (unit: any, file: string) => api('POST', `/api/hooks/${installOf(unit.id)}/pre`, { hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: { file_path: join(unit.worktree, file) }, cwd: unit.worktree });
const denied = (r: Awaited<ReturnType<typeof api>>) => r.json?.hookSpecificOutput?.permissionDecisionReason as string | undefined;

// Every file under a folder, with its bytes, as one hash. `skip` leaves out one top-level name.
function hashTree(dir: string, skip?: string): string {
  const h = createHash('sha256');
  const walk = (d: string, rel: string) => {
    for (const name of readdirSync(d).sort()) {
      if (rel === '' && name === skip) continue;
      const full = join(d, name);
      if (statSync(full).isDirectory()) { h.update(`dir:${rel}${name}\n`); walk(full, `${rel}${name}/`); } else h.update(`file:${rel}${name}:`).update(readFileSync(full)).update('\n');
    }
  };
  walk(dir, '');
  return h.digest('hex');
}
const checkout = () => ({ files: hashTree(repo, '.git'), index: createHash('sha256').update(readFileSync(join(repo, '.git/index'))).digest('hex'), head: readFileSync(join(repo, '.git/HEAD'), 'utf8'), main: g(repo, 'rev-parse', 'refs/heads/main') });
let before: ReturnType<typeof checkout>;

async function mission(title: string, profile: string) {
  const a = (await api('POST', '/api/assignments', { projectId, title, originalPrompt: 'United website rebrand' })).json;
  await api('PATCH', `/api/assignments/${a.id}`, { structure: { resourceProfile: profile, sections: {
    tasks: [user('Add the theme tokens to the app'), user('Add an API endpoint for the theme')], relevantFiles: [user('src/app.ts'), user('src/theme.ts'), user('server/api.ts')] } } });
  return a.id as string;
}

beforeAll(async () => {
  copyFileSync(join(here, '../fixtures/fake-claude.mjs'), FAKE);
  writeFileSync(NOTIFY, `#!/usr/bin/env node\nimport { appendFileSync, existsSync } from 'node:fs';\nif (existsSync(${JSON.stringify(NOTIFY_FAIL)})) { process.stderr.write('notification centre unavailable\\n'); process.exit(1); }\nappendFileSync(${JSON.stringify(NOTIFY_LOG)}, JSON.stringify(process.argv.slice(2)) + '\\n');\n`);
  chmodSync(NOTIFY, 0o755);
  for (const d of ['src', 'server']) mkdirSync(join(repo, d), { recursive: true });
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  writeFileSync(join(repo, 'package.json'), JSON.stringify({ name: 'united', scripts: { test: 'vitest run' } }));
  writeFileSync(join(repo, 'src/app.ts'), 'export const app = 1;\n');
  writeFileSync(join(repo, 'src/theme.ts'), 'export const theme = 1;\n');
  writeFileSync(join(repo, 'server/api.ts'), 'export const api = 1;\n');
  g(repo, 'add', '-A'); g(repo, 'commit', '-q', '-m', 'Initial');
  app = createApp({ dbFile: join(dataDir, 'mc.db'), llm: null, claudeBin: FAKE, minuteMs: 1500, notifyBin: NOTIFY });
  await new Promise<void>((r) => app.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
  projectId = (await api('POST', '/api/projects', { name: 'United', path: repo })).json.id;
  const p = await api('POST', `/api/projects/${projectId}/workflows/import/preview`, { template: 'united', files });
  workflowId = (await api('POST', `/api/projects/${projectId}/workflows/import`, { template: 'united', files, previewHash: p.json.previewHash, confirmed: true })).json.workflow.id;
  thorough = await mission('United (Thorough)', 'thorough');
  balanced = await mission('United (Balanced)', 'balanced');
  for (const k of ['B1', 'N1', 'A1', 'C1', 'D1']) expect((await api('POST', `/api/stages/${(await stage(k)).id}/gates`, { kind: 'start', approved: true, reason: `start ${k}` })).status).toBe(200);
  before = checkout();
});

afterAll(async () => {
  app.supervisor.shutdown();
  await app.notifier.idle();
  await new Promise((r) => app.server.close(r));
  app.db.close();
  rmSync(tmp, { recursive: true, force: true });
});

describe('session models and what Claude Code supports', () => {
  it('lists the four session models apart from the analysis list, each unverified until a session reports it, and keeps no account details', async () => {
    const r = (await api('GET', '/api/session-models?refresh=1')).json;
    expect(r.models.map((m: any) => [m.id, m.status])).toEqual([
      ['claude-fable-5-2', 'unverified'], ['claude-opus-5-5', 'unverified'], ['claude-sonnet-5-5', 'unverified'], ['claude-haiku-5-5', 'unverified']]);
    expect(r.capabilities).toMatchObject({ version: '2.1.345-fake', flags: { model: true, effort: true, maxBudget: true }, effortLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
      auth: { loggedIn: true, method: 'claude.ai', provider: 'firstParty', subscription: 'max' }, problems: [] });
    expect(r.capabilities.costNote).toContain('not a bill');
    expect(r.fallbackModel).toBe('never passed');
    expect(JSON.stringify(r)).not.toMatch(/someone@example|Fake Org|org-fake/);
    // The analysis list and its settings are unchanged.
    expect((await api('GET', '/api/settings')).json.models.map((m: any) => m.id)).toEqual(['claude-sonnet-5-5', 'claude-haiku-5-5']);
    expect((await api('PATCH', '/api/settings', { defaultModel: 'claude-opus-5-5' })).status).toBe(400);
    // A single session and a Phase 6 run may now be given any session model, and nothing else.
    for (const S of [LaunchInput, RunInput]) {
      expect(S.safeParse({ model: 'claude-opus-5-5', budgetUsd: 1, maxMinutes: 5, acknowledged: true }).success).toBe(true);
      expect(S.safeParse({ model: 'claude-opus-4', budgetUsd: 1, maxMinutes: 5, acknowledged: true }).success).toBe(false);
    }
  });
});

describe('the Director\'s stage assignment', () => {
  it('records who carries a stage out, how and with what, refusing what is not allowed, and is never edited', async () => {
    const b1 = await stage('B1');
    const post = (k: string, body: object) => stage(k).then((s) => api('POST', `/api/stages/${s.id}/assignments`, { execution: 'managed', access: 'read-only', assignmentId: thorough, model: 'claude-opus-5-5', reason: 'r', approved: true, ...body }));
    expect((await post('F1', {})).text).toContain('separately authorized integration session');
    expect((await post('B1', { model: undefined })).text).toContain('needs a model');
    expect((await post('B1', { files: ['src/app.ts'] })).text).toContain('read-only stage changes no file');
    expect((await post('B1', { access: 'edit', files: ['secret.txt'] })).text).toContain('Not among the mission\'s accepted files');
    expect((await post('B1', { access: 'edit' })).text).toContain('needs the files it may change');
    expect((await post('B1', { agentId: 'not-an-agent' })).text).toContain('not on the team the factory recommends');
    expect((await post('B1', { model: 'claude-opus-4' })).status).toBe(400);
    expect((await post('B1', { effort: 'extreme' })).status).toBe(400);
    expect((await post('B1', { approved: false })).status).toBe(400);
    expect((await post('B1', { baseCommit: 'no-such-branch' })).status).toBe(400);
    expect((await post('B1', { assignmentId: '00000000-0000-4000-8000-000000000000' })).status).toBe(404);

    const rec = (await api('GET', `/api/stages/${b1.id}/recommendations?assignmentId=${thorough}`)).json;
    expect(rec.recommendedModel.id).toBe('claude-opus-5-5'); // B's checklist names Opus; a preference only
    expect(rec.requiredReports).toEqual(['LOCAL-USAGE.md', 'B1-INFRASTRUCTURE.md', 'FILE-OWNERSHIP.md']);
    expect(rec.agents.length).toBeGreaterThan(0);

    const first = await assign('B1', { agentId: rec.agents[0].agentId, model: 'claude-opus-5-5', effort: 'high', baseCommit: 'main', reason: 'B confirms the source snapshot' });
    expect(first).toMatchObject({ execution: 'managed', access: 'read-only', model: 'claude-opus-5-5', effort: 'high', baseCommit: g(repo, 'rev-parse', 'main'), current: true, approvedBy: 'director' });
    const second = await assign('B1', { execution: 'manual', model: undefined, reason: 'B runs it by hand after all' });
    const list = (await api('GET', `/api/stages/${b1.id}/assignments`)).json;
    expect(list.map((x: any) => [x.id, x.current, !!x.supersededAt])).toEqual([[first.id, false, true], [second.id, true, false]]);
    expect(() => app.db.prepare('UPDATE stage_assignments SET model = ? WHERE id = ?').run('claude-haiku-5-5', second.id)).toThrow(/never edited/);
    expect(() => app.db.prepare('UPDATE stage_assignments SET superseded_at = ? WHERE id = ?').run('2026-12-11', first.id)).toThrow(/never edited/);
    const history = (await api('GET', `/api/stages/${b1.id}/history`)).json;
    expect(history.filter((e: any) => e.reason.startsWith('Stage assignment approved')).map((e: any) => e.actor)).toEqual(['director', 'director']);
    // A mission a stage assignment names is not deleted with that record.
    expect((await api('DELETE', `/api/assignments/${thorough}`)).text).toContain('stage assignment names this mission');
  });
});

describe('launching a stage', () => {
  it('refuses a pending stage, a manual assignment, an unverified dependency and an unconfirmed launch, and starts nothing', async () => {
    const n = sessionsCount();
    await assign('A2', { access: 'read-only' }); // A2 is pending; an assignment may still be approved
    expect((await launch('A2')).text).toContain('A2 is pending');
    expect((await launch('B1')).text).toContain('assigned for manual execution');
    await assign('A1', { reason: 'A researches read-only' });
    const plan = (await api('GET', `/api/stages/${(await stage('A1')).id}/launch-plan`)).json;
    expect(plan.problems.join(' ')).toContain('A1.01 depends on B1.02, which is not verified');
    expect((await launch('A1')).status).toBe(409);
    expect((await launch('A1', { acknowledged: false })).status).toBe(400);
    expect(sessionsCount()).toBe(n);
    expect((await stage('A1')).status).toBe('ready');
  });

  it('runs a read-only stage as one unit with its own model and effort; the credential exists only in its environment and is revoked when it ends; the stage is not moved', async () => {
    await verify('B1.02', 'B1-INFRASTRUCTURE.md#snapshot');
    await assign('A1', { model: 'claude-opus-5-5', effort: 'high', reason: 'FAKE:echomodel FAKE:agentcall FAKE:commit' });
    const plan = (await api('GET', `/api/stages/${(await stage('A1')).id}/launch-plan`)).json;
    expect(plan.problems).toEqual([]);
    expect(plan).toMatchObject({ access: 'read-only', files: ['A1-DESIGN.md'], permissionMode: 'acceptEdits', model: { id: 'claude-opus-5-5', status: 'unverified' }, effort: 'high', recommendedModel: { id: 'claude-fable-5-2' } });
    expect(plan.command).toEqual([FAKE, '-p', '--output-format', 'stream-json', '--verbose', '--model', 'claude-opus-5-5', '--permission-mode', 'acceptEdits', '--max-budget-usd', '<the spending limit you set>', '--effort', 'high',
      '--allowedTools', ...['git status', 'git diff', 'git log', 'git add', 'git commit'].flatMap((c) => [`Bash(${c})`, `Bash(${c} *)`])]);
    expect(plan.prompt).toContain('carrying out stage **A1**');
    expect(plan.prompt).toContain('- Files you may change: `A1-DESIGN.md`');
    expect(plan.prompt).toContain('This stage is read-only');
    expect(plan.prompt).not.toMatch(/mct_/);

    const r = await launch('A1');
    expect(r.status, r.text).toBe(200);
    expect(r.json).toMatchObject({ status: 'Running', workflowId, model: 'per unit' });
    const started = r.json.units.find((u: any) => u.stageId === plan.stageId);
    expect(started).toMatchObject({ status: 'Running', model: 'claude-opus-5-5', effort: 'high', access: 'read-only', files: ['A1-DESIGN.md'], unitBase: g(repo, 'rev-parse', 'main') });
    expect(started.branch).toMatch(/^mc\/[0-9a-f]{8}\/stage-a1$/);
    expect((await stage('A1')).status).toBe('running');
    expect((await stage('A1')).runId).toBe(r.json.id);
    const cred = (await api('GET', `/api/workflows/${workflowId}/credentials`)).json.find((c: any) => c.id === started.credentialId);
    expect(cred).toMatchObject({ ownerKey: 'A', mode: 'managed', revokedAt: null });

    const u = await unitEnded(started.id);
    expect(u.status).toBe('Completed');
    const run = (await api('GET', `/api/runs/${r.json.id}`)).json;
    expect(run.status).toBe('Completed');
    const unit = run.units[0];
    const session = unit.session;
    expect(session).toMatchObject({ model: 'claude-opus-5-5', reportedModel: 'claude-opus-5-5', effort: 'high', permissionMode: 'acceptEdits', costUsd: 0.0123 });
    expect(session.resultText).toContain('"--effort","high"');
    expect(session.resultText).not.toContain('--fallback-model');
    expect(session.resultText).not.toMatch(/mct_|dangerously|bypassPermissions/);
    const events = (await api('GET', `/api/sessions/${session.id}/events`)).json;
    expect(events.map((e: any) => e.text)).toContain('agent command: owner A; token in environment: yes');
    // Revoked as the session ended; issued and kept only as a hash.
    const after = (await api('GET', `/api/workflows/${workflowId}/credentials`)).json.find((c: any) => c.id === started.credentialId);
    expect(after.revokedReason).toBe('The managed session ended.');
    app.db.pragma('wal_checkpoint(FULL)');
    expect(readdirSync(dataDir).filter((f) => f.startsWith('mc.db')).map((f) => readFileSync(join(dataDir, f)).toString('latin1')).join('')).not.toMatch(/mct_[A-Za-z0-9_-]{43}/);
    // The report was committed on the unit's own branch; the user's checkout is untouched.
    expect(unit.commitCount).toBe(1);
    expect(g(repo, 'show', `${unit.branch}:A1-DESIGN.md`)).toContain('changed by the stand-in');
    expect(checkout()).toEqual(before);
    // Reported running on Opus now.
    expect((await api('GET', '/api/session-models')).json.models.find((m: any) => m.id === 'claude-opus-5-5')).toMatchObject({ status: 'reported', lastReportedSession: session.id });
    // A session ending is not a stage result: the stage stays as it was, and nothing else started.
    expect((await stage('A1')).status).toBe('running');
    expect((await task('A1.08')).status).toBe('not_started');
    expect(sessionsCount()).toBe(1);
  });

  it('lets a read-only unit\'s hooks allow only its report', async () => {
    const u = app.db.prepare(`SELECT * FROM run_units WHERE stage_id = ? ORDER BY started_at DESC LIMIT 1`).get((await stage('A1')).id) as any;
    expect((await hook(u, 'A1-DESIGN.md')).json).toEqual({});
    expect(denied(await hook(u, 'src/app.ts'))).toBeTruthy();
    expect(denied(await hook(u, 'server/api.ts'))).toBeTruthy();
  });

  it('carries a preserved branch on only after checking its owner, its snapshot and its session state, and never discards work', async () => {
    const a1 = await stage('A1');
    const prev = app.db.prepare('SELECT * FROM run_units WHERE stage_id = ? ORDER BY started_at DESC LIMIT 1').get(a1.id) as any;
    // C cannot take A's branch.
    await assign('C1', { reason: 'C researches read-only' });
    const cPlan = (await api('GET', `/api/stages/${(await stage('C1')).id}/launch-plan?continueFrom=${prev.id}`)).json;
    expect(cPlan.problems.join(' ')).toContain('Same owner');
    // A moved branch is refused, and the worktree with its work stays.
    g(prev.worktree, 'commit', '-q', '--allow-empty', '-m', 'Moved by hand after the session ended');
    const moved = await launch('A1', { continueFrom: prev.id });
    expect(moved.status).toBe(409);
    expect(moved.text).toContain('Branch where it was left');
    expect(existsSync(prev.worktree)).toBe(true);
    g(prev.worktree, 'reset', '-q', '--hard', prev.head_commit);
    await assign('A1', { reason: 'carry on as left' });
    // As it was left: carried on, same branch and folder, same starting commit.
    const plan = (await api('GET', `/api/stages/${a1.id}/launch-plan?continueFrom=${prev.id}`)).json;
    expect(plan.continuable.map((c: any) => c.unitId)).toContain(prev.id);
    expect(plan.continuation.checks.every((c: any) => c.ok)).toBe(true);
    expect(plan.continuation.checks.map((c: any) => c.label)).toEqual(['Same owner', 'Still held by this unit', 'Session state', 'Branch where it was left', 'Worktree on its branch']);
    const r = await launch('A1', { continueFrom: prev.id });
    expect(r.status, r.text).toBe(200);
    const next = r.json.units.find((u: any) => u.continuesUnit === prev.id);
    expect(next).toMatchObject({ branch: prev.branch, worktree: prev.worktree, unitBase: prev.base_commit });
    await unitEnded(next.id);
    expect((app.db.prepare('SELECT carried_to FROM run_units WHERE id = ?').get(prev.id) as any).carried_to).toBe(next.id);
    expect((await api('POST', `/api/units/${prev.id}/remove`, {})).text).toContain('carried this unit\'s worktree and branch on');
    // A unit carried on cannot be carried on twice.
    expect((await launch('A1', { continueFrom: prev.id })).text).toContain('Still held by this unit');
    expect(checkout()).toEqual(before);
  });

  it('runs four Stage 1 units at once under Thorough, refuses a fourth under Balanced without queuing it, refuses overlapping files, and Stop ends them all', async () => {
    for (const k of ['A1', 'C1', 'D1']) await assign(k, { assignmentId: balanced, reason: `FAKE:slow ${k}` });
    await assign('B1', { assignmentId: balanced, reason: 'FAKE:slow B1' });
    for (const k of ['A1', 'C1', 'D1']) expect((await launch(k)).status).toBe(200);
    const fourth = await launch('B1');
    expect(fourth.status).toBe(409);
    expect(fourth.text).toContain('the mission\'s balanced profile allows 3');
    expect(fourth.text).toContain('Nothing is queued');
    expect(app.db.prepare(`SELECT COUNT(*) AS n FROM run_units WHERE status = 'Pending'`).get()).toEqual({ n: 0 });
    const runId = (await stage('A1')).runId;
    expect((await api('POST', `/api/runs/${runId}/stop`)).status).toBe(200);
    const stopped = await until(async () => { const r = (await api('GET', `/api/runs/${runId}`)).json; return r.status !== 'Running' && r; });
    expect(stopped.units.filter((u: any) => u.status === 'Cancelled').length).toBe(3);
    expect(app.db.prepare(`SELECT COUNT(*) AS n FROM agent_credentials WHERE mode = 'managed' AND revoked_at IS NULL`).get()).toEqual({ n: 0 });
    for (const k of ['A1', 'C1', 'D1']) expect((await stage(k)).status).toBe('running'); // a stop moves no stage

    // Thorough allows five: the four Stage 1 owners run side by side.
    for (const k of ['A1', 'B1', 'C1', 'D1']) await assign(k, { assignmentId: thorough, reason: `FAKE:slow ${k}` });
    for (const k of ['A1', 'B1', 'C1', 'D1']) { const r = await launch(k); expect(r.status, r.text).toBe(200); }
    const four = (await api('GET', `/api/runs/${(await stage('B1')).runId}`)).json;
    expect(four.units.filter((u: any) => u.status === 'Running').map((u: any) => u.role.slice(0, 2)).sort()).toEqual(['A1', 'B1', 'C1', 'D1']);
    expect(four.concurrency).toBe(5);
    // Two edit stages may not change the same file at once.
    await api('POST', `/api/stages/${(await stage('N1')).id}/assignments`, { execution: 'managed', access: 'edit', files: ['src/theme.ts'], assignmentId: thorough, model: 'claude-haiku-5-5', reason: 'r', approved: true });
    expect((await launch('N1')).status).toBe(200);
    expect((await stage('N1')).status).toBe('running');
    expect((await api('POST', `/api/runs/${four.id}/stop`)).status).toBe(200);
    await until(async () => (await api('GET', `/api/runs/${four.id}`)).json.status !== 'Running');
    await assign('N1', { access: 'edit', files: ['src/theme.ts'], reason: 'FAKE:slow N1' });
    await assign('D1', { access: 'edit', files: ['src/theme.ts', 'src/app.ts'], reason: 'FAKE:slow D1' });
    expect((await launch('N1')).status).toBe(200);
    const overlap = await launch('D1');
    expect(overlap.text).toContain('may change the same files');
    const n1Run = (await stage('N1')).runId;
    expect((await api('POST', `/api/runs/${n1Run}/stop`)).status).toBe(200);
    await until(async () => (await api('GET', `/api/runs/${n1Run}`)).json.status !== 'Running');
    expect(checkout()).toEqual(before);
  });

  it('refuses an effort level the installed Claude Code does not offer', async () => {
    process.env.MC_FAKE_NO_EFFORT = '1';
    try {
      expect((await api('GET', '/api/session-models?refresh=1')).json.capabilities.flags.effort).toBe(false);
      await assign('C1', { effort: 'max', reason: 'r' });
      expect((await launch('C1')).text).toContain('has no --effort option');
    } finally {
      delete process.env.MC_FAKE_NO_EFFORT;
      await api('GET', '/api/session-models?refresh=1');
    }
  });
});

describe('a model the account cannot use', () => {
  it('ends the unit as failed with Claude Code\'s words, keeps the model unverified, revokes the credential and moves nothing', async () => {
    const was = (await stage('D1')).status;
    const sessions = sessionsCount();
    await assign('D1', { model: 'claude-fable-5-2', reason: 'FAKE:nomodel' });
    const r = await launch('D1');
    expect(r.status, r.text).toBe(200);
    const started = r.json.units.find((u: any) => u.role.startsWith('D1') && u.status === 'Running');
    const u = await unitEnded(started.id);
    expect(u.status).toBe('Failed');
    const session = (await api('GET', `/api/runs/${r.json.id}`)).json.units.find((x: any) => x.id === started.id).session;
    // The opening event named Fable, but no reply came from it: not reported.
    expect(session).toMatchObject({ status: 'Failed', model: 'claude-fable-5-2', reportedModel: null });
    expect(session.endReason).toBe('The session ended with an error. Claude Code said: There\'s an issue with the selected model (claude-fable-5-2). It may not exist or you may not have access to it.');
    const events = (await api('GET', `/api/sessions/${session.id}/events`)).json.map((e: any) => e.text);
    expect(events[0]).toContain('started with the model claude-fable-5-2');
    expect((await api('GET', '/api/session-models')).json.models.find((m: any) => m.id === 'claude-fable-5-2')).toMatchObject({ status: 'unverified', lastReportedSession: null });
    const cred = (await api('GET', `/api/workflows/${workflowId}/credentials`)).json.find((c: any) => c.id === started.credentialId);
    expect(cred.revokedReason).toBe('The managed session ended.');
    const stopped = (await notes('session_stopped')).find((n: any) => n.details.reason === session.endReason);
    expect(stopped.body).toContain('Model claude-fable-5-2 (configured, not reported)');
    expect(stopped.body).toContain('nothing was started in its place');
    expect((await stage('D1')).status).toBe(was);
    expect(sessionsCount()).toBe(sessions + 1);
  });
});

describe('notifications', () => {
  it('tell a session finishing, a session stopping and a refused permission apart from a stage result', async () => {
    const finished = (await notes('session_finished')).filter((n: any) => n.stageKey === 'A1');
    expect(finished.length).toBeGreaterThan(0);
    expect(finished[0]).toMatchObject({ ownerKey: 'A', stageRevision: 1 });
    expect(finished[0].body).toContain('This is not the stage\'s result');
    const stopped = await notes('session_stopped');
    expect(stopped.some((n: any) => n.body.includes('Stopped by you.') && n.body.includes('nothing was started in its place'))).toBe(true);
    const permission = await notes('permission'); // the stand-in reports one refused command in its closing event
    expect(permission.length).toBeGreaterThan(0);
    expect(permission[0].details.denials[0]).toEqual({ tool: 'Bash', target: 'curl https://example.invalid' });
    expect(await notes('stage_completion')).toEqual([]);
    // Each is made once per session.
    const keys = app.db.prepare('SELECT dedupe_key FROM notifications').all().map((r: any) => r.dedupe_key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('do not announce a stage awaiting approval whose tasks are only claimed, as an imported COMPLETE record leaves it', async () => {
    const d2 = await stage('D2');
    for (const t of d2.tasks) await api('POST', `/api/tasks/${t.id}/status`, { status: 'ready_for_verification', evidence: 'D2-COMPLETE.md' });
    // The import maps a checklist's COMPLETE to awaiting approval without verifying anything (M1); written here directly.
    app.db.prepare(`UPDATE workflow_stages SET status = 'awaiting_approval', reset_safe = 1 WHERE id = ?`).run(d2.id);
    await api('POST', `/api/workflows/${workflowId}/notes`, { kind: 'update', message: 'sweep' });
    expect((await notes()).filter((n: any) => n.stageKey === 'D2')).toEqual([]);
    app.db.prepare(`UPDATE workflow_stages SET status = 'pending', reset_safe = 0 WHERE id = ?`).run(d2.id);
  });

  it('announce a partial stage once, from the agent\'s own report inside a managed session', async () => {
    await assign('C1', { reason: 'FAKE:agentreport' });
    const r = await launch('C1');
    expect(r.status, r.text).toBe(200);
    await unitEnded(r.json.units.at(-1).id);
    expect((await stage('C1')).status).toBe('partial');
    const partial = await notes('stage_partial');
    expect(partial).toHaveLength(1);
    expect(partial[0]).toMatchObject({ stageKey: 'C1', ownerKey: 'C', status: 'partial' });
    expect(partial[0].body).toContain('agent:C');
    expect(partial[0].body).toContain('The stand-in did part of the work.');
    await api('POST', `/api/workflows/${workflowId}/notes`, { kind: 'update', message: 'another write, another sweep' });
    expect(await notes('stage_partial')).toHaveLength(1);
  });

  it('announce a stage completion only once its tasks are verified, its report recorded, it is reset safe and its work is found preserved; desktop delivery is reported apart', async () => {
    expect((await api('PATCH', '/api/notification-settings', { desktop: true })).json.desktop).toBe(true);
    // Carry on the A1 unit that holds the committed report; the later Stage 1 runs left nothing on their branches.
    const holder = app.db.prepare('SELECT * FROM run_units WHERE stage_id = ? AND continues_unit IS NOT NULL ORDER BY started_at LIMIT 1').get((await stage('A1')).id) as any;
    await assign('A1', { reason: 'finish as left' });
    const carried = await launch('A1', { continueFrom: holder.id });
    expect(carried.status, carried.text).toBe(200);
    const unit = await unitEnded(carried.json.units.at(-1).id);
    expect(unit.worktree).toBe(holder.worktree);
    const a1 = await stage('A1');
    for (const t of a1.tasks) if (t.status !== 'verified') await verify(t.key, 'A1-DESIGN.md');
    // Claimed done before anything is preserved: still nothing.
    expect(await notes('stage_completion')).toEqual([]);
    writeFileSync(join(unit.worktree, 'scratch.md'), 'left behind\n');
    writeFileSync(NOTIFY_FAIL, '');
    await api('PATCH', `/api/stages/${a1.id}/record`, { fields: [{ section: 'A1 stage record', key: 'Report path', value: 'A1-DESIGN.md' }] });
    expect((await api('POST', `/api/stages/${a1.id}/status`, { status: 'awaiting_approval', resetSafe: true })).status).toBe(200);
    const failed = await until(async () => (await notes('stage_check_failed'))[0]);
    expect(failed.body).toContain('No uncommitted work');
    expect(await notes('stage_completion')).toEqual([]);
    await app.notifier.idle();
    expect((await api('GET', `/api/notifications?workflowId=${workflowId}`)).json.find((n: any) => n.id === failed.id).desktop).toMatchObject({ state: 'failed', detail: 'notification centre unavailable' });

    rmSync(join(unit.worktree, 'scratch.md'));
    rmSync(NOTIFY_FAIL);
    await api('POST', `/api/workflows/${workflowId}/notes`, { kind: 'update', message: 'sweep again' });
    const done = await until(async () => (await notes('stage_completion'))[0]);
    expect(done).toMatchObject({ stageKey: 'A1', ownerKey: 'A', stageRevision: a1.revision, status: 'awaiting_approval' });
    expect(done.details.checks.map((c: any) => [c.label, c.ok])).toEqual([['Session ended', true], ['Branch kept', true], ['Branch unchanged since the session ended', true], ['No uncommitted work', true], ['Report committed on the branch', true]]);
    await app.notifier.idle();
    const delivered = (await api('GET', `/api/notifications?workflowId=${workflowId}`)).json.find((n: any) => n.id === done.id);
    expect(delivered.desktop.state).toBe('handed-to-os');
    const sent = readFileSync(NOTIFY_LOG, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    expect(sent.find((args) => args[6] === 'A1 is ready for your completion approval')).toEqual(['-e', 'on run argv', '-e', 'display notification (item 2 of argv) with title (item 1 of argv)', '-e', 'end run', 'A1 is ready for your completion approval', expect.stringContaining('A1 (A), revision')]);
    // An ordinary session ending never goes to the desktop.
    expect(sent.some((args) => String(args[6]).includes('finished its response'))).toBe(false);
    // Once per revision, however often the records are looked at again.
    await api('POST', `/api/workflows/${workflowId}/notes`, { kind: 'update', message: 'and again' });
    expect(await notes('stage_completion')).toHaveLength(1);
    expect((await api('PATCH', '/api/notification-settings', { desktop: false })).json.desktop).toBe(false);
  });

  it('announce a manual stage\'s completion with its work marked as not checkable, and again only after a reopened revision is completed', async () => {
    const n1 = await stage('N1');
    await assign('N1', { execution: 'manual', access: 'edit', model: undefined, files: [], reason: 'B builds notifications by hand' });
    if (n1.status === 'ready') await api('POST', `/api/stages/${n1.id}/status`, { status: 'running' });
    for (const t of n1.tasks) await verify(t.key, 'N1 test log');
    const cred = (await api('POST', `/api/workflows/${workflowId}/credentials`, { owner: 'B', label: 'B by hand', mode: 'manual' })).json;
    const report = (key: string) => api('POST', '/api/agent/stages/N1/report', { status: 'complete', reportPath: 'N1-NOTIFY.md', summary: 'done', resetSafe: true, idempotencyKey: key }, cred.token);
    expect((await report('n1-report-0001')).status).toBe(200);
    const first = (await notes('stage_completion')).filter((n: any) => n.stageKey === 'N1');
    expect(first).toHaveLength(1);
    expect(first[0].details.checks).toEqual([{ label: 'Work preserved', ok: true, detail: expect.stringContaining('cannot be checked here') }]);
    // Reopening raises the revision; completing it again is announced again.
    const t = (await stage('N1')).tasks[0];
    expect((await api('POST', `/api/tasks/${t.id}/status`, { status: 'in_progress', reason: 'found a gap' })).status).toBe(200);
    await verify(t.key, 'N1 test log, second run');
    expect((await report('n1-report-0002')).status).toBe(200);
    const both = (await notes('stage_completion')).filter((n: any) => n.stageKey === 'N1');
    expect(both.map((n: any) => n.stageRevision).sort()).toEqual([n1.revision, n1.revision + 1]);
  });

  it('keep their content; read and acknowledged are each recorded once', async () => {
    const n = (await notes('stage_completion')).find((x: any) => x.stageKey === 'A1'); // the one handed to the desktop
    expect(n.desktop.state).toBe('handed-to-os');
    const read = (await api('POST', `/api/notifications/${n.id}/read`)).json;
    expect(read.readAt).toBeTruthy();
    expect((await api('POST', `/api/notifications/${n.id}/read`)).json.readAt).toBe(read.readAt);
    const ack = (await api('POST', `/api/notifications/${n.id}/acknowledge`)).json;
    expect(ack.acknowledgedAt).toBeTruthy();
    expect((await api('POST', `/api/notifications/${n.id}/acknowledge`)).status).toBe(409);
    expect(() => app.db.prepare('UPDATE notifications SET title = ? WHERE id = ?').run('changed', n.id)).toThrow(/only records when it was read/);
    expect(() => app.db.prepare('UPDATE notifications SET read_at = ? WHERE id = ?').run('2026-01-01', n.id)).toThrow(/only records when it was read/);
    expect(() => app.db.prepare('UPDATE notification_deliveries SET outcome = ? WHERE notification_id = ?').run('failed', n.id)).toThrow(/append-only/);
    const unread = (await api('GET', `/api/notifications?workflowId=${workflowId}&unread=1&limit=500`)).json;
    expect(unread.some((x: any) => x.id === n.id)).toBe(false);
  });
});

describe('handoffs', () => {
  it('give the next session of a stage only its open tasks, approved scope, baseline and branch, dependencies, evidence and relevant notes', async () => {
    await api('POST', `/api/workflows/${workflowId}/notes`, { kind: 'decision', message: 'Dark theme first.' });
    await api('POST', `/api/workflows/${workflowId}/notes`, { kind: 'question', to: 'D', message: 'Only for D: which audit tool?' });
    await api('POST', `/api/workflows/${workflowId}/notes`, { kind: 'blocker', to: 'C', message: 'C waits for the token contract.' });
    await verify('C1.02', 'C1-FRONTEND.md#inventory');
    const n = sessionsCount();
    const md = (await api('GET', `/api/stages/${(await stage('C1')).id}/handoff.md`)).text;
    expect(md).toContain('# United — C1 handoff');
    expect(md).toContain('## Approved scope');
    expect(md).toContain('read-only: no file of the project is changed');
    expect(md).toContain('`C1-FRONTEND.md`');
    expect(md).toMatch(/Latest unit: \w+, branch `mc\/[0-9a-f]{8}\/stage-c1/);
    expect(md).toContain('- [ ] C1.01 ');
    expect(md).not.toContain('- [ ] C1.02 '); // verified, so not an open task
    expect(md).toContain('C1.02 verified by the Director. Evidence: C1-FRONTEND.md#inventory');
    expect(md).not.toMatch(/- \[ \] [ABDF]\d\.\d\d/); // nobody else's tasks
    expect(md).toContain('Dark theme first.');
    expect(md).toContain('C waits for the token contract.');
    expect(md).not.toContain('Only for D');
    expect(md).not.toMatch(/mct_/);
    expect(sessionsCount()).toBe(n); // composing it started nothing
  });

  it('build the final handoff from verified records, with trial merges computed without writing to the repository', async () => {
    const gitBefore = hashTree(join(repo, '.git'));
    const md = (await api('GET', `/api/workflows/${workflowId}/final-handoff.md`)).text;
    expect(md).toContain('# United — final integration handoff');
    expect(md).toContain('Mission Control does not merge, push or deploy.');
    expect(md).toMatch(/- A1: branch `mc\/[0-9a-f]{8}\/stage-a1` from [0-9a-f]{12}, 1 commit, tip [0-9a-f]{12}, 1 changed file\. Trial merge into [0-9a-f]{12} \(main\), computed without writing: clean\./);
    expect(md).toContain('- A1.08: A1-DESIGN.md');
    expect(md).toMatch(/- C1\.01 \(C1\): (Not started|In progress)/);
    expect(md).toContain('claude-sonnet-5-5 (reported claude-haiku-5-5)'); // the stand-in reports Haiku unless asked to echo the model it was given
    expect(md).toContain('Dark theme first.');
    expect(md).not.toMatch(/mct_/);
    expect(hashTree(join(repo, '.git'))).toBe(gitBefore);
    expect(checkout()).toEqual(before);
  });
});

describe('a stage run across a restart', () => {
  it('revokes the credential, tells the Director, leaves the stage as it was and starts nothing', async () => {
    const dbFile = join(tmp, 'second', 'mc.db');
    const other = createApp({ dbFile, llm: null, claudeBin: FAKE, notifyBin: NOTIFY });
    await new Promise<void>((r) => other.server.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${(other.server.address() as AddressInfo).port}`;
    const call = (method: string, path: string, body?: unknown, token?: string) => api(method, path, body, token, url);
    const repo2 = join(tmp, 'second repo');
    mkdirSync(join(repo2, 'src'), { recursive: true });
    execFileSync('git', ['init', '-q', '-b', 'main', repo2]);
    writeFileSync(join(repo2, 'src/app.ts'), 'export {};\n');
    g(repo2, 'add', '-A'); g(repo2, 'commit', '-q', '-m', 'Initial');
    const project = (await call('POST', '/api/projects', { name: 'Second', path: repo2 })).json;
    const p = await call('POST', `/api/projects/${project.id}/workflows/import/preview`, { template: 'united', files });
    const wf = (await call('POST', `/api/projects/${project.id}/workflows/import`, { template: 'united', files, previewHash: p.json.previewHash, confirmed: true })).json.workflow;
    const m = (await call('POST', '/api/assignments', { projectId: project.id, title: 'M', originalPrompt: 'x' })).json;
    await call('PATCH', `/api/assignments/${m.id}`, { structure: { resourceProfile: 'thorough' } });
    const b1 = wf.stages.find((s: any) => s.key === 'B1');
    await call('POST', `/api/stages/${b1.id}/gates`, { kind: 'start', approved: true, reason: 'go' });
    await call('POST', `/api/stages/${b1.id}/assignments`, { execution: 'managed', access: 'read-only', assignmentId: m.id, model: 'claude-haiku-5-5', reason: 'FAKE:slow', approved: true });
    const run = (await call('POST', `/api/stages/${b1.id}/launch`, LAUNCH)).json;
    const unit = run.units[0];
    expect(unit.status).toBe('Running');

    other.supervisor.shutdown();
    expect(other.db.prepare('SELECT status FROM run_units WHERE id = ?').get(unit.id)).toEqual({ status: 'Cancelled' });
    expect((other.db.prepare('SELECT revoked_reason FROM agent_credentials WHERE id = ?').get(unit.credentialId) as any).revoked_reason).toBe('The managed session ended.');
    await other.notifier.idle();
    await new Promise((r) => other.server.close(r));
    other.db.close();

    // As if Mission Control had died with the session running, before it could close anything off.
    const raw = new Database(dbFile);
    raw.prepare(`UPDATE runs SET status = 'Running', ended_at = NULL WHERE id = ?`).run(run.id);
    raw.prepare(`UPDATE run_units SET status = 'Running', ended_at = NULL WHERE id = ?`).run(unit.id);
    raw.prepare(`UPDATE sessions SET status = 'Running', ended_at = NULL WHERE id = ?`).run(unit.session.id);
    raw.prepare('DELETE FROM agent_credentials WHERE id = ?').run(unit.credentialId);
    raw.prepare(`INSERT INTO agent_credentials (id, workflow_id, owner_key, label, mode, token_hash, created_at, expires_at) VALUES (?, ?, 'B', 'x', 'managed', 'h', '2026-12-11', '2099-01-01')`).run(unit.credentialId, wf.id);
    raw.prepare('DELETE FROM notifications WHERE session_id = ?').run(unit.session.id);
    const sessionsBefore = (raw.prepare('SELECT COUNT(*) AS n FROM sessions').get() as any).n;
    raw.close();

    const reopened = createApp({ dbFile, llm: null, claudeBin: FAKE, notifyBin: NOTIFY });
    expect(reopened.db.prepare('SELECT status FROM run_units WHERE id = ?').get(unit.id)).toEqual({ status: 'Failed' });
    expect((reopened.db.prepare('SELECT revoked_reason FROM agent_credentials WHERE id = ?').get(unit.credentialId) as any).revoked_reason).toBe('Mission Control restarted; the session was not observed to end.');
    const n = reopened.db.prepare(`SELECT kind, body FROM notifications WHERE session_id = ?`).all(unit.session.id) as any[];
    expect(n.map((x) => x.kind)).toEqual(['session_stopped']);
    expect(n[0].body).toContain('was not observed');
    expect(reopened.db.prepare('SELECT status FROM workflow_stages WHERE id = ?').get(b1.id)).toEqual({ status: 'running' });
    expect((reopened.db.prepare('SELECT COUNT(*) AS n FROM sessions').get() as any).n).toBe(sessionsBefore);
    expect(reopened.db.prepare(`SELECT COUNT(*) AS n FROM sessions WHERE status = 'Running'`).get()).toEqual({ n: 0 });
    reopened.supervisor.shutdown();
    await reopened.notifier.idle();
    reopened.db.close();
  });
});
