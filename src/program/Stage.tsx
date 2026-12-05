// The centre of the program view, around Ultron's orb. The orb itself is mounted once by the workspace; this adds the controls
// above it (which view, the inventory) and, for the tree and the flowcharts, the drawing in front of the orb as a backdrop.
// Every node in every view is a real button or link. Nothing here shows that anything is running: a flowchart shows planned order only.
import { useMemo, useState, type CSSProperties } from 'react';
import type { ProgramGraph, ProgramNode, Proposal } from '../../shared/schemas.ts';
import { go, href, type Route } from '../route.ts';
import { Pager, usePage } from '../ui.tsx';
import { childrenOf, isTestPath as isTestFile, moduleFlow, moduleName, shownModules, workflowFlow, type Flow } from './model.ts';
import { usePlan } from './Proposal.tsx';
import { KIND_LABEL } from './Sheet.tsx';
import { ScreenStage } from './Screens.tsx';
import type { ProgramState } from './useProgram.ts';

type ProgramRoute = Extract<Route, { panel: 'program' }>;
const VIEWS = [['screens', 'Screens'], ['orbs', 'Orbs'], ['tree', 'Tree'], ['flow', 'Flow']] as const;

export function StageBar({ route, hidden, inventoryOpen, onInventory }: { route: ProgramRoute; hidden: number; inventoryOpen: boolean; onInventory: () => void }) {
  return (
    <div className="stage-bar" role="toolbar" aria-label="Program view">
      <button type="button" className="btn small" aria-pressed={inventoryOpen} onClick={onInventory}>Inventory</button>
      <div className="seg" role="group" aria-label="Show as">
        {VIEWS.map(([key, label]) => <button key={key} type="button" className="btn small" aria-pressed={route.view === key} onClick={() => go('program', key, route.id.length === 36 ? route.id : '')}>{label}</button>)}
      </div>
      {route.view === 'orbs' && hidden > 0 && <button type="button" className="btn small" onClick={onInventory} title="The orb shows the most connected modules. The rest are in the inventory and the tree.">+{hidden} more modules</button>}
    </div>
  );
}

// ---------- The branching tree ----------
function Tree({ graph, route, project }: { graph: ProgramGraph; route: ProgramRoute; project: string }) {
  const modules = useMemo(() => graph.nodes.filter((n) => (n.kind === 'module' && n.present) || n.kind === 'external'), [graph]);
  const open = graph.nodes.find((n) => n.id === route.id);
  const current = open ? (open.kind === 'module' ? open.key : open.module) : '';
  const pager = usePage(modules, 9);
  const [kids, setKids] = useState(0);
  const children = current ? childrenOf(graph, current) : [];
  const per = 8;
  const shownKids = children.slice(kids * per, kids * per + per);
  return (
    <div className="tree" aria-label="Branching tree of the program">
      <div className="tree-col root"><a className="node root" href={href('program', 'tree')}>{project}</a></div>
      <div className="tree-col">
        <ul aria-label="Modules">
          {pager.shown.map((m) => <li key={m.key}><a className={`node${m.key === current ? ' open' : ''}${m.id === route.id ? ' active' : ''}${m.kind === 'external' ? ' k-external' : ''}`} href={href('program', 'tree', m.id)} aria-current={m.id === route.id ? 'true' : undefined} onClick={() => setKids(0)}>{moduleName(m)}<small>{m.kind === 'external' ? 'external' : m.files.length}</small></a></li>)}
        </ul>
        <Pager {...pager} label="module page" />
      </div>
      <div className="tree-col">
        {current ? (
          <>
            <ul aria-label={`Inside ${moduleName(graph.nodes.find((n) => n.key === current) ?? { name: current })}`}>
              {shownKids.map((n) => <li key={n.key}><a className={`node k-${n.kind}${n.id === route.id ? ' active' : ''}`} href={href('program', 'tree', n.id)} aria-current={n.id === route.id ? 'true' : undefined}>{n.name}<small>{KIND_LABEL[n.kind].toLowerCase()}{n.status === 'verified' ? ' ✓' : n.status === 'planned' ? ' +' : ''}</small></a></li>)}
              {children.length === 0 && <li className="muted small">Nothing named in this module.</li>}
            </ul>
            <Pager page={kids} pages={Math.max(1, Math.ceil(children.length / per))} setPage={setKids} label="item page" total={children.length} />
          </>
        ) : <p className="muted small">Choose a module to see what is in it.</p>}
      </div>
    </div>
  );
}

