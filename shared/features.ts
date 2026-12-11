// The honest capability ledger. The UI renders this verbatim so that nothing planned
// is ever presented as working. Update it in the same commit that ships a capability.

export type ModuleKey = 'projects' | 'prompt-lab' | 'agent-hq' | 'mission-monitor' | 'history' | 'policies' | 'program' | 'tasks';

export interface Feature {
  module: ModuleKey;
  name: string;
  phase: 1 | 2 | 3 | 4 | 5 | 6;
  status: 'implemented' | 'planned';
}

export const MODULES: { key: ModuleKey; label: string; summary: string }[] = [
  { key: 'projects', label: 'Projects', summary: 'Registered local Git repositories and what Mission Control knows about each.' },
  { key: 'prompt-lab', label: 'Prompt Lab', summary: 'Turn a raw prompt into a structured, scope-bounded assignment.' },
  { key: 'agent-hq', label: 'Agent HQ', summary: 'The agent constellation, the team factory, and exports in Claude Code formats.' },
  { key: 'mission-monitor', label: 'Mission Monitor', summary: 'Sessions and orchestrated runs Mission Control launched, what each reported and cost, what hooks blocked, and where each mission stands.' },
  { key: 'history', label: 'History', summary: 'Git history, the long-term record, collected screenshots and handoffs.' },
  { key: 'policies', label: 'Rules & Policies', summary: 'The standing constitution, project rules, and resource profiles.' },
  { key: 'program', label: 'Program map', summary: 'What a connected program is made of, what to change in it, and the agents to change it, planned before anything is edited.' },
  { key: 'tasks', label: 'Task manager', summary: 'A workflow of owner checklists, stages, gates and a shared log, carried out by managed or manual sessions under the Director\'s approvals.' },
];

export const ROADMAP: { phase: Feature['phase']; title: string }[] = [
  { phase: 1, title: 'Foundation and Project Registry' },
  { phase: 2, title: 'Prompt Intelligence and Agent Factory' },
  { phase: 3, title: 'Scope and Regression Enforcement' },
  { phase: 4, title: 'Historian and Visual Documentation' },
  { phase: 5, title: 'Live Claude Code Supervision' },
  { phase: 6, title: 'Advanced Multi-Agent Orchestration' },
];

export const CURRENT_PHASE = 6;

const f = (module: ModuleKey, phase: Feature['phase'], name: string): Feature => ({
  module,
  name,
  phase,
  status: phase <= CURRENT_PHASE ? 'implemented' : 'planned',
});

