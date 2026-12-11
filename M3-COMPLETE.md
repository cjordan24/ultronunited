# M3 — Stage orchestration, per-unit models, notifications and context handoff: complete

Successor `ultron-task-manager`, branch `task-manager`, 2026-12-11. Authorized by the Director's "Start M3" after M2. The contract, usage and limits are in `M3-ORCHESTRATION.md`.

No real Claude Code session was started, no model was called and nothing was spent: every session in the tests is `tests/fixtures/fake-claude.mjs`. Nothing was pushed or merged. Vercel, CodeStar, `cloud/`, the legacy installation and its database were not touched. The legacy backup's checksum is unchanged after the migration check. `policy.ts`, `hooks.ts`, `install.ts`, `src/**` and `shared/features.ts` are unchanged.

## Director decisions this stage was built on (2026-12-11)

1. **Session models:** four IDs (Fable 5.2, Opus 5.5, Sonnet 5.5, Haiku 5.5) in a list separate from the analysis list.
   - Each is "configured, unverified" until a managed session's opening event reports it.
   - Any other ID is refused. No fallback model is passed. Owners' model roles are preferences.
2. **Concurrency:** the existing Thorough profile (5) for United's four Stage 1 owners. `shared/features.ts` is unchanged.
3. **Desktop notifications:** macOS `osascript` through `execFile`, opt-in, with no new dependency.
   - Delivery is recorded as "handed to macOS" or "failed", never "seen".
   - The in-app notification always stays.
4. **Real-session check:** none in M3. Fake Claude only.

## What was built

**M3.01: the existing scheduler runs stages.**
- **One scheduler.** A stage launch adds one unit to the workflow's stage run (`runs.workflow_id`). Stop, recovery, worktrees, hooks and trial merges are Phase 6's.
- **Nothing is queued.** A launch over the cap, overlapping another unit's files, or waiting on an unverified cross-stage task is refused with 409 and starts nothing.
- **Per-unit model and effort**, checked against what the installed Claude Code reports (`--version`, `--help`, `auth status`).
  - The model a session reports is stored and shown next to the configured one.
  - Account e-mail and organisation are never kept.
- **The Director's stage assignment** (`stage_assignments`, append-only, superseded only):
  - manual or managed, read-only or edit;
  - agent from the factory's team, model, effort, files and base commit, with a reason.
  - F stages cannot be managed.
- **Read-only units:** hooks allow only the stage's required reports, committed on the unit's own branch.
- **Continuity:** a later launch of the same owner carries an earlier worktree and branch on, only after six shown checks pass (owner, still held, session state, branch where it was left, worktree on its branch, approved snapshot). A failed check refuses the launch and discards nothing.
- **United's rule "B confirms the snapshot first"** is enforced: A1, C1 and D1 cannot launch while B1.02 is unverified.

**M3.02: evidence, reset safety, gates, restart and Stop.**
- **A session ending, a Stop or a restart never moves a stage and never starts anything.** Each Launch needs an approved assignment for the stage's current revision and `acknowledged: true`.
- **Managed credentials:**
  - issued at a unit's session start, in its environment only (`MC_AGENT_TOKEN`);
  - revoked at session end, on start failure, and at startup for any unit not active.
- **Recorded at a unit's end:** head, commits and uncommitted files. These feed the preserved-work checks.

**M3.03: notifications and handoffs.**
- **Durable notifications:** permission, session finished (marked "not the stage's result"), session stopped, stage partial or blocked, stage completion, and completion check failed.
  - De-duplicated by session, stage event or stage revision.
  - Content cannot be changed; read and acknowledged are set once.
  - A completion needs Director-verified tasks, the report, reset safety and passing preserved-work checks. An imported COMPLETE with only claimed tasks is not announced.
- **Optional desktop delivery**, recorded apart.
- **Stage handoff** (`/api/stages/:id/handoff.md`): only open tasks, approved scope, baseline and branch, outstanding dependencies, evidence and relevant notes. It is also the start of each unit's prompt.
- **Final handoff** (`/api/workflows/:id/final-handoff.md`): built from records, with trial merges computed without writing. Claims are listed as not verified.

## Test evidence (`evidence/test-runs.jsonl`)

