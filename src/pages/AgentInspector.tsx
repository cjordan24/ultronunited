// One inspector for a permanent agent, wherever it is opened from. It always reads
// the canonical definition from the server, so an agent looks the same wherever it is opened.
// What the agent is for comes first; restrictions, formats and the raw file open on demand.
import { useState, type ReactNode } from 'react';
import { AGENT_TOOLS, WRITE_TOOLS, type AgentDefinition } from '../../shared/schemas.ts';
import { api, get } from '../api.ts';
import { ErrorNote, Field, useData } from '../ui.tsx';
import { Frame } from '../workspace.tsx';

export type Agent = AgentDefinition & { edited: boolean };
const LISTS = [
  ['activation', 'Activated when'], ['responsibilities', 'Responsibilities'], ['exclusions', 'Exclusions'],
  ['reportFormat', 'Reporting format'], ['completionCriteria', 'Completion criteria'],
] as const;

export function AgentInspector({ agent, onChanged, children, back, hue, fields }: { agent: Agent; onChanged: () => void; children?: ReactNode; back?: { to: string[]; label: string }; hue?: string; fields?: string }) {
  const [editing, setEditing] = useState(false);
  const { data: markdown, reload } = useData(() => get<string>(`/agents/${agent.id}.md`), [agent.id]);
  const changed = () => { setEditing(false); onChanged(); reload(); };

  return (
    <Frame title={agent.title} eyebrow={`Permanent agent${fields ? ` · ${fields}` : ''}`} label={`${agent.title} inspector`} back={back} hue={hue}
      foot={(
        <>
          <button className="btn" onClick={() => setEditing((e) => !e)}>{editing ? 'Cancel' : 'Edit agent'}</button>
          <a className="btn primary" href={`/api/agents/${agent.id}.md?download`}>Download {agent.id}.md</a>
        </>
      )}>
      {editing ? <AgentEditor key={agent.id} agent={agent} onSaved={changed} /> : (
        <>
          <p className="clamp">{agent.purpose}</p>
          <p className="muted small">A definition, not a running process{agent.edited && <> · <span className="badge user">Edited</span></>} · tools: <span className="mono">{agent.tools.join(', ')}</span></p>
          {children}
          <details className="more">
            <summary>Responsibilities · {agent.responsibilities.length}</summary>
            <ul className="tight">{agent.responsibilities.map((item) => <li key={item}>{item}</li>)}</ul>
          </details>
          <details className="more">
            <summary>Tools and restrictions</summary>
            <dl className="facts">
              <dt>Identifier</dt><dd className="mono">{agent.id}</dd>
              <dt>Permitted tools</dt><dd className="mono">{agent.tools.join(', ')}</dd>
              <dt>File access</dt><dd>{agent.tools.includes('Bash') ? 'No Edit or Write tools. Holds Bash, which agent files cannot limit per command; command limits need hooks.' : 'No Edit, Write, or Bash tools.'}</dd>
              <dt>Model preference</dt><dd className="mono">{agent.model}</dd>
              {agent.deterministicFirst && <><dt>Software first</dt><dd>{agent.deterministicFirst}</dd></>}
            </dl>
            <h3>Exclusions</h3>
            <ul className="tight">{agent.exclusions.map((item) => <li key={item}>{item}</li>)}</ul>
          </details>
          <details className="more">
            <summary>Activation, reporting and completion</summary>
            {([LISTS[0], LISTS[3], LISTS[4]] as const).map(([key, label]) => (
              <div key={key}><h3>{label}</h3><ul className="tight">{agent[key].map((item) => <li key={item}>{item}</li>)}</ul></div>
            ))}
          </details>
          <details className="more">
            <summary>Claude Code agent file</summary>
            <pre aria-label="Agent Markdown export">{markdown}</pre>
          </details>
        </>
      )}
    </Frame>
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
