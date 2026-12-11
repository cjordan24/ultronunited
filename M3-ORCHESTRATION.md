# M3 — Stage orchestration: contract, usage and limits

Successor `ultron-task-manager`, branch `task-manager`, 2026-12-11. Built under `HANDOFF-AGENT-TASK-MANAGER.md` § M3 and `M3-HANDOFF.md`, with the Director's decisions of 2026-12-11 (recorded in `M3-COMPLETE.md`). Code: `server/stages.ts` (new), `server/runs.ts`, `server/sessions.ts`, migration 13 in `server/db.ts`, the M3 block of `shared/schemas.ts`, and the M3 routes in `server/app.ts`. Tests: `tests/unit/stages.test.ts`.

## The model in one paragraph

A stage is carried out by **one unit at a time** of the existing scheduler. There is no second engine.
- The Director first approves a **stage assignment**: manual or managed, read-only or edit, which mission and recommended agent, which model and effort, which files, and which base commit.
- Then the Director **launches** the stage, with the confirmation ticked. The launch adds one unit to the workflow's **stage run**. This is an ordinary row of `runs` with `workflow_id` set, so there is still one running run per project, and Stop, the time limit, recovery, worktrees, hooks and trial merges are the Phase 6 ones.
- The unit's session gets a **managed credential** for the stage's owner, only in its environment. The credential is revoked when the session ends.
- **A session ending never moves the stage.** Only the agent's own report (M2) or the Director does, and only the Director verifies, approves and launches.
- **Notifications** are durable records, made by a deterministic sweep over the stored records.

## Session models (decision 1)

| ID | Label | Owner preference (from the checklists) |
|---|---|---|
| `claude-fable-5-2` | Fable 5.2 | A (design), "Fable (Opus fallback)" |
| `claude-opus-5-5` | Opus 5.5 | B (infrastructure) and others that name Opus |
| `claude-sonnet-5-5` | Sonnet 5.5 | |
| `claude-haiku-5-5` | Haiku 5.5 | |

- **`SESSION_MODELS` is separate from `ANALYSIS_MODELS`.** Analysis (`server/llm.ts`, `/api/settings`) still allows only Sonnet 5.5 and Haiku 5.5.
- **A single session, a Phase 6 run and a stage unit** may use any of the four session models. Any other ID is refused by the schema (400).
- **Status:**
  - Each model is **"configured, unverified"** until a managed session's opening event reports it.
  - After that it is **"reported"**, with the session that reported it (`GET /api/session-models`).
  - Claude Code 2.1.345 has no command that lists models, so nothing more can be discovered without starting a session.
- **No fallback.** `--fallback-model` is never passed. An owner's "Opus fallback" is shown as a preference only.
- **Model text on a session record** is one of:
  - "model X (reported by the session)";
  - "model X configured, but the session reported Y";
  - "model X (configured; the session did not report one, so unverified)".
- **Effort:** `--effort low|medium|high|xhigh|max`, passed only when the assignment names a level, and only if `claude --help` lists the option and the level. Otherwise the launch is refused.
- **Capabilities** (`capabilities` in `stages.ts`):
  - Read from `claude --version`, `claude --help` and `claude auth status`. None of these starts a session or calls a model.
  - Kept for 10 minutes; `?refresh=1` reads them again.
  - Of `auth status` only `loggedIn`, the method, the provider and the plan kind are kept. The account's e-mail address and organisation are never stored or returned.
- **Cost note:**
  - Signed in with claude.ai, the cost a session reports is Claude Code's own figure, not a bill.
  - Whether `--max-budget-usd` stops a subscription session is **unverified**.
  - Cost is only ever what the closing event reports.

## Stage assignments (`stage_assignments`, migration 13)

`POST /api/stages/:id/assignments` with:
- `execution` (`managed|manual`);
- `access` (`read-only|edit`);
- `assignmentId` (the mission whose team, scope and profile apply);
- `agentId?`, `model?`, `effort?`, `files[]` and `baseCommit?`;
- `reason`;
- `approved: true`.

