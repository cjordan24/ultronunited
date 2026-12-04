// Enforcement for one mission: preview what an install would write, install or uninstall it, and
// read what the installed hooks have reported. Everything listed is a stored record of a real
// hook call. Sessions Mission Control launches are shown by Sessions.tsx.
import { useState, type FormEvent } from 'react';
import { FAILURE_CLASSES, type Assignment, type BlockedAction, type Enforcement, type FailureClass, type Install, type InstallPlan, type TestRun } from '../../shared/schemas.ts';
import { api, get } from '../api.ts';
import { href } from '../route.ts';
import { ErrorNote, Pager, useData, usePage, when } from '../ui.tsx';

const CLASS_LABEL: Record<FailureClass, string> = { 'this-change': 'Caused by this change', 'pre-existing': 'Pre-existing', environment: 'Environment', flaky: 'Flaky', unknown: 'Unknown' };
const KIND_LABEL: Record<BlockedAction['kind'], string> = { scope: 'Out of scope', protected: 'Protected path', command: 'Command not allowed', retry: 'Retry limit', detected: 'Changed by a command · found afterwards' };

export function BlockedList({ blocked }: { blocked: BlockedAction[] }) {
  const pager = usePage(blocked, 4);
  if (blocked.length === 0) return <p className="muted">No action has been blocked.</p>;
  return (
    <>
    <ul className="items" aria-label="Blocked actions">
      {pager.shown.map((b) => (
        <li key={b.id}>
          <span><span className="mono">{b.target}</span><br /><span className="muted small">{when(b.at)} · {b.tool}{b.agent ? ` · ${b.agent}` : ' · main session'} · {b.reason}</span></span>
          <span className="badge bad">{KIND_LABEL[b.kind]}</span>
        </li>
      ))}
    </ul>
    <Pager {...pager} label="blocked action page" />
    </>
  );
}

