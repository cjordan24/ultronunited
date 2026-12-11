# Migration, cutover and rollback

What exists, what was rehearsed, and how to undo each step. **The Director authorized the cutover on 2026-12-11. It has not been done: it waits for the United repository (B1.09).**

## What exists today

| | Where | State |
|---|---|---|
| Legacy installation | `/Users/chrisjordan/Desktop/Ultron United`, port 4317, `data/mission-control.db` (schema 10) | Untouched by M0–M5. Checked byte for byte (checkout, refs, worktrees, remotes, database, build) before and after the side-by-side run (#210). |
| M0 backup | `/Users/chrisjordan/Desktop/Ultron United/ultron-backups/2026-12-10-M0/` | Holds `legacy-source.bundle` (every ref), `mission-control.backup.db` (the WAL folded in), `raw-data/` and `legacy-folder.tar`. Every file matches `SHA256SUMS` (#213). |
| Successor | `ultron-task-manager/`, port 4327, its own `data/mission-control.db` (schema 13) | Holds no United workflow yet. |
| The interim record | `../Ultron-Agent-Task-Manager/United-Agent-Checklists/*.md` and `SHARED-AGENT-LOG.md` | **This is still the record.** No import has been confirmed from it. |

## Schema changes

The successor adds migrations 11, 12 and 13 to the legacy schema 10:
- **11:** workflows, stages, tasks, gates, the shared log and imports;
- **12:** agent credentials, request keys, read cursors and resolutions;
- **13:** stage assignments, notifications and their deliveries.

All three only add tables; none changes or moves an existing row. Rehearsed on a copy of the M0 backup with `scripts/migration-copy-check.ts` (#212): schema 10 → 13, 19 tables added, no existing table's row count changed, `integrity_check` ok, no foreign-key problems. The backup itself is only read, through SQLite's backup API.

Neither installation refuses a newer database. Still, **never point the legacy installation at the successor's database**: that is untested, and each keeps its own.

## Cutover (authorized by the Director, 2026-12-11)

Cutover means the successor's records become the United record, and the interim Markdown becomes an export.

1. **Prerequisites:**
   - The project the workflow will belong to: the United repository (B1.09), which doesn't exist yet. A workflow belongs to a registered project, which is a Git repository.
   - The Director's approval of the cutover: given 2026-12-11.
2. **Back up the successor's database.** Stop the successor (Ctrl-C; closing folds the WAL into the file), then copy `ultron-task-manager/data/mission-control.db` to a dated folder under `ultron-backups/`, with its SHA-256.
3. **Preview.** Start the successor and register the United repository as a project. Then go to Task manager → Import, choose the checklist files and `SHARED-AGENT-LOG.md`, and press **Preview the import**.

   The same files were previewed read-only on 2026-12-11 (#214): 111 tasks in 12 stages, 0 checked, 9 log entries, no conflicts, warnings or errors. The preview hash changes whenever a file changes, which is expected while the log is in use.
4. **Confirm.** Confirm only the preview you read. It applies exactly that plan; checked boxes become claims, never verified.
5. **Freeze the interim files.** Tell every owner that the shared log and checklists now live in the successor, reached through `mc-agent` or the interface. Keep the Markdown files as they were at cutover. Later Markdown is produced by the exports (Board → Export).

If owners keep writing to the Markdown after cutover, a re-import shows each disagreement as a conflict and never overwrites stored progress. That works, but it's a second record. Avoid it.

## Rollback

| To undo | Do this |
|---|---|
| A confirmed import (cutover) | Stop the successor and put back the database copied in cutover step 2. The interim Markdown was only read, so it is still the record as it stood. |
| A successor problem of any kind | Stop the successor. The legacy installation is separate and unaffected. |
| A successor code change | The successor is a Git repository on branch `task-manager`: check out an earlier commit and run `npm start`. Migrations only move forward, so restore the database from the backup made before the change that migrated it. |
| Damage to the legacy installation (not expected) | Stop the legacy server. Then either `git clone ultron-backups/2026-12-10-M0/legacy-source.bundle` or untar `legacy-folder.tar`. Copy `mission-control.backup.db` to `data/mission-control.db` after deleting its `-wal` and `-shm`. Rehearsed in M0. In M5 the legacy server ran on a restored copy of this backup (#210) and served its project. |
| An agent credential that leaked | Owner view → Revoke (or `POST /api/credentials/:id/revoke`). It is refused from that moment. Managed credentials are also revoked when their session ends and at every start-up. |

## Not done, and why

- **The cutover:** awaiting the Director and the United repository.
- **No restore of the successor's own database has been rehearsed with real data**, because there is none yet. Step 2 above is the plan.
