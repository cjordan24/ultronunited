// The program view's pure layer: which modules the orb shows and where, how the tree and the flowcharts are laid out, and how the
// inventory is searched. Deterministic: the same graph always gives the same picture, and nothing here calls a model or reads a repository.
import type { ProgramGraph, ProgramNode, Proposal, ScreensView, WorkflowPlan } from '../../shared/schemas.ts';
import type { FieldKey, OrbLink, OrbNode, Topology } from '../orb/topology.ts';

export const CORE = 'program:core';
export const SHOWN = 24; // an orb this size keeps 44px targets apart; the rest of the modules are in the inventory and the tree
const INNER = 9;

export const isTestPath = (path: string) => /\.(test|spec)\.[a-z]+$/.test(path) || /(^|\/)(tests?|__tests__|e2e)\//.test(path);
export const moduleName = (n: { name: string }) => (n.name === '.' ? '(project root)' : n.name);

// Colour is decoration here, by what a folder is for; every module also has its name and its place.
const FIELD_OF: [RegExp, FieldKey][] = [
  [/(^|\/)(tests?|e2e|__tests__|spec)(\/|$)/, 'verify'],
  [/(^|\/)(scripts?|tools?|build|ci|bin)(\/|$)/, 'release'],
  [/(^|\/)(docs?|evidence|data|history|assets?)(\/|$)/, 'memory'],
  [/(^|\/)(shared|core|lib|common|kernel|domain|schemas?|store|types)(\/|$)/, 'plan'],
  [/(^|\/)(server|api|services?|backend|actions)(\/|$)/, 'build'],
];
export const fieldOfModule = (name: string): FieldKey => FIELD_OF.find(([re]) => re.test(name))?.[1] ?? 'govern';

const ALL: FieldKey[] = ['plan', 'build', 'verify', 'release', 'memory', 'govern'];
const weights = (field: FieldKey) => Object.fromEntries(ALL.map((k) => [k, k === field ? 1 : 0])) as Record<FieldKey, number>;

export const importance = (n: ProgramNode) => n.files.length + 3 * (n.dependsOn.length + n.usedBy.length);

// The modules the orb shows: the most connected ones, plus any the user has put in play (selected, open or named by a proposal).
export function shownModules(graph: ProgramGraph, pinned: string[] = []): { shown: ProgramNode[]; hidden: number } {
  const modules = graph.nodes.filter((n) => n.kind === 'module' && n.present);
  const pin = new Set(pinned);
  const ranked = [...modules].sort((a, b) => Number(pin.has(b.key)) - Number(pin.has(a.key)) || importance(b) - importance(a) || a.key.localeCompare(b.key));
  const shown = ranked.slice(0, SHOWN);
  return { shown, hidden: modules.length - shown.length };
}

export interface ProgramTopology { topology: Topology; hidden: number; byKey: Map<string, ProgramNode>; proposed: Set<string> }

