// The program's own inspector: what is in it, what is waiting, the rule-based recommendations for the ticked items,
// and the form for a planned item. The panel that follows the address decides which of them is open.
import { useEffect, useState, type FormEvent } from 'react';
import { NODE_KINDS, type ProgramNode, type Recommendation } from '../../shared/schemas.ts';
import { api } from '../api.ts';
import { go, href } from '../route.ts';
import { ErrorNote, Field, Pager, usePage, when } from '../ui.tsx';
import { Frame, plural, useWorkspace } from '../workspace.tsx';
import { KIND_LABEL } from './Sheet.tsx';

const STATUS_BADGE = { draft: 'planned', planned: 'planned', approved: 'user', implemented: 'ok', rejected: 'bad' } as const;
export const PROPOSAL_LABEL = { draft: 'Proposed', planned: 'Workflow ready', approved: 'Approved', implemented: 'Implemented', rejected: 'Rejected' } as const;

export function Overview({ view }: { view: string }) {
  const { project, program } = useWorkspace();
  const g = program.graph;
  const count = (k: ProgramNode['kind']) => g?.nodes.filter((n) => n.kind === k && n.present && n.origin === 'scan').length ?? 0;
  const status = (s: ProgramNode['status']) => g?.nodes.filter((n) => n.kind !== 'module' && n.status === s && n.present).length ?? 0;
  const planned = g?.nodes.filter((n) => n.origin === 'user').length ?? 0;
  const open = program.proposals.filter((p) => p.status !== 'rejected');
  const pager = usePage(open, 4);
  return (
    <Frame title={project?.name ?? 'Program'} eyebrow="Program map" label="Program inspector" back={null}
      foot={(
        <>
          <a className="btn primary" href={href('program', view, 'analysis')}>{program.selected.length ? `Analyse ${program.selected.length} ticked` : 'Analyse the program'}</a>
          <a className="btn" href={href('program', 'flow', 'new')}>New proposal</a>
          <a className="btn" href={href('program', view, 'node')}>Add a planned item</a>
        </>
      )}>
      <ErrorNote error={program.error} />
      {!g ? <p className="muted" role="status">Reading the program…</p> : (
        <>
          <dl className="facts" aria-label="Program counts">
            <dt>Found in source</dt><dd>{plural(count('module'), 'module')} · {plural(count('ui'), 'screen')} · {plural(count('service'), 'service')} · {plural(count('function'), 'function')}</dd>
            {g.nodes.some((n) => n.kind === 'external') && <><dt>Other programs</dt><dd>{g.nodes.filter((n) => n.kind === 'external').map((n) => n.name).join(', ')}</dd></>}
            <dt>Status</dt><dd>{status('verified')} verified · {status('untested')} untested · {planned} planned</dd>
            <dt>Last check</dt><dd>{program.checked ? `${program.checked.read} read, ${program.checked.reused} reused${program.checked.removed ? `, ${program.checked.removed} gone` : ''}` : 'not yet'} · {when(g.scannedAt)}{g.head ? ` · ${g.head}` : ''}</dd>
          </dl>
          {g.truncated && <p className="alert small" role="status">The program has more source files than a scan reads, so some are not here.</p>}
          <p className="row"><button type="button" className="btn small" disabled={program.busy} onClick={program.refresh}>{program.busy ? 'Checking…' : 'Check for changes'}</button>{g.nodes.length === 0 && <span className="muted small">Nothing found: no source file this scan reads.</span>}</p>
        </>
      )}
      <h3>Proposals · {open.length}</h3>
      {open.length === 0 ? <p className="muted small">None. A proposal changes nothing until you approve its workflow.</p> : (
        <ul className="rows" aria-label="Proposals">
          {pager.shown.map((p) => <li key={p.id}><a href={href('program', 'flow', p.id)}><span>{p.title}</span><small><span className={`badge ${STATUS_BADGE[p.status]}`}>{PROPOSAL_LABEL[p.status]}</span></small><span aria-hidden="true">›</span></a></li>)}
        </ul>
      )}
      <Pager {...pager} label="proposal page" />
    </Frame>
  );
}

