// Screenshots for the selected project. Mission Control does not start the project or take pictures
// of it: it collects PNG files a session already saved in the folder named for the project, keeps a
// copy, and compares captures pixel by pixel. A capture is tied to a commit only when you state one.
import { useState, type FormEvent } from 'react';
import type { Assignment, CollectResult, Project, Screenshot, ScreenshotComparison } from '../../shared/schemas.ts';
import { api, get } from '../api.ts';
import { ErrorNote, Field, useData, when } from '../ui.tsx';

const image = (s: Screenshot) => `/api/screenshots/${s.id}/image.png`;
const commitLabel = (s: Screenshot) => (s.commit ? `Commit ${s.commit.slice(0, 10)}` : 'No commit recorded');

export function Gallery({ project, missions }: { project: Project; missions: Assignment[] }) {
  const { data: shots, error, reload } = useData(() => get<Screenshot[]>(`/projects/${project.id}/screenshots`), [project.id]);
  const [actionError, setActionError] = useState<string | null>(null);
  const [collected, setCollected] = useState<CollectResult | null>(null);
  const [filter, setFilter] = useState('all');
  const [pair, setPair] = useState<ScreenshotComparison | null>(null);
  const fail = (e: Error) => setActionError(e.message);

  function collect(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    api<CollectResult>('POST', `/projects/${project.id}/screenshots/collect`, { commit: String(form.get('commit') ?? '').trim(), assignmentId: form.get('assignmentId') || null })
      .then((r) => { setCollected(r); setActionError(null); reload(); }, fail);
  }
  const compare = (a: Screenshot, b: Screenshot) => get<ScreenshotComparison>(`/screenshots/${a.id}/compare/${b.id}`).then((c) => { setPair(c); setActionError(null); }, fail);

  const all = shots ?? [];
  const commits = [...new Set(all.map((s) => s.commit).filter((c): c is string => !!c))];
  const visible = all.filter((s) => filter === 'all' || (filter === 'none' ? s.commit === null : filter.startsWith('m:') ? s.assignmentId === filter.slice(2) : s.commit === filter.slice(2)));
  const screens = [...new Set(visible.map((s) => s.screen))];
  const baselineOf = (screen: string) => all.find((s) => s.screen === screen && s.isBaseline) ?? null;

  return (
    <section className="panel" aria-label="Screenshots">
      <h2>Screenshots</h2>
      <p className="muted">
        Collected from files a session saved; Mission Control never runs the project. Copies are kept in Mission Control's own data folder, so a baseline survives the original being moved. Only PNG files are collected.
      </p>
      <ErrorNote error={error ?? actionError} />
      {!project.screenshotDir
        ? <p className="notice">Name this project's screenshot folder under <a href="#/projects">Projects</a> to collect from it.</p>
        : (
          <form className="row" onSubmit={collect} style={{ alignItems: 'flex-end' }} aria-label="Collect screenshots">
            <div className="grow"><Field label="Commit these were captured at" hint="Optional. Leave empty if you are not sure; none will be assumed."><input type="text" name="commit" className="mono" maxLength={200} /></Field></div>
            <div className="grow">
              <Field label="Mission" hint="Optional.">
                <select name="assignmentId"><option value="">None</option>{missions.map((m) => <option key={m.id} value={m.id}>{m.title}</option>)}</select>
              </Field>
            </div>
            <button className="btn primary" type="submit" style={{ marginBottom: '0.8rem' }}>Collect from <span className="mono">{project.screenshotDir}</span></button>
          </form>
        )}
      {collected && (
        <div className="muted small" style={{ marginBottom: '0.8rem' }}>
          Collected {collected.added.length} new capture{collected.added.length === 1 ? '' : 's'}; {collected.unchanged} unchanged since the last collection{collected.skipped.length ? `; ${collected.skipped.length} skipped:` : '.'}
          {collected.skipped.length > 0 && <ul className="tight">{collected.skipped.slice(0, 20).map((s) => <li key={s.path}><span className="mono">{s.path}</span>: {s.reason}</li>)}</ul>}
        </div>
      )}

      {all.length === 0 ? <p className="muted">No screenshots have been collected for this project.</p> : (
        <>
          <Field label="Show">
            <select value={filter} onChange={(e) => setFilter(e.target.value)}>
              <option value="all">All captures ({all.length})</option>
              <option value="none">No commit recorded ({all.filter((s) => s.commit === null).length})</option>
              {commits.map((c) => <option key={c} value={`c:${c}`}>Commit {c.slice(0, 10)}</option>)}
              {missions.filter((m) => all.some((s) => s.assignmentId === m.id)).map((m) => <option key={m.id} value={`m:${m.id}`}>Mission: {m.title}</option>)}
            </select>
          </Field>
          {pair && <ComparisonView pair={pair} onClose={() => setPair(null)} />}
          <ul className="shots" aria-label="Screens">
            {screens.map((screen) => {
              const captures = visible.filter((s) => s.screen === screen);
              const baseline = baselineOf(screen);
              return (
                <li key={screen}>
                  <h3 className="mono">{screen}</h3>
                  <ul className="captures" aria-label={`Captures of ${screen}`}>
                    {captures.map((s) => (
                      <li key={s.id}>
                        <a href={image(s)} target="_blank" rel="noreferrer"><img src={image(s)} alt={`Screenshot of ${screen}, collected ${when(s.collectedAt)}`} loading="lazy" /></a>
                        <div className="small">
                          {s.isBaseline && <span className="badge ok">Baseline</span>}{' '}
                          <span className={s.commit ? 'mono' : 'badge planned'} title={s.commit ?? undefined}>{commitLabel(s)}</span>
                        </div>
                        <div className="muted small">{s.width} × {s.height} px image · collected {when(s.collectedAt)}{s.assignmentId ? ` · ${missions.find((m) => m.id === s.assignmentId)?.title ?? 'a mission'}` : ''}</div>
                        <div className="row">
                          {baseline && baseline.id !== s.id && <button className="btn small" onClick={() => compare(baseline, s)}>Compare with baseline</button>}
                          {!s.isBaseline && <button className="btn small" onClick={() => api('POST', `/screenshots/${s.id}/baseline`).then(reload, fail)}>Set as baseline</button>}
                          <button className="btn small danger" aria-label={`Delete capture of ${screen} collected ${when(s.collectedAt)}`} onClick={() => { if (confirm(`Delete this capture of "${screen}" from Mission Control? The file in the project is not touched.`)) api('DELETE', `/screenshots/${s.id}`).then(() => { setPair(null); reload(); }, fail); }}>Delete</button>
                        </div>
                      </li>
                    ))}
                  </ul>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}

function ComparisonView({ pair, onClose }: { pair: ScreenshotComparison; onClose: () => void }) {
  const { a, b, region } = pair;
  const percent = pair.totalPixels ? (pair.changedPixels / pair.totalPixels) * 100 : 0;
  return (
    <section aria-label="Screenshot comparison" className="subsection">
      <div className="row">
        <h3 className="grow">Before and after: <span className="mono">{b.screen}</span></h3>
        <span className={`badge ${pair.identical ? 'ok' : 'bad'}`}>{pair.identical ? 'Identical' : 'Different'}</span>
        <button className="btn small" onClick={onClose}>Close</button>
      </div>
      <p>
        {pair.identical
          ? 'Every pixel matches.'
          : `${pair.changedPixels.toLocaleString()} of ${pair.totalPixels.toLocaleString()} pixels differ (${percent < 0.01 ? 'under 0.01' : percent.toFixed(2)}%).`}
        {!pair.sameSize && ` The images are different sizes: ${a.width} × ${a.height} and ${b.width} × ${b.height}.`}
        {region && ` Changed region: ${region.width} × ${region.height} px, starting ${region.x} px from the left and ${region.y} px from the top.`}
      </p>
      <div className="compare">
        <figure><img src={image(a)} alt="Baseline screenshot" /><figcaption>Baseline · {commitLabel(a)} · collected {when(a.collectedAt)}</figcaption></figure>
        <figure><img src={image(b)} alt="Compared screenshot" /><figcaption>Compared · {commitLabel(b)} · collected {when(b.collectedAt)}</figcaption></figure>
        {!pair.identical && (
          <figure>
            <div className="overlay">
              <img src={image(b)} alt="" />
              <img src={`/api/screenshots/${a.id}/difference/${b.id}.png`} alt="Changed pixels marked in red over the compared screenshot" />
            </div>
            <figcaption>Difference · computed by Mission Control from the two captures. This is not a screenshot.</figcaption>
          </figure>
        )}
      </div>
    </section>
  );
}
