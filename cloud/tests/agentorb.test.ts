import { describe, expect, it } from 'vitest';
import { PERMANENT_AGENTS } from '../../server/agents.ts';
import { ORB_LOOK, orbKindOf, type OrbKind } from '../../src/orb/topology.ts';
import { blankAgent } from '../src/generate.ts';
import { fitGrid } from '../src/AgentOrb.tsx';

const custom = (over: Partial<ReturnType<typeof blankAgent>>) => ({ ...blankAgent(), id: 'custom-one', title: 'Custom', ...over });

describe('orbKindOf', () => {
  it('gives each of the nine standard agents its own structure', () => {
    const kinds = Object.fromEntries(PERMANENT_AGENTS.map((a) => [a.id, orbKindOf(a)]));
    expect(kinds).toEqual({
      'project-manager': 'nucleus', 'scope-controller': 'hex', 'ui-ux-director': 'symmetry', 'software-architect': 'framework',
      'regression-controller': 'scan', 'visual-documentation': 'aperture', 'resource-controller': 'segments',
      'integration-release-manager': 'converge', 'project-historian': 'spiral',
    });
    expect(new Set(Object.values(kinds)).size).toBe(9);
  });

  it('keeps a copy of a standard agent in its family, whatever it is retitled or reworded', () => {
    const base = PERMANENT_AGENTS.find((a) => a.id === 'project-historian')!;
    expect(orbKindOf({ ...base, id: 'project-historian-custom', title: 'My notes', description: 'Anything', responsibilities: [] })).toBe('spiral');
  });

  it('classifies other agents from their own wording, by fixed rules', () => {
    expect(orbKindOf(custom({ description: 'Runs the tests, captures screenshots at each viewport and keeps the evidence.' }))).toBe('aperture');
    expect(orbKindOf(custom({ description: 'Runs the tests and classifies each failure as a regression.', responsibilities: ['Run tests', 'Record evidence of failures'] }))).toBe('scan');
    expect(orbKindOf(custom({ description: 'Keeps work inside scope and rules; flags unauthorised work and protected files.' }))).toBe('hex');
    expect(orbKindOf(custom({ description: 'Watches the usage budget and thresholds for each unauthorised cost.' }))).toBe('segments');
    expect(orbKindOf(custom({ description: 'Merges finished branches, resolves conflicts and prepares the release and deployment.' }))).toBe('converge');
    expect(orbKindOf(custom({ description: 'Writes the handoff and keeps the history of earlier decisions and commits.' }))).toBe('spiral');
    expect(orbKindOf(custom({ description: 'Designs the screens, layouts and interaction for the user-facing interface.' }))).toBe('symmetry');
    expect(orbKindOf(custom({ description: 'Defines the architecture, modules, schema and conventions of the source files.' }))).toBe('framework');
  });

  it('is deterministic and always returns one of the nine, even with no wording', () => {
    const empty = custom({ title: '', description: '', purpose: '', activation: [], responsibilities: [] });
    expect(orbKindOf(empty)).toBe(orbKindOf({ ...empty }));
    expect(Object.keys(ORB_LOOK)).toContain(orbKindOf(empty) as OrbKind);
  });
});

describe('fitGrid', () => {
  it('uses 3 × 3 where there is room and nine items fit without a pager', () => {
    expect(fitGrid(9, 386, 480)).toMatchObject({ rows: 3 });
  });
  it('drops rows when the inspector is short and pages the rest; spheres stay at least 56 px until even one row plus a pager cannot hold that, and never below 40', () => {
    for (const h of [440, 330, 220, 140]) {
      const g = fitGrid(10, 386, h);
      expect(g.rows).toBeGreaterThanOrEqual(1);
      expect(g.rows).toBeLessThanOrEqual(3);
      expect(g.orb).toBeGreaterThanOrEqual(h >= 220 ? 56 : 40);
    }
    expect(fitGrid(10, 386, 330).rows).toBeLessThan(3);
  });
  it('keeps three columns of spheres inside the width', () => {
    const { orb } = fitGrid(9, 300, 600);
    expect(orb * 3 + 16).toBeLessThanOrEqual(300);
  });
});
