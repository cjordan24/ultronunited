// One stage: its checklist, gates, assignment and units; the Director's assignment form; and the launch
// plan, which starts nothing until the Director confirms it. A session ending never moves a stage here.
import { useState, type FormEvent } from 'react';
import type { ClaudeCapabilities, ManagedStage, ManagedTask, ManagedWorkflow, StageAssignment, StageEvent, StageLaunchPlan } from '../../shared/schemas.ts';
import { api, get } from '../api.ts';
import { go, href } from '../route.ts';
import { ErrorNote, Field, Menu, Pager, useData, usePage, when } from '../ui.tsx';
import { activityChanged, acceptedOf, Frame, plural, useWorkspace } from '../workspace.tsx';
import { ACTIVE_UNIT, closeMenu, counts, Facts, modelLabel, modelText, StageBadge, TaskBadge, unitsOf, wfHref } from './common.tsx';

interface Props { wf: ManagedWorkflow; stage: ManagedStage; reload: () => void }
interface SessionModels { models: { id: string; label: string; status: 'reported' | 'unverified'; lastReportedAt: string | null }[]; capabilities: ClaudeCapabilities; fallbackModel: string }
interface Recs { missionFiles: string[]; requiredReports: string[]; recommendedModel: { id: string; from: string } | null; agents: { agentId: string; title: string; edits: boolean; source: string }[]; note: string }

const current = (list: StageAssignment[] | null) => list?.find((a) => a.current) ?? null;

