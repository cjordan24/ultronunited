// The execution supervisor. Starts one headless Claude Code session for a mission, in the project's
// folder, only when the user launches it; reads the session's event stream; and stops the session
// when a limit is reached. The session's output is untrusted data: only the fields named in
// `interpret` are read, nothing in it is executed, and file contents and command output are never
// stored. Event fields follow the stream Claude Code 2.1.335 printed on 2026-12-03 with
// `--output-format stream-json --verbose`.
import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import type { z } from 'zod';
import { SESSION_MODEL_IDS, type AnalysisModelId, type Assignment, type LaunchInput, type LaunchPlan, type Project, type Session, type SessionEvent, type SessionStatus, type SessionTokens } from '../shared/schemas.ts';
import { teamFor } from './analysis.ts';
import type { DB } from './db.ts';
import { deploymentInstructions } from './factory.ts';
import { HttpError } from './http.ts';
import { activeInstall, isStale } from './install.ts';
import { assignmentMarkdown } from './render.ts';
import * as store from './store.ts';

export const BLOCK_LIMIT = 5; // hook records in one session before it is stopped
const EVENT_LIMIT = 5000; // events stored per session
const LINE_LIMIT = 8_000_000; // one event line; a longer one is skipped, not buffered without bound
const EDIT_TOOLS = ['Edit', 'Write', 'NotebookEdit'];
const SUBAGENT_TOOLS = ['Task', 'Agent'];

type Row = Record<string, any>;
const now = () => new Date().toISOString();
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

// ---------- Reading one event line ----------
export interface Draft { kind: SessionEvent['kind']; tool?: string; toolUseId?: string; target?: string; text?: string; parent?: string | null }
export interface Interpreted {
  events: Draft[];
  init?: { claudeSessionId: string; version: string; model: string };
  usage?: { messageId: string; tokens: Omit<SessionTokens, 'final'> };
  results?: { toolUseId: string; isError: boolean }[];
  spawned?: { toolUseId: string; agent: string }[];
  // The model named by the API's own reply to the main session (not a subagent's). Claude Code's opening event
  // names the model it was asked for, which is not proof the model answered (M5, 2026-12-11).
  answeredBy?: string;
  result?: { isError: boolean; subtype: string; costUsd: number | null; numTurns: number | null; text: string; tokens: Omit<SessionTokens, 'final'>; denials: { tool: string; target: string }[] };
}

// What a tool call was aimed at: a path inside the project (shown relative), the start of a
// command, or a short label. The content being written is deliberately not among these fields.
function targetOf(input: unknown, root: string): string {
  const i = (input && typeof input === 'object' ? input : {}) as Row;
  const path = str(i.file_path ?? i.notebook_path ?? i.path, 1000);
  if (path) {
    const rel = isAbsolute(path) ? relative(root, path) : path;
    return (rel && !rel.startsWith('..') && !isAbsolute(rel) ? rel : path).slice(0, 500);
  }
  if (typeof i.subagent_type === 'string') return `${str(i.subagent_type, 100)}${i.description ? `: ${str(i.description, 300)}` : ''}`;
  return str(i.command ?? i.pattern ?? i.url ?? i.query ?? i.description, 500);
}

const tokensOf = (u: unknown): Omit<SessionTokens, 'final'> => {
  const usage = (u && typeof u === 'object' ? u : {}) as Row;
  return { input: num(usage.input_tokens), output: num(usage.output_tokens), cacheRead: num(usage.cache_read_input_tokens), cacheCreation: num(usage.cache_creation_input_tokens) };
};

