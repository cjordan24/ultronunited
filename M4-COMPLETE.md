# M4 — The task manager in the one workspace: complete

Successor `ultron-task-manager`, branch `task-manager`, 2026-12-11. Authorized by the Director's "Take recommended steps and M4", after M3 was approved (its decisions are recorded in `M3-COMPLETE.md`). The interface contract is in `M4-UI.md`; the screenshots are in `evidence/screenshots/m4/`.

No real Claude Code session was started and nothing was spent. Every managed stage in the tests is `tests/fixtures/fake-claude.mjs`, and every desktop notification went to the new stand-in `tests/fixtures/fake-notify.mjs`, so none was shown. Nothing was pushed or merged. Vercel, CodeStar, `cloud/` and the legacy installation were not touched. **No server file changed in M4.**

## What was built

- **One new inspector state, `#/workflow/…`.** Views: the board, a stage's checklist, the stage assignment form, the launch plan, an owner, the shared log, decisions with notifications, the handoff readers, and the import.
  - There is no new page, orb, navigation bar or drawer.
  - It is reached from the header's ☰ link (with the unread count), the "Go to" control, search, the core panel's menu, and "Waiting on you", which now lists claimed tasks.
- **Everything shown comes from records:**
  - verified progress, with claims and deferrals counted apart;
  - blocked tasks and dependencies;
  - each stage's model, as "configured, unverified" until a session reports it;
  - branch, running unit and reset safety.

  A session ending is never shown as a stage result. A desktop delivery says "handed to macOS (not proof anyone saw it)".
- **Director's actions:**
  - gates, task decisions (verify only from a claim) and stage assignments;
  - launch behind the plan and a ticked confirmation;
  - posting, resolving and reading the log;
  - acknowledging notifications and the desktop setting;
  - manual credentials, with the token shown once;
  - import, preview first.

  The interface has no agent controls: agents use their credential. The header's Stop is still the only Stop, and it is shown from every task-manager view while a run is Running (tested).
- **Ledger:** a new **Task manager** module with ten entries, all implemented and tested. One entry says what a manual stage is not watched for. The managed-launch entry says it was checked with a stand-in.
- **Accessibility and layout:**
  - every control is labelled and works without the orb;
  - native menus close after their action;
  - targets are 44 px;
  - lists are paged;
  - no document scroll at seven sizes from 320×568 to 1440×900.

## Test evidence (`evidence/test-runs.jsonl`)

| Run | What | Result |
|---|---|---|
| 189 | `vite build` | pass |
| 190–197 | `manager.spec.ts` alone, iterations (each rerun has a `--note`) | failures fixed in turn: 12 stages, not 11 (test); forms read `currentTarget` after an `await`, so the log did not refresh (bug); filters read before reload (test); an open menu covered the next control (bug); the desktop box lagged the click (bug); a report before its stage was under way (test setup); the mission selection in the old-address check (test, twice) |
| 198 | `manager.spec.ts` alone | 11 passed |
| 199 | after moving "Decide" into the task header | 1 failed: downward menus could not be clicked in the scrolling body |
| 200 | (`--note`: menus open upward again) | 11 passed |
| 201 | with the ledger and core "Waiting on you" checks | 11 passed |
| 202 | typecheck | pass |
| 203 | unit, all | 206 passed |
| 204 | browser, full suite | 1 failed: `orb.spec.ts` counts every "Go to" destination, and the task manager is a new one |
| 205 | browser, full suite (`--note`: count 18 → 19, chips raised to 44 px) | **120 passed, 27 skipped** (M3: 109 and 27; the 11 new tests account for the difference) |

Run #188 does not exist: the recorder numbers runs by line count, and the duplicate #186 in M3 used up one number.

**Mutation checks** (not recorded; each file restored and the build remade afterwards). Each failed the spec:
- an unverified model shown as "reported by the session";
- a claim shown as "Verified complete";
- a desktop delivery shown as "seen on the desktop".

## Changed files

- **New:**
  - `src/manager/` (`common.tsx`, `WorkflowPanel.tsx`, `StagePanel.tsx`, `SharedLog.tsx`, `Decisions.tsx`, `Exports.tsx`);
  - `tests/e2e/manager.spec.ts`, `tests/fixtures/fake-notify.mjs`;
  - `M4-UI.md`, `M4-COMPLETE.md`, `evidence/screenshots/m4/` (18 pictures).
- **Changed:**
  - `src/App.tsx`: the inspector state, the ☰ link and search.
  - `src/route.ts`: the `workflow` address.
  - `src/workspace.tsx`: "Go to".
  - `src/panels/CorePanel.tsx`: claims in "Waiting on you", and the menu link.
  - `src/styles.css`.
  - `shared/features.ts`: the ledger module.
  - `playwright.config.ts`: the `manager` project and `MC_NOTIFY_BIN`.
  - `tests/e2e/orb.spec.ts`: destination count 18 → 19.
  - `CLAUDE.md`: the M4 rules.
  - `evidence/`: runs 189–205, and the screenshots the full suite rewrites.

## Not done, blockers, limits

- **No real session** (M3 decision 3 is still open). Model reporting, `--effort` and the reported cost under your subscription are unverified against real Claude Code.
- **No reassignment or gate-revoke control.** Both remain API-only.
- **No live refresh of notifications.** They are read when a view opens and after each action. Only records that say Running are polled.
- **One template (United),** because it is the only one the server parses. The interface itself names no template.
- **The United workflow is not imported** into the successor's own `data/`. That still waits for the United repository (B1.09).

## Decisions for the Director

1. **A reassignment control.** Add "Reassign to owner…" to a task's Decide menu, or keep it API-only? (Recommended: add it in M5's targeted fixes. It is small, and the API and its rules exist.)
2. **The real-session check** from M3. It would be one by-hand session: Haiku 5.5, read-only, on a throwaway repository, with a $0.50 limit and 5 minutes. It needs your separate authorization. Recommended before M5's release work, since the release will claim managed sessions work.
3. **Desktop notifications.** Leave them off by default (recommended), or turn them on for this machine now?

## Director decisions (2026-12-11): M4 approved

The Director answered "Begin M5 with recommended measures".
1. **Reassignment control:** added in M5's targeted fixes.
2. **Real-session check:** taken as authorized by this answer, since it was the recommendation. One by-hand session: Haiku 5.5, read-only, on a throwaway repository, with a $0.50 limit and 5 minutes, before M5's release work. Nothing larger.
3. **Desktop notifications:** left off by default.

## Next stage: M5 (authorized 2026-12-11)

M5 is verification, migration and release, under `HANDOFF-AGENT-TASK-MANAGER.md` § M5, in a fresh session.
- **What it does:**
  - targeted tests across M1–M4 (most of its list already exists);
  - migration and restore rehearsed on copies;
  - both launchers on their own ports and data folders;
  - a non-destructive throwaway mission with fake agents;
  - `LOCAL-USAGE.md`, `MIGRATION-AND-ROLLBACK.md`, `AGENT-CLI.md` and `TASK-MANAGER-RELEASE.md`.
- **What it must not do without the Director's approval:** a real launch, or the data cutover.