| Run | What | Result |
|---|---|---|
| 177 | `stages.test.ts`, first run | 7 failed, 9 passed (stage launch counted unit sessions in worktrees as sessions in the project's own folder) |
| 178 | `stages.test.ts` (`--note`: own-folder check now `root IS NULL`) | 1 failed, 15 passed (a test read the wrong notification) |
| 179 | `stages.test.ts` (`--note`) | 16 passed |
| 180 | `stages.test.ts` with the claimed-only test added | 17 passed |
| 181 | typecheck | pass |
| 182 | unit, all | 3 failed in `phase5.test.ts`: it expected Opus to be refused for a session (decision 1 allows it); the other two failed as a consequence |
| 183 | unit, all (`--note`: refused case now an ID outside the list) | **206 passed**, 14 files |
| 184 | `vite build` | pass |
| 185 | browser, `phase5.spec.ts` (changed model text in the handoff) | 37 passed |
| 186 | migration 13 on a copy of the legacy backup | version 10 → 13; 19 tables added (4 new in M3); no existing row count changed; integrity ok; 0 foreign-key problems; backup hash `e9acd3af…` unchanged |
| 186 | browser, full suite | **109 passed, 27 skipped**, the same as M1's #164 (port 4512, 5.4 min) |
| 187 | `osascript` argument check (`return`, shows nothing) | the text `-not a flag; "quoted" & $(not run)` came back verbatim, as data |

Run number 186 was given twice: the browser suite and the migration check started at the same moment (as happened once in M1). Both entries are in the file with their own logs.

**What `stages.test.ts` covers** (real server, SQLite file and throwaway Git repository):
- **Models and capabilities:** the four models start unverified; no e-mail or organisation in the response; the analysis list is unchanged; session and run inputs accept Opus and refuse unknown IDs.
- **Assignments:**
  - every refusal: F managed, no model, read-only with files, files outside scope, edit without files, an agent not on the team, bad model or effort, not approved, a bad base, an unknown mission;
  - the recommendation;
  - supersede and its trigger;
  - Director stage events;
  - the mission deletion guard.
- **Launch refusals** with zero sessions started: pending, manual, unverified B1.02, no acknowledgement.
- **A read-only A1 unit on Opus at high effort:**
  - the exact command (`--effort high`, no fallback, no `mct_`);
  - the reported model;
  - the agent command inside the session seeing owner A and its token;
  - the credential revoked;
  - no token in the database files;
  - the report committed on its branch;
  - the stage still `running`, nothing else started;
  - hooks allowing only `A1-DESIGN.md`;
  - the user's checkout hashed unchanged.
- **Continuity:** another owner refused; a moved branch refused with the worktree kept; the positive carry-on; a carried unit not removable or carried twice.
- **Concurrency:** Balanced refuses a fourth with no Pending unit; Stop cancels all, revokes every credential and moves no stage; Thorough runs A1, B1, C1 and D1 at once; overlapping edit files are refused.
- **Effort:** refused when the installed Claude Code does not list `--effort`.
- **Notifications:**
  - session finished, stopped and permission each kept apart from stage results;
  - a partial report from inside a managed session, announced once;
  - a completion refused while an untracked file is in the worktree (desktop failed, in-app kept), then announced after it is removed (handed to the stand-in with the exact `osascript` arguments; `session_finished` never sent to the desktop);
  - a manual stage, and a reopened revision announced again;
  - a claimed-only COMPLETE not announced;
  - read and acknowledge once, with the triggers.
- **Handoffs:** stage handoff contents and exclusions; final handoff with a clean trial merge, `.git` hashed unchanged.
- **Restart:** credential revoked with the restart reason, `session_stopped` made, stage unchanged, no session started.

**Mutation checks** (not recorded; each file restored and compared afterwards):

| Change | Tests failed |
|---|---|
| No revoke at session end | 3 |
| No concurrency cap | 6 |
| No cross-stage dependency check | 1 |
| Completion without preserved-work checks | 3 |
| Completion without verified tasks | 0 at first; after adding the claimed-only test, 3 |
| Continuity without checks | 4 |
| No token in the environment | 2 |

## Changed files

- **New:**
  - `server/stages.ts`, `tests/unit/stages.test.ts`;
  - `M3-ORCHESTRATION.md`, `M3-COMPLETE.md`.
- **Changed:**
  - `server/db.ts`: migration 13.
  - `shared/schemas.ts`: the session model list and effort levels; widened `LaunchInput`/`RunInput.model`; new fields on `Session`, `RunUnit` and `Run`; the M3 block.
  - `server/sessions.ts`:
    - the session model check and `--effort`;
    - the reported model stored and shown;
    - a unit's own time limit (`ownTimeLimit`).
  - `server/runs.ts`:
    - the stage plan and launch, units, continuity and credentials;
    - stage units at session end and at startup;
    - `baseOf` for per-unit bases;
    - carried units in removal.
  - `server/app.ts`:
    - the M3 routes, and the notifier with its sweep after writes;
    - the mission-deletion guard for stage assignments.
  - `tests/fixtures/fake-claude.mjs`: answers `--version`, `--help` and `auth status` (with a fake e-mail and organisation, to prove they are dropped); `FAKE:echomodel`, `FAKE:agentcall`, `FAKE:agentreport`; `MC_FAKE_NO_EFFORT`.
  - `tests/unit/phase5.test.ts` and `tests/e2e/phase5.spec.ts`: the model text is now stricter ("configured, but the session reported …", "(reported by the session)"). The refused-model case is now an ID outside the list, because Opus is allowed for sessions (decision 1).
  - `CLAUDE.md`: the Stage orchestration rules.
  - `evidence/`: runs 177–187, and the Phase 6.1 screenshots and orb measurements, which the full browser run rewrote.
- **`factory.ts` was not changed.** Recommendations use the factory's `buildTeam` through the existing `teamFor` (`server/analysis.ts`), the same path Phase 6 runs use.

## Not done, blockers, limits

- **No real session.** Model reporting, `--effort`, the reported cost and whether `--max-budget-usd` stops a claude.ai-subscription session are unverified against real Claude Code. This machine signs in with claude.ai (Max plan), so a reported cost there is Claude Code's figure, not a bill.
- **Notifications have no UI** (M4). Desktop delivery is off until turned on through `PATCH /api/notification-settings`.
- **Phase 6 runs still skip read-only agents** (`unitsFor`). Read-only work runs as stage units.
- **Branch names** are `mc/<run>/stage-<key>`, not the checklists' `united/<area>`.
- **Same-user processes are not sandboxed** (as in M2).
- **The United workflow is not imported** into the successor's own database. That waits for the United repository (M1 decision, B1.09). Everything here was tested on the fixture checklists.

## Decisions for the Director

1. **Read-only units write only their report.** A read-only unit runs in `acceptEdits` mode with hooks that allow only the stage's required report files, and commits them on its own branch. The alternative, `plan` mode, writes nothing, so the report would have to be pasted in by hand. Keep this? (Recommended.)
2. **Session notifications only for stage units.** Single sessions and Phase 6 runs keep their existing views and make no notifications. Extend them in M4, or keep as is? (Recommended: keep.)
3. **A real-session check.** One by-hand session with `scripts/real-run-check.ts`-style tooling would verify model reporting, `--effort` and the cost figure under your subscription. It would be Haiku 5.5, read-only, on a throwaway repository, with a $0.50 limit and 5 minutes. Authorize it now, before M4, or later? It needs your separate authorization either way.
4. **The Phase 5 wording change.** A session's model text now says whether the model was reported. The old text said "model X" only. Accept it? (It is in the Phase 5 handoff and tests.)

## Director decisions (2026-12-11): M3 approved

The Director answered "Take recommended steps and M4".
1. **Read-only units write only their report:** kept as built.
2. **Session notifications only for stage units:** kept. Single sessions and Phase 6 runs make no notifications.
3. **Real-session check:** not authorized yet. No recommendation was given for its timing, and a real launch needs its own explicit authorization, so it stays open. No real session is started in M4.
4. **The Phase 5 wording change:** accepted.

M4 was authorized in the same answer.

## Next stage: M4 (authorized 2026-12-11)

M4 is the interface, under `HANDOFF-AGENT-TASK-MANAGER.md` § M4. It owns `src/**` and `shared/features.ts`.
- **What M3 gives it:** these routes, all in `M3-ORCHESTRATION.md`:
  - `/api/session-models`;
  - stage assignments, recommendations, launch plan and launch;
  - stage and final handoffs;
  - notifications and their settings.
- **Ledger entries to add only once the UI works and is tested:** stage assignments, stage launches, notifications, handoffs.
- **What M4 must keep:**
  - the one-workspace rules (a stage, its assignment, its launch plan and the notification list are inspector states, not pages);
  - the header's Stop as the only Stop, visible while a stage run is Running;
  - every launch behind its confirmation;
  - no execution state on the orb that is not a stored record.
