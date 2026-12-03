import { useEffect, useState, type FormEvent } from 'react';
import type { Project } from '../../shared/schemas.ts';
import { api, get } from '../api.ts';
import { store } from '../state.ts';
import { Empty, ErrorNote, Field, ModuleHeader, useData, when } from '../ui.tsx';
import { Inventory } from './Inventory.tsx';

const NOTES = [
  { key: 'activePhase', label: 'Active development phase', hint: 'For example "Phase 3: checkout rewrite".', rows: 1 },
  { key: 'architectureSummary', label: 'Architecture summary', hint: 'The few sentences an agent needs before touching this code.', rows: 4 },
  { key: 'designConventions', label: 'Design conventions', hint: 'Visual and interaction rules for user-facing work.', rows: 3 },
  { key: 'knownFailures', label: 'Known failures', hint: 'Tests or features already broken, so they are not blamed on new work.', rows: 3 },
  { key: 'screenshotDir', label: 'Screenshot folder', hint: 'A folder inside the repository where sessions save PNG screenshots, for example "evidence/screenshots". Mission Control only reads it.', rows: 1 },
] as const;

export function Projects() {
  const { data: projects, error, reload } = useData(() => get<Project[]>('/projects'));
  const [selectedId, setSelectedId] = useState<string | null>(() => localStorage.getItem('mc.project'));
  const [formError, setFormError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const selected = projects?.find((p) => p.id === selectedId) ?? null;

  async function open(id: string) {
    store('mc.project', id); // also tells the project switcher in the top bar
    setSelectedId(id);
    await api('POST', `/projects/${id}/open`);
    reload();
  }

  async function register(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    try {
      const project = await api<Project>('POST', '/projects', { name: form.get('name'), path: form.get('path') });
      setFormError(null);
      setAdding(false);
      await open(project.id);
    } catch (err) {
      setFormError((err as Error).message);
    }
  }

  return (
    <>
      <ModuleHeader module="projects" actions={<button className="btn primary" onClick={() => setAdding((a) => !a)}>{adding ? 'Cancel' : 'Register project'}</button>} />
      <ErrorNote error={error} />

      {adding && (
        <form className="panel" onSubmit={register}>
          <h2>Register a local Git repository</h2>
          <p className="muted">Mission Control reads the repository to describe it. It does not modify it.</p>
          <Field label="Project name"><input type="text" name="name" required maxLength={120} autoFocus /></Field>
          <Field label="Repository path" hint="Absolute path to the repository root."><input type="text" name="path" required className="mono" placeholder="/Users/you/code/my-app" /></Field>
          <ErrorNote error={formError} />
          <button className="btn primary" type="submit">Register</button>
        </form>
      )}

      {projects && projects.length === 0 && !adding && (
        <Empty title="No projects registered">Register a local Git repository to start keeping its rules, assignments, and handoffs here.</Empty>
      )}

      {projects && projects.length > 0 && (
        <div className="split">
          <ul className="list" aria-label="Registered projects">
            {projects.map((p) => (
              <li key={p.id}>
                <button aria-pressed={p.id === selectedId} onClick={() => open(p.id)}>
                  <strong>{p.name}</strong>
                  <small className="mono">{p.path}</small>
                  <small>Last opened {when(p.lastOpenedAt)}</small>
                </button>
              </li>
            ))}
          </ul>
          {selected
            ? <ProjectDetail key={selected.id} project={selected} onChange={reload} onRemoved={() => { localStorage.removeItem('mc.project'); setSelectedId(null); reload(); }} />
            : <Empty title="Select a project">Open a project to see what Mission Control knows about it.</Empty>}
        </div>
      )}
    </>
  );
}

function ProjectDetail({ project, onChange, onRemoved }: { project: Project; onChange: () => void; onRemoved: () => void }) {
  const [notes, setNotes] = useState(project);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setNotes(project), [project.updatedAt]); // eslint-disable-line react-hooks/exhaustive-deps
  const dirty = NOTES.some((n) => notes[n.key] !== project[n.key]) || notes.name !== project.name;
  const scan = project.scan;

  const run = (action: () => Promise<unknown>, done: string) =>
    action().then(() => { setStatus(done); setError(null); onChange(); }, (e: Error) => setError(e.message));

  const save = () => run(() => api('PATCH', `/projects/${project.id}`, Object.fromEntries([['name', notes.name], ...NOTES.map((n) => [n.key, notes[n.key]])])), 'Saved.');

  return (
    <div>
      <section className="panel">
        <div className="row">
          <h2 className="grow">{project.name}</h2>
          <a className="btn" href="#/policies">Project rules</a>
          <button className="btn" onClick={() => run(() => api('POST', `/projects/${project.id}/rescan`), 'Repository rescanned.')}>Rescan</button>
        </div>
        <dl className="facts">
          <dt>Path</dt><dd className="mono">{project.path}</dd>
          <dt>Branch</dt><dd className="mono">{scan?.gitBranch ?? 'unknown'}</dd>
          <dt>HEAD</dt><dd className="mono">{scan?.gitHead ?? 'no commits'}</dd>
          <dt>Test frameworks</dt><dd>{scan?.testingFrameworks.join(', ') || 'none detected'}</dd>
          <dt>Claude Code config</dt>
          <dd>{[scan?.hasClaudeMd && 'CLAUDE.md', scan?.hasClaudeDir && '.claude/'].filter(Boolean).join(', ') || 'none found'}</dd>
          <dt>Scanned</dt><dd>{when(scan?.scannedAt ?? null)}</dd>
        </dl>
        <h3>Available commands</h3>
        {scan && scan.commands.length > 0 ? (
          <div className="scroll-x">
            <table>
              <thead><tr><th>Script</th><th>Command</th></tr></thead>
              <tbody>{scan.commands.map((c) => <tr key={c.name}><td className="mono">{c.name}</td><td className="mono">{c.command}</td></tr>)}</tbody>
            </table>
          </div>
        ) : <p className="muted">No package.json scripts detected.</p>}
      </section>

      <section className="panel">
        <h2>Project knowledge</h2>
        <Field label="Project name"><input type="text" value={notes.name} maxLength={120} onChange={(e) => setNotes({ ...notes, name: e.target.value })} /></Field>
        {NOTES.map((n) => (
          <Field key={n.key} label={n.label} hint={n.hint}>
            {n.rows === 1
              ? <input type="text" value={notes[n.key]} onChange={(e) => setNotes({ ...notes, [n.key]: e.target.value })} />
              : <textarea rows={n.rows} value={notes[n.key]} onChange={(e) => setNotes({ ...notes, [n.key]: e.target.value })} />}
          </Field>
        ))}
        <ErrorNote error={error} />
        <div className="row">
          <button className="btn primary" disabled={!dirty} onClick={save}>Save</button>
          <span className="muted grow" role="status">{dirty ? 'Unsaved changes' : status}</span>
          <button className="btn danger" onClick={() => {
            if (confirm(`Remove "${project.name}" from Mission Control?\n\nIts project rules and handoffs here are deleted. The repository itself is not touched.`)) {
              api('DELETE', `/projects/${project.id}`).then(onRemoved, (e: Error) => setError(e.message));
            }
          }}>Remove registration</button>
        </div>
      </section>

      <Inventory projectId={project.id} />
    </div>
  );
}
