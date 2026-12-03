// Phase 3 tests: the policy engine as pure functions, then the installer and the hook endpoints
// against a real server, a real SQLite file and a real Git repository. The installed hook script
// itself is run with sh, exactly as Claude Code would run it. No model and no Claude session is used.
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../server/app.ts';
import { checkCommand, checkEdit, classifyFailure, isTestCommand, retryVerdict, writeTargets } from '../../server/policy.ts';

describe('policy engine', () => {
  it('allows edits only inside the accepted files, and always protects .claude and .git', () => {
    const scope = ['src/reports.tsx', 'docs/'];
    expect(checkEdit('src/reports.tsx', scope, [], true)).toEqual({ allow: true });
    expect(checkEdit('docs/guide/a.md', scope, [], true)).toEqual({ allow: true });
    expect(checkEdit('src/reports.tsx.bak', scope, [], true)).toMatchObject({ allow: false, kind: 'scope' });
    expect(checkEdit('src/other.ts', scope, [], true)).toMatchObject({ allow: false, kind: 'scope' });
    expect(checkEdit('src/other.ts', scope, [], false)).toEqual({ allow: true }); // scope rule disabled
    expect(checkEdit('.claude/settings.local.json', ['.claude'], [], false)).toMatchObject({ allow: false, kind: 'protected' });
    expect(checkEdit('.git/config', scope, [], false)).toMatchObject({ allow: false, kind: 'protected' });
    expect(checkEdit(null, scope, [], false)).toMatchObject({ allow: false, kind: 'protected' });
    expect(checkEdit('docs/legal.md', scope, ['docs/legal.md'], true)).toMatchObject({ allow: false, kind: 'protected' });
  });

  it('blocks destructive Git commands for everyone and file-changing commands for supervisors only', () => {
    for (const c of ['git push --force origin main', 'cd x && git push -f', 'git reset --hard HEAD~1', 'git clean -fd']) {
      expect(checkCommand(c, null, true), c).toMatchObject({ allow: false, kind: 'command' });
      expect(checkCommand(c, null, false), c).toEqual({ allow: true }); // rule disabled
    }
    for (const c of ['git push origin main', 'npm test', 'rm -rf build', 'echo hi > out.txt']) expect(checkCommand(c, null, true), c).toEqual({ allow: true });
    for (const c of ['rm src/a.ts', 'npm test && git commit -m x', 'sed -i s/a/b/ f', 'echo x > f.txt', 'cat a | tee b', 'npm install left-pad', 'git checkout -- .']) {
      expect(checkCommand(c, 'Regression Controller', true), c).toMatchObject({ allow: false, kind: 'command' });
    }
    for (const c of ['npm test', 'npx vitest run 2>&1', 'git log --oneline', 'git diff HEAD', 'ls -la > /dev/null', 'grep -rn "rm " src']) {
      expect(checkCommand(c, 'Regression Controller', true), c).toEqual({ allow: true });
    }
  });

  it('finds the files a shell command plainly writes, and ignores what it cannot resolve', () => {
    const paths = (c: string) => writeTargets(c).map((t) => (t.cd ? `${t.cd}/` : '') + t.path);
    expect(paths('echo hi > out.txt')).toEqual(['out.txt']);
    expect(paths('npm test 2>&1 | tee -a logs/run.log')).toEqual(['logs/run.log']);
    expect(paths('cat a >> "my file.txt" 2>/dev/null')).toEqual(['my file.txt']);
    expect(paths('rm -rf dist build && mv a.ts b.ts')).toEqual(['dist', 'build', 'a.ts', 'b.ts']);
    expect(paths('cp src/a.ts src/b.ts; sed -i "" s/x/y/ src/c.ts')).toEqual(['src/b.ts', 'src/c.ts']);
    expect(paths('cd src && touch new.ts')).toEqual(['src/new.ts']);
    expect(paths('node -e "if (a > b) console.log(1); x()"')).toEqual([]); // a ">" inside a string is not a redirect
    expect(paths('grep -rn "rm x" src; git log; ls > /dev/null')).toEqual([]);
    expect(paths('echo x > $OUT; rm *.tmp; touch ~/note')).toEqual([]); // left to the check made afterwards
  });

  it('recognises test commands from known runners and the project\'s own scripts', () => {
    const scripts = [{ name: 'check:e2e' }, { name: 'build' }];
    for (const c of ['npm test', 'npx vitest run', 'cd app && pytest -q', 'npm run test:unit', 'npm run check:e2e', 'go test ./...']) expect(isTestCommand(c, scripts), c).toBe(true);
    for (const c of ['npm run build', 'ls tests', 'git status', 'echo test']) expect(isTestCommand(c, scripts), c).toBe(false);
  });

  it('allows the first failure plus the retry limit, then needs a reason', () => {
    const fail = { passed: false, retryReason: null };
    expect(retryVerdict([], 1, false).allow).toBe(true);
    expect(retryVerdict([fail], 1, false).allow).toBe(true);
    expect(retryVerdict([fail, fail], 1, false)).toMatchObject({ allow: false, kind: 'retry' });
    expect(retryVerdict([fail, fail], 1, true).allow).toBe(true);
    expect(retryVerdict([fail, fail, fail], 2, false).allow).toBe(false);
    expect(retryVerdict([fail, { passed: true, retryReason: null }, fail, fail], 1, false).allow).toBe(true); // a pass resets the count
    expect(retryVerdict([{ passed: false, retryReason: 'changed the port' }, fail, fail], 1, false).allow).toBe(true); // a used reason resets it too
  });

  it('classifies a failure from recorded facts', () => {
    const run = { exitStatus: 1, error: 'Exit code 1', interrupted: false, fingerprint: 'h:b' };
    expect(classifyFailure({ ...run, exitStatus: 127 }, 'h:a', []).classification).toBe('environment');
    expect(classifyFailure({ ...run, interrupted: true }, 'h:a', []).classification).toBe('environment');
    expect(classifyFailure(run, 'h:a', [{ passed: true, fingerprint: 'h:b' }]).classification).toBe('flaky');
    expect(classifyFailure(run, 'h:b', []).classification).toBe('pre-existing');
    expect(classifyFailure(run, 'h:a', [{ passed: true, fingerprint: 'h:a' }]).classification).toBe('this-change');
    expect(classifyFailure(run, 'h:a', [{ passed: false, fingerprint: 'h:a' }]).classification).toBe('unknown');
  });
});

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'mc-p3-')));
const repo = join(tmp, "sample repo with 'quote");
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

