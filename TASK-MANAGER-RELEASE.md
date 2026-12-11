# Agent Task Manager: release notes

Successor `ultron-task-manager`, branch `task-manager` (no remote), 2026-12-11. Built in stages M0–M5 under `../Ultron-Agent-Task-Manager/HANDOFF-AGENT-TASK-MANAGER.md`, each approved by the Director. This is a local release:
- nothing has been pushed, merged or deployed;
- the legacy installation is untouched;
- **the cutover is authorized but not done**; it waits for the United repository (`MIGRATION-AND-ROLLBACK.md`).

## What it is

Mission Control (Phase 6.1) with a task manager for a multi-agent workflow. It keeps:
- owner checklists, stages, gates and the shared log;
- a credential for each agent;
- managed or manual sessions per stage;
- notifications and handoffs.

The Director decides; agents claim and report. It shares the one database, the one scheduler and the one workspace with everything Mission Control already does.

| Stage | Commit | What it added | Report |
|---|---|---|---|
| M0 | `cc57b55` | Baseline, backup, successor on port 4327 | `M0-BASELINE.md` |
| M1 | `4f7b7f9` | Workflow, stage and task records; checklist import (preview first) and export | `M1-DATA.md`, `M1-COMPLETE.md` |
| M2 | `8284ac6` | Agent credentials, the `mc-agent` command, the shared log with resolution and unread entries | `M2-COMMS.md`, `M2-COMPLETE.md` |
| M3 | `ac89bf8` | Stage assignments, per-unit model and effort, managed stage launches, notifications, stage and final handoffs | `M3-ORCHESTRATION.md`, `M3-COMPLETE.md` |
| M4 | `96f7915` | The task manager in the one workspace | `M4-UI.md`, `M4-COMPLETE.md` |
| M5 | this release | Verification, one real-session check, a fix to how a model counts as reported, reassignment in the interface, the guides | `M5-COMPLETE.md` |

**Guides:**
- `LOCAL-USAGE.md`: running it and the Director's workflow;
- `AGENT-CLI.md`: what an agent can do and how;
- `MIGRATION-AND-ROLLBACK.md`: cutover and undo.

## What it guarantees, and how that is tested

- **A claim is never done.** A checked box, an agent's claim and an agent's "complete" report all wait for the Director. Only Director-verified tasks count, everywhere, including exports and handoffs. Covered by the unit tests in `tasks`, `comms` and `stages`, by `manager.spec.ts`, and by a mutation check in M4.
- **Only the Director decides.** Verify, defer, reopen, reassign, gates, assignments, imports and launches are the Director's. A note claiming an approval changes nothing (tested in M5).
- **Agents are known only by credential.** A credential is scoped to one owner and one workflow, stored as a hash, never shown twice, and revoked when its managed session ends. Spoofed authors, cross-owner and cross-workflow writes, and F's tasks moving owner are all refused. Concurrent writes from four agents and the Director lose nothing (M5).
- **A session's end moves nothing.** A finished, stopped, failed or restarted session never moves a stage or starts anything.
- **Models are not taken on trust.** A model is "configured, unverified" until the API's own reply to the session names it. Changed in M5: before, the opening event, which only repeats the model asked for, was enough. Tested with a stand-in for a model the account cannot use.
- **Desktop notifications** are opt-in and recorded as handed over or failed, never as seen.
- **The one workspace holds.** One orb, one inspector, one Stop; old addresses resolve; no document scroll at seven sizes.

## Evidence (`evidence/test-runs.jsonl`, M5 runs 206–221)

| Run | Check | Result |
|---|---|---|
| 206 | Browser: manager spec with task reassignment | 11 passed |
| 207 | Unit: stages, Phase 5 sessions, Phase 6 runs (model from the API's reply; unavailable model) | 46 passed |
| 208 | Unit: comms (concurrent task updates; notes are not authority) | 18 passed |
| 209, 210 | Legacy and successor side by side; legacy unchanged | #209 failed (the probe could not send a foreign Host); #210 passed |
| 211, 213 | M0 backup checksums | #211 ran from the wrong folder; #213 all OK |
| 212 | Migrations 11–13 on a copy of the legacy backup | 10 → 13, no row count changed, integrity ok |
| 214 | Cutover preview of the live interim files (read only) | 111 tasks, 9 entries, 0 conflicts; files unchanged |
| 215 | Throwaway mission with fake agents (`evidence/m5-demo/`) | 38 of 38 steps as expected |
| 216 | Browser: manager spec with completion approval | 12 passed |
| 217, 218 | Typecheck; unit, all | pass; 209 passed |
| 219 | Browser, full suite | 121 passed, 27 skipped |
| 220, 221 | Manager spec after the ledger change; typecheck | 12 passed; pass |

**Real-session check** (authorized by the Director 2026-12-11; `scripts/real-stage-check.ts`, `evidence/logs/real-stage-check-2026-12-11.json`). It was one read-only A1 unit on a throwaway repository, using Haiku 5.5 at low effort, with a $0.50 limit and 5 minutes:
- **Run:** Claude Code 2.1.345 accepted `--effort low`. The session took 10 seconds and 4 turns, and reported **$0.0059**. Under the Max subscription that is Claude Code's figure, not a bill.
- **Model:** the opening event, the API's replies and the closing usage all named Haiku 5.5.
- **Work:** the report was committed on the unit's branch.
- **Credential and stage:** the credential was revoked as the session ended; the stage stayed running; the throwaway checkout was unchanged.
- **Not shown:** the session ran the shell's `whoami` instead of the agent command.

**A second check** (authorized the same day; `evidence/logs/real-stage-check-2026-12-11-agent-command.json`) named each agent command exactly. `whoami`, a task update, a note and a partial report all worked from the real session and were recorded as agent A through the managed credential. It reported $0.0077. Haiku chose `--reset-safe no` instead of the requested `yes`, and the server recorded what it sent. **Total reported for both checks: $0.0136.**

## Known limitations

- **Not verified with real Claude Code:**
  - whether `--max-budget-usd` stops a subscription session;
  - what Claude Code prints for a model the account cannot use (the stand-in's version is a guess);
  - Fable 5.2, Opus 5.5 and Sonnet 5.5 as session models.
- **Only one template, United,** can be imported.
- **Revoking a gate is API-only.**
- **Notifications are not refreshed live.** They are read when a view opens and after each action.
- **No live import while owners keep writing Markdown.** Re-imports show conflicts but make a second record.
- **The cutover is authorized (2026-12-11) but not done.** It waits for the United repository (B1.09).
- **Agent credentials are access control between cooperating local processes,** not an operating-system sandbox.
