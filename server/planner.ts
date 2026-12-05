// Program intelligence, part two: from what a program is to what should change. Everything here is
// deterministic: fixed rules read the stored program model, and no model is called. A recommendation is
// a candidate with its evidence, never a finding. A proposal changes nothing; only the user's approval
// creates a mission, and only the existing launch and run controls (each with its own confirmation) can
// start any work on it.
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { RESOURCE_PROFILE_DEFS } from '../shared/features.ts';
import { RESOURCE_PROFILES } from '../shared/schemas.ts';
import type { z } from 'zod';
import type { Assignment, AssignmentItem, Outcome, PlannedTask, Proposal, ProposalInput, ProposalKind, ProposalPatch, ProgramGraph, ProgramNode, Recommendation, SectionKey, Workflow, WorkflowPlan } from '../shared/schemas.ts';
import type { DB } from './db.ts';
import { buildTeam } from './factory.ts';
import { HttpError } from './http.ts';
import { COMMON_NAMES, ENTRY_LIKE } from './inventory.ts';
import { overlaps } from './policy.ts';
import { fingerprintsOf, getGraph, isTestFile, markVerified, moduleKeyOf, programFiles, refreshProgram } from './program.ts';
import { resolveRepoRoot } from './scan.ts';
import { screensView } from './screens.ts';
import * as store from './store.ts';

type Row = Record<string, any>;
const now = () => new Date().toISOString();
const sha = (s: string) => createHash('sha1').update(s).digest('hex');
const stemOf = (p: string) => p.split('/').pop()!.replace(/\.[^.]+$/, '');
const unique = <T,>(xs: T[]) => [...new Set(xs)];

// ====================== Recommendations ======================
const GENERIC_EXPORTS = new Set(['default', 'handler', 'render', 'mount', 'create', 'update', 'remove', 'delete', 'init', 'setup', 'load', 'save', 'build', 'parse', 'format', 'clone', 'clean', 'list']);
const GENERIC_LABELS = new Set(['close', 'back', 'save', 'cancel', 'done', 'delete', 'edit', 'more', 'search', 'next', 'previous', 'ok', 'yes', 'no', 'home', 'settings', 'help', 'open', 'add', 'remove', 'new', 'loading', 'error', 'reset', 'apply', 'continue', 'submit', 'copy', 'download', 'export', 'import']);
const PER_CATEGORY = 8;
const LOW_LAYERS = new Set(['shared', 'core', 'lib', 'common', 'utils', 'domain', 'types']);
const HIGH_LAYERS = new Set(['server', 'src', 'app', 'cloud', 'ui', 'pages', 'components', 'client']);
// A layer is read from the folder names: a name such as "shared" or "core" is a lower layer, "server" or "ui" an application layer.
const layerOf = (module: string) => { const seg = module.slice('module:'.length).split('/'); return seg.some((s) => LOW_LAYERS.has(s)) ? 'low' : seg.some((s) => HIGH_LAYERS.has(s)) ? 'high' : ''; };

// Strongly connected groups of modules (Tarjan), so every circle of imports is found, not only direct pairs.
function cycles(nodes: string[], edges: { from: string; to: string }[]): string[][] {
  const next = new Map<string, string[]>(nodes.map((n) => [n, []]));
  for (const e of edges) next.get(e.from)?.push(e.to);
  let index = 0;
  const idx = new Map<string, number>(), low = new Map<string, number>(), on = new Set<string>(), stack: string[] = [], out: string[][] = [];
  const visit = (v: string) => {
    idx.set(v, index); low.set(v, index); index++; stack.push(v); on.add(v);
    for (const w of next.get(v) ?? []) {
      if (!idx.has(w)) { visit(w); low.set(v, Math.min(low.get(v)!, low.get(w)!)); } else if (on.has(w)) low.set(v, Math.min(low.get(v)!, idx.get(w)!));
    }
    if (low.get(v) === idx.get(v)) {
      const group: string[] = [];
      let w: string;
      do { w = stack.pop()!; on.delete(w); group.push(w); } while (w !== v);
      if (group.length > 1) out.push(group.sort());
    }
  };
  for (const n of [...nodes].sort()) if (!idx.has(n)) visit(n);
  return out;
}

