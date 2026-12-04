# Handoff: Phase 6.1 (Unified Mission Control)

- Written: 2026-12-03. Version 0.6.1. Brief: `HANDOFF_FOR_PHASE6_1_UNIFIED_MISSION_CONTROL.md` (as supplied in the conversation).
- **Committed locally** on `main`, in one commit on top of Phase 6 (`0010bc0`), at your request. **Not pushed, not deployed.**
- You accepted the backdrop orb on small screens (decision 2 below) on 2026-12-03.
- No paid model call was made. Claude Code was never started. Nothing was installed into a real managed repository. Your live database in `data/` was never opened: every run used a throwaway database and throwaway Git repositories.
- `HANDOFF_PHASE6.md` is unchanged.

## What changed
Mission Control is now one workspace: one header, the orb, a prompt composer and one inspector. The orb is mounted once and stays on screen. Choosing a field, an agent or a mission changes only what the inspector shows. There is no navigation bar and no separate page.

The main path is prompt → review and team → export, in the same inspector:

1. **Prompt.** Paste into the composer under the orb and press **Save and run pre-pass**. The prompt is stored exactly as typed. Model analysis is a separate step that shows the model, the estimate and the cap before anything is sent.
2. **Review & team.** One decision on screen at a time, with how many remain. Accept and Decline are separate buttons; nothing is accepted for you. The team the accepted tasks produce is listed underneath and marked on the orb.
3. **Export.** **Copy Claude Code prompt** puts one prompt on the clipboard: the original prompt, accepted scope, team, rules, approval conditions and working instructions. Every separate file is under **Downloads**. **Run in Mission Control** is the secondary button.

## Where each thing went
| Before | Now |
| --- | --- |
| Top navigation, phone tab bar, field legend | Removed. The orb's buttons navigate; a labelled **Go to** select in the inspector reaches the same places |
| Two "+ New mission" buttons and the New mission page | The composer under the orb. Title and "Save without analysis" are under its **More** |
| Mission page (analysis, review, team, export, enforce, run stacked) | Mission inspector, one step at a time: `#/mission/<id>` then `/review`, `/team`, `/scope`, `/export`, `/run` |
| Prompt Lab list | Header **Current mission** select; Core → More → "All missions and their states" |
| Prompt Lab editor (every section, budget, scope requests, delete) | Review → More → "Edit, raise a scope request, or delete" (`/edit`) |
| Original prompt block | Review → More → "Original prompt" (`/read`), a reader with its own scrolling |
| Agent HQ second orb and Agent Factory | Design & Build field: the mission's team on the one orb, team list, uncovered tasks, "Ask the model for a specialist" with its model and cap |
| Agent definition, edit, restore, download | Agent inspector (`#/agent/<id>`), the same one from the orb, a field or a team |
| Projects page | Header **Current project** select → "Project details…" / "Register a project…"; Rescan, Knowledge, Feature inventory and Details (path, commands) in the project inspector |
| Mission Monitor sessions and runs | Verify → "Sessions and runs", one record at a time; a run shows one unit at a time |
| Mission Monitor hook records | Verify → "Test runs recorded by hooks", "Blocked actions", "Enforcement" for the selected mission |
| Mission Monitor planning status | Core: objective, progress, what is waiting on you, one next action |
| Stop run / Stop session buttons on cards | One **Stop** control in the header, visible from every view while anything is recorded as running |
| Enforcement install and session launch | Export → Run in Mission Control → One session (preview, install, limits, confirmation, as before) |
| Orchestrated run plan | Export → Run in Mission Control → Orchestrated run (units one per page, deselect, limits, confirmation) |
| History page | Memory field: search, Handoffs, Commits read, Decisions/bugs/failed approaches, Screenshots, Timeline, Audit log |
| Rules & Policies page | Govern field: resource profile, scope decisions, enforcement, Global rules, Project rules (scope named), one rule editor, Resource profiles |
| Three export buttons | Export step and Release field: Copy, plus Downloads (prompt, deployment instructions, manifest, Markdown, JSON, each agent file) |
| Capability ledger on every page | Settings → "What is implemented" |
| Search button | Settings → "Search…", or Ctrl/⌘ K |

