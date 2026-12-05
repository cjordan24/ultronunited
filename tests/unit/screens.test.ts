// The screen map: the capture file a session writes beside its pictures, what Git can count since it, pins on a picture as screen
// nodes, the files a pin may belong to, and the handoffs. Real server, real SQLite file, real Git repository, no model.
// Mission Control makes no picture and starts nothing: the pictures here are written by the test, as a session would write them.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../server/app.ts';

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'mc-screens-')));
const repo = join(tmp, 'sample-repo');
let app: ReturnType<typeof createApp>;
let base = '';
let pid = '';

async function api(method: string, path: string, body?: unknown) {
  const res = await fetch(base + path, { method, headers: body === undefined ? undefined : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json: any;
  try { json = JSON.parse(text); } catch { /* a text export */ }
  return { status: res.status, json, text };
}
const write = (rel: string, text: string | Buffer) => { mkdirSync(join(repo, rel, '..'), { recursive: true }); writeFileSync(join(repo, rel), text); };
const git = (...args: string[]) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).trim();
const commit = (msg: string) => { git('add', '-A'); git('-c', 'user.name=Sample', '-c', 'user.email=sample@example.invalid', 'commit', '-q', '-m', msg); };
const png = (w: number, h: number, rgb: [number, number, number], box?: [number, number, number, number]) => {
  const p = new PNG({ width: w, height: h });
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const hot = box && x >= box[0] && x < box[0] + box[2] && y >= box[1] && y < box[1] + box[3];
    const i = (y * w + x) * 4;
    p.data[i] = hot ? 250 : rgb[0]; p.data[i + 1] = hot ? 200 : rgb[1]; p.data[i + 2] = hot ? 60 : rgb[2]; p.data[i + 3] = 255;
  }
  return PNG.sync.write(p);
};
function hashTree(dir: string): string {
  const h = createHash('sha1');
  const walk = (d: string) => { for (const name of readdirSync(d).sort()) { const p = join(d, name); if (statSync(p).isDirectory()) walk(p); else h.update(p).update(readFileSync(p)); } };
  walk(dir);
  return h.digest('hex');
}
const view = async () => (await api('GET', `/api/projects/${pid}/screens`)).json;
const manifest = (extra: Record<string, unknown> = {}) => JSON.stringify({
  commit: git('rev-parse', 'HEAD'), branch: 'main', dirty: false, capturedAt: '2026-12-05T10:00:00Z', command: 'node scripts/capture-screens.mjs',
  screens: [{ file: 'desktop/studio.png', title: 'Studio', how: 'Open the app' }, { file: 'desktop/library.png', title: 'Library' }, { file: 'mobile/studio.png' }],
  skipped: [{ name: 'account', reason: 'Needs a sign-in' }], ...extra,
});

