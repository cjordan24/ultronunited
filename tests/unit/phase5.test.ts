// Phase 5 tests: launching, watching, limiting and stopping a session, against a real server, a
// real SQLite file and a real throwaway Git repository. The program launched is
// tests/fixtures/fake-claude.mjs, a stand-in that prints events in Claude Code's format: no real
// session is started and nothing is spent. Hook calls are posted the way an installed hook posts them.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../server/app.ts';
import { interpret } from '../../server/sessions.ts';

const FAKE = join(dirname(fileURLToPath(import.meta.url)), '../fixtures/fake-claude.mjs');
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'mc-p5-')));
const repo = join(tmp, 'sample repo');
let app: ReturnType<typeof createApp>;
let base: string;
let projectId: string;

async function api(method: string, path: string, body?: unknown) {
  const res = await fetch(base + path, { method, headers: body === undefined ? undefined : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json: any;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, json, text };
}
const g = (...args: string[]) => execFileSync('git', ['-C', repo, '-c', 'user.name=Test Author', '-c', 'user.email=test@example.invalid', ...args], { encoding: 'utf8' }).trim();
const user = (text: string) => ({ text, source: 'user' });
const LAUNCH = { budgetUsd: 1.5, maxMinutes: 240, acknowledged: true };

// A mission with enforcement installed, replacing whichever mission was installed before.
async function mission(prompt: string, structure: Record<string, unknown> = {}) {
  const a = (await api('POST', '/api/assignments', { projectId, title: 'CSV export', originalPrompt: prompt })).json;
  await api('PATCH', `/api/assignments/${a.id}`, { structure: { sections: { tasks: [user('Add a CSV export button')], relevantFiles: [user('src/reports.tsx')] }, ...structure } });
  for (const other of (await api('GET', '/api/assignments')).json) {
    const active = (await api('GET', `/api/assignments/${other.id}/enforcement`)).json.install;
    if (active) await api('POST', `/api/installs/${active.id}/uninstall`, {});
  }
  const install = (await api('POST', `/api/assignments/${a.id}/install`, {})).json;
  return { id: a.id as string, installId: install.id as string };
}
async function ended(sessionId: string, timeoutMs = 15000) {
  for (const start = Date.now(); Date.now() - start < timeoutMs;) {
    const s = (await api('GET', `/api/sessions/${sessionId}`)).json;
    if (s.status !== 'Running') return s;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('The session did not end in time.');
}
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

beforeAll(async () => {
  mkdirSync(join(repo, 'src'), { recursive: true });
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  writeFileSync(join(repo, 'package.json'), JSON.stringify({ name: 'sample', scripts: { test: 'vitest run', 'test:e2e': 'playwright test', build: 'vite build', 'bad name;rm': 'x test' } }));
  for (const f of ['reports.tsx', 'other.ts', 'billing.ts']) writeFileSync(join(repo, 'src', f), `export const ${f.split('.')[0]} = 1;\n`);
  writeFileSync(join(repo, '.gitignore'), '.claude/\n');
  g('add', '-A'); g('commit', '-q', '-m', 'Initial');
  app = createApp({ dbFile: join(tmp, 'data', 'mc.db'), llm: null, claudeBin: FAKE, minuteMs: 1500 });
  await new Promise<void>((r) => app.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
  projectId = (await api('POST', '/api/projects', { name: 'Sample', path: repo })).json.id;
});

afterAll(async () => {
  app.supervisor.shutdown();
  await new Promise((r) => app.server.close(r));
  app.db.close();
  rmSync(tmp, { recursive: true, force: true });
});

describe('reading the event stream', () => {
  const root = '/work/repo';
  it('keeps the tool, its target and the outcome, and never what was written or printed', () => {
    const edit = interpret({ type: 'assistant', parent_tool_use_id: null, message: { id: 'msg_1', usage: { input_tokens: 2, cache_creation_input_tokens: 5, cache_read_input_tokens: 7, output_tokens: 3 },
      content: [{ type: 'thinking', thinking: 'private' }, { type: 'text', text: 'x'.repeat(5000) }, { type: 'tool_use', id: 'toolu_1', name: 'Write', input: { file_path: '/work/repo/src/a.ts', content: 'BODY' } }] } }, root);
    expect(edit.events).toEqual([
      { kind: 'text', text: 'x'.repeat(2000), parent: null },
      { kind: 'tool', tool: 'Write', toolUseId: 'toolu_1', target: 'src/a.ts', parent: null },
    ]);
    expect(edit.usage).toEqual({ messageId: 'msg_1', tokens: { input: 2, output: 3, cacheRead: 7, cacheCreation: 5 } });
    expect(JSON.stringify(edit)).not.toContain('BODY');
    expect(JSON.stringify(edit)).not.toContain('private');

    const outside = interpret({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 't', name: 'Read', input: { file_path: '/etc/hosts' } }] } }, root);
    expect(outside.events[0].target).toBe('/etc/hosts'); // a path outside the project is shown in full, not made to look local
    const done = interpret({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'OUTPUT', is_error: true }] } }, root);
    expect(done).toEqual({ events: [], results: [{ toolUseId: 'toolu_1', isError: true }] });
  });

  it('recognises a subagent being started, and the closing report', () => {
    const task = interpret({ type: 'assistant', message: { id: 'm', content: [{ type: 'tool_use', id: 'toolu_9', name: 'Task', input: { subagent_type: 'qa', description: 'Check it', prompt: 'LONG PROMPT' } }] } }, root);
    expect(task.spawned).toEqual([{ toolUseId: 'toolu_9', agent: 'qa' }]);
    expect(task.events[0]).toMatchObject({ kind: 'agent', tool: 'Task', target: 'qa: Check it' });
    expect(JSON.stringify(task)).not.toContain('LONG PROMPT');

    const result = interpret({ type: 'result', subtype: 'success', is_error: false, total_cost_usd: 0.25, num_turns: 3, result: 'ok', usage: { input_tokens: 4, output_tokens: 9 },
      permission_denials: [{ tool_name: 'Bash', tool_input: { command: 'rm -rf x' } }] }, root).result;
    expect(result).toEqual({ isError: false, subtype: 'success', costUsd: 0.25, numTurns: 3, text: 'ok', tokens: { input: 4, output: 9, cacheRead: 0, cacheCreation: 0 }, denials: [{ tool: 'Bash', target: 'rm -rf x' }] });
  });

  it('reads nothing from input that is not an event it knows', () => {
    for (const junk of [null, 7, 'text', [], {}, { type: 'mystery' }, { type: 'assistant' }, { type: 'assistant', message: { content: 'not a list' } }, { type: 'result' }]) {
      expect(() => interpret(junk, root)).not.toThrow();
    }
    expect(interpret({ type: 'result' }, root).result).toMatchObject({ costUsd: null, numTurns: null, isError: false });
  });
});

