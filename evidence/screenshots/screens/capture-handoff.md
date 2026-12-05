# Capture the screens of Lodestar (Phase 42)

For a Claude Code session working in `/Users/chrisjordan/Desktop/Codestar/Lodestar-Worktrees/lodestar-equipment`. Written by Mission Control, which only reads the result.

## Why

The user wants to see Lodestar (Phase 42) as it looks on screen, point at a part of a screen, and ask for a change. Mission Control never starts this program and never makes a picture, so this session makes the pictures and Mission Control collects them from `audits/phase42/screenshots/after/`.

## Do

1. Work out how this program is shown on a screen. The project's scripts include `npm run build`. A browser tool is already a dependency: playwright 1.65.1.

2. Add one script, `scripts/capture-screens.mjs` (and a `capture:screens` entry in package.json if there is one), that opens each distinct screen and each main panel state and saves a PNG for it. Use a browser tool the project already has; add a dependency only if none exists, and say so.

3. Desktop at 1440 × 900 into `audits/phase42/screenshots/after/desktop/<name>.png`. If the program has a phone layout, 390 × 844 into `audits/phase42/screenshots/after/mobile/<name>.png`. Names are lowercase and hyphenated, one per screen or panel state, the same names on every run, for example `studio` or `studio-equipment-panel`.

4. Write `audits/phase42/screenshots/after/screens.json` after the pictures, in the shape below.

5. Run the script once and check each picture by looking at it: it shows the screen named, with its content loaded and no loading spinner or error.

## Rules

- Change no source file of the program. The only files you add or edit are the capture script, its package.json entry and the files in the capture folder.

- Use demo or seed data. Never use a real account, a password or a token, and never write one into the script. A screen that needs a sign-in you cannot avoid is skipped, and listed under `skipped` with the reason.

- Wait for each screen to settle (fonts loaded, animation finished, or motion reduced) so two runs of the same code give the same picture.

- Do not commit, push or deploy.

## Where to start

Mission Control read these files and found controls in them. They are candidates for screens, not a list of what exists:

- `src/workspaces/database.js`: Remove, Lodestar Network, Save this search, Add anyway
- `src/workspaces/studio-3d.js`: Try again, Reload to update, Try loading again, Reset
- `src/workspaces/studio-tabs.js`: Forget this sheet, Download current names (CSV), Apply these names, Inputs
- `src/workspaces/image-intake.js`: Cancel, Confirm, Reject, Erase
- `src/dit/ui/app.js`: Convert files, item, Terminal commands for this tree, Build in
- `src/workspaces/analyzer.js`: Open in 2D, Shot list, Export scene breakdown (CSV), Quick Start: Import a Script
- `src/workspaces/ui-drawer.js`: Garden, Close, Apply, Clear colour overrides
- `src/workspaces/studio.js`: Frame all, Add room, Create studio, Use sample
- `src/zen/garden/workspace.js`: Save, Save as, Apply to intro, PNG
- `src/workspaces/hub.js`: Go to Productions, Open, Open Command Center, Ask Z.E.N.
- `src/dit/core/reports.js`: By folder, Folder, Clips, Length
- `src/workspaces/state.js`: Cancel, ← Boards, + Add, Save view
- `src/workspaces/documents-builder.js`: From production, Import a Script…, Build quick call sheet, Add custom field
- `src/workspaces/intake.js`: Open Analyze →, Analyze →, Read pasted text, View PDF

## screens.json

```json

{
  "commit": "<output of git rev-parse HEAD>",
  "branch": "<current branch>",
  "dirty": false,
  "capturedAt": "<ISO time>",
  "command": "node scripts/capture-screens.mjs",
  "screens": [
    {
      "file": "desktop/studio.png",
      "title": "Studio",
      "how": "Open the app, choose the Studio tab"
    }
  ],
  "skipped": [
    {
      "name": "account-settings",
      "reason": "Needs a sign-in"
    }
  ]
}

```

`commit` is the commit checked out when the pictures were taken. `dirty` is true when `git status --porcelain` shows changes outside `audits/phase42/screenshots/after/`. `file` is relative to the capture folder. `how` says in a few words how the screen was reached.

## Report

- Each screen captured and each one skipped, with the reason.

- The command that captures them all again.

- Anything the pictures do not show (hover states, dialogs, logged-in views).

