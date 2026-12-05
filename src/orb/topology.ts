// The spatial relationship layer. Pure and deterministic: the same agent definitions always give
// the same layout, and nothing here calls a model. Fields are presentation groupings, not backend
// entities. Every relationship is inferred from an agent's own definition text and is labelled so;
// none of it is observed communication.
import type { AgentDefinition, GeneratedAgent } from '../../shared/schemas.ts';

export type FieldKey = 'plan' | 'build' | 'verify' | 'release' | 'memory' | 'govern';

export interface Field {
  key: FieldKey; label: string; glyph: string; hue: string; rgb: [number, number, number];
  x: number; y: number; size: number; // anchor in orb units (-1..1) and relative reach
  summary: string; words: RegExp; workspace: string; workspaceLabel: string;
}

// Anchors are deliberately irregular: unequal angles, unequal sizes, related fields adjacent.
// Colours stay inside red, black and gold: six distinguishable steps from champagne through gold,
// amber and bronze to scarlet and crimson. Each field also has its own glyph and label, so no
// field is identified by colour alone.
export const FIELDS: Field[] = [
  { key: 'plan', label: 'Plan', glyph: '◈', hue: 'gold', rgb: [255, 200, 87], x: -0.34, y: -0.56, size: 1.0,
    summary: 'Turn a request into ordered, bounded work.', workspace: 'prompt-lab', workspaceLabel: 'Prompt Lab',
    words: /\b(tasks?|order(s|ed)?|assignment|acceptance criteri\w+|objectives?|dependenc\w+|approved)\b/gi },
  { key: 'build', label: 'Design & Build', glyph: '▲', hue: 'crimson', rgb: [232, 44, 62], x: 0.5, y: -0.4, size: 1.15,
    summary: 'Shape and make the change.', workspace: 'agent-hq', workspaceLabel: 'Agent HQ',
    words: /\b(design\w*|screens?|layouts?|user-facing|architectur\w+|modules?|structur\w+|conventions?|schema|interaction|implement\w*|front-?end|back-?end|server-side|ui|source files)\b/gi },
  { key: 'verify', label: 'Verify', glyph: '◎', hue: 'amber', rgb: [255, 140, 48], x: 0.62, y: 0.3, size: 1.0,
    summary: 'Prove the change works.', workspace: 'mission-monitor', workspaceLabel: 'Mission Monitor',
    words: /\b(tests?|regression|fail\w*|screenshots?|evidence|captur\w+|viewports?|exit status\w*|classif\w+)\b/gi },
  { key: 'release', label: 'Release', glyph: '➤', hue: 'champagne', rgb: [250, 232, 190], x: 0.08, y: 0.68, size: 0.8,
    summary: 'Integrate finished work, with authorisation.', workspace: 'mission-monitor', workspaceLabel: 'Mission Monitor',
    words: /\b(merg\w+|releas\w+|integrat\w+|deploy\w*|branches|worktrees?|conflicts?|push\w*)\b/gi },
  { key: 'memory', label: 'Memory', glyph: '❖', hue: 'bronze', rgb: [198, 138, 78], x: -0.56, y: 0.4, size: 0.95,
    summary: 'What was decided, done and learned.', workspace: 'history', workspaceLabel: 'History',
    words: /\b(histor\w+|handoffs?|commits?|decisions?|record\w*|earlier|summar\w+|failed approaches)\b/gi },
  { key: 'govern', label: 'Govern', glyph: '⬡', hue: 'scarlet', rgb: [255, 104, 116], x: -0.74, y: -0.1, size: 0.85,
    summary: 'Keep work inside scope, budget and rules.', workspace: 'policies', workspaceLabel: 'Rules & Policies',
    words: /\b(scope\w*|budgets?|unauthori[sz]ed|authori[sz]\w+|exclusions?|protected|usage|thresholds?|ruling|retry limit)\b/gi },
];
export const fieldOf = (key: FieldKey) => FIELDS.find((f) => f.key === key)!;

export const CORE_ID = 'project-manager'; // the coordinating core sits at the centre

export interface OrbNode {
  id: string; title: string; kind: 'core' | 'permanent' | 'specialist';
  x: number; y: number;
  weights: Record<FieldKey, number>; // shares that sum to 1
  fields: FieldKey[]; // fields this node meaningfully belongs to, strongest first
}
export interface OrbLink { from: string; to: string; basis: 'named' | 'shared'; label: string }
export interface Topology { nodes: OrbNode[]; links: OrbLink[] }

