# Local usage: the Agent Task Manager

This is the successor installation of Mission Control with the task manager. It runs beside the legacy installation and never replaces it on its own.

| | Successor (task manager) | Legacy |
|---|---|---|
| Folder | `/Users/chrisjordan/Desktop/Ultron United/ultron-task-manager` | `/Users/chrisjordan/Desktop/Ultron United` |
| Address | http://127.0.0.1:4327 | http://127.0.0.1:4317 |
| Database | `ultron-task-manager/data/mission-control.db` | `data/mission-control.db` |
| Git | branch `task-manager`, no remote | `main`, its own remotes |

Both have been checked running at the same time, each on its own port and data (`scripts/side-by-side-check.mjs`, run #210).

## Start and stop

- **Node:** Node 22 or later. Use the default `node` on this machine (nvm, v26). `~/.local/node` (v22.11) cannot load `better-sqlite3`.
- **Start:**
  ```
  cd "/Users/chrisjordan/Desktop/Ultron United/ultron-task-manager"
  npm start        # builds the interface, then serves it at http://127.0.0.1:4327
  npm run serve    # serves the last build without building again
  ```
- **Stop:** Ctrl-C in that terminal, or `kill <pid>`. On SIGINT or SIGTERM the server first stops any session it supervises, so nothing is left running unwatched, and then closes the database.
- **Settings** (environment variables):
  - `MC_PORT`: the port.
  - `MC_DATA_DIR`: the data folder.
  - `MC_HOST`: loopback by default. Exposing the server to a network is not supported.
  - `MC_CLAUDE_BIN`: the Claude Code program.
  - `MC_NOTIFY_BIN`: the program used for desktop notifications.
  - `ANTHROPIC_API_KEY`: enables model analysis, which is separate from the task manager.

## Using the task manager

The task manager has no page of its own: it opens in the inspector on the right. Reach it from:
- the header's ☰ link, which also shows the unread count;
- "Go to" → Task manager;
- search → "Task manager";
- the core panel's More menu.

1. **Import.** Choose the project in the header, then Task manager → Import. Pick the checklist files and the shared log, and press **Preview the import**. Nothing is stored until you tick the box and press **Confirm import**. A checked box in a file is imported as a claim, never as verified.
2. **Credentials.** Open an owner (Board → Owners) and choose **Issue a manual credential** for a session you run by hand. The token is shown once. Managed sessions get theirs automatically.
3. **Start a stage.** Open the stage and use **Approve start** (reason plus the ticked box). The server refuses while a dependency is incomplete.
4. **Assign.** **Assign** sets:
   - managed or manual;
   - read-only or edit (edit with the exact files);
   - the agent, model and effort;
   - the base commit and a reason.

   An approval starts nothing. F stages are manual only.
5. **Launch (managed only).** **Launch plan** shows exactly what would run, and every problem. Set the spending and time limits, tick the confirmation, and press **Launch**. The session runs in its own worktree and branch under hooks. The header's **Stop** ends it.
6. **Decide.** Each task has a **Decide** menu: mark ready (with evidence), verify (only a claim can be verified), defer or reopen (with a reason), or reassign to another owner (with a reason). Only your verification counts as done.
7. **Complete.** When the owner reports the stage complete and reset safe, and every required task is verified, **Approve completion** appears.
8. **Shared log.** Filter by stage, author, recipient or kind, or show only open items, unread entries, or entries addressed to you. Post as the Director, resolve or reopen entries, and mark entries read.
9. **Decisions.** This view lists what waits on you, then the notifications. Desktop delivery is off by default; when on, it is reported as "handed to macOS", never as seen.
10. **Handoffs and exports.** Every stage has a handoff for its next session. The final handoff and the Markdown exports (checklists, shared log) are composed from the records when opened.

Agents use `mc-agent` (`AGENT-CLI.md`).

## Troubleshooting

| Symptom | What to check |
|---|---|
| `EADDRINUSE` on start | Something already serves on 4327. Find it with `lsof -nP -iTCP:4327 -sTCP:LISTEN`. |
| `better-sqlite3` fails to load | The wrong Node is in use. Check `which node`; use the nvm default. |
| The interface is old after `git pull` / changes | Run `npm start` (it builds), not `npm run serve`. |
| A launch is refused | The launch plan lists the reason. Common ones: stage not started, an unverified dependency, overlapping files, the resource profile's cap reached, or enforcement not installed. |
| An agent's command says "did not answer" | The server isn't running, or `MC_URL` points elsewhere. |
| An agent is refused 401 | Its credential expired or was revoked. Issue a new one. |
| A model shows "configured, unverified" | No session has had a reply from that model yet. This is expected until one does. |
| The database needs restoring | See `MIGRATION-AND-ROLLBACK.md`. |

## Tests

Run every test through `node scripts/record-test.mjs "<label>" -- <command>`, so each run is recorded in `evidence/test-runs.jsonl`.
- `npm run typecheck`
- `npx vitest run`
- `npx vite build`, then `E2E_PORT=<port> npx playwright test`; `--project=manager --no-deps` runs the task manager's spec alone.

Tests never start Claude Code. Real-session checks are only `scripts/real-*-check.ts`, run by hand with the Director's authorization.