Old addresses (`#/projects`, `#/prompt-lab`, `#/agent-hq`, `#/mission-monitor`, `#/history`, `#/policies`, `#/mission/<id>`, `#/field/<key>`, `#/agent/<id>`) open the matching inspector in place.

## Measured before and after
Baseline is the Phase 6 build (commit `0010bc0`), measured the same way: `evidence/phase6_1-baseline.json`. Results: `evidence/phase6_1-measurements.json`.

| Measure | Before | After |
| --- | --- | --- |
| Actions to the free pre-pass (typing excluded) | 2, with a page change | 1 |
| Prompt to a Claude Code prompt, deciding each recommendation and adding one task | 8 actions with 3 decisions; result is two downloaded files to combine by hand | 8 actions with 4 decisions (7 with 3); result is one copied prompt |
| Same, without deciding | Not possible as one prompt | 3 actions; undecided items are left out and named in the prompt |
| Page changes on that path | 3 | 0 |
| Primary navigation destinations | 7 | 1 |
| Main panels visible at once | Up to 6 stacked sections | 1 |
| Orbs | 2 (3 with the mission team) | 1 |
| Document height at 1440×900 | 1,849 px mission page; 1,618–2,043 px for four of the six pages | 900 px in all 14 views tested |
| Document height at 412×915 | 2,967 px mission page | 915 px |
| Document height at 844×390 | 2,019 px mission page | 390 px |

The document is within 1 CSS px of the viewport at 1440×900, 1280×720, 1024×768, 390×844, 412×915, 320×568 and 844×390, for 14 views each, plus the empty state.

**The §5 target:** pre-pass in 1 action (target 2). After it, export and copy take 2 further actions (target 3). The brief's case of "no recommendations requiring decisions" does not occur: the pre-pass has always proposed the two standing approval rules as approval conditions. I did not skip or auto-accept them. You can decide each (one action each) or continue; either way the prompt contains accepted work only.

UI source is not smaller: 3,992 lines before, 4,047 after, in the same number of files (7 removed, 7 added).

## Decisions I made that the brief did not settle
Correct any of these.

1. **One server addition.** `GET /api/assignments/:id/claude-prompt.md` composes the existing mission Markdown and deployment instructions, filtered to items you stated or accepted. It is read-only. I added it on the server so the copy reuses the canonical exporters instead of rebuilding them in the browser. `/api/meta` now reports 0.6.1. No other server logic changed.
2. **On a small stage the orb is a backdrop.** *Accepted by you.* Below about 372 px of room, agent targets would overlap, so the orb stays visible but its buttons are off, and **Go to** carries navigation. This applies on a phone while an inspector is open, in phone landscape, and at 320×568. At the core on a 390×844 phone the orb is fully operable.
3. **An inspector's own body can scroll.** Readers, editors, consent text and run records scroll inside the inspector. At 844×390 and 320×568 the review step also scrolls there to reach "Add your own" and the team; the decision and its buttons stay visible without scrolling. The document itself never scrolls.
4. **Copy works when the mission is not ready.** The export says "Not ready" with the reasons, and the prompt lists what is unresolved.
5. **Permanent agents are named by identifier in the prompt.** Their files are not inlined; the prompt says so and Downloads has each file.
6. **Mission Monitor's two cross-mission lists are gone.** Milestones are replaced by the core (selected mission) and the mission list with states. Hook records are per selected mission under Verify.
7. **The ledger gained one line** for the copyable prompt.
8. **The composer's field is labelled "New prompt"**, so it is not confused with the stored "Original prompt".

## Tests
Recorded in `evidence/test-runs.jsonl`, runs 89 to 105.

