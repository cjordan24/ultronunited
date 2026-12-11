# M1 — Canonical workflow and task records: complete

- Written 2026-12-11. Stage M1 of `HANDOFF-AGENT-TASK-MANAGER.md`. **Status: COMPLETE and approved (M1.03, 2026-12-11).** Context is safe to reset: everything is committed on `task-manager`.
- No agent or model was launched or called. Nothing pushed, no Vercel change. The legacy installation, its database and CodeStar were not touched (legacy database hashes re-checked).

## What was built
- **One store:** migration 11 adds 11 tables to the existing database: workflows, owners, stages, tasks, dependencies, gates, task and stage history, shared log entries and imports. Contract: `M1-DATA.md`.
- **Records:**
  - Task IDs are stable within a project, template and revision.
  - Role (owner) and preferred model are separate fields.
  - A stage is separate from any session (`run_id` and `session_id` stay empty until M3).
  - Status history, log entries and imports are append-only, enforced by triggers. A gate can only be revoked, once, with a reason.
- **Rules:**
  - Tasks and stages use the brief's state sets.
  - Only the Director verifies, defers or reopens a task, and each needs evidence or a reason.
  - Verifying a task waits for the tasks it depends on.
  - A stage starts only through the start gate, after the stages it waits for are complete. It completes only through the completion gate, and only when every task is verified or deferred, the report is recorded and its work is reset-safe.
  - Reopening a task revokes approvals in its stage and in every stage downstream.
  - A deferral is counted apart from verified.
- **Import:**
  - A deterministic preview comes first, then a confirmation that must carry the preview's hash.
  - Checked boxes become claims, never verified. Files with errors are refused; disagreements are kept as conflicts and never overwrite stored progress.
  - A re-import is idempotent. Raw files are stored with their SHA-256 hashes.
  - Log entries are imported with unverified authors, and `decision-record` is stored as `decision`.
- **Export:** each owner's checklist, the shared log and a full project handoff, all deterministic. An unchanged import exports byte for byte.
- **Scripts:** `scripts/import-preview.ts` (read-only preview of real files) and `scripts/migration-copy-check.ts` (migrations on a copy of a database).

## Test evidence (`evidence/test-runs.jsonl`)
| Run | What | Result |
| --- | --- | --- |
| 159 | `tests/unit/tasks.test.ts` | 20 passed |
| 160 | migration 11 on a copy of the legacy backup | 10 → 11, 11 tables added, no existing row changed, integrity ok, backup hash unchanged |
| 161 | typecheck | pass |
| 162 | unit, all | 173 passed (153 existing + 20) |
| 163 | build | pass |
| 164 | browser, full chain | 109 passed, 27 skipped (same as baseline) |
| 164 | preview of the live United checklists and log | 111 tasks, 0 errors, 0 conflicts, 1 log entry; files unchanged |

Run 164 is two records: the preview and the browser suite ran at once, and `record-test.mjs` gave both the same number. Their labels and logs are distinct. The recorder was not changed.

As a check of the tests themselves, making checked boxes import as verified made 4 of the 20 fail; the change was then reverted.

## Changed files
- **New:**
  - `server/tasks.ts`, `tests/unit/tasks.test.ts`
  - `tests/fixtures/united/` (the 6 original checklist files and the log)
  - `scripts/import-preview.ts`, `scripts/migration-copy-check.ts`
  - `M1-DATA.md`, this file
- **Appended:** `server/db.ts` (migration 11), `shared/schemas.ts` (the M1 block), `server/app.ts` (the M1 routes), `CLAUDE.md` (Agent Task Manager rules)
- **Re-recorded by the test runs:** `evidence/` logs and screenshots

## Not done, blockers, limits
- No United workflow exists in the successor's database. Importing it needs a registered project (see decision 1).
- There is no interface yet (M4) and no agent access (M2). Imports and gates work through the API and the scripts.
- History is protected from updates, not from deletion: deleting a project deletes its workflow (see decision 2).
- The import request is limited to 1 MB in total (the real files are about 30 KB).

## Decisions for the Director
1. **Which project holds the United workflow?** The United repository does not exist yet (B1.09 creates it). The workflow could be attached to a registered project for `/Users/chrisjordan/Desktop/Ultron United` now (registration only reads the repository), or wait for the United repository. Recommended: wait. The interim Markdown stays the record until cutover.
2. **Should deleting a project be refused while it has a workflow?** Recommended: yes. It is a small guard, added in M2.
3. **Start gates for Stage 1:** every stage, Stage 1 included, needs a start approval before it can be Ready. README rule 6 lets Stage 1 run in parallel; the gates allow that, approved one by one. Confirm this.

## Director decisions (2026-12-11): the recommended options
1. The United workflow is not imported yet. It will be attached to the United repository's project once B1.09 creates that repository. Until cutover, the interim Markdown checklists and log stay the record.
2. Deleting a project will be refused while it has a workflow. The guard is built in M2.
3. Every stage, Stage 1 included, needs the Director's start approval before it is Ready. Stage 1 stages can still run in parallel, each approved on its own.

## Next stage: M2 (do not start without authorization)
- **Builds on:** `workflow_notes` (append-only, `idempotency_key`, `author_verified`), the actor column that already accepts `agent:<key>`, and `setTaskStatus(…, actor)`, which already refuses verify, defer and reopen from anyone but the Director.
- **To add:**
  - migration 12 for per-agent, per-mission credentials (stored hashed, with expiry and revocation) and note resolution;
  - agent-scoped routes and a CLI;
  - an allowlisted command through `policy.ts`, `hooks.ts` and `install.ts` (M2 is the only editor of those files);
  - the project-deletion guard, if approved.
- **Read first:** `M0-BASELINE.md`, `M1-DATA.md`, this file, then `server/tasks.ts`.
