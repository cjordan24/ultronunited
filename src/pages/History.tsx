import { useEffect, useState, type FormEvent } from 'react';
import { HANDOFF_TEMPLATES, type Assignment, type AuditEntry, type Handoff, type Project } from '../../shared/schemas.ts';
import { api, get } from '../api.ts';
import { useProjectId } from '../state.ts';
import { Empty, ErrorNote, Field, ModuleHeader, useData, when } from '../ui.tsx';
import { Gallery } from './Gallery.tsx';
import { GitHistory } from './GitHistory.tsx';
import { Records } from './Records.tsx';
import { useMissionRecords } from './records.ts';

export function History() {
  const { data: handoffs, error, reload } = useData(() => get<Handoff[]>('/handoffs'));
  const { data: projects } = useData(() => get<Project[]>('/projects'));
  const { data: assignments } = useData(() => get<Assignment[]>('/assignments'));
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const selected = handoffs?.find((h) => h.id === selectedId) ?? null;
  const [projectId] = useProjectId();
  const project = projects?.find((p) => p.id === projectId) ?? null;

  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    try {
      const created = await api<Handoff>('POST', '/handoffs', {
        projectId: form.get('projectId'), assignmentId: form.get('assignmentId') || null, kind: form.get('kind'), title: form.get('title'),
      });
      setFormError(null);
      setCreating(false);
      setSelectedId(created.id);
      reload();
    } catch (err) {
      setFormError((err as Error).message);
    }
  }

  const noProjects = projects?.length === 0;

  return (
    <>
      <ModuleHeader module="history" actions={!noProjects && <button className="btn primary" onClick={() => setCreating((c) => !c)}>{creating ? 'Cancel' : 'New handoff'}</button>} />
      <div className="notice">
        Git history is read with commands that only read, and every commit is shown with its identifier. Decisions, known bugs and failed approaches are written by you. Screenshots are files a session saved; Mission Control collects and compares them and never creates one. A final handoff linked to a mission starts with the test runs its hooks recorded; everything else in a handoff is written by hand.
      </div>
      <ErrorNote error={error} />

      {creating && (
        <form className="panel" onSubmit={create}>
          <h2>New handoff</h2>
          <Field label="Title"><input type="text" name="title" required maxLength={160} /></Field>
          <Field label="Project">
            <select name="projectId" required defaultValue={localStorage.getItem('mc.project') ?? ''}>
              {projects?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </Field>
          <Field label="Template">
            <select name="kind">
              <option value="initial">Initial assignment handoff ({HANDOFF_TEMPLATES.initial.length} sections)</option>
              <option value="final">Final execution handoff ({HANDOFF_TEMPLATES.final.length} sections)</option>
            </select>
          </Field>
          <Field label="Linked assignment" hint="Optional. Its recorded objectives are copied in.">
            <select name="assignmentId">
              <option value="">None</option>
              {assignments?.map((a) => <option key={a.id} value={a.id}>{a.title}</option>)}
            </select>
          </Field>
          <ErrorNote error={formError} />
          <button className="btn primary" type="submit">Create handoff</button>
        </form>
      )}

      {noProjects && <Empty title="Register a project first">A handoff belongs to a project. Add one under Projects.</Empty>}
      {handoffs?.length === 0 && !noProjects && !creating && <Empty title="No handoffs yet">Create an initial handoff when an assignment starts and a final one when it ends.</Empty>}

      {handoffs && handoffs.length > 0 && (
        <div className="split">
          <ul className="list" aria-label="Handoffs">
            {handoffs.map((h) => (
              <li key={h.id}>
                <button aria-pressed={h.id === selectedId} onClick={() => setSelectedId(h.id)}>
                  <strong>{h.title}</strong>
                  <small>{h.kind === 'initial' ? 'Initial' : 'Final'} · {projects?.find((p) => p.id === h.projectId)?.name}</small>
                  <small>{when(h.updatedAt)}</small>
                </button>
              </li>
            ))}
          </ul>
          {selected
            ? <HandoffEditor key={selected.id} handoff={selected} onSaved={reload} onDeleted={() => { setSelectedId(null); reload(); }} />
            : <Empty title="Select a handoff">Open one to edit or export it.</Empty>}
        </div>
      )}
      {project ? (
        <div style={{ marginTop: '1rem' }}>
          <h2>Project record: {project.name}</h2>
          <GitHistory key={`g-${project.id}`} projectId={project.id} />
          <Records key={`r-${project.id}`} projectId={project.id} />
          <Gallery key={`s-${project.id}`} project={project} missions={(assignments ?? []).filter((a) => a.projectId === project.id)} />
        </div>
      ) : projects && projects.length > 0 && <p className="notice" style={{ marginTop: '1rem' }}>Choose a project in the top bar to see its Git history, records and screenshots.</p>}
      <Timeline handoffs={handoffs ?? []} />
      <AuditLog />
    </>
  );
}

// A branch per mission, built from stored records only: when the prompt was saved, each analysis
// run, each scope request and decision, each handoff. Git history has its own panel above.
function Timeline({ handoffs }: { handoffs: Handoff[] }) {
  const [projectId] = useProjectId();
  const { data: records, error } = useMissionRecords(projectId);
  return (
    <section className="panel" style={{ marginTop: '1rem' }} aria-label="Timeline">
      <h2>Timeline</h2>
      <p className="muted">What was recorded for each mission{projectId ? ' in the selected project' : ''}, oldest first within a mission. Only events stored by this app appear.</p>
      <ErrorNote error={error} />
      {records?.length === 0 && <p className="muted">No missions yet.</p>}
      <ul className="timeline">
        {records?.map(({ mission, analyses, requests }) => {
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
    </section>
  );
}

function AuditLog() {
  const { data: entries, error } = useData(() => get<AuditEntry[]>('/audit'));
  return (
    <section className="panel" style={{ marginTop: '1rem' }}>
      <h2>Audit log</h2>
      <p className="muted">Every change made through Mission Control: what was done, to which record, and when. Prompt text, file contents, and secrets are never logged. Showing the latest {entries?.length ?? 0}.</p>
      <ErrorNote error={error} />
      {entries && entries.length > 0 && (
        <div className="scroll-x" style={{ maxHeight: '22rem', overflowY: 'auto' }}>
          <table aria-label="Audit log">
            <thead><tr><th>When</th><th>Actor</th><th>Action</th><th>Record</th></tr></thead>
            <tbody>
              {entries.map((e) => (
                <tr key={e.id}><td>{when(e.at)}</td><td>{e.actor}</td><td className="mono">{e.action}</td><td className="mono">{e.targetId ?? ''}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {entries?.length === 0 && <p className="muted">Nothing has been changed yet.</p>}
    </section>
  );
}

function HandoffEditor({ handoff, onSaved, onDeleted }: { handoff: Handoff; onSaved: () => void; onDeleted: () => void }) {
  const [sections, setSections] = useState(handoff.sections);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  useEffect(() => setSections(handoff.sections), [handoff.updatedAt]); // eslint-disable-line react-hooks/exhaustive-deps
  const dirty = JSON.stringify(sections) !== JSON.stringify(handoff.sections);

  return (
    <section className="panel">
      <div className="row">
        <h2 className="grow">{handoff.title}</h2>
        <span className="badge planned">{handoff.kind === 'initial' ? 'Initial handoff' : 'Final handoff'}</span>
      </div>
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
