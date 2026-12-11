// What every inspector shares: the one selection (project, mission, team), the data behind the
// orb, and the frame an inspector is drawn in. There is one frame on screen at a time; opening
// something else replaces its content.
import { createContext, useContext, type ReactNode } from 'react';
import type { Assignment, Project, Run, Session, Team } from '../shared/schemas.ts';
import { FIELDS, type Topology } from './orb/topology.ts';
import type { Agent } from './pages/AgentInspector.tsx';
import type { ProgramState } from './program/useProgram.ts';
import { go, href, type Route } from './route.ts';

export interface Workspace {
  route: Route;
  ready: boolean; // the mission list has loaded
  projects: Project[];
  project: Project | null;
  missions: Assignment[]; // the selected project's, or all when none is selected
  mission: Assignment | null;
  agents: Agent[];
  team: Team | null; // the selected mission's
  topology: Topology;
  runs: Run[]; // stored runs and single sessions in scope, newest first
  sessions: Session[];
  program: ProgramState; // the connected program's model, read while the program view is open
  reload: { projects: () => void; missions: () => void; agents: () => void; team: () => void; activity: () => void };
  selectProject: (id: string) => void;
  selectMission: (id: string) => void;
}

// Dispatched by anything that starts or stops a session or a run, so the header's state and Stop control follow at once.
export const ACTIVITY = 'mc:activity';
export const activityChanged = () => window.dispatchEvent(new Event(ACTIVITY));

export const WorkspaceContext = createContext<Workspace | null>(null);
export const useWorkspace = () => useContext(WorkspaceContext)!;

export const pendingOf = (a: Assignment) => Object.values(a.structure.sections).flat().filter((i) => i!.source === 'mission-control').length;
export const acceptedOf = (a: Assignment, key: keyof Assignment['structure']['sections']) => (a.structure.sections[key] ?? []).filter((i) => i.source === 'user');
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// The labelled alternative to the orb's own buttons: every destination, in one compact control.
function GoTo() {
  const { agents, route } = useWorkspace();
  const value = route.panel === 'field' ? `field/${route.field}` : route.panel === 'agent' ? `agent/${route.id}` : route.panel === 'project' ? 'project' : route.panel === 'program' ? 'program' : route.panel === 'workflow' ? 'workflow' : route.panel === 'mission' ? 'field/plan' : '';
  return (
    <select className="goto" aria-label="Go to" value={value} onChange={(e) => go(...e.target.value.split('/'))}>
      <option value="">Core</option>
      <optgroup label="Fields">{FIELDS.map((f) => <option key={f.key} value={`field/${f.key}`}>{f.label}</option>)}</optgroup>
      <optgroup label="Agents">{agents.map((a) => <option key={a.id} value={`agent/${a.id}`}>{a.title}</option>)}</optgroup>
      <option value="project">Project</option>
      <option value="program">Program</option>
      <option value="workflow">Task manager</option>
    </select>
  );
}

interface FrameProps { title: string; eyebrow?: ReactNode; label?: string; back?: { to: string[]; label: string } | null; foot?: ReactNode; children: ReactNode; hue?: string }

export function Frame({ title, eyebrow, label, back, foot, children, hue }: FrameProps) {
  const { route } = useWorkspace();
  const parent = back === null || route.panel === 'core' ? null : back ?? { to: [], label: 'Core' };
  return (
    <section className="inspector" aria-label={label ?? `${title} inspector`} style={hue ? ({ '--hue': hue } as React.CSSProperties) : undefined}>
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
