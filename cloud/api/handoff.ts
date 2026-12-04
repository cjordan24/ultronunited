import { access, json, readEnv } from '../lib/auth.js';
import { GitHubError, readHandoff, validHandoffName } from '../lib/github.js';

// GET ?repo=owner/name&name=HANDOFF_x.md : the raw text of one handoff file at the repository root.
export async function GET(req: Request): Promise<Response> {
  const env = readEnv();
  const a = access(req, env);
  if (!a.ok) return json({ error: a.reason }, a.status);
  const url = new URL(req.url);
  const repo = url.searchParams.get('repo') ?? '';
  const name = url.searchParams.get('name') ?? '';
  if (!env.repos.includes(repo)) return json({ error: 'That repository is not in MC_REPOS.' }, 400);
  if (!validHandoffName(name)) return json({ error: 'Not a handoff file name.' }, 400);
  try {
    return json({ repo, name, ...(await readHandoff(repo, name, env.token)) });
  } catch (e) {
    const status = e instanceof GitHubError && e.status >= 400 && e.status < 600 ? e.status : 502;
    return json({ error: e instanceof Error ? e.message : 'Could not read the file.' }, status);
  }
}
