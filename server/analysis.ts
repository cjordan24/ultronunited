// Runs an analysis and merges what it finds into the assignment as Mission Control recommendations.
import { randomBytes } from 'node:crypto';
import {
  ANALYSIS_MODELS, AnalysisOutput, GeneratedAgent, SpecialistOutput,
  type Analysis, type AnalysisModelId, type Assignment, type SectionKey,
} from '../shared/schemas.ts';
import type { z } from 'zod';
import type { DB } from './db.ts';
import { buildTeam } from './factory.ts';
import { HttpError } from './http.ts';
import { analysisRequest, costOf, estimateCost, ModelFailure, runModel, specialistRequest, type LlmClient } from './llm.ts';
import { runPrepass } from './prepass.ts';
import { fileExistsInRepo } from './scan.ts';
import * as store from './store.ts';

const NO_KEY = 'Model analysis needs an Anthropic API key. Start Mission Control with ANTHROPIC_API_KEY set in its environment. The pre-pass works without one.';

function prepassFor(db: DB, a: Assignment) {
  const project = a.projectId ? store.getProject(db, a.projectId) : null;
  return { project, prepass: runPrepass(a.originalPrompt, project, store.activePolicies(db, a.projectId)) };
}

export function estimates(db: DB, assignmentId: string) {
  const a = store.getAssignment(db, assignmentId);
  const { project, prepass } = prepassFor(db, a);
  const { system, user } = analysisRequest(a, project?.name ?? null, prepass);
  return ANALYSIS_MODELS.map((m) => estimateCost(m.id, system, user));
}

export async function analyse(db: DB, llm: LlmClient | null, assignmentId: string, mode: 'prepass' | 'llm', model?: AnalysisModelId): Promise<{ assignment: Assignment; analysis: Analysis }> {
  const a = store.getAssignment(db, assignmentId);
  const { project, prepass } = prepassFor(db, a);
  // The pre-pass findings are merged in both modes: they are facts about the prompt and the repository.
  const found: Partial<Record<SectionKey, string[]>> = {
    relevantFiles: prepass.files.filter((f) => f.exists).map((f) => f.path),
    approvalConditions: prepass.flags.map((f) => `${f.condition} (The prompt mentions "${f.phrase}".)`),
  };
  const base = { assignmentId, prepass, output: null, usage: null, costUsd: null, model: null, error: null };

  if (mode === 'prepass') {
    const added = store.mergeRecommendations(db, assignmentId, found, []);
    const analysis = store.recordAnalysis(db, { ...base, kind: 'prepass', status: 'ok', added });
    return { assignment: store.getAssignment(db, assignmentId), analysis };
  }

  if (!llm) throw new HttpError(400, NO_KEY);
  const settings = store.getSettings(db);
  const chosen = model ?? settings.defaultModel;
  const request = analysisRequest(a, project?.name ?? null, prepass);
  try {
    const { value, reply } = await runModel<AnalysisOutput>(llm, settings.capUsd, { model: chosen, ...request, schema: AnalysisOutput });
    // A path the model names is kept only if it really exists in the repository.
    const files = value.sections.relevantFiles.filter((f) => project && fileExistsInRepo(project.path, f.trim()));
    const merged: Partial<Record<SectionKey, string[]>> = { ...value.sections };
    merged.relevantFiles = [...found.relevantFiles!, ...files];
    merged.approvalConditions = [...found.approvalConditions!, ...value.sections.approvalConditions];
    const added = store.mergeRecommendations(db, assignmentId, merged, value.suggestions);
    const analysis = store.recordAnalysis(db, { ...base, kind: 'llm', status: 'ok', model: reply.model, output: value, usage: reply.usage, costUsd: costOf(chosen, reply.usage), added });
    return { assignment: store.getAssignment(db, assignmentId), analysis };
  } catch (err) {
    if (!(err instanceof ModelFailure)) throw err;
    // A failed call is recorded with whatever usage the API reported, because it may still have been billed.
    const analysis = store.recordAnalysis(db, {
      ...base, kind: 'llm', status: 'failed', error: err.message, model: err.reply?.model ?? chosen,
      usage: err.reply?.usage ?? null, costUsd: err.reply ? costOf(chosen, err.reply.usage) : null, added: 0,
    });
    return { assignment: a, analysis };
  }
}