export function interpret(raw: unknown, root: string): Interpreted {
  const e = (raw && typeof raw === 'object' ? raw : {}) as Row;
  const out: Interpreted = { events: [] };
  const parent = typeof e.parent_tool_use_id === 'string' ? e.parent_tool_use_id : null;
  const content: Row[] = Array.isArray(e.message?.content) ? e.message.content.filter((c: unknown) => c && typeof c === 'object') : [];

  if (e.type === 'system' && e.subtype === 'init') {
    out.init = { claudeSessionId: str(e.session_id, 100), version: str(e.claude_code_version, 40), model: str(e.model, 100) };
    out.events.push({ kind: 'started', text: `Claude Code ${out.init.version || 'of an unreported version'} started with the model ${out.init.model || 'it did not name'}.` });
  } else if (e.type === 'assistant') {
    if (typeof e.message?.id === 'string') out.usage = { messageId: e.message.id.slice(0, 100), tokens: tokensOf(e.message.usage) };
    if (!parent && typeof e.message?.model === 'string' && e.message.model) out.answeredBy = str(e.message.model, 100);
    for (const c of content) {
      if (c.type === 'text' && typeof c.text === 'string' && c.text.trim()) out.events.push({ kind: 'text', text: c.text.slice(0, 2000), parent });
      if (c.type === 'tool_use' && typeof c.name === 'string' && typeof c.id === 'string') {
        const tool = c.name.slice(0, 100);
        const subagent = SUBAGENT_TOOLS.includes(tool) && typeof c.input?.subagent_type === 'string' ? c.input.subagent_type.slice(0, 100) : null;
        if (subagent) (out.spawned ??= []).push({ toolUseId: c.id, agent: subagent });
        out.events.push({ kind: subagent ? 'agent' : 'tool', tool, toolUseId: c.id.slice(0, 100), target: targetOf(c.input, root), parent });
      }
    }
  } else if (e.type === 'user') {
    for (const c of content) if (c.type === 'tool_result' && typeof c.tool_use_id === 'string') (out.results ??= []).push({ toolUseId: c.tool_use_id, isError: c.is_error === true });
  } else if (e.type === 'result') {
    const denials = (Array.isArray(e.permission_denials) ? e.permission_denials : []).slice(0, 100)
      .map((d: Row) => ({ tool: str(d?.tool_name, 100), target: targetOf(d?.tool_input, root) }));
    out.result = {
      isError: e.is_error === true, subtype: str(e.subtype, 100), costUsd: typeof e.total_cost_usd === 'number' ? e.total_cost_usd : null,
      numTurns: typeof e.num_turns === 'number' ? e.num_turns : null, text: str(e.result, 4000), tokens: tokensOf(e.usage), denials,
    };
  }
  return out;
}

// ---------- What a launch would send ----------
export const profileModel = (a: Assignment): AnalysisModelId => (a.structure.resourceProfile === 'economy' ? 'claude-haiku-5-5' : 'claude-sonnet-5-5');
export const userItems = (a: Assignment, key: 'approvalConditions') => (a.structure.sections[key] ?? []).filter((i) => i.source === 'user').map((i) => i.text);

// The project's own test scripts, in the forms a session would type them. Nothing else is pre-approved.
export function allowedCommands(project: Project | null): string[] {
  const names = (project?.scan?.commands ?? []).map((c) => c.name).filter((n) => /test|spec|e2e/i.test(n) && /^[\w:.-]{1,80}$/.test(n));
  return names.flatMap((n) => (n === 'test' ? ['npm test', 'npm run test'] : [`npm run ${n}`]));
}

function sessionPrompt(db: DB, a: Assignment, project: Project | null): string {
  const { team } = teamFor(db, a.id);
  const parts = [assignmentMarkdown(a, project, store.activePolicies(db, a.projectId), store.listScopeRequests(db, a.id))];
  if (team.permanent.length + team.specialists.length > 0) parts.push(deploymentInstructions(team, a.title));
  parts.push([
    '## How to work in this session',
    'This session was started by CodeStar Mission Control for the assignment above. Carry it out and nothing else.',
    '- Change only the files the assignment lists as relevant. Hooks check every edit and shell command; if one is blocked, do not try another way. Continue with in-scope work or stop and report.',
    '- Nobody is available to answer questions during this session. If you need a decision, stop and say what you need.',
    '- Finish with a short report: what you changed, each test command you ran with its exit status, and anything left undone.',
  ].join('\n'));
  return parts.join('\n\n');
}