export function recommend(db: DB, projectId: string, selected: string[] = []): { recommendations: (Recommendation & { proposalId: string | null })[]; omitted: Record<string, number> } {
  const graph = getGraph(db, projectId);
  const files = programFiles(db, projectId);
  const byKey = new Map(graph.nodes.map((n) => [n.key, n]));
  const chosen = new Set<string>(selected.flatMap((k) => byKey.get(k)?.files ?? []));
  const scoped = selected.length > 0;
  const touches = (paths: string[]) => !scoped || paths.some((p) => chosen.has(p));
  // A rule about whole modules applies only when one of those modules is itself selected.
  const touchesModule = (keys: string[]) => !scoped || keys.some((k) => selected.includes(k));
  // The most specific node a file has, so a recommendation can name something the user can open.
  const keyOfFile = (path: string) => [`ui:${path}`, `service:${path}`].find((k) => byKey.has(k)) ?? graph.nodes.find((n) => n.kind === 'function' && n.files[0] === path)?.key ?? moduleKeyOf(path);
  const out: Recommendation[] = [];
  const push = (r: Omit<Recommendation, 'id'>) => out.push({ ...r, id: sha(`${r.rule}|${[...r.targetKeys].sort().join('|')}`).slice(0, 12) });
  const real = files.filter((f) => !isTestFile(f.path));

  // Redundant: one name exported by several files, and file names that differ only by a suffix such as "old" or "copy".
  const exported = new Map<string, string[]>();
  for (const f of real) for (const s of f.parsed.symbols) exported.set(s.name, [...(exported.get(s.name) ?? []), f.path]);
  for (const [name, where] of exported) {
    if (where.length > 1 && name.length > 4 && !/^[A-Z][A-Z0-9_]+$/.test(name) && !GENERIC_EXPORTS.has(name) && !COMMON_NAMES.has(name.toLowerCase()) && touches(where)) {
      push({ category: 'redundant', rule: 'same-export', title: `“${name}” is exported by ${where.length} files`, evidence: `${where.join(', ')}. They may be unrelated things with the same name; open each before deciding.`, targetKeys: where.map((w) => `fn:${w}#${name}`).filter((k) => byKey.has(k)), suggested: 'consolidate' });
    }
  }
  const simple = (s: string) => s.toLowerCase().replace(/[-_. ]/g, '').replace(/(old|new|copy|backup|bak|legacy|deprecated|v?\d+)$/, '');
  const stems = new Map<string, string[]>();
  for (const f of real) { const k = simple(stemOf(f.path)); if (k.length >= 3 && !COMMON_NAMES.has(k) && !ENTRY_LIKE.test(f.path)) stems.set(k, [...(stems.get(k) ?? []), f.path]); }
  for (const [k, group] of stems) if (group.length > 1 && touches(group)) push({ category: 'redundant', rule: 'similar-name', title: `${group.length} files share the name “${k}”`, evidence: `${group.join(', ')} have the same name once case, separators and suffixes such as “old”, “copy” or a number are ignored.`, targetKeys: group.map(keyOfFile), suggested: 'consolidate' });

  // Unused: a source file nothing imports, that is not an entry point by name or by location.
  let named = '';
  try {
    const root = resolveRepoRoot(store.getProject(db, projectId).path);
    for (const f of ['package.json']) named += readFileSync(join(root, f), 'utf8').slice(0, 200_000);
  } catch { /* not present */ }
  const imported = new Set(graph.nodes.flatMap((n) => (n.kind === 'module' ? [] : n.usedBy.length ? n.files : [])));
  for (const f of real) {
    if (imported.has(f.path) || ENTRY_LIKE.test(f.path) || /^(index|main|app)\./.test(f.path.split('/').pop()!) || named.includes(f.path) || !touches([f.path])) continue;
    const used = graph.nodes.some((n) => n.kind !== 'module' && n.files.includes(f.path) && n.usedBy.length > 0);
    if (!used) push({ category: 'unused', rule: 'no-importer', title: `Nothing imports ${f.path}`, evidence: `No relative import of ${f.path} was found in ${files.length} source files, and package.json does not name it. It may be loaded another way, such as a script tag or a build step.`, targetKeys: [keyOfFile(f.path)], suggested: 'remove' });
  }

  // Architecture: circles of imports between modules, a shared layer importing from an application layer, files that have grown very large.
  const mods = graph.nodes.filter((n) => n.kind === 'module' && !n.files.every(isTestFile));
  const modEdges = graph.edges.filter((e) => mods.some((m) => m.key === e.from) && mods.some((m) => m.key === e.to));
  for (const group of cycles(mods.map((m) => m.key), modEdges)) {
    if (!touchesModule(group)) continue;
    const proof = modEdges.filter((e) => group.includes(e.from) && group.includes(e.to)).slice(0, 4).map((e) => e.evidence);
    push({ category: 'architecture', rule: 'import-cycle', title: `${group.length > 3 ? `${group.slice(0, 3).map((k) => k.slice(7)).join(', ')} and ${group.length - 3} more modules` : group.map((k) => k.slice(7)).join(' and ')} import each other`, evidence: `A circle of imports between ${group.length} modules. For example: ${proof.join('; ')}.`, targetKeys: group, suggested: 'improve' });
  }
  for (const e of modEdges) {
    if (layerOf(e.from) === 'low' && layerOf(e.to) === 'high' && touchesModule([e.from, e.to])) {
      push({ category: 'architecture', rule: 'inverted-layer', title: `${e.from.slice(7)} imports from ${e.to.slice(7)}`, evidence: `${e.evidence} (${e.weight} import${e.weight === 1 ? '' : 's'}). By its name ${e.from.slice(7)} is a lower layer, so it would normally not depend on ${e.to.slice(7)}.`, targetKeys: [e.from, e.to], suggested: 'improve' });
    }
  }
  for (const f of real) {
    if (f.lines >= 600 && f.parsed.symbols.length >= 12 && touches([f.path])) push({ category: 'architecture', rule: 'large-file', title: `${f.path} is ${f.lines} lines with ${f.parsed.symbols.length}+ exports`, evidence: 'A file this size with this many exports may be doing several jobs. A fixed threshold, not a judgement.', targetKeys: [keyOfFile(f.path)], suggested: 'improve' });
  }

  // UI clutter: one screen with very many labelled controls, and a control name repeated across several screens.
  const screens = graph.nodes.filter((n) => n.kind === 'ui' && n.present);
  for (const s of screens) if (s.surface.length >= 14 && touches(s.files)) push({ category: 'ui-clutter', rule: 'crowded-screen', title: `${s.name} shows ${s.surface.length} labelled controls`, evidence: `Found by pattern in ${s.files[0]}: ${s.surface.slice(0, 8).join(', ')}…. Controls built from computed text are not counted.`, targetKeys: [s.key], suggested: 'improve' });
  const labels = new Map<string, { label: string; keys: string[] }>();
  for (const s of screens) for (const l of s.surface) { const k = l.toLowerCase(); if (k.length >= 4 && !GENERIC_LABELS.has(k)) labels.set(k, { label: l, keys: unique([...(labels.get(k)?.keys ?? []), s.key]) }); }
  for (const { label, keys } of labels.values()) {
    if (keys.length >= 3 && touches(keys.flatMap((k) => byKey.get(k)?.files ?? []))) push({ category: 'ui-clutter', rule: 'repeated-control', title: `“${label}” appears on ${keys.length} screens`, evidence: `The same control name is stated in ${keys.map((k) => byKey.get(k)!.files[0]).join(', ')}. It may be one control offered in several places.`, targetKeys: keys, suggested: 'consolidate' });
  }

  // Workflow: the same endpoint requested from several files, each with its own copy of the request.
  const calls = new Map<string, string[]>();
  for (const f of real) for (const c of f.parsed.calls) calls.set(c, [...(calls.get(c) ?? []), f.path]);
  for (const [call, where] of calls) {
    if (where.length >= 3 && touches(where)) push({ category: 'workflow', rule: 'repeated-request', title: `${call} is requested from ${where.length} files`, evidence: `${where.join(', ')} each request it. A shared loader may avoid repeated requests and keep one set of error handling.`, targetKeys: where.map(keyOfFile), suggested: 'consolidate' });
  }

  // The strongest few of each kind, so one noisy rule cannot bury the others. What was left out is counted, not hidden.
  const order = ['architecture', 'ui-clutter', 'redundant', 'workflow', 'unused'];
  const existing = new Map((db.prepare("SELECT id, basis FROM program_proposals WHERE project_id = ? AND basis != '' AND status != 'rejected'").all(projectId) as Row[]).map((r) => [r.basis as string, r.id as string]));
  const omitted: Record<string, number> = {};
  const recommendations = order.flatMap((category) => {
    const all = out.filter((r) => r.category === category && r.targetKeys.length > 0).sort((a, b) => b.targetKeys.length - a.targetKeys.length || a.title.localeCompare(b.title));
    if (all.length > PER_CATEGORY) omitted[category] = all.length - PER_CATEGORY;
    return all.slice(0, PER_CATEGORY).map((r) => ({ ...r, proposalId: existing.get(r.id) ?? null }));
  });
  return { recommendations, omitted };
}

// ====================== Proposals ======================
const toProposal = (r: Row): Proposal => ({
  id: r.id, projectId: r.project_id, kind: r.kind, title: r.title, rationale: r.rationale, targets: JSON.parse(r.targets), files: JSON.parse(r.files), newName: r.new_name,
  priority: r.priority, status: r.status, origin: r.origin, evidence: JSON.parse(r.evidence), basis: r.basis, workflow: r.workflow ? JSON.parse(r.workflow) : null,
  assignmentId: r.assignment_id, approvedAt: r.approved_at, outcome: r.outcome ? JSON.parse(r.outcome) : null, createdAt: r.created_at, updatedAt: r.updated_at,
});
const row = (db: DB, id: string): Row => {
  const r = db.prepare('SELECT * FROM program_proposals WHERE id = ?').get(id) as Row | undefined;
  if (!r) throw new HttpError(404, 'Proposal not found.');
  return r;
};
export const getProposal = (db: DB, id: string) => toProposal(row(db, id));
export const listProposals = (db: DB, projectId: string): Proposal[] => {
  store.getProject(db, projectId);
  return (db.prepare('SELECT * FROM program_proposals WHERE project_id = ? ORDER BY created_at DESC, rowid DESC').all(projectId) as Row[]).map(toProposal);
};
const locked = (r: Row) => { if (r.status === 'approved' || r.status === 'implemented') throw new HttpError(409, 'This proposal was approved. Its mission now holds the work, so the proposal can no longer be changed.'); };

