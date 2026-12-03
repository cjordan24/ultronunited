// Managed sessions for one mission: what a launch would run, the launch itself, and each session's
// stored record. Every figure shown is one Mission Control measured or one the session reported;
// while a session runs the page re-reads its record once a second.
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ANALYSIS_MODELS, SESSION_MODES, type Assignment, type LaunchPlan, type Run, type Session, type SessionEvent } from '../../shared/schemas.ts';
import { api, get } from '../api.ts';
import { ErrorNote, Field, useData, when } from '../ui.tsx';
import { RunCard, RunStep } from './Runs.tsx';

const STATUS_BADGE: Record<Session['status'], string> = { Running: 'ok', Completed: 'ok', Failed: 'bad', Cancelled: 'planned', Blocked: 'bad' };
const usd = (n: number) => `$${n.toFixed(n < 1 ? 4 : 2)}`;
const seconds = (ms: number) => (ms < 90_000 ? `${Math.round(ms / 1000)} s` : `${Math.round(ms / 60_000)} min`);

function eventLine(e: SessionEvent) {
  if (e.kind === 'tool' || e.kind === 'agent') {
    const outcome = e.isError === null ? 'no outcome reported yet' : e.isError ? 'refused or failed' : 'done';
    return <><strong>{e.kind === 'agent' ? 'Subagent started' : e.tool}</strong> <span className="mono">{e.target}</span> <span className={`badge ${e.isError ? 'bad' : 'planned'}`}>{outcome}</span></>;
  }
  return <span className={e.kind === 'text' ? 'session-text' : undefined}>{e.text}</span>;
}

