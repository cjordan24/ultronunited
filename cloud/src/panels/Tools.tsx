import { useMemo, useState } from 'react';
import { CATALOG, KIND_LABEL, type Kind } from '../catalog.ts';
import { go, href } from '../route.ts';
import { CopyButton } from '../ui.tsx';
import { blankKit } from './Kits.tsx';
import { Frame, toolById, usePager, useWorkspace } from '../workspace.tsx';

const SHORT: Record<Kind, string> = { 'claude-code': 'Claude Code', 'mcp-server': 'MCP', 'claude-api': 'API', resource: 'Directory' };
const HUE = 'rgb(255 200 87)';

export function ToolsPanel() {
  const { saved, update } = useWorkspace();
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
  const { items, pager } = usePager(list, 6, `${q}|${kind}`);

  const startKit = () => {
    const k = blankKit(saved.savedTools);
    update((s) => ({ ...s, kits: [k, ...s.kits] }));
    go('kit', k.id, 'brief');
  };

  return (
    <Frame title="Discover" eyebrow={`${CATALOG.length} tools · checked ${CATALOG[0].verifiedOn}`} hue={HUE}
      foot={<button type="button" className="btn primary" disabled={saved.savedTools.length === 0} onClick={startKit}>New project with {saved.savedTools.length} saved</button>}>
      <input type="search" className="search" placeholder="Search" aria-label="Search tools" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="chips" role="group" aria-label="Filter">
        {(['all', 'claude-code', 'mcp-server', 'claude-api', 'resource', 'saved'] as const).map((k) => (
          <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)}>
            {k === 'all' ? 'All' : k === 'saved' ? `★ ${saved.savedTools.length}` : SHORT[k]}
          </button>
        ))}
      </div>
      <ul className="rows" aria-label="Tools">
        {items.map((t) => (
          <li key={t.id}>
            <a href={href('tool', t.id)}>
              <span>{t.name}</span>
              {saved.savedTools.includes(t.id) && <span aria-label="saved">★</span>}
              <small>{SHORT[t.kind]}</small>
            </a>
          </li>
        ))}
      </ul>
      {list.length === 0 && <p className="muted">0</p>}
      {pager}
    </Frame>
  );
}

export function ToolPanel({ id }: { id: string }) {
  const { saved, update } = useWorkspace();
  const t = toolById(id);
  if (!t) return <Frame title="Not found" eyebrow="Discover" back={{ to: ['tools'], label: 'Discover' }}><p className="muted">{id}</p></Frame>;
  const on = saved.savedTools.includes(t.id);
  const toggle = () => update((s) => ({ ...s, savedTools: on ? s.savedTools.filter((x) => x !== t.id) : [...s.savedTools, t.id] }));
  return (
    <Frame title={t.name} eyebrow={KIND_LABEL[t.kind]} hue={HUE} back={{ to: ['tools'], label: 'Discover' }}
      foot={<>
        <button type="button" className={on ? 'btn' : 'btn primary'} aria-pressed={on} onClick={toggle}>{on ? '★ Saved' : '☆ Save'}</button>
        <a className="btn" href={t.source.url} target="_blank" rel="noreferrer">{t.source.label} ↗</a>
      </>}>
      <p className="clamp two">{t.summary}</p>
      {t.install && (
        <div className="cmd">
          <code>{t.install}</code>
          <CopyButton text={t.install} className="btn small" />
        </div>
      )}
      <dl className="facts compact">
        <dt>Publisher</dt><dd>{t.source.publisher}</dd>
        <dt>Checked</dt><dd>{t.verifiedOn}</dd>
        {t.mcp && <><dt>.mcp.json</dt><dd><code>{t.mcp.name}</code></dd></>}
      </dl>
      {t.mcp?.note && <p className="warn small">{t.mcp.note}</p>}
    </Frame>
  );
}
