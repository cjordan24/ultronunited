// A proposed change, from idea to approved mission, in four steps: Change, Workflow, Team, Approve. Everything here is stored on
// the proposal and nothing else: no node, no file and no mission changes until the Approve step, and approving only creates the
// mission. Starting any work on it stays with the mission's own launch and run controls, each with its own confirmation.
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { PRIORITIES, PROPOSAL_KINDS, type Proposal, type ProposalKind, type Workflow, type WorkflowPlan } from '../../shared/schemas.ts';
import { api, get } from '../api.ts';
import { go, href } from '../route.ts';
import { ErrorNote, Field, Menu, when } from '../ui.tsx';
import { Frame, plural, useWorkspace } from '../workspace.tsx';
import { moduleName } from './model.ts';
import { PROPOSAL_LABEL } from './Overview.tsx';

const STEPS = [['change', 'Change'], ['workflow', 'Workflow'], ['team', 'Team'], ['approve', 'Approve']] as const;
type Step = (typeof STEPS)[number][0];
export const KIND_WORDS: Record<ProposalKind, string> = { add: 'Add', remove: 'Remove', replace: 'Replace', consolidate: 'Consolidate', improve: 'Improve', connect: 'Connect' };
const lines = (text: string) => text.split('\n').map((l) => l.trim()).filter(Boolean);

