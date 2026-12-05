// Ambient rendering only. This canvas draws the energy fields, filaments, particles and the
// inferred relationship lines. It carries no state of its own and shows no execution activity:
// every control the user operates is a real button layered above it (see Orb.tsx).
import { useEffect, useRef } from 'react';
import { FIELDS, type FieldKey, type Topology } from './topology.ts';

export interface OrbView { x: number; y: number; zoom: number }
interface Props { topology: Topology; focus: FieldKey | null; active: string | null; view: OrbView; still: boolean; markers?: boolean } // markers: the six field marks on the rim, drawn only where their labels are

export const ORB_RADIUS = 0.4; // orb radius as a share of the stage's shorter side

// Small seeded generator so the filaments and particles are identical on every load.
function seeded(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
type V3 = [number, number, number];
const norm = (v: V3): V3 => { const l = Math.hypot(...v) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

const rand = seeded(20261203);
const FILAMENTS = Array.from({ length: 72 }, () => {
  const n = norm([rand() * 2 - 1, rand() * 2 - 1, rand() * 2 - 1]);
  const u = norm(cross(n, [0.3, 1, 0.2]));
  return { u, v: cross(n, u), speed: 0.02 + rand() * 0.06, phase: rand() * 6.28, span: 1.2 + rand() * 3.6, radius: 0.5 + rand() * 0.6, spark: rand() };
});
const PARTICLES = Array.from({ length: 150 }, () => {
  const p = norm([rand() * 2 - 1, rand() * 2 - 1, rand() * 2 - 1]);
  return { p, r: 0.3 + rand() * 0.78, size: 0.4 + rand() * 1.4, twinkle: rand() * 6.28, glint: rand() > 0.9 };
});
const STARS = Array.from({ length: 70 }, () => ({ x: rand(), y: rand(), a: 0.15 + rand() * 0.45, s: 0.4 + rand() * 0.9 }));
const BLOBS = FIELDS.flatMap((f, i) => [0, 1, 2].map((k) => ({ field: f, ax: 0.1 + rand() * 0.16, ay: 0.1 + rand() * 0.16, w: 0.11 + rand() * 0.14, ph: i * 1.7 + k * 2.1, scale: k === 0 ? 1 : 0.62 })));

// The colour at a point is a blend of nearby fields, so nothing has a hard boundary.
function colorAt(x: number, y: number, level: Record<FieldKey, number>): [number, number, number] {
  let r = 0, g = 0, b = 0, total = 0;
  for (const f of FIELDS) {
    const w = (level[f.key] * f.size) / (0.05 + (x - f.x) ** 2 + (y - f.y) ** 2) ** 1.4;
    r += f.rgb[0] * w; g += f.rgb[1] * w; b += f.rgb[2] * w; total += w;
  }
  return [r / total, g / total, b / total];
}

export function OrbCanvas({ topology, focus, active, view, still, markers = true }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  const props = useRef({ topology, focus, active, view, still, markers });
  props.current = { topology, focus, active, view, still, markers };
  const redraw = useRef<() => void>(() => {});

  useEffect(() => {
    const canvas = ref.current!;
    const ctx = canvas.getContext('2d');
    if (!ctx) return; // the stage's CSS background remains as the fallback
    const level = Object.fromEntries(FIELDS.map((f) => [f.key, 0.8])) as Record<FieldKey, number>;
    const cam = { ...props.current.view };
    let frame = 0;
    let visible = true;
    let last = 0;
    let width = 0;
    let height = 0;

    const resize = () => {
      const box = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5) * Math.min(1, 1000 / Math.max(box.width, box.height, 1)); // cap the pixel count
      width = box.width; height = box.height;
      canvas.width = Math.max(1, Math.round(box.width * dpr));
      canvas.height = Math.max(1, Math.round(box.height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const draw = (time: number, snap: boolean) => {
      const { topology: topo, focus: f, active: a, view: target } = props.current;
      const t = time / 1000;
      const ease = snap ? 1 : 0.07;
      cam.x += (target.x - cam.x) * ease; cam.y += (target.y - cam.y) * ease; cam.zoom += (target.zoom - cam.zoom) * ease;
      for (const fld of FIELDS) level[fld.key] += ((f ? (fld.key === f ? 1.3 : 0.28) : 0.8) - level[fld.key]) * ease;

      const R = Math.min(width, height) * ORB_RADIUS * cam.zoom;
      const cx = width / 2 - cam.x * R;
      const cy = height / 2 - cam.y * R;
      const px = (x: number) => cx + x * R;
      const py = (y: number) => cy + y * R;

      ctx.globalCompositeOperation = 'source-over';
      ctx.clearRect(0, 0, width, height);
      for (const s of STARS) { ctx.fillStyle = `rgba(255,226,200,${s.a})`; ctx.fillRect(s.x * width, s.y * height, s.s, s.s); }

      // Soft outer halo.
      const halo = ctx.createRadialGradient(cx, cy, R * 0.7, cx, cy, R * 1.5);
      halo.addColorStop(0, 'rgba(226,60,60,0.10)'); halo.addColorStop(1, 'rgba(226,60,60,0)');
      ctx.fillStyle = halo; ctx.beginPath(); ctx.arc(cx, cy, R * 1.5, 0, 6.2832); ctx.fill();

      ctx.save();
      ctx.beginPath(); ctx.arc(cx, cy, R, 0, 6.2832); ctx.clip();
      ctx.fillStyle = 'rgba(10,6,6,0.55)'; ctx.fillRect(cx - R, cy - R, R * 2, R * 2);

      // Energy fields: overlapping, drifting, additively blended.
      ctx.globalCompositeOperation = 'screen';
      for (const b of BLOBS) {
        const x = px(b.field.x * 0.92 + Math.sin(t * b.w + b.ph) * b.ax);
        const y = py(b.field.y * 0.92 + Math.cos(t * b.w * 0.83 + b.ph * 1.3) * b.ay);
        const rad = R * 0.62 * b.field.size * b.scale;
        const alpha = 0.36 * level[b.field.key];
        const g = ctx.createRadialGradient(x, y, 0, x, y, rad);
        const [r, gr, bl] = b.field.rgb;
        g.addColorStop(0, `rgba(${r},${gr},${bl},${alpha})`); g.addColorStop(0.55, `rgba(${r},${gr},${bl},${alpha * 0.4})`); g.addColorStop(1, `rgba(${r},${gr},${bl},0)`);
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, rad, 0, 6.2832); ctx.fill();
      }

      // Volume: darker limb, soft highlight.
      ctx.globalCompositeOperation = 'source-over';
      const limb = ctx.createRadialGradient(cx - R * 0.2, cy - R * 0.25, R * 0.3, cx, cy, R);
      limb.addColorStop(0, 'rgba(255,255,255,0.05)'); limb.addColorStop(0.7, 'rgba(0,0,0,0)'); limb.addColorStop(1, 'rgba(5,3,3,0.6)');
      ctx.fillStyle = limb; ctx.fillRect(cx - R, cy - R, R * 2, R * 2);
      ctx.restore();

      // Filaments: fine arcs on a slowly turning sphere, brighter toward the viewer. Some reach
      // past the rim, so the outline is a loose cloud of threads and not a clean disc.
      ctx.globalCompositeOperation = 'lighter';
      const spin = t * 0.05;
      const cs = Math.cos(spin), sn = Math.sin(spin);
      const turn = (p: V3): V3 => [p[0] * cs + p[2] * sn, p[1] * 0.96 - (p[2] * cs - p[0] * sn) * 0.28, (p[2] * cs - p[0] * sn) * 0.96 + p[1] * 0.28];
      ctx.lineCap = 'round';
      for (const fl of FILAMENTS) {
        const start = fl.phase + t * fl.speed;
        let prev: V3 | null = null;
        for (let i = 0; i <= 26; i++) {
          const th = start + (i / 26) * fl.span;
          const c = Math.cos(th) * fl.radius, s = Math.sin(th) * fl.radius;
          const p = turn([fl.u[0] * c + fl.v[0] * s, fl.u[1] * c + fl.v[1] * s, fl.u[2] * c + fl.v[2] * s]);
          if (prev) {
            const depth = (p[2] + 1) / 2;
            const fade = Math.sin((i / 26) * Math.PI);
            const [r, g, b] = colorAt(p[0], p[1], level);
            // A short stretch of each thread burns brighter, like a spark caught in it.
            const spark = Math.abs(i / 26 - fl.spark) < 0.06 ? 2.6 : 1;
            ctx.strokeStyle = `rgba(${r | 0},${g | 0},${b | 0},${Math.min(0.9, (0.04 + depth * 0.3) * fade * spark)})`;
            ctx.lineWidth = (0.3 + depth * 0.8) * (spark > 1 ? 1.5 : 1);
            ctx.beginPath(); ctx.moveTo(px(prev[0]), py(prev[1])); ctx.lineTo(px(p[0]), py(p[1])); ctx.stroke();
          }
          prev = p;
        }
      }
      for (const pt of PARTICLES) {
        const p = turn([pt.p[0] * pt.r, pt.p[1] * pt.r, pt.p[2] * pt.r]);
        const depth = (p[2] + 1) / 2;
        const [r, g, b] = colorAt(p[0], p[1], level);
        ctx.fillStyle = `rgba(${r | 0},${g | 0},${b | 0},${(0.15 + depth * 0.6) * (0.7 + 0.3 * Math.sin(t * 0.8 + pt.twinkle))})`;
        ctx.beginPath(); ctx.arc(px(p[0]), py(p[1]), pt.size * (0.5 + depth), 0, 6.2832); ctx.fill();
        if (pt.glint && depth > 0.6) { // a few near particles catch the light
          const len = pt.size * 4 * depth;
          ctx.fillRect(px(p[0]) - len, py(p[1]) - 0.3, len * 2, 0.6); ctx.fillRect(px(p[0]) - 0.3, py(p[1]) - len, 0.6, len * 2);
        }
      }
      ctx.globalCompositeOperation = 'source-over';

      // Field markers on the rim, each with a leader out to its label.
      for (const fld of props.current.markers ? FIELDS : []) {
        const d = Math.hypot(fld.x, fld.y);
        const ux = fld.x / d, uy = fld.y / d;
        const [r, g, b] = fld.rgb;
        const lit = level[fld.key];
        ctx.strokeStyle = `rgba(${r},${g},${b},${0.2 + lit * 0.35})`; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(px(ux * 0.9), py(uy * 0.9)); ctx.lineTo(px(ux * 1.07), py(uy * 1.07)); ctx.stroke();
        ctx.fillStyle = 'rgba(12,8,8,0.8)'; ctx.beginPath(); ctx.arc(px(ux * 0.86), py(uy * 0.86), 9, 0, 6.2832); ctx.fill(); ctx.stroke();
        ctx.fillStyle = `rgba(${r},${g},${b},${0.35 + lit * 0.5})`; ctx.beginPath(); ctx.arc(px(ux * 0.86), py(uy * 0.86), 3.2, 0, 6.2832); ctx.fill();
      }

      // Relationship lines. Steady, never pulsing: they show inferred structure, not communication.
      const at = new Map(topo.nodes.map((n) => [n.id, n]));
      const inFocus = (id: string) => !f || at.get(id)?.kind === 'core' || at.get(id)?.fields.includes(f);
      const curve = (ax: number, ay: number, bx: number, by: number, alpha: number, widthPx: number, dash: number[]) => {
        const mx = (ax + bx) / 2 * 0.72, my = (ay + by) / 2 * 0.72; // bow toward the core
        const [r, g, b] = colorAt(mx, my, level);
        ctx.strokeStyle = `rgba(${(r + 255) / 2 | 0},${(g + 255) / 2 | 0},${(b + 255) / 2 | 0},${alpha})`;
        ctx.lineWidth = widthPx; ctx.setLineDash(dash);
        ctx.beginPath(); ctx.moveTo(px(ax), py(ay)); ctx.quadraticCurveTo(px(mx), py(my), px(bx), py(by)); ctx.stroke();
      };
      for (const n of topo.nodes) {
        if (n.kind === 'core') continue;
        curve(0, 0, n.x, n.y, a === n.id ? 0.55 : inFocus(n.id) ? 0.16 : 0.05, a === n.id ? 1.4 : 0.8, []);
      }
      for (const l of topo.links) {
        const from = at.get(l.from), to = at.get(l.to);
        if (!from || !to || from.kind === 'core' || to.kind === 'core') continue;
        const hot = a === l.from || a === l.to;
        curve(from.x, from.y, to.x, to.y, hot ? 0.7 : inFocus(l.from) && inFocus(l.to) ? 0.3 : 0.07, hot ? 1.5 : 0.9, l.basis === 'shared' ? [3, 5] : []);
      }
      ctx.setLineDash([]);

      // Rim and core glow.
      ctx.strokeStyle = 'rgba(255,222,190,0.24)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(cx, cy, R, 0, 6.2832); ctx.stroke();
      const core = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * 0.2);
      core.addColorStop(0, 'rgba(255,244,214,0.55)'); core.addColorStop(0.4, 'rgba(242,180,65,0.16)'); core.addColorStop(1, 'rgba(242,180,65,0)');
      ctx.fillStyle = core; ctx.beginPath(); ctx.arc(cx, cy, R * 0.2, 0, 6.2832); ctx.fill();
    };

    const loop = (time: number) => {
      frame = 0;
      if (!visible || document.hidden || props.current.still) return; // paused: nothing is scheduled
      if (time - last >= 30) { last = time; draw(time, false); } // about 33 frames a second at most
      frame = requestAnimationFrame(loop);
    };
    const wake = () => {
      if (props.current.still) draw(42_000, true); // one settled frame, no motion
      else if (!frame) frame = requestAnimationFrame(loop);
    };
    redraw.current = wake;

    resize();
    const sizes = new ResizeObserver(() => { resize(); wake(); if (!props.current.still) draw(performance.now(), true); });
    sizes.observe(canvas);
    const seen = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; wake(); });
    seen.observe(canvas);
    document.addEventListener('visibilitychange', wake);
    wake();
    return () => {
      cancelAnimationFrame(frame);
      sizes.disconnect(); seen.disconnect();
      document.removeEventListener('visibilitychange', wake);
      canvas.width = canvas.height = 0; // release the backing store
    };
  }, []);

  // In still mode nothing animates, so a change of focus needs an explicit repaint.
  useEffect(() => { redraw.current(); }, [focus, active, view.x, view.y, view.zoom, still, topology, markers]);

  return <canvas ref={ref} className="orb-canvas" aria-hidden="true" />;
}
