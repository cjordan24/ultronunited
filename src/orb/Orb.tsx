// The operable orb: real buttons for the core, every agent and every field, positioned by the
// relationship layer and layered over the ambient canvas. Works with pointer, touch and keyboard,
// and remains fully usable when the canvas is unavailable or motion is turned off.
import { useEffect, useState, type CSSProperties } from 'react';
import { ORB_RADIUS, OrbCanvas, type OrbView } from './OrbCanvas.tsx';
import { FIELDS, fieldOf, nodeColors, type FieldKey, type OrbNode, type Topology } from './topology.ts';

export function useStillMotion(): boolean {
  const query = '(prefers-reduced-motion: reduce)';
  const [reduced, setReduced] = useState(() => window.matchMedia(query).matches);
  const [calm, setCalm] = useState(() => localStorage.getItem('mc.motion') === 'off');
  useEffect(() => {
    const media = window.matchMedia(query);
    const onMedia = () => setReduced(media.matches);
    const onCalm = () => setCalm(localStorage.getItem('mc.motion') === 'off');
    media.addEventListener('change', onMedia);
    window.addEventListener('mc-motion', onCalm);
    return () => { media.removeEventListener('change', onMedia); window.removeEventListener('mc-motion', onCalm); };
  }, []);
  return reduced || calm;
}

interface Props {
  topology: Topology;
  focus?: FieldKey | null;
  active?: string | null;
  agentsLabel?: string; // accessible name of the agent list
  showFields?: boolean;
  backdrop?: boolean; // ambient only: the orb stays visible behind a branching view, with no controls of its own
  highlight?: Set<string>; // when given, nodes outside it are dimmed (a mission's team)
  marks?: Map<string, 'team' | 'running'>; // stored facts only: on the selected mission's team, or its unit is recorded as running
  badges?: Map<string, string>; // an extra class and a small glyph on a node, for a fact the caller states (the program view: changes proposed)
  describe?: (node: OrbNode) => string; // the accessible name of a node, where the default wording for an agent does not fit
  onField?: (key: FieldKey) => void;
  onNode: (node: OrbNode) => void;
}

const KIND = { core: 'coordinating core', permanent: 'permanent agent', specialist: 'temporary specialist' } as const;

export function Orb({ topology, focus = null, active = null, agentsLabel = 'Agents', showFields = true, backdrop = false, highlight, marks, badges, describe, onField, onNode }: Props) {
  const still = useStillMotion();
  const activeNode = topology.nodes.find((n) => n.id === active) ?? null;
  // Focus moves the view toward the selected field or agent, so it grows without leaving the orb.
  // As a backdrop it only leans toward the selection, so the whole orb stays inside its canvas.
  const lean = backdrop ? { shift: 0.16, zoom: 0.94 } : { shift: 0.12, zoom: 1 };
  const toward = activeNode && activeNode.kind !== 'core' ? activeNode : focus ? fieldOf(focus) : null;
  const view: OrbView = toward ? { x: toward.x * lean.shift, y: toward.y * lean.shift, zoom: lean.zoom } : { x: 0, y: 0, zoom: backdrop ? 0.94 : 1 };
  const at = (x: number, y: number): CSSProperties => ({
    left: `calc(50% + ${(x - view.x) * view.zoom * ORB_RADIUS} * var(--orb-side))`,
    top: `calc(50% + ${(y - view.y) * view.zoom * ORB_RADIUS} * var(--orb-side))`,
  });
  const related = (n: OrbNode) => (highlight && !focus ? highlight.has(n.id) || n.kind === 'core' : !focus || n.kind === 'core' || n.fields.includes(focus));
  const MARK = { team: ', on the selected mission\'s team', running: ', its unit is recorded as running' } as const;
  const permanent = topology.nodes.filter((n) => n.kind !== 'specialist');
  const specialists = topology.nodes.filter((n) => n.kind === 'specialist');

  const node = (n: OrbNode) => {
    const colors = nodeColors(n);
    return (
      <li key={n.id} style={at(n.x, n.y)} className={`orb-node ${n.kind}${n.id === active ? ' active' : ''}${related(n) ? '' : ' dim'}${marks?.has(n.id) ? ` ${marks.get(n.id)}` : ''}${badges?.has(n.id) ? ` ${badges.get(n.id)}` : ''}`}>
        <button type="button" aria-pressed={n.id === active} onClick={() => onNode(n)}
          aria-label={describe ? describe(n) : `${n.title}, ${KIND[n.kind]}, ${n.fields.map((k) => fieldOf(k).label).join(' and ')}${marks?.has(n.id) ? MARK[marks.get(n.id)!] : ''}`}>
          <span className="orb-dot" aria-hidden="true" style={{ background: colors.length > 1 ? `conic-gradient(${colors.map((c, i) => `${c} ${(i / colors.length) * 100}% ${((i + 1) / colors.length) * 100}%`).join(', ')})` : colors[0] }} />
          {marks?.get(n.id) === 'running' && <span className="orb-run" aria-hidden="true">▶</span>}
          {badges?.has(n.id) && <span className="orb-run" aria-hidden="true">Δ</span>}
          <span className="orb-name" aria-hidden="true">{n.title}</span>
        </button>
      </li>
    );
  };

  return (
    <div className={`orb-stage${still ? ' still' : ''}${backdrop ? ' backdrop' : ''}`} aria-hidden={backdrop || undefined}>
      <OrbCanvas topology={topology} focus={focus} active={active} view={view} still={still} markers={showFields} />
      {!backdrop && showFields && onField && (
        <ul className="orb-fields" aria-label="Functional fields">
          {FIELDS.map((f) => (
            <li key={f.key} style={at((f.x / Math.hypot(f.x, f.y)) * 1.2, (f.y / Math.hypot(f.x, f.y)) * 1.17)} className={`orb-field${focus === f.key ? ' active' : ''}${focus && focus !== f.key ? ' dim' : ''}`}>
              <button type="button" aria-pressed={focus === f.key} onClick={() => onField(f.key)} style={{ '--hue': `rgb(${f.rgb.join(' ')})` } as CSSProperties}>
                <span aria-hidden="true">{f.glyph}</span> {f.label}
              </button>
            </li>
          ))}
        </ul>
      )}
      {!backdrop && <ul className="orb-nodes" aria-label={agentsLabel}>{permanent.map(node)}</ul>}
      {!backdrop && specialists.length > 0 && <ul className="orb-nodes" aria-label="Temporary specialists on this mission">{specialists.map(node)}</ul>}
    </div>
  );
}
