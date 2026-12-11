// What the task manager's views share: the workflow record, labels for statuses, and the stage-run
// units a stage has had. Everything shown is read from stored records; nothing here starts anything.
import type { ReactNode } from 'react';
import type { ManagedStage, ManagedWorkflow, ManagedWorkflowSummary, NoteKind, Run, RunUnit, StageAssignment, StageStatus, TaskStatus } from '../../shared/schemas.ts';
import { NOTE_KIND_LABELS, SESSION_MODELS, STAGE_STATUS_LABELS, TASK_STATUS_LABELS } from '../../shared/schemas.ts';
import { get } from '../api.ts';
import { href } from '../route.ts';
import { useData } from '../ui.tsx';
import { useWorkspace } from '../workspace.tsx';

export type WorkflowRoute = { panel: 'workflow'; id: string; view: string; arg: string };

// The workflow, read again whenever a recorded run changes state, so a launch or a Stop shows at once.
export function useWorkflow(id: string) {
  const { runs } = useWorkspace();
  const pulse = runs.filter((r) => r.workflowId === id).map((r) => `${r.id}:${r.status}:${r.units.map((u) => u.status).join(',')}`).join('|');
  return useData(() => get<ManagedWorkflow>(`/workflows/${id}`), [id, pulse]);
}

export const useWorkflows = (projectId: string) => useData(() => (projectId ? get<ManagedWorkflowSummary[]>(`/projects/${projectId}/workflows`) : Promise.resolve([])), [projectId]);

// Every unit a stage has had in the workflow's stage runs, newest first.
export function unitsOf(runs: Run[], stageId: string): (RunUnit & { run: Run })[] {
  return runs.flatMap((r) => r.units.filter((u) => u.stageId === stageId).map((u) => ({ ...u, run: r })))
    .sort((a, b) => (b.startedAt ?? '').localeCompare(a.startedAt ?? ''));
}
export const ACTIVE_UNIT = ['Pending', 'Running', 'Verifying'];

const STAGE_TONE: Record<StageStatus, string> = { pending: 'planned', ready: 'planned', running: 'mc', blocked: 'bad', partial: 'mc', awaiting_approval: 'user', complete: 'ok' };
const TASK_TONE: Record<TaskStatus, string> = { not_started: 'planned', in_progress: 'mc', blocked: 'bad', ready_for_verification: 'user', verified: 'ok', deferred: 'planned' };
export const StageBadge = ({ status }: { status: StageStatus }) => <span className={`badge ${STAGE_TONE[status]}`}>{STAGE_STATUS_LABELS[status]}</span>;
// "Ready for verification" is the owner's claim; only "Verified complete" is the Director's.
export const TaskBadge = ({ status }: { status: TaskStatus }) => <span className={`badge ${TASK_TONE[status]}`}>{status === 'ready_for_verification' ? 'Claimed · awaiting verification' : TASK_STATUS_LABELS[status]}</span>;
export const kindLabel = (k: NoteKind) => NOTE_KIND_LABELS[k];

export const modelLabel = (id: string | null | undefined) => SESSION_MODELS.find((m) => m.id === id)?.label ?? id ?? 'none';
// The model a unit was given, and whether its session reported it. A configured model is never shown as confirmed.
export function modelText(u: { model: string | null; session: { reportedModel?: string | null } | null } | null, a: StageAssignment | null): string {
  const configured = u?.model ?? a?.model ?? null;
  if (!configured) return a?.execution === 'manual' ? 'manual session' : 'not assigned';
  const reported = u?.session?.reportedModel ?? null;
  if (!reported) return `${modelLabel(configured)} · configured, unverified`;
  return reported === configured ? `${modelLabel(configured)} · reported by the session` : `${modelLabel(configured)} configured · session reported ${modelLabel(reported)}`;
}

// A menu's form closes its menu once its action is recorded, so the popover never covers what changed.
export const closeMenu = (form: HTMLFormElement) => form.closest('details')?.removeAttribute('open');

export const counts = (s: { counts: ManagedStage['counts'] }) => `${s.counts.verified} of ${s.counts.total} verified`;
export const wfHref = (w: string, ...rest: string[]) => href('workflow', w, ...rest);

// A compact definition list. Each value is a stored record or says that there is none.
export function Facts({ label, rows }: { label: string; rows: [string, ReactNode][] }) {
  return <dl className="facts" aria-label={label}>{rows.map(([k, v]) => [<dt key={`${k}-t`}>{k}</dt>, <dd key={`${k}-d`}>{v}</dd>])}</dl>;
}

// The board, log, decisions, owners and handoffs of one workflow, as links. A real control above any picture.
export function WorkflowTabs({ id, current }: { id: string; current: string }) {
  const tabs = [['', 'Board'], ['log', 'Shared log'], ['decisions', 'Decisions'], ['handoff', 'Handoff']];
  return (
    <ul className="chips tabs" aria-label="Task manager views">
      {tabs.map(([v, label]) => <li key={v}><a href={wfHref(id, v)} aria-current={current === v ? 'page' : undefined}>{label}</a></li>)}
    </ul>
  );
}
