// The mission flow: project → original prompt → pre-pass or explicit model analysis → review →
// team → export. It drives the same endpoints as Prompt Lab and Agent HQ and adds no rules of its
// own. A recommendation becomes part of the mission only through its Accept button.
import { useMemo, useState, type CSSProperties, type FormEvent } from 'react';
import {
  ASSIGNMENT_SECTIONS, type Analysis, type AnalysisModelId, type Assignment, type AssignmentItem, type Project, type ScopeRequest, type SectionKey, type Team,
} from '../../shared/schemas.ts';
import { api, get } from '../api.ts';
import { Orb } from '../orb/Orb.tsx';
import { buildTopology, fieldOf, type FieldKey } from '../orb/topology.ts';
import { go, useMissionId, useProjectId } from '../state.ts';
import { ErrorNote, Field, useData } from '../ui.tsx';
import type { Agent } from './AgentInspector.tsx';
import { usd, type SettingsInfo } from './Analysis.tsx';
import { EnforcementStep } from './Enforcement.tsx';
import { SessionStep } from './Sessions.tsx';

// How the fourteen stored sections gather into six branches. Presentation only.
const BRANCHES: { key: string; label: string; field: FieldKey; sections: SectionKey[] }[] = [
  { key: 'objectives', label: 'Objectives', field: 'plan', sections: ['explicitObjectives', 'impliedRequirements', 'assumptions'] },
  { key: 'tasks', label: 'Tasks', field: 'build', sections: ['tasks', 'dependencies', 'affectedAreas', 'relevantFiles'] },
  { key: 'constraints', label: 'Constraints', field: 'govern', sections: ['exclusions', 'protectedFunctionality'] },
  { key: 'approvals', label: 'Approvals', field: 'govern', sections: ['approvalConditions'] },
  { key: 'agents', label: 'Agent requirements', field: 'build', sections: ['requiredSpecialists'] },
  { key: 'verification', label: 'Verification', field: 'verify', sections: ['testingStrategy', 'acceptanceCriteria', 'visualEvidence'] },
];
const sectionLabel = (key: SectionKey) => ASSIGNMENT_SECTIONS.find((s) => s.key === key)!.label;
const hue = (key: FieldKey) => `rgb(${fieldOf(key).rgb.join(' ')})`;

