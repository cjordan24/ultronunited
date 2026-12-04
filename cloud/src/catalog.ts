// Curated tool catalog. Every entry cites the page it came from. Links were checked on the date in
// `verifiedOn` (HTTP 200 after redirects), and install commands were copied from each project's own
// README or the Claude Code MCP docs. `npm run check-links` re-checks every link; the weekly
// GitHub Action runs it. Adding a tool means adding an entry here with its source.

export type Kind = 'claude-code' | 'mcp-server' | 'claude-api' | 'resource';

export interface McpConfig {
  command?: string;
  args?: string[];
  type?: 'http';
  url?: string;
}

export interface Tool {
  id: string;
  name: string;
  kind: Kind;
  summary: string;
  useFor: string;
  source: { label: string; url: string; publisher: string };
  verifiedOn: string;
  install?: string;
  mcp?: { name: string; config: McpConfig; note?: string };
}

export const KIND_LABEL: Record<Kind, string> = {
  'claude-code': 'Claude Code feature',
  'mcp-server': 'MCP server',
  'claude-api': 'Claude API feature',
  resource: 'Directory or reference',
};

const V = '2026-12-03';
const CC = (path: string) => `https://code.claude.com/docs/en/${path}`;
const API = (path: string) => `https://platform.claude.com/docs/en/${path}`;
const ccDocs = (url: string) => ({ label: 'Claude Code docs', url, publisher: 'Anthropic' });
const apiDocs = (url: string) => ({ label: 'Claude API docs', url, publisher: 'Anthropic' });
const refServer = (dir: string) => ({ label: 'MCP reference servers', url: `https://github.com/modelcontextprotocol/servers/tree/main/src/${dir}`, publisher: 'Model Context Protocol project' });