// The orb's picture of a program: the project at the core, the most important modules on the inner ring, the rest on the outer one.
export function programTopology(graph: ProgramGraph, projectName: string, pinned: string[] = [], proposedKeys: string[] = []): ProgramTopology {
  const { shown, hidden } = shownModules(graph, pinned);
  const inner = Math.min(INNER, Math.max(1, Math.ceil(shown.length * 0.4)));
  const rings = [shown.slice(0, inner), shown.slice(inner)];
  const byKey = new Map(graph.nodes.map((n) => [n.key, n]));
  const nodes: OrbNode[] = [{ id: CORE, title: projectName, kind: 'core', x: 0, y: 0, weights: weights('plan'), fields: ['plan'] }];
  rings.forEach((ring, r) => {
    const ordered = [...ring].sort((a, b) => a.key.localeCompare(b.key)); // neighbours in the folder tree sit side by side
    ordered.forEach((n, i) => {
      const angle = -Math.PI / 2 + (i / Math.max(1, ordered.length)) * Math.PI * 2 + (r ? Math.PI / Math.max(2, ordered.length) : 0);
      const radius = r === 0 ? 0.5 : 0.84; // the rings are 0.34 apart, so a module on one never lands within a target's width of one on the other
      const field = fieldOfModule(n.name);
      nodes.push({ id: n.key, title: moduleName(n), kind: 'permanent', x: Math.cos(angle) * radius, y: Math.sin(angle) * radius, weights: weights(field), fields: [field] });
    });
  });
  // On the orb a module is named by its last folder; where two would read alike, by the last two. The full name is its accessible name.
  const last = (n: ProgramNode) => n.name.split('/').pop()!;
  const seen = new Map<string, number>();
  for (const n of shown) seen.set(last(n), (seen.get(last(n)) ?? 0) + 1);
  for (const o of nodes) { const m = byKey.get(o.id); if (m) o.title = (seen.get(last(m)) ?? 0) > 1 ? m.name.split('/').slice(-2).join('/') : last(m); }
  const on = new Set(shown.map((n) => n.key));
  const links: OrbLink[] = graph.edges.filter((e) => on.has(e.from) && on.has(e.to)).slice(0, 60)
    .map((e) => ({ from: e.from, to: e.to, basis: 'named' as const, label: `${e.evidence}${e.weight > 1 ? ` (${e.weight} imports in all)` : ''}` }));
  return { topology: { nodes, links }, hidden, byKey, proposed: new Set(proposedKeys) };
}

