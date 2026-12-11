// One-off check of M3's stage units against the real Claude Code program (authorized by the Director, 2026-12-11).
// NOT a test and never run by the test suite. It starts ONE real session on your Claude Code account:
// one read-only stage unit (A1 of the United fixture), Haiku 5.5 at low effort, in a throwaway repository,
// with a $0.50 spending limit and a 5-minute time limit. Run it by hand:   npx tsx scripts/real-stage-check.ts
//
// What it settles: which model the opening event names and which model the API's own messages name (is
// "reported" more than an echo of --model?), whether --effort is accepted, the cost Claude Code reports under
// this sign-in, and that the managed credential, hooks, branch and notifications behave as with the stand-in.
// Claude Code is started through a small pass-through that copies what it prints into the throwaway folder,
// so that only the fields named in `fieldsOf` are read from it; the folder is deleted at the end.
// Nothing is written into this repository.
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server/app.ts';

// MC_CHECK_DRY_RUN=1 runs the same script with the stand-in instead, to check the script itself; it costs nothing.
const REAL = process.env.MC_CHECK_DRY_RUN ? join(import.meta.dirname, '../tests/fixtures/fake-claude.mjs') : execFileSync('which', ['claude'], { encoding: 'utf8' }).trim();
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'mc-real-stage-')));
const repo = join(tmp, 'repo');
const STREAM = join(tmp, 'stream.jsonl');
const PASS = join(tmp, 'claude-pass-through.mjs');
writeFileSync(PASS, `#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { appendFileSync } from 'node:fs';
const c = spawn(${JSON.stringify(REAL)}, process.argv.slice(2), { stdio: ['inherit', 'pipe', 'inherit'] });
const session = process.argv.includes('-p'); // the --help and --version probes are not copied
c.stdout.on('data', (d) => { if (session) appendFileSync(${JSON.stringify(STREAM)}, d); process.stdout.write(d); });
for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => c.kill(s));
c.on('exit', (code, signal) => process.exit(code ?? (signal ? 143 : 1)));
`);
chmodSync(PASS, 0o755);

