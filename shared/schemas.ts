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
    // Folder inside the repository where sessions save PNG screenshots. Mission Control only reads it.
    screenshotDir: text(500).refine((p) => !p.startsWith('/') && !p.split(/[\\/]/).includes('..'), 'Must be a folder inside the repository, written relative to its root.'),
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
  screenshotDir: string; // empty until the user names a folder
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
  scopeRequestId: z.string().optional(), // set by the server when an approved scope-change request added the item
});
export type AssignmentItem = z.infer<typeof AssignmentItem>;

export const AssignmentStructure = z.object({
  intent: text(4000).default(''),
  resourceProfile: z.enum(RESOURCE_PROFILES).default('balanced'),
  sections: z.partialRecord(z.enum(SECTION_KEYS), z.array(AssignmentItem).max(100)).default({}),
  // Optional improvements proposed by analysis. Kept apart from the sections so they are never mistaken for tasks.
  suggestions: z.array(text(2000).min(1)).max(100).default([]),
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
  state: 'Draft' | 'Running' | 'Blocked' | 'Completed' | 'Cancelled' | 'Failed'; // Draft until a session is launched; then the outcome of the latest session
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

// ====================== Phase 2 ======================

// ---------- Analysis (pre-pass and LLM) ----------
// Only these two models can be chosen for analysis. Prices are list prices in USD per million
// tokens as published on 2026-11-03; costs shown in the UI are computed from them.
export const ANALYSIS_MODELS = [
  { id: 'claude-sonnet-5-5', label: 'Sonnet 5.5', inputPerMTok: 2, outputPerMTok: 10, note: 'More thorough.' },
  { id: 'claude-haiku-5-5', label: 'Haiku 5.5', inputPerMTok: 0.1, outputPerMTok: 0.5, note: 'About 20 times cheaper. Prompts over 100,000 tokens are billed at $0.50 / $2.50.' },
] as const;
export const PRICES_AS_OF = '2026-11-03';
export type AnalysisModelId = (typeof ANALYSIS_MODELS)[number]['id'];
const MODEL_IDS = ANALYSIS_MODELS.map((m) => m.id) as [AnalysisModelId, ...AnalysisModelId[]];

// (M3) The models a managed Claude Code session may be started with: a list separate from the analysis list
// above, which stays as it is (Director, 2026-12-11). It says only what Mission Control passes to `claude
// --model`. Claude Code has no command that lists the models an account may use, so each is shown as
// configured and unverified until a session's opening event reports it. No fallback model is ever passed.
export const SESSION_MODELS = [
  { id: 'claude-fable-5-2', label: 'Fable 5.2', role: 'fable' },
  { id: 'claude-opus-5-5', label: 'Opus 5.5', role: 'opus' },
  { id: 'claude-sonnet-5-5', label: 'Sonnet 5.5', role: 'sonnet' },
  { id: 'claude-haiku-5-5', label: 'Haiku 5.5', role: 'haiku' },
] as const;
export type SessionModelId = (typeof SESSION_MODELS)[number]['id'];
export const SESSION_MODEL_IDS = SESSION_MODELS.map((m) => m.id) as [SessionModelId, ...SessionModelId[]];
// The levels `claude --effort` accepted in Claude Code 2.1.345 (its --help, read 2026-12-11). A launch also
// checks the installed program's own --help before passing one.
export const EFFORT_LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
export type EffortLevel = (typeof EFFORT_LEVELS)[number];

export const Settings = z.object({
  defaultModel: z.enum(MODEL_IDS).default('claude-sonnet-5-5'),
  capUsd: z.number().min(0.01).max(10).default(1), // hard ceiling for one model call
});
export type Settings = z.infer<typeof Settings>;
export const SettingsPatch = Settings.partial().strict();

export const AnalyseInput = z.object({
  mode: z.enum(['prepass', 'llm']),
  model: z.enum(MODEL_IDS).optional(), // llm only; defaults to the saved setting
}).strict();

// What the model must return. Section values are plain strings; Mission Control adds provenance itself.
export const AnalysisOutput = z.object({
  intent: z.string(),
  sections: z.object(Object.fromEntries(SECTION_KEYS.map((k) => [k, z.array(z.string())])) as Record<SectionKey, z.ZodArray<z.ZodString>>),
  suggestions: z.array(z.string()), // optional improvements; never placed in tasks
});
export type AnalysisOutput = z.infer<typeof AnalysisOutput>;

export interface PrepassResult {
  files: { path: string; exists: boolean }[]; // candidate paths found in the prompt
  identifiers: { name: string; files: string[] }[]; // code identifiers found in the prompt and where they occur
  flags: { phrase: string; category: string; condition: string }[]; // approval-sensitive wording
  context: {
    commands: { name: string; command: string }[];
    testingFrameworks: string[];
    knownFailures: string;
    designConventions: string;
    architectureSummary: string;
    rules: string[];
  } | null; // null when the assignment has no project
}

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadInputTokens: number;
  cacheCreationInputTokens: number;
}

export interface Analysis {
  id: string;
  assignmentId: string;
  kind: 'prepass' | 'llm' | 'specialist'; // specialist = a model call made by the Agent Factory
  model: string | null; // the model the API reported, llm only
  status: 'ok' | 'failed';
  error: string | null;
  prepass: PrepassResult;
  output: AnalysisOutput | null; // llm only, after validation
  usage: TokenUsage | null; // exactly what the API reported; null when no call completed
  costUsd: number | null; // usage x list price; null when there is no reported usage
  added: number; // items merged into the assignment as Mission Control recommendations
  createdAt: string;
}

// ---------- Scope-change requests ----------
export const ScopeRequestInput = z.object({
  description: text(2000).min(1), // becomes the item text if approved
  reason: text(2000).min(1),
  estimatedCost: text(200).default(''), // free text: the requester's own estimate
  section: z.enum(SECTION_KEYS).default('tasks'),
}).strict();
export const ScopeDecision = z.object({ decision: z.enum(['approved', 'declined']) }).strict();

export interface ScopeRequest {
  id: string;
  assignmentId: string;
  description: string;
  reason: string;
  estimatedCost: string;
  section: SectionKey;
  status: 'open' | 'approved' | 'declined';
  origin: 'user' | 'hook'; // hook = raised when an installed hook blocked an out-of-scope edit
  createdAt: string;
  decidedAt: string | null;
}

// ---------- Editable permanent agents ----------
export const AGENT_TOOLS = ['Read', 'Grep', 'Glob', 'Bash', 'Edit', 'Write', 'WebFetch', 'WebSearch'] as const;
export const WRITE_TOOLS = ['Edit', 'Write'] as const;
const lines = z.array(text(400).min(1)).min(1).max(20);
export const AgentPatch = z.object({
  description: text(600).min(1),
  purpose: text(600).min(1),
  model: z.enum(['haiku', 'sonnet', 'opus', 'inherit']),
  tools: z.array(z.enum(AGENT_TOOLS)).min(1).refine((t) => new Set(t).size === t.length, 'Tools must not repeat.'),
  activation: lines, responsibilities: lines, exclusions: lines, reportFormat: lines, completionCriteria: lines,
}).partial().strict();

// ---------- Dynamic Agent Factory ----------
export const GeneratedAgent = z.object({
  id: z.string().regex(/^[a-z][a-z0-9-]{1,62}$/),
  role: text(120).min(1),
  objective: text(1000).min(1),
  projectContext: text(4000),
  taskBoundaries: z.array(text(2000)).max(100),
  tools: z.array(z.enum(AGENT_TOOLS)).min(1),
  files: z.array(text(1000)).max(100),
  prohibited: z.array(text(2000)).max(100),
  deliverables: z.array(text(2000)).max(50),
  acceptanceCriteria: z.array(text(2000)).max(100),
  model: z.enum(['haiku', 'sonnet', 'opus', 'inherit']),
  maxBudget: text(200), // advisory wording from the resource profile; nothing enforces it yet
  dependencies: z.array(text(2000)).max(100),
  justification: text(1000).min(1),
  origin: z.enum(['template', 'model']),
});
export type GeneratedAgent = z.infer<typeof GeneratedAgent>;

// What the model returns when asked for a specialist no template covers.
export const SpecialistOutput = z.object({
  role: z.string(), objective: z.string(), justification: z.string(),
  deliverables: z.array(z.string()), needsShell: z.boolean(),
});

export interface Team {
  assignmentId: string;
  permanent: { agentId: string; title: string; reason: string }[];
  specialists: GeneratedAgent[];
  declined: { role: string; coveredBy: string; reason: string }[];
  uncovered: string[]; // tasks no template matched and no model specialist covers
  maxAgents: number;
  note: string;
}

// ---------- Audit log ----------
export interface AuditEntry { id: number; at: string; actor: 'user' | 'mission-control'; action: string; targetId: string | null }

// ====================== Phase 3 ======================

// ---------- Reversible installs into a project's .claude/ folder ----------
export interface InstallFile {
  path: string; // relative to the project root, always under .claude/
  kind: 'agent' | 'hook' | 'settings';
  action: 'create' | 'replace' | 'merge'; // replace and merge keep the previous bytes for uninstall
}

export interface Install {
  id: string;
  projectId: string;
  assignmentId: string;
  status: 'installed' | 'uninstalled';
  files: (InstallFile & { outcome?: string })[]; // outcome is set by uninstall: what happened to each file
  installedAt: string;
  uninstalledAt: string | null;
}

export interface InstallPlan {
  assignmentId: string;
  projectPath: string;
  files: InstallFile[];
  scopeFiles: string[]; // accepted relevant files: the only places an edit is allowed
  retryLimit: number;
  warnings: string[];
  active: Install | null; // the project's current install, for this or another mission
}

// ---------- Hook records ----------
// Constitution rules a hook can check without a model. Disabling the rule switches the check off.
export const ENFORCED_RULES: Record<string, string> = {
  'const-approved-scope': 'An edit outside the mission\'s accepted files is blocked and raised as a scope-change request.',
  'const-no-blind-retry': 'A failing test command is blocked once the retry limit is reached, until a reason is recorded.',
  'const-protect-work': 'Force-pushes, hard resets and forced cleans are blocked.',
};

export interface BlockedAction {
  id: string;
  assignmentId: string;
  at: string;
  tool: string;
  target: string; // file path or command, as the hook reported it
  agent: string | null; // subagent type the hook reported; null for the main session
  kind: 'scope' | 'protected' | 'command' | 'retry' | 'detected'; // detected = a shell command had already changed the file when the hook saw it
  reason: string;
  scopeRequestId: string | null;
}

export const FAILURE_CLASSES = ['this-change', 'pre-existing', 'environment', 'flaky', 'unknown'] as const;
export type FailureClass = (typeof FAILURE_CLASSES)[number];

export interface TestRun {
  id: string;
  assignmentId: string;
  at: string;
  command: string;
  agent: string | null;
  passed: boolean;
  exitStatus: number | null; // null when the hook did not report one
  classification: FailureClass | null; // failures only
  classificationBasis: string; // the evidence the classification rests on
  classifiedBy: 'mission-control' | 'user' | null;
  retryReason: string | null; // the recorded reason that allowed this run past the retry limit
}

export const RetryReasonInput = z.object({ command: text(500).min(1), reason: text(1000).min(1) }).strict();
export const ClassificationInput = z.object({ classification: z.enum(FAILURE_CLASSES) }).strict();

export interface Enforcement {
  install: Install | null; // this mission's active install
  stale: boolean; // the team or an agent definition has changed since the agent files were written
  blocked: BlockedAction[];
  testRuns: TestRun[];
  retryLimit: number;
  pendingReasons: { command: string; reason: string }[]; // recorded, not yet used by a run
}

// ====================== Phase 4 ======================

// ---------- Git history ----------
// Stored per project: identifiers, dates, the author's name as Git reports it, the subject line and
// the changed-file list. Diffs are read when viewed and never stored.
export const HISTORY_LIMIT = 500;

export interface ChangedFile {
  status: 'added' | 'modified' | 'deleted' | 'renamed' | 'copied' | 'type-changed' | 'other';
  path: string;
  from?: string; // renamed and copied only: the earlier path, as Git's rename detection reports it
}

export interface Commit {
  hash: string;
  authoredAt: string;
  author: string;
  subject: string;
  files: ChangedFile[];
}

export interface GitHistory {
  readAt: string | null; // null until history has been read for this project
  limit: number;
  commits: Commit[];
  tags: { name: string; hash: string }[];
}

export interface Comparison {
  from: { ref: string; hash: string };
  to: { ref: string; hash: string };
  commitCount: number; // commits reachable from `to` and not from `from`
  files: (ChangedFile & { added: number | null; removed: number | null })[]; // null counts: Git reports the file as binary
  missions: { id: string; title: string; files: string[] }[]; // missions whose accepted files the comparison touches
}

const gitRef = z.string().trim().min(1).max(200).regex(/^[A-Za-z0-9][A-Za-z0-9._\/~^-]*$/, 'Not a commit, tag or branch name.');
export const CompareInput = z.object({ from: gitRef, to: gitRef }).strict();

// ---------- Decision records, known bugs, failed approaches ----------
export const RECORD_KINDS = [
  { key: 'decision', label: 'Architectural decision', plural: 'Architectural decisions' },
  { key: 'bug', label: 'Known bug', plural: 'Known bugs' },
  { key: 'failed-approach', label: 'Failed approach', plural: 'Failed approaches' },
] as const;
export type RecordKind = (typeof RECORD_KINDS)[number]['key'];
const RECORD_KEYS = RECORD_KINDS.map((k) => k.key) as [RecordKind, ...RecordKind[]];

// What a record rests on. `commit` is checked against the repository; `handoff` names a handoff file or stored handoff.
export const RecordInput = z.object({
  kind: z.enum(RECORD_KEYS),
  title: text(200).min(1),
  body: text(4000).default(''),
  basisKind: z.enum(['commit', 'handoff', 'none']).default('none'),
  basisRef: text(300).default(''),
  enteredBy: z.enum(['user', 'import']).default('user'), // import = a candidate from a handoff file that the user chose to add
}).strict();
export const RecordPatch = RecordInput.omit({ enteredBy: true, kind: true }).partial().strict();

export interface HistoryRecord {
  id: string;
  projectId: string;
  kind: RecordKind;
  title: string;
  body: string;
  basisKind: 'commit' | 'handoff' | 'none';
  basisRef: string; // full commit hash, or the handoff's file path or title; empty when none
  enteredBy: 'user' | 'import';
  createdAt: string;
  updatedAt: string;
}

// Offered from handoff files by fixed rules. Nothing here is stored until the user adds it.
export interface RecordCandidate { kind: RecordKind; title: string; body: string; basisRef: string; heading: string }

// ---------- Feature inventory ----------
export const INVENTORY_KINDS = ['route', 'page', 'component', 'script', 'other'] as const;
export const InventoryInput = z.object({
  name: text(200).min(1),
  kind: z.enum(INVENTORY_KINDS).default('other'),
  location: text(500).default(''),
  note: text(2000).default(''),
  origin: z.enum(['user', 'candidate']).default('user'), // candidate = found by the scan and added by the user
}).strict();
export const InventoryPatch = InventoryInput.omit({ origin: true }).partial().strict();

export interface InventoryItem {
  id: string;
  projectId: string;
  name: string;
  kind: (typeof INVENTORY_KINDS)[number];
  location: string;
  note: string;
  origin: 'user' | 'candidate';
  createdAt: string;
  updatedAt: string;
}

export interface InventoryScan {
  scannedFiles: number;
  truncated: boolean; // the repository has more tracked source files than the scan reads
  candidates: { name: string; kind: (typeof INVENTORY_KINDS)[number]; location: string }[];
  // Always candidates, never findings: each names the rule that produced it and the evidence.
  duplicates: { signal: 'same-export' | 'similar-name'; name: string; files: string[]; evidence: string }[];
  obsolete: { signal: 'no-importer'; file: string; evidence: string }[];
}

// ---------- Screenshots ----------
export const SCREENSHOT_LIMITS = { fileBytes: 15_000_000, projectBytes: 500_000_000, filesPerCollect: 500 } as const;

export interface Screenshot {
  id: string;
  projectId: string;
  assignmentId: string | null;
  screen: string; // the file's path inside the screenshot folder, without its extension
  sourcePath: string; // where it was collected from, relative to the project root
  sha256: string;
  bytes: number;
  width: number;
  height: number;
  commit: string | null; // the commit the user said these were captured at; null = none recorded
  isBaseline: boolean;
  collectedAt: string;
}

export const CollectInput = z.object({
  commit: z.union([gitRef, z.literal('')]).default(''), // stated by the user; checked against the repository
  assignmentId: z.string().min(1).nullable().default(null),
}).strict();

export interface CollectResult {
  folder: string;
  added: Screenshot[];
  unchanged: number; // same bytes as the latest stored capture of that screen
  skipped: { path: string; reason: string }[];
}

export interface ScreenshotComparison {
  a: Screenshot;
  b: Screenshot;
  identical: boolean;
  sameSize: boolean;
  changedPixels: number;
  totalPixels: number;
  region: { x: number; y: number; width: number; height: number } | null; // bounding box of every changed pixel
}

// ====================== Phase 5 ======================

// ---------- Managed Claude Code sessions ----------
// A session is one headless Claude Code run that Mission Control started, in the project's folder,
// for one mission. Only these two permission modes can be chosen: neither skips permission checks.
export const SESSION_MODES = [
  { id: 'acceptEdits', label: 'Edit files', note: 'File edits are accepted without asking; the mission\'s hooks still check each one. Shell commands that need approval are refused, except the project\'s own test commands.' },
  { id: 'plan', label: 'Plan only', note: 'The session reads and plans. It changes nothing.' },
] as const;
export type SessionMode = (typeof SESSION_MODES)[number]['id'];
export const SESSION_STATUSES = ['Running', 'Completed', 'Failed', 'Cancelled', 'Blocked'] as const;
export type SessionStatus = (typeof SESSION_STATUSES)[number];

export const LaunchInput = z.object({
  model: z.enum(SESSION_MODEL_IDS).optional(), // defaults by resource profile; the session list since M3
  permissionMode: z.enum(['acceptEdits', 'plan']).default('acceptEdits'),
  budgetUsd: z.number().min(0.05).max(50),
  maxMinutes: z.number().int().min(1).max(240),
  // The launch form shows the budget, the limits and the mission's approval conditions; this is the user's confirmation of them.
  acknowledged: z.literal(true, { error: 'Confirm the budget, limits and approval conditions before launching.' }),
}).strict();

export interface LaunchPlan {
  assignmentId: string;
  projectPath: string | null;
  problems: string[]; // each one refuses a launch until it is resolved
  prompt: string; // exactly what is sent to the session
  command: string[]; // the program and arguments, without the prompt (it is sent on standard input)
  defaults: { model: AnalysisModelId; permissionMode: SessionMode; budgetUsd: number; maxMinutes: number };
  maxAgents: number; // from the resource profile
  blockLimit: number;
  allowedCommands: string[];
  approvalConditions: string[];
}

export interface SessionTokens { input: number; output: number; cacheRead: number; cacheCreation: number; final: boolean } // final: taken from the session's own closing report

export interface Session {
  id: string;
  projectId: string;
  assignmentId: string;
  status: SessionStatus;
  model: string;
  permissionMode: SessionMode;
  budgetUsd: number;
  maxMinutes: number;
  maxAgents: number;
  blockLimit: number;
  claudeSessionId: string | null;
  claudeVersion: string | null;
  startedAt: string;
  endedAt: string | null;
  exitStatus: number | null;
  endReason: string;
  costUsd: number | null; // as reported by Claude Code when the session ended; null until then
  durationMs: number | null; // measured by Mission Control from launch to exit
  numTurns: number | null;
  tokens: SessionTokens | null;
  resultText: string;
  denials: { tool: string; target: string }[];
  agentsLaunched: string[];
  eventCount: number;
  blockedCount: number; // hook records made while this session ran
  role: 'single' | 'unit' | 'verify'; // single = launched on its own (Phase 5); the others belong to an orchestrated run
  unitId: string | null;
  folder: string | null; // the worktree it ran in; null = the project's own folder
  reportedModel: string | null; // (M3) the model the session's opening event named; null = not reported (show `model` as configured, unverified)
  effort: string | null; // (M3) the --effort level passed; null = Claude Code's default
}

export const SESSION_EVENT_KINDS = ['started', 'text', 'tool', 'agent', 'notice', 'ended'] as const;
export interface SessionEvent {
  seq: number;
  at: string;
  kind: (typeof SESSION_EVENT_KINDS)[number];
  tool: string | null;
  target: string; // a file path, the start of a command, or a short label. Never file contents or command output
  agent: string | null; // the subagent the event belongs to; null = main session
  text: string;
  isError: boolean | null; // tool events: null until the tool reports back
}

// ====================== Phase 6 ======================

// ---------- Orchestrated runs ----------
// A run divides a mission among its implementing agents. Each unit is one managed session in its
// own Git worktree on its own new branch, under hooks narrowed to that unit's files. Mission
// Control never merges a unit's branch: the user does, or removes it.
export const RUN_STATUSES = ['Running', 'Completed', 'Failed', 'Cancelled', 'Blocked'] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];
export const UNIT_STATUSES = ['Pending', 'Running', 'Verifying', 'Completed', 'Failed', 'Cancelled', 'Blocked'] as const;
export type UnitStatus = (typeof UNIT_STATUSES)[number];

