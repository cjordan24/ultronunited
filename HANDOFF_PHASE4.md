# Handoff for Phase 4 (Historian and Visual Documentation)

- Date: 2026-12-03
- Repository: https://github.com/cjordan24/ultronunited (branch `main`), checked out at `~/Desktop/ultron united/ultronunited`. Committed locally, **not pushed**, not deployed.
- Environment: macOS, Node 22.12.0 at `~/.local/node/bin`. No `ANTHROPIC_API_KEY` on this machine; Phase 4 makes no model call, so none was needed.
- Instruction received: "Build, all recommended": Phase 4 approved with my recommendation on all seven decisions in `HANDOFF_FOR_PHASE4.md`.

## Your seven decisions, as built
| # | Decision | What was built |
| --- | --- | --- |
| 1 | How screenshots get in | Mission Control only collects PNG files a session already saved in a folder you name per project. It never launches the project. |
| 2 | Where baselines are kept | Copied into `data/screenshots/<project>/`, named by the hash of their bytes. Limits: 15 MB per file, 500 MB per project, 500 files per collection. The managed repository is not written to. |
| 3 | Pixel-comparison library | `pixelmatch` 8 and `pngjs` 7 added (plus `@types/pngjs` for development). |
| 4 | How much Git history is stored | Read on demand; stored per commit: identifier, date, author name, subject, changed-file list, for the latest 500 commits. Diffs are read when opened and never stored. |
| 5 | Who writes records | You do. A deterministic import offers candidates from handoff files; nothing is a record until you add it. No model drafting. |
| 6 | Duplicate and obsolete detection | Three fixed signals, always shown as candidates with their evidence. |
| 7 | Pre-filling final handoffs | Yes: test results and unresolved failures start from stored hook records, each line marked "(from a hook record)". |

## What Phase 4 does

### Git history (`server/history.ts`, History workspace)
- **Read Git history** runs one read-only `git log` with rename detection and stores the metadata. Nothing is shown until you press it.
- Each commit shows its identifier, author name, date, tags and changed files. A moved file is shown as "Renamed old → new". The author's e-mail address is not read.
- **Read the diff** of a commit fetches it from Git at that moment (200,000 characters at most) and does not keep it.
- **Compare two commits or releases:** changed files with lines added and removed, the number of commits between, and the missions whose accepted relevant files are touched. Tags are offered as defaults, newest release first.
- Safety: `execFile` with fixed arguments, a 10-second timeout and an output limit; pager, external diff programs, text conversion and the file-system monitor are switched off; a ref you type is pattern-checked and then resolved to a hash by Git before use.

### Decisions, known bugs, failed approaches (History workspace)
- Three record kinds per project. Each shows what it rests on (a commit, a handoff, or "No commit or handoff recorded"), who entered it and when.
- A commit basis is checked against the repository and stored as the full identifier. One that does not exist is refused.
- **Find candidates in handoff files** reads tracked Markdown files with "handoff" in the name (30 files, 500 KB each at most) and final handoffs written in Mission Control. A bullet under a heading that mentions decisions, known bugs or limitations, or failed approaches or defects becomes a candidate of that kind.

### Feature inventory (Projects workspace)
- A list you maintain: name, kind, location, note.
- **Scan for candidates** reads tracked source files as text (1,500 files, 300 KB each at most) and suggests package scripts, exported components and pages, and route declarations in common forms.
- Duplicate candidates: the same exported name in two files; file names that match once case, separators and suffixes such as "old" or "copy" are ignored.
- Obsolete candidates: source files that no scanned file imports and that `package.json` and HTML pages do not name.

### Screenshots (History workspace, folder set under Projects)
- **Screenshot folder** is a new field under Project knowledge. It must be inside the repository; symbolic links are refused.
- **Collect** copies new or changed PNG files. A file whose bytes match the latest capture of that screen adds nothing.
- A capture is tied to a commit only if you type one when collecting. Otherwise it is labelled "No commit recorded".
- The first capture of a screen is its baseline; after that only **Set as baseline** moves it.
- **Compare with baseline** shows both images, whether they are identical, the number of changed pixels and the changed region. The difference image is computed on request, not stored, and captioned "This is not a screenshot."
- Galleries: the **Show** selector filters by commit, by mission, or by "No commit recorded".
- Image size shown is the PNG's own pixel size. The browser viewport is not recorded, because a file does not say what it was.

### Elsewhere
- The orb's Memory field shows counts of commits read, records and screenshots for the selected project.
- Feature ledger: the four Phase 4 items are marked implemented, plus one new line for the handoff pre-fill. "Final handoffs populated from recorded execution evidence" stays planned for Phase 5.
- Agents: one line added to the Project Historian and one to the Visual Documentation Agent. These apply to new databases and to "Reset"; your existing agent definitions are not overwritten.

## Verification
Prefix with `export PATH="$HOME/.local/node/bin:$PATH"`:
`npx tsc --noEmit` · `npx vitest run` · `node tests/restart-check.mjs` · `npx vite build && npx playwright test`

