// The Historian: read-only Git history, commit comparison, and the long-term record (decisions,
// known bugs, failed approaches). Deterministic throughout; no model call is made here.
//
// Everything Git returns is untrusted data. Commands are run with execFile and a fixed argument
// list, a timeout and an output limit; a ref supplied by the user is validated, then resolved to a
// hash by Git before any other command sees it. Only commands that read are used, so the managed
// repository is left byte-identical.
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { z } from 'zod';
import {
  HISTORY_LIMIT, type ChangedFile, type Commit, type Comparison, type GitHistory, type HistoryRecord, type RecordCandidate,
  type RecordInput, type RecordKind, type RecordPatch,
} from '../shared/schemas.ts';
import type { DB } from './db.ts';
import { HttpError } from './http.ts';
import { scopeFilesOf } from './install.ts';
import { resolveRepoRoot } from './scan.ts';
import * as store from './store.ts';

const now = () => new Date().toISOString();
type Row = Record<string, any>;

// No pager, no external diff or text-conversion program, no file-system monitor, no optional locks:
// nothing configured inside the repository is run, and nothing in it is written.
const SAFE = ['-c', 'core.fsmonitor=false', '-c', 'core.pager=cat', '-c', 'core.quotePath=false', '--no-pager'];

export function git(root: string, args: string[], maxBuffer = 8_000_000): string {
  try {
    return execFileSync('git', [...SAFE, '-C', root, ...args], {
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 10_000, maxBuffer,
      env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' },
    });
  } catch (err: any) {
    if (err?.code === 'ENOBUFS') throw new HttpError(413, 'Git returned more output than Mission Control reads at once.');
    if (err?.code === 'ETIMEDOUT') throw new HttpError(504, 'Git did not answer within 10 seconds.');
    throw new HttpError(400, `Git could not answer: ${String(err?.stderr ?? err?.message ?? '').trim().split('\n')[0].slice(0, 200) || 'unknown error'}`);
  }
}

const rootOf = (db: DB, projectId: string) => resolveRepoRoot(store.getProject(db, projectId).path);

// Turns a user-supplied ref into a full commit hash, or fails. The pattern already excludes a leading
// dash and whitespace; `--end-of-options` makes sure Git cannot read it as an option either.
export function resolveCommit(root: string, ref: string): string {
  if (!/^[A-Za-z0-9][A-Za-z0-9._\/~^-]{0,199}$/.test(ref)) throw new HttpError(400, 'Not a commit, tag or branch name.');
  let out: string;
  try {
    out = git(root, ['rev-parse', '--verify', '--quiet', '--end-of-options', `${ref}^{commit}`]).trim();
  } catch {
    out = '';
  }
  if (!/^[0-9a-f]{40,64}$/.test(out)) throw new HttpError(400, `"${ref}" is not a commit in this repository.`);
  return out;
}

const STATUS: Record<string, ChangedFile['status']> = { A: 'added', M: 'modified', D: 'deleted', R: 'renamed', C: 'copied', T: 'type-changed' };

// Parses `--name-status -z` output: STATUS NUL path NUL, or for a rename or copy STATUS NUL from NUL to NUL.
export function parseNameStatus(raw: string): ChangedFile[] {
  const tokens = raw.split('\0').map((t) => t.replace(/^\n+/, '')).filter((t) => t !== '');
  const files: ChangedFile[] = [];
  for (let i = 0; i < tokens.length && files.length < 2000;) {
    const code = tokens[i++];
    const status = STATUS[code[0]] ?? 'other';
    if (status === 'renamed' || status === 'copied') {
      const from = tokens[i++], path = tokens[i++];
      if (path !== undefined) files.push({ status, path: path.slice(0, 1000), from: from.slice(0, 1000) });
    } else {
      const path = tokens[i++];
      if (path !== undefined) files.push({ status, path: path.slice(0, 1000) });
    }
  }
  return files;
}

