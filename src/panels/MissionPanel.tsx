// The primary workflow, in one inspector: prompt → review and team → export. These are states of
// one flow; each replaces the last in the same frame. It drives the same endpoints as before and
// adds no rules of its own. A recommendation joins the mission only through its Accept button, a
// model is called only from its own consent step, and copying or exporting starts nothing.
import { useState, type CSSProperties, type ReactNode } from 'react';
import { RESOURCE_PROFILE_DEFS } from '../../shared/features.ts';
import {
  ASSIGNMENT_SECTIONS, type Analysis, type AnalysisModelId, type Assignment, type AssignmentItem, type ScopeRequest, type SectionKey,
} from '../../shared/schemas.ts';
import { api, get } from '../api.ts';
import { fieldOf, type FieldKey } from '../orb/topology.ts';
import { usd, type SettingsInfo } from '../pages/Analysis.tsx';
import { EnforcementStep } from '../pages/Enforcement.tsx';
import { Editor } from '../pages/PromptLab.tsx';
import { RunStep } from '../pages/Runs.tsx';
import { SessionLaunch } from '../pages/Sessions.tsx';
import { go, href } from '../route.ts';
import { ErrorNote, Menu, Pager, Rows, useData, usePage } from '../ui.tsx';
import { acceptedOf, Frame, pendingOf, plural, useWorkspace } from '../workspace.tsx';

// How the fourteen stored sections gather into six groups. Presentation only.
const GROUPS: { key: string; label: string; field: FieldKey; sections: SectionKey[] }[] = [
  { key: 'objectives', label: 'Objectives', field: 'plan', sections: ['explicitObjectives', 'impliedRequirements', 'assumptions'] },
  { key: 'tasks', label: 'Tasks', field: 'build', sections: ['tasks', 'dependencies', 'affectedAreas', 'relevantFiles'] },
  { key: 'constraints', label: 'Constraints', field: 'govern', sections: ['exclusions', 'protectedFunctionality'] },
  { key: 'approvals', label: 'Approvals', field: 'govern', sections: ['approvalConditions'] },
  { key: 'agents', label: 'Agent requirements', field: 'build', sections: ['requiredSpecialists'] },
  { key: 'verification', label: 'Verification', field: 'verify', sections: ['testingStrategy', 'acceptanceCriteria', 'visualEvidence'] },
];
const sectionLabel = (key: SectionKey) => ASSIGNMENT_SECTIONS.find((s) => s.key === key)!.label;
const hue = (key: FieldKey) => `rgb(${fieldOf(key).rgb.join(' ')})`;
const STEPS = [['prompt', 'Prompt'], ['review', 'Review & team'], ['export', 'Export']] as const;
type Step = (typeof STEPS)[number][0];
const STEP_OF: Record<string, Step> = { prompt: 'prompt', read: 'prompt', analyse: 'prompt', review: 'review', team: 'review', scope: 'review', edit: 'review', export: 'export', preview: 'export', run: 'export' };

export const objectiveOf = (a: Assignment) => a.structure.intent.trim() || a.originalPrompt.trim().split('\n')[0];

// What still stands between a mission and a clean export. Each line is a count of stored records.
export function unresolvedOf(mission: Assignment, open: number, uncovered: number): string[] {
  const pending = pendingOf(mission);
  return [
    ...(acceptedOf(mission, 'tasks').length === 0 ? ['No task is accepted yet.'] : []),
    ...(pending ? [`${plural(pending, 'recommendation')} undecided: left out of the prompt.`] : []),
    ...(open ? [`${plural(open, 'scope decision')} pending: not part of the mission.`] : []),
    ...(uncovered ? [`${plural(uncovered, 'accepted task')} with no agent.`] : []),
  ];
}

