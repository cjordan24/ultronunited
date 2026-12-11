# M0 — Baseline for the Agent Task Manager

- Written 2026-12-10, updated 2026-12-11 after the Director's decisions. Stage M0 of `HANDOFF-AGENT-TASK-MANAGER.md`. **Status: COMPLETE and approved (M0.03).** Context is safe to reset.
- Committed on the successor's `task-manager` branch only. Nothing pushed or deployed. No real Claude Code session or model call was made.

## Legacy installation (left as found)
| | |
| --- | --- |
| Folder | `/Users/chrisjordan/Desktop/Ultron United` (local disk; Desktop is not synced to iCloud) |
| Git | `main` at `8ccfbf4`, **1 commit ahead of `origin/main` (unpushed)**, clean apart from the untracked starter package `Ultron-Agent-Task-Manager/` |
| Worktrees, stashes, branches | none besides `main` |
| Running processes | no Mission Control server, Vite or run was running |
| Database | `data/mission-control.db` (WAL), schema `user_version` 10. 1 project (`lodestar` → `/Users/chrisjordan/Desktop/Codestar`), 9 agents, 17 policies, 6 audit rows. **No missions, installs, sessions, runs or worktrees**, so there is no live run state to quarantine |
| Installed hooks | none recorded; `Codestar/.claude` contains no Mission Control reference |
| Secrets | no `.env` file anywhere in the checkout. `ANTHROPIC_API_KEY` comes only from the environment; Cloud secrets live in Vercel. Nothing to back up separately |
| Launch | `cd "/Users/chrisjordan/Desktop/Ultron United" && npm start` → http://127.0.0.1:4317 |

The legacy folder's Git state and database files hashed the same before and after M0 (see Evidence).

## Backup and restore
Folder `/Users/chrisjordan/Desktop/Ultron United/ultron-backups/2026-12-10-M0/`, with `SHA256SUMS`. It was first written to `~/Ultron-Backups/`; after the Director's decision it was copied here, checked against `SHA256SUMS` and byte for byte (`diff -r`), and only then was the first copy removed:
- `legacy-source.bundle`: every ref, including the unpushed commit
- `mission-control.backup.db`: SQLite backup API (WAL folded in); `integrity_check` ok
- `raw-data/`: the quiesced `.db`, `-wal`, `-shm` as found
- `legacy-folder.tar`: the whole folder minus `node_modules`, `dist`, `test-results`, `.e2e-data*`
- `mission-control.backup.db-shm` / `-wal`: side files SQLite created when the backup was opened read-only for its integrity check; not in `SHA256SUMS`, not needed to restore

Restore was rehearsed in a scratch folder: the bundle clones to `8ccfbf4`, the tar's database matches its checksum, and all checksums pass. To restore: stop the server, then `git clone legacy-source.bundle` or untar `legacy-folder.tar`, and copy `mission-control.backup.db` to `data/mission-control.db` (delete its `-wal`/`-shm` first).

