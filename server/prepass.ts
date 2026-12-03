// The deterministic pre-pass: everything Mission Control can say about a prompt without a model.
// It reads the prompt and the repository as data. Nothing found in either is executed.
import { execFileSync } from 'node:child_process';
import type { Policy, PrepassResult, Project } from '../shared/schemas.ts';
import { fileExistsInRepo } from './scan.ts';

const FILE_EXTENSIONS = 'ts|tsx|js|jsx|mjs|cjs|json|md|css|scss|html|py|go|rs|java|kt|swift|rb|php|c|h|cpp|hpp|cs|sql|sh|yml|yaml|toml|vue|svelte|txt|xml';
// A path with at least one slash, or a bare file name with a known extension.
const PATH_PATTERN = new RegExp(`(?<![\\w/:.@-])(?:\\.{0,2}/)?(?:[\\w.@-]+/)+[\\w.@-]+|(?<![\\w/:.@-])[\\w@-][\\w.@-]*\\.(?:${FILE_EXTENSIONS})(?![\\w])`, 'g');
const IDENTIFIER_PATTERN = /`([A-Za-z_$][\w$]{2,60})`|\b([a-z][a-z0-9]*(?:[A-Z][a-z0-9]+)+|[A-Z][a-z0-9]+(?:[A-Z][a-z0-9]+)+|[a-z][a-z0-9]*(?:_[a-z0-9]+)+)\b/g;

// Wording that matches a category the constitution says needs the user's approval.
const FLAG_RULES: { pattern: RegExp; category: string; condition: string }[] = [
  { pattern: /\b(deploy(?:s|ed|ing|ment)?|go live|ship to prod(?:uction)?|release to prod(?:uction)?)\b/i, category: 'deploy', condition: 'Ask before deploying or releasing anything.' },
  { pattern: /\b(delet(?:e|es|ed|ing)|remov(?:e|es|ed|ing)|drop(?:s|ped|ping)?|wip(?:e|es|ed|ing)|purg(?:e|es|ed|ing)|rm -rf)\b/i, category: 'delete', condition: 'Ask before deleting files, data, or existing functionality.' },
  { pattern: /\b(migrat(?:e|es|ed|ing|ion|ions)|schema change|alter table)\b/i, category: 'migrate', condition: 'Ask before changing a database schema or migrating data.' },
  { pattern: /(--force\b|\bforce[- ]push(?:es|ed|ing)?\b|\brewrit(?:e|ing) (?:git )?history\b|\breset --hard\b)/i, category: 'force', condition: 'Ask before any forced or history-rewriting Git operation.' },
  { pattern: /\b(git push|push(?:es|ed|ing)? to (?:main|master|origin|github)|merge (?:in)?to (?:main|master)|publish(?:es|ed|ing)?)\b/i, category: 'publish', condition: 'Ask before pushing, merging to the main branch, or publishing.' },
  { pattern: /\b(api key|secret(?:s)?|credential(?:s)?|password(?:s)?|\.env\b|token(?:s)?)\b/i, category: 'secrets', condition: 'Ask before reading, writing, or moving secrets and credentials.' },
  { pattern: /\b(npm install|pip install|add (?:a |the )?(?:new )?(?:dependency|package|library)|new dependency|upgrade (?:the )?(?:dependency|dependencies|packages?))\b/i, category: 'dependency', condition: 'Ask before adding or upgrading a dependency.' },
];

function trimPath(candidate: string): string {
  return candidate.replace(/^\.\//, '').replace(/[.,;:!?)\]'"]+$/, '');
}

function filesContaining(root: string, identifier: string): string[] {
  try {
    const out = execFileSync('git', ['-C', root, 'grep', '-l', '-F', '-w', '-e', identifier, '--'], {
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000, maxBuffer: 1_000_000,
    });
    return out.split('\n').filter(Boolean).slice(0, 5);
  } catch {
    return []; // not found, or the search failed: either way nothing is claimed
  }
}

export function runPrepass(prompt: string, project: Project | null, policies: Policy[]): PrepassResult {
  const text = prompt.slice(0, 200_000);

  const paths = new Set<string>();
  for (const match of text.matchAll(PATH_PATTERN)) {
    const before = text.slice(Math.max(0, match.index - 3), match.index);
    if (before.endsWith('://') || before.endsWith(':/')) continue; // part of a URL
    const path = trimPath(match[0]);
    if (path.length > 2 && path.length <= 300 && !/^\d+(\.\d+)*$/.test(path)) paths.add(path);
    if (paths.size >= 50) break;
  }
  const files = [...paths].map((path) => ({ path, exists: project ? fileExistsInRepo(project.path, path) : false }));

  const names = new Set<string>();
  for (const match of text.matchAll(IDENTIFIER_PATTERN)) {
    const name = match[1] ?? match[2];
    if (!paths.has(name)) names.add(name);
    if (names.size >= 12) break;
  }
  const identifiers = [...names].map((name) => ({ name, files: project ? filesContaining(project.path, name) : [] }));

  const flags: PrepassResult['flags'] = [];
  for (const rule of FLAG_RULES) {
    const match = rule.pattern.exec(text);
    if (match) flags.push({ phrase: match[0].slice(0, 80), category: rule.category, condition: rule.condition });
  }

  return {
    files, identifiers, flags,
    context: project && {
      commands: project.scan?.commands ?? [],
      testingFrameworks: project.scan?.testingFrameworks ?? [],
      knownFailures: project.knownFailures,
      designConventions: project.designConventions,
      architectureSummary: project.architectureSummary,
      rules: policies.map((p) => p.rule),
    },
  };
}
