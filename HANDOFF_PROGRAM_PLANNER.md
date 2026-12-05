# Handoff: Program map and workflow planner

- Written: 2026-12-04. Request: make Ultron understand connected programs, plan improvements visually, and coordinate scoped agent missions (inventory, editable sheets, workflow planner, Bot Farm integration, one central screen).
- **Not committed, not pushed, not deployed.** All changes are in the working tree of `Desktop/Ultron United` on `main`, on top of `8b82ede` and the uncommitted Phase 7.2 files.
- One feature, not phased. No new dependency, framework or database: one SQLite migration (number 8) in the existing file.
- It is in the **local app** (`src/`, `server/`). The cloud app (`cloud/`) is unchanged; see "Bot Farm" below.

> **Superseded in part (2026-12-05), see `HANDOFF_SCREEN_MAP.md`.** The program map now opens on **Screens**: the program as the pictures of its screens, with pins. Orbs, Tree and Flow below are still there, one button away (`#/program/orbs`). The Lodestar demonstration below ran on `Lodestar Prod`, a copy last committed 19 Nov 2026, which is **not** the current version; the current one is Phase 42, `Lodestar-Worktrees/lodestar-equipment`.

## How to open it
Core inspector ▸ **More ▸ Program map and planner**, or the **Go to** menu ▸ **Program**, or ⌘K ▸ "Program map", or `#/program`. A project must be selected in the header. Opening it checks the repository for changes (one stat call per unchanged file).

## What you get, against the brief

| Brief | What exists |
| --- | --- |
| 1. Scan connected repositories | `server/program.ts`. Reads tracked and untracked (non-ignored) `.ts .tsx .js .jsx .mjs .cjs` files into **modules** (folders, two levels at most), **functions** (exports), **screens** (files with labelled controls or UI folders), **services** (route tables and server folders), with imports, routes, controls and each file's own opening comment. Nothing is executed or written. |
| Refresh on change, not rescan | Each file keeps a fingerprint (size and modification time). A refresh reads only files whose fingerprint differs and rebuilds just their nodes and the modules. Measured on this repo: 106 files, first scan 143 ms, repeat 89 ms, **0 files read**. On Lodestar: 296 files, 183 ms, repeat 88 ms, 0 read. A verified node whose source changes drops back to `untested`, with the reason on its sheet. |
| Orbs, trees, flowcharts | Three views of one model behind a toolbar above the stage. **Orbs**: Ultron's own orb, with the project at the core and the 24 most-connected modules around it; links are real imports and say so. **Tree**: project, modules, what is inside the open module. **Flow**: a module's imports on the left and importers on the right; or, for a proposal, its workflow in columns by step. |
| Searchable inventory, files, issues, status | Left panel: search over names, files, controls and your own words; filters by kind and status; paged; ticks. Status is `verified`, `untested` or `planned`, never blurred. Known-bug records that name a node's file appear on its sheet, labelled as records. |
| 2. Editable sheets | Click anything: purpose (the source's own words shown beside yours), desired change, priority, known issues, improvements, files, controls or routes, imports from, used by, targeted tests. You can add planned items that do not exist. Proposed changes live on the proposal, not on the program. |
| Add, remove, replace, consolidate | **Propose change** on a sheet, **New proposal** in the overview, or tick several items first. Five kinds: add, remove, replace, consolidate, improve. A proposal changes no node, file or mission. |
| 3. Analyse and recommend | `recommend` in `server/planner.ts`. Fixed rules, no model: same export in several files, files whose names differ only by "old" or "copy", import cycles between modules, a lower layer importing an upper one, very large files, a crowded screen, the same control on three screens, one endpoint requested from three files, files nothing imports. Each is a **candidate** with its rule and evidence, tagged Mission Control. Ticking items narrows it to them. |
| Implementation flowchart | One click builds an editable workflow: tasks with files and "waits for", protected behaviour, what must not be done, the project's own test command with the test files that import or share a name with the target, and acceptance criteria. Every part is editable; a circle of waits is refused. |
| Recommended subagents, scope | The team is the **existing factory's** (`buildTeam`) run on an in-memory copy of the mission, with the smallest resource profile that holds the specialists. The tray and the Team step split it into who does the work and who reviews. Tasks no template covers go to the main session and say so. |
| Concise prompt and handoff | Approve step: a prompt of about 50 lines (scope, tasks with who and order, tests, done when, rules), copyable. Approving also writes a handoff through the existing handoff code. |
| 4. Bot Farm | See below. |
| Require approval before edits | Approving needs a ticked box and `{approved:true}`. It creates **one mission and one handoff and starts nothing**. Launching a session or run stays on the mission's own controls, each with its own confirmation. |
| Update the inventory after verified changes | **Check the outcome** on an approved proposal. It reads stored records only: a run or session for the mission ended Completed, a passing test run recorded since approval, and the listed files really changed in the project's own folder (work on a run's branch is not in the program until you merge it). Only then are the touched nodes marked verified, with that evidence. Otherwise it says what is missing and changes nothing. Entering the Program view and the end of any run or session also refresh the scan. |
| 5. One screen | Centre: the orb and its three views. Left: connected programs (a selector) and the inventory, collapsible. Right: the one inspector (sheets, proposals, recommendations). Bottom: the agent tray, where the composer sits on other views. No new page, navigation bar or second orb; the document never scrolls (checked at seven viewports). On a phone the orb is a backdrop, the inventory a drawer, and the tray one row. |

