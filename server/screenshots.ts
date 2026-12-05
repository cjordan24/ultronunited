// Screenshot store. Mission Control never launches a managed project and never makes an image of
// one: it only collects PNG files a session has already saved in the folder the user named for the
// project. Each collected file is copied into Mission Control's own data folder, named by the hash
// of its bytes, so a baseline survives the original being moved or deleted. The managed repository
// is only read.
//
// The one image Mission Control does produce is a difference image computed from two stored
// captures. It is served from its own address and is always labelled as computed, never as a screenshot.
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import pixelmatch from 'pixelmatch';
import { PNG } from 'pngjs';
import type { z } from 'zod';
import { SCREENSHOT_LIMITS, type CollectInput, type CollectResult, type Screenshot, type ScreenshotComparison } from '../shared/schemas.ts';
import type { DB } from './db.ts';
import { resolveCommit } from './history.ts';
import { HttpError } from './http.ts';
import { resolveRepoRoot } from './scan.ts';
import * as store from './store.ts';

const now = () => new Date().toISOString();
type Row = Record<string, any>;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const toShot = (r: Row): Screenshot => ({
  id: r.id, projectId: r.project_id, assignmentId: r.assignment_id, screen: r.screen, sourcePath: r.source_path, sha256: r.sha256,
  bytes: r.bytes, width: r.width, height: r.height, commit: r.commit_hash, isBaseline: !!r.is_baseline, collectedAt: r.collected_at,
});

const dirFor = (dataDir: string, projectId: string) => join(dataDir, 'screenshots', projectId);
const fileFor = (dataDir: string, s: Pick<Screenshot, 'projectId' | 'sha256'>) => join(dirFor(dataDir, s.projectId), `${s.sha256}.png`);

export function listScreenshots(db: DB, projectId: string): Screenshot[] {
  store.getProject(db, projectId);
  return (db.prepare('SELECT * FROM screenshots WHERE project_id = ? ORDER BY screen, collected_at DESC, rowid DESC').all(projectId) as Row[]).map(toShot);
}

export function getScreenshot(db: DB, id: string): Screenshot {
  const row = db.prepare('SELECT * FROM screenshots WHERE id = ?').get(id) as Row | undefined;
  if (!row) throw new HttpError(404, 'Screenshot not found.');
  return toShot(row);
}

// Width and height come from the PNG header itself (the IHDR chunk), not from the file name.
function pngSize(bytes: Buffer): { width: number; height: number } | null {
  if (bytes.length < 24 || !bytes.subarray(0, 8).equals(PNG_SIGNATURE) || bytes.toString('latin1', 12, 16) !== 'IHDR') return null;
  const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20);
  return width > 0 && height > 0 && width <= 20_000 && height <= 20_000 ? { width, height } : null;
}

// The folder must be a real directory inside the repository. A symbolic link is refused, here and for
// every entry below it, so the walk cannot be pointed at files outside the project.
function screenshotFolder(root: string, dir: string): string {
  if (!dir) throw new HttpError(400, 'Name the project\'s screenshot folder first.');
  const target = join(root, dir);
  if (!existsSync(target) || lstatSync(target).isSymbolicLink() || !lstatSync(target).isDirectory()) throw new HttpError(400, `"${dir}" is not a folder in this repository.`);
  const rel = relative(root, realpathSync(target));
  if (rel === '' || rel.startsWith('..') || rel.split(sep).includes('.git')) throw new HttpError(400, 'The screenshot folder must be inside the repository.');
  return target;
}

function walk(folder: string, limit: number): { files: string[]; more: boolean } {
  const files: string[] = [];
  const visit = (dir: string, depth: number) => {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (files.length > limit) return;
      const path = join(dir, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) { if (depth < 5 && entry.name !== '.git' && entry.name !== 'node_modules') visit(path, depth + 1); } else if (entry.isFile()) files.push(path);
    }
  };
  visit(folder, 0);
  return { files: files.slice(0, limit), more: files.length > limit };
}