// ---------- A flowchart: columns left to right, links drawn behind the boxes ----------
const HALF = 0.38; // half a box's width, in cells
function Chart<T>({ flow, label, box }: { flow: Flow<T>; label: string; box: (item: T, i: number) => React.ReactNode }) {
  return (
    <div className="flowchart" role="group" aria-label={label} style={{ '--cols': flow.cols, '--rows': flow.rows } as CSSProperties}>
      <svg viewBox={`0 0 ${flow.cols} ${flow.rows}`} preserveAspectRatio="none" aria-hidden="true">
        {flow.links.map((l, i) => {
          const a = flow.cells[l.from], b = flow.cells[l.to];
          const x1 = a.col + 0.5 + HALF, y1 = a.row + 0.5, x2 = b.col + 0.5 - HALF, y2 = b.row + 0.5, xm = (x1 + x2) / 2;
          return <path key={i} d={`M${x1} ${y1} C${xm} ${y1} ${xm} ${y2} ${x2} ${y2}`} />;
        })}
      </svg>
      {flow.cells.map((c, i) => <div key={i} className={`flow-item${c.col > 0 ? ' after' : ''}`} style={{ left: `${((c.col + 0.5) / flow.cols) * 100}%`, top: `${((c.row + 0.5) / flow.rows) * 100}%` }}>{box(c.item, i)}</div>)}
    </div>
  );
}

function WorkflowChart({ proposal }: { proposal: Proposal }) {
  const { plan, error } = usePlan(proposal);
  if (!proposal.workflow) return <p className="stage-note">No workflow yet. Build one in the inspector.</p>;
  if (error) return <p className="stage-note error">{error}</p>;
  if (!plan) return <p className="stage-note" role="status">Working out the order…</p>;
  const flow = workflowFlow(plan);
  return (
    <>
      <p className="stage-note small" aria-label="Legend">Planned order, left to right. Boxes in one column can run together. Nothing here is running.</p>
      <Chart flow={flow} label={`Workflow: ${proposal.title}`} box={(t) => (
        <a className={`task k-${t.agent.kind}`} href={href('program', 'flow', proposal.id, 'workflow')}>
          <b>{t.id}</b> <span className="clamp two">{t.title}</span>
          <small>{t.agent.kind === 'main' ? 'Main session' : t.agent.title}</small>
        </a>
      )} />
    </>
  );
}

function ModuleChart({ graph, route, pinned }: { graph: ProgramGraph; route: ProgramRoute; pinned: string[] }) {
  const open = graph.nodes.find((n) => n.id === route.id);
  const shown = shownModules(graph, pinned).shown;
  const centre = open ? (open.kind === 'module' ? open.key : open.module) : (shown.find((m) => !m.files.every(isTestFile)) ?? shown[0])?.key ?? '';
  const flow = moduleFlow(graph, centre);
  if (!flow.cells.length) return <p className="stage-note">No module to chart.</p>;
  return (
    <>
      <p className="stage-note small">Imports, left to right: what {moduleName(graph.nodes.find((n) => n.key === centre)!)} uses, itself, then what uses it.</p>
      <Chart flow={flow} label="Module dependencies" box={(m: ProgramNode) => <a className={`task${m.key === centre ? ' centre' : ''}`} href={href('program', 'flow', m.id)}><span className="clamp two">{moduleName(m)}</span><small>{m.files.length} files</small></a>} />
    </>
  );
}

export function StageView({ route, program }: { route: ProgramRoute; program: ProgramState }) {
  const graph = program.graph;
  if (!graph || route.view === 'orbs') return null;
  const proposal = route.view === 'flow' ? program.proposals.find((p) => p.id === route.id) : undefined;
  return (
    <div className="stage-view">
      {route.view === 'screens' && <ScreenStage route={route} program={program} />}
      {route.view === 'tree' && <Tree graph={graph} route={route} project={graph.head ? `Program · ${graph.head}` : 'Program'} />}
      {route.view === 'flow' && (proposal ? <WorkflowChart proposal={proposal} /> : <ModuleChart graph={graph} route={route} pinned={program.selected} />)}
    </div>
  );
}