// ---------- Reading history ----------
export function readHistory(db: DB, projectId: string): GitHistory {
  const root = rootOf(db, projectId);
  const hasCommits = (() => { try { return git(root, ['rev-parse', '--verify', '--quiet', 'HEAD']).trim() !== ''; } catch { return false; } })();
  const commits: Commit[] = [];
  if (hasCommits) {
    // One record per commit, opened by a record separator; fields are split by a unit separator.
    // -M makes Git report a moved file as a rename instead of a delete and an add.
    const raw = git(root, ['log', '-n', String(HISTORY_LIMIT), '-M', '--name-status', '-z', '--format=%x1e%H%x1f%aI%x1f%an%x1f%s%x1f', 'HEAD', '--'], 64_000_000);
    for (const record of raw.split('\x1e')) {
      const [hash, authoredAt, author, subject, files] = record.split('\x1f');
      if (!/^[0-9a-f]{40,64}$/.test(hash ?? '') || files === undefined) continue; // a message carrying its own separators yields a malformed record: dropped
      commits.push({ hash, authoredAt: authoredAt.slice(0, 40), author: author.slice(0, 200), subject: subject.slice(0, 500), files: parseNameStatus(files) });
    }
  }
  db.transaction(() => {
    db.prepare('DELETE FROM commits WHERE project_id = ?').run(projectId);
    const insert = db.prepare('INSERT OR IGNORE INTO commits (project_id, hash, position, authored_at, author, subject, files) VALUES (?, ?, ?, ?, ?, ?, ?)');
    commits.forEach((c, i) => insert.run(projectId, c.hash, i, c.authoredAt, c.author, c.subject, JSON.stringify(c.files)));
    db.prepare('UPDATE projects SET history_read_at = ? WHERE id = ?').run(now(), projectId);
  })();
  return getHistory(db, projectId);
}

// What was stored by the last read, plus the tags as they are now (tags are cheap to list and are not stored).
export function getHistory(db: DB, projectId: string): GitHistory {
  const project = store.getProject(db, projectId);
  const readAt = (db.prepare('SELECT history_read_at FROM projects WHERE id = ?').get(projectId) as Row).history_read_at as string | null;
  const commits = (db.prepare('SELECT * FROM commits WHERE project_id = ? ORDER BY position').all(projectId) as Row[])
    .map((r): Commit => ({ hash: r.hash, authoredAt: r.authored_at, author: r.author, subject: r.subject, files: JSON.parse(r.files) }));
  let tags: GitHistory['tags'] = [];
  if (readAt) {
    try {
      tags = git(resolveRepoRoot(project.path), ['for-each-ref', '--count=200', '--sort=-creatordate', '--format=%(refname:short)%1f%(*objectname)%1f%(objectname)', 'refs/tags'])
        .split('\n').filter(Boolean).map((line) => { const [name, peeled, direct] = line.split('\x1f'); return { name: name.slice(0, 200), hash: peeled || direct }; })
        .filter((t) => /^[0-9a-f]{40,64}$/.test(t.hash ?? ''));
      // Newest release first, by where each tag's commit sits in the history that was read. Git's own
      // date order is kept for tags outside it, and cannot separate two tags made in the same second.
      const position = new Map(commits.map((c, i) => [c.hash, i]));
      tags = tags.map((t, i) => ({ t, i })).sort((x, y) => (position.get(x.t.hash) ?? Infinity) - (position.get(y.t.hash) ?? Infinity) || x.i - y.i).map((x) => x.t);
    } catch {
      tags = []; // the repository has moved or is unreadable; the stored commits are still shown
    }
  }
  return { readAt, limit: HISTORY_LIMIT, commits, tags };
}

// The diff of one commit, read when asked for and returned as text. Never stored.
export function commitDiff(db: DB, projectId: string, ref: string): { hash: string; text: string; truncated: boolean } {
  const root = rootOf(db, projectId);
  const hash = resolveCommit(root, ref);
  const LIMIT = 200_000;
  let text: string;
  try {
    text = git(root, ['show', '--no-ext-diff', '--no-textconv', '--no-color', '-M', '--stat', '--patch', '--format=', hash, '--'], 4_000_000);
  } catch (err) {
    if (!(err instanceof HttpError) || err.status !== 413) throw err;
    text = git(root, ['show', '--no-ext-diff', '--no-textconv', '--no-color', '-M', '--stat', '--format=', hash, '--']) + '\n(The full diff is larger than Mission Control reads at once; only the summary is shown.)\n';
  }
  return { hash, text: text.slice(0, LIMIT), truncated: text.length > LIMIT };
}

