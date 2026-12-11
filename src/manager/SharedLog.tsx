// The shared log: filtered by stage, author, recipient and kind, with open blockers and unread entries
// one click away. Entries are append-only; the Director posts, resolves and reopens here, agents only
// through their credential. How each entry came in (interim file, Director, managed or manual) is shown.
import { useState, type FormEvent } from 'react';
import type { ManagedWorkflow, NoteKind, NoteView } from '../../shared/schemas.ts';
import { NOTE_KINDS, RESOLVABLE_KINDS } from '../../shared/schemas.ts';
import { api, get } from '../api.ts';
import { ErrorNote, Field, Menu, Pager, useData, usePage, when } from '../ui.tsx';
import { Frame, plural } from '../workspace.tsx';
import { closeMenu, kindLabel, WorkflowTabs } from './common.tsx';

const VIA: Record<NoteView['via'], string> = { 'interim-log': 'imported from the interim log, author unverified', director: 'posted by the Director', managed: 'posted from a managed session', manual: 'posted from a manual session' };

export function SharedLog({ wf }: { wf: ManagedWorkflow }) {
  const [filter, setFilter] = useState({ stage: '', author: '', to: '', kind: '', open: false, unread: false, mentions: false });
  const query = new URLSearchParams({ limit: '500' });
  for (const [k, v] of Object.entries(filter)) if (v) query.set(k, v === true ? '1' : String(v));
  const { data: notes, error: loadError, reload } = useData(() => get<NoteView[]>(`/workflows/${wf.id}/notes?${query}`), [wf.id, query.toString()]);
  const newest = [...(notes ?? [])].sort((a, b) => b.seq - a.seq);
  const pager = usePage(newest, 5);
  const unread = (notes ?? []).filter((n) => n.unread).length;
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof filter, v: string | boolean) => { setFilter({ ...filter, [k]: v }); pager.setPage(0); };
  const who = ['DIRECTOR', ...wf.owners.map((o) => o.key)];

  async function post(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget; // React clears currentTarget once the handler awaits
    const f = new FormData(form);
    const opt = (k: string) => ((f.get(k) as string).trim() || undefined);
    try {
      await api('POST', `/workflows/${wf.id}/notes`, { kind: f.get('kind'), to: f.get('to'), task: opt('task'), evidence: opt('evidence'), message: f.get('message') });
      setError(null); form.reset(); closeMenu(form); reload();
    } catch (err) { setError((err as Error).message); }
  }
  const markRead = () => api('POST', `/workflows/${wf.id}/notes/read`, { upTo: Math.max(0, ...(notes ?? []).map((n) => n.seq)) }).then(reload, (e: Error) => setError(e.message));

  return (
    <Frame title="Shared log" eyebrow={`${wf.title} · shared log`} label="Shared log inspector" back={{ to: ['workflow', wf.id], label: 'Board' }}
      foot={(
        <>
          <Menu label="Post as the Director">
            <form onSubmit={post} aria-label="Post to the shared log">
              <div className="row">
                <Field label="Kind"><select name="kind" defaultValue="update">{NOTE_KINDS.filter((k) => k !== 'correction').map((k) => <option key={k} value={k}>{kindLabel(k)}</option>)}</select></Field>
                <Field label="To"><select name="to" defaultValue="ALL">{['ALL', ...wf.owners.map((o) => o.key)].map((k) => <option key={k} value={k}>{k}</option>)}</select></Field>
              </div>
              <Field label="Task" hint="Optional, such as A1.03."><input type="text" name="task" maxLength={6} /></Field>
              <Field label="Evidence" hint="Optional: a file, commit or test run, relative to the project."><input type="text" name="evidence" maxLength={500} /></Field>
              <Field label="Message"><textarea name="message" required rows={3} maxLength={3000} /></Field>
              <button className="btn primary" type="submit">Post</button>
            </form>
          </Menu>
          <button type="button" className="btn" onClick={markRead} disabled={unread === 0}>{unread ? `Mark ${unread} read` : 'All read'}</button>
          <a className="btn" href={`/api/workflows/${wf.id}/export/shared-log.md`} download>Export</a>
        </>
      )}>
      <WorkflowTabs id={wf.id} current="log" />
      <div className="row filters" role="group" aria-label="Filters">
        <select aria-label="Stage" value={filter.stage} onChange={(e) => set('stage', e.target.value)}>
          <option value="">Every stage</option>
          {['PROJECT', ...wf.stages.map((s) => s.key)].map((k) => <option key={k} value={k}>{k}</option>)}
        </select>
        <select aria-label="Author" value={filter.author} onChange={(e) => set('author', e.target.value)}>
          <option value="">Any author</option>
          {who.map((k) => <option key={k} value={k}>{k}</option>)}
        </select>
        <select aria-label="Recipient" value={filter.to} onChange={(e) => set('to', e.target.value)}>
          <option value="">Any recipient</option>
          {['ALL', ...who].map((k) => <option key={k} value={k}>{k}</option>)}
        </select>
        <select aria-label="Kind" value={filter.kind} onChange={(e) => set('kind', e.target.value)}>
          <option value="">Any kind</option>
          {NOTE_KINDS.map((k) => <option key={k} value={k}>{kindLabel(k)}</option>)}
        </select>
      </div>
      <ul className="chips tabs" aria-label="Quick filters">
        <li><button type="button" aria-pressed={filter.open} onClick={() => set('open', !filter.open)}>Open items</button></li>
        <li><button type="button" aria-pressed={filter.unread} onClick={() => set('unread', !filter.unread)}>Unread{unread && !filter.unread ? ` · ${unread}` : ''}</button></li>
        <li><button type="button" aria-pressed={filter.mentions} onClick={() => set('mentions', !filter.mentions)}>Addressed to me</button></li>
      </ul>
      <ErrorNote error={loadError ?? error} />
      <p className="muted small" aria-live="polite">{notes ? `${plural(newest.length, 'entry', 'entries')}, newest first` : 'Loading…'}</p>
      <ol className="notes" aria-label="Entries">
        {pager.shown.map((n) => <Entry key={n.id} wf={wf} note={n} reload={reload} onError={setError} />)}
      </ol>
      <Pager {...pager} label="log page" />
    </Frame>
  );
}