type Describable = { id: string; title: string; text: string };

function weigh(text: string): Record<FieldKey, number> {
  const raw = Object.fromEntries(FIELDS.map((f) => [f.key, (text.match(f.words) ?? []).length])) as Record<FieldKey, number>;
  const sharp = Object.fromEntries(FIELDS.map((f) => [f.key, raw[f.key] ** 1.1])) as Record<FieldKey, number>;
  const total = Object.values(sharp).reduce((a, b) => a + b, 0);
  // No matching wording at all: an even spread, which places the node near the centre.
  return Object.fromEntries(FIELDS.map((f) => [f.key, total ? sharp[f.key] / total : 1 / FIELDS.length])) as Record<FieldKey, number>;
}

function place(item: Describable, kind: OrbNode['kind']): OrbNode {
  const weights = weigh(item.text);
  const fields = FIELDS.filter((f) => weights[f.key] >= 0.16).sort((a, b) => weights[b.key] - weights[a.key]).map((f) => f.key);
  let x = 0;
  let y = 0;
  for (const f of FIELDS) { x += weights[f.key] * f.x; y += weights[f.key] * f.y; }
  // A weighted centroid pulls everything inward; push back out so nodes sit inside their fields.
  const push = kind === 'specialist' ? 1.75 : 1.45;
  return { id: item.id, title: item.title, kind, x: x * push, y: y * push, weights, fields: fields.length ? fields : [FIELDS[0].key] };
}

// Keeps nodes apart, off the core and inside the orb. Fixed iteration count and order, so it is stable.
function relax(nodes: OrbNode[]) {
  const MIN = 0.33; // at the smallest orb the app allows, this keeps 44px touch targets from overlapping
  for (let pass = 0; pass < 60; pass++) {
    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i];
      if (a.kind === 'core') continue;
      for (let j = 0; j < nodes.length; j++) {
        if (i === j) continue;
        const b = nodes[j];
        let dx = a.x - b.x;
        let dy = a.y - b.y;
        let d = Math.hypot(dx, dy);
        if (d < 1e-6) { dx = Math.cos(i * 2.4); dy = Math.sin(i * 2.4); d = 1; }
        const min = b.kind === 'core' ? 0.36 : MIN;
        if (d < min) {
          const move = (min - d) * (b.kind === 'core' ? 1 : 0.5);
          a.x += (dx / d) * move;
          a.y += (dy / d) * move;
        }
      }
      const r = Math.hypot(a.x, a.y);
      if (r > 0.84) { a.x *= 0.84 / r; a.y *= 0.84 / r; }
    }
  }
}

const agentText = (a: AgentDefinition) => [a.description, a.purpose, ...a.activation, ...a.responsibilities].join(' ');

export function buildTopology(agents: AgentDefinition[], specialists: GeneratedAgent[] = []): Topology {
  const nodes: OrbNode[] = agents.map((a) =>
    a.id === CORE_ID
      ? { ...place({ id: a.id, title: a.title, text: agentText(a) }, 'core'), x: 0, y: 0 }
      : place({ id: a.id, title: a.title, text: agentText(a) }, 'permanent'));
  // Temporary specialists exist only when a mission's team really contains them.
  for (const s of specialists) nodes.push(place({ id: s.id, title: s.role, text: [s.role, s.objective, ...s.taskBoundaries, ...s.deliverables].join(' ') }, 'specialist'));
  relax(nodes);

  const links: OrbLink[] = [];
  const has = (a: string, b: string) => links.some((l) => (l.from === a && l.to === b) || (l.from === b && l.to === a));
  // 1. One agent's definition names another, for example "(Regression Controller)" in its exclusions.
  for (const a of agents) {
    const text = [...a.exclusions, ...a.responsibilities, ...a.activation].join(' ');
    for (const b of agents) {
      if (a.id !== b.id && text.includes(b.title) && !has(a.id, b.id)) links.push({ from: a.id, to: b.id, basis: 'named', label: `${a.title}'s definition names the ${b.title}` });
    }
  }
  // 2. Two nodes share a field strongly. Inferred from roles only.
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const a = nodes[i];
      const b = nodes[j];
      if (a.kind === 'core' || b.kind === 'core' || has(a.id, b.id)) continue;
      const shared = FIELDS.filter((f) => a.weights[f.key] >= 0.22 && b.weights[f.key] >= 0.22);
      if (shared.length) links.push({ from: a.id, to: b.id, basis: 'shared', label: `Both work in ${shared.map((f) => f.label).join(' and ')} (inferred from their roles)` });
    }
  }
  return { nodes, links };
}