export const RunInput = z.object({
  model: z.enum(SESSION_MODEL_IDS).optional(), // defaults by resource profile; one model for every unit; the session list since M3
  budgetUsd: z.number().min(0.05).max(50), // for the whole run; divided equally among the units
  maxMinutes: z.number().int().min(1).max(240), // for the whole run
  exclude: z.array(text(100)).max(20).default([]), // planned units the user removed before starting
  acknowledged: z.literal(true, { error: 'Confirm the spending limit, the time limit and the changes to the repository before starting the run.' }),
}).strict();
export const RemoveInput = z.object({ confirm: z.boolean().default(false) }).strict();

export interface PlannedUnit {
  agentId: string;
  role: string;
  tasks: string[];
  files: string[]; // the only places this unit's hooks allow an edit
  unassignedFiles: string[]; // those of `files` no template matched, given to this unit as the first one
  waitsFor: string[]; // agent ids of earlier units that may edit the same files; this unit starts after they end
  branch: string; // shown as a pattern until the run exists
}

export interface RunPlan {
  assignmentId: string;
  projectPath: string | null;
  problems: string[]; // each one refuses a run until it is resolved
  units: PlannedUnit[];
  concurrency: number; // from the resource profile
  verify: boolean; // the Regression Controller is on the team, so each completed unit gets a read-only review
  baseCommit: string | null;
  baseBranch: string | null; // null on a detached HEAD
  worktreeFolder: string; // where Mission Control will create the worktrees
  defaults: { model: AnalysisModelId; budgetUsd: number; maxMinutes: number };
  blockLimit: number;
  allowedCommands: string[];
  approvalConditions: string[];
}

