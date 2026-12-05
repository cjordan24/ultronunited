// The program view's pure layer: which modules the orb shows and where, the layers of a flowchart, the workflow's columns and the
// inventory search. No server, no model: the same graph must always give the same picture.
import { describe, expect, it } from 'vitest';
import type { ProgramGraph, ProgramNode, WorkflowPlan } from '../../shared/schemas.ts';
import { layers, moduleFlow, pinsOn, programTopology, screenId, screenOf, screenSteps, searchNodes, SHOWN, shownModules, workflowFlow } from '../../src/program/model.ts';

const node = (over: Partial<ProgramNode> & { key: string; name: string }): ProgramNode => ({
  id: over.key, projectId: 'p', kind: 'module', module: '', files: ['x.ts'], surface: [], origin: 'scan', present: true, link: '', interfaces: [], region: null, status: 'untested', evidence: '', verifiedAt: null,
  derivedPurpose: '', purpose: '', desired: '', priority: '', issues: [], improvements: [], tests: [], dependsOn: [], usedBy: [], lines: 1, updatedAt: '', ...over,
});
const graphOf = (n: number): ProgramGraph => {
  const nodes = Array.from({ length: n }, (_, i) => node({ key: `module:m${String(i).padStart(2, '0')}/x`, name: `m${String(i).padStart(2, '0')}/x`, files: Array(1 + (i % 7)).fill('f.ts'), dependsOn: i ? [`module:m${String(i - 1).padStart(2, '0')}/x`] : [] }));
  const edges = nodes.slice(1).map((m, i) => ({ from: m.key, to: nodes[i].key, weight: 1 + (i % 3), evidence: `${m.name} imports ${nodes[i].name}` }));
  return { projectId: 'p', scannedAt: null, head: null, files: n, truncated: false, nodes, edges };
};

describe('the orb\'s picture of a program', () => {
  it('shows at most the orb\'s capacity, keeps what the user has in play, and counts the rest', () => {
    const g = graphOf(40);
    const plain = shownModules(g);
    expect(plain.shown).toHaveLength(SHOWN);
    expect(plain.hidden).toBe(40 - SHOWN);
    const quiet = g.nodes.find((n) => !plain.shown.includes(n))!;
    expect(shownModules(g, [quiet.key]).shown.map((n) => n.key)).toContain(quiet.key);
  });

  it('is the same every time, and no two modules are closer than a 44px target needs', () => {
    const g = graphOf(40);
    const a = programTopology(g, 'Sample', []);
    expect(JSON.stringify(programTopology(g, 'Sample', []))).toBe(JSON.stringify(a));
    const ring = a.topology.nodes.filter((n) => n.kind !== 'core');
    expect(ring).toHaveLength(SHOWN);
    let nearest = Infinity;
    for (let i = 0; i < ring.length; i++) for (let j = i + 1; j < ring.length; j++) nearest = Math.min(nearest, Math.hypot(ring[i].x - ring[j].x, ring[i].y - ring[j].y));
    expect(nearest).toBeGreaterThanOrEqual(0.33);
    expect(Math.max(...ring.map((n) => Math.hypot(n.x, n.y)))).toBeLessThanOrEqual(0.84 + 1e-9);
    // Every link is a real import between two shown modules, and says so.
    expect(a.topology.links.length).toBeGreaterThan(0);
    for (const l of a.topology.links) { expect(l.basis).toBe('named'); expect(l.label).toContain('imports'); }
  });

  it('names a module by its last folder, and by two where that would read alike', () => {
    const g = graphOf(0);
    g.nodes = [node({ key: 'module:core/store', name: 'core/store' }), node({ key: 'module:tests/store', name: 'tests/store' }), node({ key: 'module:server', name: 'server' })];
    const titles = Object.fromEntries(programTopology(g, 'S').topology.nodes.map((n) => [n.id, n.title]));
    expect(titles).toMatchObject({ 'module:core/store': 'core/store', 'module:tests/store': 'tests/store', 'module:server': 'server' });
  });
});

describe('flowcharts', () => {
  it('layers modules by what they depend on, and a circle of imports still gives a picture', () => {
    const level = layers(['a', 'b', 'c', 'd'], [{ from: 'a', to: 'b' }, { from: 'b', to: 'c' }, { from: 'c', to: 'b' }]);
    expect(level.get('c')).toBeLessThan(level.get('a')!);
    expect(level.get('d')).toBe(0);
    expect([...level.keys()].sort()).toEqual(['a', 'b', 'c', 'd']);
  });

  it('puts what a module uses on its left and what uses it on its right', () => {
    const a = node({ key: 'module:a', name: 'a', dependsOn: ['module:b'], usedBy: ['module:c'] });
    const g: ProgramGraph = { ...graphOf(0), nodes: [a, node({ key: 'module:b', name: 'b' }), node({ key: 'module:c', name: 'c' })], edges: [{ from: 'module:a', to: 'module:b', weight: 2, evidence: 'a imports b' }, { from: 'module:c', to: 'module:a', weight: 1, evidence: 'c imports a' }] };
    const flow = moduleFlow(g, 'module:a');
    expect(Object.fromEntries(flow.cells.map((c) => [c.item.name, c.col]))).toEqual({ b: 0, a: 1, c: 2 });
    expect(flow.links).toHaveLength(2);
  });

  it('lays a workflow out in columns by step, so what can run together shares a column', () => {
    const t = (id: string, level: number, waitsFor: string[]) => ({ id, title: id, files: [], dependsOn: [], agent: { id: 'main', title: 'Main', kind: 'main' as const }, level, waitsFor });
    const plan = { proposalId: 'x', tasks: [t('t1', 0, []), t('t2', 1, ['t1']), t('t3', 1, ['t1']), t('t4', 2, ['t2', 't3'])], levels: [['t1'], ['t2', 't3'], ['t4']], team: [], declined: [], profile: 'economy', warnings: [] } as WorkflowPlan;
    const flow = workflowFlow(plan);
    expect(flow).toMatchObject({ cols: 3, rows: 2 });
    expect(flow.cells.filter((c) => c.col === 1).map((c) => c.item.id)).toEqual(['t2', 't3']);
    expect(flow.links).toHaveLength(4);
  });
});

