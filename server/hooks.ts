// What an installed hook calls. `pre` decides whether a tool call may proceed; `post` records
// test commands. Payload fields follow the Claude Code hooks reference (code.claude.com/docs/en/hooks),
// checked on 2026-12-03 and exercised against Claude Code 2.1.334. The payload is untrusted data:
// only the few fields named here are read, and nothing in it is executed.
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { z } from 'zod';
import type { Assignment, BlockedAction, Enforcement, FailureClass, TestRun } from '../shared/schemas.ts';
import type { DB } from './db.ts';
import { HttpError } from './http.ts';
import { activeInstall, fingerprint, getInstallRow, isStale, retryLimitOf, scopeFilesOf } from './install.ts';
import { checkCommand, checkEdit, checkServerAccess, classifyFailure, isTestCommand, retryVerdict, sameCommand, writeTargets, type Verdict } from './policy.ts';
import * as store from './store.ts';
import { fileExistsInRepo } from './scan.ts';

const Payload = z.object({
  hook_event_name: z.string().optional(),
  tool_name: z.string().max(200),
  tool_input: z.record(z.string(), z.unknown()).default({}),
  cwd: z.string().optional(),
  agent_type: z.string().max(200).optional(),
  tool_use_id: z.string().max(200).optional(),
  error: z.string().optional(), // PostToolUseFailure
  is_interrupt: z.boolean().optional(),
});

const now = () => new Date().toISOString();
type Row = Record<string, any>;

// Resolves symbolic links in the part of the path that exists, so /tmp and /private/tmp compare equal.
function canonical(path: string): string {
  let head = path;
  const tail: string[] = [];
  while (!existsSync(head) && dirname(head) !== head) { tail.unshift(basename(head)); head = dirname(head); }
  return join(realpathSync(head), ...tail);
}

function relativeToRoot(root: string, cwd: string | undefined, file: string): string | null {
  const rel = relative(root, canonical(isAbsolute(file) ? file : resolve(cwd ?? root, file)));
  return rel === '' || rel.startsWith('..') || isAbsolute(rel) ? null : rel;
}

const toBlocked = (r: Row): BlockedAction => ({ id: r.id, assignmentId: r.assignment_id, at: r.at, tool: r.tool, target: r.target, agent: r.agent, kind: r.kind, reason: r.reason, scopeRequestId: r.scope_request_id });
const toRun = (r: Row): TestRun => ({
  id: r.id, assignmentId: r.assignment_id, at: r.at, command: r.command, agent: r.agent, passed: !!r.passed, exitStatus: r.exit_status,
  classification: r.classification, classificationBasis: r.classification_basis, classifiedBy: r.classified_by, retryReason: r.retry_reason,
});
const runsOf = (db: DB, assignmentId: string, command?: string) =>
  (db.prepare(`SELECT * FROM test_runs WHERE assignment_id = ? ${command ? 'AND command = ?' : ''} ORDER BY at DESC, rowid DESC LIMIT 200`).all(...(command ? [assignmentId, command] : [assignmentId])) as Row[]);
const unusedReason = (db: DB, assignmentId: string, command: string) =>
  db.prepare('SELECT * FROM retry_reasons WHERE assignment_id = ? AND command = ? AND used_at IS NULL ORDER BY created_at LIMIT 1').get(assignmentId, command) as Row | undefined;

function context(db: DB, installId: string) {
  const row = getInstallRow(db, installId);
  if (row.status !== 'installed') throw new HttpError(404, 'This install was removed.');
  const assignment = store.getAssignment(db, row.assignment_id);
  const project = store.getProject(db, row.project_id);
  const rules = new Set(store.activePolicies(db, project.id).map((p) => p.id));
  // An install into a run's worktree checks that folder, against that unit's files only.
  const root: string = row.root ?? project.path;
  const scope: string[] = row.scope_files ? JSON.parse(row.scope_files) : scopeFilesOf(assignment);
  return { row, assignment, project, rules, root, scope, unit: !!row.root };
}

const git = (root: string, ...args: string[]) => {
  try { return execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 10000, maxBuffer: 64 * 1024 * 1024 }); } catch { return ''; }
};
// The path is also tried as a folder, because a rule such as `dist/` only matches a folder and the path may not exist yet.
const ignored = (root: string, file: string) => { try { execFileSync('git', ['-C', root, 'check-ignore', '--', file, `${file}/`], { stdio: 'ignore', timeout: 5000 }); return true; } catch { return false; } };

