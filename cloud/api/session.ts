import { COOKIE, access, json, readCookie, readEnv, safeEqual, sameOrigin, sessionCookie, signSession, verifySession } from '../lib/auth.js';

// GET: what is configured and whether this browser is signed in. Never returns a secret.
export function GET(req: Request): Response {
  const env = readEnv();
  const a = access(req, env);
  return json({
    passcodeRequired: env.passcode !== null,
    signedIn: env.passcode !== null && verifySession(env.passcode, readCookie(req, COOKIE)),
    tokenConfigured: env.token !== null,
    mode: a.ok ? a.mode : null,
    // Only a configuration problem blocks; "not signed in" is shown as the sign-in form.
    blocked: !a.ok && a.status === 503 ? a.reason : null,
    repos: a.ok ? env.repos : [],
  });
}

// POST {passcode}: sign in. A wrong passcode waits before answering, to slow guessing.
export async function POST(req: Request): Promise<Response> {
  if (!sameOrigin(req)) return json({ error: 'Cross-site request refused.' }, 403);
  const env = readEnv();
  if (!env.passcode) return json({ error: 'No passcode is configured, so there is nothing to sign in to.' }, 400);
  let given = '';
  try {
    const body = (await req.json()) as { passcode?: unknown };
    if (typeof body.passcode === 'string') given = body.passcode.slice(0, 512);
  } catch {
    return json({ error: 'Send JSON: {"passcode": "..."}' }, 400);
  }
  if (!safeEqual(given, env.passcode)) {
    await new Promise((r) => setTimeout(r, 800));
    return json({ error: 'Wrong passcode.' }, 401);
  }
  return json({ signedIn: true }, 200, { 'set-cookie': sessionCookie(signSession(env.passcode)) });
}

export function DELETE(req: Request): Response {
  if (!sameOrigin(req)) return json({ error: 'Cross-site request refused.' }, 403);
  return json({ signedIn: false }, 200, { 'set-cookie': sessionCookie('', 0) });
}
