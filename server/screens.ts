// The screen map's reading side. A session in the connected project makes the pictures of its screens and writes a capture file
// (screens.json) beside them; Mission Control collects the pictures with the existing screenshot store and reads that file as the
// session's own statement. It never starts the program and never makes a picture. Freshness is only what Git can count: commits and
// changed files since the commit the capture file names. It does not say that any screen looks different.
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ScreenManifest, type ScreenEntry, type ScreensView } from '../shared/schemas.ts';
import type { DB } from './db.ts';
import { git } from './history.ts';
import { getGraph, refreshProgram } from './program.ts';
import { pending, listScreenshots } from './screenshots.ts';
import { resolveRepoRoot } from './scan.ts';
import * as store from './store.ts';

type Row = Record<string, any>;
export const MANIFEST = 'screens.json';
export const DEFAULT_FOLDER = 'audits/screens';
const MAX_LISTED = 12;

const quiet = (root: string, args: string[]) => { try { return git(root, args).trim(); } catch { return ''; } };

function readManifest(root: string, folder: string): { manifest: ScreensView['manifest']; names: Map<string, { title: string; how: string }>; order: string[]; problem: string | null } {
  const none = { manifest: null, names: new Map(), order: [] as string[], problem: null };
  if (!folder) return none;
  const path = join(root, folder, MANIFEST);
  if (!existsSync(path)) return none;
  try {
    const st = lstatSync(path);
    if (st.isSymbolicLink() || !st.isFile()) return { ...none, problem: `${MANIFEST} is not a plain file, so it was not read.` };
    if (st.size > 200_000) return { ...none, problem: `${MANIFEST} is larger than 200 KB, so it was not read.` };
    const parsed = ScreenManifest.safeParse(JSON.parse(readFileSync(path, 'utf8')));
    if (!parsed.success) return { ...none, problem: `${MANIFEST} is not in the expected shape: ${parsed.error.issues[0]?.path.join('.') || 'top level'} ${parsed.error.issues[0]?.message ?? ''}`.trim() };
    const m = parsed.data;
    const names = new Map<string, { title: string; how: string }>();
    const order: string[] = [];
    for (const s of m.screens) {
      const name = s.file.replace(/\\/g, '/').replace(/^\.?\//, '').replace(/\.png$/i, '');
      if (name.split('/').includes('..')) continue;
      names.set(name, { title: s.title ?? '', how: s.how ?? '' });
      order.push(name);
    }
    return {
      manifest: { commit: m.commit ?? null, branch: m.branch ?? null, dirty: m.dirty ?? null, capturedAt: m.capturedAt ?? null, command: m.command ?? null, skipped: m.skipped.map((x) => ({ name: x.name, reason: x.reason })) },
      names, order, problem: null,
    };
  } catch {
    return { ...none, problem: `${MANIFEST} could not be read as JSON.` };
  }
}

export function screensView(db: DB, projectId: string): ScreensView {
  const project = store.getProject(db, projectId);
  const folder = project.screenshotDir;
  const empty: ScreensView = { folder, manifest: null, manifestProblem: null, repo: { head: null, branch: null, uncommitted: 0 }, since: { state: 'unknown', commits: 0, changedFiles: [], moreFiles: 0, basis: 'No folder is named for the screens yet.' }, screens: [], onDiskNotCollected: 0 };
  let root: string;
  try { root = resolveRepoRoot(project.path); } catch { return { ...empty, since: { ...empty.since, basis: 'The project folder is not a Git repository.' } }; }

  const head = quiet(root, ['rev-parse', '--short', 'HEAD']) || null;
  const outside = (f: string) => !folder || !(f === folder || f.startsWith(`${folder}/`));
  const dirty = quiet(root, ['status', '--porcelain', '-z', '--untracked-files=all']).split('\0').filter((l) => l.length > 3).map((l) => l.slice(3)).filter(outside);
  const repo = { head, branch: quiet(root, ['rev-parse', '--abbrev-ref', 'HEAD']) || null, uncommitted: dirty.length };

  const { manifest, names, order, problem } = readManifest(root, folder);
  let since: ScreensView['since'] = { state: 'unknown', commits: 0, changedFiles: [], moreFiles: 0, basis: folder ? 'The capture file names no commit, so nothing can be counted.' : empty.since.basis };
  if (manifest?.commit) {
    const full = /^[0-9a-f]{7,64}$/i.test(manifest.commit) ? quiet(root, ['rev-parse', '--verify', '--quiet', `${manifest.commit}^{commit}`]) : '';
    if (!full) since = { state: 'unknown', commits: 0, changedFiles: [], moreFiles: 0, basis: `The capture file names ${manifest.commit}, which is not a commit in this repository.` };
    else {
      const commits = Number(quiet(root, ['rev-list', '--count', `${full}..HEAD`])) || 0;
      const changed = quiet(root, ['diff', '--name-only', '-z', full]).split('\0').filter(Boolean).filter(outside).filter((f) => !/\.(md|txt)$/i.test(f));
      since = {
        state: commits === 0 && changed.length === 0 ? 'same' : 'behind', commits, changedFiles: changed.slice(0, MAX_LISTED), moreFiles: Math.max(0, changed.length - MAX_LISTED),
        basis: `Counted by Git from ${manifest.commit.slice(0, 7)}, the commit the capture file names, to the files on disk now.`,
      };
    }
  }

  const stored = listScreenshots(db, projectId);
  const waiting = pending(db, projectId);
  const pins = (db.prepare("SELECT region FROM program_nodes WHERE project_id = ? AND region != ''").all(projectId) as Row[]).map((r) => (JSON.parse(r.region) as { screen: string }).screen);
  const seen = new Set<string>();
  const screens: ScreenEntry[] = [];
  const add = (name: string) => {
    if (seen.has(name)) return;
    seen.add(name);
    const mine = stored.filter((s) => s.screen === name); // newest first
    screens.push({
      name, title: names.get(name)?.title ?? '', how: names.get(name)?.how ?? '', group: name.includes('/') ? name.split('/')[0] : '',
      latest: mine[0] ?? null, baseline: mine.find((s) => s.isBaseline) ?? null, captures: mine.length, pins: pins.filter((p) => p === name).length,
      onDiskNotCollected: waiting.some((w) => w.name === name),
    });
  };
  for (const n of order) add(n);
  for (const n of [...new Set(stored.map((s) => s.screen))].sort()) add(n);
  for (const w of waiting) add(w.name);
  return { folder, manifest, manifestProblem: problem, repo, since, screens, onDiskNotCollected: waiting.length };
}

// ---------- The handoff that makes the pictures ----------
// For a Claude Code session working inside the connected project. Mission Control makes nothing itself.
export function captureHandoff(db: DB, projectId: string): string {
  const project = store.getProject(db, projectId);
  const folder = project.screenshotDir || DEFAULT_FOLDER;
  if (!db.prepare('SELECT 1 FROM program_meta WHERE project_id = ?').get(projectId)) refreshProgram(db, projectId); // the first reading of the source; the repository is only read
  const graph = getGraph(db, projectId);
  const scan = project.scan;
  const run = (scan?.commands ?? []).filter((c) => /^(dev|start|serve|preview|build)$/i.test(c.name)).map((c) => `\`npm run ${c.name}\``);
  // A browser tool the project already depends on, read from its package.json (never run).
  let browserTools: string[] = [];
  try {
    const pkg = JSON.parse(readFileSync(join(resolveRepoRoot(project.path), 'package.json'), 'utf8'));
    const deps = { ...pkg.dependencies, ...pkg.devDependencies } as Record<string, string>;
    browserTools = ['playwright', '@playwright/test', 'puppeteer', 'puppeteer-core', 'cypress'].filter((d) => deps[d]).map((d) => `${d} ${String(deps[d]).slice(0, 20)}`);
  } catch { /* no package.json, or not readable: nothing is claimed */ }
  const screensFound = graph.nodes.filter((n) => n.kind === 'ui' && n.present && n.origin === 'scan' && n.surface.length > 0).sort((a, b) => b.surface.length - a.surface.length).slice(0, 14);
  const list = (xs: string[]) => (xs.length ? xs.map((x) => `- ${x}`).join('\n') : '- None found.');
  return [
    `# Capture the screens of ${project.name}`,
    `For a Claude Code session working in \`${project.path}\`. Written by Mission Control, which only reads the result.`,
    '## Why',
    `The user wants to see ${project.name} as it looks on screen, point at a part of a screen, and ask for a change. Mission Control never starts this program and never makes a picture, so this session makes the pictures and Mission Control collects them from \`${folder}/\`.`,
    '## Do',
    `1. Work out how this program is shown on a screen. ${run.length ? `The project's scripts include ${run.join(', ')}.` : 'No start script was found in package.json, so read the README and the entry file.'} ${browserTools.length ? `A browser tool is already a dependency: ${browserTools.join(', ')}.` : 'No browser tool was found in package.json.'}`.trim(),
    `2. Add one script, \`scripts/capture-screens.mjs\` (and a \`capture:screens\` entry in package.json if there is one), that opens each distinct screen and each main panel state and saves a PNG for it. Use a browser tool the project already has; add a dependency only if none exists, and say so.`,
    `3. Desktop at 1440 × 900 into \`${folder}/desktop/<name>.png\`. If the program has a phone layout, 390 × 844 into \`${folder}/mobile/<name>.png\`. Names are lowercase and hyphenated, one per screen or panel state, the same names on every run, for example \`studio\` or \`studio-equipment-panel\`.`,
    `4. Write \`${folder}/screens.json\` after the pictures, in the shape below.`,
    `5. Run the script once and check each picture by looking at it: it shows the screen named, with its content loaded and no loading spinner or error.`,
    '## Rules',
    '- Change no source file of the program. The only files you add or edit are the capture script, its package.json entry and the files in the capture folder.',
    '- Use demo or seed data. Never use a real account, a password or a token, and never write one into the script. A screen that needs a sign-in you cannot avoid is skipped, and listed under `skipped` with the reason.',
    '- Wait for each screen to settle (fonts loaded, animation finished, or motion reduced) so two runs of the same code give the same picture.',
    '- Do not commit, push or deploy.',
    '## Where to start',
    'Mission Control read these files and found controls in them. They are candidates for screens, not a list of what exists:',
    list(screensFound.map((n) => `\`${n.files[0]}\`: ${n.surface.slice(0, 4).join(', ')}`)),
    '## screens.json',
    '```json',
    JSON.stringify({
      commit: '<output of git rev-parse HEAD>', branch: '<current branch>', dirty: false, capturedAt: '<ISO time>', command: 'node scripts/capture-screens.mjs',
      screens: [{ file: 'desktop/studio.png', title: 'Studio', how: 'Open the app, choose the Studio tab' }],
      skipped: [{ name: 'account-settings', reason: 'Needs a sign-in' }],
    }, null, 2),
    '```',
    `\`commit\` is the commit checked out when the pictures were taken. \`dirty\` is true when \`git status --porcelain\` shows changes outside \`${folder}/\`. \`file\` is relative to the capture folder. \`how\` says in a few words how the screen was reached.`,
    '## Report',
    '- Each screen captured and each one skipped, with the reason.',
    '- The command that captures them all again.',
    '- Anything the pictures do not show (hover states, dialogs, logged-in views).',
    '',
  ].join('\n\n');
}