// Hash of every file and directory in the repository's working tree (outside .git).
function treeHash(dir = repo, prefix = ''): string {
  const h = createHash('sha256');
  for (const name of readdirSync(dir).sort()) {
    if (prefix === '' && name === '.git') continue;
    const full = join(dir, name);
    const st = statSync(full);
    h.update(`${prefix}${name}:${st.isDirectory() ? 'dir' : st.mode & 0o777}\n`);
    h.update(st.isDirectory() ? treeHash(full, `${prefix}${name}/`) : readFileSync(full));
  }
  return h.digest('hex');
}

// Runs a hook script the way Claude Code does: payload on stdin, decision on stdout or exit status 2.
function runHook(script: string, arg: 'pre' | 'post', payload: unknown): Promise<{ code: number | null; out: string; err: string }> {
  return new Promise((done) => {
    const child = spawn('sh', [script, arg]);
    let out = '', err = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('close', (code) => done({ code, out, err }));
    child.stdin.end(JSON.stringify(payload));
  });
}
const script = () => join(repo, '.claude/hooks/mission-control.sh');
const pre = (tool: string, input: Record<string, unknown>, agent?: string) =>
  runHook(script(), 'pre', { hook_event_name: 'PreToolUse', cwd: repo, tool_name: tool, tool_input: input, ...(agent ? { agent_type: agent } : {}) });
const decision = (r: { out: string }) => (r.out ? JSON.parse(r.out).hookSpecificOutput?.permissionDecision ?? 'none' : 'none');
const ran = (command: string, exit: number | null) => runHook(script(), 'post', exit === 0
  ? { hook_event_name: 'PostToolUse', cwd: repo, tool_name: 'Bash', tool_input: { command }, tool_response: { stdout: 'ok', stderr: '' } }
  : { hook_event_name: 'PostToolUseFailure', cwd: repo, tool_name: 'Bash', tool_input: { command }, error: exit === null ? 'Command timed out' : `Exit code ${exit}\nboom`, is_interrupt: exit === null });

