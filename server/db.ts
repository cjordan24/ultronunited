import Database from 'better-sqlite3';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { PERMANENT_AGENTS } from './agents.ts';
import { CONSTITUTION } from './constitution.ts';

export type DB = Database.Database;

// Schema changes are appended as new entries; `user_version` records how many have run.
const MIGRATIONS: string[] = [
  `
  CREATE TABLE projects (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    path TEXT NOT NULL UNIQUE,
    architecture_summary TEXT NOT NULL DEFAULT '',
    design_conventions TEXT NOT NULL DEFAULT '',
    known_failures TEXT NOT NULL DEFAULT '',
    active_phase TEXT NOT NULL DEFAULT '',
    scan TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    last_opened_at TEXT
  );
  CREATE TABLE policies (
    id TEXT PRIMARY KEY,
    scope TEXT NOT NULL CHECK (scope IN ('global','project')),
    project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    rule TEXT NOT NULL,
    detail TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1,
    builtin INTEGER NOT NULL DEFAULT 0,
    sort_order INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    CHECK ((scope = 'global') = (project_id IS NULL))
  );
  CREATE TABLE assignments (
    id TEXT PRIMARY KEY,
    project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
    title TEXT NOT NULL,
    original_prompt TEXT NOT NULL,
    structure TEXT NOT NULL,
    state TEXT NOT NULL DEFAULT 'Draft',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  -- The original prompt is evidence. Nothing may rewrite it, including Mission Control itself.
  CREATE TRIGGER assignments_prompt_immutable
    BEFORE UPDATE OF original_prompt ON assignments
    WHEN NEW.original_prompt IS NOT OLD.original_prompt
    BEGIN SELECT RAISE(ABORT, 'original_prompt is immutable'); END;
  CREATE TABLE handoffs (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    assignment_id TEXT REFERENCES assignments(id) ON DELETE SET NULL,
    kind TEXT NOT NULL CHECK (kind IN ('initial','final')),
    title TEXT NOT NULL,
    sections TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  `,
  // 2: Phase 2. Analyses, scope-change requests, editable agents, generated specialists, settings, audit log.
  `
  CREATE TABLE analyses (
    id TEXT PRIMARY KEY,
    assignment_id TEXT NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('prepass','llm','specialist')),
    model TEXT,
    status TEXT NOT NULL CHECK (status IN ('ok','failed')),
    error TEXT,
    prepass TEXT NOT NULL,
    output TEXT,
    usage TEXT,
    cost_usd REAL,
    added INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );
  CREATE TABLE scope_requests (
    id TEXT PRIMARY KEY,
    assignment_id TEXT NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
    description TEXT NOT NULL,
    reason TEXT NOT NULL,
    estimated_cost TEXT NOT NULL DEFAULT '',
    section TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','approved','declined')),
    created_at TEXT NOT NULL,
    decided_at TEXT
  );
  CREATE TABLE agents (
    id TEXT PRIMARY KEY,
    definition TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    edited INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE generated_agents (
    id TEXT PRIMARY KEY,
    assignment_id TEXT NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
    definition TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  -- Who did what to which record, and when. Never prompt bodies, file contents, or secrets.
  CREATE TABLE audit_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at TEXT NOT NULL,
    actor TEXT NOT NULL CHECK (actor IN ('user','mission-control')),
    action TEXT NOT NULL,
    target_id TEXT
  );
  `,
  // 3: Phase 3. Reversible installs, what the hooks blocked, and recorded test executions.
  `
  ALTER TABLE scope_requests ADD COLUMN origin TEXT NOT NULL DEFAULT 'user' CHECK (origin IN ('user','hook'));
  CREATE TABLE installs (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    assignment_id TEXT NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
    status TEXT NOT NULL CHECK (status IN ('installed','uninstalled')),
    manifest TEXT NOT NULL, -- every file written, with the bytes it replaced, so uninstall can restore them
    baseline TEXT NOT NULL, -- repository fingerprint at install time
    installed_at TEXT NOT NULL,
    uninstalled_at TEXT
  );
  CREATE UNIQUE INDEX installs_one_active ON installs(project_id) WHERE status = 'installed';
  CREATE TABLE blocked_actions (
    id TEXT PRIMARY KEY,
    assignment_id TEXT NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
    at TEXT NOT NULL,
    tool TEXT NOT NULL,
    target TEXT NOT NULL,
    agent TEXT,
    kind TEXT NOT NULL CHECK (kind IN ('scope','protected','command','retry')),
    reason TEXT NOT NULL,
    scope_request_id TEXT REFERENCES scope_requests(id) ON DELETE SET NULL
  );
  CREATE TABLE test_runs (
    id TEXT PRIMARY KEY,
    assignment_id TEXT NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
    at TEXT NOT NULL,
    command TEXT NOT NULL,
    agent TEXT,
    passed INTEGER NOT NULL,
    exit_status INTEGER,
    fingerprint TEXT NOT NULL,
    classification TEXT,
    classification_basis TEXT NOT NULL DEFAULT '',
    classified_by TEXT,
    retry_reason TEXT
  );
  CREATE TABLE retry_reasons (
    id TEXT PRIMARY KEY,
    assignment_id TEXT NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
    command TEXT NOT NULL,
    reason TEXT NOT NULL,
    created_at TEXT NOT NULL,
    used_at TEXT
  );
  `,
  // 4: a fifth kind of hook record: a file found changed by a shell command after it ran.
  `
  CREATE TABLE blocked_actions_new (
    id TEXT PRIMARY KEY,
    assignment_id TEXT NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
    at TEXT NOT NULL,
    tool TEXT NOT NULL,
    target TEXT NOT NULL,
    agent TEXT,
    kind TEXT NOT NULL CHECK (kind IN ('scope','protected','command','retry','detected')),
    reason TEXT NOT NULL,
    scope_request_id TEXT REFERENCES scope_requests(id) ON DELETE SET NULL
  );
  INSERT INTO blocked_actions_new SELECT id, assignment_id, at, tool, target, agent, kind, reason, scope_request_id FROM blocked_actions;
  DROP TABLE blocked_actions;
  ALTER TABLE blocked_actions_new RENAME TO blocked_actions;
  `,
  // 5: Phase 4. Git history metadata, the long-term record, the feature inventory and collected screenshots.
  `
  ALTER TABLE projects ADD COLUMN screenshot_dir TEXT NOT NULL DEFAULT '';
  ALTER TABLE projects ADD COLUMN history_read_at TEXT;
  -- Metadata only: no diff and no file content is stored.
  CREATE TABLE commits (
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    hash TEXT NOT NULL,
    position INTEGER NOT NULL, -- 0 is the newest commit read
    authored_at TEXT NOT NULL,
    author TEXT NOT NULL,
    subject TEXT NOT NULL,
    files TEXT NOT NULL,
    PRIMARY KEY (project_id, hash)
  );
  CREATE TABLE records (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('decision','bug','failed-approach')),
    title TEXT NOT NULL,
    body TEXT NOT NULL DEFAULT '',
    basis_kind TEXT NOT NULL CHECK (basis_kind IN ('commit','handoff','none')),
    basis_ref TEXT NOT NULL DEFAULT '',
    entered_by TEXT NOT NULL CHECK (entered_by IN ('user','import')),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE inventory (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    kind TEXT NOT NULL,
    location TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    origin TEXT NOT NULL CHECK (origin IN ('user','candidate')),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  -- One row per collected capture. The image bytes live in the data folder, named by their hash.
  CREATE TABLE screenshots (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    assignment_id TEXT REFERENCES assignments(id) ON DELETE SET NULL,
    screen TEXT NOT NULL,
    source_path TEXT NOT NULL,
    sha256 TEXT NOT NULL,
    bytes INTEGER NOT NULL,
    width INTEGER NOT NULL,
    height INTEGER NOT NULL,
    commit_hash TEXT, -- NULL = no commit was recorded; never guessed
    is_baseline INTEGER NOT NULL DEFAULT 0,
    collected_at TEXT NOT NULL
  );
  `,
  // 6: Phase 5. Sessions Mission Control launched, and what each reported while it ran.
  `
  CREATE TABLE sessions (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    assignment_id TEXT NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
    status TEXT NOT NULL CHECK (status IN ('Running','Completed','Failed','Cancelled','Blocked')),
    model TEXT NOT NULL,
    permission_mode TEXT NOT NULL,
    budget_usd REAL NOT NULL,
    max_minutes INTEGER NOT NULL,
    max_agents INTEGER NOT NULL,
    block_limit INTEGER NOT NULL,
    claude_session_id TEXT,
    claude_version TEXT,
    started_at TEXT NOT NULL,
    ended_at TEXT,
    exit_status INTEGER,
    end_reason TEXT NOT NULL DEFAULT '',
    cost_usd REAL,           -- reported by Claude Code in its closing event; never estimated here
    duration_ms INTEGER,
    num_turns INTEGER,
    tokens TEXT,
    result_text TEXT NOT NULL DEFAULT '',
    denials TEXT NOT NULL DEFAULT '[]',
    agents TEXT NOT NULL DEFAULT '[]'
  );
  CREATE UNIQUE INDEX sessions_one_running ON sessions(project_id) WHERE status = 'Running';
  -- One row per thing the session reported. No file contents and no command output.
  CREATE TABLE session_events (
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    seq INTEGER NOT NULL,
    at TEXT NOT NULL,
    kind TEXT NOT NULL,
    tool TEXT,
    tool_use_id TEXT,
    target TEXT NOT NULL DEFAULT '',
    agent TEXT,
    text TEXT NOT NULL DEFAULT '',
    is_error INTEGER,
    PRIMARY KEY (session_id, seq)
  );
  `,
  // 7: Phase 6. Orchestrated runs: units of a mission, each in its own worktree. Installs, sessions and hook
  // records learn which folder they belong to, so one project can hold several at once.
  `
  CREATE TABLE runs (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    assignment_id TEXT NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
    status TEXT NOT NULL CHECK (status IN ('Running','Completed','Failed','Cancelled','Blocked')),
    end_reason TEXT NOT NULL DEFAULT '',
    model TEXT NOT NULL,
    budget_usd REAL NOT NULL,
    max_minutes INTEGER NOT NULL,
    concurrency INTEGER NOT NULL,
    verify INTEGER NOT NULL,
    base_commit TEXT NOT NULL,
    base_branch TEXT,
    started_at TEXT NOT NULL,
    ended_at TEXT
  );
  CREATE UNIQUE INDEX runs_one_running ON runs(project_id) WHERE status = 'Running';
  CREATE TABLE run_units (
    id TEXT PRIMARY KEY,
    run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    agent_id TEXT NOT NULL,
    role TEXT NOT NULL,
    tasks TEXT NOT NULL,
    files TEXT NOT NULL,
    waits_for TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('Pending','Running','Verifying','Completed','Failed','Cancelled','Blocked')),
    end_reason TEXT NOT NULL DEFAULT '',
    branch TEXT NOT NULL,
    worktree TEXT,           -- the folder, once created; always under Mission Control's own data folder
    install_id TEXT,
    session_id TEXT,
    verify_session_id TEXT,
    verify_note TEXT NOT NULL DEFAULT '',
    budget_usd REAL NOT NULL,
    started_at TEXT,
    ended_at TEXT,
    head_commit TEXT,
    commit_count INTEGER,
    removed_at TEXT
  );
  -- NULL root = the project's own folder (Phases 3 to 5). Otherwise the worktree the row belongs to.
  ALTER TABLE installs ADD COLUMN root TEXT;
  ALTER TABLE installs ADD COLUMN scope_files TEXT; -- NULL = the mission's accepted files; otherwise one unit's
  DROP INDEX installs_one_active;
  CREATE UNIQUE INDEX installs_one_active ON installs(project_id, COALESCE(root, '')) WHERE status = 'installed';
  ALTER TABLE sessions ADD COLUMN root TEXT;
  ALTER TABLE sessions ADD COLUMN install_id TEXT;
  ALTER TABLE sessions ADD COLUMN unit_id TEXT;
  ALTER TABLE sessions ADD COLUMN role TEXT NOT NULL DEFAULT 'single'; -- single | unit | verify
  DROP INDEX sessions_one_running;
  CREATE UNIQUE INDEX sessions_one_running ON sessions(project_id, COALESCE(root, '')) WHERE status = 'Running';
  ALTER TABLE blocked_actions ADD COLUMN install_id TEXT;
  `,
  // 8: Program intelligence. What the scan read from each source file (so a change re-reads only that file),
  // the nodes built from it with the user's sheets beside them, and proposed changes kept apart from both.
  `
  CREATE TABLE program_files (
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    path TEXT NOT NULL,
    fingerprint TEXT NOT NULL,      -- size and modification time: a file is read again only when this changes
    lines INTEGER NOT NULL,
    parsed TEXT NOT NULL,           -- imports, exported symbols, controls, routes, calls and the leading comment
    PRIMARY KEY (project_id, path)
  );
  CREATE TABLE program_meta (
    project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
    scanned_at TEXT NOT NULL,
    head TEXT,
    truncated INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE program_nodes (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    key TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('module','function','ui','service')),
    name TEXT NOT NULL,
    module TEXT NOT NULL DEFAULT '',
    files TEXT NOT NULL DEFAULT '[]',
    surface TEXT NOT NULL DEFAULT '[]',
    origin TEXT NOT NULL CHECK (origin IN ('scan','user')),
    present INTEGER NOT NULL DEFAULT 1,
    lines INTEGER NOT NULL DEFAULT 0,
    derived_purpose TEXT NOT NULL DEFAULT '',
    -- Everything below is the user's, and a refresh never touches it.
    purpose TEXT NOT NULL DEFAULT '',
    desired TEXT NOT NULL DEFAULT '',
    priority TEXT NOT NULL DEFAULT '',
    issues TEXT NOT NULL DEFAULT '[]',
    improvements TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL DEFAULT 'untested' CHECK (status IN ('verified','untested','planned')),
    evidence TEXT NOT NULL DEFAULT '',
    verified_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (project_id, key)
  );
  CREATE TABLE program_proposals (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('add','remove','replace','consolidate','improve')),
    title TEXT NOT NULL,
    rationale TEXT NOT NULL DEFAULT '',
    targets TEXT NOT NULL DEFAULT '[]',
    files TEXT NOT NULL DEFAULT '[]',
    new_name TEXT NOT NULL DEFAULT '',
    priority TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','planned','approved','implemented','rejected')),
    origin TEXT NOT NULL CHECK (origin IN ('user','mission-control')),
    evidence TEXT NOT NULL DEFAULT '[]',
    basis TEXT NOT NULL DEFAULT '',
    workflow TEXT,
    assignment_id TEXT REFERENCES assignments(id) ON DELETE SET NULL,
    approved_at TEXT,
    baseline TEXT,                  -- fingerprints of the proposal's files when it was approved
    outcome TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  `,
  // 9: Programs Mission Control cannot scan (external programs, with what they take in and give out), and a sixth kind of proposal.
  // SQLite cannot widen a CHECK in place, so the proposals table is rebuilt with its rows.
  `
  ALTER TABLE program_nodes ADD COLUMN external INTEGER NOT NULL DEFAULT 0; -- stored with kind 'service'; read back as 'external'
  ALTER TABLE program_nodes ADD COLUMN link TEXT NOT NULL DEFAULT '';
  ALTER TABLE program_nodes ADD COLUMN interfaces TEXT NOT NULL DEFAULT '[]';
  CREATE TABLE program_proposals_new (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('add','remove','replace','consolidate','improve','connect')),
    title TEXT NOT NULL,
    rationale TEXT NOT NULL DEFAULT '',
    targets TEXT NOT NULL DEFAULT '[]',
    files TEXT NOT NULL DEFAULT '[]',
    new_name TEXT NOT NULL DEFAULT '',
    priority TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','planned','approved','implemented','rejected')),
    origin TEXT NOT NULL CHECK (origin IN ('user','mission-control')),
    evidence TEXT NOT NULL DEFAULT '[]',
    basis TEXT NOT NULL DEFAULT '',
    workflow TEXT,
    assignment_id TEXT REFERENCES assignments(id) ON DELETE SET NULL,
    approved_at TEXT,
    baseline TEXT,
    outcome TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  INSERT INTO program_proposals_new SELECT * FROM program_proposals;
  DROP TABLE program_proposals;
  ALTER TABLE program_proposals_new RENAME TO program_proposals;
  `,
  // 10: A pin on a captured screen is a screen node with a region on one screenshot. The region is the user's; a refresh never touches it.
  `
  ALTER TABLE program_nodes ADD COLUMN region TEXT NOT NULL DEFAULT '';
  `,
  // 11: Task manager (M1). A workflow is one project's run of a template: owners, stages, tasks with the IDs
  // their checklists gave them, dependencies, the Director's gates, an append-only history of every status
  // change, the shared log's entries and each confirmed import with its raw files. Nothing existing changes.
  `
  CREATE TABLE workflows (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    assignment_id TEXT REFERENCES assignments(id) ON DELETE SET NULL,
    template TEXT NOT NULL,
    template_revision INTEGER NOT NULL,
    title TEXT NOT NULL,
    log_preamble TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (project_id, template, template_revision)
  );
  CREATE TABLE workflow_owners (
    workflow_id TEXT NOT NULL REFERENCES workflows(id) ON DELETE CASCADE,
    key TEXT NOT NULL,
    title TEXT NOT NULL,
    editor TEXT NOT NULL,
    preferred_model TEXT NOT NULL DEFAULT '',
    branch TEXT NOT NULL DEFAULT '',
    source_file TEXT NOT NULL,
    agent_id TEXT,
    position INTEGER NOT NULL,
    PRIMARY KEY (workflow_id, key)
  );
  CREATE TABLE workflow_stages (
    id TEXT PRIMARY KEY,
    workflow_id TEXT NOT NULL REFERENCES workflows(id) ON DELETE CASCADE,
    key TEXT NOT NULL,
    owner_key TEXT NOT NULL,
    title TEXT NOT NULL,
    position INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','ready','running','blocked','partial','awaiting_approval','complete')),
    revision INTEGER NOT NULL DEFAULT 1,
    reset_safe INTEGER NOT NULL DEFAULT 0,
    required_reports TEXT NOT NULL DEFAULT '[]',
    record TEXT NOT NULL DEFAULT '[]',
    assignment_id TEXT REFERENCES assignments(id) ON DELETE SET NULL,
    run_id TEXT REFERENCES runs(id) ON DELETE SET NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (workflow_id, key)
  );
  CREATE TABLE stage_dependencies (
    stage_id TEXT NOT NULL REFERENCES workflow_stages(id) ON DELETE CASCADE,
    depends_on TEXT NOT NULL REFERENCES workflow_stages(id) ON DELETE CASCADE,
    PRIMARY KEY (stage_id, depends_on),
    CHECK (stage_id <> depends_on)
  );
  CREATE TABLE workflow_tasks (
    id TEXT PRIMARY KEY,
    workflow_id TEXT NOT NULL REFERENCES workflows(id) ON DELETE CASCADE,
    stage_id TEXT NOT NULL REFERENCES workflow_stages(id) ON DELETE CASCADE,
    key TEXT NOT NULL,
    position INTEGER NOT NULL,
    text TEXT NOT NULL,
    required INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL DEFAULT 'not_started' CHECK (status IN ('not_started','in_progress','blocked','ready_for_verification','verified','deferred')),
    evidence TEXT NOT NULL DEFAULT '',
    status_reason TEXT NOT NULL DEFAULT '',
    run_id TEXT REFERENCES runs(id) ON DELETE SET NULL,
    unit_id TEXT REFERENCES run_units(id) ON DELETE SET NULL,
    session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (workflow_id, key)
  );
  CREATE INDEX workflow_tasks_stage ON workflow_tasks(stage_id, position);
  CREATE TABLE task_dependencies (
    task_id TEXT NOT NULL REFERENCES workflow_tasks(id) ON DELETE CASCADE,
    depends_on TEXT NOT NULL REFERENCES workflow_tasks(id) ON DELETE CASCADE,
    PRIMARY KEY (task_id, depends_on),
    CHECK (task_id <> depends_on)
  );
  CREATE TABLE workflow_imports (
    id TEXT PRIMARY KEY,
    workflow_id TEXT NOT NULL REFERENCES workflows(id) ON DELETE CASCADE,
    at TEXT NOT NULL,
    confirmed_by TEXT NOT NULL CHECK (confirmed_by = 'director'),
    source_hash TEXT NOT NULL,
    files TEXT NOT NULL,
    summary TEXT NOT NULL
  );
  CREATE TABLE task_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    task_id TEXT NOT NULL REFERENCES workflow_tasks(id) ON DELETE CASCADE,
    at TEXT NOT NULL,
    actor TEXT NOT NULL CHECK (actor IN ('director','import','mission-control') OR actor LIKE 'agent:%'),
    from_status TEXT,
    to_status TEXT NOT NULL,
    evidence TEXT NOT NULL DEFAULT '',
    reason TEXT NOT NULL DEFAULT '',
    import_id TEXT REFERENCES workflow_imports(id) ON DELETE SET NULL
  );
  CREATE INDEX task_events_task ON task_events(task_id, id);
  CREATE TABLE stage_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    stage_id TEXT NOT NULL REFERENCES workflow_stages(id) ON DELETE CASCADE,
    at TEXT NOT NULL,
    actor TEXT NOT NULL CHECK (actor IN ('director','import','mission-control') OR actor LIKE 'agent:%'),
    from_status TEXT,
    to_status TEXT NOT NULL,
    revision INTEGER NOT NULL,
    reason TEXT NOT NULL DEFAULT ''
  );
  CREATE INDEX stage_events_stage ON stage_events(stage_id, id);
  CREATE TABLE stage_gates (
    id TEXT PRIMARY KEY,
    stage_id TEXT NOT NULL REFERENCES workflow_stages(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('start','complete')),
    stage_revision INTEGER NOT NULL,
    candidate TEXT NOT NULL DEFAULT '',
    reason TEXT NOT NULL,
    approved_by TEXT NOT NULL CHECK (approved_by = 'director'),
    approved_at TEXT NOT NULL,
    revoked_at TEXT,
    revoked_reason TEXT
  );
  CREATE TABLE workflow_notes (
    workflow_id TEXT NOT NULL REFERENCES workflows(id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    seq INTEGER NOT NULL,
    at TEXT NOT NULL,
    author TEXT NOT NULL,
    author_verified INTEGER NOT NULL DEFAULT 0,
    stage_key TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('update','question','dependency','blocker','proposal','decision','completion','correction')),
    recipient TEXT NOT NULL DEFAULT 'ALL',
    task_key TEXT NOT NULL DEFAULT '',
    evidence TEXT NOT NULL DEFAULT '',
    ref_id TEXT,
    body TEXT NOT NULL,
    source TEXT NOT NULL CHECK (source IN ('interim-log','api')),
    import_id TEXT REFERENCES workflow_imports(id) ON DELETE SET NULL,
    idempotency_key TEXT UNIQUE,
    PRIMARY KEY (workflow_id, id),
    UNIQUE (workflow_id, seq)
  );
  -- History is appended, never rewritten. Rows go only when their workflow is deleted with its project.
  CREATE TRIGGER task_events_append_only BEFORE UPDATE ON task_events BEGIN SELECT RAISE(ABORT, 'task history is append-only'); END;
  CREATE TRIGGER stage_events_append_only BEFORE UPDATE ON stage_events BEGIN SELECT RAISE(ABORT, 'stage history is append-only'); END;
  CREATE TRIGGER workflow_notes_append_only BEFORE UPDATE ON workflow_notes BEGIN SELECT RAISE(ABORT, 'shared log entries are append-only; post a correction'); END;
  CREATE TRIGGER workflow_imports_append_only BEFORE UPDATE ON workflow_imports BEGIN SELECT RAISE(ABORT, 'imports are append-only'); END;
  -- A gate changes once: from approved to revoked, with a reason. Nothing else about it can change.
  CREATE TRIGGER stage_gates_revoke_only BEFORE UPDATE ON stage_gates
    WHEN OLD.revoked_at IS NOT NULL OR NEW.revoked_at IS NULL OR NEW.revoked_reason IS NULL
      OR NEW.id IS NOT OLD.id OR NEW.stage_id IS NOT OLD.stage_id OR NEW.kind IS NOT OLD.kind OR NEW.stage_revision IS NOT OLD.stage_revision
      OR NEW.candidate IS NOT OLD.candidate OR NEW.reason IS NOT OLD.reason OR NEW.approved_by IS NOT OLD.approved_by OR NEW.approved_at IS NOT OLD.approved_at
    BEGIN SELECT RAISE(ABORT, 'a gate can only be revoked, once, with a reason'); END;
  `,
  // 12: Agent communication (M2). A credential is one owner's access to one workflow, kept only as a hash,
  // with an expiry and a revocation. Each agent write is kept against its idempotency key, so a repeated
  // request is answered, not applied twice. A note's resolution and each reader's place are kept beside
  // the append-only log, which is never rewritten. A task can be reassigned by the Director.
  `
  ALTER TABLE workflow_tasks ADD COLUMN assignee_key TEXT;
  CREATE TABLE agent_credentials (
    id TEXT PRIMARY KEY,
    workflow_id TEXT NOT NULL REFERENCES workflows(id) ON DELETE CASCADE,
    owner_key TEXT NOT NULL,
    label TEXT NOT NULL,
    mode TEXT NOT NULL CHECK (mode IN ('managed','manual')),
    token_hash TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    revoked_at TEXT,
    revoked_reason TEXT,
    last_used_at TEXT
  );
  CREATE TABLE agent_requests (
    credential_id TEXT NOT NULL REFERENCES agent_credentials(id) ON DELETE CASCADE,
    idempotency_key TEXT NOT NULL,
    request_hash TEXT NOT NULL,
    response TEXT NOT NULL,
    at TEXT NOT NULL,
    PRIMARY KEY (credential_id, idempotency_key)
  );
  CREATE TABLE note_resolutions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    workflow_id TEXT NOT NULL,
    note_id TEXT NOT NULL,
    at TEXT NOT NULL,
    actor TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('open','resolved')),
    reason TEXT NOT NULL,
    FOREIGN KEY (workflow_id, note_id) REFERENCES workflow_notes(workflow_id, id) ON DELETE CASCADE
  );
  CREATE INDEX note_resolutions_note ON note_resolutions(workflow_id, note_id, id);
  CREATE TRIGGER note_resolutions_append_only BEFORE UPDATE ON note_resolutions BEGIN SELECT RAISE(ABORT, 'resolutions are append-only'); END;
  CREATE TABLE note_cursors (
    workflow_id TEXT NOT NULL REFERENCES workflows(id) ON DELETE CASCADE,
    reader TEXT NOT NULL,
    last_seq INTEGER NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (workflow_id, reader)
  );
  `,
  // 13: Stage orchestration (M3). A session keeps the model its opening event reported and the effort it was
  // given. A run can be a workflow's stage run, whose units are added one Director launch at a time; a unit
  // learns its stage, model, effort, access, starting commit, time limit, the earlier unit it carried on and
  // the credential issued for it. The Director's stage assignments are kept with the revision they approve.
  // Notifications are durable; their content never changes, only when they were read and acknowledged.
  // Desktop deliveries are kept apart from them, append-only. Nothing existing changes meaning.
  `
  ALTER TABLE sessions ADD COLUMN reported_model TEXT;
  ALTER TABLE sessions ADD COLUMN effort TEXT;
  ALTER TABLE runs ADD COLUMN workflow_id TEXT REFERENCES workflows(id) ON DELETE SET NULL;
  ALTER TABLE run_units ADD COLUMN stage_id TEXT REFERENCES workflow_stages(id) ON DELETE SET NULL;
  ALTER TABLE run_units ADD COLUMN stage_assignment_id TEXT;
  ALTER TABLE run_units ADD COLUMN model TEXT;            -- NULL = the run's model
  ALTER TABLE run_units ADD COLUMN effort TEXT;
  ALTER TABLE run_units ADD COLUMN access TEXT NOT NULL DEFAULT 'edit' CHECK (access IN ('edit','read-only'));
  ALTER TABLE run_units ADD COLUMN base_commit TEXT;      -- NULL = the run's
  ALTER TABLE run_units ADD COLUMN max_minutes INTEGER;   -- NULL = the run's limit applies
  ALTER TABLE run_units ADD COLUMN continues_unit TEXT;
  ALTER TABLE run_units ADD COLUMN carried_to TEXT;
  ALTER TABLE run_units ADD COLUMN credential_id TEXT;
  CREATE TABLE stage_assignments (
    id TEXT PRIMARY KEY,
    stage_id TEXT NOT NULL REFERENCES workflow_stages(id) ON DELETE CASCADE,
    stage_revision INTEGER NOT NULL,
    execution TEXT NOT NULL CHECK (execution IN ('managed','manual')),
    access TEXT NOT NULL CHECK (access IN ('edit','read-only')),
    assignment_id TEXT NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
    agent_id TEXT,
    model TEXT,
    effort TEXT,
    files TEXT NOT NULL DEFAULT '[]',
    base_commit TEXT,
    reason TEXT NOT NULL,
    approved_by TEXT NOT NULL CHECK (approved_by = 'director'),
    approved_at TEXT NOT NULL,
    superseded_at TEXT
  );
  CREATE UNIQUE INDEX stage_assignments_one_current ON stage_assignments(stage_id) WHERE superseded_at IS NULL;
  -- An approval is never edited: a new one supersedes it, once.
  CREATE TRIGGER stage_assignments_supersede_only BEFORE UPDATE ON stage_assignments
    WHEN OLD.superseded_at IS NOT NULL OR NEW.superseded_at IS NULL
      OR NEW.id IS NOT OLD.id OR NEW.stage_id IS NOT OLD.stage_id OR NEW.stage_revision IS NOT OLD.stage_revision OR NEW.execution IS NOT OLD.execution
      OR NEW.access IS NOT OLD.access OR NEW.assignment_id IS NOT OLD.assignment_id OR NEW.agent_id IS NOT OLD.agent_id OR NEW.model IS NOT OLD.model
      OR NEW.effort IS NOT OLD.effort OR NEW.files IS NOT OLD.files OR NEW.base_commit IS NOT OLD.base_commit OR NEW.reason IS NOT OLD.reason
      OR NEW.approved_by IS NOT OLD.approved_by OR NEW.approved_at IS NOT OLD.approved_at
    BEGIN SELECT RAISE(ABORT, 'a stage assignment is never edited; approve a new one'); END;
  CREATE TABLE notifications (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    workflow_id TEXT REFERENCES workflows(id) ON DELETE CASCADE,
    dedupe_key TEXT NOT NULL UNIQUE,
    kind TEXT NOT NULL CHECK (kind IN ('permission','session_finished','session_stopped','stage_partial','stage_blocked','stage_completion','stage_check_failed')),
    at TEXT NOT NULL,
    stage_id TEXT,
    stage_key TEXT NOT NULL DEFAULT '',
    owner_key TEXT NOT NULL DEFAULT '',
    stage_revision INTEGER,
    status TEXT NOT NULL DEFAULT '',
    session_id TEXT,
    unit_id TEXT,
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    details TEXT NOT NULL DEFAULT '{}',
    read_at TEXT,
    acknowledged_at TEXT
  );
  CREATE INDEX notifications_by_project ON notifications(project_id, at);
  -- What a notification says is fixed. Read and acknowledged are each set once.
  CREATE TRIGGER notifications_state_only BEFORE UPDATE ON notifications
    WHEN NEW.id IS NOT OLD.id OR NEW.project_id IS NOT OLD.project_id OR NEW.workflow_id IS NOT OLD.workflow_id OR NEW.dedupe_key IS NOT OLD.dedupe_key
      OR NEW.kind IS NOT OLD.kind OR NEW.at IS NOT OLD.at OR NEW.stage_id IS NOT OLD.stage_id OR NEW.stage_key IS NOT OLD.stage_key OR NEW.owner_key IS NOT OLD.owner_key
      OR NEW.stage_revision IS NOT OLD.stage_revision OR NEW.status IS NOT OLD.status OR NEW.session_id IS NOT OLD.session_id OR NEW.unit_id IS NOT OLD.unit_id
      OR NEW.title IS NOT OLD.title OR NEW.body IS NOT OLD.body OR NEW.details IS NOT OLD.details
      OR (OLD.read_at IS NOT NULL AND NEW.read_at IS NOT OLD.read_at) OR (OLD.acknowledged_at IS NOT NULL AND NEW.acknowledged_at IS NOT OLD.acknowledged_at)
    BEGIN SELECT RAISE(ABORT, 'a notification only records when it was read and acknowledged'); END;
  CREATE TABLE notification_deliveries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    notification_id TEXT NOT NULL REFERENCES notifications(id) ON DELETE CASCADE,
    channel TEXT NOT NULL CHECK (channel IN ('desktop')),
    at TEXT NOT NULL,
    outcome TEXT NOT NULL CHECK (outcome IN ('handed-to-os','failed')),
    detail TEXT NOT NULL DEFAULT ''
  );
  CREATE TRIGGER notification_deliveries_append_only BEFORE UPDATE ON notification_deliveries BEGIN SELECT RAISE(ABORT, 'deliveries are append-only'); END;
  CREATE TABLE notification_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    desktop INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL
  );
  `,
];