| Run | What | Result |
| --- | --- | --- |
| 89 | Unit tests after the server addition | 1 failed. Environment: my own probe server matched the test's process search |
| 90 | Same, probe server stopped | 106 passed |
| 91–94 | Typecheck, unit, restart check, build | Did not start. Environment: my shell loop passed each command as one word |
| 95–98 | Same four, passed correctly | Typecheck clean; 110 unit tests passed; restart check passed; build passed |
| 99 | All browser tests | 98 passed, 27 skipped by design |
| 100–104 | Final pass after small CSS and ledger changes | Typecheck clean; 110 passed; restart check passed; build passed; 98 passed, 27 skipped |
| 105 | Unit tests after the version string | 110 passed |

Counts against the baseline (106 unit; 90 browser passed, 33 skipped):
- **Unit: 110.** Four new tests in `tests/unit/phase6_1.test.ts` for the copied prompt. No existing unit test changed.
- **Browser: 98 passed, 27 skipped.** `tests/e2e/phase6_1.spec.ts` adds 10. `screenshots.spec.ts` was rewritten for the new views; its skips are views not captured at sizes where the layout is the same.

**Not recorded individually:** while updating the five existing specs I ran each on its own port, in parallel, outside the recorder (about 26 runs: flow 6, orb 7, history 1, sessions and runs 4, the new spec 8). Every failure in those runs was in the test being rewritten, except the two app faults listed below. Runs 99 and 104 are the recorded results.

### Existing tests changed
Navigation and locators changed throughout. Assertions that changed in meaning:
- **Six nav links and per-page capability summaries** → each old address opens one inspector; the ledger is read from Settings. The same features and badges are checked.
- **"No sessions to show", "Planning status", "Hook records"** → Verify rows and lists, the core's mission state and "Outstanding decisions". The check that nothing reads as running, passed, failed or deployed is kept on the core.
- **Per-branch review lists** → the Decision region (one item, count remaining) and the paged Scope list filtered by Yours / Recommended.
- **Agent HQ team lists and specialist details** → the Team list, the specialist's inspector and Export → Downloads, with the same content checks.
- **"Orb is a backdrop behind the branch view"** → inverted on desktop: all nine agent buttons stay operable and the canvas is the same element.
- **Phone tab bar and foldable sheet** → no navigation landmark, 44 px targets at the core, backdrop orb with an inspector open, Back / Go to / composer in view.
- **Stop buttons on cards** → exactly one Stop, in the header, also checked from an unrelated view.
- **"One session is the default radio"** → the chooser offers both as separate links; there is no default.
- **Planned units list** → read across the unit pager; deselection is also checked to survive paging.
- **`noOverflow`** → stricter: width and height within 1 px.
- **Orb frame-rate measurement** now writes `evidence/phase6_1-orb-measurements.json`, leaving the Phase 2.1 file as it was.

No assertion about provenance, approval, export content, launch guards, cost reporting, no-merge or removal confirmation was removed.

### App faults the test work found, both fixed
- The rule editor lost its "Saved." message because it remounted on save.
- Typing in the composer on a phone hid the inspector until focus left the field, even with no keyboard showing. It now depends on the visible height.

## Not verified
- **Real devices.** Phone sizes, rotation and the keyboard were simulated by resizing a desktop browser. Safe-area insets and a real on-screen keyboard were not seen.
- **Screen readers and 200% zoom.** Roles, names, focus order and reduced motion are tested; a screen reader and zoom reflow were not tried.
- **Model analysis with a real key.** The consent step was exercised with no key configured only.
- **Real Claude Code.** Sessions and runs used the stand-in. The Phase 6 gaps stand: spending-limit stop, agent limit, five-block limit and time limit are still shown only with the stand-in.
- **The copied prompt in a real Claude Code session.** Its content is checked against the exports; nobody has run it.