export function collect(db: DB, dataDir: string, projectId: string, input: z.infer<typeof CollectInput>): CollectResult {
  const project = store.getProject(db, projectId);
  const root = resolveRepoRoot(project.path);
  const folder = screenshotFolder(root, project.screenshotDir);
  // The commit is only ever the one the user states. It is checked, stored in full, and never inferred.
  const commit = input.commit ? resolveCommit(root, input.commit) : null;
  if (input.assignmentId && store.getAssignment(db, input.assignmentId).projectId !== projectId) throw new HttpError(400, 'That mission belongs to another project.');

  const { files, more } = walk(folder, SCREENSHOT_LIMITS.filesPerCollect);
  const result: CollectResult = { folder: project.screenshotDir, added: [], unchanged: 0, skipped: [] };
  if (more) result.skipped.push({ path: project.screenshotDir, reason: `The folder holds more than ${SCREENSHOT_LIMITS.filesPerCollect} files; the rest were not read.` });
  let stored = (db.prepare('SELECT COALESCE(SUM(bytes), 0) AS n FROM (SELECT DISTINCT sha256, bytes FROM screenshots WHERE project_id = ?)').get(projectId) as Row).n as number;
  const latestOf = db.prepare('SELECT sha256 FROM screenshots WHERE project_id = ? AND screen = ? ORDER BY collected_at DESC, rowid DESC LIMIT 1');
  const anyOf = db.prepare('SELECT 1 FROM screenshots WHERE project_id = ? AND screen = ?');
  const haveHash = db.prepare('SELECT 1 FROM screenshots WHERE project_id = ? AND sha256 = ?');
  const insert = db.prepare('INSERT INTO screenshots (id, project_id, assignment_id, screen, source_path, sha256, bytes, width, height, commit_hash, is_baseline, collected_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  mkdirSync(dirFor(dataDir, projectId), { recursive: true });

  for (const path of files) {
    const sourcePath = relative(root, path).split(sep).join('/');
    if (!/\.png$/i.test(path)) { if (/\.(jpe?g|gif|webp|bmp|avif)$/i.test(path)) result.skipped.push({ path: sourcePath, reason: 'Not a PNG file. Only PNG can be compared.' }); continue; }
    if (lstatSync(path).size > SCREENSHOT_LIMITS.fileBytes) { result.skipped.push({ path: sourcePath, reason: `Larger than ${SCREENSHOT_LIMITS.fileBytes / 1_000_000} MB.` }); continue; }
    const bytes = readFileSync(path);
    const size = pngSize(bytes);
    if (!size) { result.skipped.push({ path: sourcePath, reason: 'Named .png but does not have a PNG header.' }); continue; }
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const screen = relative(folder, path).split(sep).join('/').replace(/\.png$/i, '');
    if ((latestOf.get(projectId, screen) as Row | undefined)?.sha256 === sha256) { result.unchanged++; continue; }
    const isNewFile = !haveHash.get(projectId, sha256);
    if (isNewFile && stored + bytes.length > SCREENSHOT_LIMITS.projectBytes) { result.skipped.push({ path: sourcePath, reason: `This project's screenshot store has reached its ${SCREENSHOT_LIMITS.projectBytes / 1_000_000} MB limit. Delete captures to make room.` }); continue; }
    if (isNewFile) { writeFileSync(fileFor(dataDir, { projectId, sha256 }), bytes); stored += bytes.length; }
    const id = randomUUID();
    // The first capture of a screen becomes its baseline; after that only the user moves the baseline.
    insert.run(id, projectId, input.assignmentId, screen, sourcePath, sha256, bytes.length, size.width, size.height, commit, anyOf.get(projectId, screen) ? 0 : 1, now());
    result.added.push(getScreenshot(db, id));
  }
  return result;
}

export function imageBytes(db: DB, dataDir: string, id: string): Buffer {
  const shot = getScreenshot(db, id);
  try {
    return readFileSync(fileFor(dataDir, shot));
  } catch {
    throw new HttpError(404, 'The stored image file is missing from Mission Control\'s data folder.');
  }
}

export function setBaseline(db: DB, id: string): Screenshot {
  const shot = getScreenshot(db, id);
  db.transaction(() => {
    db.prepare('UPDATE screenshots SET is_baseline = 0 WHERE project_id = ? AND screen = ?').run(shot.projectId, shot.screen);
    db.prepare('UPDATE screenshots SET is_baseline = 1 WHERE id = ?').run(id);
  })();
  return getScreenshot(db, id);
}

export function deleteScreenshot(db: DB, dataDir: string, id: string) {
  const shot = getScreenshot(db, id);
  db.prepare('DELETE FROM screenshots WHERE id = ?').run(id);
  if (!db.prepare('SELECT 1 FROM screenshots WHERE project_id = ? AND sha256 = ?').get(shot.projectId, shot.sha256)) rmSync(fileFor(dataDir, shot), { force: true });
}

// Called when a project's registration is removed: its rows are gone, so its stored images go too.
export function removeStore(dataDir: string, projectId: string) {
  if (/^[0-9a-f-]{36}$/.test(projectId)) rmSync(dirFor(dataDir, projectId), { recursive: true, force: true });
}

// ---------- Comparison ----------
// Pixel by pixel, with no tolerance for anti-aliasing: two captures are identical only when every
// pixel matches. Captures of different sizes are placed on a canvas large enough for both, so the
// area one has and the other lacks counts as changed.
function diff(db: DB, dataDir: string, aId: string, bId: string) {
  const a = getScreenshot(db, aId), b = getScreenshot(db, bId);
  if (a.projectId !== b.projectId) throw new HttpError(400, 'These captures belong to different projects.');
  const decode = (s: Screenshot) => {
    try { return PNG.sync.read(imageBytes(db, dataDir, s.id)); } catch (err) { if (err instanceof HttpError) throw err; throw new HttpError(422, `The capture "${s.screen}" could not be decoded as a PNG.`); }
  };
  const pa = decode(a), pb = decode(b);
  const width = Math.max(pa.width, pb.width), height = Math.max(pa.height, pb.height);
  if (width * height > 40_000_000) throw new HttpError(413, 'These captures are too large to compare.');
  const fit = (p: PNG) => {
    if (p.width === width && p.height === height) return p.data;
    const out = Buffer.alloc(width * height * 4);
    for (let y = 0; y < p.height; y++) p.data.copy(out, y * width * 4, y * p.width * 4, (y + 1) * p.width * 4);
    return out;
  };
  const out = new PNG({ width, height });
  const sameBytes = a.sha256 === b.sha256;
  const changedPixels = sameBytes ? 0 : pixelmatch(fit(pa), fit(pb), out.data, width, height, { threshold: 0, includeAA: true, diffMask: true });
  let region: ScreenshotComparison['region'] = null;
  if (changedPixels > 0) {
    let x0 = width, y0 = height, x1 = -1, y1 = -1;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      if (out.data[(y * width + x) * 4 + 3] !== 0) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    }
    region = { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
  }
  const comparison: ScreenshotComparison = { a, b, identical: changedPixels === 0 && pa.width === pb.width && pa.height === pb.height, sameSize: pa.width === pb.width && pa.height === pb.height, changedPixels, totalPixels: width * height, region };
  return { comparison, mask: out };
}

export const compareScreenshots = (db: DB, dataDir: string, aId: string, bId: string): ScreenshotComparison => diff(db, dataDir, aId, bId).comparison;

// The changed pixels in red on a transparent canvas the size of the comparison. Computed on request, never stored.
export const diffImage = (db: DB, dataDir: string, aId: string, bId: string): Buffer => PNG.sync.write(diff(db, dataDir, aId, bId).mask);

// ---------- What a collect would do ----------
// Reads the screenshot folder as a collect would and says, for each PNG, whether it is new, changed or already stored. Writes nothing.
export function pending(db: DB, projectId: string): { name: string; file: string; state: 'new' | 'changed' }[] {
  const project = store.getProject(db, projectId);
  if (!project.screenshotDir) return [];
  const root = resolveRepoRoot(project.path);
  let folder: string;
  try { folder = screenshotFolder(root, project.screenshotDir); } catch { return []; }
  const latest = db.prepare('SELECT sha256 FROM screenshots WHERE project_id = ? AND screen = ? ORDER BY collected_at DESC, rowid DESC LIMIT 1');
  const out: { name: string; file: string; state: 'new' | 'changed' }[] = [];
  for (const path of walk(folder, SCREENSHOT_LIMITS.filesPerCollect).files) {
    if (!/\.png$/i.test(path) || lstatSync(path).size > SCREENSHOT_LIMITS.fileBytes) continue;
    const bytes = readFileSync(path);
    if (!pngSize(bytes)) continue;
    const name = relative(folder, path).split(sep).join('/').replace(/\.png$/i, '');
    const have = latest.get(projectId, name) as Row | undefined;
    const sha = createHash('sha256').update(bytes).digest('hex');
    if (!have) out.push({ name, file: relative(root, path).split(sep).join('/'), state: 'new' });
    else if (have.sha256 !== sha) out.push({ name, file: relative(root, path).split(sep).join('/'), state: 'changed' });
  }
  return out;
}