## Demonstration on a real repository
`node scripts/program-demo.mjs` drives the interface, start to finish, on `~/Desktop/Codestar/Lodestar Prod`, with its own throwaway server and database. It registers the repository read-only and checks that `git status` and HEAD are identical afterwards (they were). Screenshots: `evidence/screenshots/program/` (`01` to `11`, with `05` now the external CamPlot sheet; also `exchange-handoff.md`; `10` and `11` are 390×844), plus `prompt.md` and `handoff.md` it produced.

1. **Inspect**: 296 source files, 37 modules, 26 screens, 6 services, 1,044 functions. The Z.E.N. workspace's sheet shows its own comment ("The Z.E.N. workspace: the same conversation as the dock…"); the demo edits its desired change, priority and issues (`02`).
2. **Visualise**: the orb (`01`), the tree open at `core/studio` (`03`), and its import flowchart (`04`).
3. **Propose**: CamPlot, recorded as an **external program** (`05`): a website Mission Control cannot scan, with its address and five interfaces taken from its public pages, all marked **assumed**. Then ticks `analysis.js#toMarks`, `shots.js#fromScene`, CamPlot and the Z.E.N. screen, and a **connect** proposal.
4. **Workflow** (`06`): 7 tasks. First, write the exchange contract (and what is still unconfirmed). Then an exporter and an importer that previews before applying, both after the contract; three tasks connect them to `toMarks`, `fromScene` and the Z.E.N. screen; last, tests with a round trip on a real exported sample, in `tests/core/` in that project's own style, run by `npm run test:core`. Boxes in one column can run together.
5. **Agents** (`07`): Frontend Implementer (the screen), Test Writer, the main session for the plain-module tasks, and the permanent Project Manager, Regression Controller, UI/UX Director and Scope Controller as reviewers. Marked recommended.
6. **Handoff** (`08`, `09`; the Team step also warns that t5, the test task, lists no files, because no existing Lodestar test imports these functions: you would name the test file): the 49-line prompt and, after approval, the mission, its handoff, "Assigned" agents all "Not started", and an outcome check that says no completed run and no passing test is recorded, so nothing is marked verified.

**CamPlot.** CamPlot is a separate website (`https://camplot.studio/app`, behind a login), not code in either Lodestar repository. I read its two public pages only; I did not sign in, and nothing about its file formats is confirmed (the page text mentions PDF and JPEG export, a `.camplot` project file and PDF or CSV inventory import). The earlier version of this demo modelled it as a planned module, which was wrong. The connector layer is not built in Ultron or in Lodestar: Ultron wrote `HANDOFF_LODESTAR_CAMPLOT_CONNECTOR.md`, for you to add to Lodestar's own Claude Code session (below). The empty clone `~/Documents/GitHub/lodestar` has no commits and was not used.

## Exchange with other programs (added after the first handoff)
Ultron can now record **another program** (kind *External program*): its address, what it is for, and what it takes in and gives out (`receive | format | note | assumed or verified`, from its side). It is never scanned, opened or signed in to, and an interface is `verified` only when you say so after a real exported file was read and the written one imported back there.

A **connect** proposal needs one external program and at least one item in this one. Its workflow starts with the exchange contract, then an exporter (for what the other program takes in) and an importer with a preview (for what it gives out), then the connections and a round-trip test. New file names and the test file's place are taken from the project's own layout, and so is the test script (`test:core` in Lodestar, not the bundle build). **Exchange handoff** on the Approve step (`GET /api/proposals/:id/exchange.md`) writes a handoff for the **other project's** Claude Code session: the contract with every assumed row marked, what is unknown and must be settled from a real file first, safety rules for anything received (untrusted, validated, previewed, never executed, no credentials, original kept with a hash), tasks, scope, tests and done-when. It writes nothing into that project.