export function NewMission() {
  const [projectId, setProjectId] = useProjectId();
  const [, setMissionId] = useMissionId();
  const { data: projects } = useData(() => get<Project[]>('/projects'));
  const [prompt, setPrompt] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function start(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const withPrepass = (e.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'prepass';
    const form = new FormData(e.currentTarget);
    // The title is only a label. The prompt itself is sent and stored exactly as typed.
    const title = String(form.get('title') ?? '').trim() || prompt.trim().split('\n')[0].slice(0, 80) || 'Untitled mission';
    setBusy(true);
    try {
      const created = await api<Assignment>('POST', '/assignments', { projectId: projectId || null, title, originalPrompt: prompt });
      if (withPrepass) await api('POST', `/assignments/${created.id}/analyse`, { mode: 'prepass' });
      setMissionId(created.id);
      go(`mission/${created.id}`);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="mission narrow">
      <p className="eyebrow">New mission</p>
      <h1>What should be done?</h1>
      <form onSubmit={start}>
        <Field label="Project">
          <select value={projectId} onChange={(e) => setProjectId(e.target.value)}>
            <option value="">No project</option>
            {projects?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </Field>
        <Field label="Original prompt" hint="Saved exactly as entered. It cannot be edited afterwards.">
          <textarea name="prompt" required rows={7} autoFocus value={prompt} onChange={(e) => setPrompt(e.target.value)} />
        </Field>
        <details className="more">
          <summary>Name this mission</summary>
          <Field label="Title" hint="Optional. Left empty, the first line of the prompt is used."><input type="text" name="title" maxLength={160} /></Field>
        </details>
        <ErrorNote error={error} />
        <div className="row">
          <button className="btn primary" type="submit" name="next" value="prepass" disabled={busy}>Save and run pre-pass</button>
          <button className="btn" type="submit" name="next" value="none" disabled={busy}>Save without analysis</button>
          <a className="btn" href="#/">Cancel</a>
        </div>
        <p className="muted small">The pre-pass is free and uses no model. A model analysis is offered on the next screen, with its estimated cost, and runs only when you ask for it.</p>
      </form>
    </div>
  );
}

export function Mission({ id }: { id: string }) {
  const { data: mission, error, reload } = useData(() => get<Assignment>(`/assignments/${id}`), [id]);
  const { data: projects } = useData(() => get<Project[]>('/projects'));
  const project = projects?.find((p) => p.id === mission?.projectId) ?? null;
  const [actionError, setActionError] = useState<string | null>(null);
  const [installChanges, setInstallChanges] = useState(0); // an install or uninstall changes what a launch needs, but not the mission

  if (error) return <div className="mission narrow"><ErrorNote error={error} /><a className="btn" href="#/">← Overview</a></div>;
  if (!mission) return null;

  // Each change is one explicit action and is saved at once, on top of the latest stored structure.
  const setSection = (key: SectionKey, items: AssignmentItem[]) =>
    api('PATCH', `/assignments/${id}`, { structure: { ...mission.structure, sections: { ...mission.structure.sections, [key]: items } } })
      .then(() => { setActionError(null); reload(); }, (e: Error) => setActionError(e.message));
  const dismissIdea = (text: string) =>
    api('PATCH', `/assignments/${id}`, { structure: { ...mission.structure, suggestions: mission.structure.suggestions.filter((s) => s !== text) } }).then(reload, (e: Error) => setActionError(e.message));

  return (
    <div className="mission">
      <p className="eyebrow">{project ? project.name : 'No project'} / Mission</p>
      <div className="orbit-title">
        <h1>{mission.title}</h1>
        <a className="btn" href="#/">← Overview</a>
      </div>
      <details className="more prompt">
        <summary>Original prompt · preserved verbatim · {mission.originalPrompt.length.toLocaleString()} characters</summary>
        <pre aria-label="Original prompt">{mission.originalPrompt}</pre>
      </details>
      <ErrorNote error={actionError} />

      <AnalysisStrip mission={mission} onChanged={reload} />

      <h2 className="step">Review</h2>
      <p className="muted"><span className="badge user">Yours</span> is in the mission. <span className="badge mc">Recommended</span> is not, until you accept it.</p>
      <div className="branches">
        {BRANCHES.map((b) => {
          const rows = b.sections.flatMap((key) => (mission.structure.sections[key] ?? []).map((item, index) => ({ key, item, index })));
          const waiting = rows.filter((r) => r.item.source === 'mission-control').length;
          return (
            <section key={b.key} className="twig-group" style={{ '--hue': hue(b.field) } as CSSProperties} aria-label={b.label}>
              <h3><span aria-hidden="true">{fieldOf(b.field).glyph}</span> {b.label} <small>{rows.length - waiting} in · {waiting} to review</small></h3>
              <ul className="twigs">
                {rows.map(({ key, item, index }) => {
                  const items = mission.structure.sections[key]!;
                  return (
                    <li key={`${key}-${index}`} className={item.source === 'user' ? 'in' : 'pending'}>
                      <span className="twig-text">
                        <span className={key === 'relevantFiles' ? 'mono' : undefined}>{item.text}</span>
                        <small>{sectionLabel(key)}{item.scopeRequestId ? ' · added by an approved scope request' : ''}{key === 'relevantFiles' ? (item.verified ? ' · found in repository' : ' · not found in repository') : ''}</small>
                      </span>
                      {item.source === 'user'
                        ? <span className="badge user">Yours</span>
                        : (
                          <>
                            <span className="badge mc">Recommended</span>
                            <button className="btn small" aria-label={`Accept: ${item.text}`} onClick={() => setSection(key, items.map((it, j) => (j === index ? { ...it, source: 'user' } : it)))}>Accept</button>
                            <button className="btn small" aria-label={`Decline: ${item.text}`} onClick={() => setSection(key, items.filter((_, j) => j !== index))}>Decline</button>
                          </>
                        )}
                    </li>
                  );
                })}
                {rows.length === 0 && <li className="none muted">Nothing yet.</li>}
              </ul>
              <AddItem label={`Add to ${b.label}`} onAdd={(text) => setSection(b.sections[0], [...(mission.structure.sections[b.sections[0]] ?? []), { text, source: 'user' }])} />
            </section>
          );
        })}
      </div>

      {mission.structure.suggestions.length > 0 && (
        <section className="panel" aria-label="Optional ideas">
          <h3>Optional ideas · not part of the mission</h3>
          <ul className="items">
            {mission.structure.suggestions.map((text) => (
              <li key={text}><span>{text}</span><button className="btn small" aria-label={`Dismiss: ${text}`} onClick={() => dismissIdea(text)}>Dismiss</button></li>
            ))}
          </ul>
        </section>
      )}

      <ScopeDecisions mission={mission} onChanged={reload} />
      <TeamStep mission={mission} />
      <EnforcementStep mission={mission} onChanged={() => { setInstallChanges((n) => n + 1); reload(); }} />
      <SessionStep mission={mission} refreshKey={installChanges} onChanged={reload} />

      <p className="muted small">
        Need every field, wording edits, or to raise a scope-change request?{' '}
        <a href="#/prompt-lab" onClick={() => sessionStorage.setItem('mc.open-assignment', mission.id)}>Open this mission in Prompt Lab</a>.
      </p>
    </div>
  );
}

function AddItem({ label, onAdd }: { label: string; onAdd: (text: string) => void }) {
  const [draft, setDraft] = useState('');
  const add = () => { if (draft.trim()) { onAdd(draft.trim()); setDraft(''); } };
  return (
    <div className="row add">
      <input className="grow" type="text" aria-label={label} placeholder="Add your own" maxLength={2000} value={draft}
        onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } }} />
      <button className="btn small" onClick={add} disabled={!draft.trim()}>Add</button>
    </div>
  );
}

