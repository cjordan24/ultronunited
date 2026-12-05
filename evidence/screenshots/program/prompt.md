# Connect toMarks, fromScene, CamPlot, zen
**Change:** connect. Send what Z.E.N. Vision found in a reviewed photo to CamPlot as a plot, and read a CamPlot export back into the shot plan.
## Scope
Change only these files:
- `docs/exchange/camplot.md`
- `core/studio/vision/exchange-camplot-export.js`
- `core/studio/vision/exchange-camplot-import.js`
- `core/studio/vision/analysis.js`
- `core/studio/shots.js`
- `app/workspaces/zen.js`
- `tests/core/camplot.test.cjs`
Do not:
- Any file not listed in a task
- Adding a dependency, framework or build step
Keep working:
- What core/studio/index.js does today, since it uses toMarks, fromScene, zen
- What core/studio/vision/provider.js does today, since it uses toMarks, fromScene, zen
- What core/studio/vision/store.js does today, since it uses toMarks, fromScene, zen
- What core/actions/families/network.js does today, since it uses toMarks, fromScene, zen
- What app/shell/app.js does today, since it uses toMarks, fromScene, zen
## Tasks, in order
1. **t1** Write the exchange contract for CamPlot: each format, which way it goes, the checks on anything received, and what is still unconfirmed
   - Who: the main session (no specialist covers it)
   - Files: `docs/exchange/camplot.md`
   - Can start at once
2. **t2** Add the exporter that writes toMarks, fromScene, zen in the formats CamPlot accepts
   - Who: the main session (no specialist covers it)
   - Files: `core/studio/vision/exchange-camplot-export.js`
   - After: t1
3. **t3** Add the importer that reads files exported from CamPlot, checks them, and shows a preview before anything is applied
   - Who: the main session (no specialist covers it)
   - Files: `core/studio/vision/exchange-camplot-import.js`
   - After: t1
4. **t4** Connect the exchange with CamPlot to function toMarks in core/studio/vision/analysis.js
   - Who: the main session (no specialist covers it)
   - Files: `core/studio/vision/analysis.js`
   - After: t2
5. **t5** Connect the exchange with CamPlot to function fromScene in core/studio/shots.js
   - Who: the main session (no specialist covers it)
   - Files: `core/studio/shots.js`
   - After: t2
6. **t6** Connect the exchange with CamPlot to screen zen in app/workspaces/zen.js
   - Who: `frontend-implementer-1e60ee18` (Frontend Implementer)
   - Files: `app/workspaces/zen.js`
   - After: t2
7. **t7** Add tests for the exchange with CamPlot, including a round trip with a real exported sample file
   - Who: `test-writer-1e60ee18` (Test Writer)
   - Files: `tests/core/camplot.test.cjs`
   - After: t2, t3, t4, t5, t6
## Tests
- `npm run test:core`: Covers toMarks, fromScene, zen: tests/core/script-analysis.test.cjs (name matches), tests/core/shots-lighting.test.cjs (name matches), tests/core/catalog-v24-zen.test.cjs (name matches), tests/core/network-zen.test.cjs (name matches).
## Done when
- A file exported from the other program is read, previewed and applied only after the user confirms, with a test that uses a real exported sample
- What this program writes is read back by the other program without loss, shown by importing it there (the user does this step)
- The exchange contract file states every format, direction and check, and marks what is not yet confirmed
- `npm run test:core` exits with status 0 and the run is recorded
- Only the files listed in the tasks changed
## How to work
- Stay inside the files above. If something else needs to change, stop and say so.
- Team: `project-manager`, `regression-controller`, `ui-ux-director`, `scope-controller`, `test-writer-1e60ee18`, `frontend-implementer-1e60ee18`. Create no other subagent.
- Do not merge, push or deploy. Report what changed, each test command with its exit status, and anything left undone.
