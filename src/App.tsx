// The single workspace: one header, the orb, the prompt composer and one inspector. The orb is
// mounted here once and never leaves; selecting a field, an agent or a mission only changes what
// the inspector beside it shows. Nothing in this file starts work or calls a model.
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import type { Assignment, ManagedWorkflowSummary, Notification, Project, Run, Session, Team } from '../shared/schemas.ts';
import { api, get } from './api.ts';
import { Orb } from './orb/Orb.tsx';
import { buildTopology, CORE_ID, FIELDS } from './orb/topology.ts';
import type { Agent } from './pages/AgentInspector.tsx';
import type { SettingsInfo } from './pages/Analysis.tsx';
import { AgentPanel } from './panels/AgentPanel.tsx';
import { CorePanel } from './panels/CorePanel.tsx';
import { FieldPanel } from './panels/FieldPanel.tsx';
import { MissionPanel } from './panels/MissionPanel.tsx';
import { ProjectPanel } from './panels/ProjectPanel.tsx';
import { InventoryPanel } from './program/Inventory.tsx';
import { Overview, PlannedForm, Recommendations } from './program/Overview.tsx';
import { ScreensInspector } from './program/Screens.tsx';
import { moduleName, programTopology } from './program/model.ts';
import { ProposalPanel } from './program/Proposal.tsx';
import { WorkflowPanel } from './manager/WorkflowPanel.tsx';
import { NodeSheet } from './program/Sheet.tsx';
import { StageBar, StageView } from './program/Stage.tsx';
import { Tray } from './program/Tray.tsx';
import { useProgram } from './program/useProgram.ts';
import { go, href, parse, type Route } from './route.ts';
import { store, useMissionId, useProjectId } from './state.ts';
import { ErrorNote, Field, Ledger, Menu, useData } from './ui.tsx';
import { ACTIVITY, Frame, useWorkspace, WorkspaceContext, type Workspace } from './workspace.tsx';

