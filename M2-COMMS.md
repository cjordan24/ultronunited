# M2 — Agent communication and permissioned updates

Contract for the shared log, agent credentials, the agent API and the `mc-agent` command. Built on the M1 records (`M1-DATA.md`); nothing here adds a second store or a second log.

Code: `server/comms.ts` (new), migration 12 in `server/db.ts`, the M2 block in `shared/schemas.ts` and `server/app.ts`, `checkServerAccess` in `server/policy.ts` (called from `server/hooks.ts`), the agent command in `server/install.ts`, the CLI `scripts/mc-agent.mjs`. Tests: `tests/unit/comms.test.ts`.

## Identity

- **The Director** is whoever uses Mission Control's own routes on the loopback address. That is unchanged from Phase 1: it is the local user.
- **An agent** is known only by its **credential**: one owner (A, B, C, D or F) of one workflow, issued by the Director.
  - A credential has a label, which says who holds it, and a mode:
    - `managed`: for a session Mission Control will start (M3).
    - `manual`: for a Claude Desktop or CLI session the Director starts by hand.
  - It has an expiry (1 to 720 hours, default 24) and can be revoked.
    - Lifetime: 24 hours by default, 720 at most (Director, 2026-12-11).
- The token (`mct_` plus 43 characters) is returned **once**, when it is issued. Only its SHA-256 hash is stored.
  - It is sent as `Authorization: Bearer <token>`.
  - A missing, unknown, expired or revoked credential gets `401`.
- The server decides who is calling. Agent request bodies are strict Zod objects, so a body that carries `actor`, `author`, `agent` or any field not listed below is refused with `400`, never read.

## The Director's routes

| Route | Body | Does |
|---|---|---|
| `POST /api/workflows/:id/credentials` | `{owner, label, mode: 'managed'\|'manual', expiresInHours?}` | Issues a credential and returns `{credential, token}`. The token is never shown again. |
| `GET /api/workflows/:id/credentials` | | Lists credentials: label, mode, created, expires, revoked, last used. No token or hash. |
| `POST /api/credentials/:id/revoke` | `{reason}` | Revokes the credential at once. Revoking twice gives `409`. |
| `GET /api/workflows/:id/notes` | query: `stage`, `author`, `kind`, `to`, `mentions`, `unread`, `open`, `limit` (≤1000) | The log, newest first, as `NoteView` (below). `mentions` and `unread` mean entries addressed to DIRECTOR. `open` keeps only unresolved blockers, questions, dependencies and proposals. |
| `POST /api/workflows/:id/notes` | `{kind, message, to?, task?, evidence?, ref?}` | Appends a Director entry (stage `PROJECT`). |
| `POST /api/workflows/:id/notes/read` | `{upTo: seq}` | Moves the Director's read position forward. It never moves back. |
| `POST /api/workflows/:id/notes/:noteId/resolve` | `{state: 'resolved'\|'open', reason}` | Resolves or reopens an entry. |
| `POST /api/tasks/:id/assign` | `{owner, reason}` | Reassigns a task. F tasks stay with F, and F takes no other owner's task. The change is recorded in the task's history. |

The M1 routes still cover verifying, deferring, reopening, gates and stage status (`M1-DATA.md`).

## The agent's routes (credential required)

