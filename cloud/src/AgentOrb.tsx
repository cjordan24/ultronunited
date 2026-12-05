import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { AgentDefinition } from '../../shared/schemas.ts';
import { ORB_LOOK, orbKindOf, type OrbKind } from '../../src/orb/topology.ts';
import { usePager } from './workspace.tsx';

// A miniature intelligence: one SVG sphere with its own internal structure, drawn in the same red, gold
// and black as the central orb. Presentation only. It is chosen from the agent's definition by fixed
// rules (`orbKindOf`), and its movement is CSS, so it needs no canvas and stops under reduced motion.
// It never shows that an agent is running.

const TAU = Math.PI * 2;
const r2 = (n: number) => Math.round(n * 100) / 100;
const at = (r: number, a: number) => `${r2(r * Math.cos(a))},${r2(r * Math.sin(a))}`;
const poly = (n: number, r: number, turn = 0) => Array.from({ length: n }, (_, i) => at(r, turn + (i * TAU) / n)).join(' ');
const spiral = (turns: number, rMax: number, phase: number, steps = 44) =>
  Array.from({ length: steps + 1 }, (_, i) => `${i ? 'L' : 'M'}${at((rMax * i) / steps, phase + (turns * TAU * i) / steps)}`).join(' ');
const range = (n: number) => Array.from({ length: n }, (_, i) => i);

// Memory particles sit on the three spirals at fixed distances along them.
const PARTICLES = range(3).flatMap((k) => [0.38, 0.62, 0.86].map((t) => ({ k, t })));

// Each structure is a static function of nothing, so React renders it once per orb.
const INSIDE: Record<OrbKind, () => ReactNode> = {
  // Central nucleus with interconnected orbital pathways.
  nucleus: () => (
    <>
      <g className="spin s40">
        {[0, 60, 120].map((a) => <ellipse key={a} rx="35" ry="13" transform={`rotate(${a})`} className="line" />)}
        {[0, 60, 120].map((a) => <circle key={a} cx="35" r="2.2" transform={`rotate(${a})`} className="solid" />)}
      </g>
      <g className="spin s60 r"><circle r="22" className="line faint dash" /></g>
      <circle r="9" className="halo breathe" />
      <circle r="5" className="solid" />
    </>
  ),
  // Nested protective hexagons and boundaries.
  hex: () => (
    <>
      <polygon points={poly(6, 37)} className="line dash spin s60" />
      <polygon points={poly(6, 27)} className="line spin s40 r" />
      <polygon points={poly(6, 17)} className="line fill spin s30" />
      <circle r="3.4" className="solid breathe" />
    </>
  ),
  // Fluid, symmetrical geometric pattern.
  symmetry: () => (
    <g className="breathe">
      <g className="spin s50">
        {range(6).map((i) => <ellipse key={i} cy="-17" rx="9.5" ry="17" transform={`rotate(${i * 60})`} className="line petal" />)}
      </g>
      <g className="spin s40 r">
        {range(6).map((i) => <ellipse key={i} cy="-10" rx="4.5" ry="10" transform={`rotate(${i * 60 + 30})`} className="line fill" />)}
      </g>
      <circle r="3" className="solid" />
    </g>
  ),
  // Structured geometric framework.
  framework: () => (
    <>
      <g className="spin s80">
        <rect x="-25" y="-25" width="50" height="50" className="line" />
        <rect x="-25" y="-25" width="50" height="50" transform="rotate(45)" className="line faint" />
        {[[-25, -25], [25, -25], [25, 25], [-25, 25]].map(([x, y]) => <circle key={`${x}${y}`} cx={x} cy={y} r="2" className="solid" />)}
      </g>
      <path d="M-36 0H36M0 -36V36" className="line faint" />
      <rect x="-11" y="-11" width="22" height="22" className="line fill breathe" />
    </>
  ),
  // Concentric scanning rings.
  scan: () => (
    <>
      {[10, 20, 30, 38].map((r, i) => <circle key={r} r={r} className={`line${i % 2 ? ' dash' : ''}`} />)}
      <g className="spin s6">
        <path d="M0 0H38A38 38 0 0 0 33.55 -17.84Z" className="sweep" />
        <path d="M0 0H38" className="line edge" />
      </g>
      <circle cx="17" cy="-12" r="1.8" className="solid blink" />
      <circle cx="-20" cy="14" r="1.8" className="solid blink late" />
      <circle r="2.6" className="solid" />
    </>
  ),
  // Optical aperture and focusing filaments.
  aperture: () => (
    <>
      <g className="spin s50 r">
        {range(18).map((i) => <path key={i} d={`M${at(38, (i * TAU) / 18)}L${at(14, (i * TAU) / 18)}`} className="line faint" />)}
      </g>
      <g className="spin s40">
        {range(6).map((i) => <path key={i} d="M0 -34L21 -9L7 -6Z" transform={`rotate(${i * 60})`} className="line fill" />)}
      </g>
      <circle r="7" className="halo breathe" />
      <circle r="2.4" className="solid" />
    </>
  ),
  // Segmented energy rings.
  segments: () => (
    <>
      <circle r="36" className="seg wide spin s40" />
      <circle r="36" className="seg hot spin s20" />
      <circle r="26" className="seg mid spin s30 r" />
      <circle r="16" className="seg thin spin s20" />
      <circle r="3.4" className="solid breathe" />
    </>
  ),
  // Converging pathways.
  converge: () => (
    <>
      <g>
        {range(8).map((i) => {
          const a = (i * TAU) / 8;
          return <path key={i} d={`M${at(38, a)}Q${at(21, a + 0.95)} 0 0`} className="line flow" style={{ animationDelay: `${-i * 0.3}s` }} />;
        })}
      </g>
      <circle r="12" className="halo breathe" />
      <circle r="4.2" className="solid" />
    </>
  ),
  // Layered spirals and memory particles.
  spiral: () => (
    <g className="spin s60">
      {[0, 1, 2].map((k) => <path key={k} d={spiral(2.2, 37, (k * TAU) / 3)} className="line" style={{ strokeOpacity: [0.9, 0.55, 0.35][k] }} />)}
      {PARTICLES.map(({ k, t }, n) => (
        <circle key={n} r="1.4" className="solid blink" style={{ animationDelay: `${-n * 0.45}s` }} transform={`translate(${at(37 * t, (k * TAU) / 3 + 2.2 * TAU * t)})`} />
      ))}
    </g>
  ),
};

