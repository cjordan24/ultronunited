// The screen map: the program as it looks on screen. The pictures come from the project's own screenshot folder (a session in the
// project makes them; Mission Control only collects them). A pin marks a region of a picture; it is a screen item with a sheet, so a
// change asked for by pointing goes the same way as every other change: proposal, workflow, approval, handoff.
// Nothing here starts the program or shows that a screen is "live": a picture is shown with the commit it was taken at.
import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import type { CollectResult, ProgramNode, ScreenEntry, ScreensView } from '../../shared/schemas.ts';
import { api, get } from '../api.ts';
import { go, href, type Route } from '../route.ts';
import { ErrorNote, Field, when } from '../ui.tsx';
import { Frame, plural, useWorkspace } from '../workspace.tsx';
import { PROPOSAL_LABEL } from './Overview.tsx';
import { pinsOn, screenId, screenOf, screenSteps } from './model.ts';
import type { ProgramState } from './useProgram.ts';

type ProgramRoute = Extract<Route, { panel: 'program' }>;
const short = (c: string | null | undefined) => (c ? c.slice(0, 7) : '');
const label = (s: ScreenEntry) => s.title || s.name;

function Freshness({ view }: { view: ScreensView }) {
  const s = view.since;
  const text = s.state === 'same' ? 'Code unchanged since' : s.state === 'behind' ? `${plural(s.commits, 'commit')}, ${plural(s.changedFiles.length + s.moreFiles, 'file')} changed since` : 'Age unknown';
  return (
    <span className={`badge ${s.state === 'same' ? 'ok' : s.state === 'behind' ? 'planned' : 'user'}`} title={`${s.basis} Git counts changes; it cannot say whether any screen looks different.`}>
      {text}{view.manifest?.commit ? ` ${short(view.manifest.commit)}` : ''}
    </span>
  );
}

