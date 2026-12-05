# Exchange handoff: Lodestar (Phase 42) and CamPlot

Written by Mission Control for the Claude Code session that works in **Lodestar (Phase 42)** (`/Users/chrisjordan/Desktop/Codestar/Lodestar-Worktrees/lodestar-equipment`). Mission Control wrote nothing into that repository and ran nothing in it. Why: Phase 42 already writes CamPlot files from a reviewed picture (export only, not yet tried in CamPlot). Add the way back: read a file exported from CamPlot, show a preview, apply only after the user confirms.

## What this is

Files go back and forth between Lodestar (Phase 42) and CamPlot. **There is no live connection.** The user exports a file from one program and imports it into the other; this program only writes files for the other to read and reads files the other wrote. Nothing here calls the other program, signs in to it, or stores a credential.

## The other program

### CamPlot
- Where: https://camplot.studio/app
- What it is for (the user's words): Camera plots for film, TV and live events: coverage cones, ground plans, camera reports. A separate website; Mission Control cannot open it.
- Status: **nothing confirmed from a real exported file**

### Exchange contract so far

| Program | Format | Direction | Status | Note |
| --- | --- | --- | --- | --- |
| CamPlot | PDF ground plan | the other takes it in; this program writes it | **assumed** | homepage: ground plans from PDF |
| CamPlot | CSV or PDF inventory | the other takes it in; this program writes it | **assumed** | wording on the app page only |
| CamPlot | .camplot project file | both ways | **assumed** | wording on the app page only |
| CamPlot | PDF export | the other gives it out; this program reads it | **assumed** | wording on the app page only |
| CamPlot | JPEG export | the other gives it out; this program reads it | **assumed** | wording on the app page only |

### Not yet known: do these before writing code

- 5 of the interfaces above are assumed, taken from the program's public pages or from what the user remembers, and not from a file it produced.
- The exact structure, version and encoding of every file above, read from a **real export made by the user** from the other program. Ask the user for one. Do not infer it from the program's website or from this table.
- Whether the other program accepts each file when imported, which only the user can try.

## This program's side

Files already named for CamPlot, found by name: `src/studio/vision/camplot-export.js`, `src/studio/vision/camplot-files.js`, `src/workspaces/camplot-export-ui.js`. Read them first. The exporter and importer tasks below extend them; if one already writes what the other program takes in, say so and change only what is missing.

- ui `camplot-export-ui` in `src/workspaces/camplot-export-ui.js`
- ui `vision` in `src/workspaces/vision.js`. Tests that touch it: `tests/unit/phase31-c-vision.test.cjs`, `tests/unit/phase33-vision-guest.test.cjs`, `tests/unit/phase33-zen-vision-real-run.test.cjs`

## Rules for anything that comes from the other program

- Treat every received file as untrusted data. Never execute it, never render it as HTML, and show its text as text.
- Check size and type first, parse against the contract, drop fields the contract does not name, and refuse a file that does not fit rather than guessing.
- Show a preview of exactly what would change, and apply nothing until the user confirms. Use this project's own preview-then-confirm convention if it has one.
- Keep the received file byte for byte, with where it came from, its name, a hash of it and the time, so any result can be traced to it.
- Never store, ask for or log a password, token or login for the other program. The user does the import and export steps in that program themselves.
- Version the contract. A file with an unknown version is refused with a message that says so.

## Tasks, in order

t1. Write the exchange contract for CamPlot: each format, which way it goes, the checks on anything received, and what is still unconfirmed
   - Files: `docs/exchange/camplot.md`
   - Can start at once
t2. Add the exporter that writes camplot-export-ui, vision in the formats CamPlot accepts
   - Files: `src/studio/vision/camplot-export.js`, `src/studio/vision/camplot-files.js`, `src/workspaces/camplot-export-ui.js`
   - After: t1
t3. Add the importer that reads files exported from CamPlot, checks them, and shows a preview before anything is applied
   - Files: `src/studio/vision/camplot-export.js`, `src/studio/vision/camplot-files.js`, `src/workspaces/camplot-export-ui.js`
   - After: t1, t2
t4. Connect the exchange with CamPlot to screen camplot-export-ui in src/workspaces/camplot-export-ui.js
   - Files: `src/workspaces/camplot-export-ui.js`
   - After: t2, t3
t5. Connect the exchange with CamPlot to screen vision in src/workspaces/vision.js
   - Files: `src/workspaces/vision.js`
   - After: t2, t4
t6. Add tests for the exchange with CamPlot, including a round trip with a real exported sample file
   - Files: `tests/unit/camplot.test.cjs`
   - After: t2, t3, t4, t5

## Scope

Change only:
- `docs/exchange/camplot.md`
- `src/studio/vision/camplot-export.js`
- `src/studio/vision/camplot-files.js`
- `src/workspaces/camplot-export-ui.js`
- `src/workspaces/vision.js`
- `tests/unit/camplot.test.cjs`

Names and places for files that do not exist yet are suggestions taken from this project's own layout. Move them if the project has a better home, and say so in the report.

Do not:
- Any file not listed in a task
- Adding a dependency, framework or build step

Keep working:
- What src/workspaces/image-intake.js does today, since it uses camplot-export-ui, vision
- What src/shell/app.js does today, since it uses camplot-export-ui, vision
- What src/shell/phase42-css.js does today, since it uses camplot-export-ui, vision
- What src/workspaces/galaxy.js does today, since it uses camplot-export-ui, vision
- What src/workspaces/playbook-shell.js does today, since it uses camplot-export-ui, vision

## Tests

- `npm run test:unit`: Covers camplot-export-ui, vision: tests/unit/phase31-c-vision.test.cjs (name matches), tests/unit/phase33-vision-guest.test.cjs (name matches), tests/unit/phase33-zen-vision-real-run.test.cjs (name matches), tests/unit/phase33-zen-vision.test.cjs (name matches).

- A round-trip test that uses a **real exported sample** the user supplies, kept as a fixture. Without one, say the exchange is untested rather than writing a made-up sample and calling it verified.

## Done when

- A file exported from the other program is read, previewed and applied only after the user confirms, with a test that uses a real exported sample
- What this program writes is read back by the other program without loss, shown by importing it there (the user does this step)
- The exchange contract file states every format, direction and check, and marks what is not yet confirmed
- `npm run test:unit` exits with status 0 and the run is recorded
- Only the files listed in the tasks changed

## Working agreements

- Stay inside the files above. Anything else needs the user's say-so.
- Do not merge, push or deploy.
- Finish with: what changed, each test command and its exit status, which interfaces are now confirmed and which are still assumed.

