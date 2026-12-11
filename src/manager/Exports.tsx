// Reading the handoffs, and importing checklists. A handoff is composed from records when it is opened,
// and opening it starts nothing. An import is a preview first; nothing is stored until it is confirmed,
// and the confirmation applies exactly the plan that was previewed.
import { useState, type ChangeEvent, type FormEvent } from 'react';
import type { ImportPreview, ManagedWorkflow } from '../../shared/schemas.ts';
import { api, get } from '../api.ts';
import { go } from '../route.ts';
import { ErrorNote, Field, useData } from '../ui.tsx';
import { Frame, plural, useWorkspace } from '../workspace.tsx';
import { wfHref, WorkflowTabs } from './common.tsx';

export function HandoffReader({ wf, stageId }: { wf: ManagedWorkflow; stageId: string }) {
  const stage = wf.stages.find((s) => s.id === stageId);
  const path = stage ? `/stages/${stage.id}/handoff.md` : `/workflows/${wf.id}/final-handoff.md`;
  const { data: text, error } = useData(() => get<string>(path), [path]);
  return (
    <Frame title={stage ? `${stage.key} handoff` : 'Final handoff'} eyebrow={`${wf.title} · ${stage ? 'next session of this stage' : 'integration, from verified records'}`} label="Handoff inspector"
      back={stage ? { to: ['workflow', wf.id, 'stage', stage.id], label: stage.key } : { to: ['workflow', wf.id], label: 'Board' }}
      foot={(
        <>
          <a className="btn primary" href={`/api${path}`} download>Download Markdown</a>
          {stage ? <a className="btn" href={wfHref(wf.id, 'handoff')}>Final handoff</a> : <a className="btn" href={`/api/workflows/${wf.id}/export/handoff.md`} download>Project handoff (Markdown)</a>}
        </>
      )}>
      {!stage && <WorkflowTabs id={wf.id} current="handoff" />}
      <ErrorNote error={error} />
      {text === null && !error ? <p className="muted">Composing from the records…</p> : <pre className="reader" aria-label="Handoff text" tabIndex={0}>{text}</pre>}
    </Frame>
  );
}

export function ImportPanel({ workflowId }: { workflowId: string | null }) {
  const { project } = useWorkspace();
  const [files, setFiles] = useState<{ name: string; content: string }[]>([]);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function choose(e: ChangeEvent<HTMLInputElement>) {
    const list = [...(e.target.files ?? [])];
    setFiles(await Promise.all(list.map(async (f) => ({ name: f.name, content: await f.text() }))));
    setPreview(null); setError(null);
  }
  async function runPreview() {
    setBusy(true);
    try { setPreview(await api<ImportPreview>('POST', `/projects/${project!.id}/workflows/import/preview`, { template: 'united', files })); setError(null); } catch (err) { setError((err as Error).message); setPreview(null); } finally { setBusy(false); }
  }
  async function confirm(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    try {
      const done = await api<{ workflow: ManagedWorkflow }>('POST', `/projects/${project!.id}/workflows/import`, { template: 'united', files, previewHash: preview!.previewHash, confirmed: new FormData(e.currentTarget).get('confirmed') === 'on' });
      go('workflow', done.workflow.id);
    } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  }

  return (
    <Frame title={workflowId ? 'Import again' : 'Import checklists'} eyebrow={`${project?.name ?? ''} · task manager`} label="Import inspector" back={workflowId ? { to: ['workflow', workflowId], label: 'Board' } : { to: ['workflow'], label: 'Task manager' }}>
      <Field label="Template" hint="The checklist format the files follow."><select defaultValue="united"><option value="united">United (owner checklists and shared log)</option></select></Field>
      <Field label="Checklist files" hint="The owners' checklists, their index and the shared log, as Markdown. They are read here and sent for a preview; nothing is stored yet.">
        <input type="file" multiple accept=".md,text/markdown" onChange={choose} />
      </Field>
      {files.length > 0 && <p className="muted small">{plural(files.length, 'file')} chosen: {files.map((f) => f.name).join(', ')}</p>}
      <button type="button" className="btn" onClick={runPreview} disabled={!files.length || busy}>Preview the import</button>
      <ErrorNote error={error} />
      {preview && (
        <section aria-label="Import preview">
          <h3>Preview · {preview.creates ? 'creates a workflow' : 'updates this workflow'}</h3>
          <dl className="facts" aria-label="What the import finds">
            <dt>Tasks</dt><dd>{preview.counts.tasks} ({Object.entries(preview.counts.byStage).map(([k, n]) => `${k} ${n}`).join(', ')})</dd>
            <dt>Checked boxes</dt><dd>{preview.counts.checked}, kept as claims: never verified by an import</dd>
            <dt>Log entries</dt><dd>{preview.counts.notes}, authors unverified</dd>
            <dt>Changes</dt><dd>{preview.changes.length}{preview.unchanged ? ` · ${preview.unchanged} unchanged` : ''}</dd>
            <dt>Files</dt><dd>{preview.files.map((f) => `${f.name} (${f.role}${f.owner ? ` ${f.owner}` : ''})`).join(', ')}</dd>
          </dl>
          {[['Errors', preview.errors], ['Conflicts, kept with the import', preview.conflicts], ['Warnings', preview.warnings]].map(([label, list]) => (list as ImportPreview['errors']).length > 0 && (
            <details className="more" key={label as string} open={label === 'Errors'}>
              <summary>{label as string} · {(list as ImportPreview['errors']).length}</summary>
              <ul className="tight small">{(list as ImportPreview['errors']).slice(0, 50).map((i, n) => <li key={n}>{i.file}{i.line ? `:${i.line}` : ''} {i.ref} {i.message}</li>)}</ul>
            </details>
          ))}
          {preview.errors.length === 0 && (
            <form onSubmit={confirm} aria-label="Confirm the import">
              <label className="check"><input type="checkbox" name="confirmed" required /> Import exactly this preview. Stored progress is never overwritten; disagreements are kept as conflicts.</label>
              <button className="btn primary" type="submit" disabled={busy}>Confirm import</button>
            </form>
          )}
        </section>
      )}
    </Frame>
  );
}