export function Recommendations({ view }: { view: string }) {
  const { project, program } = useWorkspace();
  const [found, setFound] = useState<{ recommendations: (Recommendation & { proposalId: string | null })[]; omitted: Record<string, number> } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const keys = program.selected.join('|');
  const pager = usePage(found?.recommendations ?? [], 3);
  useEffect(() => {
    if (!project) return;
    setFound(null);
    api<typeof found>('POST', `/projects/${project.id}/program/analyse`, { keys: program.selected }).then(setFound, (e: Error) => setError(e.message));
  }, [project?.id, keys, program.proposals.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const propose = (r: Recommendation) => api<{ id: string }>('POST', `/projects/${project!.id}/proposals`, { kind: r.suggested, title: r.title, rationale: '', targets: r.targetKeys, origin: 'mission-control', evidence: [r.evidence], basis: r.id })
    .then(async (p) => { await program.reload(); go('program', 'flow', p.id); }, (e: Error) => setError(e.message));
  const omitted = Object.values(found?.omitted ?? {}).reduce((a, b) => a + b, 0);

  return (
    <Frame title="Recommendations" eyebrow={program.selected.length ? `For ${plural(program.selected.length, 'ticked item')}` : 'For the whole program'} label="Recommendations" back={{ to: ['program', view], label: 'Program' }}
      foot={program.selected.length ? <button type="button" className="btn" onClick={program.clear}>Untick all</button> : undefined}>
      <ErrorNote error={error} />
      {!found ? <p className="muted" role="status">Reading the program…</p> : found.recommendations.length === 0 ? <p className="muted">Nothing matched any rule{program.selected.length ? ' for the ticked items' : ''}.</p> : (
        <>
          {pager.shown.map((r) => (
            <article key={r.id} className="decision" aria-label={r.title}>
              <p className="eyebrow">Candidate · {r.category.replace('-', ' ')} · rule {r.rule}</p>
              <p><strong>{r.title}</strong></p>
              <p className="muted small clamp">{r.evidence}</p>
              <div className="row">
                {r.proposalId ? <a className="btn small" href={href('program', 'flow', r.proposalId)}>Open its proposal</a> : <button type="button" className="btn small primary" onClick={() => propose(r)}>Propose a {r.suggested}</button>}
                <button type="button" className="btn small" onClick={() => { const n = program.byKey.get(r.targetKeys[0]); if (n) go('program', view, n.id); }}>Open {r.targetKeys.length > 1 ? 'the first' : 'it'}</button>
              </div>
            </article>
          ))}
          <Pager {...pager} label="recommendation page" total={found.recommendations.length} />
          {omitted > 0 && <p className="muted small">{omitted} more of the same kinds are not shown. Tick fewer items to narrow them.</p>}
        </>
      )}
    </Frame>
  );
}

export function PlannedForm({ view }: { view: string }) {
  const { project, program } = useWorkspace();
  const [error, setError] = useState<string | null>(null);
  const [kind, setKind] = useState('module');
  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    try {
      const made = await api<ProgramNode>('POST', `/projects/${project!.id}/program/nodes`, {
        name: f.get('name'), kind: f.get('kind'), module: f.get('module') || '', purpose: f.get('purpose') || '', files: String(f.get('files') || '').split('\n').map((l) => l.trim()).filter(Boolean),
        link: f.get('link') || '', interfaces: String(f.get('interfaces') || '').split('\n').map((l) => l.trim()).filter(Boolean).map((l) => { const [direction, format, note = '', status = 'assumed'] = l.split('|').map((x) => x.trim()); return { direction, format, note, status: status || 'assumed' }; }),
      });
      await program.reload();
      go('program', view, made.id);
    } catch (err) { setError((err as Error).message); }
  }
  return (
    <Frame title="Add a planned item" eyebrow="Program map" label="Planned item" back={{ to: ['program', view], label: 'Program' }}>
      <form onSubmit={create} aria-label="New planned item">
        <p className="muted small">{kind === 'external' ? 'Another program this one exchanges files with. It is not scanned.' : 'Something that does not exist yet. It is kept as planned until work on it is done and checked.'}</p>
        <Field label="Name"><input type="text" name="name" required maxLength={160} /></Field>
        <Field label="Kind"><select name="kind" value={kind} onChange={(e) => setKind(e.target.value)}>{NODE_KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}</select></Field>
        <Field label="What it is for"><textarea name="purpose" rows={2} maxLength={2000} /></Field>
        {kind === 'external' ? (
          <>
            <Field label="Where it is" hint="Its address, for the record."><input type="text" name="link" maxLength={500} placeholder="https://" /></Field>
            <Field label="What it takes in and gives out" hint="One per line, from its side: receive (it takes in), send (it gives out) or both | format | note | assumed or verified. Leave empty if you do not know yet."><textarea name="interfaces" rows={3} className="mono" /></Field>
          </>
        ) : <Field label="Files it will live in" hint="One per line. Optional."><textarea name="files" rows={2} className="mono" /></Field>}
        <ErrorNote error={error} />
        <button className="btn primary" type="submit">Add as planned</button>
      </form>
    </Frame>
  );
}