| Route | Body | Allowed when |
|---|---|---|
| `GET /api/agent/whoami` | | Always. Returns the owner's key, title, preferred model and branch, the workflow and project names, the credential's label, mode and expiry, and the owner's stages. |
| `GET /api/agent/tasks` | | The owner's tasks: those of its stages plus any reassigned to it, minus any reassigned away. Each comes with its dependencies' statuses. |
| `GET /api/agent/notes` | same query as the Director's | The whole workflow log. `mentions` and `unread` mean entries addressed to this owner. |
| `POST /api/agent/notes` | `{stage, kind, message, to?, task?, evidence?, ref?, idempotencyKey}` | `stage` must be one of the owner's own stages. A `correction` must name (`ref`) one of the owner's own entries. |
| `POST /api/agent/notes/read` | `{upTo}` | Moves the owner's own read position forward. |
| `POST /api/agent/notes/:noteId/resolve` | `{state, reason, idempotencyKey?}` | The entry is addressed to one owner, and the caller is its author or that owner. An entry addressed to ALL is resolved by the Director only (decision 2026-12-11, until the Director confirms that resolution by the author works). Only blockers, questions, dependencies and proposals can be resolved. |
| `POST /api/agent/tasks/:key/status` | `{status, evidence?, reason?, idempotencyKey}` | The task is the owner's and its stage is `ready`, `running`, `blocked` or `partial`. The transition must be one M1 allows (`NEXT` in `tasks.ts`). `ready_for_verification` needs evidence. Sending `ready_for_verification` again with new evidence updates the evidence and records the change. `verified` and `deferred` get `403`. A task the Director has verified cannot be moved by the agent. |
| `POST /api/agent/stages/:key/report` | `{status: 'complete'\|'partial'\|'blocked', reportPath, summary, resetSafe, reason?, idempotencyKey}` | The stage is the owner's and is `running`, `blocked` or `partial`. The report path goes into the stage record and the reset-safe flag is set. A completion entry addressed to DIRECTOR is appended. `complete` moves the stage to `awaiting_approval`, and only when `completionProblems` finds nothing: required tasks verified or deferred, a report recorded, reset safe. Otherwise it gets `409` and nothing is kept. `partial` and `blocked` need a reason. |

An agent has no route to gates, verification, deferral, reopening, reassignment, imports, credentials, exports, or another workflow's records. Each agent write is audited as `agent <key> (<mode> session): <action>` with the target ID. Request bodies are not audited.

### `NoteView`

The M1 `SharedNote` fields, plus:
- `seq`;
- `resolution`: `open` or `resolved` for the four resolvable kinds, `null` otherwise;
- `resolutionBy`, `resolutionAt`, `resolutionReason`;
- `via`:
  - `interim-log`: imported from the interim file, so the author is unverified;
  - `director`;
  - `managed`, or `manual` (a session registered by hand, external to Mission Control);
- `mention` and `unread`, both relative to the reader asking.

### Input checks

- **Evidence pointer:** 1 to 500 characters with no control characters. No `..` segment and no absolute path (`/…`, `~…`, `C:\…`).
- **Report path:** a relative `.md` path made of letters, digits, spaces, `.`, `_`, `-` and `/`, with no `..`.
- **Message:** 1 to 3000 characters.
- **Task key:** must look like `A1.03`. Route parameters are matched by the same pattern, so a path-like key never reaches the database.
- **Idempotency key:** 8 to 100 characters from `[A-Za-z0-9_.:-]`.
  - It is scoped to the credential.
  - The same key with the same request returns the first answer with `duplicate: true`.
  - The same key with a different request gets `409`.
  - Keys and their answers are kept in `agent_requests`.

## The `mc-agent` command

```
mc-agent whoami | tasks
mc-agent notes [--mentions] [--unread] [--open] [--stage A1] [--kind blocker] [--limit 50]
mc-agent post --stage A1 --kind update --message "..." [--to C] [--task A1.07] [--evidence A1-DESIGN.md] [--ref <entry id>]
mc-agent status --task A1.03 --status ready_for_verification --evidence "A1-DESIGN.md#sources" [--reason "..."]
mc-agent report --stage A1 --status complete --report A1-DESIGN.md --reset-safe yes --summary "..." [--reason "..."]
mc-agent resolve --note <entry id> --state resolved --reason "..."
mc-agent read --upto <seq>
```

- It reads the token from `MC_AGENT_TOKEN` and never prints it.
- It reads the server address from `MC_URL`, which must be `http://127.0.0.1`, `localhost` or `[::1]`; the default is `http://127.0.0.1:4327`.
- Output is JSON on stdout. On a refusal it prints `mc-agent: <status>: <reason>` on stderr and exits with 1.
- If `--key` is not given, the idempotency key is a hash of the command and its arguments. Running the same command twice is therefore answered as a duplicate. To post the same text twice on purpose, give `--key`.

