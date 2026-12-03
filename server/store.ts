// All persistence. Rows are snake_case in SQLite and camelCase everywhere else.
import { randomUUID } from 'node:crypto';
import type { z } from 'zod';
import {
  AssignmentStructure, GeneratedAgent, HANDOFF_TEMPLATES, Settings, WRITE_TOOLS,
  type AgentDefinition, type AgentPatch, type Analysis, type AnalysisOutput, type Assignment, type AssignmentInput, type AssignmentPatch,
  type AuditEntry, type Handoff, type HandoffInput, type HandoffPatch,
  type Policy, type PolicyInput, type PolicyPatch, type PrepassResult, type Project, type ProjectPatch, type ScopeRequest, type ScopeRequestInput,
  type SectionKey, type SettingsPatch, type TokenUsage,
} from '../shared/schemas.ts';
import { PERMANENT_AGENTS } from './agents.ts';
import type { DB } from './db.ts';
import { HttpError } from './http.ts';
import { fileExistsInRepo, resolveRepoRoot, scanRepo } from './scan.ts';

const now = () => new Date().toISOString();
type Row = Record<string, any>;

function found<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new HttpError(404, `${what} not found.`);
  return value;
}

// Builds "col = ?" pairs from a patch, using an explicit column map so no client key reaches SQL.
function applyPatch(db: DB, table: string, id: string, patch: Row, columns: Record<string, string>) {
  const keys = Object.keys(patch).filter((k) => k in columns && patch[k] !== undefined);
  if (keys.length === 0) return;
  const sets = keys.map((k) => `${columns[k]} = ?`).concat('updated_at = ?').join(', ');
  const values = keys.map((k) => (typeof patch[k] === 'boolean' ? Number(patch[k]) : typeof patch[k] === 'object' ? JSON.stringify(patch[k]) : patch[k]));
  db.prepare(`UPDATE ${table} SET ${sets} WHERE id = ?`).run(...values, now(), id);
}

// ---------- Projects ----------
const toProject = (r: Row): Project => ({
  id: r.id, name: r.name, path: r.path,
  architectureSummary: r.architecture_summary, designConventions: r.design_conventions,
  knownFailures: r.known_failures, activePhase: r.active_phase, screenshotDir: r.screenshot_dir,
  scan: r.scan ? JSON.parse(r.scan) : null,
  createdAt: r.created_at, updatedAt: r.updated_at, lastOpenedAt: r.last_opened_at,
});

export function listProjects(db: DB): Project[] {
  return db.prepare('SELECT * FROM projects ORDER BY COALESCE(last_opened_at, created_at) DESC').all().map((r) => toProject(r as Row));
}

export function getProject(db: DB, id: string): Project {
  return toProject(found(db.prepare('SELECT * FROM projects WHERE id = ?').get(id) as Row | undefined, 'Project'));
}

