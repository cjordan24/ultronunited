// One inspector for an agent, wherever it was selected: on the orb, in a field, or in a mission's
// team. A permanent agent is always its canonical definition from the server; a temporary
// specialist exists only on the mission whose team contains it.
import { fieldOf, linksOf } from '../orb/topology.ts';
import { AgentInspector } from '../pages/AgentInspector.tsx';
import { href } from '../route.ts';
import { Frame, useWorkspace } from '../workspace.tsx';

export function AgentPanel({ id }: { id: string }) {
  const { agents, team, mission, topology, reload } = useWorkspace();
  const node = topology.nodes.find((n) => n.id === id) ?? null;
  const agent = agents.find((a) => a.id === id) ?? null;
  const specialist = team?.specialists.find((s) => s.id === id) ?? null;
  const part = team?.permanent.find((p) => p.agentId === id) ?? null;
  const field = node && node.kind !== 'core' ? fieldOf(node.fields[0]) : null;
  const back = field ? { to: ['field', field.key], label: field.label } : undefined;
  const hue = field ? `rgb(${field.rgb.join(' ')})` : undefined;
  const links = linksOf(topology, id);
  const title = (other: string) => topology.nodes.find((n) => n.id === other)?.title ?? other;

  if (agent) {
    return (
      <AgentInspector key={agent.id} agent={agent} onChanged={reload.agents} back={back} hue={hue}
        fields={node ? node.fields.map((k) => fieldOf(k).label).join(' · ') : ''}>
        {mission && (
          <p data-testid="agent-assignment">
            {part
              ? <><span className="badge user">On this mission's team</span> <span className="small">{part.reason}</span></>
              : <span className="badge planned">Defined · not on the selected mission's team</span>}
          </p>
        )}
        {links.length > 0 && (
          <details className="more">
            <summary>Related agents · {links.length}</summary>
            <ul className="tight" aria-label="Related agents">
              {links.map((l) => {
                const other = l.from === id ? l.to : l.from;
                return <li key={other}><a href={href('agent', other)}>{title(other)}</a> <span className="muted">· {l.basis === 'named' ? 'named in a definition' : 'inferred from shared roles'}</span></li>;
              })}
            </ul>
          </details>
        )}
      </AgentInspector>
    );
  }
  if (specialist && mission) {
    return (
      <Frame title={specialist.role} eyebrow="Temporary specialist" label={`${specialist.role} inspector`} back={back} hue={hue}
        foot={<a className="btn primary" href={`/api/assignments/${mission.id}/team/agents/${specialist.id}.md?download`}>Download {specialist.id}.md</a>}>
        <p className="muted small">For “{mission.title}” · {specialist.origin === 'model' ? 'defined by the model' : 'from a template'} · a definition, not launched</p>
        <p><span className="badge user">On this mission's team</span> <span className="small">{specialist.justification}</span></p>
        <h3>Assigned tasks · {specialist.taskBoundaries.length}</h3>
        <ul className="tight small" aria-label="Assigned tasks">{specialist.taskBoundaries.slice(0, 3).map((t) => <li key={t}>{t}</li>)}{specialist.taskBoundaries.length > 3 && <li className="muted">and {specialist.taskBoundaries.length - 3} more, in its agent file</li>}</ul>
        <details className="more">
          <summary>Permissions and limits</summary>
          <dl className="facts">
            <dt>Objective</dt><dd>{specialist.objective}</dd>
            <dt>Files</dt><dd className="mono">{specialist.files.join(', ') || 'none listed'}</dd>
            <dt>Tools</dt><dd className="mono">{specialist.tools.join(', ')}</dd>
            <dt>Model preference</dt><dd className="mono">{specialist.model}</dd>
            <dt>Must not</dt><dd>{specialist.prohibited.map((t) => <div key={t}>{t}</div>)}</dd>
            <dt>Budget</dt><dd>{specialist.maxBudget}</dd>
          </dl>
        </details>
      </Frame>
    );
  }
  return <Frame title="Not on this orb">{agents.length > 0 && <p className="muted">That agent is not part of the library or of the selected mission's team.</p>}</Frame>;
}