export function StagePanel({ wf, stage, reload }: Props) {
  const { runs, missions } = useWorkspace();
  const { data: assignments } = useData(() => get<StageAssignment[]>(`/stages/${stage.id}/assignments`), [stage.id, stage.updatedAt]);
  const { data: history } = useData(() => get<StageEvent[]>(`/stages/${stage.id}/history`), [stage.id, stage.updatedAt]);
  const a = current(assignments);
  const units = unitsOf(runs, stage.id);
  const unit = units[0] ?? null;
  const running = unit && ACTIVE_UNIT.includes(unit.status);
  const pager = usePage(stage.tasks, 8);
  const [error, setError] = useState<string | null>(null);
  const byKey = new Map(wf.stages.flatMap((s) => s.tasks).map((t) => [t.key, t]));
  const start = stage.gates.find((g) => g.kind === 'start' && !g.revokedAt);
  const complete = stage.gates.find((g) => g.kind === 'complete' && !g.revokedAt && g.stageRevision === stage.revision);
  const waiting = stage.dependsOn.filter((k) => wf.stages.find((s) => s.key === k)?.status !== 'complete');
  const mission = a ? missions.find((m) => m.id === a.assignmentId) : null;

  async function gate(e: FormEvent<HTMLFormElement>, kind: 'start' | 'complete') {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    try {
      await api('POST', `/stages/${stage.id}/gates`, { kind, approved: f.get('approved') === 'on', reason: f.get('reason'), candidate: (f.get('candidate') as string) || undefined });
      setError(null); reload();
    } catch (err) { setError((err as Error).message); }
  }

  return (
    <Frame title={`${stage.key} · ${stage.title}`} eyebrow={<>{wf.title} · stage <StageBadge status={stage.status} /></>} label="Stage inspector" back={{ to: ['workflow', wf.id], label: 'Board' }}
      foot={(
        <>
          {stage.status === 'pending' && !start && (
            <Menu label="Approve start">
              <form onSubmit={(e) => gate(e, 'start')} aria-label={`Approve the start of ${stage.key}`}>
                {waiting.length > 0 && <p className="muted small">Waits for {waiting.join(', ')} to be complete; approval is refused until then.</p>}
                <Field label="Reason"><textarea name="reason" required rows={2} /></Field>
                <label className="check"><input type="checkbox" name="approved" required /> I approve the start of {stage.key}.</label>
                <button className="btn primary" type="submit">Record start approval</button>
              </form>
            </Menu>
          )}
          {stage.status === 'awaiting_approval' && (
            <Menu label="Approve completion">
              <form onSubmit={(e) => gate(e, 'complete')} aria-label={`Approve the completion of ${stage.key}`}>
                <Field label="What you approve" hint="The report or commit you checked."><input type="text" name="candidate" defaultValue={stage.reportPath} maxLength={200} /></Field>
                <Field label="Reason"><textarea name="reason" required rows={2} /></Field>
                <label className="check"><input type="checkbox" name="approved" required /> I checked the evidence and approve {stage.key} as complete.</label>
                <button className="btn primary" type="submit">Record completion approval</button>
              </form>
            </Menu>
          )}
          {stage.status !== 'complete' && <a className="btn" href={wfHref(wf.id, 'assign', stage.id)}>{a ? 'Change assignment' : 'Assign'}</a>}
          {a?.execution === 'managed' && stage.status !== 'complete' && <a className={`btn${stage.status === 'pending' ? '' : ' primary'}`} href={wfHref(wf.id, 'launch', stage.id)}>Launch plan</a>}
          <a className="btn" href={wfHref(wf.id, 'handoff', stage.id)}>Stage handoff</a>
        </>
      )}>
      <ErrorNote error={error} />
      <Facts label="Stage record" rows={[
        ['Owner', <a key="o" href={wfHref(wf.id, 'owner', stage.ownerKey)}>{stage.ownerKey} · {wf.owners.find((o) => o.key === stage.ownerKey)?.title}</a>],
        ['Progress', `${counts(stage)} · revision ${stage.revision}${stage.resetSafe ? ' · reset safe' : ' · not marked reset safe'}`],
        ['Depends on', stage.dependsOn.length ? stage.dependsOn.map((k) => `${k} (${wf.stages.find((s) => s.key === k)?.status.replace('_', ' ')})`).join(', ') : 'nothing'],
        ['Gates', `${start ? `start approved ${when(start.approvedAt)}` : 'start not approved'} · ${complete ? `completion approved ${when(complete.approvedAt)}` : 'completion not approved'}`],
        ['Reports', `${stage.requiredReports.length ? stage.requiredReports.join(', ') : 'none required'} · recorded: ${stage.reportPath || 'none'}`],
        ['Assignment', a ? `${a.execution} · ${a.access}${mission ? ` · mission “${mission.title}”` : ''}${a.agentId ? ` · ${a.agentId}` : ''}${a.effort ? ` · effort ${a.effort}` : ''}` : 'none approved'],
        ['Model', modelText(unit, a)],
        ['Unit', unit ? <span key="u">{unit.status}{running ? ' (session running)' : ''} · <span className="mono">{unit.branch}</span>{unit.session ? <> · <a href={href('field', 'verify', 'session', unit.session.id)}>session record</a></> : ''}</span> : 'none launched'],
      ]} />
      <h3>Checklist · {plural(stage.tasks.length, 'task')}</h3>
      <ul className="tasks" aria-label={`${stage.key} checklist`}>
        {pager.shown.map((t) => <TaskRow key={t.id} task={t} byKey={byKey} owners={wf.owners.map((o) => o.key)} stageOwner={stage.ownerKey} onError={setError} reload={reload} />)}
      </ul>
      <Pager {...pager} label="task page" />
      {history && history.length > 0 && (
        <details className="more">
          <summary>Stage history · {plural(history.length, 'entry', 'entries')}</summary>
          <ol className="tight small" aria-label="Stage history">
            {history.map((h) => <li key={h.id}>{when(h.at)} · {h.actor} · {h.fromStatus ?? 'new'} → {h.toStatus} (r{h.revision}){h.reason ? `: ${h.reason}` : ''}</li>)}
          </ol>
        </details>
      )}
    </Frame>
  );
}

