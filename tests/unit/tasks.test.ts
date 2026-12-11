// M1 tests: workflow records and the import of the United checklists and shared log, against a real
// server, a real SQLite file and a throwaway Git repository. The fixtures in tests/fixtures/united are
// the original 111-task checklists and the interim log. No model is called and no session is started.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../server/app.ts';
import { parseChecklist } from '../../server/tasks.ts';

const fixtures = join(import.meta.dirname, '../fixtures/united');
const original = Object.fromEntries(readdirSync(fixtures).map((n) => [n, readFileSync(join(fixtures, n), 'utf8')]));
const allFiles = (over: Record<string, string> = {}) => Object.entries({ ...original, ...over }).map(([name, content]) => ({ name, content }));
const CHECKLISTS = ['AGENT-A-DESIGN.md', 'AGENT-B-INFRASTRUCTURE.md', 'AGENT-C-FRONTEND.md', 'AGENT-D-QA.md', 'FINAL-INTEGRATION.md'];

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'mc-m1-')));
let app: ReturnType<typeof createApp>;
let base: string;
let projectId: string;
let otherProjectId: string;
let workflowId: string;

async function api(method: string, path: string, body?: unknown) {
  const res = await fetch(base + path, { method, headers: body === undefined ? undefined : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json: any;
  try { json = JSON.parse(text); } catch { /* Markdown */ }
  return { status: res.status, json, text };
}
const preview = (files = allFiles(), project = projectId) => api('POST', `/api/projects/${project}/workflows/import/preview`, { template: 'united', files });
async function importFiles(files = allFiles(), project = projectId) {
  const p = await preview(files, project);
  expect(p.status).toBe(200);
  const c = await api('POST', `/api/projects/${project}/workflows/import`, { template: 'united', files, previewHash: p.json.previewHash, confirmed: true });
  return { preview: p.json, confirm: c };
}
const workflow = async () => (await api('GET', `/api/workflows/${workflowId}`)).json;
const task = async (key: string) => (await workflow()).stages.flatMap((s: any) => s.tasks).find((t: any) => t.key === key);
const stage = async (key: string) => (await workflow()).stages.find((s: any) => s.key === key);
const setTask = async (key: string, body: object) => api('POST', `/api/tasks/${(await task(key)).id}/status`, body);
const edit = (name: string, from: string, to: string) => { expect(original[name]).toContain(from); return original[name].replace(from, to); };

// Takes a stage to Complete the only way there is: every task verified with evidence, its report and
// reset safety recorded, then the Director's start and completion gates.
async function completeStage(key: string) {
  const s = await stage(key);
  if (s.status === 'pending') expect((await api('POST', `/api/stages/${s.id}/gates`, { kind: 'start', approved: true, reason: `start ${key}` })).status).toBe(200);
  await api('POST', `/api/stages/${s.id}/status`, { status: 'running' });
  for (const t of (await stage(key)).tasks) {
    if (t.status === 'verified' || t.status === 'deferred') continue;
    if (t.status !== 'ready_for_verification') expect((await setTask(t.key, { status: 'ready_for_verification', evidence: `${t.key}-evidence.md` })).status).toBe(200);
    expect((await setTask(t.key, { status: 'verified', evidence: t.evidence || `${t.key}-evidence.md` })).status).toBe(200);
  }
  const fresh = await stage(key);
  const report = fresh.record.find((f: any) => /report/i.test(f.key));
  if (report) expect((await api('PATCH', `/api/stages/${s.id}/record`, { fields: [{ section: report.section, key: report.key, value: `${key}-REPORT.md` }] })).status).toBe(200);
  expect((await api('POST', `/api/stages/${s.id}/status`, { resetSafe: true, status: 'awaiting_approval' })).status).toBe(200);
  const done = await api('POST', `/api/stages/${s.id}/gates`, { kind: 'complete', approved: true, reason: `complete ${key}`, candidate: `${key}-REPORT.md` });
  expect(done.status).toBe(200);
  return done.json;
}

beforeAll(async () => {
  for (const name of ['united', 'other']) {
    const repo = join(tmp, name);
    execFileSync('git', ['init', '-q', '-b', 'main', repo]);
    execFileSync('git', ['-C', repo, '-c', 'user.name=T', '-c', 'user.email=t@example.invalid', 'commit', '-q', '--allow-empty', '-m', 'init']);
  }
  app = createApp({ dbFile: join(tmp, 'data', 'test.db'), llm: null, claudeBin: 'tests/fixtures/fake-claude.mjs' });
  await new Promise<void>((r) => app.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
  projectId = (await api('POST', '/api/projects', { name: 'United', path: join(tmp, 'united') })).json.id;
  otherProjectId = (await api('POST', '/api/projects', { name: 'Other', path: join(tmp, 'other') })).json.id;
});

afterAll(async () => {
  await new Promise((r) => app.server.close(r));
  app.db.close();
  rmSync(tmp, { recursive: true, force: true });
});

describe('the United checklists, read', () => {
  it('have 111 distinct task IDs across five owners and twelve stages', () => {
    const parsed = CHECKLISTS.map((n) => parseChecklist(original[n]));
    const keys = parsed.flatMap((p) => p.tasks.map((t) => t.key));
    expect(keys).toHaveLength(111);
    expect(new Set(keys).size).toBe(111);
    expect(parsed.flatMap((p) => p.problems)).toEqual([]);
    expect(parsed.map((p) => p.stages.map((s) => s.key))).toEqual([['A1', 'A2'], ['B1', 'N1', 'B2'], ['C1', 'C2'], ['D1', 'D2'], ['F1', 'F2', 'F3']]);
    expect(parsed.flatMap((p) => p.tasks).every((t) => t.status === 'not_started' && !t.checked)).toBe(true);
  });
});

describe('import preview', () => {
  it('shows what would be created, with every rule it applies, and writes nothing', async () => {
    const before = app.db.prepare('SELECT COUNT(*) AS n FROM audit_log').get() as any;
    const p = await preview();
    expect(p.status).toBe(200);
    expect(p.json.creates).toBe(true);
    expect(p.json.errors).toEqual([]);
    expect(p.json.conflicts).toEqual([]);
    expect(p.json.counts.tasks).toBe(111);
    expect(p.json.counts.byStage).toEqual({ A1: 8, A2: 10, B1: 15, N1: 8, B2: 10, C1: 8, C2: 10, D1: 7, D2: 8, F1: 8, F2: 11, F3: 8 });
    expect(p.json.counts.checked).toBe(0);
    expect(p.json.files.find((f: any) => f.name === 'README.md').role).toBe('index');
    expect(p.json.files.find((f: any) => f.name === 'SHARED-AGENT-LOG.md').role).toBe('log');
    expect(p.json.mappings.some((m: string) => m.includes('never "Verified"'))).toBe(true);
    expect(p.json.mappings.some((m: string) => m.includes('"decision-record" is stored as "decision"'))).toBe(true);
    expect((await api('GET', `/api/projects/${projectId}/workflows`)).json).toEqual([]);
    // A preview is a read: it is a POST only to carry the files, and it is audited like every POST, nothing more.
    expect(app.db.prepare('SELECT COUNT(*) AS n FROM workflows').get()).toEqual({ n: 0 });
    expect((app.db.prepare('SELECT COUNT(*) AS n FROM audit_log').get() as any).n).toBe(before.n + 1);
    expect((await preview()).json.previewHash).toBe(p.json.previewHash); // deterministic
  });

  it('refuses files it cannot account for', async () => {
    const cases: [Record<string, string>, RegExp][] = [
      [{ 'AGENT-A-DESIGN.md': edit('AGENT-A-DESIGN.md', '- [ ] A1.02', '- [ ] A1.01') }, /appears more than once/],
      [{ 'AGENT-A-DESIGN.md': edit('AGENT-A-DESIGN.md', '- [ ] A1.08 ', '- [ ] A1.08 Extra.\n- [ ] A1.09 ') }, /A1 has 9 tasks; the template has 8/],
      [{ 'AGENT-A-DESIGN.md': edit('AGENT-A-DESIGN.md', '- [ ] A1.08', '- [ ] A1.09') }, /never renumbered/],
      [{ 'AGENT-A-DESIGN.md': edit('AGENT-A-DESIGN.md', '**Exclusive editor:** Agent A', '**Exclusive editor:** Agent C') }, /belongs to Agent A/],
      [{ 'AGENT-C-FRONTEND.md': edit('AGENT-C-FRONTEND.md', '- [ ] C1.02', '- [ ] A1.02') }, /A1.02 is under the C1 heading/],
      [{ 'AGENT-D-QA.md': edit('AGENT-D-QA.md', '- Status: NOT STARTED', '- Status: NEARLY DONE') }, /Unknown stage status/],
      [{ 'NOTES.md': 'hello' }, /Not a file of this template/],
      [{ 'SHARED-AGENT-LOG.md': original['SHARED-AGENT-LOG.md'] + '\n### 2026-12-11T00:00:00.000Z | A / B1 | update | 11111111-1111-4111-8111-111111111111\n\n- To: ALL\n\n> hi\n' }, /not an identity and stage/],
    ];
    for (const [over, message] of cases) {
      const p = await preview(allFiles(over));
      expect(p.json.errors.map((e: any) => e.message).join('\n')).toMatch(message);
    }
    const missing = await preview(allFiles().filter((f) => f.name !== 'AGENT-D-QA.md'));
    expect(missing.json.errors.map((e: any) => e.message).join()).toMatch(/first import needs every checklist/);
    // An error blocks the confirmation even with the right hash.
    const bad = allFiles({ 'NOTES.md': 'hello' });
    const p = await preview(bad);
    const c = await api('POST', `/api/projects/${projectId}/workflows/import`, { template: 'united', files: bad, previewHash: p.json.previewHash, confirmed: true });
    expect(c.status).toBe(409);
    // A path is not a file name.
    expect((await preview([{ name: '../etc/passwd', content: '' }])).status).toBe(400);
  });
});

describe('import confirmation', () => {
  it('needs the Director\'s confirmation of exactly what was previewed', async () => {
    const p = await preview();
    const files = allFiles();
    expect((await api('POST', `/api/projects/${projectId}/workflows/import`, { template: 'united', files, previewHash: p.json.previewHash })).status).toBe(400);
    expect((await api('POST', `/api/projects/${projectId}/workflows/import`, { template: 'united', files, previewHash: '0'.repeat(64), confirmed: true })).status).toBe(409);
    // Two confirmations of the same first import: the first creates the workflow; the second's preview is out of date.
    const both = await Promise.all([1, 2].map(() => api('POST', `/api/projects/${projectId}/workflows/import`, { template: 'united', files, previewHash: p.json.previewHash, confirmed: true })));
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    workflowId = both.find((r) => r.status === 200)!.json.workflow.id;
    expect((await api('GET', `/api/projects/${projectId}/workflows`)).json).toHaveLength(1);
  });

  it('creates the workflow: 111 tasks with their IDs, owners, stages, dependencies, provenance', async () => {
    const w = await workflow();
    const tasks = w.stages.flatMap((s: any) => s.tasks);
    expect(tasks).toHaveLength(111);
    expect(new Set(tasks.map((t: any) => t.key)).size).toBe(111);
    expect(tasks.every((t: any) => t.status === 'not_started')).toBe(true);
    expect(w.counts).toMatchObject({ total: 111, verified: 0, claimed: 0 });
    expect(w.owners.map((o: any) => [o.key, o.preferredModel, o.branch])).toEqual([
      ['A', 'Fable (Opus fallback)', 'united/design'], ['B', 'Opus', 'united/infrastructure'], ['C', 'Sonnet', 'united/frontend'], ['D', 'Haiku', 'united/qa'],
      ['F', '', 'united/integration'],
    ]);
    expect(w.stages.map((s: any) => s.key)).toEqual(['A1', 'A2', 'B1', 'N1', 'B2', 'C1', 'C2', 'D1', 'D2', 'F1', 'F2', 'F3']);
    expect(w.stages.every((s: any) => s.status === 'pending' && s.revision === 1 && !s.resetSafe)).toBe(true);
    const byKey = Object.fromEntries(w.stages.map((s: any) => [s.key, s]));
    expect(byKey.A2.dependsOn).toEqual(['A1', 'B1', 'N1', 'C1', 'D1']);
    expect(byKey.F1.dependsOn).toEqual(['A2', 'B2', 'C2', 'D2']);
    expect(byKey.A1.requiredReports).toEqual(['A1-DESIGN.md']);
    expect(byKey.B1.requiredReports).toEqual(['LOCAL-USAGE.md', 'B1-INFRASTRUCTURE.md', 'FILE-OWNERSHIP.md']);
    expect(byKey.F3.record.map((f: any) => f.key)).toContain('Integration SHA');
    expect(byKey.F2.record.map((f: any) => f.key)).toContain('Approved candidate SHA');
    expect(tasks.find((t: any) => t.key === 'A1.01').dependsOn).toEqual(['B1.02']);
    // Raw sources and their hashes are kept with the import.
    const imports = (await api('GET', `/api/workflows/${workflowId}/imports`)).json;
    expect(imports).toHaveLength(1);
    expect(imports[0].files.map((f: any) => f.name).sort()).toEqual(Object.keys(original).sort());
    const stored = JSON.parse((app.db.prepare('SELECT files FROM workflow_imports').get() as any).files);
    expect(stored.find((f: any) => f.name === 'AGENT-A-DESIGN.md').content).toBe(original['AGENT-A-DESIGN.md']);
    // Every task has its creation in its history.
    const history = (await api('GET', `/api/tasks/${tasks[0].id}/history`)).json;
    expect(history).toEqual([expect.objectContaining({ actor: 'import', fromStatus: null, toStatus: 'not_started' })]);
  });

  it('imports the shared log with its IDs, as unverified authors', async () => {
    const notes = (await api('GET', `/api/workflows/${workflowId}/notes`)).json;
    expect(notes.length).toBe((original['SHARED-AGENT-LOG.md'].match(/^### /gm) ?? []).length);
    expect(notes.every((n: any) => n.authorVerified === false && n.source === 'interim-log')).toBe(true);
  });

  it('exports each checklist and the shared log back byte for byte', async () => {
    for (const [key, name] of [['A', 'AGENT-A-DESIGN.md'], ['B', 'AGENT-B-INFRASTRUCTURE.md'], ['C', 'AGENT-C-FRONTEND.md'], ['D', 'AGENT-D-QA.md'], ['F', 'FINAL-INTEGRATION.md']]) {
      const r = await api('GET', `/api/workflows/${workflowId}/export/checklist/${key}.md`);
      expect(r.status).toBe(200);
      expect(r.text).toBe(original[name]);
    }
    expect((await api('GET', `/api/workflows/${workflowId}/export/shared-log.md`)).text).toBe(original['SHARED-AGENT-LOG.md']);
  });

  it('re-imports the same files with no change at all', async () => {
    const events = (app.db.prepare('SELECT COUNT(*) AS n FROM task_events').get() as any).n;
    const { preview: p, confirm } = await importFiles();
    expect(p.creates).toBe(false);
    expect(p.changes).toEqual([]);
    expect(p.conflicts).toEqual([]);
    expect(p.unchanged).toBe(111 + (original['SHARED-AGENT-LOG.md'].match(/^### /gm) ?? []).length);
    expect(confirm.status).toBe(200);
    expect((app.db.prepare('SELECT COUNT(*) AS n FROM task_events').get() as any).n).toBe(events);
  });
});

describe('progress from checklists', () => {
  it('takes checked tasks as claims, never as verified, and a stage record as the owner\'s statement', async () => {
    const a = edit('AGENT-A-DESIGN.md', '- [ ] A1.03 Discover', '- [x] A1.03 Discover')
      .replace(/(- \[ \] A1\.02 [^\n]+)/, (l) => l.replace('[ ]', '[x]') + ' — Evidence: refs/A1-links.md')
      .replace('- Status: NOT STARTED', '- Status: IN PROGRESS');
    const { preview: p, confirm } = await importFiles(allFiles({ 'AGENT-A-DESIGN.md': a }));
    expect(p.errors).toEqual([]);
    expect(p.changes).toEqual(expect.arrayContaining([
      expect.objectContaining({ ref: 'A1.02', what: 'task-status', from: 'not_started', to: 'ready_for_verification' }),
      expect.objectContaining({ ref: 'A1.03', what: 'task-status', to: 'ready_for_verification' }),
      expect.objectContaining({ ref: 'A1', what: 'stage-status', from: 'pending', to: 'running' }),
    ]));
    expect(p.warnings.map((w: any) => w.ref)).toEqual(['A1.03']); // checked without evidence
    expect(confirm.status).toBe(200);
    expect(await task('A1.02')).toMatchObject({ status: 'ready_for_verification', evidence: 'refs/A1-links.md' });
    expect((await task('A1.03')).status).toBe('ready_for_verification');
    expect((await stage('A1')).status).toBe('running');
    const h = (await api('GET', `/api/tasks/${(await task('A1.02')).id}/history`)).json;
    expect(h.at(-1)).toMatchObject({ actor: 'import', fromStatus: 'not_started', toStatus: 'ready_for_verification', evidence: 'refs/A1-links.md' });
    // A claim without evidence cannot be verified.
    expect((await setTask('A1.03', { status: 'verified' })).status).toBe(400);
  });

  it('shows conflicts and keeps stored progress the files contradict', async () => {
    // The Director verifies A1.02. B1.02 is unrelated to it, so no dependency stands in the way.
    expect((await setTask('A1.02', { status: 'verified' })).status).toBe(200);
    // A1.01 waits for B1.02.
    expect((await setTask('A1.01', { status: 'ready_for_verification', evidence: 'snapshot noted' })).status).toBe(200);
    expect((await setTask('A1.01', { status: 'verified' })).json.error).toMatch(/depends on B1.02/);
    const s = await stage('A1');
    expect((await api('PATCH', `/api/stages/${s.id}/record`, { fields: [{ section: 'A1 stage record', key: 'Source SHA', value: 'abc1234' }] })).status).toBe(200);

    const a = original['AGENT-A-DESIGN.md']
      .replace('- [ ] A1.04 Define dark and light visual direction', '- [ ] A1.04 Define a dark visual direction')
      .replace('- Source SHA:', '- Source SHA: fff9999');
    const { preview: p, confirm } = await importFiles(allFiles({ 'AGENT-A-DESIGN.md': a }));
    const refs = p.conflicts.map((c: any) => c.ref);
    expect(refs).toEqual(expect.arrayContaining(['A1.01', 'A1.02', 'A1.03', 'A1.04', 'A1']));
    expect(p.conflicts.find((c: any) => c.ref === 'A1.02').message).toMatch(/stored status is kept/);
    expect(p.conflicts.find((c: any) => c.ref === 'A1.04').message).toMatch(/stored text is kept/);
    expect(p.conflicts.find((c: any) => c.ref === 'A1' && /Source SHA/.test(c.message)).message).toMatch(/Director changed/);
    expect(confirm.status).toBe(200);
    expect((await task('A1.02')).status).toBe('verified');
    expect((await task('A1.04')).text).toMatch(/^Define dark and light visual direction/);
    expect((await stage('A1')).record.find((f: any) => f.key === 'Source SHA').value).toBe('abc1234');
    expect((await stage('A1')).status).toBe('running'); // the file's NOT STARTED does not undo the stored status
    // The conflicts stay on record with the import, and in the project handoff.
    expect((await api('GET', `/api/workflows/${workflowId}/imports`)).json.at(-1).conflicts.length).toBe(p.conflicts.length);
    expect((await api('GET', `/api/workflows/${workflowId}/export/handoff.md`)).text).toMatch(/## Conflicts from the last import/);
  });

  it('cannot take a deferral from a file', async () => {
    const a = edit('AGENT-A-DESIGN.md', '- [ ] A1.05 Define exact semantic tokens, typography, spacing, component states and responsive rules.',
      '- [ ] A1.05 Define exact semantic tokens, typography, spacing, component states and responsive rules. — Deferred by the Director: not needed');
    const p = (await preview(allFiles({ 'AGENT-A-DESIGN.md': a }))).json;
    expect(p.conflicts.find((c: any) => c.ref === 'A1.05').message).toMatch(/Director's decision/);
    expect(p.changes.find((c: any) => c.ref === 'A1.05')).toBeUndefined();
  });

  it('exports what is stored, and a re-import of the export changes nothing', async () => {
    const md = (await api('GET', `/api/workflows/${workflowId}/export/checklist/A.md`)).text;
    expect(md).toContain('- [x] A1.02 Review official Connector and Spirit of \'96 kit campaigns; save reference links. — Evidence: refs/A1-links.md');
    expect(md).toContain('- [ ] A1.01 Confirm the shared CodeStar source snapshot with B; inspect existing interface read-only. — Ready for verification. Evidence: snapshot noted');
    expect(md).toContain('- Status: IN PROGRESS');
    expect(md).toContain('- Source SHA: abc1234');
    const p = (await preview(allFiles({ 'AGENT-A-DESIGN.md': md }))).json;
    expect(p.changes).toEqual([]);
    expect(p.conflicts).toEqual([]);
    expect(p.errors).toEqual([]);
  });
});

describe('the shared log on import', () => {
  it('stores decision-record as decision, keeps IDs and authors, and never rewrites an entry', async () => {
    const id1 = 'aaaaaaaa-0000-4000-8000-000000000001';
    const id2 = 'aaaaaaaa-0000-4000-8000-000000000002';
    const entry = (id: string, kind: string, body: string, extra = '') => `\n### 2026-12-11T10:00:0${id.at(-1)}.000Z | B / B1 | ${kind} | ${id}\n\n- To: ALL\n- Task: B1.02${extra}\n\n> ${body}\n`;
    const log = original['SHARED-AGENT-LOG.md'] + entry(id1, 'decision-record', 'Baseline is cc57b55') + entry(id2, 'correction', 'Baseline is cc57b56', `\n- References: ${id1}`);
    const { preview: p, confirm } = await importFiles(allFiles({ 'SHARED-AGENT-LOG.md': log }));
    expect(p.changes.filter((c: any) => c.what === 'note').map((c: any) => c.note)).toEqual(['kind decision-record stored as decision; author unverified', 'author unverified']);
    expect(confirm.status).toBe(200);
    const notes = (await api('GET', `/api/workflows/${workflowId}/notes?author=B`)).json;
    expect(notes.map((n: any) => [n.id, n.kind, n.refId])).toEqual([[id2, 'correction', id1], [id1, 'decision', null]]);
    expect((await api('GET', `/api/workflows/${workflowId}/notes?kind=decision`)).json).toHaveLength(1);
    // The export writes the canonical kind; everything else is as it was.
    expect((await api('GET', `/api/workflows/${workflowId}/export/shared-log.md`)).text).toBe(log.replace('| decision-record |', '| decision |'));
    // The same ID with different content is a conflict; the stored entry stays.
    const changed = (await preview(allFiles({ 'SHARED-AGENT-LOG.md': log.replace('Baseline is cc57b55', 'Baseline is 0000000') }))).json;
    expect(changed.conflicts.filter((c: any) => c.file === 'SHARED-AGENT-LOG.md').map((c: any) => c.ref)).toEqual([id1]);
    expect(() => app.db.prepare('UPDATE workflow_notes SET body = ? WHERE id = ?').run('rewritten', id1)).toThrow(/append-only/);
  });
});

describe('the Director\'s task changes', () => {
  it('enforce evidence, reasons and allowed transitions, and keep every change', async () => {
    expect((await setTask('A1.06', { status: 'verified', evidence: 'x' })).status).toBe(409); // not started → verified is not a step
    expect((await setTask('A1.06', { status: 'ready_for_verification' })).json.error).toMatch(/evidence/);
    expect((await setTask('A1.06', { status: 'blocked' })).json.error).toMatch(/what blocks it/);
    expect((await setTask('A1.06', { status: 'deferred' })).json.error).toMatch(/reason/);
    expect((await setTask('A1.06', { status: 'blocked', reason: 'waiting for contrast tool' })).status).toBe(200);
    expect((await setTask('A1.06', { status: 'deferred', reason: 'Director: out of scope for this release' })).status).toBe(200);
    expect(await task('A1.06')).toMatchObject({ status: 'deferred', statusReason: 'Director: out of scope for this release' });
    expect((await setTask('A1.06', { status: 'not_started' })).json.error).toMatch(/Reopening needs a reason/);
    const id = (await task('A1.06')).id;
    const h = (await api('GET', `/api/tasks/${id}/history`)).json;
    expect(h.map((e: any) => e.toStatus)).toEqual(['not_started', 'blocked', 'deferred']);
    expect(h.slice(1).every((e: any) => e.actor === 'director')).toBe(true);
    expect(() => app.db.prepare('UPDATE task_events SET reason = ? WHERE task_id = ?').run('changed', id)).toThrow(/append-only/);
    // A deferral is not a pass: it is counted on its own.
    expect((await stage('A1')).counts).toMatchObject({ deferred: 1, verified: 1 });
  });

  it('refuses a dependency loop', async () => {
    const a = await task('A1.01');
    const b = await task('B1.02');
    const r = await api('POST', `/api/tasks/${b.id}/dependencies`, { dependsOn: a.id });
    expect(r.status).toBe(409);
    expect(r.json.error).toMatch(/loop/);
    expect((await api('POST', `/api/tasks/${a.id}/dependencies`, { dependsOn: a.id })).status).toBe(400);
  });
});

describe('stages and gates', () => {
  it('start only with the Director\'s start approval and after what they wait for', async () => {
    const a2 = await stage('A2');
    expect((await api('POST', `/api/stages/${a2.id}/status`, { status: 'running' })).json.error).toMatch(/start gate/);
    expect((await api('POST', `/api/stages/${a2.id}/gates`, { kind: 'start', approved: true, reason: 'go' })).json.error).toMatch(/waits for A1, B1, N1, C1, D1/);
    expect((await api('POST', `/api/stages/${a2.id}/gates`, { kind: 'start', reason: 'go' })).status).toBe(400); // approval is explicit
    const b1 = await stage('B1');
    const start = await api('POST', `/api/stages/${b1.id}/gates`, { kind: 'start', approved: true, reason: 'Stage 1 may run' });
    expect(start.status).toBe(200);
    expect((await stage('B1')).status).toBe('ready');
    expect((await api('POST', `/api/stages/${b1.id}/gates`, { kind: 'start', approved: true, reason: 'again' })).status).toBe(409);
    // Revoking the start approval puts it back to pending.
    expect((await api('POST', `/api/gates/${start.json.id}/revoke`, { reason: 'not yet' })).status).toBe(200);
    expect((await stage('B1')).status).toBe('pending');
    expect((await api('POST', `/api/gates/${start.json.id}/revoke`, { reason: 'twice' })).status).toBe(409);
    expect(() => app.db.prepare('UPDATE stage_gates SET reason = ? WHERE id = ?').run('changed', start.json.id)).toThrow(/only be revoked/);
  });

  it('complete only when every task is verified or deferred, the report is recorded and the work is preserved', async () => {
    const s = await stage('C1');
    await api('POST', `/api/stages/${s.id}/gates`, { kind: 'start', approved: true, reason: 'go' });
    expect((await api('POST', `/api/stages/${s.id}/status`, { status: 'running' })).status).toBe(200);
    const early = await api('POST', `/api/stages/${s.id}/status`, { status: 'awaiting_approval' });
    expect(early.status).toBe(409);
    expect(early.json.error).toMatch(/8 required tasks are not verified.*C1-FRONTEND.md|8 required tasks are not verified/);
    expect(early.json.error).toMatch(/not recorded as preserved/);
    expect((await api('POST', `/api/stages/${s.id}/gates`, { kind: 'complete', approved: true, reason: 'done?' })).status).toBe(409);
  });

  it('a reopened task revokes the completion and every approval downstream of it', async () => {
    for (const k of ['B1', 'N1', 'C1', 'D1']) await completeStage(k);
    // A1 has a deferred task and conflicts from earlier; it still completes once every task is settled.
    const a1Done = await completeStage('A1');
    expect((await stage('A1')).status).toBe('complete');
    const a2 = await stage('A2');
    const a2Start = await api('POST', `/api/stages/${a2.id}/gates`, { kind: 'start', approved: true, reason: 'Checkpoint 1 approved' });
    expect(a2Start.status).toBe(200);
    expect((await stage('A2')).status).toBe('ready');

    // Reopening a verified A1 task.
    expect((await setTask('A1.07', { status: 'in_progress' })).json.error).toMatch(/reason/);
    expect((await setTask('A1.07', { status: 'in_progress', reason: 'contract changed' })).status).toBe(200);
    const a1 = await stage('A1');
    expect(a1).toMatchObject({ status: 'running', revision: 2 });
    expect(a1.gates.find((g: any) => g.id === a1Done.id).revokedReason).toMatch(/A1.07 reopened/);
    const a2After = await stage('A2');
    expect(a2After.status).toBe('pending');
    expect(a2After.gates.find((g: any) => g.id === a2Start.json.id).revokedReason).toMatch(/Upstream changed/);
    const h = (await api('GET', `/api/stages/${a1.id}/history`)).json;
    expect(h.at(-1)).toMatchObject({ actor: 'director', fromStatus: 'complete', toStatus: 'running', revision: 2 });
    // The other Stage 1 stages keep their completion.
    expect((await stage('B1')).status).toBe('complete');
  });

  it('the handoff and exports say what is claimed, deferred and approved, from the records', async () => {
    const md = (await api('GET', `/api/workflows/${workflowId}/export/handoff.md`)).text;
    expect(md).toMatch(/^# United — project handoff/);
    expect(md).toMatch(/\| A1 Research and specification \| A \| Running \(revision 2\) \|/);
    expect(md).toMatch(/\| B1 Preserve Ultron United and initialize United \| B \| Complete \(revision 1\) \|/);
    expect(md).toMatch(/## Deferred by the Director \(not tested\)\n\n- A1.06: Director: out of scope/);
    expect(md).toContain('(unverified)');
    expect((await api('GET', `/api/workflows/${workflowId}/export/handoff.md`)).text).toBe(md); // deterministic
    const b = (await api('GET', `/api/workflows/${workflowId}/export/checklist/B.md`)).text;
    expect(b).toContain('- [x] B1.01 ');
    expect(b).toMatch(/### B1 stage record\n- Status: COMPLETE\n/);
    expect(b).toMatch(/- Work preserved \/ reset safe: Yes/);
    const a = (await api('GET', `/api/workflows/${workflowId}/export/checklist/A.md`)).text;
    expect(a).toContain('— Deferred by the Director: Director: out of scope for this release');
    expect(a).toContain('- [ ] A1.07 Coordinate token/component contract and proposed file ownership with B and C. — In progress. Evidence: A1.07-evidence.md');
  });
});

describe('scope', () => {
  it('keeps workflows to their project', async () => {
    expect((await api('GET', `/api/projects/${otherProjectId}/workflows`)).json).toEqual([]);
    const { confirm } = await importFiles(allFiles(), otherProjectId);
    expect(confirm.status).toBe(200);
    const other = confirm.json.workflow;
    expect(other.id).not.toBe(workflowId);
    expect(other.counts).toMatchObject({ total: 111, verified: 0 });
    // A task from one workflow cannot depend on a task in another.
    const mine = await task('A2.01');
    const theirs = other.stages[0].tasks[0];
    expect((await api('POST', `/api/tasks/${mine.id}/dependencies`, { dependsOn: theirs.id })).status).toBe(400);
  });
});
