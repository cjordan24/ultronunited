#!/usr/bin/env node
// Real-process persistence check: start the server, register a project, stop the process,
// start a new process on the same data directory, and confirm the project is still there.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PORT = 4398;
const dataDir = mkdtempSync(join(tmpdir(), 'mc-restart-'));
const base = `http://127.0.0.1:${PORT}/api`;

async function boot() {
  const child = spawn('npx', ['tsx', 'server/index.ts'], { env: { ...process.env, MC_PORT: String(PORT), MC_DATA_DIR: dataDir }, stdio: 'ignore' });
  for (let i = 0; i < 50; i++) {
    try { if ((await fetch(`${base}/meta`)).ok) return child; } catch { /* not listening yet */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  child.kill();
  throw new Error('Server did not start within 10 seconds.');
}
const halt = (child) => new Promise((r) => { child.on('exit', r); child.kill('SIGTERM'); });

let failed = false;
try {
  let server = await boot();
  const created = await (await fetch(`${base}/projects`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Restart check', path: process.cwd() }),
  })).json();
  console.log(`process 1 (pid ${server.pid}): registered project ${created.id}`);
  await halt(server);
  console.log('process 1: stopped');

  server = await boot();
  const projects = await (await fetch(`${base}/projects`)).json();
  const rules = await (await fetch(`${base}/policies`)).json();
  await halt(server);
  const ok = projects.length === 1 && projects[0].id === created.id && projects[0].name === 'Restart check' && rules.length === 17;
  console.log(`process 2 (pid ${server.pid}): projects=${projects.length} sameId=${projects[0]?.id === created.id} constitutionRules=${rules.length}`);
  console.log(ok ? 'PASS: data persisted across a process restart' : 'FAIL: data did not persist');
  failed = !ok;
} catch (err) {
  console.error(`FAIL: ${err.message}`);
  failed = true;
} finally {
  rmSync(dataDir, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