describe('the inventory search', () => {
  const nodes = [
    node({ key: 'ui:a.tsx', name: 'Panel', kind: 'ui', files: ['src/Panel.tsx'], surface: ['Export report'] }),
    node({ key: 'fn:b.ts#analyse', name: 'analyse', kind: 'function', files: ['core/vision.ts'], status: 'verified' }),
    node({ key: 'planned:1', name: 'CamPlot', kind: 'module', origin: 'user', status: 'planned', purpose: 'Plots cameras' }),
  ];
  it('matches names, files, controls and the user\'s own words, and filters by kind and status', () => {
    expect(searchNodes(nodes, { q: 'export', kind: '', status: '' }).map((n) => n.name)).toEqual(['Panel']);
    expect(searchNodes(nodes, { q: 'vision', kind: '', status: '' }).map((n) => n.name)).toEqual(['analyse']);
    expect(searchNodes(nodes, { q: 'cameras', kind: '', status: '' }).map((n) => n.name)).toEqual(['CamPlot']);
    expect(searchNodes(nodes, { q: '', kind: 'function', status: '' }).map((n) => n.name)).toEqual(['analyse']);
    expect(searchNodes(nodes, { q: '', kind: '', status: 'planned' }).map((n) => n.name)).toEqual(['CamPlot']);
    expect(searchNodes(nodes, { q: 'export vision', kind: '', status: '' })).toEqual([]);
  });
});

describe('screens', () => {
  const graph = (nodes: ProgramNode[]) => ({ projectId: 'p', scannedAt: null, head: null, files: 0, truncated: false, nodes, edges: [] });
  const pin = node({ key: 'pin:1', name: 'Add light', kind: 'ui', origin: 'user', region: { screen: 'desktop/studio', x: 0.1, y: 0.1, w: 0.2, h: 0.1 } });
  const shot = { id: 's1' } as any;
  const entry = (name: string, latest: unknown = shot) => ({ name, title: '', how: '', group: '', latest, baseline: latest, captures: 1, pins: 0, onDiskNotCollected: false }) as any;
  const view = (over: Record<string, unknown> = {}) => ({ folder: 'f', manifest: null, manifestProblem: null, repo: { head: null, branch: null, uncommitted: 0 }, since: { state: 'same', commits: 0, changedFiles: [], moreFiles: 0, basis: '' }, screens: [entry('desktop/library', null), entry('desktop/studio')], onDiskNotCollected: 0, ...over }) as any;

  it('reads the screen from the address: a ~name, a pin, or the first screen with a picture', () => {
    expect(screenOf(screenId('mobile/x'), graph([pin]), view())).toBe('mobile/x');
    expect(screenOf('pin:1', graph([pin]), view())).toBe('desktop/studio'); // by node id
    expect(screenOf('', graph([pin]), view())).toBe('desktop/studio'); // library has no picture
    expect(screenOf('', null, null)).toBe('');
    expect(pinsOn(graph([pin, node({ key: 'm', name: 'm' })]), 'desktop/studio').map((n) => n.key)).toEqual(['pin:1']);
  });

  it('moves from capture to launch only on stored facts', () => {
    const none = screenSteps(graph([]), view({ screens: [], folder: '' }), []);
    expect(none.current).toBe('capture');
    expect(none.steps.every((s) => !s.done)).toBe(true);
    expect(screenSteps(graph([]), view({ onDiskNotCollected: 2 }), []).current).toBe('collect');
    expect(screenSteps(graph([]), view(), []).current).toBe('pin');
    expect(screenSteps(graph([pin]), view(), []).current).toBe('propose');
    const proposal = (status: string, targets = ['pin:1']) => ({ id: 'q', status, targets }) as any;
    expect(screenSteps(graph([pin]), view(), [proposal('rejected')]).current).toBe('propose'); // a rejected proposal does not count
    expect(screenSteps(graph([pin]), view(), [proposal('draft', ['fn:other'])]).current).toBe('propose'); // one about something else does not count
    expect(screenSteps(graph([pin]), view(), [proposal('planned')]).current).toBe('approve');
    expect(screenSteps(graph([pin]), view(), [proposal('approved')]).current).toBe('launch');
    expect(screenSteps(graph([pin]), view(), [proposal('implemented')]).steps.every((s) => s.done)).toBe(true);
  });
});