| Run | What | Exit | Result |
| --- | --- | --- | --- |
| 59 | Phase 4 unit tests | 0 | 17 passed |
| 60 | All unit tests | 0 | 78 passed: 19 Phase 1, 17 Phase 2, 6 layout, 19 Phase 3, 17 Phase 4 |
| 61 | Restart check | 0 | Passed |
| 62 | Full browser suite | 1 | 26 passed, 1 failed, 84 not run. **Real defect:** two tags made in the same second came back in an unstable order, so the comparison defaulted to the wrong release |
| 63 | Full browser suite | 0 | 78 passed, 33 skipped by design |
| 64 | Flow, orb and Phase 4 browser tests | 0 | 31 passed |

- Typecheck is clean.
- Run 64 followed a change to one screenshot file name in the Phase 4 browser test (it collided with an existing capture). The four screenshot projects were not rerun after that rename; nothing they load changed.
- The fix for run 62 orders tags by where their commit sits in the history read. No unit test pins that ordering; the browser test covers it.

### Acceptance criteria
| Criterion | Result | Evidence |
| --- | --- | --- |
| Every history statement cites its commit; reading leaves the repository byte-identical | Met | Unit tests hash every file including `.git` before and after reading, comparing, scanning and collecting |
| A rename is reported as a rename | Met | Unit and browser tests, in the commit list and in the comparison |
| Differing screenshots are reported different with the region; identical ones identical; nothing generated is presented as a screenshot | Met | Unit test: 48 changed pixels and the exact region; browser test: 2,400 of 64,000 pixels and the region, with the caption |
| A screenshot with no recorded commit is labelled as such | Met | Unit and browser tests |
| Duplicate and obsolete results are labelled candidates and name the evidence | Met | Unit and browser tests |
| No model call without an explicit action showing its cost | Met | Phase 4 has no model call |
| All existing tests pass, none weakened | Met | Runs 60 and 63. No existing test file was changed |

## Screenshots
`evidence/screenshots/phase4/`: the full set retaken, plus `desktop-history-sample-full.png`, `desktop-screenshot-comparison.png` and `desktop-projects-inventory-full.png`. Earlier sets are untouched.

## Limitations
- **Tests use synthetic PNG files** written by the test, standing in for files a session saved. No real Claude Code session was run in this phase, and the Visual Documentation Agent has not been seen saving into the folder.
- **Comparison has no tolerance.** One differing pixel makes two captures "Different". Anti-aliasing or font rendering differences between machines will show as changes.
- **PNG only.** JPEG and other formats are listed as skipped.
- **A capture's commit is whatever you type.** It is checked to exist, not checked to be what was on screen.
- **History is a snapshot.** New commits appear after "Read again". Merge commits list no files. Only the current branch's latest 500 commits are read.
- **A commit subject containing the control characters used as separators** is dropped from the list rather than shown.
- **Inventory scan covers JavaScript and TypeScript only.** Imports through path aliases or bare package names are not followed, so a file used that way appears as an obsolete candidate. Route detection is by common wording.
- **Handoff candidates are by heading wording.** A decision under a differently named heading is not offered; a bullet under a matching heading is offered even if it is not really a decision.
- **Handoff pre-fill happens once, at creation.** Later test runs are not added to an existing handoff.
- **Deleting a project removes its stored screenshots**; there is no undo.
- **Diffs are shown as text and can contain secrets** that are in the repository's history. They are not stored or logged.
- Carried over unchanged: the cost estimate undercounts input; the cut-off check against the real API has not been run; the Phase 3 limits in `HANDOFF_PHASE3.md`; agent and model limits remain advisory.

## Changed files
```
New:       server/history.ts  server/inventory.ts  server/screenshots.ts
           src/pages/GitHistory.tsx  Records.tsx  Gallery.tsx  Inventory.tsx
           tests/unit/phase4.test.ts  tests/e2e/phase4.spec.ts
           HANDOFF_PHASE4.md  evidence/logs/059…064  evidence/screenshots/phase4/
Modified:  server/app.ts (21 routes, binary responses for images, data folder passed to handlers)
           server/db.ts (migration 5)  server/store.ts  server/agents.ts
           shared/schemas.ts  shared/features.ts (current phase 4)
           src/pages/History.tsx  Projects.tsx  Home.tsx  src/styles.css
           playwright.config.ts (new "history" project between orb and the screenshot projects)
           package.json  package-lock.json  CLAUDE.md  evidence/test-runs.jsonl
```
New dependencies: `pixelmatch`, `pngjs`; development only: `@types/pngjs`. `npm install` reported audit warnings; I did not run `npm audit fix` and have not checked which packages they concern.

## Your live database
- Untouched: still at schema version 2. Every test used a throwaway database.
- The next start applies migrations 3 to 5 (new tables, and two new columns on `projects`; existing rows are unchanged).
- Tried on a read-only copy of the live database: it moved from version 2 to 5, the four projects were listed, and SQLite's integrity check reported ok.

## Outstanding
- **Push to GitHub:** not done; say if you want it. `main` is ahead of `origin/main` by the two earlier commits plus this phase.
- **`HANDOFF_COMBINED.md`** is in the folder, untracked. I left it as it was.
- **Phase 5** (Live Claude Code Supervision): not started; needs approval and its own brief.
- **Deployment:** not requested.
