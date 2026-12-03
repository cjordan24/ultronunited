import { useEffect, useMemo, useRef, useState } from 'react';
import { MODULES, type ModuleKey } from '../shared/features.ts';
import type { Assignment, Project } from '../shared/schemas.ts';
import { api, get } from './api.ts';
import { FIELDS, type FieldKey } from './orb/topology.ts';
import { AgentHQ } from './pages/AgentHQ.tsx';
import type { Agent } from './pages/AgentInspector.tsx';
import type { SettingsInfo } from './pages/Analysis.tsx';
import { History } from './pages/History.tsx';
import { Home, type OrbRoute } from './pages/Home.tsx';
import { Mission, NewMission } from './pages/Mission.tsx';
import { MissionMonitor } from './pages/MissionMonitor.tsx';
import { Policies } from './pages/Policies.tsx';
import { Projects } from './pages/Projects.tsx';
import { PromptLab } from './pages/PromptLab.tsx';
import { go, store, useProjectId } from './state.ts';
import { ErrorNote, Field, useData } from './ui.tsx';

const PAGES: Record<ModuleKey, () => React.JSX.Element> = {
  projects: Projects, 'prompt-lab': PromptLab, 'agent-hq': AgentHQ,
  'mission-monitor': MissionMonitor, history: History, policies: Policies,
};
const SHORT: Record<ModuleKey, string> = {
  projects: 'Projects', 'prompt-lab': 'Prompts', 'agent-hq': 'Agents', 'mission-monitor': 'Monitor', history: 'History', policies: 'Rules',
};

type Route = { kind: 'orb'; orb: OrbRoute } | { kind: 'new' } | { kind: 'mission'; id: string } | { kind: 'page'; page: ModuleKey };

// Every view has its own address, so reload, back and forward all restore it.
function parse(): Route {
  const [head, arg] = window.location.hash.replace(/^#\/?/, '').split('/');
  if (head in PAGES) return { kind: 'page', page: head as ModuleKey };
  if (head === 'field' && FIELDS.some((f) => f.key === arg)) return { kind: 'orb', orb: { view: 'field', field: arg as FieldKey } };
  if (head === 'agent' && arg) return { kind: 'orb', orb: { view: 'agent', id: arg } };
  if (head === 'mission' && arg === 'new') return { kind: 'new' };
  if (head === 'mission' && arg) return { kind: 'mission', id: arg };
  return { kind: 'orb', orb: { view: 'overview' } };
}

export function App() {
  const [route, setRoute] = useState<Route>(parse);
  const [palette, setPalette] = useState(false);
  const [settings, setSettings] = useState(false);
  const [projectId, setProjectId] = useProjectId();
  const { data: projects, reload: reloadProjects } = useData(() => get<Project[]>('/projects'));

  useEffect(() => {
    const onHash = () => { setRoute(parse()); reloadProjects(); };
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setPalette(true); }
    };
    window.addEventListener('hashchange', onHash);
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('hashchange', onHash); window.removeEventListener('keydown', onKey); };
  }, [reloadProjects]);

  const page = route.kind === 'page' ? route.page : null;
  const Page = page ? PAGES[page] : null;

  return (
    <div className={`shell${page ? ' workspace' : ' cosmos'}`}>
      <header className="topbar">
        <a className="brand" href="#/" aria-label="Mission Control home">
          <span className="brand-mark" aria-hidden="true">✦</span>
          <span>CodeStar<small>Mission Control</small></span>
        </a>
        <label className="project-pick">
          <span className="muted">Project</span>
          <select aria-label="Current project" value={projects?.some((p) => p.id === projectId) ? projectId : ''} onChange={(e) => setProjectId(e.target.value)}>
            <option value="">All projects</option>
            {projects?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
        <div className="top-actions">
          <a className="btn pill small-pill" href="#/mission/new">+ New mission</a>
          <button className="btn icon" onClick={() => setPalette(true)} aria-label="Search" title="Search (Ctrl or ⌘ K)">⌕</button>
          <button className="btn icon" onClick={() => setSettings(true)} aria-label="Settings" title="Settings">⚙</button>
        </div>
        <nav className="nav" aria-label="Modules">
          <ul>
            {MODULES.map((m) => (
              <li key={m.key}>
                <a href={`#/${m.key}`} aria-current={page === m.key ? 'page' : undefined}>
                  <span className="nav-full">{m.label}</span>
                  <span className="nav-short">{SHORT[m.key]}</span>
                </a>
              </li>
            ))}
          </ul>
        </nav>
      </header>
      <main className="main" key={route.kind === 'page' ? route.page : route.kind === 'mission' ? route.id : route.kind}>
        {route.kind === 'orb' && <Home route={route.orb} />}
        {route.kind === 'new' && <NewMission />}
        {route.kind === 'mission' && <Mission id={route.id} />}
        {Page && <Page />}
      </main>
      {palette && <Palette projects={projects ?? []} onClose={() => setPalette(false)} />}
      {settings && <SettingsDialog onClose={() => setSettings(false)} />}
    </div>
  );
}