It is refused when:
- the stage is complete;
- an F stage would be managed (F1–F3 are integration, preview and production authorization; Mission Control never deploys);
- the mission is in another project;
- the agent is not on the team the factory recommends for that mission;
- a managed assignment has no model;
- a read-only assignment names files;
- an edit+managed assignment names no files;
- a file is outside the mission's accepted scope;
- `baseCommit` does not resolve through `resolveCommit`.

**Records:**
- Approvals are append-only. A new approval supersedes the previous one; only `superseded_at` may be set, once (trigger).
- One current approval per stage (unique index).
- `workflow_stages.assignment_id` is set.
- A `stage_events` entry with actor `director` is written.

**Other rules:**
- An approval belongs to the stage's revision. After a reopen, the stage must be approved again before a launch.
- `GET /api/stages/:id/recommendations?assignmentId=` gives the factory's team for that mission, the owner's preferred model, and the stage's required reports. These are recommendations only.
- A mission named by a stage assignment cannot be deleted.

## Launching (`stagePlan`, `launchStage` in `runs.ts`)

`GET /api/stages/:id/launch-plan[?continueFrom=<unit>]` shows everything before anything starts:
- the exact command, with the budget shown as `<the spending limit you set>`;
- the full prompt;
- the files, access, model and status, effort, and permission mode;
- any continuation checks;
- every problem.

`POST /api/stages/:id/launch` takes `{budgetUsd 0.05–50, maxMinutes 1–240, continueFrom?, acknowledged: true}`. It starts exactly one unit, or refuses with 409 and starts nothing. **Nothing is queued.**

Refusals:
- **The stage is not ready, running, partial or blocked.** A pending stage needs its start gate first. M1 already refuses a gate while a stage it depends on is incomplete, which is how Stage 2 waits for A1, B1, C1, D1 and N1.
- **No current assignment**, an approval from an earlier revision, or a **manual** assignment.
- **A unit of the stage is already active.** One runs at a time per stage.
- **A cross-stage task dependency is not verified or deferred.** For example, A1.01, C1.01 and D1.01 wait for B's source snapshot, B1.02. This is how "B confirms the snapshot before A, C and D research" is enforced.
- **Problems with the project, the run or the cap:**
  - the project has no folder or no commit;
  - a single session is running in the project's own folder;
  - a non-workflow run is active;
  - the mission's profile cap is reached (Economy 1, Balanced 3, Thorough 5; read from `shared/features.ts`, unchanged).
- **File overlap:** an active edit unit may change the same files.
- **Open scope-change requests** on the mission.
- **What the installed Claude Code supports:** the model, `--model`, effort, or `--help`/`--version` problems.

