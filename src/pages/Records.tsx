// The long-term record for the selected project: architectural decisions, known bugs and failed
// approaches. You write them. Mission Control only offers candidates found in handoff files by fixed
// rules, and each record shows what it rests on and who entered it.
import { useState, type FormEvent } from 'react';
import { RECORD_KINDS, type HistoryRecord, type RecordCandidate } from '../../shared/schemas.ts';
import { api, get } from '../api.ts';
import { ErrorNote, Field, useData, when } from '../ui.tsx';

const labelOf = (kind: string) => RECORD_KINDS.find((k) => k.key === kind)!.label;

function Basis({ record }: { record: HistoryRecord }) {
  if (record.basisKind === 'commit') return <>Rests on commit <span className="mono" title={record.basisRef}>{record.basisRef.slice(0, 10)}</span></>;
  if (record.basisKind === 'handoff') return <>Rests on handoff <span className="mono">{record.basisRef}</span></>;
  return <>No commit or handoff recorded</>;
}

export function Records({ projectId }: { projectId: string }) {
  const { data: records, error, reload } = useData(() => get<HistoryRecord[]>(`/projects/${projectId}/records`), [projectId]);
  const [adding, setAdding] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [offered, setOffered] = useState<{ sources: string[]; candidates: RecordCandidate[] } | null>(null);
  const [basisKind, setBasisKind] = useState('none');

  const fail = (e: Error) => setFormError(e.message);
  const findCandidates = () => get<{ sources: string[]; candidates: RecordCandidate[] }>(`/projects/${projectId}/record-candidates`).then((c) => { setOffered(c); setFormError(null); }, fail);

  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    try {
      await api('POST', `/projects/${projectId}/records`, { kind: form.get('kind'), title: form.get('title'), body: form.get('body') ?? '', basisKind, basisRef: basisKind === 'none' ? '' : form.get('basisRef') ?? '' });
      setFormError(null);
      setAdding(false);
      setBasisKind('none');
      reload();
    } catch (err) {
      fail(err as Error);
    }
  }

  const addCandidate = (c: RecordCandidate) =>
    api('POST', `/projects/${projectId}/records`, { kind: c.kind, title: c.title, body: c.body, basisKind: 'handoff', basisRef: c.basisRef, enteredBy: 'import' })
      .then(() => { reload(); return findCandidates(); }, fail);

  return (
    <section className="panel" aria-label="Project record">
      <div className="row">
        <h2 className="grow">Decisions, known bugs and failed approaches</h2>
        <button className="btn" onClick={findCandidates}>Find candidates in handoff files</button>
        <button className="btn primary" onClick={() => setAdding((a) => !a)}>{adding ? 'Cancel' : 'Add a record'}</button>
      </div>
      <p className="muted">Written by you. Nothing here is drafted by a model, and a record is only tied to a commit you name.</p>
      <ErrorNote error={error ?? formError} />

      {adding && (
        <form onSubmit={create} aria-label="New record" style={{ marginBottom: '1rem' }}>
          <Field label="Kind"><select name="kind">{RECORD_KINDS.map((k) => <option key={k.key} value={k.key}>{k.label}</option>)}</select></Field>
          <Field label="Summary"><input type="text" name="title" required maxLength={200} /></Field>
          <Field label="Detail" hint="Optional."><textarea name="body" rows={3} maxLength={4000} /></Field>
          <Field label="Rests on">
            <select value={basisKind} onChange={(e) => setBasisKind(e.target.value)}>
              <option value="none">Nothing recorded</option>
              <option value="commit">A commit</option>
              <option value="handoff">A handoff</option>
            </select>
          </Field>
          {basisKind !== 'none' && (
            <Field label={basisKind === 'commit' ? 'Commit, tag or branch' : 'Handoff file or title'} hint={basisKind === 'commit' ? 'Checked against the repository and stored as the full commit identifier.' : undefined}>
              <input type="text" name="basisRef" required className="mono" maxLength={300} />
            </Field>
          )}
          <button className="btn primary" type="submit">Save record</button>
        </form>
      )}

      {offered && (
        <section aria-label="Candidates" className="subsection">
          <div className="row"><h3 className="grow">Candidates from handoff files</h3><button className="btn small" onClick={() => setOffered(null)}>Close</button></div>
          <p className="muted small">
            Found by matching section headings in {offered.sources.length ? offered.sources.map((s) => <span key={s} className="mono">{s} </span>) : 'no handoff files '}
            and in final handoffs written here. These are suggestions only; none is a record until you add it.
          </p>
          {offered.candidates.length === 0 && <p className="muted">Nothing to offer.</p>}
          <ul className="items" aria-label="Record candidates">
            {offered.candidates.slice(0, 60).map((c, i) => (
              <li key={i}>
                <span><span className="badge mc">Candidate · {labelOf(c.kind)}</span> {c.title} <small className="muted">from <span className="mono">{c.basisRef}</span>, under “{c.heading}”</small></span>
                <button className="btn small" onClick={() => addCandidate(c)} aria-label={`Add as a record: ${c.title}`}>Add</button>
              </li>
            ))}
          </ul>
          {offered.candidates.length > 60 && <p className="muted small">Showing 60 of {offered.candidates.length}. Add or close to see the rest.</p>}
        </section>
      )}

      {records?.length === 0 && <p className="muted">No records yet.</p>}
      {RECORD_KINDS.map((k) => {
        const mine = records?.filter((r) => r.kind === k.key) ?? [];
        if (mine.length === 0) return null;
        return (
          <div key={k.key} className="subsection">
            <h3>{k.plural} · {mine.length}</h3>
            <ul className="items" aria-label={k.plural}>
              {mine.map((r) => (
                <li key={r.id}>
                  <span>
                    <strong>{r.title}</strong>
                    {r.body && r.body !== r.title && <span style={{ display: 'block', whiteSpace: 'pre-wrap' }}>{r.body}</span>}
                    <small className="muted" style={{ display: 'block' }}>
                      <Basis record={r} /> · {r.enteredBy === 'import' ? 'Added by you from a handoff candidate' : 'Entered by you'} · {when(r.createdAt)}
                    </small>
                  </span>
                  <button className="btn small danger" aria-label={`Delete record: ${r.title}`} onClick={() => { if (confirm(`Delete the record "${r.title}"?`)) api('DELETE', `/records/${r.id}`).then(reload, fail); }}>Delete</button>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </section>
  );
}