function Steps({ at }: { at: Step }) {
  return (
    <ol className="steps" aria-label="Mission steps">
      {STEPS.map(([key, label], i) => <li key={key} aria-current={key === at ? 'step' : undefined}><span aria-hidden="true">{i + 1}</span> <span className="step-label">{label}</span></li>)}
    </ol>
  );
}

export function MissionPanel({ id, view, arg }: { id: string; view: string; arg: string }) {
  const ws = useWorkspace();
  const mission = ws.missions.find((a) => a.id === id) ?? null;
  const { data: analyses, reload: reloadAnalyses } = useData(() => get<Analysis[]>(`/assignments/${id}/analyses`).catch(() => []), [id, mission?.updatedAt]);
  const { data: requests, reload: reloadRequests } = useData(() => get<ScopeRequest[]>(`/assignments/${id}/scope-requests`).catch(() => []), [id, mission?.updatedAt]);
  const [error, setError] = useState<string | null>(null);

  if (!mission) {
    return <Frame title="Mission">{ws.ready ? <p className="muted">That mission is not stored here. Choose one in the bar above, or write a prompt below.</p> : null}</Frame>;
  }
  if (!analyses || !requests) return <Frame title={mission.title} eyebrow="Mission">{null}</Frame>;

  const started = analyses.some((a) => a.status === 'ok') || Object.values(mission.structure.sections).flat().length > 0;
  const stage = view || (started ? 'review' : 'prompt');
  const at = STEP_OF[stage] ?? 'review';
  const to = (...parts: string[]) => ['mission', id, ...parts];
  const changed = () => { ws.reload.missions(); reloadRequests(); reloadAnalyses(); };
  // Each change is one explicit action and is saved at once, on top of the latest stored structure.
  const setSection = (key: SectionKey, items: AssignmentItem[]) =>
    api('PATCH', `/assignments/${id}`, { structure: { ...mission.structure, sections: { ...mission.structure.sections, [key]: items } } })
      .then(() => { setError(null); changed(); }, (e: Error) => setError(e.message));
  const open = requests.filter((r) => r.status === 'open');
  const frame = (props: { foot?: ReactNode; back?: { to: string[]; label: string }; children: ReactNode; title?: string }) => (
    <Frame title={props.title ?? mission.title} eyebrow={<Steps at={at} />} label="Mission inspector" back={props.back} foot={props.foot} hue={hue('plan')}>
      <ErrorNote error={error} />
      {props.children}
    </Frame>
  );

  if (stage === 'read') return frame({ back: { to: to(started ? 'review' : 'prompt'), label: 'Mission' }, title: 'Original prompt', children: <><p className="muted small">Preserved verbatim · {mission.originalPrompt.length.toLocaleString()} characters · cannot be edited</p><pre className="reader" aria-label="Original prompt" tabIndex={0}>{mission.originalPrompt}</pre></> });
  if (stage === 'analyse') return <AnalyseView mission={mission} frame={frame} last={analyses[0]} onDone={() => { changed(); go(...to('review')); }} />;
  if (stage === 'prompt') return <PromptStage mission={mission} frame={frame} last={analyses[0]} onDone={() => { changed(); go(...to('review')); }} />;
  if (stage === 'team') return frame({ back: { to: to('review'), label: 'Review' }, foot: <a className="btn primary" href={href(...to('export'))}>Continue to export</a>, children: <TeamView /> });
  if (stage === 'scope') return frame({ back: { to: to('review'), label: 'Review' }, title: 'Scope', children: <ScopeList mission={mission} setSection={setSection} /> });
  if (stage === 'edit') {
    return frame({ back: { to: to('review'), label: 'Review' }, title: 'Edit mission', children: (
      <Editor key={mission.id} assignment={mission} project={ws.projects.find((p) => p.id === mission.projectId) ?? null} onSaved={changed} onDeleted={() => { ws.selectMission(''); ws.reload.missions(); go(); }} />
    ) });
  }
  if (stage === 'preview') return <PreviewView mission={mission} frame={frame} />;
  if (stage === 'run') return <RunViews mission={mission} mode={arg} frame={frame} onChanged={changed} />;
  if (stage === 'export') {
    return frame({ back: { to: to('review'), label: 'Review' }, children: <ExportBody mission={mission} open={open.length} />, foot: <ExportFoot mission={mission} /> });
  }
  return <ReviewStage mission={mission} open={open} frame={frame} setSection={setSection} onDecided={changed} />;
}

