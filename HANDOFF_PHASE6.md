# Handoff: Phase 6 (Advanced Multi-Agent Orchestration)

- Written: 2026-12-03. Phase 6 is built and tested. All six phases are now done.
- Approval: you answered the brief in `HANDOFF_FOR_PHASE6.md` with "Build all recommended", so every decision 1 to 9 was taken as recommended, including the new write into a managed repository's `.git` and up to $1 of real Haiku 5.5 sessions.
- Repository: `~/Desktop/ultron united/ultronunited`, branch `main`. **Committed locally, not pushed.** Not deployed (no deploy target exists).

## What Phase 6 does
A mission can now be run two ways from its Run step:

- **One session** (Phase 5, unchanged).
- **Orchestrated run.** The mission is divided among the implementing agents on its team. Each becomes a *unit*: one Claude Code session in its own Git worktree, on its own new branch, under hooks that allow only that unit's files. Your working folder and current branch are not touched. When a unit finishes, the Regression Controller reviews its worktree in a read-only session. Mission Control then shows each branch, its commits, its changed files and whether merging it would conflict. It never merges: you merge, or press Remove.

## How to use it
1. Open a mission whose team has at least one specialist. Under **Run**, choose **Orchestrated run**.
2. Read the plan: each unit, its tasks, its files, and what the run will create. Untick a unit to leave it out.
3. Set the model, the spending limit and the time limit for the whole run, tick the confirmation, and press **Start orchestrated run**.
4. Watch it on the mission page or in **Mission Monitor**. **Stop run** stops every unit.
5. For each unit, read what it left. To take the work, run `git merge <branch>` in your checkout yourself. Then press **Remove worktree and branch**.

## What was built
| Piece | Where | What it does |
| --- | --- | --- |
| Worktree manager | `server/worktrees.ts` | Creates, lists and removes worktrees and branches through Git with fixed arguments, the repository's Git hooks switched off. Refuses a folder outside `data/worktrees/` and a branch it did not name. Computes the trial merge. |
| Installer takes a folder | `server/install.ts`, `server/hooks.ts` | The same reversible install, made into a worktree with one unit's files as its scope. One active install per folder. |
| Run plan | `server/runs.ts` (`unitsFor`, `runPlan`) | One unit per implementing agent, from fixed rules. Shown before anything starts. |
| Orchestrator | `server/runs.ts` | Starts units up to the profile's limit, holds back units whose files overlap, enforces the run's limits, stops everything on Stop run, recovers after a restart. |
| Review step | `server/runs.ts` | A Plan only session by the Regression Controller in the unit's worktree. Its report is stored with the unit. |
| Results | `server/runs.ts` (`unitResult`) | Read from Git when viewed: commits, changed files, uncommitted files, trial merge. |
| Interface | `src/pages/Runs.tsx`, `Sessions.tsx`, `MissionMonitor.tsx` | The choice under Run, the plan form, run and unit cards, a section in Mission Monitor. The orb is unchanged. |
| Final handoff | `runEvidence` | Adds the run, its units, branches and outcomes, each line marked "(from a run record)". |
| Database | migration 7 in `server/db.ts` | Tables `runs` and `run_units`; a folder column on installs and sessions; which install recorded each blocked action. |
| Ledger | `shared/features.ts` | "Worktree-isolated multi-agent orchestration" is now implemented. Nothing is left planned. |

## Acceptance criteria and the evidence
Each is from the brief. Tests are in `tests/unit/phase6.test.ts` unless stated.

