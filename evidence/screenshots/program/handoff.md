# Initial assignment handoff: Connect toMarks, fromScene, CamPlot, zen: handoff

- Project: Lodestar General (`/Users/chrisjordan/Desktop/Codestar/Lodestar Prod`)
- Repository HEAD at last scan: 4cfa07b on main
- Assignment: Connect toMarks, fromScene, CamPlot, zen (b72b66ba-587f-42ab-9fdb-ad7d269b7ae9)
- Created: 2026-12-05T03:43:35.632Z
- Updated: 2026-12-05T03:43:35.632Z

## Original objectives

Send what Z.E.N. Vision found in a reviewed photo to CamPlot as a plot, and read a CamPlot export back into the shot plan.

- Connect toMarks, fromScene, CamPlot, zen

## Approved scope

- docs/exchange/camplot.md
- core/studio/vision/exchange-camplot-export.js
- core/studio/vision/exchange-camplot-import.js
- core/studio/vision/analysis.js
- core/studio/shots.js
- app/workspaces/zen.js
- tests/core/camplot.test.cjs

## Exclusions and protected functionality

- What core/studio/index.js does today, since it uses toMarks, fromScene, zen
- What core/studio/vision/provider.js does today, since it uses toMarks, fromScene, zen
- What core/studio/vision/store.js does today, since it uses toMarks, fromScene, zen
- What core/actions/families/network.js does today, since it uses toMarks, fromScene, zen
- What app/shell/app.js does today, since it uses toMarks, fromScene, zen

## Planned tasks and agent assignments

- Write the exchange contract for CamPlot: each format, which way it goes, the checks on anything received, and what is still unconfirmed
- Add the exporter that writes toMarks, fromScene, zen in the formats CamPlot accepts
- Add the importer that reads files exported from CamPlot, checks them, and shows a preview before anything is applied
- Connect the exchange with CamPlot to function toMarks in core/studio/vision/analysis.js
- Connect the exchange with CamPlot to function fromScene in core/studio/shots.js
- Connect the exchange with CamPlot to screen zen in app/workspaces/zen.js
- Add tests for the exchange with CamPlot, including a round trip with a real exported sample file
- Add the exporter that writes toMarks, fromScene, zen in the formats CamPlot accepts comes after Write the exchange contract for CamPlot: each format, which way it goes, the checks on anything received, and what is still unconfirmed
- Add the importer that reads files exported from CamPlot, checks them, and shows a preview before anything is applied comes after Write the exchange contract for CamPlot: each format, which way it goes, the checks on anything received, and what is still unconfirmed
- Connect the exchange with CamPlot to function toMarks in core/studio/vision/analysis.js comes after Add the exporter that writes toMarks, fromScene, zen in the formats CamPlot accepts
- Connect the exchange with CamPlot to function fromScene in core/studio/shots.js comes after Add the exporter that writes toMarks, fromScene, zen in the formats CamPlot accepts
- Connect the exchange with CamPlot to screen zen in app/workspaces/zen.js comes after Add the exporter that writes toMarks, fromScene, zen in the formats CamPlot accepts
- Add tests for the exchange with CamPlot, including a round trip with a real exported sample file comes after Add the exporter that writes toMarks, fromScene, zen in the formats CamPlot accepts
- Add tests for the exchange with CamPlot, including a round trip with a real exported sample file comes after Add the importer that reads files exported from CamPlot, checks them, and shows a preview before anything is applied
- Add tests for the exchange with CamPlot, including a round trip with a real exported sample file comes after Connect the exchange with CamPlot to function toMarks in core/studio/vision/analysis.js
- Add tests for the exchange with CamPlot, including a round trip with a real exported sample file comes after Connect the exchange with CamPlot to function fromScene in core/studio/shots.js
- Add tests for the exchange with CamPlot, including a round trip with a real exported sample file comes after Connect the exchange with CamPlot to screen zen in app/workspaces/zen.js

## Testing strategy

- Run `npm run test:core`. Covers toMarks, fromScene, zen: tests/core/script-analysis.test.cjs (name matches), tests/core/shots-lighting.test.cjs (name matches), tests/core/catalog-v24-zen.test.cjs (name matches), tests/core/network-zen.test.cjs (name matches).

## Acceptance criteria

- A file exported from the other program is read, previewed and applied only after the user confirms, with a test that uses a real exported sample
- What this program writes is read back by the other program without loss, shown by importing it there (the user does this step)
- The exchange contract file states every format, direction and check, and marks what is not yet confirmed
- `npm run test:core` exits with status 0 and the run is recorded
- Only the files listed in the tasks changed

## Conditions requiring user approval

- Require user approval before any significant expansion of scope. (Mission Control recommendation)
- Require explicit user authorisation for destructive operations and for deployment. (Mission Control recommendation)
- Ask before adding a dependency
- Ask before changing a file that no task lists

---

_Entered manually in CodeStar Mission Control. Sections are not yet populated from recorded execution evidence._
