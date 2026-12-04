import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { Orb } from '../../src/orb/Orb.tsx';
import { buildTopology, CORE_ID } from '../../src/orb/topology.ts';
import { api, ApiError, type ReposResponse, type SessionState } from './api.ts';
import { AgentPanel, AgentsPanel, NewAgentPanel } from './panels/Agents.tsx';
import { KitPanel, KitsPanel } from './panels/Kits.tsx';
import { MonitorPanel, problems, RepoPanel } from './panels/Monitor.tsx';
import { SettingsPanel } from './panels/Settings.tsx';
import { ToolPanel, ToolsPanel } from './panels/Tools.tsx';
import { go, href, stationOf, useRoute, type Station } from './route.ts';
import { STANDARD_AGENTS, useSaved } from './store.ts';
import { WorkspaceContext, type Workspace } from './workspace.tsx';

// The four stations on the orb's ring. Each is a real button, so the app works without the canvas.
const STATIONS: Array<{ key: Station; label: string; glyph: string; rgb: string; to: string[]; x: number; y: number }> = [
  { key: 'monitor', label: 'Monitor', glyph: '◎', rgb: '255 140 48', to: [], x: 14, y: 10 },
  { key: 'discover', label: 'Discover', glyph: '◈', rgb: '255 200 87', to: ['tools'], x: 86, y: 12 },
  { key: 'farm', label: 'Bot farm', glyph: '▲', rgb: '232 44 62', to: ['agents'], x: 88, y: 88 },
  { key: 'kits', label: 'New project', glyph: '➤', rgb: '250 232 190', to: ['kits'], x: 12, y: 90 },
];

export function App() {
  const route = useRoute();
  const [saved, update] = useSaved();
  const [session, setSession] = useState<SessionState | null>(null);
  const [repos, setRepos] = useState<ReposResponse | null>(null);
  const [reposError, setReposError] = useState<string | null>(null);
  const [loadingRepos, setLoadingRepos] = useState(false);

  const refreshSession = useCallback(() => {
    api.session().then(setSession, (e: Error) => setReposError(e.message));
  }, []);
  useEffect(refreshSession, [refreshSession]);

  const ready = !!session && !session.blocked && (!session.passcodeRequired || session.signedIn);
  const refreshRepos = useCallback(() => {
    setLoadingRepos(true);
    setReposError(null);
    api.repos().then(setRepos, (e: Error) => {
      if (e instanceof ApiError && e.status === 401) refreshSession();
      setReposError(e.message);
    }).finally(() => setLoadingRepos(false));
  }, [refreshSession]);
  useEffect(() => { if (ready) refreshRepos(); }, [ready, refreshRepos]);

  // The visible height follows an on-screen keyboard, so the document never scrolls.
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const fit = () => document.documentElement.style.setProperty('--vvh', `${vv.height}px`);
    fit();
    vv.addEventListener('resize', fit);
    return () => vv.removeEventListener('resize', fit);
  }, []);

  const agents = useMemo(() => [...STANDARD_AGENTS, ...saved.agents], [saved.agents]);
  const topology = useMemo(() => buildTopology(agents), [agents]);
  const kit = route.panel === 'kit' ? saved.kits.find((k) => k.id === route.id) : null;
  const highlight = useMemo(() => (kit && route.panel === 'kit' && route.step === 'agents' ? new Set(kit.agentIds) : undefined), [kit, route]);
  const active = route.panel === 'agent' ? route.id : null;
  const station = stationOf(route);

  // On a stage too small for 44 px targets that don't overlap, the orb is a backdrop and the
  // inspector's "Go to" control carries the same destinations. The orb stays mounted.
  const stage = useRef<HTMLDivElement>(null);
  const [tight, setTight] = useState(false);
  useEffect(() => {
    const sizes = new ResizeObserver(([entry]) => setTight(Math.min(entry.contentRect.width, entry.contentRect.height) < 372));
    sizes.observe(stage.current!);
    return () => sizes.disconnect();
  }, []);
  const open = route.panel !== 'core';

  useEffect(() => {
    const names: Record<string, string> = { core: 'Monitor', repo: 'Repository', tools: 'Discover', tool: 'Discover', agents: 'Bot farm', agent: 'Bot farm', 'agent-new': 'Bot farm', kits: 'New project', kit: 'New project', settings: 'Settings' };
    document.title = `${names[route.panel]} · Mission Control Cloud`;
  }, [route.panel]);

  const attention = repos?.repos.filter((r) => problems(r).length > 0).length ?? 0;
  const ws: Workspace = { route, session, repos, reposError, loadingRepos, refreshRepos, refreshSession, saved, update, agents };

  return (
    <WorkspaceContext.Provider value={ws}>
      <div className={`ws cloud${open ? ' open' : ''}`}>
        <header className="ws-head">
          <a className="brand" href="#/" aria-label="Mission Control Cloud home"><span className="brand-mark" aria-hidden="true">◎</span></a>
          <select aria-label="Repository" value={route.panel === 'repo' ? route.repo : ''} onChange={(e) => (e.target.value ? go('repo', ...e.target.value.split('/')) : go())}>
            <option value="">{repos ? `All repositories${attention ? ` · ${attention} need attention` : ''}` : 'Repositories'}</option>
            {repos?.repos.map((r) => <option key={r.repo} value={r.repo}>{r.repo}</option>)}
          </select>
          {session?.mode === 'public' && <a className="badge planned ws-state" href={href('settings')}>Public only</a>}
          {session?.signedIn && <span className="badge ok ws-state">Signed in</span>}
          <a className="btn icon" href={href('settings')} aria-label="Settings">⚙</a>
        </header>

        <div className="ws-stage" ref={stage} onClick={(e) => { if (e.target === e.currentTarget && open) go(); }}>
          {/* One orb for every view. It is never unmounted; selecting something only turns it toward the selection. */}
          <div className={`cloud-orb${tight ? ' tight' : ''}`}>
            <Orb topology={topology} active={active} highlight={highlight} backdrop={tight} showFields={false} agentsLabel="Agents"
              onNode={(n) => (n.id === CORE_ID ? go() : go('agent', n.id))} />
            {!tight && (
              <ul className="stations" aria-label="Stations">
                {STATIONS.map((s) => (
                  <li key={s.key} style={{ left: `${s.x}%`, top: `${s.y}%` }} className={`orb-field${station === s.key ? ' active' : ''}`}>
                    <button type="button" aria-pressed={station === s.key} onClick={() => go(...s.to)} style={{ '--hue': `rgb(${s.rgb})` } as CSSProperties}>
                      <span aria-hidden="true">{s.glyph}</span> {s.label}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        <aside className="ws-panel">
          {route.panel === 'core' && <MonitorPanel />}
          {route.panel === 'repo' && <RepoPanel key={route.repo} repo={route.repo} handoff={route.handoff} />}
          {route.panel === 'tools' && <ToolsPanel />}
          {route.panel === 'tool' && <ToolPanel key={route.id} id={route.id} />}
          {route.panel === 'agents' && <AgentsPanel />}
          {route.panel === 'agent' && <AgentPanel key={`${route.id}/${route.view}`} id={route.id} view={route.view} />}
          {route.panel === 'agent-new' && <NewAgentPanel />}
          {route.panel === 'kits' && <KitsPanel />}
          {route.panel === 'kit' && <KitPanel key={route.id} id={route.id} step={route.step} />}
          {route.panel === 'settings' && <SettingsPanel />}
        </aside>
      </div>
    </WorkspaceContext.Provider>
  );
}
