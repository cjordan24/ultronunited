# M1 — Data and API contract (for M2, M3, M4)

Stable from commit of M1 on `task-manager`. Change it only by appending (new migration, new route, new optional field). Types: `shared/schemas.ts`, block "Task manager (M1)". Code: `server/tasks.ts`. Tests: `tests/unit/tasks.test.ts`.

## Tables (migration 11, `server/db.ts`)
| Table | Holds | Notes |
| --- | --- | --- |
| `workflows` | one project's run of a template | unique per (project, template, revision); `assignment_id` optional |
| `workflow_owners` | A, B, C, D, F with title, editor, preferred model, branch, source file | `agent_id` is empty until M3 links an agent definition. Role and model are separate fields |
| `workflow_stages` | A1 … F3: status, `revision`, `reset_safe`, `required_reports`, `record` (the checklist's stage record fields) | `assignment_id`, `run_id` empty until M3 |
| `stage_dependencies`, `task_dependencies` | edges | loops are refused |
| `workflow_tasks` | 111 tasks with their checklist IDs, text, status, evidence, reason | `run_id`, `unit_id`, `session_id` empty until M3 |
| `task_events`, `stage_events` | every status change: actor, from, to, evidence or revision, reason | **append-only** (trigger) |
| `stage_gates` | the Director's start and completion approvals, tied to a stage revision | may change once, to revoked, with a reason (trigger) |
| `workflow_notes` | shared log entries: author, `author_verified`, stage, kind, recipient, task, evidence, `ref_id`, body, `source`, `idempotency_key` | **append-only**. A correction is a new entry with `ref_id` |
| `workflow_imports` | each confirmed import: raw files with SHA-256, conflicts, warnings | append-only |

The history tables block updates, not deletes. Their rows are deleted only when their project is deleted, by cascade.

## States
- **Task:** `not_started`, `in_progress`, `blocked`, `ready_for_verification`, `verified`, `deferred`.
  - Verifying, deferring and reopening are the Director's actions only.
  - `ready_for_verification` and `verified` need evidence; `blocked`, `deferred` and reopening need a reason.
  - `verified` needs every task it depends on to be verified or deferred.
  - Reopening a verified or deferred task raises the stage's revision and revokes that stage's completion approval. It also revokes every approval of the stages downstream of it.
- **Stage:** `pending`, `ready`, `running`, `blocked`, `partial`, `awaiting_approval`, `complete`; `reset_safe` is set independently.
  - Only the start gate moves a stage from `pending` to `ready`. It needs every stage it waits for to be `complete`.
  - `awaiting_approval` needs every required task verified or deferred, the required report recorded and `reset_safe`.
  - Only the completion gate moves a stage to `complete`.
- **Actors:** `director`, `import`, `mission-control` and `agent:<key>`. The column already accepts `agent:<key>` for M2. `setTaskStatus(db, id, input, actor)` refuses verify, defer and reopen from anyone but `director`.
- **Note kinds:** `update`, `question`, `dependency`, `blocker`, `proposal`, `decision` (shown as "Decision Record"), `completion`, `correction`.

## Routes (all loopback, Host and Origin checked, every write audited as `user`)
| Method and path | Does |
| --- | --- |
| `POST /api/projects/:id/workflows/import/preview` `{template:'united', files:[{name,content}]}` | read-only preview: counts, mappings, errors, conflicts, changes, `previewHash` |
| `POST /api/projects/:id/workflows/import` `{…, previewHash, confirmed:true}` | applies exactly the previewed plan; 409 if anything changed or any error |
| `GET /api/projects/:id/workflows` | list with counts |
| `GET /api/workflows/:id` | owners, stages (tasks, gates, record, counts, dependencies) |
| `GET /api/workflows/:id/imports` | provenance, without file contents |
| `GET /api/workflows/:id/notes?stage=&author=&kind=&limit=` | newest first |
| `GET /api/workflows/:id/export/checklist/<A-F>.md`, `…/shared-log.md`, `…/handoff.md` | deterministic Markdown from records |
| `GET /api/tasks/:id/history`, `POST /api/tasks/:id/status` `{status, evidence?, reason?}`, `POST /api/tasks/:id/dependencies` `{dependsOn}` | |
| `GET /api/stages/:id/history`, `POST /api/stages/:id/status` `{status?, reason?, resetSafe?}`, `PATCH /api/stages/:id/record` `{fields}` | |
| `POST /api/stages/:id/gates` `{kind:'start'\|'complete', approved:true, reason, candidate?}`, `POST /api/gates/:id/revoke` `{reason}` | |

## Import rules (shown in every preview as `mappings`)
- **Files and owners:** the five files are mapped to owners by name, and the README is kept as the index. The first import needs all five files.
- **Refused files:** a file is refused (an error, which blocks confirmation) if it has:
  - a duplicate ID, a missing or added task, or renumbered tasks;
  - the wrong editor, a misplaced task or an unknown stage status;
  - an unknown file name, or an invalid log identity or kind.
- **Claims, not proof:** a checked box imports as `ready_for_verification`. A file's "deferred" is a conflict, never a deferral. A stage record's COMPLETE becomes `awaiting_approval`.
- **Conflicts never overwrite:** a re-import never overwrites progress the Director recorded. Each disagreement is a conflict, stored with the import and listed in the project handoff.
- **Idempotent:** a re-import of the same files, or of an export, changes nothing.
- **Log entries:** they keep their IDs. Authors are stored with `author_verified = 0`. `decision-record` is stored as `decision`.

## Exports
- **Checklist:** the last imported file, with each task line and stage record field written from the records.
  - A box is checked only for a verified task. Other states are written out after the task text: "— Ready for verification. Evidence: …", "— In progress", "— Blocked", "— Deferred by the Director: …".
  - An unchanged import exports byte for byte.
- **Shared log:** the interim writer's exact format.

## For M2 (not built in M1)
- Credentials, agent-scoped routes and the CLI.
- Note posting and resolution (a new table; notes stay append-only), using `idempotency_key`.
- Hook allowlisting of the agent command.