export type OrbState = 'available' | 'selected' | 'off';

// `size` is the diameter in px; leave it out to take `--orb` from the surrounding CSS.
export function AgentOrb({ agent, size, state = 'available' }: { agent: AgentDefinition; size?: number; state?: OrbState }) {
  const kind = useMemo(() => orbKindOf(agent), [agent]);
  const look = ORB_LOOK[kind];
  return (
    <span className="agent-orb" data-kind={kind} data-state={state} aria-hidden="true"
      style={{ '--a': look.rgb.join(' '), ...(size ? { '--orb': `${size}px` } : null) } as CSSProperties}>
      <svg viewBox="-50 -50 100 100" focusable="false">
        <circle r="46" className="shell" />
        {INSIDE[kind]()}
      </svg>
    </span>
  );
}

// ---- The grid ---------------------------------------------------------------------------------

const GAP = 8;
const LABEL = 36; // the name under a sphere: two lines
const PAGER = 56;
const MIN_ORB = 56;
const MAX_ORB = 92;

// Three columns. Rows, and the sphere's size, follow the room the inspector leaves, so a page is as
// full as it can be without scrolling: 3 × 3 where there is room, fewer rows (and more pages) where not.
export function fitGrid(n: number, w: number, h: number): { rows: number; orb: number } {
  const maxOrb = Math.max(40, Math.min(MAX_ORB, (w - 2 * GAP) / 3 - 8));
  const orbFor = (rows: number, reserve: number) => Math.floor(Math.min(maxOrb, (h - reserve - (rows - 1) * GAP) / rows - LABEL - 6));
  if (n <= 9) {
    const need = Math.max(1, Math.ceil(n / 3));
    const orb = orbFor(need, 0);
    if (orb >= MIN_ORB) return { rows: need, orb };
  }
  for (const rows of [3, 2, 1]) {
    const orb = orbFor(rows, PAGER);
    if (orb >= MIN_ORB) return { rows, orb };
  }
  return { rows: 1, orb: Math.max(40, orbFor(1, PAGER)) };
}

export function BotGrid<T extends { id: string }>({ items, label, className, resetKey, tile }: {
  items: T[]; label: string; className?: string; resetKey: string; tile: (item: T, orb: number) => ReactNode;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ w: 380, h: 420 });
  const measure = useRef<() => void>(() => undefined);
  measure.current = () => {
    const el = wrap.current;
    const body = el?.closest<HTMLElement>('.inspector-body');
    if (!el || !body) return;
    const room = body.getBoundingClientRect().bottom - parseFloat(getComputedStyle(body).paddingBottom) - el.getBoundingClientRect().top;
    const next = { w: Math.round(el.clientWidth), h: Math.round(room) };
    setBox((b) => (b.w === next.w && b.h === next.h ? b : next));
  };
  useLayoutEffect(() => {
    measure.current();
    const body = wrap.current?.closest('.inspector-body');
    if (!body) return;
    const sizes = new ResizeObserver(() => measure.current());
    sizes.observe(body);
    return () => sizes.disconnect();
  }, []);
  useLayoutEffect(() => measure.current());

  const { rows, orb } = fitGrid(items.length, box.w, box.h);
  const { items: page, pager } = usePager(items, rows * 3, `${resetKey}/${rows}`);
  return (
    <div ref={wrap} className="bots-fit">
      <ul className={`bots${className ? ` ${className}` : ''}`} aria-label={label} style={{ '--orb': `${orb}px` } as CSSProperties}>
        {page.map((item) => <li key={item.id}>{tile(item, orb)}</li>)}
      </ul>
      {pager}
    </div>
  );
}
