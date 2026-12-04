import type { RepoSummary } from '../lib/github.ts';

export interface SessionState {
  passcodeRequired: boolean;
  signedIn: boolean;
  tokenConfigured: boolean;
  mode: 'token' | 'public' | null;
  blocked: string | null;
  repos: string[];
}

export interface ReposResponse {
  mode: 'token' | 'public';
  readAt: string;
  repos: Array<RepoSummary & { cachedAt: string }>;
}

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/${path}`, { credentials: 'same-origin', ...init, headers: { 'content-type': 'application/json', ...init?.headers } });
  } catch {
    throw new ApiError(0, 'Could not reach the server.');
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, (body as { error?: string } | null)?.error ?? `The server answered ${res.status}.`);
  return body as T;
}

export const api = {
  session: () => call<SessionState>('session'),
  signIn: (passcode: string) => call<{ signedIn: true }>('session', { method: 'POST', body: JSON.stringify({ passcode }) }),
  signOut: () => call<{ signedIn: false }>('session', { method: 'DELETE' }),
  repos: () => call<ReposResponse>('repos'),
  handoff: (repo: string, name: string) =>
    call<{ text: string; truncated: boolean }>(`handoff?repo=${encodeURIComponent(repo)}&name=${encodeURIComponent(name)}`),
};
