# Handoff for Phase 5 (Live Claude Code Supervision)

- Date: 2026-12-03
- Repository: https://github.com/cjordan24/ultronunited (branch `main`), checked out at `~/Desktop/ultron united/ultronunited`. Committed and pushed. Not deployed (see Outstanding).
- Environment: macOS, Node 22.12.0 at `~/.local/node/bin`, Claude Code 2.1.335.
- Instruction received: "Do all", in reply to five open items: push Phase 4, Phase 5, `HANDOFF_COMBINED.md`, the audit warnings, deployment.
- **No brief for Phase 5 existed.** You approved the phase without one, so I made the design decisions myself, from the five Phase 5 lines in the capability ledger and the rules in `CLAUDE.md`. They are listed first so you can overrule any of them.

## The other four items
| Item | Outcome |
| --- | --- |
| Push Phase 4 | Done. `main` on GitHub now includes Phase 4. |
| Audit warnings | `npm audit` listed 5: 2 critical and 1 moderate in the test runner (`vitest` 3 and its `tinypool` and `@vitest/mocker`), 2 moderate in `@stablelib/ed25519`. I upgraded `vitest` to 5.1.2 (a development dependency), which cleared the first three; all tests pass on it. The remaining 2 come in through `@anthropic-ai/sdk` → `standardwebhooks`, which this app does not call; `npm audit fix` does not change them. Left as they are. |
| `HANDOFF_COMBINED.md` | Committed as it was. |
| Phase 5 | Built. The rest of this file. |
| Deployment | **Not done.** Nothing in the repository says where it would be deployed, and the server is built to accept local requests only. I need a target from you. |

## Decisions I made for Phase 5
| # | Decision | What was built |
| --- | --- | --- |
| 1 | How a session is started | Headless Claude Code (`claude -p --output-format stream-json --verbose`), started in the project's folder with an argument list and no shell. The prompt goes in on standard input. |
| 2 | When one may be started | Only when you press **Launch session** with the confirmation ticked, only for a mission whose enforcement is installed and up to date, and only with no scope decision waiting. |
| 3 | What the session is told | The mission as Markdown (the same text as the export), the team's deployment instructions if there is a team, and five fixed lines on how to work. The launch form shows the exact text. |
| 4 | What it may do | Two modes: **Edit files** (`acceptEdits`) or **Plan only** (`plan`). No mode that skips permission checks exists in the code. The project's own test scripts (`npm test` and scripts named test, spec or e2e) are approved in advance; any other command needing approval is refused, because nobody is there to give it. |
| 5 | Model | Sonnet 5.5 or Haiku 5.5, chosen at launch. Default: Haiku for the Economy profile, Sonnet otherwise. |
| 6 | Limits | Spending limit (default $2, at most $50), enforced by Claude Code itself. Time limit (default 30 minutes), 5 actions blocked by hooks, and the resource profile's agent limit, each enforced by Mission Control stopping the session. |
| 7 | How many at once | One running session per project. |
| 8 | What is stored | Per event: time, kind, tool name, target (a path or the start of a command), which subagent, and whether the tool succeeded. Text the session writes is kept up to 2,000 characters per message. File contents, command output, thinking and subagent prompts are not stored. At most 5,000 events per session. |
| 9 | Cost | Only the figure Claude Code reports when the session ends. Mission Control does not estimate one; a stopped session shows "Not reported". |
| 10 | Whose account | Yours: the session uses whatever Claude Code on this machine is signed in to. |

## What Phase 5 does

### Launching (mission page, new **Run** step; `server/sessions.ts`)
- The step lists what stands in the way of a launch, or shows the form: model, mode, spending limit, time limit, the limits in words, the mission's approval conditions, and the exact command and prompt.
- Launching sets the mission's state to Running. When the session ends the state becomes Completed, Blocked, Cancelled or Failed.
- While a session runs, its project and mission cannot be deleted and its enforcement cannot be uninstalled or updated.