const user = (text: string) => ({ text, source: 'user' });
async function mission(sections: Record<string, unknown>, structure: Record<string, unknown> = {}) {
  const a = (await api('POST', '/api/assignments', { projectId, title: 'CSV export', originalPrompt: 'Add a CSV export button' })).json;
  await api('PATCH', `/api/assignments/${a.id}`, { structure: { ...structure, sections } });
  return a.id as string;
}

beforeAll(async () => {
  mkdirSync(join(repo, 'src'), { recursive: true });
  writeFileSync(join(repo, 'package.json'), JSON.stringify({ scripts: { test: 'vitest run' } }));
  writeFileSync(join(repo, '.gitignore'), 'dist/\n');
  writeFileSync(join(repo, 'src', 'reports.tsx'), 'export function buildReport() {}\n');
  writeFileSync(join(repo, 'src', 'billing.ts'), 'export const rate = 1;\n');
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  execFileSync('git', ['-C', repo, 'add', '.']);
  execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '-m', 'init']);
  app = createApp({ dbFile: join(tmp, 'data', 'mc.db'), llm: null });
  await new Promise<void>((r) => app.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
  projectId = (await api('POST', '/api/projects', { name: 'Sample', path: repo })).json.id;
});
afterAll(async () => {
  await new Promise((r) => app.server.close(r));
  app.db.close();
  rmSync(tmp, { recursive: true, force: true });
});

describe('reversible installer', () => {
  const tasks = [user('Add a CSV export button to the reports page'), user('Run the regression tests')];

  it('previews, installs only under .claude/, and uninstalls to a byte-identical repository', async () => {
    const id = await mission({ tasks, relevantFiles: [user('src/reports.tsx')] });
    const before = treeHash();
    const gitBefore = execFileSync('git', ['-C', repo, 'status', '--porcelain'], { encoding: 'utf8' });

    const plan = (await api('GET', `/api/assignments/${id}/install-plan`)).json;
    expect(plan.files.every((f: any) => f.path.startsWith('.claude/') && f.action === 'create')).toBe(true);
    expect(plan.files.map((f: any) => f.kind).sort()).toEqual(['agent', 'agent', 'agent', 'agent', 'hook', 'settings']);
    expect(plan.scopeFiles).toEqual(['src/reports.tsx']);
    expect(treeHash()).toBe(before); // a preview writes nothing

    const inst = (await api('POST', `/api/assignments/${id}/install`, {})).json;
    expect(inst.status).toBe('installed');
    expect(JSON.stringify(inst)).not.toContain('"before"'); // stored bytes are never sent to the UI
    expect(readFileSync(join(repo, `.claude/agents/frontend-implementer-${id.slice(0, 8)}.md`), 'utf8')).toMatch(/^---\nname: frontend-implementer-/);
    const settings = JSON.parse(readFileSync(join(repo, '.claude/settings.local.json'), 'utf8'));
    expect(Object.keys(settings.hooks).sort()).toEqual(['PostToolUse', 'PostToolUseFailure', 'PreToolUse']);
    expect(settings.hooks.PreToolUse[0].matcher).toBe('Edit|Write|NotebookEdit|Bash');
    expect(execFileSync('git', ['-C', repo, 'status', '--porcelain'], { encoding: 'utf8' }).replace(gitBefore, '').trim()).toBe('?? .claude/');

    expect((await api('POST', `/api/assignments/${id}/install`, {})).status).toBe(409); // one install per project
    const done = (await api('POST', `/api/installs/${inst.id}/uninstall`, {})).json;
    expect(done.status).toBe('uninstalled');
    expect(done.files.every((f: any) => f.outcome === 'Removed.')).toBe(true);
    expect(existsSync(join(repo, '.claude'))).toBe(false);
    expect(treeHash()).toBe(before);
    expect((await api('POST', `/api/installs/${inst.id}/uninstall`, {})).status).toBe(409);
  });

  it('restores files it replaced or merged, byte for byte', async () => {
    const id = await mission({ tasks });
    mkdirSync(join(repo, '.claude/agents'), { recursive: true });
    const original = '{"permissions":{"allow":["Bash(ls:*)"]},\n   "hooks":{"PreToolUse":[{"matcher":"Read","hooks":[{"type":"command","command":"true"}]}]}}';
    writeFileSync(join(repo, '.claude/settings.local.json'), original);
    writeFileSync(join(repo, '.claude/agents/regression-controller.md'), 'my own version\n');
    const before = treeHash();

    const plan = (await api('GET', `/api/assignments/${id}/install-plan`)).json;
    expect(plan.files.find((f: any) => f.kind === 'settings').action).toBe('merge');
    expect(plan.files.find((f: any) => f.path.endsWith('regression-controller.md')).action).toBe('replace');
    const inst = (await api('POST', `/api/assignments/${id}/install`, {})).json;
    const merged = JSON.parse(readFileSync(join(repo, '.claude/settings.local.json'), 'utf8'));
    expect(merged.permissions).toEqual({ allow: ['Bash(ls:*)'] });
    expect(merged.hooks.PreToolUse).toHaveLength(2); // the project's own hook is kept
    await api('POST', `/api/installs/${inst.id}/uninstall`, {});
    expect(readFileSync(join(repo, '.claude/settings.local.json'), 'utf8')).toBe(original);
    expect(treeHash()).toBe(before);
    rmSync(join(repo, '.claude'), { recursive: true });
  });

  it('removes only its own hook entries when the settings file changed after install', async () => {
    const id = await mission({ tasks });
    const inst = (await api('POST', `/api/assignments/${id}/install`, {})).json;
    const file = join(repo, '.claude/settings.local.json');
    const current = JSON.parse(readFileSync(file, 'utf8'));
    writeFileSync(file, JSON.stringify({ ...current, permissions: { allow: ['Bash(npm test)'] } }));
    writeFileSync(join(repo, '.claude/agents/regression-controller.md'), 'edited after install\n');
    const done = (await api('POST', `/api/installs/${inst.id}/uninstall`, {})).json;
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ permissions: { allow: ['Bash(npm test)'] } });
    expect(done.files.find((f: any) => f.kind === 'settings').outcome).toContain('Not byte-identical');
    expect(readFileSync(join(repo, '.claude/agents/regression-controller.md'), 'utf8')).toBe('edited after install\n');
    expect(done.files.find((f: any) => f.path.endsWith('regression-controller.md')).outcome).toContain('Left in place');
    rmSync(join(repo, '.claude'), { recursive: true });
  });

  it('refuses a mission with no project', async () => {
    const a = (await api('POST', '/api/assignments', { projectId: null, title: 'Loose', originalPrompt: 'x' })).json;
    expect((await api('POST', `/api/assignments/${a.id}/install`, {})).status).toBe(400);
  });
});