export function createProject(db: DB, input: { name: string; path: string }): Project {
  const root = resolveRepoRoot(input.path);
  if (db.prepare('SELECT 1 FROM projects WHERE path = ?').get(root)) throw new HttpError(409, 'That repository is already registered.');
  const id = randomUUID();
  const t = now();
  db.prepare('INSERT INTO projects (id, name, path, scan, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(id, input.name, root, JSON.stringify(scanRepo(root)), t, t);
  return getProject(db, id);
}

export function updateProject(db: DB, id: string, patch: z.infer<typeof ProjectPatch>): Project {
  getProject(db, id);
  applyPatch(db, 'projects', id, patch, {
    name: 'name', architectureSummary: 'architecture_summary', designConventions: 'design_conventions',
    knownFailures: 'known_failures', activePhase: 'active_phase', screenshotDir: 'screenshot_dir',
  });
  return getProject(db, id);
}

export function openProject(db: DB, id: string): Project {
  getProject(db, id);
  db.prepare('UPDATE projects SET last_opened_at = ? WHERE id = ?').run(now(), id);
  return getProject(db, id);
}

export function rescanProject(db: DB, id: string): Project {
  const project = getProject(db, id);
  const root = resolveRepoRoot(project.path); // fails clearly if the repository has moved
  db.prepare('UPDATE projects SET scan = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(scanRepo(root)), now(), id);
  return getProject(db, id);
}

export function deleteProject(db: DB, id: string) {
  getProject(db, id);
  db.prepare('DELETE FROM projects WHERE id = ?').run(id); // removes the registration only; the repository is untouched
}

// ---------- Policies ----------
const toPolicy = (r: Row): Policy => ({
  id: r.id, scope: r.scope, projectId: r.project_id, title: r.title, rule: r.rule, detail: r.detail,
  category: r.category, enabled: !!r.enabled, builtin: !!r.builtin, updatedAt: r.updated_at,
});

export function listPolicies(db: DB, projectId: string | null): Policy[] {
  const rows = projectId
    ? db.prepare(`SELECT * FROM policies WHERE project_id = ? ORDER BY updated_at`).all(projectId)
    : db.prepare(`SELECT * FROM policies WHERE scope = 'global' ORDER BY sort_order`).all();
  return rows.map((r) => toPolicy(r as Row));
}

const getPolicy = (db: DB, id: string) => toPolicy(found(db.prepare('SELECT * FROM policies WHERE id = ?').get(id) as Row | undefined, 'Policy'));

export function createPolicy(db: DB, input: z.infer<typeof PolicyInput>): Policy {
  getProject(db, input.projectId);
  const id = randomUUID();
  db.prepare(`INSERT INTO policies (id, scope, project_id, title, rule, detail, category, updated_at) VALUES (?, 'project', ?, ?, ?, ?, ?, ?)`)
    .run(id, input.projectId, input.title, input.rule, input.detail, input.category, now());
  return getPolicy(db, id);
}

export function updatePolicy(db: DB, id: string, patch: z.infer<typeof PolicyPatch>): Policy {
  getPolicy(db, id);
  applyPatch(db, 'policies', id, patch, { title: 'title', rule: 'rule', detail: 'detail', category: 'category', enabled: 'enabled' });
  return getPolicy(db, id);
}

export function deletePolicy(db: DB, id: string) {
  if (getPolicy(db, id).builtin) throw new HttpError(400, 'Constitution rules cannot be deleted. Disable the rule instead.');
  db.prepare('DELETE FROM policies WHERE id = ?').run(id);
}

// Enabled rules that apply to a project: the global constitution followed by its own rules.
export function activePolicies(db: DB, projectId: string | null): Policy[] {
  return [...listPolicies(db, null), ...(projectId ? listPolicies(db, projectId) : [])].filter((p) => p.enabled);
}

// ---------- Assignments ----------
const toAssignment = (r: Row): Assignment => ({
  id: r.id, projectId: r.project_id, title: r.title, originalPrompt: r.original_prompt,
  structure: AssignmentStructure.parse(JSON.parse(r.structure)), state: r.state,
  createdAt: r.created_at, updatedAt: r.updated_at,
});

export function listAssignments(db: DB): Assignment[] {
  return db.prepare('SELECT * FROM assignments ORDER BY created_at DESC').all().map((r) => toAssignment(r as Row));
}

export function getAssignment(db: DB, id: string): Assignment {
  return toAssignment(found(db.prepare('SELECT * FROM assignments WHERE id = ?').get(id) as Row | undefined, 'Assignment'));
}

// `verified` is computed here from the filesystem and never trusted from the client.
function verifyFiles(db: DB, projectId: string | null, structure: AssignmentStructure): AssignmentStructure {
  const root = projectId ? getProject(db, projectId).path : null;
  const sections = { ...structure.sections };
  for (const key of Object.keys(sections) as SectionKey[]) {
    sections[key] = sections[key]!.map(({ text, source, scopeRequestId }) => ({
      text, source,
      ...(key === 'relevantFiles' ? { verified: root ? fileExistsInRepo(root, text) : false } : {}),
      ...(scopeRequestId ? { scopeRequestId } : {}),
    }));
  }
  return { ...structure, sections };
}

export function createAssignment(db: DB, input: z.infer<typeof AssignmentInput>): Assignment {
  if (input.projectId) getProject(db, input.projectId);
  // The only pre-filled content in Phase 1 is deterministic: approval rules copied from the active policies,
  // tagged as Mission Control's so they are never mistaken for something the user wrote.
  const approvals = activePolicies(db, input.projectId)
    .filter((p) => p.category === 'approval')
    .map((p) => ({ text: p.rule, source: 'mission-control' as const }));
  const structure = AssignmentStructure.parse({ sections: { approvalConditions: approvals } });
  const id = randomUUID();
  const t = now();
  db.prepare('INSERT INTO assignments (id, project_id, title, original_prompt, structure, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(id, input.projectId, input.title, input.originalPrompt, JSON.stringify(structure), t, t);
  return getAssignment(db, id);
}

export function updateAssignment(db: DB, id: string, patch: z.infer<typeof AssignmentPatch>): Assignment {
  const current = getAssignment(db, id);
  let structure = patch.structure && verifyFiles(db, current.projectId, patch.structure);
  if (structure) {
    // A scope-request reference is only kept if that request was really approved for this assignment.
    const approved = new Set(listScopeRequests(db, id).filter((r) => r.status === 'approved').map((r) => r.id));
    const sections = { ...structure.sections };
    for (const key of Object.keys(sections) as SectionKey[]) {
      sections[key] = sections[key]!.map(({ scopeRequestId, ...item }) => (scopeRequestId && approved.has(scopeRequestId) ? { ...item, scopeRequestId } : item));
    }
    structure = { ...structure, sections };
  }
  applyPatch(db, 'assignments', id, { title: patch.title, structure }, { title: 'title', structure: 'structure' });
  return getAssignment(db, id);
}

export function deleteAssignment(db: DB, id: string) {
  getAssignment(db, id);
  db.prepare('DELETE FROM assignments WHERE id = ?').run(id);
}

// ---------- Handoffs ----------
const toHandoff = (r: Row): Handoff => ({
  id: r.id, projectId: r.project_id, assignmentId: r.assignment_id, kind: r.kind, title: r.title,
  sections: JSON.parse(r.sections), createdAt: r.created_at, updatedAt: r.updated_at,
});

export function listHandoffs(db: DB): Handoff[] {
  return db.prepare('SELECT * FROM handoffs ORDER BY created_at DESC').all().map((r) => toHandoff(r as Row));
}

export function getHandoff(db: DB, id: string): Handoff {
  return toHandoff(found(db.prepare('SELECT * FROM handoffs WHERE id = ?').get(id) as Row | undefined, 'Handoff'));
}

// `evidence` is what stored hook and session records say about a mission, keyed by handoff section; it is only passed for a final handoff.
export function createHandoff(db: DB, input: z.infer<typeof HandoffInput>, evidence?: Record<string, string>): Handoff {
  getProject(db, input.projectId);
  const sections: Record<string, string> = Object.fromEntries(HANDOFF_TEMPLATES[input.kind].map((s) => [s.key, '']));

  // Copy what the linked assignment already records. Sections with no recorded source stay empty.
  if (input.assignmentId) {
    const a = getAssignment(db, input.assignmentId);
    const list = (...keys: SectionKey[]) =>
      keys.flatMap((k) => a.structure.sections[k] ?? []).map((i) => `- ${i.text}${i.source === 'mission-control' ? ' (Mission Control recommendation)' : ''}`).join('\n');
    sections.objectives = [a.structure.intent, list('explicitObjectives')].filter(Boolean).join('\n\n');
    if (input.kind === 'initial') {
      sections.scope = list('affectedAreas', 'relevantFiles');
      sections.exclusions = list('exclusions', 'protectedFunctionality');
      sections.plan = list('tasks', 'requiredSpecialists', 'dependencies');
      sections.testing = list('testingStrategy');
      sections.acceptance = list('acceptanceCriteria', 'visualEvidence');
      sections.approvals = list('approvalConditions');
    }    if (input.kind === 'final' && evidence) {
      for (const [key, value] of Object.entries(evidence)) if (key in sections) sections[key] = value;
    }
  }
  const id = randomUUID();
  const t = now();
  db.prepare('INSERT INTO handoffs (id, project_id, assignment_id, kind, title, sections, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, input.projectId, input.assignmentId, input.kind, input.title, JSON.stringify(sections), t, t);
  return getHandoff(db, id);
}

export function updateHandoff(db: DB, id: string, patch: z.infer<typeof HandoffPatch>): Handoff {
  const current = getHandoff(db, id);
  let sections: Record<string, string> | undefined;
  if (patch.sections) {
    const allowed = new Set<string>(HANDOFF_TEMPLATES[current.kind].map((s) => s.key));
    sections = { ...current.sections };
    for (const [k, v] of Object.entries(patch.sections)) if (allowed.has(k)) sections[k] = v;
  }
  applyPatch(db, 'handoffs', id, { title: patch.title, sections }, { title: 'title', sections: 'sections' });
  return getHandoff(db, id);
}

export function deleteHandoff(db: DB, id: string) {
  getHandoff(db, id);
  db.prepare('DELETE FROM handoffs WHERE id = ?').run(id);
}


// ====================== Phase 2 ======================

// ---------- Settings ----------
export function getSettings(db: DB): Settings {
  const rows = db.prepare('SELECT key, value FROM settings').all() as { key: string; value: string }[];
  return Settings.parse(Object.fromEntries(rows.map((r) => [r.key, JSON.parse(r.value)])));
}

export function updateSettings(db: DB, patch: z.infer<typeof SettingsPatch>): Settings {
  const upsert = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
  for (const [key, value] of Object.entries(patch)) if (value !== undefined) upsert.run(key, JSON.stringify(value));
  return getSettings(db);
}

// ---------- Analyses ----------
const toAnalysis = (r: Row): Analysis => ({
  id: r.id, assignmentId: r.assignment_id, kind: r.kind, model: r.model, status: r.status, error: r.error,
  prepass: JSON.parse(r.prepass), output: r.output ? JSON.parse(r.output) : null, usage: r.usage ? JSON.parse(r.usage) : null,
  costUsd: r.cost_usd, added: r.added, createdAt: r.created_at,
});

export function listAnalyses(db: DB, assignmentId: string): Analysis[] {
  getAssignment(db, assignmentId);
  return db.prepare('SELECT * FROM analyses WHERE assignment_id = ? ORDER BY created_at DESC, rowid DESC').all(assignmentId).map((r) => toAnalysis(r as Row));
}

export function recordAnalysis(db: DB, a: {
  assignmentId: string; kind: Analysis['kind']; model: string | null; status: Analysis['status']; error: string | null;
  prepass: PrepassResult; output: AnalysisOutput | null; usage: TokenUsage | null; costUsd: number | null; added: number;
}): Analysis {
  const id = randomUUID();
  db.prepare('INSERT INTO analyses (id, assignment_id, kind, model, status, error, prepass, output, usage, cost_usd, added, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, a.assignmentId, a.kind, a.model, a.status, a.error, JSON.stringify(a.prepass), a.output && JSON.stringify(a.output), a.usage && JSON.stringify(a.usage), a.costUsd, a.added, now());
  return toAnalysis(db.prepare('SELECT * FROM analyses WHERE id = ?').get(id) as Row);
}

// Adds analysis findings to an assignment. Everything arrives tagged `mission-control`; only the
// user's Accept turns an item into a requirement. Text already present in a section is not repeated.
export function mergeRecommendations(db: DB, id: string, found: Partial<Record<SectionKey, string[]>>, suggestions: string[]): number {
  const current = getAssignment(db, id);
  const sections = { ...current.structure.sections };
  const clean = (t: string) => t.trim().slice(0, 2000);
  let added = 0;
  for (const [key, texts] of Object.entries(found) as [SectionKey, string[]][]) {
    const items = [...(sections[key] ?? [])];
    const seen = new Set(items.map((i) => i.text.toLowerCase()));
    for (const text of texts.map(clean)) {
      if (!text || seen.has(text.toLowerCase()) || items.length >= 100) continue;
      seen.add(text.toLowerCase());
      items.push({ text, source: 'mission-control' });
      added++;
    }
    sections[key] = items;
  }
  const allSuggestions = [...current.structure.suggestions];
  for (const text of suggestions.map(clean)) {
    if (text && !allSuggestions.some((s) => s.toLowerCase() === text.toLowerCase()) && allSuggestions.length < 100) allSuggestions.push(text);
  }
  const structure = verifyFiles(db, current.projectId, { ...current.structure, sections, suggestions: allSuggestions });
  applyPatch(db, 'assignments', id, { structure }, { structure: 'structure' });
  return added;
}

// ---------- Scope-change requests ----------
const toScopeRequest = (r: Row): ScopeRequest => ({
  id: r.id, assignmentId: r.assignment_id, description: r.description, reason: r.reason, estimatedCost: r.estimated_cost,
  section: r.section, status: r.status, origin: r.origin, createdAt: r.created_at, decidedAt: r.decided_at,
});

export function listScopeRequests(db: DB, assignmentId: string): ScopeRequest[] {
  return db.prepare('SELECT * FROM scope_requests WHERE assignment_id = ? ORDER BY created_at, rowid').all(assignmentId).map((r) => toScopeRequest(r as Row));
}

const getScopeRequest = (db: DB, id: string) => toScopeRequest(found(db.prepare('SELECT * FROM scope_requests WHERE id = ?').get(id) as Row | undefined, 'Scope-change request'));

export function createScopeRequest(db: DB, assignmentId: string, input: z.infer<typeof ScopeRequestInput>, origin: ScopeRequest['origin'] = 'user'): ScopeRequest {
  getAssignment(db, assignmentId);
  const id = randomUUID();
  db.prepare('INSERT INTO scope_requests (id, assignment_id, description, reason, estimated_cost, section, origin, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, assignmentId, input.description, input.reason, input.estimatedCost, input.section, origin, now());
  return getScopeRequest(db, id);
}

// Approval appends the work to the assignment as a user item that points back at the request.
// The original prompt is not touched. A decision is final.
export function decideScopeRequest(db: DB, id: string, decision: 'approved' | 'declined'): ScopeRequest {
  const request = getScopeRequest(db, id);
  if (request.status !== 'open') throw new HttpError(409, `This request was already ${request.status}.`);
  db.transaction(() => {
    db.prepare('UPDATE scope_requests SET status = ?, decided_at = ? WHERE id = ?').run(decision, now(), id);
    if (decision === 'approved') {
      const a = getAssignment(db, request.assignmentId);
      const items = [...(a.structure.sections[request.section] ?? []), { text: request.description, source: 'user' as const, scopeRequestId: id }];
      const structure = verifyFiles(db, a.projectId, { ...a.structure, sections: { ...a.structure.sections, [request.section]: items } });
      applyPatch(db, 'assignments', a.id, { structure }, { structure: 'structure' });
    }
  })();
  return getScopeRequest(db, id);
}

// ---------- Permanent agents (editable) ----------
export function listAgents(db: DB): (AgentDefinition & { edited: boolean })[] {
  return (db.prepare('SELECT * FROM agents ORDER BY sort_order').all() as Row[]).map((r) => ({ ...JSON.parse(r.definition), edited: !!r.edited }));
}

export function getAgent(db: DB, id: string): AgentDefinition & { edited: boolean } {
  return found(listAgents(db).find((a) => a.id === id), 'Agent');
}

export function updateAgent(db: DB, id: string, patch: z.infer<typeof AgentPatch>): AgentDefinition {
  const { edited: _edited, ...current } = getAgent(db, id);
  const next: AgentDefinition = { ...current, ...patch };
  // Supervisors review and report. They can never hold a tool that changes project files.
  const forbidden = next.readOnly ? next.tools.filter((t) => (WRITE_TOOLS as readonly string[]).includes(t)) : [];
  if (forbidden.length) throw new HttpError(400, `${next.title} is a supervisor and cannot be given ${forbidden.join(' or ')}.`);
  db.prepare('UPDATE agents SET definition = ?, edited = 1, updated_at = ? WHERE id = ?').run(JSON.stringify(next), now(), id);
  return getAgent(db, id);
}

export function resetAgent(db: DB, id: string): AgentDefinition {
  getAgent(db, id);
  const original = found(PERMANENT_AGENTS.find((a) => a.id === id), 'Built-in definition');
  db.prepare('UPDATE agents SET definition = ?, edited = 0, updated_at = ? WHERE id = ?').run(JSON.stringify(original), now(), id);
  return getAgent(db, id);
}

// ---------- Model-generated specialists ----------
export function listGeneratedAgents(db: DB, assignmentId: string): GeneratedAgent[] {
  return (db.prepare('SELECT definition FROM generated_agents WHERE assignment_id = ? ORDER BY created_at, rowid').all(assignmentId) as Row[]).map((r) => GeneratedAgent.parse(JSON.parse(r.definition)));
}

export function saveGeneratedAgent(db: DB, assignmentId: string, agent: GeneratedAgent) {
  db.prepare('INSERT INTO generated_agents (id, assignment_id, definition, created_at) VALUES (?, ?, ?, ?)').run(agent.id, assignmentId, JSON.stringify(agent), now());
}

export function deleteGeneratedAgent(db: DB, assignmentId: string, agentId: string) {
  const done = db.prepare('DELETE FROM generated_agents WHERE id = ? AND assignment_id = ?').run(agentId, assignmentId);
  if (done.changes === 0) throw new HttpError(404, 'Specialist not found.');
}

// ---------- Audit log ----------
export function audit(db: DB, actor: AuditEntry['actor'], action: string, targetId: string | null) {
  db.prepare('INSERT INTO audit_log (at, actor, action, target_id) VALUES (?, ?, ?, ?)').run(now(), actor, action, targetId);
}

export function listAudit(db: DB, limit = 200): AuditEntry[] {
  return (db.prepare('SELECT * FROM audit_log ORDER BY id DESC LIMIT ?').all(limit) as Row[]).map((r) => ({ id: r.id, at: r.at, actor: r.actor, action: r.action, targetId: r.target_id }));
}