describe('launching', () => {
  it('shows exactly what a launch would run, and refuses until its conditions are met', async () => {
    const a = (await api('POST', '/api/assignments', { projectId, title: 'Not installed', originalPrompt: 'Add a CSV export button' })).json;
    let plan = (await api('GET', `/api/assignments/${a.id}/launch-plan`)).json;
    expect(plan.problems.join(' ')).toContain('Enforcement for this mission is not installed');
    const refused = await api('POST', `/api/assignments/${a.id}/sessions`, LAUNCH);
    expect(refused.status).toBe(409);
    expect(refused.json.error).toContain('install them first');

    const m = await mission('Add a CSV export button', { resourceProfile: 'economy', sections: { tasks: [user('Add a CSV export button')], relevantFiles: [user('src/reports.tsx')], approvalConditions: [user('Ask before adding a dependency')] } });
    plan = (await api('GET', `/api/assignments/${m.id}/launch-plan`)).json;
    expect(plan.problems).toEqual([]);
    expect(plan.command).toEqual([FAKE, '-p', '--output-format', 'stream-json', '--verbose', '--model', 'claude-haiku-5-5', '--permission-mode', 'acceptEdits', '--max-budget-usd', '2',
      '--allowedTools', 'Bash(npm test)', 'Bash(npm test *)', 'Bash(npm run test)', 'Bash(npm run test *)', 'Bash(npm run test:e2e)', 'Bash(npm run test:e2e *)']);
    expect(plan.command.join(' ')).not.toMatch(/dangerously|bypassPermissions|bad name/);
    expect(plan).toMatchObject({ maxAgents: 1, blockLimit: 5, approvalConditions: ['Ask before adding a dependency'], allowedCommands: ['npm test', 'npm run test', 'npm run test:e2e'] });
    expect(plan.prompt).toContain('Add a CSV export button');
    expect(plan.prompt).toContain('src/reports.tsx');
    expect(plan.prompt).toContain('How to work in this session');

    // The user's confirmation, a budget and a time limit are all required, and only the two safe modes exist.
    for (const bad of [{ ...LAUNCH, acknowledged: false }, { budgetUsd: 1, maxMinutes: 5 }, { ...LAUNCH, budgetUsd: 0 }, { ...LAUNCH, budgetUsd: 500 }, { ...LAUNCH, maxMinutes: 0 },
      // Since M3 a session may use any model of the session list (Opus included, Director 2026-12-11); one outside it is still refused.
      { ...LAUNCH, permissionMode: 'bypassPermissions' }, { ...LAUNCH, model: 'claude-opus-4' }, { ...LAUNCH, model: 'opus' }, { ...LAUNCH, extra: 1 }]) {
      expect((await api('POST', `/api/assignments/${m.id}/sessions`, bad)).status, JSON.stringify(bad)).toBe(400);
    }
    expect((await api('GET', `/api/assignments/${m.id}/sessions`)).json).toEqual([]);

    await api('POST', `/api/assignments/${m.id}/scope-requests`, { description: 'Add a print stylesheet', reason: 'Asked for' });
    expect((await api('POST', `/api/assignments/${m.id}/sessions`, LAUNCH)).json.error).toContain('scope decision is waiting');
  });

  it('runs a session to its end and stores what it reported: events, measured usage and cost, never contents', async () => {
    const m = await mission('Add a CSV export button');
    const before = g('status', '--porcelain');
    const plan = (await api('GET', `/api/assignments/${m.id}/launch-plan`)).json;
    const started = await api('POST', `/api/assignments/${m.id}/sessions`, { ...LAUNCH, permissionMode: 'acceptEdits' });
    expect(started.status).toBe(200);
    expect(started.json).toMatchObject({ status: 'Running', costUsd: null, model: 'claude-sonnet-5-5', budgetUsd: 1.5, maxMinutes: 240, maxAgents: 3, blockLimit: 5 });
    const s = await ended(started.json.id);

    expect(s).toMatchObject({ status: 'Completed', exitStatus: 0, costUsd: 0.0123, numTurns: 4, claudeVersion: '2.1.335-fake', claudeSessionId: '00000000-0000-4000-8000-000000000001',
      agentsLaunched: ['regression-controller'], denials: [{ tool: 'Bash', target: 'curl https://example.invalid' }], endReason: 'The session reported that it finished.' });
    expect(s.tokens).toEqual({ input: 30, output: 70, cacheRead: 3000, cacheCreation: 300, final: true });
    expect(s.durationMs).toBeGreaterThan(0);
    expect(s.durationMs).not.toBe(1234); // measured here, not copied from the session's own figure
    // The program received the arguments the plan showed (with the chosen budget) and the prompt on standard input.
    expect(s.resultText).toContain(JSON.stringify([...plan.command.slice(1, 9), '--max-budget-usd', '1.5', ...plan.command.slice(11)]));
    expect(s.resultText).toContain(`prompt sha256 ${createHash('sha256').update(plan.prompt).digest('hex')}`);

    const events = (await api('GET', `/api/sessions/${s.id}/events`)).json;
    expect(events.map((e: any) => [e.kind, e.tool, e.target, e.agent, e.isError])).toEqual([
      ['started', null, '', null, null],
      ['text', null, '', null, null],
      ['tool', 'Write', 'src/reports.tsx', null, false],
      ['tool', 'Edit', 'src/other.ts', null, true],
      ['tool', 'Bash', 'npm test', null, false],
      ['agent', 'Task', 'regression-controller: Check for regressions', null, false],
      ['tool', 'Read', 'src/billing.ts', 'regression-controller', false],
      ['text', null, '', null, null],
      ['ended', null, '', null, null],
    ]);
    expect(events[1].text).toBe('I will add the export button.');
    expect((await api('GET', `/api/sessions/${s.id}/events?after=7`)).json.map((e: any) => e.seq)).toEqual([8, 9]);
    expect(s.eventCount).toBe(9);

    // Nothing written, printed, thought or sent to a subagent is stored anywhere.
    const stored = readFileSync(join(tmp, 'data', 'mc.db')).toString('latin1') + JSON.stringify([s, events, (await api('GET', '/api/audit')).json]);
    for (const secret of ['SECRET-FILE-BODY', 'SECRET-TOOL-OUTPUT', 'SECRET-THINKING', 'SECRET-OLD', 'SECRET-SUBAGENT-PROMPT']) expect(stored).not.toContain(secret);

    expect((await api('GET', `/api/assignments/${m.id}`)).json.state).toBe('Completed');
    expect((await api('GET', `/api/sessions?projectId=${projectId}`)).json[0].id).toBe(s.id);
    expect(g('status', '--porcelain')).toBe(before); // Mission Control itself changed nothing in the repository
    const audit = (await api('GET', '/api/audit')).json;
    expect(audit.some((a: any) => a.actor === 'user' && a.action === 'POST /api/assignments/:id/sessions')).toBe(true);
    expect(audit.some((a: any) => a.actor === 'mission-control' && a.action === 'session ended (Completed)' && a.targetId === s.id)).toBe(true);
  });

  it('ignores output that is not an event', async () => {
    const m = await mission('FAKE:noise please');
    const s = await ended((await api('POST', `/api/assignments/${m.id}/sessions`, LAUNCH)).json.id);
    expect(s).toMatchObject({ status: 'Completed', eventCount: 9 });
  });

  it('sends plan mode without pre-approved commands', async () => {
    const m = await mission('Plan the CSV export');
    const s = await ended((await api('POST', `/api/assignments/${m.id}/sessions`, { ...LAUNCH, permissionMode: 'plan' })).json.id);
    expect(s.resultText).toContain('"--permission-mode","plan","--max-budget-usd","1.5"]');
    expect(s.resultText).not.toContain('allowedTools');
  });
});