### Watching
- The page re-reads a running session once a second: events, tokens so far, subagents started, actions blocked by hooks.
- **Stop session** ends it (a polite signal, then a forced one after 5 seconds).
- Mission Monitor lists the sessions of the selected project, newest first. "No sessions to show" appears only when there are none.

### How a session can end
| Status | When |
| --- | --- |
| Completed | The session reported success and exited with status 0. |
| Blocked | Time limit, 5 hook blocks, too many different subagents, or Claude Code stopping at the spending limit. |
| Cancelled | You stopped it, or Mission Control was shut down. |
| Failed | An error result, an exit with no closing report, the program not found, or Mission Control having died while it ran (marked at the next start: "how it ended was not observed"). |

### Final handoffs
A final handoff for a mission now also starts with, each line marked "(from a session record)":
- **Resource usage:** one line per session with status, model, duration, turns, reported cost against its limit, and tokens.
- **Changed files:** files an Edit or Write call reported as done. Changes made by shell commands are not listed, and the line says so.
- **Agent assignments:** subagents started.
- **Deviations:** sessions that did not complete, with the reason.

"Actual completed work" is left empty.

### Elsewhere
- Feature ledger: the five Phase 5 items are marked implemented. Only "Worktree-isolated multi-agent orchestration" (Phase 6) is planned.
- Rules & Policies: the wording now says the agent limit is enforced in launched sessions. Two notices that still described Phase 3 as planned were corrected.
- `MC_CLAUDE_BIN` sets which program is run (default `claude` on the PATH).
- Shutting Mission Control down stops its running sessions.

## Verification
Prefix with `export PATH="$HOME/.local/node/bin:$PATH"`:
`npx tsc --noEmit` · `npx vitest run` · `node tests/restart-check.mjs` · `npx vite build && npx playwright test`

| Run | What | Exit | Result |
| --- | --- | --- | --- |
| 65 | All unit tests after the `vitest` upgrade | 0 | 78 passed |
| 66 | Phase 5 unit tests | 0 | 16 passed |
| 68 | Browser tests up to Phase 5 | 1 | **Real defect:** the Run step did not re-read its plan after an install, so it kept saying enforcement was missing |
| 69 | Same | 1 | **Real defect:** a relative `MC_CLAUDE_BIN` was looked up inside the project folder |
| 70, 71 | Same | 1 | Faults in the new test, not the app (a click that closed an open list; a locator matching the wrong mission) |
| 72 | Same | 0 | 37 passed |
| 73 | All unit tests | 0 | 94 passed: the earlier 78 and 16 for Phase 5 |
| 74 | Restart check | 0 | Passed |
| 75 | Full browser suite | 0 | 84 passed, 33 skipped by design |

- Typecheck is clean.
- **One run is not in the record:** my first run of the Phase 5 unit tests was made without the recording script. 15 passed and 1 failed, on the test (it stopped a session before its first message arrived, then expected a token count). I fixed the test and run 66 is the recorded one.
- Tests never start Claude Code. They run `tests/fixtures/fake-claude.mjs`, which prints events in Claude Code's format and changes no file.

### Checked against the real Claude Code
I ran three real sessions on your account, all Haiku 5.5, in throwaway repositories, about $0.017 in total at list prices:

| Run | Purpose | Reported cost | Result |
| --- | --- | --- | --- |
| Probe | Capture the event format before writing the reader | $0.0047 | Used to write `interpret` and the stand-in |
| `scripts/real-session-check.ts`, run 1 | Launch through Mission Control | $0.0062 | Completed and recorded, but both edits failed inside Claude Code before any hook was called, so it showed nothing about hooks. My prompt was at fault |
| Run 2 | Same, better prompt | $0.0058 | The in-scope write was made; the out-of-scope write was blocked by the installed hook and raised a scope decision; cost, tokens, turns and duration were recorded; uninstall left no `.claude` folder |

Output of runs 1 and 2 is in `evidence/real/`.