| Criterion | Result | Shown by |
| --- | --- | --- |
| Checkout's working files, index and current branch byte-identical during and after a run | Met | Hashes of the working files, `.git/index`, `HEAD` and the `main` ref compared before and after, in two tests, one with commits made in the worktrees |
| Two units never run together if their files overlap | Met | "never runs two units at once when their files overlap": the later unit stays Pending with no worktree while the earlier runs, and in a full run starts only after the earlier has ended |
| An edit outside a unit's own files is blocked, even when the file is in another unit's scope | Met | "checks each worktree against its own unit's files"; also seen with the real program |
| Removing a run's worktrees and branches leaves the repository as it was | Met | The whole repository, `.git` included, hashes the same before the run and after removal (run with no commits). With commits, see the first limitation |
| Nothing is merged by Mission Control | Met | No merge command exists in the code; `main` is checked not to have moved |
| A run's cost is the sum of its units' reported costs | Met | Four sessions reporting $0.0123 each give $0.0492; stopped sessions add nothing and are counted as unreported |
| Stopping a run stops every unit, no session left running | Met | Process IDs checked dead after Stop run |
| Existing tests still pass, none weakened, tests never start Claude Code | Met | Runs 84 to 87; see "Existing tests changed" |

### Recorded test runs (`evidence/test-runs.jsonl`)
| Run | What | Result |
| --- | --- | --- |
| 76 | Existing unit tests after the server changes | 94 passed |
| 77 | Phase 6 unit tests | 10 passed, 1 failed: `git branch -D` left a new `packed-refs` file, so the repository was not byte-identical. Fixed in the app by using `git update-ref -d` |
| 78 | Same, after the fix | 11 passed |
| 79 | All unit tests | 2 failed, on the stand-in program: it read the marker `FAKE:slowreview` as `FAKE:slow` |
| 80, 84 | All unit tests | 106 passed (94 earlier + 12 new) |
| 82 | Browser tests through the runs project | 1 failed, on the test: it passed a branch name with Git's `+` marker to `git merge` |
| 83 | Same, after fixing the test | 43 passed |
| 85 | Restart check | Passed |
| 86 | Build | Passed |
| 87 | All browser tests | 90 passed, 33 skipped by design (84 earlier + 6 new) |

### Checked against the real Claude Code
`scripts/real-run-check.ts`, by hand, all Haiku 5.5, in a throwaway repository. About **$0.11 in total** at list prices, of the $1 allowed. Output is in `evidence/real/phase6-run-check-1.json` and `-2.json`.

| Part | Reported cost | Result |
| --- | --- | --- |
| Orchestrated run, two units and their reviews | $0.0288 (four sessions) | Both units ran at once and completed. Each edited its own file and committed it on its own branch (1 commit each). Each tried the two forbidden edits once: a file outside the mission was blocked and raised one scope decision; the other unit's file was blocked with no scope decision. Both reviews ran in Plan only mode and completed. The mission showed Verifying while only reviews were running. Trial merges were clean. The checkout's commit, status and files were unchanged and it had no `.claude` folder. After Remove, only `main` and one worktree remained |
| A session with a subagent and the test command | $0.0248 | The `regression-controller` subagent was started and recorded. `npm test` ran as a pre-approved command and was recorded as a passed test run. `npm test; echo ...` was refused, as intended |
| A $0.05 spending limit, first try | $0.0259 | The session finished under its limit, so the stop was not seen |
| Same, heavier task | $0.0320 | Finished under its limit again |

What the real run showed that the stand-in could not:
- **A Plan only review runs read-only shell commands** (`git diff`, `cat`, `grep`). Claude Code allows those in Plan only mode. It changed nothing.
- **A review tried to write its plan file** to `~/.claude/plans/`. The hook blocked it as outside the repository, and it is listed among the mission's blocked actions. It is noise, not a fault.
- **Units committed with `git add <file> && git commit`** in one command, and added a `Co-Authored-By: Claude Haiku 5.5` line. The commit author is your Git identity.

### Existing tests changed
Three assertions about the ledger, because Phase 6 changes what is implemented:
- `tests/e2e/flow.spec.ts`: Mission Monitor has 6 implemented capabilities and none planned (was 5 and 1).
- `tests/e2e/phase5.spec.ts`: "Worktree-isolated" is implemented (was planned).

`tests/fixtures/fake-claude.mjs` gained three behaviours for runs (a marker aimed at one unit, `FAKE:commit`, `FAKE:slowreview`); its earlier behaviours are unchanged. `playwright.config.ts` gained a `runs` project. No other existing test was changed.

## Choices I made that the brief did not settle
Correct any of these.

