// A hub with branches: the shape used whenever one thing opens into the things related to it
// (a field into its agents, an agent into its responsibilities and tasks). Rows are real buttons
// or plain items; the curves are decoration drawn behind them.
import type { CSSProperties, ReactNode } from 'react';

export interface BranchRow { id: string; title: string; note?: string; kind?: 'permanent' | 'specialist' | 'item'; active?: boolean; onSelect?: () => void }
interface Props { color: string; glyph: string; label: string; hubNote?: string; onHub: () => void; hubAction: string; rows: BranchRow[]; rowsLabel: string; empty?: ReactNode }

const ROW = 88; // px per branch on wide screens

export function Branch({ color, glyph, label, hubNote, onHub, hubAction, rows, rowsLabel, empty }: Props) {
  const height = Math.max(rows.length * ROW, 260);
  const mid = height / 2;
  return (
    <div className="branch" style={{ '--hue': color, '--branch-h': `${height}px` } as CSSProperties}>
      <button type="button" className="branch-hub" onClick={onHub} aria-label={`${label}. ${hubAction}`}>
        <span className="branch-glyph" aria-hidden="true">{glyph}</span>
        <strong>{label}</strong>
        {hubNote && <small>{hubNote}</small>}
      </button>
      <svg className="branch-lines" viewBox={`0 0 100 ${height}`} preserveAspectRatio="none" aria-hidden="true">
        {rows.map((r, i) => {
          const y = mid + (i - (rows.length - 1) / 2) * ROW;
          const d = `M0 ${mid} C45 ${mid} 50 ${y} 100 ${y}`;
          return (
            <g key={r.id} fill="none" stroke={color}>
              <path d={d} strokeOpacity={r.active ? 0.3 : 0.1} strokeWidth="9" vectorEffect="non-scaling-stroke" />
              <path d={d} strokeOpacity={r.active ? 1 : 0.65} strokeWidth="1.2" vectorEffect="non-scaling-stroke" />
            </g>
          );
        })}
      </svg>
      {rows.length === 0 ? <div className="branch-empty">{empty}</div> : (
        <ul className="branch-rows" aria-label={rowsLabel}>
          {rows.map((r) => {
            const body = (
              <>
                <span className={`branch-dot ${r.kind ?? 'item'}`} aria-hidden="true" />
                <span className="branch-text"><strong>{r.title}</strong>{r.note && <small>{r.note}</small>}</span>
              </>
            );
            return (
              <li key={r.id} className={r.active ? 'active' : undefined}>
                {r.onSelect ? <button type="button" aria-pressed={!!r.active} onClick={r.onSelect}>{body}</button> : <div className="branch-item">{body}</div>}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
