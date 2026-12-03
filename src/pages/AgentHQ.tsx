import { useState } from 'react';
import type { AgentDefinition } from '../../shared/schemas.ts';
import { get } from '../api.ts';
import { ErrorNote, ModuleHeader, useData } from '../ui.tsx';

const LISTS = [
  ['activation', 'Activated when'], ['responsibilities', 'Responsibilities'], ['exclusions', 'Exclusions'],
  ['reportFormat', 'Reporting format'], ['completionCriteria', 'Completion criteria'],
] as const;

export function AgentHQ() {
  const { data: agents, error } = useData(() => get<AgentDefinition[]>('/agents'));
  const [selectedId, setSelectedId] = useState('project-manager');
  const selected = agents?.find((a) => a.id === selectedId);
  const { data: markdown } = useData(() => get<string>(`/agents/${selectedId}.md`), [selectedId]);

  return (
    <>
      <ModuleHeader module="agent-hq" actions={<a className="btn" href="/api/agents/manifest.json?download">Download manifest (JSON)</a>} />
      <div className="notice">
        These are definitions. Mission Control has not installed or launched any agent. To use one, save its Markdown file to <code>.claude/agents/</code> in a project, or pass the manifest's <code>agents</code> object to <code>claude --agents</code>.
      </div>
      <ErrorNote error={error} />
      <div className="split">
        <ul className="list" aria-label="Permanent agents">
          {agents?.map((a) => (
            <li key={a.id}>
              <button aria-pressed={a.id === selectedId} onClick={() => setSelectedId(a.id)}>
                <strong>{a.title}</strong>
                <small>{a.model} · {a.tools.join(', ')}</small>
              </button>
            </li>
          ))}
        </ul>
        {selected && (
          <div>
            <section className="panel">
              <div className="row">
                <h2 className="grow">{selected.title}</h2>
                <a className="btn primary" href={`/api/agents/${selected.id}.md?download`}>Download {selected.id}.md</a>
              </div>
              <p>{selected.purpose}</p>
              <dl className="facts">
                <dt>Identifier</dt><dd className="mono">{selected.id}</dd>
                <dt>Permitted tools</dt><dd className="mono">{selected.tools.join(', ')}</dd>
                <dt>File access</dt><dd>{selected.tools.includes('Bash') ? 'No Edit or Write tools. Holds Bash, which agent files cannot limit per command; command limits need hooks (Phase 3).' : 'Read-only: Read, Grep, and Glob only.'}</dd>
                <dt>Model preference</dt><dd className="mono">{selected.model}</dd>
                {selected.deterministicFirst && <><dt>Software first</dt><dd>{selected.deterministicFirst}</dd></>}
              </dl>
              {LISTS.map(([key, label]) => (
                <div key={key} className="section">
                  <h3>{label}</h3>
                  <ul>{selected[key].map((item) => <li key={item}>{item}</li>)}</ul>
                </div>
              ))}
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
