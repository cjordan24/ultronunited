// The local HTTP API. Plain node:http with a small route table: no framework is needed for these routes.
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { dirname, extname, join, normalize, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { z, ZodError } from 'zod';
import { CURRENT_PHASE, EXECUTION_STATES, FEATURES, MODULES, RESOURCE_PROFILE_DEFS, ROADMAP } from '../shared/features.ts';
import {
  AgentPatch, AnalyseInput, ANALYSIS_MODELS, AssignmentInput, AssignmentPatch, HandoffInput, HandoffPatch, PolicyInput, PolicyPatch,
  ApproveInput, NodeInput, ProposalInput, ProposalPatch, SheetPatch,
  ClassificationInput, CollectInput, CompareInput, InventoryInput, LaunchInput, InventoryPatch, RemoveInput, RunInput, PRICES_AS_OF, RecordInput, RecordPatch, ProjectInput, ProjectPatch, RetryReasonInput, ScopeDecision, ScopeRequestInput, SettingsPatch,
} from '../shared/schemas.ts';
import { agentManifest, agentMarkdown } from './agents.ts';
import { analyse, estimates, generateSpecialist, teamFor } from './analysis.ts';
import { deploymentInstructions, specialistMarkdown, teamManifest } from './factory.ts';
import { anthropicClient, type LlmClient } from './llm.ts';
import { openDb, type DB } from './db.ts';
import { enforcementFor, postToolUse, preToolUse, reclassify, recordRetryReason } from './hooks.ts';
import * as history from './history.ts';
import { HttpError } from './http.ts';
import * as inventory from './inventory.ts';
import * as planner from './planner.ts';
import * as program from './program.ts';
import * as screens from './screens.ts';
import * as shots from './screenshots.ts';
import * as runs from './runs.ts';
import * as sessions from './sessions.ts';
import { getInstallRow, install, planInstall, refresh, uninstall } from './install.ts';
import { assignmentMarkdown, claudeCodePrompt, handoffMarkdown } from './render.ts';
import * as store from './store.ts';
import * as tasks from './tasks.ts';
import * as comms from './comms.ts';
import { AgentNoteInput, AgentReportInput, AgentTaskInput, AssignInput, CredentialInput, CredentialRevokeInput, DirectorNoteInput, ReadInput, ResolveInput } from '../shared/schemas.ts';
import { GateInput, GateRevokeInput, ImportConfirm, ImportInput, StageRecordPatch, StageStatusInput, TaskDependencyInput, TaskStatusInput } from '../shared/schemas.ts';
import { NotificationSettingsPatch, StageAssignmentInput, StageLaunchInput } from '../shared/schemas.ts';
import * as stages from './stages.ts';

interface Ctx {
  db: DB;
  llm: LlmClient | null;
  baseUrl: string; // where this server is listening; written into installed hooks
  dataDir: string; // Mission Control's own folder; collected screenshots are kept under it
  supervisor: sessions.Supervisor; // starts and stops managed sessions
  orchestrator: runs.Orchestrator; // divides a mission into units and runs each in its own worktree
  notifier: stages.Notifier; // (M3) durable notifications and the optional desktop adapter
  params: string[];
  query: URLSearchParams;
  body: unknown;
  auth: string | undefined; // the Authorization header; read only by the agent routes
}
// A handler returns JSON-serialisable data, or a file to send as text.
type Result = unknown | { file: string; type: string; content: string | Buffer };
type Route = [method: string, pattern: RegExp, handler: (c: Ctx) => Result | Promise<Result>];

const file = (name: string, type: string, content: string | Buffer) => ({ file: name, type, content });
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'export';
const ID = '([0-9a-f-]{36})';
// Files a running session depends on are not taken away underneath it.
const notRunning = (db: DB, where: { projectId?: string; assignmentId?: string }, what: string) => {
  if (runs.activeIn(db, where)) throw new HttpError(409, `An orchestrated run is in progress. Stop it before ${what}.`);
  if (sessions.runningIn(db, where)) throw new HttpError(409, `A session is running. Stop it before ${what}.`);
};
// A run's records are what know where its worktrees and branches are, so they are not deleted while any is left.
const noWorktrees = (db: DB, where: { projectId?: string; assignmentId?: string }, what: string) => {
  const left = runs.worktreesLeft(db, where);
  if (left) throw new HttpError(409, `${left} worktree${left === 1 ? '' : 's'} from an orchestrated run ${left === 1 ? 'is' : 'are'} still in the repository. Remove ${left === 1 ? 'it' : 'them'} from the run before ${what}.`);
};
// An install inside a run's worktree is removed with the worktree, not on its own.
const ownInstall = (db: DB, id: string) => {
  const row = getInstallRow(db, id);
  if (row.root) throw new HttpError(409, 'This install belongs to a unit of an orchestrated run. It is removed when the unit\'s worktree is removed.');
  return row;
};

const routes: Route[] = [
  ['GET', /^\/api\/meta$/, () => ({
    version: '0.6.1', currentPhase: CURRENT_PHASE, modules: MODULES, features: FEATURES, roadmap: ROADMAP,
    executionStates: EXECUTION_STATES, resourceProfiles: RESOURCE_PROFILE_DEFS,
  })],

  ['GET', /^\/api\/projects$/, ({ db }) => store.listProjects(db)],
  ['POST', /^\/api\/projects$/, ({ db, body }) => store.createProject(db, ProjectInput.parse(body))],
  ['GET', new RegExp(`^/api/projects/${ID}$`), ({ db, params }) => store.getProject(db, params[0])],
  ['PATCH', new RegExp(`^/api/projects/${ID}$`), ({ db, params, body }) => store.updateProject(db, params[0], ProjectPatch.parse(body))],
  ['DELETE', new RegExp(`^/api/projects/${ID}$`), ({ db, dataDir, params }) => { notRunning(db, { projectId: params[0] }, 'removing the project'); noWorktrees(db, { projectId: params[0] }, 'removing the project'); if (comms.hasWorkflow(db, params[0])) throw new HttpError(409, 'This project holds a task-manager workflow, whose records and history would be deleted with it. It cannot be removed.'); store.deleteProject(db, params[0]); shots.removeStore(dataDir, params[0]); }],
  ['POST', new RegExp(`^/api/projects/${ID}/open$`), ({ db, params }) => store.openProject(db, params[0])],
  ['POST', new RegExp(`^/api/projects/${ID}/rescan$`), ({ db, params }) => store.rescanProject(db, params[0])],

  ['GET', /^\/api\/policies$/, ({ db, query }) => store.listPolicies(db, query.get('projectId'))],
  ['POST', /^\/api\/policies$/, ({ db, body }) => store.createPolicy(db, PolicyInput.parse(body))],
  ['PATCH', /^\/api\/policies\/([\w-]{1,64})$/, ({ db, params, body }) => store.updatePolicy(db, params[0], PolicyPatch.parse(body))],
  ['DELETE', /^\/api\/policies\/([\w-]{1,64})$/, ({ db, params }) => store.deletePolicy(db, params[0])],

  ['GET', /^\/api\/agents$/, ({ db }) => store.listAgents(db)],
  ['GET', /^\/api\/agents\/manifest\.json$/, ({ db }) =>
    file('codestar-agents.manifest.json', 'application/json', JSON.stringify(agentManifest(store.listAgents(db)), null, 2) + '\n')],
  ['GET', /^\/api\/agents\/([a-z-]{1,64})\.md$/, ({ db, params }) => {
    const agent = store.getAgent(db, params[0]);
    return file(`${agent.id}.md`, 'text/markdown', agentMarkdown(agent));
  }],
  ['PATCH', /^\/api\/agents\/([a-z-]{1,64})$/, ({ db, params, body }) => store.updateAgent(db, params[0], AgentPatch.parse(body))],
  ['POST', /^\/api\/agents\/([a-z-]{1,64})\/reset$/, ({ db, params }) => store.resetAgent(db, params[0])],

  ['GET', /^\/api\/settings$/, ({ db, llm }) => ({ settings: store.getSettings(db), llmConfigured: !!llm, models: ANALYSIS_MODELS, pricesAsOf: PRICES_AS_OF })],
  ['PATCH', /^\/api\/settings$/, ({ db, body }) => store.updateSettings(db, SettingsPatch.parse(body))],
  ['GET', /^\/api\/audit$/, ({ db }) => store.listAudit(db)],

  ['GET', new RegExp(`^/api/assignments/${ID}/analyses$`), ({ db, params }) => store.listAnalyses(db, params[0])],
  ['GET', new RegExp(`^/api/assignments/${ID}/analysis-estimate$`), ({ db, params }) => estimates(db, params[0])],
  ['POST', new RegExp(`^/api/assignments/${ID}/analyse$`), ({ db, llm, params, body }) => {
    const input = AnalyseInput.parse(body);
    return analyse(db, llm, params[0], input.mode, input.model);
  }],
  ['GET', new RegExp(`^/api/assignments/${ID}/scope-requests$`), ({ db, params }) => { store.getAssignment(db, params[0]); return store.listScopeRequests(db, params[0]); }],
  ['POST', new RegExp(`^/api/assignments/${ID}/scope-requests$`), ({ db, params, body }) => store.createScopeRequest(db, params[0], ScopeRequestInput.parse(body))],
  ['POST', new RegExp(`^/api/scope-requests/${ID}/decide$`), ({ db, params, body }) => store.decideScopeRequest(db, params[0], ScopeDecision.parse(body).decision)],

  ['GET', new RegExp(`^/api/assignments/${ID}/team$`), ({ db, params }) => teamFor(db, params[0]).team],
  ['GET', new RegExp(`^/api/assignments/${ID}/team/manifest\\.json$`), ({ db, params }) => {
    const { assignment, team } = teamFor(db, params[0]);
    return file(`team-${slug(assignment.title)}.manifest.json`, 'application/json', JSON.stringify(teamManifest(team, assignment.title), null, 2) + '\n');
  }],
  ['GET', new RegExp(`^/api/assignments/${ID}/team/deployment\\.md$`), ({ db, params }) => {
    const { assignment, team } = teamFor(db, params[0]);
    return file(`deployment-${slug(assignment.title)}.md`, 'text/markdown', deploymentInstructions(team, assignment.title));
  }],
  ['GET', new RegExp(`^/api/assignments/${ID}/team/agents/([a-z][a-z0-9-]{1,62})\\.md$`), ({ db, params }) => {
    const { assignment, team } = teamFor(db, params[0]);
    const agent = team.specialists.find((s) => s.id === params[1]);
    if (!agent) throw new HttpError(404, 'Specialist not found.');
    return file(`${agent.id}.md`, 'text/markdown', specialistMarkdown(agent, assignment.title));
  }],
  ['POST', new RegExp(`^/api/assignments/${ID}/team/specialist$`), ({ db, llm, params, body }) =>
    generateSpecialist(db, llm, params[0], AnalyseInput.pick({ model: true }).parse(body).model)],
  ['DELETE', new RegExp(`^/api/assignments/${ID}/team/specialist/([a-z][a-z0-9-]{1,62})$`), ({ db, params }) => store.deleteGeneratedAgent(db, params[0], params[1])],

  ['GET', /^\/api\/assignments$/, ({ db }) => store.listAssignments(db)],
  ['POST', /^\/api\/assignments$/, ({ db, body }) => store.createAssignment(db, AssignmentInput.parse(body))],
  ['GET', new RegExp(`^/api/assignments/${ID}$`), ({ db, params }) => store.getAssignment(db, params[0])],
  ['PATCH', new RegExp(`^/api/assignments/${ID}$`), ({ db, params, body }) => store.updateAssignment(db, params[0], AssignmentPatch.parse(body))],
  ['DELETE', new RegExp(`^/api/assignments/${ID}$`), ({ db, params }) => {
    notRunning(db, { assignmentId: params[0] }, 'deleting the mission'); noWorktrees(db, { assignmentId: params[0] }, 'deleting the mission');
    // (M3) The Director's stage approvals name the mission; they are records, not to be deleted with it.
    if (db.prepare('SELECT 1 FROM stage_assignments WHERE assignment_id = ?').get(params[0])) throw new HttpError(409, 'A workflow stage assignment names this mission. It cannot be deleted while that record exists.');
    return store.deleteAssignment(db, params[0]);
  }],
  ['GET', new RegExp(`^/api/assignments/${ID}/claude-prompt\\.md$`), ({ db, params }) => {
    const { assignment, team } = teamFor(db, params[0]);
    const project = assignment.projectId ? store.getProject(db, assignment.projectId) : null;
    return file(`claude-code-prompt-${slug(assignment.title)}.md`, 'text/markdown',
      claudeCodePrompt(assignment, project, store.activePolicies(db, assignment.projectId), store.listScopeRequests(db, assignment.id), team, deploymentInstructions(team, assignment.title)));
  }],
  ['GET', new RegExp(`^/api/assignments/${ID}/export\\.(md|json)$`), ({ db, params }) => {
    const a = store.getAssignment(db, params[0]);
    const project = a.projectId ? store.getProject(db, a.projectId) : null;
    const policies = store.activePolicies(db, a.projectId);
    const name = `assignment-${slug(a.title)}`;
    const scopeRequests = store.listScopeRequests(db, a.id);
    if (params[1] === 'md') return file(`${name}.md`, 'text/markdown', assignmentMarkdown(a, project, policies, scopeRequests));
    const payload = {
      generator: 'CodeStar Mission Control', format: 'codestar-assignment/1',
      note: 'Defines work only. Nothing in this file shows that work, agents, or tests have been run.',
      assignment: a,
      scopeRequests,
      project: project && { id: project.id, name: project.name, path: project.path },
      standingRules: policies.map((p) => ({ id: p.id, scope: p.scope, rule: p.rule })),
    };
    return file(`${name}.json`, 'application/json', JSON.stringify(payload, null, 2) + '\n');
  }],

  ['GET', /^\/api\/handoffs$/, ({ db }) => store.listHandoffs(db)],
  ['POST', /^\/api\/handoffs$/, ({ db, body }) => {
    const input = HandoffInput.parse(body);
    // A final handoff for a mission starts with what its hooks recorded: test runs and failures still open.
    // Since Phase 5 it also starts with what its sessions reported: usage, edited files, subagents and early endings.
    // Since Phase 6 a run adds its units, branches and outcomes to the same sections, after the session lines.
    if (input.kind !== 'final' || !input.assignmentId) return store.createHandoff(db, input);
    const evidence: Record<string, string> = { ...history.handoffEvidence(db, input.assignmentId), ...sessions.sessionEvidence(db, input.assignmentId) };
    for (const [key, lines] of Object.entries(runs.runEvidence(db, input.assignmentId))) if (lines) evidence[key] = [evidence[key], lines].filter(Boolean).join('\n');
    return store.createHandoff(db, input, evidence);
  }],
  ['PATCH', new RegExp(`^/api/handoffs/${ID}$`), ({ db, params, body }) => store.updateHandoff(db, params[0], HandoffPatch.parse(body))],
  ['DELETE', new RegExp(`^/api/handoffs/${ID}$`), ({ db, params }) => store.deleteHandoff(db, params[0])],
  ['GET', new RegExp(`^/api/handoffs/${ID}/export\\.md$`), ({ db, params }) => {
    const h = store.getHandoff(db, params[0]);
    const assignment = h.assignmentId ? store.getAssignment(db, h.assignmentId) : null;
    return file(`handoff-${h.kind}-${slug(h.title)}.md`, 'text/markdown', handoffMarkdown(h, store.getProject(db, h.projectId), assignment));
  }],

  // ---------- Phase 3: reversible installs, hook decisions, recorded test runs ----------
  ['GET', new RegExp(`^/api/assignments/${ID}/install-plan$`), ({ db, params, baseUrl }) => planInstall(db, params[0], baseUrl)],
  ['POST', new RegExp(`^/api/assignments/${ID}/install$`), ({ db, params, baseUrl }) => install(db, params[0], baseUrl)],
  ['POST', new RegExp(`^/api/installs/${ID}/uninstall$`), ({ db, params }) => { notRunning(db, { projectId: ownInstall(db, params[0]).project_id }, 'uninstalling enforcement'); return uninstall(db, params[0]); }],
  ['POST', new RegExp(`^/api/installs/${ID}/refresh$`), ({ db, params, baseUrl }) => { notRunning(db, { projectId: ownInstall(db, params[0]).project_id }, 'updating the installed files'); return refresh(db, params[0], baseUrl); }],
  ['GET', new RegExp(`^/api/assignments/${ID}/enforcement$`), ({ db, params }) => enforcementFor(db, params[0])],
  ['POST', new RegExp(`^/api/assignments/${ID}/retry-reasons$`), ({ db, params, body }) => recordRetryReason(db, params[0], RetryReasonInput.parse(body))],
  ['POST', new RegExp(`^/api/test-runs/${ID}/classify$`), ({ db, params, body }) => reclassify(db, params[0], ClassificationInput.parse(body).classification)],
  ['POST', new RegExp(`^/api/hooks/${ID}/pre$`), ({ db, params, body }) => preToolUse(db, params[0], body)],
  ['POST', new RegExp(`^/api/hooks/${ID}/post$`), ({ db, params, body }) => postToolUse(db, params[0], body)],

  // ---------- Phase 4: Git history, the long-term record, feature inventory, screenshots ----------
  ['GET', new RegExp(`^/api/projects/${ID}/history$`), ({ db, params }) => history.getHistory(db, params[0])],
  ['POST', new RegExp(`^/api/projects/${ID}/history/read$`), ({ db, params }) => history.readHistory(db, params[0])],
  ['GET', new RegExp(`^/api/projects/${ID}/commits/([0-9a-f]{7,64})/diff$`), ({ db, params }) => history.commitDiff(db, params[0], params[1])],
  ['GET', new RegExp(`^/api/projects/${ID}/compare$`), ({ db, params, query }) => {
    const input = CompareInput.parse({ from: query.get('from') ?? '', to: query.get('to') ?? '' });
    return history.compare(db, params[0], input.from, input.to);
  }],
  ['GET', new RegExp(`^/api/projects/${ID}/records$`), ({ db, params }) => history.listRecords(db, params[0])],
  ['GET', new RegExp(`^/api/projects/${ID}/record-candidates$`), ({ db, params }) => history.recordCandidates(db, params[0])],
  ['POST', new RegExp(`^/api/projects/${ID}/records$`), ({ db, params, body }) => history.createRecord(db, params[0], RecordInput.parse(body))],
  ['PATCH', new RegExp(`^/api/records/${ID}$`), ({ db, params, body }) => history.updateRecord(db, params[0], RecordPatch.parse(body))],
  ['DELETE', new RegExp(`^/api/records/${ID}$`), ({ db, params }) => history.deleteRecord(db, params[0])],

  ['GET', new RegExp(`^/api/projects/${ID}/inventory$`), ({ db, params }) => inventory.listInventory(db, params[0])],
  ['GET', new RegExp(`^/api/projects/${ID}/inventory/scan$`), ({ db, params }) => inventory.scanInventory(db, params[0])],
  ['POST', new RegExp(`^/api/projects/${ID}/inventory$`), ({ db, params, body }) => inventory.createItem(db, params[0], InventoryInput.parse(body))],
  ['PATCH', new RegExp(`^/api/inventory/${ID}$`), ({ db, params, body }) => inventory.updateItem(db, params[0], InventoryPatch.parse(body))],
  ['DELETE', new RegExp(`^/api/inventory/${ID}$`), ({ db, params }) => inventory.deleteItem(db, params[0])],

  ['GET', new RegExp(`^/api/projects/${ID}/screenshots$`), ({ db, params }) => shots.listScreenshots(db, params[0])],
  ['POST', new RegExp(`^/api/projects/${ID}/screenshots/collect$`), ({ db, dataDir, params, body }) => shots.collect(db, dataDir, params[0], CollectInput.parse(body))],
  ['GET', new RegExp(`^/api/screenshots/${ID}/image\\.png$`), ({ db, dataDir, params }) => file('screenshot.png', 'image/png', shots.imageBytes(db, dataDir, params[0]))],
  ['GET', new RegExp(`^/api/screenshots/${ID}/compare/${ID}$`), ({ db, dataDir, params }) => shots.compareScreenshots(db, dataDir, params[0], params[1])],
  ['GET', new RegExp(`^/api/screenshots/${ID}/difference/${ID}\\.png$`), ({ db, dataDir, params }) => file('difference.png', 'image/png', shots.diffImage(db, dataDir, params[0], params[1]))],
  ['POST', new RegExp(`^/api/screenshots/${ID}/baseline$`), ({ db, params }) => shots.setBaseline(db, params[0])],
  ['DELETE', new RegExp(`^/api/screenshots/${ID}$`), ({ db, dataDir, params }) => shots.deleteScreenshot(db, dataDir, params[0])],

  // ---------- Phase 5: managed sessions ----------
  ['GET', new RegExp(`^/api/assignments/${ID}/launch-plan$`), ({ db, supervisor, params }) => sessions.launchPlan(db, supervisor.claudeBin, params[0])],
  ['GET', new RegExp(`^/api/assignments/${ID}/sessions$`), ({ db, params }) => { store.getAssignment(db, params[0]); return sessions.listSessions(db, { assignmentId: params[0] }); }],
  ['POST', new RegExp(`^/api/assignments/${ID}/sessions$`), ({ supervisor, params, body }) => supervisor.launch(params[0], LaunchInput.parse(body))],
  ['GET', /^\/api\/sessions$/, ({ db, query }) => sessions.listSessions(db, { projectId: query.get('projectId') })],
  ['GET', new RegExp(`^/api/sessions/${ID}$`), ({ db, params }) => sessions.getSession(db, params[0])],
  ['GET', new RegExp(`^/api/sessions/${ID}/events$`), ({ db, params, query }) => sessions.listEvents(db, params[0], Math.max(0, Number(query.get('after')) || 0))],
  ['POST', new RegExp(`^/api/sessions/${ID}/stop$`), ({ db, supervisor, params }) => {
    if (sessions.getSession(db, params[0]).role !== 'single') throw new HttpError(409, 'This session belongs to an orchestrated run. Stop the run instead.');
    return supervisor.stop(params[0]);
  }],

  // ---------- Phase 6: orchestrated runs in worktrees ----------
  ['GET', new RegExp(`^/api/assignments/${ID}/run-plan$`), ({ db, dataDir, params }) => runs.runPlan(db, dataDir, params[0])],
  ['GET', new RegExp(`^/api/assignments/${ID}/runs$`), ({ db, params }) => { store.getAssignment(db, params[0]); return runs.listRuns(db, { assignmentId: params[0] }); }],
  ['POST', new RegExp(`^/api/assignments/${ID}/runs$`), ({ orchestrator, params, body, baseUrl }) => orchestrator.start(params[0], RunInput.parse(body), baseUrl)],
  ['GET', /^\/api\/runs$/, ({ db, query }) => runs.listRuns(db, { projectId: query.get('projectId') })],
  ['GET', new RegExp(`^/api/runs/${ID}$`), ({ db, params }) => runs.getRun(db, params[0])],
  ['POST', new RegExp(`^/api/runs/${ID}/stop$`), ({ orchestrator, params }) => orchestrator.stop(params[0])],
  ['GET', new RegExp(`^/api/units/${ID}/result$`), ({ db, params }) => runs.unitResult(db, params[0])],
  ['POST', new RegExp(`^/api/units/${ID}/remove$`), ({ orchestrator, params, body }) => orchestrator.removeUnit(params[0], RemoveInput.parse(body).confirm)],

  // ---------- Program intelligence: the model, the planner and the approval gate ----------
  ['GET', new RegExp(`^/api/projects/${ID}/program$`), ({ db, params }) => program.getGraph(db, params[0])],
  ['POST', new RegExp(`^/api/projects/${ID}/program/refresh$`), ({ db, params }) => program.refreshProgram(db, params[0])],
  ['POST', new RegExp(`^/api/projects/${ID}/program/nodes$`), ({ db, params, body }) => program.createNode(db, params[0], NodeInput.parse(body))],
  ['PATCH', new RegExp(`^/api/program/nodes/${ID}$`), ({ db, params, body }) => program.updateSheet(db, params[0], SheetPatch.parse(body))],
  ['DELETE', new RegExp(`^/api/program/nodes/${ID}$`), ({ db, params }) => program.deleteNode(db, params[0])],
  ['GET', new RegExp(`^/api/projects/${ID}/screens$`), ({ db, params }) => screens.screensView(db, params[0])],
  ['GET', new RegExp(`^/api/projects/${ID}/screens/capture-handoff\\.md$`), ({ db, params }) => file('capture-screens-handoff.md', 'text/markdown', screens.captureHandoff(db, params[0]))],
  ['GET', new RegExp(`^/api/program/nodes/${ID}/candidates$`), ({ db, params }) => program.fileCandidates(db, params[0])],
  ['POST', new RegExp(`^/api/projects/${ID}/program/analyse$`), ({ db, params, body }) => planner.recommend(db, params[0], Array.isArray((body as any)?.keys) ? (body as any).keys.filter((k: unknown) => typeof k === 'string').slice(0, 200) : [])],
  ['GET', new RegExp(`^/api/projects/${ID}/proposals$`), ({ db, params }) => planner.listProposals(db, params[0])],
  ['POST', new RegExp(`^/api/projects/${ID}/proposals$`), ({ db, params, body }) => planner.createProposal(db, params[0], ProposalInput.parse(body))],
  ['PATCH', new RegExp(`^/api/proposals/${ID}$`), ({ db, params, body }) => planner.updateProposal(db, params[0], ProposalPatch.parse(body))],
  ['DELETE', new RegExp(`^/api/proposals/${ID}$`), ({ db, params }) => planner.deleteProposal(db, params[0])],
  ['POST', new RegExp(`^/api/proposals/${ID}/workflow$`), ({ db, params }) => planner.generateWorkflow(db, params[0])],
  ['GET', new RegExp(`^/api/proposals/${ID}/plan$`), ({ db, params }) => planner.planOf(db, params[0])],
  ['GET', new RegExp(`^/api/proposals/${ID}/prompt\\.md$`), ({ db, params }) => file(`workflow-${slug(planner.getProposal(db, params[0]).title)}.md`, 'text/markdown', planner.conciseMarkdown(db, params[0]))],
  ['GET', new RegExp(`^/api/proposals/${ID}/exchange\\.md$`), ({ db, params }) => file(`exchange-${slug(planner.getProposal(db, params[0]).title)}.md`, 'text/markdown', planner.exchangeMarkdown(db, params[0]))],
  ['POST', new RegExp(`^/api/proposals/${ID}/approve$`), ({ db, params, body }) => { ApproveInput.parse(body); return planner.approve(db, params[0]); }],
  ['POST', new RegExp(`^/api/proposals/${ID}/outcome$`), ({ db, params }) => planner.recordOutcome(db, params[0])],

  // ---------- Task manager (M1): workflows, stages, tasks, gates, the shared log, checklist import ----------
  // Every write here is the Director's (the local user's). Agents get their own scoped route in M2.
  ['GET', new RegExp(`^/api/projects/${ID}/workflows$`), ({ db, params }) => tasks.listWorkflows(db, params[0])],
  ['POST', new RegExp(`^/api/projects/${ID}/workflows/import/preview$`), ({ db, params, body }) => tasks.previewImport(db, params[0], ImportInput.parse(body))],
  ['POST', new RegExp(`^/api/projects/${ID}/workflows/import$`), ({ db, params, body }) => tasks.confirmImport(db, params[0], ImportConfirm.parse(body))],
  ['GET', new RegExp(`^/api/workflows/${ID}$`), ({ db, params }) => tasks.getWorkflow(db, params[0])],
  ['GET', new RegExp(`^/api/workflows/${ID}/imports$`), ({ db, params }) => tasks.listImports(db, params[0])],
  ['GET', new RegExp(`^/api/workflows/${ID}/notes$`), ({ db, params, query }) => comms.listNoteViews(db, params[0], 'DIRECTOR', noteFilter(query))],
  ['GET', new RegExp(`^/api/workflows/${ID}/export/checklist/([A-Z])\\.md$`), ({ db, params }) => { const c = tasks.checklistMarkdown(db, params[0], params[1]); return file(c.name, 'text/markdown', c.content); }],
  ['GET', new RegExp(`^/api/workflows/${ID}/export/shared-log\\.md$`), ({ db, params }) => file('SHARED-AGENT-LOG.md', 'text/markdown', tasks.sharedLogMarkdown(db, params[0]))],
  ['GET', new RegExp(`^/api/workflows/${ID}/export/handoff\\.md$`), ({ db, params }) => file('PROJECT-HANDOFF.md', 'text/markdown', tasks.workflowHandoffMarkdown(db, params[0]))],
  ['GET', new RegExp(`^/api/tasks/${ID}/history$`), ({ db, params }) => tasks.taskHistory(db, params[0])],
  ['POST', new RegExp(`^/api/tasks/${ID}/status$`), ({ db, params, body }) => tasks.setTaskStatus(db, params[0], TaskStatusInput.parse(body))],
  ['POST', new RegExp(`^/api/tasks/${ID}/dependencies$`), ({ db, params, body }) => tasks.addTaskDependency(db, params[0], TaskDependencyInput.parse(body).dependsOn)],
  ['GET', new RegExp(`^/api/stages/${ID}/history$`), ({ db, params }) => tasks.stageHistory(db, params[0])],
  ['POST', new RegExp(`^/api/stages/${ID}/status$`), ({ db, params, body }) => tasks.setStageStatus(db, params[0], StageStatusInput.parse(body))],
  ['PATCH', new RegExp(`^/api/stages/${ID}/record$`), ({ db, params, body }) => tasks.patchStageRecord(db, params[0], StageRecordPatch.parse(body))],
  ['POST', new RegExp(`^/api/stages/${ID}/gates$`), ({ db, params, body }) => tasks.approveGate(db, params[0], GateInput.parse(body))],
  ['POST', new RegExp(`^/api/gates/${ID}/revoke$`), ({ db, params, body }) => tasks.revokeGate(db, params[0], GateRevokeInput.parse(body).reason)],

  // ---------- Agent communication (M2) ----------
  // The Director's: credentials, notes, resolution, reading place, reassignment.
  ['GET', new RegExp(`^/api/workflows/${ID}/credentials$`), ({ db, params }) => comms.listCredentials(db, params[0])],
  ['POST', new RegExp(`^/api/workflows/${ID}/credentials$`), ({ db, params, body }) => comms.issueCredential(db, params[0], CredentialInput.parse(body))],
  ['POST', new RegExp(`^/api/credentials/${ID}/revoke$`), ({ db, params, body }) => comms.revokeCredential(db, params[0], CredentialRevokeInput.parse(body).reason)],
  ['POST', new RegExp(`^/api/workflows/${ID}/notes$`), ({ db, params, body }) => comms.directorNote(db, params[0], DirectorNoteInput.parse(body))],
  ['POST', new RegExp(`^/api/workflows/${ID}/notes/read$`), ({ db, params, body }) => comms.markRead(db, params[0], 'DIRECTOR', ReadInput.parse(body).upTo)],
  ['POST', new RegExp(`^/api/workflows/${ID}/notes/${ID}/resolve$`), ({ db, params, body }) => comms.resolveNote(db, params[0], params[1], 'DIRECTOR', ResolveInput.parse(body))],
  ['POST', new RegExp(`^/api/tasks/${ID}/assign$`), ({ db, params, body }) => comms.assignTask(db, params[0], AssignInput.parse(body))],
  // The agent's: identity from the credential in the Authorization header only.
  ['GET', /^\/api\/agent\/whoami$/, ({ db, auth }) => comms.whoami(db, comms.authenticate(db, auth))],
  ['GET', /^\/api\/agent\/tasks$/, ({ db, auth }) => comms.agentTasks(db, comms.authenticate(db, auth))],
  ['GET', /^\/api\/agent\/notes$/, ({ db, auth, query }) => { const c = comms.authenticate(db, auth); return comms.listNoteViews(db, c.workflowId, c.ownerKey, noteFilter(query)); }],
  ['POST', /^\/api\/agent\/notes$/, ({ db, auth, body }) => comms.agentNote(db, comms.authenticate(db, auth), AgentNoteInput.parse(body))],
  ['POST', /^\/api\/agent\/notes\/read$/, ({ db, auth, body }) => { const c = comms.authenticate(db, auth); return comms.markRead(db, c.workflowId, c.ownerKey, ReadInput.parse(body).upTo); }],
  ['POST', new RegExp(`^/api/agent/notes/${ID}/resolve$`), ({ db, auth, params, body }) => comms.agentResolve(db, comms.authenticate(db, auth), params[0], ResolveInput.parse(body))],
  ['POST', /^\/api\/agent\/tasks\/((?:A[12]|B[12]|C[12]|D[12]|N1|F[123])\.\d{2})\/status$/, ({ db, auth, params, body }) => comms.agentTaskStatus(db, comms.authenticate(db, auth), params[0], AgentTaskInput.parse(body))],
  ['POST', /^\/api\/agent\/stages\/([A-Z]\d)\/report$/, ({ db, auth, params, body }) => comms.agentReport(db, comms.authenticate(db, auth), params[0], AgentReportInput.parse(body))],

  // ---------- Stage orchestration (M3) ----------
  // What the installed Claude Code supports, and each session model as configured or as a session reported it.
  ['GET', /^\/api\/session-models$/, ({ db, supervisor, query }) => stages.sessionModels(db, supervisor.claudeBin, query.get('refresh') === '1')],
  // The Director's stage assignment: who carries a stage out, managed or manual, read-only or edit, with what model.
  ['GET', new RegExp(`^/api/stages/${ID}/recommendations$`), ({ db, params, query }) => stages.recommendations(db, params[0], z.string().uuid().parse(query.get('assignmentId')))],
  ['GET', new RegExp(`^/api/stages/${ID}/assignments$`), ({ db, params }) => stages.stageAssignments(db, params[0])],
  ['POST', new RegExp(`^/api/stages/${ID}/assignments$`), ({ db, params, body }) => stages.approveAssignment(db, params[0], StageAssignmentInput.parse(body))],
  // A stage launch: the plan (nothing starts), then the Director's confirmed launch of one unit.
  ['GET', new RegExp(`^/api/stages/${ID}/launch-plan$`), ({ db, dataDir, supervisor, params, query }) => runs.stagePlan(db, dataDir, supervisor.claudeBin, params[0], query.get('continueFrom') ? z.string().uuid().parse(query.get('continueFrom')) : undefined)],
  ['POST', new RegExp(`^/api/stages/${ID}/launch$`), ({ orchestrator, params, body, baseUrl }) => orchestrator.launchStage(params[0], StageLaunchInput.parse(body), baseUrl)],
  // Exports: composed from records, starting nothing.
  ['GET', new RegExp(`^/api/stages/${ID}/handoff\\.md$`), ({ db, params }) => { const s = stages.stageRow(db, params[0]); return file(`${s.key}-handoff.md`, 'text/markdown', stages.stageHandoffMarkdown(db, params[0])); }],
  ['GET', new RegExp(`^/api/workflows/${ID}/final-handoff\\.md$`), ({ db, params }) => file('final-handoff.md', 'text/markdown', stages.finalHandoffMarkdown(db, params[0], (id) => runs.unitResult(db, id)))],
  // Notifications: durable, de-duplicated, read and acknowledged once each. Desktop delivery is reported apart.
  ['GET', /^\/api\/notifications$/, ({ db, query }) => stages.listNotifications(db, { projectId: query.get('projectId'), workflowId: query.get('workflowId'), unread: query.get('unread') === '1', limit: Number(query.get('limit')) || undefined })],
  ['POST', new RegExp(`^/api/notifications/${ID}/read$`), ({ db, params }) => stages.markNotification(db, params[0], 'read')],
  ['POST', new RegExp(`^/api/notifications/${ID}/acknowledge$`), ({ db, params }) => stages.markNotification(db, params[0], 'acknowledged')],
  ['GET', /^\/api\/notification-settings$/, ({ db }) => stages.notificationSettings(db)],
  ['PATCH', /^\/api\/notification-settings$/, ({ db, body }) => stages.setNotificationSettings(db, NotificationSettingsPatch.parse(body).desktop)],
];
// After a change to a workflow's records, the stage notifications the records now call for (idempotent).
const SWEEP_AFTER = /^\/api\/(?:agent|stages|tasks|gates|workflows|projects\/[0-9a-f-]{36}\/workflows)\//;

function noteFilter(q: URLSearchParams) {
  const flag = (k: string) => q.get(k) === '1' || q.get(k) === 'true';
  return {
    stage: q.get('stage') ?? undefined, author: q.get('author') ?? undefined, kind: q.get('kind') ?? undefined, to: q.get('to') ?? undefined,
    mentions: flag('mentions'), unread: flag('unread'), open: flag('open'), limit: q.has('limit') ? Number(q.get('limit')) || undefined : undefined,
  };
}

const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);
const isLocal = (hostHeader: string | undefined) => {
  try {
    return !!hostHeader && LOCAL_HOSTS.has(new URL(`http://${hostHeader}`).hostname);
  } catch {
    return false;
  }
};

