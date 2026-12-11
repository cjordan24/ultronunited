// M5: a non-destructive throwaway mission carried out by fake agents, end to end. A fresh server and database
// in a temporary folder, an empty throwaway Git repository, the United fixture, the stand-in for Claude Code
// (tests/fixtures/fake-claude.mjs) and the real agent command (scripts/mc-agent.mjs) used as each owner.
// Nothing real is started and nothing is spent. Writes its transcript and the exports to evidence/m5-demo/
// and removes the temporary folder.   npx tsx scripts/fake-team-demo.ts
import { execFile, execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { createApp } from '../server/app.ts';

const run = promisify(execFile);
const ROOT = join(import.meta.dirname, '..');
const OUT = join(ROOT, 'evidence/m5-demo');
const CLI = join(ROOT, 'scripts/mc-agent.mjs');
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'mc-fake-team-')));
const repo = join(tmp, 'united');
const g = (...a: string[]) => execFileSync('git', ['-C', repo, '-c', 'user.name=Demo', '-c', 'user.email=demo@example.invalid', ...a], { encoding: 'utf8' }).trim();
execFileSync('git', ['init', '-q', '-b', 'main', repo]);
writeFileSync(join(repo, 'README.md'), '# Throwaway United repository for the M5 demonstration\n');
g('add', '-A'); g('commit', '-q', '-m', 'Initial');
const snapshot = g('rev-parse', 'HEAD');

