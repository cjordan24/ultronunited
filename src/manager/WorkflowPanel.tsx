// The task manager (M4): a workflow's board, its stages, the shared log, the Director's decisions, its
// owners and its handoffs, as states of the one inspector. Every count and status is read from stored
// records; a claim is shown as a claim until the Director verifies it. Every action here is the
// Director's own. Agents act only through their credential (`mc-agent`), never through this interface.
import { useState, type FormEvent } from 'react';
import type { AgentCredential, ManagedWorkflow, StageAssignment } from '../../shared/schemas.ts';
import { api, get } from '../api.ts';
import { href } from '../route.ts';
import { Empty, ErrorNote, Field, Menu, Pager, useData, usePage, when } from '../ui.tsx';
import { Frame, plural, useWorkspace } from '../workspace.tsx';
import { ACTIVE_UNIT, counts, Facts, modelText, StageBadge, unitsOf, useWorkflow, useWorkflows, wfHref, WorkflowTabs, type WorkflowRoute } from './common.tsx';
import { Decisions } from './Decisions.tsx';
import { HandoffReader, ImportPanel } from './Exports.tsx';
import { SharedLog } from './SharedLog.tsx';
import { AssignStage, LaunchStage, StagePanel } from './StagePanel.tsx';

export function WorkflowPanel({ route }: { route: WorkflowRoute }) {
  const { project } = useWorkspace();
  if (!project) {
    return <Frame title="Task manager" eyebrow="Task manager" label="Task manager inspector"><p className="muted">Choose a project in the header. A workflow belongs to one project.</p></Frame>;
  }
  if (!route.id || route.id === 'new') return route.view === 'import' || route.id === 'new' ? <ImportPanel workflowId={null} /> : <WorkflowList />;
  return <WorkflowView key={route.id} route={route} />;
}

function WorkflowList() {
  const { project } = useWorkspace();
  const { data: list, error } = useWorkflows(project!.id);
  return (
    <Frame title="Task manager" eyebrow={`${project!.name} · task manager`} label="Task manager inspector"
      foot={<a className="btn primary" href={href('workflow', 'new', 'import')}>Import checklists</a>}>
      <ErrorNote error={error} />
      {list && list.length === 0 && <Empty title="No workflow in this project">Import a set of owner checklists and the shared log to start one. You see a preview first, and nothing is stored until you confirm it.</Empty>}
      {list && list.length > 0 && (
        <ul className="rows" aria-label="Workflows">
          {list.map((w) => <li key={w.id}><a href={wfHref(w.id)}><span>{w.title}</span><small>{counts(w)} · template {w.template} r{w.templateRevision}</small><span aria-hidden="true">›</span></a></li>)}
        </ul>
      )}
    </Frame>
  );
}

function WorkflowView({ route }: { route: WorkflowRoute }) {
  const { data: wf, error, reload } = useWorkflow(route.id);
  if (!wf) return <Frame title="Task manager" eyebrow="Task manager" label="Task manager inspector">{error ? <ErrorNote error={error} /> : <p className="muted">Loading the workflow…</p>}</Frame>;
  const stage = wf.stages.find((s) => s.id === route.arg);
  switch (route.view) {
    case 'stage': return stage ? <StagePanel key={stage.id} wf={wf} stage={stage} reload={reload} /> : <Missing wf={wf} />;
    case 'assign': return stage ? <AssignStage key={stage.id} wf={wf} stage={stage} reload={reload} /> : <Missing wf={wf} />;
    case 'launch': return stage ? <LaunchStage key={stage.id} wf={wf} stage={stage} reload={reload} /> : <Missing wf={wf} />;
    case 'owner': return wf.owners.some((o) => o.key === route.arg) ? <OwnerPanel key={route.arg} wf={wf} ownerKey={route.arg} /> : <Missing wf={wf} />;
    case 'log': return <SharedLog wf={wf} />;
    case 'decisions': return <Decisions wf={wf} reload={reload} />;
    case 'handoff': return <HandoffReader wf={wf} stageId={route.arg} />;
    case 'import': return <ImportPanel workflowId={wf.id} />;
    default: return <Board wf={wf} />;
  }
}

const Missing = ({ wf }: { wf: ManagedWorkflow }) => (
  <Frame title={wf.title} eyebrow="Task manager" label="Task manager inspector" back={{ to: ['workflow', wf.id], label: 'Board' }}>
    <p className="muted">That stage or owner is not part of this workflow.</p>
  </Frame>
);

