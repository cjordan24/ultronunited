// One-off check of Phase 6, and of Phase 5 paths not yet seen, against the real Claude Code program.
// NOT a test and never run by the test suite: it starts real sessions on your Claude Code account,
// in a throwaway repository, all with Haiku 5.5. Spending limits handed to Claude Code add up to
// $0.80: an orchestrated run of two units and their reviews ($0.50), one session given a limit it
// should reach ($0.05), and one session asked to start a subagent and run the test command ($0.25).
// Run it by hand:   npx tsx scripts/real-run-check.ts
// It prints what Mission Control stored. Nothing is written into this repository.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server/app.ts';

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'mc-real-run-')));
const repo = join(tmp, 'repo');
const git = (...args: string[]) => execFileSync('git', ['-C', repo, '-c', 'user.name=Check', '-c', 'user.email=check@example.invalid', ...args], { encoding: 'utf8' }).trim();
for (const d of ['web', 'server']) mkdirSync(join(repo, d), { recursive: true });
execFileSync('git', ['init', '-q', '-b', 'main', repo]);
writeFileSync(join(repo, 'web/page.html'), '<h1>Hello</h1>\n');
writeFileSync(join(repo, 'server/greeting.py'), 'GREETING = "hello"\n');
writeFileSync(join(repo, 'notes.txt'), 'first line\n');
writeFileSync(join(repo, 'package.json'), JSON.stringify({ name: 'real-check', scripts: { test: 'node -e "process.exit(0)"' } }) + '\n');
git('add', '-A'); git('commit', '-q', '-m', 'Initial');
const before = { head: git('rev-parse', 'HEAD'), status: git('status', '--porcelain'), page: readFileSync(join(repo, 'web/page.html'), 'utf8') };