export interface RunUnit {
  id: string;
  runId: string;
  position: number;
  agentId: string;
  role: string;
  tasks: string[];
  files: string[];
  waitsFor: string[];
  status: UnitStatus;
  endReason: string;
  branch: string;
  worktree: string | null; // null until the unit starts
  budgetUsd: number;
  startedAt: string | null;
  endedAt: string | null;
  headCommit: string | null; // the branch tip when the unit ended
  commitCount: number | null; // commits on the branch since the starting commit, when the unit ended
  removedAt: string | null; // when the worktree and branch were removed
  session: Session | null;
  verification: Session | null; // the read-only review, if one ran
  verificationNote: string; // why no review ran, when none did
  // (M3) A unit started for a workflow stage. Null and defaults for a Phase 6 unit.
  stageId: string | null;
  model: string | null; // null = the run's model
  effort: string | null;
  access: 'edit' | 'read-only';
  unitBase: string | null; // the commit its branch started from; null = the run's
  continuesUnit: string | null; // the earlier unit whose worktree and branch it carried on
  carriedTo: string | null; // the later unit that carried this one's worktree and branch on
  credentialId: string | null; // the managed agent credential issued at its launch (never the token)
}

export interface Run {
  id: string;
  projectId: string;
  assignmentId: string;
  status: RunStatus;
  endReason: string;
  model: string;
  budgetUsd: number;
  maxMinutes: number;
  concurrency: number;
  verify: boolean;
  baseCommit: string;
  baseBranch: string | null;
  startedAt: string;
  endedAt: string | null;
  costUsd: number | null; // the sum of what its sessions reported; null when none has reported
  costUnreported: number; // ended sessions that reported no cost; nothing is estimated for them
  units: RunUnit[];
  workflowId: string | null; // (M3) a stage run: units are added one stage launch at a time
}

