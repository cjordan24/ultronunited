import { access, json, readEnv } from '../lib/auth.js';
import { summariseCached } from '../lib/github.js';

// GET: one summary per repository in MC_REPOS. The browser cannot choose other repositories.
export async function GET(req: Request): Promise<Response> {
  const env = readEnv();
  const a = access(req, env);
  if (!a.ok) return json({ error: a.reason }, a.status);
  const repos = await Promise.all(env.repos.map((r) => summariseCached(r, env.token)));
  return json({ mode: a.mode, readAt: new Date().toISOString(), repos });
}