// Which files differ from the last commit, each with a signature that changes when the file does.
// Files Git ignores are not listed, so build output and dependencies are never reported.
function workingState(root: string) {
  const files = new Map<string, string>();
  const entries = git(root, 'status', '--porcelain', '-z', '--untracked-files=all').split('\0');
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    if (entry.length < 4) continue;
    const path = entry.slice(3);
    if (entry[0] === 'R' || entry[0] === 'C') i++; // the next entry is the path it was renamed or copied from
    let sig = 'gone';
    try { const st = statSync(join(root, path)); sig = `${st.size}:${st.mtimeMs}`; } catch { /* deleted */ }
    files.set(path, `${entry.slice(0, 2)}:${sig}`);
  }
  return { head: git(root, 'rev-parse', 'HEAD').trim(), files };
}
// The state seen just before each shell command, kept until the command reports back.
const before = new Map<string, ReturnType<typeof workingState>>();

const userItems = (a: Assignment, key: 'exclusions' | 'protectedFunctionality') => (a.structure.sections[key] ?? []).filter((i) => i.source === 'user').map((i) => i.text);
// An exclusion counts as a path only when it names something that exists in the repository.
const excludedPaths = (a: Assignment, root: string) => [...userItems(a, 'exclusions'), ...userItems(a, 'protectedFunctionality')].filter((t) => fileExistsInRepo(root, t));

// In a run, a file can be one the mission accepts and still not be this unit's to change. That is
// refused without a scope-change request: the mission's scope already covers the file.
function unitVerdict(v: Verdict, file: string | null, a: Assignment, root: string, unit: boolean, scopeOn: boolean): Verdict & { otherUnit?: boolean } {
  if (v.allow || !unit || v.kind !== 'scope' || !checkEdit(file, scopeFilesOf(a), excludedPaths(a, root), scopeOn).allow) return v;
  return { allow: false, kind: 'scope', reason: `${file} is among the mission's files but is not one of this unit's. Another unit of the run is responsible for it.`, otherUnit: true };
}

// Records one refused or detected action. An out-of-scope file gets a scope-change request,
// unless one is already open or the user has already declined it.
function record(db: DB, installId: string, a: Assignment, tool: string, target: string, agent: string | null, kind: BlockedAction['kind'], why: string, raise: string | null): string {
  let note = '';
  let scopeRequestId: string | null = null;
  if (raise) {
    const existing = store.listScopeRequests(db, a.id).filter((r) => r.section === 'relevantFiles' && r.description === target).at(-1);
    if (existing?.status === 'declined') {
      scopeRequestId = existing.id;
      note = ' The user already declined a scope-change request for this file. Do not change it.';
    } else {
      scopeRequestId = (existing ?? store.createScopeRequest(db, a.id, { description: target, reason: `${raise}${agent ? ` Agent: ${agent}.` : ''}`, estimatedCost: '', section: 'relevantFiles' }, 'hook')).id;
      note = ' A scope-change request has been raised for the user to decide in Mission Control.';
    }
  }
  db.prepare('INSERT INTO blocked_actions (id, assignment_id, at, tool, target, agent, kind, reason, scope_request_id, install_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(randomUUID(), a.id, now(), tool, target, agent, kind, why, scopeRequestId, installId);
  store.audit(db, 'mission-control', `hook ${kind === 'detected' ? 'detected' : 'blocked'} ${tool} (${kind})`, a.id);
  return note;
}

const deny = (reason: string) => ({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } });

export function preToolUse(db: DB, installId: string, body: unknown) {
  const { assignment, project, rules, root, scope, unit } = context(db, installId);
  const p = Payload.parse(body);
  const agent = p.agent_type ?? null;
  const scopeOn = rules.has('const-approved-scope');
  let verdict: Verdict & { otherUnit?: boolean } = { allow: true };
  let target = '';

  if (p.tool_name === 'Bash') {
    const command = String(p.tool_input.command ?? '');
    target = command.slice(0, 500);
    const supervisor = agent ? store.listAgents(db).find((a) => a.id === agent && a.readOnly) : undefined;
    verdict = checkCommand(command, supervisor?.title ?? null, rules.has('const-protect-work'));
    if (verdict.allow) verdict = checkServerAccess(command);
    // Files the command plainly writes are held to the same rule as an edit. Paths outside the
    // repository (a log in /tmp) and paths Git ignores (build output) are not the mission's concern.
    for (const t of verdict.allow ? writeTargets(command) : []) {
      const file = relativeToRoot(root, t.cd ? resolve(p.cwd ?? root, t.cd) : p.cwd, t.path);
      if (file === null) continue;
      const v = unitVerdict(checkEdit(file, scope, excludedPaths(assignment, root), scopeOn), file, assignment, root, unit, scopeOn);
      // Being ignored by Git excuses a file from the scope rule only. Protected paths stay protected:
      // Claude Code itself adds .claude/settings.local.json to the user's global ignore list.
      if (!v.allow && !(v.kind === 'scope' && ignored(root, file))) { verdict = v; target = file; break; }
    }
    if (verdict.allow && rules.has('const-no-blind-retry') && isTestCommand(command, project.scan?.commands ?? [])) {
      const key = sameCommand(command);
      const reason = unusedReason(db, assignment.id, key);
      verdict = retryVerdict(runsOf(db, assignment.id, key).map((r) => ({ passed: !!r.passed, retryReason: r.retry_reason })), retryLimitOf(assignment), !!reason);
    }
    if (verdict.allow) {
      if (before.size > 500) before.clear();
      before.set(`${installId}:${p.tool_use_id ?? command}`, workingState(root));
    }
  } else if (['Edit', 'Write', 'NotebookEdit'].includes(p.tool_name)) {
    const raw = String(p.tool_input.file_path ?? p.tool_input.notebook_path ?? '');
    const file = raw ? relativeToRoot(root, p.cwd, raw) : null;
    target = file ?? raw.slice(0, 500);
    verdict = unitVerdict(checkEdit(file, scope, excludedPaths(assignment, root), scopeOn), file, assignment, root, unit, scopeOn);
  }
  if (verdict.allow) return {};

  const verb = p.tool_name === 'Bash' ? 'change this file with a shell command' : p.tool_name === 'Write' ? 'write this file' : 'edit this file';
  const note = record(db, installId, assignment, p.tool_name, target, agent, verdict.kind, verdict.reason,
    verdict.kind === 'scope' && !verdict.otherUnit ? `A session tried to ${verb}, which is not among the mission's accepted files.` : null);
  return deny(`Blocked by CodeStar Mission Control for the mission "${assignment.title}". ${verdict.reason}${note}${verdict.kind === 'scope' && !note.includes('declined') ? ' Do not make this change another way. Continue with in-scope work, or stop and report that you are waiting.' : ''}`);
}

// After a shell command: anything it changed that an edit would not have been allowed to change.
// This cannot undo the change. It records it, raises the scope decision, and tells the session.
function detectChanges(db: DB, installId: string, a: Assignment, root: string, scope: string[], unit: boolean, p: z.infer<typeof Payload>, scopeOn: boolean): string[] {
  const key = `${installId}:${p.tool_use_id ?? String(p.tool_input.command ?? '')}`;
  const was = before.get(key);
  if (!was) return [];
  before.delete(key);
  const is = workingState(root);
  const changed = new Set<string>();
  for (const [path, sig] of is.files) if (was.files.get(path) !== sig) changed.add(path);
  if (was.head && is.head && was.head !== is.head) for (const path of git(root, 'diff', '--name-only', was.head, is.head).split('\n')) if (path) changed.add(path);
  const found: string[] = [];
  for (const file of changed) {
    if (file === '.claude/settings.local.json') continue; // Claude Code itself saves permission choices here
    const v = unitVerdict(checkEdit(file, scope, excludedPaths(a, root), scopeOn), file, a, root, unit, scopeOn);
    if (v.allow) continue;
    record(db, installId, a, 'Bash', file, p.agent_type ?? null, 'detected', `A shell command changed this file. ${v.reason}`,
      v.kind === 'scope' && !v.otherUnit ? 'A shell command in a session changed this file, which is not among the mission\'s accepted files. The change has already been made.' : null);
    found.push(file);
  }
  return found;
}

