# M3 handoff: stage orchestration, per-unit models, notifications and context handoff

Written 2026-12-11, after the Director approved M2. **Status: not started. M3 needs the Director's explicit go-ahead.** This file is all a fresh context needs to begin M3.

## Where things are

- **Successor:** `/Users/chrisjordan/Desktop/Ultron United/ultron-task-manager`, branch `task-manager`, no remote, port 4327, its own `data/`. M2 ends at commit `de1d422`; this handoff is the commit after it.
- **Brief:** `../Ultron-Agent-Task-Manager/HANDOFF-AGENT-TASK-MANAGER.md`, section "M3 — Stage orchestration, per-unit models, notifications and context handoff".
- **Checklist:** `../Ultron-Agent-Task-Manager/MANAGER-BUILD-CHECKLIST.md`, items M3.01–M3.03.
- **Shared log:** `../Ultron-Agent-Task-Manager/SHARED-AGENT-LOG.md`, posted only through `node shared-log.mjs post …`. The last entry is `e97658e5-…` (decision record, M2 approved).
- **Read first, in this order:**
  1. `CLAUDE.md`: all rules, including the Agent Task Manager and Agent communication sections.
  2. `M0-BASELINE.md`: the gaps, the file ownership plan and the implementation contract.
  3. `M1-DATA.md`: the records, states and gates.
  4. `M2-COMMS.md`: credentials, the agent API and the limits.
  5. `M2-COMPLETE.md`: the Director's decisions.
- **Node:** use the nvm default, v26.13.1. `~/.local/node` v22 cannot load `better-sqlite3`.

## M3 scope (from the brief)

**M3.01: the existing scheduler supports per-unit models, stage dependencies, read-only and manual units, and worktree continuity.**
- Extend `runs.ts`, `sessions.ts`, the planner and the run-unit data. Do not build a second run engine or scheduler.
- **Per-unit model and effort**, where the installed Claude Code supports them:
  - Discover the available models and the authentication and billing mode. Do not hard-code unsupported model IDs.
  - The owners' Fable, Opus, Sonnet and Haiku roles are preferences.
  - Show the model a managed session reports; otherwise show the configured model, marked unverified.
- **Read-only research units** with approved access. They make no edits.
- The Director approves stage assignments explicitly and chooses manual or managed execution. The factory stays the source of recommended agents.
- **Continuity:** reuse a preserved branch or worktree at a later authorized stage only after verifying its owner, snapshot and session state. Never silently discard work. A read-only stage may use a confirmed snapshot.
- **Keep:** overlap checks, worktree policy, budgets, time limits, Stop and recovery. Four simultaneous agents need a profile that allows four.

**M3.02: stage evidence, reset safety, Director gates, and restart and Stop behaviour are verified.**
- Nothing starts automatically when a session ends or is reset. The Director confirms each stage and each launch.

**M3.03: durable notifications and short stage and final handoff exports are tested, and delivery limits are documented.**
- **When a notification is made:** a durable in-app notification only after a verified status, a report, and the preserved-work checks.
  - It carries the stage, owner, status, blockers, report and reset safety.
  - It is de-duplicated by stage revision or event.
  - Its unread or acknowledged state is kept.
  - Desktop delivery is reported separately.
- **What is distinguished:** permission requests, an ordinary response finishing, a session stopping, a stage that is partial or blocked, and a verified stage completion. A Stop hook alone is never proof.
- **The desktop adapter** is optional and tested explicitly. If it fails, the in-app alert stays.
- **The next-stage handoff** contains only the assigned unchecked tasks, approved scope, baseline and branch, relevant notes and decisions, evidence, and outstanding dependencies. The final handoff is built from verified records.

**United workflow rules:**
- B confirms the source snapshot before A, C and D begin research that depends on it. B1 may run while other read-only work runs.
- A1, C1, D1, B1 and N1 must be ready before the Director approves Stage 2.
- The Stage 2 stages run in parallel only where their contracts allow.
- F1, F2 and F3 are integration authorization, preview and rollback evidence, and production authorization. The manager exports the integration handoff and never deploys.

**Deliverables:** `M3-ORCHESTRATION.md`, tests and notification evidence, `M3-COMPLETE.md`. Then stop.

## What M3 starts from (gaps found in M0, still open)