// One task with the Director's decision on it. "Ready for verification" is the owner's claim, shown as one.
function TaskRow({ task: t, byKey, owners, stageOwner, onError, reload }: { task: ManagedTask; byKey: Map<string, ManagedTask>; owners: string[]; stageOwner: string; onError: (e: string | null) => void; reload: () => void }) {
  const holder = t.assigneeKey ?? stageOwner;
  // The Director's reassignment: recorded in the task's history; F's tasks stay with F (the server refuses otherwise).
  async function reassign(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    try {
      await api('POST', `/tasks/${t.id}/assign`, { owner: f.get('owner'), reason: f.get('reason') });
      onError(null); closeMenu(form); reload();
    } catch (err) { onError((err as Error).message); }
  }
  const open = t.dependsOn.filter((k) => !['verified', 'deferred'].includes(byKey.get(k)?.status ?? ''));
  async function decide(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    const status = (e.nativeEvent as SubmitEvent).submitter?.getAttribute('value');
    const evidence = (f.get('evidence') as string).trim();
    const reason = (f.get('reason') as string).trim();
    try {
      await api('POST', `/tasks/${t.id}/status`, { status, evidence: evidence || undefined, reason: reason || undefined });
      onError(null); closeMenu(form); reload();
    } catch (err) { onError((err as Error).message); }
  }
  const decideMenu = (
    <Menu label={`Decide ${t.key}`}>
      <form onSubmit={decide} aria-label={`Your decision on ${t.key}`}>
        <Field label="Evidence" hint="A file, commit or test run. Required to mark ready or verify."><input type="text" name="evidence" defaultValue={t.evidence} maxLength={500} /></Field>
        <Field label="Reason" hint="Required to defer or reopen."><input type="text" name="reason" maxLength={500} /></Field>
        <div className="row">
          {t.status === 'ready_for_verification'
            ? <button className="btn primary" type="submit" value="verified">Verify</button>
            : ['not_started', 'in_progress', 'blocked'].includes(t.status) && <button className="btn" type="submit" value="ready_for_verification">Mark ready for verification</button>}
          {!['verified', 'deferred'].includes(t.status) && <button className="btn" type="submit" value="deferred">Defer</button>}
          {['verified', 'deferred', 'ready_for_verification'].includes(t.status) && <button className="btn" type="submit" value="in_progress">Reopen</button>}
        </div>
      </form>
      <form onSubmit={reassign} aria-label={`Reassign ${t.key}`}>
        <div className="row">
          <Field label="Reassign to"><select name="owner" defaultValue="">{[<option key="" value="" disabled>Owner</option>, ...owners.filter((o) => o !== holder).map((o) => <option key={o} value={o}>{o}</option>)]}</select></Field>
          <Field label="Why"><input type="text" name="reason" required maxLength={1000} /></Field>
        </div>
        <button className="btn" type="submit">Reassign</button>
      </form>
    </Menu>
  );
  return (
    <li className="task">
      <div className="task-head">
        <strong>{t.key}</strong> <TaskBadge status={t.status} />{!t.required && <span className="badge planned">optional</span>}
        {decideMenu}
      </div>
      <p className="clamp two">{t.text}</p>
      <p className="muted small">
        {t.evidence ? <>Evidence: <span className="mono">{t.evidence}</span></> : 'No evidence recorded'}
        {t.dependsOn.length > 0 && <> · depends on {t.dependsOn.join(', ')}{open.length ? ` (${open.join(', ')} not verified)` : ''}</>}
        {t.assigneeKey && <> · reassigned to {t.assigneeKey}</>}
        {t.statusReason && <> · {t.statusReason}</>}
      </p>
    </li>
  );
}

