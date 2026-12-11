# M5 — Verification, migration and release: complete, cutover not done

Successor `ultron-task-manager`, branch `task-manager`, 2026-12-11. Authorized by the Director's "Begin M5 with recommended measures", which approved M4 with its three recommended decisions (recorded in `M4-COMPLETE.md`).

The release notes are in `TASK-MANAGER-RELEASE.md`; the guides are `LOCAL-USAGE.md`, `AGENT-CLI.md` and `MIGRATION-AND-ROLLBACK.md`.

Nothing was pushed, merged or deployed. Vercel, CodeStar, `cloud/`, the legacy installation and its database were not changed; the legacy installation was checked byte-identical before and after (#210). **The cutover was not done.**

## Results

- **One real Claude Code session**, as authorized: read-only A1 unit, Haiku 5.5 at low effort, throwaway repository, $0.50 and 5-minute limits.
  - Behaved as the stand-in does.
  - `--effort low` was accepted.
  - The session reported **$0.0059** in 10 seconds.
  - The model was named consistently.
  - The credential was revoked at its end, and the stage was not moved.
  - One gap: it ran the shell's `whoami`, not `mc-agent`, so the agent command is still unseen in a real session.
- **A truthfulness fix found by verification:**
  - **The problem:** "reported by the session" came from Claude Code's opening event, which names the model *asked for*. An unavailable model would have shown as reported.
  - **The fix:** it now comes from the API's own reply (`answeredBy` in `server/sessions.ts`).
  - **The error message:** a failed session's end reason now quotes Claude Code's error.
  - **Tests:** a stand-in for an unavailable model and its test were added. A mutation check confirmed the test catches the old behaviour.
- **Targeted tests added for gaps in the M5 list:**
  - concurrent task updates by four agents and the Director (no lost update; each task's history is a chain);
  - a note claiming an approval changes nothing;
  - an unavailable model;
  - task reassignment and completion approval in the interface.
- **Migration, restore and launchers:**
  - the backup checksums pass;
  - migrations 11–13 apply on a copy of the backup;
  - the legacy server ran on a restored copy of the backup at 4317 while the successor ran at 4327 on its own data.
- **Cutover preview** of the live interim files, read-only: 111 tasks, 9 entries, no conflicts.
- **Throwaway mission with fake agents** (`evidence/m5-demo/`), 38 of 38 steps as expected:
  - every owner's checklist, via the real `mc-agent`;
  - notes, questions and resolution;
  - gates and refusals;
  - a managed unit;
  - completion approved;
  - the reset-safe A2 handoff, the final handoff and the exports.

## Test evidence (`evidence/test-runs.jsonl`)

| Run | What | Result |
|---|---|---|
| 206, 216, 220 | Browser: manager spec (reassignment; completion approval; new ledger wording) | 11, 12, 12 passed |
| 207 | Unit: stages, Phase 5, Phase 6 | 46 passed |
| 208 | Unit: comms | 18 passed |
| 209 / 210 | Side by side | failed (a probe bug: `fetch` cannot send a foreign Host) / passed |
| 211 / 213 | Backup checksums | wrong folder / all OK |
| 212 | Migrations on a copy | 10 → 13, rows unchanged, integrity ok |
| 214 | Cutover preview | clean; files unchanged |
| 215 | Fake-team demonstration | 38/38 |
| 217, 221 | Typecheck | pass |
| 218 | Unit, all | **209 passed** (M4: 206) |
| 219 | Browser, full suite | **121 passed, 27 skipped** (M4: 120; plus the new completion test) |

The real-session check is not a recorded test: it was run by hand, and its output is in `evidence/logs/real-stage-check-2026-12-11.json`.

## Changed files

- **New:**
  - `scripts/real-stage-check.ts`, `scripts/side-by-side-check.mjs`, `scripts/fake-team-demo.ts`;
  - `evidence/m5-demo/`, the real-check log;
  - the four guides and this report.
- **Changed:**
  - `server/sessions.ts`: the reported model and the error end reason.
  - `src/manager/StagePanel.tsx`: Reassign.
  - `tests/fixtures/fake-claude.mjs`: `FAKE:nomodel`, and `echomodel` in replies.
  - Tests: `tests/unit/stages.test.ts`, `tests/unit/comms.test.ts`, `tests/e2e/manager.spec.ts`.
  - `shared/features.ts`, `CLAUDE.md`.

## Not done, blockers

- **The cutover (M5.03).** It needs your approval and the United repository (B1.09) to register as the workflow's project. Until then the interim Markdown stays the record.
- **Still unverified with real Claude Code:**
  - `mc-agent` in a real session;
  - whether `--max-budget-usd` stops a subscription session;
  - the real wording for an unavailable model;
  - Fable, Opus and Sonnet as session models.

## Decisions for the Director

1. **Cutover.** Authorize it once the United repository exists (recommended), or keep the interim Markdown as the record for now? Either way, nothing changes until you say so.
2. **A second real-session check**, only to see `mc-agent` used by a real session: the same limits (Haiku, read-only, throwaway repository, $0.50, 5 minutes), with an unambiguous instruction to run `.claude/hooks/mc-agent.sh whoami`. Recommended before agents rely on it in United's stages. It needs your separate authorization.
3. **Merging `task-manager`** into a branch the legacy installation uses is not proposed. The successor stays separate until the cutover.

The build is complete. M5.01–M5.04 are ticked (see below).

## Director decisions (2026-12-11)

The Director answered "I authorize 1, 2, 3, and the later planned cutover and the later planned real Claude Code session".
1. **Cutover: authorized.** It is carried out once the United repository (B1.09) exists to register as the workflow's project, following `MIGRATION-AND-ROLLBACK.md`, with the preview read and confirmed. **Not done yet:** B1.09 has not been done, so there is no project to import into. The interim Markdown stays the record until then.
2. **Second real-session check: authorized, and done** (below).
3. **No merge of `task-manager`:** confirmed. The successor stays separate.

M5.03 is ticked as authorized: there is no deployment, and both real launches were authorized. The cutover itself is recorded as pending.

## Second real-session check (2026-12-11)

Run with `scripts/real-stage-check.ts`; output in `evidence/logs/real-stage-check-2026-12-11-agent-command.json`. Same limits as the first: read-only A1 unit, Haiku 5.5 at low effort, throwaway repository, $0.50 and 5 minutes.

**The agent command works from a real session.** Each write was recorded under the managed credential as agent A:
- `whoami` answered as owner A;
- `status` moved A1.01 to in progress (history: `agent:A`);
- `post` added the note (via: managed);
- `report` moved A1 to partial, from the agent's own report, and the Director was notified.

**Also:**
- The session committed `A1-DESIGN.md` on its own branch.
- The run took 16 seconds and 7 turns, and reported **$0.0077**.
- The model was named the same in the opening event, the replies and the closing usage.
- The credential was revoked as the session ended.
- The throwaway checkout was unchanged.

**One deviation:** asked for `--reset-safe yes` and a fixed summary, Haiku sent `--reset-safe no` with its own summary, because the stage's tasks were not done. The server recorded exactly what it sent. This is a reminder that an agent's report is its claim, which is why only the Director decides.

**Total reported for both real checks: $0.0136.**

**Still unverified with real Claude Code:**
- whether `--max-budget-usd` stops a subscription session;
- the real wording for an unavailable model;
- Fable, Opus and Sonnet as session models.