// ---------- The centre ----------
export function ScreenStage({ route, program }: { route: ProgramRoute; program: ProgramState }) {
  const { project } = useWorkspace();
  const graph = program.graph!;
  const view = program.screens;
  const name = screenOf(route.id, graph, view);
  const entry = view?.screens.find((s) => s.name === name);
  const shot = entry?.latest ?? null;
  const pins = pinsOn(graph, name);
  const { steps, current } = screenSteps(graph, view, program.proposals);
  const [draw, setDraw] = useState(false);
  const [drag, setDrag] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const [showDiff, setShowDiff] = useState(false);
  const [diffInfo, setDiffInfo] = useState<{ changedPixels: number; totalPixels: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const frame = useRef<HTMLDivElement>(null);
  const base = entry?.baseline && shot && entry.baseline.id !== shot.id ? entry.baseline : null;

  useEffect(() => { setShowDiff(false); setDiffInfo(null); setDraw(false); }, [name]);
  useEffect(() => {
    if (!showDiff || !base || !shot) return;
    get<{ changedPixels: number; totalPixels: number }>(`/screenshots/${base.id}/compare/${shot.id}`).then(setDiffInfo, (e: Error) => setError(e.message));
  }, [showDiff, base?.id, shot?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const at = (e: PointerEvent) => {
    const r = frame.current!.getBoundingClientRect();
    return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) };
  };
  async function create(r: { x: number; y: number; w: number; h: number }) {
    const round = (n: number) => Math.round(n * 10000) / 10000;
    try {
      const made = await api<ProgramNode>('POST', `/projects/${project!.id}/program/nodes`, { name: `Pin ${pins.length + 1}`, kind: 'ui', region: { screen: name, x: round(r.x), y: round(r.y), w: round(r.w), h: round(r.h) } });
      setDraw(false); setError(null);
      await program.reload();
      go('program', 'screens', made.id);
    } catch (e) { setError((e as Error).message); }
  }
  const rect = drag && { x: Math.min(drag.x0, drag.x1), y: Math.min(drag.y0, drag.y1), w: Math.abs(drag.x1 - drag.x0), h: Math.abs(drag.y1 - drag.y0) };
  const open = program.proposals.find((p) => p.status !== 'rejected' && p.targets.some((k) => graph.nodes.some((n) => n.key === k && n.region)));
  const firstPin = pins[0] ?? graph.nodes.find((n) => n.region);

  const stepLink = (key: string) => {
    if (key === 'pin') return shot ? <button type="button" className="step-btn" aria-pressed={draw} onClick={() => setDraw(!draw)}>Pin</button> : null;
    if (key === 'capture' || key === 'collect') return <a href={href('program', 'screens', screenId(name))}>{key === 'capture' ? 'Capture' : 'Collect'}</a>;
    if (key === 'propose') return firstPin ? <a href={href('program', 'screens', firstPin.id)}>Propose</a> : null;
    if (key === 'approve') return open ? <a href={href('program', 'flow', open.id)}>Approve</a> : null;
    if (key === 'launch') return open?.assignmentId ? <a href={href('mission', open.assignmentId)}>Launch</a> : null;
    return null;
  };

  if (!view) return <p className="stage-note" role="status">Reading the screens…</p>;
  return (
    <div className="screen-stage">
      <ol className="steps screen-steps" aria-label="From a picture to a change">
        {steps.map((s, i) => (
          <li key={s.key} aria-current={s.key === current ? 'step' : undefined} className={s.done ? 'done' : ''}>
            {stepLink(s.key) ?? <span className="muted">{s.label}</span>}
            <span className="step-mark" aria-hidden="true">{s.done ? ' ✓' : ` ${i + 1}`}</span>
          </li>
        ))}
      </ol>
      {!shot ? (
        <div className="screen-empty" role="status">
          <p><strong>{view.screens.some((s) => s.latest) ? 'This screen has no stored picture yet.' : 'No screen pictures yet.'}</strong></p>
          <p className="muted small">{view.folder ? `A session in ${project?.name} makes them in ${view.folder}/. Then collect them here.` : 'Name the folder the pictures go in, then have a session make them.'}</p>
          <p className="row"><a className="btn primary" href={href('program', 'screens', screenId(name))}>{view.onDiskNotCollected ? `Collect ${plural(view.onDiskNotCollected, 'picture')}` : 'Get the capture handoff'}</a></p>
        </div>
      ) : (
        <>
          <div className="screen-bar" role="toolbar" aria-label="Screen">
            <select aria-label="Screen" value={name} onChange={(e) => go('program', 'screens', screenId(e.target.value))}>
              {view.screens.map((s) => <option key={s.name} value={s.name}>{label(s)}{s.group ? ` (${s.group})` : ''}{s.pins ? ` · ${plural(s.pins, 'pin')}` : ''}{s.latest ? '' : ' · no picture'}</option>)}
            </select>
            <Freshness view={view} />
            <span className="muted small">{shot.commit ? `Taken at ${short(shot.commit)}` : 'Commit not stated'} · {shot.width}×{shot.height}</span>
            <button type="button" className="btn small" aria-pressed={draw} onClick={() => setDraw(!draw)}>Draw a pin</button>
            {base && <button type="button" className="btn small" aria-pressed={showDiff} onClick={() => setShowDiff(!showDiff)}>Changes since the baseline</button>}
          </div>
          <ErrorNote error={error} />
          <div className="screen-wrap">
            <div
              ref={frame} className={`screen-frame${draw ? ' drawing' : ''}`} style={{ '--ratio': shot.width / shot.height } as CSSProperties}
              tabIndex={draw ? 0 : undefined} role={draw ? 'group' : undefined} aria-label={draw ? 'Screen picture. Drag to draw a pin, or press Enter to add one in the middle.' : undefined}
              onKeyDown={(e) => { if (draw && e.key === 'Enter') void create({ x: 0.35, y: 0.4, w: 0.3, h: 0.12 }); if (e.key === 'Escape') setDraw(false); }}
              onPointerDown={(e) => { if (!draw) return; (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); const p = at(e); setDrag({ x0: p.x, y0: p.y, x1: p.x, y1: p.y }); }}
              onPointerMove={(e) => { if (drag) { const p = at(e); setDrag({ ...drag, x1: p.x, y1: p.y }); } }}
              onPointerUp={() => { if (rect && rect.w >= 0.01 && rect.h >= 0.01) void create(rect); setDrag(null); }}
            >
              <img src={`/api/screenshots/${shot.id}/image.png`} alt={`${label(entry!)}${shot.commit ? `, taken at ${short(shot.commit)}` : ''}`} draggable={false} />
              {showDiff && base && <img className="diff" src={`/api/screenshots/${base.id}/difference/${shot.id}.png`} alt="" aria-hidden="true" draggable={false} />}
              {pins.map((n) => {
                const r = n.region!;
                return <a key={n.id} className={`pin${n.id === route.id ? ' active' : ''}${program.proposals.some((p) => p.status !== 'rejected' && p.status !== 'implemented' && p.targets.includes(n.key)) ? ' proposed' : ''}`} href={href('program', 'screens', n.id)} aria-label={`Pin: ${n.name}`} aria-current={n.id === route.id ? 'true' : undefined} style={{ left: `${r.x * 100}%`, top: `${r.y * 100}%`, width: `${r.w * 100}%`, height: `${r.h * 100}%` }}><span>{n.name}</span></a>;
              })}
              {rect && <div className="pin draft" aria-hidden="true" style={{ left: `${rect.x * 100}%`, top: `${rect.y * 100}%`, width: `${rect.w * 100}%`, height: `${rect.h * 100}%` }} />}
            </div>
          </div>
          {showDiff && diffInfo && <p className="stage-note small" role="status">Computed difference from the baseline, in red: {diffInfo.changedPixels.toLocaleString()} of {diffInfo.totalPixels.toLocaleString()} pixels differ.</p>}
        </>
      )}
    </div>
  );
}

// ---------- The inspector for the screens themselves ----------
export function ScreensInspector({ route }: { route: ProgramRoute }) {
  const { project, program, reload } = useWorkspace();
  const view = program.screens;
  const name = screenOf(route.id, program.graph, view);
  const entry = view?.screens.find((s) => s.name === name);
  const [commit, setCommit] = useState('');
  const [folder, setFolder] = useState('');
  const [result, setResult] = useState<CollectResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const manifestCommit = short(view?.manifest?.commit);
  useEffect(() => { setCommit(manifestCommit); }, [manifestCommit]);
  useEffect(() => { setFolder(view?.folder || 'audits/screens'); }, [view?.folder]);
  const pins = program.graph ? pinsOn(program.graph, name) : [];

  const act = async (fn: () => Promise<unknown>) => { setBusy(true); try { await fn(); setError(null); await program.reload(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); } };
  const collect = () => act(async () => setResult(await api<CollectResult>('POST', `/projects/${project!.id}/screenshots/collect`, { commit, assignmentId: null })));
  const setFolderNow = () => act(async () => { await api('PATCH', `/projects/${project!.id}`, { screenshotDir: folder }); reload.projects(); });

  return (
    <Frame title={project?.name ?? 'Screens'} eyebrow="Program map · Screens" label="Program inspector" back={null}
      foot={view?.folder ? (
        <>
          <button type="button" className="btn primary" disabled={busy} onClick={collect}>{view.onDiskNotCollected ? `Collect ${plural(view.onDiskNotCollected, 'picture')}` : 'Collect pictures'}</button>
          <a className="btn" href={`/api/projects/${project?.id}/screens/capture-handoff.md?download`}>Capture handoff</a>
          <button type="button" className="btn" disabled={busy} onClick={() => program.refresh()}>Check for changes</button>
        </>
      ) : undefined}>
      <ErrorNote error={error ?? program.error} />
      {!view ? <p className="muted" role="status">Reading the screens…</p> : !view.folder ? (
        <>
          <Field label="Folder for the screen pictures" hint="Inside the repository, relative to its root. A session saves PNG files here; Mission Control only reads them.">
            <input type="text" value={folder} maxLength={500} onChange={(e) => setFolder(e.target.value)} />
          </Field>
          <p className="row"><button type="button" className="btn primary" disabled={busy || !folder.trim()} onClick={setFolderNow}>Use this folder</button></p>
        </>
      ) : (
        <>
          <dl className="facts" aria-label="Screen captures">
            <dt>Folder</dt><dd className="mono">{view.folder}</dd>
            <dt>Capture file</dt><dd>{view.manifest ? `${view.manifest.commit ? short(view.manifest.commit) : 'no commit'}${view.manifest.branch ? ` · ${view.manifest.branch}` : ''}${view.manifest.dirty ? ' · uncommitted changes then' : ''}${view.manifest.capturedAt ? ` · ${when(view.manifest.capturedAt)}` : ''}` : 'none yet'}</dd>
            <dt>Code now</dt><dd>{view.repo.head ?? 'unknown'}{view.repo.branch ? ` · ${view.repo.branch}` : ''} · {plural(view.repo.uncommitted, 'uncommitted file')}</dd>
            <dt>Since the capture</dt><dd>{view.since.state === 'unknown' ? view.since.basis : `${plural(view.since.commits, 'commit')}, ${plural(view.since.changedFiles.length + view.since.moreFiles, 'file')} changed`}</dd>
            <dt>Screens</dt><dd>{view.screens.filter((s) => s.latest).length} with a picture · {plural(program.graph?.nodes.filter((n) => n.region).length ?? 0, 'pin')}</dd>
          </dl>
          {view.manifestProblem && <p className="alert small" role="status">{view.manifestProblem}</p>}
          <Field label="Commit these pictures were taken at" hint={manifestCommit ? 'Filled in from the capture file. Collecting records what is written here as the commit.' : 'Optional. Collecting records what is written here.'}>
            <input type="text" value={commit} maxLength={200} className="mono" onChange={(e) => setCommit(e.target.value)} />
          </Field>
          {result && <p className="small" role="status">{plural(result.added.length, 'picture')} added, {result.unchanged} unchanged{result.skipped.length ? `, ${result.skipped.length} skipped (${result.skipped[0].reason})` : ''}.</p>}
          {view.since.changedFiles.length > 0 && (
            <details className="more"><summary>Files changed since the capture · {view.since.changedFiles.length + view.since.moreFiles}</summary>
              <ul className="tight mono small">{view.since.changedFiles.map((f) => <li key={f}>{f}</li>)}{view.since.moreFiles > 0 && <li className="muted">+{view.since.moreFiles} more</li>}</ul>
            </details>
          )}
          {(view.manifest?.skipped.length ?? 0) > 0 && (
            <details className="more"><summary>Screens the session skipped · {view.manifest!.skipped.length}</summary>
              <ul className="tight small">{view.manifest!.skipped.map((s) => <li key={s.name}><strong>{s.name}</strong>: {s.reason}</li>)}</ul>
            </details>
          )}
          {entry && (
            <>
              <h3>{label(entry)} · {plural(pins.length, 'pin')}</h3>
              {entry.how && <p className="muted small">Reached by: {entry.how}</p>}
              {pins.length === 0 ? <p className="muted small">None. Draw a pin on the picture.</p> : (
                <ul className="rows" aria-label="Pins on this screen">
                  {pins.map((n) => <li key={n.id}><a href={href('program', 'screens', n.id)}><span>{n.name}</span><small>{n.desired ? 'change asked for' : 'no change yet'}</small><span aria-hidden="true">›</span></a></li>)}
                </ul>
              )}
              {entry.latest && entry.baseline && entry.latest.id !== entry.baseline.id && (
                <p><button type="button" className="btn small" disabled={busy} onClick={() => act(() => api('POST', `/screenshots/${entry.latest!.id}/baseline`))}>Use the newest picture as the baseline</button></p>
              )}
            </>
          )}
          {program.proposals.filter((p) => p.status !== 'rejected').length > 0 && (
            <>
              <h3>Proposals · {program.proposals.filter((p) => p.status !== 'rejected').length}</h3>
              <ul className="rows" aria-label="Proposals">
                {program.proposals.filter((p) => p.status !== 'rejected').slice(0, 4).map((p) => <li key={p.id}><a href={href('program', 'flow', p.id)}><span>{p.title}</span><small>{PROPOSAL_LABEL[p.status]}</small><span aria-hidden="true">›</span></a></li>)}
              </ul>
            </>
          )}
        </>
      )}
    </Frame>
  );
}