export const membersOf = (t: Topology, field: FieldKey) =>
  t.nodes.filter((n) => n.kind !== 'core' && n.fields.includes(field)).sort((a, b) => b.weights[field] - a.weights[field]);

export const linksOf = (t: Topology, id: string) => t.links.filter((l) => l.from === id || l.to === id);

// Miniature intelligences (Phase 7.2): the nine internal structures the cloud Bot Farm draws for an
// agent. Chosen by fixed rules from the agent's own definition, never by a model call. The nine standard
// agents have a fixed structure; a copy of one keeps it; any other agent takes the structure of the field
// its wording weighs most in (`weigh`), with a keyword split inside a field. No wording at all gives the
// first field's structure, so every agent always has one.
export type OrbKind = 'nucleus' | 'hex' | 'symmetry' | 'framework' | 'scan' | 'aperture' | 'segments' | 'converge' | 'spiral';

// Red, gold and black only: each structure has its own step between champagne and crimson.
export const ORB_LOOK: Record<OrbKind, { rgb: [number, number, number]; label: string }> = {
  nucleus: { rgb: [255, 200, 87], label: 'Nucleus with orbital pathways' },
  hex: { rgb: [255, 104, 116], label: 'Nested hexagons' },
  symmetry: { rgb: [232, 44, 62], label: 'Symmetrical pattern' },
  framework: { rgb: [198, 138, 78], label: 'Geometric framework' },
  scan: { rgb: [255, 140, 48], label: 'Scanning rings' },
  aperture: { rgb: [250, 232, 190], label: 'Aperture and filaments' },
  segments: { rgb: [255, 200, 87], label: 'Segmented rings' },
  converge: { rgb: [232, 44, 62], label: 'Converging pathways' },
  spiral: { rgb: [198, 138, 78], label: 'Layered spirals' },
};

const STANDARD_KINDS: Record<string, OrbKind> = {
  'project-manager': 'nucleus', 'scope-controller': 'hex', 'ui-ux-director': 'symmetry', 'software-architect': 'framework',
  'regression-controller': 'scan', 'visual-documentation': 'aperture', 'resource-controller': 'segments',
  'integration-release-manager': 'converge', 'project-historian': 'spiral',
};

const hits = (re: RegExp, text: string) => (text.match(re) ?? []).length;

export function orbKindOf(agent: AgentDefinition): OrbKind {
  const standard = Object.keys(STANDARD_KINDS).find((id) => agent.id === id || agent.id.startsWith(`${id}-`));
  if (standard) return STANDARD_KINDS[standard];
  const text = `${agent.title} ${agentText(agent)}`;
  const w = weigh(text);
  const top = FIELDS.reduce((best, f) => (w[f.key] > w[best.key] ? f : best), FIELDS[0]).key;
  switch (top) {
    case 'build': return hits(/\b(ui|ux|design\w*|layouts?|screens?|interaction|visual\w*|user-facing)\b/gi, text) > hits(/\b(architectur\w+|modules?|structur\w+|schema|conventions?)\b/gi, text) ? 'symmetry' : 'framework';
    case 'verify': return hits(/\b(screenshots?|captur\w+|viewports?|visual\w*)\b/gi, text) > 0 ? 'aperture' : 'scan';
    case 'release': return 'converge';
    case 'memory': return 'spiral';
    case 'govern': return hits(/\b(budgets?|usage|thresholds?|cost\w*|resources?)\b/gi, text) > 0 ? 'segments' : 'hex';
    default: return 'nucleus';
  }
}

// A CSS background that blends a node's own field colours, so a shared agent is visibly multi-coloured.
export function nodeColors(node: OrbNode): string[] {
  return node.fields.slice(0, 3).map((k) => `rgb(${fieldOf(k).rgb.join(' ')})`);
}
