// Orchestrated runs: the plan a run would follow, the start of one, and each run's stored record
// with its units. A unit's branch, commits, changed files and trial merge are read from Git when
// shown. Mission Control never merges: the page says how to, and offers Remove.
import { useEffect, useState, type FormEvent } from 'react';
import { ANALYSIS_MODELS, type Assignment, type Run, type RunPlan, type RunUnit, type UnitResult } from '../../shared/schemas.ts';
import { api, get } from '../api.ts';
import { go } from '../route.ts';
import { ErrorNote, Field, Pager, useData, usePage, when } from '../ui.tsx';
import { activityChanged } from '../workspace.tsx';
import { SessionCard } from './Sessions.tsx';

const BADGE: Record<string, string> = { Pending: 'planned', Running: 'ok', Verifying: 'ok', Completed: 'ok', Failed: 'bad', Cancelled: 'planned', Blocked: 'bad' };
const usd = (n: number) => `$${n.toFixed(n < 1 ? 4 : 2)}`;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const ended = (u: RunUnit) => !['Pending', 'Running', 'Verifying'].includes(u.status);

const MERGE: Record<UnitResult['trialMerge']['state'], [badge: string, label: string]> = {
  clean: ['ok', 'Would merge without a conflict'], conflicts: ['bad', 'Would conflict'], 'nothing-to-merge': ['planned', 'Nothing to merge'],
  'already-merged': ['ok', 'Already merged'], unknown: ['planned', 'Not computed'],
};

function UnitResultView({ unit, onChanged }: { unit: RunUnit; onChanged: () => void }) {
  const { data: result, error, reload } = useData(() => get<UnitResult>(`/units/${unit.id}/result`), [unit.id, unit.status, unit.removedAt]);
  const [refused, setRefused] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const remove = (confirm: boolean) => api('POST', `/units/${unit.id}/remove`, { confirm }).then(() => { setRefused(null); setFailure(null); onChanged(); },
    (e: Error) => (/exists nowhere else/.test(e.message) ? setRefused(e.message) : setFailure(e.message)));
  if (unit.removedAt) return <p className="muted small">The worktree and the branch <span className="mono">{unit.branch}</span> were removed {when(unit.removedAt)}.</p>;
  if (!unit.worktree) return null;
  const [badge, label] = result ? MERGE[result.trialMerge.state] : ['planned', ''];
  return (
    <div aria-label={`What ${unit.role} left`} role="group">
      <ErrorNote error={error} />
      {result?.present && (
        <>
          <h4>What it left on <span className="mono">{result.branch}</span></h4>
          <p className="small">
            {plural(result.commits.length, 'commit')} since the starting commit <span className="mono">{result.baseCommit.slice(0, 10)}</span> · {plural(result.changedFiles.length, 'changed file')} · {result.uncommitted.length ? <strong>{plural(result.uncommitted.length, 'uncommitted file')}</strong> : 'nothing uncommitted'}
          </p>
          {result.commits.length > 0 && <ul className="tight small" aria-label="Commits">{result.commits.map((c) => <li key={c.hash}><span className="mono">{c.hash.slice(0, 10)}</span> {c.subject}</li>)}</ul>}
          {result.changedFiles.length > 0 && <ul className="tight small" aria-label="Changed files">{result.changedFiles.map((f) => <li key={f.path}>{f.status} <span className="mono">{f.path}</span></li>)}</ul>}
          {result.uncommitted.length > 0 && (
            <>
              <p className="small">Left uncommitted in the worktree. These are not on the branch, and are kept until you remove the worktree:</p>
              <ul className="tight small" aria-label="Uncommitted files">{result.uncommitted.map((f) => <li key={f} className="mono">{f}</li>)}</ul>
            </>
          )}
          <p aria-label="Trial merge">
            <span className={`badge ${badge}`}>{label}</span>{' '}
            <span className="small">Trial merge into {result.trialMerge.intoBranch ? <span className="mono">{result.trialMerge.intoBranch}</span> : 'your checkout'} at <span className="mono">{result.trialMerge.into.slice(0, 10)}</span>, computed by Git without writing to the repository. {result.trialMerge.note}</span>
          </p>
          {result.trialMerge.conflicts.length > 0 && <ul className="tight small" aria-label="Files that would conflict">{result.trialMerge.conflicts.map((f) => <li key={f} className="mono">{f}</li>)}</ul>}
          {result.commits.length > 0 && result.trialMerge.state !== 'already-merged' && (
            <p className="muted small">Mission Control does not merge. To take this work, run <span className="mono">git merge {result.branch}</span> in your checkout after reading the changes.</p>
          )}
        </>
      )}
      {result && !result.present && <p className="muted small">{result.trialMerge.note}</p>}
      {ended(unit) && (
        <div className="row">
          <button className="btn" onClick={() => remove(false)}>Remove worktree and branch</button>
          <button className="btn" onClick={reload}>Read from Git again</button>
        </div>
      )}
      {refused && (
        <div role="alert">
          <p className="error">{refused}</p>
          <button className="btn" onClick={() => remove(true)}>Delete this work and remove</button>
        </div>
      )}
      <ErrorNote error={failure} />
    </div>
  );
}