const elapsed = (from: string, now: number) => { const s = Math.max(0, Math.round((now - Date.parse(from)) / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

export function App() {
  const [route, setRoute] = useState<Route>(parse);
  const [palette, setPalette] = useState(false);
  const [settings, setSettings] = useState(false);
  const [projectId, setProjectId] = useProjectId();
  const [missionId, setMissionId] = useMissionId();
  const { data: projects, reload: reloadProjects } = useData(() => get<Project[]>('/projects'));
  const { data: agents, error, reload: reloadAgents } = useData(() => get<Agent[]>('/agents'));
  const { data: all, reload: reloadMissions } = useData(() => get<Assignment[]>('/assignments'));
  const project = projects?.find((p) => p.id === projectId) ?? null;
  const missions = useMemo(() => (all ?? []).filter((a) => !project || a.projectId === project.id), [all, project]);
  const mission = missions.find((a) => a.id === missionId) ?? null;
  const { data: team, reload: reloadTeam } = useData(() => (mission ? get<Team>(`/assignments/${mission.id}/team`) : Promise.resolve(null)), [mission?.id, mission?.updatedAt]);
  const scope = project ? `?projectId=${project.id}` : '';
  const { data: activity, reload: reloadActivity } = useData(() => Promise.all([get<Run[]>(`/runs${scope}`), get<Session[]>(`/sessions${scope}`)]), [scope]);
  const runs = activity?.[0] ?? [];
  const sessions = activity?.[1] ?? [];
  const liveRuns = runs.filter((r) => r.status === 'Running');
  const liveSessions = sessions.filter((s) => s.status === 'Running' && s.role === 'single');
  const live = liveRuns.length + liveSessions.length;
  const [now, setNow] = useState(Date.now);
  // The task manager's place in the header: the project's workflow and its unread notifications, read from records.
  const { data: workflows } = useData(() => (project ? get<ManagedWorkflowSummary[]>(`/projects/${project.id}/workflows`) : Promise.resolve([])), [project?.id, route.panel]);
  const { data: unreadNotes } = useData(() => (project && workflows?.length ? get<Notification[]>(`/notifications?projectId=${project.id}&unread=1&limit=200`) : Promise.resolve([])), [project?.id, workflows?.length, route, liveRuns.length]);
  const workflow = workflows?.[0] ?? null;

  useEffect(() => {
    const onHash = () => { setRoute(parse()); reloadActivity(); };
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setPalette(true); return; }
      if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('dialog[open]')) return;
      // Escape first leaves a field being typed in, so a draft is never lost to it; then it closes the inspector.
      const el = document.activeElement as HTMLElement | null;
      if (el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) el.blur();
      else if (parse().panel !== 'core') go();
    };
    window.addEventListener('hashchange', onHash);
    window.addEventListener('keydown', onKey);
    window.addEventListener(ACTIVITY, reloadActivity);
    return () => { window.removeEventListener('hashchange', onHash); window.removeEventListener('keydown', onKey); window.removeEventListener(ACTIVITY, reloadActivity); };
  }, [reloadActivity]);

  // While something is recorded as running, its record is re-read; otherwise nothing polls.
  useEffect(() => {
    if (!live) return;
    const timer = setInterval(() => { setNow(Date.now()); reloadActivity(); }, 1500);
    return () => clearInterval(timer);
  }, [live, reloadActivity]);
  useEffect(() => { if (!live) reloadMissions(); }, [live]); // eslint-disable-line react-hooks/exhaustive-deps
  // When a run or session ends, the program view checks the repository for what changed, so the inventory follows the work.
  const wasLive = useRef(false);
  const refreshProgram = useRef<() => Promise<void>>(async () => {});
  useEffect(() => { if (wasLive.current && live === 0) void refreshProgram.current(); wasLive.current = live > 0; }, [live]);

  // An address that names a mission selects it, and its project with it, so a bookmark opens whole.
  useEffect(() => {
    if (route.panel !== 'mission' || !all) return;
    const named = all.find((a) => a.id === route.id);
    if (!named) return;
    if (named.id !== missionId) setMissionId(named.id);
    if (project && named.projectId !== project.id) setProjectId(named.projectId ?? '');
  }, [route, all]); // eslint-disable-line react-hooks/exhaustive-deps

  // The on-screen keyboard shrinks the visual viewport; the workspace follows it. Only while the
  // space is that short does typing a prompt draw the orb back and set the inspector aside; when the
  // keyboard goes, the layout returns even if the prompt still has focus.
  const [short, setShort] = useState(false);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const fit = () => { document.documentElement.style.setProperty('--vvh', `${vv.height}px`); setShort(vv.height < 560); };
    fit();
    vv.addEventListener('resize', fit);
    return () => vv.removeEventListener('resize', fit);
  }, []);

  // The program view's own layout needs a project; without one the inspector says so and the workspace stays as it is.
  const inProgram = route.panel === 'program' && !!project;
  const program = useProgram(project?.id ?? '', inProgram);
  refreshProgram.current = inProgram ? program.refresh : async () => {};
  const [inventory, setInventory] = useState(() => { const v = localStorage.getItem('mc.inventory'); return v ? v === 'open' : window.innerWidth >= 1100; }); // open on a wide screen, closed on a small one, until the user chooses
  const toggleInventory = () => setInventory((open) => { localStorage.setItem('mc.inventory', open ? 'closed' : 'open'); return !open; });
  const agentTopology = useMemo(() => buildTopology(agents ?? [], team?.specialists ?? []), [agents, team]);
  // In the program view the same orb shows the connected program's modules. Whatever is open or ticked is always on it.
  const open_ = program.graph && route.panel === 'program' ? program.byId.get(route.id) : undefined;
  const proposedKeys = useMemo(() => program.proposals.filter((p) => p.status !== 'rejected' && p.status !== 'implemented').flatMap((p) => p.targets), [program.proposals]);
  const programView = useMemo(
    () => (inProgram && program.graph && project ? programTopology(program.graph, project.name, [...program.selected, ...(open_ ? [open_.kind === 'module' ? open_.key : open_.module] : []), ...proposedKeys.filter((k) => k.startsWith('module:'))], proposedKeys) : null),
    [inProgram, program.graph, program.selected, open_, proposedKeys, project],
  );
  const topology = programView?.topology ?? agentTopology;
  const members = useMemo(() => new Set([...(team?.permanent.map((p) => p.agentId) ?? []), ...(team?.specialists.map((s) => s.id) ?? [])]), [team]);
  const running = liveRuns.filter((r) => r.assignmentId === mission?.id).flatMap((r) => r.units.filter((u) => u.status === 'Running').map((u) => u.agentId)).join(' ');
  const marks = useMemo(() => {
    const m = new Map<string, 'team' | 'running'>();
    for (const id of members) m.set(id, 'team');
    for (const id of running.split(' ').filter(Boolean)) m.set(id, 'running');
    return m;
  }, [members, running]);

  const active = route.panel === 'agent' ? route.id : open_ ? (open_.kind === 'module' ? open_.key : open_.module) : null;
  // In the mission flow and in Design & Build the orb lights the mission's actual team; any other field lights its own agents.
  const showTeam = !inProgram && !!mission && members.size > 0 && (route.panel === 'mission' || (route.panel === 'field' && (route.field === 'build' || route.field === 'plan')));
  const focus = route.panel === 'field' && !showTeam && !inProgram ? route.field : null;
  const [composing, setComposing] = useState(false);
  // On a stage too small for 44px targets that do not overlap, the orb is a backdrop and the labelled
  // "Go to" control in the inspector carries the same destinations. The orb itself stays mounted.
  const stage = useRef<HTMLDivElement>(null);
  const [tight, setTight] = useState(false);
  useEffect(() => {
    const sizes = new ResizeObserver(([entry]) => setTight(Math.min(entry.contentRect.width, entry.contentRect.height) < 372));
    sizes.observe(stage.current!);
    return () => sizes.disconnect();
  }, []);
  const open = route.panel !== 'core';

  const ws: Workspace = {
    route, ready: all !== null, projects: projects ?? [], project, missions, mission, agents: agents ?? [], team, topology: agentTopology, runs, sessions, program,
    reload: { projects: reloadProjects, missions: reloadMissions, agents: reloadAgents, team: reloadTeam, activity: reloadActivity },
    selectProject: (id) => { setProjectId(id); if (id && mission && mission.projectId !== id) setMissionId(''); },
    selectMission: setMissionId,
  };

  const stopAll = () => Promise.all([
    ...liveRuns.map((r) => api('POST', `/runs/${r.id}/stop`, {})), ...liveSessions.map((s) => api('POST', `/sessions/${s.id}/stop`, {})),
  ]).then(reloadActivity, reloadActivity);
  const first = liveRuns[0] ?? liveSessions[0];

  return (
    <WorkspaceContext.Provider value={ws}>
      <div className={`ws${open ? ' open' : ''}${composing && short ? ' composing' : ''}${inProgram ? ` program${inventory ? ' left-open' : ''}${route.panel === 'program' && route.view === 'screens' ? ' screens' : ''}` : ''}`}>
        <header className="ws-head">
          <a className="brand" href="#/" aria-label="Mission Control home"><span className="brand-mark" aria-hidden="true">✦</span></a>
          <select aria-label="Current project" value={project?.id ?? ''} onChange={(e) => { if (e.target.value.startsWith('#')) go(...e.target.value.slice(2).split('/')); else ws.selectProject(e.target.value); }}>
            <option value="">All projects</option>
            {projects?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            <optgroup label="Manage">
              <option value="#/project">Project details…</option>
              <option value="#/project/new">Register a project…</option>
            </optgroup>
          </select>
          <select aria-label="Current mission" value={mission?.id ?? ''} onChange={(e) => { if (e.target.value) go('mission', e.target.value); else { setMissionId(''); go(); } }}>
            <option value="">{missions.length ? 'No mission selected' : 'No missions yet'}</option>
            {missions.map((a) => <option key={a.id} value={a.id}>{a.title}</option>)}
          </select>
          {mission && !live && <span className="badge planned ws-state" title="Stored state of the selected mission">{mission.state}</span>}
          {live > 0 && first && (
            <span className="ws-live" role="status" aria-label="Recorded as running">
              <span className="badge ok">▶ Running {elapsed(first.startedAt, now)}</span>
              <button type="button" className="btn stop" onClick={stopAll}>{live > 1 ? `Stop all (${live})` : liveRuns.length ? 'Stop run' : 'Stop session'}</button>
            </span>
          )}
          {workflow && (
            <a className="btn icon tm" href={href('workflow', workflow.id, 'decisions')} aria-label={`Task manager decisions, ${unreadNotes?.length ?? 0} unread notifications`} title="Task manager: decisions and notifications">
              <span aria-hidden="true">☰</span>{unreadNotes?.length ? <span className="count" aria-hidden="true">{unreadNotes.length}</span> : null}
            </a>
          )}
          <button className="btn icon" onClick={() => setSettings(true)} aria-label="Settings" title="Settings and search (Ctrl or ⌘ K)">⚙</button>
        </header>

        <div className="ws-stage" ref={stage} onClick={(e) => { if (e.target === e.currentTarget && open) go(); }}>
          <ErrorNote error={error} />
          {/* One orb for every view. It is never unmounted; selecting something only turns it toward the selection. */}
          <Orb topology={topology} focus={focus} active={active} highlight={showTeam ? members : undefined} marks={marks} backdrop={tight || (inProgram && route.panel === 'program' && route.view !== 'orbs')}
            agentsLabel={programView ? 'Modules' : undefined} showFields={!inProgram} badges={programView ? new Map([...programView.proposed].map((k) => [k, 'proposed'])) : undefined}
            describe={programView ? (n) => (n.kind === 'core' ? `${n.title}, the program: open its overview` : `${moduleName(programView.byKey.get(n.id) ?? { name: n.title })}, module${programView.proposed.has(n.id) ? ', changes proposed' : ''}`) : undefined}
            onField={(k) => go('field', k)}
            onNode={(n) => (programView ? (n.id === 'program:core' ? go('program', route.panel === 'program' ? route.view : 'orbs') : go('program', route.panel === 'program' ? route.view : 'orbs', programView.byKey.get(n.id)?.id ?? '')) : n.id === CORE_ID ? go() : go('agent', n.id))} />
          {inProgram && route.panel === 'program' && <StageBar route={route} hidden={tight ? 0 : programView?.hidden ?? 0} inventoryOpen={inventory} onInventory={toggleInventory} />}
          {inProgram && route.panel === 'program' && <StageView route={route} program={program} />}
        </div>

        {inProgram && route.panel === 'program' && inventory && <InventoryPanel route={route} onClose={toggleInventory} />}

        <aside className="ws-panel">
          {route.panel === 'core' && <CorePanel />}
          {route.panel === 'mission' && <MissionPanel key={route.id} id={route.id} view={route.view} arg={route.arg} />}
          {route.panel === 'field' && <FieldPanel field={route.field} view={route.view} arg={route.arg} />}
          {route.panel === 'agent' && <AgentPanel key={route.id} id={route.id} />}
          {route.panel === 'project' && <ProjectPanel view={route.view} />}
          {route.panel === 'program' && <ProgramInspector route={route} />}
          {route.panel === 'workflow' && <WorkflowPanel route={route} />}
        </aside>

        {inProgram && route.panel === 'program' ? <Tray route={route} /> : <Composer focusNow={route.panel === 'core' && !!route.compose} onComposing={setComposing} />}
      </div>
      {palette && <Palette onClose={() => setPalette(false)} />}
      {settings && <SettingsDialog onClose={() => setSettings(false)} onSearch={() => { setSettings(false); setPalette(true); }} />}
    </WorkspaceContext.Provider>
  );
}

