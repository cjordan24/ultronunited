import { createContext, useContext, useState, type CSSProperties, type ReactNode } from 'react';
import type { AgentDefinition } from '../../shared/schemas.ts';
import type { ReposResponse, SessionState } from './api.ts';
import { CATALOG } from './catalog.ts';
import { go, href, type Route } from './route.ts';
import type { Saved } from './store.ts';

export interface Workspace {
  route: Route;
  session: SessionState | null;
  repos: ReposResponse | null;
  reposError: string | null;
  loadingRepos: boolean;
  refreshRepos: () => void;
  refreshSession: () => void;
  saved: Saved;
  update: (fn: (s: Saved) => Saved) => void;
  agents: AgentDefinition[]; // standard first, then yours
}

export const WorkspaceContext = createContext<Workspace | null>(null);
export const useWorkspace = () => useContext(WorkspaceContext)!;

// The labelled alternative to the orb and its ring: every destination in one control.
function GoTo() {
  const { route, agents, repos } = useWorkspace();
  const value =
    route.panel === 'repo' ? `repo/${route.repo}` : route.panel === 'agent' ? `agent/${route.id}` : route.panel === 'tool' ? 'tools'
    : route.panel === 'kit' ? 'kits' : route.panel === 'agent-new' ? 'agents' : route.panel === 'core' ? '' : route.panel;
  return (
    <select className="goto" aria-label="Go to" value={value} onChange={(e) => go(...e.target.value.split('/').filter(Boolean))}>
      <option value="">Monitor</option>
      {repos && repos.repos.length > 0 && (
        <optgroup label="Repositories">{repos.repos.map((r) => <option key={r.repo} value={`repo/${r.repo}`}>{r.repo}</option>)}</optgroup>
      )}
      <option value="tools">Discover</option>
      <option value="agents">Bot farm</option>
      <optgroup label="Agents">{agents.map((a) => <option key={a.id} value={`agent/${a.id}`}>{a.title || a.id}</option>)}</optgroup>
      <option value="kits">New project</option>
      <option value="settings">Settings</option>
    </select>
  );
}

interface FrameProps {
  title: string;
  eyebrow?: ReactNode;
  back?: { to: string[]; label: string } | null;
  foot?: ReactNode;
  children: ReactNode;
  hue?: string;
}

export function Frame({ title, eyebrow, back, foot, children, hue }: FrameProps) {
  const { route } = useWorkspace();
  const parent = back === null || route.panel === 'core' ? null : back ?? { to: [], label: 'Monitor' };
  return (
    <section className="inspector" aria-label={`${title} inspector`} style={hue ? ({ '--hue': hue } as CSSProperties) : undefined}>
      <header className="inspector-head">
        {parent && <a className="btn back" href={href(...parent.to)} aria-label={`Back to ${parent.label}`}><span aria-hidden="true">←</span> {parent.label}</a>}
        <div className="inspector-title">
          {eyebrow && <p className="eyebrow">{eyebrow}</p>}
          <h1 title={title}>{title}</h1>
        </div>
        <GoTo />
      </header>
      <div className="inspector-body" tabIndex={-1}>{children}</div>
      {foot && <footer className="inspector-foot">{foot}</footer>}
    </section>
  );
}

// A paged list: never longer than one page, so the inspector doesn't grow.
export function usePager<T>(items: T[], size: number, key: string) {
  const [state, setState] = useState({ key, page: 0 });
  const page = state.key === key ? state.page : 0;
  const pages = Math.max(1, Math.ceil(items.length / size));
  const at = Math.min(page, pages - 1);
  return {
    items: items.slice(at * size, at * size + size),
    pager: pages > 1 ? (
      <div className="pager" role="group" aria-label="Pages">
        <button type="button" className="btn" aria-label="Previous page" disabled={at === 0} onClick={() => setState({ key, page: at - 1 })}>‹</button>
        <span aria-live="polite">{at + 1} / {pages}</span>
        <button type="button" className="btn" aria-label="Next page" disabled={at >= pages - 1} onClick={() => setState({ key, page: at + 1 })}>›</button>
      </div>
    ) : null,
  };
}

export const toolById = (id: string) => CATALOG.find((t) => t.id === id) ?? null;