// No fallback model and no permission-skipping flag is ever added here. `effort` is passed only when given (M3).
export function argsFor(model: string, mode: string, budgetUsd: number, allowed: string[], effort?: string | null): string[] {
  const args = ['-p', '--output-format', 'stream-json', '--verbose', '--model', model, '--permission-mode', mode, '--max-budget-usd', String(budgetUsd)];
  if (effort) args.push('--effort', effort);
  if (mode !== 'plan' && allowed.length) args.push('--allowedTools', ...allowed.flatMap((c) => [`Bash(${c})`, `Bash(${c} *)`]));
  return args;
}
export const isSessionModel = (model: string) => (SESSION_MODEL_IDS as readonly string[]).includes(model);

const toSession = (db: DB, r: Row): Session => ({
  id: r.id, projectId: r.project_id, assignmentId: r.assignment_id, status: r.status, model: r.model, permissionMode: r.permission_mode,
  budgetUsd: r.budget_usd, maxMinutes: r.max_minutes, maxAgents: r.max_agents, blockLimit: r.block_limit,
  claudeSessionId: r.claude_session_id, claudeVersion: r.claude_version, startedAt: r.started_at, endedAt: r.ended_at, exitStatus: r.exit_status,
  endReason: r.end_reason, costUsd: r.cost_usd, durationMs: r.duration_ms, numTurns: r.num_turns, tokens: r.tokens ? JSON.parse(r.tokens) : null,
  resultText: r.result_text, denials: JSON.parse(r.denials), agentsLaunched: JSON.parse(r.agents),
  eventCount: (db.prepare('SELECT COUNT(*) AS n FROM session_events WHERE session_id = ?').get(r.id) as Row).n,
  blockedCount: blockedDuring(db, r),
  role: r.role, unitId: r.unit_id, folder: r.root, reportedModel: r.reported_model ?? null, effort: r.effort ?? null,
});
// A session in a run's worktree counts only what its own install's hooks recorded, so units running side by side do not count against each other.
const blockedDuring = (db: DB, r: Row): number => (r.install_id
  ? db.prepare('SELECT COUNT(*) AS n FROM blocked_actions WHERE install_id = ? AND at >= ? AND at <= ?').get(r.install_id, r.started_at, r.ended_at ?? '9999') as Row
  : db.prepare('SELECT COUNT(*) AS n FROM blocked_actions WHERE assignment_id = ? AND at >= ? AND at <= ?').get(r.assignment_id, r.started_at, r.ended_at ?? '9999') as Row).n;
const toEvent = (r: Row): SessionEvent => ({ seq: r.seq, at: r.at, kind: r.kind, tool: r.tool, target: r.target, agent: r.agent, text: r.text, isError: r.is_error === null ? null : !!r.is_error });

function sessionRow(db: DB, id: string): Row {
  const row = db.prepare('SELECT * FROM sessions WHERE id = ?').get(id) as Row | undefined;
  if (!row) throw new HttpError(404, 'Session not found.');
  return row;
}

export const getSession = (db: DB, id: string) => toSession(db, sessionRow(db, id));
export function listSessions(db: DB, where: { assignmentId?: string; projectId?: string | null }): Session[] {
  const rows = where.assignmentId
    ? db.prepare('SELECT * FROM sessions WHERE assignment_id = ? ORDER BY started_at DESC, rowid DESC LIMIT 50').all(where.assignmentId)
    : where.projectId
      ? db.prepare('SELECT * FROM sessions WHERE project_id = ? ORDER BY started_at DESC, rowid DESC LIMIT 50').all(where.projectId)
      : db.prepare('SELECT * FROM sessions ORDER BY started_at DESC, rowid DESC LIMIT 50').all();
  return (rows as Row[]).map((r) => toSession(db, r));
}
export function listEvents(db: DB, id: string, after: number): SessionEvent[] {
  sessionRow(db, id);
  return (db.prepare('SELECT * FROM session_events WHERE session_id = ? AND seq > ? ORDER BY seq LIMIT 1000').all(id, after) as Row[]).map(toEvent);
}
export const runningIn = (db: DB, where: { projectId?: string; assignmentId?: string }) =>
  !!(where.assignmentId
    ? db.prepare(`SELECT 1 FROM sessions WHERE assignment_id = ? AND status = 'Running'`).get(where.assignmentId)
    : db.prepare(`SELECT 1 FROM sessions WHERE project_id = ? AND status = 'Running'`).get(where.projectId));

