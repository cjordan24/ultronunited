// API tests against a real server on an ephemeral port and a real SQLite file in a temp directory.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../server/app.ts';

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'mc-test-')));
const dbFile = join(tmp, 'data', 'mc.db');
const repo = join(tmp, 'sample-repo');
let app: ReturnType<typeof createApp>;
let base: string;

async function start() {
  app = createApp({ dbFile });
  await new Promise<void>((r) => app.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
}
async function stop() {
  await new Promise((r) => app.server.close(r));
  app.db.close();
}
async function api(method: string, path: string, body?: unknown) {
  const res = await fetch(base + path, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json: any;
  try { json = JSON.parse(text); } catch { /* text export */ }
  return { status: res.status, json, text };
}

beforeAll(async () => {
  mkdirSync(join(repo, 'src'), { recursive: true });
  writeFileSync(join(repo, 'package.json'), JSON.stringify({ scripts: { test: 'vitest run', build: 'vite build' }, devDependencies: { vitest: '1', '@playwright/test': '1' } }));
  writeFileSync(join(repo, 'src', 'main.ts'), 'export {};\n');
  writeFileSync(join(repo, 'CLAUDE.md'), '# rules\n');
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  execFileSync('git', ['-C', repo, 'add', '.']);
  execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '-m', 'init']);
  mkdirSync(join(tmp, 'not-a-repo'));
  await start();
});
afterAll(async () => {
  await stop();
  rmSync(tmp, { recursive: true, force: true });
});

describe('project registry', () => {
  let id: string;

  it('rejects paths that are not repository roots', async () => {
    expect((await api('POST', '/api/projects', { name: 'x', path: 'relative/path' })).status).toBe(400);
    expect((await api('POST', '/api/projects', { name: 'x', path: join(tmp, 'missing') })).status).toBe(400);
    expect((await api('POST', '/api/projects', { name: 'x', path: join(tmp, 'not-a-repo') })).status).toBe(400);
    const sub = await api('POST', '/api/projects', { name: 'x', path: join(repo, 'src') });
    expect(sub.status).toBe(400);
    expect(sub.json.error).toContain('not its root');
  });

  it('registers a repository and scans it read-only', async () => {
    const res = await api('POST', '/api/projects', { name: 'Sample', path: repo });
    expect(res.status).toBe(200);
    id = res.json.id;
    expect(res.json.scan.gitBranch).toBe('main');
    expect(res.json.scan.gitHead).toMatch(/^[0-9a-f]{7,}$/);
    expect(res.json.scan.commands).toEqual([{ name: 'test', command: 'vitest run' }, { name: 'build', command: 'vite build' }]);
    expect(res.json.scan.testingFrameworks).toEqual(['Playwright', 'Vitest']);
    expect(res.json.scan.hasClaudeMd).toBe(true);
    expect(execFileSync('git', ['-C', repo, 'status', '--porcelain'], { encoding: 'utf8' })).toBe('');
  });

  it('refuses to register the same repository twice', async () => {
    expect((await api('POST', '/api/projects', { name: 'Again', path: repo })).status).toBe(409);
  });

  it('edits project knowledge and records reopening', async () => {
    const patched = await api('PATCH', `/api/projects/${id}`, { architectureSummary: 'Vite SPA', knownFailures: 'flaky e2e', activePhase: 'Phase 3' });
    expect(patched.json.architectureSummary).toBe('Vite SPA');
    const opened = await api('POST', `/api/projects/${id}/open`);
    expect(opened.json.lastOpenedAt).toBeTruthy();
  });

  it('persists projects and edited policies across a restart', async () => {
    await api('PATCH', '/api/policies/const-reuse', { rule: 'Edited rule text.', enabled: false });
    await stop();
    await start(); // same database file, new process state
    const projects = (await api('GET', '/api/projects')).json;
    expect(projects).toHaveLength(1);
    expect(projects[0]).toMatchObject({ name: 'Sample', path: repo, architectureSummary: 'Vite SPA', activePhase: 'Phase 3' });
    const reuse = (await api('GET', '/api/policies')).json.find((p: any) => p.id === 'const-reuse');
    expect(reuse).toMatchObject({ rule: 'Edited rule text.', enabled: false }); // seeding did not overwrite the edit
  });
});

