// The left panel: everything the scan found, searchable, with ticks to analyse a few things or propose a change to them together.
import { useState } from 'react';
import { NODE_KINDS, NODE_STATUSES } from '../../shared/schemas.ts';
import { go, href, type Route } from '../route.ts';
import { Pager, usePage } from '../ui.tsx';
import { plural, useWorkspace } from '../workspace.tsx';
import { moduleName, searchNodes, type Filter } from './model.ts';
import { KIND_LABEL, STATUS_LABEL } from './Sheet.tsx';

type ProgramRoute = Extract<Route, { panel: 'program' }>;

export function InventoryPanel({ route, onClose }: { route: ProgramRoute; onClose: () => void }) {
  const { program, project, projects, selectProject } = useWorkspace();
  const [f, setF] = useState<Filter>({ q: '', kind: '', status: '' });
  const nodes = program.graph?.nodes.filter((n) => n.present || n.purpose || n.status === 'planned') ?? [];
  const results = searchNodes(nodes, f);
  const pager = usePage(results, 7);
  const view = route.view;
  return (
    <aside className="ws-left" aria-label="Program inventory">
      <header className="left-head">
        <select aria-label="Connected program" className="programs" value={project?.id ?? ''} onChange={(e) => { if (e.target.value === '+') go('project', 'new'); else selectProject(e.target.value); }}>
          {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          <option value="+">Connect another program…</option>
        </select>
        <button type="button" className="btn small" onClick={onClose} aria-label="Close the inventory">‹</button>
      </header>
      <input type="text" aria-label="Search the program" placeholder="Search functions, files, controls…" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} />
      <div className="row two">
        <select aria-label="Show kind" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as Filter['kind'] })}><option value="">All kinds</option>{NODE_KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}s</option>)}</select>
        <select aria-label="Show status" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value as Filter['status'] })}><option value="">Any status</option>{NODE_STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}</select>
      </div>
      <p className="muted small" role="status" aria-live="polite">{results.length === nodes.length ? plural(nodes.length, 'item') : `${results.length} of ${nodes.length}`}{program.selected.length ? ` · ${program.selected.length} ticked` : ''}</p>
      <ul className="inv" aria-label="Inventory">
        {pager.shown.map((n) => (
          <li key={n.id} className={n.id === route.id ? 'current' : ''}>
            <label className="tick"><input type="checkbox" checked={program.selected.includes(n.key)} onChange={() => program.toggle(n.key)} aria-label={`Tick ${moduleName(n)}`} /></label>
            <a href={href('program', view, n.id)} aria-current={n.id === route.id ? 'true' : undefined}>
              <span>{moduleName(n)}</span>
              <small>{n.region ? `Pin on ${n.region.screen}` : KIND_LABEL[n.kind]} · {STATUS_LABEL[n.status]}{n.present ? '' : ' · not found'}{n.kind !== 'module' && n.files[0] ? ` · ${n.files[0].split('/').slice(-2).join('/')}` : ''}</small>
            </a>
          </li>
        ))}
        {results.length === 0 && <li className="muted small">{program.graph ? 'Nothing matches.' : 'Reading the program…'}</li>}
      </ul>
      <Pager {...pager} label="inventory page" />
      <div className="row">
        <button type="button" className="btn small" disabled={program.selected.length === 0} onClick={program.clear}>Untick all</button>
        <button type="button" className="btn small" onClick={() => go('program', view, 'analysis')}>{program.selected.length ? 'Analyse ticked' : 'Analyse all'}</button>
      </div>
    </aside>
  );
}
