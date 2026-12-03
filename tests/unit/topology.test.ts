// The relationship layer is pure, so it is tested directly against the canonical agent definitions.
import { describe, expect, it } from 'vitest';
import { PERMANENT_AGENTS } from '../../server/agents.ts';
import type { GeneratedAgent } from '../../shared/schemas.ts';
import { buildTopology, CORE_ID, FIELDS, linksOf, membersOf } from '../../src/orb/topology.ts';

const specialist: GeneratedAgent = {
  id: 'frontend-implementer-1b31ec6d', role: 'Frontend Implementer', objective: 'Implement the user-facing changes the assignment calls for.', projectContext: '',
  taskBoundaries: ['Add a CSV export button to the reports page'], tools: ['Read', 'Edit'], files: [], prohibited: [], deliverables: ['Changed UI source files'],
  acceptanceCriteria: [], model: 'sonnet', maxBudget: '', dependencies: [], justification: 'x', origin: 'template',
};

describe('orb topology', () => {
  const t = buildTopology(PERMANENT_AGENTS);
  const node = (id: string) => t.nodes.find((n) => n.id === id)!;

  it('is deterministic and adds no agents of its own', () => {
    expect(buildTopology(PERMANENT_AGENTS)).toEqual(t);
    expect(t.nodes.map((n) => n.id).sort()).toEqual(PERMANENT_AGENTS.map((a) => a.id).sort());
    expect(t.nodes.filter((n) => n.kind === 'specialist')).toEqual([]);
  });

  it('keeps the Project Manager at the centre and every node inside the orb, clear of the others', () => {
    expect(node(CORE_ID)).toMatchObject({ kind: 'core', x: 0, y: 0 });
    for (const a of t.nodes) {
      expect(Math.hypot(a.x, a.y)).toBeLessThanOrEqual(0.85);
      for (const b of t.nodes) if (a.id < b.id) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(0.25);
    }
  });

  it('places agents by what their definitions say, so shared agents sit between fields', () => {
    expect(node('scope-controller').fields.sort()).toEqual(['govern', 'plan']);
    expect(node('visual-documentation').fields).toEqual(['verify', 'build']);
    expect(node('software-architect').fields.slice(0, 2)).toEqual(['build', 'plan']);
    expect(node('regression-controller').fields[0]).toBe('verify');
    expect(node('integration-release-manager').fields[0]).toBe('release');
    expect(node('project-historian').fields[0]).toBe('memory');
    expect(node('resource-controller').fields[0]).toBe('govern');
    expect(node('ui-ux-director').fields[0]).toBe('build');
    // One canonical node per agent, even when it belongs to two fields.
    expect(membersOf(t, 'verify').map((n) => n.id)).toContain('visual-documentation');
    expect(membersOf(t, 'build').find((n) => n.id === 'visual-documentation')).toBe(membersOf(t, 'verify').find((n) => n.id === 'visual-documentation'));
    for (const n of t.nodes) expect(Object.values(n.weights).reduce((a, b) => a + b, 0)).toBeCloseTo(1, 6);
  });

  it('uses irregular field anchors: no two the same distance apart around the orb', () => {
    const angles = FIELDS.map((f) => Math.atan2(f.y, f.x)).sort((a, b) => a - b);
    const gaps = angles.map((a, i) => ((angles[(i + 1) % angles.length] - a + Math.PI * 2) % (Math.PI * 2)).toFixed(2));
    expect(new Set(gaps).size).toBeGreaterThan(3);
    expect(new Set(FIELDS.map((f) => f.size)).size).toBeGreaterThan(3);
  });

  it('labels every link as named in a definition or inferred from roles', () => {
    expect(t.links.length).toBeGreaterThan(0);
    for (const l of t.links) {
      expect(['named', 'shared']).toContain(l.basis);
      if (l.basis === 'shared') expect(l.label).toContain('inferred');
    }
    expect(linksOf(t, 'visual-documentation').some((l) => l.basis === 'named' && l.to === 'ui-ux-director')).toBe(true);
  });

  it('shows a temporary specialist only when a team supplies one, marked as such', () => {
    const withTeam = buildTopology(PERMANENT_AGENTS, [specialist]);
    const added = withTeam.nodes.filter((n) => n.kind === 'specialist');
    expect(added.map((n) => n.id)).toEqual([specialist.id]);
    expect(added[0].fields[0]).toBe('build');
    expect(withTeam.nodes.filter((n) => n.kind !== 'specialist').map((n) => n.id)).toEqual(t.nodes.map((n) => n.id));
  });
});