export const FEATURES: Feature[] = [
  f('projects', 1, 'Register, reopen, edit, and remove local Git repositories'),
  f('projects', 1, 'Read-only repository scan: branch, HEAD, package scripts, test frameworks, Claude Code config'),
  f('projects', 1, 'Architecture summary, design conventions, known failures, active phase'),
  f('projects', 2, 'Orb overview: fields, agents and core as one navigable map, with a project switcher, search and settings'),
  f('projects', 4, 'Feature inventory and duplicate/obsolete implementation detection'),

  f('prompt-lab', 1, 'Original prompt preserved byte-for-byte and immutable'),
  f('prompt-lab', 1, 'Structured assignment with user vs. Mission Control provenance on every item'),
  f('prompt-lab', 1, 'Relevant-file verification against the repository'),
  f('prompt-lab', 1, 'Markdown and JSON assignment export'),
  f('prompt-lab', 2, 'Deterministic pre-pass: file paths, identifiers, project context, approval-sensitive wording (no model needed)'),
  f('prompt-lab', 2, 'Model analysis with a Sonnet 5.5 / Haiku 5.5 switch, a hard spending cap, and reported token usage (needs ANTHROPIC_API_KEY)'),
  f('prompt-lab', 2, 'Scope-change requests for work beyond the approved assignment'),
  f('prompt-lab', 2, 'Mission flow from the orb: prompt, pre-pass or model analysis, review with accept and decline, team, export'),
  f('prompt-lab', 6, 'One copyable Claude Code prompt: the mission Markdown and deployment instructions, approved work only, with anything undecided named'),

  f('agent-hq', 1, 'Nine permanent agent definitions: inspect and export (Markdown agent file, JSON manifest)'),
  f('agent-hq', 2, 'Agent constellation: positions and links computed from the definitions (inferred, not observed)'),
  f('agent-hq', 2, 'Dynamic Agent Factory: smallest-team temporary specialists per assignment'),
  f('agent-hq', 2, 'Subagent Deployment Instructions export'),
  f('agent-hq', 2, 'Editing permanent agents (supervisors cannot be given Edit or Write)'),
  f('agent-hq', 3, 'Installing agents into a project (reversible)'),
  f('agent-hq', 5, 'Launching agents in managed sessions'),

  f('mission-monitor', 2, 'Planning status from stored records: analysis, accepted items, team, pending decisions (no execution data)'),
  f('mission-monitor', 3, 'Recorded test executions with failure classification and retry limits'),
  f('mission-monitor', 3, 'Scope-violation detection via hooks and an external policy engine'),
  f('mission-monitor', 5, 'Managed Claude Code sessions with live event stream'),
  f('mission-monitor', 5, 'Measured token, cost, and duration tracking against budgets'),
  f('mission-monitor', 6, 'Worktree-isolated multi-agent orchestration'),

  f('history', 1, 'Initial and final handoff templates: create, edit, export as Markdown'),
  f('history', 2, 'Audit log of every change made through Mission Control'),
  f('history', 2, 'Timeline per mission from stored records: prompt, analyses, scope decisions, handoffs'),
  f('history', 4, 'Git history reading, commit and release comparison'),
  f('history', 4, 'Architectural decision records, known bugs, failed approaches'),
  f('history', 4, 'Screenshot baselines, before/after comparison, visual diffing, galleries'),
  f('history', 4, 'Final handoffs start with the test runs and open failures that hooks recorded'),
  f('history', 5, 'Final handoffs populated from recorded execution evidence'),

  f('policies', 1, 'Standing Project Constitution: 17 global rules, view, edit, enable/disable'),
  f('policies', 1, 'Project-specific rules: add, edit, remove'),
  f('policies', 1, 'Economy / Balanced / Thorough profile definitions (advisory, except the retry limit under hooks)'),
  f('policies', 2, 'Rules grouped by category'),
  f('policies', 3, 'Deterministic enforcement through Claude Code hooks'),
  f('policies', 5, 'Budget and approval-threshold enforcement by the execution supervisor'),
];

// The program map (planner) was added after the six phases, by its own brief, so it is part of the sixth.
FEATURES.push(
  f('program', 6, 'Incremental read-only scan of a connected repository into modules, functions, screens and services, from its imports, exports, routes and labelled controls'),
  f('program', 6, 'Refresh by file fingerprint: only files that changed are read again, and the user\'s sheets and a verified status are kept or reset honestly'),
  f('program', 6, 'Searchable inventory with editable sheets: purpose, files, controls, dependencies, issues, improvements, desired change and priority'),
  f('program', 6, 'Orb, branching tree and flowcharts of the program, drawn from real imports and labelled as read from the source'),
  f('program', 6, 'Rule-based recommendations (duplicates, import cycles, layering, large files, crowded screens, repeated requests), each a candidate with its evidence'),
  f('program', 6, 'Proposals (add, remove, replace, consolidate, improve) kept apart from the program until approved'),
  f('program', 6, 'Editable implementation workflow: tasks, order, scope, targeted tests, acceptance criteria, recommended team from the factory, parallel and sequential steps'),
  f('program', 6, 'Approval creates the mission, its handoff and a concise Claude Code prompt; nothing is launched'),
  f('program', 6, 'Outcome check: the inventory changes only on a recorded completed run and passing test AND a real change in the project\'s folder'),
  f('program', 6, 'Screen map: the program as the pictures of its screens, collected from the project\'s own screenshot folder (a session makes them; Mission Control makes none), with the commit the user states and Git\'s count of changes since'),
  f('program', 6, 'Pins on a picture: a dragged or keyed region is a screen item with a sheet, candidate files found from its words, and a proposal whose handoff names the picture and the place'),
  f('program', 6, 'Capture handoff: a Markdown file that has a session in the project make the pictures and a capture file, with rules that forbid editing source and storing credentials'),
);

