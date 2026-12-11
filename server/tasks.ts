// Task manager records (M1): workflows made from a template, their stages and tasks, dependencies,
// the Director's gates, an append-only history of every status change, the shared log's entries,
// and the import of the interim Markdown checklists and log.
//
// Everything here is fixed rules. No model call is made. Markdown read from a checklist is data:
// it is parsed by pattern, stored as text and never executed. A checked box in a source file is the
// owner's claim, so it becomes "ready for verification", never "verified". Only the Director verifies,
// defers, approves a gate or confirms an import, and every one of those is a recorded event.
import { createHash, randomUUID } from 'node:crypto';
import type { z } from 'zod';
import {
  NOTE_KINDS, NOTE_KIND_LABELS, STAGE_STATUS_LABELS, TASK_STATUS_LABELS,
  type Actor, type GateInput, type ImportChange, type ImportConfirm, type ImportInput, type ImportIssue, type ImportPreview, type ImportRecord,
  type NoteKind, type RecordField, type StageCounts, type StageEvent, type StageGate, type StageRecordPatch, type StageStatus, type StageStatusInput,
  type TaskEvent, type TaskStatus, type TaskStatusInput, type ManagedWorkflow, type SharedNote, type ManagedStage, type ManagedWorkflowSummary, type ManagedTask,
} from '../shared/schemas.ts';
import type { DB } from './db.ts';
import { HttpError } from './http.ts';
import * as store from './store.ts';

type Row = Record<string, any>;
const now = () => new Date().toISOString();
const sha256 = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');

// ---------- The United template ----------
// Taken from the United checklists and their README (rules 6 and 7, "Director-only gates"). The counts
// are the original 111 tasks; a file with a task more or less is refused, because tasks are never added
// or removed without the Director.
const STAGE_ONE = ['A1', 'B1', 'N1', 'C1', 'D1'];
export const UNITED = {
  key: 'united',
  revision: 1,
  title: 'United',
  index: 'README.md',
  log: 'SHARED-AGENT-LOG.md',
  owners: [
    { key: 'A', file: 'AGENT-A-DESIGN.md', editor: 'Agent A', stages: ['A1', 'A2'] },
    { key: 'B', file: 'AGENT-B-INFRASTRUCTURE.md', editor: 'Agent B', stages: ['B1', 'N1', 'B2'] },
    { key: 'C', file: 'AGENT-C-FRONTEND.md', editor: 'Agent C', stages: ['C1', 'C2'] },
    { key: 'D', file: 'AGENT-D-QA.md', editor: 'Agent D', stages: ['D1', 'D2'] },
    { key: 'F', file: 'FINAL-INTEGRATION.md', editor: 'Final integration session', stages: ['F1', 'F2', 'F3'] },
  ],
  counts: { A1: 8, A2: 10, B1: 15, N1: 8, B2: 10, C1: 8, C2: 10, D1: 7, D2: 8, F1: 8, F2: 11, F3: 8 } as Record<string, number>,
  // Stage 2 starts after the Stage 1 reports (Checkpoint 1); integration after every implementation (Checkpoint 2).
  stageDeps: {
    A2: STAGE_ONE, B2: STAGE_ONE, C2: STAGE_ONE, D2: STAGE_ONE,
    F1: ['A2', 'B2', 'C2', 'D2'], F2: ['F1'], F3: ['F2'],
  } as Record<string, string[]>,
  // A, C and D confirm the source snapshot that B records (README rule 6).
  taskDeps: { 'A1.01': ['B1.02'], 'C1.01': ['B1.02'], 'D1.01': ['B1.02'] } as Record<string, string[]>,
  // Who may write which stage in the interim log, as its writer enforced.
  logIdentities: { A: ['A1', 'A2'], B: ['B1', 'N1', 'B2'], C: ['C1', 'C2'], D: ['D1', 'D2'], F: ['F1', 'F2', 'F3'], DIRECTOR: ['PROJECT'] } as Record<string, string[]>,
};
const TEMPLATES = { united: UNITED };
const TASK_KEY = /^(?:A[12]|B[12]|C[12]|D[12]|N1|F[123])\.\d{2}$/;
const RESET_KEY = 'Work preserved / reset safe';

// ---------- Parsing a checklist ----------
interface ParsedTask { key: string; stageKey: string; line: number; checked: boolean; text: string; status: TaskStatus; evidence: string; reason: string }
interface ParsedRecord { stageKey: string; section: string; key: string; value: string; line: number }
interface ParsedChecklist {
  title: string; editor: string; model: string; branch: string;
  stages: { key: string; title: string; line: number }[]; tasks: ParsedTask[]; records: ParsedRecord[]; problems: { line: number; message: string }[];
}

const SUFFIX = /\s+—\s+(?=Evidence:|In progress|Blocked|Ready for verification|Deferred by the Director:)/;
const LABELLED: Record<string, TaskStatus> = { 'In progress': 'in_progress', Blocked: 'blocked', 'Ready for verification': 'ready_for_verification' };

// A task line's text, and what its owner appended: evidence, or a status this manager wrote into an export.
function splitTask(rest: string): { text: string; label: TaskStatus | null; evidence: string; reason: string } {
  let text = rest;
  let tail = '';
  const i = rest.search(SUFFIX);
  if (i >= 0) { text = rest.slice(0, i); tail = rest.slice(i).replace(/^\s+—\s+/, ''); }
  else {
    const j = rest.search(/\s+Evidence:/i);
    if (j >= 0) { text = rest.slice(0, j); tail = rest.slice(j).trim(); }
  }
  const deferred = tail.match(/^Deferred by the Director:\s*(.*)$/);
  if (deferred) return { text, label: 'deferred', evidence: '', reason: deferred[1] };
  const labelled = tail.match(/^(In progress|Blocked|Ready for verification)(?:\.\s*Evidence:\s*(.*))?$/);
  if (labelled) return { text, label: LABELLED[labelled[1]], evidence: labelled[2] ?? '', reason: '' };
  const evidence = tail.match(/^Evidence:\s*(.*)$/i);
  return { text, label: null, evidence: evidence ? evidence[1] : tail, reason: '' };
}

