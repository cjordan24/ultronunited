// Read-only repository inspection. Everything read here is untrusted data: it is parsed,
// length-capped, and stored as plain strings. Nothing from a repository is ever executed.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import type { ProjectScan } from '../shared/schemas.ts';
import { HttpError } from './http.ts';

function git(cwd: string, args: string[]): string | null {
  try {
    return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 }).trim();
  } catch {
    return null;
  }
}

// Returns the canonical repository root, or throws a 400 explaining what is wrong with the path.
export function resolveRepoRoot(input: string): string {
  if (!isAbsolute(input)) throw new HttpError(400, 'Path must be absolute.');
  if (!existsSync(input) || !statSync(input).isDirectory()) throw new HttpError(400, 'Path is not an existing directory.');
  const real = realpathSync(input);
  const top = git(real, ['rev-parse', '--show-toplevel']);
  if (!top) throw new HttpError(400, 'Path is not inside a Git repository.');
  if (realpathSync(top) !== real) throw new HttpError(400, `Path is inside a repository but is not its root. Register the root instead: ${top}`);
  return real;
}

const FRAMEWORK_DEPS: Record<string, string> = {
  vitest: 'Vitest', jest: 'Jest', mocha: 'Mocha', '@playwright/test': 'Playwright', cypress: 'Cypress',
};
const FRAMEWORK_FILES: Record<string, string> = {
  'pytest.ini': 'pytest', 'Cargo.toml': 'cargo test', 'go.mod': 'go test',
};

export function scanRepo(root: string): ProjectScan {
  const commands: ProjectScan['commands'] = [];
  const frameworks = new Set<string>();

  try {
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
    for (const [name, command] of Object.entries(pkg.scripts ?? {}).slice(0, 50)) {
      if (typeof command === 'string') commands.push({ name: name.slice(0, 80), command: command.slice(0, 300) });
    }
    const deps = { ...pkg.dependencies, ...pkg.devDependencies };
    for (const dep of Object.keys(FRAMEWORK_DEPS)) if (dep in deps) frameworks.add(FRAMEWORK_DEPS[dep]);
  } catch {
    // No package.json, or not valid JSON: the project simply has no detected npm scripts.
  }
  for (const file of Object.keys(FRAMEWORK_FILES)) if (existsSync(join(root, file))) frameworks.add(FRAMEWORK_FILES[file]);

  return {
    scannedAt: new Date().toISOString(),
    // symbolic-ref also works before the first commit; it fails only on a detached HEAD.
    gitBranch: git(root, ['symbolic-ref', '--short', '-q', 'HEAD']) ?? (git(root, ['rev-parse', '--short', 'HEAD']) ? 'detached HEAD' : null),
    gitHead: git(root, ['rev-parse', '--short', 'HEAD']),
    commands,
    testingFrameworks: [...frameworks].sort(),
    hasClaudeMd: existsSync(join(root, 'CLAUDE.md')),
    hasClaudeDir: existsSync(join(root, '.claude')),
  };
}

// True only if `file` is a path that stays inside `root` and exists there.
export function fileExistsInRepo(root: string, file: string): boolean {
  if (isAbsolute(file)) return false;
  const target = resolve(root, file);
  const rel = relative(root, target);
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) return false;
  return existsSync(target);
}
