# Improve Export to CamPlot button
**Change:** improve. The CamPlot export only goes one way; the user wants to bring a CamPlot export back.
## Scope
Change only these files:
- `src/workspaces/image-intake.js`
Do not:
- Any file not listed in a task
- Adding a dependency, framework or build step
Keep working:
- What src/shell/convenience.js does today, since it uses Export to CamPlot button
- What src/shell/uistate-slices.js does today, since it uses Export to CamPlot button
- What src/workspaces/intake.js does today, since it uses Export to CamPlot button
- What src/workspaces/studio-scene.js does today, since it uses Export to CamPlot button
- What src/workspaces/vision.js does today, since it uses Export to CamPlot button
## On screen
- **Export to CamPlot button**: screen `42-11-vision-camplot-desktop`, 45% from the left, 35% from the top, 13% wide, 5% tall. Picture: `audits/phase42/screenshots/after/42-11-vision-camplot-desktop.png`. Look at it before changing anything.
  Wanted: Add an "Import from CamPlot" button beside Export, which reads a file exported from CamPlot Studio and shows a preview before anything is applied.
After the change, capture the screens again and look at the pinned area.
## Tasks, in order
1. **t1** Improve pinned area Export to CamPlot button in src/workspaces/image-intake.js: The CamPlot export only goes one way; the user wants to bring a CamPlot export back.
   - Who: `frontend-implementer-9f57b54f` (Frontend Implementer)
   - Files: `src/workspaces/image-intake.js`
   - Can start at once
## Tests
- `npm run test:unit`: Export to CamPlot button has no test file that imports it or shares its name. This is the project's own test command.
## Done when
- Add an "Import from CamPlot" button beside Export, which reads a file exported from CamPlot Studio and shows a preview before anything is applied.
- On screen 42-11-vision-camplot-desktop, the pinned area "Export to CamPlot button" looks and behaves as the desired change says, checked by capturing the screens again and looking at it
- `npm run test:unit` exits with status 0 and the run is recorded
- Only the files listed in the tasks changed
## How to work
- Stay inside the files above. If something else needs to change, stop and say so.
- Team: `regression-controller`, `ui-ux-director`, `scope-controller`, `frontend-implementer-9f57b54f`. Create no other subagent.
- Do not merge, push or deploy. Report what changed, each test command with its exit status, and anything left undone.
