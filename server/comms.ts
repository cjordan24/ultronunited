// Agent communication (M2): credentials, the agent-scoped API behind `scripts/mc-agent.mjs`, the shared
// log's posting, resolution and unread mentions, and the Director's reassignment of a task.
//
// An agent is known only by its credential: one owner (A, B, C, D or F) of one workflow, stored as a
// SHA-256 hash, with an expiry and a revocation. Nothing in a request body says who is acting, and the
// strict input schemas refuse a body that tries. An agent reads its workflow's notes and its own tasks,
// posts notes for its own stages, claims or updates its own tasks and submits its own stage reports.
// Verifying, deferring, reopening, approving a gate and reassigning stay the Director's.
//
// Limits (also in M2-COMMS.md): this is access control between cooperating local processes of one user,
// not an operating-system sandbox. Any process of that user can read the database file or call the
// Director's routes. Hooked sessions are kept to the agent command by `checkServerAccess` in policy.ts.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { z } from 'zod';
import {
  RESOLVABLE_KINDS, TASK_STATUS_LABELS,
  type AgentCredential, type AgentNoteInput, type AgentReportInput, type AgentTaskInput, type AssignInput, type CredentialInput, type DirectorNoteInput,
  type NoteView, type ResolveInput, type TaskStatus,
} from '../shared/schemas.ts';
import type { DB } from './db.ts';
import { HttpError } from './http.ts';
import * as store from './store.ts';
import { completionProblems, getWorkflow, patchStageRecord, setStageStatus, setTaskStatus } from './tasks.ts';

type Row = Record<string, any>;
const now = () => new Date().toISOString();
const sha256 = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');

export interface Caller { credentialId: string; workflowId: string; ownerKey: string; mode: 'managed' | 'manual' }

// ---------- Credentials (the Director's) ----------
const toCredential = (r: Row): AgentCredential => ({
  id: r.id, workflowId: r.workflow_id, ownerKey: r.owner_key, label: r.label, mode: r.mode, createdAt: r.created_at, expiresAt: r.expires_at,
  revokedAt: r.revoked_at, revokedReason: r.revoked_reason, lastUsedAt: r.last_used_at,
});

