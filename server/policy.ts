// The policy engine: a deterministic check of one proposed tool call against the mission.
// Pure functions, no model call and no I/O, so the same call always gets the same verdict.
import type { BlockedAction, FailureClass } from '../shared/schemas.ts';

export type Verdict = { allow: true } | { allow: false; kind: BlockedAction['kind']; reason: string };
const ALLOW: Verdict = { allow: true };

const norm = (p: string) => p.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '');
const within = (file: string, entry: string) => file === entry || file.startsWith(`${entry}/`);

// `file` is relative to the project root, or null when the path lies outside the repository.
// `scopeFiles` are the mission's accepted relevant files; a directory entry covers what is under it.
export function checkEdit(file: string | null, scopeFiles: string[], excluded: string[], scopeRuleOn: boolean): Verdict {
  if (file === null) return { allow: false, kind: 'protected', reason: 'The path is outside the project repository.' };
  const f = norm(file);
  if (within(f, '.claude') || within(f, '.git')) {
    return { allow: false, kind: 'protected', reason: `${f} is protected: .claude/ holds the installed enforcement and .git/ holds the repository history.` };
  }
  const hit = excluded.map(norm).find((e) => e && within(f, e));
  if (hit) return { allow: false, kind: 'protected', reason: `${f} is listed in the mission's exclusions or protected functionality (${hit}).` };
  if (!scopeRuleOn) return ALLOW;
  if (scopeFiles.map(norm).some((s) => s && within(f, s))) return ALLOW;
  return { allow: false, kind: 'scope', reason: `${f} is not among the mission's accepted files.` };
}

// A command word is one at the start, or after ; & | ( ` or $( , optionally behind sudo, xargs or env.
const WORD = '(?:^|[;&|(`]|\\$\\()\\s*(?:(?:sudo|xargs|env|command|time)\\s+)*';
const word = (pattern: string) => new RegExp(`${WORD}(?:${pattern})`, 'i');

// Blocked for every session and agent while the "protect user work and history" rule is on.
const DESTRUCTIVE: [RegExp, string][] = [
  [word('git\\s+push\\b[^;&|]*\\s(?:--force(?:-with-lease)?|-f)\\b'), 'a force-push'],
  [word('git\\s+reset\\b[^;&|]*\\s--hard\\b'), 'a hard reset'],
  [word('git\\s+clean\\b[^;&|]*\\s-[a-z]*f'), 'a forced clean'],
];

// Blocked only for supervisors: agents that hold Bash but must not change project files.
// This is a list of recognised forms, not a sandbox: an unusual command can still write a file.
const MUTATING: [RegExp, string][] = [
  [word('(?:rm|mv|cp|ln|tee|truncate|dd|chmod|chown|rmdir)\\b'), 'changes files'],
  [word('(?:sed|perl)\\b[^;&|]*\\s-[a-z]*i'), 'edits files in place'],
  [word('git\\s+(?:add|commit|push|pull|merge|rebase|reset|checkout|switch|restore|stash|clean|tag|cherry-pick|revert|apply|am|rm|mv)\\b'), 'changes the repository'],
  [word('(?:npm|pnpm|yarn|bun)\\s+(?:install|i|ci|add|remove|uninstall|update|upgrade|publish|link)\\b'), 'changes installed packages'],
  [word('(?:pip3?|brew|gem|cargo)\\s+(?:install|uninstall|add|remove)\\b'), 'changes installed packages'],
  [/\d?>>?\s*(?![&>])(?!\/dev\/null\b)\S/, 'redirects output into a file'],
];

export function checkCommand(command: string, supervisor: string | null, protectRuleOn: boolean): Verdict {
  if (protectRuleOn) {
    const hit = DESTRUCTIVE.find(([re]) => re.test(command));
    if (hit) return { allow: false, kind: 'command', reason: `The command is ${hit[1]}, which the rule "Protect existing user work and repository history" forbids.` };
  }
  if (supervisor) {
    const hit = MUTATING.find(([re]) => re.test(command));
    if (hit) return { allow: false, kind: 'command', reason: `${supervisor} is a supervisor and may not run a command that ${hit[1]}.` };
  }
  return ALLOW;
}

const RUNNERS = /(?:^|[;&|(]\s*|\s)(?:vitest|jest|mocha|pytest|playwright\s+test|cargo\s+test|go\s+test|(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?test[\w:-]*)(?:\s|$)/i;

// A test command is one that names a known runner or one of the project's own test scripts.
export function isTestCommand(command: string, scripts: { name: string }[]): boolean {
  if (RUNNERS.test(command)) return true;
  return scripts.some((s) => /test|spec|e2e/i.test(s.name) && new RegExp(`\\b(?:npm|pnpm|yarn|bun)\\s+(?:run\\s+)?${s.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:\\s|$)`).test(command));
}

export const sameCommand = (command: string) => command.trim().replace(/\s+/g, ' ');

// Consecutive failures of this exact command since it last passed or last used a recorded reason.
// The first failure plus `retryLimit` retries are allowed; the next attempt needs a reason.
export function retryVerdict(history: { passed: boolean; retryReason: string | null }[], retryLimit: number, hasReason: boolean): Verdict {
  let failures = 0;
  for (const run of history) { // newest first
    if (run.passed) break;
    failures++;
    if (run.retryReason) break;
  }
  if (failures <= retryLimit || hasReason) return ALLOW;
  return { allow: false, kind: 'retry', reason: `This command has failed ${failures} times in a row and the retry limit is ${retryLimit}. It cannot be run again until the user records a reason in Mission Control.` };
}

// Classifies one failed run from recorded facts only. `earlier` holds previous runs of the same command.
export function classifyFailure(run: { exitStatus: number | null; error: string; interrupted: boolean; fingerprint: string }, baseline: string,
  earlier: { passed: boolean; fingerprint: string }[]): { classification: FailureClass; basis: string } {
  if (run.interrupted) return { classification: 'environment', basis: 'The command was interrupted before it finished.' };
  if (run.exitStatus === 126 || run.exitStatus === 127 || /command not found|EADDRINUSE|ENOSPC|ENOMEM/.test(run.error)) {
    return { classification: 'environment', basis: run.exitStatus === 126 || run.exitStatus === 127 ? `Exit status ${run.exitStatus}: the command could not be started.` : 'The output reports a machine condition (missing command, port in use, or no space or memory).' };
  }
  if (earlier.some((e) => e.passed && e.fingerprint === run.fingerprint)) return { classification: 'flaky', basis: 'The same command passed earlier with the repository in exactly this state.' };
  if (run.fingerprint === baseline) return { classification: 'pre-existing', basis: 'The repository is unchanged since enforcement was installed, so this mission did not cause it.' };
  if (earlier.some((e) => e.passed)) return { classification: 'this-change', basis: 'The same command passed earlier in this mission, before the files changed.' };
  return { classification: 'unknown', basis: 'The repository has changed since install and this command has no earlier passing run to compare with.' };
}
