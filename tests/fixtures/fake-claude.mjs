#!/usr/bin/env node
// A stand-in for the `claude` program, used only by tests so that no real session is started and
// nothing is spent. It prints events in the shape Claude Code 2.1.335 printed on 2026-12-03 and
// changes no file. A marker in the prompt picks the behaviour: FAKE:slow, FAKE:crash, FAKE:budget,
// FAKE:agents, FAKE:noise. Without one it reports a short successful session.
//
// For orchestrated runs (Phase 6) a marker can be aimed at one unit by the first word of its role,
// as in FAKE:slow@Frontend. FAKE:slowreview is slow only in Plan only mode, which is how a run's
// review session is started. FAKE:commit is the one behaviour that changes anything: in the folder
// it was started in (a throwaway worktree in the tests) it appends a line to the first file the
// unit's prompt says it may change and commits with `git add -A`, the careless form, so the tests
// can show that the files Mission Control installed are not swept into the commit. A session in
// Plan only mode never commits.
//
// M3: it answers `--version`, `--help` and `auth status` the way Claude Code 2.1.345 does (shortened; the
// account fields are invented, so a test can show they are not kept). MC_FAKE_NO_EFFORT=1 leaves --effort out
// of its help, as an older Claude Code would. FAKE:echomodel reports the --model it was given in its opening
// event (by default it always reports Haiku). FAKE:agentcall runs the installed agent command `whoami` with
// the credential from its environment and says whose it was; FAKE:agentreport also reports its stage partial.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';

const argv = process.argv.slice(2);
if (argv[0] === '--version') { process.stdout.write('2.1.345-fake (Claude Code)\n'); process.exit(0); }
if (argv[0] === '--help') {
  process.stdout.write([
    'Usage: claude [options] [command] [prompt]',
    ...(process.env.MC_FAKE_NO_EFFORT === '1' ? [] : ['  --effort <level>                      Effort level for the current session', '                                        (low, medium, high, xhigh, max)']),
    '  --fallback-model <model>              Models to fall back to when the main',
    '  --max-budget-usd <amount>             Maximum dollar amount to spend on API',
    '                                        calls (only works with --print)',
    '  --model <model>                       Model for the current session. Use an',
    '  --permission-mode <mode>              Permission mode to use for the session',
    '',
  ].join('\n'));
  process.exit(0);
}
if (argv[0] === 'auth' && argv[1] === 'status') {
  process.stdout.write(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty', email: 'someone@example.invalid', orgId: 'org-fake-0001', orgName: 'Fake Org', subscriptionType: 'max' }, null, 2) + '\n');
  process.exit(0);
}

let prompt = '';
process.stdin.setEncoding('utf8');
for await (const chunk of process.stdin) prompt += chunk;

const cwd = process.cwd();
const on = (name) => [...prompt.matchAll(new RegExp(`FAKE:${name}(?![a-z])(?:@(\\w+))?`, 'g'))].some((m) => !m[1] || prompt.includes(`**${m[1]}`));
const planOnly = process.argv[process.argv.indexOf('--permission-mode') + 1] === 'plan';
const session = '00000000-0000-4000-8000-000000000001';
const say = (e) => process.stdout.write(JSON.stringify({ ...e, session_id: session }) + '\n');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const usage = (out) => ({ input_tokens: 10, cache_creation_input_tokens: 100, cache_read_input_tokens: 1000, output_tokens: out });
let n = 0;
// Leaves only once everything printed has been handed over, so an early exit loses no event.
const exit = async (code) => { await new Promise((r) => process.stdout.write('', r)); await new Promise((r) => process.stderr.write('', r)); process.exit(code); };
const assistant = (id, content, parent = null, out = 20) => say({ type: 'assistant', message: { id, role: 'assistant', model: on('echomodel') && given ? given : 'claude-haiku-5-5', content, usage: usage(out) }, parent_tool_use_id: parent });
const toolUse = (name, input) => ({ type: 'tool_use', id: `toolu_${++n}`, name, input });
const toolResult = (id, isError = false, parent = null) => say({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'SECRET-TOOL-OUTPUT', is_error: isError }] }, parent_tool_use_id: parent });
const result = (extra = {}) => say({
  type: 'result', subtype: 'success', is_error: false, num_turns: 4, duration_ms: 1234, total_cost_usd: 0.0123,
  result: `done; argv ${JSON.stringify(process.argv.slice(2))}; prompt sha256 ${createHash('sha256').update(prompt).digest('hex')}`,
  usage: { input_tokens: 30, cache_creation_input_tokens: 300, cache_read_input_tokens: 3000, output_tokens: 70 },
  permission_denials: [{ tool_name: 'Bash', tool_use_id: 'toolu_x', tool_input: { command: 'curl https://example.invalid' } }], ...extra,
});

