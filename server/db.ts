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