beforeAll(async () => {
  write('package.json', JSON.stringify({ name: 'sample', scripts: { dev: 'vite', test: 'vitest run' }, devDependencies: { vitest: '1' } }));
  write('src/ui/Toolbar.tsx', `// The studio toolbar.\nexport function Toolbar() {\n  return (<nav><button>Add light</button><button>Delete light</button></nav>);\n}\n`);
  write('src/ui/Library.tsx', `export function Library() {\n  return (<div><button>Open equipment library</button></div>);\n}\n`);
  write('tests/unit/toolbar.test.ts', `import { Toolbar } from '../../src/ui/Toolbar.tsx';\nToolbar();\n`);
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  commit('Initial');
  app = createApp({ dbFile: join(tmp, 'data', 'mc.db'), llm: null });
  await new Promise<void>((r) => app.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
  pid = (await api('POST', '/api/projects', { name: 'Sample', path: repo })).json.id;
});
afterAll(async () => {
  await new Promise((r) => app.server.close(r));
  app.db.close();
  rmSync(tmp, { recursive: true, force: true });
});

describe('before any picture exists', () => {
  it('says so, and the capture handoff already tells a session what to make', async () => {
    const v = await view();
    expect(v.folder).toBe('');
    expect(v.screens).toEqual([]);
    expect(v.since.state).toBe('unknown');
    const h = await api('GET', `/api/projects/${pid}/screens/capture-handoff.md`);
    expect(h.status).toBe(200);
    expect(h.text).toContain('# Capture the screens of Sample');
    expect(h.text).toContain('audits/screens/desktop/<name>.png'); // the default folder, until one is named
    expect(h.text).toContain('Change no source file of the program');
    expect(h.text).toContain('Never use a real account');
    expect(h.text).toContain('Do not commit, push or deploy');
    expect(h.text).toContain('`npm run dev`');
    expect(h.text).toContain('Add light'); // a candidate screen, from the scan's own controls
  });
});

describe('the capture file and the collected pictures', () => {
  it('reads what a session left in the folder, and collects the pictures without inventing a commit', async () => {
    expect((await api('PATCH', `/api/projects/${pid}`, { screenshotDir: 'audits/screens' })).status).toBe(200);
    write('audits/screens/desktop/studio.png', png(160, 100, [20, 20, 40], [10, 10, 40, 12]));
    write('audits/screens/desktop/library.png', png(160, 100, [30, 40, 20]));
    write('audits/screens/mobile/studio.png', png(40, 90, [40, 20, 20]));
    write('audits/screens/screens.json', manifest());
    const before = hashTree(repo);
    const v = await view();
    expect(hashTree(repo)).toBe(before); // reading writes nothing
    expect(v.manifest.command).toBe('node scripts/capture-screens.mjs');
    expect(v.manifest.skipped).toEqual([{ name: 'account', reason: 'Needs a sign-in' }]);
    expect(v.screens.map((s: any) => s.name)).toEqual(['desktop/studio', 'desktop/library', 'mobile/studio']); // the capture file's order
    expect(v.screens[0]).toMatchObject({ title: 'Studio', how: 'Open the app', group: 'desktop', latest: null, onDiskNotCollected: true });
    expect(v.onDiskNotCollected).toBe(3);
    expect(v.since.state).toBe('same'); // the folder itself is not a change to the program
    expect(v.repo.uncommitted).toBe(0);

    const got = await api('POST', `/api/projects/${pid}/screenshots/collect`, { commit: '' });
    expect(got.json.added).toHaveLength(3);
    const after = await view();
    expect(after.onDiskNotCollected).toBe(0);
    expect(after.screens[0].latest).toMatchObject({ width: 160, height: 100, commit: null }); // the capture file's commit is not recorded unless the user states it
    expect(after.screens[0].baseline.id).toBe(after.screens[0].latest.id);
  });

  it('records the commit only when the user states it', async () => {
    write('audits/screens/desktop/library.png', png(160, 100, [60, 60, 20]));
    expect((await view()).screens.find((s: any) => s.name === 'desktop/library').onDiskNotCollected).toBe(true);
    const got = await api('POST', `/api/projects/${pid}/screenshots/collect`, { commit: git('rev-parse', 'HEAD').slice(0, 7) });
    expect(got.json.added).toHaveLength(1);
    expect(got.json.added[0].commit).toBe(git('rev-parse', 'HEAD'));
    expect((await api('POST', `/api/projects/${pid}/screenshots/collect`, { commit: 'nope-not-a-commit' })).status).toBe(400);
  });

  it('counts what changed since the capture, from Git, and says nothing about how it looks', async () => {
    write('src/ui/Toolbar.tsx', `// The studio toolbar.\nexport function Toolbar() {\n  return (<nav><button>Add light</button><button>Delete light</button><button>Group lights</button></nav>);\n}\n`);
    let v = await view();
    expect(v.since).toMatchObject({ state: 'behind', commits: 0, changedFiles: ['src/ui/Toolbar.tsx'] });
    expect(v.repo.uncommitted).toBe(1);
    commit('Add a control');
    v = await view();
    expect(v.since).toMatchObject({ state: 'behind', commits: 1 });
    expect(v.since.basis).toContain('Git');
  });

  it('shows a problem with the capture file instead of failing, and never follows a link', async () => {
    write('audits/screens/screens.json', '{ not json');
    let v = await view();
    expect(v.manifest).toBeNull();
    expect(v.manifestProblem).toContain('could not be read as JSON');
    write('audits/screens/screens.json', JSON.stringify({ screens: 'no' }));
    expect((await view()).manifestProblem).toContain('not in the expected shape');
    rmSync(join(repo, 'audits/screens/screens.json'));
    symlinkSync('/etc/hosts', join(repo, 'audits/screens/screens.json'));
    v = await view();
    expect(v.manifest).toBeNull();
    expect(v.manifestProblem).toContain('not a plain file');
    rmSync(join(repo, 'audits/screens/screens.json'));
    write('audits/screens/screens.json', manifest({ commit: 'abcdef1234567' }));
    expect((await view()).since).toMatchObject({ state: 'unknown' });
    write('audits/screens/screens.json', manifest());
  });
});

describe('pins', () => {
  let pin: any;
  it('a pin is a screen node on a picture: untested, the user\'s, and kept by every refresh', async () => {
    const region = { screen: 'desktop/studio', x: 0.0625, y: 0.1, w: 0.25, h: 0.12 };
    pin = (await api('POST', `/api/projects/${pid}/program/nodes`, { name: 'Add light button', kind: 'ui', region })).json;
    expect(pin).toMatchObject({ kind: 'ui', origin: 'user', status: 'untested', region });
    expect(pin.key).toMatch(/^pin:/);
    await api('POST', `/api/projects/${pid}/program/refresh`);
    write('src/ui/Extra.tsx', 'export function Extra() { return <button>Extra</button>; }\n');
    await api('POST', `/api/projects/${pid}/program/refresh`);
    const g = (await api('GET', `/api/projects/${pid}/program`)).json;
    expect(g.nodes.find((n: any) => n.id === pin.id)).toMatchObject({ present: true, region });
    expect((await view()).screens.find((s: any) => s.name === 'desktop/studio').pins).toBe(1);
  });

  it('refuses a region outside the picture, and a pin that is not a screen item', async () => {
    const bad = (region: unknown, kind = 'ui') => api('POST', `/api/projects/${pid}/program/nodes`, { name: 'x', kind, region });
    expect((await bad({ screen: 'desktop/studio', x: 0.9, y: 0, w: 0.3, h: 0.1 })).status).toBe(400);
    expect((await bad({ screen: 'desktop/studio', x: 0, y: 0, w: 0, h: 0.1 })).status).toBe(400);
    expect((await bad({ screen: 'desktop/studio', x: 0, y: 0, w: 0.1, h: 0.1 }, 'function')).status).toBe(400);
  });

  it('moves, and only a pin has a region', async () => {
    const moved = { screen: 'desktop/studio', x: 0.5, y: 0.5, w: 0.25, h: 0.12 };
    expect((await api('PATCH', `/api/program/nodes/${pin.id}`, { region: moved })).json.region).toEqual(moved);
    const g = (await api('GET', `/api/projects/${pid}/program`)).json;
    const scanned = g.nodes.find((n: any) => n.kind === 'ui' && n.origin === 'scan');
    expect((await api('PATCH', `/api/program/nodes/${scanned.id}`, { region: moved })).status).toBe(400);
  });

  it('suggests files from the words in a pin, as candidates with their reason', async () => {
    await api('PATCH', `/api/program/nodes/${pin.id}`, { desired: 'Make the Add light button larger' });
    const c = (await api('GET', `/api/program/nodes/${pin.id}/candidates`)).json;
    expect(c[0]).toMatchObject({ file: 'src/ui/Toolbar.tsx' });
    expect(c[0].why).toContain('Add light');
    expect(c.map((x: any) => x.file)).not.toContain('tests/unit/toolbar.test.ts');
  });
});

describe('from a pin to a handoff', () => {
  it('warns when a pin has no files, then names the picture, the place and the capture command in the prompt', async () => {
    const pinKey = (await api('GET', `/api/projects/${pid}/program`)).json.nodes.find((n: any) => n.key.startsWith('pin:')).key;
    const p = (await api('POST', `/api/projects/${pid}/proposals`, { kind: 'improve', title: 'Larger Add light button', rationale: '', targets: [pinKey], origin: 'user' })).json;
    let w = (await api('POST', `/api/proposals/${p.id}/workflow`)).json;
    expect(w.warnings.join(' ')).toContain('has no files yet');
    const id = (await api('GET', `/api/projects/${pid}/program`)).json.nodes.find((n: any) => n.key === pinKey).id;
    await api('PATCH', `/api/program/nodes/${id}`, { files: ['src/ui/Toolbar.tsx'] });
    w = (await api('POST', `/api/proposals/${p.id}/workflow`)).json;
    expect(w.warnings.join(' ')).not.toContain('has no files yet');
    expect(w.proposal.workflow.acceptance.join(' ')).toContain('On screen desktop/studio');
    const md = (await api('GET', `/api/proposals/${p.id}/prompt.md`)).text;
    expect(md).toContain('## On screen');
    expect(md).toContain('screen `desktop/studio`');
    expect(md).toContain('50% from the left');
    expect(md).toContain('audits/screens/desktop/studio.png');
    expect(md).toContain('node scripts/capture-screens.mjs');
    expect(md).toContain('Make the Add light button larger');
    expect(md).toContain('`src/ui/Toolbar.tsx`');
  });
});

describe('an exchange with a program that already has files for it', () => {
  it('extends the files named for that program instead of planning a second exporter', async () => {
    write('src/export/camplot-export.js', '// Writes the CamPlot files.\nexport function writeCamplotFiles() { return []; }\n');
    await api('POST', `/api/projects/${pid}/program/refresh`);
    const ext = (await api('POST', `/api/projects/${pid}/program/nodes`, { name: 'CamPlot', kind: 'external', link: 'https://camplot.studio/app', interfaces: [{ direction: 'receive', format: 'PDF ground plan', note: '', status: 'assumed' }, { direction: 'send', format: 'PDF export', note: '', status: 'assumed' }] })).json;
    const ours = (await api('GET', `/api/projects/${pid}/program`)).json.nodes.find((n: any) => n.key === 'fn:src/export/camplot-export.js#writeCamplotFiles');
    const p = (await api('POST', `/api/projects/${pid}/proposals`, { kind: 'connect', title: 'Exchange with CamPlot', targets: [ext.key, ours.key], origin: 'user' })).json;
    const w = (await api('POST', `/api/proposals/${p.id}/workflow`)).json;
    expect(w.warnings.join(' ')).toContain('already exist: src/export/camplot-export.js');
    const files = w.proposal.workflow.tasks.flatMap((t: any) => t.files);
    expect(files).toContain('src/export/camplot-export.js');
    expect(files.filter((f: string) => /exchange-camplot/.test(f))).toEqual([]); // no second exporter file is invented
  });
});