describe('policies', () => {
  it('seeds the 17-rule constitution exactly once', async () => {
    const rules = (await api('GET', '/api/policies')).json;
    expect(rules).toHaveLength(17);
    expect(rules.every((p: any) => p.scope === 'global' && p.builtin)).toBe(true);
  });

  it('adds, edits and removes project rules but never deletes constitution rules', async () => {
    const projectId = (await api('GET', '/api/projects')).json[0].id;
    const created = await api('POST', '/api/policies', { projectId, title: 'No CDN', rule: 'Do not add CDN dependencies.', category: 'scope' });
    expect(created.json).toMatchObject({ scope: 'project', projectId, builtin: false, enabled: true });
    expect((await api('GET', `/api/policies?projectId=${projectId}`)).json).toHaveLength(1);
    expect((await api('PATCH', `/api/policies/${created.json.id}`, { detail: 'Bundle locally.' })).json.detail).toBe('Bundle locally.');
    expect((await api('DELETE', `/api/policies/${created.json.id}`)).status).toBe(200);
    expect((await api('DELETE', '/api/policies/const-approved-scope')).status).toBe(400);
    expect((await api('GET', '/api/policies')).json).toHaveLength(17);
  });
});

describe('permanent agents', () => {
  it('defines nine agents; supervisors cannot edit files', async () => {
    const agents = (await api('GET', '/api/agents')).json;
    expect(agents).toHaveLength(9);
    for (const a of agents) {
      expect(a.readOnly).toBe(true);
      expect(a.tools).not.toContain('Edit');
      expect(a.tools).not.toContain('Write');
      for (const field of ['activation', 'responsibilities', 'exclusions', 'reportFormat', 'completionCriteria']) expect(a[field].length).toBeGreaterThan(0);
    }
  });

  it('exports a Claude Code subagent Markdown file', async () => {
    const res = await api('GET', '/api/agents/scope-controller.md');
    const [, frontmatter, body] = res.text.split(/^---$/m);
    expect(frontmatter).toMatch(/^name: scope-controller$/m);
    expect(frontmatter).toMatch(/^description: ".+"$/m);
    expect(frontmatter).toMatch(/^tools: Read, Grep, Glob$/m);
    expect(frontmatter).toMatch(/^model: haiku$/m);
    expect(body).toContain('You are the Scope Controller.');
    expect((await api('GET', '/api/agents/nope.md')).status).toBe(404);
  });

  it('exports a manifest in the --agents shape and does not claim a launch', async () => {
    const manifest = (await api('GET', '/api/agents/manifest.json')).json;
    expect(Object.keys(manifest.agents)).toHaveLength(9);
    expect(Object.keys(manifest.agents['software-architect']).sort()).toEqual(['description', 'model', 'prompt', 'tools']);
    expect(manifest.note).toContain('Nothing in this file has been installed or launched');
  });
});