// The current stage assignment of every stage, read once per change of the workflow.
export function useAssignments(wf: ManagedWorkflow) {
  return useData(async () => {
    const all = await Promise.all(wf.stages.map((s) => get<StageAssignment[]>(`/stages/${s.id}/assignments`)));
    return new Map(wf.stages.map((s, i) => [s.id, all[i].find((a) => a.current) ?? null]));
  }, [wf.id, wf.updatedAt]);
}

function Board({ wf }: { wf: ManagedWorkflow }) {
  const { project, runs } = useWorkspace();
  const { data: assigned } = useAssignments(wf);
  const pager = usePage(wf.stages, 6);
  const claimed = wf.counts.claimed;
  const live = wf.stages.filter((s) => unitsOf(runs, s.id).some((u) => ACTIVE_UNIT.includes(u.status)));
  const decisions = wf.stages.filter((s) => s.status === 'awaiting_approval').length + claimed;
  return (
    <Frame title={wf.title} eyebrow={`${project?.name ?? ''} · task manager`} label="Task manager inspector"
      foot={(
        <>
          <a className="btn primary" href={wfHref(wf.id, 'decisions')}>{decisions ? `Decide ${plural(decisions, 'item')}` : 'Decisions'}</a>
          <Menu label="Export">
            {wf.owners.map((o) => <a key={o.key} className="btn" href={`/api/workflows/${wf.id}/export/checklist/${o.key}.md`} download>Checklist {o.key} (Markdown)</a>)}
            <a className="btn" href={`/api/workflows/${wf.id}/export/shared-log.md`} download>Shared log (Markdown)</a>
            <a className="btn" href={wfHref(wf.id, 'handoff')}>Final handoff</a>
            <a className="btn" href={wfHref(wf.id, 'import')}>Import again (preview first)</a>
          </Menu>
        </>
      )}>
      <WorkflowTabs id={wf.id} current="" />
      <Facts label="Workflow progress" rows={[
        ['Verified', `${wf.counts.verified} of ${plural(wf.counts.total, 'task')}${wf.counts.deferred ? ` · ${wf.counts.deferred} deferred, counted apart` : ''}`],
        ['Claimed', claimed ? `${plural(claimed, 'task')} awaiting your verification` : 'none'],
        ['Blocked', wf.counts.blocked ? plural(wf.counts.blocked, 'task') : 'none'],
        ['Running', live.length ? live.map((s) => s.key).join(', ') : 'no stage unit is running'],
      ]} />
      <h3>Stages</h3>
      <ul className="rows stages" aria-label="Stages">
        {pager.shown.map((s) => {
          const unit = unitsOf(runs, s.id)[0] ?? null;
          const a = assigned?.get(s.id) ?? null;
          const running = unit && ACTIVE_UNIT.includes(unit.status);
          return (
            <li key={s.id}>
              <a href={wfHref(wf.id, 'stage', s.id)} aria-label={`${s.key} ${s.title}: ${s.status.replace('_', ' ')}, ${counts(s)}`}>
                <span className="rowtext">
                  <strong>{s.key}</strong> {s.title}
                  <small className="block">
                    Owner {s.ownerKey} · {counts(s)}{s.counts.claimed ? ` · ${s.counts.claimed} claimed` : ''}{s.counts.blocked ? ` · ${s.counts.blocked} blocked` : ''}
                    {' · '}{modelText(unit, a)}
                    {unit ? ` · ${unit.branch}` : ''}
                    {running ? ' · session running' : ''}
                    {s.resetSafe ? ' · reset safe' : ''}
                  </small>
                </span>
                <StageBadge status={s.status} />
              </a>
            </li>
          );
        })}
      </ul>
      <Pager {...pager} label="stage page" />
      <h3>Owners</h3>
      <ul className="chips tabs" aria-label="Owners">
        {wf.owners.map((o) => <li key={o.key}><a href={wfHref(wf.id, 'owner', o.key)}>{o.key} · {o.title}</a></li>)}
      </ul>
    </Frame>
  );
}