export function launchPlan(db: DB, claudeBin: string, assignmentId: string): LaunchPlan {
  const a = store.getAssignment(db, assignmentId);
  const project = a.projectId ? store.getProject(db, a.projectId) : null;
  const { team } = teamFor(db, assignmentId);
  const problems: string[] = [];
  if (!project) problems.push('This mission has no project, so there is nowhere to run a session.');
  else if (!existsSync(project.path)) problems.push('The project folder no longer exists at its registered path.');
  else {
    const active = activeInstall(db, project.id);
    if (active?.assignmentId !== assignmentId) problems.push('Enforcement for this mission is not installed in the project. A session is only launched under the mission\'s hooks: install them first.');
    else if (isStale(db, active.id)) problems.push('The installed agent files are out of date. Update the installed files first.');
    if (runningIn(db, { projectId: project.id })) problems.push('A session is already running in this project. One session runs at a time.');
    else if (db.prepare(`SELECT 1 FROM runs WHERE project_id = ? AND status = 'Running'`).get(project.id)) problems.push('An orchestrated run is in progress in this project. Wait for it to end, or stop it.');
  }
  if (store.listScopeRequests(db, assignmentId).some((r) => r.status === 'open')) problems.push('A scope decision is waiting for you. Decide it before launching.');
  const allowed = allowedCommands(project);
  const defaults = { model: profileModel(a), permissionMode: 'acceptEdits' as const, budgetUsd: 2, maxMinutes: 30 };
  return {
    assignmentId, projectPath: project?.path ?? null, problems, prompt: sessionPrompt(db, a, project),
    command: [claudeBin, ...argsFor(defaults.model, defaults.permissionMode, defaults.budgetUsd, allowed)],
    defaults, maxAgents: team.maxAgents, blockLimit: BLOCK_LIMIT, allowedCommands: allowed, approvalConditions: userItems(a, 'approvalConditions'),
  };
}

// ---------- The supervisor ----------
interface Live {
  child: ChildProcess;
  seq: number;
  startedMs: number;
  agentOf: Map<string, string>; // subagent tool call → subagent name
  usage: Map<string, Omit<SessionTokens, 'final'>>; // per model message, last report wins
  agents: Set<string>;
  result: Interpreted['result'] | null;
  stopping: { status: SessionStatus; reason: string } | null;
  stderr: string;
  killTimer?: NodeJS.Timeout;
  single: boolean; // a Phase 5 session: the mission's state follows it. A run sets the mission's state itself.
  ownLimit: boolean; // its own time limit applies: a Phase 5 session, or a stage unit (M3), which runs on its own clock
  onEnd?: (session: Session) => void;
}

// What the orchestrator hands over to start one session of a run. Everything here was decided by
// the run the user confirmed; `start` adds no permission the launch of a single session lacks.
export interface StartSpec {
  assignmentId: string; projectId: string; root: string; installId: string; unitId: string; role: 'unit' | 'verify';
  prompt: string; model: string; permissionMode: 'acceptEdits' | 'plan'; budgetUsd: number; maxMinutes: number; maxAgents: number;
  allowed: string[]; env?: Record<string, string>; onEnd: (session: Session) => void;
  effort?: string | null; // (M3) passed as --effort
  ownTimeLimit?: boolean; // (M3) a stage unit: held to its own maxMinutes, since units of a stage run start at different times
}

