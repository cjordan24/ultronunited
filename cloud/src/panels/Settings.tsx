import { api } from '../api.ts';
import { Badge } from '../ui.tsx';
import { Frame, useWorkspace } from '../workspace.tsx';

const set = (on: boolean | undefined) => (on === undefined ? '…' : on ? <Badge tone="ok">Set</Badge> : <Badge tone="plain">Not set</Badge>);

export function SettingsPanel() {
  const { session, refreshSession } = useWorkspace();
  return (
    <Frame title="Settings" eyebrow="Vercel environment"
      foot={session?.signedIn ? <button type="button" className="btn" onClick={() => api.signOut().finally(refreshSession)}>Sign out</button> : undefined}>
      <dl className="facts compact">
        <dt><code>GITHUB_TOKEN</code></dt><dd>{set(session?.tokenConfigured)}</dd>
        <dt><code>MC_PASSCODE</code></dt><dd>{set(session?.passcodeRequired)}</dd>
        <dt>Mode</dt><dd>{session?.mode === 'token' ? 'Token' : session?.mode === 'public' ? 'Public repositories only' : '—'}</dd>
        <dt><code>MC_REPOS</code></dt><dd>{session?.repos.length ? session.repos.join(', ') : '—'}</dd>
      </dl>
      <h3>Never</h3>
      <ul className="tight">
        <li>Writes to GitHub</li>
        <li>Runs agents or Claude Code</li>
        <li>Calls a model</li>
        <li>Stores agents or kits on the server</li>
      </ul>
    </Frame>
  );
}