export function parseChecklist(content: string): ParsedChecklist {
  const out: ParsedChecklist = { title: '', editor: '', model: '', branch: '', stages: [], tasks: [], records: [], problems: [] };
  let stage: string | null = null;
  let section: string | null = null;
  content.split('\n').forEach((line, index) => {
    const n = index + 1;
    if (!out.title && line.startsWith('# ')) { out.title = line.slice(2).trim(); return; }
    if (line.startsWith('**Exclusive editor:**')) {
      out.editor = line.match(/\*\*Exclusive editor:\*\*\s*([^|]+)/)?.[1].trim() ?? '';
      out.model = line.match(/\*\*Model:\*\*\s*([^|]+)/)?.[1].trim() ?? '';
      out.branch = line.match(/\*\*Branch:\*\*\s*`([^`]+)`/)?.[1] ?? '';
      return;
    }
    const h2 = line.match(/^## (\S+) — (.+)$/);
    if (line.startsWith('## ')) {
      section = null;
      stage = h2 && /^[A-Z]\d$/.test(h2[1]) ? h2[1] : null;
      if (stage) out.stages.push({ key: stage, title: h2![2].trim(), line: n });
      return;
    }
    if (line.startsWith('### ')) {
      section = line.slice(4).trim();
      const named = section.match(/^([A-Z]\d) stage record$/);
      if (named && named[1] !== stage) out.problems.push({ line: n, message: `The record for ${named[1]} is under the ${stage ?? 'no'} stage heading.` });
      return;
    }
    if (line.startsWith('- [')) {
      const m = line.match(/^- \[( |x|X)\] (\S+) (.*)$/);
      if (!m) return out.problems.push({ line: n, message: 'A task line that cannot be read.' });
      const [, box, key, rest] = m;
      if (!TASK_KEY.test(key)) return out.problems.push({ line: n, message: `"${key.slice(0, 20)}" is not a task ID.` });
      if (!stage) return out.problems.push({ line: n, message: `${key} is outside any stage.` });
      if (key.split('.')[0] !== stage) return out.problems.push({ line: n, message: `${key} is under the ${stage} heading.` });
      const parts = splitTask(rest);
      const checked = box !== ' ';
      out.tasks.push({ key, stageKey: stage, line: n, checked, text: parts.text, evidence: parts.evidence, reason: parts.reason, status: checked ? 'ready_for_verification' : parts.label ?? 'not_started' });
      return;
    }
    const kv = line.match(/^- ([^:[][^:]*):(?: (.*))?$/);
    if (kv && stage && section) out.records.push({ stageKey: stage, section, key: kv[1].trim(), value: (kv[2] ?? '').trim(), line: n });
  });
  return out;
}

// ---------- Parsing the interim shared log ----------
interface ParsedNote { id: string; at: string; author: string; stageKey: string; rawKind: string; kind: NoteKind | null; recipient: string; taskKey: string; evidence: string; refId: string | null; body: string; line: number; exact: boolean }
const ENTRY_HEAD = /^### (\S+) \| (\S+) \/ (\S+) \| (\S+) \| ([0-9a-f-]{36})$/i;

export function parseLog(content: string): { preamble: string; notes: ParsedNote[]; problems: { line: number; message: string }[] } {
  const problems: { line: number; message: string }[] = [];
  const at = content.indexOf('\n### ');
  const preamble = at < 0 ? content : content.slice(0, at);
  const notes: ParsedNote[] = [];
  if (at < 0) return { preamble, notes, problems };
  const chunks = content.slice(at).split(/(?=\n### )/);
  let line = content.slice(0, at).split('\n').length + 1;
  for (const chunk of chunks) {
    const lines = chunk.split('\n').slice(1);
    const head = lines[0]?.match(ENTRY_HEAD);
    if (!head) problems.push({ line, message: 'An entry heading that cannot be read.' });
    else {
      const meta: Record<string, string> = {};
      const body: string[] = [];
      for (const l of lines.slice(1)) {
        const m = l.match(/^- (To|Task|Evidence|References): (.*)$/);
        if (m) meta[m[1]] = m[2];
        else if (l.startsWith('> ')) body.push(l.slice(2));
        else if (l === '>') body.push('');
      }
      const raw = head[4];
      const kind = raw === 'decision-record' ? 'decision' : (NOTE_KINDS as readonly string[]).includes(raw) ? (raw as NoteKind) : null;
      const note: ParsedNote = {
        id: head[5].toLowerCase(), at: head[1], author: head[2], stageKey: head[3], rawKind: raw, kind, recipient: meta.To ?? 'ALL', taskKey: meta.Task ?? '',
        evidence: meta.Evidence ?? '', refId: meta.References?.toLowerCase() ?? null, body: body.join('\n'), line, exact: false,
      };
      note.exact = kind !== null && renderNote({ ...note, kind: raw as NoteKind }) === chunk;
      notes.push(note);
    }
    line += chunk.split('\n').length - 1;
  }
  return { preamble, notes, problems };
}

// The interim writer's exact format, so an export of an imported log is the log itself.
function renderNote(n: { at: string; author: string; stageKey: string; kind: string; id: string; recipient: string; taskKey: string; evidence: string; refId: string | null; body: string }): string {
  const meta = [['To', n.recipient || 'ALL'], ['Task', n.taskKey], ['Evidence', n.evidence], ['References', n.refId ?? '']]
    .filter(([, v]) => v).map(([k, v]) => `- ${k}: ${v}`).join('\n');
  return `\n### ${n.at} | ${n.author} / ${n.stageKey} | ${n.kind} | ${n.id}\n\n${meta}\n\n${n.body.split('\n').map((l) => `> ${l}`).join('\n')}\n`;
}

// ---------- Reading records ----------
const toGate = (r: Row): StageGate => ({
  id: r.id, stageId: r.stage_id, kind: r.kind, stageRevision: r.stage_revision, candidate: r.candidate, reason: r.reason,
  approvedBy: r.approved_by, approvedAt: r.approved_at, revokedAt: r.revoked_at, revokedReason: r.revoked_reason,
});
function countOf(tasks: { status: TaskStatus }[]): StageCounts {
  const n = (s: TaskStatus) => tasks.filter((t) => t.status === s).length;
  return { total: tasks.length, verified: n('verified'), claimed: n('ready_for_verification'), deferred: n('deferred'), blocked: n('blocked'), inProgress: n('in_progress'), notStarted: n('not_started') };
}
const reportOf = (record: RecordField[]) => record.find((f) => /report/i.test(f.key) && f.value)?.value ?? '';

function workflowRow(db: DB, id: string): Row {
  const row = db.prepare('SELECT * FROM workflows WHERE id = ?').get(id) as Row | undefined;
  if (!row) throw new HttpError(404, 'ManagedWorkflow not found.');
  return row;
}
function stageRow(db: DB, id: string): Row {
  const row = db.prepare('SELECT * FROM workflow_stages WHERE id = ?').get(id) as Row | undefined;
  if (!row) throw new HttpError(404, 'Stage not found.');
  return row;
}
function taskRow(db: DB, id: string): Row {
  const row = db.prepare('SELECT * FROM workflow_tasks WHERE id = ?').get(id) as Row | undefined;
  if (!row) throw new HttpError(404, 'Task not found.');
  return row;
}

function tasksOf(db: DB, workflowId: string): ManagedTask[] {
  const deps = new Map<string, string[]>();
  for (const d of db.prepare(`SELECT d.task_id, t.key FROM task_dependencies d JOIN workflow_tasks t ON t.id = d.depends_on WHERE t.workflow_id = ? ORDER BY t.key`).all(workflowId) as Row[]) {
    deps.set(d.task_id, [...(deps.get(d.task_id) ?? []), d.key]);
  }
  return (db.prepare(`SELECT t.*, s.key AS stage_key FROM workflow_tasks t JOIN workflow_stages s ON s.id = t.stage_id WHERE t.workflow_id = ? ORDER BY s.position, t.position`).all(workflowId) as Row[]).map((r) => ({
    id: r.id, workflowId: r.workflow_id, stageId: r.stage_id, stageKey: r.stage_key, key: r.key, position: r.position, text: r.text, required: !!r.required,
    status: r.status, evidence: r.evidence, statusReason: r.status_reason, dependsOn: deps.get(r.id) ?? [], assigneeKey: r.assignee_key ?? null,
    runId: r.run_id, unitId: r.unit_id, sessionId: r.session_id, updatedAt: r.updated_at,
  }));
}

export function getWorkflow(db: DB, id: string): ManagedWorkflow {
  const w = workflowRow(db, id);
  const tasks = tasksOf(db, id);
  const stageDeps = new Map<string, string[]>();
  for (const d of db.prepare(`SELECT d.stage_id, s.key FROM stage_dependencies d JOIN workflow_stages s ON s.id = d.depends_on WHERE s.workflow_id = ? ORDER BY s.position`).all(id) as Row[]) {
    stageDeps.set(d.stage_id, [...(stageDeps.get(d.stage_id) ?? []), d.key]);
  }
  const gates = (db.prepare(`SELECT g.* FROM stage_gates g JOIN workflow_stages s ON s.id = g.stage_id WHERE s.workflow_id = ? ORDER BY g.approved_at, g.rowid`).all(id) as Row[]).map(toGate);
  const stages: ManagedStage[] = (db.prepare('SELECT * FROM workflow_stages WHERE workflow_id = ? ORDER BY position').all(id) as Row[]).map((s) => {
    const own = tasks.filter((t) => t.stageId === s.id);
    const record: RecordField[] = JSON.parse(s.record);
    return {
      id: s.id, workflowId: id, key: s.key, ownerKey: s.owner_key, title: s.title, position: s.position, status: s.status, revision: s.revision, resetSafe: !!s.reset_safe,
      requiredReports: JSON.parse(s.required_reports), reportPath: reportOf(record), record, dependsOn: stageDeps.get(s.id) ?? [],
      assignmentId: s.assignment_id, runId: s.run_id, gates: gates.filter((g) => g.stageId === s.id), counts: countOf(own), tasks: own, updatedAt: s.updated_at,
    };
  });
  const owners = (db.prepare('SELECT * FROM workflow_owners WHERE workflow_id = ? ORDER BY position').all(id) as Row[]).map((o) => ({
    key: o.key, title: o.title, editor: o.editor, preferredModel: o.preferred_model, branch: o.branch, sourceFile: o.source_file, agentId: o.agent_id, position: o.position,
  }));
  const count = (sql: string) => (db.prepare(sql).get(id) as Row).n as number;
  return {
    id, projectId: w.project_id, assignmentId: w.assignment_id, template: w.template, templateRevision: w.template_revision, title: w.title,
    owners, stages, counts: countOf(tasks), notes: count('SELECT COUNT(*) AS n FROM workflow_notes WHERE workflow_id = ?'),
    imports: count('SELECT COUNT(*) AS n FROM workflow_imports WHERE workflow_id = ?'), createdAt: w.created_at, updatedAt: w.updated_at,
  };
}

export function listWorkflows(db: DB, projectId: string): ManagedWorkflowSummary[] {
  store.getProject(db, projectId);
  return (db.prepare('SELECT * FROM workflows WHERE project_id = ? ORDER BY created_at').all(projectId) as Row[]).map((w) => ({
    id: w.id, projectId: w.project_id, template: w.template, templateRevision: w.template_revision, title: w.title,
    counts: countOf(db.prepare('SELECT status FROM workflow_tasks WHERE workflow_id = ?').all(w.id) as { status: TaskStatus }[]), createdAt: w.created_at, updatedAt: w.updated_at,
  }));
}

export const taskHistory = (db: DB, taskId: string): TaskEvent[] => {
  taskRow(db, taskId);
  return (db.prepare('SELECT * FROM task_events WHERE task_id = ? ORDER BY id').all(taskId) as Row[]).map((r) => ({
    id: r.id, taskId: r.task_id, at: r.at, actor: r.actor, fromStatus: r.from_status, toStatus: r.to_status, evidence: r.evidence, reason: r.reason, importId: r.import_id,
  }));
};
export const stageHistory = (db: DB, stageId: string): StageEvent[] => {
  stageRow(db, stageId);
  return (db.prepare('SELECT * FROM stage_events WHERE stage_id = ? ORDER BY id').all(stageId) as Row[]).map((r) => ({
    id: r.id, stageId: r.stage_id, at: r.at, actor: r.actor, fromStatus: r.from_status, toStatus: r.to_status, revision: r.revision, reason: r.reason,
  }));
};

const toNote = (r: Row): SharedNote => ({
  id: r.id, workflowId: r.workflow_id, at: r.at, author: r.author, authorVerified: !!r.author_verified, stageKey: r.stage_key, kind: r.kind, recipient: r.recipient,
  taskKey: r.task_key, evidence: r.evidence, refId: r.ref_id, body: r.body, source: r.source, importId: r.import_id,
});
export function listNotes(db: DB, workflowId: string, filter: { stage?: string; author?: string; kind?: string; limit?: number } = {}): SharedNote[] {
  workflowRow(db, workflowId);
  const where = ['workflow_id = ?'];
  const args: unknown[] = [workflowId];
  if (filter.stage) { where.push('stage_key = ?'); args.push(filter.stage); }
  if (filter.author) { where.push('author = ?'); args.push(filter.author); }
  if (filter.kind) { where.push('kind = ?'); args.push(filter.kind); }
  const limit = Math.min(Math.max(Math.trunc(filter.limit ?? 200), 1), 1000);
  return (db.prepare(`SELECT * FROM workflow_notes WHERE ${where.join(' AND ')} ORDER BY seq DESC LIMIT ?`).all(...args, limit) as Row[]).map(toNote);
}

export function listImports(db: DB, workflowId: string): ImportRecord[] {
  workflowRow(db, workflowId);
  return (db.prepare('SELECT * FROM workflow_imports WHERE workflow_id = ? ORDER BY at, rowid').all(workflowId) as Row[]).map((r) => {
    const summary = JSON.parse(r.summary);
    return {
      id: r.id, workflowId: r.workflow_id, at: r.at, sourceHash: r.source_hash,
      files: (JSON.parse(r.files) as { name: string; sha256: string; content: string }[]).map((f) => ({ name: f.name, sha256: f.sha256, bytes: Buffer.byteLength(f.content) })),
      changes: summary.changes, conflicts: summary.conflicts, warnings: summary.warnings,
    };
  });
}

// ---------- Writing history ----------
function taskEvent(db: DB, taskId: string, actor: Actor, from: TaskStatus | null, to: TaskStatus, evidence: string, reason: string, importId: string | null = null) {
  db.prepare('INSERT INTO task_events (task_id, at, actor, from_status, to_status, evidence, reason, import_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(taskId, now(), actor, from, to, evidence, reason, importId);
}
function stageEvent(db: DB, stageId: string, actor: Actor, from: StageStatus | null, to: StageStatus, revision: number, reason: string) {
  db.prepare('INSERT INTO stage_events (stage_id, at, actor, from_status, to_status, revision, reason) VALUES (?, ?, ?, ?, ?, ?, ?)').run(stageId, now(), actor, from, to, revision, reason);
}
function setStage(db: DB, s: Row, to: StageStatus, actor: Actor, reason: string, revision = s.revision as number) {
  db.prepare('UPDATE workflow_stages SET status = ?, revision = ?, updated_at = ? WHERE id = ?').run(to, revision, now(), s.id);
  stageEvent(db, s.id, actor, s.status, to, revision, reason);
}
const touch = (db: DB, workflowId: string) => db.prepare('UPDATE workflows SET updated_at = ? WHERE id = ?').run(now(), workflowId);

// ---------- Import: preview, then the Director's confirmation ----------
interface Plan { preview: ImportPreview; apply: (db: DB) => { workflowId: string; importId: string } }

function issue(file: string, line: number | null, ref: string, message: string): ImportIssue { return { file, line, ref, message }; }

// Every rule the import applies to interpret the files, shown in the preview for the Director to confirm.
const MAPPINGS = [
  'Each checklist file is mapped to its owner by name: AGENT-A-DESIGN.md → A, AGENT-B-INFRASTRUCTURE.md → B (stages B1, N1, B2), AGENT-C-FRONTEND.md → C, AGENT-D-QA.md → D, FINAL-INTEGRATION.md → F. The README is kept as the index and not imported as tasks.',
  'A checked box is the owner\'s claim: the task becomes "Ready for verification", never "Verified". Only the Director verifies.',
  'Text after "— Evidence:" (or "Evidence:") on a task line is its evidence pointer.',
  'Stage record "Status": NOT STARTED → Pending, IN PROGRESS → Running, PARTIAL → Partial, BLOCKED → Blocked, COMPLETE → Awaiting approval (the Director\'s completion gate makes it Complete).',
  '"Work preserved / reset safe" beginning with "Yes" marks the stage reset-safe.',
  'The final checklist\'s one closing record ("Final stage record") belongs to F3; the release approval fields belong to F2.',
  'Stage dependencies (README rules 6, 7): A2, B2, C2, D2 wait for A1, B1, N1, C1, D1; F1 waits for A2, B2, C2, D2; F2 for F1; F3 for F2. Task dependencies: A1.01, C1.01 and D1.01 wait for B1.02.',
  'A stage\'s required reports are the Markdown files its "Save …" tasks name.',
  'Shared log entries keep their IDs and authors. Authors are self-declared, so every imported entry is marked unverified. The kind "decision-record" is stored as "decision" (shown as "Decision Record").',
];

const STATUS_FROM_RECORD: Record<string, StageStatus> = { 'NOT STARTED': 'pending', 'IN PROGRESS': 'running', PARTIAL: 'partial', BLOCKED: 'blocked', COMPLETE: 'awaiting_approval' };
// How a stage status is written back into a checklist. Statuses the checklists have no word for are spelled out.
const STATUS_TO_RECORD: Record<StageStatus, string> = {
  pending: 'NOT STARTED', ready: 'NOT STARTED (approved to start)', running: 'IN PROGRESS', blocked: 'BLOCKED', partial: 'PARTIAL',
  awaiting_approval: 'COMPLETE (awaiting Director approval)', complete: 'COMPLETE',
};
const statusFromRecord = (v: string): StageStatus | undefined =>
  STATUS_FROM_RECORD[v.trim().toUpperCase()] ?? (Object.entries(STATUS_TO_RECORD).find(([, w]) => w === v.trim())?.[0] as StageStatus | undefined);

const requiredReports = (tasks: ParsedTask[]) => [...new Set(tasks.filter((t) => /^Save\b/.test(t.text)).flatMap((t) => [...t.text.matchAll(/`([^`]+\.md)`/g)].map((m) => m[1])))];

function findCycle(edges: Map<string, string[]>): string[] | null {
  const state = new Map<string, 1 | 2>();
  const path: string[] = [];
  const visit = (n: string): string[] | null => {
    if (state.get(n) === 2) return null;
    if (state.get(n) === 1) return [...path.slice(path.indexOf(n)), n];
    state.set(n, 1); path.push(n);
    for (const m of edges.get(n) ?? []) { const c = visit(m); if (c) return c; }
    path.pop(); state.set(n, 2);
    return null;
  };
  for (const n of [...edges.keys()].sort()) { const c = visit(n); if (c) return c; }
  return null;
}

// What an import would do, compared with what is stored. Nothing is written here.
function plan(db: DB, projectId: string, input: z.infer<typeof ImportInput>): Plan {
  store.getProject(db, projectId);
  const t = TEMPLATES[input.template];
  const errors: ImportIssue[] = [];
  const warnings: ImportIssue[] = [];
  const conflicts: ImportIssue[] = [];
  const changes: ImportChange[] = [];
  let unchanged = 0;

  const names = input.files.map((f) => f.name);
  for (const dup of names.filter((n, i) => names.indexOf(n) !== i)) errors.push(issue(dup, null, dup, 'This file was given twice.'));
  const files = [...input.files].sort((a, b) => a.name.localeCompare(b.name)).map((f) => {
    const owner = t.owners.find((o) => o.file === f.name) ?? null;
    const role = owner ? 'checklist' as const : f.name === t.index ? 'index' as const : f.name === t.log ? 'log' as const : null;
    if (!role) errors.push(issue(f.name, null, f.name, 'Not a file of this template: no owner, index or log is named so.'));
    if (f.content.includes('\0') || f.content.includes('\r')) errors.push(issue(f.name, null, f.name, 'The file has control characters or Windows line endings; save it with plain line endings.'));
    return { ...f, owner, role, sha256: sha256(f.content), bytes: Buffer.byteLength(f.content) };
  });
  const sourceHash = sha256(files.map((f) => `${f.name}\0${f.sha256}`).join('\n'));

  const existing = db.prepare('SELECT * FROM workflows WHERE project_id = ? AND template = ? AND template_revision = ?').get(projectId, t.key, t.revision) as Row | undefined;
  const creates = !existing;

  // Each checklist, read and checked against the template.
  const parsed = new Map<string, { file: (typeof files)[number]; p: ParsedChecklist }>();
  for (const f of files.filter((x) => x.role === 'checklist')) {
    const p = parseChecklist(f.content);
    const o = f.owner!;
    parsed.set(o.key, { file: f, p });
    for (const pr of p.problems) errors.push(issue(f.name, pr.line, o.key, pr.message));
    if (!p.editor.startsWith(o.editor)) errors.push(issue(f.name, null, o.key, `The exclusive editor is "${p.editor.slice(0, 80) || 'not stated'}", but this file belongs to ${o.editor}.`));
    const stageKeys = p.stages.map((s) => s.key);
    if (stageKeys.join() !== o.stages.join()) errors.push(issue(f.name, null, o.key, `Stages are ${stageKeys.join(', ') || 'missing'}; the template has ${o.stages.join(', ')}.`));
    const seen = new Set<string>();
    for (const task of p.tasks) {
      if (seen.has(task.key)) errors.push(issue(f.name, task.line, task.key, `${task.key} appears more than once.`));
      seen.add(task.key);
      if (task.checked && !task.evidence) warnings.push(issue(f.name, task.line, task.key, 'Checked without an evidence pointer. It is imported as claimed; it cannot be verified until evidence is given.'));
    }
    for (const s of o.stages) {
      const keys = p.tasks.filter((x) => x.stageKey === s).map((x) => x.key);
      const expected = t.counts[s];
      if (keys.length !== expected) errors.push(issue(f.name, null, s, `${s} has ${keys.length} tasks; the template has ${expected}. Tasks are not added or removed without the Director.`));
      const want = Array.from({ length: expected }, (_, i) => `${s}.${String(i + 1).padStart(2, '0')}`);
      const missing = want.filter((k) => !keys.includes(k));
      if (missing.length && keys.length === expected) errors.push(issue(f.name, null, s, `Task IDs are not ${s}.01 to ${s}.${String(expected).padStart(2, '0')} (missing ${missing.join(', ')}). Tasks are never renumbered.`));
    }
    for (const r of p.records.filter((x) => x.key === 'Status')) if (!statusFromRecord(r.value)) errors.push(issue(f.name, r.line, r.stageKey, `Unknown stage status "${r.value.slice(0, 40)}".`));
  }
  if (creates) for (const o of t.owners) if (!parsed.has(o.key)) errors.push(issue(o.file, null, o.key, 'The first import needs every checklist, so that the workflow starts with all of its tasks.'));

  // Dependencies named by the template must exist and must not loop.
  const allStages = t.owners.flatMap((o) => o.stages);
  for (const [s, deps] of Object.entries(t.stageDeps)) for (const d of deps) if (!allStages.includes(d)) errors.push(issue('template', null, s, `${s} depends on ${d}, which is not a stage.`));
  const stageCycle = findCycle(new Map(Object.entries(t.stageDeps)));
  if (stageCycle) errors.push(issue('template', null, stageCycle[0], `Stage dependencies form a loop: ${stageCycle.join(' → ')}.`));
  const storedTaskDeps = existing ? (db.prepare(`SELECT a.key AS k, b.key AS d FROM task_dependencies x JOIN workflow_tasks a ON a.id = x.task_id JOIN workflow_tasks b ON b.id = x.depends_on WHERE a.workflow_id = ?`).all(existing.id) as Row[]) : [];
  const taskEdges = new Map<string, string[]>(Object.entries(t.taskDeps).map(([k, v]) => [k, [...v]]));
  for (const r of storedTaskDeps) taskEdges.set(r.k, [...new Set([...(taskEdges.get(r.k) ?? []), r.d])]);
  const taskCycle = findCycle(taskEdges);
  if (taskCycle) errors.push(issue('template', null, taskCycle[0], `Task dependencies form a loop: ${taskCycle.join(' → ')}.`));

  // Compare each task and stage with what is stored (or, for a new workflow, with a fresh one).
  const storedTasks = new Map<string, Row>(existing ? (db.prepare('SELECT * FROM workflow_tasks WHERE workflow_id = ?').all(existing.id) as Row[]).map((r) => [r.key, r]) : []);
  const storedStages = new Map<string, Row>(existing ? (db.prepare('SELECT * FROM workflow_stages WHERE workflow_id = ?').all(existing.id) as Row[]).map((r) => [r.key, r]) : []);
  const lastStageActor = (id: string) => (db.prepare('SELECT actor FROM stage_events WHERE stage_id = ? ORDER BY id DESC LIMIT 1').get(id) as Row | undefined)?.actor ?? 'import';

  const taskUpdates: { key: string; status: TaskStatus; evidence: string }[] = [];
  const stageUpdates: { key: string; status?: StageStatus; record?: RecordField[]; resetSafe?: boolean }[] = [];
  const PROGRESS: TaskStatus[] = ['in_progress', 'blocked', 'ready_for_verification'];
  const OPEN: TaskStatus[] = ['not_started', 'in_progress', 'blocked'];

  for (const [ownerKey, { file, p }] of [...parsed].sort(([a], [b]) => a.localeCompare(b))) {
    for (const s of p.tasks) {
      const d = storedTasks.get(s.key);
      if (existing && !d) { errors.push(issue(file.name, s.line, s.key, `${s.key} is not in the stored workflow.`)); continue; }
      const dStatus: TaskStatus = d?.status ?? 'not_started';
      const dEvidence: string = d?.evidence ?? '';
      const dText: string = d?.text ?? s.text;
      if (s.text !== dText) conflicts.push(issue(file.name, s.line, s.key, `The task's text differs from the stored text. The stored text is kept. File: "${s.text.slice(0, 160)}"`));
      const evidenceClash = s.evidence && dEvidence && s.evidence !== dEvidence;
      if (s.status === 'deferred') {
        if (dStatus !== 'deferred') conflicts.push(issue(file.name, s.line, s.key, 'The file says deferred, but a deferral is the Director\'s decision and none is stored. Nothing is changed.'));
        else unchanged++;
        continue;
      }
      if (s.status === dStatus || (s.status === 'ready_for_verification' && dStatus === 'verified')) {
        if (evidenceClash) conflicts.push(issue(file.name, s.line, s.key, `The evidence differs from the stored evidence, which is kept. File: "${s.evidence.slice(0, 160)}"`));
        else if (s.evidence && !dEvidence && s.status === dStatus) { taskUpdates.push({ key: s.key, status: dStatus, evidence: s.evidence }); changes.push({ ref: s.key, what: 'task-evidence', from: '', to: s.evidence, note: 'evidence pointer from the checklist' }); }
        else unchanged++;
        continue;
      }
      if (OPEN.includes(dStatus) && PROGRESS.includes(s.status)) {
        taskUpdates.push({ key: s.key, status: s.status, evidence: s.evidence || dEvidence });
        changes.push({ ref: s.key, what: 'task-status', from: dStatus, to: s.status, note: s.status === 'ready_for_verification' ? 'claimed in the checklist; not verified' : 'from the checklist' });
        continue;
      }
      conflicts.push(issue(file.name, s.line, s.key, `The file says "${TASK_STATUS_LABELS[s.status]}" but the stored status is "${TASK_STATUS_LABELS[dStatus]}". The stored status is kept.`));
    }

    for (const stageKey of t.owners.find((o) => o.key === ownerKey)!.stages) {
      const fields = p.records.filter((r) => r.stageKey === stageKey);
      const d = storedStages.get(stageKey);
      const stored: RecordField[] = d ? JSON.parse(d.record) : [];
      const record: RecordField[] = [];
      let recordChanged = false;
      for (const f of fields) {
        const was = stored.find((x) => x.section === f.section && x.key === f.key);
        if (!was) { record.push({ section: f.section, key: f.key, value: f.value, imported: f.value }); if (d) recordChanged = true; continue; }
        if (was.value === f.value) { record.push({ ...was, imported: f.value }); continue; }
        if (was.value === was.imported || f.key === 'Status') {
          record.push({ ...was, value: f.key === 'Status' ? was.value : f.value, imported: f.value });
          if (f.key !== 'Status') { recordChanged = true; changes.push({ ref: `${stageKey} ${f.key}`, what: 'stage-record', from: was.value, to: f.value, note: 'stage record field from the checklist' }); }
        } else {
          record.push(was);
          conflicts.push(issue(file.name, f.line, stageKey, `"${f.key}" is "${f.value.slice(0, 120)}" in the file and "${was.value.slice(0, 120)}" in the stored record, which the Director changed. The stored value is kept.`));
        }
      }
      for (const was of stored) if (!record.some((x) => x.section === was.section && x.key === was.key)) record.push(was);
      const update: (typeof stageUpdates)[number] = { key: stageKey };
      if (recordChanged || !d) update.record = record;
      else if (JSON.stringify(record) !== JSON.stringify(stored)) update.record = record; // only the "imported" marks moved

      const reset = fields.find((f) => f.key === RESET_KEY);
      if (reset) {
        const safe = /^yes/i.test(reset.value);
        const dSafe = d ? !!d.reset_safe : false;
        if (safe !== dSafe) {
          const was = stored.find((x) => x.key === RESET_KEY);
          if (!d || !was || was.value === was.imported) update.resetSafe = safe;
        }
      }
      const status = fields.find((f) => f.key === 'Status');
      const sStatus = status ? statusFromRecord(status.value) : undefined;
      const dStatus: StageStatus = d?.status ?? 'pending';
      if (sStatus && sStatus !== dStatus) {
        const importOwned = !d || lastStageActor(d.id) === 'import';
        const claimable: StageStatus[] = ['running', 'blocked', 'partial', 'awaiting_approval'];
        if (importOwned && (dStatus === 'pending' || claimable.includes(dStatus)) && claimable.includes(sStatus)) {
          update.status = sStatus;
          changes.push({ ref: stageKey, what: 'stage-status', from: dStatus, to: sStatus, note: sStatus === 'awaiting_approval' ? 'the checklist says COMPLETE; the Director\'s completion gate decides' : 'from the stage record' });
        } else conflicts.push(issue(file.name, status!.line, stageKey, `The stage record says "${status!.value}" but the stored status is "${STAGE_STATUS_LABELS[dStatus]}"${importOwned ? '' : ', which the Director set'}. The stored status is kept.`));
      }
      if (update.record || update.status || update.resetSafe !== undefined) stageUpdates.push(update);
    }
  }

  // The shared log.
  const log = files.find((f) => f.role === 'log');
  const noteRows: ParsedNote[] = [];
  let preamble: string | null = null;
  if (log) {
    const { preamble: pre, notes, problems } = parseLog(log.content);
    preamble = pre;
    for (const pr of problems) errors.push(issue(log.name, pr.line, 'log', pr.message));
    const storedNotes = new Map<string, Row>(existing ? (db.prepare('SELECT * FROM workflow_notes WHERE workflow_id = ?').all(existing.id) as Row[]).map((r) => [r.id, r]) : []);
    const ids = new Set<string>();
    for (const n of notes) {
      if (ids.has(n.id)) { errors.push(issue(log.name, n.line, n.id, 'This entry ID appears twice.')); continue; }
      ids.add(n.id);
      if (!n.kind) { errors.push(issue(log.name, n.line, n.id, `Unknown entry kind "${n.rawKind.slice(0, 40)}".`)); continue; }
      if (!t.logIdentities[n.author]?.includes(n.stageKey)) errors.push(issue(log.name, n.line, n.id, `${n.author} / ${n.stageKey} is not an identity and stage of this workflow.`));
      if (Number.isNaN(Date.parse(n.at))) errors.push(issue(log.name, n.line, n.id, 'The entry time cannot be read.'));
      if (!n.exact) warnings.push(issue(log.name, n.line, n.id, 'The entry is not in the writer\'s exact format; it is stored as read, and an export will write it in the standard format.'));
      if (n.taskKey && !TASK_KEY.test(n.taskKey)) warnings.push(issue(log.name, n.line, n.id, `"${n.taskKey.slice(0, 40)}" is not a task ID.`));
      if (n.refId && !ids.has(n.refId) && !storedNotes.has(n.refId)) warnings.push(issue(log.name, n.line, n.id, 'It refers to an entry that is not in the log.'));
      const d = storedNotes.get(n.id);
      if (d) {
        const same = d.at === n.at && d.author === n.author && d.stage_key === n.stageKey && d.kind === n.kind && d.recipient === n.recipient && d.task_key === n.taskKey && d.evidence === n.evidence && (d.ref_id ?? null) === n.refId && d.body === n.body;
        if (same) unchanged++;
        else conflicts.push(issue(log.name, n.line, n.id, 'An entry with this ID is stored with different content. Entries are never rewritten; the stored one is kept.'));
        continue;
      }
      noteRows.push(n);
      changes.push({ ref: n.id, what: 'note', from: '', to: `${n.author} / ${n.stageKey} | ${n.kind}`, note: n.rawKind === 'decision-record' ? 'kind decision-record stored as decision; author unverified' : 'author unverified' });
    }
  }

  const tasksSeen = [...parsed.values()].flatMap(({ p }) => p.tasks);
  const byStage: Record<string, number> = {};
  for (const x of tasksSeen) byStage[x.stageKey] = (byStage[x.stageKey] ?? 0) + 1;
  if (creates) changes.unshift({ ref: t.key, what: 'create', from: '', to: `workflow "${t.title}" with ${tasksSeen.length} tasks in ${Object.keys(byStage).length} stages`, note: 'every task starts Not started; the changes below are applied after' });

  const body: Omit<ImportPreview, 'previewHash'> = {
    template: t.key, templateRevision: t.revision, projectId, workflowId: existing?.id ?? null, creates, sourceHash,
    files: files.map((f) => ({ name: f.name, sha256: f.sha256, bytes: f.bytes, role: f.role ?? 'checklist', owner: f.owner?.key ?? null })),
    counts: { tasks: tasksSeen.length, byStage, checked: tasksSeen.filter((x) => x.checked).length, notes: log ? parseLog(log.content).notes.length : 0 },
    mappings: MAPPINGS, errors, warnings, conflicts, changes, unchanged,
  };
  // The hash covers what the import would do and what is stored now, so a confirmation applies exactly what was previewed.
  const storedState = existing ? sha256(JSON.stringify([
    db.prepare('SELECT key, status, evidence, text FROM workflow_tasks WHERE workflow_id = ? ORDER BY key').all(existing.id),
    db.prepare('SELECT key, status, record, reset_safe, revision FROM workflow_stages WHERE workflow_id = ? ORDER BY key').all(existing.id),
    db.prepare('SELECT COUNT(*) AS n, MAX(seq) AS s FROM workflow_notes WHERE workflow_id = ?').get(existing.id),
  ])) : 'none';
  const preview: ImportPreview = { ...body, previewHash: sha256(JSON.stringify(body) + storedState) };

  const apply = (db: DB) => {
    const stamp = now();
    let workflowId = existing?.id as string;
    const importId = randomUUID();
    const stageIds = new Map<string, string>();
    const taskIds = new Map<string, string>();
    if (creates) {
      workflowId = randomUUID();
      db.prepare('INSERT INTO workflows (id, project_id, template, template_revision, title, log_preamble, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(workflowId, projectId, t.key, t.revision, t.title, preamble ?? '', stamp, stamp);
      let position = 0;
      t.owners.forEach((o, i) => {
        const { file, p } = parsed.get(o.key)!;
        db.prepare('INSERT INTO workflow_owners (workflow_id, key, title, editor, preferred_model, branch, source_file, position) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
          .run(workflowId, o.key, p.title, p.editor, p.model, p.branch, file.name, i);
        for (const s of p.stages) {
          const id = randomUUID();
          stageIds.set(s.key, id);
          const own = p.tasks.filter((x) => x.stageKey === s.key);
          db.prepare(`INSERT INTO workflow_stages (id, workflow_id, key, owner_key, title, position, status, revision, reset_safe, required_reports, record, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'pending', 1, 0, ?, '[]', ?)`)
            .run(id, workflowId, s.key, o.key, s.title, position++, JSON.stringify(requiredReports(own)), stamp);
          stageEvent(db, id, 'import', null, 'pending', 1, 'Created by the import.');
          own.forEach((x, j) => {
            const tid = randomUUID();
            taskIds.set(x.key, tid);
            db.prepare(`INSERT INTO workflow_tasks (id, workflow_id, stage_id, key, position, text, status, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'not_started', ?)`).run(tid, workflowId, id, x.key, j, x.text, stamp);
          });
        }
      });
      for (const [s, deps] of Object.entries(t.stageDeps)) for (const d of deps) db.prepare('INSERT INTO stage_dependencies (stage_id, depends_on) VALUES (?, ?)').run(stageIds.get(s), stageIds.get(d));
      for (const [k, deps] of Object.entries(t.taskDeps)) for (const d of deps) db.prepare('INSERT INTO task_dependencies (task_id, depends_on) VALUES (?, ?)').run(taskIds.get(k), taskIds.get(d));
    } else {
      for (const r of db.prepare('SELECT id, key FROM workflow_stages WHERE workflow_id = ?').all(workflowId) as Row[]) stageIds.set(r.key, r.id);
      for (const r of db.prepare('SELECT id, key FROM workflow_tasks WHERE workflow_id = ?').all(workflowId) as Row[]) taskIds.set(r.key, r.id);
      if (preamble !== null) db.prepare('UPDATE workflows SET log_preamble = ? WHERE id = ?').run(preamble, workflowId);
    }
    db.prepare(`INSERT INTO workflow_imports (id, workflow_id, at, confirmed_by, source_hash, files, summary) VALUES (?, ?, ?, 'director', ?, ?, ?)`)
      .run(importId, workflowId, stamp, sourceHash, JSON.stringify(files.map((f) => ({ name: f.name, sha256: f.sha256, content: f.content }))),
        JSON.stringify({ changes: changes.length, conflicts, warnings }));
    if (creates) for (const id of taskIds.values()) taskEvent(db, id, 'import', null, 'not_started', '', 'Created by the import.', importId);
    for (const u of taskUpdates) {
      const id = taskIds.get(u.key)!;
      const row = taskRow(db, id);
      db.prepare('UPDATE workflow_tasks SET status = ?, evidence = ?, updated_at = ? WHERE id = ?').run(u.status, u.evidence, stamp, id);
      taskEvent(db, id, 'import', row.status, u.status, u.evidence, row.status === u.status ? 'Evidence pointer from the checklist.' : 'From the checklist: the owner\'s claim, not verified.', importId);
    }
    for (const u of stageUpdates) {
      const row = stageRow(db, stageIds.get(u.key)!);
      if (u.record) db.prepare('UPDATE workflow_stages SET record = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(u.record), stamp, row.id);
      if (u.resetSafe !== undefined) db.prepare('UPDATE workflow_stages SET reset_safe = ?, updated_at = ? WHERE id = ?').run(u.resetSafe ? 1 : 0, stamp, row.id);
      if (u.status) setStage(db, row, u.status, 'import', 'From the stage record in the checklist: the owner\'s statement.');
    }
    let seq = ((db.prepare('SELECT MAX(seq) AS s FROM workflow_notes WHERE workflow_id = ?').get(workflowId) as Row).s ?? 0) as number;
    for (const n of [...noteRows].sort((a, b) => a.at.localeCompare(b.at) || a.line - b.line)) {
      db.prepare(`INSERT INTO workflow_notes (workflow_id, id, seq, at, author, author_verified, stage_key, kind, recipient, task_key, evidence, ref_id, body, source, import_id) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, 'interim-log', ?)`)
        .run(workflowId, n.id, ++seq, n.at, n.author, n.stageKey, n.kind, n.recipient, n.taskKey, n.evidence, n.refId, n.body, importId);
    }
    touch(db, workflowId);
    return { workflowId, importId };
  };
  return { preview, apply };
}

export const previewImport = (db: DB, projectId: string, input: z.infer<typeof ImportInput>): ImportPreview => plan(db, projectId, input).preview;

export function confirmImport(db: DB, projectId: string, input: z.infer<typeof ImportConfirm>): { workflow: ManagedWorkflow; importId: string; preview: ImportPreview } {
  return db.transaction(() => {
    const p = plan(db, projectId, { template: input.template, files: input.files });
    if (p.preview.errors.length) throw new HttpError(409, `The import has ${p.preview.errors.length} error${p.preview.errors.length === 1 ? '' : 's'}. Preview it and correct the files first.`);
    if (p.preview.previewHash !== input.previewHash) throw new HttpError(409, 'The files or the stored records changed since the preview. Preview again and confirm what it shows.');
    const { workflowId, importId } = p.apply(db);
    return { workflow: getWorkflow(db, workflowId), importId, preview: p.preview };
  })();
}

// ---------- The Director's changes to tasks ----------
const NEXT: Record<TaskStatus, TaskStatus[]> = {
  not_started: ['in_progress', 'blocked', 'ready_for_verification', 'deferred'],
  in_progress: ['not_started', 'blocked', 'ready_for_verification', 'deferred'],
  blocked: ['not_started', 'in_progress', 'ready_for_verification', 'deferred'],
  ready_for_verification: ['in_progress', 'blocked', 'verified', 'deferred'],
  verified: ['in_progress'], // reopening
  deferred: ['not_started', 'in_progress'], // reopening
};
const DONE: TaskStatus[] = ['verified', 'deferred'];

export function setTaskStatus(db: DB, taskId: string, input: z.infer<typeof TaskStatusInput>, actor: Actor = 'director'): ManagedTask {
  return db.transaction(() => {
    const t = taskRow(db, taskId);
    const from = t.status as TaskStatus;
    const to = input.status;
    if (from === to) throw new HttpError(409, `The task is already ${TASK_STATUS_LABELS[to]}.`);
    if (!NEXT[from].includes(to)) throw new HttpError(409, `A task cannot go from ${TASK_STATUS_LABELS[from]} to ${TASK_STATUS_LABELS[to]}.`);
    const reason = input.reason ?? '';
    const evidence = input.evidence || t.evidence;
    const reopening = DONE.includes(from);
    if ((to === 'blocked' || to === 'deferred' || reopening) && !reason) throw new HttpError(400, to === 'deferred' ? 'A deferral needs the Director\'s reason.' : reopening ? 'Reopening needs a reason.' : 'Say what blocks it.');
    if ((to === 'deferred' || to === 'verified' || reopening) && actor !== 'director') throw new HttpError(403, 'Only the Director verifies, defers or reopens a task.');
    if ((to === 'ready_for_verification' || to === 'verified') && !evidence) throw new HttpError(400, 'Give the evidence: a file, a commit, a test result or an approval reference.');
    if (to === 'verified') {
      const open = db.prepare(`SELECT t.key FROM task_dependencies d JOIN workflow_tasks t ON t.id = d.depends_on WHERE d.task_id = ? AND t.status NOT IN ('verified','deferred') ORDER BY t.key`).all(taskId) as Row[];
      if (open.length) throw new HttpError(409, `It depends on ${open.map((r) => r.key).join(', ')}, not yet verified.`);
    }
    db.prepare('UPDATE workflow_tasks SET status = ?, evidence = ?, status_reason = ?, updated_at = ? WHERE id = ?').run(to, reopening ? t.evidence : evidence, reason, now(), taskId);
    taskEvent(db, taskId, actor, from, to, reopening ? '' : evidence, reason);
    if (reopening) reopenStage(db, t.stage_id, `${t.key} reopened: ${reason}`);
    touch(db, t.workflow_id);
    return tasksOf(db, t.workflow_id).find((x) => x.id === taskId)!;
  })();
}

export function addTaskDependency(db: DB, taskId: string, dependsOn: string): ManagedTask {
  return db.transaction(() => {
    const t = taskRow(db, taskId);
    const d = taskRow(db, dependsOn);
    if (d.workflow_id !== t.workflow_id) throw new HttpError(400, 'Both tasks must be in the same workflow.');
    if (taskId === dependsOn) throw new HttpError(400, 'A task cannot depend on itself.');
    const edges = new Map<string, string[]>();
    for (const r of db.prepare(`SELECT x.task_id, x.depends_on FROM task_dependencies x JOIN workflow_tasks a ON a.id = x.task_id WHERE a.workflow_id = ?`).all(t.workflow_id) as Row[]) edges.set(r.task_id, [...(edges.get(r.task_id) ?? []), r.depends_on]);
    edges.set(taskId, [...(edges.get(taskId) ?? []), dependsOn]);
    if (findCycle(edges)) throw new HttpError(409, `${d.key} already depends on ${t.key}, directly or through other tasks. A loop is not allowed.`);
    db.prepare('INSERT OR IGNORE INTO task_dependencies (task_id, depends_on) VALUES (?, ?)').run(taskId, dependsOn);
    touch(db, t.workflow_id);
    return tasksOf(db, t.workflow_id).find((x) => x.id === taskId)!;
  })();
}

// ---------- Stages and gates ----------
function activeGates(db: DB, stageId: string, kind?: string): Row[] {
  return db.prepare(`SELECT * FROM stage_gates WHERE stage_id = ? AND revoked_at IS NULL${kind ? ' AND kind = ?' : ''} ORDER BY approved_at`).all(...(kind ? [stageId, kind] : [stageId])) as Row[];
}
function revoke(db: DB, gateId: string, reason: string) {
  db.prepare('UPDATE stage_gates SET revoked_at = ?, revoked_reason = ? WHERE id = ?').run(now(), reason, gateId);
}

// Stages that wait, directly or not, for this one.
function downstream(db: DB, stageId: string): Row[] {
  const out: Row[] = [];
  const seen = new Set([stageId]);
  let frontier = [stageId];
  while (frontier.length) {
    const next: string[] = [];
    for (const id of frontier) for (const r of db.prepare('SELECT s.* FROM stage_dependencies d JOIN workflow_stages s ON s.id = d.stage_id WHERE d.depends_on = ? ORDER BY s.position').all(id) as Row[]) {
      if (!seen.has(r.id)) { seen.add(r.id); out.push(r); next.push(r.id); }
    }
    frontier = next;
  }
  return out;
}

// Approvals that rested on this stage being complete no longer stand. Statuses that followed from them step back;
// work already running is not stopped (that is the Director's or the session's to do), but it is recorded.
function invalidateDownstream(db: DB, stageId: string, reason: string) {
  for (const s of downstream(db, stageId)) {
    for (const g of activeGates(db, s.id)) revoke(db, g.id, `Upstream changed: ${reason}`);
    if (s.status === 'ready') setStage(db, s, 'pending', 'mission-control', `Start approval revoked: ${reason}`);
    else if (s.status === 'complete') setStage(db, s, 'awaiting_approval', 'mission-control', `Completion approval revoked: ${reason}`);
    else if (s.status !== 'pending') stageEvent(db, s.id, 'mission-control', s.status, s.status, s.revision, `Its approvals were revoked because ${reason}`);
  }
}

function reopenStage(db: DB, stageId: string, reason: string) {
  const s = stageRow(db, stageId);
  for (const g of activeGates(db, stageId, 'complete')) revoke(db, g.id, reason);
  const to: StageStatus = ['complete', 'awaiting_approval'].includes(s.status) ? 'running' : s.status;
  setStage(db, s, to, 'director', reason, s.revision + 1);
  invalidateDownstream(db, stageId, reason);
}

// Why a stage cannot be put to the Director for completion; empty when it can.
export function completionProblems(db: DB, s: Row): string[] {
  const problems: string[] = [];
  const open = db.prepare(`SELECT key FROM workflow_tasks WHERE stage_id = ? AND required = 1 AND status NOT IN ('verified','deferred') ORDER BY position`).all(s.id) as Row[];
  if (open.length) problems.push(`${open.length} required task${open.length === 1 ? ' is' : 's are'} not verified: ${open.map((r) => r.key).join(', ')}.`);
  const reports: string[] = JSON.parse(s.required_reports);
  if (reports.length && !reportOf(JSON.parse(s.record))) problems.push(`The required report (${reports.join(', ')}) is not recorded in the stage record.`);
  if (!s.reset_safe) problems.push('The work is not recorded as preserved (reset safe).');
  return problems;
}

const STAGE_NEXT: Partial<Record<StageStatus, StageStatus[]>> = {
  running: ['ready', 'blocked', 'partial'],
  blocked: ['ready', 'running', 'partial'],
  partial: ['running', 'blocked'],
  awaiting_approval: ['running', 'partial', 'blocked'],
};

export function setStageStatus(db: DB, stageId: string, input: z.infer<typeof StageStatusInput>, actor: Actor = 'director'): ManagedStage {
  return db.transaction(() => {
    let s = stageRow(db, stageId);
    if (input.resetSafe !== undefined && !!s.reset_safe !== input.resetSafe) {
      const record: RecordField[] = JSON.parse(s.record);
      const field = record.find((f) => f.key === RESET_KEY);
      if (field) field.value = input.resetSafe ? 'Yes' : 'No';
      db.prepare('UPDATE workflow_stages SET reset_safe = ?, record = ?, updated_at = ? WHERE id = ?').run(input.resetSafe ? 1 : 0, JSON.stringify(record), now(), stageId);
      stageEvent(db, stageId, actor, s.status, s.status, s.revision, `Reset safe: ${input.resetSafe ? 'yes' : 'no'}.${input.reason ? ` ${input.reason}` : ''}`);
      s = stageRow(db, stageId);
    }
    if (input.status) {
      const to = input.status;
      if (s.status === to) throw new HttpError(409, `The stage is already ${STAGE_STATUS_LABELS[to]}.`);
      if (!STAGE_NEXT[to]!.includes(s.status)) {
        throw new HttpError(409, s.status === 'pending' ? 'A pending stage starts only after the Director approves its start gate.' : `A stage cannot go from ${STAGE_STATUS_LABELS[s.status as StageStatus]} to ${STAGE_STATUS_LABELS[to]}.`);
      }
      if ((to === 'blocked' || to === 'partial') && !input.reason) throw new HttpError(400, `Say why the stage is ${to}.`);
      if (to === 'awaiting_approval') {
        const problems = completionProblems(db, s);
        if (problems.length) throw new HttpError(409, problems.join(' '));
      }
      setStage(db, s, to, actor, input.reason ?? '');
    }
    touch(db, s.workflow_id);
    return getWorkflow(db, s.workflow_id).stages.find((x) => x.id === stageId)!;
  })();
}

export function patchStageRecord(db: DB, stageId: string, input: z.infer<typeof StageRecordPatch>, actor: Actor = 'director'): ManagedStage {
  return db.transaction(() => {
    const s = stageRow(db, stageId);
    const record: RecordField[] = JSON.parse(s.record);
    for (const f of input.fields) {
      if (f.key === 'Status' || f.key === RESET_KEY) throw new HttpError(400, `"${f.key}" follows the stage's status and reset-safe setting; change those instead.`);
      const field = record.find((x) => x.section === f.section && x.key === f.key);
      if (!field) throw new HttpError(400, `The stage record has no field "${f.key}" in "${f.section || 'no section'}".`);
      field.value = f.value;
    }
    db.prepare('UPDATE workflow_stages SET record = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(record), now(), stageId);
    stageEvent(db, stageId, actor, s.status, s.status, s.revision, `Stage record changed: ${input.fields.map((f) => f.key).join(', ')}.`);
    touch(db, s.workflow_id);
    return getWorkflow(db, s.workflow_id).stages.find((x) => x.id === stageId)!;
  })();
}

export function approveGate(db: DB, stageId: string, input: z.infer<typeof GateInput>): StageGate {
  return db.transaction(() => {
    const s = stageRow(db, stageId);
    if (activeGates(db, stageId, input.kind).length) throw new HttpError(409, `This stage already has an active ${input.kind} approval. Revoke it first to record a new one.`);
    if (input.kind === 'start') {
      if (s.status !== 'pending') throw new HttpError(409, 'Only a pending stage is approved to start.');
      const waiting = db.prepare(`SELECT s.key FROM stage_dependencies d JOIN workflow_stages s ON s.id = d.depends_on WHERE d.stage_id = ? AND s.status <> 'complete' ORDER BY s.position`).all(stageId) as Row[];
      if (waiting.length) throw new HttpError(409, `It waits for ${waiting.map((r) => r.key).join(', ')} to be complete.`);
    } else {
      if (s.status !== 'awaiting_approval') throw new HttpError(409, 'A stage is approved as complete only when it is awaiting approval.');
      const problems = completionProblems(db, s);
      if (problems.length) throw new HttpError(409, problems.join(' '));
    }
    const id = randomUUID();
    db.prepare(`INSERT INTO stage_gates (id, stage_id, kind, stage_revision, candidate, reason, approved_by, approved_at) VALUES (?, ?, ?, ?, ?, ?, 'director', ?)`)
      .run(id, stageId, input.kind, s.revision, input.candidate ?? '', input.reason, now());
    setStage(db, s, input.kind === 'start' ? 'ready' : 'complete', 'director', `${input.kind === 'start' ? 'Start' : 'Completion'} approved: ${input.reason}`);
    touch(db, s.workflow_id);
    return toGate(db.prepare('SELECT * FROM stage_gates WHERE id = ?').get(id) as Row);
  })();
}

export function revokeGate(db: DB, gateId: string, reason: string): StageGate {
  return db.transaction(() => {
    const g = db.prepare('SELECT * FROM stage_gates WHERE id = ?').get(gateId) as Row | undefined;
    if (!g) throw new HttpError(404, 'Gate not found.');
    if (g.revoked_at) throw new HttpError(409, 'This approval was already revoked.');
    revoke(db, gateId, reason);
    const s = stageRow(db, g.stage_id);
    if (g.kind === 'start' && s.status === 'ready') setStage(db, s, 'pending', 'director', `Start approval revoked: ${reason}`);
    if (g.kind === 'complete' && s.status === 'complete') setStage(db, s, 'awaiting_approval', 'director', `Completion approval revoked: ${reason}`);
    invalidateDownstream(db, g.stage_id, `${s.key}'s ${g.kind} approval was revoked`);
    touch(db, s.workflow_id);
    return toGate(db.prepare('SELECT * FROM stage_gates WHERE id = ?').get(gateId) as Row);
  })();
}

// ---------- Exports: deterministic Markdown from the records ----------
// A task line as the checklist writes it. A box is checked only for a verified task; everything else is spelled out.
function taskLine(t: ManagedTask): string {
  const box = t.status === 'verified' ? 'x' : ' ';
  let suffix = '';
  if (t.status === 'deferred') suffix = ` — Deferred by the Director: ${t.statusReason}`;
  else if (PROGRESS_LABEL[t.status]) suffix = ` — ${PROGRESS_LABEL[t.status]}${t.evidence ? `. Evidence: ${t.evidence}` : ''}`;
  else if (t.evidence) suffix = ` — Evidence: ${t.evidence}`;
  return `- [${box}] ${t.key} ${t.text}${suffix}`;
}
const PROGRESS_LABEL: Partial<Record<TaskStatus, string>> = { in_progress: 'In progress', blocked: 'Blocked', ready_for_verification: 'Ready for verification' };

function recordValue(stage: ManagedStage, f: RecordField): string {
  if (f.key === 'Status') return statusFromRecord(f.value) === stage.status ? f.value : STATUS_TO_RECORD[stage.status];
  if (f.key === RESET_KEY) return /^yes/i.test(f.value) === stage.resetSafe ? f.value : stage.resetSafe ? 'Yes' : 'No';
  return f.value;
}

function latestSource(db: DB, workflowId: string, name: string): string | null {
  for (const r of db.prepare('SELECT files FROM workflow_imports WHERE workflow_id = ? ORDER BY at DESC, rowid DESC').all(workflowId) as Row[]) {
    const f = (JSON.parse(r.files) as { name: string; content: string }[]).find((x) => x.name === name);
    if (f) return f.content;
  }
  return null;
}

// The owner's checklist: the last imported file with every task line and stage record field written from the records.
export function checklistMarkdown(db: DB, workflowId: string, ownerKey: string): { name: string; content: string } {
  const w = getWorkflow(db, workflowId);
  const owner = w.owners.find((o) => o.key === ownerKey);
  if (!owner) throw new HttpError(404, 'No owner of this workflow has that key.');
  const source = latestSource(db, workflowId, owner.sourceFile);
  if (source === null) throw new HttpError(404, 'No imported file to write this checklist from.');
  const tasks = new Map(w.stages.flatMap((s) => s.tasks).map((t) => [t.key, t]));
  const stages = new Map(w.stages.map((s) => [s.key, s]));
  let stage: ManagedStage | null = null;
  let section: string | null = null;
  const lines = source.split('\n').map((line) => {
    const h2 = line.match(/^## (\S+) — /);
    if (line.startsWith('## ')) { stage = h2 ? stages.get(h2[1]) ?? null : null; section = null; return line; }
    if (line.startsWith('### ')) { section = line.slice(4).trim(); return line; }
    const task = line.match(/^- \[[ xX]\] (\S+) /);
    if (task && tasks.has(task[1])) return taskLine(tasks.get(task[1])!);
    const kv = line.match(/^- ([^:[][^:]*):(?: (.*))?$/);
    if (kv && stage && section) {
      const f = stage.record.find((x) => x.section === section && x.key === kv[1].trim());
      if (f) { const v = recordValue(stage, f); return `- ${f.key}:${v ? ` ${v}` : ''}`; }
    }
    return line;
  });
  return { name: owner.sourceFile, content: lines.join('\n') };
}

export function sharedLogMarkdown(db: DB, workflowId: string): string {
  const w = workflowRow(db, workflowId);
  const notes = (db.prepare('SELECT * FROM workflow_notes WHERE workflow_id = ? ORDER BY seq').all(workflowId) as Row[]).map(toNote);
  const preamble = w.log_preamble || `# ${w.title} — Shared agent coordination log\n\n## Entries\n`;
  return preamble + notes.map((n) => renderNote({ ...n, kind: n.kind })).join('');
}

// The whole project's state for a fresh session or the Director, from stored records only.
export function workflowHandoffMarkdown(db: DB, workflowId: string): string {
  const w = getWorkflow(db, workflowId);
  const project = store.getProject(db, w.projectId);
  const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');
  const active = (s: ManagedStage, kind: string) => s.gates.find((g) => g.kind === kind && !g.revokedAt);
  const out: string[] = [
    `# ${w.title} — project handoff`,
    '',
    `- Project: ${project.name} (\`${project.path}\`)`,
    `- Template: ${w.template}, revision ${w.templateRevision}. Records last changed ${w.updatedAt}.`,
    `- Tasks: ${w.counts.verified} verified, ${w.counts.deferred} deferred by the Director (not tested), ${w.counts.claimed} claimed and awaiting verification, ${w.counts.blocked} blocked, ${w.counts.inProgress} in progress, ${w.counts.notStarted} not started, of ${w.counts.total}.`,
    '- "Claimed" means an owner said the task was done. Only "verified" was checked by the Director. Shared log authors are self-declared unless marked verified.',
    '',
    '## Stages',
    '',
    '| Stage | Owner | Status | Verified | Claimed | Deferred | Open | Reset safe | Start approval | Completion approval | Waits for |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...w.stages.map((s) => {
      const start = active(s, 'start');
      const done = active(s, 'complete');
      const open = s.counts.total - s.counts.verified - s.counts.deferred - s.counts.claimed;
      return `| ${s.key} ${cell(s.title)} | ${s.ownerKey} | ${STAGE_STATUS_LABELS[s.status]} (revision ${s.revision}) | ${s.counts.verified}/${s.counts.total} | ${s.counts.claimed} | ${s.counts.deferred} | ${open} | ${s.resetSafe ? 'yes' : 'no'} | ${start ? `${start.approvedAt}` : '—'} | ${done ? `${done.approvedAt}` : '—'} | ${s.dependsOn.join(', ') || '—'} |`;
    }),
    '',
    '## Owners',
    '',
    ...w.owners.map((o) => `- **${o.key}**: ${o.title}. Preferred model (from the checklist, not verified): ${o.preferredModel || 'not stated'}. Branch: ${o.branch ? `\`${o.branch}\`` : 'not stated'}.`),
  ];
  const blocked = w.stages.flatMap((s) => s.tasks).filter((t) => t.status === 'blocked');
  const blockers = w.stages.map((s) => [s.key, s.record.find((f) => /^Blockers/.test(f.key))?.value ?? ''] as const).filter(([, v]) => v && !/^None recorded$/i.test(v));
  out.push('', '## Blocked', '');
  if (!blocked.length && !blockers.length) out.push('Nothing is recorded as blocked.');
  for (const t of blocked) out.push(`- ${t.key}: ${cell(t.statusReason || 'no reason recorded')}`);
  for (const [k, v] of blockers) out.push(`- ${k} stage record: ${cell(v)}`);
  const deferred = w.stages.flatMap((s) => s.tasks).filter((t) => t.status === 'deferred');
  if (deferred.length) { out.push('', '## Deferred by the Director (not tested)', ''); for (const t of deferred) out.push(`- ${t.key}: ${cell(t.statusReason)}`); }
  const claimed = w.stages.flatMap((s) => s.tasks).filter((t) => t.status === 'ready_for_verification');
  if (claimed.length) { out.push('', '## Claimed, awaiting verification', ''); for (const t of claimed) out.push(`- ${t.key}: ${cell(t.evidence || 'no evidence given')}`); }
  const last = listImports(db, workflowId).at(-1);
  if (last?.conflicts.length) { out.push('', `## Conflicts from the last import (${last.at})`, ''); for (const c of last.conflicts) out.push(`- ${c.ref} (${c.file}${c.line ? `:${c.line}` : ''}): ${cell(c.message)}`); }
  const notes = listNotes(db, workflowId, { limit: 1000 }).filter((n) => n.kind === 'blocker' || n.kind === 'decision').slice(0, 20);
  if (notes.length) {
    out.push('', '## Recent blockers and decision records in the shared log', '');
    for (const n of notes) out.push(`- ${n.at} ${n.author}${n.authorVerified ? '' : ' (unverified)'} / ${n.stageKey}, ${NOTE_KIND_LABELS[n.kind]}${n.taskKey ? `, ${n.taskKey}` : ''}: ${cell(n.body.slice(0, 300))}`);
  }
  return out.join('\n') + '\n';
}