async function readJson(req: IncomingMessage, limit = 1_000_000): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new HttpError(413, 'Request body too large.');
    chunks.push(chunk);
  }
  if (size === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpError(400, 'Request body is not valid JSON.');
  }
}

function send(res: ServerResponse, status: number, type: string, body: string | Buffer, headers: Record<string, string> = {}) {
  res.writeHead(status, { 'Content-Type': typeof body === 'string' ? `${type}; charset=utf-8` : type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers });
  res.end(body);
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json',
};

function serveStatic(staticDir: string, pathname: string, res: ServerResponse) {
  const root = resolve(staticDir);
  let target = resolve(join(root, normalize(decodeURIComponent(pathname))));
  if (!target.startsWith(root)) target = root;
  if (!existsSync(target) || statSync(target).isDirectory()) target = join(root, 'index.html'); // single-page app fallback
  if (!existsSync(target)) return send(res, 503, 'text/plain', 'The UI has not been built. Run `npm start`, or `npm run dev` for development.');
  res.writeHead(200, { 'Content-Type': MIME[extname(target)] ?? 'application/octet-stream', 'X-Content-Type-Options': 'nosniff' });
  createReadStream(target).pipe(res);
}

// `llm` is the model client. Left undefined, it is built from ANTHROPIC_API_KEY (null when there is no key).
// `claudeBin` is the program a session runs; tests pass a stand-in so no real session is ever started by them.
// `notifyBin` is the program a desktop notification is handed to (macOS `osascript` by default); tests pass a stand-in.
export function createApp(options: { dbFile: string; staticDir?: string; llm?: LlmClient | null; claudeBin?: string; minuteMs?: number; notifyBin?: string }): { server: Server; db: DB; supervisor: sessions.Supervisor; orchestrator: runs.Orchestrator; notifier: stages.Notifier } {
  const db = openDb(options.dbFile);
  const llm = options.llm === undefined ? anthropicClient() : options.llm;
  const supervisor = sessions.createSupervisor(db, { claudeBin: options.claudeBin, minuteMs: options.minuteMs });
  const dataDir = options.dbFile === ':memory:' ? join(tmpdir(), 'mission-control-memory') : dirname(resolve(options.dbFile));
  const notifier = stages.createNotifier(db, { notifyBin: options.notifyBin });
  const orchestrator = runs.createOrchestrator(db, supervisor, dataDir, { minuteMs: options.minuteMs, notifier });
  try { notifier.sweep(); } catch (err) { console.error(err); } // what changed while Mission Control was not running
  // One way to shut down: the run is told first, so that no unit is started while its sessions are being stopped.
  const stopSessions = supervisor.shutdown;
  supervisor.shutdown = () => { orchestrator.shutdown(); stopSessions(); };

  const server = createServer(async (req, res) => {
    try {
      // The server only listens on loopback, but a hostile web page can still aim a browser at it.
      // Refusing foreign Host and Origin headers blocks DNS-rebinding and cross-site requests.
      if (!isLocal(req.headers.host)) throw new HttpError(403, 'Mission Control only accepts local requests.');
      const origin = req.headers.origin;
      if (origin && !isLocal(new URL(origin).host)) throw new HttpError(403, 'Cross-origin requests are not allowed.');

      const url = new URL(req.url ?? '/', 'http://localhost');
      const method = req.method ?? 'GET';

      if (!url.pathname.startsWith('/api/')) {
        if (method !== 'GET' && method !== 'HEAD') throw new HttpError(405, 'Method not allowed.');
        if (!options.staticDir) throw new HttpError(404, 'Not found.');
        return serveStatic(options.staticDir, url.pathname, res);
      }

      for (const [routeMethod, pattern, handler] of routes) {
        const match = method === routeMethod && pattern.exec(url.pathname);
        if (!match) continue;
        const body = method === 'POST' || method === 'PATCH' ? await readJson(req, url.pathname.startsWith('/api/hooks/') ? 32_000_000 : undefined) : undefined; // a hook payload carries the file being written
        const { address, port } = server.address() as AddressInfo;
        const baseUrl = `http://${address.includes(':') ? `[${address}]` : address}:${port}`;
        const result = (await handler({ db, llm, baseUrl, dataDir, supervisor, orchestrator, notifier, params: match.slice(1), query: url.searchParams, body, auth: req.headers.authorization })) as any;
        if (method !== 'GET' && SWEEP_AFTER.test(url.pathname)) { try { notifier.sweep(); } catch (err) { console.error(err); } }
        // Every change is logged by what it was and which record it touched. Bodies are never logged.
        // Hook calls come from a session, not the user; what they block is logged where it is decided.
        // Agent requests are audited where they are applied, under the agent's owner key.
        if (method !== 'GET' && !url.pathname.startsWith('/api/hooks/') && !url.pathname.startsWith('/api/agent/')) {
          const action = `${method} ${url.pathname.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, ':id')}`;
          store.audit(db, 'user', action, match[1] ?? (typeof result?.id === 'string' ? result.id : null));
        }
        if (result && typeof result.file === 'string' && (typeof result.content === 'string' || Buffer.isBuffer(result.content))) {
          const disposition = url.searchParams.has('download') ? { 'Content-Disposition': `attachment; filename="${result.file}"` } : undefined;
          return send(res, 200, result.type, result.content, disposition);
        }
        return send(res, 200, 'application/json', JSON.stringify(result ?? { ok: true }));
      }
      throw new HttpError(404, 'Not found.');
    } catch (err) {
      if (err instanceof ZodError) {
        const message = err.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; ');
        return send(res, 400, 'application/json', JSON.stringify({ error: message }));
      }
      if (err instanceof HttpError) return send(res, err.status, 'application/json', JSON.stringify({ error: err.message }));
      console.error(err);
      return send(res, 500, 'application/json', JSON.stringify({ error: 'Internal error. See the server log.' }));
    }
  });

  return { server, db, supervisor, orchestrator, notifier };
}
