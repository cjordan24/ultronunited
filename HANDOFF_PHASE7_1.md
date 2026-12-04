# Handoff: Phase 7.1 (Mission Control Cloud as one workspace)

- Written: 2026-12-03. Request: "Redo this, UI to condense the functionality into one page and remove all text boxes. Don't forget the important lessons of UI from phase 6." You clarified that "text boxes" means explanatory text blocks. Input fields stay where something is created or edited.
- Committed as `19589eb` on `main` and pushed. Vercel built it (`lodestar-general-md0hkqxnd`, Ready), and https://lodestar-general.vercel.app is the new workspace. On the live site at 1440×900 and 390×844, Monitor, Discover, Bot farm, New project, Settings, the old `#/home` and a live handoff all fit the screen. There is one canvas and no console errors. Screenshots: `evidence/screenshots/phase7_1/live-*`.
- No server logic changed. The three API routes, the access rules and the GitHub reading are as in Phase 7, and so are the 23 unit tests.

## What changed
Mission Control Cloud is now one workspace, built to the Phase 6.1 rules:

- **One header:** home, a **Repository** select (it shows how many need attention), a mode badge (Public only or Signed in) and ⚙ Settings.
- **One orb**, the local app's own orb imported from `src/orb/`, not copied, and mounted once. Its nodes are your agents (the nine standard ones plus yours). Clicking a node opens that agent. A ring of four stations around it: **Monitor**, **Discover**, **Bot farm**, **New project**.
- **One inspector** with a Back link, a **Go to** select reaching every destination, a body, and a footer holding the actions. Choosing anything changes only the inspector.
- **No navigation bar and no pages.** The document never scrolls. Long lists are paged; only a reader (handoff, agent file) or an editor (kit brief, agent) scrolls inside the inspector.
- **No explanatory text.** Titles, labels, counts, badges and data only. The tool summary, agent description and error messages are kept because they are content.
- **One step at a time in a kit:** Brief, Tools, Agents, Export, each with the next step as its primary button. On Agents, the orb dims every agent not in the kit. Export puts **Copy Claude Code prompt** first and every separate file under **Downloads**.

| Before (7.0) | Now (7.1) |
| --- | --- |
| Top navigation bar with five links | Orb stations, Go to, and the header Repository select |
| Monitor page with repository cards | Monitor inspector: one row per repository with its problems as badges; the repository inspector shows facts, handoffs, PRs and commits |
| Handoff in a modal overlay | Handoff reader in the inspector (`#/repo/<owner>/<name>/handoff/<file>`) |
| Discover page of 40 cards | Search, filter chips and a paged list; one tool per inspector with Save, Copy install command and Source |
| Bot farm list beside a detail pane | Orb node or paged list → agent inspector: **Copy file**, Download, More (View file, Duplicate, Edit, Delete) |
| New project tabs on a page | Kit inspector, one step at a time (`#/kit/<id>/<step>`) |
| Settings page with explanations | Variables set or not set, mode, repositories, and four "Never" items |

Old addresses (`#/home`, `#/discover`, `#/agents`, `#/new`, `#/settings`) open the matching inspector.

## Measured before and after
Baseline: Phase 7.0, measured the same way before any change (`evidence/phase7_1-baseline.json`). After: `evidence/phase7_1-measurements.json`. "Explanatory text" counts words in visible `p`, `small` and notice elements, excluding readers and errors.