// The token is returned once, here, and is never stored or shown again: only its hash is kept.
export function issueCredential(db: DB, workflowId: string, input: z.infer<typeof CredentialInput>): { credential: AgentCredential; token: string } {
  const w = getWorkflow(db, workflowId);
  if (!w.owners.some((o) => o.key === input.owner)) throw new HttpError(400, `This workflow has no owner ${input.owner}.`);
  const token = `mct_${randomBytes(32).toString('base64url')}`;
  const id = randomUUID();
  const at = new Date();
  db.prepare('INSERT INTO agent_credentials (id, workflow_id, owner_key, label, mode, token_hash, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, workflowId, input.owner, input.label, input.mode, sha256(token), at.toISOString(), new Date(at.getTime() + input.expiresInHours * 3_600_000).toISOString());
  return { credential: toCredential(db.prepare('SELECT * FROM agent_credentials WHERE id = ?').get(id) as Row), token };
}

export function listCredentials(db: DB, workflowId: string): AgentCredential[] {
  getWorkflow(db, workflowId);
  return (db.prepare('SELECT * FROM agent_credentials WHERE workflow_id = ? ORDER BY created_at, rowid').all(workflowId) as Row[]).map(toCredential);
}

export function revokeCredential(db: DB, id: string, reason: string): AgentCredential {
  const r = db.prepare('SELECT * FROM agent_credentials WHERE id = ?').get(id) as Row | undefined;
  if (!r) throw new HttpError(404, 'Credential not found.');
  if (r.revoked_at) throw new HttpError(409, 'This credential was already revoked.');
  db.prepare('UPDATE agent_credentials SET revoked_at = ?, revoked_reason = ? WHERE id = ?').run(now(), reason, id);
  return toCredential(db.prepare('SELECT * FROM agent_credentials WHERE id = ?').get(id) as Row);
}

// The Authorization header of an agent request. Every failure gives the same kind of answer and never echoes the token.
export function authenticate(db: DB, header: string | undefined): Caller {
  const m = header?.match(/^Bearer (mct_[A-Za-z0-9_-]{43})$/);
  if (!m) throw new HttpError(401, 'An agent credential is needed: set MC_AGENT_TOKEN for the agent command.');
  const r = db.prepare('SELECT * FROM agent_credentials WHERE token_hash = ?').get(sha256(m[1])) as Row | undefined;
  if (!r) throw new HttpError(401, 'The agent credential is not known.');
  if (r.revoked_at) throw new HttpError(401, 'The agent credential was revoked by the Director.');
  if (Date.parse(r.expires_at) <= Date.now()) throw new HttpError(401, 'The agent credential has expired. Ask the Director for a new one.');
  db.prepare('UPDATE agent_credentials SET last_used_at = ? WHERE id = ?').run(now(), r.id);
  return { credentialId: r.id, workflowId: r.workflow_id, ownerKey: r.owner_key, mode: r.mode };
}

// Runs an agent write once per idempotency key. The same key with the same request returns the first
// answer, marked as a duplicate; the same key with a different request is refused.
function once<T extends object>(db: DB, caller: Caller, key: string, request: unknown, apply: () => T): T & { duplicate: boolean } {
  return db.transaction(() => {
    const hash = sha256(JSON.stringify(request));
    const seen = db.prepare('SELECT * FROM agent_requests WHERE credential_id = ? AND idempotency_key = ?').get(caller.credentialId, key) as Row | undefined;
    if (seen) {
      if (seen.request_hash !== hash) throw new HttpError(409, 'This idempotency key was already used for a different request.');
      return { ...(JSON.parse(seen.response) as T), duplicate: true };
    }
    const result = apply();
    db.prepare('INSERT INTO agent_requests (credential_id, idempotency_key, request_hash, response, at) VALUES (?, ?, ?, ?, ?)').run(caller.credentialId, key, hash, JSON.stringify(result), now());
    return { ...result, duplicate: false };
  })();
}

const agentAudit = (db: DB, caller: Caller, action: string, target: string | null) => store.audit(db, 'mission-control', `agent ${caller.ownerKey} (${caller.mode} session): ${action}`, target);

// ---------- What an agent may see ----------
function ownerOf(db: DB, workflowId: string, key: string): Row {
  const o = db.prepare('SELECT * FROM workflow_owners WHERE workflow_id = ? AND key = ?').get(workflowId, key) as Row | undefined;
  if (!o) throw new HttpError(403, 'This credential\'s owner is not part of the workflow.');
  return o;
}

export function whoami(db: DB, caller: Caller) {
  const w = getWorkflow(db, caller.workflowId);
  const o = ownerOf(db, caller.workflowId, caller.ownerKey);
  const c = db.prepare('SELECT * FROM agent_credentials WHERE id = ?').get(caller.credentialId) as Row;
  return {
    owner: { key: o.key, title: o.title, preferredModel: o.preferred_model, branch: o.branch },
    workflow: { id: w.id, title: w.title, template: w.template }, project: { name: store.getProject(db, w.projectId).name },
    credential: { label: c.label, mode: c.mode, expiresAt: c.expires_at },
    stages: w.stages.filter((s) => s.ownerKey === caller.ownerKey).map((s) => ({ key: s.key, title: s.title, status: s.status, resetSafe: s.resetSafe, requiredReports: s.requiredReports, reportPath: s.reportPath })),
  };
}

// The tasks this owner does: those of its stages, plus any the Director reassigned to it, minus any reassigned away.
const mine = (caller: Caller, t: { assigneeKey: string | null; stageKey: string }, stageOwner: string) => (t.assigneeKey ?? stageOwner) === caller.ownerKey;

export function agentTasks(db: DB, caller: Caller) {
  const w = getWorkflow(db, caller.workflowId);
  const status = new Map(w.stages.flatMap((s) => s.tasks).map((t) => [t.key, t.status]));
  return w.stages.flatMap((s) => s.tasks.filter((t) => mine(caller, t, s.ownerKey)).map((t) => ({
    key: t.key, stage: s.key, stageStatus: s.status, text: t.text, status: t.status, evidence: t.evidence, reason: t.statusReason,
    dependsOn: t.dependsOn.map((k) => ({ key: k, status: status.get(k) })),
  })));
}

// ---------- The shared log ----------
const readerOf = (who: string) => who; // an owner key, or DIRECTOR

export function listNoteViews(db: DB, workflowId: string, reader: string,
  filter: { stage?: string; author?: string; kind?: string; to?: string; mentions?: boolean; unread?: boolean; open?: boolean; limit?: number } = {}): NoteView[] {
  getWorkflow(db, workflowId);
  const cursor = ((db.prepare('SELECT last_seq FROM note_cursors WHERE workflow_id = ? AND reader = ?').get(workflowId, readerOf(reader)) as Row | undefined)?.last_seq ?? 0) as number;
  const where = ['n.workflow_id = ?'];
  const args: unknown[] = [workflowId];
  if (filter.stage) { where.push('n.stage_key = ?'); args.push(filter.stage); }
  if (filter.author) { where.push('n.author = ?'); args.push(filter.author); }
  if (filter.kind) { where.push('n.kind = ?'); args.push(filter.kind === 'decision-record' ? 'decision' : filter.kind); }
  if (filter.to) { where.push('n.recipient = ?'); args.push(filter.to); }
  if (filter.mentions || filter.unread) { where.push('n.recipient = ?'); args.push(reader); }
  if (filter.unread) { where.push('n.seq > ?'); args.push(cursor); }
  const limit = Math.min(Math.max(Math.trunc(filter.limit ?? 200), 1), 1000);
  const rows = db.prepare(`
    SELECT n.*, r.state AS r_state, r.actor AS r_actor, r.at AS r_at, r.reason AS r_reason, c.mode AS via_mode
    FROM workflow_notes n
    LEFT JOIN agent_credentials c ON n.idempotency_key IS NOT NULL AND c.id = substr(n.idempotency_key, 1, 36)
    LEFT JOIN note_resolutions r ON r.id = (SELECT MAX(id) FROM note_resolutions x WHERE x.workflow_id = n.workflow_id AND x.note_id = n.id)
    WHERE ${where.join(' AND ')} ORDER BY n.seq DESC`).all(...args) as Row[];
  return rows.map((r): NoteView => {
    const resolvable = RESOLVABLE_KINDS.includes(r.kind);
    return {
      id: r.id, workflowId: r.workflow_id, seq: r.seq, at: r.at, author: r.author, authorVerified: !!r.author_verified, stageKey: r.stage_key, kind: r.kind, recipient: r.recipient,
      taskKey: r.task_key, evidence: r.evidence, refId: r.ref_id, body: r.body, source: r.source, importId: r.import_id,
      resolution: resolvable ? (r.r_state ?? 'open') : null, resolutionBy: r.r_actor ?? null, resolutionAt: r.r_at ?? null, resolutionReason: r.r_reason ?? null,
      via: r.source === 'interim-log' ? 'interim-log' : r.author === 'DIRECTOR' ? 'director' : (r.via_mode ?? 'manual'),
      mention: r.recipient === reader, unread: r.recipient === reader && r.seq > cursor,
    };
  }).filter((n) => !filter.open || n.resolution === 'open').slice(0, limit);
}

function noteView(db: DB, workflowId: string, id: string, reader: string): NoteView {
  const n = listNoteViews(db, workflowId, reader, { limit: 1000 }).find((x) => x.id === id);
  if (!n) throw new HttpError(404, 'Note not found.');
  return n;
}

interface NoteDraft { author: string; stage: string; kind: string; to: string; task?: string; evidence?: string; ref?: string; message: string; idempotencyKey?: string }

// Appends one entry. The author is whoever the server says is calling: an agent's credential, or the Director.
function appendNote(db: DB, workflowId: string, d: NoteDraft, idempotency: string | null): string {
  const w = getWorkflow(db, workflowId);
  const owners = w.owners.map((o) => o.key);
  if (d.to !== 'ALL' && d.to !== 'DIRECTOR' && !owners.includes(d.to)) throw new HttpError(400, `There is no owner ${d.to} to address.`);
  if (d.task && !w.stages.some((s) => s.tasks.some((t) => t.key === d.task))) throw new HttpError(400, `${d.task} is not a task of this workflow.`);
  if (d.kind === 'correction' && !d.ref) throw new HttpError(400, 'A correction names the entry it corrects (ref).');
  if (d.ref) {
    const ref = db.prepare('SELECT author FROM workflow_notes WHERE workflow_id = ? AND id = ?').get(workflowId, d.ref) as Row | undefined;
    if (!ref) throw new HttpError(400, 'The entry referred to is not in this workflow\'s log.');
    if (d.kind === 'correction' && d.author !== 'DIRECTOR' && ref.author !== d.author) throw new HttpError(403, 'An agent corrects only its own entries. Post a reply instead.');
  }
  const id = randomUUID();
  const seq = (((db.prepare('SELECT MAX(seq) AS s FROM workflow_notes WHERE workflow_id = ?').get(workflowId) as Row).s ?? 0) as number) + 1;
  db.prepare(`INSERT INTO workflow_notes (workflow_id, id, seq, at, author, author_verified, stage_key, kind, recipient, task_key, evidence, ref_id, body, source, idempotency_key)
              VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, 'api', ?)`)
    .run(workflowId, id, seq, now(), d.author, d.stage, d.kind, d.to, d.task ?? '', d.evidence ?? '', d.ref ?? null, d.message.trim(), idempotency);
  db.prepare('UPDATE workflows SET updated_at = ? WHERE id = ?').run(now(), workflowId);
  return id;
}

export function directorNote(db: DB, workflowId: string, input: z.infer<typeof DirectorNoteInput>): NoteView {
  return db.transaction(() => {
    const id = appendNote(db, workflowId, { ...input, author: 'DIRECTOR', stage: 'PROJECT' }, null);
    return noteView(db, workflowId, id, 'DIRECTOR');
  })();
}

export function agentNote(db: DB, caller: Caller, input: z.infer<typeof AgentNoteInput>) {
  const { idempotencyKey, ...request } = input;
  return once(db, caller, idempotencyKey, { route: 'note', ...request }, () => {
    const stage = db.prepare('SELECT owner_key FROM workflow_stages WHERE workflow_id = ? AND key = ?').get(caller.workflowId, input.stage) as Row | undefined;
    if (!stage) throw new HttpError(400, `${input.stage} is not a stage of this workflow.`);
    if (stage.owner_key !== caller.ownerKey) throw new HttpError(403, `${input.stage} belongs to ${stage.owner_key}. Post under one of your own stages.`);
    const id = appendNote(db, caller.workflowId, { ...request, author: caller.ownerKey }, `${caller.credentialId}:${idempotencyKey}`);
    agentAudit(db, caller, `posted a ${input.kind} note`, id);
    return { note: noteView(db, caller.workflowId, id, caller.ownerKey) };
  });
}

// A blocker, question, dependency or proposal is resolved (or reopened) by the Director, its author or the owner it was addressed to.
export function resolveNote(db: DB, workflowId: string, noteId: string, who: string, input: z.infer<typeof ResolveInput>): NoteView {
  return db.transaction(() => {
    const n = noteView(db, workflowId, noteId, who);
    if (n.resolution === null) throw new HttpError(400, `A ${n.kind} entry is not something to resolve.`);
    // Director decision 2026-12-11: an entry addressed to ALL is resolved by the Director only, until the Director has
    // confirmed that resolution by its author works. An entry addressed to one owner: the Director, its author or that owner.
    if (who !== 'DIRECTOR' && n.recipient === 'ALL') throw new HttpError(403, 'An entry addressed to ALL is resolved by the Director.');
    if (who !== 'DIRECTOR' && who !== n.author && who !== n.recipient) throw new HttpError(403, 'Only the Director, the entry\'s author or the owner it was addressed to can resolve it.');
    if (n.resolution === input.state) throw new HttpError(409, `It is already ${input.state}.`);
    db.prepare('INSERT INTO note_resolutions (workflow_id, note_id, at, actor, state, reason) VALUES (?, ?, ?, ?, ?, ?)').run(workflowId, noteId, now(), who === 'DIRECTOR' ? 'director' : `agent:${who}`, input.state, input.reason);
    return noteView(db, workflowId, noteId, who);
  })();
}

export function agentResolve(db: DB, caller: Caller, noteId: string, input: z.infer<typeof ResolveInput>) {
  const apply = () => { const note = resolveNote(db, caller.workflowId, noteId, caller.ownerKey, input); agentAudit(db, caller, `marked a note ${input.state}`, noteId); return { note }; };
  return input.idempotencyKey ? once(db, caller, input.idempotencyKey, { route: 'resolve', noteId, state: input.state, reason: input.reason }, apply) : { ...apply(), duplicate: false };
}

// Moves the reader's place forward; it never moves back.
export function markRead(db: DB, workflowId: string, reader: string, upTo: number) {
  getWorkflow(db, workflowId);
  const max = ((db.prepare('SELECT MAX(seq) AS s FROM workflow_notes WHERE workflow_id = ?').get(workflowId) as Row).s ?? 0) as number;
  const to = Math.min(upTo, max);
  db.prepare(`INSERT INTO note_cursors (workflow_id, reader, last_seq, updated_at) VALUES (?, ?, ?, ?)
              ON CONFLICT (workflow_id, reader) DO UPDATE SET last_seq = MAX(last_seq, excluded.last_seq), updated_at = excluded.updated_at`).run(workflowId, readerOf(reader), to, now());
  const row = db.prepare('SELECT last_seq FROM note_cursors WHERE workflow_id = ? AND reader = ?').get(workflowId, readerOf(reader)) as Row;
  return { reader, lastRead: row.last_seq as number, unread: listNoteViews(db, workflowId, reader, { unread: true, limit: 1000 }).length };
}

// ---------- An agent's own tasks and stage report ----------
const WORKING = ['ready', 'running', 'blocked', 'partial'];

function ownTask(db: DB, caller: Caller, key: string): Row {
  const t = db.prepare(`SELECT t.*, s.owner_key, s.status AS stage_status, s.key AS stage_key FROM workflow_tasks t JOIN workflow_stages s ON s.id = t.stage_id WHERE t.workflow_id = ? AND t.key = ?`).get(caller.workflowId, key) as Row | undefined;
  if (!t) throw new HttpError(404, `${key} is not a task of this workflow.`);
  const doer = t.assignee_key ?? t.owner_key;
  if (doer !== caller.ownerKey) throw new HttpError(403, `${key} is ${doer}'s task. An agent changes only its own tasks.`);
  return t;
}

export function agentTaskStatus(db: DB, caller: Caller, key: string, input: z.infer<typeof AgentTaskInput>) {
  const { idempotencyKey, ...request } = input;
  return once(db, caller, idempotencyKey, { route: 'task', key, ...request }, () => {
    const t = ownTask(db, caller, key);
    if (input.status === 'verified' || input.status === 'deferred') throw new HttpError(403, `Only the Director ${input.status === 'verified' ? 'verifies' : 'defers'} a task. Mark it ready for verification with your evidence; no automatic verification rule is configured.`);
    if (!WORKING.includes(t.stage_status)) throw new HttpError(409, `Stage ${t.stage_key} is ${t.stage_status.replace('_', ' ')}. Tasks are updated only while their stage is approved to start or under way.`);
    if (input.status === 'ready_for_verification' && !input.evidence && !t.evidence) throw new HttpError(400, 'Give the evidence for your claim: a file, a commit, a test result.');
    // A claim already made can have its evidence updated, until the Director has decided on it.
    if (t.status === input.status && input.status === 'ready_for_verification' && input.evidence && input.evidence !== t.evidence) {
      db.prepare('UPDATE workflow_tasks SET evidence = ?, updated_at = ? WHERE id = ?').run(input.evidence, now(), t.id);
      db.prepare('INSERT INTO task_events (task_id, at, actor, from_status, to_status, evidence, reason) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(t.id, now(), `agent:${caller.ownerKey}`, t.status, t.status, input.evidence, input.reason ?? 'Evidence updated by the owner.');
    } else {
      setTaskStatus(db, t.id, { status: input.status as TaskStatus, evidence: input.evidence, reason: input.reason }, `agent:${caller.ownerKey}`);
    }
    agentAudit(db, caller, `set ${key} to ${TASK_STATUS_LABELS[input.status as TaskStatus]}`, t.id);
    return { task: agentTasks(db, caller).find((x) => x.key === key)! };
  });
}

// The owner's stage report: where the report is, whether its work is preserved, and the stage's state.
// "complete" asks for the Director's completion gate; it is refused while the stage cannot meet it.
export function agentReport(db: DB, caller: Caller, stageKey: string, input: z.infer<typeof AgentReportInput>) {
  const { idempotencyKey, ...request } = input;
  return once(db, caller, idempotencyKey, { route: 'report', stageKey, ...request }, () => {
    const s = db.prepare('SELECT * FROM workflow_stages WHERE workflow_id = ? AND key = ?').get(caller.workflowId, stageKey) as Row | undefined;
    if (!s) throw new HttpError(404, `${stageKey} is not a stage of this workflow.`);
    if (s.owner_key !== caller.ownerKey) throw new HttpError(403, `${stageKey} belongs to ${s.owner_key}. An agent reports only on its own stages.`);
    if (!['running', 'blocked', 'partial'].includes(s.status)) throw new HttpError(409, `Stage ${stageKey} is ${s.status.replace('_', ' ')}; a report is made while it is under way.`);
    if (input.status !== 'complete' && !input.reason) throw new HttpError(400, `Say why the stage is ${input.status}.`);
    const field = (JSON.parse(s.record) as { section: string; key: string }[]).find((f) => /report/i.test(f.key));
    if (field) patchStageRecord(db, s.id, { fields: [{ section: field.section, key: field.key, value: input.reportPath }] }, `agent:${caller.ownerKey}`);
    const target = input.status === 'complete' ? 'awaiting_approval' : input.status;
    if (input.status === 'complete') {
      const problems = completionProblems(db, { ...db.prepare('SELECT * FROM workflow_stages WHERE id = ?').get(s.id) as Row, reset_safe: input.resetSafe ? 1 : 0 });
      if (!field && JSON.parse(s.required_reports).length) problems.push('The stage record has no report field to record the report in; the Director must record it.');
      if (problems.length) throw new HttpError(409, `Not ready for the Director's completion approval: ${problems.join(' ')}`);
    }
    setStageStatus(db, s.id, { resetSafe: input.resetSafe, ...(s.status === target ? {} : { status: target as 'awaiting_approval' | 'partial' | 'blocked' }), reason: input.reason }, `agent:${caller.ownerKey}`);
    const noteId = appendNote(db, caller.workflowId, {
      author: caller.ownerKey, stage: stageKey, kind: 'completion', to: 'DIRECTOR', evidence: input.reportPath,
      message: `${stageKey} ${input.status.toUpperCase()}. Report: ${input.reportPath}. Reset safe: ${input.resetSafe ? 'yes' : 'no'}.${input.reason ? ` ${input.reason}` : ''}\n${input.summary}`,
    }, `${caller.credentialId}:${idempotencyKey}`);
    agentAudit(db, caller, `reported ${stageKey} ${input.status}`, s.id);
    return { stage: whoami(db, caller).stages.find((x) => x.key === stageKey)!, note: noteView(db, caller.workflowId, noteId, caller.ownerKey) };
  });
}

// ---------- The Director's reassignment ----------
// Only the Director reassigns, with a reason. The final integrator's tasks stay with F, and F takes no other owner's task.
export function assignTask(db: DB, taskId: string, input: z.infer<typeof AssignInput>) {
  return db.transaction(() => {
    const t = db.prepare(`SELECT t.*, s.owner_key FROM workflow_tasks t JOIN workflow_stages s ON s.id = t.stage_id WHERE t.id = ?`).get(taskId) as Row | undefined;
    if (!t) throw new HttpError(404, 'Task not found.');
    if (!db.prepare('SELECT 1 FROM workflow_owners WHERE workflow_id = ? AND key = ?').get(t.workflow_id, input.owner)) throw new HttpError(400, `This workflow has no owner ${input.owner}.`);
    if ((t.owner_key === 'F') !== (input.owner === 'F')) throw new HttpError(409, 'Final integration tasks stay with F, and F takes no other owner\'s task.');
    const from = t.assignee_key ?? t.owner_key;
    if (from === input.owner) throw new HttpError(409, `${t.key} is already ${input.owner}'s.`);
    db.prepare('UPDATE workflow_tasks SET assignee_key = ?, updated_at = ? WHERE id = ?').run(input.owner === t.owner_key ? null : input.owner, now(), taskId);
    db.prepare('INSERT INTO task_events (task_id, at, actor, from_status, to_status, evidence, reason) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(taskId, now(), 'director', t.status, t.status, '', `Reassigned from ${from} to ${input.owner}: ${input.reason}`);
    return getWorkflow(db, t.workflow_id).stages.flatMap((s) => s.tasks).find((x) => x.id === taskId)!;
  })();
}

export const hasWorkflow = (db: DB, projectId: string) => !!db.prepare('SELECT 1 FROM workflows WHERE project_id = ?').get(projectId);
