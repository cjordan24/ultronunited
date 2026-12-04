import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

// Access rules for the cloud functions.
// - MC_PASSCODE set: every /api data route needs a signed session cookie.
// - GITHUB_TOKEN set without MC_PASSCODE: the token is never used and data routes refuse (503),
//   so private repository activity can't be served to anyone who finds the address.
// - Neither set: public mode. GitHub is read without a token, so only public repositories show.

export const COOKIE = 'mc_session';
export const SESSION_SECONDS = 7 * 24 * 3600;
// Owner: letters, digits, hyphens. Name: letters, digits, . _ - but never only dots, so no "..".
const REPO_RE = /^[A-Za-z0-9-]+\/(?!\.+$)[A-Za-z0-9_.-]+$/;
export const DEFAULT_REPOS = ['cjordan24/ultronunited', 'cjordan24/Cosmatomic', 'cjordan24/codestar'];

export interface Env {
  passcode: string | null;
  token: string | null;
  repos: string[];
}

export function readEnv(source: Record<string, string | undefined> = process.env): Env {
  const list = (source.MC_REPOS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  const repos = (list.length ? list : DEFAULT_REPOS).filter((r) => REPO_RE.test(r));
  return {
    passcode: source.MC_PASSCODE?.trim() || null,
    token: source.GITHUB_TOKEN?.trim() || null,
    repos: [...new Set(repos)],
  };
}

const keyFor = (passcode: string) => createHash('sha256').update(`mc-session\0${passcode}`).digest();
const mac = (passcode: string, exp: number) => createHmac('sha256', keyFor(passcode)).update(String(exp)).digest('base64url');

// The cookie value is "<expiry seconds>.<hmac>". Changing the passcode invalidates every session.
export function signSession(passcode: string, nowMs = Date.now()): string {
  const exp = Math.floor(nowMs / 1000) + SESSION_SECONDS;
  return `${exp}.${mac(passcode, exp)}`;
}

export function verifySession(passcode: string, value: string | null, nowMs = Date.now()): boolean {
  if (!value) return false;
  const m = /^(\d{9,12})\.([A-Za-z0-9_-]{43})$/.exec(value);
  if (!m) return false;
  const exp = Number(m[1]);
  if (exp * 1000 <= nowMs) return false;
  return safeEqual(m[2], mac(passcode, exp));
}

export function safeEqual(a: string, b: string): boolean {
  const ha = createHash('sha256').update(a).digest();
  const hb = createHash('sha256').update(b).digest();
  return timingSafeEqual(ha, hb) && a.length === b.length;
}

export function readCookie(req: Request, name: string): string | null {
  const header = req.headers.get('cookie') ?? '';
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

export function sessionCookie(value: string, maxAge = SESSION_SECONDS): string {
  return `${COOKIE}=${value}; Path=/api; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAge}`;
}

export type Access =
  | { ok: true; mode: 'token' | 'public' }
  | { ok: false; status: 401 | 503; reason: string };

export function access(req: Request, env: Env): Access {
  if (env.token && !env.passcode) {
    return { ok: false, status: 503, reason: 'GITHUB_TOKEN is set but MC_PASSCODE is not. The token stays unused until a passcode is set in Vercel.' };
  }
  if (env.passcode && !verifySession(env.passcode, readCookie(req, COOKIE))) {
    return { ok: false, status: 401, reason: 'Sign in with the passcode.' };
  }
  return { ok: true, mode: env.token ? 'token' : 'public' };
}

// A POST from another site is refused. Browsers send Origin on POST.
export function sameOrigin(req: Request): boolean {
  const origin = req.headers.get('origin');
  if (!origin) return true;
  try {
    return new URL(origin).host === (req.headers.get('x-forwarded-host') ?? req.headers.get('host'));
  } catch {
    return false;
  }
}

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers },
  });
}