export function TestRunList({ runs, onChanged }: { runs: TestRun[]; onChanged?: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const pager = usePage(runs, 4);
  if (runs.length === 0) return <p className="muted">No test command has been recorded.</p>;
  return (
    <>
      <ul className="items" aria-label="Recorded test runs">
        {pager.shown.map((r) => (
          <li key={r.id}>
            <span>
              <span className="mono">{r.command}</span><br />
              <span className="muted small">
                {when(r.at)}{r.agent ? ` · ${r.agent}` : ' · main session'} · {r.passed ? 'exit status 0' : r.exitStatus === null ? 'no exit status reported' : `exit status ${r.exitStatus}`}
                {r.classificationBasis ? ` · ${r.classificationBasis}` : ''}{r.retryReason ? ` · Run past the retry limit for the recorded reason: ${r.retryReason}` : ''}
              </span>
            </span>
            <span className={`badge ${r.passed ? 'ok' : 'bad'}`}>{r.passed ? 'Passed' : 'Failed'}</span>
            {!r.passed && (onChanged ? (
              <select aria-label={`Classification of the failed run at ${when(r.at)}`} value={r.classification ?? 'unknown'}
                onChange={(e) => api('POST', `/test-runs/${r.id}/classify`, { classification: e.target.value }).then(onChanged, (err: Error) => setError(err.message))}>
                {FAILURE_CLASSES.map((c) => <option key={c} value={c}>{CLASS_LABEL[c]}</option>)}
              </select>
            ) : <span className="badge planned">{CLASS_LABEL[r.classification ?? 'unknown']}</span>)}
          </li>
        ))}
      </ul>
      <Pager {...pager} label="test run page" />
      <ErrorNote error={error} />
    </>
  );
}

// What this mission's hooks have reported: one kind of record at a time.
export function HookRecords({ mission, kind }: { mission: Assignment; kind: 'blocked' | 'tests' }) {
  const { data: state, reload } = useData(() => get<Enforcement>(`/assignments/${mission.id}/enforcement`), [mission.id, mission.updatedAt]);
  const [error, setError] = useState<string | null>(null);
  if (!state) return null;
  const limited = [...new Set(state.testRuns.filter((r) => !r.passed).map((r) => r.command))];
  function addReason(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    api('POST', `/assignments/${mission.id}/retry-reasons`, { command: data.get('command'), reason: data.get('reason') })
      .then(() => { form.reset(); setError(null); reload(); }, (err: Error) => setError(err.message));
  }
  if (kind === 'blocked') return <><h3>Blocked or detected by hooks · {state.blocked.length}</h3><BlockedList blocked={state.blocked} /></>;
  return (
    <>
      <h3>Test commands recorded by hooks · {state.testRuns.length}</h3>
      <TestRunList runs={state.testRuns} onChanged={reload} />
      {limited.length > 0 && (
        <form onSubmit={addReason} className="row add" aria-label="Record a reason to retry">
          <select name="command" aria-label="Failing command" required>{limited.map((c) => <option key={c} value={c}>{c}</option>)}</select>
          <input className="grow" name="reason" type="text" required maxLength={1000} aria-label="Reason for running it again" placeholder="What changed, or why another run is justified" />
          <button className="btn small" type="submit">Record reason</button>
        </form>
      )}
      {state.pendingReasons.map((r) => <p key={r.command + r.reason} className="muted small">Reason recorded for <span className="mono">{r.command}</span>, allowing one more run: {r.reason}</p>)}
      <ErrorNote error={error} />
    </>
  );
}

export function EnforcementStep({ mission, onChanged }: { mission: Assignment; onChanged: () => void }) {
  const { data: plan, error: planError, reload: reloadPlan } = useData(() => (mission.projectId ? get<InstallPlan>(`/assignments/${mission.id}/install-plan`) : Promise.resolve(null)), [mission.id, mission.updatedAt]);
  const { data: state, reload: reloadState } = useData(() => get<Enforcement>(`/assignments/${mission.id}/enforcement`), [mission.id, mission.updatedAt]);
  const [error, setError] = useState<string | null>(null);
  const [removed, setRemoved] = useState<Install | null>(null);
  const refresh = () => { reloadPlan(); reloadState(); onChanged(); };
  const act = (path: string, after?: (result: Install) => void) =>
    api<Install>('POST', path, {}).then((result) => { setError(null); after?.(result); refresh(); }, (e: Error) => setError(e.message));

  const install = state?.install ?? null;
  const other = plan?.active && plan.active.assignmentId !== mission.id ? plan.active : null;

  return (
    <section className="panel" aria-label="Enforcement">
      <h2 className="step">Enforce</h2>
      {!mission.projectId && <p className="muted">This mission has no project, so there is nowhere to install enforcement.</p>}
      <ErrorNote error={planError} />
      {plan && (
        <>
          <p>
            {install
              ? <><span className="badge ok">Installed</span> in <span className="mono">{plan.projectPath}</span> on {when(install.installedAt)}.</>
              : <><span className="badge planned">Not installed</span> Installing writes the files below into <span className="mono">{plan.projectPath}</span> and nowhere else. Uninstall puts every one back as it was.</>}
          </p>
          <ul className="tight" aria-label={install ? 'Installed files' : 'Files an install would write'}>
            {(install ?? plan).files.map((f) => (
              <li key={f.path}><span className="mono">{f.path}</span> · {f.action === 'create' ? 'new file' : f.action === 'merge' ? 'hooks added to the existing file' : 'replaces the existing file (kept for uninstall)'}</li>
            ))}
          </ul>
          <p className="muted small">
            Edits, and shell commands that write files, are allowed only in: {plan.scopeFiles.length ? plan.scopeFiles.map((f) => <span key={f} className="mono">{f} </span>) : 'no files'}.
            A failing test command may be retried {plan.retryLimit} time{plan.retryLimit === 1 ? '' : 's'} before a reason is needed.
          </p>
          {!install && <ul className="tight muted small" aria-label="Before you install">{plan.warnings.map((w) => <li key={w}>{w}</li>)}</ul>}
          {other && <p className="error">This project already has enforcement installed for another mission. <a href={href('mission', other.assignmentId, 'run', 'session')}>Open that mission</a> to uninstall it first.</p>}
          {install && state?.stale && (
            <p className="error">The team or an agent definition has changed since these files were written, so the installed agent files are out of date. Scope, rules and the retry limit are always read live and are not affected.</p>
          )}
          <div className="row">
            {install && state?.stale && <button className="btn primary" onClick={() => act(`/installs/${install.id}/refresh`)}>Update installed files</button>}
            {install
              ? <button className="btn" onClick={() => act(`/installs/${install.id}/uninstall`, setRemoved)}>Uninstall enforcement</button>
              : <button className="btn primary" disabled={!!other} onClick={() => { setRemoved(null); act(`/assignments/${mission.id}/install`); }}>Install into this project</button>}
          </div>
          {removed && (
            <ul className="tight small" aria-label="Uninstall result">{removed.files.map((f) => <li key={f.path}><span className="mono">{f.path}</span>: {f.outcome}</li>)}</ul>
          )}
        </>
      )}
      <ErrorNote error={error} />

      {state && (state.blocked.length > 0 || state.testRuns.length > 0) && (
        <p className="small"><a href={href('field', 'verify', 'blocked')}>{state.blocked.length} blocked or detected</a> · <a href={href('field', 'verify', 'tests')}>{state.testRuns.length} test command{state.testRuns.length === 1 ? '' : 's'} recorded</a></p>
      )}
    </section>
  );
}