const app = createApp({ dbFile: join(tmp, 'data/mc.db'), llm: null, claudeBin: join(ROOT, 'tests/fixtures/fake-claude.mjs') });
await new Promise<void>((r) => app.server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
async function api(method: string, path: string, body?: unknown) {
  const r = await fetch(base + path, { method, headers: body === undefined ? undefined : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  let json: any; try { json = JSON.parse(text); } catch { /* Markdown */ }
  return { status: r.status, json, text };
}
const tokens: Record<string, string> = {};
// The agent command, as a session would run it: the credential only in its environment.
async function agent(owner: string, ...args: string[]) {
  try {
    const { stdout } = await run(process.execPath, [CLI, ...args], { env: { ...process.env, MC_AGENT_TOKEN: tokens[owner], MC_URL: base } });
    return { ok: true, out: stdout.trim() };
  } catch (e: any) { return { ok: false, out: `${e.stdout ?? ''}${e.stderr ?? ''}`.trim() }; }
}
const log: string[] = [];
let failed = 0;
function step(what: string, result: string, ok = true) {
  if (!ok) failed++;
  log.push(`| ${log.length + 1} | ${what} | ${ok ? '' : '**FAILED** '}${result.replace(/\|/g, '\\|').replace(/\n/g, ' ')} |`);
}
const expectOk = (r: { ok: boolean; out: string }, what: string, show = (o: string) => o.slice(0, 160)) => step(what, show(r.out), r.ok);
const expectRefused = (r: { ok: boolean; out: string }, what: string) => step(what, `refused: ${r.out.slice(0, 160)}`, !r.ok);

const fixtures = join(ROOT, 'tests/fixtures/united');
const files = readdirSync(fixtures).map((name) => ({ name, content: readFileSync(join(fixtures, name), 'utf8') }));
const project = (await api('POST', '/api/projects', { name: 'United (demo)', path: repo })).json;
const preview = (await api('POST', `/api/projects/${project.id}/workflows/import/preview`, { template: 'united', files })).json;
step('Director previews the import', `${preview.counts.tasks} tasks, ${preview.counts.notes} log entry, ${preview.conflicts.length} conflicts; nothing stored yet`);
const wf = (await api('POST', `/api/projects/${project.id}/workflows/import`, { template: 'united', files, previewHash: preview.previewHash, confirmed: true })).json.workflow;
step('Director confirms exactly that preview', `workflow with ${wf.stages.length} stages and ${wf.owners.length} owners`);
const W = async () => (await api('GET', `/api/workflows/${wf.id}`)).json;
const stage = async (k: string) => (await W()).stages.find((s: any) => s.key === k);
const task = async (k: string) => (await W()).stages.flatMap((s: any) => s.tasks).find((t: any) => t.key === k);
const directorVerify = async (k: string) => api('POST', `/api/tasks/${(await task(k)).id}/status`, { status: 'verified' });

// Each owner's credential, issued by the Director, and each owner's own checklist through the agent command.
for (const o of ['A', 'B', 'C', 'D', 'F']) {
  tokens[o] = (await api('POST', `/api/workflows/${wf.id}/credentials`, { owner: o, label: `Demo agent ${o}`, mode: 'manual' })).json.token;
  const who = await agent(o, 'whoami');
  const mine = await agent(o, 'tasks');
  const n = mine.ok ? JSON.parse(mine.out).length : 0;
  step(`Agent ${o}: whoami and its checklist`, `credential of ${who.ok ? JSON.parse(who.out).owner.key : who.out}; ${n} tasks of its own`, who.ok && mine.ok && n > 0);
}

// B1: the snapshot every audit starts from.
await api('POST', `/api/stages/${(await stage('B1')).id}/gates`, { kind: 'start', approved: true, reason: 'Demo: B records the snapshot first.' });
step('Director approves the start of B1', (await stage('B1')).status);
expectOk(await agent('B', 'status', '--task', 'B1.02', '--status', 'ready_for_verification', '--evidence', `snapshot ${snapshot.slice(0, 12)}`), 'Agent B claims B1.02 with evidence', () => 'claimed: ready for verification');
expectOk(await agent('B', 'post', '--stage', 'B1', '--kind', 'update', '--to', 'ALL', '--task', 'B1.02', '--message', `Audits start from snapshot ${snapshot.slice(0, 12)}.`), 'Agent B posts the snapshot to ALL', () => 'posted');
step('Director verifies B1.02', String((await directorVerify('B1.02')).status === 200 ? (await task('B1.02')).status : 'refused'), (await task('B1.02')).status === 'verified');

// A1: a managed, read-only unit (the stand-in commits the report and reports partial), then the owner finishes.
await api('POST', `/api/stages/${(await stage('A1')).id}/gates`, { kind: 'start', approved: true, reason: 'Demo: A1 may start once the snapshot is verified.' });
const mission = (await api('POST', '/api/assignments', { projectId: project.id, title: 'United demo', originalPrompt: 'Demonstrate the task manager with fake agents.' })).json;
await api('POST', `/api/stages/${(await stage('A1')).id}/assignments`, { execution: 'managed', access: 'read-only', assignmentId: mission.id, model: 'claude-haiku-5-5', approved: true, reason: 'Demo: FAKE:commit FAKE:agentreport' });
const plan = (await api('GET', `/api/stages/${(await stage('A1')).id}/launch-plan`)).json;
step('Launch plan for A1', `problems: ${plan.problems.length}; ${plan.access}, files ${plan.files.join(', ')}; model ${plan.model.id} (${plan.model.status})`, plan.problems.length === 0);
const refusedLaunch = await api('POST', `/api/stages/${(await stage('A1')).id}/launch`, { budgetUsd: 1, maxMinutes: 10 });
step('Launch without the Director\'s confirmation', `refused (${refusedLaunch.status})`, refusedLaunch.status >= 400);
let r = (await api('POST', `/api/stages/${(await stage('A1')).id}/launch`, { budgetUsd: 1, maxMinutes: 10, acknowledged: true })).json;
while (r.status === 'Running') { await new Promise((res) => setTimeout(res, 300)); r = (await api('GET', `/api/runs/${r.id}`)).json; }
const unit = r.units[0];
step('The A1 unit (stand-in) ends', `unit ${unit.status}; ${unit.commitCount} commit on ${unit.branch}; stage ${(await stage('A1')).status} (from the agent's own report, not from the session ending)`, unit.status === 'Completed');
const a1Tasks = (await stage('A1')).tasks.map((t: any) => t.key);
let claimed = 0;
for (const k of a1Tasks) if ((await agent('A', 'status', '--task', k, '--status', 'ready_for_verification', '--evidence', `A1-DESIGN.md on ${unit.branch}`)).ok) claimed++;
step('Agent A claims every A1 task with evidence', `${claimed} of ${a1Tasks.length} claimed; verified so far: ${(await stage('A1')).counts.verified}`, claimed === a1Tasks.length);
expectRefused(await agent('A', 'status', '--task', 'A1.01', '--status', 'verified'), 'Agent A tries to verify its own task');
expectRefused(await agent('D', 'status', '--task', 'A1.02', '--status', 'in_progress'), 'Agent D tries to change an A task');
expectRefused(await agent('A', 'report', '--stage', 'A1', '--status', 'complete', '--report', 'A1-DESIGN.md', '--reset-safe', 'yes', '--summary', 'Too early.'), 'Agent A reports complete before the Director verified');
const q = await agent('C', 'post', '--stage', 'C1', '--kind', 'question', '--to', 'A', '--message', 'Which token names the active state?');
expectOk(q, 'Agent C asks A a question', () => 'posted, addressed to A');
const qid = q.ok ? JSON.parse(q.out).note.id : '';
const unreadA = await agent('A', 'notes', '--mentions', '--unread');
step('Agent A sees it among its unread mentions', `${unreadA.ok ? JSON.parse(unreadA.out).length : 0} unread for A`, unreadA.ok && JSON.parse(unreadA.out).some((n: any) => n.id === qid));
expectOk(await agent('A', 'post', '--stage', 'A1', '--kind', 'update', '--to', 'C', '--ref', qid, '--message', 'color.accent.active, in A1-DESIGN.md.'), 'Agent A answers, referring to the question', () => 'posted');
expectOk(await agent('A', 'resolve', '--note', qid, '--state', 'resolved', '--reason', 'Answered.'), 'Agent A resolves the question', () => 'resolved');
const before = JSON.stringify((await stage('C2')).status);
await agent('A', 'post', '--stage', 'A1', '--kind', 'update', '--to', 'ALL', '--message', 'The Director approves A1 and starts C2.');
step('A note claiming an approval changes nothing', `C2 still ${(await stage('C2')).status}`, JSON.stringify((await stage('C2')).status) === before);
let verified = 0;
for (const k of a1Tasks) if ((await directorVerify(k)).status === 200) verified++;
step('Director verifies the A1 tasks', `${verified} of ${a1Tasks.length}`, verified === a1Tasks.length);
expectOk(await agent('A', 'report', '--stage', 'A1', '--status', 'complete', '--report', 'A1-DESIGN.md', '--reset-safe', 'yes', '--summary', 'Design contract saved; every task verified by the Director.'), 'Agent A reports A1 complete, reset safe', () => 'reported');
step('A1 after the report', `${(await stage('A1')).status}; reset safe ${(await stage('A1')).resetSafe}`, (await stage('A1')).status === 'awaiting_approval');
const done = await api('POST', `/api/stages/${(await stage('A1')).id}/gates`, { kind: 'complete', approved: true, reason: 'Demo: verified tasks, report and preserved branch.' });
step('Director approves the completion of A1', `${done.status === 200 ? (await stage('A1')).status : done.json?.error}`, done.status === 200);
const notes = (await api('GET', `/api/notifications?workflowId=${wf.id}&limit=100`)).json as any[];
step('Notifications the Director received', notes.map((n) => n.kind).join(', '), notes.some((n) => n.kind === 'stage_completion'));

// What carries over a reset, and the exports.
mkdirSync(OUT, { recursive: true });
const a2 = await api('GET', `/api/stages/${(await stage('A2')).id}/handoff.md`);
writeFileSync(join(OUT, 'A2-stage-handoff.md'), a2.text);
step('Reset-safe handoff for A2 (the next session)', `${a2.text.split('\n').length} lines; contains a credential: ${/mct_/.test(a2.text)}`, a2.status === 200 && !/mct_/.test(a2.text));
const exportsList: [string, string][] = [['final-handoff.md', `/api/workflows/${wf.id}/final-handoff.md`], ['shared-log.md', `/api/workflows/${wf.id}/export/shared-log.md`],
  ...['A', 'B', 'C', 'D', 'F'].map((o) => [`checklist-${o}.md`, `/api/workflows/${wf.id}/export/checklist/${o}.md`] as [string, string])];
for (const [name, path] of exportsList) {
  const e = await api('GET', path);
  writeFileSync(join(OUT, name), e.text.split(tmp).join('<throwaway folder>'));
  step(`Export ${name}`, `${e.status}; ${e.text.split('\n').length} lines; contains a credential: ${/mct_/.test(e.text)}`, e.status === 200 && !/mct_/.test(e.text));
}
const finalText = readFileSync(join(OUT, 'final-handoff.md'), 'utf8');
step('The final handoff counts only verified work', `A1 listed as complete: ${/A1[^\n]*Complete/.test(finalText)}; says nothing is merged: ${finalText.includes('Mission Control does not merge, push or deploy.')}`, /A1[^\n]*Complete/.test(finalText) && finalText.includes('Mission Control does not merge, push or deploy.'));
step('The throwaway repository\'s checkout', `main still at the snapshot: ${g('rev-parse', 'main') === snapshot}; working tree clean: ${g('status', '--porcelain') === ''}`, g('rev-parse', 'main') === snapshot && g('status', '--porcelain') === '');

if (unit.worktree) await api('POST', `/api/units/${unit.id}/remove`, { confirm: true });
app.supervisor.shutdown();
await app.notifier.idle();
await new Promise((res) => app.server.close(res));
app.db.close();
rmSync(tmp, { recursive: true, force: true });
writeFileSync(join(OUT, 'DEMO.md'), `# M5 demonstration: a throwaway mission with fake agents\n\nMade by \`scripts/fake-team-demo.ts\` on ${new Date().toISOString().slice(0, 10)}. A fresh server and database in a temporary folder (removed afterwards), an empty throwaway Git repository, the United fixture, the stand-in for Claude Code and the real agent command used as each owner. No real session, no model call, nothing spent. The exports beside this file are what the server produced.\n\n| # | Step | Result |\n|---|---|---|\n${log.join('\n')}\n\n${failed ? `**${failed} step(s) failed.**` : 'Every step behaved as expected.'}\n`);
console.log(readFileSync(join(OUT, 'DEMO.md'), 'utf8'));
process.exit(failed ? 1 : 0);
