// Reversible installer. Writes a mission's agent files and hook configuration into a project's
// .claude/ folder, and nowhere else. Since Phase 6 the same install can be made into one of Mission
// Control's own worktrees of that project, narrowed to one unit's files; the project's own folder
// is not touched by that. Every byte it replaces is kept in the manifest so uninstall
// can put the repository back exactly as it was.
import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RESOURCE_PROFILE_DEFS } from '../shared/features.ts';
import type { Assignment, Install, InstallFile, InstallPlan, Project } from '../shared/schemas.ts';
import { agentMarkdown } from './agents.ts';
import { teamFor } from './analysis.ts';
import type { DB } from './db.ts';
import { specialistMarkdown } from './factory.ts';
import { HttpError } from './http.ts';
import * as store from './store.ts';

const HOOK = '.claude/hooks/mission-control.sh';
const SETTINGS = '.claude/settings.local.json';
// The agent command (M2). Installed only for a project with a task-manager workflow, beside the hook
// script, and allowed by name in the session's permissions. It runs the CLI from Mission Control's own
// folder; nothing of it lives in the project except this wrapper, which .claude/ protection keeps unedited.
const AGENT_CMD = '.claude/hooks/mc-agent.sh';
const AGENT_CLI = join(dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'mc-agent.mjs');
export const AGENT_RULES = [`Bash(sh ${AGENT_CMD})`, `Bash(sh ${AGENT_CMD} *)`, `Bash(${AGENT_CMD})`, `Bash(${AGENT_CMD} *)`];
const EVENTS: [event: string, matcher: string, arg: string][] = [
  ['PreToolUse', 'Edit|Write|NotebookEdit|Bash', 'pre'],
  ['PostToolUse', 'Bash', 'post'],
  ['PostToolUseFailure', 'Bash', 'post'],
];

const sha = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');
const shellQuote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

interface Written extends InstallFile { before: string | null; written: string } // before: base64 of the replaced bytes; written: sha256
interface Manifest { files: Written[]; createdDirs: string[]; hookCommandPrefix: string; allowRules?: string[] }

export const scopeFilesOf = (a: Assignment) => (a.structure.sections.relevantFiles ?? []).filter((i) => i.source === 'user').map((i) => i.text);
export const retryLimitOf = (a: Assignment) => RESOURCE_PROFILE_DEFS.find((p) => p.key === a.structure.resourceProfile)!.retryLimit;

// The repository's state as one string: the commit plus a hash of everything uncommitted.
export function fingerprint(root: string): string {
  const git = (...args: string[]) => {
    try { return execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 10000, maxBuffer: 64 * 1024 * 1024 }); } catch { return ''; }
  };
  return `${git('rev-parse', 'HEAD').trim() || 'no-commit'}:${sha(git('status', '--porcelain') + git('diff', 'HEAD')).slice(0, 16)}`;
}

function hookScript(baseUrl: string, installId: string): string {
  return `#!/bin/sh
# Installed by CodeStar Mission Control (install ${installId}). Remove it with Uninstall in Mission Control.
# Sends the hook payload to the local Mission Control server and prints its decision.
# If the server cannot be reached, the action is blocked rather than left unchecked.
out=$(curl -sS -f --max-time 10 -X POST -H 'Content-Type: application/json' --data-binary @- "${baseUrl}/api/hooks/${installId}/$1" 2>/dev/null)
if [ $? -ne 0 ]; then
  if [ "$1" = "pre" ]; then
    echo "Blocked: CodeStar Mission Control did not answer at ${baseUrl}, so this action cannot be checked against the mission. Start Mission Control, or uninstall enforcement from it." >&2
    exit 2
  fi
  exit 0
fi
printf '%s' "$out"
`;
}

function agentCommandScript(baseUrl: string, installId: string): string {
  return `#!/bin/sh
# Installed by CodeStar Mission Control (install ${installId}). Remove it with Uninstall in Mission Control.
# The agent command: this session's tasks and the shared log of its workflow. It acts only as the owner
# named by the session's own credential (MC_AGENT_TOKEN), which it reads itself and never prints.
MC_URL=${shellQuote(baseUrl)}
export MC_URL
exec node ${shellQuote(AGENT_CLI)} "$@"
`;
}

