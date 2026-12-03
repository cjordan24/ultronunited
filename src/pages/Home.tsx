// The orb views: overview, functional focus and agent focus. Everything shown here is read from
// the same API the workspaces use. Nothing on this page is live execution, and nothing here
// calls a model.
import { useMemo, useState } from 'react';
import { CURRENT_PHASE, ROADMAP } from '../../shared/features.ts';
import type { Assignment, GitHistory, Handoff, Policy, Project, Team } from '../../shared/schemas.ts';
import { get } from '../api.ts';
import { Branch, type BranchRow } from '../orb/Branch.tsx';
import { Orb } from '../orb/Orb.tsx';
import { buildTopology, CORE_ID, fieldOf, FIELDS, linksOf, membersOf, type FieldKey } from '../orb/topology.ts';
import { go, useMissionId, useProjectId } from '../state.ts';
import { ErrorNote, useData } from '../ui.tsx';
import { AgentInspector, type Agent } from './AgentInspector.tsx';
import { itemsOf, useMissionRecords } from './records.ts';

export type OrbRoute = { view: 'overview' } | { view: 'field'; field: FieldKey } | { view: 'agent'; id: string };

const hue = (key: FieldKey) => `rgb(${fieldOf(key).rgb.join(' ')})`;
const pending = (a: Assignment) => Object.values(a.structure.sections).flat().filter((i) => i!.source === 'mission-control').length;
const accepted = (a: Assignment, key: keyof Assignment['structure']['sections']) => (a.structure.sections[key] ?? []).filter((i) => i.source === 'user');

