# Handoff: Phase 3 (Scope and Regression Enforcement)

- Date: 2026-12-03
- Repository: https://github.com/cjordan24/ultronunited (branch `main`), checked out at `~/Desktop/ultron united/ultronunited`. Not deployed. Pushed later the same day at your request.
- Environment: macOS (Darwin 24.6, x86_64), Node 22.12.0 at `~/.local/node/bin`, Claude Code 2.1.334. No `ANTHROPIC_API_KEY` on this machine.
- Instruction received: "Proceed with all" for the four open items of the Phase 2.1 handoff (commit, real model analysis, loading an agent file in Claude Code, Phase 3).

## What was done, in order

### 1. Phase 2 and Phase 2.1 committed
- `8e9ba35` Phase 2, using the tree of the checkpoint `refs/checkpoints/phase2-baseline`.
- `4204bfd` Phase 2.1 plus the red, black and gold glass theme.
- Phase 3 is committed on top (see "Final git status"). Nothing has been pushed; pushing was not among the four items.

### 2. Real model analysis: done (added later the same day)
- First skipped for lack of a key, then run on your other Mac with `scripts/real-analysis-check.ts` (commit `8aa80d6`), where the key was set locally. Results are in `evidence/real-model-analysis.json` (commit `3be5f22`). The key was never in this repository, and the results file contains none.

| Model | Status | Tokens in / out (API-reported) | Computed cost | Estimate shown beforehand | Recommendations added |
| --- | --- | --- | --- | --- | --- |
| Haiku 5.5 | ok | 2,353 / 1,141 | $0.0008 | $0.0009 to $0.0031 | 42 |
| Sonnet 5.5 | ok | 2,353 / 1,065 | $0.0154 | $0.0173 to $0.0623 | 39 |

- Total $0.016. Each call was made once, under the $1 cap, and the API reported the model that was requested. Every item came back tagged as a Mission Control recommendation; none was accepted automatically.
- **Finding: the estimate undercounts input.** It assumed 1,133 input tokens; the API counted 2,353, about twice as many. The estimate divides the prompt's characters by 3.5 and does not include the output schema sent with the request. Both costs still came in just under the low estimate because the replies were shorter than the 1,500 output tokens it assumes. The cap is unaffected: it uses the API's own token count before sending. The estimate has not been changed.
- One sample prompt, one run per model: this shows the path works, not how it behaves on large or unusual prompts. Declined and cut-off replies have still only been exercised with a stand-in.

### 3. Exported agent files loaded in Claude Code: done
- All nine permanent agent files and one specialist file were exported from a throwaway Mission Control database into `.claude/agents/` of a scratch repository, and a real `claude -p` session was started there.
- Claude Code 2.1.334 listed all ten as available agents. The debug log had no warning about any agent file. `project-manager` and the specialist were each invoked and answered in role.
- Cost reported by that session: $0.028.

### 4. Phase 3: built
Your answers to the three gates:
1. **Writing into managed repositories:** yes, on explicit install only.
2. **A blocked action:** the call is refused and a scope-change request is raised.
3. **Test evidence:** new records go in the database; `evidence/test-runs.jsonl` stays as this repository's own development history.

## What Phase 3 does

### Reversible installer (`server/install.ts`)
- Writes only under the project's `.claude/` folder, and only when you press **Install into this project** on a mission:
  - `.claude/agents/<id>.md` for each agent on the mission's team;
  - `.claude/hooks/mission-control.sh`, a short shell script that needs only `curl`;
  - `.claude/settings.local.json`, with three hook entries (`PreToolUse` for Edit, Write, NotebookEdit and Bash; `PostToolUse` and `PostToolUseFailure` for Bash). An existing file is merged, keeping everything already in it.
- The mission page shows the exact file list before anything is written. Looking at it writes nothing.
- Every replaced byte is stored, so **Uninstall** restores the previous contents or removes the file, and removes folders it created.
- One install per project at a time. A symbolic link at `.claude` is refused.
- If a file changed after install, uninstall does not overwrite it: from the settings file it removes only its own hook entries, and any other changed file is left in place. The result of each file is shown.

### Policy engine (`server/policy.ts`)
Pure functions, no model call. Three constitution rules now have a deterministic check, and disabling the rule switches its check off:

| Rule | Check |
| --- | --- |
| Approved assignment only | An edit is allowed only in the mission's accepted relevant files (a folder covers what is under it). Anything else is blocked and raised as a scope-change request. |
| No blind retries | A failing test command may be retried up to the resource profile's limit (1, 2 or 3). After that it is blocked until you record a reason, which allows one more run. |
| Protect user work and history | Force-pushes, hard resets and forced cleans are blocked for every session and agent. |

