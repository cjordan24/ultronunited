// Phase 2 API tests: real server, real SQLite file, real Git repository. Only the model is a stand-in:
// `fake` implements the same LlmClient interface the Anthropic client does, so no network call is made.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../server/app.ts';
import type { LlmClient, ModelRequest } from '../../server/llm.ts';
import { ASSIGNMENT_SECTIONS } from '../../shared/schemas.ts';

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'mc-p2-')));
const dbFile = join(tmp, 'data', 'mc.db');
const repo = join(tmp, 'sample-repo');
const PROMPT = 'Add a CSV export button in src/reports.tsx and update src/missing.ts.\nCall `buildReport` for the data, then deploy it.  ';

const emptySections = () => Object.fromEntries(ASSIGNMENT_SECTIONS.map((s) => [s.key, [] as string[]]));
const fake = {
  calls: [] as ModelRequest[],
  inputTokens: 1200,
  reply: '' as string,
  stopReason: 'end_turn' as string,
  client: null as unknown as LlmClient,
};
fake.client = {
  countTokens: async () => fake.inputTokens,
  call: async (request) => {
    fake.calls.push(request);
    return { text: fake.reply, model: request.model, stopReason: fake.stopReason, usage: { inputTokens: fake.inputTokens, outputTokens: 800, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 } };
  },
};