export function Home({ route }: { route: OrbRoute }) {
  const [projectId] = useProjectId();
  const [missionId, setMissionId] = useMissionId();
  const { data: agents, error, reload } = useData(() => get<Agent[]>('/agents'));
  const { data: projects } = useData(() => get<Project[]>('/projects'));
  const { data: all } = useData(() => get<Assignment[]>('/assignments'));
  const project = projects?.find((p) => p.id === projectId) ?? null;
  // A selected project scopes everything; with none selected, missions of every project are listed.
  const missions = useMemo(() => (all ?? []).filter((a) => !project || a.projectId === project.id), [all, project]);
  const mission = missions.find((a) => a.id === missionId) ?? null;
  const { data: team } = useData(() => (mission ? get<Team>(`/assignments/${mission.id}/team`) : Promise.resolve(null)), [mission?.id, mission?.updatedAt]);

  // Temporary specialists appear only when the selected mission's team really contains them.
  const topology = useMemo(() => buildTopology(agents ?? [], team?.specialists ?? []), [agents, team]);
  const field = route.view === 'field' ? fieldOf(route.field) : null;
  const node = route.view === 'agent' ? topology.nodes.find((n) => n.id === route.id) ?? null : null;
  const agent = node && node.kind !== 'specialist' ? agents?.find((a) => a.id === node.id) ?? null : null;
  const specialist = node?.kind === 'specialist' ? team?.specialists.find((s) => s.id === node.id) ?? null : null;
  const openNode = (id: string) => go(`agent/${id}`);
  const crumb = field ? field.label : node ? node.title : 'Overview';
  const [sheet, setSheet] = useState(true); // phone only: the inspector sheet can be folded away

  return (
    <div className="orbit">
      <div className="orbit-main">
        <p className="eyebrow">{project ? project.name : 'All projects'} / {crumb}</p>
        <div className="orbit-title">
          <div>
            <h1>{field ? field.label : node ? node.title : 'Mission Control'}</h1>
            <p className="muted">{field ? field.summary : node ? (node.kind === 'specialist' ? 'Temporary specialist on the selected mission.' : node.kind === 'core' ? 'The coordinating core.' : 'Permanent agent.') : 'One intelligence. Interconnected responsibilities.'}</p>
          </div>
          <a className="btn pill" href="#/mission/new">+ New mission</a>
        </div>
        <ErrorNote error={error} />

        <div className={`orb-wrap${route.view === 'overview' ? '' : ' focus'}`}>
          {/* One orb throughout: in a focus view it stays behind the branches, turned toward the selection. */}
          <Orb topology={topology} backdrop={route.view !== 'overview'} focus={field?.key ?? (node && node.kind !== 'core' ? node.fields[0] : null)} active={node?.id ?? null}
            onField={(k) => go(`field/${k}`)} onNode={(n) => openNode(n.id)} />
        {field && (
          <Branch color={hue(field.key)} glyph={field.glyph} label={field.label} onHub={() => go('')} hubAction="Return to the overview" rowsLabel={`Agents in ${field.label}`}
            rows={membersOf(topology, field.key).map((n): BranchRow => ({
              id: n.id, title: n.title, kind: n.kind === 'specialist' ? 'specialist' : 'permanent',
              note: `${n.kind === 'specialist' ? 'Temporary specialist' : 'Permanent definition'}${n.fields.length > 1 ? ` · also in ${n.fields.filter((k) => k !== field.key).map((k) => fieldOf(k).label).join(', ')}` : ''}`,
              onSelect: () => openNode(n.id),
            }))}
            empty="No agent's definition places it mainly in this field. The core coordinates it." />
        )}
        {node && (
          <Branch color={hue(node.fields[0])} glyph={node.kind === 'specialist' ? '◇' : node.kind === 'core' ? '✦' : '●'} label={node.title}
            hubNote={node.fields.map((k) => fieldOf(k).label).join(' · ')} onHub={() => go(node.fields.length && node.kind !== 'core' ? `field/${node.fields[0]}` : '')}
            hubAction={node.kind === 'core' ? 'Return to the overview' : `Return to ${fieldOf(node.fields[0]).label}`} rowsLabel={`What ${node.title} does`}
            rows={[
              ...(agent?.responsibilities ?? []).map((r, i): BranchRow => ({ id: `r${i}`, title: r, note: 'Responsibility in its definition' })),
              ...(specialist?.taskBoundaries ?? []).map((t, i): BranchRow => ({ id: `t${i}`, title: t, note: `Assigned task in "${mission?.title}"`, active: true })),
              ...(team?.permanent.filter((p) => p.agentId === node.id) ?? []).map((p): BranchRow => ({ id: 'team', title: p.reason, note: `Its part in "${mission?.title}"`, active: true })),
            ]} />
        )}
        </div>
        {route.view === 'overview' && <p className="muted center">Select a field or an agent to explore it.</p>}

        <ul className="legend" aria-label="Fields">
          {FIELDS.map((f) => (
            <li key={f.key}>
              <a href={`#/field/${f.key}`} aria-current={field?.key === f.key ? 'true' : undefined} style={{ '--hue': hue(f.key) } as React.CSSProperties}>
                <span aria-hidden="true">{f.glyph}</span> {f.label}
              </a>
            </li>
          ))}
        </ul>
      </div>

      <aside className={`orbit-side${route.view === 'overview' ? '' : ` sheet${sheet ? '' : ' folded'}`}`}>
        {route.view !== 'overview' && (
          <div className="row sheet-bar">
            <a className="btn back" href="#/">← Overview</a>
            <button className="btn sheet-toggle" aria-expanded={sheet} onClick={() => setSheet((v) => !v)}>{sheet ? 'Hide details' : 'Show details'}</button>
          </div>
        )}

        {route.view === 'overview' && (
          <section className="panel" aria-label="Mission brief">
            <p className="eyebrow">Mission brief</p>
            <h2>{missions.length === 0 ? 'Ready to plan' : `${missions.length} mission${missions.length === 1 ? '' : 's'}`}</h2>
            {missions.length === 0
              ? <p className="muted">Start with a prompt, then review the proposed work and team.</p>
              : (
                <ul className="missions" aria-label="Missions">
                  {missions.slice(0, 6).map((a) => (
                    <li key={a.id}>
                      <a href={`#/mission/${a.id}`} onClick={() => setMissionId(a.id)}>
                        <strong>{a.title}</strong>
                        <small>{accepted(a, 'tasks').length} accepted task{accepted(a, 'tasks').length === 1 ? '' : 's'} · {pending(a)} recommendation{pending(a) === 1 ? '' : 's'} to review</small>
                      </a>
                    </li>
                  ))}
                </ul>
              )}
            <dl className="facts compact">
              <dt>Agent library</dt><dd>{agents?.length ?? 0} definitions</dd>
              <dt>Execution</dt><dd>Not connected</dd>
              <dt>Build</dt><dd>Phase {CURRENT_PHASE} of {ROADMAP.length}</dd>
            </dl>
            <a className="btn wide" href={`#/agent/${CORE_ID}`}>Project context and decisions →</a>
          </section>
        )}

        {field && <FieldPanel field={field.key} project={project} mission={mission} team={team} missions={missions} members={membersOf(topology, field.key).map((n) => ({ id: n.id, title: n.title }))} />}

        {agent && (
          <AgentInspector key={agent.id} agent={agent} onChanged={reload} heading="h2">
            {node!.kind === 'core' && <Decisions project={project} />}
            <Relations id={agent.id} topology={topology} />
          </AgentInspector>
        )}
        {specialist && mission && (
          <section className="panel inspector" aria-label={`${specialist.role} inspector`}>
            <h2>{specialist.role}</h2>
            <p className="muted">Temporary specialist for “{mission.title}” · {specialist.origin === 'model' ? 'defined by the model' : 'from a template'} · not launched</p>
            <p>{specialist.objective}</p>
            <h3>Why it exists</h3>
            <p>{specialist.justification}</p>
            <div className="row section">
              <a className="btn primary" href={`/api/assignments/${mission.id}/team/agents/${specialist.id}.md?download`}>Download {specialist.id}.md</a>
              <a className="btn" href={`#/mission/${mission.id}`}>Open mission</a>
            </div>
            <details className="more">
              <summary>Tools and limits</summary>
              <dl className="facts">
                <dt>Tools</dt><dd className="mono">{specialist.tools.join(', ')}</dd>
                <dt>Model preference</dt><dd className="mono">{specialist.model}</dd>
                <dt>Must not</dt><dd>{specialist.prohibited.map((t) => <div key={t}>{t}</div>)}</dd>
                <dt>Budget</dt><dd>{specialist.maxBudget}</dd>
              </dl>
            </details>
          </section>
        )}
        {route.view === 'agent' && agents && !node && (
          <section className="panel"><h2>Not on this orb</h2><p className="muted">That agent is not part of the library or of the selected mission's team.</p></section>
        )}
      </aside>
    </div>
  );
}