// The Director's stage assignment: who carries the stage out, how, and with what. Nothing starts here.
export function AssignStage({ wf, stage, reload }: Props) {
  const { missions, project } = useWorkspace();
  const own = missions.filter((m) => m.projectId === project?.id);
  const { data: list } = useData(() => get<StageAssignment[]>(`/stages/${stage.id}/assignments`), [stage.id]);
  const { data: sm } = useData(() => get<SessionModels>('/session-models'));
  const prev = current(list);
  const [missionId, setMissionId] = useState('');
  const chosen = missionId || prev?.assignmentId || own[0]?.id || '';
  const [execution, setExecution] = useState<'managed' | 'manual' | ''>('');
  const [access, setAccess] = useState<'read-only' | 'edit' | ''>('');
  const exec = execution || prev?.execution || (stage.key.startsWith('F') ? 'manual' : 'managed');
  const acc = access || prev?.access || 'read-only';
  const { data: recs, error: recError } = useData(() => (chosen ? get<Recs>(`/stages/${stage.id}/recommendations?assignmentId=${chosen}`) : Promise.resolve(null)), [stage.id, chosen]);
  const [error, setError] = useState<string | null>(null);
  const files = recs?.missionFiles ?? (own.find((m) => m.id === chosen) ? acceptedOf(own.find((m) => m.id === chosen)!, 'relevantFiles').map((i) => i.text) : []);

  async function approve(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const opt = (k: string) => ((f.get(k) as string | null) || undefined);
    try {
      await api('POST', `/stages/${stage.id}/assignments`, {
        execution: exec, access: acc, assignmentId: chosen, agentId: opt('agentId'), model: exec === 'managed' ? opt('model') : undefined, effort: exec === 'managed' ? opt('effort') : undefined,
        files: acc === 'edit' ? f.getAll('files') : [], baseCommit: opt('baseCommit'), reason: f.get('reason'), approved: f.get('approved') === 'on',
      });
      setError(null); reload(); go('workflow', wf.id, 'stage', stage.id);
    } catch (err) { setError((err as Error).message); }
  }

  return (
    <Frame title={`Assign ${stage.key}`} eyebrow={`${wf.title} · stage assignment`} label="Stage assignment inspector" back={{ to: ['workflow', wf.id, 'stage', stage.id], label: stage.key }}>
      <form onSubmit={approve} aria-label={`Stage assignment for ${stage.key}`}>
        <Field label="Mission" hint="Its hooks, accepted files and resource profile apply to the stage's unit.">
          <select value={chosen} onChange={(e) => setMissionId(e.target.value)} required>
            {own.length === 0 && <option value="">No mission in this project</option>}
            {own.map((m) => <option key={m.id} value={m.id}>{m.title}</option>)}
          </select>
        </Field>
        <fieldset className="row" aria-label="Execution">
          <legend className="field-label">Execution</legend>
          <label className="check"><input type="radio" name="execution" checked={exec === 'managed'} onChange={() => setExecution('managed')} disabled={stage.key.startsWith('F')} /> Managed: you launch it here</label>
          <label className="check"><input type="radio" name="execution" checked={exec === 'manual'} onChange={() => setExecution('manual')} /> Manual: you start a session yourself</label>
        </fieldset>
        <fieldset className="row" aria-label="Access">
          <legend className="field-label">Access</legend>
          <label className="check"><input type="radio" name="access" checked={acc === 'read-only'} onChange={() => setAccess('read-only')} /> Read-only: only its report{recs?.requiredReports.length ? ` (${recs.requiredReports.join(', ')})` : ''}</label>
          <label className="check"><input type="radio" name="access" checked={acc === 'edit'} onChange={() => setAccess('edit')} /> Edit: the files below</label>
        </fieldset>
        <ErrorNote error={recError} />
        <Field label="Agent" hint={recs?.note ?? 'The factory recommends agents from the mission.'}>
          <select name="agentId" defaultValue={prev?.agentId ?? ''} key={chosen}>
            <option value="">None named</option>
            {recs?.agents.map((g) => <option key={g.agentId} value={g.agentId}>{g.title}{g.edits ? '' : ' (read-only)'}</option>)}
          </select>
        </Field>
        {exec === 'managed' && (
          <>
            <Field label="Model" hint={recs?.recommendedModel ? `Recommended ${modelLabel(recs.recommendedModel.id)}: ${recs.recommendedModel.from}` : 'Unverified until a session reports it. No fallback model is passed.'}>
              <select name="model" required defaultValue={prev?.model ?? recs?.recommendedModel?.id ?? ''} key={`${chosen}-${recs?.recommendedModel?.id ?? ''}`}>
                <option value="" disabled>Choose a model</option>
                {sm?.models.map((m) => <option key={m.id} value={m.id}>{m.label} · {m.status === 'reported' ? 'reported by a session' : 'configured, unverified'}</option>)}
              </select>
            </Field>
            <Field label="Effort" hint={sm && !sm.capabilities.flags.effort ? 'The installed Claude Code lists no --effort option.' : 'Passed as --effort only when chosen.'}>
              <select name="effort" defaultValue={prev?.effort ?? ''}>
                <option value="">Claude Code's default</option>
                {(sm?.capabilities.effortLevels ?? []).map((l) => <option key={l} value={l}>{l}</option>)}
              </select>
            </Field>
          </>
        )}
        {acc === 'edit' && (
          <fieldset aria-label="Files the unit may change">
            <legend className="field-label">Files it may change</legend>
            {files.length === 0 && <p className="muted small">The mission has no accepted files.</p>}
            {files.map((file) => <label key={file} className="check mono small"><input type="checkbox" name="files" value={file} defaultChecked={prev?.files.includes(file)} /> {file}</label>)}
          </fieldset>
        )}
        <Field label="Base commit" hint="Optional: the confirmed snapshot to start from. Otherwise the project's current commit."><input type="text" name="baseCommit" defaultValue={prev?.baseCommit ?? ''} className="mono" maxLength={200} /></Field>
        <Field label="Reason"><textarea name="reason" required rows={2} /></Field>
        <label className="check"><input type="checkbox" name="approved" required /> I approve this assignment for revision {stage.revision} of {stage.key}. It starts nothing.</label>
        <ErrorNote error={error} />
        <button className="btn primary" type="submit">Approve assignment</button>
      </form>
      {list && list.length > 0 && (
        <details className="more">
          <summary>Earlier approvals · {list.length}</summary>
          <ol className="tight small" aria-label="Approved assignments">
            {list.map((x) => <li key={x.id}>{when(x.approvedAt)} · {x.execution} · {x.access} · {x.model ? modelLabel(x.model) : 'no model'} · r{x.stageRevision}{x.current ? ' · current' : x.supersededAt ? ' · superseded' : ' · earlier revision'}: {x.reason}</li>)}
          </ol>
        </details>
      )}
    </Frame>
  );
}