const given = process.argv.includes('--model') ? process.argv[process.argv.indexOf('--model') + 1] : '';
say({ type: 'system', subtype: 'init', cwd, model: on('echomodel') || on('nomodel') ? given : 'claude-haiku-5-5', claude_code_version: '2.1.335-fake', tools: ['Task', 'Bash'] });

// The agent command as a managed session would call it: through the installed wrapper, with the credential
// only in its environment. What it printed is reported as text (the owner key and stage only).
if (on('agentcall') || on('agentreport')) {
  const agent = (...args) => { try { return JSON.parse(execFileSync('sh', ['.claude/hooks/mc-agent.sh', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })); } catch (err) { return { error: String(err.stderr || err.message).trim().slice(0, 200) }; } };
  const me = agent('whoami');
  assistant('msg_agent', [{ type: 'text', text: me.error ? `agent command refused: ${me.error}` : `agent command: owner ${me.owner?.key}; token in environment: ${process.env.MC_AGENT_TOKEN ? 'yes' : 'no'}` }]);
  const stage = /carrying out stage \*\*([A-Z]\d)\*\*/.exec(prompt)?.[1];
  const file = /^- Files you may change: `([^`]+)`/m.exec(prompt)?.[1];
  if (on('agentreport') && stage && file) {
    const r = agent('report', '--stage', stage, '--status', 'partial', '--report', file, '--reset-safe', 'yes', '--summary', 'Stand-in report.', '--reason', 'The stand-in did part of the work.');
    assistant('msg_report', [{ type: 'text', text: r.error ? `report refused: ${r.error}` : `reported ${stage} partial` }]);
  }
}

if (on('nomodel')) {
  // A model the account cannot use: the opening event still names the model asked for, no reply comes from it,
  // and the session ends with an error. (The stand-in's guess at the shape; the real wording is not verified.)
  result({ subtype: 'success', is_error: true, result: `There's an issue with the selected model (${given}). It may not exist or you may not have access to it.`, total_cost_usd: 0 });
  await exit(1);
}
if (on('crash')) {
  process.stderr.write('fake failure on standard error\n');
  await exit(3);
}
if (on('slow') || (on('slowreview') && planOnly)) {
  assistant('msg_1', [{ type: 'text', text: 'Working slowly.' }]);
  process.on('SIGTERM', () => process.exit(143));
  await wait(60000);
  process.exit(0);
}
if (on('budget')) {
  result({ subtype: 'error_max_budget_usd', is_error: true, result: '', total_cost_usd: 0.5 });
  await exit(1);
}
if (on('agents')) {
  process.on('SIGTERM', () => process.exit(143));
  for (const type of ['alpha', 'beta', 'gamma', 'delta', 'epsilon', 'zeta']) {
    assistant(`msg_a_${type}`, [toolUse('Task', { subagent_type: type, description: 'part of the work', prompt: 'SECRET-SUBAGENT-PROMPT' })]);
    await wait(150);
  }
  await wait(60000);
  process.exit(0);
}
if (on('noise')) {
  process.stdout.write('this line is not JSON\n{"type":"mystery","payload":{"deep":[1,2,3]}}\n[1,2,3]\nnull\n');
}

if (on('commit') && !planOnly) {
  const file = /^- Files you may change: `([^`]+)`/m.exec(prompt)?.[1];
  if (file) {
    appendFileSync(join(cwd, file), `// changed by the stand-in in ${file}\n`);
    const git = (...args) => execFileSync('git', ['-C', cwd, '-c', 'user.name=Stand-in', '-c', 'user.email=stand-in@example.invalid', ...args], { stdio: 'ignore' });
    git('add', '-A');
    git('commit', '-q', '-m', `Stand-in change to ${file}`);
  }
}

// The default: text, an edit, a failed edit, a command, a subagent that reads a file, then the closing report.
assistant('msg_1', [{ type: 'thinking', thinking: 'SECRET-THINKING' }, { type: 'text', text: 'I will add the export button.' }]);
const write = toolUse('Write', { file_path: `${cwd}/src/reports.tsx`, content: 'SECRET-FILE-BODY' });
assistant('msg_1', [write]); // the same model message again, as the real stream repeats it per block
toolResult(write.id);
const denied = toolUse('Edit', { file_path: `${cwd}/src/other.ts`, old_string: 'SECRET-OLD', new_string: 'SECRET-NEW' });
assistant('msg_2', [denied]);
toolResult(denied.id, true);
const bash = toolUse('Bash', { command: 'npm test', description: 'Run the tests' });
assistant('msg_3', [bash]);
toolResult(bash.id);
const task = toolUse('Task', { subagent_type: 'regression-controller', description: 'Check for regressions', prompt: 'SECRET-SUBAGENT-PROMPT' });
assistant('msg_4', [task]);
const read = toolUse('Read', { file_path: `${cwd}/src/billing.ts` });
assistant('msg_5', [read], task.id);
toolResult(read.id, false, task.id);
toolResult(task.id);
assistant('msg_6', [{ type: 'text', text: 'All done.' }], null, 30);
result();
