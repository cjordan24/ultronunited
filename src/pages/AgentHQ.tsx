import { useState } from 'react';
import { AGENT_TOOLS, WRITE_TOOLS, type AgentDefinition, type Analysis, type Assignment, type GeneratedAgent, type Team } from '../../shared/schemas.ts';
import { api, get } from '../api.ts';
import { Empty, ErrorNote, Field, ModuleHeader, useData } from '../ui.tsx';
import { usd, type SettingsInfo } from './Analysis.tsx';

type Agent = AgentDefinition & { edited: boolean };
const LISTS = [
  ['activation', 'Activated when'], ['responsibilities', 'Responsibilities'], ['exclusions', 'Exclusions'],
  ['reportFormat', 'Reporting format'], ['completionCriteria', 'Completion criteria'],
] as const;

export function AgentHQ() {
  const { data: agents, error, reload } = useData(() => get<Agent[]>('/agents'));
  const [selectedId, setSelectedId] = useState('project-manager');
  const [editing, setEditing] = useState(false);
  const selected = agents?.find((a) => a.id === selectedId);
  const { data: markdown, reload: reloadMarkdown } = useData(() => get<string>(`/agents/${selectedId}.md`), [selectedId]);
  const changed = () => { setEditing(false); reload(); reloadMarkdown(); };

  return (
    <>
      <ModuleHeader module="agent-hq" actions={<a className="btn" href="/api/agents/manifest.json?download">Download manifest (JSON)</a>} />
      <div className="notice">
        These are definitions. Mission Control has not installed or launched any agent. To use one, save its Markdown file to <code>.claude/agents/</code> in a project, or pass the manifest's <code>agents</code> object to <code>claude --agents</code>.
      </div>
      <ErrorNote error={error} />
      <Factory />
      <h2>Permanent agents</h2>
      <div className="split">
        <ul className="list" aria-label="Permanent agents">
          {agents?.map((a) => (
            <li key={a.id}>
              <button aria-pressed={a.id === selectedId} onClick={() => { setSelectedId(a.id); setEditing(false); }}>
                <strong>{a.title}</strong>
                <small>{a.model} · {a.tools.join(', ')}{a.edited ? ' · edited' : ''}</small>
              </button>
            </li>
          ))}
        </ul>
        {selected && (
          <div>
            <section className="panel">
              <div className="row">
                <h2 className="grow">{selected.title}</h2>
                {selected.edited && <span className="badge user">Edited</span>}
                <button className="btn" onClick={() => setEditing((e) => !e)}>{editing ? 'Cancel' : 'Edit agent'}</button>
                <a className="btn primary" href={`/api/agents/${selected.id}.md?download`}>Download {selected.id}.md</a>
              </div>
              {editing ? <AgentEditor key={selected.id} agent={selected} onSaved={changed} /> : (
                <>
                  <p>{selected.purpose}</p>
                  <dl className="facts">
                    <dt>Identifier</dt><dd className="mono">{selected.id}</dd>
                    <dt>Permitted tools</dt><dd className="mono">{selected.tools.join(', ')}</dd>
                    <dt>File access</dt><dd>{selected.tools.includes('Bash') ? 'No Edit or Write tools. Holds Bash, which agent files cannot limit per command; command limits need hooks (Phase 3).' : 'No Edit, Write, or Bash tools.'}</dd>
                    <dt>Model preference</dt><dd className="mono">{selected.model}</dd>
                    {selected.deterministicFirst && <><dt>Software first</dt><dd>{selected.deterministicFirst}</dd></>}
                  </dl>
                  {LISTS.map(([key, label]) => (
                    <div key={key} className="section">
                      <h3>{label}</h3>
                      <ul>{selected[key].map((item) => <li key={item}>{item}</li>)}</ul>
                    </div>
                  ))}
                </>
              )}
            </section>
            <section className="panel">
              <h2>Claude Code agent file</h2>
              <pre aria-label="Agent Markdown export">{markdown}</pre>
            </section>
          </div>
        )}
      </div>
    </>
  );
}

function AgentEditor({ agent, onSaved }: { agent: Agent; onSaved: () => void }) {
  const [draft, setDraft] = useState({
    description: agent.description, purpose: agent.purpose, model: agent.model, tools: agent.tools,
    ...Object.fromEntries(LISTS.map(([key]) => [key, agent[key].join('\n')])) as Record<(typeof LISTS)[number][0], string>,
  });
  const [error, setError] = useState<string | null>(null);
  const toggle = (tool: string) => setDraft({ ...draft, tools: draft.tools.includes(tool) ? draft.tools.filter((t) => t !== tool) : [...draft.tools, tool] });
  const lines = (text: string) => text.split('\n').map((l) => l.trim()).filter(Boolean);
  const save = () => api('PATCH', `/agents/${agent.id}`, {
    description: draft.description, purpose: draft.purpose, model: draft.model, tools: draft.tools,
    ...Object.fromEntries(LISTS.map(([key]) => [key, lines(draft[key])])),
  }).then(onSaved, (e: Error) => setError(e.message));

  return (
    <div>
      <Field label="Description" hint="Claude Code reads this to decide when to hand work to the agent.">
        <textarea rows={3} value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} />
      </Field>
      <Field label="Purpose"><textarea rows={2} value={draft.purpose} onChange={(e) => setDraft({ ...draft, purpose: e.target.value })} /></Field>
      <Field label="Model preference">
        <select value={draft.model} onChange={(e) => setDraft({ ...draft, model: e.target.value as Agent['model'] })}>
          {['haiku', 'sonnet', 'opus', 'inherit'].map((m) => <option key={m}>{m}</option>)}
        </select>
      </Field>
      <fieldset className="field">
        <legend className="field-label">Permitted tools</legend>
        <span className="field-hint">This agent is a supervisor, so it cannot be given Edit or Write.</span>
        <div className="row">
          {AGENT_TOOLS.map((tool) => {
            const locked = agent.readOnly && (WRITE_TOOLS as readonly string[]).includes(tool);
            return <label key={tool}><input type="checkbox" checked={draft.tools.includes(tool)} disabled={locked} onChange={() => toggle(tool)} /> {tool}</label>;
          })}
        </div>
      </fieldset>
      {LISTS.map(([key, label]) => (
        <Field key={key} label={label} hint="One per line.">
          <textarea rows={4} value={draft[key]} onChange={(e) => setDraft({ ...draft, [key]: e.target.value })} />
        </Field>
      ))}
      <ErrorNote error={error} />
      <div className="row">
        <button className="btn primary" onClick={save}>Save agent</button>
        {agent.edited && <button className="btn" onClick={() => { if (confirm(`Discard your edits to ${agent.title} and restore the built-in definition?`)) api('POST', `/agents/${agent.id}/reset`).then(onSaved, (e: Error) => setError(e.message)); }}>Restore built-in definition</button>}
      </div>
    </div>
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