## Successor
| | |
| --- | --- |
| Folder | `/Users/chrisjordan/Desktop/Ultron United/ultron-task-manager` (moved from `~/Desktop/ultron-task-manager` on the Director's decision; its own Git repository nested in the Ultron United folder) |
| Git | `git clone --no-hardlinks` of the legacy checkout; **no remote**; branch `task-manager` from `8ccfbf4` |
| Data | its own `data/` (fresh database, created at first start). The legacy database was **not** copied in |
| Port | 4327 by default (legacy keeps 4317); its browser tests use 4499 (legacy uses 4399) |
| Packages | `node_modules` copied (APFS clone) from legacy; same lockfile |
| Launch | `cd "/Users/chrisjordan/Desktop/Ultron United/ultron-task-manager" && npm start` → http://127.0.0.1:4327 |

Uncommitted changes in the successor: the two default ports (`server/index.ts`, `playwright.config.ts`), this file, the four baseline test logs and their `evidence/test-runs.jsonl` lines, and the screenshots under `evidence/screenshots/` that the browser suite re-captures on every run. Checked: it starts on 4327 with its own database, answers `/api/projects` with `[]`, and refuses a foreign `Host` with 403.

## Stack, confirmed locally
Node **v26.13.1** (nvm default; the native `better-sqlite3` is built for it). `CLAUDE.md`'s `~/.local/node` (v22.11) can no longer load it. Also: React 19, Vite 7, node:http, better-sqlite3 12, Zod 4, Vitest 5, Playwright 1.65.1, Git 2.39.5, Claude Code 2.1.345.

## Baseline tests (successor, recorded)
| Run | What | Result |
| --- | --- | --- |
| 153 | typecheck | pass |
| 154 | unit, all 11 files | 153 passed |
| 155 | `vite build` | pass |
| 156 | browser, full chain, port 4499 | 109 passed, 27 skipped (the same skips the suite has always had: views not captured at every size) |
| 157, 158 | typecheck and unit after the move | pass; 153 passed |

## What exists that the task manager reuses
Every feature in `shared/features.ts` is `implemented` and none is `planned`. These are reused as they are: the immutable original prompt; provenance; read-only scans; the planner; hooks and the policy engine; budgets; worktree isolation; history; the one-orb, one-inspector workspace; the global Stop.

## Gaps that are real (from the source)
1. **No task, stage, gate, shared log, notification or agent credential records.** No table, route or view for any of them.
2. **One model per run, and only Sonnet 5.5 / Haiku 5.5.** `runs.start` and `supervisor.start` check the model against `ANALYSIS_MODELS`. Opus and Fable cannot be chosen per unit.
3. **Units are made only for agents that edit files** (`unitsFor`). Read-only research units are not possible.
4. **The team is capped by the profile** (Balanced 3, Thorough 5). Four parallel agents need Thorough.
5. **A run is one-shot:** it ends when its units end. Nothing carries a worktree forward to a later stage.
6. **Sessions can only reach the server through hooks.** An agent has no command to post a note or claim a task.

## File ownership plan
| Stage | Owns | Touches by appending only |
| --- | --- | --- |
| M1 | new `server/tasks.ts` (records, import, export), its tests | migration 11 in `server/db.ts`, `shared/schemas.ts`, routes in `server/app.ts` |
| M2 | new `server/comms.ts`, agent CLI script; **sole editor of `policy.ts`, `hooks.ts`, `install.ts`** | migration 12, schemas, routes |
| M3 | `runs.ts`, `sessions.ts`, `factory.ts`, new `server/stages.ts` | migration 13, schemas, routes |
| M4 | `src/**`, `shared/features.ts` | none |
| M5 | tests and guides | none |

Migrations are numbered in stage order, and each stage only appends. `app.ts` and `schemas.ts` changes are kept in separate blocks for each stage.

## Implementation contract
- One database, one scheduler, one workspace: the task manager extends the existing tables, `runs.ts` and the single inspector.
- Additive migrations only. No existing column changes meaning, and the prompt immutability trigger stays.
- Every stage records its tests through `record-test.mjs` with fake Claude, and ends at a Director checkpoint.
- The legacy folder, its database, `origin`, Codestar, `cloud/` and Vercel are not touched.
- Mission Control never merges, commits or pushes.

## Director decisions (M0.03, 2026-12-11)
1. Successor approved: port 4327, branch `task-manager`, no remote. It and everything for the task manager (worktrees, databases, backups, handoffs) stay inside `/Users/chrisjordan/Desktop/Ultron United/`.
2. Fresh database. The legacy database is preserved unmodified.
3. Commit M0 on `task-manager` after relocation and path validation. Done.
4. `/Users/chrisjordan/Desktop/Ultron United/` is the Ultron United project directory. CodeStar is a separate project. Repository roots are verified before either is registered; CodeStar is not modified and the United rebrand is not begun.
5. Approved within the proposed scope: an authenticated, narrowly scoped agent command interface through the existing hooks (M2); a session model list independent of the analysis list, for per-agent models (M3); an optional native notification adapter (M3). Existing safeguards stay.
6. `decision` is the canonical entry kind, displayed as "Decision Record". Imported `decision-record` entries are normalized to it.

Note on containment: the legacy folder's `git status` now lists `ultron-task-manager/` and `ultron-backups/` as untracked. Nothing in the legacy repository was edited to hide them, and its typecheck, unit and browser configurations name their own folders, so they do not read the nested ones. Do not run `git add -A` in the legacy folder.

## Evidence
- `evidence/test-runs.jsonl` runs 153–158 and `evidence/logs/153-*` to `158-*` (successor)
- `/Users/chrisjordan/Desktop/Ultron United/ultron-backups/2026-12-10-M0/SHA256SUMS`
- Legacy fingerprint before and after: `git rev-parse HEAD`, `git status --porcelain` and `shasum -a 256 data/*` matched
