# Handoff: Screen map

- Written: 2026-12-05. Request: Ultron should show the program **as it looks on screen**, not copy what GitHub already shows, and the current version is Phase 42 of Lodestar.
- **Not committed, not pushed, not deployed.** Working tree of `Desktop/Ultron United` on `main`, on top of `cc7e484`. The running app on port 4317 is the old build until it is restarted.
- Local app only (`src/`, `server/`). The cloud app on Vercel is unchanged: it cannot read a local folder, so it cannot show this.
- One new SQLite migration (10, one column). No new dependency, framework or store.

## What it is now

**Program map ▸ Screens** is the first thing `#/program` opens. The centre shows a picture of one screen of the connected program, with the commit it was taken at and Git's count of what changed in the code since. The old code views (Orbs, Tree, Flow) are one button away; they are no longer the front door.

The way from a picture to a change is the strip of six steps above the picture. The current step is marked, and each step is done only by something stored:

| Step | Done when | Where |
| --- | --- | --- |
| 1 Capture | a capture file or any picture exists in the project's screenshot folder | **Capture handoff** (right panel) |
| 2 Collect | every picture in the folder is copied into Mission Control | **Collect pictures** |
| 3 Pin | at least one pin exists | drag on the picture after **Draw a pin** |
| 4 Propose | a pin is part of an open proposal | the pin's sheet ▸ **Propose change** |
| 5 Approve | a proposal was approved (one mission, one handoff, nothing started) | the proposal's Approve step |
| 6 Launch | the proposal is implemented | the mission's own controls, with their confirmations |

## How to use it on Lodestar

1. Open Mission Control, choose the project **Lodestar** at **`~/Desktop/Codestar/Lodestar-Worktrees/lodestar-equipment`** (Phase 42, `phase-42-galaxy-hub`). Repository path means that folder: a local Git folder, not GitHub.
2. Open `#/program` (More ▸ Program map and planner). It names the folder for pictures (default `audits/screens`); **Use this folder**.
3. **Capture handoff** downloads a Markdown brief. Give it to a Claude Code session working in that folder. It adds `scripts/capture-screens.mjs` (Lodestar already depends on Playwright 1.65.1), saves a picture of each screen at 1440×900 and 390×844 into the folder, and writes `screens.json` with the commit, the branch and any screen it skipped. A copy written for Lodestar is `HANDOFF_LODESTAR_SCREEN_CAPTURE.md`.
4. **Collect pictures.** The commit field is filled from the capture file and shown; collecting records what is in it. Delete it to record none.
5. Pick a screen, **Draw a pin** over a part of it. Name it, say what you want changed, choose the files behind it from the candidates (each shows the words that matched), **Save sheet**.
6. **Propose change ▸ Improve this**, then build the workflow, look at the team, and **Review and approve**. The Claude Code prompt now has an **On screen** section: the screen, the place on it (in percent), the picture file to look at, the change in your words, and the command that makes the pictures again.
7. After a change lands, have the session run the capture command again and **Collect**. **Changes since the baseline** overlays a computed difference, labelled as computed.

## Demonstration on the real Phase 42 copy

`node scripts/screens-demo.mjs` (own server, throwaway database, the Lodestar folder only read). Run 152: **22 of 22 checks pass**. It collected Lodestar's own Phase 42 pictures from `audits/phase42/screenshots/after` (11 screens, made by its session at the time), selected `42-11-vision-camplot-desktop`, dragged a pin over the **Export to CamPlot** button, wrote the change "add an Import from CamPlot button beside Export", added the top candidate file the source offered, and produced the prompt. It checked that the repository's HEAD (`d067fea`) and `git status` were identical before and after, that no mission was approved, and that the document never scrolls at 1440×900, 1024×700 and a phone.

Screenshots: `evidence/screenshots/screens/` (`01-first-run`, `02-screen-collected`, `03-pin-sheet`, `04-workflow`, `05-handoff`, `06-small-window`, `07-phone`), and the prompt and capture brief it produced (`prompt.md`, `capture-handoff.md`, `results.json`).

## Tests

| Run | What | Result |
| --- | --- | --- |
| 149 | `npm run typecheck` | pass |
| 150 | `npm test` (11 files) | **153 pass**, 13 of them new (`tests/unit/screens.test.ts` 11, `program-view.test.ts` 2) |
| 151 | `npm run test:e2e` (the whole chain, with `tests/e2e/screens.spec.ts`, 6 tests, added after `program`) | **109 pass**, 27 skipped |
| 152 | `scripts/screens-demo.mjs` | 22 of 22 |

