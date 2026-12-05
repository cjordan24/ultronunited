// The editable sheet for one module, function, screen or service. What the scan found is shown read-only with its source named;
// what the user writes is stored beside it and survives every refresh. Proposing a change here creates a proposal and nothing else.
import { useEffect, useState } from 'react';
import { ExchangeInterface, NODE_STATUSES, PRIORITIES, type ProgramNode } from '../../shared/schemas.ts';
import { api, get } from '../api.ts';
import { fieldOf } from '../orb/topology.ts';
import { go } from '../route.ts';
import { ErrorNote, Field, Menu } from '../ui.tsx';
import { Frame, plural, useWorkspace } from '../workspace.tsx';
import { fieldOfModule, moduleName } from './model.ts';

export const KIND_LABEL = { module: 'Module', function: 'Function', ui: 'Screen', service: 'Service', external: 'External program' } as const;
export const STATUS_LABEL = { verified: 'Verified', untested: 'Untested', planned: 'Planned' } as const;
// One interface a line: direction | format | note | assumed or verified. What an external program takes in and gives out, as far as is known.
const interfaceText = (xs: ProgramNode['interfaces']) => xs.map((i) => [i.direction, i.format, i.note, i.status].join(' | ')).join('\n');
function parseInterfaces(text: string): { ok: ProgramNode['interfaces']; bad: string[] } {
  const ok: ProgramNode['interfaces'] = [];
  const bad: string[] = [];
  for (const line of text.split('\n').map((l) => l.trim()).filter(Boolean)) {
    const [direction, format, note = '', status = 'assumed'] = line.split('|').map((x) => x.trim());
    const parsed = ExchangeInterface.safeParse({ direction, format, note, status: status || 'assumed' });
    if (parsed.success) ok.push(parsed.data); else bad.push(line);
  }
  return { ok, bad };
}
const lines = (text: string) => text.split('\n').map((l) => l.trim()).filter(Boolean);

export function StatusBadge({ node }: { node: ProgramNode }) {
  return (
    <>
      <span className={`badge ${node.status === 'verified' ? 'ok' : node.status === 'planned' ? 'user' : 'planned'}`}>{node.status === 'verified' ? '✓ ' : node.status === 'planned' ? '+ ' : ''}{STATUS_LABEL[node.status]}</span>
      {!node.present && <span className="badge bad">Not found in the source</span>}
    </>
  );
}

const List = ({ label, items, empty }: { label: string; items: string[]; empty?: string }) => (
  <div>
    <h3>{label}{items.length ? ` · ${items.length}` : ''}</h3>
    {items.length ? <ul className="tight mono small">{items.slice(0, 10).map((i) => <li key={i}>{i}</li>)}{items.length > 10 && <li className="muted">+{items.length - 10} more</li>}</ul> : <p className="muted small">{empty ?? 'None found.'}</p>}
  </div>
);

const pct = (v: number) => String(Math.round(v * 1000) / 10);
const regionDraft = (n: ProgramNode) => ({ rx: n.region ? pct(n.region.x) : '', ry: n.region ? pct(n.region.y) : '', rw: n.region ? pct(n.region.w) : '', rh: n.region ? pct(n.region.h) : '' });

// The pinned area, cut from the newest stored picture of its screen, so the sheet shows what it is about.
function PinCrop({ node }: { node: ProgramNode }) {
  const { program } = useWorkspace();
  const r = node.region!;
  const shot = program.screens?.screens.find((s) => s.name === r.screen)?.latest;
  if (!shot) return <p className="muted small">No stored picture of {r.screen}.</p>;
  const ratio = (r.w * shot.width) / (r.h * shot.height);
  return (
    <div className="pin-crop" role="img" aria-label={`The pinned area of ${r.screen}`} style={{
      aspectRatio: String(ratio), width: `min(100%, ${Math.round(ratio * 110)}px)`, backgroundImage: `url(/api/screenshots/${shot.id}/image.png)`,
      backgroundSize: `${100 / r.w}% ${100 / r.h}%`, backgroundPosition: `${r.w >= 1 ? 0 : (r.x / (1 - r.w)) * 100}% ${r.h >= 1 ? 0 : (r.y / (1 - r.h)) * 100}%`,
    }} />
  );
}