type FrameFn = (props: { foot?: ReactNode; back?: { to: string[]; label: string }; children: ReactNode; title?: string }) => React.JSX.Element;

// Step 1. The free pre-pass is the one primary action; a model is offered as a separate, explicit step.
function PromptStage({ mission, frame, last, onDone }: { mission: Assignment; frame: FrameFn; last?: Analysis; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = () => { setBusy(true); api('POST', `/assignments/${mission.id}/analyse`, { mode: 'prepass' }).then(onDone, (e: Error) => { setError(e.message); setBusy(false); }); };
  return frame({
    foot: (
      <>
        <button className="btn primary" disabled={busy} onClick={run}>{busy ? 'Running…' : 'Run pre-pass (free)'}</button>
        <Menu label="More">
          <a className="btn" href={href('mission', mission.id, 'analyse')}>Analyse with a model…</a>
          <a className="btn" href={href('mission', mission.id, 'review')}>Continue without analysis</a>
        </Menu>
      </>
    ),
    children: (
      <>
        <p className="clamp" data-testid="prompt-excerpt">{mission.originalPrompt}</p>
        <p className="muted small">Saved verbatim · {mission.originalPrompt.length.toLocaleString()} characters · <a href={href('mission', mission.id, 'read')}>Read the whole prompt</a></p>
        <p className="muted small">The pre-pass reads the prompt and the repository with fixed rules. No model, no cost.</p>
        <LastRun last={last} />
        <ErrorNote error={error} />
      </>
    ),
  });
}

function LastRun({ last }: { last?: Analysis }) {
  if (!last) return null;
  return (
    <p className={last.status === 'ok' ? 'muted small' : 'error'} aria-live="polite" data-testid="last-analysis">
      {last.status === 'ok'
        ? `Last run: ${last.kind === 'prepass' ? 'pre-pass' : last.model}, ${plural(last.added, 'recommendation')} added${last.usage ? `, ${last.usage.inputTokens.toLocaleString()} tokens in and ${last.usage.outputTokens.toLocaleString()} out reported by the API (${last.costUsd !== null ? usd(last.costUsd) : 'cost unknown'}, computed from list prices)` : ''}.`
        : `Last run failed and added nothing: ${last.error} It was not retried.`}
    </p>
  );
}

// The consent step for a paid call: model, estimate and cap are on screen before anything is sent.
function AnalyseView({ mission, frame, last, onDone }: { mission: Assignment; frame: FrameFn; last?: Analysis; onDone: () => void }) {
  const { data: info } = useData(() => get<SettingsInfo>('/settings'));
  const { data: estimates } = useData(() => get<{ model: AnalysisModelId; lowUsd: number; highUsd: number }[]>(`/assignments/${mission.id}/analysis-estimate`), [mission.id]);
  const [model, setModel] = useState<AnalysisModelId | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [failed, setFailed] = useState<Analysis | null>(null);
  const chosen = model ?? info?.settings.defaultModel ?? 'claude-sonnet-5-5';
  const estimate = estimates?.find((e) => e.model === chosen);
  const other = info?.models.find((m) => m.id !== chosen);

  async function run(withModel: AnalysisModelId) {
    setBusy(true); setError(null);
    try {
      const { analysis } = await api<{ analysis: Analysis }>('POST', `/assignments/${mission.id}/analyse`, { mode: 'llm', model: withModel });
      if (analysis.status === 'ok') onDone(); else setFailed(analysis);
    } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  }
  const shown = failed ?? (last?.kind === 'llm' ? last : undefined);

  return frame({
    back: { to: ['mission', mission.id], label: 'Mission' },
    title: 'Model analysis',
    foot: <button className="btn primary" disabled={busy || !info?.llmConfigured} onClick={() => run(chosen)}>{busy ? 'Analysing…' : 'Analyse with model'}</button>,
    children: (
      <section aria-label="Analysis">
        <label className="field"><span className="field-label">Model</span>
          <select aria-label="Model for analysis" value={chosen} onChange={(e) => setModel(e.target.value as AnalysisModelId)}>
            {info?.models.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
          </select>
        </label>
        <dl className="facts">
          <dt>Estimated cost</dt><dd>{estimate ? `${usd(estimate.lowUsd)} to ${usd(estimate.highUsd)}` : '…'}</dd>
          <dt>Spending cap</dt><dd>{info ? `${usd(info.settings.capUsd)} for this one call` : '…'}</dd>
        </dl>
        <p className="muted small">
          {info?.llmConfigured
            ? `One paid call, sent only when you press the button. The estimate uses list prices dated ${info.pricesAsOf} and undercounts input.`
            : 'No API key is configured, so only the pre-pass is available. Start Mission Control with ANTHROPIC_API_KEY set to enable model analysis.'}
        </p>
        <LastRun last={shown} />
        {/* A failed model run is never retried automatically. The other model is offered as one explicit, paid click. */}
        {shown?.status === 'failed' && info?.llmConfigured && other && <button className="btn small" disabled={busy} onClick={() => { setModel(other.id); run(other.id); }}>Try once with {other.label} instead</button>}
        <ErrorNote error={error} />
      </section>
    ),
  });
}

// Step 2. One decision on screen at a time, with how many remain; the team that the accepted work
// gives is previewed underneath and lit on the orb.
function ReviewStage({ mission, open, frame, setSection, onDecided }: { mission: Assignment; open: ScopeRequest[]; frame: FrameFn; setSection: (key: SectionKey, items: AssignmentItem[]) => Promise<void>; onDecided: () => void }) {
  const { team } = useWorkspace();
  const [at, setAt] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [group, setGroup] = useState('tasks');
  const recs = GROUPS.flatMap((g) => g.sections.flatMap((key) => (mission.structure.sections[key] ?? []).map((item, index) => ({ key, item, index, group: g })))).filter((r) => r.item.source === 'mission-control');
  const total = open.length + recs.length;
  const i = Math.min(at, Math.max(0, total - 1));
  const request = i < open.length ? open[i] : null;
  const rec = i >= open.length ? recs[i - open.length] : null;
  const decide = (requestId: string, decision: 'approved' | 'declined') =>
    api('POST', `/scope-requests/${requestId}/decide`, { decision }).then(() => { setError(null); onDecided(); }, (e: Error) => setError(e.message));
  const members = [...(team?.permanent.map((p) => ({ id: p.agentId, title: p.title, kind: 'Permanent' })) ?? []), ...(team?.specialists.map((s) => ({ id: s.id, title: s.role, kind: 'Temporary' })) ?? [])];
  const tasks = acceptedOf(mission, 'tasks').length;
  const add = () => {
    if (!draft.trim()) return;
    const key = GROUPS.find((g) => g.key === group)!.sections[0];
    setSection(key, [...(mission.structure.sections[key] ?? []), { text: draft.trim(), source: 'user' }]).then(() => setDraft(''));
  };

  return frame({
    foot: (
      <>
        <a className={`btn${total === 0 ? ' primary' : ''}`} href={href('mission', mission.id, 'export')}>Continue to export</a>
        <Menu label="More">
          <a className="btn" href={href('mission', mission.id, 'team')}>Team and uncovered work</a>
          <a className="btn" href={href('mission', mission.id, 'scope')}>Accepted and proposed scope</a>
          <a className="btn" href={href('mission', mission.id, 'edit')}>Edit, raise a scope request, or delete</a>
          <a className="btn" href={href('mission', mission.id, 'analyse')}>Analyse with a model…</a>
          <a className="btn" href={href('mission', mission.id, 'read')}>Original prompt</a>
        </Menu>
      </>
    ),
    children: (
      <>
        <p className="clamp one" title={objectiveOf(mission)}>{objectiveOf(mission)}</p>
        <p className="counts" data-testid="review-counts">
          <span>{plural(tasks, 'task')} accepted</span> · <span>{total} to decide</span> · <span>team of {members.length}</span>{team && team.uncovered.length > 0 && <> · <a href={href('mission', mission.id, 'team')}>{team.uncovered.length} uncovered</a></>}
        </p>
        <ErrorNote error={error} />
        {total === 0 ? <p className="muted">Nothing is waiting on you.</p> : (
          <section className="decision" aria-label="Decision" style={{ '--hue': hue(rec ? rec.group.field : 'govern') } as CSSProperties}>
            <p className="eyebrow">{request ? 'Scope-change request' : sectionLabel(rec!.key)} · {total} remaining</p>
            {request ? (
              <>
                <p><strong>{request.description}</strong> <span className="muted small">{request.reason}</span></p>
                <p><span className="badge planned">{request.origin === 'hook' ? 'Blocked by a hook · awaiting decision' : 'Awaiting decision'}</span></p>
              </>
            ) : (
              <>
                <p className={rec!.key === 'relevantFiles' ? 'mono' : undefined}>{rec!.item.text}</p>
                <p><span className="badge mc">Recommended</span> <span className="muted small">{rec!.group.label}{rec!.key === 'relevantFiles' ? (rec!.item.verified ? ' · found in repository' : ' · not found in repository') : ''}</span></p>
              </>
            )}
            <div className="row">
              {request ? (
                <>
                  <button className="btn primary" aria-label={`Approve request: ${request.description}`} onClick={() => decide(request.id, 'approved')}>Approve</button>
                  <button className="btn" aria-label={`Decline request: ${request.description}`} onClick={() => decide(request.id, 'declined')}>Decline</button>
                </>
              ) : (
                <>
                  <button className="btn primary" aria-label={`Accept: ${rec!.item.text}`} onClick={() => setSection(rec!.key, mission.structure.sections[rec!.key]!.map((it, j) => (j === rec!.index ? { ...it, source: 'user' } : it)))}>Accept</button>
                  <button className="btn" aria-label={`Decline: ${rec!.item.text}`} onClick={() => setSection(rec!.key, mission.structure.sections[rec!.key]!.filter((_, j) => j !== rec!.index))}>Decline</button>
                </>
              )}
              <Pager page={i} pages={total} setPage={setAt} label="decision" />
            </div>
          </section>
        )}
        <div className="row add">
          <select aria-label="Add to" value={group} onChange={(e) => setGroup(e.target.value)}>{GROUPS.map((g) => <option key={g.key} value={g.key}>{g.label}</option>)}</select>
          <input className="grow" type="text" aria-label="Add your own" placeholder="Add your own" maxLength={2000} value={draft}
            onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } }} />
          <button className="btn small" onClick={add} disabled={!draft.trim()}>Add</button>
        </div>
        {members.length === 0 ? <p className="muted small">No team yet. A team forms from the tasks you accept.</p> : (
          <ul className="chips" aria-label="Team" data-testid="mission-team">
            {members.slice(0, 4).map((m) => <li key={m.id}><a href={href('agent', m.id)} title={`${m.kind} agent`}><span aria-hidden="true">{m.kind === 'Temporary' ? '◇' : '●'}</span> {m.title}</a></li>)}
            {members.length > 4 && <li><a href={href('mission', mission.id, 'team')} aria-label={`${members.length - 4} more team members`}>+{members.length - 4} more</a></li>}
          </ul>
        )}
      </>
    ),
  });
}

