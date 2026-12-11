// Previews the import of the United checklists and shared log, without registering any project and
// without writing anything: the preview runs against an in-memory database and an empty throwaway Git
// repository. The files are only read.
//   npx tsx scripts/import-preview.ts <checklist folder> [shared log file]
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { openDb } from '../server/db.ts';
import * as store from '../server/store.ts';
import { previewImport } from '../server/tasks.ts';

const [folder, log] = process.argv.slice(2);
if (!folder) { console.error('Usage: npx tsx scripts/import-preview.ts <checklist folder> [shared log file]'); process.exit(2); }
const files = readdirSync(folder).filter((n) => n.endsWith('.md')).sort().map((name) => ({ name, content: readFileSync(join(folder, name), 'utf8') }));
if (log) files.push({ name: basename(log), content: readFileSync(log, 'utf8') });

const repo = mkdtempSync(join(tmpdir(), 'mc-preview-'));
try {
  execFileSync('git', ['init', '-q', repo]);
  const db = openDb(':memory:');
  const project = store.createProject(db, { name: 'Preview', path: repo });
  const p = previewImport(db, project.id, { template: 'united', files });
  console.log(`files: ${p.files.map((f) => `${f.name} (${f.role}${f.owner ? ` ${f.owner}` : ''}, ${f.sha256.slice(0, 12)})`).join(', ')}`);
  console.log(`tasks: ${p.counts.tasks} (${Object.entries(p.counts.byStage).map(([k, v]) => `${k} ${v}`).join(', ')}); checked: ${p.counts.checked}; log entries: ${p.counts.notes}`);
  console.log(`changes: ${p.changes.length}; conflicts: ${p.conflicts.length}; warnings: ${p.warnings.length}; errors: ${p.errors.length}`);
  for (const c of p.changes) console.log(`  change ${c.ref}: ${c.what} ${c.from} -> ${c.to} (${c.note})`);
  for (const [label, list] of [['error', p.errors], ['conflict', p.conflicts], ['warning', p.warnings]] as const) {
    for (const i of list) console.log(`  ${label} ${i.file}${i.line ? `:${i.line}` : ''} ${i.ref}: ${i.message}`);
  }
  console.log(`preview hash: ${p.previewHash}`);
  db.close();
  if (p.errors.length) process.exitCode = 1;
} finally {
  rmSync(repo, { recursive: true, force: true });
}
