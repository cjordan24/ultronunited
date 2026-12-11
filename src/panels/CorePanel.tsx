// The core: where the selected mission stands, what is waiting on the user, and the one next step.
// Every line is read from stored records. Nothing here is live execution unless a run or session
// record says Running.
import { itemsOf, useMissionRecords } from '../pages/records.ts';
import { href } from '../route.ts';
import type { ManagedWorkflowSummary } from '../../shared/schemas.ts';
import { get } from '../api.ts';
import { Menu, Pager, useData, usePage } from '../ui.tsx';
import { acceptedOf, Frame, pendingOf, plural, useWorkspace } from '../workspace.tsx';
import { objectiveOf } from './MissionPanel.tsx';

export function CorePanel() {
  const { project, projects, mission, missions, team, runs, sessions, ready } = useWorkspace();
  const { data: records } = useMissionRecords(project?.id ?? '');
  // What is waiting on the user, across every mission in scope. Counts come from stored records only.
  const waiting = (records ?? []).flatMap(({ mission: m, requests, team: t }) => {
    const n = itemsOf(m, 'mission-control');
    return [
      ...requests.filter((r) => r.status === 'open').map((r) => ({ key: r.id, link: 'Scope-change request', rest: `: ${r.description}`, to: ['mission', m.id, 'review'] })),
      ...(n ? [{ key: `${m.id}-r`, link: `${plural(n, 'recommendation')} to review`, rest: ` in “${m.title}”`, to: ['mission', m.id, 'review'] }] : []),
      ...(t.uncovered.length ? [{ key: `${m.id}-u`, link: `${plural(t.uncovered.length, 'task')} with no agent`, rest: ` in “${m.title}”`, to: ['mission', m.id, 'team'] }] : []),
    ];
  });
  // A workflow's claims wait on the Director too: an owner's checked box is never a verification.
  const { data: workflows } = useData(() => (project ? get<ManagedWorkflowSummary[]>(`/projects/${project.id}/workflows`) : Promise.resolve([])), [project?.id]);
  for (const w of workflows ?? []) if (w.counts.claimed) waiting.unshift({ key: `wf-${w.id}`, link: `${plural(w.counts.claimed, 'claimed task')} to verify`, rest: ` in “${w.title}”`, to: ['workflow', w.id, 'decisions'] });
  const pager = usePage(waiting, 2);
  const liveRun = runs.find((r) => r.status === 'Running');
  const liveSession = sessions.find((s) => s.status === 'Running' && s.role === 'single');

  const pending = mission ? pendingOf(mission) : 0;
  const open = mission ? (records?.find((r) => r.mission.id === mission.id)?.requests.filter((r) => r.status === 'open').length ?? 0) : 0;
  const tasks = mission ? acceptedOf(mission, 'tasks').length : 0;
  const members = (team?.permanent.length ?? 0) + (team?.specialists.length ?? 0);
  const next = !mission ? null
    : pending + open > 0 ? { label: `Decide ${plural(pending + open, 'item')}`, to: ['mission', mission.id, 'review'] }
      : tasks === 0 ? { label: Object.values(mission.structure.sections).flat().length ? 'Add a task' : 'Run the pre-pass', to: ['mission', mission.id] }
        : team && team.uncovered.length > 0 ? { label: `Resolve ${plural(team.uncovered.length, 'uncovered task')}`, to: ['mission', mission.id, 'team'] }
          : { label: 'Export for Claude Code', to: ['mission', mission.id, 'export'] };

  return (
    <Frame title={mission ? mission.title : project ? project.name : 'Mission Control'} eyebrow={mission ? `${project?.name ?? 'No project'} · mission` : 'Core'} label="Core"
      foot={(
        <>
          {next
            ? <a className="btn primary" href={href(...next.to)}>{next.label}</a>
            : projects.length === 0 && ready
              ? <a className="btn primary" href={href('project', 'new')}>Register a project</a>
              : <a className="btn primary" href={href('mission', 'new')}>Write a prompt</a>}
          <Menu label="More">
            <a className="btn" href={href('field', 'plan', 'missions')}>All missions and their states</a>
            <a className="btn" href={href('agent', 'project-manager')}>Project Manager definition</a>
            <a className="btn" href={href('project')}>Project details</a>
            <a className="btn" href={href('program')}>Program map and planner</a>
            <a className="btn" href={href('workflow')}>Task manager</a>
          </Menu>
        </>
      )}>
      {(liveRun || liveSession) && (
        <p role="status" className="alert">
          <span className="badge ok">▶ Running</span>{' '}
          {liveRun
            ? <a href={href('field', 'verify', 'run', liveRun.id)}>Run: {liveRun.units.filter((u) => u.status === 'Running').length} of {plural(liveRun.units.length, 'unit')} running</a>
            : <a href={href('field', 'verify', 'session', liveSession!.id)}>One session running</a>}
          <span className="muted small"> · cost is reported when a session ends</span>
        </p>
      )}
      {mission ? (
        <dl className="facts" aria-label="Mission state">
          <dt>Objective</dt><dd className="clamp two">{objectiveOf(mission)}</dd>
          <dt>Progress</dt><dd>{plural(tasks, 'task')} accepted · team of {members} · <span className="badge planned">{mission.state}</span></dd>
        </dl>
      ) : (
        <p className="muted">{projects.length === 0 && ready ? 'Register a project, or paste a prompt below to start without one.' : `${plural(missions.length, 'mission')}${project ? '' : ' across all projects'}. Paste a prompt below, or choose a mission above.`}</p>
      )}
      <h3>Waiting on you{waiting.length ? ` · ${waiting.length}` : ''}</h3>
      <ul className="tight waiting" aria-label="Outstanding decisions">
        {pager.shown.map((w) => <li key={w.key}><a href={href(...w.to)}>{w.link}</a>{w.rest}</li>)}
        {records && waiting.length === 0 && <li className="muted">Nothing is waiting.</li>}
      </ul>
      <Pager {...pager} label="decision page" />
    </Frame>
  );
}
