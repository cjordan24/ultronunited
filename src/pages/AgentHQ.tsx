import { useMemo, useState } from 'react';
import type { Analysis, Assignment, GeneratedAgent, Team } from '../../shared/schemas.ts';
import { api, get } from '../api.ts';
import { Orb } from '../orb/Orb.tsx';
import { buildTopology } from '../orb/topology.ts';
import { Empty, ErrorNote, Field, ModuleHeader, useData } from '../ui.tsx';
import { AgentInspector, type Agent } from './AgentInspector.tsx';
import { usd, type SettingsInfo } from './Analysis.tsx';

export function AgentHQ() {
  const { data: agents, error, reload } = useData(() => get<Agent[]>('/agents'));
  const [selectedId, setSelectedId] = useState(() => sessionStorage.getItem('mc.agent') ?? 'project-manager');
  const selected = agents?.find((a) => a.id === selectedId);
  const topology = useMemo(() => buildTopology(agents ?? []), [agents]);

  return (
    <>
      <ModuleHeader module="agent-hq" actions={<a className="btn" href="/api/agents/manifest.json?download">Download manifest (JSON)</a>} />
      <div className="notice">
        These are definitions. Mission Control has not installed or launched any agent. To use one, save its Markdown file to <code>.claude/agents/</code> in a project, or pass the manifest's <code>agents</code> object to <code>claude --agents</code>.
      </div>
      <ErrorNote error={error} />
      <div className="constellation">
        <div>
          <Orb topology={topology} active={selectedId} agentsLabel="Permanent agents" showFields={false} onNode={(n) => setSelectedId(n.id)} />
          <p className="muted center">Position shows what each agent works on. Lines are inferred from the definitions, not observed activity.</p>
        </div>
        {selected && <AgentInspector key={selected.id} agent={selected} onChanged={reload} />}
      </div>
      <Factory />
    </>
  );
}