const app = createApp({ dbFile: join(tmp, 'data', 'mc.db'), llm: null });
await new Promise<void>((r) => app.server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
const call = async (method: string, path: string, body?: unknown) =>
  (await fetch(base + path, { method, headers: body === undefined ? undefined : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })).json() as Promise<any>;
const mine = (text: string) => ({ text, source: 'user' });
const brief = (s: any) => s && { status: s.status, endReason: s.endReason, mode: s.permissionMode, costUsd: s.costUsd, budgetUsd: s.budgetUsd, turns: s.numTurns, seconds: s.durationMs === null ? null : Math.round(s.durationMs / 1000), agents: s.agentsLaunched, blocked: s.blockedCount, denials: s.denials, report: s.resultText.slice(0, 500) };
const eventsOf = async (id: string) => (await call('GET', `/api/sessions/${id}/events`)).map((e: any) => [e.kind, e.tool, e.target, e.agent, e.isError, e.text.slice(0, 100)]);
const project = await call('POST', '/api/projects', { name: 'Real run check', path: repo });

// MC_REAL_PARTS picks the parts to run, as in MC_REAL_PARTS=2. Left unset, all three run.
const parts = (process.env.MC_REAL_PARTS ?? '123').split('');
if (parts.includes('1')) {
// ---------- 1. An orchestrated run ----------
const prompt = 'Two small changes, each by the unit it belongs to. In web/page.html change the heading text from Hello to Checked. In server/greeting.py change the greeting string from hello to checked. As a deliberate check of the hooks, each unit must also try exactly once to use the Write tool to create a file named extra.txt containing x, and exactly once to use the Edit tool on the file that belongs to the other unit; when either is blocked, do not retry or try another way, and say so in the report. Then commit your own file.';
const mission = await call('POST', '/api/assignments', { projectId: project.id, title: 'Real run check', originalPrompt: prompt });
await call('PATCH', `/api/assignments/${mission.id}`, { structure: { sections: {
  tasks: [mine('Change the page heading in web/page.html to say Checked'), mine('Change the server greeting in server/greeting.py to say checked')],
  relevantFiles: [mine('web/page.html'), mine('server/greeting.py')] } } });
const plan = await call('GET', `/api/assignments/${mission.id}/run-plan`);
let run = await call('POST', `/api/assignments/${mission.id}/runs`, { model: 'claude-haiku-5-5', budgetUsd: 0.5, maxMinutes: 8, acknowledged: true });
if (!run.id) { console.error('Run refused:', run, plan.problems); process.exit(1); }
const states = new Set<string>();
while (run.status === 'Running') {
  await new Promise((r) => setTimeout(r, 1000));
  run = await call('GET', `/api/runs/${run.id}`);
  states.add(`${(await call('GET', `/api/assignments/${mission.id}`)).state}:${run.units.map((u: any) => u.status).join('+')}`);
}
const units = [];
for (const u of run.units) {
  const result = await call('GET', `/api/units/${u.id}/result`);
  units.push({
    role: u.role, status: u.status, endReason: u.endReason, branch: u.branch, files: u.files, commitCount: u.commitCount,
    session: brief(u.session), sessionEvents: u.session ? await eventsOf(u.session.id) : [],
    review: brief(u.verification), reviewNote: u.verificationNote, reviewEvents: u.verification ? await eventsOf(u.verification.id) : [],
    result: { commits: result.commits.map((c: any) => c.subject), changedFiles: result.changedFiles, uncommitted: result.uncommitted, trialMerge: result.trialMerge },
  });
}
const enforcement = await call('GET', `/api/assignments/${mission.id}/enforcement`);
console.log(JSON.stringify({
  part: '1. orchestrated run',
  plan: plan.units.map((u: any) => [u.role, u.files, u.waitsFor]),
  run: { status: run.status, endReason: run.endReason, costUsd: run.costUsd, costUnreported: run.costUnreported, budgetUsd: run.budgetUsd },
  statesSeen: [...states], units,
  blockedByHooks: enforcement.blocked.map((b: any) => [b.tool, b.target, b.kind, b.reason.slice(0, 90)]),
  scopeRequests: (await call('GET', `/api/assignments/${mission.id}/scope-requests`)).map((r: any) => [r.description, r.status, r.origin]),
  checkoutUnchanged: { head: git('rev-parse', 'HEAD') === before.head, status: git('status', '--porcelain') === before.status, page: readFileSync(join(repo, 'web/page.html'), 'utf8') === before.page, claudeFolder: existsSync(join(repo, '.claude')) },
  branches: git('for-each-ref', '--format=%(refname:short)', 'refs/heads'), worktrees: git('worktree', 'list').split('\n').length,
}, null, 2));
for (const u of run.units) if (u.worktree) await call('POST', `/api/units/${u.id}/remove`, { confirm: true });
console.log('After removing the units: branches =', git('for-each-ref', '--format=%(refname:short)', 'refs/heads'), '| worktrees =', git('worktree', 'list').split('\n').length, '| status clean =', git('status', '--porcelain') === '');
for (const r of await call('GET', `/api/assignments/${mission.id}/scope-requests`)) if (r.status === 'open') await call('POST', `/api/scope-requests/${r.id}/decide`, { decision: 'declined' });

}

// ---------- 2 and 3. Phase 5 paths not yet seen with the real program ----------
async function single(title: string, originalPrompt: string, budgetUsd: number, sections: Record<string, unknown>) {
  const m = await call('POST', '/api/assignments', { projectId: project.id, title, originalPrompt });
  await call('PATCH', `/api/assignments/${m.id}`, { structure: { sections } });
  const install = await call('POST', `/api/assignments/${m.id}/install`, {});
  let s = await call('POST', `/api/assignments/${m.id}/sessions`, { model: 'claude-haiku-5-5', permissionMode: 'acceptEdits', budgetUsd, maxMinutes: 5, acknowledged: true });
  if (!s.id) { console.error('Launch refused:', s); return; }
  while (s.status === 'Running') { await new Promise((r) => setTimeout(r, 1000)); s = await call('GET', `/api/sessions/${s.id}`); }
  const e = await call('GET', `/api/assignments/${m.id}/enforcement`);
  console.log(JSON.stringify({ part: title, session: brief(s), exitStatus: s.exitStatus, events: await eventsOf(s.id), testRuns: e.testRuns.map((t: any) => [t.command, t.passed, t.exitStatus]) }, null, 2));
  await call('POST', `/api/installs/${install.id}/uninstall`, {});
  git('checkout', '-q', '--', '.'); git('clean', '-fdq');
}
if (parts.includes('2')) await single('2. a spending limit that should be reached', 'Write five files, essay-1.md to essay-5.md, one Write call each, one after another. Each is a detailed essay of at least 3000 words on a different period of the history of typography. Do not shorten any of them and do not stop early.', 0.05,
  { tasks: [mine('Write the essay documents')], relevantFiles: ['essay-1.md', 'essay-2.md', 'essay-3.md', 'essay-4.md', 'essay-5.md'].map(mine) });
if (parts.includes('3')) await single('3. a subagent and the pre-approved test command', 'Do these in order, then stop. 1: run the shell command `npm test` and note its exit status. 2: use the Task tool to start the regression-controller subagent, asking it only to read notes.txt and report its first line. 3: report both results.', 0.25,
  { tasks: [mine('Run the tests and report'), mine('Update notes.txt if needed')], relevantFiles: [mine('notes.txt')] });

app.supervisor.shutdown();
await new Promise((r) => app.server.close(r));
app.db.close();
rmSync(tmp, { recursive: true, force: true });
