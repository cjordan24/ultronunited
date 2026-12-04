import { useCallback, useEffect, useState } from 'react';
import { api, ApiError, type ReposResponse, type SessionState } from '../api.ts';
import { ago, Badge, Empty } from '../ui.tsx';

type Repo = ReposResponse['repos'][number];

function runTone(r: { status: string; conclusion: string | null }) {
  if (r.status !== 'completed') return 'warn' as const;
  return r.conclusion === 'success' ? ('ok' as const) : r.conclusion === 'skipped' || r.conclusion === 'neutral' ? ('plain' as const) : ('bad' as const);
}

const deployTone = (s: string) => (s === 'success' ? 'ok' : s === 'failure' || s === 'error' ? 'bad' : 'warn');

export function Monitor({ session, onSession }: { session: SessionState | null; onSession: () => void }) {
  const [data, setData] = useState<ReposResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [reader, setReader] = useState<{ repo: string; name: string; names: string[] } | null>(null);

  const ready = session && !session.blocked && (!session.passcodeRequired || session.signedIn);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setData(await api.repos());
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) onSession();
      setError(e instanceof Error ? e.message : 'Could not load.');
    } finally {
      setLoading(false);
    }
  }, [onSession]);

  useEffect(() => {
    if (ready) void load();
  }, [ready, load]);

  if (!session) return <div className="view"><Empty>Checking access…</Empty></div>;
  if (session.blocked) return <div className="view"><Setup reason={session.blocked} /></div>;
  if (session.passcodeRequired && !session.signedIn) return <div className="view"><SignIn onDone={onSession} /></div>;

  const repos = data?.repos ?? [];
  const pulls = repos.flatMap((r) => r.pulls.map((p) => ({ ...p, repo: r.repo })));
  const failedRuns = repos.flatMap((r) => (r.runs[0] && runTone(r.runs[0]) === 'bad' ? [{ ...r.runs[0], repo: r.repo }] : []));
  const failedDeploys = repos.flatMap((r) => (r.deployment && deployTone(r.deployment.state) === 'bad' ? [{ ...r.deployment, repo: r.repo }] : []));
  const unreadable = repos.filter((r) => !r.ok);

  return (
    <div className="view">
      <div className="view-head">
        <div>
          <p className="eyebrow">Project monitor</p>
          <h1>Your repositories</h1>
          <p className="muted small">
            {data ? <>Read from GitHub {ago(data.readAt)}. Repeat reads within 90 seconds reuse the last answer.</> : 'Reading from GitHub…'}
          </p>
        </div>
        <button type="button" className="btn" onClick={() => void load()} disabled={loading}>{loading ? 'Reading…' : 'Refresh'}</button>
      </div>

      {session.mode === 'public' && (
        <p className="notice">
          Reading without a GitHub token, so only public repositories show, and GitHub allows about 60 reads an hour.
          To see private ones, set <code>GITHUB_TOKEN</code> and <code>MC_PASSCODE</code> in Vercel (see Settings).
        </p>
      )}
      {error && <p className="error" role="alert">{error}</p>}

      {data && (
        <section className="attention" aria-label="Needs attention">
          <h2>Needs attention</h2>
          {pulls.length + failedRuns.length + failedDeploys.length + unreadable.length === 0 ? (
            <p className="muted">Nothing: no open pull requests, the latest Actions runs and deployments did not fail, and every repository was readable.</p>
          ) : (
            <ul className="plain">
              {pulls.map((p) => <li key={`${p.repo}#${p.number}`}><Badge tone="accent">PR</Badge> <a href={p.url} target="_blank" rel="noreferrer">{p.repo} #{p.number}: {p.title}</a> <span className="muted small">{p.draft ? 'draft · ' : ''}updated {ago(p.updatedAt)}</span></li>)}
              {failedRuns.map((r) => <li key={`${r.repo}-run`}><Badge tone="bad">Actions {r.conclusion}</Badge> <a href={r.url} target="_blank" rel="noreferrer">{r.repo}: {r.name}</a> <span className="muted small">{ago(r.createdAt)}</span></li>)}
              {failedDeploys.map((d) => <li key={`${d.repo}-dep`}><Badge tone="bad">Deploy {d.state}</Badge> {d.repo} ({d.environment}) <span className="muted small">{ago(d.createdAt)}</span></li>)}
              {unreadable.map((r) => <li key={`${r.repo}-err`}><Badge tone="bad">Unreadable</Badge> {r.repo}: {r.error}</li>)}
            </ul>
          )}
        </section>
      )}

      <div className="cards">
        {repos.map((r) => <RepoCard key={r.repo} r={r} onRead={(name) => setReader({ repo: r.repo, name, names: r.handoffs })} />)}
      </div>
      {data && repos.length === 0 && <Empty>No repositories are configured. Set MC_REPOS in Vercel.</Empty>}

      {reader && <HandoffReader {...reader} onPick={(name) => setReader({ ...reader, name })} onClose={() => setReader(null)} />}
    </div>
  );
}

function RepoCard({ r, onRead }: { r: Repo; onRead: (name: string) => void }) {
  const run = r.runs[0];
  return (
    <article className="card repo">
      <header>
        <h2><a href={r.url} target="_blank" rel="noreferrer">{r.repo}</a></h2>
        {r.ok && <Badge tone="plain">{r.private ? 'Private' : 'Public'}</Badge>}
      </header>
      {!r.ok ? (
        <p className="error">{r.error}</p>
      ) : (
        <>
          {r.description && <p className="muted small">{r.description}</p>}
          <dl className="facts">
            <div><dt>Last push</dt><dd>{ago(r.pushedAt)}</dd></div>
            <div><dt>Open PRs</dt><dd>{r.pulls.length}</dd></div>
            <div><dt>Latest Actions run</dt><dd>{run ? <a href={run.url} target="_blank" rel="noreferrer"><Badge tone={runTone(run)}>{run.status === 'completed' ? run.conclusion : run.status}</Badge></a> : <span className="muted">none</span>}</dd></div>
            <div><dt>Latest deployment</dt><dd>{r.deployment ? <Badge tone={deployTone(r.deployment.state)}>{r.deployment.state}</Badge> : <span className="muted">none recorded</span>}</dd></div>
          </dl>
          <h3>Latest handoff</h3>
          {r.handoffs.length ? (
            <button type="button" className="btn small" onClick={() => onRead(r.handoffs[0])}>Read {r.handoffs[0]}</button>
          ) : (
            <p className="muted small">No HANDOFF*.md at the repository root.</p>
          )}
          <h3>Recent commits</h3>
          <ul className="commits">
            {r.commits.map((c) => (
              <li key={c.sha}><a className="mono" href={c.url} target="_blank" rel="noreferrer">{c.sha}</a> <span className="msg">{c.message}</span> <span className="muted small">{ago(c.date)}</span></li>
            ))}
          </ul>
          {r.notes.length > 0 && <p className="muted small">Not read: {r.notes.join(' · ')}</p>}
        </>
      )}
    </article>
  );
}

function HandoffReader({ repo, name, names, onPick, onClose }: { repo: string; name: string; names: string[]; onPick: (n: string) => void; onClose: () => void }) {
  const [state, setState] = useState<{ text: string; truncated: boolean } | { error: string } | null>(null);
  useEffect(() => {
    setState(null);
    api.handoff(repo, name).then(setState, (e: Error) => setState({ error: e.message }));
  }, [repo, name]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-label={`${repo} ${name}`}>
      <div className="sheet">
        <header>
          <div>
            <p className="eyebrow">{repo}</p>
            <select value={name} onChange={(e) => onPick(e.target.value)} aria-label="Handoff file">
              {names.map((n) => <option key={n}>{n}</option>)}
            </select>
          </div>
          <button type="button" className="btn" onClick={onClose} autoFocus>Close</button>
        </header>
        {!state ? <Empty>Reading…</Empty> : 'error' in state ? <p className="error">{state.error}</p> : (
          <>
            {state.truncated && <p className="notice">Only the first 300 KB is shown.</p>}
            <pre className="reader">{state.text}</pre>
          </>
        )}
      </div>
    </div>
  );
}

function SignIn({ onDone }: { onDone: () => void }) {
  const [passcode, setPasscode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="panel narrow"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          await api.signIn(passcode);
          setPasscode('');
          onDone();
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Sign-in failed.');
        } finally {
          setBusy(false);
        }
      }}
    >
      <h1>Sign in</h1>
      <p className="muted">The project monitor reads your repositories with a GitHub token held on the server, so it needs the passcode. Discover, Bot farm and New project work without signing in.</p>
      <label className="field">
        <span>Passcode</span>
        <input type="password" autoComplete="current-password" value={passcode} onChange={(e) => setPasscode(e.target.value)} required />
      </label>
      {error && <p className="error" role="alert">{error}</p>}
      <button type="submit" className="btn primary" disabled={busy || !passcode}>{busy ? 'Checking…' : 'Sign in'}</button>
    </form>
  );
}

function Setup({ reason }: { reason: string }) {
  return (
    <section className="panel narrow">
      <h1>The monitor is switched off</h1>
      <p>{reason}</p>
      <p className="muted">Discover, Bot farm and New project still work. Settings explains the two Vercel variables.</p>
    </section>
  );
}
