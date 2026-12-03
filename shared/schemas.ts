// Single source of truth for data shapes. Used by the server (validation) and the UI (types).
import { z } from 'zod';

const text = (max: number) => z.string().trim().max(max);

// ---------- Projects ----------
export const ProjectInput = z.object({
  name: text(120).min(1),
  path: text(1024).min(1),
});

export const ProjectPatch = z
  .object({
    name: text(120).min(1),
    architectureSummary: text(20000),
    designConventions: text(20000),
    knownFailures: text(20000),
    activePhase: text(200),
  })
  .partial();

export const ProjectScan = z.object({
  scannedAt: z.string(),
  gitBranch: z.string().nullable(),
  gitHead: z.string().nullable(),
  commands: z.array(z.object({ name: z.string(), command: z.string() })),
  testingFrameworks: z.array(z.string()),
  hasClaudeMd: z.boolean(),
  hasClaudeDir: z.boolean(),
});
export type ProjectScan = z.infer<typeof ProjectScan>;

export interface Project {
  id: string;
  name: string;
  path: string;
  architectureSummary: string;
  designConventions: string;
  knownFailures: string;
  activePhase: string;
  scan: ProjectScan | null;
  createdAt: string;
  updatedAt: string;
  lastOpenedAt: string | null;
}

// ---------- Policies ----------
export const POLICY_CATEGORIES = ['scope', 'efficiency', 'testing', 'evidence', 'history', 'approval', 'protection'] as const;

export const PolicyInput = z.object({
  projectId: z.string().min(1), // only project-specific rules can be created; global rules are seeded
  title: text(160).min(1),
  rule: text(600).min(1),
  detail: text(8000).default(''),
  category: z.enum(POLICY_CATEGORIES).default('scope'),
});

export const PolicyPatch = z
  .object({
    title: text(160).min(1),
    rule: text(600).min(1),
    detail: text(8000),
    category: z.enum(POLICY_CATEGORIES),
    enabled: z.boolean(),
  })
  .partial();

export interface Policy {
  id: string;
  scope: 'global' | 'project';
  projectId: string | null;
  title: string;
  rule: string; // concise, always-loaded
  detail: string; // longer guidance, retrieved only when relevant
  category: (typeof POLICY_CATEGORIES)[number];
  enabled: boolean;
  builtin: boolean;
  updatedAt: string;
}

// ---------- Permanent agents ----------
export interface AgentDefinition {
  id: string; // also the Claude Code subagent `name`
  title: string;
  description: string; // Claude Code uses this to decide when to delegate
  purpose: string;
  tools: string[];
  readOnly: boolean;
  model: 'haiku' | 'sonnet' | 'opus' | 'inherit';
  activation: string[];
  responsibilities: string[];
  exclusions: string[];
  reportFormat: string[];
  completionCriteria: string[];
  deterministicFirst: string | null; // what conventional software should check before this agent is activated
}

// ---------- Assignments (Prompt Lab) ----------
export const ASSIGNMENT_SECTIONS = [
  { key: 'explicitObjectives', label: 'Explicit objectives', hint: 'What the prompt directly asks for.' },
  { key: 'impliedRequirements', label: 'Implied technical requirements', hint: 'Needed to meet the objectives, but not stated.' },
  { key: 'assumptions', label: 'Assumptions', hint: 'Things taken as true without confirmation.' },
  { key: 'affectedAreas', label: 'Affected application areas', hint: 'Modules, screens, or services expected to change.' },
  { key: 'relevantFiles', label: 'Relevant source files', hint: 'Paths relative to the project root. Each is checked against the repository on save.' },
  { key: 'tasks', label: 'Proposed implementation tasks', hint: 'Ordered steps.' },
  { key: 'exclusions', label: 'Explicit exclusions', hint: 'Work that must not be done.' },
  { key: 'protectedFunctionality', label: 'Protected existing functionality', hint: 'Behaviour that must survive unchanged.' },
  { key: 'requiredSpecialists', label: 'Required specialists', hint: 'Agents or expertise the work needs.' },
  { key: 'dependencies', label: 'Task dependencies', hint: 'What must finish before what.' },
  { key: 'testingStrategy', label: 'Testing strategy', hint: 'Which tests, and why each is relevant.' },
  { key: 'acceptanceCriteria', label: 'Acceptance criteria', hint: 'Evidence required to call the work complete.' },
  { key: 'visualEvidence', label: 'Required visual evidence', hint: 'Screenshots to capture from the running app.' },
  { key: 'approvalConditions', label: 'Conditions requiring user approval', hint: 'Stop and ask before doing these.' },
] as const;