**`HANDOFF_LODESTAR_CAMPLOT_CONNECTOR.md`** is that handoff for Lodestar and CamPlot, generated on the real repository (commit `4cfa07b`). The connector layer itself is yours to add there. Other changes in this pass: a new test task now always names a file to write (before, it could list none), and the planner chooses the test script by the folder of the tests it touches.

## Bot Farm: what it is here
"Bot Farm" is the name of the **cloud** app's agent page (`cloud/`, browser storage, nothing runs). The **local** app has the infrastructure the brief describes (agent definitions, the factory, hooks, sessions, orchestrated runs), so the planner is connected to that. The cloud app was not touched and nothing was added to it. If you meant the cloud page, that is a separate change.

- Recommend the smallest team: the factory's rules and the smallest profile that holds the specialists, shown as Recommended.
- Responsibilities, files, completion: on the workflow tasks, in the prompt, and in the mission's own agent files.
- Sequential and parallel: workflow columns. A task waits for what it names, for an earlier task that edits the same files, and for an earlier task given to the same agent (one agent is one session). This matches the orchestrator's own rule that units with overlapping files never run together.
- Monitor execution: Assigned shows the run's or session's stored status per agent, the cost Claude Code reported (never estimated), edits blocked outside scope, and failed test runs, all from stored records. With no enforcement installed it says so, because then nothing is being recorded.
- Update the inventory after verified changes: the outcome check above.

## Tests
Recorded in `evidence/test-runs.jsonl`, runs 123 to 146; logs in `evidence/logs/`.

