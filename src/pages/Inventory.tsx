// Feature inventory for one project: a list you maintain, with candidates from a read-only scan.
// Duplicate and obsolete results are shown as candidates with the evidence for each. They come from
// fixed rules over file names, exports and imports, and none of them is a finding.
import { useState, type FormEvent } from 'react';
import { INVENTORY_KINDS, type InventoryItem, type InventoryScan } from '../../shared/schemas.ts';
import { api, get } from '../api.ts';
import { ErrorNote, Field, useData } from '../ui.tsx';

const KIND_LABEL: Record<(typeof INVENTORY_KINDS)[number], string> = { route: 'Route', page: 'Page', component: 'Component', script: 'Script', other: 'Other' };

export function Inventory({ projectId }: { projectId: string }) {
  const { data: items, error, reload } = useData(() => get<InventoryItem[]>(`/projects/${projectId}/inventory`), [projectId]);
  const [scan, setScan] = useState<InventoryScan | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const fail = (e: Error) => setActionError(e.message);
  const runScan = () => get<InventoryScan>(`/projects/${projectId}/inventory/scan`).then((s) => { setScan(s); setActionError(null); }, fail);

  function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    api('POST', `/projects/${projectId}/inventory`, { name: form.get('name'), kind: form.get('kind'), location: form.get('location') ?? '', note: form.get('note') ?? '' })
      .then(() => { setAdding(false); setActionError(null); reload(); }, fail);
  }
  const addCandidate = (c: InventoryScan['candidates'][number]) =>
    api('POST', `/projects/${projectId}/inventory`, { ...c, origin: 'candidate' }).then(() => { reload(); return runScan(); }, fail);

  return (
    <section className="panel" aria-label="Feature inventory">
      <div className="row">
        <h2 className="grow">Feature inventory</h2>
        <button className="btn" onClick={runScan}>Scan for candidates</button>
        <button className="btn primary" onClick={() => setAdding((a) => !a)}>{adding ? 'Cancel' : 'Add a feature'}</button>
      </div>
      <p className="muted">What this project does, as you list it. The scan reads tracked source files as text and suggests entries; it runs nothing.</p>
      <ErrorNote error={error ?? actionError} />

      {adding && (
        <form onSubmit={create} aria-label="New feature" style={{ marginBottom: '1rem' }}>
          <Field label="Feature"><input type="text" name="name" required maxLength={200} /></Field>
          <Field label="Kind"><select name="kind" defaultValue="other">{INVENTORY_KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}</select></Field>
          <Field label="Where it lives" hint="Optional. A file or folder."><input type="text" name="location" className="mono" maxLength={500} /></Field>
          <Field label="Note" hint="Optional."><input type="text" name="note" maxLength={2000} /></Field>
          <button className="btn primary" type="submit">Save feature</button>
        </form>
      )}

      {items?.length === 0 && <p className="muted">Nothing listed yet.</p>}
      {items && items.length > 0 && (
        <div className="scroll-x" style={{ maxHeight: '24rem', overflowY: 'auto' }}>
          <table aria-label="Features">
            <thead><tr><th>Feature</th><th>Kind</th><th>Where</th><th>Listed</th><th><span className="visually-hidden">Actions</span></th></tr></thead>
            <tbody>
              {items.map((i) => (
                <tr key={i.id}>
                  <td>{i.name}{i.note && <small className="muted" style={{ display: 'block' }}>{i.note}</small>}</td>
                  <td>{KIND_LABEL[i.kind] ?? i.kind}</td>
                  <td className="mono">{i.location}</td>
                  <td>{i.origin === 'candidate' ? 'From the scan, by you' : 'By you'}</td>
                  <td><button className="btn small danger" aria-label={`Remove ${i.name} from the inventory`} onClick={() => api('DELETE', `/inventory/${i.id}`).then(reload, fail)}>Remove</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {scan && (
        <>
          <p className="muted small">
            Scanned {scan.scannedFiles} source file{scan.scannedFiles === 1 ? '' : 's'}{scan.truncated ? '; the repository has more than the scan reads, so results are incomplete' : ''}.
          </p>
          <details className="more" open>
            <summary>Inventory candidates · {scan.candidates.length}</summary>
            {scan.candidates.length === 0 && <p className="muted">Nothing new to suggest.</p>}
            <ul className="items" aria-label="Inventory candidates" style={{ maxHeight: '20rem', overflowY: 'auto' }}>
              {scan.candidates.slice(0, 150).map((c) => (
                <li key={`${c.kind}:${c.name}:${c.location}`}>
                  <span><span className="badge mc">Candidate · {KIND_LABEL[c.kind]}</span> {c.name} <small className="muted mono">{c.location}</small></span>
                  <button className="btn small" aria-label={`Add ${c.name} to the inventory`} onClick={() => addCandidate(c)}>Add</button>
                </li>
              ))}
            </ul>
            {scan.candidates.length > 150 && <p className="muted small">Showing 150 of {scan.candidates.length}.</p>}
          </details>
          <details className="more">
            <summary>Possible duplicates · {scan.duplicates.length} candidate{scan.duplicates.length === 1 ? '' : 's'}</summary>
            <p className="muted small">Candidates only. Each rests on names, not on what the code does; check before acting on any of them.</p>
            <ul className="items" aria-label="Duplicate candidates">
              {scan.duplicates.map((d, i) => (
                <li key={i}>
                  <span>
                    <span className="badge mc">Candidate · {d.signal === 'same-export' ? 'Same exported name' : 'Similar file name'}</span> <span className="mono">{d.files.join(' · ')}</span>
                    <small className="muted" style={{ display: 'block' }}>{d.evidence}</small>
                  </span>
                </li>
              ))}
            </ul>
          </details>
          <details className="more">
            <summary>Possibly obsolete · {scan.obsolete.length} candidate{scan.obsolete.length === 1 ? '' : 's'}</summary>
            <p className="muted small">Candidates only. A file can be in use without being imported: loaded by a framework, a build tool, or by name at run time.</p>
            <ul className="items" aria-label="Obsolete candidates">
              {scan.obsolete.map((o) => (
                <li key={o.file}>
                  <span><span className="badge mc">Candidate · No importer found</span> <span className="mono">{o.file}</span><small className="muted" style={{ display: 'block' }}>{o.evidence}</small></span>
                </li>
              ))}
            </ul>
          </details>
        </>
      )}
    </section>
  );
}