function agentFiles(db: DB, assignmentId: string) {
  const { assignment, team } = teamFor(db, assignmentId);
  const out: { path: string; kind: InstallFile['kind']; content: string }[] = [];
  for (const p of team.permanent) out.push({ path: `.claude/agents/${p.agentId}.md`, kind: 'agent', content: agentMarkdown(store.getAgent(db, p.agentId)) });
  for (const s of team.specialists) out.push({ path: `.claude/agents/${s.id}.md`, kind: 'agent', content: specialistMarkdown(s, assignment.title) });
  return out;
}

function contents(db: DB, assignmentId: string, root: string, baseUrl: string, installId: string) {
  const assignment = store.getAssignment(db, assignmentId);
  const out = agentFiles(db, assignmentId);
  out.push({ path: HOOK, kind: 'hook', content: hookScript(baseUrl, installId) });
  const withAgentCommand = !!assignment.projectId && !!db.prepare('SELECT 1 FROM workflows WHERE project_id = ?').get(assignment.projectId);
  if (withAgentCommand) out.push({ path: AGENT_CMD, kind: 'hook', content: agentCommandScript(baseUrl, installId) });

  const prefix = `sh ${shellQuote(join(root, HOOK))} `;
  let settings: Record<string, any> = {};
  if (existsSync(join(root, SETTINGS))) {
    try { settings = JSON.parse(readFileSync(join(root, SETTINGS), 'utf8')); } catch { throw new HttpError(409, `${SETTINGS} in the project is not valid JSON, so hooks cannot be merged into it safely.`); }
    if (typeof settings !== 'object' || settings === null || Array.isArray(settings)) throw new HttpError(409, `${SETTINGS} in the project is not a JSON object.`);
  }
  const hooks = { ...(settings.hooks ?? {}) };
  for (const [event, matcher, arg] of EVENTS) hooks[event] = [...(hooks[event] ?? []), { matcher, hooks: [{ type: 'command', command: prefix + arg, timeout: 15 }] }];
  const merged: Record<string, any> = { ...settings, hooks };
  const allowRules: string[] = [];
  if (withAgentCommand) {
    const permissions = settings.permissions ?? {};
    if (typeof permissions !== 'object' || Array.isArray(permissions) || (permissions.allow !== undefined && !Array.isArray(permissions.allow))) {
      throw new HttpError(409, `${SETTINGS} in the project has permissions in a form Mission Control cannot merge into safely.`);
    }
    const allow: unknown[] = [...(permissions.allow ?? [])];
    for (const rule of AGENT_RULES) if (!allow.includes(rule)) { allow.push(rule); allowRules.push(rule); }
    merged.permissions = { ...permissions, allow };
  }
  out.push({ path: SETTINGS, kind: 'settings', content: JSON.stringify(merged, null, 2) + '\n' });
  return { assignment, files: out, prefix, allowRules };
}

function projectOf(db: DB, a: Assignment, folder?: string): Project {
  if (!a.projectId) throw new HttpError(400, 'This mission has no project, so there is nowhere to install.');
  const project = store.getProject(db, a.projectId);
  if (!existsSync(project.path)) throw new HttpError(409, 'The project folder no longer exists at its registered path.');
  const root = folder ?? project.path;
  // A symbolic link could lead a write outside the repository, so none is followed.
  for (const p of ['.claude', '.claude/agents', '.claude/hooks']) {
    if (existsSync(join(root, p)) && lstatSync(join(root, p)).isSymbolicLink()) throw new HttpError(409, `${p} in the project is a symbolic link. Mission Control will not write through it.`);
  }
  return project;
}

const toInstall = (r: Record<string, any>): Install => ({
  id: r.id, projectId: r.project_id, assignmentId: r.assignment_id, status: r.status,
  files: (JSON.parse(r.manifest) as Manifest).files.map(({ before: _b, written: _w, ...f }) => f),
  installedAt: r.installed_at, uninstalledAt: r.uninstalled_at,
});