// One plan per proposal version, shared by the inspector, the flowchart and the agent tray.
const plans = new Map<string, Promise<WorkflowPlan>>();
export function loadPlan(p: Proposal): Promise<WorkflowPlan> {
  const key = `${p.id}:${p.updatedAt}`;
  if (!plans.has(key)) plans.set(key, get<WorkflowPlan>(`/proposals/${p.id}/plan`));
  return plans.get(key)!;
}
export function usePlan(p: Proposal | null): { plan: WorkflowPlan | null; error: string | null } {
  const [state, setState] = useState<{ key: string; plan: WorkflowPlan | null; error: string | null }>({ key: '', plan: null, error: null });
  const key = p?.workflow ? `${p.id}:${p.updatedAt}` : '';
  useEffect(() => {
    if (!p?.workflow) return;
    let live = true;
    loadPlan(p).then((plan) => live && setState({ key, plan, error: null }), (e: Error) => { plans.delete(key); if (live) setState({ key, plan: null, error: e.message }); });
    return () => { live = false; };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return state.key === key && key ? { plan: state.plan, error: state.error } : { plan: null, error: null };
}

export function ProposalPanel({ id, step }: { id: string; step: string }) {
  const { program } = useWorkspace();
  if (id === 'new') return <NewProposal kind={step} />;
  const proposal = program.proposals.find((p) => p.id === id);
  if (!proposal) return <Frame title="Proposal" eyebrow="Program map" back={{ to: ['program', 'flow'], label: 'Program' }}><p className="muted">{program.graph ? 'This proposal is not in the selected project.' : 'Reading the program…'}</p></Frame>;
  return <Open key={proposal.id} proposal={proposal} step={(STEPS.some(([k]) => k === step) ? step : proposal.workflow ? (proposal.assignmentId ? 'approve' : 'workflow') : 'change') as Step} />;
}

function Steps({ id, at, proposal }: { id: string; at: Step; proposal: Proposal }) {
  return (
    <ol className="steps" aria-label="Proposal steps">
      {STEPS.map(([key, label], i) => {
        const off = key !== 'change' && !proposal.workflow;
        return <li key={key} aria-current={key === at ? 'step' : undefined}>{off ? <span className="muted"><span aria-hidden="true">{i + 1}</span> <span className="step-label">{label}</span></span> : <a href={href('program', 'flow', id, key)}><span aria-hidden="true">{i + 1}</span> <span className="step-label">{label}</span></a>}</li>;
      })}
    </ol>
  );
}

function Open({ proposal, step }: { proposal: Proposal; step: Step }) {
  const { program } = useWorkspace();
  const locked = proposal.status === 'approved' || proposal.status === 'implemented';
  const [error, setError] = useState<string | null>(null);
  const [notes, setNotes] = useState<string[]>([]);
  const run = <T,>(job: Promise<T>) => job.then(async (r) => { setError(null); await program.reload(); return r; }, (e: Error) => { setError(e.message); return undefined; });
  const build = () => run(api<{ warnings: string[] }>('POST', `/proposals/${proposal.id}/workflow`)).then((r) => { if (r) { setNotes(r.warnings); go('program', 'flow', proposal.id, 'workflow'); } });

  const foot = (
    <>
      {step === 'change' && !locked && <button type="button" className="btn primary" onClick={build}>{proposal.workflow ? 'Rebuild the workflow' : 'Build the workflow'}</button>}
      {step === 'workflow' && proposal.workflow && <a className="btn primary" href={href('program', 'flow', proposal.id, 'team')}>See the team</a>}
      {step === 'team' && <a className="btn primary" href={href('program', 'flow', proposal.id, 'approve')}>Review and approve</a>}
      {!locked && <Menu label="More">
        {proposal.status === 'rejected' ? <button type="button" className="btn" onClick={() => run(api('PATCH', `/proposals/${proposal.id}`, { rejected: false }))}>Restore this proposal</button>
          : <button type="button" className="btn" onClick={() => run(api('PATCH', `/proposals/${proposal.id}`, { rejected: true }))}>Reject this proposal</button>}
        <button type="button" className="btn danger" onClick={() => run(api('DELETE', `/proposals/${proposal.id}`)).then(() => go('program', 'flow'))}>Delete this proposal</button>
      </Menu>}
      <ErrorNote error={error} />
    </>
  );
  return (
    <Frame title={proposal.title} eyebrow={`${KIND_WORDS[proposal.kind]} · ${PROPOSAL_LABEL[proposal.status]}${proposal.origin === 'mission-control' ? ' · candidate from Mission Control' : ''}`} label="Proposal inspector" back={{ to: ['program', 'flow'], label: 'Program' }} foot={foot}>
      <Steps id={proposal.id} at={step} proposal={proposal} />
      {step === 'change' && <ChangeStep proposal={proposal} locked={locked} run={run} />}
      {step === 'workflow' && <WorkflowStep proposal={proposal} locked={locked} run={run} notes={notes} />}
      {step === 'team' && <TeamStep proposal={proposal} />}
      {step === 'approve' && <ApproveStep proposal={proposal} run={run} />}
    </Frame>
  );
}

type Run = <T>(job: Promise<T>) => Promise<T | undefined>;

function ChangeStep({ proposal, locked, run }: { proposal: Proposal; locked: boolean; run: Run }) {
  const { program } = useWorkspace();
  const [d, setD] = useState({ kind: proposal.kind, title: proposal.title, rationale: proposal.rationale, newName: proposal.newName, priority: proposal.priority, files: proposal.files.join('\n') });
  const set = (k: keyof typeof d) => (e: { target: { value: string } }) => setD({ ...d, [k]: e.target.value });
  const dirty = d.kind !== proposal.kind || d.title !== proposal.title || d.rationale !== proposal.rationale || d.newName !== proposal.newName || d.priority !== proposal.priority || d.files !== proposal.files.join('\n');
  const targets = proposal.targets.map((k) => program.byKey.get(k));
  const save = (extra: object = {}) => run(api('PATCH', `/proposals/${proposal.id}`, { kind: d.kind, title: d.title, rationale: d.rationale, newName: d.newName, priority: d.priority, files: lines(d.files), ...extra }));
  return (
    <>
      {proposal.evidence.length > 0 && <p className="small"><span className="badge mc">Candidate</span> {proposal.evidence[0]}</p>}
      <fieldset disabled={locked} className="field" style={{ border: 0, padding: 0 }}>
        <Field label="Kind of change"><select value={d.kind} onChange={set('kind')}>{PROPOSAL_KINDS.map((k) => <option key={k} value={k}>{KIND_WORDS[k]}</option>)}</select></Field>
        <Field label="Title"><input type="text" value={d.title} maxLength={200} onChange={set('title')} /></Field>
        <Field label="Why"><textarea rows={2} value={d.rationale} maxLength={2000} onChange={set('rationale')} /></Field>
        {(d.kind === 'add' || d.kind === 'replace') && <Field label={d.kind === 'add' ? 'What is added' : 'What replaces it'}><input type="text" value={d.newName} maxLength={160} onChange={set('newName')} /></Field>}
        <Field label="Files that change" hint="One per line. Include files that do not exist yet. Only these can be edited."><textarea rows={2} className="mono" value={d.files} onChange={set('files')} /></Field>
        <Field label="Priority"><select value={d.priority} onChange={set('priority')}>{PRIORITIES.map((p) => <option key={p} value={p}>{p || 'Not set'}</option>)}</select></Field>
      </fieldset>
      <h3>Affects · {proposal.targets.length}</h3>
      <ul className="chips" aria-label="Nodes this proposal affects">
        {targets.map((n, i) => <li key={proposal.targets[i]}>{n ? <a href={href('program', 'tree', n.id)}>{moduleName(n)} <small className="muted">{n.kind}</small></a> : <span className="muted">{proposal.targets[i]} (gone)</span>}</li>)}
        {proposal.targets.length === 0 && <li className="muted small">Nothing yet.</li>}
      </ul>
      {!locked && program.selected.length > 0 && <button type="button" className="btn small" onClick={() => save({ targets: [...new Set([...proposal.targets, ...program.selected])] })}>Add the {plural(program.selected.length, 'ticked item')}</button>}
      {!locked && <p><button type="button" className="btn" disabled={!dirty} onClick={() => save()}>Save changes</button></p>}
    </>
  );
}

function WorkflowStep({ proposal, locked, run, notes }: { proposal: Proposal; locked: boolean; run: Run; notes: string[] }) {
  const { plan } = usePlan(proposal);
  const w = proposal.workflow;
  const [draft, setDraft] = useState<Workflow | null>(w);
  useEffect(() => setDraft(w), [proposal.updatedAt]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!w || !draft) return <p className="muted">There is no workflow yet. <button type="button" className="btn small primary" onClick={() => run(api('POST', `/proposals/${proposal.id}/workflow`))}>Build the workflow</button></p>;
  const dirty = JSON.stringify(draft) !== JSON.stringify(w);
  const task = (id: string, patch: Partial<Workflow['tasks'][number]>) => setDraft({ ...draft, tasks: draft.tasks.map((t) => (t.id === id ? { ...t, ...patch } : t)) });
  const drop = (id: string) => setDraft({ ...draft, tasks: draft.tasks.filter((t) => t.id !== id).map((t) => ({ ...t, dependsOn: t.dependsOn.filter((x) => x !== id) })) });
  const add = () => setDraft({ ...draft, tasks: [...draft.tasks, { id: `t${Math.max(0, ...draft.tasks.map((t) => Number(t.id.slice(1)))) + 1}`, title: 'New task', files: [], dependsOn: [] }] });
  const agentOf = (id: string) => plan?.tasks.find((t) => t.id === id)?.agent;
  return (
    <fieldset disabled={locked} className="field" style={{ border: 0, padding: 0 }}>
      {notes.map((n) => <p key={n} className="alert small" role="status">{n}</p>)}
      <ol className="tasks" aria-label="Tasks">
        {draft.tasks.map((t) => (
          <li key={t.id} className="decision" aria-label={`Task ${t.id}`}>
            <p className="eyebrow">{t.id}{agentOf(t.id) ? ` · ${agentOf(t.id)!.kind === 'main' ? 'main session' : agentOf(t.id)!.title}` : ''}</p>
            <Field label={`Title of ${t.id}`}><input type="text" value={t.title} maxLength={300} onChange={(e) => task(t.id, { title: e.target.value })} /></Field>
            <Field label={`Files for ${t.id}`}><textarea rows={2} className="mono" value={t.files.join('\n')} onChange={(e) => task(t.id, { files: lines(e.target.value) })} /></Field>
            {draft.tasks.length > 1 && (
              <div role="group" aria-label={`${t.id} waits for`} className="row">
                <span className="small muted">Waits for</span>
                {draft.tasks.filter((o) => o.id !== t.id).map((o) => <label key={o.id} className="row small" style={{ gap: '0.25rem' }}><input type="checkbox" checked={t.dependsOn.includes(o.id)} onChange={(e) => task(t.id, { dependsOn: e.target.checked ? [...t.dependsOn, o.id] : t.dependsOn.filter((x) => x !== o.id) })} />{o.id}</label>)}
              </div>
            )}
            <button type="button" className="btn small danger" onClick={() => drop(t.id)}>Remove {t.id}</button>
          </li>
        ))}
      </ol>
      <button type="button" className="btn small" onClick={add}>Add a task</button>
      <details className="more">
        <summary>Scope, tests and acceptance</summary>
        <Field label="Behaviour that must keep working" hint="One per line."><textarea rows={2} value={draft.protectedFunctionality.join('\n')} onChange={(e) => setDraft({ ...draft, protectedFunctionality: lines(e.target.value) })} /></Field>
        <Field label="Not allowed" hint="One per line."><textarea rows={2} value={draft.exclusions.join('\n')} onChange={(e) => setDraft({ ...draft, exclusions: lines(e.target.value) })} /></Field>
        {draft.tests.map((t, i) => (
          <Field key={i} label={`Test command ${i + 1}`} hint={t.files.length ? `Targets ${t.files.slice(0, 3).join(', ')}${t.files.length > 3 ? '…' : ''}. ${t.reason}` : t.reason}>
            <input type="text" className="mono" value={t.command} maxLength={200} onChange={(e) => setDraft({ ...draft, tests: draft.tests.map((x, j) => (j === i ? { ...x, command: e.target.value } : x)) })} />
          </Field>
        ))}
        {draft.tests.length === 0 && <p className="muted small">No test command is named.</p>}
        <Field label="Done when" hint="One per line."><textarea rows={3} value={draft.acceptance.join('\n')} onChange={(e) => setDraft({ ...draft, acceptance: lines(e.target.value) })} /></Field>
      </details>
      {!locked && <p><button type="button" className="btn primary" disabled={!dirty} onClick={() => run(api('PATCH', `/proposals/${proposal.id}`, { workflow: draft }))}>Save the workflow</button></p>}
    </fieldset>
  );
}

function TeamStep({ proposal }: { proposal: Proposal }) {
  const { plan, error } = usePlan(proposal);
  if (error) return <ErrorNote error={error} />;
  if (!plan) return <p className="muted" role="status">Working out the team…</p>;
  return (
    <>
      <p className="row"><span className="badge ok">{plan.profile} profile</span><span className="muted small">the smallest that holds {plural(plan.team.filter((m) => m.kind === 'specialist').length, 'specialist')}, by the factory's rules</span></p>
      {plan.warnings.map((w) => <p key={w} className="alert small" role="status">{w}</p>)}
      {(['edits', 'reviews'] as const).map((group) => {
        const members = plan.team.filter((m) => (group === 'edits') === m.edits);
        const main = group === 'edits' ? plan.tasks.filter((t) => t.agent.kind === 'main').map((t) => t.id) : [];
        return (
          <section key={group} aria-label={group === 'edits' ? 'Agents that change files' : 'Agents that review'}>
            <h3>{group === 'edits' ? 'Does the work' : 'Reviews and supervises'} · {members.length + (main.length ? 1 : 0)}</h3>
            <ul className="rows">
              {members.map((m) => <li key={m.agentId}><a href={href('agent', m.agentId)}><span className="rowtext"><strong>{m.title}</strong><br /><span className="muted small clamp one">{m.reason}</span></span><small>{m.kind === 'specialist' ? 'specialist' : 'permanent'}{m.tasks.length ? ` · ${m.tasks.join(', ')}` : ''}</small></a></li>)}
              {main.length > 0 && <li><span className="rowtext"><strong>Main session</strong><br /><span className="muted small clamp one">No specialist template covers {main.join(', ')}, so the main Claude Code session does {main.length === 1 ? 'it' : 'them'}.</span></span><small>{main.join(', ')}</small></li>}
              {members.length + main.length === 0 && <li className="muted small">None.</li>}
            </ul>
          </section>
        );
      })}
      <h3>Order</h3>
      <ol className="tight" aria-label="Order of work">
        {plan.levels.map((ids, i) => <li key={i}>{ids.length > 1 ? `${ids.join(' and ')} together` : ids[0]}{i === 0 ? ' · can start at once' : ` · after ${plan.levels[i - 1].join(', ')}`}</li>)}
      </ol>
      {plan.declined.length > 0 && <details className="more"><summary>Not created · {plan.declined.length}</summary><ul className="tight small">{plan.declined.map((d) => <li key={d.role}>{d.reason}</li>)}</ul></details>}
    </>
  );
}

function ApproveStep({ proposal, run }: { proposal: Proposal; run: Run }) {
  const { missions, reload, selectMission } = useWorkspace();
  const [prompt, setPrompt] = useState<string | null>(null);
  const [sure, setSure] = useState(false);
  const [copied, setCopied] = useState(false);
  useEffect(() => { setPrompt(null); get<string>(`/proposals/${proposal.id}/prompt.md`).then(setPrompt, () => setPrompt('')); }, [proposal.id, proposal.updatedAt]);
  const { plan } = usePlan(proposal);
  const mission = proposal.assignmentId ? missions.find((m) => m.id === proposal.assignmentId) : null;
  const approve = () => run(api<{ assignmentId: string }>('POST', `/proposals/${proposal.id}/approve`, { approved: true })).then((r) => { if (r) { reload.missions(); selectMission(r.assignmentId); } });
  const outcome = proposal.outcome;
  return (
    <>
      {!proposal.assignmentId ? (
        <>
          <p className="small">Approving creates one mission from this workflow: its tasks, files, limits and tests become the mission, and a handoff is written. <strong>Nothing is started and no file is changed.</strong> You launch it from the mission, with its own confirmation.</p>
          {plan && plan.warnings.length > 0 && <ul className="tight small" aria-label="Before you approve">{plan.warnings.map((w) => <li key={w}>{w}</li>)}</ul>}
          <label className="check"><input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} /> I approve this workflow and the team shown for it.</label>
          <p><button type="button" className="btn primary" disabled={!sure || proposal.status === 'rejected'} onClick={approve}>Approve and create the mission</button></p>
        </>
      ) : (
        <>
          <p><span className="badge user">Approved {when(proposal.approvedAt)}</span> {mission ? <a href={href('mission', proposal.assignmentId, 'export')}>Open the mission “{mission.title}”</a> : <a href={href('mission', proposal.assignmentId)}>Open the mission</a>}</p>
          <p className="small muted">To run it: open the mission, install enforcement, then launch one session or an orchestrated run. Each asks you to confirm.</p>
          <p><button type="button" className="btn" onClick={() => run(api('POST', `/proposals/${proposal.id}/outcome`))}>Check the outcome</button></p>
          {outcome && (
            <div className="decision" aria-label="Outcome">
              <p className="eyebrow">Checked {when(outcome.checkedAt)}</p>
              <p><span className={`badge ${outcome.verified ? 'ok' : 'planned'}`}>{outcome.verified ? '✓ Recorded evidence' : 'Not verified'}</span> <span className={`badge ${outcome.merged ? 'ok' : 'planned'}`}>{outcome.merged ? 'In the project’s folder' : 'Not in the project’s folder'}</span></p>
              {outcome.evidence.map((e) => <p key={e} className="small">{e}</p>)}
              {outcome.missing.map((m) => <p key={m} className="small muted">{m}</p>)}
              {proposal.status === 'implemented' && <p className="small">The inventory was updated: the nodes this work touched are now verified, with this evidence.</p>}
            </div>
          )}
        </>
      )}
      <h3>The prompt for Claude Code</h3>
      {prompt === null ? <p className="muted" role="status">Writing it…</p> : (
        <>
          <pre className="reader" aria-label="Claude Code prompt" tabIndex={0}>{prompt}</pre>
          <div className="row">
            <button type="button" className="btn small" onClick={() => navigator.clipboard.writeText(prompt).then(() => setCopied(true))}>{copied ? 'Copied' : 'Copy the prompt'}</button>
            <a className="btn small" href={`/api/proposals/${proposal.id}/prompt.md?download`}>Download</a>
            {proposal.kind === 'connect' && proposal.workflow && <a className="btn small" href={`/api/proposals/${proposal.id}/exchange.md?download`}>Exchange handoff for the other program’s session</a>}
            {proposal.assignmentId && <a className="btn small" href={`/api/assignments/${proposal.assignmentId}/claude-prompt.md?download`}>Full mission prompt</a>}
          </div>
        </>
      )}
    </>
  );
}

function NewProposal({ kind }: { kind: string }) {
  const { project, program } = useWorkspace();
  const first = (PROPOSAL_KINDS as readonly string[]).includes(kind) ? (kind as ProposalKind) : 'improve';
  const [k, setK] = useState<ProposalKind>(first);
  const [error, setError] = useState<string | null>(null);
  const targets = useMemo(() => program.selected.map((key) => program.byKey.get(key)).filter((n) => !!n), [program.selected, program.byKey]);
  const names = targets.map((n) => moduleName(n!)).join(', ');
  const [title, setTitle] = useState('');
  async function create(e: FormEvent<HTMLFormElement>, build: boolean) {
    e.preventDefault();
    const f = new FormData(e.currentTarget.form ?? e.currentTarget);
    try {
      const made = await api<Proposal>('POST', `/projects/${project!.id}/proposals`, {
        kind: k, title: title || `${KIND_WORDS[k]} ${f.get('newName') || names}`, rationale: f.get('rationale') || '', newName: f.get('newName') || '', targets: program.selected,
        files: String(f.get('files') || '').split('\n').map((l) => l.trim()).filter(Boolean), priority: f.get('priority') || '',
      });
      if (build) await api('POST', `/proposals/${made.id}/workflow`);
      await program.reload();
      go('program', 'flow', made.id, build ? 'workflow' : 'change');
    } catch (err) { setError((err as Error).message); }
  }
  return (
    <Frame title="New proposal" eyebrow="Program map" label="New proposal" back={{ to: ['program', 'flow'], label: 'Program' }}>
      <form onSubmit={(e) => create(e, true)} aria-label="New proposal">
        <Field label="Kind of change"><select value={k} onChange={(e) => setK(e.target.value as ProposalKind)}>{PROPOSAL_KINDS.map((x) => <option key={x} value={x}>{KIND_WORDS[x]}</option>)}</select></Field>
        <Field label="Title" hint="Left empty, it is made from the kind and the names."><input type="text" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} /></Field>
        <Field label="Why"><textarea name="rationale" rows={2} maxLength={2000} /></Field>
        {(k === 'add' || k === 'replace') && <Field label={k === 'add' ? 'What is added' : 'What replaces it'}><input type="text" name="newName" required maxLength={160} /></Field>}
        <Field label="Files that change" hint="One per line. Only these can be edited."><textarea name="files" rows={2} className="mono" /></Field>
        <h3>Affects · {targets.length}</h3>
        <ul className="chips" aria-label="Ticked items">
          {targets.map((n) => <li key={n!.key}><button type="button" onClick={() => program.toggle(n!.key)} aria-label={`Remove ${moduleName(n!)}`}>{moduleName(n!)} <span aria-hidden="true">×</span></button></li>)}
          {targets.length === 0 && <li className="muted small">Tick items in the inventory, or open one and propose from its sheet.</li>}
        </ul>
        <ErrorNote error={error} />
        <div className="row">
          <button className="btn primary" type="submit">Create and build the workflow</button>
          <button className="btn" type="button" onClick={(e) => create(e as unknown as FormEvent<HTMLFormElement>, false)}>Create only</button>
        </div>
      </form>
    </Frame>
  );
}
