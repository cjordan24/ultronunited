// Phase 6 tests: an orchestrated run, against a real server, a real SQLite file and a real throwaway
// Git repository. Worktrees and branches are really created and removed by Git. The program each
// unit runs is a copy of tests/fixtures/fake-claude.mjs: no real session is started and nothing is
// spent. Hook calls are posted the way an installed hook posts them.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../server/app.ts';
import { overlaps } from '../../server/policy.ts';

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'mc-p6-')));
// A copy under its own name, so that tests elsewhere that look for the stand-in's processes do not see these.
const FAKE = join(tmp, 'run-stand-in.mjs');
const repo = join(tmp, 'sample repo');
const dataDir = join(tmp, 'data');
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
const RUN = { budgetUsd: 2, maxMinutes: 240, acknowledged: true };
const FILES = ['src/reports.tsx', 'server/api.ts', 'notes.txt'];

// A mission whose team has two implementing specialists: a Frontend Implementer and a Backend Implementer.
async function mission(prompt: string, files = FILES) {
  const a = (await api('POST', '/api/assignments', { projectId, title: 'CSV export', originalPrompt: prompt })).json;
  await api('PATCH', `/api/assignments/${a.id}`, { structure: { sections: {
    tasks: [user('Add a CSV export button to the reports page'), user('Add an export endpoint to the server')], relevantFiles: files.map(user) } } });
  return a.id as string;
}
async function runEnded(runId: string, timeoutMs = 20000) {
  for (const start = Date.now(); Date.now() - start < timeoutMs;) {
    const r = (await api('GET', `/api/runs/${runId}`)).json;
    if (r.status !== 'Running') return r;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('The run did not end in time.');
}
async function until(check: () => Promise<boolean>, timeoutMs = 10000) {
  for (const start = Date.now(); Date.now() - start < timeoutMs;) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 40));
  }
  throw new Error('The expected state was not reached in time.');
}
async function removeAll(run: any, confirm = false) {
  for (const u of run.units) if (u.worktree && !u.removedAt) expect((await api('POST', `/api/units/${u.id}/remove`, { confirm })).status).toBe(200);
}

// Every file under a folder, with its bytes, as one hash. `skip` leaves out one top-level name.
function hashTree(dir: string, skip?: string): string {
  const h = createHash('sha256');
  const walk = (d: string, rel: string) => {
    for (const name of readdirSync(d).sort()) {
      if (rel === '' && name === skip) continue;
      const full = join(d, name);
      const st = statSync(full);
      if (st.isDirectory()) { h.update(`dir:${rel}${name}\n`); walk(full, `${rel}${name}/`); } else h.update(`file:${rel}${name}:`).update(readFileSync(full)).update('\n');
    }
  };
  walk(dir, '');
  return h.digest('hex');
}
// What the user works with: the working files, the index, which branch is checked out and where it points.
const checkout = () => ({ files: hashTree(repo, '.git'), index: createHash('sha256').update(readFileSync(join(repo, '.git/index'))).digest('hex'), head: readFileSync(join(repo, '.git/HEAD'), 'utf8'), main: g('rev-parse', 'refs/heads/main'), status: g('status', '--porcelain') });
const installIdOf = (unitId: string) => (app.db.prepare('SELECT install_id FROM run_units WHERE id = ?').get(unitId) as any).install_id as string;
const hook = (unit: any, file: string) => api('POST', `/api/hooks/${installIdOf(unit.id)}/pre`, { hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: { file_path: join(unit.worktree, file) }, cwd: unit.worktree });
const denied = (r: Awaited<ReturnType<typeof api>>) => r.json?.hookSpecificOutput?.permissionDecisionReason as string | undefined;

