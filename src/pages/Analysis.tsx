// Prompt Lab panels added in Phase 2: analysis (pre-pass and model) and scope-change requests.
import { useState, type FormEvent } from 'react';
import {
  ASSIGNMENT_SECTIONS, type Analysis, type AnalysisModelId, type Assignment, type ScopeRequest, type Settings,
} from '../../shared/schemas.ts';
import { api, get } from '../api.ts';
import { ErrorNote, Field, useData, when } from '../ui.tsx';

export interface SettingsInfo {
  settings: Settings;
  llmConfigured: boolean;
  models: { id: AnalysisModelId; label: string; note: string }[];
  pricesAsOf: string;
}
interface Estimate { model: AnalysisModelId; inputTokensEstimate: number; lowUsd: number; highUsd: number }

export const usd = (n: number) => (n < 0.01 ? `$${n.toFixed(4)}` : `$${n.toFixed(2)}`);
const KIND = { prepass: 'Pre-pass', llm: 'Model analysis', specialist: 'Specialist (Agent Factory)' } as const;

export function AnalysisPanel({ assignment, dirty, onChanged }: { assignment: Assignment; dirty: boolean; onChanged: () => void }) {
  const { data: info, reload: reloadInfo } = useData(() => get<SettingsInfo>('/settings'));
  const { data: analyses, reload: reloadAnalyses } = useData(() => get<Analysis[]>(`/assignments/${assignment.id}/analyses`), [assignment.id]);
  const { data: estimates } = useData(() => get<Estimate[]>(`/assignments/${assignment.id}/analysis-estimate`), [assignment.id]);
  const [model, setModel] = useState<AnalysisModelId | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const chosen = model ?? info?.settings.defaultModel ?? 'claude-sonnet-5-5';
  const latest = analyses?.[0];

  async function run(mode: 'prepass' | 'llm') {
    setBusy(mode);
    setError(null);
    setStatus(null);
    try {
      const { analysis } = await api<{ analysis: Analysis }>('POST', `/assignments/${assignment.id}/analyse`, mode === 'llm' ? { mode, model: chosen } : { mode });
      setStatus(analysis.status === 'ok'
        ? `${KIND[analysis.kind]} finished: ${analysis.added} recommendation${analysis.added === 1 ? '' : 's'} added.`
        : `${KIND[analysis.kind]} failed. Nothing was added.`);
      reloadAnalyses();
      onChanged();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }
  const saveSettings = (patch: Partial<Settings>) => api('PATCH', '/settings', patch).then(reloadInfo, (e: Error) => setError(e.message));

  return (
    <section className="panel">
      <h2>Analysis</h2>
      <p className="muted">
        Analysis adds recommendations, each marked <span className="badge mc">Mission Control</span>. None becomes part of the assignment until you accept it.
      </p>
      {info && !info.llmConfigured && (
        <div className="notice">
          No API key is configured, so only the pre-pass is available. To enable model analysis, start Mission Control with <code>ANTHROPIC_API_KEY</code> set.
        </div>
      )}
      <Field label="Model" hint={`Estimated cost for this prompt, from list prices dated ${info?.pricesAsOf ?? ''}. The real figure is shown after each run.`}>
        <select value={chosen} onChange={(e) => setModel(e.target.value as AnalysisModelId)}>
          {info?.models.map((m) => {
            const e = estimates?.find((x) => x.model === m.id);
            return <option key={m.id} value={m.id}>{m.label}{e ? `: about ${usd(e.lowUsd)} to ${usd(e.highUsd)}` : ''}{m.id === info.settings.defaultModel ? ' (default)' : ''}</option>;
          })}
        </select>
      </Field>
      <Field label="Spending cap per model call (USD)" hint="A call that could cost more than this is not sent, and replies are limited so they cannot exceed it.">
        <input type="text" inputMode="decimal" key={info?.settings.capUsd} defaultValue={info?.settings.capUsd.toFixed(2)}
          onBlur={(e) => { const v = Number(e.target.value); if (info && v !== info.settings.capUsd) saveSettings({ capUsd: v }); }} />
      </Field>
      <div className="row">
        <button className="btn" disabled={dirty || !!busy} onClick={() => run('prepass')}>{busy === 'prepass' ? 'Running…' : 'Run pre-pass (no model)'}</button>
        <button className="btn primary" disabled={dirty || !!busy || !info?.llmConfigured} onClick={() => run('llm')}>{busy === 'llm' ? 'Analysing…' : 'Analyse with model'}</button>
        {info && chosen !== info.settings.defaultModel && <button className="btn small" onClick={() => saveSettings({ defaultModel: chosen })}>Make this the default model</button>}
        <span className="muted grow" aria-live="polite" data-testid="analysis-status">{dirty ? 'Save the assignment before analysing.' : status}</span>
      </div>
      <ErrorNote error={error} />

      {latest && (
        <div className="section">
          <h3>Latest pre-pass findings · {when(latest.createdAt)}</h3>
          <dl className="facts">
            <dt>File paths in the prompt</dt>
            <dd>{latest.prepass.files.length === 0 ? 'None found.' : latest.prepass.files.map((f) => (
              <div key={f.path}><span className="mono">{f.path}</span> <span className={`badge ${f.exists ? 'ok' : 'bad'}`}>{f.exists ? 'Found in repository' : 'Not found in repository'}</span></div>
            ))}</dd>
            <dt>Identifiers</dt>
            <dd>{latest.prepass.identifiers.length === 0 ? 'None found.' : latest.prepass.identifiers.map((i) => (
              <div key={i.name}><span className="mono">{i.name}</span>{i.files.length ? <> appears in <span className="mono">{i.files.join(', ')}</span></> : ' was not found in the repository'}</div>
            ))}</dd>
            <dt>Approval-sensitive wording</dt>
            <dd>{latest.prepass.flags.length === 0 ? 'None found.' : latest.prepass.flags.map((f) => <div key={f.category}>“{f.phrase}”: {f.condition}</div>)}</dd>
            <dt>Project context used</dt>
            <dd>{latest.prepass.context
              ? `${latest.prepass.context.commands.length} commands, ${latest.prepass.context.testingFrameworks.join(', ') || 'no test framework detected'}, ${latest.prepass.context.rules.length} active rules`
              : 'No project selected.'}</dd>
          </dl>
        </div>
      )}

      {analyses && analyses.length > 0 && (
        <div className="section">
          <h3>Analysis runs</h3>
          <div className="scroll-x">
            <table>
              <thead><tr><th>When</th><th>Kind</th><th>Model</th><th>Tokens reported by the API</th><th>Cost</th><th>Result</th></tr></thead>
              <tbody>
                {analyses.map((a) => (
                  <tr key={a.id}>
                    <td>{when(a.createdAt)}</td>
                    <td>{KIND[a.kind]}</td>
                    <td className="mono">{a.model ?? 'none'}</td>
                    <td>{a.usage ? `${a.usage.inputTokens.toLocaleString()} in, ${a.usage.outputTokens.toLocaleString()} out` : a.kind === 'prepass' ? 'No model call' : 'None reported'}</td>
                    <td>{a.costUsd !== null ? usd(a.costUsd) : a.kind === 'prepass' ? '$0' : 'Unknown'}</td>
                    <td>{a.status === 'ok' ? `${a.added} added` : <span className="error">{a.error}</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="muted">Cost is the reported token count multiplied by the list price. It is not read from your invoice.</p>
        </div>
      )}
    </section>
  );
}

export function ScopeRequests({ assignment, dirty, onChanged }: { assignment: Assignment; dirty: boolean; onChanged: () => void }) {
  const { data: requests, reload } = useData(() => get<ScopeRequest[]>(`/assignments/${assignment.id}/scope-requests`), [assignment.id]);
  const [error, setError] = useState<string | null>(null);

  async function raise(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const formEl = e.currentTarget;
    const form = new FormData(formEl);
    try {
      await api('POST', `/assignments/${assignment.id}/scope-requests`, {
        description: form.get('description'), reason: form.get('reason'), estimatedCost: form.get('estimatedCost'), section: form.get('section'),
      });
      formEl.reset();
      setError(null);
      reload();
    } catch (err) {
      setError((err as Error).message);
    }
  }
  const decide = (id: string, decision: 'approved' | 'declined') =>
    api('POST', `/scope-requests/${id}/decide`, { decision }).then(() => { setError(null); reload(); onChanged(); }, (e: Error) => setError(e.message));

  return (
    <section className="panel">
      <h2>Scope-change requests</h2>
      <p className="muted">Work beyond the assignment is requested here. Approving a request adds it to the assignment and records where it came from. The original prompt never changes.</p>
      <ul className="items" aria-label="Scope-change requests">
        {requests?.map((r) => (
          <li key={r.id}>
            <span>
              <strong>{r.description}</strong><br />
              <span className="muted">Reason: {r.reason} · Estimated cost: {r.estimatedCost || 'not given'} · Goes to: {ASSIGNMENT_SECTIONS.find((s) => s.key === r.section)!.label}</span>
            </span>
            <span className={`badge ${r.status === 'approved' ? 'ok' : r.status === 'declined' ? 'bad' : 'planned'}`}>{r.status === 'open' ? 'Awaiting decision' : r.status === 'approved' ? 'Approved' : 'Declined'}</span>
            {r.status === 'open' && (
              <>
                <button className="btn small" disabled={dirty} onClick={() => decide(r.id, 'approved')}>Approve</button>
                <button className="btn small" onClick={() => decide(r.id, 'declined')}>Decline</button>
              </>
            )}
          </li>
        ))}
      </ul>
      {requests?.length === 0 && <p className="muted">No requests raised.</p>}
      <form className="subsection" onSubmit={raise}>
        <h3>Raise a request</h3>
        <Field label="Requested work"><input type="text" name="description" required maxLength={2000} /></Field>
        <Field label="Reason"><input type="text" name="reason" required maxLength={2000} /></Field>
        <Field label="Estimated cost" hint="Optional. Your own estimate of time, tokens, or money."><input type="text" name="estimatedCost" maxLength={200} /></Field>
        <Field label="Add to section if approved">
          <select name="section" defaultValue="tasks">{ASSIGNMENT_SECTIONS.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}</select>
        </Field>
        <ErrorNote error={error} />
        <div className="row">
          <button className="btn" type="submit">Raise request</button>
          {dirty && <span className="muted">Save the assignment before approving a request.</span>}
        </div>
      </form>
    </section>
  );
}