// The prompt composer. The draft is kept while the user looks at anything else, and the prompt is
// stored exactly as typed. The free pre-pass is the default; nothing here calls a model.
function Composer({ focusNow, onComposing }: { focusNow: boolean; onComposing: (v: boolean) => void }) {
  const { project, reload, selectMission } = useWorkspace();
  const [prompt, setPrompt] = useState(() => sessionStorage.getItem('mc.draft') ?? '');
  const [title, setTitle] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { sessionStorage.setItem('mc.draft', prompt); }, [prompt]);
  useEffect(() => { if (focusNow) box.current?.focus(); }, [focusNow]);

  async function start(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const withPrepass = (e.nativeEvent as SubmitEvent).submitter?.getAttribute('value') !== 'none';
    // The title is only a label. The prompt itself is sent and stored exactly as typed.
    const name = title.trim() || prompt.trim().split('\n')[0].slice(0, 80) || 'Untitled mission';
    setBusy(true);
    try {
      const created = await api<Assignment>('POST', '/assignments', { projectId: project?.id ?? null, title: name, originalPrompt: prompt });
      if (withPrepass) await api('POST', `/assignments/${created.id}/analyse`, { mode: 'prepass' });
      setPrompt(''); setTitle(''); setError(null);
      reload.missions();
      selectMission(created.id);
      go('mission', created.id);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="ws-dock" onSubmit={start} aria-label="New mission" onFocus={() => onComposing(true)} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) onComposing(false); }}>
      <textarea ref={box} name="prompt" required aria-label="New prompt" aria-describedby="dock-hint" placeholder="Paste a prompt" value={prompt} onChange={(e) => setPrompt(e.target.value)} />
      <div className="dock-actions">
        <button className="btn primary" type="submit" name="next" value="prepass" disabled={busy}>Save and run pre-pass</button>
        <Menu label="More">
          <Field label="Mission title" hint="Optional. Left empty, the first line of the prompt is used."><input type="text" maxLength={160} value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
          <button className="btn" type="submit" name="next" value="none" disabled={busy}>Save without analysis</button>
        </Menu>
      </div>
      <p className="muted small dock-hint" id="dock-hint">Saved exactly as typed{project ? ` to ${project.name}` : ', with no project'}. The pre-pass is free and uses no model.</p>
      <ErrorNote error={error} />
    </form>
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

