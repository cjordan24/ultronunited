// The project inspector: register, rescan, knowledge and inventory for the selected project.
// Repository paths, commands and technical context sit behind Details. Mission Control reads a
// repository to describe it; nothing here modifies one.
import { useEffect, useState, type FormEvent } from 'react';
import type { Project } from '../../shared/schemas.ts';
import { api } from '../api.ts';
import { Inventory } from '../pages/Inventory.tsx';
import { go, href } from '../route.ts';
import { ErrorNote, Field, Menu, Rows, when } from '../ui.tsx';
import { Frame, plural, useWorkspace } from '../workspace.tsx';

const NOTES = [
  { key: 'activePhase', label: 'Active development phase', hint: 'For example "Phase 3: checkout rewrite".', rows: 1 },
  { key: 'architectureSummary', label: 'Architecture summary', hint: 'The few sentences an agent needs before touching this code.', rows: 3 },
  { key: 'designConventions', label: 'Design conventions', hint: 'Visual and interaction rules for user-facing work.', rows: 2 },
  { key: 'knownFailures', label: 'Known failures', hint: 'Tests or features already broken, so they are not blamed on new work.', rows: 2 },
  { key: 'screenshotDir', label: 'Screenshot folder', hint: 'A folder inside the repository where sessions save PNG screenshots, for example "evidence/screenshots". Mission Control only reads it.', rows: 1 },
] as const;
const BACK = { to: ['project'], label: 'Project' };

export function ProjectPanel({ view }: { view: string }) {
  const { project, projects, missions, reload, selectProject, ready } = useWorkspace();
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  async function register(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    try {
      const created = await api<Project>('POST', '/projects', { name: form.get('name'), path: form.get('path') });
      await api('POST', `/projects/${created.id}/open`);
      setError(null);
      reload.projects();
      selectProject(created.id);
      go('project');
    } catch (err) { setError((err as Error).message); }
  }

  if (view === 'new' || (!project && projects.length === 0)) {
    return (
      <Frame title="Register a project" eyebrow="Project" label="Project inspector" back={project ? BACK : undefined}>
        <form onSubmit={register} aria-label="Register a local Git repository">
          <p className="muted small">A local Git repository. Mission Control reads it to describe it and does not modify it.</p>
          <Field label="Project name"><input type="text" name="name" required maxLength={120} /></Field>
          <Field label="Repository path" hint="Absolute path to the repository root."><input type="text" name="path" required className="mono" placeholder="/Users/you/code/my-app" /></Field>
          <ErrorNote error={error} />
          <button className="btn primary" type="submit">Register</button>
        </form>
      </Frame>
    );
  }
  if (!project) {
    return (
      <Frame title="Projects" eyebrow="Project" label="Project inspector" foot={<a className="btn primary" href={href('project', 'new')}>Register a project</a>}>
        {ready && <p className="muted">No project is selected. Choose one to see what Mission Control knows about it.</p>}
        <ul className="rows" aria-label="Registered projects">
          {projects.slice(0, 6).map((p) => <li key={p.id}><button type="button" onClick={() => { selectProject(p.id); api('POST', `/projects/${p.id}/open`).then(reload.projects); }}><span>{p.name}</span><small>last opened {when(p.lastOpenedAt)}</small><span aria-hidden="true">›</span></button></li>)}
        </ul>
        {projects.length > 6 && <p className="muted small">{projects.length - 6} more in the project selector above.</p>}
      </Frame>
    );
  }

  const scan = project.scan;
  const run = (action: () => Promise<unknown>, done: string) => action().then(() => { setStatus(done); setError(null); reload.projects(); }, (e: Error) => setError(e.message));
  if (view === 'knowledge') return <Frame title="Project knowledge" eyebrow={project.name} label="Project inspector" back={BACK}><Knowledge key={project.id} project={project} onSaved={reload.projects} /></Frame>;
  if (view === 'inventory') return <Frame title="Feature inventory" eyebrow={project.name} label="Project inspector" back={BACK}><Inventory projectId={project.id} /></Frame>;
  if (view === 'details') {
    return (
      <Frame title="Details" eyebrow={project.name} label="Project inspector" back={BACK}>
        <dl className="facts">
          <dt>Path</dt><dd className="mono">{project.path}</dd>
          <dt>Branch</dt><dd className="mono">{scan?.gitBranch ?? 'unknown'}</dd>
          <dt>HEAD</dt><dd className="mono">{scan?.gitHead ?? 'no commits'}</dd>
          <dt>Test frameworks</dt><dd>{scan?.testingFrameworks.join(', ') || 'none detected'}</dd>
          <dt>Claude Code config</dt><dd>{[scan?.hasClaudeMd && 'CLAUDE.md', scan?.hasClaudeDir && '.claude/'].filter(Boolean).join(', ') || 'none found'}</dd>
          <dt>Scanned</dt><dd>{when(scan?.scannedAt ?? null)}</dd>
        </dl>
        <h3>Available commands</h3>
        {scan && scan.commands.length > 0 ? (
          <div className="scroll-x"><table><thead><tr><th>Script</th><th>Command</th></tr></thead>
            <tbody>{scan.commands.map((c) => <tr key={c.name}><td className="mono">{c.name}</td><td className="mono">{c.command}</td></tr>)}</tbody></table></div>
        ) : <p className="muted">No package.json scripts detected.</p>}
      </Frame>
    );
  }

  return (
    <Frame title={project.name} eyebrow="Project" label="Project inspector"
      foot={(
        <>
          <button className="btn primary" onClick={() => run(() => api('POST', `/projects/${project.id}/rescan`), 'Repository rescanned.')}>Rescan</button>
          <Menu label="More">
            <a className="btn" href={href('project', 'new')}>Register another project</a>
            <button className="btn danger" onClick={() => {
              if (confirm(`Remove "${project.name}" from Mission Control?\n\nIts project rules and handoffs here are deleted. The repository itself is not touched.`)) {
                api('DELETE', `/projects/${project.id}`).then(() => { selectProject(''); reload.projects(); }, (e: Error) => setError(e.message));
              }
            }}>Remove registration</button>
          </Menu>
          <span className="muted small" role="status">{status}</span>
        </>
      )}>
      <p className="muted small"><span className="mono">{scan?.gitBranch ?? 'no branch'}</span>{project.activePhase ? ` · ${project.activePhase}` : ''} · {plural(missions.length, 'mission')} · scanned {when(scan?.scannedAt ?? null)}</p>
      <ErrorNote error={error} />
      <Rows label="Project" rows={[
        { href: href('project', 'knowledge'), title: 'Knowledge', note: 'architecture, conventions, known failures' },
        { href: href('project', 'inventory'), title: 'Feature inventory', note: 'your list, with scan candidates' },
        { href: href('project', 'details'), title: 'Details', note: 'path, branch, commands' },
        { href: href('field', 'govern', 'rules', 'project'), title: 'Project rules' },
      ]} />
    </Frame>
  );
}

function Knowledge({ project, onSaved }: { project: Project; onSaved: () => void }) {
  const [notes, setNotes] = useState(project);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setNotes(project), [project.updatedAt]); // eslint-disable-line react-hooks/exhaustive-deps
  const dirty = NOTES.some((n) => notes[n.key] !== project[n.key]) || notes.name !== project.name;
  const save = () => api('PATCH', `/projects/${project.id}`, Object.fromEntries([['name', notes.name], ...NOTES.map((n) => [n.key, notes[n.key]])]))
    .then(() => { setStatus('Saved.'); setError(null); onSaved(); }, (e: Error) => setError(e.message));
  return (
    <>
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
      </div>
    </>
  );
}
