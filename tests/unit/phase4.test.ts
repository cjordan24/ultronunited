// Phase 4 tests: Git history, comparison, the long-term record, the feature inventory and the
// screenshot store, against a real server, a real SQLite file and a real throwaway Git repository.
// The PNG files are written by the test with pngjs, standing in for files a session saved. No model is used.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../server/app.ts';
import { candidatesFromMarkdown } from '../../server/history.ts';

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'mc-p4-')));
const repo = join(tmp, 'sample repo');
const dataDir = join(tmp, 'data');
let app: ReturnType<typeof createApp>;
let base: string;
let projectId: string;
const hashes: string[] = []; // oldest first

async function api(method: string, path: string, body?: unknown) {
  const res = await fetch(base + path, { method, headers: body === undefined ? undefined : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const buffer = Buffer.from(await res.arrayBuffer());
  let json: any;
  try { json = JSON.parse(buffer.toString('utf8')); } catch { /* not JSON */ }
  return { status: res.status, json, buffer, type: res.headers.get('content-type') };
}

const g = (...args: string[]) => execFileSync('git', ['-C', repo, '-c', 'user.name=Test Author', '-c', 'user.email=test@example.invalid', ...args], { encoding: 'utf8' }).trim();
function commit(message: string) {
  g('add', '-A');
  g('commit', '-q', '-m', message);
  hashes.push(g('rev-parse', 'HEAD'));
}

// Hash of everything in the repository, including .git: names, modes, link targets and bytes.
function fullHash(dir = repo, prefix = ''): string {
  const h = createHash('sha256');
  for (const name of readdirSync(dir).sort()) {
    const full = join(dir, name);
    const st = lstatSync(full);
    h.update(`${prefix}${name}:${st.isDirectory() ? 'dir' : st.mode}\n`);
    h.update(st.isSymbolicLink() ? readlinkSync(full) : st.isDirectory() ? fullHash(full, `${prefix}${name}/`) : readFileSync(full));
  }
  return h.digest('hex');
}

// A solid-colour PNG with an optional rectangle of another colour.
function png(width: number, height: number, box?: { x: number; y: number; w: number; h: number }): Buffer {
  const image = new PNG({ width, height });
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const inside = box && x >= box.x && x < box.x + box.w && y >= box.y && y < box.y + box.h;
    image.data.set(inside ? [200, 30, 30, 255] : [20, 20, 28, 255], (y * width + x) * 4);
  }
  return PNG.sync.write(image);
}

const HANDOFF = `# Handoff for phase 1

## What was done
- Built the reports page.

## Decisions
1. **Reports are rendered on the server.** The client only paginates.
2. CSV is produced by a stream,
   so large exports do not load into memory.

### Notes on the decisions
- Each was agreed on 2026-01-05.

## Known bugs
- The total row is wrong when a filter is active.

## Defects found while doing this
- First fix for the date parser was wrong: it ignored time zones.

## Next steps
- Add PDF export.

\`\`\`
## Decisions
- inside a code block, not a candidate
\`\`\`
`;

beforeAll(async () => {
  mkdirSync(join(repo, 'src/pages'), { recursive: true });
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  writeFileSync(join(repo, 'package.json'), JSON.stringify({ name: 'sample', scripts: { test: 'vitest run', build: 'vite build' }, main: 'src/main.ts' }));
  writeFileSync(join(repo, 'src/main.ts'), "import { Reports } from './pages/Reports.tsx';\nimport { format } from './format';\nexport const start = () => format(Reports);\n");
  writeFileSync(join(repo, 'src/format.ts'), 'export function format(x: unknown) { return String(x); }\n');
  writeFileSync(join(repo, 'src/pages/Reports.tsx'), "export function Reports() { return null; }\n");
  writeFileSync(join(repo, 'src/billing.ts'), 'export const rate = 1;\n'.repeat(30));
  commit('Initial reports page');

  // A move with a small edit: Git's rename detection must report this as one rename.
  g('mv', 'src/billing.ts', 'src/invoicing.ts');
  writeFileSync(join(repo, 'src/invoicing.ts'), readFileSync(join(repo, 'src/invoicing.ts'), 'utf8') + 'export const tax = 2;\n');
  writeFileSync(join(repo, 'HANDOFF_PHASE1.md'), HANDOFF);
  commit('Move billing to invoicing; $(touch pwned) `id` | "quoted"');
  g('tag', 'v1.0.0');

  writeFileSync(join(repo, 'src/format-old.ts'), 'export function format(x: unknown) { return `${x}`; }\n');
  writeFileSync(join(repo, 'src/orphan.ts'), 'export const unused = 1;\n');
  writeFileSync(join(repo, 'src/pages/Reports.tsx'), "export function Reports() { return 'reports'; }\n");
  commit('Add an older formatter and an unused file');

  app = createApp({ dbFile: join(dataDir, 'test.db'), llm: null });
  await new Promise<void>((r) => app.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
  projectId = (await api('POST', '/api/projects', { name: 'Sample', path: repo })).json.id;
});

afterAll(async () => {
  await new Promise((r) => app.server.close(r));
  app.db.close();
  rmSync(tmp, { recursive: true, force: true });
});

describe('Git history', () => {
  it('reports nothing until history is read, then cites a commit for every entry and leaves the repository byte-identical', async () => {
    const before = fullHash();
    const empty = (await api('GET', `/api/projects/${projectId}/history`)).json;
    expect(empty).toMatchObject({ readAt: null, commits: [], tags: [] });

    const read = (await api('POST', `/api/projects/${projectId}/history/read`)).json;
    expect(read.commits.map((c: any) => c.hash)).toEqual([...hashes].reverse());
    for (const c of read.commits) {
      expect(c.hash).toMatch(/^[0-9a-f]{40}$/);
      expect(c.author).toBe('Test Author');
      expect(Number.isNaN(Date.parse(c.authoredAt))).toBe(false);
      expect(c.files.length).toBeGreaterThan(0);
    }
    expect(read.commits[0].subject).toBe('Add an older formatter and an unused file');
    expect(read.tags).toEqual([{ name: 'v1.0.0', hash: hashes[1] }]);
    expect(JSON.stringify(read)).not.toContain('example.invalid'); // the author's name is kept, the e-mail address is not

    // The stored copy is what a later GET returns, and reading twice does not duplicate anything.
    await api('POST', `/api/projects/${projectId}/history/read`);
    expect((await api('GET', `/api/projects/${projectId}/history`)).json.commits).toHaveLength(3);
    expect(fullHash()).toBe(before);
  });

  it('reports a moved file as a rename, not a delete and an add', async () => {
    const { commits } = (await api('GET', `/api/projects/${projectId}/history`)).json;
    const move = commits.find((c: any) => c.hash === hashes[1]);
    expect(move.files).toContainEqual({ status: 'renamed', path: 'src/invoicing.ts', from: 'src/billing.ts' });
    expect(move.files.filter((f: any) => f.path.includes('billing') && f.status !== 'renamed')).toEqual([]);
    expect(move.files).toContainEqual({ status: 'added', path: 'HANDOFF_PHASE1.md' });
  });

  it('treats a commit message as text: nothing in it is run', async () => {
    const { commits } = (await api('GET', `/api/projects/${projectId}/history`)).json;
    expect(commits[1].subject).toBe('Move billing to invoicing; $(touch pwned) `id` | "quoted"');
    expect(existsSync(join(repo, 'pwned'))).toBe(false);
    expect(existsSync(join(process.cwd(), 'pwned'))).toBe(false);
  });

  it('compares two commits or tags: renames, line counts, and the missions whose accepted files are touched', async () => {
    const a = (await api('POST', '/api/assignments', { projectId, title: 'Invoicing rework', originalPrompt: 'Rework invoicing' })).json;
    await api('PATCH', `/api/assignments/${a.id}`, { structure: { sections: { relevantFiles: [{ text: 'src/invoicing.ts', source: 'user' }, { text: 'src/pages', source: 'mission-control' }] } } });
    const before = fullHash();

    const first = (await api('GET', `/api/projects/${projectId}/compare?from=${hashes[0]}&to=v1.0.0`)).json;
    expect(first.from.hash).toBe(hashes[0]);
    expect(first.to).toEqual({ ref: 'v1.0.0', hash: hashes[1] });
    expect(first.commitCount).toBe(1);
    expect(first.files).toContainEqual({ status: 'renamed', path: 'src/invoicing.ts', from: 'src/billing.ts', added: 1, removed: 0 });
    expect(first.files.some((f: any) => f.status === 'deleted')).toBe(false);
    // Only an accepted (user) file counts as the mission's; the recommendation "src/pages" does not.
    expect(first.missions).toEqual([{ id: a.id, title: 'Invoicing rework', files: ['src/invoicing.ts'] }]);

    const second = (await api('GET', `/api/projects/${projectId}/compare?from=v1.0.0&to=main`)).json;
    expect(second.files.map((f: any) => f.path).sort()).toEqual(['src/format-old.ts', 'src/orphan.ts', 'src/pages/Reports.tsx']);
    expect(second.missions).toEqual([]);
    expect(fullHash()).toBe(before);
  });

  it('refuses a ref that is not a plain commit, tag or branch name', async () => {
    for (const bad of ['--output=/tmp/x', '-n', 'main;id', 'a b', '$(id)', 'nope']) {
      const res = await api('GET', `/api/projects/${projectId}/compare?from=${encodeURIComponent(bad)}&to=main`);
      expect(res.status, bad).toBe(400);
    }
    expect((await api('GET', `/api/projects/${projectId}/commits/${'0'.repeat(40)}/diff`)).status).toBe(400);
  });

  it('reads a commit\'s diff when asked and stores none of it', async () => {
    const diff = (await api('GET', `/api/projects/${projectId}/commits/${hashes[2].slice(0, 10)}/diff`)).json;
    expect(diff.hash).toBe(hashes[2]);
    expect(diff.text).toContain('+export const unused = 1;');
    expect(diff.truncated).toBe(false);
    const stored = JSON.stringify(app.db.prepare('SELECT * FROM commits').all());
    expect(stored).not.toContain('export const unused');
  });
});

describe('the long-term record', () => {
  it('finds candidates in a handoff file by heading, without a model', () => {
    const found = candidatesFromMarkdown(HANDOFF, 'HANDOFF_PHASE1.md');
    expect(found.map((c) => [c.kind, c.title])).toEqual([
      ['decision', 'Reports are rendered on the server.'],
      ['decision', 'CSV is produced by a stream,'],
      ['decision', 'Each was agreed on 2026-01-05.'],
      ['bug', 'The total row is wrong when a filter is active.'],
      ['failed-approach', 'First fix for the date parser was wrong:'],
    ]);
    expect(found[1].body).toBe('CSV is produced by a stream,\nso large exports do not load into memory.');
    expect(found.every((c) => c.basisRef === 'HANDOFF_PHASE1.md')).toBe(true);
  });

  it('offers candidates from tracked handoff files and stores a record only when one is added', async () => {
    const offered = (await api('GET', `/api/projects/${projectId}/record-candidates`)).json;
    expect(offered.sources).toEqual(['HANDOFF_PHASE1.md']);
    expect(offered.candidates).toHaveLength(5);
    expect((await api('GET', `/api/projects/${projectId}/records`)).json).toEqual([]);

    const c = offered.candidates[3];
    const added = (await api('POST', `/api/projects/${projectId}/records`, { kind: c.kind, title: c.title, body: c.body, basisKind: 'handoff', basisRef: c.basisRef, enteredBy: 'import' })).json;
    expect(added).toMatchObject({ kind: 'bug', basisKind: 'handoff', basisRef: 'HANDOFF_PHASE1.md', enteredBy: 'import' });
    expect((await api('GET', `/api/projects/${projectId}/record-candidates`)).json.candidates).toHaveLength(4); // not offered again
  });

  it('checks a commit basis against the repository and never assigns one', async () => {
    const path = `/api/projects/${projectId}/records`;
    const decision = (await api('POST', path, { kind: 'decision', title: 'Billing became invoicing', basisKind: 'commit', basisRef: 'v1.0.0' })).json;
    expect(decision).toMatchObject({ basisKind: 'commit', basisRef: hashes[1], enteredBy: 'user' }); // stored as the full hash
    expect((await api('POST', path, { kind: 'decision', title: 'x', basisKind: 'commit', basisRef: 'deadbeef' })).status).toBe(400);
    expect((await api('POST', path, { kind: 'decision', title: 'x', basisKind: 'handoff', basisRef: '' })).status).toBe(400);
    const loose = (await api('POST', path, { kind: 'failed-approach', title: 'Tried caching totals' })).json;
    expect(loose).toMatchObject({ basisKind: 'none', basisRef: '' });

    const edited = (await api('PATCH', `/api/records/${loose.id}`, { body: 'Stale after every edit.', basisKind: 'commit', basisRef: hashes[0].slice(0, 8) })).json;
    expect(edited).toMatchObject({ body: 'Stale after every edit.', basisRef: hashes[0], kind: 'failed-approach' });
    expect((await api('DELETE', `/api/records/${decision.id}`)).status).toBe(200);
    expect((await api('GET', path)).json.map((r: any) => r.kind).sort()).toEqual(['bug', 'failed-approach']);
  });

  it('starts a final handoff with what hooks recorded, each line saying so, and invents nothing otherwise', async () => {
    const a = (await api('POST', '/api/assignments', { projectId, title: 'Evidence mission', originalPrompt: 'Do it' })).json;
    const none = (await api('POST', '/api/handoffs', { projectId, assignmentId: a.id, kind: 'final', title: 'No runs' })).json;
    expect(none.sections.tests).toBe('');
    expect(none.sections.failures).toBe('');

    const run = app.db.prepare(`INSERT INTO test_runs (id, assignment_id, at, command, agent, passed, exit_status, fingerprint, classification, classified_by) VALUES (?, ?, ?, ?, ?, ?, ?, 'f', ?, ?)`);
    run.run('00000000-0000-4000-8000-000000000001', a.id, '2026-12-03T10:00:00.000Z', 'npm test', null, 0, 1, 'this-change', 'mission-control');
    run.run('00000000-0000-4000-8000-000000000002', a.id, '2026-12-03T10:05:00.000Z', 'npm test', 'test-engineer', 1, 0, null, null);
    run.run('00000000-0000-4000-8000-000000000003', a.id, '2026-12-03T10:06:00.000Z', 'npx playwright test', null, 0, 1, 'environment', 'user');
    const final = (await api('POST', '/api/handoffs', { projectId, assignmentId: a.id, kind: 'final', title: 'With runs' })).json;
    const lines = final.sections.tests.split('\n');
    expect(lines).toHaveLength(3);
    expect(lines[0]).toBe('- `npm test`: failed (exit 1) at 2026-12-03T10:00:00.000Z, run by the main session (from a hook record)');
    expect(lines[1]).toContain('passed (exit 0)');
    expect(lines[1]).toContain('agent test-engineer');
    // npm test passed on its latest run, so only the Playwright failure is still open.
    expect(final.sections.failures).toBe('- `npx playwright test` last failed at 2026-12-03T10:06:00.000Z; classified environment by you (from a hook record)');
    expect(final.sections.completed).toBe('');
    const initial = (await api('POST', '/api/handoffs', { projectId, assignmentId: a.id, kind: 'initial', title: 'Start' })).json;
    expect(JSON.stringify(initial.sections)).not.toContain('hook record');
  });
});

describe('feature inventory', () => {
  it('offers candidates from the scan and labels duplicate and obsolete results as candidates with their evidence', async () => {
    const before = fullHash();
    const scan = (await api('GET', `/api/projects/${projectId}/inventory/scan`)).json;
    expect(scan.scannedFiles).toBe(6);
    expect(scan.candidates).toContainEqual({ name: 'npm run test', kind: 'script', location: 'package.json' });
    expect(scan.candidates).toContainEqual({ name: 'Reports', kind: 'page', location: 'src/pages/Reports.tsx' });

    expect(scan.duplicates).toContainEqual(expect.objectContaining({ signal: 'same-export', name: 'format', files: ['src/format-old.ts', 'src/format.ts'] }));
    expect(scan.duplicates).toContainEqual(expect.objectContaining({ signal: 'similar-name', files: ['src/format-old.ts', 'src/format.ts'] }));
    const idle = scan.obsolete.map((o: any) => o.file);
    expect(idle).toEqual(['src/format-old.ts', 'src/invoicing.ts', 'src/orphan.ts']); // main.ts is named by package.json; the rest are imported
    for (const entry of [...scan.duplicates, ...scan.obsolete]) expect(entry.evidence.length).toBeGreaterThan(20);
    expect(fullHash()).toBe(before);
  });

  it('keeps a list the user maintains; an added candidate is not offered again', async () => {
    const path = `/api/projects/${projectId}/inventory`;
    const page = (await api('POST', path, { name: 'Reports', kind: 'page', location: 'src/pages/Reports.tsx', origin: 'candidate' })).json;
    const own = (await api('POST', path, { name: 'CSV export', note: 'Streams rows.' })).json;
    expect(own).toMatchObject({ kind: 'other', origin: 'user' });
    expect((await api('GET', `${path}/scan`)).json.candidates.some((c: any) => c.name === 'Reports')).toBe(false);
    expect((await api('PATCH', `/api/inventory/${own.id}`, { kind: 'route', location: 'src/main.ts' })).json).toMatchObject({ name: 'CSV export', kind: 'route', origin: 'user' });
    await api('DELETE', `/api/inventory/${page.id}`);
    expect((await api('GET', path)).json.map((i: any) => i.name)).toEqual(['CSV export']);
  });
});

describe('screenshots', () => {
  const shots = () => api('GET', `/api/projects/${projectId}/screenshots`).then((r) => r.json as any[]);
  const collect = (body: Record<string, unknown> = {}) => api('POST', `/api/projects/${projectId}/screenshots/collect`, body);

  it('needs a folder inside the repository, and refuses anything else', async () => {
    expect((await collect()).status).toBe(400); // no folder named yet
    for (const bad of ['/etc', '../outside', 'a/../../b']) expect((await api('PATCH', `/api/projects/${projectId}`, { screenshotDir: bad })).status, bad).toBe(400);
    mkdirSync(join(tmp, 'outside'));
    writeFileSync(join(tmp, 'outside/secret.png'), png(4, 4));
    symlinkSync(join(tmp, 'outside'), join(repo, 'linked'));
    await api('PATCH', `/api/projects/${projectId}`, { screenshotDir: 'linked' });
    expect((await collect()).status).toBe(400);
    rmSync(join(repo, 'linked'));
    await api('PATCH', `/api/projects/${projectId}`, { screenshotDir: 'missing' });
    expect((await collect()).status).toBe(400);
    expect(await shots()).toEqual([]);
  });

  it('collects PNG files a session saved, copies them into its own folder, and assigns no commit that was not stated', async () => {
    mkdirSync(join(repo, 'shots/mobile'), { recursive: true });
    writeFileSync(join(repo, 'shots/home.png'), png(40, 30));
    writeFileSync(join(repo, 'shots/mobile/home.png'), png(12, 24));
    writeFileSync(join(repo, 'shots/fake.png'), 'not an image');
    writeFileSync(join(repo, 'shots/photo.jpg'), 'jpeg');
    writeFileSync(join(repo, 'shots/notes.txt'), 'ignored');
    symlinkSync(join(tmp, 'outside/secret.png'), join(repo, 'shots/link.png'));
    await api('PATCH', `/api/projects/${projectId}`, { screenshotDir: 'shots' });
    const before = fullHash();

    const first = (await collect()).json;
    expect(first.added.map((s: any) => [s.screen, s.width, s.height, s.commit, s.isBaseline])).toEqual([['home', 40, 30, null, true], ['mobile/home', 12, 24, null, true]]);
    expect(first.skipped).toEqual([{ path: 'shots/fake.png', reason: 'Named .png but does not have a PNG header.' }, { path: 'shots/photo.jpg', reason: 'Not a PNG file. Only PNG can be compared.' }]);
    expect(fullHash()).toBe(before); // the managed repository was only read

    // The copy is served from Mission Control's data folder and survives the original being deleted.
    const home = first.added[0];
    expect(existsSync(join(dataDir, 'screenshots', projectId, `${home.sha256}.png`))).toBe(true);
    const original = readFileSync(join(repo, 'shots/home.png'));
    rmSync(join(repo, 'shots/home.png'));
    const served = await api('GET', `/api/screenshots/${home.id}/image.png`);
    expect(served.type).toBe('image/png');
    expect(served.buffer.equals(original)).toBe(true);
    writeFileSync(join(repo, 'shots/home.png'), original);

    expect((await collect()).json).toMatchObject({ added: [], unchanged: 2 }); // same bytes: no new capture
  });

  it('records the commit and mission only as stated, and keeps the first capture as the baseline', async () => {
    const a = (await api('POST', '/api/assignments', { projectId, title: 'Restyle home', originalPrompt: 'Restyle' })).json;
    expect((await collect({ commit: 'not-a-commit' })).status).toBe(400);
    writeFileSync(join(repo, 'shots/home.png'), png(40, 30, { x: 10, y: 5, w: 8, h: 6 }));
    const second = (await collect({ commit: 'v1.0.0', assignmentId: a.id })).json;
    expect(second.added).toHaveLength(1);
    expect(second.added[0]).toMatchObject({ screen: 'home', commit: hashes[1], assignmentId: a.id, isBaseline: false });
    expect(second.unchanged).toBe(1);
    const all = await shots();
    expect(all.filter((s) => s.screen === 'home').map((s) => [s.commit, s.isBaseline])).toEqual([[hashes[1], false], [null, true]]);
  });

  it('reports two different captures as different with the changed region, and two identical ones as identical', async () => {
    const [latest, baseline] = (await shots()).filter((s) => s.screen === 'home');
    const changed = (await api('GET', `/api/screenshots/${baseline.id}/compare/${latest.id}`)).json;
    expect(changed).toMatchObject({ identical: false, sameSize: true, changedPixels: 48, totalPixels: 1200, region: { x: 10, y: 5, width: 8, height: 6 } });

    // The same picture saved again under another name: different capture, identical pixels.
    writeFileSync(join(repo, 'shots/home-again.png'), png(40, 30, { x: 10, y: 5, w: 8, h: 6 }));
    const again = (await collect()).json.added[0];
    expect((await api('GET', `/api/screenshots/${latest.id}/compare/${again.id}`)).json).toMatchObject({ identical: true, changedPixels: 0, region: null });

    // Different sizes are different, and the area only one of them has counts as changed.
    const mobile = (await shots()).find((s) => s.screen === 'mobile/home');
    const sizes = (await api('GET', `/api/screenshots/${baseline.id}/compare/${mobile.id}`)).json;
    expect(sizes).toMatchObject({ identical: false, sameSize: false, totalPixels: 1200 });
    expect(sizes.changedPixels).toBeGreaterThan(0);

    // The difference image is a real PNG the size of the comparison, with exactly the changed pixels marked.
    const image = await api('GET', `/api/screenshots/${baseline.id}/difference/${latest.id}.png`);
    expect(image.type).toBe('image/png');
    const mask = PNG.sync.read(image.buffer);
    expect([mask.width, mask.height]).toEqual([40, 30]);
    let marked = 0;
    for (let i = 3; i < mask.data.length; i += 4) if (mask.data[i] !== 0) marked++;
    expect(marked).toBe(48);
    expect(readdirSync(join(dataDir, 'screenshots', projectId)).every((f) => /^[0-9a-f]{64}\.png$/.test(f))).toBe(true); // no difference image is stored
  });

  it('moves the baseline only when asked, and removes stored images with their last capture and with the project', async () => {
    const [latest, baseline] = (await shots()).filter((s) => s.screen === 'home');
    expect((await api('POST', `/api/screenshots/${latest.id}/baseline`)).json.isBaseline).toBe(true);
    expect((await shots()).filter((s) => s.screen === 'home').map((s) => s.isBaseline)).toEqual([true, false]);

    const file = join(dataDir, 'screenshots', projectId, `${baseline.sha256}.png`);
    expect(existsSync(file)).toBe(true);
    await api('DELETE', `/api/screenshots/${baseline.id}`);
    expect(existsSync(file)).toBe(false);
    // Two captures share the bytes of `latest` (home and home-again): the file stays until both are gone.
    await api('DELETE', `/api/screenshots/${latest.id}`);
    expect(existsSync(join(dataDir, 'screenshots', projectId, `${latest.sha256}.png`))).toBe(true);

    await api('DELETE', `/api/projects/${projectId}`);
    expect(existsSync(join(dataDir, 'screenshots', projectId))).toBe(false);
    expect(existsSync(join(repo, 'shots/home.png'))).toBe(true); // the repository's own files are untouched
  });
});