// The launch plan: exactly what would run, every reason it cannot yet, and the Director's confirmation.
export function LaunchStage({ wf, stage, reload }: Props) {
  const [continueFrom, setContinueFrom] = useState('');
  const { data: plan, error: planError, reload: replan } = useData(() => get<StageLaunchPlan>(`/stages/${stage.id}/launch-plan${continueFrom ? `?continueFrom=${continueFrom}` : ''}`), [stage.id, continueFrom]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function launch(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    try {
      await api('POST', `/stages/${stage.id}/launch`, { budgetUsd: Number(f.get('budgetUsd')), maxMinutes: Number(f.get('maxMinutes')), continueFrom: continueFrom || undefined, acknowledged: f.get('acknowledged') === 'on' });
      setError(null); activityChanged(); reload(); go('workflow', wf.id, 'stage', stage.id);
    } catch (err) { setError((err as Error).message); replan(); } finally { setBusy(false); }
  }

  return (
    <Frame title={`Launch ${stage.key}`} eyebrow={`${wf.title} · launch plan`} label="Launch plan inspector" back={{ to: ['workflow', wf.id, 'stage', stage.id], label: stage.key }}>
      <ErrorNote error={planError} />
      {plan && (
        <>
          {plan.problems.length > 0 && (
            <div className="decision" role="group" aria-label="Before you can launch">
              <p className="eyebrow">Before you can launch</p>
              <ul className="tight">{plan.problems.map((p) => <li key={p}>{p}</li>)}</ul>
            </div>
          )}
          <Facts label="What would run" rows={[
            ['Model', plan.model ? `${plan.model.label} · ${plan.model.status === 'reported' ? `reported by a session ${when(plan.model.lastReportedAt)}` : 'configured, unverified until a session reports it'}` : 'none assigned'],
            ['Recommended', plan.recommendedModel ? `${modelLabel(plan.recommendedModel.id)} (a preference)` : 'none stated'],
            ['Effort', plan.effort ?? "Claude Code's default"],
            ['Access', plan.access === 'read-only' ? `read-only: only ${plan.files.join(', ') || 'its report'}` : `edit: ${plan.files.join(', ')}`],
            ['Mode', `${plan.permissionMode}, under the hooks installed into the unit's worktree`],
            ['Branch', plan.branch ?? 'none'],
            ['Concurrency', `${plan.concurrency.active} of ${plan.concurrency.cap} at once (${plan.concurrency.profile}). Nothing is queued.`],
            ['Credential', plan.credential],
            ['Cost', plan.costNote],
          ]} />
          {plan.continuable.length > 0 && (
            <Field label="Worktree" hint="Carry an earlier unit's branch on, only if every check below passes. Nothing is discarded either way.">
              <select value={continueFrom} onChange={(e) => setContinueFrom(e.target.value)}>
                <option value="">A new worktree and branch</option>
                {plan.continuable.map((c) => <option key={c.unitId} value={c.unitId}>Carry on {c.branch} ({c.stageKey}, ended {when(c.endedAt)})</option>)}
              </select>
            </Field>
          )}
          {plan.continuation && (
            <ul className="tight small" aria-label="Continuity checks">
              {plan.continuation.checks.map((c) => <li key={c.label}><span className={`badge ${c.ok ? 'ok' : 'bad'}`}>{c.ok ? 'Passes' : 'Fails'}</span> {c.label}: {c.detail}</li>)}
            </ul>
          )}
          <details className="more"><summary>Exactly what will be run · prompt of {plan.prompt.length.toLocaleString()} characters</summary>
            <p className="mono small">{plan.command.join(' ')}</p>
            <pre className="reader">{plan.prompt}</pre>
          </details>
          <form onSubmit={launch} aria-label={`Launch ${stage.key}`}>
            <div className="row">
              <Field label="Spending limit (USD)"><input type="number" name="budgetUsd" min={0.05} max={50} step={0.05} defaultValue={1} required /></Field>
              <Field label="Time limit (minutes)"><input type="number" name="maxMinutes" min={1} max={240} defaultValue={30} required /></Field>
            </div>
            <label className="check"><input type="checkbox" name="acknowledged" required /> I have read the plan. Mission Control may create a worktree and branch in the repository for one session of {stage.key}, and I want to spend up to the limit above. A session ending will not move the stage.</label>
            <ErrorNote error={error} />
            <button className="btn primary" type="submit" disabled={busy || plan.problems.length > 0}>Launch {stage.key}</button>
          </form>
        </>
      )}
    </Frame>
  );
}
