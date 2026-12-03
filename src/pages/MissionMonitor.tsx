import { EXECUTION_STATES } from '../../shared/features.ts';
import { useProjectId } from '../state.ts';
import { Empty, ErrorNote, ModuleHeader } from '../ui.tsx';
import { itemsOf, useMissionRecords, type MissionRecord } from './records.ts';

// Planning milestones only, each computed from stored records. There is no execution to report:
// nothing here says running, passed, failed, or deployed.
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
  return (
    <>
      <ModuleHeader module="mission-monitor" />
      <Empty title="No sessions to show">
        Mission Control cannot start or observe Claude Code sessions yet, so there is no activity, test, or usage data. Nothing on this page is live.
      </Empty>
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
      <section className="panel" style={{ marginTop: '1rem' }}>
        <h2>Execution states</h2>
        <p className="muted">The states a mission will move through once supervision exists. Every assignment is currently a Draft.</p>
        <ul className="states">{EXECUTION_STATES.map((s) => <li key={s}>{s}</li>)}</ul>
      </section>
    </>
  );
}
