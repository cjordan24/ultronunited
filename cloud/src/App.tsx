import { useCallback, useEffect, useState } from 'react';
import { api, type SessionState } from './api.ts';
import { useSaved } from './store.ts';
import { Agents } from './views/Agents.tsx';
import { Discover } from './views/Discover.tsx';
import { Monitor } from './views/Monitor.tsx';
import { blankKit, NewProject } from './views/NewProject.tsx';

const ROUTES = [
  { hash: '#/home', label: 'Monitor' },
  { hash: '#/discover', label: 'Discover' },
  { hash: '#/agents', label: 'Bot farm' },
  { hash: '#/new', label: 'New project' },
  { hash: '#/settings', label: 'Settings' },
] as const;
type Hash = (typeof ROUTES)[number]['hash'];

const current = (): Hash => (ROUTES.find((r) => location.hash.startsWith(r.hash))?.hash ?? '#/home');

export function App() {
  const [route, setRoute] = useState<Hash>(current);
  const [session, setSession] = useState<SessionState | null>(null);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [saved, update] = useSaved();
  const [kitId, setKitId] = useState<string | null>(null);

  useEffect(() => {
    const on = () => setRoute(current());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);

  const refreshSession = useCallback(() => {
    api.session().then((s) => { setSession(s); setSessionError(null); }, (e: Error) => setSessionError(e.message));
  }, []);
  useEffect(refreshSession, [refreshSession]);

  useEffect(() => {
    document.title = `${ROUTES.find((r) => r.hash === route)?.label} · Mission Control Cloud`;
  }, [route]);

  const startKitFromSaved = () => {
    const k = blankKit(saved.savedTools);
    update((s) => ({ ...s, kits: [k, ...s.kits] }));
    setKitId(k.id);
    location.hash = '#/new';
  };

  return (
    <div className="app">
      <header className="top">
        <a className="brand" href="#/home"><span className="brand-mark" aria-hidden="true">◎</span> Mission Control <span className="muted">Cloud</span></a>
        <nav aria-label="Sections">
          {ROUTES.map((r) => <a key={r.hash} href={r.hash} aria-current={route === r.hash ? 'page' : undefined}>{r.label}</a>)}
        </nav>
        {session?.signedIn && (
          <button type="button" className="btn small" onClick={() => api.signOut().finally(refreshSession)}>Sign out</button>
        )}
      </header>
      <main>
        {sessionError && route === '#/home' && <p className="error view" role="alert">{sessionError}</p>}
        {route === '#/home' && <Monitor session={session} onSession={refreshSession} />}
        {route === '#/discover' && <Discover saved={saved} update={update} onStartKit={startKitFromSaved} />}
        {route === '#/agents' && <Agents saved={saved} update={update} />}
        {route === '#/new' && <NewProject saved={saved} update={update} selected={kitId ?? saved.kits[0]?.id ?? null} onSelect={setKitId} />}
        {route === '#/settings' && <Settings session={session} />}
      </main>
    </div>
  );
}

function Settings({ session }: { session: SessionState | null }) {
  return (
    <div className="view">
      <p className="eyebrow">Settings</p>
      <h1>How this is set up</h1>
      <section className="panel">
        <h2>Server settings (Vercel → Project → Settings → Environment Variables)</h2>
        <dl className="facts wide">
          <div><dt><code>GITHUB_TOKEN</code></dt><dd>{session ? (session.tokenConfigured ? 'Set' : 'Not set') : '…'}. A fine-grained, read-only token for the repositories below (Contents, Metadata, Pull requests, Actions, Deployments: read). Without it only public repositories show.</dd></div>
          <div><dt><code>MC_PASSCODE</code></dt><dd>{session ? (session.passcodeRequired ? 'Set' : 'Not set') : '…'}. Required before the token is used. Use a long one; it protects your repository activity.</dd></div>
          <div><dt><code>MC_REPOS</code></dt><dd>Comma-separated <code>owner/name</code> list. Now: {session?.repos.length ? session.repos.join(', ') : 'hidden until signed in'}.</dd></div>
        </dl>
        <p className="muted small">After changing a variable, redeploy for it to take effect.</p>
      </section>
      <section className="panel">
        <h2>What this version does and does not do</h2>
        <ul>
          <li>Reads GitHub only, with GET requests, for the listed repositories. It never writes to GitHub.</li>
          <li>Agents, kits and saved tools are stored in this browser. Export them from Bot farm to keep a copy or move them.</li>
          <li>It never runs an agent, starts Claude Code or calls a model. The local Mission Control (<code>npm start</code> on your Mac) does supervised runs.</li>
          <li>The tool catalog is curated by hand from official sources; a weekly GitHub Action checks that every link still answers.</li>
        </ul>
      </section>
    </div>
  );
}
