// Git history for the selected project: the commits Mission Control has read, each shown with its
// own identifier, and a comparison of any two commits or tags. Everything here came from a read-only
// Git command; subjects, authors and paths are shown as plain text.
import { useState, type FormEvent } from 'react';
import type { ChangedFile, Comparison, GitHistory as History } from '../../shared/schemas.ts';
import { api, get } from '../api.ts';
import { ErrorNote, Field, useData, when } from '../ui.tsx';

const STATUS_LABEL: Record<ChangedFile['status'], string> = {
  added: 'Added', modified: 'Modified', deleted: 'Deleted', renamed: 'Renamed', copied: 'Copied', 'type-changed': 'Type changed', other: 'Changed',
};
const short = (hash: string) => hash.slice(0, 10);

function FileLine({ file }: { file: ChangedFile }) {
  return (
    <>
      <span className={`badge ${file.status === 'deleted' ? 'bad' : file.status === 'added' ? 'ok' : 'planned'}`}>{STATUS_LABEL[file.status]}</span>{' '}
      <span className="mono">{file.from ? `${file.from} → ${file.path}` : file.path}</span>
    </>
  );
}

export function GitHistory({ projectId }: { projectId: string }) {
  const { data: history, error, setData } = useData(() => get<History>(`/projects/${projectId}/history`), [projectId]);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [shown, setShown] = useState(30);
  const [diff, setDiff] = useState<{ hash: string; text: string; truncated: boolean } | null>(null);

  const read = () => {
    setBusy(true);
    api<History>('POST', `/projects/${projectId}/history/read`).then((h) => { setData(h); setActionError(null); }, (e: Error) => setActionError(e.message)).finally(() => setBusy(false));
  };
  const openDiff = (hash: string) => get<{ hash: string; text: string; truncated: boolean }>(`/projects/${projectId}/commits/${hash}/diff`).then((d) => { setDiff(d); setActionError(null); }, (e: Error) => setActionError(e.message));

  return (
    <section className="panel" aria-label="Git history">
      <div className="row">
        <h2 className="grow">Git history</h2>
        <button className="btn" onClick={read} disabled={busy}>{busy ? 'Reading…' : history?.readAt ? 'Read again' : 'Read Git history'}</button>
      </div>
      <p className="muted">
        Read with Git commands that only read. Mission Control keeps each commit's identifier, date, author name, subject and changed-file list, for the latest {history?.limit ?? 500} commits. A diff is read when you open it and is not kept.
      </p>
      <ErrorNote error={error ?? actionError} />
      {history && !history.readAt && <p className="muted">History has not been read for this project yet.</p>}
      {history?.readAt && (
        <>
          <p className="muted small">{history.commits.length} commit{history.commits.length === 1 ? '' : 's'} · {history.tags.length} tag{history.tags.length === 1 ? '' : 's'} · read {when(history.readAt)}</p>
          {history.commits.length === 0 && <p className="muted">This repository has no commits.</p>}
          <ul className="timeline" aria-label="Commits">
            {history.commits.slice(0, shown).map((c) => (
              <li key={c.hash}>
                <strong>{c.subject || '(no subject)'}</strong>
                <div className="muted small">
                  <span className="mono" title={c.hash}>{short(c.hash)}</span> · {c.author} · <time dateTime={c.authoredAt}>{when(c.authoredAt)}</time>
                  {history.tags.filter((t) => t.hash === c.hash).map((t) => <span key={t.name} className="badge user" style={{ marginLeft: '0.4rem' }}>{t.name}</span>)}
                </div>
                <details className="more">
                  <summary>{c.files.length} changed file{c.files.length === 1 ? '' : 's'}</summary>
                  <ul aria-label={`Files changed in ${short(c.hash)}`}>{c.files.slice(0, 200).map((f) => <li key={f.path}><FileLine file={f} /></li>)}</ul>
                  {c.files.length > 200 && <p className="muted small">Showing the first 200 of {c.files.length}.</p>}
                  <button className="btn small" onClick={() => openDiff(c.hash)}>Read the diff of {short(c.hash)}</button>
                </details>
              </li>
            ))}
          </ul>
          {history.commits.length > shown && <button className="btn" style={{ marginTop: '0.8rem' }} onClick={() => setShown(shown + 100)}>Show more ({history.commits.length - shown} not shown)</button>}
          {diff && (
            <section aria-label="Commit diff" style={{ marginTop: '1rem' }}>
              <div className="row"><h3 className="grow">Diff of <span className="mono">{short(diff.hash)}</span></h3><button className="btn small" onClick={() => setDiff(null)}>Close</button></div>
              <p className="muted small">Read from Git just now and not stored.{diff.truncated ? ' Too long to show in full; the end is cut off.' : ''}</p>
              <pre tabIndex={0}>{diff.text || '(This commit changes no files.)'}</pre>
            </section>
          )}
          <Compare projectId={projectId} history={history} />
        </>
      )}
    </section>
  );
}