function useDialog(onClose: () => void) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal(); // native modal: focus is held inside and Escape closes it
    return () => dialog.close();
  }, []);
  return { ref, onClose, onClick: (e: React.MouseEvent) => { if (e.target === ref.current) onClose(); } };
}

// Search across everything that has an address: fields, agents, missions, projects, workspaces.
function Palette({ projects, onClose }: { projects: Project[]; onClose: () => void }) {
  const dialog = useDialog(onClose);
  const { data: agents } = useData(() => get<Agent[]>('/agents'));
  const { data: missions } = useData(() => get<Assignment[]>('/assignments'));
  const [query, setQuery] = useState('');
  const entries = useMemo(() => [
    { kind: 'Action', label: 'New mission', run: () => go('mission/new') },
    { kind: 'Action', label: 'Overview', run: () => go('') },
    ...FIELDS.map((f) => ({ kind: 'Field', label: f.label, run: () => go(`field/${f.key}`) })),
    ...(agents ?? []).map((a) => ({ kind: 'Agent', label: a.title, run: () => go(`agent/${a.id}`) })),
    ...(missions ?? []).map((a) => ({ kind: 'Mission', label: a.title, run: () => { store('mc.assignment', a.id); go(`mission/${a.id}`); } })),
    ...projects.map((p) => ({ kind: 'Project', label: p.name, run: () => { store('mc.project', p.id); go(''); } })),
    ...MODULES.map((m) => ({ kind: 'Workspace', label: m.label, run: () => go(m.key) })),
  ], [agents, missions, projects]);
  const shown = entries.filter((e) => `${e.kind} ${e.label}`.toLowerCase().includes(query.trim().toLowerCase())).slice(0, 12);
  const pick = (run: () => void) => { run(); onClose(); };

  return (
    <dialog {...dialog} className="dialog palette" aria-label="Search">
      <form onSubmit={(e) => { e.preventDefault(); if (shown[0]) pick(shown[0].run); }}>
        <input type="text" aria-label="Search fields, agents, missions, projects and workspaces" placeholder="Search…" autoFocus value={query} onChange={(e) => setQuery(e.target.value)} />
      </form>
      <ul className="results" aria-label="Results">
        {shown.map((e) => <li key={`${e.kind}-${e.label}`}><button type="button" onClick={() => pick(e.run)}><small>{e.kind}</small> {e.label}</button></li>)}
        {shown.length === 0 && <li className="muted">Nothing matches.</li>}
      </ul>
      <button className="btn small" onClick={onClose}>Close</button>
    </dialog>
  );
}

function SettingsDialog({ onClose }: { onClose: () => void }) {
  const dialog = useDialog(onClose);
  const { data: info, reload } = useData(() => get<SettingsInfo>('/settings'));
  const [calm, setCalm] = useState(() => localStorage.getItem('mc.motion') === 'off');
  const [error, setError] = useState<string | null>(null);
  const save = (patch: Record<string, unknown>) => api('PATCH', '/settings', patch).then(() => { setError(null); reload(); }, (e: Error) => setError(e.message));

  return (
    <dialog {...dialog} className="dialog" aria-label="Settings">
      <h2>Settings</h2>
      <label className="row">
        <input type="checkbox" checked={calm} onChange={(e) => { setCalm(e.target.checked); localStorage.setItem('mc.motion', e.target.checked ? 'off' : 'on'); window.dispatchEvent(new Event('mc-motion')); }} />
        Still orb (no ambient motion)
      </label>
      <p className="muted small">Motion is also off whenever your system asks for reduced motion.</p>
      {info && (
        <>
          <Field label="Default analysis model">
            <select value={info.settings.defaultModel} onChange={(e) => save({ defaultModel: e.target.value })}>
              {info.models.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
            </select>
          </Field>
          <Field label="Spending cap per model call (USD)" hint="A call that could cost more is not sent.">
            <input type="text" inputMode="decimal" key={info.settings.capUsd} defaultValue={info.settings.capUsd.toFixed(2)} onBlur={(e) => { const v = Number(e.target.value); if (v !== info.settings.capUsd) save({ capUsd: v }); }} />
          </Field>
          <p className="muted small">API key: {info.llmConfigured ? 'configured in the server environment' : 'not configured. Only the pre-pass is available'}. Prices dated {info.pricesAsOf}.</p>
        </>
      )}
      <ErrorNote error={error} />
      <button className="btn" onClick={onClose}>Done</button>
    </dialog>
  );
}
