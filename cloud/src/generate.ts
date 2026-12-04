import type { AgentDefinition } from '../../shared/schemas.ts';
import { agentMarkdown } from '../../server/agents.ts';
import type { Tool } from './catalog.ts';

// Pure functions that turn a saved agent or project kit into files. Nothing here runs or installs anything.

export const CLAUDE_TOOLS = ['Read', 'Grep', 'Glob', 'Edit', 'Write', 'Bash', 'WebFetch', 'WebSearch', 'NotebookEdit'] as const;
const EDITING = new Set(['Edit', 'Write', 'NotebookEdit']);
export const AGENT_ID_RE = /^[a-z0-9][a-z0-9-]{1,62}$/;

export function agentProblems(a: AgentDefinition): string[] {
  const p: string[] = [];
  if (!AGENT_ID_RE.test(a.id)) p.push('Name: 2–63 lowercase letters, digits or hyphens, starting with a letter or digit.');
  if (!a.title.trim()) p.push('Title is empty.');
  if (!a.description.trim()) p.push('Description is empty. Claude Code uses it to decide when to delegate.');
  if (!a.purpose.trim()) p.push('Purpose is empty.');
  if (a.tools.length === 0) p.push('Choose at least one tool.');
  if (a.responsibilities.length === 0) p.push('List at least one responsibility.');
  return p;
}

// Read-only follows from the tools, so the prompt never claims a restriction the tools don't have.
export function normaliseAgent(a: AgentDefinition): AgentDefinition {
  const tools = CLAUDE_TOOLS.filter((t) => a.tools.includes(t));
  const clean = (xs: string[]) => xs.map((x) => x.trim()).filter(Boolean);
  return {
    ...a,
    id: a.id.trim(), title: a.title.trim(), description: a.description.trim().replace(/\s+/g, ' '), purpose: a.purpose.trim(),
    tools, readOnly: !tools.some((t) => EDITING.has(t)),
    activation: clean(a.activation), responsibilities: clean(a.responsibilities), exclusions: clean(a.exclusions),
    reportFormat: clean(a.reportFormat), completionCriteria: clean(a.completionCriteria),
  };
}

export function blankAgent(): AgentDefinition {
  return {
    id: '', title: '', description: '', purpose: '', tools: ['Read', 'Grep', 'Glob'], readOnly: true, model: 'sonnet',
    activation: [], responsibilities: [], exclusions: [], reportFormat: ['Verdict in one line', 'Evidence: file paths and commands actually observed'],
    completionCriteria: [], deterministicFirst: null,
  };
}

export { agentMarkdown };

export interface Kit {
  id: string;
  name: string;
  goal: string;
  stack: string;
  repo: string;
  rules: string[];
  acceptance: string[];
  firstPhase: string;
  toolIds: string[];
  agentIds: string[];
  createdAt: string;
  updatedAt: string;
}

export interface KitFile {
  path: string;
  content: string;
}

const bullets = (xs: string[], empty: string) => (xs.length ? xs.map((x) => `- ${x}`).join('\n') : `- ${empty}`);

export function kitFiles(kit: Kit, tools: Tool[], agents: AgentDefinition[]): KitFile[] {
  const chosenTools = tools.filter((t) => kit.toolIds.includes(t.id));
  const chosenAgents = agents.filter((a) => kit.agentIds.includes(a.id));
  const mcpTools = chosenTools.filter((t) => t.mcp);
  const name = kit.name.trim() || 'Untitled project';
  const files: KitFile[] = [];

  files.push({
    path: 'CLAUDE.md',
    content: [
      `# ${name}`,
      '',
      kit.goal.trim() || '(Goal not written yet.)',
      '',
      '## Stack',
      kit.stack.trim() || '(Not chosen yet.)',
      '',
      '## Rules for working in this repository',
      bullets(kit.rules, 'Stay inside the approved brief (BRIEF.md). A new capability needs a new brief.'),
      '',
      '## Commands',
      '- (Fill in install, test, build and run commands once they exist.)',
      '',
      chosenAgents.length ? `## Agents\n${chosenAgents.map((a) => `- \`${a.id}\`: ${a.description}`).join('\n')}\n` : '',
      chosenTools.length ? `## Tools chosen for this project\n${chosenTools.map((t) => `- ${t.name}: ${t.source.url}`).join('\n')}\n` : '',
    ].join('\n').replace(/\n{3,}/g, '\n\n'),
  });

  files.push({
    path: 'BRIEF.md',
    content: [
      `# Brief: ${name}`,
      '',
      '## Goal',
      kit.goal.trim() || '(Not written yet.)',
      '',
      kit.repo.trim() ? `## Repository\n${kit.repo.trim()}\n` : '',
      '## First phase',
      kit.firstPhase.trim() || '(Not written yet.)',
      '',
      '## Acceptance criteria',
      bullets(kit.acceptance, 'None written yet. Write them before work starts.'),
      '',
    ].join('\n').replace(/\n{3,}/g, '\n\n'),
  });

  if (mcpTools.length) {
    const mcpServers = Object.fromEntries(mcpTools.map((t) => [t.mcp!.name, t.mcp!.config]));
    files.push({ path: '.mcp.json', content: JSON.stringify({ mcpServers }, null, 2) + '\n' });
  }

  for (const a of chosenAgents) files.push({ path: `.claude/agents/${a.id}.md`, content: agentMarkdown(a) });
  return files;
}

export function kitNotes(kit: Kit, tools: Tool[]): string[] {
  return tools.filter((t) => kit.toolIds.includes(t.id) && t.mcp?.note).map((t) => `${t.name}: ${t.mcp!.note}`);
}

// One prompt for a new Claude Code session in an empty folder: create the files exactly, then stop.
export function setupPrompt(kit: Kit, files: KitFile[], notes: string[]): string {
  const name = kit.name.trim() || 'Untitled project';
  const fence = (s: string) => (s.includes('```') ? '~~~~' : '```');
  return [
    `Set up the project "${name}" in the current folder.`,
    '',
    'Create each file below with exactly the content shown. Do not change, add or remove anything else.',
    'Then list the files you created and stop. Do not start the work in BRIEF.md until I approve it.',
    notes.length ? `\nBefore using the MCP servers, note:\n${notes.map((n) => `- ${n}`).join('\n')}` : '',
    '',
    ...files.flatMap((f) => [`### ${f.path}`, fence(f.content), f.content.trimEnd(), fence(f.content), '']),
  ].join('\n');
}