function checkTargets(db: DB, projectId: string, keys: string[]) {
  const have = new Set((db.prepare('SELECT key FROM program_nodes WHERE project_id = ?').all(projectId) as Row[]).map((r) => r.key as string));
  const missing = keys.filter((k) => !have.has(k));
  if (missing.length) throw new HttpError(400, `Not part of this program: ${missing.slice(0, 3).join(', ')}.`);
}

export function createProposal(db: DB, projectId: string, input: z.infer<typeof ProposalInput>): Proposal {
  store.getProject(db, projectId);
  checkTargets(db, projectId, input.targets);
  if (input.basis) {
    const same = db.prepare("SELECT * FROM program_proposals WHERE project_id = ? AND basis = ? AND status != 'rejected'").get(projectId, input.basis) as Row | undefined;
    if (same) return toProposal(same); // the same recommendation is proposed once
  }
  if ((input.kind === 'remove' || input.kind === 'improve') && input.targets.length === 0) throw new HttpError(400, `Choose what to ${input.kind}: a proposal to ${input.kind} needs at least one node.`);
  if (input.kind === 'replace' && (input.targets.length === 0 || !input.newName)) throw new HttpError(400, 'A replacement names what it replaces and what replaces it.');
  if (input.kind === 'consolidate' && input.targets.length < 2) throw new HttpError(400, 'Consolidating takes at least two nodes.');
  if (input.kind === 'add' && !input.newName) throw new HttpError(400, 'Name what is to be added.');
  if (input.kind === 'connect') {
    const kinds = new Map((db.prepare('SELECT key, external FROM program_nodes WHERE project_id = ?').all(projectId) as Row[]).map((r) => [r.key as string, !!r.external]));
    if (!input.targets.some((k) => kinds.get(k))) throw new HttpError(400, 'A connection names the external program it connects to. Add one as an external program first.');
    if (!input.targets.some((k) => kinds.get(k) === false)) throw new HttpError(400, 'A connection also names what in this program sends or receives. Choose at least one item from it.');
  }
  const id = randomUUID();
  const t = now();
  db.prepare(`INSERT INTO program_proposals (id, project_id, kind, title, rationale, targets, files, new_name, priority, origin, evidence, basis, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(id, projectId, input.kind, input.title, input.rationale, JSON.stringify(input.targets), JSON.stringify(input.files), input.newName, input.priority, input.origin, JSON.stringify(input.evidence), input.basis, t, t);
  return getProposal(db, id);
}

function checkWorkflow(w: Workflow): Workflow {
  const ids = w.tasks.map((t) => t.id);
  if (new Set(ids).size !== ids.length) throw new HttpError(400, 'Two tasks have the same id.');
  const titles = new Set<string>();
  const tasks = w.tasks.map((t) => { let title = t.title; for (let n = 2; titles.has(title); n++) title = `${t.title} (${n})`; titles.add(title); return { ...t, title }; });
  for (const t of tasks) if (t.dependsOn.some((d) => !ids.includes(d) || d === t.id)) throw new HttpError(400, `Task ${t.id} waits for a task that does not exist.`);
  // No circle of waits: repeatedly remove tasks whose waits are all removed.
  const left = new Map(tasks.map((t) => [t.id, new Set(t.dependsOn)]));
  for (let moved = true; moved && left.size;) { moved = false; for (const [id, deps] of left) if ([...deps].every((d) => !left.has(d))) { left.delete(id); moved = true; } }
  if (left.size) throw new HttpError(400, `Tasks ${[...left.keys()].join(', ')} wait for each other, so none could start.`);
  return { ...w, tasks };
}

export function updateProposal(db: DB, id: string, patch: z.infer<typeof ProposalPatch>): Proposal {
  const r = row(db, id);
  locked(r);
  const p = toProposal(r);
  const targets = patch.targets ?? p.targets;
  if (patch.targets) checkTargets(db, p.projectId, targets);
  let status = p.status;
  if (patch.rejected === true) status = 'rejected';
  else if (patch.rejected === false || (patch.workflow && status === 'draft')) status = (patch.workflow ?? p.workflow) ? 'planned' : 'draft';
  const workflow = patch.workflow ? checkWorkflow(patch.workflow) : p.workflow;
  db.prepare('UPDATE program_proposals SET kind = ?, title = ?, rationale = ?, targets = ?, files = ?, new_name = ?, priority = ?, status = ?, workflow = ?, updated_at = ? WHERE id = ?')
    .run(patch.kind ?? p.kind, patch.title ?? p.title, patch.rationale ?? p.rationale, JSON.stringify(targets), JSON.stringify(patch.files ?? p.files), patch.newName ?? p.newName, patch.priority ?? p.priority, status, workflow ? JSON.stringify(workflow) : null, now(), id);
  return getProposal(db, id);
}

export function deleteProposal(db: DB, id: string) {
  locked(row(db, id));
  db.prepare('DELETE FROM program_proposals WHERE id = ?').run(id);
}

// ====================== The workflow ======================
const layerWords = (file: string) => (/\.(tsx|jsx|css|scss|html|vue|svelte)$/.test(file) ? ' (user-facing UI)' : /(^|\/)(server|api|backend|services?)\//.test(file) ? ' (server)' : '');
const noun = (n: ProgramNode) => (n.region ? 'pinned area' : ({ module: 'module', function: 'function', ui: 'screen', service: 'service', external: 'external program' })[n.kind]);
const slugOf = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'exchange';
const extOf = (f: string) => /\.[a-z0-9]+$/i.exec(f)?.[0] ?? '.js';
const GENERIC_EXCLUSIONS = ['Any file not listed in a task', 'Adding a dependency, framework or build step', 'Deleting anything the tasks do not name'];
const SMALL = 12; // a module with more files than this must have the files that change named by the user

// A fixed template per kind of change. It names real files from the model and leaves the user to edit it.
// Source files whose own names say they already handle another program (CamPlot: camplot-export.js). Candidates by name only.
const namedFor = (known: Iterable<string>, slug: string) => {
  const words = slug.split('-').filter((w) => w.length >= 4);
  return words.length ? [...known].filter((f) => !isTestFile(f) && /\.(m?[jt]sx?|cjs)$/.test(f) && !/(^|\/)(audits?|docs?|evidence|dist|vendor|originals)\//.test(f) && words.some((w) => f.toLowerCase().includes(w))).slice(0, 6) : [];
};

export function generateWorkflow(db: DB, id: string): { proposal: Proposal; warnings: string[] } {
  const r = row(db, id);
  locked(r);
  const p = toProposal(r);
  const graph = getGraph(db, p.projectId);
  const nodes = p.targets.map((k) => graph.nodes.find((n) => n.key === k)).filter((n): n is ProgramNode => !!n);
  const filesOf = (ns: ProgramNode[]) => unique(ns.flatMap((n) => (n.kind === 'module' && n.files.length > SMALL ? [] : n.files)).filter((f) => !isTestFile(f)));
  const callers = (ns: ProgramNode[]) => unique(ns.flatMap((n) => (n.kind === 'module' ? [] : n.usedBy)).filter((f) => !isTestFile(f)));
  const own = p.files.filter((f) => !isTestFile(f));
  const names = nodes.filter((n) => n.kind !== 'external').map((n) => n.name).join(', ');
  const tasks: { title: string; files: string[]; dependsOn: number[] }[] = [];
  const add = (title: string, files: string[], dependsOn: number[] = []) => { tasks.push({ title, files: unique(files), dependsOn }); return tasks.length; };
  const why = p.rationale ? `: ${p.rationale.replace(/\s+/g, ' ').slice(0, 120)}` : '';
  const warnings: string[] = [];
  const targetFiles = unique([...own, ...filesOf(nodes)]);

  let impl: number[] = [];
  if (p.kind === 'improve') {
    const groups = new Map<string, ProgramNode[]>();
    for (const n of nodes) for (const f of n.kind === 'module' ? own : n.files) groups.set(f, [...(groups.get(f) ?? []), n]);
    if (groups.size === 0 && own.length) for (const f of own) groups.set(f, nodes);
    impl = [...groups].slice(0, 6).map(([f, ns], i) => add(`Improve ${ns.map((n) => `${noun(n)} ${n.name}`).join(', ')} in ${f}${layerWords(f)}${i === 0 ? why || (ns[0].desired ? `: ${ns[0].desired.slice(0, 120)}` : '') : ns[0].desired ? `: ${ns[0].desired.slice(0, 120)}` : ''}`, [f]));
  } else if (p.kind === 'add') {
    // New files get one task that makes the thing. Files that already exist are only connected to it, one task per file.
    const known = new Set(programFiles(db, p.projectId).map((f) => f.path));
    const fresh = unique([...own, ...nodes.filter((n) => n.origin === 'user').flatMap((n) => n.files)].filter((f) => !known.has(f)));
    const made = add(`Add ${p.newName}${fresh.length ? ` in ${fresh.join(', ')}${layerWords(fresh[0])}` : ''}${why}`, fresh);
    impl = [made];
    const existing = unique([...own.filter((f) => known.has(f)), ...nodes.filter((n) => n.kind !== 'module').flatMap((n) => n.files).filter((f) => known.has(f))]).filter((f) => !isTestFile(f));
    for (const f of existing.slice(0, 6)) {
      const here = nodes.filter((n) => n.kind !== 'module' && n.files.includes(f)).map((n) => `${noun(n)} ${n.name}`);
      impl.push(add(`Connect ${p.newName} to ${here.join(', ') || 'the code in this file'} in ${f}${layerWords(f)}`, [f], [made]));
    }
    if (fresh.length === 0) warnings.push('No new file is named, so the task that makes it has nowhere to write. Name the file it goes in.');
  } else if (p.kind === 'connect') {
    // Exchange by files, in both directions, with a program this one cannot read. The first task settles what that program really
    // accepts and gives, so nothing is built on a guess; the code tasks follow it.
    const known = new Set(programFiles(db, p.projectId).map((f) => f.path));
    const ext = nodes.filter((n) => n.kind === 'external');
    const ours = nodes.filter((n) => n.kind !== 'external');
    const extNames = ext.map((n) => n.name).join(', ');
    const slug = slugOf(ext[0]?.name ?? 'exchange');
    const anchor = ours.flatMap((n) => n.files).find((f) => known.has(f) && !isTestFile(f)) ?? 'src/index.js';
    const dir = anchor.includes('/') ? anchor.slice(0, anchor.lastIndexOf('/')) : '.';
    const suffix = extOf(anchor);
    const at = (name: string) => `${dir === '.' ? '' : `${dir}/`}${name}`;
    const modes = new Set(ext.flatMap((n) => n.interfaces.map((i) => i.direction)));
    // The other program's "receive" is what this program must write (an exporter); its "send" is what this program must read (an importer).
    const sends = modes.size === 0 || modes.has('receive') || modes.has('both');
    const receives = modes.size === 0 || modes.has('send') || modes.has('both');
    // Files whose own names say they already handle this program: the work extends them rather than adding a second exporter.
    const already = namedFor(known, slug);
    const code = own.length ? own : already.length ? already : null;
    if (already.length && !own.length) warnings.push(`Files named for ${extNames} already exist: ${already.join(', ')}. The exporter and importer tasks extend them. Read them first; if one already writes what ${extNames} takes in, say so and change only what is missing.`);
    const contract = add(`Write the exchange contract for ${extNames}: each format, which way it goes, the checks on anything received, and what is still unconfirmed`, [`docs/exchange/${slug}.md`]);
    const after: number[] = [];
    // "Send" is what this program gives to the other one, "receive" what it takes from it.
    if (sends) after.push(add(`Add the exporter that writes ${ours.map((n) => n.name).join(', ') || 'this program\'s data'} in the formats ${extNames} accepts`, code ?? [at(`exchange-${slug}-export${suffix}`)], [contract]));
    if (receives) after.push(add(`Add the importer that reads files exported from ${extNames}, checks them, and shows a preview before anything is applied`, code ?? [at(`exchange-${slug}-import${suffix}`)], [contract]));
    const existing = unique(ours.filter((n) => n.kind !== 'module').flatMap((n) => n.files).filter((f) => known.has(f) && !isTestFile(f)));
    for (const f of existing.slice(0, 5)) {
      const here = ours.filter((n) => n.files.includes(f)).map((n) => `${noun(n)} ${n.name}`);
      after.push(add(`Connect the exchange with ${extNames} to ${here.join(', ')} in ${f}${layerWords(f)}`, [f], after.length ? [after[0]] : [contract]));
    }
    impl = after.length ? after : [contract];
    if (ext.some((n) => n.interfaces.length === 0 || n.interfaces.some((i) => i.status !== 'verified'))) warnings.push(`What ${extNames} accepts and gives is assumed, not confirmed from a real exported file. Get a sample export from the program itself before any code is written.`);
  } else if (p.kind === 'remove') {
    const c = callers(nodes);
    const t1 = c.length ? add(`Update every caller of ${names} so nothing depends on it`, c) : 0;
    impl = [add(`Remove ${names} from ${targetFiles.join(', ') || 'the program'}`, targetFiles, t1 ? [t1] : [])];
    if (!c.length) warnings.push('No importer of these files was found, so there is no caller to update. Check this by hand: it may be loaded another way.');
  } else if (p.kind === 'replace') {
    const a = add(`Add ${p.newName}${why}`, own);
    const c = callers(nodes);
    const b = add(`Switch callers from ${names} to ${p.newName}`, c.length ? c : targetFiles, [a]);
    impl = [a, b, add(`Remove ${names} once nothing uses it`, targetFiles, [b])];
  } else {
    const [keep, ...rest] = nodes;
    const a = add(`Choose ${keep?.name ?? 'one'} as the one that stays and merge the behaviour of ${rest.map((n) => n.name).join(', ')} into it${why}`, filesOf(keep ? [keep] : []).concat(own));
    const c = callers(rest);
    const b = add(`Switch callers of ${rest.map((n) => n.name).join(', ')} to ${keep?.name ?? 'the one that stays'}`, c.length ? c : filesOf(rest), [a]);
    impl = [a, b, add(`Remove ${rest.map((n) => n.name).join(', ')} once nothing uses ${rest.length > 1 ? 'them' : 'it'}`, filesOf(rest), [b])];
  }
  if (impl.length === 0) impl = [add(`${p.kind[0].toUpperCase()}${p.kind.slice(1)} ${names || p.newName}${why}`, [])];
  for (const n of nodes.filter((x) => x.region && x.files.length === 0)) warnings.push(`The pin "${n.name}" has no files yet. Open its sheet, choose the files behind it (candidates are listed there) and build the workflow again.`);
  if (tasks.some((t) => t.files.length === 0)) warnings.push('A task has no files yet. Name the files it changes: nothing outside the listed files can be edited.');
  if (nodes.some((n) => n.kind === 'module' && n.files.length > SMALL) && own.length === 0 && p.kind !== 'remove') warnings.push('A whole module is selected. Name the files that change.');

  // Tests: the files that import the nodes, or share their name, and the project's own test command.
  const found = new Map<string, 'import' | 'name'>();
  for (const n of nodes) for (const t of n.tests) found.set(t.file, found.get(t.file) === 'import' ? 'import' : t.by);
  const testFiles = [...found].map(([file, by]) => ({ file, by }));
  // A test-writing task only where tests must be written or may now fail: new behaviour, or an existing test that imports what changes.
  // Otherwise the existing tests are simply run, and no extra agent is needed.
  const importing = testFiles.filter((t) => t.by === 'import').map((t) => t.file);
  const pick = <T,>(xs: T[]) => xs.sort((a, b) => xs.filter((y) => y === b).length - xs.filter((y) => y === a).length)[0];
  const tests_ = programFiles(db, p.projectId).map((f) => f.path).filter(isTestFile);
  const suffix_ = pick(tests_.map((f) => /\.(test|spec)\.[a-z0-9]+$/i.exec(f)?.[0] ?? '').filter(Boolean)) ?? '.test.js';
  const dir_ = pick(tests_.map((f) => f.slice(0, f.lastIndexOf('/'))).filter((d) => d)) ?? 'tests';
  // A new test file named where this project keeps its tests, so a test task never has nothing to write.
  const newTest = `${dir_}/${slugOf(p.kind === 'connect' ? nodes.filter((n) => n.kind === 'external').map((n) => n.name).join(' ') : p.newName || names)}${suffix_}`;
  const project = store.getProject(db, p.projectId);
  const scripts = (project.scan?.commands ?? []).filter((c) => /^(test|test:[\w:-]+|spec|e2e)$/i.test(c.name) && !/bundle|build/i.test(c.name));
  // The script that runs the tests this change touches or adds: "test:<folder>" for the folder they sit in, else the plain "test", else the first.
  const where = [...testFiles.map((t) => t.file), newTest].map((f) => f.split('/')[1]?.replace(/\..*$/, '') ?? '');
  const byFolder = scripts.find((c) => where.some((w) => w && c.name.toLowerCase() === `test:${w.toLowerCase()}`));
  const script = byFolder ?? scripts.find((c) => c.name === 'test') ?? scripts[0];
  const command = script ? (script.name === 'test' ? 'npm test' : `npm run ${script.name}`) : '';
  if (p.kind === 'add' || p.kind === 'replace' || p.kind === 'consolidate') add(`Add tests for ${p.newName || names}`, unique([...importing, newTest]), impl);
  else if (p.kind === 'connect') add(`Add tests for the exchange with ${nodes.filter((n) => n.kind === 'external').map((n) => n.name).join(', ')}, including a round trip with a real exported sample file`, unique([...importing, newTest]), impl);
  else if (importing.length) add(`Update the tests for ${names}`, importing, impl);

  const tests: Workflow['tests'] = command ? [{ command, files: testFiles.map((t) => t.file), reason: testFiles.length ? `Covers ${names || p.newName}: ${testFiles.slice(0, 4).map((t) => `${t.file} (${t.by === 'import' ? 'imports it' : 'name matches'})`).join(', ')}.` : `${names || p.newName} has no test file that imports it or shares its name. This is the project's own test command.` }] : [];
  if (!command) warnings.push('No test command was found in package.json, so no test is named. Add one before approving.');

  const verified = graph.nodes.filter((n) => n.status === 'verified' && n.present && nodes.every((t) => t.module === n.module || t.key === n.module) && !nodes.some((t) => t.key === n.key)).slice(0, 5);
  const pinned = nodes.filter((n) => n.region);
  const dependents = unique(nodes.flatMap((n) => n.usedBy).filter((f) => !isTestFile(f) && !targetFiles.includes(f))).slice(0, 6);
  const workflow: Workflow = {
    tasks: tasks.map((t, i) => ({ id: `t${i + 1}`, title: t.title, files: t.files, dependsOn: t.dependsOn.map((d) => `t${d}`) })),
    protectedFunctionality: [
      ...dependents.map((f) => `What ${f} does today, since it uses ${names || 'the code being changed'}`),
      ...verified.map((n) => `${n.name}: verified (${n.evidence.slice(0, 80) || 'evidence recorded'})`),
    ].slice(0, 10),
    exclusions: [GENERIC_EXCLUSIONS[0], GENERIC_EXCLUSIONS[1], ...(p.kind === 'remove' || p.kind === 'replace' || p.kind === 'consolidate' ? [GENERIC_EXCLUSIONS[2]] : [])],
    tests,
    acceptance: [
      ...(p.kind === 'add' ? [`${p.newName} exists and is reachable from ${names || 'the program'}`] : []),
      ...(p.kind === 'connect' ? ['A file exported from the other program is read, previewed and applied only after the user confirms, with a test that uses a real exported sample', 'What this program writes is read back by the other program without loss, shown by importing it there (the user does this step)', 'The exchange contract file states every format, direction and check, and marks what is not yet confirmed'] : []),
      ...(p.kind === 'remove' || p.kind === 'replace' || p.kind === 'consolidate' ? [`No import of ${names} remains in the program`] : []),
      ...(p.kind === 'improve' && nodes[0]?.desired ? [nodes[0].desired.slice(0, 200)] : []),
      ...pinned.map((n) => `On screen ${n.region!.screen}, the pinned area "${n.name}" looks and behaves as the desired change says, checked by capturing the screens again and looking at it`),
      ...(command ? [`\`${command}\` exits with status 0 and the run is recorded`] : []),
      'Only the files listed in the tasks changed',
    ],
  };
  db.prepare("UPDATE program_proposals SET workflow = ?, status = ?, updated_at = ? WHERE id = ?").run(JSON.stringify(workflow), 'planned', now(), id);
  return { proposal: getProposal(db, id), warnings };
}

// ====================== The plan: team, order and parallel lanes ======================
function virtualMission(p: Proposal, profile: (typeof RESOURCE_PROFILES)[number]): { a: Assignment; sections: Partial<Record<SectionKey, AssignmentItem[]>> } {
  const w = p.workflow!;
  const mine = (xs: string[]): AssignmentItem[] => xs.filter(Boolean).map((text) => ({ text, source: 'user' as const }));
  const byId = new Map(w.tasks.map((t) => [t.id, t]));
  const sections: Partial<Record<SectionKey, AssignmentItem[]>> = {
    explicitObjectives: mine([p.title]), tasks: mine(w.tasks.map((t) => t.title)), relevantFiles: mine(unique(w.tasks.flatMap((t) => t.files))),
    // The standing limits are in the prompt. As a section they would call in the Scope Controller for every change, so only limits the user added are.
    exclusions: mine(w.exclusions.filter((e) => !GENERIC_EXCLUSIONS.includes(e))), protectedFunctionality: mine(w.protectedFunctionality), acceptanceCriteria: mine(w.acceptance),
    dependencies: mine(w.tasks.flatMap((t) => t.dependsOn.map((d) => `${t.title} comes after ${byId.get(d)!.title}`))),
    testingStrategy: mine(w.tests.map((t) => `Run \`${t.command}\`. ${t.reason}`)),
    approvalConditions: mine([...(p.kind === 'remove' || p.kind === 'replace' || p.kind === 'consolidate' ? ['Ask before deleting a file'] : []), 'Ask before adding a dependency', 'Ask before changing a file that no task lists']),
  };
  const a: Assignment = { id: p.id, projectId: p.projectId, title: p.title, originalPrompt: '', structure: { intent: p.rationale || p.title, resourceProfile: profile, sections, suggestions: [] }, state: 'Draft', createdAt: p.createdAt, updatedAt: p.updatedAt };
  return { a, sections };
}

// The smallest profile whose agent limit holds every specialist the tasks call for, so nothing is folded into another agent.
function profileFor(db: DB, p: Proposal): (typeof RESOURCE_PROFILES)[number] {
  const project = store.getProject(db, p.projectId);
  const agents = store.listAgents(db);
  const natural = buildTeam(virtualMission(p, 'thorough').a, project, agents, []).specialists.length;
  return RESOURCE_PROFILE_DEFS.find((d) => d.maxAgents >= natural)?.key ?? 'thorough';
}

export function planOf(db: DB, id: string): WorkflowPlan {
  const p = getProposal(db, id);
  if (!p.workflow) throw new HttpError(409, 'This proposal has no workflow yet. Generate one first.');
  const profile = profileFor(db, p);
  const { a } = virtualMission(p, profile);
  const team = buildTeam(a, store.getProject(db, p.projectId), store.listAgents(db), []);
  const title = (agentId: string) => team.permanent.find((x) => x.agentId === agentId)?.title ?? agentId;
  const agentOf = (taskTitle: string): PlannedTask['agent'] => {
    const s = team.specialists.find((x) => x.taskBoundaries.includes(taskTitle));
    if (s) return { id: s.id, title: s.role, kind: 'specialist' };
    const perm = team.permanent.find((x) => x.reason === `Covers the task "${taskTitle}".`);
    if (perm) return { id: perm.agentId, title: title(perm.agentId), kind: 'permanent' };
    return { id: 'main', title: 'Main Claude Code session', kind: 'main' };
  };

  // A task waits for what it names, for an earlier task that edits the same files, and for an earlier task given to the same agent
  // (one agent is one session, which does its tasks one after another). Everything else can run side by side.
  const tasks: PlannedTask[] = [];
  for (const t of p.workflow.tasks) {
    const agent = agentOf(t.title);
    const waitsFor = unique([...t.dependsOn, ...tasks.filter((e) => overlaps(e.files, t.files) || (agent.kind !== 'main' && e.agent.id === agent.id)).map((e) => e.id)]);
    const level = waitsFor.length ? 1 + Math.max(...waitsFor.map((w) => tasks.find((e) => e.id === w)?.level ?? p.workflow!.tasks.findIndex((x) => x.id === w))) : 0;
    tasks.push({ ...t, agent, level, waitsFor });
  }
  const levels: string[][] = [];
  for (const t of tasks) (levels[t.level] ??= []).push(t.id);
  const warnings = [
    ...(team.uncovered.length ? [`${team.uncovered.length} task${team.uncovered.length === 1 ? ' has' : 's have'} no specialist template, so the main Claude Code session does ${team.uncovered.length === 1 ? 'it' : 'them'}.`] : []),
    ...tasks.filter((t) => t.files.length === 0).map((t) => `${t.id} lists no files, so nothing could be edited for it.`),
    ...(p.workflow.tests.length === 0 ? ['No test command is named.'] : []),
  ];
  return {
    proposalId: id, tasks, levels: levels.map((l) => l ?? []), declined: team.declined, profile, warnings,
    team: [
      ...team.permanent.map((x) => ({ agentId: x.agentId, title: x.title, kind: 'permanent' as const, edits: !store.getAgent(db, x.agentId).readOnly, reason: x.reason, tasks: tasks.filter((t) => t.agent.id === x.agentId).map((t) => t.id), files: [] as string[] })),
      ...team.specialists.map((s) => ({ agentId: s.id, title: s.role, kind: 'specialist' as const, edits: true, reason: s.justification, tasks: tasks.filter((t) => t.agent.id === s.id).map((t) => t.id), files: s.files })),
    ],
  };
}

// ====================== The concise prompt ======================
// Where on screen a change is meant, for a session that cannot see the user's finger: the pinned screen, its place on it, and the
// picture to look at before anything is changed. The commit is the one the user stated when the picture was collected.
function onScreen(db: DB, p: Proposal): string[] {
  const pins = getGraph(db, p.projectId).nodes.filter((n) => n.region && p.targets.includes(n.key));
  if (pins.length === 0) return [];
  const pct = (v: number) => `${Math.round(v * 100)}%`;
  const latest = db.prepare('SELECT source_path, commit_hash FROM screenshots WHERE project_id = ? AND screen = ? ORDER BY collected_at DESC, rowid DESC LIMIT 1');
  const command = screensView(db, p.projectId).manifest?.command;
  return [
    '## On screen',
    pins.map((n) => {
      const r = n.region!;
      const shot = latest.get(p.projectId, r.screen) as Row | undefined;
      return `- **${n.name}**: screen \`${r.screen}\`, ${pct(r.x)} from the left, ${pct(r.y)} from the top, ${pct(r.w)} wide, ${pct(r.h)} tall.${shot ? ` Picture: \`${shot.source_path}\`${shot.commit_hash ? ` (taken at ${String(shot.commit_hash).slice(0, 7)})` : ''}. Look at it before changing anything.` : ' No picture of this screen is stored.'}${n.desired ? `\n  Wanted: ${n.desired.replace(/\s+/g, ' ').slice(0, 300)}` : ''}`;
    }).join('\n'),
    command ? `After the change, capture the screens again with \`${command}\` and look at the pinned area.` : 'After the change, capture the screens again and look at the pinned area.',
  ];
}

export function conciseMarkdown(db: DB, id: string): string {
  const p = getProposal(db, id);
  const plan = planOf(db, id);
  const w = p.workflow!;
  const list = (xs: string[]) => (xs.length ? xs.map((x) => `- ${x}`).join('\n') : '- None.');
  const taskLine = (t: PlannedTask, i: number) => `${i + 1}. **${t.id}** ${t.title}\n   - Who: ${t.agent.kind === 'main' ? 'the main session (no specialist covers it)' : `\`${t.agent.id}\` (${t.agent.title})`}\n   - Files: ${t.files.length ? t.files.map((f) => `\`${f}\``).join(', ') : 'none named yet'}${t.waitsFor.length ? `\n   - After: ${t.waitsFor.join(', ')}` : '\n   - Can start at once'}`;
  return [
    `# ${p.title}`,
    `**Change:** ${p.kind}${p.newName ? ` ${p.newName}` : ''}. ${p.rationale || ''}`.trim(),
    '## Scope',
    `Change only these files:\n${list(unique(w.tasks.flatMap((t) => t.files)).map((f) => `\`${f}\``))}`,
    `Do not:\n${list(w.exclusions)}`,
    ...(w.protectedFunctionality.length ? [`Keep working:\n${list(w.protectedFunctionality)}`] : []),
    ...onScreen(db, p),
    '## Tasks, in order',
    w.tasks.map((t, i) => taskLine(plan.tasks[i], i)).join('\n'),
    '## Tests',
    w.tests.length ? w.tests.map((t) => `- \`${t.command}\`: ${t.reason}`).join('\n') : '- No test command is named. Say so in the report.',
    '## Done when',
    list(w.acceptance),
    '## How to work',
    '- Stay inside the files above. If something else needs to change, stop and say so.',
    `- Team: ${plan.team.length ? plan.team.map((m) => `\`${m.agentId}\``).join(', ') : 'the main session alone'}. Create no other subagent.`,
    '- Do not merge, push or deploy. Report what changed, each test command with its exit status, and anything left undone.',
    '',
  ].join('\n');
}

// ====================== Approval ======================
export function approve(db: DB, id: string): { proposal: Proposal; assignmentId: string; handoffId: string } {
  const r = row(db, id);
  locked(r);
  const p = toProposal(r);
  if (p.status === 'rejected') throw new HttpError(409, 'This proposal was rejected. Restore it before approving.');
  if (!p.workflow || p.workflow.tasks.length === 0) throw new HttpError(409, 'Generate a workflow with at least one task before approving.');
  const plan = planOf(db, id);
  const { sections } = virtualMission(p, plan.profile);
  // The mission is created in one step: the prompt is stored exactly as shown, and every item is the user's, because the user approved it.
  const mission = store.createAssignment(db, { projectId: p.projectId, title: p.title, originalPrompt: conciseMarkdown(db, id) });
  const policyItems = mission.structure.sections.approvalConditions ?? [];
  store.updateAssignment(db, mission.id, { structure: { intent: p.rationale || p.title, resourceProfile: plan.profile, sections: { ...sections, approvalConditions: [...policyItems, ...(sections.approvalConditions ?? [])] }, suggestions: [] } });
  const handoff = store.createHandoff(db, { projectId: p.projectId, assignmentId: mission.id, kind: 'initial', title: `${p.title}: handoff` });
  const baseline = fingerprintsOf(db, p.projectId, unique(p.workflow.tasks.flatMap((t) => t.files)));
  const t = now();
  db.prepare("UPDATE program_proposals SET status = 'approved', assignment_id = ?, approved_at = ?, baseline = ?, updated_at = ? WHERE id = ?").run(mission.id, t, JSON.stringify(baseline), t, id);
  return { proposal: getProposal(db, id), assignmentId: mission.id, handoffId: handoff.id };
}

// ====================== The outcome ======================
// Read from stored records only. A mission is "verified" when a run or session for it ended Completed and a passing test run was
// recorded for it after approval. The inventory changes only when those exist AND the files really changed in the checkout:
// work on a run's branch is not in the program until the user merges it.
export function recordOutcome(db: DB, id: string): Proposal {
  const r = row(db, id);
  const p = toProposal(r);
  if (!p.assignmentId || !p.workflow) throw new HttpError(409, 'Only an approved proposal has an outcome to check.');
  const missing: string[] = [];
  const evidence: string[] = [];
  const runs = db.prepare("SELECT COUNT(*) AS n FROM runs WHERE assignment_id = ? AND status = 'Completed'").get(p.assignmentId) as Row;
  const sessions = db.prepare("SELECT COUNT(*) AS n FROM sessions WHERE assignment_id = ? AND role = 'single' AND status = 'Completed'").get(p.assignmentId) as Row;
  if (runs.n + sessions.n > 0) evidence.push(`${runs.n ? `${runs.n} run${runs.n === 1 ? '' : 's'}` : `${sessions.n} session${sessions.n === 1 ? '' : 's'}`} ended Completed`);
  else missing.push('No run or session for this mission is recorded as Completed.');
  const passing = db.prepare('SELECT command FROM test_runs WHERE assignment_id = ? AND passed = 1 AND at >= ?').all(p.assignmentId, p.approvedAt ?? '') as Row[];
  if (passing.length) evidence.push(`${passing.length} passing test run${passing.length === 1 ? '' : 's'} recorded (${unique(passing.map((x) => x.command)).slice(0, 3).join(', ')})`);
  else missing.push('No passing test run is recorded for this mission since it was approved. Test runs are recorded only where Mission Control\'s hooks are installed.');

  const refreshed = refreshProgram(db, p.projectId);
  void refreshed;
  const files = unique(p.workflow.tasks.flatMap((t) => t.files));
  const before = JSON.parse(r.baseline ?? '{}') as Record<string, string>;
  const after = fingerprintsOf(db, p.projectId, files);
  const changedFiles = files.filter((f) => before[f] !== after[f]);
  const verified = missing.length === 0;
  const merged = changedFiles.length > 0;
  if (verified && !merged) missing.push('Nothing in the listed files has changed in the project\'s own folder yet. Work on a run\'s branch is not in the program until you merge it; then check again.');
  const outcome: Outcome = { checkedAt: now(), verified, merged, evidence, missing, changedFiles };

  let status = p.status;
  if (verified && merged) {
    status = 'implemented';
    const graph = getGraph(db, p.projectId);
    const touched = graph.nodes.filter((n) => n.present && (p.targets.includes(n.key) || n.files.some((f) => changedFiles.includes(f))) && n.kind !== 'module' && (n.origin === 'scan' || n.files.every((f) => after[f] && after[f] !== 'absent')));
    markVerified(db, p.projectId, touched.map((n) => n.key), `${p.title}: ${evidence.join('; ')}. Checked ${outcome.checkedAt.slice(0, 10)}.`);
  }
  db.prepare('UPDATE program_proposals SET outcome = ?, status = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(outcome), status, now(), id);
  return getProposal(db, id);
}

export type { ProgramGraph, ProposalKind };


// ====================== The exchange handoff ======================
// A handoff for the Claude Code session of the program that will carry the connection (not this one). It states the contract as far
// as it is known, what is NOT known, the safety rules for anything received, the tasks and the tests. It names no secret and asks for none.
export function exchangeMarkdown(db: DB, id: string): string {
  const p = getProposal(db, id);
  if (p.kind !== 'connect') throw new HttpError(409, 'Only a connection has an exchange handoff.');
  if (!p.workflow) throw new HttpError(409, 'Build the workflow first.');
  const graph = getGraph(db, p.projectId);
  const project = store.getProject(db, p.projectId);
  const nodes = p.targets.map((k) => graph.nodes.find((n) => n.key === k)).filter((n): n is ProgramNode => !!n);
  const ext = nodes.filter((n) => n.kind === 'external');
  const ours = nodes.filter((n) => n.kind !== 'external');
  const already = ext[0] ? namedFor(programFiles(db, p.projectId).map((f) => f.path), slugOf(ext[0].name)) : [];
  const plan = planOf(db, id);
  const w = p.workflow;
  const list = (xs: string[]) => (xs.length ? xs.map((x) => `- ${x}`).join('\n') : '- None.');
  // Directions are the other program's side: what it takes in (receive) this program writes, what it gives out (send) this program reads.
  const way = { send: 'the other gives it out; this program reads it', receive: 'the other takes it in; this program writes it', both: 'both ways' } as const;
  const unconfirmed = ext.flatMap((e) => (e.interfaces.length ? e.interfaces.filter((i) => i.status !== 'verified').map((i) => `${e.name}: ${i.format} (${way[i.direction]}) is assumed${i.note ? `: ${i.note}` : ''}`) : [`${e.name}: no format is listed at all`]));
  const taskLine = (t: PlannedTask) => `${t.id}. ${t.title}\n   - Files: ${t.files.length ? t.files.map((f) => `\`${f}\``).join(', ') : 'none named yet'}${t.waitsFor.length ? `\n   - After: ${t.waitsFor.join(', ')}` : '\n   - Can start at once'}`;
  return [
    `# Exchange handoff: ${project.name} and ${ext.map((e) => e.name).join(', ')}`,
    `Written by Mission Control for the Claude Code session that works in **${project.name}** (\`${project.path}\`). Mission Control wrote nothing into that repository and ran nothing in it. ${p.rationale ? `Why: ${p.rationale}` : ''}`.trim(),
    '## What this is',
    `Files go back and forth between ${project.name} and ${ext.map((e) => e.name).join(', ')}. **There is no live connection.** The user exports a file from one program and imports it into the other; this program only writes files for the other to read and reads files the other wrote. Nothing here calls the other program, signs in to it, or stores a credential.`,
    '## The other program',
    ext.map((e) => `### ${e.name}\n- Where: ${e.link || 'not given'}\n- What it is for (the user's words): ${e.purpose || 'not given'}\n- Status: ${e.interfaces.length && e.interfaces.every((i) => i.status === 'verified') ? 'every interface confirmed from a real file' : '**nothing confirmed from a real exported file**'}`).join('\n\n'),
    '### Exchange contract so far',
    ext.flatMap((e) => e.interfaces.map((i) => `| ${e.name} | ${i.format} | ${way[i.direction]} | ${i.status === 'verified' ? 'confirmed' : '**assumed**'} | ${i.note || ''} |`)).length
      ? `| Program | Format | Direction | Status | Note |\n| --- | --- | --- | --- | --- |\n${ext.flatMap((e) => e.interfaces.map((i) => `| ${e.name} | ${i.format} | ${way[i.direction]} | ${i.status === 'verified' ? 'confirmed' : '**assumed**'} | ${i.note || ''} |`)).join('\n')}`
      : '_No format is listed. Task t1 must establish them from real files._',
    '### Not yet known: do these before writing code',
    list([...(unconfirmed.length ? [`${unconfirmed.length} of the interfaces above are assumed, taken from the program's public pages or from what the user remembers, and not from a file it produced.`] : []), 'The exact structure, version and encoding of every file above, read from a **real export made by the user** from the other program. Ask the user for one. Do not infer it from the program\'s website or from this table.', 'Whether the other program accepts each file when imported, which only the user can try.']),
    `## This program's side`,
    ...(already.length ? [`Files already named for ${ext.map((e) => e.name).join(', ')}, found by name: ${already.map((f) => `\`${f}\``).join(', ')}. Read them first. The exporter and importer tasks below extend them; if one already writes what the other program takes in, say so and change only what is missing.`] : []),
    list(ours.map((n) => `${n.kind === 'module' ? 'Module' : n.kind} \`${n.name}\`${n.files.length && n.kind !== 'module' ? ` in \`${n.files[0]}\`` : ''}${n.purpose ? `: ${n.purpose}` : ''}${n.desired ? ` (wanted: ${n.desired})` : ''}${n.tests.length ? `. Tests that touch it: ${n.tests.slice(0, 3).map((t) => `\`${t.file}\``).join(', ')}` : ''}`)),
    '## Rules for anything that comes from the other program',
    list([
      'Treat every received file as untrusted data. Never execute it, never render it as HTML, and show its text as text.',
      'Check size and type first, parse against the contract, drop fields the contract does not name, and refuse a file that does not fit rather than guessing.',
      'Show a preview of exactly what would change, and apply nothing until the user confirms. Use this project\'s own preview-then-confirm convention if it has one.',
      'Keep the received file byte for byte, with where it came from, its name, a hash of it and the time, so any result can be traced to it.',
      'Never store, ask for or log a password, token or login for the other program. The user does the import and export steps in that program themselves.',
      'Version the contract. A file with an unknown version is refused with a message that says so.',
    ]),
    '## Tasks, in order',
    plan.tasks.map(taskLine).join('\n'),
    '## Scope',
    `Change only:\n${list(unique(w.tasks.flatMap((t) => t.files)).map((f) => `\`${f}\``))}\n\nNames and places for files that do not exist yet are suggestions taken from this project's own layout. Move them if the project has a better home, and say so in the report.`,
    `Do not:\n${list(w.exclusions)}`,
    ...(w.protectedFunctionality.length ? [`Keep working:\n${list(w.protectedFunctionality)}`] : []),
    '## Tests',
    w.tests.length ? w.tests.map((t) => `- \`${t.command}\`: ${t.reason}`).join('\n') : '- No test command was found. Say so, and name how the exchange was checked.',
    '- A round-trip test that uses a **real exported sample** the user supplies, kept as a fixture. Without one, say the exchange is untested rather than writing a made-up sample and calling it verified.',
    '## Done when',
    list(w.acceptance),
    '## Working agreements',
    list(['Stay inside the files above. Anything else needs the user\'s say-so.', 'Do not merge, push or deploy.', 'Finish with: what changed, each test command and its exit status, which interfaces are now confirmed and which are still assumed.']),
    '',
  ].join('\n\n').replace(/\n{3,}/g, '\n\n');
}
