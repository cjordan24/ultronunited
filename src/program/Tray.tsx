// The bottom tray: the agents recommended for the open proposal, and once it is approved the agents assigned to its mission with
// what the stored records say about them. Recommended is the planner's answer; Assigned adds only facts read from stored runs and
// hook records. No record means "not started", never a guess. Nothing here starts anything.
import type { Enforcement, Team } from '../../shared/schemas.ts';
import { get } from '../api.ts';
import { href, type Route } from '../route.ts';
import { useData } from '../ui.tsx';
import { plural, useWorkspace } from '../workspace.tsx';
import { usePlan } from './Proposal.tsx';

type ProgramRoute = Extract<Route, { panel: 'program' }>;
const money = (n: number | null) => (n === null ? 'cost not reported' : `$${n.toFixed(2)} reported`);

export function Tray({ route }: { route: ProgramRoute }) {
  const { program, runs, sessions, agents } = useWorkspace();
  const proposal = route.view === 'flow' ? program.proposals.find((p) => p.id === route.id) ?? null : null;
  const { plan } = usePlan(proposal);
  const assigned = proposal?.assignmentId ?? '';
  const { data: team } = useData(() => (assigned ? get<Team>(`/assignments/${assigned}/team`) : Promise.resolve(null)), [assigned, proposal?.updatedAt]);
  const { data: enf } = useData(() => (assigned ? get<Enforcement>(`/assignments/${assigned}/enforcement`) : Promise.resolve(null)), [assigned, runs.length, sessions.length]);
  const run = runs.find((r) => r.assignmentId === assigned);
  const session = sessions.find((s) => s.assignmentId === assigned && s.role === 'single');
  const latest = program.proposals.find((p) => p.status !== 'rejected');

  if (!proposal) {
    return (
      <section className="ws-tray" aria-label="Agents">
        <h2>Agents</h2>
        <p className="muted small">{latest ? <>Open a proposal to see its team. <a href={href('program', 'flow', latest.id, 'team')}>Latest: {latest.title}</a></> : 'Propose a change to see the smallest team for it.'}</p>
      </section>
    );
  }
  const state = (agentId: string) => {
    const unit = run?.units.find((u) => u.agentId === agentId);
    return unit ? unit.status : run || session ? 'Not part of the run' : 'Not started';
  };
  const members = assigned && team
    ? [...team.permanent.map((p) => ({ id: p.agentId, title: p.title, kind: 'permanent' as const, edits: !!agents.find((a) => a.id === p.agentId && !a.readOnly), tasks: [] as string[] })), ...team.specialists.map((s) => ({ id: s.id, title: s.role, kind: 'specialist' as const, edits: true, tasks: [] as string[] }))]
    : (plan?.team ?? []).map((m) => ({ id: m.agentId, title: m.title, kind: m.kind, edits: m.edits, tasks: m.tasks }));
  members.sort((a, b) => Number(b.edits) - Number(a.edits)); // the ones that change files first
  const blocked = enf?.blocked.filter((b) => b.kind === 'scope' || b.kind === 'protected' || b.kind === 'detected').length ?? 0;
  const failed = enf?.testRuns.filter((t) => !t.passed).length ?? 0;
  return (
    <section className="ws-tray" aria-label="Agents">
      <h2>{assigned ? 'Assigned' : 'Recommended'}<span className="muted small"> · {proposal.title}</span></h2>
      <ul className="agents" aria-label={assigned ? 'Assigned agents' : 'Recommended agents'}>
        {members.map((m) => (
          <li key={m.id} className={`agent k-${m.kind}${m.edits ? '' : ' review'}`}>
            <a href={href('agent', m.id)} title={m.kind === 'specialist' ? 'Temporary specialist for this mission' : m.edits ? 'Permanent agent that changes files' : 'Permanent agent that reviews and supervises'}><span className="dot" aria-hidden="true" /><span>{m.title}</span>{m.tasks.length > 0 && <small>{m.tasks.join(' ')}</small>}{assigned && <small>{state(m.id)}</small>}</a>
          </li>
        ))}
        {plan && plan.tasks.some((t) => t.agent.kind === 'main') && <li className="agent k-main"><a href={href('program', 'flow', proposal.id, 'team')}><span className="dot" aria-hidden="true" /><span>Main session</span><small>{plan.tasks.filter((t) => t.agent.kind === 'main').map((t) => t.id).join(' ')}</small></a></li>}
        {members.length === 0 && <li className="muted small">{proposal.workflow ? 'No specialist is needed.' : 'Build the workflow to see the team.'}</li>}
      </ul>
      {assigned && (
        <p className="muted small" aria-label="Recorded activity">
          {run ? `Run ${run.status.toLowerCase()} · ${plural(run.units.length, 'unit')} · ${money(run.costUsd)}` : session ? `Session ${session.status.toLowerCase()} · ${money(session.costUsd)}` : 'No session or run has started.'}
          {' · '}{plural(blocked, 'edit')} blocked outside scope · {plural(failed, 'failed test run')}{enf?.install ? '' : ' · enforcement not installed, so edits and tests are not being recorded'}
        </p>
      )}
    </section>
  );
}