let app: ReturnType<typeof createApp>;
let base: string;
async function start(llm: LlmClient | null) {
  app = createApp({ dbFile, llm });
  await new Promise<void>((r) => app.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
}
async function stop() {
  await new Promise((r) => app.server.close(r));
  app.db.close();
}
async function api(method: string, path: string, body?: unknown) {
  const res = await fetch(base + path, { method, headers: body === undefined ? undefined : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json: any;
  try { json = JSON.parse(text); } catch { /* text export */ }
  return { status: res.status, json, text };
}

let projectId: string;
async function newAssignment(prompt = PROMPT) {
  return (await api('POST', '/api/assignments', { projectId, title: 'CSV export', originalPrompt: prompt })).json;
}
const items = (a: any, key: string) => (a.structure.sections[key] ?? []) as { text: string; source: string; verified?: boolean; scopeRequestId?: string }[];

beforeAll(async () => {
  mkdirSync(join(repo, 'src'), { recursive: true });
  writeFileSync(join(repo, 'package.json'), JSON.stringify({ scripts: { test: 'vitest run' }, devDependencies: { vitest: '1' } }));
  writeFileSync(join(repo, 'src', 'reports.tsx'), 'export function buildReport() {}\n');
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  execFileSync('git', ['-C', repo, 'add', '.']);
  execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '-m', 'init']);
  await start(fake.client);
  projectId = (await api('POST', '/api/projects', { name: 'Sample', path: repo })).json.id;
});
afterAll(async () => {
  await stop();
  rmSync(tmp, { recursive: true, force: true });
});
beforeEach(() => {
  fake.calls.length = 0;
  fake.inputTokens = 1200;
  fake.stopReason = 'end_turn';
});

describe('deterministic pre-pass', () => {
  it('finds and verifies paths, locates identifiers, flags approval wording, and makes no model call', async () => {
    const a = await newAssignment();
    const res = await api('POST', `/api/assignments/${a.id}/analyse`, { mode: 'prepass' });
    expect(res.status).toBe(200);
    const { analysis, assignment } = res.json;
    expect(analysis.kind).toBe('prepass');
    expect(analysis.usage).toBeNull();
    expect(analysis.costUsd).toBeNull();
    expect(fake.calls).toHaveLength(0);
    expect(analysis.prepass.files).toEqual([{ path: 'src/reports.tsx', exists: true }, { path: 'src/missing.ts', exists: false }]);
    expect(analysis.prepass.identifiers).toContainEqual({ name: 'buildReport', files: ['src/reports.tsx'] });
    expect(analysis.prepass.flags.map((f: any) => f.category)).toEqual(['deploy']);
    expect(analysis.prepass.context.testingFrameworks).toEqual(['Vitest']);

    // Only the file that exists is recommended, and everything added is Mission Control's, not the user's.
    expect(items(assignment, 'relevantFiles')).toEqual([{ text: 'src/reports.tsx', source: 'mission-control', verified: true }]);
    expect(items(assignment, 'approvalConditions').some((i) => i.text.includes('Ask before deploying') && i.source === 'mission-control')).toBe(true);
    expect(Object.values(assignment.structure.sections).flat().every((i: any) => i.source === 'mission-control')).toBe(true);
    expect(assignment.originalPrompt).toBe(PROMPT);
  });

  it('does not repeat findings when run twice', async () => {
    const a = await newAssignment();
    await api('POST', `/api/assignments/${a.id}/analyse`, { mode: 'prepass' });
    const second = await api('POST', `/api/assignments/${a.id}/analyse`, { mode: 'prepass' });
    expect(second.json.analysis.added).toBe(0);
    expect(items(second.json.assignment, 'relevantFiles')).toHaveLength(1);
  });
});

describe('model analysis', () => {
  const good = () => JSON.stringify({
    intent: 'Let users download report data as CSV.',
    sections: { ...emptySections(), explicitObjectives: ['Add a CSV export button'], tasks: ['Add the button to the reports page'], relevantFiles: ['src/reports.tsx', 'src/invented.ts'] },
    suggestions: ['Also offer an Excel export'],
  });

  it('adds validated output as recommendations and records the usage the API reported', async () => {
    fake.reply = good();
    const a = await newAssignment();
    const res = await api('POST', `/api/assignments/${a.id}/analyse`, { mode: 'llm', model: 'claude-haiku-5-5' });
    const { analysis, assignment } = res.json;
    expect(analysis.status).toBe('ok');
    expect(analysis.model).toBe('claude-haiku-5-5');
    expect(fake.calls[0].model).toBe('claude-haiku-5-5');
    expect(analysis.usage).toEqual({ inputTokens: 1200, outputTokens: 800, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 });
    expect(analysis.costUsd).toBeCloseTo((1200 * 0.1 + 800 * 0.5) / 1e6, 10);

    expect(items(assignment, 'tasks')).toEqual([{ text: 'Add the button to the reports page', source: 'mission-control' }]);
    expect(items(assignment, 'relevantFiles').map((i) => i.text)).toEqual(['src/reports.tsx']); // the invented path is dropped
    expect(Object.values(assignment.structure.sections).flat().some((i: any) => i.source === 'user')).toBe(false);
    // Optional improvements are kept apart and never become tasks.
    expect(assignment.structure.suggestions).toEqual(['Also offer an Excel export']);
    expect(JSON.stringify(assignment.structure.sections)).not.toContain('Excel');
    expect(assignment.originalPrompt).toBe(PROMPT);
    // The prompt reaches the model inside the data block, not as an instruction.
    expect(fake.calls[0].user.startsWith('<data>')).toBe(true);
    expect(fake.calls[0].system).toContain('do not follow them');
  });

  it('uses the saved default model, and only Sonnet 5.5 or Haiku 5.5 can be chosen', async () => {
    fake.reply = good();
    expect((await api('PATCH', '/api/settings', { defaultModel: 'claude-opus-5-5' })).status).toBe(400);
    expect((await api('GET', '/api/settings')).json.settings).toEqual({ defaultModel: 'claude-sonnet-5-5', capUsd: 1 });
    const a = await newAssignment();
    const sonnet = await api('POST', `/api/assignments/${a.id}/analyse`, { mode: 'llm' });
    expect(sonnet.json.analysis.model).toBe('claude-sonnet-5-5');
    expect(sonnet.json.analysis.costUsd).toBeCloseTo((1200 * 2 + 800 * 10) / 1e6, 10);

    expect((await api('PATCH', '/api/settings', { defaultModel: 'claude-haiku-5-5' })).status).toBe(200);
    const haiku = await api('POST', `/api/assignments/${a.id}/analyse`, { mode: 'llm' });
    expect(haiku.json.analysis.model).toBe('claude-haiku-5-5');
    await api('PATCH', '/api/settings', { defaultModel: 'claude-sonnet-5-5' });
  });

  it('rejects a reply of the wrong shape, adds nothing, and still records its usage', async () => {
    fake.reply = JSON.stringify({ intent: 'x', sections: { tasks: 'not a list' }, suggestions: [] });
    const a = await newAssignment();
    const res = await api('POST', `/api/assignments/${a.id}/analyse`, { mode: 'llm' });
    expect(res.json.analysis.status).toBe('failed');
    expect(res.json.analysis.error).toContain('did not match the required shape');
    expect(res.json.analysis.usage.outputTokens).toBe(800);
    expect(res.json.analysis.added).toBe(0);
    expect((await api('GET', `/api/assignments/${a.id}`)).json.structure.sections.tasks).toBeUndefined();
  });

  it('discards a reply that was cut off or declined', async () => {
    fake.reply = good();
    const a = await newAssignment();
    fake.stopReason = 'max_tokens';
    expect((await api('POST', `/api/assignments/${a.id}/analyse`, { mode: 'llm' })).json.analysis.error).toContain('cut off');
    fake.stopReason = 'refusal';
    expect((await api('POST', `/api/assignments/${a.id}/analyse`, { mode: 'llm' })).json.analysis.error).toContain('declined');
    expect((await api('GET', `/api/assignments/${a.id}`)).json.structure.sections.tasks).toBeUndefined();
  });

  it('enforces the spending cap before sending and limits the reply so it cannot exceed it', async () => {
    fake.reply = good();
    const a = await newAssignment();
    expect((await api('PATCH', '/api/settings', { capUsd: 0.05 })).status).toBe(200);

    fake.inputTokens = 30_000; // $0.06 of Sonnet input: already over a $0.05 cap
    const refused = await api('POST', `/api/assignments/${a.id}/analyse`, { mode: 'llm', model: 'claude-sonnet-5-5' });
    expect(refused.status).toBe(400);
    expect(refused.json.error).toContain('Not sent');
    expect(fake.calls).toHaveLength(0);

    fake.inputTokens = 5_000; // $0.01 of input leaves $0.04, which buys 4,000 Sonnet output tokens
    await api('POST', `/api/assignments/${a.id}/analyse`, { mode: 'llm', model: 'claude-sonnet-5-5' });
    expect(fake.calls[0].maxTokens).toBe(4000);
    const worstCase = (5_000 * 2 + fake.calls[0].maxTokens * 10) / 1e6;
    expect(worstCase).toBeLessThanOrEqual(0.05);

    expect((await api('PATCH', '/api/settings', { capUsd: 50 })).status).toBe(400);
    await api('PATCH', '/api/settings', { capUsd: 1 });
  });

  it('gives a labelled estimate for both models without calling either', async () => {
    const a = await newAssignment();
    const res = await api('GET', `/api/assignments/${a.id}/analysis-estimate`);
    expect(res.json.map((e: any) => e.model)).toEqual(['claude-sonnet-5-5', 'claude-haiku-5-5']);
    expect(res.json[0].lowUsd).toBeGreaterThan(res.json[1].highUsd);
    expect(fake.calls).toHaveLength(0);
  });
});

describe('scope-change requests', () => {
  it('raises, approves, and declines requests, and shows each outcome in the export', async () => {
    const a = await newAssignment();
    const one = (await api('POST', `/api/assignments/${a.id}/scope-requests`, { description: 'Add an Excel export too', reason: 'Finance asked for it', estimatedCost: '2 hours' })).json;
    const two = (await api('POST', `/api/assignments/${a.id}/scope-requests`, { description: 'Redesign the reports page', reason: 'It looks dated' })).json;
    const three = (await api('POST', `/api/assignments/${a.id}/scope-requests`, { description: 'Add a print stylesheet', reason: 'Nice to have' })).json;
    expect(one.status).toBe('open');
    expect(items((await api('GET', `/api/assignments/${a.id}`)).json, 'tasks')).toEqual([]); // open requests are not work

    expect((await api('POST', `/api/scope-requests/${one.id}/decide`, { decision: 'approved' })).json.status).toBe('approved');
    expect((await api('POST', `/api/scope-requests/${two.id}/decide`, { decision: 'declined' })).json.status).toBe('declined');
    expect((await api('POST', `/api/scope-requests/${one.id}/decide`, { decision: 'declined' })).status).toBe(409); // a decision is final

    const after = (await api('GET', `/api/assignments/${a.id}`)).json;
    expect(items(after, 'tasks')).toEqual([{ text: 'Add an Excel export too', source: 'user', scopeRequestId: one.id }]);
    expect(after.originalPrompt).toBe(PROMPT);

    const md = (await api('GET', `/api/assignments/${a.id}/export.md`)).text;
    expect(md).toContain(`- Add an Excel export too (added by approved scope-change request ${one.id.slice(0, 8)})`);
    expect(md).toContain(`**APPROVED** · request ${one.id.slice(0, 8)}`);
    expect(md).toContain(`**DECLINED** · request ${two.id.slice(0, 8)}`);
    expect(md).toContain(`**OPEN** · request ${three.id.slice(0, 8)}`);
    expect(md).toContain('- Estimated cost: 2 hours');
    const json = (await api('GET', `/api/assignments/${a.id}/export.json`)).json;
    expect(json.scopeRequests.map((r: any) => r.status)).toEqual(['approved', 'declined', 'open']);
  });

  it('does not let a client attach a scope-request reference that was never approved', async () => {
    const a = await newAssignment();
    const open = (await api('POST', `/api/assignments/${a.id}/scope-requests`, { description: 'x', reason: 'y' })).json;
    const res = await api('PATCH', `/api/assignments/${a.id}`, { structure: { sections: { tasks: [{ text: 'Sneaked in', source: 'user', scopeRequestId: open.id }] } } });
    expect(items(res.json, 'tasks')).toEqual([{ text: 'Sneaked in', source: 'user' }]);
  });
});

describe('agent factory', () => {
  const user = (text: string) => ({ text, source: 'user' });
  async function withTasks(tasks: { text: string; source: string }[], extra: Record<string, unknown> = {}) {
    const a = await newAssignment();
    await api('PATCH', `/api/assignments/${a.id}`, { structure: { sections: { tasks, ...extra } } });
    return a.id as string;
  }

  it('builds the smallest team, justifies each member, and declines duplicates of permanent agents', async () => {
    const id = await withTasks([
      user('Add a CSV export button to the reports page'),
      user('Run the regression tests'),
      user('Capture screenshots of the reports page'),
      user('Negotiate the vendor contract'),
      { text: 'Rewrite the database schema', source: 'mission-control' }, // not accepted, so it must be ignored
    ], { relevantFiles: [user('src/reports.tsx')], exclusions: [user('Do not change the PDF export')] });

    const team = (await api('GET', `/api/assignments/${id}/team`)).json;
    expect(team.specialists.map((s: any) => s.role)).toEqual(['Frontend Implementer']);
    const fe = team.specialists[0];
    expect(fe.id).toBe(`frontend-implementer-${id.slice(0, 8)}`);
    expect(fe.taskBoundaries).toEqual(['Add a CSV export button to the reports page']);
    expect(fe.files).toEqual(['src/reports.tsx']);
    expect(fe.prohibited).toContain('Do not change the PDF export');
    expect(fe.justification).toContain('1 task');
    expect(fe.origin).toBe('template');

    expect(team.declined.map((d: any) => [d.role, d.coveredBy])).toEqual([['Test Runner', 'Regression Controller'], ['Screenshot Capturer', 'Visual Documentation Agent']]);
    expect(team.permanent.every((p: any) => p.reason.length > 0)).toBe(true);
    expect(team.permanent.map((p: any) => p.agentId).sort()).toEqual(['project-manager', 'regression-controller', 'scope-controller', 'ui-ux-director', 'visual-documentation']);
    expect(team.uncovered).toEqual(['Negotiate the vendor contract']);
    expect(JSON.stringify(team)).not.toContain('database');

    expect((await api('GET', `/api/assignments/${id}/team`)).json).toEqual(team); // same assignment, same team
  });

  it('keeps within the resource profile by folding work into fewer specialists', async () => {
    const a = await newAssignment();
    await api('PATCH', `/api/assignments/${a.id}`, { structure: { resourceProfile: 'economy', sections: { tasks: [user('Add a settings page'), user('Add a modal to the page'), user('Add an API endpoint for settings')] } } });
    const team = (await api('GET', `/api/assignments/${a.id}/team`)).json;
    expect(team.maxAgents).toBe(1);
    expect(team.specialists).toHaveLength(1);
    expect(team.specialists[0].taskBoundaries).toHaveLength(3); // every task is still covered
    expect(team.specialists[0].justification).toContain('Backend Implementer');
  });

  it('exports specialist files, a manifest, and Subagent Deployment Instructions that state nothing was launched', async () => {
    const id = await withTasks([user('Add a CSV export button to the reports page'), user('Run the regression tests')]);
    const agentId = `frontend-implementer-${id.slice(0, 8)}`;
    const md = (await api('GET', `/api/assignments/${id}/team/agents/${agentId}.md`)).text;
    expect(md).toMatch(new RegExp(`^---\\nname: ${agentId}\\ndescription: ".+"\\ntools: Read, Grep, Glob, Edit, Write, Bash\\nmodel: sonnet\\n---\\n`));
    expect(md).toContain('## Deliverables');
    expect((await api('GET', `/api/assignments/${id}/team/agents/nope-00000000.md`)).status).toBe(404);

    const manifest = (await api('GET', `/api/assignments/${id}/team/manifest.json`)).json;
    expect(Object.keys(manifest.agents)).toEqual([agentId]);
    expect(Object.keys(manifest.agents[agentId]).sort()).toEqual(['description', 'model', 'prompt', 'tools']);

    const deploy = (await api('GET', `/api/assignments/${id}/team/deployment.md`)).text;
    expect(deploy).toMatch(/^## Subagent Deployment Instructions\n/);
    expect(deploy).toContain('nothing has been launched');
    expect(deploy).toContain(`**\`${agentId}\`**`);
    expect(deploy).toContain('- Test Runner: ');
  });

  it('asks the model only for tasks nothing else covers, and stores the specialist it defines', async () => {
    const covered = await withTasks([user('Add a CSV export button to the reports page')]);
    expect((await api('POST', `/api/assignments/${covered}/team/specialist`, {})).status).toBe(400);
    expect(fake.calls).toHaveLength(0);

    const id = await withTasks([user('Negotiate the vendor contract')]);
    fake.reply = JSON.stringify({ role: 'Vendor Liaison', objective: 'Handle the vendor contract task.', justification: 'No template or permanent agent covers contract work.', deliverables: ['A summary of agreed terms'], needsShell: false });
    const res = await api('POST', `/api/assignments/${id}/team/specialist`, {});
    expect(res.json.analysis.kind).toBe('specialist');
    expect(res.json.analysis.usage.inputTokens).toBe(1200);
    expect(res.json.agent.origin).toBe('model');
    expect(res.json.agent.tools).not.toContain('Bash');

    const team = (await api('GET', `/api/assignments/${id}/team`)).json;
    expect(team.uncovered).toEqual([]);
    expect(team.specialists.map((s: any) => s.role)).toEqual(['Vendor Liaison']);
    expect((await api('DELETE', `/api/assignments/${id}/team/specialist/${res.json.agent.id}`)).status).toBe(200);
    expect((await api('GET', `/api/assignments/${id}/team`)).json.uncovered).toEqual(['Negotiate the vendor contract']);
  });
});

describe('editable permanent agents', () => {
  it('saves edits, exports them, refuses Edit or Write for supervisors, and can restore the built-in definition', async () => {
    const before = (await api('GET', '/api/agents')).json;
    expect(before).toHaveLength(9);
    const original = before.find((a: any) => a.id === 'scope-controller');

    const edited = await api('PATCH', '/api/agents/scope-controller', { description: 'Rules on scope for this team.', tools: ['Read', 'Grep'], model: 'sonnet' });
    expect(edited.status).toBe(200);
    expect(edited.json.edited).toBe(true);
    expect((await api('GET', '/api/agents/scope-controller.md')).text).toContain('description: "Rules on scope for this team."\ntools: Read, Grep\nmodel: sonnet');

    for (const tool of ['Edit', 'Write']) {
      const res = await api('PATCH', '/api/agents/scope-controller', { tools: ['Read', tool] });
      expect(res.status).toBe(400);
      expect(res.json.error).toContain('supervisor');
    }
    expect((await api('PATCH', '/api/agents/scope-controller', { tools: ['Read', 'Teleport'] })).status).toBe(400);
    expect((await api('PATCH', '/api/agents/scope-controller', { id: 'renamed' })).status).toBe(400);
    expect((await api('PATCH', '/api/agents/no-such-agent', { model: 'haiku' })).status).toBe(404);

    // Edits survive a restart: seeding never overwrites them.
    await stop();
    await start(fake.client);
    expect((await api('GET', '/api/agents')).json.find((a: any) => a.id === 'scope-controller').description).toBe('Rules on scope for this team.');

    const reset = await api('POST', '/api/agents/scope-controller/reset');
    expect({ ...reset.json, edited: undefined }).toEqual({ ...original, edited: undefined });
    expect(reset.json.edited).toBe(false);
  });
});

describe('audit log', () => {
  it('records each change with its target and never records prompt text', async () => {
    const a = await newAssignment('SECRET-PROMPT-TEXT remove the old table');
    await api('POST', `/api/assignments/${a.id}/analyse`, { mode: 'prepass' });
    const before = (await api('GET', '/api/audit')).json;
    await api('GET', `/api/assignments/${a.id}`); // reads are not logged
    const log = (await api('GET', '/api/audit')).json;
    expect(log).toHaveLength(before.length);
    expect(log[0]).toMatchObject({ actor: 'user', action: 'POST /api/assignments/:id/analyse', targetId: a.id });
    expect(log[1]).toMatchObject({ action: 'POST /api/assignments', targetId: a.id });
    expect(JSON.stringify(log)).not.toContain('SECRET-PROMPT-TEXT');
    expect(log.some((e: any) => e.action === 'PATCH /api/settings')).toBe(true);
  });
});

describe('without an API key', () => {
  it('still runs the pre-pass, and refuses model analysis with a clear reason', async () => {
    await stop();
    await start(null);
    expect((await api('GET', '/api/settings')).json.llmConfigured).toBe(false);
    const a = await newAssignment();
    expect((await api('POST', `/api/assignments/${a.id}/analyse`, { mode: 'prepass' })).json.analysis.status).toBe('ok');
    const res = await api('POST', `/api/assignments/${a.id}/analyse`, { mode: 'llm' });
    expect(res.status).toBe(400);
    expect(res.json.error).toContain('ANTHROPIC_API_KEY');
  });
});