// The Dynamic Agent Factory: the smallest team for one saved assignment.
function Factory() {
  const { data: assignments } = useData(() => get<Assignment[]>('/assignments'));
  const { data: info } = useData(() => get<SettingsInfo>('/settings'));
  const [chosen, setChosen] = useState<string>(() => localStorage.getItem('mc.assignment') ?? '');
  const assignmentId = assignments?.some((a) => a.id === chosen) ? chosen : '';
  const { data: team, error, reload } = useData(() => (assignmentId ? get<Team>(`/assignments/${assignmentId}/team`) : Promise.resolve(null)), [assignmentId]);
  const [actionError, setActionError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const base = `/api/assignments/${assignmentId}/team`;

  async function askModel() {
    setBusy(true);
    setActionError(null);
    try {
      const { analysis } = await api<{ analysis: Analysis }>('POST', `/assignments/${assignmentId}/team/specialist`, {});
      setStatus(analysis.status === 'ok'
        ? `Specialist added. The API reported ${analysis.usage?.inputTokens.toLocaleString()} tokens in and ${analysis.usage?.outputTokens.toLocaleString()} out (${analysis.costUsd !== null ? usd(analysis.costUsd) : 'cost unknown'}).`
        : `No specialist was added: ${analysis.error}`);
      reload();
    } catch (err) {
      setActionError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel">
      <h2>Agent Factory</h2>
      <p className="muted">Picks the smallest team for one assignment. Specialists come from fixed templates, so the same assignment always gives the same team. A specialist is not created for work a permanent agent already does.</p>
      <Field label="Assignment" hint="Only items you stated or accepted in Prompt Lab are used.">
        <select value={assignmentId} onChange={(e) => { setChosen(e.target.value); localStorage.setItem('mc.assignment', e.target.value); setStatus(null); }}>
          <option value="">Choose an assignment</option>
          {assignments?.map((a) => <option key={a.id} value={a.id}>{a.title}</option>)}
        </select>
      </Field>
      <ErrorNote error={error ?? actionError} />
      {assignments?.length === 0 && <Empty title="No assignments yet">Create one in Prompt Lab first.</Empty>}
      {team && (
        <div data-testid="team">
          {team.permanent.length + team.specialists.length === 0 && <Empty title="No team needed yet">This assignment has no accepted tasks. Add or accept tasks in Prompt Lab.</Empty>}
          {team.permanent.length > 0 && (
            <div className="section">
              <h3>Permanent agents on this team</h3>
              <ul className="items" aria-label="Team: standing agents">
                {team.permanent.map((p) => <li key={p.agentId}><span><strong>{p.title}</strong>: {p.reason}</span></li>)}
              </ul>
            </div>
          )}
          {team.specialists.length > 0 && (
            <div className="section">
              <h3>Temporary specialists · {team.specialists.length} of at most {team.maxAgents}</h3>
              {team.specialists.map((g) => <Specialist key={g.id} agent={g} base={base} onRemoved={g.origin === 'model' ? () => api('DELETE', `/assignments/${assignmentId}/team/specialist/${g.id}`).then(reload, (e: Error) => setActionError(e.message)) : undefined} />)}
            </div>
          )}
          {team.declined.length > 0 && (
            <div className="section">
              <h3>Specialists not created</h3>
              <ul className="items" aria-label="Specialists not created">
                {team.declined.map((d) => <li key={d.role}><span><strong>{d.role}</strong>: {d.reason}</span></li>)}
              </ul>
            </div>
          )}
          {team.uncovered.length > 0 && (
            <div className="section">
              <h3>Tasks no template covers</h3>
              <ul aria-label="Tasks no template covers">{team.uncovered.map((t) => <li key={t}>{t}</li>)}</ul>
              <div className="row">
                <button className="btn" disabled={busy || !info?.llmConfigured} onClick={askModel}>{busy ? 'Asking…' : 'Ask the model for a specialist'}</button>
                <span className="muted grow">{info?.llmConfigured
                  ? `One call to the default model (${info.models.find((m) => m.id === info.settings.defaultModel)?.label}), capped at ${usd(info.settings.capUsd)}.`
                  : 'Needs ANTHROPIC_API_KEY. Without it, assign these tasks yourself.'}</span>
              </div>
            </div>
          )}
          <p className="muted" aria-live="polite">{status}</p>
          <div className="row section">
            <a className="btn primary" href={`${base}/deployment.md?download`}>Download Subagent Deployment Instructions</a>
            <a className="btn" href={`${base}/deployment.md`} target="_blank" rel="noreferrer">Preview instructions</a>
            <a className="btn" href={`${base}/manifest.json?download`}>Download team manifest (JSON)</a>
          </div>
          <p className="muted">{team.note}</p>
        </div>
      )}
    </section>
  );
}

function Specialist({ agent, base, onRemoved }: { agent: GeneratedAgent; base: string; onRemoved?: () => void }) {
  return (
    <details className="capabilities" style={{ marginBottom: '0.5rem' }}>
      <summary><strong>{agent.role}</strong> · <span className="mono">{agent.id}</span> · {agent.origin === 'model' ? 'defined by the model' : 'from a template'}</summary>
      <div style={{ padding: '0 0.8rem 0.8rem' }}>
        <p>{agent.objective}</p>
        <dl className="facts">
          <dt>Why it is needed</dt><dd>{agent.justification}</dd>
          <dt>Tasks</dt><dd>{agent.taskBoundaries.map((t) => <div key={t}>{t}</div>)}</dd>
          <dt>Files</dt><dd className="mono">{agent.files.join(', ') || 'none listed'}</dd>
          <dt>Tools</dt><dd className="mono">{agent.tools.join(', ')}</dd>
          <dt>Model preference</dt><dd className="mono">{agent.model}</dd>
          <dt>Must not</dt><dd>{agent.prohibited.map((t) => <div key={t}>{t}</div>)}</dd>
          <dt>Deliverables</dt><dd>{agent.deliverables.map((t) => <div key={t}>{t}</div>)}</dd>
          <dt>Budget</dt><dd>{agent.maxBudget}</dd>
        </dl>
        <div className="row">
          <a className="btn small" href={`${base}/agents/${agent.id}.md?download`}>Download {agent.id}.md</a>
          {onRemoved && <button className="btn small danger" onClick={onRemoved}>Remove specialist</button>}
        </div>
      </div>
    </details>
  );
}