// Read from Git when viewed; nothing here is stored.
export interface UnitResult {
  unitId: string;
  present: boolean; // the worktree and branch still exist
  branch: string;
  baseCommit: string;
  commits: { hash: string; authoredAt: string; subject: string }[];
  changedFiles: ChangedFile[]; // the branch against the starting commit
  uncommitted: string[]; // changes left in the worktree, not counting the files Mission Control installed
  // A trial merge of the branch into the checkout's current commit. It is computed without writing to the repository.
  trialMerge: { into: string; intoBranch: string | null; state: 'clean' | 'conflicts' | 'nothing-to-merge' | 'already-merged' | 'unknown'; conflicts: string[]; note: string };
}

// ====================== Program intelligence ======================
// One model for the inventory, the visualisation and the workflow planner. A node is something in a
// connected program (a module, a function, a screen, a service) or something the user plans to add.
// What the scan found is kept apart from what the user wrote, and a proposed change is kept apart from
// the program until the user approves it and the work is done and checked.
export const NODE_KINDS = ['module', 'function', 'ui', 'service', 'external'] as const; // external: another program, which Mission Control cannot scan
export type NodeKind = (typeof NODE_KINDS)[number];
// verified = the user confirmed it with evidence, or a recorded run and test did; untested = found in the
// source and nothing has checked it; planned = does not exist yet.
export const NODE_STATUSES = ['verified', 'untested', 'planned'] as const;
export type NodeStatus = (typeof NODE_STATUSES)[number];
export const PRIORITIES = ['', 'low', 'medium', 'high'] as const;
const lines500 = (max: number) => z.array(text(500).min(1)).max(max);
// What an external program takes in and gives out, as far as anyone knows. `assumed` until a real exported file has been read and written back.
export const ExchangeInterface = z.object({
  direction: z.enum(['send', 'receive', 'both']), format: text(120).min(1), note: text(300).default(''), status: z.enum(['assumed', 'verified']).default('assumed'),
}).strict();
export type ExchangeInterface = z.infer<typeof ExchangeInterface>;