// Everything in the mission, a page at a time, with what is yours and what is only proposed told apart.
function ScopeList({ mission, setSection }: { mission: Assignment; setSection: (key: SectionKey, items: AssignmentItem[]) => Promise<void> }) {
  const [show, setShow] = useState<'all' | 'user' | 'mission-control'>('all');
  const rows = GROUPS.flatMap((g) => g.sections.flatMap((key) => (mission.structure.sections[key] ?? []).map((item, index) => ({ key, item, index })))).filter((r) => show === 'all' || r.item.source === show);
  const pager = usePage(rows, 5);
  return (
    <>
      <select aria-label="Show" value={show} onChange={(e) => { setShow(e.target.value as typeof show); pager.setPage(0); }}>
        <option value="all">Everything ({Object.values(mission.structure.sections).flat().length})</option>
        <option value="user">Yours: in the mission</option>
        <option value="mission-control">Recommended: not in the mission</option>
      </select>
      <ul className="items" aria-label="Scope items">
        {pager.shown.map(({ key, item, index }) => (
          <li key={`${key}-${index}`}>
            <span><span className={key === 'relevantFiles' ? 'mono' : undefined}>{item.text}</span><br /><small className="muted">{sectionLabel(key)}{item.scopeRequestId ? ' · added by an approved scope request' : ''}{key === 'relevantFiles' ? (item.verified ? ' · found in repository' : ' · not found in repository') : ''}</small></span>
            {item.source === 'user' ? <span className="badge user">Yours</span> : (
              <>
                <span className="badge mc">Recommended</span>
                <button className="btn small" aria-label={`Accept: ${item.text}`} onClick={() => setSection(key, mission.structure.sections[key]!.map((it, j) => (j === index ? { ...it, source: 'user' } : it)))}>Accept</button>
                <button className="btn small" aria-label={`Decline: ${item.text}`} onClick={() => setSection(key, mission.structure.sections[key]!.filter((_, j) => j !== index))}>Decline</button>
              </>
            )}
          </li>
        ))}
        {rows.length === 0 && <li className="muted">Nothing here.</li>}
      </ul>
      <Pager {...pager} label="scope page" />
    </>
  );
}

