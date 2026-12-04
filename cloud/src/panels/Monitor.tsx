import { useEffect, useState } from 'react';
import { api } from '../api.ts';
import { repoHref } from '../route.ts';
import { ago, Badge } from '../ui.tsx';
import { Frame, useWorkspace } from '../workspace.tsx';
import type { ReposResponse } from '../api.ts';

type Repo = ReposResponse['repos'][number];

export const runTone = (r: { status: string; conclusion: string | null }) =>
  r.status !== 'completed' ? 'warn' : r.conclusion === 'success' ? 'ok' : r.conclusion === 'skipped' || r.conclusion === 'neutral' ? 'plain' : 'bad';
export const deployTone = (s: string) => (s === 'success' ? 'ok' : s === 'failure' || s === 'error' ? 'bad' : 'warn');

// Problems for one repository, worst first. Used by the rows and by "Needs attention".
export function problems(r: Repo): Array<{ tone: 'bad' | 'accent'; label: string }> {
  if (!r.ok) return [{ tone: 'bad', label: 'Unreadable' }];
  const out: Array<{ tone: 'bad' | 'accent'; label: string }> = [];
  if (r.runs[0] && runTone(r.runs[0]) === 'bad') out.push({ tone: 'bad', label: `Actions ${r.runs[0].conclusion}` });
  if (r.deployment && deployTone(r.deployment.state) === 'bad') out.push({ tone: 'bad', label: `Deploy ${r.deployment.state}` });
  if (r.pulls.length) out.push({ tone: 'accent', label: `${r.pulls.length} PR${r.pulls.length > 1 ? 's' : ''}` });
  return out;
}

export function MonitorPanel() {
  const { session, repos, reposError, loadingRepos, refreshRepos } = useWorkspace();
  if (!session) return <Frame title="Monitor" eyebrow="Monitor"><p className="muted">…</p></Frame>;
  if (session.blocked) return <Frame title="Monitor" eyebrow="Monitor"><p className="error" role="alert">{session.blocked}</p></Frame>;
  if (session.passcodeRequired && !session.signedIn) return <SignIn />;

  const list = repos?.repos ?? [];
  const attention = list.filter((r) => problems(r).length > 0);
  return (
    <Frame
      title="Monitor"
      eyebrow={repos ? `Read ${ago(repos.readAt)}` : 'Reading…'}
      foot={<button type="button" className="btn" onClick={refreshRepos} disabled={loadingRepos}>{loadingRepos ? 'Reading…' : 'Refresh'}</button>}
    >
      {reposError && <p className="error" role="alert">{reposError}</p>}
      <p className="counts"><span>{list.length}</span> repositories · <span>{attention.length}</span> need attention</p>
      <ul className="rows" aria-label="Repositories">
        {list.map((r) => (
          <li key={r.repo}>
            <a href={repoHref(r.repo)}>
              <span>{r.repo}</span>
              {problems(r).map((p) => <Badge key={p.label} tone={p.tone}>{p.label}</Badge>)}
              <small>{r.ok ? ago(r.pushedAt) : ''}</small>
            </a>
          </li>
        ))}
      </ul>
    </Frame>
  );
}

export function RepoPanel({ repo, handoff }: { repo: string; handoff: string | null }) {
  const { repos } = useWorkspace();
  const r = repos?.repos.find((x) => x.repo === repo) ?? null;
  if (handoff) return <HandoffReader repo={repo} name={handoff} names={r?.handoffs ?? [handoff]} />;
  if (!r) return <Frame title={repo} eyebrow="Repository"><p className="muted">{repos ? 'Not in MC_REPOS' : '…'}</p></Frame>;
  const run = r.runs[0];
  return (
    <Frame title={repo} eyebrow={r.ok ? (r.private ? 'Private repository' : 'Public repository') : 'Repository'}
      foot={<a className="btn" href={r.url} target="_blank" rel="noreferrer">GitHub ↗</a>}>
      {!r.ok ? <p className="error" role="alert">{r.error}</p> : (
        <>
          <dl className="facts compact">
            <dt>Last push</dt><dd>{ago(r.pushedAt)}</dd>
            <dt>Actions</dt><dd>{run ? <a href={run.url} target="_blank" rel="noreferrer"><Badge tone={runTone(run)}>{run.status === 'completed' ? run.conclusion : run.status}</Badge></a> : '—'}</dd>
            <dt>Deployment</dt><dd>{r.deployment ? <Badge tone={deployTone(r.deployment.state)}>{r.deployment.state}</Badge> : '—'}</dd>
          </dl>
          {r.handoffs.length > 0 && (
            <>
              <h3>Handoffs</h3>
              <ul className="rows">
                {r.handoffs.slice(0, 3).map((n) => <li key={n}><a href={repoHref(repo, 'handoff', n)}><span>{n}</span></a></li>)}
              </ul>
            </>
          )}
          {r.pulls.length > 0 && (
            <>
              <h3>Open pull requests</h3>
              <ul className="rows">
                {r.pulls.map((p) => <li key={p.number}><a href={p.url} target="_blank" rel="noreferrer"><span className="clamp one">#{p.number} {p.title}</span>{p.draft && <Badge tone="plain">draft</Badge>}<small>{ago(p.updatedAt)}</small></a></li>)}
              </ul>
            </>
          )}
          <h3>Commits</h3>
          <ul className="rows">
            {r.commits.slice(0, 4).map((c) => <li key={c.sha}><a href={c.url} target="_blank" rel="noreferrer"><span className="clamp one">{c.message}</span><small>{ago(c.date)}</small></a></li>)}
          </ul>
          {r.notes.length > 0 && <p className="error small">{r.notes.join(' · ')}</p>}
        </>
      )}
    </Frame>
  );
}

function HandoffReader({ repo, name, names }: { repo: string; name: string; names: string[] }) {
  const [state, setState] = useState<{ text: string; truncated: boolean } | { error: string } | null>(null);
  useEffect(() => {
    setState(null);
    api.handoff(repo, name).then(setState, (e: Error) => setState({ error: e.message }));
  }, [repo, name]);
  return (
    <Frame title={name} eyebrow={repo} back={{ to: ['repo', ...repo.split('/')], label: repo.split('/')[1] }}
      foot={names.length > 1 ? (
        <select aria-label="Handoff file" value={name} onChange={(e) => { location.hash = repoHref(repo, 'handoff', e.target.value); }}>
          {names.map((n) => <option key={n}>{n}</option>)}
        </select>
      ) : undefined}>
      {!state ? <p className="muted">…</p> : 'error' in state ? <p className="error" role="alert">{state.error}</p> : (
        <>
          {state.truncated && <p className="error small">First 300 KB</p>}
          <pre className="reader">{state.text}</pre>
        </>
      )}
    </Frame>
  );
}

function SignIn() {
  const { refreshSession } = useWorkspace();
  const [passcode, setPasscode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Frame title="Sign in" eyebrow="Monitor">
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError(null);
          try {
            await api.signIn(passcode);
            setPasscode('');
            refreshSession();
          } catch (err) {
            setError(err instanceof Error ? err.message : 'Sign-in failed.');
          } finally {
            setBusy(false);
          }
        }}
      >
        <label className="field">
          <span className="field-label">Passcode</span>
          <input type="password" autoComplete="current-password" value={passcode} onChange={(e) => setPasscode(e.target.value)} required />
        </label>
        {error && <p className="error" role="alert">{error}</p>}
        <button type="submit" className="btn primary" disabled={busy || !passcode}>{busy ? '…' : 'Sign in'}</button>
      </form>
    </Frame>
  );
}