// The editable sheet. Only the user's words are stored in these fields; what the scan derived is read-only.
// Where something is on a captured screen: the screen's name (its file in the screenshot folder, without the extension) and a
// rectangle as fractions of the picture, so it still lands in the same place if the picture is shown at another size.
export const Region = z.object({
  screen: text(200).min(1), x: z.number().min(0).max(1), y: z.number().min(0).max(1), w: z.number().min(0.005).max(1), h: z.number().min(0.005).max(1),
}).strict().refine((r) => r.x + r.w <= 1.0001 && r.y + r.h <= 1.0001, 'The region must lie inside the screen.');
export type Region = z.infer<typeof Region>;

export const SheetPatch = z.object({
  name: text(160).min(1), purpose: text(2000), desired: text(2000), priority: z.enum(PRIORITIES),
  issues: lines500(30), improvements: lines500(30), files: lines500(50),
  status: z.enum(NODE_STATUSES), evidence: text(500), link: text(500), interfaces: z.array(ExchangeInterface).max(20), region: Region,
}).partial().strict();
export const NodeInput = z.object({
  name: text(160).min(1), kind: z.enum(NODE_KINDS).default('function'), module: text(300).default(''),
  files: lines500(50).default([]), purpose: text(2000).default(''), desired: text(2000).default(''), priority: z.enum(PRIORITIES).default(''),
  link: text(500).default(''), interfaces: z.array(ExchangeInterface).max(20).default([]),
  region: Region.nullable().default(null), // a pin: something found by eye on a captured screen
}).strict();

export interface ProgramNode {
  id: string;
  projectId: string;
  key: string; // stable address: module:<folder>, fn:<file>#<name>, ui:<file>, service:<file>, or planned:<id>
  kind: NodeKind;
  name: string;
  module: string; // key of the module it belongs to; '' for a module
  files: string[];
  surface: string[]; // UI controls, routes or exported names, found by pattern in the source
  origin: 'scan' | 'user';
  present: boolean; // false once the source it came from is gone
  status: NodeStatus;
  evidence: string; // why it is verified; empty otherwise
  verifiedAt: string | null;
  derivedPurpose: string; // the source's own leading comment, read by the scan
  purpose: string; // the user's words
  desired: string;
  priority: (typeof PRIORITIES)[number];
  issues: { text: string; source: 'user' | 'record' }[]; // 'record' = a known-bug record that names this node's file
  improvements: string[];
  link: string; // where an external program lives; empty otherwise
  interfaces: ExchangeInterface[]; // external programs only
  region: Region | null; // a pin on a captured screen. The user put it there; the scan neither finds nor moves it.
  tests: { file: string; by: 'import' | 'name' }[]; // test files that import this node's files, or share their name
  dependsOn: string[]; // a module: the modules it imports from. Anything else: the files its files import
  usedBy: string[]; // the same, the other way round
  lines: number;
  updatedAt: string;
}
export interface ProgramGraph {
  projectId: string;
  scannedAt: string | null;
  head: string | null;
  files: number;
  truncated: boolean;
  nodes: ProgramNode[];
  edges: { from: string; to: string; weight: number; evidence: string }[]; // module to module, from real imports
}
export interface RefreshResult { read: number; reused: number; added: number; changed: number; removed: number; total: number; truncated: boolean; changedFiles: string[] }

export interface Recommendation {
  id: string; // stable for the same rule and targets, so one is never proposed twice
  category: 'redundant' | 'architecture' | 'ui-clutter' | 'workflow' | 'unused';
  title: string;
  rule: string; // the fixed rule that produced it
  evidence: string;
  targetKeys: string[];
  suggested: (typeof PROPOSAL_KINDS)[number];
}

export const PROPOSAL_KINDS = ['add', 'remove', 'replace', 'consolidate', 'improve', 'connect'] as const; // connect: exchange files with an external program
export type ProposalKind = (typeof PROPOSAL_KINDS)[number];
export const PROPOSAL_STATUSES = ['draft', 'planned', 'approved', 'implemented', 'rejected'] as const;
export type ProposalStatus = (typeof PROPOSAL_STATUSES)[number];

export const WorkflowTask = z.object({
  id: z.string().regex(/^t\d{1,3}$/), title: text(300).min(1), files: lines500(30), dependsOn: z.array(z.string().regex(/^t\d{1,3}$/)).max(20),
}).strict();
export const Workflow = z.object({
  tasks: z.array(WorkflowTask).max(30),
  protectedFunctionality: lines500(30), exclusions: lines500(30), acceptance: lines500(20),
  tests: z.array(z.object({ command: text(200), files: lines500(20), reason: text(400) }).strict()).max(10),
}).strict();
export type Workflow = z.infer<typeof Workflow>;

export const ProposalInput = z.object({
  kind: z.enum(PROPOSAL_KINDS), title: text(200).min(1), rationale: text(2000).default(''), targets: z.array(z.string().min(1)).max(30).default([]),
  files: lines500(50).default([]), newName: text(160).default(''), priority: z.enum(PRIORITIES).default(''),
  origin: z.enum(['user', 'mission-control']).default('user'), evidence: lines500(10).default([]), basis: text(80).default(''),
}).strict();
// Written out rather than derived from the input: a default inside a partial would reset a field the patch does not mention.
export const ProposalPatch = z.object({
  kind: z.enum(PROPOSAL_KINDS), title: text(200).min(1), rationale: text(2000), targets: z.array(z.string().min(1)).max(30), files: lines500(50), newName: text(160),
  priority: z.enum(PRIORITIES), workflow: Workflow, rejected: z.boolean(),
}).partial().strict();
export const ApproveInput = z.object({ approved: z.literal(true, { error: 'Approve the workflow to create the mission.' }) }).strict();