describe('stopping and limits', () => {
  it('allows one session per project, protects what it depends on, and stops it when the user says so', async () => {
    const m = await mission('FAKE:slow work');
    const s = (await api('POST', `/api/assignments/${m.id}/sessions`, LAUNCH)).json;
    expect((await api('GET', `/api/assignments/${m.id}`)).json.state).toBe('Running');

    const second = await api('POST', `/api/assignments/${m.id}/sessions`, LAUNCH);
    expect(second.status).toBe(409);
    expect(second.json.error).toContain('already running');
    for (const [method, path] of [['POST', `/api/installs/${m.installId}/uninstall`], ['POST', `/api/installs/${m.installId}/refresh`], ['DELETE', `/api/assignments/${m.id}`], ['DELETE', `/api/projects/${projectId}`]]) {
      const res = await api(method, path, method === 'POST' ? {} : undefined);
      expect(res.status, path).toBe(409);
      expect(res.json.error).toContain('A session is running');
    }

    // Wait for the session's first message, so there is usage to count before the stop.
    for (let i = 0; i < 100 && (await api('GET', `/api/sessions/${s.id}`)).json.eventCount < 2; i++) await new Promise((r) => setTimeout(r, 30));
    expect((await api('POST', `/api/sessions/${s.id}/stop`, {})).status).toBe(200);
    const done = await ended(s.id);
    expect(done).toMatchObject({ status: 'Cancelled', endReason: 'Stopped by you.', costUsd: null, numTurns: null });
    expect(done.tokens).toMatchObject({ final: false, output: 20 }); // counted from what arrived before the stop
    expect((await api('GET', `/api/assignments/${m.id}`)).json.state).toBe('Cancelled');
    expect((await api('POST', `/api/sessions/${s.id}/stop`, {})).status).toBe(409);
    const events = (await api('GET', `/api/sessions/${s.id}/events`)).json;
    expect(events.slice(-2).map((e: any) => [e.kind, e.text])).toEqual([['notice', 'Stopped by you.'], ['ended', 'Stopped by you.']]);
  });

  it('stops a session at its time limit', async () => {
    const m = await mission('FAKE:slow work');
    const s = await ended((await api('POST', `/api/assignments/${m.id}/sessions`, { ...LAUNCH, maxMinutes: 1 })).json.id); // a "minute" is 1.5 s in this test server
    expect(s).toMatchObject({ status: 'Blocked', endReason: 'Stopped by Mission Control: the time limit of 1 minute was reached.' });
    expect(s.durationMs).toBeGreaterThanOrEqual(1500);
    expect((await api('GET', `/api/assignments/${m.id}`)).json.state).toBe('Blocked');
  });

  it('stops a session that hooks keep blocking', async () => {
    const m = await mission('FAKE:slow work');
    const s = (await api('POST', `/api/assignments/${m.id}/sessions`, LAUNCH)).json;
    for (let i = 0; i < 5; i++) {
      expect((await api('GET', `/api/sessions/${s.id}`)).json.status).toBe('Running');
      await api('POST', `/api/hooks/${m.installId}/pre`, { hook_event_name: 'PreToolUse', cwd: repo, tool_name: 'Edit', tool_input: { file_path: join(repo, `src/outside-${i}.ts`) } });
    }
    const done = await ended(s.id);
    expect(done).toMatchObject({ status: 'Blocked', blockedCount: 5 });
    expect(done.endReason).toContain('hooks blocked or detected 5 actions');
    // What was blocked left scope decisions open, and they hold the next launch until decided.
    expect((await api('POST', `/api/assignments/${m.id}/sessions`, LAUNCH)).json.error).toContain('scope decision is waiting');
  });

  it('stops a session that starts more subagents than the resource profile allows', async () => {
    const m = await mission('FAKE:agents work', { resourceProfile: 'economy' });
    const s = await ended((await api('POST', `/api/assignments/${m.id}/sessions`, LAUNCH)).json.id);
    expect(s).toMatchObject({ status: 'Blocked', maxAgents: 1, agentsLaunched: ['alpha', 'beta'] });
    expect(s.endReason).toContain('started 2 different subagents and the mission\'s resource profile allows 1');
  });

  it('reports a spending-limit stop and a crash as what they were', async () => {
    let m = await mission('FAKE:budget work');
    let s = await ended((await api('POST', `/api/assignments/${m.id}/sessions`, LAUNCH)).json.id);
    expect(s).toMatchObject({ status: 'Blocked', costUsd: 0.5, exitStatus: 1, endReason: 'Claude Code stopped the session at its spending limit.' });

    m = await mission('FAKE:crash work');
    s = await ended((await api('POST', `/api/assignments/${m.id}/sessions`, LAUNCH)).json.id);
    expect(s).toMatchObject({ status: 'Failed', exitStatus: 3, costUsd: null });
    expect(s.endReason).toBe('Claude Code exited with status 3 without a closing report. It printed: fake failure on standard error');
    expect((await api('GET', `/api/assignments/${m.id}`)).json.state).toBe('Failed');
  });
});

