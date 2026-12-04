import { beforeEach, describe, expect, it } from 'vitest';
import { clearCache, readHandoff, sortHandoffs, summarise, summariseCached, validHandoffName, type Fetch } from '../lib/github.ts';

// A stand-in for GitHub: answers by path, records every request.
function fakeGitHub(routes: Record<string, unknown>, status: Record<string, number> = {}) {
  const calls: Array<{ url: string; method: string; auth: string | null }> = [];
  const impl: Fetch = async (input, init) => {
    const url = String(input);
    const path = url.replace('https://api.github.com', '');
    calls.push({ url, method: init?.method ?? 'GET', auth: new Headers(init?.headers).get('authorization') });
    if (status[path]) return new Response('{}', { status: status[path], headers: { 'x-ratelimit-remaining': status[path] === 403 ? '0' : '10' } });
    if (!(path in routes)) return new Response('{}', { status: 404 });
    const body = routes[path];
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status: 200 });
  };
  return { impl, calls };
}

const R = '/repos/me/app';
const full = {
  [R]: { private: true, description: 'App', default_branch: 'main', pushed_at: '2026-12-03T10:00:00Z' },
  [`${R}/commits?per_page=6`]: [{ sha: 'abcdef1234', html_url: 'https://github.com/me/app/commit/abcdef1', commit: { message: 'First line\n\nbody', author: { name: 'Me', date: '2026-12-03T09:00:00Z' } } }],
  [`${R}/pulls?state=open&per_page=10`]: [{ number: 4, title: 'Fix', user: { login: 'me' }, updated_at: '2026-12-02T00:00:00Z', draft: false, html_url: 'https://github.com/me/app/pull/4' }],
  [`${R}/actions/runs?per_page=5`]: { workflow_runs: [{ name: 'CI', status: 'completed', conclusion: 'failure', head_branch: 'main', created_at: '2026-12-03T09:10:00Z', html_url: 'https://github.com/me/app/actions/runs/1' }] },
  [`${R}/deployments?per_page=1`]: [{ id: 9, environment: 'Production', created_at: '2026-12-03T09:20:00Z' }],
  [`${R}/deployments/9/statuses?per_page=1`]: [{ state: 'success', created_at: '2026-12-03T09:21:00Z', environment_url: 'https://app.vercel.app' }],
  [`${R}/contents/`]: [
    { type: 'file', name: 'HANDOFF_PHASE6.md' }, { type: 'file', name: 'HANDOFF_PHASE6_1.md' }, { type: 'file', name: 'README.md' },
    { type: 'dir', name: 'HANDOFF_DIR.md' }, { type: 'file', name: 'HANDOFF_PHASE10.md' },
  ],
};

beforeEach(clearCache);

describe('summarise', () => {
  it('reads every part with GET only and sends the token', async () => {
    const gh = fakeGitHub(full);
    const s = await summarise('me/app', 'tok', gh.impl);
    expect(s).toMatchObject({ ok: true, private: true, defaultBranch: 'main', notes: [] });
    expect(s.commits[0]).toMatchObject({ sha: 'abcdef1', message: 'First line', author: 'Me' });
    expect(s.pulls[0]).toMatchObject({ number: 4, title: 'Fix' });
    expect(s.runs[0]).toMatchObject({ conclusion: 'failure' });
    expect(s.deployment).toMatchObject({ state: 'success', url: 'https://app.vercel.app' });
    expect(s.handoffs).toEqual(['HANDOFF_PHASE10.md', 'HANDOFF_PHASE6_1.md', 'HANDOFF_PHASE6.md']);
    expect(gh.calls.every((c) => c.method === 'GET' && c.auth === 'Bearer tok')).toBe(true);
  });

  it('reports a private repository without a token as unreadable, not empty', async () => {
    const gh = fakeGitHub({});
    const s = await summarise('me/app', null, gh.impl);
    expect(s.ok).toBe(false);
    expect(s.error).toMatch(/private repository needs GITHUB_TOKEN/);
    expect(gh.calls[0].auth).toBeNull();
  });

  it('names a part that failed instead of showing it as empty', async () => {
    const gh = fakeGitHub(full, { [`${R}/actions/runs?per_page=5`]: 403 });
    const s = await summarise('me/app', null, gh.impl);
    expect(s.ok).toBe(true);
    expect(s.notes).toEqual(['Actions: GitHub rate limit reached. Try again later, or set GITHUB_TOKEN.']);
  });

  it('caches successful summaries for 90 seconds', async () => {
    const gh = fakeGitHub(full);
    await summariseCached('me/app', null, gh.impl, 1_000_000);
    const n = gh.calls.length;
    await summariseCached('me/app', null, gh.impl, 1_060_000);
    expect(gh.calls.length).toBe(n);
    await summariseCached('me/app', null, gh.impl, 1_100_000);
    expect(gh.calls.length).toBe(2 * n);
  });
});

describe('handoffs', () => {
  it('accepts only root HANDOFF*.md names', () => {
    expect(validHandoffName('HANDOFF_PHASE6_1.md')).toBe(true);
    for (const bad of ['../HANDOFF.md', 'docs/HANDOFF.md', 'HANDOFF.md?x', 'README.md', 'HANDOFF .md', 'handoff.txt']) expect(validHandoffName(bad)).toBe(false);
  });
  it('sorts by phase, highest first', () => {
    expect(sortHandoffs(['HANDOFF_PHASE5.md', 'HANDOFF_PHASES_11_14.md', 'HANDOFF.md', 'HANDOFF_PHASE26.md'])).toEqual(['HANDOFF_PHASE26.md', 'HANDOFF_PHASES_11_14.md', 'HANDOFF_PHASE5.md', 'HANDOFF.md']);
  });
  it('truncates very large files', async () => {
    const gh = fakeGitHub({ [`${R}/contents/HANDOFF_X.md`]: 'x'.repeat(400_000) });
    const h = await readHandoff('me/app', 'HANDOFF_X.md', null, gh.impl);
    expect(h.truncated).toBe(true);
    expect(h.text.length).toBe(300_000);
    await expect(readHandoff('me/app', '../secret.md', null, gh.impl)).rejects.toThrow('Not a handoff');
  });
});