// The install in the project's own folder. Installs into a run's worktrees are separate and are removed with the worktree.
export function activeInstall(db: DB, projectId: string): Install | null {
  const row = db.prepare(`SELECT * FROM installs WHERE project_id = ? AND status = 'installed' AND root IS NULL`).get(projectId) as Record<string, any> | undefined;
  return row ? toInstall(row) : null;
}

export function getInstallRow(db: DB, id: string) {
  const row = db.prepare('SELECT * FROM installs WHERE id = ?').get(id) as Record<string, any> | undefined;
  if (!row) throw new HttpError(404, 'Install not found.');
  return row;
}

export function planInstall(db: DB, assignmentId: string, baseUrl: string): InstallPlan {
  const a = store.getAssignment(db, assignmentId);
  const project = projectOf(db, a);
  const { files } = contents(db, assignmentId, project.path, baseUrl, 'preview');
  const scopeFiles = scopeFilesOf(a);
  const rules = new Set(store.activePolicies(db, a.projectId).map((p) => p.id));
  const warnings: string[] = [];
  if (scopeFiles.length === 0 && rules.has('const-approved-scope')) warnings.push('This mission has no accepted relevant files, so every edit will be blocked and raised as a scope-change request.');
  if (!rules.has('const-approved-scope')) warnings.push('The rule "Approved assignment only" is disabled, so edits will not be checked against the mission\'s files.');
  if (!rules.has('const-no-blind-retry')) warnings.push('The rule "No blind retries" is disabled, so the retry limit will not be applied.');
  if (!files.some((f) => f.kind === 'agent')) warnings.push('The mission has no team yet, so no agent files will be installed. Hooks will still be installed.');
  warnings.push('While installed, edits and shell commands in this project are blocked whenever Mission Control is not running.');
  return {
    assignmentId, projectPath: project.path, scopeFiles, retryLimit: retryLimitOf(a), warnings, active: activeInstall(db, project.id),
    files: files.map((f) => ({ path: f.path, kind: f.kind, action: !existsSync(join(project.path, f.path)) ? 'create' : f.kind === 'settings' ? 'merge' : 'replace' })),
  };
}

// `into` installs into a worktree instead of the project's folder, with `scopeFiles` as the only files its hooks allow.
export function install(db: DB, assignmentId: string, baseUrl: string, into?: { root: string; scopeFiles: string[] }): Install {
  const a = store.getAssignment(db, assignmentId);
  const real = projectOf(db, a, into?.root);
  const project = into ? { ...real, path: into.root } : real;
  if (!into && activeInstall(db, project.id)) throw new HttpError(409, 'This project already has enforcement installed. Uninstall it first.');
  const id = randomUUID();
  const { files, prefix, allowRules } = contents(db, assignmentId, project.path, baseUrl, id);
  const manifest: Manifest = { files: [], createdDirs: [], hookCommandPrefix: prefix, ...(allowRules.length ? { allowRules } : {}) };

  for (const f of files) {
    const target = join(project.path, f.path);
    if (existsSync(target) && !lstatSync(target).isFile()) throw new HttpError(409, `${f.path} exists in the project and is not a regular file.`);
  }
  for (const f of files) {
    const target = join(project.path, f.path);
    for (let dir = dirname(f.path); dir !== '.'; dir = dirname(dir)) {
      if (!existsSync(join(project.path, dir)) && !manifest.createdDirs.includes(dir)) manifest.createdDirs.push(dir);
    }
    mkdirSync(dirname(target), { recursive: true });
    const before = existsSync(target) ? readFileSync(target) : null;
    writeFileSync(target, f.content);
    if (f.kind === 'hook') chmodSync(target, 0o755);
    manifest.files.push({ path: f.path, kind: f.kind, action: before === null ? 'create' : f.kind === 'settings' ? 'merge' : 'replace', before: before && before.toString('base64'), written: sha(f.content) });
  }
  db.prepare(`INSERT INTO installs (id, project_id, assignment_id, status, manifest, baseline, installed_at, root, scope_files) VALUES (?, ?, ?, 'installed', ?, ?, ?, ?, ?)`)
    .run(id, project.id, assignmentId, JSON.stringify(manifest), fingerprint(project.path), new Date().toISOString(), into?.root ?? null, into ? JSON.stringify(into.scopeFiles) : null);
  return toInstall(getInstallRow(db, id));
}

