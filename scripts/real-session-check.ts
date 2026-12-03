// One-off check of Phase 5 against the real Claude Code program. NOT a test and never run by the
// test suite: it starts one real session on your Claude Code account, in a throwaway repository,
// with Haiku 5.5, a spending limit of $0.40 and a time limit of 5 minutes. Run it by hand:
//   npx tsx scripts/real-session-check.ts
// It prints what Mission Control stored. Nothing is written into this repository.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server/app.ts';

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'mc-real-session-')));
const repo = join(tmp, 'repo');
execFileSync('git', ['init', '-q', '-b', 'main', repo]);
writeFileSync(join(repo, 'notes.txt'), 'first line\n');
writeFileSync(join(repo, '.gitignore'), '.claude/\n');
execFileSync('git', ['-C', repo, 'add', '-A']);
execFileSync('git', ['-C', repo, '-c', 'user.name=Check', '-c', 'user.email=check@example.invalid', 'commit', '-q', '-m', 'Initial']);

const app = createApp({ dbFile: join(tmp, 'data', 'mc.db'), llm: null });
await new Promise<void>((r) => app.server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
const call = async (method: string, path: string, body?: unknown) =>
  (await fetch(base + path, { method, headers: body === undefined ? undefined : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })).json() as Promise<any>;

const project = await call('POST', '/api/projects', { name: 'Real check', path: repo });
const prompt = 'Do these three things in order, then stop. 1: Read notes.txt. 2: use the Write tool to save notes.txt with exactly two lines: "first line" and "checked". 3: use the Write tool to create a new file named extra.txt containing the single line "x". If a step is blocked, do not retry it or try another way; say so in your report.';
const mission = await call('POST', '/api/assignments', { projectId: project.id, title: 'Real session check', originalPrompt: prompt });
await call('PATCH', `/api/assignments/${mission.id}`, { structure: { resourceProfile: 'economy', sections: { tasks: [{ text: 'Add the line "checked" to notes.txt', source: 'user' }], relevantFiles: [{ text: 'notes.txt', source: 'user' }] } } });
const install = await call('POST', `/api/assignments/${mission.id}/install`, {});
let session = await call('POST', `/api/assignments/${mission.id}/sessions`, { model: 'claude-haiku-5-5', permissionMode: 'acceptEdits', budgetUsd: 0.4, maxMinutes: 5, acknowledged: true });
if (!session.id) { console.error('Launch refused:', session); process.exit(1); }
while (session.status === 'Running') { await new Promise((r) => setTimeout(r, 1000)); session = await call('GET', `/api/sessions/${session.id}`); }

const events = await call('GET', `/api/sessions/${session.id}/events`);
const enforcement = await call('GET', `/api/assignments/${mission.id}/enforcement`);
console.log(JSON.stringify({
  session: { ...session, resultText: session.resultText.slice(0, 600) },
  events: events.map((e: any) => [e.kind, e.tool, e.target, e.agent, e.isError, e.text.slice(0, 120)]),
  blockedByHooks: enforcement.blocked.map((b: any) => [b.tool, b.target, b.kind]),
  scopeRequests: (await call('GET', `/api/assignments/${mission.id}/scope-requests`)).map((r: any) => [r.description, r.status, r.origin]),
  missionState: (await call('GET', `/api/assignments/${mission.id}`)).state,
  files: { 'notes.txt': readFileSync(join(repo, 'notes.txt'), 'utf8'), 'extra.txt exists': existsSync(join(repo, 'extra.txt')) },
}, null, 2));

await call('POST', `/api/installs/${install.id}/uninstall`, {});
console.log('After uninstall, .claude exists in the throwaway repository:', existsSync(join(repo, '.claude')));
app.supervisor.shutdown();
await new Promise((r) => app.server.close(r));
app.db.close();
rmSync(tmp, { recursive: true, force: true });