describe('assignments', () => {
  const prompt = '  Add dark mode.\n\n```js\nconst a = `x`;\n```\tTrailing tab and spaces   \n';
  let id: string;
  let projectId: string;

  it('preserves the original prompt byte-for-byte', async () => {
    projectId = (await api('GET', '/api/projects')).json[0].id;
    const res = await api('POST', '/api/assignments', { projectId, title: 'Dark mode', originalPrompt: prompt });
    expect(res.status).toBe(200);
    id = res.json.id;
    expect(res.json.originalPrompt).toBe(prompt);
    expect(res.json.state).toBe('Draft');
  });

  it('pre-fills only policy-derived approval conditions, tagged as Mission Control recommendations', async () => {
    const a = (await api('GET', `/api/assignments/${id}`)).json;
    expect(Object.keys(a.structure.sections)).toEqual(['approvalConditions']);
    expect(a.structure.sections.approvalConditions).toHaveLength(2);
    expect(a.structure.sections.approvalConditions.every((i: any) => i.source === 'mission-control')).toBe(true);
  });

  it('refuses any attempt to change the original prompt', async () => {
    expect((await api('PATCH', `/api/assignments/${id}`, { originalPrompt: 'rewritten' })).status).toBe(400);
    expect(() => app.db.prepare('UPDATE assignments SET original_prompt = ? WHERE id = ?').run('rewritten', id)).toThrow(/immutable/);
    expect((await api('GET', `/api/assignments/${id}`)).json.originalPrompt).toBe(prompt);
  });

  it('verifies relevant files against the repository and ignores client-supplied verification', async () => {
    const structure = {
      intent: 'Let users switch to a dark theme.',
      resourceProfile: 'economy',
      sections: {
        explicitObjectives: [{ text: 'Add a dark mode toggle', source: 'user' }],
        relevantFiles: [
          { text: 'src/main.ts', source: 'user' },
          { text: 'src/missing.ts', source: 'user', verified: true },
          { text: '../../etc/passwd', source: 'user', verified: true },
          { text: '/etc/passwd', source: 'user', verified: true },
        ],
      },
    };
    const res = await api('PATCH', `/api/assignments/${id}`, { structure });
    expect(res.status).toBe(200);
    expect(res.json.structure.sections.relevantFiles.map((f: any) => f.verified)).toEqual([true, false, false, false]);
    expect(res.json.originalPrompt).toBe(prompt);
  });

  it('exports Markdown that separates user requirements from recommendations', async () => {
    await api('PATCH', `/api/assignments/${id}`, {
      structure: {
        intent: 'Let users switch to a dark theme.',
        sections: {
          explicitObjectives: [{ text: 'Add a dark mode toggle', source: 'user' }],
          approvalConditions: [{ text: 'Ask before adding a dependency', source: 'mission-control' }],
        },
      },
    });
    const md = (await api('GET', `/api/assignments/${id}/export.md`)).text;
    expect(md).toContain(prompt); // verbatim, inside a fence longer than the prompt's own backticks
    expect(md).toContain('````text\n');
    expect(md).toContain('**Stated by the user**\n- Add a dark mode toggle');
    expect(md).toContain('**Recommended by Mission Control** (not mandatory unless the user accepts)\n- Ask before adding a dependency');
    expect(md).toContain('- Work only within the approved assignment.');
    expect(md).not.toContain('Edited rule text.'); // that rule was disabled earlier
  });

  it('exports JSON carrying the original prompt', async () => {
    const res = await api('GET', `/api/assignments/${id}/export.json?download`);
    expect(res.json.assignment.originalPrompt).toBe(prompt);
    expect(res.json.format).toBe('codestar-assignment/1');
  });

  it('builds handoffs from the template and the linked assignment only', async () => {
    const initial = (await api('POST', '/api/handoffs', { projectId, assignmentId: id, kind: 'initial', title: 'Dark mode' })).json;
    expect(initial.sections.objectives).toContain('- Add a dark mode toggle');
    expect(initial.sections.approvals).toContain('(Mission Control recommendation)');

    const final = (await api('POST', '/api/handoffs', { projectId, kind: 'final', title: 'Dark mode' })).json;
    expect(Object.keys(final.sections)).toHaveLength(12);
    expect(Object.values(final.sections).every((v) => v === '')).toBe(true); // nothing invented

    const patched = await api('PATCH', `/api/handoffs/${final.id}`, { sections: { completed: 'Toggle added.', bogus: 'x' } });
    expect(patched.json.sections.completed).toBe('Toggle added.');
    expect(patched.json.sections.bogus).toBeUndefined();

    const md = (await api('GET', `/api/handoffs/${final.id}/export.md`)).text;
    expect(md).toContain('## Actual completed work\n\nToggle added.');
    expect(md).toContain('## Test results\n\n_Not recorded._');
  });
});

describe('local-only access', () => {
  const raw = (headers: Record<string, string>, method = 'GET') =>
    new Promise<number>((resolve, reject) => {
      const url = new URL(base);
      const req = request({ host: url.hostname, port: url.port, path: '/api/projects', method, headers }, (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      });
      req.on('error', reject);
      req.end();
    });

  it('rejects foreign Host headers (DNS rebinding) and foreign origins', async () => {
    expect(await raw({ Host: 'evil.example' })).toBe(403);
    expect(await raw({ Origin: 'https://evil.example' })).toBe(403);
    expect(await raw({ Origin: 'http://localhost:5173' })).toBe(200);
  });

  it('returns 404 for unknown API routes and 400 for malformed JSON', async () => {
    expect((await api('GET', '/api/nope')).status).toBe(404);
    const res = await fetch(base + '/api/projects', { method: 'POST', body: '{not json' });
    expect(res.status).toBe(400);
  });
});