export function teamFor(db: DB, assignmentId: string) {
  const a = store.getAssignment(db, assignmentId);
  const project = a.projectId ? store.getProject(db, a.projectId) : null;
  return { assignment: a, team: buildTeam(a, project, store.listAgents(db), store.listGeneratedAgents(db, assignmentId)) };
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'specialist';

// Asks the model for one specialist, and only for tasks that no template and no permanent agent covers.
export async function generateSpecialist(db: DB, llm: LlmClient | null, assignmentId: string, model?: AnalysisModelId): Promise<{ analysis: Analysis; agent: GeneratedAgent | null }> {
  const { assignment, team } = teamFor(db, assignmentId);
  if (team.uncovered.length === 0) throw new HttpError(400, 'Every task is already covered, so no further specialist is needed.');
  if (team.specialists.length >= team.maxAgents) throw new HttpError(400, `This assignment's resource profile allows ${team.maxAgents} specialist${team.maxAgents > 1 ? 's' : ''} and the team already has that many.`);
  if (!llm) throw new HttpError(400, NO_KEY);
  const settings = store.getSettings(db);
  const chosen = model ?? settings.defaultModel;
  const { prepass } = prepassFor(db, assignment);
  const base = { assignmentId, kind: 'specialist' as const, prepass, output: null, added: 0 };
  const roles = [...team.permanent.map((p) => p.title), ...team.specialists.map((s) => s.role)];
  try {
    const { value, reply } = await runModel<z.infer<typeof SpecialistOutput>>(llm, settings.capUsd, { model: chosen, ...specialistRequest(assignment, team.uncovered, roles), schema: SpecialistOutput });
    const template = team.specialists[0]; // reuse the assignment-wide limits the templates were given
    const section = (key: SectionKey) => (assignment.structure.sections[key] ?? []).filter((i) => i.source === 'user').map((i) => i.text);
    const agent = GeneratedAgent.parse({
      id: `${slug(value.role)}-${randomBytes(3).toString('hex')}`,
      role: value.role.slice(0, 120), objective: value.objective.slice(0, 1000), projectContext: template?.projectContext ?? '',
      taskBoundaries: team.uncovered, tools: ['Read', 'Grep', 'Glob', 'Edit', 'Write', ...(value.needsShell ? ['Bash'] : [])],
      files: [], prohibited: template?.prohibited ?? [...section('exclusions'), 'Work outside the listed tasks. Stop and raise a scope-change request instead.'],
      deliverables: value.deliverables.slice(0, 50).map((d) => d.slice(0, 2000)), acceptanceCriteria: section('acceptanceCriteria'),
      model: 'sonnet', maxBudget: template?.maxBudget ?? 'Advisory; not enforced in this version.', dependencies: section('dependencies'),
      justification: value.justification.slice(0, 1000), origin: 'model',
    });
    store.saveGeneratedAgent(db, assignmentId, agent);
    const analysis = store.recordAnalysis(db, { ...base, status: 'ok', error: null, model: reply.model, usage: reply.usage, costUsd: costOf(chosen, reply.usage) });
    return { analysis, agent };
  } catch (err) {
    if (!(err instanceof ModelFailure)) throw err;
    const analysis = store.recordAnalysis(db, { ...base, status: 'failed', error: err.message, model: err.reply?.model ?? chosen, usage: err.reply?.usage ?? null, costUsd: err.reply ? costOf(chosen, err.reply.usage) : null });
    return { analysis, agent: null };
  }
}