// One owner: their stages, their model preference, and the credentials the Director issued to them.
function OwnerPanel({ wf, ownerKey }: { wf: ManagedWorkflow; ownerKey: string }) {
  const owner = wf.owners.find((o) => o.key === ownerKey)!;
  const stages = wf.stages.filter((s) => s.ownerKey === ownerKey);
  const tasks = wf.stages.flatMap((s) => s.tasks).filter((t) => (t.assigneeKey ?? wf.stages.find((s) => s.id === t.stageId)?.ownerKey) === ownerKey);
  const { data: creds, error: credError, reload } = useData(() => get<AgentCredential[]>(`/workflows/${wf.id}/credentials`), [wf.id]);
  const mine = (creds ?? []).filter((c) => c.ownerKey === ownerKey);
  const [token, setToken] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function issue(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget; // React clears currentTarget once the handler awaits
    const f = new FormData(form);
    try {
      const made = await api<{ token: string }>('POST', `/workflows/${wf.id}/credentials`, { owner: ownerKey, label: f.get('label'), mode: 'manual', expiresInHours: Number(f.get('hours')) });
      setToken(made.token); setError(null); form.reset(); reload();
    } catch (err) { setError((err as Error).message); }
  }
  const revoke = (id: string) => api('POST', `/credentials/${id}/revoke`, { reason: 'Revoked by the Director.' }).then(() => { setError(null); reload(); }, (e: Error) => setError(e.message));

  return (
    <Frame title={`${owner.key} · ${owner.title}`} eyebrow={`${wf.title} · owner`} label="Owner inspector" back={{ to: ['workflow', wf.id], label: 'Board' }}>
      <Facts label="Owner" rows={[
        ['Checklist', `${owner.sourceFile} (${owner.editor || 'no editor named'})`],
        ['Preferred model', owner.preferredModel ? `${owner.preferredModel} · a preference, applied only when you assign it` : 'none stated'],
        ['Checklist branch', owner.branch || 'none stated'],
        ['Tasks', `${tasks.filter((t) => t.status === 'verified').length} of ${plural(tasks.length, 'task')} verified · ${tasks.filter((t) => t.status === 'ready_for_verification').length} claimed · ${tasks.filter((t) => t.status === 'blocked').length} blocked`],
      ]} />
      <ul className="rows" aria-label={`${owner.key}'s stages`}>
        {stages.map((s) => <li key={s.id}><a href={wfHref(wf.id, 'stage', s.id)}><span><strong>{s.key}</strong> {s.title}</span><small>{counts(s)}</small><StageBadge status={s.status} /></a></li>)}
      </ul>
      <h3>Credentials</h3>
      <p className="muted small">A managed credential is issued by Launch and lives only in that session's environment. A manual one is for a session you start yourself; its token is shown once and never stored.</p>
      <ErrorNote error={credError ?? error} />
      <ul className="tight small" aria-label={`${owner.key}'s credentials`}>
        {mine.map((c) => (
          <li key={c.id}>
            <strong>{c.label}</strong> · {c.mode} · issued {when(c.createdAt)} · {c.revokedAt ? `revoked ${when(c.revokedAt)}${c.revokedReason ? `: ${c.revokedReason}` : ''}` : `expires ${when(c.expiresAt)}`}{c.lastUsedAt ? ` · last used ${when(c.lastUsedAt)}` : ' · never used'}
            {!c.revokedAt && <> <button type="button" className="btn small" onClick={() => revoke(c.id)} aria-label={`Revoke ${c.label}`}>Revoke</button></>}
          </li>
        ))}
        {creds && mine.length === 0 && <li className="muted">None issued.</li>}
      </ul>
      {token && (
        <div className="decision" role="status">
          <p className="eyebrow">Shown once</p>
          <Field label="Token for the session's environment, as MC_AGENT_TOKEN" hint="Copy it now. Mission Control keeps only its hash and cannot show it again."><input type="text" readOnly className="mono" value={token} onFocus={(e) => e.currentTarget.select()} /></Field>
          <button type="button" className="btn small" onClick={() => setToken(null)}>Done, hide it</button>
        </div>
      )}
      <details className="more">
        <summary>Issue a manual credential</summary>
        <form onSubmit={issue} aria-label={`Issue a manual credential for ${owner.key}`}>
          <Field label="Who holds it" hint="For example: Agent A, Claude Desktop."><input type="text" name="label" required maxLength={120} /></Field>
          <Field label="Expires after (hours)"><input type="number" name="hours" min={1} max={720} defaultValue={24} required /></Field>
          <button className="btn" type="submit">Issue credential</button>
        </form>
      </details>
    </Frame>
  );
}