1. **A run does not need enforcement installed in your checkout.** Hooks are installed into each worktree when the run starts, under the confirmation you tick.
2. **A relevant file no agent was given goes to the first unit.** The plan says so beside the file.
3. **Overlapping units both start from the same commit.** The later one waits, but does not build on the earlier one's branch, so merging both may conflict. The plan says so.
4. **A scope decision approved during a run does not widen a unit already running.** It applies to the next run.
5. **A unit may run `git status`, `git diff`, `git log`, `git add` and `git commit`** besides the project's test commands. Without this a headless session could not commit.
6. **The installed files are hidden from the unit's Git** through a session-only ignore list, so a careless `git add -A` does not commit them. Your ignore files are not edited.
7. **The review is paid for from what is left of the unit's share.** It is skipped, with the reason shown, when the unit left no change, reported no cost, or left less than $0.05.
8. **The review never changes a status.** A unit that completed stays Completed; the review's report is shown as written.
9. **One run per project at a time**, and no single session in a project while a run is in progress.
10. **A mission or project cannot be deleted while a run's worktree is left.** The run's records are what know where it is.

## Limitations
- **Commits a unit made stay in `.git` as unreachable objects** after you remove its branch unmerged, until Git's own clean-up removes them. Everything else is as it was.
- **Not seen with the real program:** the spending-limit stop (tried twice; Haiku finished under $0.05 both times), the agent limit, the 5-block limit and the time limit. All are covered with the stand-in only.
- **Dependencies are not shared.** A worktree has no `node_modules`, so a unit's test commands may not start. Units are told to report that, not to install.
- **The division is only as good as the team.** A specialist the factory gave no files can edit nothing; the plan warns of this.
- **Merging and conflicts between units are yours.** The trial merge is against your current commit only, not between units.
- **A trial merge needs Git 2.38 or later.** Older Git shows "Not computed".
- **No clean-up of worktrees with no record.** None can arise through the app, because records outlive worktrees. If the database is deleted by hand, use `git worktree list` and `git worktree remove`.
- **If Mission Control dies mid-run**, the run is marked Failed at the next start and its worktrees stay until you remove them from the run.
- **The retry limit is counted per mission**, so two units failing the same test command share one count.
- Carried over unchanged: the Phase 5 limits in `HANDOFF_PHASE5.md`; two moderate audit warnings through `@anthropic-ai/sdk`; the README's "What works today" table still describes Phase 1; the analysis cost estimate undercounts input.
- Your live database is at schema version 2 until the app is next started; it will then move to version 7.

## Screenshots
`evidence/screenshots/phase6/`: the run plan, a completed run, Mission Monitor with a run in progress and stopped, and a phone-sized view. Earlier sets are untouched.

## Changed files
```
New:       server/worktrees.ts  server/runs.ts  src/pages/Runs.tsx
           tests/unit/phase6.test.ts  tests/e2e/phase6.spec.ts  scripts/real-run-check.ts
           HANDOFF_PHASE6.md  evidence/screenshots/phase6/  evidence/real/phase6-run-check-*.json
Changed:   server/app.ts  db.ts  history.ts  hooks.ts  install.ts  policy.ts  sessions.ts
           shared/features.ts  schemas.ts
           src/pages/Sessions.tsx  MissionMonitor.tsx  src/styles.css
           tests/fixtures/fake-claude.mjs  tests/e2e/flow.spec.ts  phase5.spec.ts  playwright.config.ts
           CLAUDE.md  README.md  package.json (version 0.6.0)  evidence/test-runs.jsonl  evidence/logs/
```

## How to verify
Prefix with `export PATH="$HOME/.local/node/bin:$PATH"`:
`npx tsc --noEmit` · `npx vitest run` · `node tests/restart-check.mjs` · `npx vite build && npx playwright test`

Expected: 106 unit tests pass; 90 browser tests pass and 33 are skipped by design.

## What is next
Nothing is queued. The roadmap's six phases are complete. Open decisions for you:
- **Push** this commit to GitHub, or not.
- Whether to spend more to see the spending-limit stop with the real program (a longer Sonnet task would reach $0.05).
- Whether the README table should be rewritten to describe the app as it now is.