function Compare({ projectId, history }: { projectId: string; history: History }) {
  const [result, setResult] = useState<Comparison | null>(null);
  const [error, setError] = useState<string | null>(null);
  const oldest = history.commits.at(-1), newest = history.commits[0];

  function run(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    get<Comparison>(`/projects/${projectId}/compare?from=${encodeURIComponent(String(form.get('from')))}&to=${encodeURIComponent(String(form.get('to')))}`)
      .then((c) => { setResult(c); setError(null); }, (err: Error) => { setResult(null); setError(err.message); });
  }

  const options = (
    <datalist id="mc-refs">
      {history.tags.map((t) => <option key={t.name} value={t.name} />)}
      {history.commits.slice(0, 100).map((c) => <option key={c.hash} value={short(c.hash)}>{c.subject}</option>)}
    </datalist>
  );

  return (
    <section aria-label="Compare" style={{ marginTop: '1.2rem' }}>
      <h3>Compare two commits or releases</h3>
      <form className="row" onSubmit={run} style={{ alignItems: 'flex-end' }}>
        <div className="grow"><Field label="From" hint="A commit, tag or branch."><input type="text" name="from" list="mc-refs" required className="mono" defaultValue={history.tags[1]?.name ?? (oldest ? short(oldest.hash) : '')} /></Field></div>
        <div className="grow"><Field label="To" hint="A commit, tag or branch."><input type="text" name="to" list="mc-refs" required className="mono" defaultValue={history.tags[0]?.name ?? (newest ? short(newest.hash) : '')} /></Field></div>
        <button className="btn primary" type="submit" style={{ marginBottom: '0.8rem' }}>Compare</button>
        {options}
      </form>
      <ErrorNote error={error} />
      {result && (
        <div role="region" aria-label="Comparison result">
          <p>
            <span className="mono" title={result.from.hash}>{short(result.from.hash)}</span> → <span className="mono" title={result.to.hash}>{short(result.to.hash)}</span>
            {' · '}{result.commitCount} commit{result.commitCount === 1 ? '' : 's'} · {result.files.length} changed file{result.files.length === 1 ? '' : 's'}
          </p>
          {result.files.length === 0 && <p className="muted">No file differs between these two commits.</p>}
          {result.files.length > 0 && (
            <div className="scroll-x" style={{ maxHeight: '22rem', overflowY: 'auto' }}>
              <table aria-label="Changed files">
                <thead><tr><th>Change</th><th>File</th><th>Lines added</th><th>Lines removed</th></tr></thead>
                <tbody>
                  {result.files.map((f) => (
                    <tr key={f.path}>
                      <td>{STATUS_LABEL[f.status]}</td>
                      <td className="mono">{f.from ? `${f.from} → ${f.path}` : f.path}</td>
                      <td>{f.added ?? 'binary'}</td><td>{f.removed ?? 'binary'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <h4>Missions whose accepted files are touched</h4>
          {result.missions.length === 0
            ? <p className="muted">None of the changed files is an accepted file of a mission in this project.</p>
            : <ul className="tight">{result.missions.map((m) => <li key={m.id}><a href={`#/mission/${m.id}`}>{m.title}</a>: <span className="mono">{m.files.join(', ')}</span></li>)}</ul>}
        </div>
      )}
    </section>
  );
}