beforeAll(async () => {
  copyFileSync(join(dirname(fileURLToPath(import.meta.url)), '../fixtures/fake-claude.mjs'), FAKE);
  for (const d of ['src', 'server']) mkdirSync(join(repo, d), { recursive: true });
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  writeFileSync(join(repo, 'package.json'), JSON.stringify({ name: 'sample', scripts: { test: 'vitest run' } }));
  writeFileSync(join(repo, 'src/reports.tsx'), 'export const reports = 1;\n');
  writeFileSync(join(repo, 'server/api.ts'), 'export const api = 1;\n');
  writeFileSync(join(repo, 'notes.txt'), 'notes\n');
  writeFileSync(join(repo, 'secret.txt'), 'not part of any mission\n');
  g('add', '-A'); g('commit', '-q', '-m', 'Initial');
  app = createApp({ dbFile: join(dataDir, 'mc.db'), llm: null, claudeBin: FAKE, minuteMs: 1500 });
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

describe('the run plan', () => {
  it('gives each implementing agent one unit with its own tasks and files, and decides nothing by a model', async () => {
    const id = await mission('Add a CSV export.');
    const plan = (await api('GET', `/api/assignments/${id}/run-plan`)).json;
    expect(plan.problems).toEqual([]);
    expect(plan.units.map((u: any) => [u.role, u.tasks, u.files, u.unassignedFiles, u.waitsFor])).toEqual([
      ['Frontend Implementer', ['Add a CSV export button to the reports page'], ['src/reports.tsx', 'notes.txt'], ['notes.txt'], []],
      ['Backend Implementer', ['Add an export endpoint to the server'], ['server/api.ts'], [], []],
    ]);
    expect(plan.concurrency).toBe(3); // the Balanced profile's agent limit
    expect(plan.verify).toBe(true); // the Regression Controller is on the team
    expect(plan.baseCommit).toBe(g('rev-parse', 'HEAD'));
    expect(plan.baseBranch).toBe('main');
    expect(plan.worktreeFolder).toBe(join(dataDir, 'worktrees'));
    expect(plan.worktreeFolder.startsWith(repo)).toBe(false);
    expect(plan.allowedCommands).toEqual(['npm test', 'npm run test', 'git status', 'git diff', 'git log', 'git add', 'git commit']);
    expect((await api('GET', `/api/assignments/${id}/run-plan`)).json).toEqual(plan); // the same mission always gives the same plan
    expect(app.db.prepare('SELECT COUNT(*) AS n FROM analyses').get()).toEqual({ n: 0 });
    expect((await api('GET', `/api/assignments/${id}/runs`)).json).toEqual([]); // reading the plan starts nothing
    expect(g('worktree', 'list').split('\n')).toHaveLength(1);
  });

  it('orders units that may edit the same files one after another', async () => {
    expect(overlaps(['src'], ['src/a.ts'])).toBe(true);
    expect(overlaps(['src/a.ts'], ['./src/'])).toBe(true);
    expect(overlaps(['src/a.ts'], ['src/b.ts', 'srcs'])).toBe(false);
    expect(overlaps([], ['src'])).toBe(false);
    const id = await mission('x', ['src/reports.tsx', 'server/api.ts', 'server']); // the folder goes to the first unit and covers the second unit's file
    const plan = (await api('GET', `/api/assignments/${id}/run-plan`)).json;
    expect(plan.units[0].files).toEqual(['src/reports.tsx', 'server']);
    expect(plan.units[1].waitsFor).toEqual([plan.units[0].agentId]);
  });

  it('refuses a run with nothing to divide, without the confirmation, or with too little to share', async () => {
    const empty = (await api('POST', '/api/assignments', { projectId, title: 'Empty', originalPrompt: 'x' })).json;
    expect((await api('GET', `/api/assignments/${empty.id}/run-plan`)).json.problems.join(' ')).toContain('nothing to divide');
    expect((await api('POST', `/api/assignments/${empty.id}/runs`, RUN)).status).toBe(409);
    const id = await mission('x');
    expect((await api('POST', `/api/assignments/${id}/runs`, { ...RUN, acknowledged: false })).status).toBe(400);
    const thin = await api('POST', `/api/assignments/${id}/runs`, { ...RUN, budgetUsd: 0.09 });
    expect(thin.status).toBe(400);
    expect(thin.json.error).toContain('divided equally among 2 units');
    expect((await api('GET', `/api/assignments/${id}/runs`)).json).toEqual([]);
    expect(g('branch', '--list', 'mc/*')).toBe('');
  });
});

describe('a run', () => {
  it('leaves the checkout untouched, and removing its worktrees leaves the repository byte-identical, .git included', async () => {
    const id = await mission('Add a CSV export.'); // the stand-in changes nothing and commits nothing
    const whole = hashTree(repo);
    const before = checkout();
    const started = await api('POST', `/api/assignments/${id}/runs`, RUN);
    expect(started.status).toBe(200);
    const run = await runEnded(started.json.id);
    expect(run.status).toBe('Completed');
    expect(checkout()).toEqual(before);
    expect(run.units.map((u: any) => [u.status, u.commitCount, u.branch, u.budgetUsd])).toEqual([
      ['Completed', 0, `mc/${run.id.slice(0, 8)}/${run.units[0].agentId}`, 1], ['Completed', 0, `mc/${run.id.slice(0, 8)}/${run.units[1].agentId}`, 1]]);
    for (const u of run.units) {
      expect(u.worktree).toBe(join(dataDir, 'worktrees', run.id, u.agentId));
      expect(u.session.folder).toBe(u.worktree);
      expect(u.session.role).toBe('unit');
      expect(u.verification).toBeNull();
      expect(u.verificationNote).toContain('left no change');
      // Enforcement was installed in the worktree, not in the checkout.
      expect(readFileSync(join(u.worktree, '.claude/hooks/mission-control.sh'), 'utf8')).toContain(installIdOf(u.id));
      const result = (await api('GET', `/api/units/${u.id}/result`)).json;
      expect(result).toMatchObject({ present: true, commits: [], changedFiles: [], uncommitted: [] }); // the installed files are not counted as the unit's changes
      expect(result.trialMerge.state).toBe('nothing-to-merge');
    }
    expect(existsSync(join(repo, '.claude'))).toBe(false);
    expect(g('worktree', 'list').split('\n')).toHaveLength(3);
    expect((await api('GET', `/api/assignments/${id}`)).json.state).toBe('Completed');

    // While its worktrees exist the mission cannot be deleted: its records are what know where they are.
    expect((await api('DELETE', `/api/assignments/${id}`)).status).toBe(409);
    await removeAll(run); // nothing would be lost, so no confirmation is needed
    expect(g('worktree', 'list').split('\n')).toHaveLength(1);
    expect(g('branch', '--list', 'mc/*')).toBe('');
    expect(existsSync(join(dataDir, 'worktrees', run.id))).toBe(false);
    expect(hashTree(repo)).toBe(whole);
    expect((await api('POST', `/api/units/${run.units[0].id}/remove`, {})).status).toBe(409); // already removed
    expect((await api('GET', `/api/units/${run.units[0].id}/result`)).json.present).toBe(false);
    expect((await api('DELETE', `/api/assignments/${id}`)).status).toBe(200);
  });

  it('keeps each unit\'s commits on its own branch, reviews each read-only, adds up reported cost, and merges nothing', async () => {
    const id = await mission('FAKE:commit Add a CSV export.');
    const before = checkout();
    const run = await runEnded((await api('POST', `/api/assignments/${id}/runs`, { ...RUN, model: 'claude-haiku-5-5' })).json.id);
    expect(run.status).toBe('Completed');
    expect(checkout()).toEqual(before); // main has not moved and the working files are the same
    expect(run.endReason).toContain('Nothing has been merged');

    const [front, back] = run.units;
    for (const [u, file] of [[front, 'src/reports.tsx'], [back, 'server/api.ts']] as const) {
      expect([u.status, u.commitCount]).toEqual(['Completed', 1]);
      const result = (await api('GET', `/api/units/${u.id}/result`)).json;
      expect(result.commits.map((c: any) => c.subject)).toEqual([`Stand-in change to ${file}`]);
      // The stand-in commits with `git add -A`; the files Mission Control installed are still not in the commit.
      expect(result.changedFiles).toEqual([{ status: 'modified', path: file }]);
      expect(result.uncommitted).toEqual([]);
      expect(result.trialMerge).toMatchObject({ state: 'clean', into: before.main, intoBranch: 'main', conflicts: [] });
      expect(g('rev-parse', `refs/heads/${u.branch}`)).toBe(u.headCommit);
      expect(readFileSync(join(repo, file), 'utf8')).not.toContain('stand-in'); // only the worktree has the change
      // The unit's session was told its own part, and could commit; the review ran in Plan only mode within what was left of the unit's limit.
      expect(u.session.resultText).toContain('"--permission-mode","acceptEdits","--max-budget-usd","1"');
      expect(u.session.resultText).toContain('Bash(git commit *)');
      expect(u.session.resultText).not.toMatch(/dangerously|bypassPermissions|dontAsk/);
      expect(u.verification).toMatchObject({ status: 'Completed', role: 'verify', permissionMode: 'plan', folder: u.worktree, budgetUsd: 0.9877 });
      expect(u.verification.resultText).toContain('"--permission-mode","plan"');
      expect(u.verification.resultText).not.toContain('allowedTools');
      expect(Date.parse(u.verification.startedAt)).toBeGreaterThanOrEqual(Date.parse(u.session.endedAt));
    }
    // Nothing is estimated: the total is the four sessions' own reports added together.
    expect(run.costUsd).toBeCloseTo(4 * 0.0123, 10);
    expect(run.costUnreported).toBe(0);
    expect((await api('GET', `/api/assignments/${id}`)).json.state).toBe('Completed');

    // A change made on main to the same file makes the trial merge report a conflict. Computing it writes nothing, not even an object.
    writeFileSync(join(repo, 'src/reports.tsx'), 'export const reports = 2;\n// changed on main\n');
    g('commit', '-q', '-am', 'Change reports on main');
    const whole = hashTree(repo);
    const conflict = (await api('GET', `/api/units/${front.id}/result`)).json.trialMerge;
    expect(conflict).toMatchObject({ state: 'conflicts', conflicts: ['src/reports.tsx'], into: g('rev-parse', 'HEAD') });
    expect((await api('GET', `/api/units/${back.id}/result`)).json.trialMerge.state).toBe('clean');
    expect(hashTree(repo)).toBe(whole);

    // The final handoff starts with the run, each line marked as coming from a run record.
    const handoff = (await api('POST', '/api/handoffs', { projectId, assignmentId: id, kind: 'final', title: 'Run handoff' })).json;
    expect(handoff.sections.resources).toMatch(/Orchestrated run started .*: Completed, 2 units, \$0\.0492 in total as reported by Claude Code against a limit of \$2\.00 \(from a run record\)/);
    expect(handoff.sections.resources).toContain('(a unit of an orchestrated run)');
    expect(handoff.sections.agents).toContain(`Unit Frontend Implementer (\`${front.agentId}\`) on branch \`${front.branch}\`: Completed, 1 commit on the branch when it ended; read-only review Completed; not merged by Mission Control (from a run record)`);

    // Removing would delete a commit that is on no other branch, so it needs the user's confirmation.
    const refused = await api('POST', `/api/units/${back.id}/remove`, {});
    expect(refused.status).toBe(409);
    expect(refused.json.error).toContain('1 commit on no other branch');
    expect(g('rev-parse', `refs/heads/${back.branch}`)).toBe(back.headCommit);
    // Once the user has merged it, nothing would be lost and it is removed without asking.
    g('merge', '-q', '--no-edit', back.branch);
    expect((await api('GET', `/api/units/${back.id}/result`)).json.trialMerge.state).toBe('already-merged');
    expect((await api('POST', `/api/units/${back.id}/remove`, {})).status).toBe(200);
    expect(readFileSync(join(repo, 'server/api.ts'), 'utf8')).toContain('stand-in');
    expect((await api('POST', `/api/units/${front.id}/remove`, { confirm: true })).json.removedAt).toBeTruthy();
    expect(g('branch', '--list', 'mc/*')).toBe('');
    expect(g('worktree', 'list').split('\n')).toHaveLength(1);
  });

  it('checks each worktree against its own unit\'s files, and counts what is blocked against that unit alone', async () => {
    const id = await mission('FAKE:slow work');
    const run = (await api('POST', `/api/assignments/${id}/runs`, RUN)).json;
    // Both units have no file in common, so both run at once.
    await until(async () => (await api('GET', `/api/runs/${run.id}`)).json.units.every((u: any) => u.status === 'Running'));
    const [front, back] = (await api('GET', `/api/runs/${run.id}`)).json.units;
    expect((await api('GET', `/api/assignments/${id}`)).json.state).toBe('Running');

    expect((await hook(front, 'src/reports.tsx')).json).toEqual({});
    expect((await hook(front, 'notes.txt')).json).toEqual({});
    expect((await hook(back, 'server/api.ts')).json).toEqual({});
    // A file of the mission's that belongs to the other unit is refused, and no scope decision is raised: the mission already covers it.
    expect(denied(await hook(front, 'server/api.ts'))).toContain('not one of this unit\'s');
    expect(denied(await hook(back, 'src/reports.tsx'))).toContain('not one of this unit\'s');
    expect((await api('GET', `/api/assignments/${id}/scope-requests`)).json).toEqual([]);
    // A file outside the mission raises the usual scope decision; the checkout itself is outside the worktree altogether.
    expect(denied(await hook(back, 'secret.txt'))).toContain('scope-change request');
    expect((await api('GET', `/api/assignments/${id}/scope-requests`)).json.map((r: any) => r.description)).toEqual(['secret.txt']);
    expect(denied(await api('POST', `/api/hooks/${installIdOf(back.id)}/pre`, { tool_name: 'Edit', tool_input: { file_path: join(repo, 'server/api.ts') }, cwd: back.worktree }))).toContain('outside the project repository');
    expect(denied(await hook(back, '.claude/settings.local.json'))).toContain('protected');

    // Other ways in are closed while the run is in progress.
    expect((await api('GET', `/api/assignments/${id}/launch-plan`)).json.problems.join(' ')).toContain('session is already running');
    expect((await api('POST', `/api/assignments/${id}/runs`, RUN)).status).toBe(409);
    expect((await api('POST', `/api/sessions/${back.session.id}/stop`, {})).json.error).toContain('Stop the run instead');
    expect((await api('POST', `/api/installs/${installIdOf(back.id)}/uninstall`, {})).status).toBe(409);
    expect((await api('POST', `/api/units/${back.id}/remove`, { confirm: true })).status).toBe(409);
    expect((await api('DELETE', `/api/assignments/${id}`)).status).toBe(409);

    // The fifth blocked action in one unit stops that unit. The other is not affected: it had none.
    await hook(back, 'secret.txt');
    await until(async () => (await api('GET', `/api/runs/${run.id}`)).json.units[1].status === 'Blocked');
    const now = (await api('GET', `/api/runs/${run.id}`)).json;
    expect(now.units[1].session.blockedCount).toBe(5);
    expect(now.units[1].endReason).toContain('hooks blocked or detected 5 actions');
    expect([now.units[0].status, now.units[0].session.blockedCount, now.status]).toEqual(['Running', 1, 'Running']);

    // Stopping the run stops every unit, and no program is left running.
    const pids = execFileSync('pgrep', ['-f', 'run-stand-in.mjs'], { encoding: 'utf8' }).trim().split('\n').map(Number);
    expect(pids.length).toBeGreaterThan(0);
    expect((await api('POST', `/api/runs/${run.id}/stop`, {})).status).toBe(200);
    const ended = await runEnded(run.id);
    expect([ended.status, ended.endReason, ended.units[0].status]).toEqual(['Cancelled', 'Stopped by you.', 'Cancelled']);
    await new Promise((r) => setTimeout(r, 150));
    expect(pids.filter((pid) => { try { process.kill(pid, 0); return true; } catch { return false; } })).toEqual([]);
    expect((await api('GET', `/api/assignments/${id}`)).json.state).toBe('Cancelled');
    expect((await api('POST', `/api/runs/${run.id}/stop`, {})).status).toBe(409);
    // A stopped session reported no cost, so none is shown: the two are counted as unreported.
    expect([ended.costUsd, ended.costUnreported]).toEqual([null, 2]);
    const handoff = (await api('POST', '/api/handoffs', { projectId, assignmentId: id, kind: 'final', title: 'Stopped run' })).json;
    expect(handoff.sections.deviations).toContain('Unit Backend Implementer ended as Blocked');
    expect(handoff.sections.deviations).toMatch(/The run of .* ended as Cancelled: Stopped by you\. \(from a run record\)/);
    await removeAll(ended);
  });

  it('never runs two units at once when their files overlap, and never starts the later one after a stop', async () => {
    const id = await mission('FAKE:slow@Frontend work', ['src/reports.tsx', 'server/api.ts', 'server']);
    const run = (await api('POST', `/api/assignments/${id}/runs`, RUN)).json;
    await until(async () => (await api('GET', `/api/runs/${run.id}`)).json.units[0].status === 'Running');
    await new Promise((r) => setTimeout(r, 700)); // more than one pass of the scheduler
    const during = (await api('GET', `/api/runs/${run.id}`)).json;
    expect(during.units.map((u: any) => [u.status, u.worktree === null])).toEqual([['Running', false], ['Pending', true]]);
    await api('POST', `/api/runs/${run.id}/stop`, {});
    const ended = await runEnded(run.id);
    expect(ended.units.map((u: any) => [u.status, u.endReason])).toEqual([['Cancelled', 'Stopped by you.'], ['Cancelled', 'Not started: the run was stopped first.']]);
    expect(ended.units[1].session).toBeNull();
    expect((await api('POST', `/api/units/${ended.units[1].id}/remove`, {})).json.error).toContain('never started');
    await removeAll(ended);

    // Left to finish, the later unit starts only after the earlier one has ended, review included.
    const again = await mission('work', ['src/reports.tsx', 'server/api.ts', 'server']);
    const done = await runEnded((await api('POST', `/api/assignments/${again}/runs`, RUN)).json.id);
    expect(done.status).toBe('Completed');
    expect(Date.parse(done.units[1].startedAt)).toBeGreaterThanOrEqual(Date.parse(done.units[0].endedAt));
    await removeAll(done);
  });

  it('runs only the units the user kept, with the whole limit shared among those', async () => {
    const id = await mission('work');
    const plan = (await api('GET', `/api/assignments/${id}/run-plan`)).json;
    const run = await runEnded((await api('POST', `/api/assignments/${id}/runs`, { ...RUN, exclude: [plan.units[0].agentId] })).json.id);
    expect(run.units.map((u: any) => [u.role, u.budgetUsd, u.files])).toEqual([['Backend Implementer', 2, ['server/api.ts', 'src/reports.tsx', 'notes.txt']]]);
    await removeAll(run);
    expect((await api('POST', `/api/assignments/${id}/runs`, { ...RUN, exclude: plan.units.map((u: any) => u.agentId) })).status).toBe(409);
  });

  it('stops every unit at the run\'s time limit', async () => {
    const id = await mission('FAKE:slow work');
    const run = await runEnded((await api('POST', `/api/assignments/${id}/runs`, { ...RUN, maxMinutes: 1 })).json.id); // one "minute" is 1.5 s in these tests
    expect(run.status).toBe('Blocked');
    expect(run.endReason).toBe('Stopped by Mission Control: the run\'s time limit of 1 minute was reached.');
    expect(run.units.map((u: any) => u.status)).toEqual(['Blocked', 'Blocked']);
    expect((await api('GET', `/api/assignments/${id}`)).json.state).toBe('Blocked');
    await removeAll(run);
  });

  it('shows the mission as Verifying while only reviews are still going, and a stop then leaves each unit\'s own outcome standing', async () => {
    const id = await mission('FAKE:commit FAKE:slowreview work');
    const run = (await api('POST', `/api/assignments/${id}/runs`, RUN)).json;
    await until(async () => (await api('GET', `/api/runs/${run.id}`)).json.units.every((u: any) => u.status === 'Verifying'));
    expect((await api('GET', `/api/assignments/${id}`)).json.state).toBe('Verifying');
    await api('POST', `/api/runs/${run.id}/stop`, {});
    const ended = await runEnded(run.id);
    expect(ended.status).toBe('Cancelled');
    expect(ended.units.map((u: any) => [u.status, u.commitCount, u.verification.status])).toEqual([['Completed', 1, 'Cancelled'], ['Completed', 1, 'Cancelled']]);
    expect([ended.costUsd, ended.costUnreported]).toEqual([2 * 0.0123, 2]);
    await removeAll(ended, true);
  });

  it('carries a failing unit without stopping the others, and reports the run as failed', async () => {
    const id = await mission('FAKE:crash@Backend FAKE:commit work');
    const run = await runEnded((await api('POST', `/api/assignments/${id}/runs`, RUN)).json.id);
    expect(run.units.map((u: any) => u.status)).toEqual(['Completed', 'Failed']);
    expect(run.status).toBe('Failed');
    expect(run.endReason).toContain('1 of 2 units finished. Backend Implementer: Failed');
    expect(run.units[1].verification).toBeNull();
    expect(run.units[0].verification.status).toBe('Completed');
    await removeAll(run, true);
  });
});

describe('a run across a restart', () => {
  it('is stopped with Mission Control, and one left marked as running is closed off as not observed', async () => {
    const dbFile = join(tmp, 'second', 'mc.db');
    const other = createApp({ dbFile, llm: null, claudeBin: FAKE });
    await new Promise<void>((r) => other.server.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${(other.server.address() as AddressInfo).port}`;
    const call = async (method: string, path: string, body?: unknown) => (await fetch(url + path, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })).json() as Promise<any>;
    const repo2 = join(tmp, 'second repo');
    mkdirSync(join(repo2, 'src'), { recursive: true });
    execFileSync('git', ['init', '-q', '-b', 'main', repo2]);
    writeFileSync(join(repo2, 'src/page.tsx'), 'export {};\n');
    execFileSync('git', ['-C', repo2, 'add', '-A']);
    execFileSync('git', ['-C', repo2, '-c', 'user.name=T', '-c', 'user.email=t@example.invalid', 'commit', '-q', '-m', 'Initial']);
    const project = await call('POST', '/api/projects', { name: 'Second', path: repo2 });
    const a = await call('POST', '/api/assignments', { projectId: project.id, title: 'Slow', originalPrompt: 'FAKE:slow' });
    await call('PATCH', `/api/assignments/${a.id}`, { structure: { sections: { tasks: [user('Change the page layout')], relevantFiles: [user('src/page.tsx')] } } });
    const run = await call('POST', `/api/assignments/${a.id}/runs`, RUN);
    expect(run.units.map((u: any) => u.status)).toEqual(['Running']);

    other.supervisor.shutdown();
    expect(other.db.prepare('SELECT status, end_reason FROM runs WHERE id = ?').get(run.id)).toEqual({ status: 'Cancelled', end_reason: 'Stopped because Mission Control was shut down.' });
    expect(other.db.prepare('SELECT status FROM run_units WHERE run_id = ?').all(run.id)).toEqual([{ status: 'Cancelled' }]);
    expect((await call('POST', `/api/assignments/${a.id}/runs`, RUN)).error).toContain('shutting down');
    await new Promise((r) => other.server.close(r));
    other.db.close();

    const raw = new Database(dbFile);
    raw.prepare(`UPDATE runs SET status = 'Running', ended_at = NULL WHERE id = ?`).run(run.id);
    raw.prepare(`UPDATE run_units SET status = 'Running', ended_at = NULL WHERE run_id = ?`).run(run.id);
    raw.close();
    const reopened = createApp({ dbFile, llm: null, claudeBin: FAKE });
    await new Promise<void>((r) => reopened.server.listen(0, '127.0.0.1', r));
    const reason = 'Mission Control stopped while this run was in progress, so how it ended was not observed.';
    expect(reopened.db.prepare('SELECT status, end_reason FROM runs WHERE id = ?').get(run.id)).toEqual({ status: 'Failed', end_reason: reason });
    expect(reopened.db.prepare('SELECT status, end_reason FROM run_units WHERE run_id = ?').all(run.id)).toEqual([{ status: 'Failed', end_reason: reason }]);
    expect(reopened.db.prepare('SELECT state FROM assignments WHERE id = ?').get(a.id)).toEqual({ state: 'Failed' });
    // The worktree it left behind is still known, and can still be removed.
    const url2 = `http://127.0.0.1:${(reopened.server.address() as AddressInfo).port}`;
    const unit = run.units[0];
    expect(execFileSync('git', ['-C', repo2, 'worktree', 'list'], { encoding: 'utf8' }).trim().split('\n')).toHaveLength(2);
    expect((await fetch(`${url2}/api/units/${unit.id}/remove`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status).toBe(200);
    expect(execFileSync('git', ['-C', repo2, 'worktree', 'list'], { encoding: 'utf8' }).trim().split('\n')).toHaveLength(1);
    expect(execFileSync('git', ['-C', repo2, 'branch', '--list', 'mc/*'], { encoding: 'utf8' }).trim()).toBe('');
    reopened.supervisor.shutdown();
    await new Promise((r) => reopened.server.close(r));
    reopened.db.close();
  });
});