| What | Result |
| --- | --- |
| `tests/unit/program.test.ts`: scan, incremental refresh (0 files read when nothing changed, exactly 1 when one did), sheets survive a refresh, verified drops on change, recommendations, proposals change nothing, workflow, team, approval gate, locked after approval, outcome rule; repository hashed before and after | 23 passed (5 new for external programs, connections and the exchange handoff) |
| `tests/unit/program-view.test.ts`: orb layout (deterministic, no two modules closer than a 44px target), flow layers, workflow columns, search | 7 passed |
| Whole unit suite (migration and `app.ts` touch everything) | 140 passed, 10 files (run 145) |
| `npx tsc --noEmit` | passed |
| `tests/e2e/program.spec.ts`: one orb and one inspector through every view, old addresses, sheet edit, fingerprint refresh ("1 read, 4 reused"), propose → workflow → team → approve with nothing started, no document scroll at seven viewports | 5 passed (run 134) |
| e2e chain `flow`, `orb`, `history`, `sessions`, `runs`, `workspace`, then `program` (run 133) | **56 passed, 1 failed, 1 not run.** The failure was a selector in my own new spec (the team step's two sections are also regions whose names contain "Agents"). Fixed, and the program spec re-run alone: 5 passed. I did not re-run the whole chain after that fix; only my spec and demo script changed since. |
| `scripts/program-demo.mjs` on Lodestar Prod | 16 checks, all passed (run 143), now with CamPlot as an external program and the exchange handoff |
| Typecheck, unit suite, program e2e spec after the exchange upgrade | passed (144), 140 passed (145), 5 passed (146). The wider e2e chain was **not** re-run after this pass; it last passed in run 133, and this pass changed program code, one migration and the new routes only. |

Not run: the three screenshot projects (`desktop`, `mobile`, `landscape`, `reduced-motion`) and `cloud/` tests, because nothing they exercise changed. Not run is not the same as passing.

**Two changes to existing tests, both disclosed:**
1. `tests/e2e/orb.spec.ts`: the "Go to" option count went from 17 to 18, because Program is a new destination. Intended.
2. `tests/e2e/orb.spec.ts`: the team-page read now waits for the first member to render. The address changes before the inspector does; a read in that gap saw no members, then paged past page 1. It was a race already in the test. My change shifted timing enough to lose it (3 failures in 4 runs); the unmodified code passed 3 of 3. With the wait it passed 3 of 3. No expectation was relaxed.

Runs 123, 124, 125 and 133 failed and are in the ledger: 123 used the wrong Node (22; the SQLite module here is built for the default Node 26), 124 and 125 were wrong expectations in my own new test plus two real bugs it found (a zod default that reset a proposal's targets on every patch, and a route-table regex that stopped at the first escaped slash). Both bugs are fixed. 133 is the selector above.

## What is not verified, and limits
- **No real agent was run.** Nothing here started Claude Code. The outcome rule is tested with stored records inserted into the database (a Completed session and a passing test run, as the supervisor and hooks would write them), not with a live run. The end-to-end path "approve, launch, run, merge, verify" has not been exercised on a real repository.
- **Monitoring is only what existing hooks record.** Scope expansion is "edits blocked outside the listed files" and failed tests are recorded test runs, both only where enforcement is installed. "Unnecessary work" is not detected beyond those blocks. The tray says when enforcement is absent.
- **The scan reads patterns, not meaning.** JS and TS only. Controls built from computed text, routes registered another way, and calls through aliases are not seen; the sheet says so. Function-to-function dependencies are not tracked: dependencies are between modules, and between a node's files and the files they import. Test links are by import or by name match, and labelled which.
- **Analysis is rules, with no model.** It finds duplicates, cycles, layering, size, crowded screens and repeated requests. It cannot judge an inefficient workflow in general; "repeated request" is the only workflow rule. On big repositories rules are noisy (Lodestar yields many "same export" candidates), so the top 8 per kind are shown and the rest are counted.
- **Workflows are templates.** They name real files from the model and wording the factory's templates recognise (screen, server, tests). For plain-module logic no template matches, so those tasks go to the main session. That is the factory's rule, not a planner decision. The team can still include four reviewers for a five-task change; that is also the factory's rule.
- The orb shows the 24 most-connected modules (plus any you tick, open or propose against); the rest are in the inventory and the tree, with a "+N more modules" button.
- On a phone (stage too small for 44px targets) the orb is a backdrop, as it already was; modules are reached through the inventory and the tree. In phone landscape the tray is a one-row strip.
- Not tested: real phones, on-screen keyboards, screen readers, 200% zoom. Orb motion was off in the demo screenshots; the existing motion setting and reduced-motion handling apply as before.
- Lodestar's own tests were not run, and nothing was run in it.
- A node's name and files come from the source; renaming a function creates a new node and keeps the old sheet as "not found in the source".
- The `.git`-level rules in `CLAUDE.md` still hold: the planner writes only to Mission Control's own database.

## Changed files
```
New:      server/program.ts  server/planner.ts  src/program/ (model, useProgram, Stage, Inventory, Sheet, Overview, Proposal, Tray)
          tests/unit/program.test.ts  tests/unit/program-view.test.ts  tests/e2e/program.spec.ts
          scripts/program-demo.mjs  HANDOFF_PROGRAM_PLANNER.md
          evidence/screenshots/program/  evidence/logs/123 to 146
Changed:  shared/schemas.ts (program types)  shared/features.ts (9 ledger entries, module "Program map")  server/db.ts (migration 8)
          server/app.ts (15 routes)  server/inventory.ts (exported the import helpers; scan unchanged)
          src/App.tsx  src/route.ts  src/workspace.tsx  src/styles.css  src/panels/CorePanel.tsx
          src/orb/Orb.tsx (optional badges, describe)  src/orb/OrbCanvas.tsx (optional markers)
          playwright.config.ts (one project)  tests/e2e/orb.spec.ts (two changes above)  CLAUDE.md (program rules)
          evidence/test-runs.jsonl
```
`src/orb/topology.ts` and the `cloud/` files in your working tree are the Phase 7.2 changes, not part of this.

## How to verify
```sh
npx tsc --noEmit
npx vitest run                                   # 140 pass
npx vite build && E2E_PORT=4474 npx playwright test --project=program   # the chain through the program spec
node scripts/program-demo.mjs [repo]            # Lodestar walk-through by default; pass another repository path to use it
```

## Open decisions for you
- Commit and push: not done.
- Hand `HANDOFF_LODESTAR_CAMPLOT_CONNECTOR.md` to a Claude Code session in Lodestar. It will ask you for a real CamPlot export before it writes code.
- Whether "Bot Farm" meant the cloud page. If so, say so and I will scope that separately.
- A real exported CamPlot file (a `.camplot` project, and any PDF or CSV it produces). Until Lodestar's session has one, every interface stays assumed, and the handoff says not to code from the website.
- Whether to keep `scripts/program-demo.mjs` and its screenshots in the repository, or only the screenshots.