export function openDb(file: string): DB {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  const version = db.pragma('user_version', { simple: true }) as number;
  for (let i = version; i < MIGRATIONS.length; i++) {
    db.transaction(() => {
      db.exec(MIGRATIONS[i]);
      db.pragma(`user_version = ${i + 1}`);
    })();
  }
  seedConstitution(db);
  seedAgents(db);
  return db;
}

// Insert-only: a rule the user has edited or disabled is never overwritten on restart.
function seedConstitution(db: DB) {
  const insert = db.prepare(
    `INSERT OR IGNORE INTO policies (id, scope, project_id, title, rule, detail, category, enabled, builtin, sort_order, updated_at)
     VALUES (?, 'global', NULL, ?, ?, ?, ?, 1, 1, ?, ?)`,
  );
  const now = new Date().toISOString();
  db.transaction(() => {
    CONSTITUTION.forEach((p, i) => insert.run(p.id, p.title, p.rule, p.detail, p.category, i, now));
  })();
}

// Insert-only for the same reason: an agent the user has edited keeps their version across upgrades.
function seedAgents(db: DB) {
  const insert = db.prepare('INSERT OR IGNORE INTO agents (id, definition, sort_order, updated_at) VALUES (?, ?, ?, ?)');
  const now = new Date().toISOString();
  db.transaction(() => {
    PERMANENT_AGENTS.forEach((a, i) => insert.run(a.id, JSON.stringify(a), i, now));
  })();
}
