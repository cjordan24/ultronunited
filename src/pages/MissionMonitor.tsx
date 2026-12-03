import { EXECUTION_STATES } from '../../shared/features.ts';
import type { Run, Session } from '../../shared/schemas.ts';
import { get } from '../api.ts';
import { useProjectId } from '../state.ts';
import { Empty, ErrorNote, ModuleHeader, useData } from '../ui.tsx';
import { RunCard } from './Runs.tsx';
import { SessionCard } from './Sessions.tsx';
import { BlockedList, TestRunList } from './Enforcement.tsx';
import { itemsOf, useMissionRecords, type MissionRecord } from './records.ts';

// Planning milestones, each computed from stored records. The badge beside a mission's title is its
// stored state: Draft, or how its latest launched session stands. Sessions Mission Control launched and what hooks reported are shown
// separately, each from its own stored records.
function milestones({ mission, analyses, requests, team }: MissionRecord): { label: string; state: 'done' | 'wait' | 'none' }[] {
  const ok = analyses.filter((a) => a.status === 'ok').length;
  const accepted = itemsOf(mission, 'user');
  const waiting = itemsOf(mission, 'mission-control');
  const open = requests.filter((r) => r.status === 'open').length;
  const members = team.permanent.length + team.specialists.length;
  const tasks = (mission.structure.sections.tasks ?? []).filter((i) => i.source === 'user').length;
  const ready = tasks > 0 && team.uncovered.length === 0 && open === 0;
  return [
    { label: 'Prompt saved', state: 'done' },
    { label: ok ? `Analysed (${ok} run${ok === 1 ? '' : 's'})` : 'Not analysed', state: ok ? 'done' : 'none' },
    { label: `${accepted} item${accepted === 1 ? '' : 's'} accepted`, state: accepted ? 'done' : 'none' },
    ...(waiting ? [{ label: `${waiting} recommendation${waiting === 1 ? '' : 's'} to review`, state: 'wait' as const }] : []),
    ...(open ? [{ label: `${open} scope decision${open === 1 ? '' : 's'} pending`, state: 'wait' as const }] : []),
    { label: members ? `Team defined (${members})` : 'No team yet', state: members ? 'done' : 'none' },
    ...(team.uncovered.length ? [{ label: `${team.uncovered.length} task${team.uncovered.length === 1 ? '' : 's'} with no agent`, state: 'wait' as const }] : []),
    { label: ready ? 'Ready to export' : 'Not ready to export', state: ready ? 'done' : 'none' },
  ];
}
const SYMBOL = { done: '✓', wait: '!', none: '·' } as const;

export function MissionMonitor() {
  const [projectId] = useProjectId();
  const { data: records, error } = useMissionRecords(projectId);
  // A session that belongs to a run is shown inside that run.
  const { data: sessions, reload } = useData(() => get<Session[]>(`/sessions${projectId ? `?projectId=${projectId}` : ''}`).then((all) => all.filter((s) => s.role === 'single')), [projectId]);
  const { data: runs, reload: reloadRuns } = useData(() => get<Run[]>(`/runs${projectId ? `?projectId=${projectId}` : ''}`), [projectId]);
  const titleOf = (s: { assignmentId: string }) => records?.find((r) => r.mission.id === s.assignmentId)?.mission.title;
  return (
    <>
      <ModuleHeader module="mission-monitor" />
      {sessions?.length === 0 && runs?.length === 0 && (
        <Empty title="No sessions to show">
          No session or orchestrated run has been launched{projectId ? ' in the selected project' : ''}. A session is launched from a mission, under Run, once its enforcement is installed; an orchestrated run is started from the same place. Sessions you start yourself in a terminal are not listed; what their hooks report is under Hook records.
        </Empty>
      )}
      {sessions && sessions.length > 0 && (
        <section className="panel" aria-label="Sessions">
          <h2>Sessions</h2>
          <p className="muted">Sessions Mission Control launched{projectId ? ' in the selected project' : ''}, newest first. A running session is re-read once a second.</p>
          {sessions.map((s) => <SessionCard key={s.id} session={s} title={titleOf(s)} onChanged={reload} />)}
        </section>
      )}
      {runs && runs.length > 0 && (
        <section className="panel" style={{ marginTop: '1rem' }} aria-label="Orchestrated runs">
          <h2>Orchestrated runs</h2>
          <p className="muted">Runs Mission Control started{projectId ? ' in the selected project' : ''}, newest first: each unit in its own worktree and branch. A run in progress is re-read once a second. Nothing is merged by Mission Control.</p>
          {runs.map((r) => <RunCard key={r.id} run={r} title={titleOf(r)} onChanged={() => { reload(); reloadRuns(); }} />)}
        </section>
      )}
      <section className="panel" style={{ marginTop: '1rem' }} aria-label="Planning status">
        <h2>Planning status</h2>
        <p className="muted">Where each mission stands on paper, from stored records{projectId ? ' for the selected project' : ''}. Exports are not recorded, so “ready to export” means accepted tasks all have an agent and no scope decision is pending.</p>
        <ErrorNote error={error} />
        {records?.length === 0 && <p className="muted">No missions yet.</p>}
        <ul className="timeline">
          {records?.map((r) => (
            <li key={r.mission.id}>
              <a href={`#/mission/${r.mission.id}`}><strong>{r.mission.title}</strong></a> <span className="badge planned">{r.mission.state}</span>
              <ul className="milestones" aria-label={`Milestones for ${r.mission.title}`}>
                {milestones(r).map((m) => <li key={m.label} className={m.state}><span aria-hidden="true">{SYMBOL[m.state]}</span> {m.label}</li>)}
              </ul>
            </li>
          ))}
        </ul>
      </section>
      <section className="panel" style={{ marginTop: '1rem' }} aria-label="Hook records">
        <h2>Hook records</h2>
        <p className="muted">Actions blocked and test commands recorded by hooks installed from a mission. Each entry is one stored hook call; a session with no hooks installed leaves nothing here.</p>
        {records?.filter((r) => r.enforcement.install || r.enforcement.blocked.length || r.enforcement.testRuns.length).map((r) => (
          <div key={r.mission.id}>
            <h3><a href={`#/mission/${r.mission.id}`}>{r.mission.title}</a> {r.enforcement.install ? <span className="badge ok">Enforcement installed</span> : <span className="badge planned">Not installed now</span>}</h3>
            <BlockedList blocked={r.enforcement.blocked} />
            <TestRunList runs={r.enforcement.testRuns} />
          </div>
        ))}
        {records && !records.some((r) => r.enforcement.install || r.enforcement.blocked.length || r.enforcement.testRuns.length) && <p className="muted">No hook has reported anything.</p>}
      </section>
      <section className="panel" style={{ marginTop: '1rem' }}>
        <h2>Execution states</h2>
        <p className="muted">A mission is a Draft until a session or an orchestrated run is launched for it. After that it shows how the latest one stands: Running, Completed, Blocked, Cancelled or Failed. During a run it shows Verifying while the only sessions still going are read-only reviews. Planned and Awaiting Approval are not set by anything yet.</p>
        <ul className="states">{EXECUTION_STATES.map((s) => <li key={s}>{s}</li>)}</ul>
      </section>
    </>
  );
}
