import { describe, expect, it } from 'vitest';
import { PERMANENT_AGENTS, agentMarkdown as serverAgentMarkdown } from '../../server/agents.ts';
import { CATALOG } from '../src/catalog.ts';
import { agentMarkdown, agentProblems, blankAgent, kitFiles, kitNotes, normaliseAgent, setupPrompt, type Kit } from '../src/generate.ts';
import { parseSaved } from '../src/store.ts';

const kit: Kit = {
  id: 'k1', name: 'Demo', goal: 'Show things.', stack: 'Vite', repo: '', rules: ['Rule one'], acceptance: ['It loads'],
  firstPhase: 'Build the shell.', toolIds: ['mcp-playwright', 'mcp-github', 'hooks'], agentIds: ['project-manager', 'missing-agent'],
  createdAt: '', updatedAt: '',
};

describe('catalog', () => {
  it('has unique ids and an https source for every entry', () => {
    expect(new Set(CATALOG.map((t) => t.id)).size).toBe(CATALOG.length);
    for (const t of CATALOG) {
      expect(t.source.url).toMatch(/^https:\/\//);
      expect(t.verifiedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      if (t.mcp) expect(t.mcp.name).toMatch(/^[a-z0-9-]+$/);
    }
  });
});

describe('agents', () => {
  it('exports the standard agents exactly as the local Mission Control does', () => {
    for (const a of PERMANENT_AGENTS) expect(agentMarkdown(a)).toBe(serverAgentMarkdown(a));
  });
  it('derives read-only from the tools', () => {
    const a = normaliseAgent({ ...blankAgent(), id: 'x-y', tools: ['Read', 'Edit', 'Nope'] });
    expect(a.tools).toEqual(['Read', 'Edit']);
    expect(a.readOnly).toBe(false);
    expect(agentMarkdown(a)).not.toContain('You do not create, edit, or delete');
    expect(normaliseAgent({ ...blankAgent(), tools: ['Read', 'Bash'] }).readOnly).toBe(true);
  });
  it('lists what is missing', () => {
    expect(agentProblems(normaliseAgent({ ...blankAgent(), id: 'Bad Name' })).length).toBeGreaterThanOrEqual(4);
    const ok = normaliseAgent({ ...blankAgent(), id: 'ok-agent', title: 'OK', description: 'Does X.', purpose: 'X.', responsibilities: ['One', ' '] });
    expect(agentProblems(ok)).toEqual([]);
    expect(ok.responsibilities).toEqual(['One']);
  });
});

describe('kits', () => {
  const files = kitFiles(kit, CATALOG, PERMANENT_AGENTS);
  it('creates CLAUDE.md, BRIEF.md, .mcp.json for MCP tools only, and known agents only', () => {
    expect(files.map((f) => f.path)).toEqual(['CLAUDE.md', 'BRIEF.md', '.mcp.json', '.claude/agents/project-manager.md']);
    const mcp = JSON.parse(files.find((f) => f.path === '.mcp.json')!.content);
    expect(Object.keys(mcp.mcpServers)).toEqual(['playwright', 'github']);
    expect(mcp.mcpServers.playwright).toEqual({ command: 'npx', args: ['@playwright/mcp@latest'] });
    expect(files[0].content).toContain('- Rule one');
    expect(files[0].content).toContain('https://code.claude.com/docs/en/hooks');
    expect(files[1].content).toContain('- It loads');
  });
  it('builds one prompt that contains every file and the notes, and stops for approval', () => {
    const notes = kitNotes(kit, CATALOG);
    expect(notes).toEqual(['GitHub MCP server: The remote server also needs an Authorization header; see its README.']);
    const p = setupPrompt(kit, files, notes);
    for (const f of files) expect(p).toContain(f.content.trimEnd());
    expect(p).toContain('Do not start the work in BRIEF.md until I approve it.');
  });
  it('omits .mcp.json when no MCP server is chosen', () => {
    expect(kitFiles({ ...kit, toolIds: ['hooks'] }, CATALOG, []).map((f) => f.path)).toEqual(['CLAUDE.md', 'BRIEF.md']);
  });
});

describe('parseSaved', () => {
  it('keeps well-formed records and drops the rest', () => {
    const s = parseSaved({ agents: [{ id: 'a', model: 'gpt' }, { title: 'no id' }, 5], kits: [{ id: 'k', toolIds: ['x', 3] }], savedTools: ['t', null] });
    expect(s.agents).toHaveLength(1);
    expect(s.agents[0].model).toBe('sonnet');
    expect(s.kits[0].toolIds).toEqual(['x']);
    expect(s.savedTools).toEqual(['t']);
    expect(parseSaved(null)).toEqual({ agents: [], kits: [], savedTools: [] });
  });
});