| Measure | Before | After |
| --- | --- | --- |
| Tallest page, 1440×900 | 4,341 px (Discover) | 900 px in all 11 views |
| Tallest page, 390×844 | 12,254 px (Discover) | 844 px |
| Tallest page, 320×568 | 14,464 px (Discover) | 568 px |
| Views where the page is taller than the screen | 26 of 35 | 0 of 77 (11 views × 7 sizes) |
| Navigation bars | 1 with 5 links | 0 |
| Explanatory text, five main views at 1440×900 | 1,053 words | 50 words, all data (counts, dates, an agent's description) |
| Discover alone | 875 words in 82 blocks | 17 words in 7 blocks |
| Orbs | 0 | 1, mounted once |

Actions (clicks, not typing):

| Task | Before | After |
| --- | --- | --- |
| Copy a standard agent's file | 3 (Bot farm, agent, Copy) | 2 (orb node, Copy file) |
| Save a tool and start a kit with it | 3 (Discover, Save, New project with saved) | 5 (Discover station, tool, Save, Back, New project with 1 saved) |
| Read the latest handoff of a repository | 1 (Read on the card) | 2 (repository, handoff) |
| Copy the setup prompt of an existing kit | 3 (New project, Export tab, Copy) | 3 (New project station, kit, Copy) |

Two tasks take more actions than before: saving a tool and starting a kit (+2), and reading a handoff (+1). That's because a tool is saved from its own inspector and a handoff opens from its repository, so each inspector shows one thing. If saving from the list matters to you, a ☆ on each tool row would bring it back to 3.

## Decisions I made that you didn't settle
Correct any of these.
1. **The orb's nodes are your agents**, as in 6.1, and the Project Manager sits at the core. Clicking the core returns to Monitor; the Project Manager's own inspector is reached from Bot farm or Go to.
2. **Four stations replace the six 6.1 fields**, because the cloud app has four functions.
3. **On a small stage the orb is a backdrop** (the 6.1 decision, same threshold of 372 px): on a phone with an inspector open, in phone landscape, and at 320×568. Go to carries navigation there.
4. **Duplicating a standard agent now saves the copy at once** and opens its editor. Before, the copy existed only once you pressed Save.
5. **Kits open on their Export step** from the kit list, since copying is the usual reason to open one.
6. **"Public only" is a header badge** linking to Settings, in place of the 7.0 paragraph.

## Tests
Recorded in `evidence/test-runs.jsonl`, runs 112 to 116.

| Run | What | Result |
| --- | --- | --- |
| 112 | Browser checks | All passed |
| 113 | Unit tests | 23 passed |
| 114 | Typecheck and build | Passed |
| 115 | Typecheck and build after the two CSS fixes below | Passed |
| 116 | Browser checks after those fixes | All passed |

**New: `cloud/scripts/browser-check.mjs`.** It runs against `cloud/scripts/local-vercel.ts --fixture`, a local stand-in for Vercel that answers GitHub with fixed data. It checks:
- 11 views × 7 sizes (1440×900, 1280×720, 1024×768, 390×844, 412×915, 320×568, 844×390): the page never taller or wider than the screen, one inspector, one canvas, no navigation landmark.
- At the core: 44 px targets and four stations wherever the orb is operable, and Go to wherever it's a backdrop.
- The orb canvas stays the same element across orb, station and Go to navigation.
- All five old addresses.
- The attention count in the header.
- Save a tool → kit from saved → brief → tools preselected → kit agents lit on the orb → export with the six expected files → still there after a reload.
- Duplicate and rename a standard agent, then the Yours filter.
- The handoff reader scrolls inside the inspector only.
- Passcode sign-in: wrong, then right.
- No console errors, apart from the expected 401 from the wrong passcode.

**Not recorded individually:** while writing the script, I ran it five times unrecorded. One recorded run (an earlier attempt at 112) was stopped by me after it hung on a wait with no timeout; the script now has an 8-second limit per step. Every failure in those runs was in the script itself (it read the screen before it re-rendered, or clicked a station that is correctly hidden on a phone), except the two app faults below.

**App faults found, both fixed:**
- The shared orb pulled a second copy of React from the repository root. Locally that broke the page; on Vercel the build would have failed, because the root has no `node_modules`. React now resolves only from `cloud/`. A clean copy with no root `node_modules` (as Vercel builds it) typechecks and builds.
- On the kit Export step, the Copy buttons stretched over the file names, and the step labels ran together ("1BRIEF").

## Not verified
- Real phones, rotation, an on-screen keyboard (the visible-height handling is the 6.1 code, but untested here), screen readers and 200% zoom.
- Private repositories with a real `GITHUB_TOKEN`. That is still not set in Vercel.
- The copied setup prompt in a real Claude Code session.

## Known limits
- The Go to select is narrow and cuts its current label off, as in 6.1.
- On a phone, orb captions are cut to one line (the 6.1 rule); the full name is the button's accessible name.
- Tools in a kit's picker keep catalog order, so a saved tool may be on page 2. The "✓ n" filter shows only the chosen ones.

## Changed files
```
New:      cloud/src/route.ts  cloud/src/workspace.tsx  cloud/src/cloud.css
          cloud/src/panels/Monitor.tsx  Tools.tsx  Agents.tsx  Kits.tsx  Settings.tsx
          cloud/scripts/local-vercel.ts  cloud/scripts/browser-check.mjs
          HANDOFF_PHASE7_1.md  evidence/phase7_1-baseline.json  evidence/phase7_1-measurements.json
          evidence/screenshots/phase7_1/  evidence/logs/112–116
Removed:  cloud/src/views/Monitor.tsx  Discover.tsx  Agents.tsx  NewProject.tsx  cloud/src/styles.css
Rewritten: cloud/src/App.tsx  cloud/src/main.tsx (imports ../../src/styles.css, then cloud.css)
Changed:  cloud/vite.config.ts  cloud/tsconfig.json  CLAUDE.md  evidence/test-runs.jsonl
```
Reused without a second copy: the orb (`src/orb/Orb.tsx`, `OrbCanvas.tsx`, `topology.ts`), the local stylesheet, the standard agents and their exporter.

## How to verify
```sh
export PATH="$HOME/.local/node/bin:$PATH"
npm --prefix cloud ci
npm --prefix cloud test               # 23 pass
npm --prefix cloud run build
node cloud/scripts/browser-check.mjs  # "all checks passed"
```

## Open decisions for you
- `GITHUB_TOKEN` and `MC_PASSCODE` in Vercel, if you want private repositories in the monitor.
- Whether decisions 1 to 6 above are acceptable.
- Nothing further is queued.
