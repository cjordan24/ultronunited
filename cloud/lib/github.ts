// Read-only GitHub access for the project monitor. Only GET requests, only for repositories in
// MC_REPOS, only the fields listed in the types below. Nothing read here is executed or rendered as HTML.

export type Fetch = typeof fetch;

export interface Commit { sha: string; message: string; author: string; date: string; url: string }
export interface Pull { number: number; title: string; author: string; updatedAt: string; draft: boolean; url: string }
export interface Run { name: string; status: string; conclusion: string | null; branch: string; createdAt: string; url: string }
export interface Deployment { environment: string; state: string; createdAt: string; url: string | null }

export interface RepoSummary {
  repo: string;
  ok: boolean;
  error: string | null;
  private: boolean | null;
  url: string;
  description: string | null;
  defaultBranch: string | null;
  pushedAt: string | null;
  commits: Commit[];
  pulls: Pull[];
  runs: Run[];
  deployment: Deployment | null;
  handoffs: string[];
  notes: string[]; // parts that could not be read, so a gap is never shown as "nothing there"
}

const API = 'https://api.github.com';
const HANDOFF_RE = /^HANDOFF[A-Za-z0-9_.-]*\.md$/i;

export class GitHubError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export function client(token: string | null, fetchImpl: Fetch = fetch) {
  return async function get<T>(path: string, accept = 'application/vnd.github+json'): Promise<T> {
    const headers: Record<string, string> = { accept, 'x-github-api-version': '2022-11-28', 'user-agent': 'mission-control-cloud' };
    if (token) headers.authorization = `Bearer ${token}`;
    const res = await fetchImpl(`${API}${path}`, { headers });
    if (!res.ok) {
      const remaining = res.headers.get('x-ratelimit-remaining');
      if ((res.status === 403 || res.status === 429) && remaining === '0') throw new GitHubError(res.status, 'GitHub rate limit reached. Try again later, or set GITHUB_TOKEN.');
      if (res.status === 401) throw new GitHubError(401, token ? 'GitHub rejected GITHUB_TOKEN (401). It may be expired or mistyped.' : 'GitHub answered 401.');
      if (res.status === 404) throw new GitHubError(404, token ? 'Not found, or the token cannot read it.' : 'Not found. A private repository needs GITHUB_TOKEN.');
      throw new GitHubError(res.status, `GitHub answered ${res.status}.`);
    }
    return (accept.includes('raw') ? await res.text() : await res.json()) as T;
  };
}

// Highest phase first: HANDOFF_PHASE6_1 > HANDOFF_PHASE6 > HANDOFF_PHASE5. Names without numbers last.
export function sortHandoffs(names: string[]): string[] {
  const key = (n: string) => (n.match(/\d+/g) ?? []).map(Number);
  return [...names].sort((a, b) => {
    const ka = key(a), kb = key(b);
    for (let i = 0; i < Math.max(ka.length, kb.length); i++) {
      const x = ka[i] ?? -1, y = kb[i] ?? -1;
      if (x !== y) return y - x;
    }
    return a.localeCompare(b);
  });
}

const firstLine = (s: string) => s.split('\n')[0].slice(0, 200);
const str = (v: unknown) => (typeof v === 'string' ? v : '');

