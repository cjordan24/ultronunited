import { useMemo, useState } from 'react';
import { CATALOG, KIND_LABEL, type Kind } from '../catalog.ts';
import type { Saved } from '../store.ts';
import { Badge, CopyButton, Empty } from '../ui.tsx';

const KINDS = Object.keys(KIND_LABEL) as Kind[];

export function Discover({ saved, update, onStartKit }: { saved: Saved; update: (fn: (s: Saved) => Saved) => void; onStartKit: () => void }) {
  const [q, setQ] = useState('');
  const [kind, setKind] = useState<Kind | 'all' | 'saved'>('all');

  const list = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    return CATALOG.filter((t) => {
      if (kind === 'saved' ? !saved.savedTools.includes(t.id) : kind !== 'all' && t.kind !== kind) return false;
      const hay = `${t.name} ${t.summary} ${t.useFor} ${t.source.publisher} ${KIND_LABEL[t.kind]}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    });
  }, [q, kind, saved.savedTools]);

  const toggle = (id: string) =>
    update((s) => ({ ...s, savedTools: s.savedTools.includes(id) ? s.savedTools.filter((x) => x !== id) : [...s.savedTools, id] }));

  return (
    <div className="view">
      <div className="view-head">
        <div>
          <p className="eyebrow">Discover</p>
          <h1>Tools for working with Claude</h1>
          <p className="muted small">{CATALOG.length} entries, each from an official source, links checked {CATALOG[0].verifiedOn}. Save the ones you want and start a project with them.</p>
        </div>
        <button type="button" className="btn primary" onClick={onStartKit} disabled={saved.savedTools.length === 0}>
          New project with {saved.savedTools.length} saved
        </button>
      </div>

      <div className="filters">
        <input type="search" placeholder="Search tools" aria-label="Search tools" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="chips" role="group" aria-label="Filter">
          {(['all', ...KINDS, 'saved'] as const).map((k) => (
            <button key={k} type="button" className="chip" aria-pressed={kind === k} onClick={() => setKind(k)}>
              {k === 'all' ? 'All' : k === 'saved' ? `Saved (${saved.savedTools.length})` : KIND_LABEL[k]}
            </button>
          ))}
        </div>
      </div>

      {list.length === 0 && <Empty>No tools match.</Empty>}
      <div className="cards">
        {list.map((t) => {
          const on = saved.savedTools.includes(t.id);
          return (
            <article key={t.id} className="card tool">
              <header>
                <h2>{t.name}</h2>
                <Badge tone="plain">{KIND_LABEL[t.kind]}</Badge>
              </header>
              <p>{t.summary}</p>
              <p className="muted small"><strong>Use it for:</strong> {t.useFor}</p>
              {t.install && (
                <div className="cmd">
                  <code>{t.install}</code>
                  <CopyButton text={t.install} className="btn small" />
                </div>
              )}
              <footer>
                <a href={t.source.url} target="_blank" rel="noreferrer">{t.source.label}</a>
                <span className="muted small">{t.source.publisher} · checked {t.verifiedOn}</span>
                <button type="button" className="btn small" aria-pressed={on} onClick={() => toggle(t.id)}>{on ? 'Saved' : 'Save'}</button>
              </footer>
            </article>
          );
        })}
      </div>
    </div>
  );
}