### Existing tests changed
Two assertions about the ledger, because Phase 5 changes what is implemented:
- `tests/e2e/flow.spec.ts`: Mission Monitor now has 5 implemented capabilities and 1 planned (was 3 and 3).
- `tests/e2e/phase4.spec.ts`: "Final handoffs populated from recorded execution evidence" is now implemented (was planned).

No other existing test was changed.

## Screenshots
`evidence/screenshots/phase5/`: the full set retaken, plus `desktop-mission-session-full.png`, `desktop-session-running.png` and `desktop-mission-monitor-sessions-full.png`. Earlier sets are untouched.

## Limitations
- **Not seen with the real program:** a subagent being started, the agent limit, the 5-block limit, the time limit, the spending-limit stop, Plan only mode, and a pre-approved test command running. All are covered only with the stand-in. In particular, the spending-limit stop is recognised by the word "budget" in Claude Code's result; I have not seen the real one.
- **Cost appears only at the end.** The stream gives no running cost, so nothing but Claude Code's own limit acts on spending mid-session.
- **Running token counts are approximate.** They are summed from messages as they arrive; the final figure replaces them.
- **Stopping cannot undo.** A stopped session's file changes stay. The agent limit acts after the extra subagent has started.
- **The hook-block count is per mission and time window**, not per session identity: a session you run yourself in a terminal on the same mission at the same moment would count too.
- **"Claude Code reported as refused"** covers both hook blocks and approvals nobody could give; Claude Code does not distinguish them in its closing report.
- **Changed files come from Edit and Write calls only.** A file changed by a shell command is not listed (hooks may record it separately).
- **Mission states Planned, Awaiting Approval and Verifying are never set.** Approval conditions are shown at launch and sent to the session; nothing pauses a session to ask you.
- **The session inherits Mission Control's environment** and your user-level Claude Code settings, plugins and memory.
- **Polling, not a pushed stream:** the page asks once a second.
- **If Mission Control dies, its session may keep running** until it ends or its hooks fail closed; it is marked Failed at the next start.
- Carried over unchanged: the Phase 4 limits in `HANDOFF_PHASE4.md`; the analysis cost estimate undercounts input; the cut-off check against the real API has not been run.

## Changed files
```
New:       server/sessions.ts  src/pages/Sessions.tsx
           tests/unit/phase5.test.ts  tests/e2e/phase5.spec.ts  tests/fixtures/fake-claude.mjs
           scripts/real-session-check.ts  HANDOFF_PHASE5.md
           evidence/logs/065…075  evidence/real/  evidence/screenshots/phase5/
Modified:  server/app.ts (7 routes; guards on delete and uninstall)  server/db.ts (migration 6)
           server/index.ts  server/store.ts  shared/schemas.ts  shared/features.ts (current phase 5)
           src/pages/Mission.tsx  MissionMonitor.tsx  Policies.tsx  PromptLab.tsx  Enforcement.tsx  src/styles.css
           playwright.config.ts (new "sessions" project; stand-in program)
           tests/e2e/flow.spec.ts  tests/e2e/phase4.spec.ts
           package.json (0.5.0, vitest 5)  package-lock.json  CLAUDE.md  README.md  evidence/test-runs.jsonl
```
No new runtime dependency.

## Your live database
- Untouched: still at schema version 2. Every test used a throwaway database.
- The next start applies migrations 3 to 6.
- Tried on a copy: it moved from version 2 to 6, the four projects were still listed, and SQLite's integrity check reported ok.

## Outstanding
- **Deployment:** needs a target from you. The server refuses non-local requests by design, so hosting it for access from elsewhere would be a change to that rule, not just a deploy.
- **The two remaining audit warnings** wait on a release of `@anthropic-ai/sdk` that drops or updates `standardwebhooks`.
- **Phase 6** (Advanced Multi-Agent Orchestration): not started; needs approval and, this time, preferably your brief.
- **README:** its status line is updated, but its "What works today" table still describes Phase 1.