// Model, estimate and cap are shown before anything is sent. Nothing here runs on its own.
function AnalysisStrip({ mission, onChanged }: { mission: Assignment; onChanged: () => void }) {
  const { data: info } = useData(() => get<SettingsInfo>('/settings'));
  const { data: runs, reload } = useData(() => get<Analysis[]>(`/assignments/${mission.id}/analyses`), [mission.id]);
  const { data: estimates } = useData(() => get<{ model: AnalysisModelId; lowUsd: number; highUsd: number }[]>(`/assignments/${mission.id}/analysis-estimate`), [mission.id]);
  const [model, setModel] = useState<AnalysisModelId | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const chosen = model ?? info?.settings.defaultModel ?? 'claude-sonnet-5-5';
  const last = runs?.[0];

  const other = info?.models.find((m) => m.id !== chosen);

  async function run(mode: 'prepass' | 'llm', withModel: AnalysisModelId = chosen) {
    setBusy(mode);
    setError(null);
    try {
      await api('POST', `/assignments/${mission.id}/analyse`, mode === 'llm' ? { mode, model: withModel } : { mode });
      reload();
      onChanged();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="panel analysis-strip" aria-label="Analysis">
      <h2 className="step">Analyse</h2>
      <div className="row">
        <button className="btn" disabled={!!busy} onClick={() => run('prepass')}>{busy === 'prepass' ? 'Running…' : 'Run pre-pass (free)'}</button>
        <label className="row model-pick">
          <span className="muted">Model</span>
          <select aria-label="Model for analysis" value={chosen} onChange={(e) => setModel(e.target.value as AnalysisModelId)}>
            {info?.models.map((m) => {
              const e = estimates?.find((x) => x.model === m.id);
              return <option key={m.id} value={m.id}>{m.label}{e ? ` · est. ${usd(e.lowUsd)} to ${usd(e.highUsd)}` : ''}</option>;
            })}
          </select>
        </label>
        <button className="btn primary" disabled={!!busy || !info?.llmConfigured} onClick={() => run('llm')}>{busy === 'llm' ? 'Analysing…' : 'Analyse with model'}</button>
      </div>
      <p className="muted small">
        {info?.llmConfigured
          ? `One call, capped at ${usd(info.settings.capUsd)}. The estimate uses list prices dated ${info.pricesAsOf}.`
          : 'No API key is configured, so only the pre-pass is available. Start Mission Control with ANTHROPIC_API_KEY set to enable model analysis.'}
      </p>
      <ErrorNote error={error} />
      {last && (
        <p className={last.status === 'ok' ? 'muted' : 'error'} aria-live="polite" data-testid="last-analysis">
          {last.status === 'ok'
            ? `Last run: ${last.kind === 'prepass' ? 'pre-pass' : last.model}, ${last.added} recommendation${last.added === 1 ? '' : 's'} added${last.usage ? `, ${last.usage.inputTokens.toLocaleString()} tokens in and ${last.usage.outputTokens.toLocaleString()} out reported by the API (${last.costUsd !== null ? usd(last.costUsd) : 'cost unknown'}, computed from list prices)` : ''}.`
            : `Last run failed and added nothing: ${last.error} It was not retried.`}
        </p>
      )}
      {/* A failed model run is never retried automatically. The other model is offered as one explicit, paid click. */}
      {last?.status === 'failed' && last.kind === 'llm' && info?.llmConfigured && other && (
        <button className="btn small" disabled={!!busy} onClick={() => { setModel(other.id); run('llm', other.id); }}>Try once with {other.label} instead</button>
      )}
    </section>
  );
}

function ScopeDecisions({ mission, onChanged }: { mission: Assignment; onChanged: () => void }) {
  const { data: requests, reload } = useData(() => get<ScopeRequest[]>(`/assignments/${mission.id}/scope-requests`), [mission.id, mission.updatedAt]);
  const [error, setError] = useState<string | null>(null);
  if (!requests || requests.length === 0) return null;
  const decide = (requestId: string, decision: 'approved' | 'declined') =>
    api('POST', `/scope-requests/${requestId}/decide`, { decision }).then(() => { reload(); onChanged(); }, (e: Error) => setError(e.message));
  return (
    <section className="panel" aria-label="Scope decisions">
      <h3>Scope-change requests</h3>
      <ul className="items">
        {requests.map((r) => (
          <li key={r.id}>
            <span><strong>{r.description}</strong><br /><span className="muted">{r.reason}</span></span>
            <span className={`badge ${r.status === 'approved' ? 'ok' : r.status === 'declined' ? 'bad' : 'planned'}`}>{r.origin === 'hook' && r.status === 'open' ? 'Blocked by a hook · awaiting decision' : r.status === 'open' ? 'Awaiting decision' : r.status === 'approved' ? 'Approved' : 'Declined'}</span>
            {r.status === 'open' && (
              <>
                <button className="btn small" aria-label={`Approve request: ${r.description}`} onClick={() => decide(r.id, 'approved')}>Approve</button>
                <button className="btn small" aria-label={`Decline request: ${r.description}`} onClick={() => decide(r.id, 'declined')}>Decline</button>
              </>
            )}
          </li>
        ))}
      </ul>
      <ErrorNote error={error} />
    </section>
  );
}

// The team is whatever the factory returns for the stored mission. Nodes for specialists appear
// on the orb only because the factory produced them.
function TeamStep({ mission }: { mission: Assignment }) {
  const { data: agents } = useData(() => get<Agent[]>('/agents'));
  const { data: team, error } = useData(() => get<Team>(`/assignments/${mission.id}/team`), [mission.id, mission.updatedAt]);
  const topology = useMemo(() => buildTopology(agents ?? [], team?.specialists ?? []), [agents, team]);
  const [, setMissionId] = useMissionId();
  if (!team) return <ErrorNote error={error} />;
  const members = new Set([...team.permanent.map((p) => p.agentId), ...team.specialists.map((s) => s.id)]);
  const base = `/api/assignments/${mission.id}/team`;

  return (
    <section className="panel team-step" aria-label="Team">
      <h2 className="step">Team</h2>
      {members.size === 0 ? <p className="muted">No team yet. A team forms from the tasks you have accepted.</p> : (
        <div className="constellation">
          <Orb topology={topology} highlight={members} showFields={false} agentsLabel="Agents" onNode={(n) => { setMissionId(mission.id); go(`agent/${n.id}`); }} />
          <div data-testid="mission-team">
            <h3>Standing agents · {team.permanent.length}</h3>
            <ul className="tight" aria-label="Standing agents on this mission">{team.permanent.map((p) => <li key={p.agentId}><strong>{p.title}</strong>: {p.reason}</li>)}</ul>
            <h3>Temporary specialists · {team.specialists.length} of at most {team.maxAgents}</h3>
            <ul className="tight" aria-label="Specialists on this mission">
              {team.specialists.map((s) => <li key={s.id}><strong>{s.role}</strong>: {s.justification}</li>)}
              {team.specialists.length === 0 && <li className="muted">None needed.</li>}
            </ul>
            {team.declined.length > 0 && (<><h3>Not created</h3><ul className="tight" aria-label="Specialists not created for this mission">{team.declined.map((d) => <li key={d.role}><strong>{d.role}</strong>: {d.reason}</li>)}</ul></>)}
            {team.uncovered.length > 0 && (<><h3>Tasks with no agent</h3><ul className="tight" aria-label="Uncovered tasks">{team.uncovered.map((t) => <li key={t}>{t}</li>)}</ul><p className="muted small">No template covers these. <a href="#/agent-hq" onClick={() => setMissionId(mission.id)}>Resolve them in Agent HQ</a>.</p></>)}
          </div>
        </div>
      )}
      <h2 className="step">Export</h2>
      <div className="row">
        <a className="btn primary" href={`${base}/deployment.md?download`}>Deployment instructions</a>
        <a className="btn" href={`${base}/manifest.json?download`}>Team manifest</a>
        <a className="btn" href={`/api/assignments/${mission.id}/export.md?download`}>Mission as Markdown</a>
      </div>
      <p className="muted small">{team.note}</p>
    </section>
  );
}