// ---------- Comparing two commits or releases ----------
export function compare(db: DB, projectId: string, fromRef: string, toRef: string): Comparison {
  const root = rootOf(db, projectId);
  const from = resolveCommit(root, fromRef), to = resolveCommit(root, toRef);
  const files = parseNameStatus(git(root, ['diff', '--no-ext-diff', '--no-textconv', '-M', '--name-status', '-z', from, to, '--'], 32_000_000));

  // --numstat -z: "added TAB removed TAB path NUL", or for a rename "added TAB removed TAB NUL from NUL to NUL". Binary files report "-".
  const counts = new Map<string, { added: number | null; removed: number | null }>();
  const tokens = git(root, ['diff', '--no-ext-diff', '--no-textconv', '-M', '--numstat', '-z', from, to, '--'], 32_000_000).split('\0');
  for (let i = 0; i < tokens.length; i++) {
    const m = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/.exec(tokens[i]);
    if (!m) continue;
    let path = m[3];
    if (path === '') { path = tokens[i + 2] ?? ''; i += 2; }
    counts.set(path, { added: m[1] === '-' ? null : Number(m[1]), removed: m[2] === '-' ? null : Number(m[2]) });
  }

  const touched = new Set(files.flatMap((f) => (f.from ? [f.path, f.from] : [f.path])));
  const under = (file: string, scope: string) => { const s = scope.replace(/^\.\//, '').replace(/\/+$/, ''); return s !== '' && (file === s || file.startsWith(`${s}/`)); };
  const missions = store.listAssignments(db).filter((a) => a.projectId === projectId)
    .map((a) => ({ id: a.id, title: a.title, files: [...touched].filter((f) => scopeFilesOf(a).some((s) => under(f, s))).sort() }))
    .filter((m) => m.files.length > 0);

  return {
    from: { ref: fromRef, hash: from }, to: { ref: toRef, hash: to },
    commitCount: Number(git(root, ['rev-list', '--count', `${from}..${to}`, '--']).trim()) || 0,
    files: files.map((f) => ({ ...f, ...(counts.get(f.path) ?? { added: null, removed: null }) })),
    missions,
  };
}

// ---------- The long-term record ----------
const toRecord = (r: Row): HistoryRecord => ({
  id: r.id, projectId: r.project_id, kind: r.kind, title: r.title, body: r.body, basisKind: r.basis_kind, basisRef: r.basis_ref,
  enteredBy: r.entered_by, createdAt: r.created_at, updatedAt: r.updated_at,
});

export function listRecords(db: DB, projectId: string): HistoryRecord[] {
  store.getProject(db, projectId);
  return (db.prepare('SELECT * FROM records WHERE project_id = ? ORDER BY created_at DESC, rowid DESC').all(projectId) as Row[]).map(toRecord);
}

const getRecord = (db: DB, id: string) => {
  const row = db.prepare('SELECT * FROM records WHERE id = ?').get(id) as Row | undefined;
  if (!row) throw new HttpError(404, 'Record not found.');
  return toRecord(row);
};

// A commit basis must be a real commit in the repository and is stored as its full hash. A handoff
// basis must name something. Nothing is ever assigned a basis it was not given.
function checkedBasis(db: DB, projectId: string, kind: HistoryRecord['basisKind'], ref: string): string {
  if (kind === 'none') return '';
  if (kind === 'commit') return resolveCommit(rootOf(db, projectId), ref);
  if (!ref) throw new HttpError(400, 'Name the handoff this record rests on.');
  return ref;
}

export function createRecord(db: DB, projectId: string, input: z.infer<typeof RecordInput>): HistoryRecord {
  store.getProject(db, projectId);
  const basisRef = checkedBasis(db, projectId, input.basisKind, input.basisRef);
  const id = randomUUID();
  const t = now();
  db.prepare('INSERT INTO records (id, project_id, kind, title, body, basis_kind, basis_ref, entered_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, projectId, input.kind, input.title, input.body, input.basisKind, basisRef, input.enteredBy, t, t);
  return getRecord(db, id);
}

export function updateRecord(db: DB, id: string, patch: z.infer<typeof RecordPatch>): HistoryRecord {
  const current = getRecord(db, id);
  const basisKind = patch.basisKind ?? current.basisKind;
  const basisChanged = patch.basisKind !== undefined || patch.basisRef !== undefined;
  const basisRef = basisChanged ? checkedBasis(db, current.projectId, basisKind, patch.basisRef ?? current.basisRef) : current.basisRef;
  db.prepare('UPDATE records SET title = ?, body = ?, basis_kind = ?, basis_ref = ?, updated_at = ? WHERE id = ?')
    .run(patch.title ?? current.title, patch.body ?? current.body, basisKind, basisRef, now(), id);
  return getRecord(db, id);
}

export function deleteRecord(db: DB, id: string) {
  getRecord(db, id);
  db.prepare('DELETE FROM records WHERE id = ?').run(id);
}

// ---------- Candidates from handoff files ----------
// Fixed rules, no model: a bullet under a heading whose wording matches one of these becomes a
// candidate of that kind. The user decides whether any of them becomes a record.
const HEADING_KINDS: [RegExp, RecordKind][] = [
  [/failed approach|did not work|didn['’]t work|abandoned|defects? found|wrong fix/i, 'failed-approach'],
  [/known (bug|failure|issue|defect|limit)|limitation|unresolved|outstanding (bug|failure|defect)|open (bug|defect)/i, 'bug'],
  [/decision|gate|your answers/i, 'decision'],
];

export function candidatesFromMarkdown(markdown: string, source: string): RecordCandidate[] {
  const out: RecordCandidate[] = [];
  let kind: RecordKind | null = null, heading = '', level = 0;
  let item: string[] | null = null;
  const flush = () => {
    if (item && kind) {
      const body = item.join('\n').trim().slice(0, 4000);
      const title = body.replace(/\*\*|`/g, '').split(/\n|(?<=[.:;])\s/)[0].trim().slice(0, 200);
      if (title.length > 3) out.push({ kind, title, body, basisRef: source, heading });
    }
    item = null;
  };
  let fenced = false;
  for (const line of markdown.split('\n')) {
    if (/^\s*```/.test(line)) { fenced = !fenced; continue; }
    if (fenced) continue;
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    if (h) {
      flush();
      // A sub-heading inside a matching section stays in it; a heading at the same level or above ends it.
      if (kind === null || h[1].length <= level) {
        const match = HEADING_KINDS.find(([re]) => re.test(h[2]));
        kind = match ? match[1] : null;
        heading = h[2].trim().slice(0, 200);
        level = h[1].length;
      }
      continue;
    }
    const bullet = /^(?:[-*+]|\d+[.)])\s+(.*)$/.exec(line);
    if (bullet) { flush(); item = [bullet[1]]; continue; }
    if (item && /^\s+\S/.test(line)) item.push(line.trim()); // an indented line continues the bullet above it
    else if (line.trim() === '') continue;
    else flush();
  }
  flush();
  return out.slice(0, 200);
}

export function recordCandidates(db: DB, projectId: string): { sources: string[]; candidates: RecordCandidate[] } {
  const project = store.getProject(db, projectId);
  const root = resolveRepoRoot(project.path);
  // Tracked Markdown files with "handoff" in the name: at most 30, each at most 500 KB.
  const names = git(root, ['ls-files', '-z', '--', '*.md', '*.MD', '*.markdown']).split('\0').filter((f) => /handoff/i.test(f.split('/').pop() ?? '')).sort().slice(0, 30);
  const found: RecordCandidate[] = [];
  const sources: string[] = [];
  for (const name of names) {
    try {
      const path = join(root, name);
      const stat = statSync(path);
      if (!stat.isFile() || stat.size > 500_000) continue;
      sources.push(name);
      found.push(...candidatesFromMarkdown(readFileSync(path, 'utf8'), name));
    } catch {
      // Unreadable or removed since Git listed it: nothing is offered from it.
    }
  }
  // Final handoffs written in Mission Control: their decisions and unresolved-failures sections, one candidate per line.
  for (const h of store.listHandoffs(db).filter((x) => x.projectId === projectId && x.kind === 'final')) {
    for (const [key, kind] of [['decisions', 'decision'], ['failures', 'bug']] as const) {
      for (const line of (h.sections[key] ?? '').split('\n').map((l) => l.replace(/^\s*[-*]\s*/, '').trim()).filter((l) => l.length > 3)) {
        found.push({ kind, title: line.slice(0, 200), body: line.slice(0, 4000), basisRef: `Handoff: ${h.title}`, heading: key });
      }
    }
  }
  const have = new Set(listRecords(db, projectId).map((r) => `${r.kind}\n${r.body || r.title}`));
  const seen = new Set<string>();
  const candidates = found.filter((c) => {
    const key = `${c.kind}\n${c.body}`;
    if (have.has(key) || seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, 300);
  return { sources, candidates };
}

// ---------- Final-handoff lines taken from stored hook records ----------
// Each line says where it came from, so a reader can tell recorded evidence from what was typed in.
export function handoffEvidence(db: DB, assignmentId: string): { tests: string; failures: string } {
  const runs = db.prepare('SELECT * FROM test_runs WHERE assignment_id = ? ORDER BY at, rowid').all(assignmentId) as Row[];
  const who = (r: Row) => (r.agent ? `agent ${r.agent}` : 'the main session');
  const tests = runs.map((r) => `- \`${r.command}\`: ${r.passed ? 'passed' : 'failed'}${r.exit_status === null ? '' : ` (exit ${r.exit_status})`} at ${r.at}, run by ${who(r)} (from a hook record)`).join('\n');
  const latest = new Map<string, Row>();
  for (const r of runs) latest.set(r.command, r);
  const failures = [...latest.values()].filter((r) => !r.passed)
    .map((r) => `- \`${r.command}\` last failed at ${r.at}${r.classification ? `; classified ${r.classification} by ${r.classified_by === 'user' ? 'you' : 'Mission Control'}` : ''} (from a hook record)`).join('\n');
  return { tests, failures };
}