// Called for PostToolUse (the command succeeded) and PostToolUseFailure (it did not).
export function postToolUse(db: DB, installId: string, body: unknown) {
  const { row, assignment, project, rules, root, scope, unit } = context(db, installId);
  const p = Payload.parse(body);
  const command = String(p.tool_input.command ?? '');
  if (p.tool_name !== 'Bash') return {};
  const found = detectChanges(db, installId, assignment, root, scope, unit, p, rules.has('const-approved-scope'));
  const reply = found.length === 0 ? {} : (() => {
    const reason = `CodeStar Mission Control: that command changed ${found.length === 1 ? 'a file' : 'files'} outside what the mission "${assignment.title}" allows: ${found.slice(0, 20).join(', ')}. This has been recorded for the user. Do not change ${found.length === 1 ? 'it' : 'them'} further and do not try to hide or undo this without the user's decision. Report it.`;
    // One channel per event, so the session is told once: a successful command takes `decision`, a failed one takes added context.
    return p.hook_event_name === 'PostToolUseFailure' ? { hookSpecificOutput: { hookEventName: 'PostToolUseFailure', additionalContext: reason } } : { decision: 'block', reason };
  })();
  if (!isTestCommand(command, project.scan?.commands ?? [])) return reply;
  const key = sameCommand(command);
  const failed = p.hook_event_name === 'PostToolUseFailure';
  const exit = failed ? /^Exit code (\d+)/.exec(p.error ?? '') : null;
  const exitStatus = failed ? (exit ? Number(exit[1]) : null) : 0;
  const state = fingerprint(root);
  const earlier = runsOf(db, assignment.id, key);
  const verdict = failed
    ? classifyFailure({ exitStatus, error: (p.error ?? '').slice(0, 20000), interrupted: !!p.is_interrupt, fingerprint: state }, row.baseline, earlier.map((r) => ({ passed: !!r.passed, fingerprint: r.fingerprint })))
    : null;
  const reason = unusedReason(db, assignment.id, key);
  if (reason) db.prepare('UPDATE retry_reasons SET used_at = ? WHERE id = ?').run(now(), reason.id);
  db.prepare('INSERT INTO test_runs (id, assignment_id, at, command, agent, passed, exit_status, fingerprint, classification, classification_basis, classified_by, retry_reason) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(randomUUID(), assignment.id, now(), key.slice(0, 500), p.agent_type ?? null, failed ? 0 : 1, exitStatus, state, verdict?.classification ?? null, verdict?.basis ?? '', verdict ? 'mission-control' : null, reason?.reason ?? null);
  // A pass with the repository in the same state shows that an earlier failure there was not caused by the code.
  if (!failed) {
    db.prepare(`UPDATE test_runs SET classification = 'flaky', classification_basis = 'The same command later passed with the repository in exactly this state.'
                WHERE assignment_id = ? AND command = ? AND fingerprint = ? AND passed = 0 AND classified_by = 'mission-control'`).run(assignment.id, key.slice(0, 500), state);
  }
  return reply;
}

export function enforcementFor(db: DB, assignmentId: string): Enforcement {
  const a = store.getAssignment(db, assignmentId);
  const active = a.projectId ? activeInstall(db, a.projectId) : null;
  return {
    install: active?.assignmentId === assignmentId ? active : null,
    stale: active?.assignmentId === assignmentId ? isStale(db, active.id) : false,
    blocked: (db.prepare('SELECT * FROM blocked_actions WHERE assignment_id = ? ORDER BY at DESC, rowid DESC LIMIT 200').all(assignmentId) as Row[]).map(toBlocked),
    testRuns: runsOf(db, assignmentId).map(toRun),
    retryLimit: retryLimitOf(a),
    pendingReasons: (db.prepare('SELECT command, reason FROM retry_reasons WHERE assignment_id = ? AND used_at IS NULL ORDER BY created_at').all(assignmentId) as { command: string; reason: string }[]),
  };
}

export function recordRetryReason(db: DB, assignmentId: string, input: { command: string; reason: string }) {
  store.getAssignment(db, assignmentId);
  db.prepare('INSERT INTO retry_reasons (id, assignment_id, command, reason, created_at) VALUES (?, ?, ?, ?, ?)').run(randomUUID(), assignmentId, sameCommand(input.command), input.reason, now());
  return enforcementFor(db, assignmentId);
}

export function reclassify(db: DB, runId: string, classification: FailureClass): TestRun {
  const row = db.prepare('SELECT * FROM test_runs WHERE id = ?').get(runId) as Row | undefined;
  if (!row) throw new HttpError(404, 'Test run not found.');
  if (row.passed) throw new HttpError(400, 'Only a failed run has a classification.');
  db.prepare(`UPDATE test_runs SET classification = ?, classification_basis = 'Set by the user.', classified_by = 'user' WHERE id = ?`).run(classification, runId);
  return toRun(db.prepare('SELECT * FROM test_runs WHERE id = ?').get(runId) as Row);
}
