// Feature inventory: a list the user maintains per project, seeded from candidates a read-only scan
// finds. Duplicate and obsolete results come from fixed signals only and are always candidates:
// each one names the rule that produced it and the evidence, and none is presented as a finding.
// Files are read as text and matched with patterns. Nothing from the repository is executed.
import { randomUUID } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { dirname, join, posix } from 'node:path';
import type { z } from 'zod';
import type { InventoryInput, InventoryItem, InventoryPatch, InventoryScan } from '../shared/schemas.ts';
import type { DB } from './db.ts';
import { git } from './history.ts';
import { HttpError } from './http.ts';
import { resolveRepoRoot } from './scan.ts';
import * as store from './store.ts';

const now = () => new Date().toISOString();
type Row = Record<string, any>;

const toItem = (r: Row): InventoryItem => ({
  id: r.id, projectId: r.project_id, name: r.name, kind: r.kind, location: r.location, note: r.note, origin: r.origin,
  createdAt: r.created_at, updatedAt: r.updated_at,
});

export function listInventory(db: DB, projectId: string): InventoryItem[] {
  store.getProject(db, projectId);
  return (db.prepare('SELECT * FROM inventory WHERE project_id = ? ORDER BY kind, name COLLATE NOCASE, rowid').all(projectId) as Row[]).map(toItem);
}

const getItem = (db: DB, id: string) => {
  const row = db.prepare('SELECT * FROM inventory WHERE id = ?').get(id) as Row | undefined;
  if (!row) throw new HttpError(404, 'Inventory item not found.');
  return toItem(row);
};

export function createItem(db: DB, projectId: string, input: z.infer<typeof InventoryInput>): InventoryItem {
  store.getProject(db, projectId);
  const id = randomUUID();
  const t = now();
  db.prepare('INSERT INTO inventory (id, project_id, name, kind, location, note, origin, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, projectId, input.name, input.kind, input.location, input.note, input.origin, t, t);
  return getItem(db, id);
}

export function updateItem(db: DB, id: string, patch: z.infer<typeof InventoryPatch>): InventoryItem {
  const c = getItem(db, id);
  db.prepare('UPDATE inventory SET name = ?, kind = ?, location = ?, note = ?, updated_at = ? WHERE id = ?')
    .run(patch.name ?? c.name, patch.kind ?? c.kind, patch.location ?? c.location, patch.note ?? c.note, now(), id);
  return getItem(db, id);
}

export function deleteItem(db: DB, id: string) {
  getItem(db, id);
  db.prepare('DELETE FROM inventory WHERE id = ?').run(id);
}

// ---------- The scan ----------
export const SOURCE = /\.(tsx?|jsx?|mjs|cjs)$/;
export const MAX_FILES = 1500;
export const MAX_BYTES = 300_000;
const RESOLVE = ['', '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '/index.ts', '/index.tsx', '/index.js', '/index.jsx'];
// Files nothing imports by design: tests, configuration, type declarations, scripts run by name, stories.
export const ENTRY_LIKE = /(\.(test|spec|stories|config|d)\.[a-z]+$)|(^|\/)(scripts?|bin|tests?|e2e|__tests__|migrations?)\//;
// Names that only say where a file sits in a folder, so two of them matching means nothing.
export const COMMON_NAMES = new Set(['index', 'types', 'utils', 'util', 'helpers', 'constants', 'config', 'main', 'app', 'styles', 'page', 'layout', 'route', 'schema', 'schemas', 'test', 'setup']);

// Relative import specifiers in the common forms: from './x', import('./x'), require('./x').
export const relativeImports = (src: string): string[] =>
  [...src.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)['"](\.{1,2}\/[^'"]+)['"]/g)].map((m) => m[1]);

// Which scanned files a file's relative imports point at: as written, with each usual extension, as a folder index,
// and ".js" standing for a TypeScript file.
export function importTargets(from: string, specifiers: string[], known: { has(path: string): boolean }): string[] {
  const out: string[] = [];
  for (const spec of specifiers) {
    const target = posix.normalize(posix.join(dirname(from).split('\\').join('/'), spec));
    const tries = [...RESOLVE.map((ext) => target + ext), target.replace(/\.(js|mjs|cjs)$/, '.ts'), target.replace(/\.jsx?$/, '.tsx')];
    const hit = tries.find((p) => known.has(p));
    if (hit) out.push(hit);
  }
  return out;
}

