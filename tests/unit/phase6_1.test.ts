// Phase 6.1 API test: the one prompt copied for an external Claude Code session. Real server, real
// SQLite file, real Git repository, no model. The prompt must be the canonical exports, limited to
// approved work, and reading it must change nothing.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../server/app.ts';

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'mc-p61-')));
const repo = join(tmp, 'sample-repo');
const PROMPT = 'Add a CSV export button in src/reports.tsx.\n  Keep the ```fenced``` part as typed.  ';
let app: ReturnType<typeof createApp>;
let base = '';
let id = '';

async function api(method: string, path: string, body?: unknown) {
  const res = await fetch(base + path, { method, headers: body === undefined ? undefined : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json: any;
  try { json = JSON.parse(text); } catch { /* a text export */ }
  return { status: res.status, json, text, type: res.headers.get('content-type') ?? '' };
}
const prompt = async () => (await api('GET', `/api/assignments/${id}/claude-prompt.md`)).text;
const mine = (text: string) => ({ text, source: 'user' });
const proposed = (text: string) => ({ text, source: 'mission-control' });
const patch = (sections: Record<string, unknown>) => api('PATCH', `/api/assignments/${id}`, { structure: { sections } });

beforeAll(async () => {
  mkdirSync(join(repo, 'src'), { recursive: true });
  writeFileSync(join(repo, 'src/reports.tsx'), 'export const Reports = () => null;\n');
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  execFileSync('git', ['-C', repo, 'add', '-A']);
  execFileSync('git', ['-C', repo, '-c', 'user.name=Sample', '-c', 'user.email=sample@example.invalid', 'commit', '-q', '-m', 'Initial']);
  app = createApp({ dbFile: join(tmp, 'data', 'mc.db'), llm: null });
  await new Promise<void>((r) => app.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
  const project = (await api('POST', '/api/projects', { name: 'Sample', path: repo })).json;
  id = (await api('POST', '/api/assignments', { projectId: project.id, title: 'CSV export', originalPrompt: PROMPT })).json.id;
});
afterAll(async () => {
  await new Promise((r) => app.server.close(r));
  app.db.close();
  rmSync(tmp, { recursive: true, force: true });
});

describe('the Claude Code prompt', () => {
  it('carries the original prompt verbatim and says plainly when nothing is accepted', async () => {
    const res = await api('GET', `/api/assignments/${id}/claude-prompt.md`);
    expect(res.status).toBe(200);
    expect(res.type).toContain('text/markdown');
    expect(res.text).toContain(PROMPT);
    expect(res.text).not.toContain('## Subagent Deployment Instructions'); // no accepted task, so no team to deploy
    expect(res.text).toContain('Mission Control did not start this session and installed nothing for it.');
  });

  it('leaves out everything that is only proposed or undecided, and names it', async () => {
    await patch({ tasks: [mine('Add a CSV export button to the reports page'), proposed('Rewrite the whole reports module')], relevantFiles: [mine('src/reports.tsx'), proposed('src/elsewhere.ts')], approvalConditions: [mine('Ask before adding a dependency')] });
    await api('PATCH', `/api/assignments/${id}`, { structure: { ...(await api('GET', `/api/assignments/${id}`)).json.structure, suggestions: ['Add a PDF export as well'] } });
    const open = (await api('POST', `/api/assignments/${id}/scope-requests`, { description: 'Add an Excel export too', reason: 'Asked for later' })).json;
    const text = await prompt();
    expect(text).toContain('- Add a CSV export button to the reports page');
    expect(text).toContain('- Ask before adding a dependency');
    for (const absent of ['Rewrite the whole reports module', 'src/elsewhere.ts', 'Add a PDF export as well', 'Recommended by Mission Control', 'Optional improvements']) expect(text).not.toContain(absent);
    expect(text).toContain('## Unresolved when this prompt was copied');
    expect(text).toContain('2 recommendations from Mission Control had been neither accepted nor declined.');
    expect(text).toContain('Scope-change request awaiting the user\'s decision, not part of the assignment: Add an Excel export too');
    expect(text).not.toContain('**OPEN**'); // an undecided request is named once, as unresolved, not listed as part of the mission

    // A declined request is recorded as declined; an approved one becomes accepted scope with its provenance.
    await api('POST', `/api/scope-requests/${open.id}/decide`, { decision: 'approved' });
    const approved = await prompt();
    expect(approved).toContain('**APPROVED**');
    expect(approved).toMatch(/- Add an Excel export too \(added by approved scope-change request [0-9a-f]{8}\)/);
    expect(approved).not.toContain('Scope-change request awaiting');
  });

  it('is the canonical exports, once: mission Markdown sections and the deployment instructions verbatim', async () => {
    const before = (await api('GET', `/api/assignments/${id}`)).json;
    await patch(Object.fromEntries(Object.entries(before.structure.sections).map(([key, items]) => [key, (items as any[]).filter((i) => i.source === 'user')])));
    const text = await prompt();
    const markdown = (await api('GET', `/api/assignments/${id}/export.md`)).text;
    const deployment = (await api('GET', `/api/assignments/${id}/team/deployment.md`)).text;
    const team = (await api('GET', `/api/assignments/${id}/team`)).json;
    expect(team.permanent.length + team.specialists.length).toBeGreaterThan(0);
    // With nothing proposed left, the mission part is the Markdown export itself, minus its closing export note's position.
    expect(text.startsWith(markdown.trimEnd())).toBe(true);
    expect(text).toContain(deployment.trimEnd());
    expect(text.match(/## Subagent Deployment Instructions/g)).toHaveLength(1);
    expect(text.match(/## Original prompt \(verbatim\)/g)).toHaveLength(1);
    expect(text).not.toContain('## Unresolved when this prompt was copied');
    // Agent files are not in the prompt, and it says so, naming each permanent agent on the team.
    expect(text).toContain('Agent files are supplied separately.');
    for (const p of team.permanent) expect(text).toContain(`\`${p.agentId}\``);
    expect(text).not.toContain('This session was started by CodeStar Mission Control'); // that sentence belongs to a launched session only
  });

  it('reads records only: no session, run, install or audit entry comes from asking for it', async () => {
    const audit = (await api('GET', '/api/audit')).json.length;
    const updatedAt = (await api('GET', `/api/assignments/${id}`)).json.updatedAt;
    await prompt(); await prompt();
    expect((await api('GET', '/api/audit')).json.length).toBe(audit);
    expect((await api('GET', `/api/assignments/${id}`)).json.updatedAt).toBe(updatedAt);
    expect((await api('GET', '/api/sessions')).json).toEqual([]);
    expect((await api('GET', '/api/runs')).json).toEqual([]);
    expect((await api('GET', `/api/assignments/${id}/enforcement`)).json.install).toBeNull();
    expect(execFileSync('git', ['-C', repo, 'status', '--porcelain'], { encoding: 'utf8' })).toBe('');
    expect((await api('POST', `/api/assignments/${id}/claude-prompt.md`, {})).status).toBeGreaterThanOrEqual(400); // read-only: there is nothing to post to
    expect((await api('GET', '/api/assignments/00000000-0000-4000-8000-000000000000/claude-prompt.md')).status).toBe(404);
  });
});
