// The worktree manager. Besides the installer, this is the only code that writes into a managed
// repository, and it writes only through Git: `git worktree add` with a new branch, `git worktree
// remove`, `git worktree prune` and `git update-ref -d` on a branch it made. Each changes `.git` (a branch ref, a worktree
// entry) and never the user's working files, index or current branch.
//
// Commands run with execFile and a fixed argument list. The repository's own Git hooks are switched
// off for them, so nothing in the repository is executed. A worktree folder is always under
// Mission Control's own data folder, and a branch is always one this file named.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { git as read } from './history.ts';
import { HttpError } from './http.ts';

const BRANCH = /^mc\/[0-9a-f]{8}\/[a-z][a-z0-9-]{1,62}$/;
const COMMIT = /^[0-9a-f]{40,64}$/;
const WRITE = ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-c', 'core.pager=cat', '--no-pager'];

export const branchFor = (runId: string, agentId: string) => `mc/${runId.slice(0, 8)}/${agentId}`;

export function worktreesDir(dataDir: string): string {
  const dir = join(dataDir, 'worktrees');
  mkdirSync(dir, { recursive: true });
  return realpathSync(dir);
}

function checked(dataDir: string, path: string, branch: string) {
  const root = worktreesDir(dataDir);
  if (!resolve(path).startsWith(root + sep)) throw new HttpError(400, 'That folder is not one of Mission Control\'s worktrees.');
  if (!BRANCH.test(branch)) throw new HttpError(400, 'That branch is not one Mission Control created.');
}

function write(repo: string, args: string[]): string {
  try {
    return execFileSync('git', [...WRITE, '-C', repo, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 60_000, maxBuffer: 8_000_000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
  } catch (err: any) {
    throw new HttpError(409, `Git refused: ${String(err?.stderr ?? err?.message ?? '').trim().split('\n')[0].slice(0, 300) || 'unknown error'}`);
  }
}

const has = (repo: string, ref: string) => { try { read(repo, ['rev-parse', '--verify', '--quiet', '--end-of-options', ref]); return true; } catch { return false; } };

// Makes a folder holding `baseCommit` on a new branch. The user's checkout is not touched.
export function create(dataDir: string, repo: string, runId: string, agentId: string, baseCommit: string): { path: string; branch: string } {
  const branch = branchFor(runId, agentId);
  const path = join(worktreesDir(dataDir), runId, agentId);
  checked(dataDir, path, branch);
  if (!COMMIT.test(baseCommit)) throw new HttpError(400, 'The starting commit is not a commit hash.');
  if (existsSync(path)) throw new HttpError(409, 'The worktree folder already exists.');
  if (has(repo, `refs/heads/${branch}`)) throw new HttpError(409, `The branch ${branch} already exists.`);
  mkdirSync(dirname(path), { recursive: true });
  write(repo, ['worktree', 'add', '-b', branch, '--', path, baseCommit]);
  return { path: realpathSync(path), branch };
}

// Mission Control's worktrees as Git lists them for this repository.
export function list(dataDir: string, repo: string): { path: string; branch: string | null; head: string | null }[] {
  const root = worktreesDir(dataDir);
  const out: { path: string; branch: string | null; head: string | null }[] = [];
  for (const block of read(repo, ['worktree', 'list', '--porcelain']).split('\n\n')) {
    const field = (name: string) => block.split('\n').find((l) => l.startsWith(`${name} `))?.slice(name.length + 1) ?? null;
    const path = field('worktree');
    if (path && resolve(path).startsWith(root + sep)) out.push({ path, branch: field('branch')?.replace(/^refs\/heads\//, '') ?? null, head: field('HEAD') });
  }
  return out;
}

// Paths that differ from the branch's last commit in a worktree, untracked files included.
export function uncommitted(path: string, skip: string[] = []): string[] {
  if (!existsSync(path)) return [];
  const files: string[] = [];
  const entries = read(path, ['status', '--porcelain', '-z', '--untracked-files=all']).split('\0');
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    if (entry.length < 4) continue;
    if (entry[0] === 'R' || entry[0] === 'C') i++; // the next entry is the path it was renamed or copied from
    if (!skip.includes(entry.slice(3))) files.push(entry.slice(3).slice(0, 1000));
  }
  return files.slice(0, 2000);
}

// Commits that are on this branch and on no other local branch: what deleting the branch would lose.
export function onlyHere(repo: string, branch: string): number {
  if (!BRANCH.test(branch) || !has(repo, `refs/heads/${branch}`)) return 0;
  return Number(read(repo, ['rev-list', '--count', `refs/heads/${branch}`, '--not', `--exclude=${branch}`, '--branches']).trim()) || 0;
}

// Removes the worktree and deletes its branch. The caller has already asked the user about anything that would be lost.
export function remove(dataDir: string, repo: string, path: string, branch: string) {
  checked(dataDir, path, branch);
  if (existsSync(path)) write(repo, ['worktree', 'remove', '--force', '--', path]);
  else write(repo, ['worktree', 'prune']); // the folder was deleted by hand: drop Git's entry for it
  if (existsSync(path)) rmSync(path, { recursive: true, force: true });
  // `update-ref -d` removes the ref and its log and nothing else. `branch -D` would also leave a packed-refs file behind in a repository that had none.
  if (has(repo, `refs/heads/${branch}`)) write(repo, ['update-ref', '-d', `refs/heads/${branch}`]);
  const parent = dirname(path);
  try { if (readdirSync(parent).length === 0) rmdirSync(parent); } catch { /* already gone */ }
}

// Whether merging `branch` into `into` would conflict. Git computes the merged tree without touching
// the working files or the index; the objects it would add are sent to a temporary folder outside
// the repository, so the repository is not written to at all.
export function trialMerge(repo: string, into: string, branch: string): { state: 'clean' | 'conflicts' | 'unknown'; conflicts: string[]; note: string } {
  if (!COMMIT.test(into) || !BRANCH.test(branch)) return { state: 'unknown', conflicts: [], note: 'There is no commit to merge into.' };
  const scratch = mkdtempSync(join(tmpdir(), 'mc-merge-'));
  try {
    const common = resolve(repo, read(repo, ['rev-parse', '--git-common-dir']).trim());
    const out = execFileSync('git', [...WRITE, '-C', repo, 'merge-tree', '--write-tree', '--name-only', '--no-messages', '-z', into, `refs/heads/${branch}`], {
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 30_000, maxBuffer: 8_000_000,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', GIT_OBJECT_DIRECTORY: scratch, GIT_ALTERNATE_OBJECT_DIRECTORIES: join(common, 'objects') },
    });
    void out;
    return { state: 'clean', conflicts: [], note: 'Git can merge this branch without a conflict. That does not show the merged code is right.' };
  } catch (err: any) {
    if (err?.status === 1 && typeof err.stdout === 'string') {
      const conflicts = err.stdout.split('\0').slice(1).filter(Boolean).map((f: string) => f.slice(0, 1000)).slice(0, 500);
      return { state: 'conflicts', conflicts, note: 'Git cannot merge this branch without your help in the files listed.' };
    }
    return { state: 'unknown', conflicts: [], note: `The trial merge could not be computed: ${String(err?.stderr ?? err?.message ?? '').trim().split('\n')[0].slice(0, 200) || 'unknown error'}. It needs Git 2.38 or later.` };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}
