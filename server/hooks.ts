// What an installed hook calls. `pre` decides whether a tool call may proceed; `post` records
// test commands. Payload fields follow the Claude Code hooks reference (code.claude.com/docs/en/hooks),
// checked on 2026-12-03 and exercised against Claude Code 2.1.334. The payload is untrusted data:
// only the few fields named here are read, and nothing in it is executed.
import { randomUUID } from 'node:crypto';
import { existsSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { z } from 'zod';
import type { BlockedAction, Enforcement, FailureClass, TestRun } from '../shared/schemas.ts';
import type { DB } from './db.ts';
import { HttpError } from './http.ts';
import { activeInstall, fingerprint, getInstallRow, retryLimitOf, scopeFilesOf } from './install.ts';
import { checkCommand, checkEdit, classifyFailure, isTestCommand, retryVerdict, sameCommand, type Verdict } from './policy.ts';
import * as store from './store.ts';
import { fileExistsInRepo } from './scan.ts';

const Payload = z.object({
  hook_event_name: z.string().optional(),
  tool_name: z.string().max(200),
  tool_input: z.record(z.string(), z.unknown()).default({}),
  cwd: z.string().optional(),
  agent_type: z.string().max(200).optional(),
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
  return { row, assignment, project, rules };
}

const deny = (reason: string) => ({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } });

export function preToolUse(db: DB, installId: string, body: unknown) {
  const { assignment, project, rules } = context(db, installId);
  const p = Payload.parse(body);
  const agent = p.agent_type ?? null;
  let verdict: Verdict = { allow: true };
  let target = '';

  if (p.tool_name === 'Bash') {
    const command = String(p.tool_input.command ?? '');
    target = command.slice(0, 500);
    const supervisor = agent ? store.listAgents(db).find((a) => a.id === agent && a.readOnly) : undefined;
    verdict = checkCommand(command, supervisor?.title ?? null, rules.has('const-protect-work'));
    if (verdict.allow && rules.has('const-no-blind-retry') && isTestCommand(command, project.scan?.commands ?? [])) {
      const key = sameCommand(command);
      const reason = unusedReason(db, assignment.id, key);
      verdict = retryVerdict(runsOf(db, assignment.id, key).map((r) => ({ passed: !!r.passed, retryReason: r.retry_reason })), retryLimitOf(assignment), !!reason);
    }
  } else if (['Edit', 'Write', 'NotebookEdit'].includes(p.tool_name)) {
    const raw = String(p.tool_input.file_path ?? p.tool_input.notebook_path ?? '');
    const file = raw ? relativeToRoot(project.path, p.cwd, raw) : null;
    target = file ?? raw.slice(0, 500);
    const user = (key: 'exclusions' | 'protectedFunctionality') => (assignment.structure.sections[key] ?? []).filter((i) => i.source === 'user').map((i) => i.text);
    // An exclusion counts as a path only when it names something that exists in the repository.
    const excluded = [...user('exclusions'), ...user('protectedFunctionality')].filter((t) => fileExistsInRepo(project.path, t));
    verdict = checkEdit(file, scopeFilesOf(assignment), excluded, rules.has('const-approved-scope'));
  }
  if (verdict.allow) return {};

  let reason = `Blocked by CodeStar Mission Control for the mission "${assignment.title}". ${verdict.reason}`;
  let scopeRequestId: string | null = null;
  if (verdict.kind === 'scope') {
    const existing = store.listScopeRequests(db, assignment.id).filter((r) => r.section === 'relevantFiles' && r.description === target).at(-1);
    if (existing?.status === 'declined') {
      scopeRequestId = existing.id;
      reason += ' The user already declined a scope-change request for this file. Do not change it.';
    } else {
      scopeRequestId = (existing ?? store.createScopeRequest(db, assignment.id, {
        description: target, reason: `A session tried to ${p.tool_name === 'Write' ? 'write' : 'edit'} this file, which is not among the mission's accepted files.${agent ? ` Agent: ${agent}.` : ''}`,
        estimatedCost: '', section: 'relevantFiles',
      }, 'hook')).id;
      reason += ' A scope-change request has been raised for the user to decide in Mission Control. Do not make this change another way. Continue with in-scope work, or stop and report that you are waiting.';
    }
  }
  db.prepare('INSERT INTO blocked_actions (id, assignment_id, at, tool, target, agent, kind, reason, scope_request_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(randomUUID(), assignment.id, now(), p.tool_name, target, agent, verdict.kind, verdict.reason, scopeRequestId);
  store.audit(db, 'mission-control', `hook blocked ${p.tool_name} (${verdict.kind})`, assignment.id);
  return deny(reason);
}

// Called for PostToolUse (the command succeeded) and PostToolUseFailure (it did not).
export function postToolUse(db: DB, installId: string, body: unknown) {
  const { row, assignment, project } = context(db, installId);
  const p = Payload.parse(body);
  const command = String(p.tool_input.command ?? '');
  if (p.tool_name !== 'Bash' || !isTestCommand(command, project.scan?.commands ?? [])) return {};
  const key = sameCommand(command);
  const failed = p.hook_event_name === 'PostToolUseFailure';
  const exit = failed ? /^Exit code (\d+)/.exec(p.error ?? '') : null;
  const exitStatus = failed ? (exit ? Number(exit[1]) : null) : 0;
  const state = fingerprint(project.path);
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
  return {};
}

export function enforcementFor(db: DB, assignmentId: string): Enforcement {
  const a = store.getAssignment(db, assignmentId);
  const active = a.projectId ? activeInstall(db, a.projectId) : null;
  return {
    install: active?.assignmentId === assignmentId ? active : null,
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