What the new tests cover: the capture file is read and shown as stated, including a malformed one, a wrong shape and a link (never followed); reading writes nothing to the repository (hash of every file, `.git` included); collecting records a commit only when the user's field states one; Git's count of commits and changed files; a pin is untested, the user's, and survives a refresh; a region outside the picture is refused; file candidates exclude tests and records; the handoff names the picture, the place and the capture command; dragging and keyboard (Enter) both make a pin; the document does not scroll at seven viewport sizes.

Failures along the way (not recorded as runs, because I ran the new unit file directly while writing it): untracked files were counted as one folder; the capture handoff listed no candidates before the first scan; a demo selector broke when a renamed pin renamed its own sheet. All three were mine and are fixed. Candidate ranking was also changed after the first real run: files under `audits/`, `docs/` and the like were ranking above the real source.

## Changes to existing behaviour you should know about

- `#/program` with no view now means **Screens**. `#/program/orbs` is the old default. I changed `tests/e2e/program.spec.ts` (three addresses and one assertion) and the old demo script to say `orbs` explicitly.
- A connection (exchange with another program) now **extends files already named for that program** instead of planning a second exporter. Phase 42 already has `src/studio/vision/camplot-export.js`, `camplot-files.js` and `src/workspaces/camplot-export-ui.js` (export only, "not yet tried in CamPlot"). The old Lodestar connector handoff would have had a session write a new exporter. It is regenerated against Phase 42: `HANDOFF_LODESTAR_CAMPLOT_CONNECTOR.md` (t1 contract, t2 and t3 extend those three files, with a real CamPlot export still required first).

## What is not verified, and limits

- **No session has made the pictures yet.** `HANDOFF_LODESTAR_SCREEN_CAPTURE.md` has not been given to a Lodestar session, so `scripts/capture-screens.mjs` does not exist and a capture file has not been read from a real run. The demo used pictures Lodestar's Phase 42 session saved earlier; no commit is stated for them, so the age shows "Age unknown" (the honest state), not "current".
- **Freshness is Git's count, not a comparison of looks.** It says "N commits, M files changed since <commit>". It cannot say a screen looks different or the same.
- **A pin is a place on a picture, not an element.** If a later capture lays the screen out differently, the pin stays where it was drawn. Candidate files are word matches against labels found by pattern in the source, shown with their reason. They are suggestions you check, and a button built from computed text is not seen.
- **Mission Control makes no picture.** If Lodestar needs a sign-in, hover state or dialog that the capture script cannot reach, that screen is skipped and listed as skipped.
- On a phone in portrait the picture is small (about a quarter of the height). In phone landscape the step strip and freshness are hidden to give the picture room; the right panel still shows them.
- Not tested: real phones, screen readers, 200% zoom. Pin drawing by touch was not tried; the keyboard path and the numeric fields work.
- The Vercel app has none of this.

## Changed files

```
New:      server/screens.ts  src/program/Screens.tsx  tests/unit/screens.test.ts  tests/e2e/screens.spec.ts
          scripts/screens-demo.mjs  HANDOFF_SCREEN_MAP.md  HANDOFF_LODESTAR_SCREEN_CAPTURE.md
          evidence/screenshots/screens/  evidence/logs/149 to 152
Changed:  shared/schemas.ts (Region, ScreenManifest, ScreensView, node region)  shared/features.ts (3 ledger entries)
          server/db.ts (migration 10)  server/program.ts (region, pins, fileCandidates)  server/planner.ts (On screen section, pin wording, extend existing exchange files)
          server/screenshots.ts (pending)  server/app.ts (3 routes)
          src/route.ts (default view)  src/App.tsx  src/program/{Stage,Sheet,Inventory,model,useProgram}.ts(x)  src/styles.css
          playwright.config.ts (project "screens")  tests/e2e/program.spec.ts  tests/unit/program-view.test.ts  scripts/program-demo.mjs
          CLAUDE.md  HANDOFF_PROGRAM_PLANNER.md (superseded note)  HANDOFF_LODESTAR_CAMPLOT_CONNECTOR.md (regenerated)
          evidence/test-runs.jsonl  evidence/screenshots/program/e2e-*
```

## How to verify

```sh
npx tsc --noEmit
npx vitest run                                   # 153 pass
npx vite build && E2E_PORT=4431 npx playwright test --project=screens --no-deps   # the screens spec alone
node scripts/screens-demo.mjs                    # Lodestar Phase 42, read only; pass another repo, folder and screen to use it elsewhere
```

## Open decisions for you

- Give `HANDOFF_LODESTAR_SCREEN_CAPTURE.md` to a Claude Code session in the Phase 42 folder. Until then the screens are whatever Phase 42's own audits saved.
- Commit and push: not done. Restart the app (`npm start`) to see it; the one on 4317 is the old build.
- Remove the **Lodestar Prod** registration if it exists in your app: it is the 19 Nov copy.
- Whether you want a Vercel version. It would have to work from pictures committed to GitHub, which is a different feature.
