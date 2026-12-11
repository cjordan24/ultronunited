# M2 — Agent communication and permissioned updates: complete

Successor `ultron-task-manager`, branch `task-manager`, 2026-12-11. Authorized by the Director's "start" after M1. The contract, usage and limits are in `M2-COMMS.md`.

No paid session was started, nothing was pushed, and Vercel, CodeStar, `cloud/` and the legacy installation were not touched. The legacy database still matches its M0 copy byte for byte, and every backup checksum passes.

## What was built

- **Agent credentials** (migration 12):
  - one owner of one workflow, issued by the Director, kept only as a SHA-256 hash, with an expiry and a revocation;
  - the token is shown once and sent as `Authorization: Bearer`;
  - identity comes only from the credential, and strict input schemas refuse an `actor`, `author` or `agent` field.
- **Agent API** (`/api/agent/*`, in `server/comms.ts`). An agent can:
  - read who it is, its own tasks and the workflow's notes;
  - post notes under its own stages;
  - claim or update its own tasks while their stage is ready or under way;
  - resolve an entry addressed to one owner, when it is that owner or the entry's author (an entry addressed to ALL is resolved by the Director);
  - report on its own stages.

  It cannot verify, defer, reopen, approve a gate, reassign, or reach another workflow. A claim stays `ready_for_verification`. A "complete" report is refused until the stage meets its completion conditions, and even then it only asks for the Director's approval.
- **Shared log:**
  - server-made attribution;
  - idempotency keys (a repeat is answered, a reuse with a different request is refused);
  - filters by stage, author, kind, recipient, mentions, unread and open;
  - read positions that only move forward;
  - append-only resolutions;
  - corrections that name the entry they correct (an agent corrects only its own);
  - a `via` label: interim-log, director, managed, or manual (external).
- **Director's tools:** issue, list and revoke credentials; post; resolve or reopen; mark read; reassign a task. F's tasks stay with F, and the reassignment is recorded in the task's history.
- **The `mc-agent` command** (`scripts/mc-agent.mjs`): plain Node with no dependencies. It reads the token from the environment and never prints it, accepts only a loopback `MC_URL`, and sends a stable idempotency key.
- **Hook integration:**
  - For a project with a workflow, Install adds the wrapper `.claude/hooks/mc-agent.sh` and four `permissions.allow` rules for that command only. Uninstall removes exactly these.
  - `checkServerAccess` in `policy.ts`, called from the pre-tool hook after the existing checks, refuses a direct call to the API, any mention of the database, and anything that would show the credential.
  - The existing command, scope, retry and change checks are unchanged.
- **Project-deletion guard:** a project holding a workflow cannot be deleted (`409`). The Director chose this at M1.
- **Audit:** each agent write is logged as `agent <key> (<mode> session): <action>`. Agent request bodies are not audited.

## Test evidence (`evidence/test-runs.jsonl`)

