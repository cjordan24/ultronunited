import { EXECUTION_STATES } from '../../shared/features.ts';
import { Empty, ModuleHeader } from '../ui.tsx';

export function MissionMonitor() {
  return (
    <>
      <ModuleHeader module="mission-monitor" />
      <Empty title="No sessions to show">
        Mission Control cannot start or observe Claude Code sessions yet, so there is no activity, test, or usage data. Nothing on this page is live.
      </Empty>
      <section className="panel" style={{ marginTop: '1rem' }}>
        <h2>Execution states</h2>
        <p className="muted">The states a mission will move through once supervision exists. Every assignment is currently a Draft.</p>
        <ul className="states">{EXECUTION_STATES.map((s) => <li key={s}>{s}</li>)}</ul>
      </section>
    </>
  );
}