export interface Supervisor {
  claudeBin: string;
  launch(assignmentId: string, input: z.infer<typeof LaunchInput>): Session;
  start(spec: StartSpec): Session; // one session of an orchestrated run, in its worktree
  stop(sessionId: string): Session;
  halt(sessionId: string, status: SessionStatus, reason: string): void; // no-op when the session is not running
  shutdown(): void;
}

export function createSupervisor(db: DB, options: { claudeBin?: string; minuteMs?: number } = {}): Supervisor {
  // A bare name is looked up on PATH. A relative path means relative to where Mission Control runs, not to the project the session starts in.
  const named = options.claudeBin ?? process.env.MC_CLAUDE_BIN ?? 'claude';
  const claudeBin = named.includes('/') ? resolve(named) : named;
  const minuteMs = options.minuteMs ?? 60_000;
  const live = new Map<string, Live>();
  let closed = false;

  const setMission = (assignmentId: string, state: string) => db.prepare('UPDATE assignments SET state = ?, updated_at = ? WHERE id = ?').run(state, now(), assignmentId);

  // A session still marked Running when the database opens belonged to a Mission Control that has since stopped.
  for (const r of db.prepare(`SELECT id, assignment_id FROM sessions WHERE status = 'Running'`).all() as Row[]) {
    db.prepare(`UPDATE sessions SET status = 'Failed', ended_at = ?, end_reason = ? WHERE id = ?`).run(now(), 'Mission Control stopped while this session was running, so how it ended was not observed.', r.id);
    setMission(r.assignment_id, 'Failed');
  }

  function add(id: string, s: Live, d: Draft) {
    if (s.seq >= EVENT_LIMIT) return;
    s.seq++;
    const agent = d.parent ? s.agentOf.get(d.parent) ?? 'a subagent' : null;
    const text = s.seq === EVENT_LIMIT ? `The limit of ${EVENT_LIMIT} stored events was reached. Later events were read for limits and totals but are not listed.` : d.text ?? '';
    try {
      db.prepare('INSERT INTO session_events (session_id, seq, at, kind, tool, tool_use_id, target, agent, text, is_error) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)')
        .run(id, s.seq, now(), s.seq === EVENT_LIMIT ? 'notice' : d.kind, d.tool ?? null, d.toolUseId ?? null, d.target ?? '', agent, text);
    } catch { /* the session's record was removed while it ran */ }
  }

  function halt(id: string, s: Live, status: SessionStatus, reason: string) {
    if (s.stopping) return;
    s.stopping = { status, reason };
    add(id, s, { kind: 'notice', text: reason });
    s.child.kill('SIGTERM');
    s.killTimer = setTimeout(() => s.child.kill('SIGKILL'), 5000);
    s.killTimer.unref();
  }

  function checkLimits(id: string, s: Live) {
    if (s.stopping) return;
    const row = db.prepare('SELECT * FROM sessions WHERE id = ?').get(id) as Row | undefined;
    if (!row) return halt(id, s, 'Cancelled', 'Stopped by Mission Control: the session\'s record was removed.');
    // A session of a run is held to the run's time limit by the orchestrator, which stops every unit together.
    if (s.ownLimit && Date.now() - s.startedMs > row.max_minutes * minuteMs) return halt(id, s, 'Blocked', `Stopped by Mission Control: the time limit of ${row.max_minutes} minute${row.max_minutes === 1 ? '' : 's'} was reached.`);
    if (s.agents.size > row.max_agents) return halt(id, s, 'Blocked', `Stopped by Mission Control: the session started ${s.agents.size} different subagents and the mission's resource profile allows ${row.max_agents}.`);
    const blocked = blockedDuring(db, row);
    if (blocked >= row.block_limit) return halt(id, s, 'Blocked', `Stopped by Mission Control: hooks blocked or detected ${blocked} actions in this session, which is the limit. Review them and any scope decisions before launching again.`);
  }

  function onLine(id: string, s: Live, root: string, line: string) {
    let raw: unknown;
    try { raw = JSON.parse(line); } catch { return; } // not an event; nothing is guessed from it
    const r = interpret(raw, root);
    if (r.init) db.prepare('UPDATE sessions SET claude_session_id = ?, claude_version = ? WHERE id = ?').run(r.init.claudeSessionId || null, r.init.version || null, id);
    if (r.answeredBy) db.prepare('UPDATE sessions SET reported_model = COALESCE(reported_model, ?) WHERE id = ?').run(r.answeredBy, id);
    for (const sp of r.spawned ?? []) { s.agentOf.set(sp.toolUseId, sp.agent); s.agents.add(sp.agent); }
    for (const d of r.events) add(id, s, d);
    for (const res of r.results ?? []) db.prepare('UPDATE session_events SET is_error = ? WHERE session_id = ? AND tool_use_id = ?').run(res.isError ? 1 : 0, id, res.toolUseId);
    if (r.usage) {
      s.usage.set(r.usage.messageId, r.usage.tokens);
      const sum = { input: 0, output: 0, cacheRead: 0, cacheCreation: 0, final: false };
      for (const t of s.usage.values()) { sum.input += t.input; sum.output += t.output; sum.cacheRead += t.cacheRead; sum.cacheCreation += t.cacheCreation; }
      db.prepare('UPDATE sessions SET tokens = ? WHERE id = ?').run(JSON.stringify(sum), id);
    }
    if (r.spawned) db.prepare('UPDATE sessions SET agents = ? WHERE id = ?').run(JSON.stringify([...s.agents]), id);
    if (r.result) s.result = r.result;
    checkLimits(id, s);
  }

  function finish(id: string, s: Live, assignmentId: string, code: number | null, failure?: string) {
    if (!live.delete(id)) return;
    clearTimeout(s.killTimer);
    const r = s.result;
    let status: SessionStatus;
    let reason: string;
    if (s.stopping) ({ status, reason } = s.stopping);
    else if (failure) { status = 'Failed'; reason = failure; }
    else if (r && !r.isError && code === 0) { status = 'Completed'; reason = 'The session reported that it finished.'; }
    else if (r && /budget/i.test(r.subtype)) { status = 'Blocked'; reason = 'Claude Code stopped the session at its spending limit.'; }
    else if (r) { status = 'Failed'; reason = `The session ended with an error${r.subtype && r.subtype !== 'success' ? ` (${r.subtype})` : ''}.${r.text.trim() ? ` Claude Code said: ${r.text.trim().slice(0, 300)}` : ''}`; }
    else { status = 'Failed'; reason = `Claude Code exited${code === null ? '' : ` with status ${code}`} without a closing report.${s.stderr.trim() ? ` It printed: ${s.stderr.trim().slice(0, 500)}` : ''}`; }
    add(id, s, { kind: 'ended', text: reason });
    db.prepare(`UPDATE sessions SET status = ?, ended_at = ?, exit_status = ?, end_reason = ?, duration_ms = ?, cost_usd = ?, num_turns = ?, result_text = ?, denials = ?,
                tokens = COALESCE(?, tokens) WHERE id = ?`)
      .run(status, now(), code, reason, Date.now() - s.startedMs, r?.costUsd ?? null, r?.numTurns ?? null, r?.text ?? '', JSON.stringify(r?.denials ?? []),
        r ? JSON.stringify({ ...r.tokens, final: true }) : null, id);
    if (s.single) setMission(assignmentId, status);
    store.audit(db, 'mission-control', `session ended (${status})`, id);
    if (s.onEnd) { try { s.onEnd(getSession(db, id)); } catch (err) { console.error(err); } }
  }

  // Starts the program for a session whose record already exists, and reads what it prints.
  function run(id: string, assignmentId: string, root: string, args: string[], prompt: string, extra: { single: boolean; ownLimit: boolean; env?: Record<string, string>; onEnd?: (session: Session) => void }) {
    // No shell: the program and each argument are passed as they are. The prompt goes in on standard input.
    const child = spawn(claudeBin, args, { cwd: root, stdio: ['pipe', 'pipe', 'pipe'], env: extra.env ? { ...process.env, ...extra.env } : process.env });
    const s: Live = { child, seq: 0, startedMs: Date.now(), agentOf: new Map(), usage: new Map(), agents: new Set(), result: null, stopping: null, stderr: '', single: extra.single, ownLimit: extra.ownLimit, onEnd: extra.onEnd };
    live.set(id, s);

    let buffer = '';
    let skipping = false;
    child.stdout!.setEncoding('utf8');
    child.stdout!.on('data', (chunk: string) => {
      buffer += chunk;
      for (let at = buffer.indexOf('\n'); at >= 0; at = buffer.indexOf('\n')) {
        const line = buffer.slice(0, at);
        buffer = buffer.slice(at + 1);
        if (skipping) { skipping = false; continue; }
        if (line.trim()) onLine(id, s, root, line);
      }
      if (buffer.length > LINE_LIMIT) { buffer = ''; skipping = true; add(id, s, { kind: 'notice', text: 'One event was larger than 8 MB and was skipped.' }); }
    });
    child.stderr!.setEncoding('utf8');
    child.stderr!.on('data', (chunk: string) => { if (s.stderr.length < 4000) s.stderr += chunk; });
    child.stdin!.on('error', () => { /* the program exited before reading its prompt; `close` reports it */ });
    child.stdin!.end(prompt);
    child.on('error', (err: NodeJS.ErrnoException) => finish(id, s, assignmentId, null,
      err.code === 'ENOENT' ? `Claude Code was not found (looked for "${claudeBin}"). Install it, or set MC_CLAUDE_BIN to its path.` : `Claude Code could not be started: ${String(err.message).slice(0, 300)}`));
    child.on('close', (code) => {
      if (!live.has(id)) return; // already closed off by a shutdown
      if (buffer.trim() && !skipping) onLine(id, s, root, buffer);
      finish(id, s, assignmentId, code);
    });
  }

  const timer = setInterval(() => { for (const [id, s] of live) checkLimits(id, s); }, 500);
  timer.unref();

  return {
    claudeBin,
    launch(assignmentId, input) {
      if (closed) throw new HttpError(503, 'Mission Control is shutting down.');
      const plan = launchPlan(db, claudeBin, assignmentId);
      if (plan.problems.length) throw new HttpError(409, plan.problems.join(' '));
      const a = store.getAssignment(db, assignmentId);
      const project = store.getProject(db, a.projectId!);
      const model = input.model ?? plan.defaults.model;
      if (!isSessionModel(model)) throw new HttpError(400, 'Unknown model.');
      const id = randomUUID();
      const startedAt = now();
      db.prepare(`INSERT INTO sessions (id, project_id, assignment_id, status, model, permission_mode, budget_usd, max_minutes, max_agents, block_limit, started_at)
                  VALUES (?, ?, ?, 'Running', ?, ?, ?, ?, ?, ?, ?)`)
        .run(id, project.id, assignmentId, model, input.permissionMode, input.budgetUsd, input.maxMinutes, plan.maxAgents, BLOCK_LIMIT, startedAt);
      setMission(assignmentId, 'Running');

      run(id, assignmentId, project.path, argsFor(model, input.permissionMode, input.budgetUsd, plan.allowedCommands), plan.prompt, { single: true, ownLimit: true });
      return getSession(db, id);
    },
    start(spec) {
      if (closed) throw new HttpError(503, 'Mission Control is shutting down.');
      if (!isSessionModel(spec.model)) throw new HttpError(400, 'Unknown model.');
      const id = randomUUID();
      db.prepare(`INSERT INTO sessions (id, project_id, assignment_id, status, model, permission_mode, budget_usd, max_minutes, max_agents, block_limit, started_at, root, install_id, unit_id, role, effort)
                  VALUES (?, ?, ?, 'Running', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(id, spec.projectId, spec.assignmentId, spec.model, spec.permissionMode, spec.budgetUsd, spec.maxMinutes, spec.maxAgents, BLOCK_LIMIT, now(), spec.root, spec.installId, spec.unitId, spec.role, spec.effort ?? null);
      run(id, spec.assignmentId, spec.root, argsFor(spec.model, spec.permissionMode, spec.budgetUsd, spec.allowed, spec.effort), spec.prompt, { single: false, ownLimit: !!spec.ownTimeLimit, env: spec.env, onEnd: spec.onEnd });
      return getSession(db, id);
    },
    halt(sessionId, status, reason) {
      const s = live.get(sessionId);
      if (s) halt(sessionId, s, status, reason);
    },
    stop(sessionId) {
      const row = sessionRow(db, sessionId);
      const s = live.get(sessionId);
      if (row.status !== 'Running' || !s) throw new HttpError(409, 'This session is not running.');
      halt(sessionId, s, 'Cancelled', 'Stopped by you.');
      return getSession(db, sessionId);
    },
    shutdown() {
      closed = true;
      clearInterval(timer);
      for (const [id, s] of live) {
        const row = db.prepare('SELECT assignment_id FROM sessions WHERE id = ?').get(id) as Row | undefined;
        s.stopping = { status: 'Cancelled', reason: 'Stopped because Mission Control was shut down.' };
        s.child.kill('SIGTERM');
        if (row) finish(id, s, row.assignment_id, null);
      }
    },
  };
}

// ---------- What sessions add to a final handoff ----------
// The model as far as it is known: what the session's opening event named, or the configured one marked unverified (M3).
export const modelText = (s: Session) => !s.reportedModel ? `model ${s.model} (configured; the session did not report one, so unverified)`
  : s.reportedModel === s.model ? `model ${s.model} (reported by the session)` : `model ${s.model} configured, but the session reported ${s.reportedModel}`;
export function sessionEvidence(db: DB, assignmentId: string): { resources: string; changedFiles: string; agents: string; deviations: string } {
  const sessions = (db.prepare('SELECT * FROM sessions WHERE assignment_id = ? ORDER BY started_at, rowid').all(assignmentId) as Row[]).map((r) => toSession(db, r));
  const mark = '(from a session record)';
  const resources = sessions.map((s) => {
    const t = s.tokens;
    return `- Session started ${s.startedAt}${s.role === 'unit' ? ' (a unit of an orchestrated run)' : s.role === 'verify' ? ' (a read-only review in an orchestrated run)' : ''}: ${s.status}, ${modelText(s)}`
      + (s.durationMs === null ? '' : `, ${Math.round(s.durationMs / 1000)} s`)
      + (s.numTurns === null ? '' : `, ${s.numTurns} turns`)
      + (s.costUsd === null ? ', no cost reported' : `, $${s.costUsd.toFixed(4)} reported by Claude Code against a limit of $${s.budgetUsd.toFixed(2)}`)
      + (t ? `, ${t.input + t.cacheRead + t.cacheCreation} input and ${t.output} output tokens${t.final ? '' : ' counted before it ended'}` : '')
      + ` ${mark}`;
  }).join('\n');
  const files = db.prepare(`SELECT DISTINCT e.target FROM session_events e JOIN sessions s ON s.id = e.session_id
                            WHERE s.assignment_id = ? AND e.kind = 'tool' AND e.tool IN (${EDIT_TOOLS.map(() => '?').join(',')}) AND e.is_error = 0 AND e.target <> '' ORDER BY e.target`).all(assignmentId, ...EDIT_TOOLS) as Row[];
  const changedFiles = files.map((f) => `- \`${f.target}\` (an edit a session reported as done; changes made by shell commands are not listed) ${mark}`).join('\n');
  const agents = sessions.flatMap((s) => s.agentsLaunched.map((a) => `- \`${a}\` was started in the session of ${s.startedAt} ${mark}`)).join('\n');
  const deviations = sessions.filter((s) => s.status !== 'Completed' && s.status !== 'Running')
    .map((s) => `- The session of ${s.startedAt} ended as ${s.status}: ${s.endReason} ${mark}`).join('\n');
  return { resources, changedFiles, agents, deviations };
}