// The Agent Task Manager (M1–M4, HANDOFF-AGENT-TASK-MANAGER.md) was added after the six phases, by its own brief, as part of the sixth.
// Every entry is tested through the API (tests/unit/tasks, comms, stages) and the interface (tests/e2e/manager.spec.ts).
FEATURES.push(
  f('tasks', 6, 'Owner checklists and the shared log imported from Markdown: a preview first, then exactly the confirmed plan; conflicts are kept, and a checked box stays a claim'),
  f('tasks', 6, 'Board from stored records: each stage\'s owner, status, verified tasks (claims and deferrals counted apart), blocked tasks, dependencies, model, branch, running unit and reset safety'),
  f('tasks', 6, 'The Director\'s decisions, each with its history: start and completion gates, verify, defer and reopen. Only the Director verifies'),
  f('tasks', 6, 'Shared log filtered by stage, author, recipient and kind, with open items and unread entries; the Director posts, resolves and reopens'),
  f('tasks', 6, 'Agent credentials for one owner and the mc-agent command: managed ones issued at launch and kept only in the session\'s environment, manual ones shown once (used by a real Claude Code session, 2026-12-11)'),
  f('tasks', 6, 'Stage assignments approved by the Director: managed or manual, read-only or edit, a session model (Fable, Opus, Sonnet or Haiku, unverified until the API\'s reply to a session names it) and effort'),
  f('tasks', 6, 'Managed stage launches as units of the one scheduler: confirmed by the Director, capped by the resource profile, nothing queued, a branch carried on only after shown checks; a session ending never moves a stage (tested with a stand-in for Claude Code, and checked twice by hand with the real Claude Code: read-only Haiku 5.5 units, 2026-12-11)'),
  f('tasks', 6, 'Manual stages: the Director runs the session by hand; its notes and reports are recorded, but Mission Control does not watch, limit or stop it'),
  f('tasks', 6, 'Durable notifications (permission, session finished or stopped, partial, blocked, ready for completion) with optional macOS delivery recorded as handed over or failed, never as seen'),
  f('tasks', 6, 'Stage and final handoffs composed from records: a stage\'s open tasks only, trial merges computed without writing, claims listed as not verified'),
);

export const EXECUTION_STATES = [
  'Draft', 'Planned', 'Awaiting Approval', 'Running', 'Blocked', 'Verifying', 'Completed', 'Cancelled', 'Failed',
] as const;

// The agent and retry limits are enforced: the retry limit by hooks, the agent limit by the session supervisor. The testing and model lines are advice.
export const RESOURCE_PROFILE_DEFS = [
  { key: 'economy', label: 'Economy', maxAgents: 1, retryLimit: 1, testing: 'Static validation and targeted unit tests only.', models: 'Lightweight model for everything except implementation.' },
  { key: 'balanced', label: 'Balanced', maxAgents: 3, retryLimit: 2, testing: 'Targeted tests; integration tests when shared code changes.', models: 'Lightweight for classification, coding model for implementation.' },
  { key: 'thorough', label: 'Thorough', maxAgents: 5, retryLimit: 3, testing: 'Targeted through end-to-end; full suite when architecture, persistence, or security changes.', models: 'Higher-capability model permitted for complex reasoning.' },
] as const;