// ---------- The inventory ----------
export interface Filter { q: string; kind: ProgramNode['kind'] | ''; status: ProgramNode['status'] | '' }
export function searchNodes(nodes: ProgramNode[], f: Filter): ProgramNode[] {
  const words = f.q.toLowerCase().split(/\s+/).filter(Boolean);
  return nodes.filter((n) => {
    if (f.kind && n.kind !== f.kind) return false;
    if (f.status && n.status !== f.status) return false;
    if (!words.length) return true;
    const hay = `${n.name} ${n.key} ${n.files.join(' ')} ${n.purpose} ${n.derivedPurpose} ${n.surface.join(' ')} ${n.issues.map((i) => i.text).join(' ')}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

// ---------- The tree ----------
export const childrenOf = (graph: ProgramGraph, moduleKey: string) => graph.nodes.filter((n) => n.module === moduleKey && n.present)
  .sort((a, b) => ORDER[a.kind] - ORDER[b.kind] || a.name.localeCompare(b.name));
const ORDER = { module: 0, service: 1, ui: 2, function: 3, external: 4 } as const;

// ---------- Flowcharts ----------
export interface Placed<T> { item: T; col: number; row: number }
export interface Flow<T> { cells: Placed<T>[]; cols: number; rows: number; links: { from: number; to: number }[] }

// Longest-path columns, with the edge that would close a circle left out, so a cycle of imports still gives a picture.
export function layers(keys: string[], edges: { from: string; to: string }[]): Map<string, number> {
  const next = new Map(keys.map((k) => [k, [] as string[]]));
  for (const e of edges) if (next.has(e.from) && next.has(e.to) && e.from !== e.to) next.get(e.from)!.push(e.to);
  const state = new Map<string, 0 | 1 | 2>();
  const level = new Map<string, number>();
  const visit = (k: string): number => {
    if (level.has(k)) return level.get(k)!;
    state.set(k, 1);
    let best = 0;
    for (const d of [...next.get(k)!].sort()) {
      if (state.get(d) === 1) continue; // closes a circle
      best = Math.max(best, visit(d) + 1);
    }
    state.set(k, 2);
    level.set(k, best);
    return best;
  };
  for (const k of [...keys].sort()) visit(k);
  return level;
}

// The modules a module depends on, to its left, and the modules that depend on it, to its right.
export function moduleFlow(graph: ProgramGraph, centre: string, limit = 7): Flow<ProgramNode> {
  const by = new Map(graph.nodes.map((n) => [n.key, n]));
  const c = by.get(centre);
  if (!c) return { cells: [], cols: 0, rows: 0, links: [] };
  const weight = (k: string) => graph.edges.filter((e) => (e.from === centre && e.to === k) || (e.to === centre && e.from === k)).reduce((s, e) => s + e.weight, 0);
  const top = (keys: string[]) => keys.filter((k) => by.has(k)).sort((a, b) => weight(b) - weight(a) || a.localeCompare(b)).slice(0, limit);
  const left = top(c.dependsOn);
  const right = top(c.usedBy.filter((k) => !left.includes(k)));
  const cells: Placed<ProgramNode>[] = [
    ...left.map((k, row) => ({ item: by.get(k)!, col: 0, row })),
    { item: c, col: 1, row: Math.floor((Math.max(left.length, right.length, 1) - 1) / 2) },
    ...right.map((k, row) => ({ item: by.get(k)!, col: 2, row })),
  ];
  const at = new Map(cells.map((p, i) => [p.item.key, i]));
  const links = graph.edges.filter((e) => at.has(e.from) && at.has(e.to) && (e.from === centre || e.to === centre)).map((e) => ({ from: at.get(e.to)!, to: at.get(e.from)! }));
  return { cells, cols: 3, rows: Math.max(left.length, right.length, 1), links };
}

// A workflow: one column per step, so tasks in the same column can run together. Links run from what a task waits for to the task.
export function workflowFlow(plan: WorkflowPlan): Flow<WorkflowPlan['tasks'][number]> {
  const rowIn = new Map<number, number>();
  const cells = plan.tasks.map((t) => { const row = rowIn.get(t.level) ?? 0; rowIn.set(t.level, row + 1); return { item: t, col: t.level, row }; });
  const at = new Map(cells.map((p, i) => [p.item.id, i]));
  const links = plan.tasks.flatMap((t) => t.waitsFor.filter((w) => at.has(w)).map((w) => ({ from: at.get(w)!, to: at.get(t.id)! })));
  return { cells, cols: Math.max(1, plan.levels.length), rows: Math.max(1, ...rowIn.values()), links };
}

// ---------- Screens ----------
export const screenId = (name: string) => `~${name}`;
export const pinsOn = (graph: ProgramGraph, name: string) => graph.nodes.filter((n) => n.region?.screen === name && n.present);

// The screen the address means: one named with a ~, the screen a pin is on, else the first screen that has a stored picture.
export function screenOf(id: string, graph: ProgramGraph | null, screens: ScreensView | null): string {
  if (id.startsWith('~')) return id.slice(1);
  const pin = graph?.nodes.find((n) => n.id === id && n.region);
  if (pin) return pin.region!.screen;
  return (screens?.screens.find((s) => s.latest) ?? screens?.screens[0])?.name ?? '';
}

export type StepKey = 'capture' | 'collect' | 'pin' | 'propose' | 'approve' | 'launch';
export interface Step { key: StepKey; label: string; done: boolean }
// Where the user is on the way from a picture to a change. Each step is done only by a stored fact, and the current one is the first that is not.
export function screenSteps(graph: ProgramGraph | null, screens: ScreensView | null, proposals: Proposal[]): { steps: Step[]; current: StepKey } {
  const pins = graph?.nodes.filter((n) => n.region) ?? [];
  const keys = new Set(pins.map((n) => n.key));
  const mine = proposals.filter((p) => p.status !== 'rejected' && p.targets.some((k) => keys.has(k)));
  const stored = screens?.screens.some((s) => s.latest) ?? false;
  const steps: Step[] = [
    { key: 'capture', label: 'Capture', done: !!screens?.manifest || stored || (screens?.onDiskNotCollected ?? 0) > 0 },
    { key: 'collect', label: 'Collect', done: stored && (screens?.onDiskNotCollected ?? 0) === 0 },
    { key: 'pin', label: 'Pin', done: pins.length > 0 },
    { key: 'propose', label: 'Propose', done: mine.length > 0 },
    { key: 'approve', label: 'Approve', done: mine.some((p) => p.status === 'approved' || p.status === 'implemented') },
    { key: 'launch', label: 'Launch', done: mine.some((p) => p.status === 'implemented') },
  ];
  return { steps, current: (steps.find((s) => !s.done) ?? steps[steps.length - 1]).key };
}
