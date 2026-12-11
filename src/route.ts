// The whole selection lives in the address: which inspector is open, on what, at which step.
// Reload, back and forward therefore restore it. Addresses from before the single workspace
// (#/projects, #/prompt-lab and so on) resolve to the inspector that now holds that function.
import { FIELDS, type FieldKey } from './orb/topology.ts';

export type Route =
  | { panel: 'core'; compose?: boolean }
  | { panel: 'mission'; id: string; view: string; arg: string }
  | { panel: 'field'; field: FieldKey; view: string; arg: string }
  | { panel: 'agent'; id: string }
  | { panel: 'project'; view: string }
  | { panel: 'program'; view: string; id: string; step: string } // view: screens, orbs, tree or flow. id: a node, a screen (written ~name) or in the flow a proposal
  // The task manager (M4): a workflow's board, or one of its views. id: a workflow, or empty for the project's list.
  // view: '' (board), stage, assign, launch, owner, log, decisions, handoff or import. arg: a stage id or an owner key.
  | { panel: 'workflow'; id: string; view: string; arg: string };

const LEGACY: Record<string, string> = { 'prompt-lab': 'plan', 'agent-hq': 'build', 'mission-monitor': 'verify', history: 'memory', policies: 'govern' };

export function parse(hash = window.location.hash): Route {
  const [head = '', a = '', b = '', c = ''] = hash.replace(/^#\/?/, '').split('/').map(decodeURIComponent);
  if (head === 'projects' || head === 'project') return { panel: 'project', view: head === 'project' ? a : '' };
  if (head in LEGACY) return { panel: 'field', field: LEGACY[head] as FieldKey, view: '', arg: '' };
  if (head === 'field' && FIELDS.some((f) => f.key === a)) return { panel: 'field', field: a as FieldKey, view: b, arg: c };
  if (head === 'agent' && a) return { panel: 'agent', id: a };
  if (head === 'workflow') return { panel: 'workflow', id: a, view: b, arg: c };
  if (head === 'program') return { panel: 'program', view: ['orbs', 'tree', 'flow'].includes(a) ? a : 'screens', id: b, step: c };
  if (head === 'mission' && a === 'new') return { panel: 'core', compose: true };
  if (head === 'mission' && a) return { panel: 'mission', id: a, view: b, arg: c };
  return { panel: 'core' };
}

export const href = (...parts: string[]) => `#/${parts.filter(Boolean).map(encodeURIComponent).join('/')}`;
export const go = (...parts: string[]) => { window.location.hash = href(...parts); };
