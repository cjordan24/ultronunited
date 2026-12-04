import { describe, expect, it } from 'vitest';
import { access, COOKIE, DEFAULT_REPOS, readEnv, sameOrigin, signSession, verifySession } from '../lib/auth.ts';
import * as session from '../api/session.ts';

const req = (headers: Record<string, string> = {}, init: RequestInit = {}) => new Request('https://example.test/api/x', { headers, ...init });

describe('readEnv', () => {
  it('uses the default repositories and drops malformed names', () => {
    expect(readEnv({}).repos).toEqual(DEFAULT_REPOS);
    expect(readEnv({ MC_REPOS: 'a/b, bad name, ../x, x/.., x/., a.b/c, c/d, c/d.js, a/b' }).repos).toEqual(['a/b', 'c/d', 'c/d.js']);
    expect(readEnv({ MC_PASSCODE: '  ', GITHUB_TOKEN: '' })).toMatchObject({ passcode: null, token: null });
  });
});

describe('sessions', () => {
  it('accepts its own cookie and rejects tampering, expiry and another passcode', () => {
    const now = Date.UTC(2026, 11, 3);
    const v = signSession('pass-one', now);
    expect(verifySession('pass-one', v, now)).toBe(true);
    expect(verifySession('pass-two', v, now)).toBe(false);
    expect(verifySession('pass-one', v.replace(/^\d/, (d) => String((Number(d) + 1) % 10)), now)).toBe(false);
    expect(verifySession('pass-one', v, now + 8 * 24 * 3600 * 1000)).toBe(false);
    expect(verifySession('pass-one', null, now)).toBe(false);
    expect(verifySession('pass-one', 'garbage', now)).toBe(false);
  });
});

describe('access', () => {
  it('refuses to use a token when no passcode is set', () => {
    const a = access(req(), { passcode: null, token: 'ghp_x', repos: [] });
    expect(a).toMatchObject({ ok: false, status: 503 });
  });
  it('needs a valid session when a passcode is set', () => {
    const env = { passcode: 'p', token: 'ghp_x', repos: [] };
    expect(access(req(), env)).toMatchObject({ ok: false, status: 401 });
    expect(access(req({ cookie: `other=1; ${COOKIE}=${signSession('p')}` }), env)).toEqual({ ok: true, mode: 'token' });
  });
  it('is public mode with neither set', () => {
    expect(access(req(), { passcode: null, token: null, repos: [] })).toEqual({ ok: true, mode: 'public' });
  });
});

describe('sameOrigin', () => {
  it('allows no Origin or the same host and refuses another site', () => {
    expect(sameOrigin(req({ host: 'example.test' }))).toBe(true);
    expect(sameOrigin(req({ host: 'example.test', origin: 'https://example.test' }))).toBe(true);
    expect(sameOrigin(req({ host: 'example.test', origin: 'https://evil.test' }))).toBe(false);
  });
});

describe('POST /api/session', () => {
  const post = (body: unknown, headers: Record<string, string> = {}) =>
    session.POST(new Request('https://example.test/api/session', { method: 'POST', body: JSON.stringify(body), headers: { host: 'example.test', ...headers } }));

  it('sets an HttpOnly, Secure, SameSite=Strict cookie for the right passcode only', async () => {
    process.env.MC_PASSCODE = 'correct horse';
    try {
      const ok = await post({ passcode: 'correct horse' });
      expect(ok.status).toBe(200);
      const cookie = ok.headers.get('set-cookie') ?? '';
      expect(cookie).toMatch(/^mc_session=\d+\.[\w-]{43}; Path=\/api; HttpOnly; Secure; SameSite=Strict/);
      const bad = await post({ passcode: 'wrong' });
      expect(bad.status).toBe(401);
      expect(bad.headers.get('set-cookie')).toBeNull();
      expect((await post({ passcode: 'correct horse' }, { origin: 'https://evil.test' })).status).toBe(403);
    } finally {
      delete process.env.MC_PASSCODE;
    }
  });

  it('GET never returns a secret', async () => {
    process.env.MC_PASSCODE = 'secret-pass';
    process.env.GITHUB_TOKEN = 'ghp_secret';
    try {
      const text = await session.GET(req()).text();
      expect(text).not.toContain('secret-pass');
      expect(text).not.toContain('ghp_secret');
      expect(JSON.parse(text)).toMatchObject({ passcodeRequired: true, signedIn: false, tokenConfigured: true, blocked: null, repos: [] });
      delete process.env.MC_PASSCODE;
      expect(await session.GET(req()).json()).toMatchObject({ blocked: expect.stringMatching(/MC_PASSCODE is not/), repos: [] });
    } finally {
      delete process.env.MC_PASSCODE;
      delete process.env.GITHUB_TOKEN;
    }
  });
});