// The team is whatever the factory returns for the stored mission. Used by the mission flow and by
// the Design & Build field, so there is one team view and one orb.
export function TeamView() {
  const { mission, team, reload } = useWorkspace();
  const { data: info } = useData(() => get<SettingsInfo>('/settings'));
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const members = [
    ...(team?.permanent.map((p) => ({ id: p.agentId, title: p.title, kind: 'Permanent', why: p.reason, removable: false })) ?? []),
    ...(team?.specialists.map((s) => ({ id: s.id, title: s.role, kind: s.origin === 'model' ? 'Temporary · defined by the model' : 'Temporary · from a template', why: s.justification, removable: s.origin === 'model' })) ?? []),
  ];
  const pager = usePage(members, 4);
  if (!mission) return <p className="muted">Select a mission to see its team.</p>;
  if (!team) return null;

  async function askModel() {
    setBusy(true); setError(null);
    try {
      const { analysis } = await api<{ analysis: Analysis }>('POST', `/assignments/${mission!.id}/team/specialist`, {});
      setStatus(analysis.status === 'ok'
        ? `Specialist added. The API reported ${analysis.usage?.inputTokens.toLocaleString()} tokens in and ${analysis.usage?.outputTokens.toLocaleString()} out (${analysis.costUsd !== null ? usd(analysis.costUsd) : 'cost unknown'}).`
        : `No specialist was added: ${analysis.error}`);
      reload.team();
    } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  }

  return (
    <div data-testid="team">
      <p className="counts"><span>{team.permanent.length} permanent</span> · <span>{team.specialists.length} of at most {team.maxAgents} temporary</span> · <span>{team.uncovered.length} uncovered</span></p>
      {members.length === 0 && <p className="muted">No team yet. A team forms from the tasks you have accepted.</p>}
      <ul className="members" aria-label="Team members">
        {pager.shown.map((m) => (
          <li key={m.id}>
            <a href={href('agent', m.id)} title={m.why}><strong>{m.title}</strong> <small>{m.kind}</small><span className="clamp">{m.why}</span></a>
            {m.removable && <button className="btn small danger" onClick={() => api('DELETE', `/assignments/${mission.id}/team/specialist/${m.id}`).then(reload.team, (e: Error) => setError(e.message))}>Remove specialist</button>}
          </li>
        ))}
      </ul>
      <Pager {...pager} label="team page" />
      {team.uncovered.length > 0 && (
        <section aria-label="Uncovered work">
          <h3>Tasks with no agent · {team.uncovered.length}</h3>
          <ul className="tight small" aria-label="Uncovered tasks">{team.uncovered.slice(0, 3).map((t) => <li key={t}>{t}</li>)}{team.uncovered.length > 3 && <li className="muted">and {team.uncovered.length - 3} more, listed in the export</li>}</ul>
          <div className="row">
            <button className="btn small" disabled={busy || !info?.llmConfigured} onClick={askModel}>{busy ? 'Asking…' : 'Ask the model for a specialist'}</button>
            <span className="muted small grow">{info?.llmConfigured
              ? `One paid call to ${info.models.find((m) => m.id === info.settings.defaultModel)?.label}, capped at ${usd(info.settings.capUsd)}.`
              : 'Needs ANTHROPIC_API_KEY. Without it, assign these tasks yourself.'}</span>
          </div>
        </section>
      )}
      {team.declined.length > 0 && (
        <details className="more"><summary>Specialists not created · {team.declined.length}</summary>
          <ul className="tight small" aria-label="Specialists not created">{team.declined.map((d) => <li key={d.role}><strong>{d.role}</strong>: {d.reason}</li>)}</ul>
        </details>
      )}
      <p className="muted small" aria-live="polite">{status ?? team.note}</p>
      <ErrorNote error={error} />
    </div>
  );
}

