// M5: the legacy installation and this successor run side by side, each on its own port and data, and the
// legacy installation is left exactly as it was. Also a restore rehearsal: the legacy server runs on a copy of
// the M0 backup, checked against its SHA256SUMS first. Run by hand or through the recorder:
//   node scripts/record-test.mjs "side by side" -- node scripts/side-by-side-check.mjs
// It starts each installation's own `npm run serve` (no build, so nothing is written into the legacy folder):
// legacy on its default port 4317 with MC_DATA_DIR pointed at the restored copy, the successor on its default
// port 4327 with its own data/. Both are stopped at the end. Nothing is started if either port is in use.
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SUCC = realpathSync(join(dirname(fileURLToPath(import.meta.url)), '..'));
const LEGACY = dirname(SUCC);
const BACKUP = join(LEGACY, 'ultron-backups/2026-12-10-M0');
const OURS = ['Ultron-Agent-Task-Manager', 'ultron-backups', 'ultron-task-manager']; // folders the legacy checkout sees as untracked
const sha = (f) => createHash('sha256').update(readFileSync(f)).digest('hex');
const git = (...a) => execFileSync('git', ['-C', LEGACY, ...a], { encoding: 'utf8' }).trim();
const failures = [];
const check = (ok, what) => { if (!ok) failures.push(what); return ok; };

function legacyFingerprint() {
  const data = join(LEGACY, 'data');
  return {
    head: git('rev-parse', 'HEAD'),
    refs: git('for-each-ref', '--format=%(refname) %(objectname)'),
    worktrees: git('worktree', 'list', '--porcelain'),
    status: git('status', '--porcelain', '--', '.', ...OURS.map((o) => `:!${o}`)),
    remotes: git('remote', '-v'),
    data: ['mission-control.db', 'mission-control.db-wal', 'mission-control.db-shm'].map((f) => join(data, f)).filter(existsSync)
      .map((f) => [f.slice(LEGACY.length + 1), sha(f), statSync(f).mtimeMs]),
    dist: existsSync(join(LEGACY, 'dist/index.html')) ? sha(join(LEGACY, 'dist/index.html')) : null,
  };
}
const portFree = (port) => { try { execFileSync('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN'], { stdio: 'pipe' }); return false; } catch { return true; } };
for (const p of [4317, 4327]) if (!portFree(p)) { console.error(`Port ${p} is in use; nothing was started. Stop whatever is serving there first.`); process.exit(2); }

const before = legacyFingerprint();
const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'mc-side-by-side-')));
const legacyData = join(scratch, 'legacy-data');
mkdirSync(legacyData);

// Restore rehearsal: the backup is checked against its sums, then copied (never opened in place).
const sums = Object.fromEntries(readFileSync(join(BACKUP, 'SHA256SUMS'), 'utf8').trim().split('\n').map((l) => l.split(/\s+\*?/)).map(([h, f]) => [f, h]));
check(sums['mission-control.backup.db'] === sha(join(BACKUP, 'mission-control.backup.db')), 'the backup database matches SHA256SUMS');
copyFileSync(join(BACKUP, 'mission-control.backup.db'), join(legacyData, 'mission-control.db'));

const servers = [];
function serve(name, cwd, env) {
  const child = spawn('npm', ['run', 'serve'], { cwd, env: { ...process.env, ...env }, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', (d) => { out += d; }); child.stderr.on('data', (d) => { out += d; });
  servers.push({ name, child, out: () => out });
}
const legacyEnv = { MC_DATA_DIR: legacyData }; delete process.env.MC_PORT; delete process.env.MC_DATA_DIR;
serve('legacy', LEGACY, legacyEnv);
serve('successor', SUCC, {});

// node:http, not fetch: fetch does not send a Host header set by hand.
const req = (port, path, headers = {}) => new Promise((resolve) => {
  const r = request({ host: '127.0.0.1', port, path, headers }, (res) => { let text = ''; res.on('data', (d) => { text += d; }); res.on('end', () => resolve({ status: res.statusCode, text })); });
  r.on('error', () => resolve({ status: 0, text: '' }));
  r.end();
});
async function ready(port) {
  for (let i = 0; i < 120; i++) { if ((await req(port, '/api/projects')).status === 200) return true; await new Promise((r) => setTimeout(r, 500)); }
  return false;
}
const report = {};
try {
  const up = { legacy: await ready(4317), successor: await ready(4327) };
  check(up.legacy, 'the legacy server answered on 4317'); check(up.successor, 'the successor answered on 4327');
  for (const [name, port] of [['legacy', 4317], ['successor', 4327]]) {
    const page = await req(port, '/');
    const projects = await req(port, '/api/projects');
    const foreign = await req(port, '/api/projects', { Host: 'example.com' });
    const models = await req(port, '/api/session-models');
    const pid = servers.find((s) => s.name === name).child.pid;
    let dbOpen = '';
    try { dbOpen = execFileSync('lsof', ['-nP', '-a', '-g', String(pid), '-Fn'], { encoding: 'utf8' }).split('\n').filter((l) => l.startsWith('n') && l.endsWith('mission-control.db')).map((l) => l.slice(1))[0] ?? ''; } catch { /* none */ }
    report[name] = { port, page: page.status, pageIsApp: /<div id="root">/.test(page.text), projects: projects.status === 200 ? JSON.parse(projects.text).length : null, foreignHost: foreign.status, sessionModels: models.status, database: dbOpen };
  }
  check(report.legacy.page === 200 && report.legacy.pageIsApp, 'legacy serves its interface');
  check(report.successor.page === 200 && report.successor.pageIsApp, 'successor serves its interface');
  check(report.legacy.foreignHost === 403 && report.successor.foreignHost === 403, 'both refuse a foreign Host');
  check(report.legacy.sessionModels === 404 && report.successor.sessionModels === 200, 'different code: only the successor has the task manager\'s session models');
  check(report.legacy.database === join(legacyData, 'mission-control.db'), 'legacy uses the restored copy');
  check(report.successor.database === join(SUCC, 'data/mission-control.db'), 'successor uses its own data/');
  check(report.legacy.projects > 0, 'the restored copy holds the legacy projects');
} finally {
  for (const s of servers) { try { process.kill(-s.child.pid, 'SIGTERM'); } catch { /* ended */ } }
  await new Promise((r) => setTimeout(r, 1500));
  for (const s of servers) { try { process.kill(-s.child.pid, 'SIGKILL'); } catch { /* ended */ } }
}
check(portFree(4317) && portFree(4327), 'both servers stopped');
const after = legacyFingerprint();
check(JSON.stringify(after) === JSON.stringify(before), 'the legacy checkout, refs, worktrees, remotes, database and build are unchanged');
rmSync(scratch, { recursive: true, force: true });
console.log(JSON.stringify({ report, legacyFingerprint: { head: before.head, remotes: before.remotes.split('\n').length, data: before.data.map(([f, h]) => [f, h.slice(0, 16)]) }, unchanged: JSON.stringify(after) === JSON.stringify(before), failures }, null, 2));
if (failures.length) { for (const s of servers) console.error(`--- ${s.name} output ---\n${s.out().slice(-1500)}`); process.exit(1); }