const git = (...args: string[]) => execFileSync('git', ['-C', repo, '-c', 'user.name=Check', '-c', 'user.email=check@example.invalid', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
execFileSync('git', ['init', '-q', '-b', 'main', repo]);
writeFileSync(join(repo, 'README.md'), '# Throwaway repository for a Mission Control check\n');
git('add', '-A'); git('commit', '-q', '-m', 'Initial');
const before = { head: git('rev-parse', 'HEAD'), status: git('status', '--porcelain') };

const app = createApp({ dbFile: join(tmp, 'data', 'mc.db'), llm: null, claudeBin: PASS });
await new Promise<void>((r) => app.server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
const call = async (method: string, path: string, body?: unknown) =>
  (await fetch(base + path, { method, headers: body === undefined ? undefined : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })).json() as Promise<any>;
const fixtures = join(import.meta.dirname, '../tests/fixtures/united');
const files = readdirSync(fixtures).map((name) => ({ name, content: readFileSync(join(fixtures, name), 'utf8') }));

const project = await call('POST', '/api/projects', { name: 'Real stage check', path: repo });
const preview = await call('POST', `/api/projects/${project.id}/workflows/import/preview`, { template: 'united', files });
const wf = (await call('POST', `/api/projects/${project.id}/workflows/import`, { template: 'united', files, previewHash: preview.previewHash, confirmed: true })).workflow;
const stageOf = async (k: string) => (await call('GET', `/api/workflows/${wf.id}`)).stages.find((s: any) => s.key === k);
const taskOf = async (k: string) => (await call('GET', `/api/workflows/${wf.id}`)).stages.flatMap((s: any) => s.tasks).find((t: any) => t.key === k);
// A1's tasks depend on B1.02 (the snapshot); the Director verifies it, as the tests do.
const b102 = await taskOf('B1.02');
await call('POST', `/api/tasks/${b102.id}/status`, { status: 'ready_for_verification', evidence: 'throwaway repository, initial commit' });
await call('POST', `/api/tasks/${b102.id}/status`, { status: 'verified' });
const a1 = await stageOf('A1');
await call('POST', `/api/stages/${a1.id}/gates`, { kind: 'start', approved: true, reason: 'Real-session check authorized by the Director, 2026-12-11.' });
const mission = await call('POST', '/api/assignments', { projectId: project.id, title: 'Real stage check', originalPrompt: 'A check of Mission Control with the real Claude Code.' });
const models = await call('GET', '/api/session-models?refresh=1');
// The first check (2026-12-11, MC_CHECK_PART=basic). The session ran the shell's whoami, not the agent command.
const BASIC = 'This is a short check of Mission Control, not the real stage. Do NOT carry out the stage\'s tasks. Do only this, then stop: run the agent command `whoami` once and note whose credential it is; write A1-DESIGN.md with two lines, a heading "Check" and the sentence "Written by a Mission Control check session."; commit it on your branch with the message "Check"; then reply with one short paragraph.';
// The second check (authorized 2026-12-11): the agent command itself, each command named exactly.
const AGENT = 'This is a short check of Mission Control, not the real stage. Do NOT carry out the stage\'s tasks. Run exactly these shell commands, in this order, each once, and nothing else of your own: '
  + '(1) `sh .claude/hooks/mc-agent.sh whoami` '
  + '(2) `sh .claude/hooks/mc-agent.sh status --task A1.01 --status in_progress` '
  + '(3) `sh .claude/hooks/mc-agent.sh post --stage A1 --kind update --message "Check: the agent command works from a real session."` '
  + 'Then write A1-DESIGN.md with two lines, a heading "Check" and the sentence "Written by a Mission Control check session.", and commit it on your branch with the message "Check". '
  + 'Then (4) `sh .claude/hooks/mc-agent.sh report --stage A1 --status partial --report A1-DESIGN.md --reset-safe yes --summary "Check only." --reason "A check of the agent command, not the stage\'s work."` '
  + 'If any command is refused, do not retry or work around it; say so. Then reply with one short paragraph saying what each command answered.';
const assignment = await call('POST', `/api/stages/${a1.id}/assignments`, { execution: 'managed', access: 'read-only', assignmentId: mission.id, model: 'claude-haiku-5-5', effort: 'low', approved: true,
  reason: process.env.MC_CHECK_PART === 'basic' ? BASIC : AGENT });
if (!assignment.id) { console.error('Assignment refused:', assignment); process.exit(1); }
const plan = await call('GET', `/api/stages/${a1.id}/launch-plan`);
if (plan.problems?.length) { console.error('Launch plan has problems:', plan.problems); process.exit(1); }
let run = await call('POST', `/api/stages/${a1.id}/launch`, { budgetUsd: 0.5, maxMinutes: 5, acknowledged: true });
if (!run.id) { console.error('Launch refused:', run); process.exit(1); }
while (run.status === 'Running') { await new Promise((r) => setTimeout(r, 1000)); run = await call('GET', `/api/runs/${run.id}`); }
await app.notifier.idle();

// Only these fields of what Claude Code printed are read: no text, tool input or output.
function fieldsOf(line: string) {
  try {
    const e = JSON.parse(line);
    if (e.type === 'system' && e.subtype === 'init') return { type: 'init', model: e.model, version: e.claude_code_version, permissionMode: e.permissionMode };
    if (e.type === 'assistant') return { type: 'assistant', model: e.message?.model, subagent: !!e.parent_tool_use_id };
    if (e.type === 'result') return { type: 'result', subtype: e.subtype, isError: e.is_error, costUsd: e.total_cost_usd, turns: e.num_turns, modelUsage: e.modelUsage ? Object.keys(e.modelUsage) : null };
    return null;
  } catch { return { type: 'unparsed' }; }
}
const seen = existsSync(STREAM) ? readFileSync(STREAM, 'utf8').split('\n').filter(Boolean).map(fieldsOf).filter(Boolean) : [];
const unit = run.units[0];
const s = unit.session;
const creds = await call('GET', `/api/workflows/${wf.id}/credentials`);
console.log(JSON.stringify({
  signIn: models.auth ?? models.capabilities?.auth ?? null,
  effortsOffered: models.capabilities?.effortLevels,
  plan: { model: plan.model, effort: plan.effort, access: plan.access, files: plan.files, permissionMode: plan.permissionMode },
  run: { status: run.status, endReason: run.endReason, costUsd: run.costUsd },
  unit: { status: unit.status, endReason: unit.endReason, branch: unit.branch, commitCount: unit.commitCount },
  session: s && { status: s.status, endReason: s.endReason, model: s.model, reportedModel: s.reportedModel, effort: s.effort, costUsd: s.costUsd, budgetUsd: s.budgetUsd, turns: s.numTurns, seconds: Math.round((s.durationMs ?? 0) / 1000), blocked: s.blockedCount, denials: s.denials, report: s.resultText.slice(0, 400) },
  events: s ? (await call('GET', `/api/sessions/${s.id}/events`)).map((e: any) => [e.kind, e.tool, e.target, e.isError, e.text.slice(0, 120)]) : [],
  stream: { init: seen.filter((x: any) => x.type === 'init'), assistantModels: [...new Set(seen.filter((x: any) => x.type === 'assistant').map((x: any) => `${x.model}${x.subagent ? ' (subagent)' : ''}`))], result: seen.filter((x: any) => x.type === 'result'), unparsed: seen.filter((x: any) => x.type === 'unparsed').length },
  sessionModels: (await call('GET', '/api/session-models')).models.map((m: any) => [m.id, m.status]),
  credential: creds.filter((c: any) => c.mode === 'managed').map((c: any) => [c.ownerKey, c.revokedReason]),
  stageAfter: (await stageOf('A1')).status,
  // What the server recorded from the agent command, if the session used it.
  agentWrites: {
    a101: await (async () => { const t = await taskOf('A1.01'); return { status: t.status, history: (await call('GET', `/api/tasks/${t.id}/history`)).map((e: any) => [e.actor, e.toStatus]) }; })(),
    notesByA: (await call('GET', `/api/workflows/${wf.id}/notes?author=A`)).map((n: any) => [n.kind, n.via ?? null, n.body.slice(0, 80)]),
    stageHistory: (await call('GET', `/api/stages/${a1.id}/history`)).map((e: any) => [e.actor, e.fromStatus, e.toStatus, (e.reason ?? '').slice(0, 80)]),
  },
  notifications: (await call('GET', `/api/notifications?workflowId=${wf.id}`)).map((n: any) => [n.kind, n.title]),
  branchFile: unit.branch ? (() => { try { return git('show', `${unit.branch}:A1-DESIGN.md`).slice(0, 200); } catch { return 'not on the branch'; } })() : null,
  checkoutUnchanged: { head: git('rev-parse', 'HEAD') === before.head, status: git('status', '--porcelain') === before.status, claudeFolder: existsSync(join(repo, '.claude')) },
}, null, 2));

if (unit.worktree) await call('POST', `/api/units/${unit.id}/remove`, { confirm: true });
app.supervisor.shutdown();
await app.notifier.idle();
await new Promise((r) => app.server.close(r));
app.db.close();
rmSync(tmp, { recursive: true, force: true });