## Known limits
- At 844×390 and 320×568 several inspectors scroll inside themselves (decision 3).
- On a phone the orb's captions are cut to one line; the full name is the button's accessible name and the inspector title.
- A team member's reason is cut to one line in the Team list; the full text is in that agent's inspector.
- An approved or declined scope request's status shows only in the full editor and the Timeline.
- A run record on a phone is long; the selected unit's results are reached by scrolling inside the inspector.
- Carried over unchanged from Phase 6: worktrees share no dependencies; unmerged commits leave unreachable Git objects; overlapping units start from the same commit; the trial merge needs Git 2.38+ and is not between units; interrupted runs keep worktrees until removed; a hand-deleted database leaves untracked worktrees; the retry count is per mission; the review may be skipped and never changes a status; the Phase 5 limits; two moderate SDK audit warnings; the README feature table still describes Phase 1; the analysis cost estimate undercounts input (now stated on the consent step).
- Your live database is still at schema 2 until the app is next started; it then moves to 7. Phase 6.1 adds no migration.

## One thing to check on your machine
Early in the session I stopped my measuring server with a broad process match on `server/index.ts`. If you had Mission Control running at that moment, it was stopped too. Start it again with `npm start`. After that I stopped servers by port only.

## Changed files
```
New:      src/route.ts  src/workspace.tsx
          src/panels/CorePanel.tsx  MissionPanel.tsx  FieldPanel.tsx  AgentPanel.tsx  ProjectPanel.tsx
          tests/e2e/phase6_1.spec.ts  tests/unit/phase6_1.test.ts
          HANDOFF_PHASE6_1.md  evidence/phase6_1-baseline.json  phase6_1-measurements.json
          phase6_1-orb-measurements.json  evidence/screenshots/phase6_1/ (62 captures)  evidence/logs/088–105
Removed:  src/orb/Branch.tsx  src/pages/Home.tsx  Mission.tsx  AgentHQ.tsx  MissionMonitor.tsx  Policies.tsx  Projects.tsx
Rewritten: src/App.tsx  src/styles.css  tests/e2e/screenshots.spec.ts
Changed:  src/orb/Orb.tsx  src/state.ts  src/ui.tsx
          src/pages/AgentInspector.tsx  Enforcement.tsx  Gallery.tsx  GitHistory.tsx  History.tsx  Inventory.tsx
          PromptLab.tsx (editor only)  Records.tsx  Runs.tsx  Sessions.tsx
          server/render.ts  server/app.ts  shared/features.ts
          tests/e2e/flow.spec.ts  orb.spec.ts  phase4.spec.ts  phase5.spec.ts  phase6.spec.ts
          playwright.config.ts  package.json  .gitignore  CLAUDE.md  evidence/test-runs.jsonl
```
Reused without a second copy: the orb canvas and topology, the structured editor, analysis and scope-request panels, enforcement preview, session launch form and record, run plan and record, Git history, records, gallery, inventory, handoff editor, timeline and audit log.

## Screenshots
`evidence/screenshots/phase6_1/`, all viewport captures. Desktop and phone: core and composer, prompt step, review, team, export-ready, focused shared agent, pending scope approval, rules, memory, project inspector, run chooser, run plan. Also landscape (core, review, team, export, agent), reduced motion, and the phone with the keyboard space taken. Files ending `-fixture` show states the stand-in program produced: an active run with Stop, a stopped run, completed unit results. Earlier sets are untouched.

## How to verify
```sh
export PATH="$HOME/.local/node/bin:$PATH"
npx tsc --noEmit
npx vitest run
node tests/restart-check.mjs
npx vite build
npx playwright test
```
Expected: 110 unit tests pass; 98 browser tests pass and 27 are skipped by design. To look at it: `npm start`, then http://127.0.0.1:4317.

## Open decisions for you
- **Push** Phase 6 and Phase 6.1 to GitHub, or not. Both are committed locally only.
- Whether decision 6 (no cross-mission monitor lists) is acceptable.
- Nothing further is queued. I have not started another phase.