export function scanInventory(db: DB, projectId: string): InventoryScan {
  const project = store.getProject(db, projectId);
  const root = resolveRepoRoot(project.path);
  const tracked = git(root, ['ls-files', '-z'], 32_000_000).split('\0').filter(Boolean);
  const all = tracked.filter((f) => SOURCE.test(f) && !/(^|\/)(node_modules|dist|build|vendor)\//.test(f)).sort();
  const files = all.slice(0, MAX_FILES);
  const text = new Map<string, string>();
  for (const f of files) {
    try {
      const path = join(root, f);
      if (statSync(path).size <= MAX_BYTES) text.set(f, readFileSync(path, 'utf8'));
    } catch {
      // Listed by Git but not readable now: left out of the scan.
    }
  }
  const known = new Set(text.keys());

  // ----- Candidates for the inventory -----
  const candidates: InventoryScan['candidates'] = [];
  for (const c of project.scan?.commands ?? []) candidates.push({ name: `npm run ${c.name}`, kind: 'script', location: 'package.json' });
  const exportsByName = new Map<string, Set<string>>();
  for (const [f, src] of text) {
    const names = new Set<string>();
    for (const m of src.matchAll(/^export\s+(?:default\s+)?(?:async\s+)?(?:function\*?|const|let|class)\s+([A-Za-z_$][\w$]*)/gm)) names.add(m[1]);
    for (const name of names) {
      if (!exportsByName.has(name)) exportsByName.set(name, new Set());
      exportsByName.get(name)!.add(f);
      if (/\.(tsx|jsx)$/.test(f) && /^[A-Z]/.test(name)) candidates.push({ name, kind: /(^|\/)(pages|routes|views|screens)\//.test(f) ? 'page' : 'component', location: f });
    }
    // Route declarations in the common forms: app.get('/x'), router.post("/x"), <Route path="/x">, { path: '/x' }.
    const routes = new Set<string>();
    for (const m of src.matchAll(/\b(?:app|router|server|api)\.(get|post|put|patch|delete)\(\s*['"`](\/[^'"`\s]{0,120})['"`]/g)) routes.add(`${m[1].toUpperCase()} ${m[2]}`);
    for (const m of src.matchAll(/<Route\b[^>]*\bpath=["'{`]+(\/?[^"'`}\s]{1,120})/g)) routes.add(m[1]);
    for (const r of routes) candidates.push({ name: r, kind: 'route', location: f });
  }
  const have = new Set(listInventory(db, projectId).map((i) => `${i.kind}\n${i.name}\n${i.location}`));

  // ----- Duplicate candidates -----
  const duplicates: InventoryScan['duplicates'] = [];
  for (const [name, where] of exportsByName) {
    const real = [...where].filter((f) => !ENTRY_LIKE.test(f));
    if (real.length > 1 && name.length > 3) {
      duplicates.push({ signal: 'same-export', name, files: real.sort(), evidence: `The name "${name}" is exported by ${real.length} files. They may be unrelated things with the same name.` });
    }
  }
  const stem = (f: string) => posix.basename(f).replace(/\.[^.]+$/, '');
  const simple = (s: string) => s.toLowerCase().replace(/[-_. ]/g, '').replace(/(old|new|copy|backup|bak|legacy|deprecated|v?\d+)$/, '');
  const byStem = new Map<string, string[]>();
  for (const f of known) {
    if (ENTRY_LIKE.test(f)) continue;
    const key = simple(stem(f));
    if (key.length < 3 || COMMON_NAMES.has(key)) continue;
    byStem.set(key, [...(byStem.get(key) ?? []), f]);
  }
  for (const [key, group] of byStem) {
    if (group.length > 1) duplicates.push({ signal: 'similar-name', name: key, files: group.sort(), evidence: 'These file names are the same once case, separators and suffixes such as "old", "copy" or a number are ignored.' });
  }

  // ----- Obsolete candidates: source files no other scanned file imports -----
  const imported = new Set<string>();
  for (const [f, src] of text) for (const hit of importTargets(f, relativeImports(src), known)) imported.add(hit);
  // Files named by something other than an import: package.json fields and scripts, and HTML pages.
  let named = '';
  for (const f of ['package.json', ...tracked.filter((t) => /\.html?$/.test(t)).slice(0, 20)]) {
    try { named += readFileSync(join(root, f), 'utf8').slice(0, 200_000); } catch { /* not present */ }
  }
  const obsolete: InventoryScan['obsolete'] = [];
  for (const f of known) {
    if (imported.has(f) || ENTRY_LIKE.test(f) || named.includes(f) || named.includes(f.replace(/\.[^.]+$/, ''))) continue;
    obsolete.push({ signal: 'no-importer', file: f, evidence: `No relative import of this file was found in the ${text.size} source files scanned, and package.json and the HTML pages do not name it. It may be loaded another way.` });
  }

  return {
    scannedFiles: text.size,
    truncated: all.length > files.length,
    candidates: candidates.filter((c) => !have.has(`${c.kind}\n${c.name}\n${c.location}`)).slice(0, 400),
    duplicates: duplicates.sort((a, b) => a.name.localeCompare(b.name)).slice(0, 200),
    obsolete: obsolete.sort((a, b) => a.file.localeCompare(b.file)).slice(0, 200),
  };
}
