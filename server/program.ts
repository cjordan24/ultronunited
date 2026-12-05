// Program intelligence, part one: what a connected program is made of. A read-only, incremental scan
// turns its source into modules, functions, screens and services; the user's own sheets sit beside
// them in the same rows and a refresh never touches those.
//
// Files are read as text and matched with patterns. Nothing from the repository is executed, and
// nothing is written to it. Everything the scan finds is a candidate description: where a pattern can
// miss something (controls built from computed text, routes registered some other way) the sheet says so.
import { randomUUID } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { z } from 'zod';
import type { NodeInput, ProgramGraph, ProgramNode, RefreshResult, SheetPatch } from '../shared/schemas.ts';
import type { DB } from './db.ts';
import { git } from './history.ts';
import { HttpError } from './http.ts';
import { COMMON_NAMES, importTargets, MAX_BYTES, MAX_FILES, relativeImports, SOURCE } from './inventory.ts';
import { resolveRepoRoot } from './scan.ts';
import * as store from './store.ts';

type Row = Record<string, any>;
const now = () => new Date().toISOString();
const SKIP = /(^|\/)(node_modules|dist|build|vendor|coverage|\.next|\.git)\//;
const GENERATED = /\.(generated|min|bundle)\.[a-z]+$/;
export const isTestFile = (path: string) => /\.(test|spec)\.[a-z]+$/.test(path) || /(^|\/)(tests?|__tests__|e2e)\//.test(path);
const UI_DIR = /(^|\/)(pages?|panels?|views?|screens?|components?|workspaces?|shell|ui|widgets?)\//;
const SERVICE_DIR = /(^|\/)(services?|server|api|backend)\//;

// ---------- Reading one file ----------
interface Symbol { name: string; kind: 'function' | 'class' | 'const'; note: string }
export interface Parsed { imports: string[]; symbols: Symbol[]; controls: string[]; routes: string[]; calls: string[]; summary: string }

const clean = (s: string, max: number) => s.replace(/\s+/g, ' ').trim().slice(0, max);
const commentText = (raw: string[]) => raw.map((l) => l.replace(/^\s*(\/\*\*?|\*\/|\*|\/\/+)\s?/, '').replace(/\*\/\s*$/, '')).join(' ');
const NOT_A_PURPOSE = /^(eslint|@ts-|prettier|copyright|license|use strict|<reference)/i;

// The comment at the top of a file: what its author said it is for.
function leadingComment(lines: string[]): string {
  let i = 0;
  if (lines[0]?.startsWith('#!')) i++;
  while (i < lines.length && !lines[i].trim()) i++;
  const out: string[] = [];
  if (lines[i]?.trim().startsWith('/*')) {
    for (; i < lines.length; i++) { out.push(lines[i]); if (lines[i].includes('*/')) break; }
  } else {
    for (; i < lines.length && lines[i].trim().startsWith('//'); i++) out.push(lines[i]);
  }
  const text = clean(commentText(out), 600);
  if (!text || NOT_A_PURPOSE.test(text)) return '';
  const sentences = text.match(/^(.{40,}?[.!?])(\s|$)/); // two sentences if the first is short, otherwise one
  const first = sentences ? sentences[1] : text;
  const second = first.length < 90 ? text.slice(first.length).trim().match(/^(.{20,}?[.!?])(\s|$)/)?.[1] ?? '' : '';
  return clean(`${first} ${second}`, 320);
}

// The comment lines directly above line `at`, which describe the symbol declared there.
function noteAbove(lines: string[], at: number): string {
  const out: string[] = [];
  for (let i = at - 1; i >= 0 && out.length < 4; i--) {
    const t = lines[i].trim();
    if (t.startsWith('//') || t.startsWith('*') || t.startsWith('/**') || t.endsWith('*/')) out.unshift(lines[i]); else break;
  }
  return clean(commentText(out), 200);
}