1. **One model per run, Sonnet 5.5 or Haiku 5.5 only.**
   - `runs.ts:365` and `sessions.ts:354` and `:367` check against `ANALYSIS_MODELS` (`shared/schemas.ts:222`).
   - Approved exception (M0 decision 5): a **session model list separate from the analysis list**.
   - The analysis list and `server/llm.ts` stay as they are.
2. **Units come only from agents that edit files.** `unitsFor` (`runs.ts:91`) skips read-only agents.
3. **The team is capped by the resource profile** (`RESOURCE_PROFILE_DEFS`, `shared/features.ts:112–114`: Economy 1, Balanced 3, Thorough 5; used in `factory.ts:57`). That file belongs to M4. M3 reads the profiles and does not change them.
4. **A run is one-shot.** Nothing carries a worktree forward to a later stage.
5. **Approved exception: an optional native notification adapter.**

## What M2 provides

- **Credentials** (`server/comms.ts`: `issueCredential`, `revokeCredential`). Director decision 2: when the Director presses Launch, M3 issues a `managed` credential for the unit's owner. It is passed only in the session's environment as `MC_AGENT_TOKEN`, never in the prompt, arguments or a file, and is revoked when the session ends. The lifetime stays 24 hours by default and 720 at most (decision 1).
- **The installed agent command** `.claude/hooks/mc-agent.sh` and its allow rules. They are already added by `install.ts` for a project with a workflow, so a unit's worktree install includes them.
- **`GET /api/agent/whoami`:** a session's own briefing.
- **`POST /api/agent/stages/:key/report`:** moves a stage to `awaiting_approval` only when `completionProblems` finds nothing. It appends a `completion` entry addressed to DIRECTOR, which notifications can follow.
- **Records:** `workflow_stages` has `assignment_id` and `run_id` columns (M1), ready to link a stage to its mission and run. Tasks have `assignee_key`.

## Rules M3 must keep

- **File ownership:** M3 owns `runs.ts`, `sessions.ts`, `factory.ts` and a new `server/stages.ts`. It appends migration 13 in `server/db.ts`, an M3 block in `shared/schemas.ts`, and M3 routes in `server/app.ts`.
  - Do not edit `policy.ts`, `hooks.ts` or `install.ts` (M2), or `src/**` and `shared/features.ts` (M4).
  - If one of them must change, ask the Director first.
- **Sessions:**
  - Started only by `launch` and `start` in `sessions.ts`.
  - `spawn` with an argument list, no shell.
  - Permission mode `acceptEdits` or `plan` only; never `bypassPermissions`, `dontAsk` or a skip flag.
  - One running session per folder.
  - Never estimate cost; it is only what Claude Code reports.
- **No paid session, real Claude Code launch or real API call** without separate Director authorization. Tests use `tests/fixtures/fake-claude.mjs`.
- **Not touched:** nothing is pushed or merged, and Vercel, CodeStar, `cloud/`, the legacy installation, its database and `origin` are left alone. No United rebrand.
- **Claims:** an agent's claim is never `verified`. Only the Director verifies, approves gates and confirms launches. An entry addressed to ALL is resolved by the Director only (decision 3).
- **Tests:** run through `node scripts/record-test.mjs "<label>" -- <command>`. A rerun of a failing command needs `--note`. Run only the tests a change can affect, and never weaken one.
- **Paths:** everything stays inside `/Users/chrisjordan/Desktop/Ultron United/`.

## Decisions M3 will need from the Director (ask when they arise, with a recommendation)

- How to discover the session models, and what to show when Claude Code does not report a model, its cost, or the authentication mode.
- Which profile United's four parallel Stage 1 agents run under: Thorough's 5 covers them. Or should a fixed workflow cap apply instead?
- Whether the desktop notification adapter uses macOS `osascript` (no new dependency), or whether in-app notifications are enough for now.
- Any real-session check, which needs its own authorization.

## Close-out (same as M1 and M2)

1. Write `M3-ORCHESTRATION.md` and `M3-COMPLETE.md` (results, test evidence, changed files, blockers, decisions, next-stage handoff), and deliver the full text of `M3-COMPLETE.md` in the conversation.
2. Tick M3.01–M3.03 with evidence.
3. Post to the shared log as DIRECTOR/PROJECT, marked "posted by the manager-build lead, Claude, on the Director's instruction".
4. Commit on `task-manager`, then stop for approval before M4.
