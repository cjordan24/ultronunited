// Runs this version's migrations on a COPY of a Mission Control database and reports what changed.
// The given file is only read (through SQLite's backup API, so a WAL file is folded in); every write
// goes to a temporary folder that is removed afterwards.
//   npx tsx scripts/migration-copy-check.ts <path to mission-control.db>
import Database from 'better-sqlite3';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../server/db.ts';

const source = process.argv[2];
if (!source) { console.error('Usage: npx tsx scripts/migration-copy-check.ts <database file>'); process.exit(2); }
const dir = mkdtempSync(join(tmpdir(), 'mc-migration-'));
const copy = join(dir, 'copy.db');
try {
  const src = new Database(source, { readonly: true, fileMustExist: true });
  await src.backup(copy);
  src.close();
  const before = new Database(copy, { readonly: true });
  const tables = (db: Database.Database) => (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as { name: string }[]).map((r) => r.name);
  const counts = (db: Database.Database, names: string[]) => Object.fromEntries(names.map((t) => [t, (db.prepare(`SELECT COUNT(*) AS n FROM "${t}"`).get() as { n: number }).n]));
  const oldTables = tables(before);
  const v0 = before.pragma('user_version', { simple: true });
  const c0 = counts(before, oldTables);
  before.close();

  const db = openDb(copy);
  const v1 = db.pragma('user_version', { simple: true });
  const c1 = counts(db, oldTables);
  const added = tables(db).filter((t) => !oldTables.includes(t));
  const integrity = db.pragma('integrity_check', { simple: true });
  const foreignKeys = db.pragma('foreign_key_check') as unknown[];
  db.close();

  const changed = oldTables.filter((t) => c0[t] !== c1[t]);
  console.log(`schema version ${v0} -> ${v1}`);
  console.log(`tables added: ${added.join(', ') || 'none'}`);
  console.log(`existing tables whose row count changed: ${changed.map((t) => `${t} ${c0[t]} -> ${c1[t]}`).join(', ') || 'none'}`);
  console.log(`integrity_check: ${integrity}; foreign key problems: ${foreignKeys.length}`);
  if (integrity !== 'ok' || foreignKeys.length) process.exitCode = 1;
} finally {
  rmSync(dir, { recursive: true, force: true });
}