export function SessionCard({ session: initial, onChanged, title }: { session: Session; onChanged?: () => void; title?: string }) {
  const [session, setSession] = useState(initial);
  const [events, setEvents] = useState<SessionEvent[]>([]);
  const [open, setOpen] = useState(initial.status === 'Running');
  const [error, setError] = useState<string | null>(null);
  const last = useRef(0);
  const running = session.status === 'Running';

  useEffect(() => { setSession(initial); }, [initial]);
  useEffect(() => {
    if (!open && !running) return;
    let stop = false;
    const read = async () => {
      try {
        const [s, more] = await Promise.all([get<Session>(`/sessions/${initial.id}`), get<SessionEvent[]>(`/sessions/${initial.id}/events?after=${last.current}`)]);
        if (stop) return;
        if (more.length) { last.current = more[more.length - 1].seq; setEvents((old) => [...old, ...more.filter((m) => !old.some((o) => o.seq === m.seq))]); }
        setSession((old) => { if (old.status === 'Running' && s.status !== 'Running') onChanged?.(); return s; });
      } catch (e) { if (!stop) setError((e as Error).message); }
    };
    read();
    const timer = running ? setInterval(read, 1000) : undefined;
    return () => { stop = true; clearInterval(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initial.id, open, running]);

  const t = session.tokens;
  return (
    <article className="session" aria-label={`Session started ${when(session.startedAt)}`}>
      <p>
        {title && <><strong>{title}</strong> · </>}
        <span className={`badge ${STATUS_BADGE[session.status]}`}>{session.status}</span>{' '}
        Started {when(session.startedAt)} · {ANALYSIS_MODELS.find((m) => m.id === session.model)?.label ?? session.model} · {SESSION_MODES.find((m) => m.id === session.permissionMode)?.label}
        {session.claudeVersion ? ` · Claude Code ${session.claudeVersion}` : ''}
      </p>
      {session.endReason && <p className={session.status === 'Completed' ? 'muted' : 'error'}>{session.endReason}</p>}
      <dl className="session-figures" aria-label="Measured usage">
        <div><dt>Cost</dt><dd>{session.costUsd === null ? (running ? 'Reported when the session ends' : 'Not reported') : `${usd(session.costUsd)} of ${usd(session.budgetUsd)}`}</dd></div>
        <div><dt>Duration</dt><dd>{session.durationMs === null ? 'Still running' : seconds(session.durationMs)} · limit {session.maxMinutes} min</dd></div>
        <div><dt>Tokens</dt><dd>{t ? `${(t.input + t.cacheRead + t.cacheCreation).toLocaleString()} in · ${t.output.toLocaleString()} out${t.final ? '' : ' so far'}` : 'None reported'}</dd></div>
        <div><dt>Turns</dt><dd>{session.numTurns ?? 'Not reported'}</dd></div>
        <div><dt>Subagents</dt><dd>{session.agentsLaunched.length ? session.agentsLaunched.join(', ') : 'None started'} · limit {session.maxAgents}</dd></div>
        <div><dt>Blocked by hooks</dt><dd>{session.blockedCount} · limit {session.blockLimit}</dd></div>
      </dl>
      <p className="muted small">Cost is the figure Claude Code reported at list prices when the session ended; Mission Control does not estimate it. Duration is measured by Mission Control. Token counts while running are summed from the session's messages.</p>
      {session.denials.length > 0 && (
        <ul className="tight small" aria-label="Actions Claude Code refused">
          {session.denials.map((d, i) => <li key={i}>Claude Code reported <strong>{d.tool}</strong> <span className="mono">{d.target}</span> as refused: blocked by a hook, or needing an approval nobody was there to give.</li>)}
        </ul>
      )}
      {session.resultText && <details className="more"><summary>The session's closing report</summary><pre>{session.resultText}</pre></details>}
      {running && session.role === 'single' && <div className="row"><button className="btn" onClick={() => api<Session>('POST', `/sessions/${session.id}/stop`, {}).then(setSession, (e: Error) => setError(e.message))}>Stop session</button></div>}
      <details className="more" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary>Events · {session.eventCount}</summary>
        <ol className="session-events" aria-label="Session events" aria-live={running ? 'polite' : undefined}>
          {events.map((e) => <li key={e.seq}><span className="muted small">{new Date(e.at).toLocaleTimeString()}{e.agent ? ` · ${e.agent}` : ''}</span> {eventLine(e)}</li>)}
        </ol>
        <p className="muted small">Each line is one thing the session reported. File contents and command output are not kept.</p>
      </details>
      <ErrorNote error={error} />
    </article>
  );
}

export function SessionStep({ mission, refreshKey, onChanged }: { mission: Assignment; refreshKey: number; onChanged: () => void }) {
  const { data: plan, error: planError, reload: reloadPlan } = useData(() => get<LaunchPlan>(`/assignments/${mission.id}/launch-plan`), [mission.id, mission.updatedAt, refreshKey]);
  // Sessions that belong to a run are shown inside that run, not in this list.
  const { data: sessions, reload: reloadSessions } = useData(() => get<Session[]>(`/assignments/${mission.id}/sessions`).then((all) => all.filter((s) => s.role === 'single')), [mission.id, mission.updatedAt]);
  const { data: runs, reload: reloadRuns } = useData(() => get<Run[]>(`/assignments/${mission.id}/runs`), [mission.id, mission.updatedAt]);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<'single' | 'run'>('single');
  const refresh = () => { reloadPlan(); reloadSessions(); reloadRuns(); onChanged(); };

  function launch(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    api('POST', `/assignments/${mission.id}/sessions`, {
      model: data.get('model'), permissionMode: data.get('permissionMode'), budgetUsd: Number(data.get('budgetUsd')), maxMinutes: Number(data.get('maxMinutes')), acknowledged: data.get('acknowledged') === 'on',
    }).then(() => { setError(null); refresh(); }, (err: Error) => setError(err.message));
  }

  return (
    <section className="panel" aria-label="Session">
      <h2 className="step">Run</h2>
      <fieldset className="run-mode">
        <legend>How to run this mission</legend>
        <label className="check"><input type="radio" name="run-mode" checked={mode === 'single'} onChange={() => setMode('single')} /> One session</label>
        <label className="check"><input type="radio" name="run-mode" checked={mode === 'run'} onChange={() => setMode('run')} /> Orchestrated run</label>
      </fieldset>
      {mode === 'run' && <RunStep mission={mission} onChanged={refresh} />}
      {mode === 'single' && <p className="muted">Launching starts one Claude Code session in the project's folder, under this mission's hooks, on your Claude Code account. Nothing is launched until you press the button.</p>}
      <ErrorNote error={planError} />
      {mode === 'single' && plan && plan.problems.length > 0 && <ul className="tight" aria-label="Before you can launch">{plan.problems.map((p) => <li key={p}>{p}</li>)}</ul>}
      {mode === 'single' && plan && plan.problems.length === 0 && (
        <form onSubmit={launch} aria-label="Launch a session">
          <div className="row">
            <Field label="Model"><select name="model" defaultValue={plan.defaults.model}>{ANALYSIS_MODELS.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}</select></Field>
            <Field label="What the session may do"><select name="permissionMode" defaultValue={plan.defaults.permissionMode}>{SESSION_MODES.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}</select></Field>
            <Field label="Spending limit (USD)"><input name="budgetUsd" type="number" min={0.05} max={50} step={0.05} defaultValue={plan.defaults.budgetUsd} required /></Field>
            <Field label="Time limit (minutes)"><input name="maxMinutes" type="number" min={1} max={240} step={1} defaultValue={plan.defaults.maxMinutes} required /></Field>
          </div>
          <ul className="tight small muted" aria-label="Limits on this session">
            {SESSION_MODES.map((m) => <li key={m.id}><strong>{m.label}:</strong> {m.note}</li>)}
            <li>Claude Code stops the session at the spending limit. Mission Control stops it at the time limit, after {plan.blockLimit} actions blocked by hooks, or if it starts more than {plan.maxAgents} different subagent{plan.maxAgents === 1 ? '' : 's'} (this mission's resource profile).</li>
            <li>Shell commands approved in advance: {plan.allowedCommands.length ? plan.allowedCommands.map((c) => <span key={c} className="mono">{c} </span>) : 'none'}. Any other command that needs approval is refused, because nobody is there to give it.</li>
          </ul>
          {plan.approvalConditions.length > 0 && (
            <>
              <h3>This mission's approval conditions</h3>
              <ul className="tight" aria-label="Approval conditions">{plan.approvalConditions.map((c) => <li key={c}>{c}</li>)}</ul>
              <p className="muted small">The session is told these, but cannot ask you during the run. If one would apply, do that part yourself or leave it out of the mission.</p>
            </>
          )}
          <details className="more"><summary>Exactly what will be run · prompt of {plan.prompt.length.toLocaleString()} characters</summary>
            <p className="mono small">{plan.command.join(' ')}</p>
            <p className="muted small">The model, mode and spending limit above replace the ones shown. The prompt below is sent on standard input.</p>
            <pre aria-label="Session prompt">{plan.prompt}</pre>
          </details>
          <label className="check"><input type="checkbox" name="acknowledged" required /> I have read the limits{plan.approvalConditions.length ? ' and approval conditions' : ''}, and I want to spend up to the limit above.</label>
          <div className="row"><button className="btn primary" type="submit">Launch session</button></div>
        </form>
      )}
      <ErrorNote error={error} />
      {sessions && sessions.length > 0 && <h3>Sessions · {sessions.length}</h3>}
      {sessions?.map((s) => <SessionCard key={s.id} session={s} onChanged={refresh} />)}
      {runs && runs.length > 0 && <h3>Orchestrated runs · {runs.length}</h3>}
      {runs?.map((r) => <RunCard key={r.id} run={r} onChanged={refresh} />)}
    </section>
  );
}