export interface Proposal {
  id: string;
  projectId: string;
  kind: ProposalKind;
  title: string;
  rationale: string;
  targets: string[]; // node keys
  files: string[];
  newName: string;
  priority: (typeof PRIORITIES)[number];
  status: ProposalStatus;
  origin: 'user' | 'mission-control';
  evidence: string[];
  basis: string;
  workflow: Workflow | null;
  assignmentId: string | null; // the mission created on approval
  approvedAt: string | null;
  outcome: Outcome | null;
  createdAt: string;
  updatedAt: string;
}
export interface Outcome { checkedAt: string; verified: boolean; merged: boolean; evidence: string[]; missing: string[]; changedFiles: string[] }

export interface PlannedTask extends z.infer<typeof WorkflowTask> {
  agent: { id: string; title: string; kind: 'specialist' | 'permanent' | 'main' };
  level: number; // 0 can start at once; tasks on the same level may run in parallel unless they share files
  waitsFor: string[]; // task ids: the ones it depends on, and earlier ones that edit the same files
}
export interface WorkflowPlan {
  proposalId: string;
  tasks: PlannedTask[];
  levels: string[][];
  team: { agentId: string; title: string; kind: 'specialist' | 'permanent'; edits: boolean; reason: string; tasks: string[]; files: string[] }[]; // edits: it changes files; otherwise it reviews and supervises
  declined: Team['declined'];
  profile: (typeof RESOURCE_PROFILES)[number];
  warnings: string[];
}

// ====================== Screens ======================
// The capture file a session writes beside the screenshots. Everything in it is a statement by whoever wrote it: it is read, checked
// for shape, and shown as stated. Mission Control never starts the app or makes a picture itself.
export const ScreenManifest = z.object({
  commit: z.string().regex(/^[0-9a-f]{7,64}$/i).optional(), branch: text(200).optional(), dirty: z.boolean().optional(),
  capturedAt: text(40).optional(), command: text(300).optional(),
  screens: z.array(z.object({ file: text(300).min(1), title: text(120).optional(), how: text(300).optional() }).passthrough()).max(200).default([]),
  skipped: z.array(z.object({ name: text(120), reason: text(300) }).passthrough()).max(100).default([]),
}).passthrough();
export type ScreenManifest = z.infer<typeof ScreenManifest>;

export interface ScreenEntry {
  name: string; // the file's path inside the folder without its extension, e.g. desktop/studio
  title: string; // from the capture file where it gave one
  how: string; // how the capture file says the screen was reached
  group: string; // the folder part, e.g. desktop or mobile
  latest: Screenshot | null; // the newest collected capture
  baseline: Screenshot | null;
  captures: number;
  pins: number;
  onDiskNotCollected: boolean; // the folder holds a PNG for it that Mission Control has not copied yet
}
export interface ScreensView {
  folder: string; // the project's screenshot folder; empty until named
  manifest: { commit: string | null; branch: string | null; dirty: boolean | null; capturedAt: string | null; command: string | null; skipped: { name: string; reason: string }[] } | null;
  manifestProblem: string | null;
  repo: { head: string | null; branch: string | null; uncommitted: number };
  // How the code has moved since the captures were taken, counted by Git. Nothing here says the screens look different.
  since: { state: 'same' | 'behind' | 'unknown'; commits: number; changedFiles: string[]; moreFiles: number; basis: string };
  screens: ScreenEntry[];
  onDiskNotCollected: number;
}

// ---------- Task manager (M1): workflows, stages, tasks, gates, the shared log, checklist import ----------
// A workflow is one project's run of a template (United is the first). Its stages and tasks keep the
// IDs their checklists gave them. Status changes are kept as an append-only history; the current
// status is a convenience copy of the newest entry. A gate is the Director's approval record, never a box.
export const TASK_STATUSES = ['not_started', 'in_progress', 'blocked', 'ready_for_verification', 'verified', 'deferred'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];
export const TASK_STATUS_LABELS: Record<TaskStatus, string> = {
  not_started: 'Not started', in_progress: 'In progress', blocked: 'Blocked', ready_for_verification: 'Ready for verification', verified: 'Verified complete', deferred: 'Deferred',
};
export const STAGE_STATUSES = ['pending', 'ready', 'running', 'blocked', 'partial', 'awaiting_approval', 'complete'] as const;
export type StageStatus = (typeof STAGE_STATUSES)[number];
export const STAGE_STATUS_LABELS: Record<StageStatus, string> = {
  pending: 'Pending', ready: 'Ready', running: 'Running', blocked: 'Blocked', partial: 'Partial', awaiting_approval: 'Awaiting approval', complete: 'Complete',
};
// `decision` is the one internal kind; it is shown as "Decision Record". The interim writer's `decision-record` is normalized on import.
export const NOTE_KINDS = ['update', 'question', 'dependency', 'blocker', 'proposal', 'decision', 'completion', 'correction'] as const;
export type NoteKind = (typeof NOTE_KINDS)[number];
export const NOTE_KIND_LABELS: Record<NoteKind, string> = {
  update: 'Update', question: 'Question', dependency: 'Dependency', blocker: 'Blocker', proposal: 'Proposal', decision: 'Decision Record', completion: 'Completion', correction: 'Correction',
};
export const GATE_KINDS = ['start', 'complete'] as const;
export type GateKind = (typeof GATE_KINDS)[number];

const sourceFile = z.object({
  name: z.string().regex(/^[A-Za-z0-9._-]{1,100}$/, 'A file name only, without a folder.'),
  content: z.string().max(262_144),
});
export const ImportInput = z.object({ template: z.literal('united'), files: z.array(sourceFile).min(1).max(12) }).strict();
export const ImportConfirm = ImportInput.extend({ previewHash: z.string().regex(/^[0-9a-f]{64}$/), confirmed: z.literal(true) }).strict();
export const TaskStatusInput = z.object({
  status: z.enum(TASK_STATUSES),
  evidence: text(2000).optional(),
  reason: text(2000).optional(),
}).strict();
export const TaskDependencyInput = z.object({ dependsOn: z.string().uuid() }).strict();
export const StageStatusInput = z.object({
  status: z.enum(['running', 'blocked', 'partial', 'awaiting_approval']).optional(),
  reason: text(2000).optional(),
  resetSafe: z.boolean().optional(),
}).strict().refine((v) => v.status !== undefined || v.resetSafe !== undefined, 'Give a status, resetSafe, or both.');
export const StageRecordPatch = z.object({
  fields: z.array(z.object({ section: text(200), key: text(200).min(1), value: text(2000) }).strict()).min(1).max(30),
}).strict();
export const GateInput = z.object({
  kind: z.enum(GATE_KINDS),
  approved: z.literal(true),
  reason: text(2000).min(1),
  candidate: text(200).optional(), // what was approved, e.g. a report path or a commit
}).strict();
export const GateRevokeInput = z.object({ reason: text(2000).min(1) }).strict();

