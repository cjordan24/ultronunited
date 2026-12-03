import { useEffect, useState } from 'react';
import { CURRENT_PHASE, MODULES, ROADMAP, type ModuleKey } from '../shared/features.ts';
import { AgentHQ } from './pages/AgentHQ.tsx';
import { History } from './pages/History.tsx';
import { MissionMonitor } from './pages/MissionMonitor.tsx';
import { Policies } from './pages/Policies.tsx';
import { Projects } from './pages/Projects.tsx';
import { PromptLab } from './pages/PromptLab.tsx';

const PAGES: Record<ModuleKey, () => React.JSX.Element> = {
  projects: Projects, 'prompt-lab': PromptLab, 'agent-hq': AgentHQ,
  'mission-monitor': MissionMonitor, history: History, policies: Policies,
};
const SHORT: Record<ModuleKey, string> = {
  projects: 'Projects', 'prompt-lab': 'Prompts', 'agent-hq': 'Agents', 'mission-monitor': 'Monitor', history: 'History', policies: 'Rules',
};

const current = (): ModuleKey => {
  const key = window.location.hash.replace(/^#\/?/, '').split('/')[0] as ModuleKey;
  return key in PAGES ? key : 'projects';
};

export function App() {
  const [page, setPage] = useState<ModuleKey>(current);
  useEffect(() => {
    const onHash = () => setPage(current());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  const Page = PAGES[page];
  const phase = ROADMAP.find((r) => r.phase === CURRENT_PHASE)!;

  return (
    <div className="shell">
      <nav className="nav" aria-label="Modules">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">✦</span>
          <span>CodeStar<br /><small>Mission Control</small></span>
        </div>
        <ul>
          {MODULES.map((m) => (
            <li key={m.key}>
              <a href={`#/${m.key}`} aria-current={page === m.key ? 'page' : undefined}>
                <span className="nav-full">{m.label}</span>
                <span className="nav-short">{SHORT[m.key]}</span>
              </a>
            </li>
          ))}
        </ul>
        <div className="phase-note">
          <span className="muted">Build status</span>
          <strong>Phase {phase.phase} of {ROADMAP.length}</strong>
          <span className="muted">{phase.title}</span>
        </div>
      </nav>
      <main className="main" key={page}>
        <Page />
      </main>
    </div>
  );
}