// Step 3. One coherent prompt to copy; every separate file stays one menu away. Copying reads
// stored records and writes to the clipboard: it installs and launches nothing.
export function ExportBody({ mission, open }: { mission: Assignment; open: number }) {
  const { team } = useWorkspace();
  const reasons = unresolvedOf(mission, open, team?.uncovered.length ?? 0);
  return (
    <section aria-label="Export">
      <p>{reasons.length === 0 ? <span className="badge ok">✓ Ready</span> : <span className="badge planned">! Not ready</span>} <span className="muted small">{reasons.length === 0 ? 'Accepted tasks all have an agent and nothing is undecided.' : 'You can still copy: only accepted work is included, and what is open is named.'}</span></p>
      {reasons.length > 0 && <ul className="tight small" aria-label="Unresolved">{reasons.map((r) => <li key={r}>{r}</li>)}</ul>}
      <p className="muted small">One prompt: the original prompt, accepted scope, team, rules, approval conditions and how to work. Agent files are supplied separately, under Downloads.</p>
    </section>
  );
}

export function ExportFoot({ mission, run = true }: { mission: Assignment; run?: boolean }) {
  const { team } = useWorkspace();
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const base = `/api/assignments/${mission.id}`;
  async function copy() {
    setStatus(null); setError(null);
    try {
      const text = await get<string>(`/assignments/${mission.id}/claude-prompt.md`);
      await navigator.clipboard.writeText(text);
      setStatus(`Copied ${text.length.toLocaleString()} characters. Nothing was installed or launched.`);
    } catch (err) {
      setError(`Not copied: ${(err as Error).message} Open the preview and copy it by hand.`);
    }
  }
  return (
    <>
      <button className="btn primary" onClick={copy}>Copy Claude Code prompt</button>
      <Menu label="Downloads">
        <a className="btn" href={href('mission', mission.id, 'preview')}>Preview the prompt</a>
        <a className="btn" href={`${base}/claude-prompt.md?download`}>Claude Code prompt (.md)</a>
        <a className="btn" href={`${base}/team/deployment.md?download`}>Deployment instructions</a>
        <a className="btn" href={`${base}/team/manifest.json?download`}>Team manifest</a>
        <a className="btn" href={`${base}/export.md?download`}>Mission as Markdown</a>
        <a className="btn" href={`${base}/export.json?download`}>Mission as JSON</a>
        {team?.permanent.map((p) => <a key={p.agentId} className="btn" href={`/api/agents/${p.agentId}.md?download`}>Agent file: {p.agentId}.md</a>)}
        {team?.specialists.map((s) => <a key={s.id} className="btn" href={`${base}/team/agents/${s.id}.md?download`}>Agent file: {s.id}.md</a>)}
        <a className="btn" href="/api/agents/manifest.json?download">Agent library manifest</a>
      </Menu>
      {run && <a className="btn" href={href('mission', mission.id, 'run')}>Run in Mission Control</a>}
      <p className={error ? 'error' : 'muted small'} role="status" data-testid="copy-status">{error ?? status}</p>
    </>
  );
}