function Entry({ wf, note: n, reload, onError }: { wf: ManagedWorkflow; note: NoteView; reload: () => void; onError: (e: string | null) => void }) {
  async function resolve(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    try {
      await api('POST', `/workflows/${wf.id}/notes/${n.id}/resolve`, { state: n.resolution === 'open' ? 'resolved' : 'open', reason: f.get('reason') });
      onError(null); closeMenu(form); reload();
    } catch (err) { onError((err as Error).message); }
  }
  return (
    <li>
      <article className={`note${n.unread ? ' unread' : ''}`} aria-label={`Entry ${n.seq}: ${kindLabel(n.kind as NoteKind)} from ${n.author}`}>
        <p className="eyebrow">
          #{n.seq} · {kindLabel(n.kind as NoteKind)} · {n.author} → {n.recipient} · {n.stageKey}{n.taskKey ? ` · ${n.taskKey}` : ''}
          {n.unread && <> · <span className="badge user">unread</span></>}
          {n.resolution && <> · <span className={`badge ${n.resolution === 'open' ? 'bad' : 'ok'}`}>{n.resolution}</span></>}
        </p>
        <p className="note-body">{n.body}</p>
        <p className="muted small">{when(n.at)} · {VIA[n.via]}{n.evidence ? <> · evidence <span className="mono">{n.evidence}</span></> : ''}{n.refId ? ' · refers to an earlier entry' : ''}{n.resolutionReason ? ` · ${n.resolution} by ${n.resolutionBy}: ${n.resolutionReason}` : ''}</p>
        {n.resolution && RESOLVABLE_KINDS.includes(n.kind as NoteKind) && (
          <Menu label={n.resolution === 'open' ? `Resolve #${n.seq}` : `Reopen #${n.seq}`}>
            <form onSubmit={resolve} aria-label={`${n.resolution === 'open' ? 'Resolve' : 'Reopen'} entry ${n.seq}`}>
              <Field label="Reason"><input type="text" name="reason" required maxLength={1000} /></Field>
              <button className="btn primary" type="submit">{n.resolution === 'open' ? 'Resolve' : 'Reopen'}</button>
            </form>
          </Menu>
        )}
      </article>
    </li>
  );
}
