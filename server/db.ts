import Database from 'better-sqlite3';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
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