function UnitCard({ unit, onChanged }: { unit: RunUnit; onChanged: () => void }) {
  return (
    <article className="unit" aria-label={`Unit ${unit.role}`}>
      <h3>{unit.role} <span className={`badge ${BADGE[unit.status]}`}>{unit.status}</span></h3>
      <p className="small">
        Branch <span className="mono">{unit.branch}</span> · spending limit {usd(unit.budgetUsd)}
        {unit.waitsFor.length > 0 && <> · starts after <span className="mono">{unit.waitsFor.join(', ')}</span>, which may edit the same files</>}
      </p>
      {unit.endReason && <p className={unit.status === 'Completed' ? 'muted small' : 'error'}>{unit.endReason}</p>}
      <details className="more">
        <summary>Its part · {plural(unit.tasks.length, 'task')}, {plural(unit.files.length, 'file')}</summary>
        <ul className="tight small" aria-label="Tasks">{unit.tasks.map((t) => <li key={t}>{t}</li>)}</ul>
        <p className="small">May change: {unit.files.length ? unit.files.map((f) => <span key={f} className="mono">{f} </span>) : 'no file'}</p>
        {unit.worktree && <p className="small muted">Worktree folder: <span className="mono">{unit.worktree}</span></p>}
      </details>
      {unit.session && <details className="more"><summary>The unit's session · {unit.session.status}</summary><SessionCard session={unit.session} onChanged={onChanged} /></details>}
      {unit.verification && <details className="more"><summary>Read-only review by the Regression Controller · {unit.verification.status}</summary><SessionCard session={unit.verification} onChanged={onChanged} /></details>}
      {unit.verificationNote && <p className="muted small">No review: {unit.verificationNote}</p>}
      {unit.verification && <p className="muted small">The review is a session's report, shown as it was written. Mission Control does not judge it and it changes no status.</p>}
      {(ended(unit) || unit.status === 'Verifying') && <UnitResultView unit={unit} onChanged={onChanged} />}
    </article>
  );
}

export function RunCard({ run: initial, title, onChanged }: { run: Run; title?: string; onChanged?: () => void }) {
  const [run, setRun] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const running = run.status === 'Running';
  const unit = run.units.find((u) => u.id === picked) ?? run.units[0];
  const read = () => get<Run>(`/runs/${initial.id}`).then((r) => { setRun((old) => { if (old.status === 'Running' && r.status !== 'Running') { onChanged?.(); activityChanged(); } return r; }); }, (e: Error) => setError(e.message));
  useEffect(() => { setRun(initial); }, [initial]);
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(read, 1000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initial.id, running]);

  return (
    <article className="session run" aria-label={`Run started ${when(run.startedAt)}`}>
      <p>
        {title && <><strong>{title}</strong> · </>}
        <span className={`badge ${BADGE[run.status]}`}>{run.status}</span>{' '}
        Orchestrated run started {when(run.startedAt)} · {ANALYSIS_MODELS.find((m) => m.id === run.model)?.label ?? run.model} · from <span className="mono">{run.baseBranch ?? 'a detached HEAD'}</span> at <span className="mono">{run.baseCommit.slice(0, 10)}</span>
      </p>
      {run.endReason && <p className={run.status === 'Completed' ? 'muted' : 'error'}>{run.endReason}</p>}
      <dl className="session-figures" aria-label="Run figures">
        <div><dt>Cost</dt><dd>{run.costUsd === null ? (running ? 'Reported as each session ends' : 'Not reported') : `${usd(run.costUsd)} of ${usd(run.budgetUsd)}`}{run.costUnreported > 0 ? ` · ${plural(run.costUnreported, 'session')} reported none` : ''}</dd></div>
        <div><dt>Time limit</dt><dd>{run.maxMinutes} min for the whole run</dd></div>
        <div><dt>Units</dt><dd>{run.units.length} · at most {run.concurrency} at once</dd></div>
        <div><dt>Review</dt><dd>{run.verify ? 'Each finished unit, read-only' : 'None: no Regression Controller on the team'}</dd></div>
      </dl>
      <p className="muted small">Cost is the sum of what Claude Code reported for each session of the run; nothing is estimated, and a session that was stopped reports none. Nothing here has been merged into your branch.</p>
      {running && <p className="muted small">Stop every unit with the Stop control in the bar at the top, from any view.</p>}
      <ErrorNote error={error} />
      {/* One unit's evidence at a time. */}
      <ul className="chips" aria-label="Units">
        {run.units.map((u) => <li key={u.id}><button type="button" aria-pressed={u.id === unit?.id} onClick={() => setPicked(u.id)}>{u.role} <span className={`badge ${BADGE[u.status]}`}>{u.status}</span></button></li>)}
      </ul>
      {unit && <UnitCard key={unit.id} unit={unit} onChanged={read} />}
    </article>
  );
}

export function RunStep({ mission, onChanged }: { mission: Assignment; onChanged: () => void }) {
  const { data: plan, error: planError, reload: reloadPlan } = useData(() => get<RunPlan>(`/assignments/${mission.id}/run-plan`), [mission.id, mission.updatedAt]);
  const [excluded, setExcluded] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const pager = usePage(plan?.units ?? [], 1);
  const kept = plan?.units.filter((u) => !excluded.includes(u.agentId)) ?? [];

  function start(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    api<Run>('POST', `/assignments/${mission.id}/runs`, {
      model: data.get('model'), budgetUsd: Number(data.get('budgetUsd')), maxMinutes: Number(data.get('maxMinutes')), exclude: excluded, acknowledged: data.get('acknowledged') === 'on',
    }).then((run) => { setError(null); reloadPlan(); onChanged(); activityChanged(); go('field', 'verify', 'run', run.id); }, (err: Error) => setError(err.message));
  }

  return (
    <>
      <p className="muted small">Each implementing agent gets its own Claude Code session in its own Git worktree and branch, under hooks that allow only its files. Your working folder and current branch are not touched. Nothing is merged for you.</p>
      <ErrorNote error={planError} />
      {plan && plan.problems.length > 0 && <ul className="tight" aria-label="Before you can start a run">{plan.problems.map((p) => <li key={p}>{p}</li>)}</ul>}
      {plan && plan.units.length > 0 && (
        <form onSubmit={start} aria-label="Start an orchestrated run">
          <h3>The plan · {plural(kept.length, 'unit')} of {plan.units.length} selected</h3>
          <p className="muted small">One unit per implementing agent, by fixed rules; no model decides it. Untick a unit to leave it out.</p>
          <Pager {...pager} label="unit" />
          <ul className="run-plan" aria-label="Planned units">
            {pager.shown.map((u) => (
              <li key={u.agentId}>
                <label className="check"><input type="checkbox" checked={!excluded.includes(u.agentId)} onChange={(e) => setExcluded((old) => (e.target.checked ? old.filter((x) => x !== u.agentId) : [...old, u.agentId]))} /> <strong>{u.role}</strong> <span className="mono small">{u.agentId}</span></label>
                <ul className="tight small">
                  {u.tasks.map((t) => <li key={t}>{t}</li>)}
                  <li>May change: {u.files.length ? u.files.map((f) => <span key={f} className="mono">{f} </span>) : <strong>no file, so its hooks will block every edit</strong>}</li>
                  {u.unassignedFiles.length > 0 && <li className="muted">No agent was given {u.unassignedFiles.map((f) => <span key={f} className="mono">{f} </span>)} by the factory, so {u.unassignedFiles.length === 1 ? 'it goes' : 'they go'} to this unit as the first one.</li>}
                  {u.waitsFor.length > 0 && <li>Starts after <span className="mono">{u.waitsFor.join(', ')}</span> has ended, because both may edit the same files. Each still starts from the same commit, so merging both may conflict there.</li>}
                </ul>
              </li>
            ))}
          </ul>
          {plan.problems.length === 0 && (
            <>
              <div className="row">
                <Field label="Model for every unit"><select name="model" defaultValue={plan.defaults.model}>{ANALYSIS_MODELS.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}</select></Field>
                <Field label="Spending limit for the run (USD)"><input name="budgetUsd" type="number" min={0.05} max={50} step={0.05} defaultValue={plan.defaults.budgetUsd} required /></Field>
                <Field label="Time limit for the run (minutes)"><input name="maxMinutes" type="number" min={1} max={240} step={1} defaultValue={plan.defaults.maxMinutes} required /></Field>
              </div>
              <ul className="tight small muted" aria-label="What the run will do">
                <li>Create {plural(kept.length, 'worktree')} under <span className="mono">{plan.worktreeFolder}</span>, each on a new branch named <span className="mono">mc/&lt;run&gt;/&lt;agent&gt;</span>, starting from <span className="mono">{plan.baseBranch ?? 'the detached HEAD'}</span> at <span className="mono">{plan.baseCommit?.slice(0, 10)}</span>. This adds branches and worktree entries to the repository's <span className="mono">.git</span> and changes nothing else in it.</li>
                <li>Install this mission's hooks into each worktree, narrowed to that unit's files. They are removed with the worktree.</li>
                <li>Run at most {plan.concurrency} unit{plan.concurrency === 1 ? '' : 's'} at once (this mission's resource profile). The spending limit is divided equally: each of {plural(kept.length, 'unit')} gets its own share, and a unit that reaches it ends as Blocked while the others continue.</li>
                <li>{plan.verify ? 'After a unit finishes, the Regression Controller reviews its worktree in a read-only session (Plan only), paid for from what is left of that unit\'s share.' : 'No review afterwards: the Regression Controller is not on this mission\'s team.'}</li>
                <li>Each unit's session commits its own work on its branch. Shell commands approved in advance: {plan.allowedCommands.map((c) => <span key={c} className="mono">{c} </span>)}. Any other command that needs approval is refused.</li>
                <li>Stop everything at the time limit, or when you press Stop run. A unit is also stopped after {plan.blockLimit} actions blocked by its hooks.</li>
                <li>A worktree has no installed dependencies, so a unit's test commands may not start there.</li>
              </ul>
              {plan.approvalConditions.length > 0 && (
                <>
                  <h3>This mission's approval conditions</h3>
                  <ul className="tight" aria-label="Approval conditions for the run">{plan.approvalConditions.map((c) => <li key={c}>{c}</li>)}</ul>
                  <p className="muted small">Each unit is told these, but cannot ask you during the run.</p>
                </>
              )}
              <label className="check"><input type="checkbox" name="acknowledged" required /> I have read the plan. Mission Control may create these worktrees and branches in the repository, and I want to spend up to the limit above on {plural(kept.length, 'parallel session')}{plan.verify ? ' and their reviews' : ''}.</label>
              <div className="row"><button className="btn primary" type="submit" disabled={kept.length === 0}>Start orchestrated run</button></div>
            </>
          )}
        </form>
      )}
      <ErrorNote error={error} />
    </>
  );
}