export const CATALOG: Tool[] = [
  // Claude Code features
  { id: 'subagents', name: 'Subagents', kind: 'claude-code', verifiedOn: V, source: ccDocs(CC('sub-agents')),
    summary: 'Specialised assistants defined as Markdown files with their own prompt, tools and model.',
    useFor: 'Splitting work between focused roles. The Bot farm exports files in this format.' },
  { id: 'hooks', name: 'Hooks', kind: 'claude-code', verifiedOn: V, source: ccDocs(CC('hooks')),
    summary: 'Commands that run at set points in a session, such as before a tool call or when Claude stops.',
    useFor: 'Enforcing rules in software instead of in the prompt: block edits outside scope, run tests after edits.' },
  { id: 'skills', name: 'Skills and slash commands', kind: 'claude-code', verifiedOn: V, source: ccDocs(CC('skills')),
    summary: 'Packaged instructions Claude loads when a task matches, or that you start with /name.',
    useFor: 'Repeatable procedures: release checklists, review recipes, project-specific workflows.' },
  { id: 'plugins', name: 'Plugins', kind: 'claude-code', verifiedOn: V, source: ccDocs(CC('plugins/overview')),
    summary: 'Bundles of skills, agents, hooks and MCP servers that install together.',
    useFor: 'Sharing one setup across several projects or with other people.' },
  { id: 'plugin-marketplaces', name: 'Plugin marketplaces', kind: 'claude-code', verifiedOn: V, source: ccDocs(CC('plugins/create-marketplace')),
    summary: 'Catalogs of plugins that Claude Code can add and install from.',
    useFor: 'Publishing your own plugins, or browsing someone else’s.' },
  { id: 'mcp-in-claude-code', name: 'MCP in Claude Code', kind: 'claude-code', verifiedOn: V, source: ccDocs(CC('mcp')),
    summary: 'How Claude Code connects to MCP servers: claude mcp add, scopes, and the project .mcp.json file.',
    useFor: 'Read before adding any MCP server below.' },
  { id: 'memory', name: 'CLAUDE.md memory', kind: 'claude-code', verifiedOn: V, source: ccDocs(CC('memory')),
    summary: 'Project and user instruction files Claude Code reads at the start of every session.',
    useFor: 'Project rules, commands and layout. New project kits generate one.' },
  { id: 'settings', name: 'Settings', kind: 'claude-code', verifiedOn: V, source: ccDocs(CC('settings')),
    summary: 'settings.json at user, project and local scope: permissions, hooks, environment, model.',
    useFor: 'Committing a shared project configuration.' },
  { id: 'permissions', name: 'Permissions', kind: 'claude-code', verifiedOn: V, source: ccDocs(CC('permissions')),
    summary: 'Allow, ask and deny rules for tools, files and commands, and the permission modes.',
    useFor: 'Fewer prompts for safe commands, hard blocks for dangerous ones.' },
  { id: 'headless', name: 'Headless mode (claude -p)', kind: 'claude-code', verifiedOn: V, source: ccDocs(CC('headless')),
    summary: 'Run Claude Code non-interactively from scripts and CI, with JSON or streamed output.',
    useFor: 'Automation. The local Mission Control launches sessions this way.' },
  { id: 'github-actions', name: 'Claude Code GitHub Actions', kind: 'claude-code', verifiedOn: V, source: ccDocs(CC('github-actions')),
    summary: 'Run Claude Code inside GitHub Actions in response to issues, PR comments or a schedule.',
    useFor: 'Agents that work in the cloud on a repository without your Mac.' },
  { id: 'claude-code-action', name: 'claude-code-action', kind: 'resource', verifiedOn: V,
    source: { label: 'GitHub repository', url: 'https://github.com/anthropics/claude-code-action', publisher: 'Anthropic' },
    summary: 'The Action behind Claude Code GitHub Actions.', useFor: 'Workflow examples and inputs.' },
  { id: 'agent-sdk', name: 'Claude Agent SDK', kind: 'claude-code', verifiedOn: V, source: ccDocs(CC('agent-sdk/overview')),
    summary: 'The agent loop behind Claude Code as a library for TypeScript and Python.',
    useFor: 'Building your own agents and tools that run outside the terminal.' },
  { id: 'output-styles', name: 'Output styles', kind: 'claude-code', verifiedOn: V, source: ccDocs(CC('output-styles')),
    summary: 'Replace or extend how Claude Code writes its replies.', useFor: 'Teaching, review-only or terse modes.' },
  { id: 'statusline', name: 'Status line', kind: 'claude-code', verifiedOn: V, source: ccDocs(CC('statusline')),
    summary: 'A custom line under the prompt, produced by your own script.', useFor: 'Showing branch, model or cost at a glance.' },
  { id: 'common-workflows', name: 'Common workflows', kind: 'claude-code', verifiedOn: V, source: ccDocs(CC('common-workflows')),
    summary: 'Recipes including parallel sessions with Git worktrees, plan mode and resuming sessions.',
    useFor: 'Starting points for a new project’s way of working.' },

  // MCP servers
  { id: 'mcp-filesystem', name: 'Filesystem', kind: 'mcp-server', verifiedOn: V, source: refServer('filesystem'),
    summary: 'File operations limited to directories you allow on the command line.', useFor: 'Giving a client access to one folder outside the project.',
    install: 'claude mcp add filesystem -- npx -y @modelcontextprotocol/server-filesystem /path/to/allowed/dir',
    mcp: { name: 'filesystem', config: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-filesystem', '/path/to/allowed/dir'] }, note: 'Replace /path/to/allowed/dir.' } },
  { id: 'mcp-git', name: 'Git', kind: 'mcp-server', verifiedOn: V, source: refServer('git'),
    summary: 'Tools to read, search and change a Git repository.', useFor: 'Git access for clients without a shell. Needs uv.',
    install: 'claude mcp add git -- uvx mcp-server-git --repository .',
    mcp: { name: 'git', config: { command: 'uvx', args: ['mcp-server-git', '--repository', '.'] } } },
  { id: 'mcp-fetch', name: 'Fetch', kind: 'mcp-server', verifiedOn: V, source: refServer('fetch'),
    summary: 'Fetches web pages and converts them to Markdown.', useFor: 'Reading documentation pages. Needs uv.',
    install: 'claude mcp add fetch -- uvx mcp-server-fetch',
    mcp: { name: 'fetch', config: { command: 'uvx', args: ['mcp-server-fetch'] } } },
  { id: 'mcp-memory', name: 'Memory', kind: 'mcp-server', verifiedOn: V, source: refServer('memory'),
    summary: 'A knowledge graph that persists between sessions.', useFor: 'Remembering entities and relations across sessions.',
    install: 'claude mcp add memory -- npx -y @modelcontextprotocol/server-memory',
    mcp: { name: 'memory', config: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-memory'] } } },
  { id: 'mcp-sequential-thinking', name: 'Sequential Thinking', kind: 'mcp-server', verifiedOn: V, source: refServer('sequentialthinking'),
    summary: 'A tool for step-by-step, revisable reasoning.', useFor: 'Breaking down complex problems in clients that lack it.',
    install: 'claude mcp add sequential-thinking -- npx -y @modelcontextprotocol/server-sequential-thinking',
    mcp: { name: 'sequential-thinking', config: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-sequential-thinking'] } } },
  { id: 'mcp-time', name: 'Time', kind: 'mcp-server', verifiedOn: V, source: refServer('time'),
    summary: 'Current time and timezone conversion.', useFor: 'Scheduling and date arithmetic. Needs uv.',
    install: 'claude mcp add time -- uvx mcp-server-time',
    mcp: { name: 'time', config: { command: 'uvx', args: ['mcp-server-time'] } } },
  { id: 'mcp-everything', name: 'Everything (test server)', kind: 'mcp-server', verifiedOn: V, source: refServer('everything'),
    summary: 'A reference server that exercises prompts, resources and tools.', useFor: 'Testing an MCP client, not everyday work.',
    install: 'claude mcp add everything -- npx -y @modelcontextprotocol/server-everything',
    mcp: { name: 'everything', config: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-everything'] } } },
  { id: 'mcp-playwright', name: 'Playwright MCP', kind: 'mcp-server', verifiedOn: V,
    source: { label: 'GitHub repository', url: 'https://github.com/microsoft/playwright-mcp', publisher: 'Microsoft' },
    summary: 'Browser automation through Playwright, driven by the page’s accessibility tree.', useFor: 'Letting Claude open, click through and check a web app.',
    install: 'claude mcp add playwright npx @playwright/mcp@latest',
    mcp: { name: 'playwright', config: { command: 'npx', args: ['@playwright/mcp@latest'] } } },
  { id: 'mcp-github', name: 'GitHub MCP server', kind: 'mcp-server', verifiedOn: V,
    source: { label: 'GitHub repository', url: 'https://github.com/github/github-mcp-server', publisher: 'GitHub' },
    summary: 'Issues, pull requests, Actions and code search on GitHub.', useFor: 'Working with GitHub from a session. Needs a personal access token.',
    install: 'claude mcp add github -e GITHUB_PERSONAL_ACCESS_TOKEN=$GITHUB_PAT -- docker run -i --rm -e GITHUB_PERSONAL_ACCESS_TOKEN ghcr.io/github/github-mcp-server',
    mcp: { name: 'github', config: { type: 'http', url: 'https://api.githubcopilot.com/mcp/' }, note: 'The remote server also needs an Authorization header; see its README.' } },

  // Claude API features
  { id: 'api-models', name: 'Models overview', kind: 'claude-api', verifiedOn: V, source: apiDocs(API('about-claude/models/overview')),
    summary: 'Current Claude models, their IDs, context windows and prices.', useFor: 'Choosing a model for an agent.' },
  { id: 'api-tool-use', name: 'Tool use', kind: 'claude-api', verifiedOn: V, source: apiDocs(API('agents-and-tools/tool-use/overview')),
    summary: 'Give Claude functions it can call through the API.', useFor: 'Agents built directly on the API.' },
  { id: 'api-prompt-caching', name: 'Prompt caching', kind: 'claude-api', verifiedOn: V, source: apiDocs(API('build-with-claude/prompt-caching')),
    summary: 'Reuse a long, unchanged prompt prefix at reduced cost and latency.', useFor: 'Repeated calls over the same instructions or documents.' },
  { id: 'api-batch', name: 'Message Batches', kind: 'claude-api', verifiedOn: V, source: apiDocs(API('build-with-claude/batch-processing')),
    summary: 'Send many requests at once for asynchronous processing at a lower price.', useFor: 'Bulk work that need not answer immediately.' },
  { id: 'api-web-search', name: 'Web search tool', kind: 'claude-api', verifiedOn: V, source: apiDocs(API('agents-and-tools/tool-use/web-search-tool')),
    summary: 'A server-side tool that lets Claude search the web with cited results.', useFor: 'Research agents on the API.' },
  { id: 'api-code-execution', name: 'Code execution tool', kind: 'claude-api', verifiedOn: V, source: apiDocs(API('agents-and-tools/tool-use/code-execution-tool')),
    summary: 'Claude runs code in a sandbox hosted by Anthropic.', useFor: 'Data analysis and calculations inside an API call.' },
  { id: 'api-files', name: 'Files API', kind: 'claude-api', verifiedOn: V, source: apiDocs(API('build-with-claude/files')),
    summary: 'Upload a file once and refer to it in later requests.', useFor: 'Documents used across many calls.' },
  { id: 'api-mcp-connector', name: 'MCP connector', kind: 'claude-api', verifiedOn: V, source: apiDocs(API('agents-and-tools/mcp-connector')),
    summary: 'Connect remote MCP servers directly from a Messages API request.', useFor: 'Using MCP tools without writing a client.' },

  // Directories and references
  { id: 'mcp-registry', name: 'MCP Registry', kind: 'resource', verifiedOn: V,
    source: { label: 'Official registry', url: 'https://registry.modelcontextprotocol.io/', publisher: 'Model Context Protocol project' },
    summary: 'The official directory of published MCP servers.', useFor: 'Finding a server for a service not listed here.' },
  { id: 'mcp-servers-repo', name: 'MCP reference servers', kind: 'resource', verifiedOn: V,
    source: { label: 'GitHub repository', url: 'https://github.com/modelcontextprotocol/servers', publisher: 'Model Context Protocol project' },
    summary: 'Source of the reference servers above, and a list of archived ones.', useFor: 'Examples of how servers are built.' },
  { id: 'mcp-inspector', name: 'MCP Inspector', kind: 'resource', verifiedOn: V,
    source: { label: 'GitHub repository', url: 'https://github.com/modelcontextprotocol/inspector', publisher: 'Model Context Protocol project' },
    summary: 'A visual tool for testing and debugging MCP servers.', useFor: 'Checking a server before giving it to Claude.' },
  { id: 'mcp-docs', name: 'Model Context Protocol docs', kind: 'resource', verifiedOn: V,
    source: { label: 'Specification and guides', url: 'https://modelcontextprotocol.io/', publisher: 'Model Context Protocol project' },
    summary: 'The protocol specification and guides for building servers and clients.', useFor: 'Writing your own MCP server.' },
  { id: 'anthropic-skills', name: 'Anthropic skills', kind: 'resource', verifiedOn: V,
    source: { label: 'GitHub repository', url: 'https://github.com/anthropics/skills', publisher: 'Anthropic' },
    summary: 'Example and reference skills published by Anthropic.', useFor: 'Starting points for your own skills.' },
  { id: 'official-plugins', name: 'Official Claude Code plugins', kind: 'resource', verifiedOn: V,
    source: { label: 'GitHub repository', url: 'https://github.com/anthropics/claude-plugins-official', publisher: 'Anthropic' },
    summary: 'A plugin marketplace maintained by Anthropic.', useFor: 'Browsing ready-made plugins.' },
  { id: 'claude-code-repo', name: 'Claude Code repository', kind: 'resource', verifiedOn: V,
    source: { label: 'GitHub repository', url: 'https://github.com/anthropics/claude-code', publisher: 'Anthropic' },
    summary: 'Changelog, issues and example plugins for Claude Code.', useFor: 'Seeing what changed in each release.' },
];