// Search across everything that has an address: fields, agents, missions and projects.
function Palette({ onClose }: { onClose: () => void }) {
  const dialog = useDialog(onClose);
  const { agents, projects } = useWorkspace();
  const { data: missions } = useData(() => get<Assignment[]>('/assignments'));
  const [query, setQuery] = useState('');
  const entries = useMemo(() => [
    { kind: 'Action', label: 'New mission', run: () => go('mission', 'new') },
    { kind: 'Action', label: 'Core', run: () => go() },
    { kind: 'Action', label: 'Project details', run: () => go('project') },
    { kind: 'Action', label: 'Program map', run: () => go('program') },
    { kind: 'Action', label: 'Task manager', run: () => go('workflow') },
    ...FIELDS.map((f) => ({ kind: 'Field', label: f.label, run: () => go('field', f.key) })),
    ...agents.map((a) => ({ kind: 'Agent', label: a.title, run: () => go('agent', a.id) })),
    ...(missions ?? []).map((a) => ({ kind: 'Mission', label: a.title, run: () => go('mission', a.id) })),
    ...projects.map((p) => ({ kind: 'Project', label: p.name, run: () => { store('mc.project', p.id); go(); } })),
  ], [agents, missions, projects]);
  const shown = entries.filter((e) => `${e.kind} ${e.label}`.toLowerCase().includes(query.trim().toLowerCase())).slice(0, 12);
  const pick = (run: () => void) => { run(); onClose(); };

  return (
    <dialog {...dialog} className="dialog palette" aria-label="Search">
      <form onSubmit={(e) => { e.preventDefault(); if (shown[0]) pick(shown[0].run); }}>
        <input type="text" aria-label="Search fields, agents, missions and projects" placeholder="Search…" autoFocus value={query} onChange={(e) => setQuery(e.target.value)} />
      </form>
      <ul className="results" aria-label="Results">
        {shown.map((e) => <li key={`${e.kind}-${e.label}`}><button type="button" onClick={() => pick(e.run)}><small>{e.kind}</small> {e.label}</button></li>)}
        {shown.length === 0 && <li className="muted">Nothing matches.</li>}
      </ul>
      <button className="btn small" onClick={onClose}>Close</button>
    </dialog>
  );
}