describe('after sessions', () => {
  it('starts a final handoff with what the sessions reported, each line marked', async () => {
    const m = await mission('Add a CSV export button');
    await ended((await api('POST', `/api/assignments/${m.id}/sessions`, LAUNCH)).json.id);
    const crash = await mission('FAKE:crash work');
    await ended((await api('POST', `/api/assignments/${crash.id}/sessions`, LAUNCH)).json.id);

    const h = (await api('POST', '/api/handoffs', { projectId, assignmentId: m.id, kind: 'final', title: 'Final' })).json;
    expect(h.sections.resources).toMatch(/^- Session started \S+: Completed, model claude-sonnet-5-5 configured, but the session reported claude-haiku-5-5, \d+ s, 4 turns, \$0\.0123 reported by Claude Code against a limit of \$1\.50, 3330 input and 70 output tokens \(from a session record\)$/);
    expect(h.sections.changedFiles).toBe('- `src/reports.tsx` (an edit a session reported as done; changes made by shell commands are not listed) (from a session record)'); // the refused edit of src/other.ts is not listed
    expect(h.sections.agents).toMatch(/^- `regression-controller` was started in the session of \S+ \(from a session record\)$/);
    expect(h.sections.deviations).toBe('');
    expect(h.sections.completed).toBe(''); // nothing is claimed as completed work

    const failed = (await api('POST', '/api/handoffs', { projectId, assignmentId: crash.id, kind: 'final', title: 'Final' })).json;
    expect(failed.sections.deviations).toContain('ended as Failed: Claude Code exited with status 3');
    expect(failed.sections.resources).toContain('no cost reported');
    const initial = (await api('POST', '/api/handoffs', { projectId, assignmentId: m.id, kind: 'initial', title: 'Initial' })).json;
    expect(JSON.stringify(initial.sections)).not.toContain('session record');
  });

  it('stops running sessions on shutdown, and marks one it could not have watched as not observed', async () => {
    const dbFile = join(tmp, 'second', 'mc.db');
    const other = createApp({ dbFile, llm: null, claudeBin: FAKE });
    await new Promise<void>((r) => other.server.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${(other.server.address() as AddressInfo).port}`;
    const post = async (path: string, body: unknown, method = 'POST') => (await fetch(url + path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json() as Promise<any>;
    const repo2 = join(tmp, 'second repo');
    mkdirSync(repo2);
    execFileSync('git', ['init', '-q', '-b', 'main', repo2]);
    execFileSync('git', ['-C', repo2, '-c', 'user.name=T', '-c', 'user.email=t@example.invalid', 'commit', '-q', '--allow-empty', '-m', 'Initial']);
    const project = await post('/api/projects', { name: 'Second', path: repo2 });
    const a = await post('/api/assignments', { projectId: project.id, title: 'Slow', originalPrompt: 'FAKE:slow' });
    await post(`/api/assignments/${a.id}/install`, {});
    const s = await post(`/api/assignments/${a.id}/sessions`, LAUNCH);
    expect(s.status).toBe('Running');

    other.supervisor.shutdown();
    const row = other.db.prepare('SELECT status, end_reason FROM sessions WHERE id = ?').get(s.id);
    expect(row).toEqual({ status: 'Cancelled', end_reason: 'Stopped because Mission Control was shut down.' });
    expect((await post(`/api/assignments/${a.id}/sessions`, LAUNCH)).error).toContain('shutting down');
    await new Promise((r) => other.server.close(r));
    other.db.close();

    // A row left as Running by a Mission Control that died without closing it.
    const raw = new Database(dbFile);
    raw.prepare(`UPDATE sessions SET status = 'Running', ended_at = NULL WHERE id = ?`).run(s.id);
    raw.close();
    const reopened = createApp({ dbFile, llm: null, claudeBin: FAKE });
    expect(reopened.db.prepare('SELECT status, end_reason FROM sessions WHERE id = ?').get(s.id))
      .toEqual({ status: 'Failed', end_reason: 'Mission Control stopped while this session was running, so how it ended was not observed.' });
    expect(reopened.db.prepare('SELECT state FROM assignments WHERE id = ?').get(a.id)).toEqual({ state: 'Failed' });
    reopened.supervisor.shutdown();
    reopened.db.close();
  });

  it('says so when the program cannot be found', async () => {
    const dbFile = join(tmp, 'third', 'mc.db');
    const other = createApp({ dbFile, llm: null, claudeBin: join(tmp, 'no-such-program') });
    await new Promise<void>((r) => other.server.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${(other.server.address() as AddressInfo).port}`;
    const post = async (path: string, body: unknown) => (await fetch(url + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json() as Promise<any>;
    const project = await post('/api/projects', { name: 'Second again', path: join(tmp, 'second repo') });
    const a = await post('/api/assignments', { projectId: project.id, title: 'Missing', originalPrompt: 'x' });
    await post(`/api/assignments/${a.id}/install`, {});
    const s = await post(`/api/assignments/${a.id}/sessions`, LAUNCH);
    let row: any;
    for (let i = 0; i < 100 && (row = other.db.prepare('SELECT status, end_reason FROM sessions WHERE id = ?').get(s.id) as any).status === 'Running'; i++) await new Promise((r) => setTimeout(r, 30));
    expect(row.status).toBe('Failed');
    expect(row.end_reason).toContain('Claude Code was not found');
    const active = other.db.prepare(`SELECT id FROM installs WHERE status = 'installed'`).get() as any;
    await post(`/api/installs/${active.id}/uninstall`, {});
    other.supervisor.shutdown();
    await new Promise((r) => other.server.close(r));
    other.db.close();
  });
});

// `alive` is kept for the stop test below: a stopped session's program must really be gone.
describe('the stopped program', () => {
  it('is no longer running after a stop', async () => {
    const m = await mission('FAKE:slow work');
    const s = (await api('POST', `/api/assignments/${m.id}/sessions`, LAUNCH)).json;
    const pids = execFileSync('pgrep', ['-f', 'fake-claude.mjs'], { encoding: 'utf8' }).trim().split('\n').map(Number);
    expect(pids.length).toBeGreaterThan(0);
    await api('POST', `/api/sessions/${s.id}/stop`, {});
    await ended(s.id);
    await new Promise((r) => setTimeout(r, 100));
    expect(pids.filter(alive)).toEqual([]);
  });
});