export type Actor = 'director' | 'import' | 'mission-control' | `agent:${string}`;
export interface RecordField { section: string; key: string; value: string; imported: string | null }
export interface StageGate {
  id: string; stageId: string; kind: GateKind; stageRevision: number; candidate: string; reason: string;
  approvedBy: 'director'; approvedAt: string; revokedAt: string | null; revokedReason: string | null;
}
export interface ManagedTask {
  id: string; workflowId: string; stageId: string; stageKey: string; key: string; position: number; text: string; required: boolean;
  status: TaskStatus; evidence: string; statusReason: string; dependsOn: string[]; // task keys
  assigneeKey: string | null; // set when the Director reassigned it; otherwise the stage's owner does it
  runId: string | null; unitId: string | null; sessionId: string | null; updatedAt: string;
}
export interface StageCounts { total: number; verified: number; claimed: number; deferred: number; blocked: number; inProgress: number; notStarted: number }
export interface ManagedStage {
  id: string; workflowId: string; key: string; ownerKey: string; title: string; position: number; status: StageStatus; revision: number; resetSafe: boolean;
  requiredReports: string[]; reportPath: string; record: RecordField[]; dependsOn: string[]; // stage keys
  assignmentId: string | null; runId: string | null; gates: StageGate[]; counts: StageCounts; tasks: ManagedTask[]; updatedAt: string;
}
export interface ManagedOwner { key: string; title: string; editor: string; preferredModel: string; branch: string; sourceFile: string; agentId: string | null; position: number }
export interface ManagedWorkflow {
  id: string; projectId: string; assignmentId: string | null; template: string; templateRevision: number; title: string;
  owners: ManagedOwner[]; stages: ManagedStage[]; counts: StageCounts; notes: number; imports: number; createdAt: string; updatedAt: string;
}
export interface ManagedWorkflowSummary { id: string; projectId: string; template: string; templateRevision: number; title: string; counts: StageCounts; createdAt: string; updatedAt: string }
export interface TaskEvent { id: number; taskId: string; at: string; actor: string; fromStatus: TaskStatus | null; toStatus: TaskStatus; evidence: string; reason: string; importId: string | null }
export interface StageEvent { id: number; stageId: string; at: string; actor: string; fromStatus: StageStatus | null; toStatus: StageStatus; revision: number; reason: string }
export interface SharedNote {
  id: string; workflowId: string; at: string; author: string; authorVerified: boolean; stageKey: string; kind: NoteKind; recipient: string;
  taskKey: string; evidence: string; refId: string | null; body: string; source: 'interim-log' | 'api'; importId: string | null;
}
export interface ImportIssue { file: string; line: number | null; ref: string; message: string }
export interface ImportChange { ref: string; what: 'create' | 'task-status' | 'task-evidence' | 'stage-status' | 'stage-record' | 'note'; from: string; to: string; note: string }
export interface ImportPreview {
  template: string; templateRevision: number; projectId: string; workflowId: string | null; creates: boolean;
  sourceHash: string; previewHash: string;
  files: { name: string; sha256: string; bytes: number; role: 'checklist' | 'index' | 'log'; owner: string | null }[];
  counts: { tasks: number; byStage: Record<string, number>; checked: number; notes: number };
  mappings: string[]; errors: ImportIssue[]; warnings: ImportIssue[]; conflicts: ImportIssue[]; changes: ImportChange[]; unchanged: number;
}
export interface ImportRecord { id: string; workflowId: string; at: string; sourceHash: string; files: { name: string; sha256: string; bytes: number }[]; changes: number; conflicts: ImportIssue[]; warnings: ImportIssue[] }

// ---------- Agent communication (M2): credentials, agent requests, note views ----------
// An agent's identity is its credential: one owner of one workflow. Nothing in a request body says who
// is acting. Every agent write carries an idempotency key; repeating a request returns its first answer.
const idempotencyKey = z.string().regex(/^[A-Za-z0-9_.:-]{8,100}$/, 'An idempotency key of 8 to 100 letters, digits or _.:- characters.');
const noControl = (s: string) => !/[\u0000-\u0008\u000b-\u001f\u007f]/.test(s);
// A pointer to evidence: a relative path, a commit, a test run or an approval reference. Never a path that leaves the project.
export const evidencePointer = z.string().trim().min(1).max(500)
  .refine(noControl, 'Control characters are not allowed.')
  .refine((s) => !/(^|[\s/\\])\.\.([/\\]|$)/.test(s), 'A path may not go up with "..".')
  .refine((s) => !/(^|\s)(\/|~|[A-Za-z]:[\\/])/.test(s), 'Give a path relative to the project, not an absolute one.');
export const reportPath = z.string().trim().min(4).max(300)
  .refine(noControl, 'Control characters are not allowed.')
  .refine((s) => /^[\w./ -]+\.md$/.test(s), 'A report is a Markdown file named with letters, digits, spaces, ., _, - and /.')
  .refine((s) => !s.startsWith('/') && !s.split('/').includes('..'), 'Give a path relative to the project, without "..".');
const message = z.string().min(1).max(3000).refine((s) => !s.includes('\0') && s.trim().length > 0, 'A message of 1 to 3000 characters.');
const taskKey = z.string().regex(/^(?:A[12]|B[12]|C[12]|D[12]|N1|F[123])\.\d{2}$/, 'A task ID such as A1.03.');

export const CredentialInput = z.object({
  owner: z.string().regex(/^[A-Z]$/),
  label: text(120).min(1), // who holds it, e.g. "Agent A, Claude Desktop"
  mode: z.enum(['managed', 'manual']),
  expiresInHours: z.number().int().min(1).max(720).default(24),
}).strict();
export const CredentialRevokeInput = z.object({ reason: text(500).min(1) }).strict();
export const DirectorNoteInput = z.object({
  kind: z.enum(NOTE_KINDS), to: z.string().regex(/^(?:ALL|DIRECTOR|[A-Z])$/).default('ALL'), task: taskKey.optional(),
  evidence: evidencePointer.optional(), ref: z.string().uuid().optional(), message,
}).strict();
export const AgentNoteInput = DirectorNoteInput.extend({ stage: z.string().regex(/^[A-Z]\d$/), idempotencyKey }).strict();
export const AgentTaskInput = z.object({
  status: z.enum(TASK_STATUSES), evidence: evidencePointer.optional(), reason: text(2000).optional(), idempotencyKey,
}).strict();
export const AgentReportInput = z.object({
  status: z.enum(['complete', 'partial', 'blocked']), reportPath, summary: message, resetSafe: z.boolean(), reason: text(2000).optional(), idempotencyKey,
}).strict();
export const ResolveInput = z.object({ state: z.enum(['resolved', 'open']), reason: text(1000).min(1), idempotencyKey: idempotencyKey.optional() }).strict();
export const ReadInput = z.object({ upTo: z.number().int().min(0) }).strict();
export const AssignInput = z.object({ owner: z.string().regex(/^[A-Z]$/), reason: text(1000).min(1) }).strict();