function SettingsDialog({ onClose, onSearch }: { onClose: () => void; onSearch: () => void }) {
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
      <Ledger />
      <ErrorNote error={error} />
      <div className="row">
        <button className="btn" onClick={onSearch}>Search…</button>
        <a className="btn" href={href('field', 'memory', 'audit')} onClick={onClose}>Audit log</a>
        <button className="btn primary" onClick={onClose}>Done</button>
      </div>
    </dialog>
  );
}

// Which inspector the address opens in the program view: the overview, a node's sheet, a proposal, or one of the two forms.
function ProgramInspector({ route }: { route: Extract<Route, { panel: 'program' }> }) {
  const { project, program } = useWorkspace();
  if (!project) return <Frame title="Program map" eyebrow="Program" label="Program inspector" back={null}><p className="muted">Choose a project in the header. A program map is read from a connected project's repository.</p></Frame>;
  if (route.id === 'analysis') return <Recommendations view={route.view} />;
  if (route.id === 'node') return <PlannedForm view={route.view} />;
  if (route.view === 'flow' && (route.id === 'new' || program.proposals.some((p) => p.id === route.id))) return <ProposalPanel id={route.id} step={route.step} />;
  const node = route.id ? program.byId.get(route.id) : undefined;
  if (node) return <NodeSheet key={node.id} node={node} view={route.view} />;
  if (route.view === 'screens') return <ScreensInspector route={route} />;
  return <Overview view={route.view} />;
}