export async function summarise(repo: string, token: string | null, fetchImpl: Fetch = fetch): Promise<RepoSummary> {
  const get = client(token, fetchImpl);
  const out: RepoSummary = {
    repo, ok: false, error: null, private: null, url: `https://github.com/${repo}`, description: null, defaultBranch: null,
    pushedAt: null, commits: [], pulls: [], runs: [], deployment: null, handoffs: [], notes: [],
  };
  try {
    const r = await get<Record<string, unknown>>(`/repos/${repo}`);
    out.private = r.private === true;
    out.description = str(r.description) || null;
    out.defaultBranch = str(r.default_branch) || null;
    out.pushedAt = str(r.pushed_at) || null;
    out.ok = true;
  } catch (e) {
    out.error = e instanceof Error ? e.message : 'Could not read the repository.';
    return out;
  }

  const part = async (label: string, fn: () => Promise<void>) => {
    try { await fn(); } catch (e) { out.notes.push(`${label}: ${e instanceof Error ? e.message : 'not readable'}`); }
  };
  await Promise.all([
    part('Commits', async () => {
      const list = await get<Array<Record<string, any>>>(`/repos/${repo}/commits?per_page=6`);
      out.commits = list.map((c) => ({
        sha: str(c.sha).slice(0, 7), message: firstLine(str(c.commit?.message)),
        author: str(c.commit?.author?.name), date: str(c.commit?.author?.date), url: str(c.html_url),
      }));
    }),
    part('Pull requests', async () => {
      const list = await get<Array<Record<string, any>>>(`/repos/${repo}/pulls?state=open&per_page=10`);
      out.pulls = list.map((p) => ({
        number: Number(p.number), title: str(p.title).slice(0, 200), author: str(p.user?.login),
        updatedAt: str(p.updated_at), draft: p.draft === true, url: str(p.html_url),
      }));
    }),
    part('Actions', async () => {
      const body = await get<{ workflow_runs?: Array<Record<string, any>> }>(`/repos/${repo}/actions/runs?per_page=5`);
      out.runs = (body.workflow_runs ?? []).map((w) => ({
        name: str(w.name), status: str(w.status), conclusion: w.conclusion == null ? null : str(w.conclusion),
        branch: str(w.head_branch), createdAt: str(w.created_at), url: str(w.html_url),
      }));
    }),
    part('Deployments', async () => {
      const list = await get<Array<Record<string, any>>>(`/repos/${repo}/deployments?per_page=1`);
      const d = list[0];
      if (!d) return;
      const statuses = await get<Array<Record<string, any>>>(`/repos/${repo}/deployments/${Number(d.id)}/statuses?per_page=1`);
      const s = statuses[0];
      out.deployment = {
        environment: str(d.environment), state: s ? str(s.state) : 'pending', createdAt: str(s?.created_at ?? d.created_at),
        url: s && /^https:\/\//.test(str(s.environment_url)) ? str(s.environment_url) : null,
      };
    }),
    part('Handoffs', async () => {
      const list = await get<Array<Record<string, any>>>(`/repos/${repo}/contents/`);
      out.handoffs = sortHandoffs(list.filter((f) => f.type === 'file' && HANDOFF_RE.test(str(f.name))).map((f) => str(f.name)));
    }),
  ]);
  return out;
}

export const MAX_HANDOFF_BYTES = 300_000;

export function validHandoffName(name: string): boolean {
  return HANDOFF_RE.test(name);
}

export async function readHandoff(repo: string, name: string, token: string | null, fetchImpl: Fetch = fetch): Promise<{ text: string; truncated: boolean }> {
  if (!validHandoffName(name)) throw new GitHubError(400, 'Not a handoff file name.');
  const text = await client(token, fetchImpl)<string>(`/repos/${repo}/contents/${encodeURIComponent(name)}`, 'application/vnd.github.raw+json');
  return text.length > MAX_HANDOFF_BYTES ? { text: text.slice(0, MAX_HANDOFF_BYTES), truncated: true } : { text, truncated: false };
}

// One short-lived cache per function instance, so a refresh doesn't spend the unauthenticated
// rate limit (60 requests an hour) on every click.
const cache = new Map<string, { at: number; value: RepoSummary }>();
export const CACHE_MS = 90_000;

export async function summariseCached(repo: string, token: string | null, fetchImpl: Fetch = fetch, now = Date.now()): Promise<RepoSummary & { cachedAt: string }> {
  const key = `${token ? 't' : 'p'}:${repo}`;
  const hit = cache.get(key);
  if (hit && now - hit.at < CACHE_MS) return { ...hit.value, cachedAt: new Date(hit.at).toISOString() };
  const value = await summarise(repo, token, fetchImpl);
  if (value.ok) cache.set(key, { at: now, value });
  return { ...value, cachedAt: new Date(now).toISOString() };
}

export function clearCache() {
  cache.clear();
}
