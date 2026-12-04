import { useEffect, useState, type FormEvent } from 'react';
import { HANDOFF_TEMPLATES, type AuditEntry, type Handoff } from '../../shared/schemas.ts';
import { api, get } from '../api.ts';
import { useProjectId } from '../state.ts';
import { Empty, ErrorNote, Field, Pager, useData, usePage, when } from '../ui.tsx';
import { useWorkspace } from '../workspace.tsx';
import { useMissionRecords } from './records.ts';

// A new handoff from one of the two templates. A handoff belongs to a project.
export function NewHandoff({ onCreated }: { onCreated: (h: Handoff) => void }) {
  const { projects, project, mission, missions } = useWorkspace();
  const [error, setError] = useState<string | null>(null);
  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    try {
      onCreated(await api<Handoff>('POST', '/handoffs', { projectId: form.get('projectId'), assignmentId: form.get('assignmentId') || null, kind: form.get('kind'), title: form.get('title') }));
    } catch (err) { setError((err as Error).message); }
  }
  if (projects.length === 0) return <Empty title="Register a project first">A handoff belongs to a project.</Empty>;
  return (
    <form onSubmit={create} aria-label="New handoff">
      <Field label="Title"><input type="text" name="title" required maxLength={160} /></Field>
      <Field label="Project">
        <select name="projectId" required defaultValue={project?.id ?? ''}>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
      </Field>
      <Field label="Template">
        <select name="kind">
          <option value="initial">Initial assignment handoff ({HANDOFF_TEMPLATES.initial.length} sections)</option>
          <option value="final">Final execution handoff ({HANDOFF_TEMPLATES.final.length} sections)</option>
        </select>
      </Field>
      <Field label="Linked assignment" hint="Optional. Its recorded objectives are copied in.">
        <select name="assignmentId" defaultValue={mission?.id ?? ''}><option value="">None</option>{missions.map((a) => <option key={a.id} value={a.id}>{a.title}</option>)}</select>
      </Field>
      <ErrorNote error={error} />
      <button className="btn primary" type="submit">Create handoff</button>
    </form>
  );
}

// A branch per mission, built from stored records only: when the prompt was saved, each analysis
// run, each scope request and decision, each handoff. Git history has its own panel above.
export function Timeline({ handoffs }: { handoffs: Handoff[] }) {
  const [projectId] = useProjectId();
  const { data: records, error } = useMissionRecords(projectId);
  const pager = usePage(records ?? [], 2);
  return (
    <section aria-label="Timeline">
      <p className="muted small">What was recorded for each mission{projectId ? ' in the selected project' : ''}, oldest first within a mission. Only events stored by this app appear.</p>
      <ErrorNote error={error} />
      {records?.length === 0 && <p className="muted">No missions yet.</p>}
      <ul className="timeline">
        {pager.shown.map(({ mission, analyses, requests }) => {
          const events = [
            { at: mission.createdAt, text: 'Prompt saved' },
            ...analyses.map((a) => ({ at: a.createdAt, text: a.status === 'ok'
              ? `${a.kind === 'prepass' ? 'Pre-pass' : a.kind === 'llm' ? `Model analysis (${a.model})` : `Specialist defined by model (${a.model})`}: ${a.added} recommendation${a.added === 1 ? '' : 's'} added${a.costUsd !== null ? `, computed cost $${a.costUsd.toFixed(4)}` : ''}`
              : `${a.kind === 'prepass' ? 'Pre-pass' : 'Model call'} failed: ${a.error}` })),
            ...requests.map((r) => ({ at: r.createdAt, text: `Scope change requested: ${r.description}` })),
            ...requests.filter((r) => r.decidedAt).map((r) => ({ at: r.decidedAt!, text: `Scope change ${r.status}: ${r.description}` })),
            ...handoffs.filter((h) => h.assignmentId === mission.id).map((h) => ({ at: h.createdAt, text: `${h.kind === 'initial' ? 'Initial' : 'Final'} handoff created: ${h.title}` })),
          ].sort((a, b) => a.at.localeCompare(b.at));
          return (
            <li key={mission.id}>
              <a href={`#/mission/${mission.id}`}><strong>{mission.title}</strong></a>
              <ul aria-label={`Events for ${mission.title}`}>{events.map((e, i) => <li key={i}><time dateTime={e.at}>{when(e.at)}</time>{e.text}</li>)}</ul>
            </li>
          );
        })}
      </ul>
      <Pager {...pager} label="timeline page" />
    </section>
  );
}

export function AuditLog() {
  const { data: entries, error } = useData(() => get<AuditEntry[]>('/audit'));
  const pager = usePage(entries ?? [], 8);
  return (
    <section aria-label="Audit">
      <p className="muted small">Every change made through Mission Control: what was done, to which record, and when. Prompt text, file contents, and secrets are never logged. The latest {entries?.length ?? 0}.</p>
      <ErrorNote error={error} />
      {entries && entries.length > 0 && (
        <div className="scroll-x">
          <table aria-label="Audit log">
            <thead><tr><th>When</th><th>Actor</th><th>Action</th><th>Record</th></tr></thead>
            <tbody>
              {pager.shown.map((e) => (
                <tr key={e.id}><td>{when(e.at)}</td><td>{e.actor}</td><td className="mono">{e.action}</td><td className="mono">{e.targetId ?? ''}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Pager {...pager} label="audit page" />
      {entries?.length === 0 && <p className="muted">Nothing has been changed yet.</p>}
    </section>
  );
}

export function HandoffEditor({ handoff, onSaved, onDeleted }: { handoff: Handoff; onSaved: () => void; onDeleted: () => void }) {
  const [sections, setSections] = useState(handoff.sections);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  useEffect(() => setSections(handoff.sections), [handoff.updatedAt]); // eslint-disable-line react-hooks/exhaustive-deps
  const dirty = JSON.stringify(sections) !== JSON.stringify(handoff.sections);

  return (
    <section aria-label="Handoff">
      <p><span className="badge planned">{handoff.kind === 'initial' ? 'Initial handoff' : 'Final handoff'}</span></p>
      {HANDOFF_TEMPLATES[handoff.kind].map((s) => (
        <Field key={s.key} label={s.label}>
          <textarea rows={3} value={sections[s.key] ?? ''} placeholder="Not recorded" onChange={(e) => setSections({ ...sections, [s.key]: e.target.value })} />
        </Field>
      ))}
      <ErrorNote error={error} />
      <div className="row">
        <button className="btn primary" disabled={!dirty} onClick={() => api('PATCH', `/handoffs/${handoff.id}`, { sections }).then(() => { setError(null); setStatus('Saved.'); onSaved(); }, (e: Error) => setError(e.message))}>Save handoff</button>
        <a className="btn" href={`/api/handoffs/${handoff.id}/export.md?download`}>Download Markdown</a>
        <span className="muted grow" role="status">{dirty ? 'Unsaved changes. Save before exporting.' : status}</span>
        <button className="btn danger" onClick={() => { if (confirm(`Delete the handoff "${handoff.title}"?`)) api('DELETE', `/handoffs/${handoff.id}`).then(onDeleted, (e: Error) => setError(e.message)); }}>Delete handoff</button>
      </div>
    </section>
  );
}