**The unit:**
- **Name:** `stage-<key>`, so the branch is `mc/<run8>/stage-<key>`. Units carried on keep the earlier unit's name.
- **Worktree and hooks:** the unit gets its own worktree from `baseCommit` (or the project's HEAD) under `data/worktrees/`, and an install into that worktree. The install's scope is only the unit's files:
  - edit: the approved files;
  - read-only: only the stage's required reports (A1 → `A1-DESIGN.md`; B1 → `LOCAL-USAGE.md`, `B1-INFRASTRUCTURE.md`, `FILE-OWNERSHIP.md`).
- **Permission mode:** always `acceptEdits`, so a read-only unit can write and commit its report and nothing else. The allowed shell commands are the Git commands a unit needs plus the agent command. A read-only unit is not given the project's test commands.
- **Prompt:** the stage handoff (below), the agent's role, and fixed working rules. These are: this stage only, this worktree only, commit by name, use the agent command, a claim is not a verification, nobody answers questions, and finish with a report. The prompt never contains the credential.
- **Time limit:** the unit's own time limit applies. The stage run itself has no deadline, because units are added over days.
- **Records on start:**
  - the stage moves to `running` (actor `director`) if it is not already;
  - the stage's open tasks are linked to the run, unit and session.

## Managed credentials (M2 decision 2)

- **Issued at start:** `issueCredential(workflow, owner, mode 'managed', 24 h)` when the unit's session starts, with an audit entry.
- **Where the token goes:** it is passed **only** as `MC_AGENT_TOKEN` in the session's environment. It is never in the arguments, the prompt, a file or a log. The tests scan the database files, the argument list and the prompt for `mct_`.
- **Revoked:**
  - when the session ends ("The managed session ended.");
  - when the start fails;
  - at startup, for every managed credential whose unit is not active ("Mission Control restarted; the session was not observed to end.").
- **What it allows:** an agent with it can only do what M2 allows its owner (`whoami`, own tasks, notes, report).

## Continuity (`continueFrom`)

A later launch of the **same owner** may carry an earlier unit's worktree and branch on, instead of starting from a new snapshot. Every check must pass, and each is shown with its detail:
1. **Same owner.**
2. **Still held by this unit:** not removed, and not already carried on.
3. **Session state:** its session ended and nothing runs in that folder.
4. **Branch where it was left:** the branch tip equals the head recorded when the session ended.
5. **Worktree on its branch.**
6. **From the approved snapshot:** the unit's base equals the assignment's `baseCommit`, or `baseCommit` is an ancestor of the tip. This check applies only when the assignment names one.

**When the checks pass:** the earlier install is uninstalled (restoring its bytes), and a new install is made with the new unit's files. `carried_to` is set on the earlier unit.

**Protections:**
- A carried unit cannot be removed on its own.
- Removing the later unit removes the shared worktree once, with the existing confirmation for unpreserved work.
- **Nothing is discarded.** A failed check refuses the launch and leaves the worktree and branch as they are.

## Stop, restart and session end

- **Stop:** the header's Stop (`POST /api/runs/:id/stop`) stops every active unit of the stage run. Units become Cancelled and their credentials are revoked. **Stages are left as they are.**
- **Restart:** a unit whose session was not observed to end becomes Failed (the Phase 6 recovery). Its credential is revoked with the restart reason, and a `session_stopped` notification is made. **No session is started.**
- **Session end:**
  - Mission Control takes the unit's snapshot (head, commits, uncommitted files), revokes the credential and ends the unit.
  - It notifies `session_finished` or `session_stopped`, and `permission` if the session reported refused tools or hook blocks.
  - **No review, no verification and no stage change.** Nothing starts automatically.

## Notifications (`notifications`, `notification_deliveries`, `notification_settings`)

| Kind | Made when | Key (once per…) |
|---|---|---|
| `permission` | a stage unit's session reported refused tools or blocked hook calls | session |
| `session_finished` | a stage unit's session completed: "This is not the stage's result" | session |
| `session_stopped` | stopped, failed, timed out or not observed to end | session |
| `stage_partial`, `stage_blocked` | the stage history records that status (agent report or Director) | stage event |
| `stage_completion` | stage awaiting approval, no `completionProblems` (every required task **verified** by the Director, report recorded, reset safe), no unit active, and every preserved-work check passes | stage revision |
| `stage_check_failed` | as above, but a preserved-work check fails | stage revision |

**The preserved-work checks**, in order:
1. Session ended.
2. Branch kept.
3. Branch unchanged since the session ended.
4. No uncommitted work.
5. Report committed on the branch (read-only units only).

A stage carried out by hand has no unit. It gets one check, "Work preserved": ok, "cannot be checked here".

**Content:** each notification carries the stage, owner, revision, status, blockers, report path and reset safety, plus its details (checks, denials). Content cannot be changed (trigger). `read_at` and `acknowledged_at` are each set once. A second acknowledge returns 409.

**When the sweep runs:**
- at startup;
- after every write to the agent, stage, task, gate and workflow routes;
- at a stage unit's session end.

The sweep is idempotent: `INSERT OR IGNORE` on the key.

**Not notified:**
- An imported COMPLETE whose tasks are only claimed (tested).
- A Stop hook, which is never proof.
- Sessions that are not stage units (single sessions and Phase 6 runs keep their existing views).

**Routes:**
- `GET /api/notifications?projectId=&workflowId=&unread=1&limit=`
- `POST /api/notifications/:id/read`
- `POST /api/notifications/:id/acknowledge`
- `GET`/`PATCH /api/notification-settings {desktop}`

## Desktop delivery (decision 3)

- **Off by default.** `PATCH /api/notification-settings {"desktop": true}` turns it on.
- **How it is sent:** `osascript -e 'on run argv' -e 'display notification (item 2 of argv) with title (item 1 of argv)' -e 'end run' <title> <body>`, through `execFile`. There is no shell, and the title and body are arguments, never script text. Control characters are removed and a leading dash is dropped.
- **What is sent:** every kind except `session_finished`, which is in-app only.
- **Each attempt is recorded** in `notification_deliveries` (append-only) as one of:
  - **`handed-to-os`:** osascript exited 0. This means macOS accepted it, **not that anyone saw it**. Focus modes, notification settings for Script Editor and a locked screen can all hide it.
  - **`failed`:** the exit status or error, with its first line.
- **The in-app notification always stays.** On another platform, delivery is recorded as failed.
- **Tests:** a stand-in program is given through `notifyBin`. No real notification was shown by any test. Run #187 checks with a real `osascript` that arguments arrive as data (`-not a flag; "quoted" & $(not run)` came back verbatim). That check uses `return`, so it displays nothing.

## Handoffs

- **`GET /api/stages/:id/handoff.md`:** the next session's handoff, also the start of a unit's prompt. Its sections:
  - **Approved scope:** execution, access, files, model, effort and the Director's reason.
  - **Baseline and branch:** the latest unit's branch, base and head, and whether it may be carried on.
  - **Open tasks:** only this stage's tasks that are not verified or deferred.
  - **Outstanding dependencies:** unverified tasks of other stages that this stage's tasks wait for.
  - **Evidence so far:** verified tasks with their evidence, and recorded reports.
  - **Relevant notes and decisions:** Director decisions, plus entries addressed to this owner or ALL, or about this stage. Other owners' private questions are left out.

  It never contains a credential. Composing it starts nothing.
- **`GET /api/workflows/:id/final-handoff.md`:** the integration handoff, built from records only. Its sections:
  - a stage table;
  - each latest branch with its base, commits, tip and changed files, and a trial merge into the project's current branch, "computed without writing" (`git merge-tree`, objects in a temporary folder; the tests hash `.git`);
  - verified tasks with evidence;
  - deferred tasks (counted apart);
  - everything not verified, with its status, so claims are never counted as done;
  - managed sessions, with configured and reported models, the reported cost sum, and how many reported none;
  - Director decision records;
  - open blockers.

  It says that Mission Control does not merge, push or deploy.

## Limits

- **Real Claude Code:** never started in M3. Model reporting, `--effort`, the cost figure and `--max-budget-usd` under a claude.ai subscription are untested against it. They need a separately authorized real-session check (`scripts/real-run-check.ts`-style, by hand).
- **Same-user processes are not sandboxed** (as in `M2-COMMS.md`). A unit's hooks limit its edits and commands, but any process of this macOS user can read the database or call loopback routes.
- **Read-only means "no project file except its report."** The report is written and committed on the unit's own branch. It reaches the project only if someone merges it, which Mission Control never does.
- **Phase 6 runs** (`POST /api/assignments/:id/runs`) still use `unitsFor`, which skips read-only agents. Read-only work runs as stage units.
- **Mission Control's branches are `mc/<run>/stage-<key>`**, not the checklists' `united/<area>` names. Renaming or merging is the integration owner's work, by hand.
- **Notifications have no UI yet** (M4). They are reachable through the API only.