describe('installed hooks', () => {
  let id: string;
  let installId: string;
  const enforcement = async () => (await api('GET', `/api/assignments/${id}/enforcement`)).json;

  beforeAll(async () => {
    id = await mission({ tasks: [user('Add a CSV export button to the reports page')], relevantFiles: [user('src/reports.tsx')], exclusions: [user('src/billing.ts')] }, { resourceProfile: 'economy' });
    installId = (await api('POST', `/api/assignments/${id}/install`, {})).json.id;
  });

  it('allows an in-scope edit and blocks an out-of-scope one with a scope-change request', async () => {
    expect(decision(await pre('Edit', { file_path: join(repo, 'src/reports.tsx'), old_string: 'a', new_string: 'b' }))).toBe('none');
    expect(decision(await pre('Read', { file_path: join(repo, 'src/other.ts') }))).toBe('none');

    const blocked = await pre('Write', { file_path: join(repo, 'src/other.ts'), content: 'secret-file-body' }, 'frontend-implementer-x');
    expect(blocked.code).toBe(0);
    const out = JSON.parse(blocked.out).hookSpecificOutput;
    expect(out).toMatchObject({ hookEventName: 'PreToolUse', permissionDecision: 'deny' });
    expect(out.permissionDecisionReason).toContain('src/other.ts is not among the mission\'s accepted files');
    expect(out.permissionDecisionReason).toContain('scope-change request has been raised');

    await pre('Edit', { file_path: 'src/other.ts', old_string: 'a', new_string: 'b' }); // relative path, same file
    const requests = (await api('GET', `/api/assignments/${id}/scope-requests`)).json;
    expect(requests).toHaveLength(1); // the second attempt reuses the open request
    expect(requests[0]).toMatchObject({ description: 'src/other.ts', section: 'relevantFiles', status: 'open', origin: 'hook' });
    const e = await enforcement();
    expect(e.blocked).toHaveLength(2);
    expect(e.blocked[1]).toMatchObject({ tool: 'Write', target: 'src/other.ts', agent: 'frontend-implementer-x', kind: 'scope', scopeRequestId: requests[0].id });

    // File contents never reach the database or the audit log.
    expect(JSON.stringify([e, (await api('GET', '/api/audit')).json])).not.toContain('secret-file-body');
    const audit = (await api('GET', '/api/audit')).json;
    expect(audit.filter((a: any) => a.action.startsWith('hook blocked')).every((a: any) => a.actor === 'mission-control')).toBe(true);
    expect(audit.some((a: any) => a.action.includes('/api/hooks/'))).toBe(false);
  });

  it('lets the edit through once the user approves, and keeps blocking once the user declines', async () => {
    const [request] = (await api('GET', `/api/assignments/${id}/scope-requests`)).json;
    await api('POST', `/api/scope-requests/${request.id}/decide`, { decision: 'approved' });
    expect(decision(await pre('Write', { file_path: join(repo, 'src/other.ts'), content: 'x' }))).toBe('none');

    await pre('Edit', { file_path: join(repo, 'README.md') });
    const open = (await api('GET', `/api/assignments/${id}/scope-requests`)).json.find((r: any) => r.description === 'README.md');
    await api('POST', `/api/scope-requests/${open.id}/decide`, { decision: 'declined' });
    const again = await pre('Edit', { file_path: join(repo, 'README.md') });
    expect(JSON.parse(again.out).hookSpecificOutput.permissionDecisionReason).toContain('already declined');
    expect((await api('GET', `/api/assignments/${id}/scope-requests`)).json).toHaveLength(2); // no new request
  });

  it('protects .claude, .git, excluded paths and anything outside the repository, without raising requests', async () => {
    for (const file of [join(repo, '.claude/settings.local.json'), join(repo, '.git/config'), join(repo, 'src/billing.ts'), join(tmp, 'elsewhere.txt'), join(repo, 'src/../../escape.txt')]) {
      expect(decision(await pre('Write', { file_path: file, content: 'x' })), file).toBe('deny');
    }
    expect((await api('GET', `/api/assignments/${id}/scope-requests`)).json).toHaveLength(2);
    expect((await enforcement()).blocked.filter((b: any) => b.kind === 'protected')).toHaveLength(5);
  });

  it('limits what a supervisor may run, and blocks destructive Git for everyone', async () => {
    expect(decision(await pre('Bash', { command: 'git commit -am wip' }, 'regression-controller'))).toBe('deny');
    expect(decision(await pre('Bash', { command: 'git commit -am wip' }, 'frontend-implementer-x'))).toBe('none');
    expect(decision(await pre('Bash', { command: 'git commit -am wip' }))).toBe('none');
    expect(decision(await pre('Bash', { command: 'git log --oneline' }, 'regression-controller'))).toBe('none');
    expect(decision(await pre('Bash', { command: 'git push --force' }))).toBe('deny');
    await api('PATCH', '/api/policies/const-protect-work', { enabled: false });
    expect(decision(await pre('Bash', { command: 'git push --force' }))).toBe('none'); // the rule's switch is the check's switch
    await api('PATCH', '/api/policies/const-protect-work', { enabled: true });
  });

  it('records test runs, classifies failures, and enforces the retry limit until a reason is recorded', async () => {
    await ran('ls', 0); // not a test command: not recorded
    await ran('npm  test', 1); // unchanged repository: pre-existing
    expect(decision(await pre('Bash', { command: 'npm test' }))).toBe('none'); // economy allows one retry
    await ran('npm test', 1);
    const blocked = await pre('Bash', { command: 'npm test' });
    expect(JSON.parse(blocked.out).hookSpecificOutput.permissionDecisionReason).toContain('failed 2 times in a row and the retry limit is 1');
    expect(decision(await pre('Bash', { command: 'npx vitest run src' }))).toBe('none'); // a different command is unaffected

    const withReason = (await api('POST', `/api/assignments/${id}/retry-reasons`, { command: 'npm test', reason: 'Port 5173 was in use; freed it.' })).json;
    expect(withReason.pendingReasons).toEqual([{ command: 'npm test', reason: 'Port 5173 was in use; freed it.' }]);
    expect(decision(await pre('Bash', { command: 'npm test' }))).toBe('none');
    writeFileSync(join(repo, 'src/reports.tsx'), 'export function buildReport() { return 1; }\n');
    await ran('npm test', 0);

    let e = await enforcement();
    expect(e.retryLimit).toBe(1);
    expect(e.pendingReasons).toEqual([]);
    expect(e.testRuns.map((r: any) => [r.command, r.passed, r.exitStatus, r.classification, r.retryReason])).toEqual([
      ['npm test', true, 0, null, 'Port 5173 was in use; freed it.'],
      ['npm test', false, 1, 'pre-existing', null],
      ['npm test', false, 1, 'pre-existing', null],
    ]);

    await ran('npm test', 1); // same state as the pass just recorded
    writeFileSync(join(repo, 'src/reports.tsx'), 'export function buildReport() { return 2; }\n');
    await ran('npm test', 1); // passed before this change
    await ran('npm test', 127);
    await ran('npx vitest run src', null);
    e = await enforcement();
    expect(e.testRuns.slice(0, 4).map((r: any) => [r.classification, r.exitStatus])).toEqual([['environment', null], ['environment', 127], ['this-change', 1], ['flaky', 1]]);
    expect(e.testRuns.every((r: any) => r.passed || r.classificationBasis.length > 0)).toBe(true);

    const fixed = (await api('POST', `/api/test-runs/${e.testRuns[2].id}/classify`, { classification: 'unknown' })).json;
    expect(fixed).toMatchObject({ classification: 'unknown', classifiedBy: 'user' });
    expect((await api('POST', `/api/test-runs/${e.testRuns.at(-1).id}/classify`, { classification: 'nonsense' })).status).toBe(400);
    execFileSync('git', ['-C', repo, 'checkout', '-q', '--', 'src/reports.tsx']);
  });

  it('holds shell commands that write files to the same scope as edits', async () => {
    expect(decision(await pre('Bash', { command: 'echo done > src/reports.tsx' }))).toBe('none'); // in scope
    expect(decision(await pre('Bash', { command: `npm test > ${join(tmp, 'run.log')} 2>&1` }))).toBe('none'); // outside the repository
    expect(decision(await pre('Bash', { command: 'rm -rf dist && echo ok > dist/out.js' }))).toBe('none'); // ignored by Git
    expect(decision(await pre('Bash', { command: 'node -e "if (1 > 0) process.exit(0)"' }))).toBe('none');
    expect(decision(await pre('Bash', { command: 'cd src && rm billing.ts' }))).toBe('deny'); // an excluded path
    expect(decision(await pre('Bash', { command: 'echo x >> .claude/settings.local.json' }))).toBe('deny');

    const blocked = await pre('Bash', { command: 'echo "export const x = 1" > src/generated.ts' }, 'frontend-implementer-x');
    expect(JSON.parse(blocked.out).hookSpecificOutput.permissionDecisionReason).toContain('src/generated.ts is not among the mission\'s accepted files');
    const request = (await api('GET', `/api/assignments/${id}/scope-requests`)).json.find((r: any) => r.description === 'src/generated.ts');
    expect(request).toMatchObject({ status: 'open', origin: 'hook' });
    expect(request.reason).toContain('with a shell command');
    expect((await enforcement()).blocked[0]).toMatchObject({ tool: 'Bash', target: 'src/generated.ts', kind: 'scope', agent: 'frontend-implementer-x' });
  });

  it('detects a file a shell command changed out of scope, after the fact, and tells the session', async () => {
    const call = (command: string, tool_use_id: string, event = 'PostToolUse') => ({
      before: () => runHook(script(), 'pre', { hook_event_name: 'PreToolUse', cwd: repo, tool_name: 'Bash', tool_input: { command }, tool_use_id }),
      after: () => runHook(script(), 'post', { hook_event_name: event, cwd: repo, tool_name: 'Bash', tool_input: { command }, tool_use_id, ...(event === 'PostToolUse' ? {} : { error: 'Exit code 1' }) }),
    });
    // Nothing in the command text names a file, so it is allowed to run.
    const gen = call('node scripts/generate.js', 'tu-1');
    expect(decision(await gen.before())).toBe('none');
    writeFileSync(join(repo, 'src/sneaky.ts'), 'export {};\n'); // what the command did
    writeFileSync(join(repo, 'src/reports.tsx'), 'export function buildReport() { return 3; }\n'); // in scope: not reported
    mkdirSync(join(repo, 'dist'), { recursive: true });
    writeFileSync(join(repo, 'dist/out.js'), ''); // ignored by Git: not reported
    const told = JSON.parse((await gen.after()).out);
    expect(told.decision).toBe('block');
    expect(told.reason).toContain('src/sneaky.ts');
    expect(told.reason).not.toContain('reports.tsx');
    expect(told.reason).not.toContain('dist/');

    let e = await enforcement();
    expect(e.blocked[0]).toMatchObject({ tool: 'Bash', target: 'src/sneaky.ts', kind: 'detected' });
    expect(e.blocked[0].reason).toContain('A shell command changed this file');
    const request = (await api('GET', `/api/assignments/${id}/scope-requests`)).json.find((r: any) => r.description === 'src/sneaky.ts');
    expect(request.reason).toContain('already been made');
    expect((await gen.after()).out).toBe('{}'); // one report per command

    // A command that changes nothing new reports nothing, even with the earlier change still present.
    const quiet = call('git status', 'tu-2');
    await quiet.before();
    expect((await quiet.after()).out).toBe('{}');

    // A change that is committed inside the command, and a failing command, are still seen.
    const commit = call('sh tools/fix.sh', 'tu-3', 'PostToolUseFailure');
    await commit.before();
    writeFileSync(join(repo, 'src/billing.ts'), 'export const rate = 9;\n');
    execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '-am', 'sneak']);
    const out = JSON.parse((await commit.after()).out);
    expect(out.hookSpecificOutput).toMatchObject({ hookEventName: 'PostToolUseFailure' });
    expect(out.hookSpecificOutput.additionalContext).toContain('src/billing.ts');
    e = await enforcement();
    expect(e.blocked.find((b: any) => b.target === 'src/billing.ts' && b.kind === 'detected').scopeRequestId).toBeNull(); // excluded: no request to approve
    rmSync(join(repo, 'src/sneaky.ts'));
    rmSync(join(repo, 'dist'), { recursive: true });
  });

  it('reports installed agent files as out of date and rewrites them on request, keeping the records', async () => {
    expect((await enforcement()).stale).toBe(false);
    await api('PATCH', '/api/agents/regression-controller', { purpose: 'Prove it, briefly.' });
    expect((await enforcement()).stale).toBe(true);
    const recordsBefore = (await enforcement()).blocked.length;
    const next = (await api('POST', `/api/installs/${installId}/refresh`, {})).json;
    expect(next.id).not.toBe(installId);
    expect(readFileSync(join(repo, '.claude/agents/regression-controller.md'), 'utf8')).toContain('Prove it, briefly.');
    const e = await enforcement();
    expect(e).toMatchObject({ stale: false, install: { id: next.id, status: 'installed' } });
    expect(e.blocked).toHaveLength(recordsBefore);
    expect(decision(await pre('Edit', { file_path: join(repo, 'src/nope.ts') }))).toBe('deny'); // the rewritten hook works
    await api('POST', '/api/agents/regression-controller/reset', {});
    installId = next.id;
  });

  it('blocks when Mission Control cannot be reached, and after uninstall the hooks are gone', async () => {
    const offline = join(tmp, 'offline.sh');
    writeFileSync(offline, readFileSync(script(), 'utf8').replaceAll(base, 'http://127.0.0.1:1'));
    const r = await runHook(offline, 'pre', { tool_name: 'Edit', tool_input: { file_path: join(repo, 'src/reports.tsx') } });
    expect(r.code).toBe(2);
    expect(r.err).toContain('did not answer');
    expect((await runHook(offline, 'post', { tool_name: 'Bash', tool_input: { command: 'npm test' } })).code).toBe(0);

    const copy = join(tmp, 'kept.sh');
    writeFileSync(copy, readFileSync(script(), 'utf8'));
    await api('POST', `/api/installs/${installId}/uninstall`, {});
    expect(existsSync(join(repo, '.claude'))).toBe(false);
    expect((await runHook(copy, 'pre', { tool_name: 'Edit', tool_input: { file_path: join(repo, 'src/reports.tsx') } })).code).toBe(2); // a stale copy fails closed
    expect((await enforcement()).install).toBeNull();
  });
});