export function NodeSheet({ node, view }: { node: ProgramNode; view: string }) {
  const { program, project } = useWorkspace();
  const mine = node.origin === 'user';
  const [draft, setDraft] = useState({ name: node.name, purpose: node.purpose, desired: node.desired, priority: node.priority, issues: node.issues.filter((i) => i.source === 'user').map((i) => i.text).join('\n'), improvements: node.improvements.join('\n'), files: node.files.join('\n'), link: node.link, interfaces: interfaceText(node.interfaces), ...regionDraft(node) });
  const [candidates, setCandidates] = useState<{ file: string; why: string }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [evidence, setEvidence] = useState('');
  const set = (k: keyof typeof draft) => (e: { target: { value: string } }) => { setDraft({ ...draft, [k]: e.target.value }); setSaved(false); };
  const pin = !!node.region;
  useEffect(() => { if (pin) get<{ file: string; why: string }[]>(`/program/nodes/${node.id}/candidates`).then(setCandidates, () => setCandidates([])); }, [node.id, node.updatedAt, pin]);
  const num = (v: string) => Number(v) / 100;
  const regionNow = node.region ? { screen: node.region.screen, x: num(draft.rx), y: num(draft.ry), w: num(draft.rw), h: num(draft.rh) } : null;
  const regionDirty = !!node.region && (draft.rx !== regionDraft(node).rx || draft.ry !== regionDraft(node).ry || draft.rw !== regionDraft(node).rw || draft.rh !== regionDraft(node).rh);
  const dirty = draft.purpose !== node.purpose || draft.desired !== node.desired || draft.priority !== node.priority || draft.issues !== node.issues.filter((i) => i.source === 'user').map((i) => i.text).join('\n')
    || draft.improvements !== node.improvements.join('\n') || draft.link !== node.link || draft.interfaces !== interfaceText(node.interfaces) || regionDirty || (mine && (draft.name !== node.name || draft.files !== node.files.join('\n')));
  const field = fieldOf(fieldOfModule(node.kind === 'module' ? node.name : (program.byKey.get(node.module)?.name ?? '')));

  const patch = (body: Record<string, unknown>) => api('PATCH', `/program/nodes/${node.id}`, body).then(() => { setError(null); return program.reload(); }, (e: Error) => setError(e.message));
  const external = node.kind === 'external';
  const wrote = parseInterfaces(draft.interfaces);
  const save = () => (external && wrote.bad.length ? Promise.resolve(setError(`Not understood: "${wrote.bad[0]}". Write: receive, send or both | format | note | assumed or verified.`)) : patch({
    ...(external ? { link: draft.link, interfaces: wrote.ok } : {}),
    ...(regionDirty && regionNow ? { region: regionNow } : {}),
    purpose: draft.purpose, desired: draft.desired, priority: draft.priority, issues: lines(draft.issues), improvements: lines(draft.improvements),
    ...(mine ? { name: draft.name, ...(external ? {} : { files: lines(draft.files) }) } : {}),
  }).then(() => setSaved(true)));
  // Proposing a change selects this node and opens the proposal form. Nothing is created until the form is submitted.
  const propose = (kind: string) => { if (!program.selected.includes(node.key)) { program.clear(); program.toggle(node.key); } go('program', 'flow', 'new', kind); };
  const moduleNode = program.byKey.get(node.module);
  const move = (key: string) => { const n = program.byKey.get(key); if (n) go('program', view, n.id); };

  return (
    <Frame title={moduleName(node)} eyebrow={pin ? `Pin on ${node.region!.screen} · ${project?.name ?? ''}` : `${KIND_LABEL[node.kind]} · ${project?.name ?? ''}`} label={`${moduleName(node)} sheet`} back={{ to: ['program', view], label: 'Program' }} hue={`rgb(${field.rgb.join(' ')})`}
      foot={(
        <>
          <button type="button" className="btn primary" disabled={!dirty} onClick={save}>Save sheet</button>
          <Menu label="Propose change">
            <button type="button" className="btn" onClick={() => propose('improve')} disabled={node.status === 'planned' || external}>Improve this</button>
            <button type="button" className="btn" onClick={() => propose('add')} disabled={external}>{node.status === 'planned' ? 'Plan the work to add it' : 'Add something connected to it'}</button>
            <button type="button" className="btn" onClick={() => propose('replace')} disabled={node.status === 'planned' || external}>Replace this</button>
            <button type="button" className="btn" onClick={() => propose('remove')} disabled={node.status === 'planned' || external}>Remove this</button>
            <button type="button" className="btn" onClick={() => propose('consolidate')} disabled={external}>Consolidate with the ticked items ({program.selected.length})</button>
            <button type="button" className="btn" onClick={() => propose('connect')}>{external ? 'Connect it to the ticked items' : 'Exchange files with an external program'}</button>
          </Menu>
          {saved && <span role="status" className="muted small">Saved</span>}
          <ErrorNote error={error} />
        </>
      )}>
      <p className="row" style={{ gap: '0.3rem' }}><StatusBadge node={node} /><span className="badge planned">{plural(node.files.length, 'file')}{node.lines ? ` · ${node.lines} lines` : ''}</span>{mine && <span className="badge user">Yours</span>}</p>
      {node.status === 'verified' && <p className="small" aria-label="Evidence"><strong>Evidence.</strong> {node.evidence}</p>}
      {node.status === 'untested' && node.evidence && <p className="small muted">{node.evidence}</p>}

      {pin && <PinCrop node={node} />}
      {mine && <Field label="Name"><input type="text" value={draft.name} maxLength={160} onChange={set('name')} /></Field>}
      {external && (
        <>
          <Field label="Where it is" hint="Its address. Mission Control does not open it, sign in to it or read it."><input type="text" value={draft.link} maxLength={500} onChange={set('link')} /></Field>
          <Field label="What it takes in and gives out" hint="One per line, from its side: receive (it takes in), send (it gives out) or both | format | note | assumed or verified. Verified means a real exported file was read and the written one imported back.">
            <textarea rows={3} className="mono" value={draft.interfaces} onChange={set('interfaces')} />
          </Field>
          {wrote.ok.some((i) => i.status !== 'verified') && <p className="small"><span className="badge planned">Assumed</span> {wrote.ok.filter((i) => i.status !== 'verified').length} of {wrote.ok.length} not confirmed from a real file.</p>}
        </>
      )}
      <Field label="Purpose" hint={external ? 'What it is, in your words.' : pin ? 'What this part of the screen is for.' : node.derivedPurpose ? `From the source: ${node.derivedPurpose}` : 'The source states no purpose. Write what this is for.'}>
        <textarea rows={2} value={draft.purpose} maxLength={2000} placeholder={node.derivedPurpose ? 'Left empty, the source’s own words stand.' : ''} onChange={set('purpose')} />
      </Field>
      <Field label="Desired change"><textarea rows={2} value={draft.desired} maxLength={2000} onChange={set('desired')} /></Field>
      <div className="row add">
        <Field label="Priority"><select value={draft.priority} onChange={set('priority')}>{PRIORITIES.map((p) => <option key={p} value={p}>{p || 'Not set'}</option>)}</select></Field>
      </div>
      <Field label="Known issues" hint="One per line."><textarea rows={2} value={draft.issues} onChange={set('issues')} /></Field>
      {node.issues.filter((i) => i.source === 'record').map((i) => <p key={i.text} className="small"><span className="badge bad">Known-bug record</span> {i.text}</p>)}
      <Field label="Proposed improvements" hint="One per line. These stay here until you propose a change."><textarea rows={2} value={draft.improvements} onChange={set('improvements')} /></Field>

      {pin && (
        <>
          <Field label="Files behind it" hint="One per line. Without files the workflow has nothing to change, so choose them before proposing.">
            <textarea rows={2} className="mono" value={draft.files} onChange={set('files')} />
          </Field>
          {candidates.length > 0 && (
            <div aria-label="Candidate files">
              <p className="muted small">Candidates, from the words in the name and the desired change. Check each before using it.</p>
              {candidates.map((c) => <p key={c.file} className="row small"><button type="button" className="btn small" onClick={() => { setDraft({ ...draft, files: [...lines(draft.files), c.file].join('\n') }); setSaved(false); }}>Add {c.file}</button><span className="muted">{c.why}</span></p>)}
            </div>
          )}
          <details className="more">
            <summary>Place on the screen</summary>
            <div className="row two">
              {(['rx', 'ry', 'rw', 'rh'] as const).map((k, i) => <Field key={k} label={['Left %', 'Top %', 'Width %', 'Height %'][i]}><input type="number" min={0} max={100} step={0.5} value={draft[k]} onChange={set(k)} /></Field>)}
            </div>
          </details>
        </>
      )}

      <details className="more">
        <summary>{external ? 'Connections' : pin ? 'Connections and tests' : `Files, ${node.kind === 'service' ? 'routes' : node.kind === 'ui' ? 'controls' : 'connections'} and tests`}</summary>
        {external || pin ? null : mine ? <Field label="Files" hint="Where it will live, one per line."><textarea rows={2} className="mono" value={draft.files} onChange={set('files')} /></Field> : <List label="Files" items={node.files} />}
        {node.kind === 'ui' && !pin && <List label="Controls found by pattern" items={node.surface} empty="No labelled control was found. Controls built from computed text are not seen." />}
        {node.kind === 'service' && <List label={node.surface.some((s) => /^[A-Z]+ \//.test(s)) ? 'Routes' : 'Exports'} items={node.surface} />}
        <List label={node.kind === 'module' ? 'Depends on' : 'Imports from'} items={node.dependsOn.map((k) => (node.kind === 'module' ? (program.byKey.get(k) ? moduleName(program.byKey.get(k)!) : k) : k))} />
        <List label="Used by" items={node.usedBy.map((k) => (node.kind === 'module' ? (program.byKey.get(k) ? moduleName(program.byKey.get(k)!) : k) : k))} />
        {node.kind === 'module' && <div className="row">{[...node.dependsOn, ...node.usedBy].slice(0, 6).map((k) => <button key={k} type="button" className="btn small" onClick={() => move(k)}>{moduleName(program.byKey.get(k) ?? { name: k })}</button>)}</div>}
        <List label="Tests" items={node.tests.map((t) => `${t.file} (${t.by === 'import' ? 'imports it' : 'name matches'})`)} empty="No test file imports this or shares its name." />
        {moduleNode && node.kind !== 'module' && <p className="small"><button type="button" className="btn small" onClick={() => go('program', view, moduleNode.id)}>In {moduleName(moduleNode)}</button></p>}
      </details>

      {node.status !== 'planned' && node.status !== 'verified' && (
        <details className="more">
          <summary>Mark verified</summary>
          <Field label="What shows it works" hint="A test run or a check you made. Without it, it stays untested."><input type="text" value={evidence} maxLength={500} onChange={(e) => setEvidence(e.target.value)} /></Field>
          <button type="button" className="btn" disabled={!evidence.trim()} onClick={() => patch({ status: 'verified', evidence }).then(() => setEvidence(''))}>Mark verified</button>
        </details>
      )}
      {node.status === 'verified' && <p><button type="button" className="btn small" onClick={() => patch({ status: NODE_STATUSES[1] })}>Mark untested again</button></p>}
      {mine && <p><button type="button" className="btn small danger" onClick={() => api('DELETE', `/program/nodes/${node.id}`).then(() => { go('program', view); return program.reload(); }, (e: Error) => setError(e.message))}>{pin ? 'Delete this pin' : 'Delete this planned item'}</button></p>}
    </Frame>
  );
}