### In a hooked session (managed, or manual in a project with enforcement installed)

- When the project has a workflow, Install adds two things. Uninstall removes exactly these, and the repository returns to its previous bytes (tested).
  - `.claude/hooks/mc-agent.sh`, a wrapper that sets `MC_URL` and runs `node <Mission Control>/scripts/mc-agent.mjs`. It contains no credential.
  - Four `permissions.allow` rules in `.claude/settings.local.json`, for that command only: `Bash(sh .claude/hooks/mc-agent.sh …)` and `Bash(.claude/hooks/mc-agent.sh …)`.
- `.claude/` stays protected, so a session cannot edit the wrapper or the rules.
- The session calls `sh .claude/hooks/mc-agent.sh post …`.
- Every Bash command still goes through `checkCommand`, `writeTargets`, the retry rule and `detectChanges`, exactly as before.
- In addition, `checkServerAccess` refuses a command that:
  - calls `…127.0.0.1|localhost|[::1]|0.0.0.0…/api` directly;
  - names `mission-control.db`;
  - shows the credential (`MC_AGENT_TOKEN`, or a bare `env`, `printenv`, `set` or `export -p`).

### Manual sessions

1. The Director issues a `manual` credential for the owner and the workflow, with a label naming the session, for example "Agent A, Claude Desktop, 11 Dec".
2. The Director gives the token to that session's environment (`export MC_AGENT_TOKEN=…` in the terminal that starts `claude`). Do not paste it into a prompt or a file in the repository.
3. The session runs `node "<Mission Control>/scripts/mc-agent.mjs" …`. In a project with enforcement installed, it uses the wrapper instead.
4. When the session ends, the Director revokes the credential.

Mission Control records no telemetry for a manual session: no tokens, cost, model or tool events. Its notes are labelled `via: manual`, and its claims stay claims until the Director verifies them.

Passing a managed session's credential into its environment is part of M3, which owns `sessions.ts` and `runs.ts`. M2 adds nothing to how sessions start. Approved for M3 (Director, 2026-12-11): Mission Control issues a `managed` credential when the Director presses Launch, scoped to that unit's owner, held only in the session's environment and revoked when the session ends.

## Limits (not a sandbox)

- This is access control between one user's cooperating local processes. Any process running as the same macOS user can:
  - call the Director's routes on the loopback address;
  - read `data/mission-control.db`;
  - read another process's environment.
- `checkServerAccess` recognises command forms, as the Phase 3 command lists do. A determined session could write a script file inside its scope and run it. The hooks would see the file being written, but not what the script does over the network.
- The defence is the same as for the rest of Mission Control:
  - sessions run under hooks with `acceptEdits` or `plan`, never a bypass mode;
  - everything is recorded;
  - nothing an agent claims becomes `verified` or `complete` without the Director.
- A leaked token gives exactly one owner's agent rights on one workflow until it expires or is revoked. It gives no Director action.
- There are no new network listeners. The server still binds to loopback and rejects foreign `Host` and `Origin` headers.

## Tables (migration 12)

- `agent_credentials`: `id`, `workflow_id`, `owner_key`, `label`, `mode`, `token_hash UNIQUE`, `created_at`, `expires_at`, `revoked_at`, `revoked_reason`, `last_used_at`.
- `agent_requests`: `(credential_id, idempotency_key)` primary key, `request_hash`, `response`, `at`.
- `note_resolutions`: append-only (trigger): `note_id`, `actor`, `state`, `reason`, `at`. The latest row wins.
- `note_cursors`: `(workflow_id, reader)` primary key, `last_seq`. It only moves forward.
- `workflow_tasks.assignee_key`: set by the Director's reassignment. `NULL` means the stage's owner does the task.
