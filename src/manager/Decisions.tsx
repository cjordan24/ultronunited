// What waits on the Director: gates, claims to verify, open items addressed to the Director or to all,
// and the durable notifications. A notification says what the records say; a session finishing is never
// shown as a stage result, and a desktop delivery is never shown as seen.
import { useState } from 'react';
import type { ManagedWorkflow, NoteView, Notification, NotificationKind } from '../../shared/schemas.ts';
import { api, get } from '../api.ts';
import { ErrorNote, Pager, useData, usePage, when } from '../ui.tsx';
import { Frame } from '../workspace.tsx';
import { kindLabel, wfHref, WorkflowTabs } from './common.tsx';

const KIND: Record<NotificationKind, string> = {
  permission: 'Permission refused', session_finished: 'Session finished', session_stopped: 'Session stopped', stage_partial: 'Stage partial',
  stage_blocked: 'Stage blocked', stage_completion: 'Stage ready for completion approval', stage_check_failed: 'Completion check failed',
};
const DESKTOP: Record<Notification['desktop']['state'], string> = { 'not-sent': 'not sent to the desktop', 'handed-to-os': 'handed to macOS (not proof anyone saw it)', failed: 'desktop delivery failed; this record stays' };

export function Decisions({ wf, reload }: { wf: ManagedWorkflow; reload: () => void }) {
  const { data: open } = useData(() => get<NoteView[]>(`/workflows/${wf.id}/notes?open=1&limit=500`), [wf.id, wf.updatedAt]);
  const { data: notes, error: loadError, reload: reloadNotes } = useData(() => get<Notification[]>(`/notifications?workflowId=${wf.id}&limit=200`), [wf.id, wf.updatedAt]);
  const { data: settings, reload: reloadSettings, setData: setSettings } = useData(() => get<{ desktop: boolean }>('/notification-settings'));
  const [all, setAll] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const byStage = new Map(wf.stages.map((s) => [s.key, s]));
  const waiting = [
    ...wf.stages.filter((s) => s.status === 'awaiting_approval').map((s) => ({ key: `c-${s.id}`, to: wfHref(wf.id, 'stage', s.id), title: `${s.key}: approve or reopen its completion`, note: s.reportPath || 'no report recorded' })),
    ...wf.stages.filter((s) => s.status === 'pending' && !s.gates.some((g) => g.kind === 'start' && !g.revokedAt) && s.dependsOn.every((k) => byStage.get(k)?.status === 'complete'))
      .map((s) => ({ key: `s-${s.id}`, to: wfHref(wf.id, 'stage', s.id), title: `${s.key}: its start can be approved`, note: s.dependsOn.length ? `after ${s.dependsOn.join(', ')}` : 'no prerequisite' })),
    ...wf.stages.flatMap((s) => s.tasks.filter((t) => t.status === 'ready_for_verification').map((t) => ({ key: `t-${t.id}`, to: wfHref(wf.id, 'stage', s.id), title: `${t.key}: claimed, verify or reopen`, note: t.evidence || 'no evidence given' }))),
    ...(open ?? []).filter((n) => n.resolution === 'open' && ['DIRECTOR', 'ALL'].includes(n.recipient))
      .map((n) => ({ key: `n-${n.id}`, to: wfHref(wf.id, 'log'), title: `#${n.seq} ${kindLabel(n.kind)} from ${n.author}`, note: n.body.slice(0, 80) })),
  ];
  const decisions = usePage(waiting, 5);
  const shown = (notes ?? []).filter((n) => all || !n.acknowledgedAt);
  const alerts = usePage(shown, 3);

  const mark = (n: Notification, what: 'read' | 'acknowledge') => api('POST', `/notifications/${n.id}/${what}`).then(() => { setError(null); reloadNotes(); reload(); }, (e: Error) => setError(e.message));
  // The box follows the click at once; the stored setting is read back, so a refused change shows as unchanged.
  const desktop = (on: boolean) => { setSettings({ desktop: on }); api('PATCH', '/notification-settings', { desktop: on }).then(() => { setError(null); reloadSettings(); }, (e: Error) => { setError(e.message); reloadSettings(); }); };

  return (
    <Frame title="Decisions" eyebrow={`${wf.title} · waiting on you`} label="Decisions inspector" back={{ to: ['workflow', wf.id], label: 'Board' }}>
      <WorkflowTabs id={wf.id} current="decisions" />
      <h3>Waiting on you · {waiting.length}</h3>
      <ul className="rows" aria-label="Waiting on you">
        {decisions.shown.map((w) => <li key={w.key}><a href={w.to}><span>{w.title}</span><small>{w.note}</small><span aria-hidden="true">›</span></a></li>)}
        {waiting.length === 0 && <li className="muted">Nothing is waiting.</li>}
      </ul>
      <Pager {...decisions} label="decision page" />
      <h3>Notifications · {(notes ?? []).filter((n) => !n.readAt).length} unread</h3>
      <ErrorNote error={loadError ?? error} />
      <ol className="notes" aria-label="Notifications">
        {alerts.shown.map((n) => (
          <li key={n.id}>
            <article className={`note${n.readAt ? '' : ' unread'}`} aria-label={`${KIND[n.kind]}: ${n.title}`}>
              <p className="eyebrow">{KIND[n.kind]} · {n.stageKey}{n.ownerKey ? ` (${n.ownerKey})` : ''}{n.stageRevision ? ` · revision ${n.stageRevision}` : ''}{!n.readAt && <> · <span className="badge user">unread</span></>}{n.acknowledgedAt && <> · <span className="badge ok">acknowledged</span></>}</p>
              <p><strong>{n.title}</strong></p>
              <p className="note-body small">{n.body}</p>
              {n.details.checks && n.details.checks.length > 0 && (
                <ul className="tight small" aria-label="Checks">{n.details.checks.map((c) => <li key={c.label}><span className={`badge ${c.ok ? 'ok' : 'bad'}`}>{c.ok ? 'Passes' : 'Fails'}</span> {c.label}: {c.detail}</li>)}</ul>
              )}
              <p className="muted small">{when(n.at)} · {DESKTOP[n.desktop.state]}{n.desktop.state === 'failed' && n.desktop.detail ? ` (${n.desktop.detail})` : ''}</p>
              <div className="row">
                {!n.readAt && <button type="button" className="btn small" onClick={() => mark(n, 'read')}>Mark read</button>}
                {!n.acknowledgedAt && <button type="button" className="btn small" onClick={() => mark(n, 'acknowledge')}>Acknowledge</button>}
                {n.stageId && <a className="btn small" href={wfHref(wf.id, 'stage', n.stageId)}>Open {n.stageKey}</a>}
              </div>
            </article>
          </li>
        ))}
        {notes && shown.length === 0 && <li className="muted">{all ? 'No notifications yet.' : 'Nothing unacknowledged.'}</li>}
      </ol>
      <Pager {...alerts} label="notification page" />
      <label className="check small"><input type="checkbox" checked={all} onChange={(e) => { setAll(e.target.checked); alerts.setPage(0); }} /> Show acknowledged notifications</label>
      {settings && (
        <label className="check small">
          <input type="checkbox" checked={settings.desktop} onChange={(e) => desktop(e.target.checked)} /> Also hand notifications to macOS. Each attempt is recorded as handed over or failed, never as seen; the record here always stays.
        </label>
      )}
    </Frame>
  );
}