| Run | What | Result |
|---|---|---|
| 166 | `comms.test.ts`, first run | 16 passed |
| 167 | typecheck | pass |
| 168 | unit, all | **4 failed**, 185 passed: three 5-second timeouts plus one follow-on assertion, under a load average of 13 on 12 cores |
| 169 | migration 12 on a copy of the legacy backup | version 10 → 12; 15 tables added, 4 of them new in M2; no existing row changed; integrity ok; 0 foreign-key problems; backup hash unchanged |
| 170 | `tasks.test.ts` + `phase6.test.ts` alone (`--note`) | 32 passed |
| 171 | `tasks.test.ts` alone, timing | 20 passed in 2.3 s (2.9 s in M1 run #159), so no slowdown from M2 |
| 172 | unit, all, rerun (`--note`: no code changed) | 189 passed |
| 173 | `comms.test.ts` after adding the `via` labels | 16 passed |
| 174 | typecheck (final) | pass |
| 175 | `phase3.test.ts` + `comms.test.ts` (installer and hooks) | 35 passed |
| 176 | `comms.test.ts` after decision 3 (ALL entries resolved by the Director) | 16 passed; removing the rule fails 1 (mutation check, not recorded) |

The `comms.test.ts` tests cover:
- tokens absent from the database files, audit and exports;
- missing, unknown, expired and revoked credentials;
- forged author, actor and agent fields;
- another owner's stage, task or entry, F's tasks, F touching A's tasks, and another project's workflow;
- path traversal and absolute paths in evidence and report paths;
- duplicate and reused idempotency keys;
- 24 concurrent posts from four agents, with no lost or doubled entry and unique sequence numbers;
- unread mentions, open blockers, and who may resolve;
- the append-only triggers;
- claim rules and stage gating;
- the Director's reassignment;
- report refusal leaving nothing behind;
- the CLI (identity, duplicate, refusal message, no token in output, loopback only);
- `checkServerAccess` forms;
- the installed wrapper working end to end with a credential;
- the hook denying a direct API call;
- uninstall back to byte-identical;
- nothing installed for a project without a workflow;
- the deletion guard;
- audit wording.

**Mutation checks** (not recorded; each file was restored afterwards):
- Removing the ownership check failed 3 tests.
- Removing the hook call to `checkServerAccess` failed 1 test.
- Allowing a reused idempotency key failed 1 test.
- Removing the agent's verify refusal alone failed nothing, because `setTaskStatus` refuses it too. Removing both layers failed 1 test.

**Browser suite not rerun.** `src/` is unchanged, and the UI calls none of the routes M2 added or changed (checked with grep). The last browser run is M1's #164: 109 passed, 27 skipped.

## Changed files

- **New:** `server/comms.ts`, `scripts/mc-agent.mjs`, `tests/unit/comms.test.ts`, `M2-COMMS.md`, `M2-COMPLETE.md`.
- **Changed:**
  - `server/db.ts`: migration 12.
  - `shared/schemas.ts`: the M2 block, plus `assigneeKey` on `ManagedTask`.
  - `server/app.ts`: the M2 routes, the `auth` field in the request context, the deletion guard, and agent routes left out of the generic user audit. The Director's notes route now returns `NoteView`, a superset of the old shape.
  - `server/policy.ts`: `checkServerAccess`.
  - `server/hooks.ts`: one call to it.
  - `server/install.ts`: the agent command and its allow rules, and their removal on uninstall.
  - `server/tasks.ts` (an M1 file): additive changes only. `setStageStatus` and `patchStageRecord` take an actor, defaulting to `director`; `completionProblems` is exported; tasks carry `assigneeKey`.
  - `CLAUDE.md`: the M2 rules.
  - `evidence/`: runs 166–176.

## Not done, blockers, limits

- **Same-user processes are not sandboxed** (see Limits in `M2-COMMS.md`). Any process of this macOS user can call the Director's routes on loopback or read the database. `checkServerAccess` recognises command forms; it does not stop a script the session wrote. The defences are the existing hooks and permission modes, full records, and the rule that nothing is verified or complete without the Director.
- **Credentials are not yet passed into managed sessions.** That belongs to `sessions.ts` and `runs.ts`, which are M3's files. Today a credential reaches a session only through the environment the Director starts it in.
- **The UI is M4.** Credentials, notes and reassignment can be used only through the API and CLI so far. `shared/features.ts` is unchanged.
- **No automatic verification rule exists.** The brief allows one "when the configured evidence/verification rule is met". None is configured, so claims always wait for the Director.
- **No live check.** Nothing ran against the successor's own `data/` database or with a real Claude Code session. A by-hand check with one manual session is possible once you authorize it.
- **Duplicate run number:** two test runs in M1 both got #164, because they started at the same time. The M2 runs are numbered without gaps.

## Decisions for the Director

1. **Credential lifetime:** 24 hours by default, 720 at most. Keep these values, or set others?
2. **Managed sessions and credentials:** in M3, should Mission Control issue a credential when you press Launch, scoped to that unit's owner and revoked when the session ends? I recommend this: the token would only ever exist in the session's environment.
3. **Who may resolve an entry:** its author, the owner it was addressed to, or the Director. Should entries addressed to ALL be resolvable only by their author and the Director? That is how it works now.

## Director decisions (2026-12-11): M2 approved

1. **Credential lifetime:** kept at 24 hours by default, 720 at most.
2. **Managed sessions and credentials:** approved for M3. Launch issues a `managed` credential scoped to the unit's owner. It exists only in the session's environment and is revoked when the session ends.
3. **Who may resolve an entry:**
   - An entry addressed to ALL is resolved by the Director only, until the Director confirms that resolution by its author works. This is built and tested (run #176).
   - An entry addressed to one owner may still be resolved by its author, by that owner, or by the Director. Say if you want those limited to the Director too.

## Next stage: M3 (do not start without authorization)

M3 covers stage orchestration, per-unit models, notifications and context handoff, under `HANDOFF-AGENT-TASK-MANAGER.md` § M3.
- **Files it owns:** `runs.ts`, `sessions.ts`, `factory.ts`, a new `server/stages.ts`, and migration 13.
- **Approved exceptions to use:** a session model list separate from the analysis list, and an optional native notification adapter.
- **What M2 provides for it:**
  - credentials, which M3 can issue at launch (decision 2);
  - `whoami` for a session's own briefing;
  - stage reports that move a stage to `awaiting_approval`, which M3's notifications can follow.
- **What M3 must keep:** M2's rules in `CLAUDE.md`, the two permission modes, budgets, and Director confirmation of each launch. No paid session without separate authorization.