Always on, whatever the rules say:
- `.claude/`, `.git/` and anything outside the repository cannot be edited.
- An accepted exclusion or protected item that names an existing path cannot be edited.
- A supervisor (a read-only agent that holds Bash) cannot run recognised file-changing commands.

### Hooks (`server/hooks.ts`)
- The installed script posts each hook payload to the local server and prints its decision.
- **A blocked out-of-scope edit** creates a scope-change request marked "Blocked by a hook". Approving it adds the file to the mission, and the next attempt is allowed. A repeat attempt reuses the open request. After a decline, the edit stays blocked and no new request is raised.
- **If Mission Control is not running, the action is blocked** (the script exits with status 2). This follows your gate 2 answer and is stated on the install panel.
- **Test commands** (known runners and the project's own test scripts) are recorded with exit status, the agent that ran them and a classification:

| Classification | Evidence used |
| --- | --- |
| Environment | Exit status 126 or 127, an interrupted command, or output naming a missing command, a port in use, or no space or memory |
| Flaky | The same command passed with the repository in exactly the same state |
| Pre-existing | The repository is unchanged since install |
| Caused by this change | The same command passed earlier in the mission, before files changed |
| Unknown | None of the above |

You can change a classification by hand; it is then marked as set by you.
- File contents and command output are never stored. Stored: tool name, file path or command (500 characters at most), agent, verdict, exit status.

### Interface
- **Mission page:** a new **Enforce** step after Team: the file list, the files edits are allowed in, the retry limit, Install or Uninstall, what was blocked, recorded test runs with a classification selector, and a form to record a retry reason.
- **Mission Monitor:** a new **Hook records** panel per mission. The "No sessions to show" notice remains, reworded: Mission Control still does not start or watch sessions.
- **Rules & Policies:** the three enforced rules carry an "Enforced by hooks where installed" badge. Resource profiles now read "Advisory · retry limit enforced where installed".
- **Feature ledger:** the four Phase 3 capabilities are marked implemented. Everything from Phases 4 to 6 is still marked planned.

## Verification

Exact commands (prefix with `export PATH="$HOME/.local/node/bin:$PATH"`):
`npx tsc --noEmit` · `npx vitest run` · `node tests/restart-check.mjs` · `npx vite build && npx playwright test`

| Run | What | Exit | Result |
| --- | --- | --- | --- |
| 42 | Phase 3 unit tests | 0 | 15 passed |
| 43 | Typecheck | 0 | Clean |
| 44 | All unit tests | 0 | 57 passed: 19 Phase 1, 17 Phase 2, 6 layout, 15 Phase 3 |
| 45 | Restart check | 0 | Passed (also exercises the new database migration) |
| 46 | Full browser suite | 1 | 22 passed, 1 failed, 81 not run. **Test defect:** my new test expected the specialist's file first; the installer lists standing agents first |
| 47 | Full browser suite | 0 | 71 passed, 33 skipped by design |
| 48 | Full browser suite, final | 0 | 71 passed, 33 skipped by design, 0 failed |

Run 48 followed a one-line styling change (selectors inside lists no longer stretch full width) and the documentation updates.

### Acceptance criteria from the roadmap
| Criterion | Result | Evidence |
| --- | --- | --- |
| An edit outside the assignment's files is blocked in a real session and appears as a scope-change request | Met | `evidence/phase3-live-session.json`: in a real `claude -p` session the edit to `src/billing.ts` was refused with the Mission Control message and a request with origin "hook" was stored; the in-scope edit to `src/reports.ts` went through |
| Installing and uninstalling leaves the repository byte-identical | Met | Unit tests hash every file, mode and folder before install and after uninstall, for a fresh repository and for one with an existing settings file and a conflicting agent file. In the live check, `git status` after uninstall showed only the session's own in-scope edit |
| A failing command cannot be re-run past the retry limit without a recorded reason | Met | Unit and browser tests; in the live session `npm test` ran twice (exit 1) and the third attempt was blocked |

Also confirmed in a real session: a hook call from a subagent carries its agent name, and the Regression Controller's attempt to run `cp package.json probe.json` was blocked and the file was not created.

### Real sessions run, and their cost
Three `claude -p` sessions on the Haiku model, in throwaway repositories under the session scratch folder: $0.028 (agent load), $0.024 and $0.016 (enforcement). About $0.07 in total, as reported by Claude Code. These used the Claude Code login on this machine, not an API key. Mission Control's own API spend was $0 at this point; the later real analysis cost $0.016 (item 2).

### Changes to existing tests, and why
1. `flow.spec.ts`, "Mission Monitor shows no fabricated activity": the ledger now has three implemented items (planning status, recorded test executions, scope-violation detection) and three planned, each checked by name. It also requires the Hook records panel to say that no hook has reported anything.
2. `orb.spec.ts`: two wording expectations updated to match the new text ("By hooks, where a mission is installed"; "Advisory · retry limit enforced where installed").
3. `screenshots.spec.ts`: one capture added (`mission-enforcement`).

No test was deleted, skipped or weakened.

## Screenshots
`evidence/screenshots/phase3/`: the full set retaken, plus `desktop-mission-enforcement.png` and `mobile-mission-enforcement.png`. The `red-gold-glass/` and `phase2.1/` sets are untouched.

## Limitations
- **Shell commands are scope-checked in two steps, and the second cannot undo.** See the addendum. A command whose text does not name the file it writes (a script, a variable, a glob) is only caught after it has run. Files Git ignores are never reported.
- **Fail-closed means a stopped Mission Control blocks all edits and shell commands** in a project with enforcement installed, until it is started or the hook entries are removed.
- **Hooks are tied to the server address at install time** (`http://127.0.0.1:4317` by default). If the port changes, uninstall and reinstall.
- **Agent files are rewritten only when you press "Update installed files".** The panel says when they are out of date. Scope, rules and the retry limit are always read live.
- **Mission Control does not touch `.gitignore`.** Claude Code itself added `**/.claude/settings.local.json` to your global Git ignore file during the live checks, so that file no longer shows as untracked; the installed agent files and hook script still do.
- **Hooks in both `settings.json` and `settings.local.json`:** confirmed in a real session that Claude Code 2.1.334 runs both. One project, one hook of its own; not tested with many.
- **Interactive sessions:** confirmed once, through a simulated terminal. Hooks run only after the folder's trust dialog is accepted, and that dialog defaults to "No, exit".
- **NotebookEdit's input field name** could not be confirmed from the documentation. Both `file_path` and `notebook_path` are read; if neither is present the call is blocked.
- **Test detection is by command wording.** A test run through an unrecognised wrapper script is not recorded and not limited.
- **Classification is a rule of thumb from stored facts**, not a diagnosis. "Unknown" is common for a first failure after files have changed.
- **Exclusions written as prose are not enforced**; only ones that are an existing path.
- **Agent and model limits in resource profiles remain advisory.**
- **Declined and cut-off model replies** are still not retried automatically. A failed run now offers one explicit button to try the other model. That button has not been exercised in a browser test (the test server has no key), and neither failure has been seen from the real API.
- Carried over unchanged: template matching is by keywords; the audit log has no retention limit; exports are not recorded.

## Outstanding
- **Real model analysis:** done, see item 2. Open follow-up: decide whether to correct the cost estimate so it includes the output schema.
- **Push to GitHub:** done at your request; Phases 2, 2.1 and 3, the script and the results are on `origin/main`.
- **Deployment:** not requested.
- **Cut-off check against the real API:** `npx tsx scripts/real-analysis-check.ts --cutoff --confirm-spend` (at most $0.02) is ready but not run; no key is set on this Mac.
- **Phase 4** (Historian and Visual Documentation): not started; needs approval. Its starting brief is `HANDOFF_FOR_PHASE4.md`.

## Changed files in this phase
```
New:       server/policy.ts  server/install.ts  server/hooks.ts
           src/pages/Enforcement.tsx
           tests/unit/phase3.test.ts
           HANDOFF_PHASE3.md  evidence/phase3-live-session.json
           evidence/logs/042…048  evidence/screenshots/phase3/
Modified:  server/app.ts (8 routes, hook calls not audited as user actions, larger body limit for hook payloads)
           server/db.ts (migration 3: installs, blocked_actions, test_runs, retry_reasons, scope_requests.origin)
           server/store.ts  server/factory.ts (budget wording)
           shared/schemas.ts  shared/features.ts (current phase 3)
           src/pages/Mission.tsx  MissionMonitor.tsx  Policies.tsx  Home.tsx  PromptLab.tsx  records.ts  src/styles.css
           tests/e2e/flow.spec.ts  orb.spec.ts  screenshots.spec.ts
           CLAUDE.md  docs/PHASE3_ROADMAP.md  evidence/test-runs.jsonl  evidence/phase2.1-measurements.json
```
No new dependency.

## Your live database
- Untouched by this work: every test and live check used a throwaway database.
- The next time you start Mission Control, it will apply migration 3 to `data/mission-control.db` (four new tables and one new column; existing rows are not changed). `data/mission-control.pre-phase2.1.backup.db` is still in place as a copy from before.
- The migration was tried on a scratch copy of the live database: it moved from schema version 2 to 3, the four registered projects were still listed, and SQLite's integrity check reported ok.

## Final git status
Branch `main`, three local commits ahead of `origin/main` (`a4faa57`): Phase 2 (`8e9ba35`), Phase 2.1 (`4204bfd`) and Phase 3 (the commit containing this file). Working tree clean after the commit. Later the same day these were pushed, followed by `8aa80d6` (analysis script) and `3be5f22` (analysis results). Local ref `refs/checkpoints/phase2-baseline` → `9c60a48` is kept. `data/` is ignored by Git.

## Addendum: Phase 3 gaps closed (2026-12-03, later the same day)
At your request ("fix gaps in phase 3"), the five gaps listed after the first handoff were worked through.

| Gap | What changed | State |
| --- | --- | --- |
| Shell commands not scope-checked | **Before a command runs:** files it plainly writes (redirect targets, and the arguments of `rm`, `mv`, `cp`, `ln`, `touch`, `tee`, `truncate`, `sed -i`, `perl -i`, following any `cd`) are held to the same rule as an edit, and an out-of-scope one is blocked with a scope-change request. **After it runs:** the working tree and the current commit are compared with their state just before, and any out-of-scope or protected file that changed is recorded as "Changed by a command · found afterwards", raised as a scope decision, and reported to the session | Fixed as far as a hook can: the second step detects, it does not prevent or undo |
| Only headless sessions exercised | An interactive session was driven through a simulated terminal | Confirmed: blocked after the trust dialog is accepted |
| Hooks in both settings files untested | Real session in a repository with its own hook in `settings.json` | Confirmed: both hooks ran |
| Agent files written once | The panel reports when installed agent files are out of date and offers "Update installed files" (a full uninstall and reinstall; hook records and the failure-classification baseline carry over) | Fixed |
| Declined or cut-off replies: stand-in only, no fallback | A failed model run offers "Try once with the other model" as one explicit paid click; the analysis script has a `--cutoff` mode | Partly: nothing is retried automatically by design; the real-API check is ready but not run |

Not treated as in or out of scope by the shell check: paths outside the repository (a log in `/tmp`) and paths Git ignores (build output). Protected paths (`.claude/`, `.git/`, excluded items) stay protected even when Git ignores them.

### Defects found while doing this
1. **Folder-only ignore rules.** A rule such as `dist/` did not match a path that does not exist yet, so `rm -rf dist` was treated as out of scope. Found by a new unit test. My first fix was wrong (Git refuses `--quiet` with two paths); the second, made after reproducing it by hand, works.
2. **Protected path skipped when Git ignores it.** After Claude Code added `.claude/settings.local.json` to the global ignore list, a shell redirect into that file was no longer blocked. Found by an existing-style unit test failing on re-run. Ignored now excuses only the scope rule.
3. **Detection message delivered twice** in a real session. It is now sent through one channel per event.

### Verification for the addendum
| Run | What | Exit | Result |
| --- | --- | --- | --- |
| 49 | Phase 3 unit tests | 1 | 18 passed, 1 failed: defect 1 |
| 50 | Phase 3 unit tests | 1 | Same failure: my first fix was wrong |
| 51 | Phase 3 unit tests | 0 | 19 passed |
| 52 | Full browser suite | 0 | 71 passed, 33 skipped by design |
| 53 | All unit tests | 1 | 60 passed, 1 failed: defect 2 |
| 55, 56 | All unit tests | 1 | Same failure. **Both runs tested unchanged code:** two attempts to write the fix had failed without my checking before running. The note recorded on run 56 says the fix was in place; that note is wrong, and run 57's note corrects it |
| 54 | Restart check | 0 | Passed |
| 57 | All unit tests | 0 | 61 passed: 19 Phase 1, 17 Phase 2, 6 layout, 19 Phase 3 |
| 58 | Full browser suite, final | 0 | 71 passed, 33 skipped by design |

Typecheck is clean. The browser test for enforcement now also covers the out-of-date notice and "Update installed files"; no test was removed or weakened, and two text expectations were updated to the new wording ("are allowed only in").

Real sessions for this addendum (details in `evidence/phase3-live-session.json`, under `gapChecks`): four headless sessions on Haiku costing about $0.02 in total as reported by Claude Code, and two interactive sessions whose cost is not reported. All in a throwaway repository, uninstalled afterwards with the repository's own `.claude/settings.json` left as committed.

### Other changes
- Database migration 4 (one more kind of hook record). Tried on scratch copies of your live database from versions 2 and 3: both reached version 4 with the four projects listed and the integrity check ok. The live database is untouched.
- `scripts/real-analysis-check.ts` accepts `--cutoff` and an optional output path.
- New file `HANDOFF_FOR_PHASE4.md`.