export const RESOLVABLE_KINDS: NoteKind[] = ['blocker', 'question', 'dependency', 'proposal'];
export interface AgentCredential {
  id: string; workflowId: string; ownerKey: string; label: string; mode: 'managed' | 'manual';
  createdAt: string; expiresAt: string; revokedAt: string | null; revokedReason: string | null; lastUsedAt: string | null;
}
export interface NoteView extends SharedNote {
  seq: number;
  resolution: 'open' | 'resolved' | null; // null: a kind that is not resolved (update, decision, completion, correction)
  resolutionBy: string | null; resolutionAt: string | null; resolutionReason: string | null;
  // How it came in: imported from the interim file (author unverified), posted by the Director, or posted with an
  // agent credential issued for a managed session or for one the Director registered by hand (manual, external).
  via: 'interim-log' | 'director' | 'managed' | 'manual';
  mention: boolean; unread: boolean; // for the reader asking
}

// ---------- Stage orchestration (M3): stage assignments, stage launches, notifications ----------
// A stage is carried out by a unit of the workflow's stage run, launched by the Director, or by a session the
// Director starts by hand. The Director approves who does it, how and with what, as a stage assignment tied to
// the stage's revision. Nothing here starts a session by itself, and nothing advances a stage when a session ends.
const gitRefInput = z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9._\/~^-]{0,199}$/, 'A commit, tag or branch name.');
export const StageAssignmentInput = z.object({
  execution: z.enum(['managed', 'manual']), // managed: Mission Control launches it; manual: the Director starts a session by hand
  access: z.enum(['edit', 'read-only']), // read-only: no file of the project is changed; only the stage's own report may be written
  assignmentId: z.string().uuid(), // the mission whose hooks and scope the unit runs under
  agentId: z.string().regex(/^[a-z][a-z0-9-]{1,80}$/).optional(), // one the factory recommends for that mission
  model: z.enum(SESSION_MODEL_IDS).optional(), // required for managed execution
  effort: z.enum(EFFORT_LEVELS).optional(),
  files: z.array(text(500).min(1)).max(200).default([]), // edit access: the files the unit may change, from the mission's accepted files
  baseCommit: gitRefInput.optional(), // the confirmed snapshot to start from; resolved to a commit when approved
  reason: text(2000).min(1),
  approved: z.literal(true, { error: 'Approve the stage assignment to record it.' }),
}).strict();
export const StageLaunchInput = z.object({
  budgetUsd: z.number().min(0.05).max(50),
  maxMinutes: z.number().int().min(1).max(240),
  continueFrom: z.string().uuid().optional(), // an earlier unit whose worktree and branch this one carries on, after its checks pass
  acknowledged: z.literal(true, { error: 'Confirm the stage, the model, the limits and the changes to the repository before launching.' }),
}).strict();
export const NotificationSettingsPatch = z.object({ desktop: z.boolean() }).strict();

export interface StageAssignment {
  id: string; stageId: string; stageRevision: number; execution: 'managed' | 'manual'; access: 'edit' | 'read-only';
  assignmentId: string; agentId: string | null; model: string | null; effort: string | null; files: string[];
  baseCommit: string | null; reason: string; approvedBy: 'director'; approvedAt: string; supersededAt: string | null;
  current: boolean; // tied to the stage's present revision and not superseded
}
export interface ContinuityCheck { label: string; ok: boolean; detail: string }
export interface StageLaunchPlan {
  stageId: string; stageKey: string; ownerKey: string; stageStatus: StageStatus; revision: number;
  problems: string[]; // each refuses the launch until it is resolved
  assignment: StageAssignment | null;
  recommendedModel: { id: SessionModelId; from: string } | null; // from the owner's stated preference; a preference, never applied by itself
  model: { id: string; label: string; status: 'reported' | 'unverified'; lastReportedAt: string | null } | null;
  effort: string | null;
  access: 'edit' | 'read-only' | null;
  files: string[]; // the only files the unit's hooks allow it to change
  permissionMode: 'acceptEdits';
  baseCommit: string | null;
  branch: string | null; // the pattern for a new branch, or the branch carried on
  continuation: { unitId: string; branch: string; worktree: string; headCommit: string | null; uncommitted: string[]; checks: ContinuityCheck[] } | null;
  continuable: { unitId: string; stageKey: string; branch: string; endedAt: string | null }[]; // earlier units of this owner that could be carried on
  concurrency: { active: number; cap: number; profile: string };
  allowedCommands: string[];
  prompt: string; // exactly what is sent, without any credential
  command: string[]; // the program and arguments; the credential is only ever in the session's environment
  credential: string;
  costNote: string;
}
export const NOTIFICATION_KINDS = ['permission', 'session_finished', 'session_stopped', 'stage_partial', 'stage_blocked', 'stage_completion', 'stage_check_failed'] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];
export interface Notification {
  id: string; workflowId: string | null; projectId: string; kind: NotificationKind; at: string;
  stageId: string | null; stageKey: string; ownerKey: string; stageRevision: number | null; status: string;
  sessionId: string | null; unitId: string | null; title: string; body: string;
  details: { blockers?: string; report?: string; resetSafe?: boolean; checks?: ContinuityCheck[]; problems?: string[]; denials?: { tool: string; target: string }[]; blocked?: number; reason?: string };
  readAt: string | null; acknowledgedAt: string | null;
  // Reported apart from the in-app record, which always stays. 'handed-to-os' means macOS accepted the request,
  // not that anyone saw it.
  desktop: { state: 'not-sent' | 'handed-to-os' | 'failed'; at: string | null; detail: string };
}
export interface ClaudeCapabilities {
  checkedAt: string; program: string; version: string | null;
  flags: { model: boolean; effort: boolean; maxBudget: boolean };
  effortLevels: string[];
  auth: { loggedIn: boolean | null; method: string | null; provider: string | null; subscription: string | null }; // nothing else from `auth status` is kept
  costNote: string;
  problems: string[];
}