function Relations({ id, topology }: { id: string; topology: ReturnType<typeof buildTopology> }) {
  const links = linksOf(topology, id);
  if (links.length === 0) return null;
  const title = (other: string) => topology.nodes.find((n) => n.id === other)?.title ?? other;
  return (
    <>
      <h3>Related agents</h3>
      <ul className="tight" aria-label="Related agents">
        {links.map((l) => {
          const other = l.from === id ? l.to : l.from;
          return <li key={other}><a href={`#/agent/${other}`}>{title(other)}</a> <span className="muted">· {l.basis === 'named' ? 'named in a definition' : 'inferred from shared roles'}</span></li>;
        })}
      </ul>
    </>
  );
}

// The core's view of the project: what is waiting on the user, across every mission in scope.
// Counts come from stored records only.
function Decisions({ project }: { project: Project | null }) {
  const { data: records } = useMissionRecords(project?.id ?? '');
  const waiting = (records ?? []).flatMap(({ mission, requests, team }) => {
    const n = itemsOf(mission, 'mission-control');
    return [
      ...(n ? [{ key: `${mission.id}-r`, link: `${n} recommendation${n === 1 ? '' : 's'} to review`, rest: ` in “${mission.title}”`, id: mission.id }] : []),
      ...requests.filter((r) => r.status === 'open').map((r) => ({ key: r.id, link: 'Scope-change request', rest: `: ${r.description}`, id: mission.id })),
      ...(team.uncovered.length ? [{ key: `${mission.id}-u`, link: `${team.uncovered.length} task${team.uncovered.length === 1 ? '' : 's'} with no agent`, rest: ` in “${mission.title}”`, id: mission.id }] : []),
    ];
  });
  return (
    <>
      <h3>Project context</h3>
      {project
        ? <p>{project.name} · <span className="mono">{project.scan?.gitBranch ?? 'no branch'}</span>{project.activePhase ? ` · ${project.activePhase}` : ''} <a href="#/projects">Open project</a></p>
        : <p className="muted">No project selected. Choose one in the bar above, or <a href="#/projects">register one</a>.</p>}
      <h3>Waiting on you</h3>
      <ul className="tight" aria-label="Outstanding decisions">
        {waiting.map((w) => <li key={w.key}><a href={`#/mission/${w.id}`}>{w.link}</a>{w.rest}</li>)}
        {records && waiting.length === 0 && <li className="muted">Nothing is waiting.</li>}
      </ul>
    </>
  );
}

