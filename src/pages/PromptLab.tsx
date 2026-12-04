import { useEffect, useState } from 'react';
import { RESOURCE_PROFILE_DEFS } from '../../shared/features.ts';
import { ASSIGNMENT_SECTIONS, type Assignment, type AssignmentItem, type AssignmentStructure, type Project, type SectionKey } from '../../shared/schemas.ts';
import { api } from '../api.ts';
import { href } from '../route.ts';
import { ErrorNote, Field, when } from '../ui.tsx';
import { AnalysisPanel, ScopeRequests } from './Analysis.tsx';

// The full structured editor for one mission: every section, wording edits, the resource budget,
// scope-change requests, and deletion. Opened on request from the mission's review step.
export function Editor({ assignment, project, onSaved, onDeleted }: { assignment: Assignment; project: Project | null; onSaved: () => void; onDeleted: () => void }) {
  const [structure, setStructure] = useState<AssignmentStructure>(assignment.structure);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  useEffect(() => setStructure(assignment.structure), [assignment.updatedAt]); // eslint-disable-line react-hooks/exhaustive-deps
  const dirty = JSON.stringify(structure) !== JSON.stringify(assignment.structure);

  const setItems = (key: SectionKey, items: AssignmentItem[]) => setStructure({ ...structure, sections: { ...structure.sections, [key]: items } });
  const save = () =>
    api('PATCH', `/assignments/${assignment.id}`, { structure }).then(() => { setError(null); setStatus('Saved.'); onSaved(); }, (e: Error) => setError(e.message));

  return (
    <div>
      <section className="panel">
        <div className="row">
          <h2 className="grow">{assignment.title}</h2>
          <span className="badge planned">{assignment.state}</span>
        </div>
        <h3>Original prompt · preserved verbatim · {assignment.originalPrompt.length.toLocaleString()} characters</h3>
        <pre aria-label="Original prompt">{assignment.originalPrompt}</pre>
        <p className="muted">Project: {project ? project.name : 'none'} · Created {when(assignment.createdAt)}</p>
      </section>

      <AnalysisPanel assignment={assignment} dirty={dirty} onChanged={onSaved} />

      <section className="panel">
        <h2>Structured assignment</h2>
        <p className="muted">
          <span className="badge user">User</span> marks what you stated. <span className="badge mc">Mission Control</span> marks a recommendation, which stays optional until you accept it.
        </p>
        <Field label="Original user intent" hint="In a sentence or two: what is this prompt trying to achieve?">
          <textarea rows={2} value={structure.intent} onChange={(e) => setStructure({ ...structure, intent: e.target.value })} />
        </Field>
        <Field label="Resource budget" hint="Sets the agent and retry limits. The retry limit is enforced only where hooks are installed.">
          <select value={structure.resourceProfile} onChange={(e) => setStructure({ ...structure, resourceProfile: e.target.value as AssignmentStructure['resourceProfile'] })}>
            {RESOURCE_PROFILE_DEFS.map((p) => <option key={p.key} value={p.key}>{p.label}: up to {p.maxAgents} agent{p.maxAgents > 1 ? 's' : ''}, {p.retryLimit} retr{p.retryLimit > 1 ? 'ies' : 'y'}</option>)}
          </select>
        </Field>
        {ASSIGNMENT_SECTIONS.map((s) => (
          <Section key={s.key} label={s.label} hint={s.hint} isFiles={s.key === 'relevantFiles'} items={structure.sections[s.key] ?? []} onChange={(items) => setItems(s.key, items)} />
        ))}
        {structure.suggestions.length > 0 && (
          <div className="section">
            <h3>Optional improvements</h3>
            <p className="muted">Ideas from analysis that go beyond the prompt. They are exported separately and are never treated as tasks.</p>
            <ul className="items" aria-label="Optional improvements">
              {structure.suggestions.map((text, i) => (
                <li key={i}>
                  <span>{text}</span>
                  <button className="btn small" aria-label={`Dismiss: ${text}`} onClick={() => setStructure({ ...structure, suggestions: structure.suggestions.filter((_, j) => j !== i) })}>Dismiss</button>
                </li>
              ))}
            </ul>
          </div>
        )}
        <ErrorNote error={error} />
        <div className="row section">
          <button className="btn primary" disabled={!dirty} onClick={save}>Save assignment</button>
          <span className="muted grow" role="status">{dirty ? 'Unsaved changes. Save before exporting.' : status}</span>
        </div>
      </section>

      <ScopeRequests assignment={assignment} dirty={dirty} onChanged={onSaved} />

      <section className="panel">
        <h2>Export</h2>
        <p className="muted">Exports contain the original prompt, the structure above, and the enabled rules. They describe work to be done, not work that has happened.</p>
        <div className="row">
          <a className="btn" href={`/api/assignments/${assignment.id}/export.md?download`}>Download Markdown</a>
          <a className="btn" href={`/api/assignments/${assignment.id}/export.json?download`}>Download JSON</a>
          <a className="btn" href={`/api/assignments/${assignment.id}/export.md`} target="_blank" rel="noreferrer">Preview Markdown</a>
          <a className="btn" href={href('mission', assignment.id, 'team')}>Team</a>
          <span className="grow" />
          <button className="btn danger" onClick={() => {
            if (confirm(`Delete the assignment "${assignment.title}" and its saved prompt?`)) api('DELETE', `/assignments/${assignment.id}`).then(onDeleted, (e: Error) => setError(e.message));
          }}>Delete assignment</button>
        </div>
      </section>
    </div>
  );
}

function Section({ label, hint, items, isFiles, onChange }: { label: string; hint: string; items: AssignmentItem[]; isFiles: boolean; onChange: (items: AssignmentItem[]) => void }) {
  const [draft, setDraft] = useState('');
  const add = () => {
    if (!draft.trim()) return;
    onChange([...items, { text: draft.trim(), source: 'user' }]);
    setDraft('');
  };
  return (
    <div className="section">
      <h3>{label}</h3>
      <ul className="items">
        {items.map((item, i) => (
          <li key={i}>
            <span className={isFiles ? 'mono' : undefined}>{item.text}</span>
            {isFiles && item.verified !== undefined && <span className={`badge ${item.verified ? 'ok' : 'bad'}`}>{item.verified ? 'Found in repository' : 'Not found in repository'}</span>}
            {item.scopeRequestId && <span className="badge planned">Scope request</span>}
            <span className={`badge ${item.source === 'user' ? 'user' : 'mc'}`}>{item.source === 'user' ? 'User' : 'Mission Control'}</span>
            {item.source === 'mission-control' && (
              <button className="btn small" onClick={() => onChange(items.map((it, j) => (j === i ? { ...it, source: 'user' } : it)))}>Accept</button>
            )}
            <button className="btn small" aria-label={`Remove: ${item.text}`} onClick={() => onChange(items.filter((_, j) => j !== i))}>Remove</button>
          </li>
        ))}
      </ul>
      <div className="row">
        <input className="grow" type="text" value={draft} placeholder={hint} aria-label={`Add to ${label}`} maxLength={2000}
          onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } }} />
        <button className="btn" onClick={add} disabled={!draft.trim()}>Add</button>
      </div>
    </div>
  );
}