function PreviewView({ mission, frame }: { mission: Assignment; frame: FrameFn }) {
  const { data: text, error } = useData(() => get<string>(`/assignments/${mission.id}/claude-prompt.md`), [mission.id, mission.updatedAt]);
  return frame({ back: { to: ['mission', mission.id, 'export'], label: 'Export' }, title: 'Prompt preview', foot: <ExportFoot mission={mission} run={false} />, children: <><ErrorNote error={error} /><pre className="reader" aria-label="Claude Code prompt" tabIndex={0}>{text}</pre></> });
}

// Running inside Mission Control is the secondary path. Opening these views starts nothing: each
// start is its own form, with its plan, limits and confirmation, exactly as before.
function RunViews({ mission, mode, frame, onChanged }: { mission: Assignment; mode: string; frame: FrameFn; onChanged: () => void }) {
  const [installChanges, setInstallChanges] = useState(0); // an install or uninstall changes what a launch needs, but not the mission
  const back = { to: ['mission', mission.id, mode ? 'run' : 'export'], label: mode ? 'Run' : 'Export' };
  if (mode === 'session') {
    return frame({ back, title: 'One session', children: (
      <>
        <EnforcementStep mission={mission} onChanged={() => { setInstallChanges((n) => n + 1); onChanged(); }} />
        <SessionLaunch mission={mission} refreshKey={installChanges} onChanged={onChanged} />
      </>
    ) });
  }
  if (mode === 'orchestrated') return frame({ back, title: 'Orchestrated run', children: <RunStep mission={mission} onChanged={onChanged} /> });
  return frame({ back, title: 'Run in Mission Control', children: (
    <>
      <p className="muted small">Optional. Nothing starts from this screen: each choice shows its plan, limits and a confirmation first.</p>
      <Rows label="How to run this mission" rows={[
        { href: href('mission', mission.id, 'run', 'session'), title: 'One session', note: 'in the project folder, under this mission\'s hooks' },
        { href: href('mission', mission.id, 'run', 'orchestrated'), title: 'Orchestrated run', note: 'one worktree and branch per implementing agent' },
        { href: href('field', 'verify'), title: 'Sessions, runs and results', note: 'stored records' },
      ]} />
      <p className="muted small">Resource profile: {RESOURCE_PROFILE_DEFS.find((p) => p.key === mission.structure.resourceProfile)!.label}. Change it under <a href={href('field', 'govern')}>Govern</a>.</p>
    </>
  ) });
}