export type SectionKey = (typeof ASSIGNMENT_SECTIONS)[number]['key'];
const SECTION_KEYS = ASSIGNMENT_SECTIONS.map((s) => s.key) as [SectionKey, ...SectionKey[]];

export const RESOURCE_PROFILES = ['economy', 'balanced', 'thorough'] as const;

// `user` = stated by the user. `mission-control` = a recommendation Mission Control added.
// Recommendations are never mandatory until the user accepts them (which re-tags them `user`).
export const AssignmentItem = z.object({
  text: text(2000).min(1),
  source: z.enum(['user', 'mission-control']),
  verified: z.boolean().optional(), // relevantFiles only; set by the server, never by the client
});
export type AssignmentItem = z.infer<typeof AssignmentItem>;

export const AssignmentStructure = z.object({
  intent: text(4000).default(''),
  resourceProfile: z.enum(RESOURCE_PROFILES).default('balanced'),
  sections: z.partialRecord(z.enum(SECTION_KEYS), z.array(AssignmentItem).max(100)).default({}),
});
export type AssignmentStructure = z.infer<typeof AssignmentStructure>;

export const AssignmentInput = z.object({
  projectId: z.string().min(1).nullable().default(null),
  title: text(160).min(1),
  originalPrompt: z.string().min(1).max(200000), // stored byte-for-byte: no trimming
});

// Deliberately has no `originalPrompt`: the original is immutable once saved.
export const AssignmentPatch = z
  .object({ title: text(160).min(1), structure: AssignmentStructure })
  .partial()
  .strict();

export interface Assignment {
  id: string;
  projectId: string | null;
  title: string;
  originalPrompt: string;
  structure: AssignmentStructure;
  state: 'Draft'; // other execution states arrive with the supervisor (Phase 5)
  createdAt: string;
  updatedAt: string;
}

// ---------- Handoffs ----------
export const HANDOFF_TEMPLATES = {
  initial: [
    { key: 'objectives', label: 'Original objectives' },
    { key: 'scope', label: 'Approved scope' },
    { key: 'exclusions', label: 'Exclusions and protected functionality' },
    { key: 'plan', label: 'Planned tasks and agent assignments' },
    { key: 'testing', label: 'Testing strategy' },
    { key: 'acceptance', label: 'Acceptance criteria' },
    { key: 'approvals', label: 'Conditions requiring user approval' },
  ],
  final: [
    { key: 'objectives', label: 'Original objectives' },
    { key: 'completed', label: 'Actual completed work' },
    { key: 'incomplete', label: 'Incomplete work' },
    { key: 'changedFiles', label: 'Changed files' },
    { key: 'decisions', label: 'Architectural decisions' },
    { key: 'agents', label: 'Agent assignments' },
    { key: 'tests', label: 'Test results' },
    { key: 'failures', label: 'Unresolved failures' },
    { key: 'screenshots', label: 'Screenshot references' },
    { key: 'resources', label: 'Resource usage' },
    { key: 'deviations', label: 'Deviations from the original plan' },
    { key: 'nextSteps', label: 'Recommended next steps' },
  ],
} as const;

export type HandoffKind = keyof typeof HANDOFF_TEMPLATES;

export const HandoffInput = z.object({
  projectId: z.string().min(1),
  assignmentId: z.string().min(1).nullable().default(null),
  kind: z.enum(['initial', 'final']),
  title: text(160).min(1),
});

export const HandoffPatch = z
  .object({ title: text(160).min(1), sections: z.record(z.string().max(40), z.string().max(50000)) })
  .partial();

export interface Handoff {
  id: string;
  projectId: string;
  assignmentId: string | null;
  kind: HandoffKind;
  title: string;
  sections: Record<string, string>;
  createdAt: string;
  updatedAt: string;
}