const LABEL = /^[^${}<>]{2,60}$/;
export function parseSource(path: string, src: string): Parsed {
  const lines = src.split('\n');
  const symbols: Symbol[] = [];
  const seen = new Set<string>();
  const add = (name: string, kind: Symbol['kind'], at: number) => { if (!seen.has(name) && symbols.length < 24) { seen.add(name); symbols.push({ name, kind, note: noteAbove(lines, at) }); } };
  lines.forEach((line, i) => {
    const m = /^export\s+(?:default\s+)?(?:async\s+)?(function\*?|const|let|class)\s+([A-Za-z_$][\w$]*)/.exec(line);
    if (m) add(m[2], m[1].startsWith('function') ? 'function' : m[1] === 'class' ? 'class' : 'const', i);
    const c = /^(?:module\.)?exports\.([A-Za-z_$][\w$]*)\s*=/.exec(line);
    if (c) add(c[1], 'function', i);
  });
  for (const m of src.matchAll(/^module\.exports\s*=\s*\{([^}]{0,600})\}/gm)) for (const n of m[1].split(',')) { const name = n.split(':')[0].trim(); if (/^[A-Za-z_$][\w$]*$/.test(name)) add(name, 'function', 0); }

  // Controls: the visible names of buttons, menu entries, labelled inputs and headings, where the source states them as plain text.
  const controls = new Set<string>();
  const take = (s: string | undefined) => { const t = s && clean(s, 60); if (t && LABEL.test(t) && /[A-Za-z]/.test(t) && controls.size < 40) controls.add(t); };
  for (const m of src.matchAll(/\baria-label\s*[=:]\s*["'`]([^"'`\n]{2,60})["'`]/g)) take(m[1]);
  for (const m of src.matchAll(/\b(?:label|title|placeholder)\s*=\s*"([^"\n]{2,60})"/g)) take(m[1]);
  for (const m of src.matchAll(/<(?:button|a|summary|option|label|h[1-3]|th)\b[^>]*>\s*([A-Za-z][^<>{}\n]{1,58}?)\s*</g)) take(m[1]);
  for (const m of src.matchAll(/\bbtn\(\s*['"`]([^'"`${}\n]{2,50})['"`]/g)) take(m[1]);
  for (const m of src.matchAll(/\bh\(\s*['"](?:button|summary|a|label|h[1-3])['"][^)]{0,200}?,\s*['"`]([^'"`${}\n]{2,50})['"`]\s*\)/g)) take(m[1]);

  // Routes a server declares: app.get('/x'), and a table of ['GET', /^\/x$/, handler] or ['GET', new RegExp(`^/x$`), handler].
  const routes = new Set<string>();
  for (const m of src.matchAll(/\b(?:app|router|server|api)\.(get|post|put|patch|delete)\(\s*['"`](\/[^'"`\s]{0,120})['"`]/g)) routes.add(`${m[1].toUpperCase()} ${m[2]}`);
  for (const m of src.matchAll(/\[\s*'(GET|POST|PUT|PATCH|DELETE)'\s*,\s*(?:\/\^?((?:\\.|[^\\/\n]){1,140}?)\$?\/(?![*/])|new RegExp\(\s*[`'"]\^?([^`'"\n]{1,140}?)\$?[`'"])/g)) {
    const p = (m[2] ?? m[3]).replace(/\\\//g, '/').replace(/\$\{\w+\}/g, ':id').replace(/\(\[[^)]*\)/g, ':x').replace(/\\\./g, '.');
    if (routes.size < 80) routes.add(`${m[1]} ${p}`);
  }

  // Endpoints the file requests, so two files fetching the same one can be seen.
  const calls = new Set<string>();
  for (const m of src.matchAll(/\b(?:get|api|fetch)\s*(?:<[^>()]*>)?\(\s*(?:['"](?:GET|POST|PUT|PATCH|DELETE)['"]\s*,\s*)?[`'"](\/[\w\-/.:${}]*)/g)) {
    if (calls.size < 40) calls.add(m[1].replace(/\$\{[^}]*\}/g, ':x').replace(/\/+$/, '') || '/');
  }
  return { imports: [...new Set(relativeImports(src))].slice(0, 80), symbols, controls: [...controls], routes: [...routes], calls: [...calls], summary: leadingComment(lines) };
}

// ---------- Modules and nodes ----------
// A module is a folder, at most two levels deep. The rule is fixed, so a module's address never changes when files are added.
export const moduleKeyOf = (path: string) => `module:${path.split('/').slice(0, -1).slice(0, 2).join('/') || '.'}`;
const stemOf = (path: string) => basename(path).replace(/\.[^.]+$/, '');
const normal = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

interface Spec { key: string; kind: ProgramNode['kind']; name: string; module: string; files: string[]; surface: string[]; lines: number; purpose: string }

function specsFor(path: string, p: Parsed, lines: number): Spec[] {
  if (isTestFile(path)) return [];
  const module = moduleKeyOf(path);
  const out: Spec[] = [];
  const component = p.symbols.find((s) => /\.(tsx|jsx)$/.test(path) && /^[A-Z]/.test(s.name));
  if (p.controls.length > 0 || component || UI_DIR.test(path)) {
    out.push({ key: `ui:${path}`, kind: 'ui', name: component?.name ?? stemOf(path), module, files: [path], surface: p.controls, lines, purpose: p.summary });
  }
  if (p.routes.length > 0 || (SERVICE_DIR.test(path) && p.symbols.length > 0)) {
    out.push({ key: `service:${path}`, kind: 'service', name: stemOf(path), module, files: [path], surface: p.routes.length ? p.routes : p.symbols.map((s) => s.name).slice(0, 12), lines, purpose: p.summary });
  }
  for (const s of p.symbols) out.push({ key: `fn:${path}#${s.name}`, kind: 'function', name: s.name, module, files: [path], surface: [], lines: 0, purpose: s.note || (p.symbols.length === 1 ? p.summary : '') });
  return out;
}

const toNode = (r: Row): ProgramNode => ({
  id: r.id, projectId: r.project_id, key: r.key, kind: r.external ? 'external' : r.kind, name: r.name, module: r.module, files: JSON.parse(r.files), surface: JSON.parse(r.surface),
  origin: r.origin, present: !!r.present, link: r.link, interfaces: JSON.parse(r.interfaces), region: r.region ? JSON.parse(r.region) : null, status: r.status, evidence: r.evidence, verifiedAt: r.verified_at, derivedPurpose: r.derived_purpose, purpose: r.purpose,
  desired: r.desired, priority: r.priority, issues: (JSON.parse(r.issues) as string[]).map((text) => ({ text, source: 'user' as const })), improvements: JSON.parse(r.improvements),
  tests: [], dependsOn: [], usedBy: [], lines: r.lines, updatedAt: r.updated_at,
});

const userContent = (r: Row) => r.purpose || r.desired || r.priority || r.status === 'verified' || r.issues !== '[]' || r.improvements !== '[]';

// ---------- Refresh ----------
const listSource = (root: string): string[] => {
  const all = git(root, ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], 32_000_000).split('\0').filter(Boolean);
  // A path with a control character could break out of the line it is written on in a prompt, so such a file is left out.
  return [...new Set(all)].filter((f) => SOURCE.test(f) && !SKIP.test(f) && !GENERATED.test(f) && !/[\u0000-\u001f\u007f]/.test(f)).sort();
};

// Reads only the files whose size or modification time differ from the last scan, then rebuilds the nodes those files
// (and the modules around them) give. A file that did not change costs one stat call.
export function refreshProgram(db: DB, projectId: string): RefreshResult {
  const project = store.getProject(db, projectId);
  const root = resolveRepoRoot(project.path);
  const listed = listSource(root);
  const files = listed.slice(0, MAX_FILES);
  const have = new Map((db.prepare('SELECT path, fingerprint FROM program_files WHERE project_id = ?').all(projectId) as Row[]).map((r) => [r.path, r.fingerprint as string]));
  const upsert = db.prepare('INSERT INTO program_files (project_id, path, fingerprint, lines, parsed) VALUES (?, ?, ?, ?, ?) ON CONFLICT(project_id, path) DO UPDATE SET fingerprint = excluded.fingerprint, lines = excluded.lines, parsed = excluded.parsed');
  const result: RefreshResult = { read: 0, reused: 0, added: 0, changed: 0, removed: 0, total: files.length, truncated: listed.length > files.length, changedFiles: [] };
  const touched = new Set<string>();

  db.transaction(() => {
    for (const f of files) {
      let print: string;
      try {
        const st = lstatSync(join(root, f)); // a link is never followed out of the repository
        if (!st.isFile()) continue;
        print = `${st.size}:${Math.round(st.mtimeMs)}`;
        if (have.get(f) === print) { result.reused++; continue; }
        if (st.size > MAX_BYTES) { upsert.run(projectId, f, print, 0, JSON.stringify({ imports: [], symbols: [], controls: [], routes: [], calls: [], summary: '' })); touched.add(f); continue; }
        const src = readFileSync(join(root, f), 'utf8');
        upsert.run(projectId, f, print, src.split('\n').length, JSON.stringify(parseSource(f, src)));
      } catch {
        continue; // listed by Git but not readable now
      }
      result.read++;
      if (have.has(f)) result.changed++; else result.added++;
      touched.add(f);
      if (result.changedFiles.length < 200) result.changedFiles.push(f);
    }
    const now_ = new Set(files);
    for (const path of have.keys()) {
      if (now_.has(path)) continue;
      db.prepare('DELETE FROM program_files WHERE project_id = ? AND path = ?').run(projectId, path);
      result.removed++; touched.add(path);
      if (result.changedFiles.length < 200) result.changedFiles.push(path);
    }
    const built = (db.prepare('SELECT COUNT(*) AS n FROM program_nodes WHERE project_id = ? AND origin = ?').get(projectId, 'scan') as Row).n;
    if (touched.size > 0 || built === 0) rebuildNodes(db, projectId, touched);
    const head = git(root, ['rev-parse', '--short', 'HEAD']).trim() || null;
    db.prepare('INSERT INTO program_meta (project_id, scanned_at, head, truncated) VALUES (?, ?, ?, ?) ON CONFLICT(project_id) DO UPDATE SET scanned_at = excluded.scanned_at, head = excluded.head, truncated = excluded.truncated')
      .run(projectId, now(), head, result.truncated ? 1 : 0);
  })();
  return result;
}

function rebuildNodes(db: DB, projectId: string, touched: Set<string>) {
  const t = now();
  const rows = db.prepare('SELECT path, lines, parsed FROM program_files WHERE project_id = ? ORDER BY path').all(projectId) as Row[];
  const specs = new Map<string, Spec>();
  const byModule = new Map<string, { files: string[]; lines: number; summary: string }>();
  for (const r of rows) {
    const parsed: Parsed = JSON.parse(r.parsed);
    for (const s of specsFor(r.path, parsed, r.lines)) specs.set(s.key, s);
    const key = moduleKeyOf(r.path);
    const m = byModule.get(key) ?? byModule.set(key, { files: [], lines: 0, summary: '' }).get(key)!;
    m.files.push(r.path); m.lines += r.lines;
    if (!m.summary && parsed.summary && !isTestFile(r.path)) m.summary = `${r.path}: ${parsed.summary}`;
  }
  for (const [key, m] of byModule) {
    const name = key.slice('module:'.length);
    specs.set(key, { key, kind: 'module', name, module: '', files: m.files.slice(0, 300), surface: [], lines: m.lines,
      purpose: `${m.files.length} source file${m.files.length === 1 ? '' : 's'}${m.summary ? `. First comment found, in ${m.summary}` : '. No file here opens with a comment.'}` });
  }

  const existing = new Map((db.prepare("SELECT * FROM program_nodes WHERE project_id = ? AND origin = 'scan'").all(projectId) as Row[]).map((r) => [r.key as string, r]));
  const insert = db.prepare(`INSERT INTO program_nodes (id, project_id, key, kind, name, module, files, surface, origin, present, lines, derived_purpose, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'scan', 1, ?, ?, ?, ?)`);
  const update = db.prepare('UPDATE program_nodes SET kind = ?, name = ?, module = ?, files = ?, surface = ?, lines = ?, derived_purpose = ?, present = 1, updated_at = ? WHERE id = ?');
  const stale = db.prepare("UPDATE program_nodes SET status = 'untested', evidence = ?, verified_at = NULL, updated_at = ? WHERE id = ?");
  for (const s of specs.values()) {
    const old = existing.get(s.key);
    const files = JSON.stringify(s.files);
    if (!old) { insert.run(randomUUID(), projectId, s.key, s.kind, s.name, s.module, files, JSON.stringify(s.surface), s.lines, s.purpose, t, t); continue; }
    const same = old.present && old.name === s.name && old.files === files && old.surface === JSON.stringify(s.surface) && old.derived_purpose === s.purpose && old.lines === s.lines;
    if (!same) update.run(s.kind, s.name, s.module, files, JSON.stringify(s.surface), s.lines, s.purpose, t, old.id);
    // A verified node whose source changed is no longer verified: the evidence was about the earlier code.
    if (old.status === 'verified' && s.kind !== 'module' && s.files.some((f) => touched.has(f))) stale.run(`Was verified${old.verified_at ? ` on ${old.verified_at.slice(0, 10)}` : ''}; its source has changed since. ${old.evidence}`.slice(0, 500), t, old.id);
  }
  for (const [key, old] of existing) {
    if (specs.has(key)) continue;
    if (userContent(old)) db.prepare('UPDATE program_nodes SET present = 0, updated_at = ? WHERE id = ?').run(t, old.id);
    else db.prepare('DELETE FROM program_nodes WHERE id = ?').run(old.id);
  }
}

// ---------- Reading the graph ----------
export function getGraph(db: DB, projectId: string): ProgramGraph {
  store.getProject(db, projectId);
  const meta = db.prepare('SELECT * FROM program_meta WHERE project_id = ?').get(projectId) as Row | undefined;
  const nodes = (db.prepare('SELECT * FROM program_nodes WHERE project_id = ? ORDER BY kind = \'module\' DESC, name COLLATE NOCASE, rowid').all(projectId) as Row[]).map(toNode);
  const files = db.prepare('SELECT path, parsed FROM program_files WHERE project_id = ?').all(projectId) as Row[];
  const known = new Set(files.map((f) => f.path as string));
  const imports = new Map<string, string[]>();
  for (const f of files) imports.set(f.path, importTargets(f.path, (JSON.parse(f.parsed) as Parsed).imports, known));

  // Files that import each file, and module to module edges from those imports. Nothing is inferred beyond the import itself.
  const importers = new Map<string, string[]>();
  const edge = new Map<string, { from: string; to: string; weight: number; evidence: string }>();
  for (const [from, targets] of imports) {
    for (const to of targets) {
      importers.set(to, [...(importers.get(to) ?? []), from]);
      const a = moduleKeyOf(from);
      const b = moduleKeyOf(to);
      if (a === b) continue;
      const e = edge.get(`${a}>${b}`) ?? edge.set(`${a}>${b}`, { from: a, to: b, weight: 0, evidence: `${from} imports ${to}` }).get(`${a}>${b}`)!;
      e.weight++;
    }
  }
  const edges = [...edge.values()].sort((x, y) => y.weight - x.weight || x.from.localeCompare(y.from));

  const tests = files.map((f) => f.path as string).filter(isTestFile);
  const testStems = tests.map((t) => ({ t, n: normal(stemOf(t).replace(/\.(test|spec)$/, '')) }));
  const testsFor = (paths: string[]) => {
    const found = new Map<string, 'import' | 'name'>();
    for (const p of paths) {
      for (const imp of importers.get(p) ?? []) if (isTestFile(imp)) found.set(imp, 'import');
      const n = normal(stemOf(p));
      if (n.length >= 3 && !COMMON_NAMES.has(n)) for (const s of testStems) if (!found.has(s.t) && s.n.includes(n)) found.set(s.t, 'name');
    }
    return [...found].slice(0, 12).map(([file, by]) => ({ file, by }));
  };
  const bugs = (db.prepare("SELECT title, body FROM records WHERE project_id = ? AND kind = 'bug'").all(projectId) as Row[]).map((r) => `${r.title} ${r.body}`);

  for (const n of nodes) {
    const here = new Set(n.files);
    if (n.kind === 'module') {
      n.dependsOn = edges.filter((e) => e.from === n.key).map((e) => e.to);
      n.usedBy = edges.filter((e) => e.to === n.key).map((e) => e.from);
    } else {
      n.dependsOn = [...new Set(n.files.flatMap((f) => imports.get(f) ?? []))].filter((f) => !here.has(f)).slice(0, 12);
      n.usedBy = [...new Set(n.files.flatMap((f) => importers.get(f) ?? []))].filter((f) => !here.has(f)).slice(0, 12);
    }
    n.tests = n.kind === 'module' && n.files.every((f) => isTestFile(f)) ? [] : testsFor(n.files);
    for (const b of bugs) if (n.kind !== 'module' && n.files.some((f) => b.includes(f)) && n.issues.length < 30) n.issues.push({ text: b.slice(0, 200), source: 'record' });
  }
  return { projectId, scannedAt: meta?.scanned_at ?? null, head: meta?.head ?? null, files: files.length, truncated: !!meta?.truncated, nodes, edges };
}

// ---------- Sheets ----------
const nodeRow = (db: DB, id: string): Row => {
  const row = db.prepare('SELECT * FROM program_nodes WHERE id = ?').get(id) as Row | undefined;
  if (!row) throw new HttpError(404, 'Node not found.');
  return row;
};
export const getNode = (db: DB, id: string): ProgramNode => toNode(nodeRow(db, id));

export function updateSheet(db: DB, id: string, patch: z.infer<typeof SheetPatch>): ProgramNode {
  const row = nodeRow(db, id);
  const mine = row.origin === 'user';
  if ((patch.name !== undefined || patch.files !== undefined) && !mine) throw new HttpError(400, 'The name and files of something found in the source come from the source. Only a planned node can be renamed or given other files.');
  const status = patch.status ?? row.status;
  if (patch.status === 'planned' && !mine) throw new HttpError(400, 'Something found in the source cannot be marked planned.');
  if (patch.status === 'verified' && !(patch.evidence ?? '').trim()) throw new HttpError(400, 'Say what shows it works (a test run, a check you made) before marking it verified.');
  if (patch.status === 'untested' && row.status === 'planned' && mine && JSON.parse(row.files).length === 0) throw new HttpError(400, 'A planned node with no files has nothing to be untested yet.');
  if (patch.region && !row.region) throw new HttpError(400, 'Only a pin on a screen has a region.');
  const t = now();
  const verified = status === 'verified' && row.status !== 'verified';
  db.prepare(`UPDATE program_nodes SET name = ?, files = ?, purpose = ?, desired = ?, priority = ?, issues = ?, improvements = ?, status = ?, evidence = ?, verified_at = ?, updated_at = ?, link = ?, interfaces = ?, region = ? WHERE id = ?`)
    .run(patch.name ?? row.name, JSON.stringify(patch.files ?? JSON.parse(row.files)), patch.purpose ?? row.purpose, patch.desired ?? row.desired, patch.priority ?? row.priority,
      JSON.stringify(patch.issues ?? JSON.parse(row.issues)), JSON.stringify(patch.improvements ?? JSON.parse(row.improvements)), status,
      status === 'verified' ? (patch.evidence ?? row.evidence) : patch.status ? '' : row.evidence, verified ? t : status === 'verified' ? row.verified_at : null, t, patch.link ?? row.link, JSON.stringify(patch.interfaces ?? JSON.parse(row.interfaces)), patch.region ? JSON.stringify(patch.region) : row.region, id);
  return getNode(db, id);
}

export function createNode(db: DB, projectId: string, input: z.infer<typeof NodeInput>): ProgramNode {
  store.getProject(db, projectId);
  const id = randomUUID();
  const t = now();
  // Another program is not planned, and not in the source: it exists, and nothing here can check it, so it is untested.
  const external = input.kind === 'external';
  // A pin marks something that is already on a screen, so it is not planned: it is untested until something checks it.
  const pin = !!input.region;
  if (pin && input.kind !== 'ui') throw new HttpError(400, 'A pin on a screen is a screen item.');
  db.prepare(`INSERT INTO program_nodes (id, project_id, key, kind, name, module, files, origin, status, purpose, desired, priority, external, link, interfaces, region, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'user', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(id, projectId, `${external ? 'external' : pin ? 'pin' : 'planned'}:${id.slice(0, 8)}`, external ? 'service' : input.kind, input.name, external ? '' : input.module, JSON.stringify(input.files), external || pin ? 'untested' : 'planned',
      input.purpose, input.desired, input.priority, external ? 1 : 0, input.link, JSON.stringify(input.interfaces), input.region ? JSON.stringify(input.region) : '', t, t);
  return getNode(db, id);
}

export function deleteNode(db: DB, id: string) {
  const row = nodeRow(db, id);
  if (row.origin !== 'user') throw new HttpError(400, 'Something found in the source cannot be deleted here. It goes when its source does.');
  const used = (db.prepare("SELECT title FROM program_proposals WHERE project_id = ? AND status NOT IN ('rejected','implemented') AND targets LIKE ?").get(row.project_id, `%${row.key}%`) as Row | undefined);
  if (used) throw new HttpError(409, `The proposal "${used.title}" still names this node. Reject or change it first.`);
  db.prepare('DELETE FROM program_nodes WHERE id = ?').run(id);
}

// What a verified change did to the inventory: the nodes the work touched are now verified, with the evidence named.
export function markVerified(db: DB, projectId: string, keys: string[], evidence: string) {
  const t = now();
  for (const key of keys) {
    db.prepare("UPDATE program_nodes SET status = 'verified', evidence = ?, verified_at = ?, updated_at = ? WHERE project_id = ? AND key = ? AND present = 1").run(evidence.slice(0, 500), t, t, projectId, key);
  }
}

// The size and modification time of files now, to compare against later.
export function fingerprintsOf(db: DB, projectId: string, paths: string[]): Record<string, string> {
  const get = db.prepare('SELECT fingerprint FROM program_files WHERE project_id = ? AND path = ?');
  return Object.fromEntries(paths.map((p) => [p, (get.get(projectId, p) as Row | undefined)?.fingerprint ?? 'absent']));
}

export const programFiles = (db: DB, projectId: string) =>
  (db.prepare('SELECT path, lines, parsed FROM program_files WHERE project_id = ? ORDER BY path').all(projectId) as Row[]).map((r) => ({ path: r.path as string, lines: r.lines as number, parsed: JSON.parse(r.parsed) as Parsed }));

// ---------- Which files a pin may belong to ----------
// A pin is the user's eye on a picture; the source is found by words. These are candidates, ranked by how many of the pin's own
// words a file's labels, names or comments hold. Nothing here is a verdict: the user ticks the ones that are right.
const STOP = new Set(['the', 'and', 'for', 'this', 'that', 'with', 'from', 'into', 'button', 'panel', 'bar', 'tab', 'menu', 'new', 'add', 'make', 'move', 'change', 'show']);
export function fileCandidates(db: DB, id: string): { file: string; why: string; score: number }[] {
  const node = getNode(db, id);
  const words = [...new Set(`${node.name} ${node.purpose} ${node.desired}`.toLowerCase().match(/[a-z][a-z0-9]{2,}/g) ?? [])].filter((w) => !STOP.has(w)).slice(0, 16);
  if (words.length === 0) return [];
  const mine = new Set(node.files);
  const out: { file: string; why: string; score: number }[] = [];
  const name = node.name.toLowerCase().replace(/\s+/g, ' ');
  for (const f of programFiles(db, node.projectId)) {
    // Records, copies and generated output name things without being where they are made.
    if (isTestFile(f.path) || mine.has(f.path) || /(^|\/)(audits?|docs?|evidence|history|dist|vendor|originals|screenshots?|logs?)\//.test(f.path)) continue;
    const labels = [...f.parsed.controls, ...f.parsed.symbols.map((s) => s.name)];
    const hits: string[] = [];
    let score = 0;
    // People name a pin by what it says on screen, so a control whose text is the pin's name, or most of it, is the strongest sign.
    const said = f.parsed.controls.find((c) => c.length >= 4 && (name === c.toLowerCase() || name.includes(c.toLowerCase())));
    if (said) { score += 8; hits.push(`says "${said}"`); }
    for (const w of words) {
      const inLabel = labels.find((l) => l.toLowerCase().includes(w));
      if (inLabel) { score += 3; hits.push(`"${inLabel}"`); } else if (f.path.toLowerCase().includes(w)) { score += 2; hits.push(`name has "${w}"`); } else if (f.parsed.summary.toLowerCase().includes(w)) { score += 1; hits.push(`comment has "${w}"`); }
    }
    if (score >= 3) out.push({ file: f.path, why: [...new Set(hits)].slice(0, 3).join(', '), score });
  }
  return out.sort((a, b) => b.score - a.score || a.file.localeCompare(b.file)).slice(0, 6);
}
