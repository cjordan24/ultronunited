// All persistence. Rows are snake_case in SQLite and camelCase everywhere else.
import { randomUUID } from 'node:crypto';
import type { z } from 'zod';
import {
  AssignmentStructure, HANDOFF_TEMPLATES,
  type Assignment, type AssignmentInput, type AssignmentPatch, type Handoff, type HandoffInput, type HandoffPatch,
  type Policy, type PolicyInput, type PolicyPatch, type Project, type ProjectPatch, type SectionKey,
} from '../shared/schemas.ts';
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
  knownFailures: r.known_failures, activePhase: r.active_phase,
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
    knownFailures: 'known_failures', activePhase: 'active_phase',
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
    sections[key] = sections[key]!.map(({ text, source }) =>
      key === 'relevantFiles' ? { text, source, verified: root ? fileExistsInRepo(root, text) : false } : { text, source });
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
  const structure = patch.structure && verifyFiles(db, current.projectId, patch.structure);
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

export function createHandoff(db: DB, input: z.infer<typeof HandoffInput>): Handoff {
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