// Puts each file back. A file changed since install is not overwritten blindly: for the settings
// file only Mission Control's own hook entries are taken out; any other changed file is left alone.
export function uninstall(db: DB, installId: string): Install {
  const row = getInstallRow(db, installId);
  if (row.status !== 'installed') throw new HttpError(409, 'This install was already removed.');
  const root = row.root ?? store.getProject(db, row.project_id).path;
  const manifest = JSON.parse(row.manifest) as Manifest;
  const outcomes: Record<string, string> = {};

  for (const f of [...manifest.files].reverse()) {
    const target = join(root, f.path);
    if (!existsSync(target)) { outcomes[f.path] = 'Already absent.'; continue; }
    const current = readFileSync(target);
    if (sha(current) === f.written) {
      if (f.before === null) { rmSync(target); outcomes[f.path] = 'Removed.'; } else { writeFileSync(target, Buffer.from(f.before, 'base64')); outcomes[f.path] = 'Restored to its previous contents.'; }
    } else if (f.kind === 'settings') {
      try {
        const settings = JSON.parse(current.toString('utf8'));
        for (const event of Object.keys(settings.hooks ?? {})) {
          settings.hooks[event] = settings.hooks[event].filter((m: any) => !m.hooks?.some((h: any) => typeof h.command === 'string' && h.command.startsWith(manifest.hookCommandPrefix)));
          if (settings.hooks[event].length === 0) delete settings.hooks[event];
        }
        if (settings.hooks && Object.keys(settings.hooks).length === 0) delete settings.hooks;
        if (manifest.allowRules?.length && Array.isArray(settings.permissions?.allow)) {
          settings.permissions.allow = settings.permissions.allow.filter((r: unknown) => !manifest.allowRules!.includes(r as string));
          if (settings.permissions.allow.length === 0) delete settings.permissions.allow;
          if (Object.keys(settings.permissions).length === 0) delete settings.permissions;
        }
        writeFileSync(target, JSON.stringify(settings, null, 2) + '\n');
        outcomes[f.path] = 'Changed after install, so only Mission Control\'s hook entries were removed. Not byte-identical to its earlier contents.';
      } catch {
        outcomes[f.path] = 'Changed after install and no longer valid JSON. Left untouched: remove the Mission Control hooks by hand.';
      }
    } else {
      outcomes[f.path] = 'Changed after install. Left in place so the changes are not lost.';
    }
  }
  for (const dir of [...manifest.createdDirs].sort((a, b) => b.length - a.length)) {
    const full = join(root, dir);
    if (existsSync(full) && readdirSync(full).length === 0) rmdirSync(full);
  }
  const files = manifest.files.map((f) => ({ ...f, outcome: outcomes[f.path] }));
  db.prepare(`UPDATE installs SET status = 'uninstalled', uninstalled_at = ?, manifest = ? WHERE id = ?`).run(new Date().toISOString(), JSON.stringify({ ...manifest, files }), installId);
  return toInstall(getInstallRow(db, installId));
}

// The files an install wrote, relative to its folder.
export const installedPaths = (db: DB, installId: string): string[] => (JSON.parse(getInstallRow(db, installId).manifest) as Manifest).files.map((f) => f.path);

// True when the agent files an install would write now differ from the ones it wrote.
export function isStale(db: DB, installId: string): boolean {
  const row = getInstallRow(db, installId);
  const wrote = (JSON.parse(row.manifest) as Manifest).files.filter((f) => f.kind === 'agent').map((f) => `${f.path}:${f.written}`).sort().join('\n');
  return wrote !== agentFiles(db, row.assignment_id).map((f) => `${f.path}:${sha(f.content)}`).sort().join('\n');
}

// Brings the installed files up to date: a full uninstall followed by a fresh install. Hook
// records and the repository baseline used to classify test failures carry over.
export function refresh(db: DB, installId: string, baseUrl: string): Install {
  const row = getInstallRow(db, installId);
  uninstall(db, installId);
  const next = install(db, row.assignment_id, baseUrl);
  db.prepare('UPDATE installs SET baseline = ? WHERE id = ?').run(row.baseline, next.id);
  return next;
}