// What a field currently holds, from stored data. Each field opens the workspace that edits it.
function FieldPanel({ field, project, mission, team, missions, members }: { field: FieldKey; project: Project | null; mission: Assignment | null; team: Team | null; missions: Assignment[]; members: { id: string; title: string }[] }) {
  const f = fieldOf(field);
  const { data: rules } = useData(() => (field === 'govern' ? Promise.all([get<Policy[]>('/policies'), project ? get<Policy[]>(`/policies?projectId=${project.id}`) : Promise.resolve([])]) : Promise.resolve(null)), [field, project?.id]);
  const { data: handoffs } = useData(() => (field === 'memory' ? get<Handoff[]>('/handoffs') : Promise.resolve(null)), [field]);
  // Counts of what the Historian holds for the selected project. Each is a stored row count, nothing more.
  const { data: memory } = useData(() => (field === 'memory' && project
    ? Promise.all([get<GitHistory>(`/projects/${project.id}/history`), get<unknown[]>(`/projects/${project.id}/records`), get<unknown[]>(`/projects/${project.id}/screenshots`)])
    : Promise.resolve(null)), [field, project?.id]);
  const count = (key: Parameters<typeof accepted>[1]) => (mission ? accepted(mission, key).length : 0);
  const facts: [string, string][] = {
    plan: [['Missions', String(missions.length)], ['Recommendations to review', String(missions.reduce((n, a) => n + pending(a), 0))]],
    build: [['Specialists on the selected mission', mission ? String(team?.specialists.length ?? 0) : 'No mission selected'], ['Tasks with no agent', mission ? String(team?.uncovered.length ?? 0) : 'No mission selected']],
    verify: [['Accepted testing items', mission ? String(count('testingStrategy')) : 'No mission selected'], ['Accepted acceptance criteria', mission ? String(count('acceptanceCriteria')) : 'No mission selected'], ['Recorded test runs', 'Not connected (Phase 3)']],
    release: [['Release activity', 'None recorded. Execution is not connected.']],
    memory: [
      ['Handoffs', handoffs ? String(handoffs.filter((h) => !project || h.projectId === project.id).length) : '…'],
      ['Commits read', !project ? 'No project selected' : memory ? (memory[0].readAt ? String(memory[0].commits.length) : 'Not read yet') : '…'],
      ['Decisions, bugs and failed approaches', !project ? 'No project selected' : memory ? String(memory[1].length) : '…'],
      ['Screenshots collected', !project ? 'No project selected' : memory ? String(memory[2].length) : '…'],
    ],
    govern: [['Global rules enabled', rules ? `${rules[0].filter((r) => r.enabled).length} of ${rules[0].length}` : '…'], ['Project rules', project ? (rules ? String(rules[1].length) : '…') : 'No project selected'], ['Enforcement', 'By hooks, where a mission is installed']],
  }[field] as [string, string][];

  return (
    <section className="panel" aria-label={`${f.label} field`}>
      <p className="eyebrow" style={{ color: hue(field) }}>{f.glyph} Field</p>
      <h2>{f.label}</h2>
      <p className="muted">{f.summary}</p>
      <dl className="facts compact">{facts.map(([k, v]) => <div key={k} style={{ display: 'contents' }}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
      <h3>Agents here · {members.length}</h3>
      <ul className="tight">{members.map((m) => <li key={m.id}><a href={`#/agent/${m.id}`}>{m.title}</a></li>)}</ul>
      <p className="muted small">Shared agents are the same definition shown in more than one field, not copies. Placement is inferred from each definition's wording.</p>
      <a className="btn wide" href={`#/${f.workspace}`}>Open {f.workspaceLabel} →</a>
    </section>
  );
}
