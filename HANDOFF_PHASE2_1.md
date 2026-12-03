# Handoff: Phase 2.1 (Living Intelligence and Spatial Interface)

- Date: 2026-12-03
- Repository: https://github.com/cjordan24/ultronunited (branch `main`), checked out at `~/Desktop/ultron united/ultronunited`. Not deployed.
- **Nothing is committed or pushed.** Phase 2 and Phase 2.1 both sit in the working tree on top of commit `a4faa57`.
- Environment: macOS (Darwin 24.6, x86_64), Node 22.12.0 at `~/.local/node/bin`, Claude Code 2.1.334. No `ANTHROPIC_API_KEY` on this machine.
- Scope held: UI and interaction only. No Phase 3–6 work, no agent installation, no session launch, no deployment, no server or database change, no new dependency.

## Baseline found and how it was protected
- HEAD `a4faa57`, 38 changed or untracked paths: the uncommitted Phase 2 work, as its handoff described.
- **Checkpoint:** the whole Phase 2 working tree (tracked and untracked, 95 files) is saved as commit `9c60a48` under the private local ref `refs/checkpoints/phase2-baseline`. It was built with a temporary index, so the branch, index and working tree were not touched. Restore any file with `git checkout refs/checkpoints/phase2-baseline -- <path>`.
- **Real database:** copied to `data/mission-control.pre-phase2.1.backup.db` before any work. All development and tests used throwaway databases. After the work the live app still holds its four registered projects and no missions; nothing was seeded into it.
- Reported baseline re-read, not re-run before changes: typecheck passed, 36 unit tests, 23 browser tests, restart check passed, API spend $0.
- **Visual references:** not available at the start (the Downloads folder is not readable by this session), then supplied as a zip part-way through. All four folders were reviewed: the 12 current screenshots, the superseded segmented concept, the Living Orb prototype and its three previews, and the two film stills. Work done before they arrived (relationship layer, first renderer) was then revised against them.

## What was implemented

### The orb (landing view, `#/`)
- One continuous orb with six colour fields that drift and blend into each other; no wedges, borders or equal slices. Field anchors sit at unequal angles with unequal reach.
- The orb is red, black and gold (changed at the user's request after the first build; see the addendum). The six fields are six steps within that range: Plan gold, Design & Build crimson, Verify amber, Release champagne, Memory bronze, Govern scarlet, over a black sphere. Each field also has its own glyph and label.
- From the prototype: rim markers with leader lines to field labels, a central core, a mission brief panel beside the orb, a legend strip that doubles as touch navigation.
- From the film stills: about 70 fine filaments on a slowly turning sphere, brighter toward the viewer, each with a short brighter stretch; glinting particles; threads that run past the rim so the outline is not a clean disc.
- Nine agent nodes placed by the relationship layer, the Project Manager as the core. A shared agent's dot is split between its field colours. A temporary specialist is a dashed diamond and appears only when the selected mission's team really contains one.
- Every control is a real button or link layered over the canvas, so pointer, touch and keyboard all work, and the app is fully usable with motion off or with no canvas.

### Relationship layer (`src/orb/topology.ts`)
- Pure and deterministic; no model call. Each agent's position is the weighted centre of the fields its own definition text matches, then spaced so 44-pixel touch targets never overlap.
- Resulting positions match the brief's suggestions: Scope Controller between Plan and Govern; Software Architect between Design, Plan and Memory; Visual Documentation between Verify and Design; Regression Controller in Verify; Integration and Release Manager in Release; Project Historian in Memory; Resource Controller in Govern.
- Links are of two kinds, and the interface says which: "named in a definition" (one agent's definition names another) and "inferred from shared roles". Neither is shown as communication.

### Interaction levels
1. **Overview:** choose a project, start a mission, open a field, open an agent, or open the core.
2. **Field focus (`#/field/<key>`):** the field opens as a branching view (hub on the left, its agents branching right; downward on phones) with the orb dimmed behind it, leaning toward that field. A side panel shows what the field holds from stored data and links to its workspace.
3. **Agent focus (`#/agent/<id>`):** the agent branches into its responsibilities and, where a mission is selected, its actual part in that mission. The inspector shows purpose first; tools, restrictions, formats and the raw agent file open on demand. Edit, restore and download are the same actions as in Agent HQ, on the same record.
4. **Workspaces:** the six existing pages remain at their addresses for detailed work.

Back, forward, reload and direct addresses all restore the view. Search (button or Ctrl/⌘ K) reaches fields, agents, missions, projects and workspaces. Settings holds the default model, the cap, key status and a still-orb switch.

### Mission flow (`#/mission/new`, `#/mission/<id>`)
- Project → original prompt → "Save and run pre-pass" or "Save without analysis" → review → team → export.
- The review groups the fourteen stored sections into six branches (objectives, tasks, constraints, approvals, agent requirements, verification). Each item shows whether it is yours or recommended; recommended items have explicit Accept and Decline buttons. Nothing else accepts an item.
- Model, estimated cost and cap are shown before the "Analyse with model" button, which is disabled without a key. A failed, declined or cut-off run stays visible with its reason and is not retried.
- Scope-change requests awaiting a decision appear with Approve and Decline; a decided request shows no buttons.
- The team panel shows the factory's actual result on a small orb plus lists: standing agents, specialists with justification, specialists not created, and tasks with no agent.

### Existing areas
- **Agent HQ:** the wall of definitions is replaced by the constellation and the shared inspector. The Agent Factory panel is unchanged.
- **Mission Monitor:** adds "Planning status": per-mission milestones computed from stored records (analysed, items accepted, recommendations waiting, scope decisions pending, team defined, tasks with no agent, ready to export). The "No sessions to show" notice stays. Nothing reports running, passed, failed, deployed or exported.
- **History:** adds a per-mission timeline of stored events (prompt saved, each analysis run, scope requests and decisions, handoffs). The handoff editor and the latest-200 audit log are unchanged.
- **Rules & Policies:** rules are grouped by category; resource profiles are labelled "Advisory · not enforced".
- **Projects:** a project switcher in the top bar scopes the orb, mission lists, planning status and timeline. The Projects workspace keeps registration, rescan, commands and knowledge.
- **Prompt Lab and Analysis:** unchanged, and reachable from any mission ("Open this mission in Prompt Lab").

## Architecture and dependencies
- **No new dependency. No server, schema or database change.** All Phase 2 contracts in the brief's table are untouched in `server/`.
- **Renderer: Canvas 2D, not WebGL.** A depth-projected sphere of filaments and particles gives the dimensional look without adding a 3D library, which the brief asks to be approved first. It is listed under limitations.
- Layers are separate: application state (existing API), topology (`src/orb/topology.ts`), rendering (`src/orb/OrbCanvas.tsx`), controls (`src/orb/Orb.tsx`, `src/orb/Branch.tsx`), navigation (hash routes in `src/App.tsx`). There are no execution events, so that layer is not wired.
- Rendering limits: repaints at most every 30 ms; pixel count capped (device pixel ratio 1.5 at most, about 1000 px a side); paused when the tab is hidden or the orb is off screen; resources released on unmount; one static frame under reduced motion or the still-orb setting.
- One dark theme replaces the previous light/dark pair.

## Verification

Exact commands (prefix with `export PATH="$HOME/.local/node/bin:$PATH"`):
`npx tsc --noEmit` · `npx vitest run` · `node tests/restart-check.mjs` · `npx vite build && npx playwright test`

### Final results
| Run | Command | Exit | Result |
| --- | --- | --- | --- |
| 35 | `npx tsc --noEmit` | 0 | Clean |
| 36 | `npx vitest run` | 0 | 42 passed: 19 Phase 1, 17 Phase 2, 6 new layout tests |
| 37 | `node tests/restart-check.mjs` | 0 | Passed |
| 38 | `npx playwright test` | 0 | 68 passed, 31 skipped by design, 0 failed (131 s): 11 existing acceptance flows, 12 new orb journeys, 45 captures |

The 31 skips are screenshot views deliberately not repeated at landscape and reduced-motion sizes where the layout does not differ. Run 38 is the last run; only `CLAUDE.md` and this file changed after it.

### All runs this phase
| Run | What | Exit | Notes |
| --- | --- | --- | --- |
| 25 | layout unit test | 1 | 5 passed, 1 failed. **App defect:** an implementer specialist was placed in Plan. Implementation wording now counts toward Design & Build |
| 26 | layout unit test | 0 | 6 passed |
| 27 | flow + orb | 1 | 16 passed, 1 failed, 6 not run. **App defect:** the core's "waiting on you" list covered only the selected mission. It now covers every mission in the selected project |
| 28 | flow + orb | 1 | 19 passed, 1 failed, 3 not run. **Test defect:** the still-frame check sampled during first paint. It now waits for load and compares four samples |
| 29 | orb subset | 1 | Motion test passed. **App defect:** 9 px sideways overflow on phones from rim labels. Orb narrowed on phones |
| 30 | orb subset | 1 | Portrait passed. **App defect:** in landscape the orb shrank until neighbouring touch areas overlapped. Touch targets are now fixed 44 px squares with the name outside the hit area, spacing was raised, and the orb has a minimum size |
| 31 | layout unit test | 0 | 6 passed after the spacing change |
| 32 | orb subset | 1 | **Run-selection artefact:** the subset skipped the test that creates the mission. No defect |
| 33 | full suite | 1 | 67 passed, 1 failed. **App defect:** the constellation inside Agent HQ overflowed sideways on phones. Fixed |
| 34 | affected captures | 0 | 29 passed |
| 35–38 | final runs | 0 | See above |

No test was skipped to pass, deleted or weakened. Every retry has a recorded reason in `evidence/test-runs.jsonl`.

### Changes to existing tests, and why
1. `flow.spec.ts`, two places: `getByLabel('Project')` became `getByLabel('Project', { exact: true })`. The new top-bar switcher is named "Current project", which made the looser locator ambiguous. Tightened, not loosened.
2. `flow.spec.ts`, "Mission Monitor shows no fabricated activity": the ledger no longer reads "Not implemented yet" because planning status is a real capability. The test now requires exactly one implemented item (planning status), all five execution capabilities still marked planned by name, and a planning panel that contains none of running, passed, failed or deployed.
3. `screenshots.spec.ts` was rewritten to write to `phase2.1/` with viewport-sized captures. Phase 1 and Phase 2 captures are untouched.

### Required checks from the brief
| Check | Result | Evidence |
| --- | --- | --- |
| Blended fields, meaningful proximity, no rigid partitions | Met | Layout unit tests (irregular anchors, shared agents between fields); `red-gold-glass/desktop-overview.png` |
| Every core workflow reachable; pointer, touch, keyboard; back and home; no overlay hides controls | Met | All 11 existing flows pass unchanged in behaviour; orb tests 1–3, 10, 11 |
| Agent configuration canonical across views | Met | Orb test 4: the Agent HQ edit shows on the orb; supervisors still refuse Edit and Write, in the form and at the API |
| Accepted items alone determine teams; permanent coverage wins, including screenshot work; limits intact | Met | Orb test 5; Phase 2 unit tests |
| Keyless pre-pass, stand-in analysis, explicit acceptance, immutable prompts, final scope decisions, model and cap, exports, edit/restore, restart persistence | Met | Orb tests 5–6; 36 existing unit tests; restart check |
| Project isolation | Met | Orb test 7 (second repository registered, missions never mix) |
| No fabricated execution state | Met | Orb test 8; flow test 2 |
| No paid calls from visual interactions | Met | Server ran with no key; orb test 5 asserts the mission's only analysis is a pre-pass with no usage |
| No request bodies or secrets in logs | Met | Audit log asserted free of prompt text in flow test 11 and orb test 8 |
| No writes to managed repositories | Met | No such code path exists; exports only |
| No horizontal overflow | Met | Asserted in every capture and in the phone tests |
| Fallback usable | Met | Orb test 9: reduced motion gives an unchanging frame; with canvas disabled all nine agents and the fields still work |

### Measured, not targets
- **Interactions from landing** (counted from the test steps): new mission 1 (was 2: Prompt Lab, then New assignment); a functional group 1 (did not exist); an agent inspector 1 (was 2: Agent HQ, then the agent).
- **Idle overview, headless Chromium, 1440×900** (`evidence/phase2.1-measurements.json`): 59 browser frames a second with the orb animating, 168 DOM elements, 586,756 canvas pixels. This is one machine and a headless browser; no real phone or low-power device was measured.
- Client bundle: 369.9 kB before, about 420 kB after (not gzipped).

## Screenshots
`evidence/screenshots/phase2.1/`, 49 captures from the running app, viewport-sized:
- `desktop-*` (23): overview, the six fields, shared agent, core decisions, new mission, mission review, mission team, pending scope decision, and the six workspaces; `*-full.png` for the four long pages.
- `mobile-*` (18): the same views in portrait. `landscape-*` (4) and `reduced-motion-*` (4): overview, Design & Build, shared agent, mission review.
- `progress/` (4): the first render, before the references arrived and before the fixes above.

**Before and after:** `evidence/screenshots/phase2/desktop-agent-hq.png` → `phase2.1/desktop-agent-hq.png`; `phase2/desktop-prompt-lab.png` → `phase2.1/desktop-mission-review-full.png`; `phase2/desktop-projects.png` (old landing) → `phase2.1/desktop-overview.png`; `phase2/mobile-agent-hq.png` → `phase2.1/mobile-agent-shared.png`.

## Limitations and incomplete items
- **Not WebGL.** The orb is a 2D canvas with projected depth. A true 3D renderer would need a library and your approval.
- **Field focus is a branching view over a dimmed orb**, as in the prototype, not a continuous camera flight into the field. The orb leans toward the selection; the branches appear without a morph animation.
- **Agent tasks are listed in the branch view and inspector**, not drawn as further nodes on the orb.
- **Placement depends on the wording of each definition.** Editing an agent's text can move it. Field keyword lists are fixed in `src/orb/topology.ts`.
- **Agent HQ's constellation still draws the six rim markers** without their labels.
- **The core's caption is hidden on phones and in the small team orb** to avoid overlapping a neighbour; it remains in the accessible name.
- **Exports are not recorded**, so "ready to export" is computed and there is no "exported" state.
- **The mission review adds items only to the first section of each branch.** Other sections, wording edits and raising scope requests are done in Prompt Lab.
- **Performance was measured on one desktop in a headless browser only.**
- **The light theme was removed.**
- Carried from Phase 2 unchanged: rules and budgets are advisory; no fallback when a model reply is declined or cut off; template matching is by keywords; the audit log has no retention limit.

## Unresolved failures
None. Six defects were found by tests during the phase and fixed; one test defect was corrected; one failure was a run-selection artefact.

## Outstanding Phase 2 validation (still pending)
- **Real model analysis: not run.** No key is configured, and none was requested. When one is set in the server's environment and you authorise the spend: one small Haiku 5.5 analysis, then one Sonnet 5.5, under the existing $1 cap, recording returned tokens, computed cost, the estimate and any error.
- **Loading an exported agent file in Claude Code: not done.** The `claude agents` command manages background sessions and does not validate agent files, and loading one any other way means starting a real session, which was not authorised. Format checks alone do not establish compatibility.

## Phase 3 decision gates (verbatim from `docs/PHASE3_ROADMAP.md`)
1. **Writing into managed repositories.** Phase 3 is the first phase that must: hook configuration and agent files go into a project's `.claude/` folder. Every install must be reversible and recorded.
2. **What a blocked action does:** stop the session and ask, or log and continue.
3. **Where recorded test evidence lives:** move `evidence/test-runs.jsonl` into the database, or keep the file as the source of truth.

None of these has been answered. Phase 3, commit, push and deployment each remain separate approvals. **Readiness for Phase 3:** the interface work does not block it and changes nothing it depends on; the two pending validations above should be done first, because Phase 3 builds on agent files that have not yet been loaded by Claude Code.

## Resource usage
- API spend: $0. No model call was made in this phase or any earlier one.
- Build-session usage: not measured.

## Deviations
- Canvas 2D in place of a "genuinely dimensional" renderer (see limitations).
- Two existing test expectations were changed, both documented above.
- A still-orb setting, a search palette and a settings dialog were added as the brief's "utility controls".
- The first renderer and layout were written before the visual references were available, then revised.

## Changed files in this phase
```
Modified:  CLAUDE.md  playwright.config.ts  shared/features.ts
           src/App.tsx  src/styles.css
           src/pages/AgentHQ.tsx  src/pages/History.tsx  src/pages/MissionMonitor.tsx
           src/pages/Policies.tsx  src/pages/Projects.tsx  src/pages/PromptLab.tsx
           tests/e2e/flow.spec.ts  tests/e2e/screenshots.spec.ts
           evidence/test-runs.jsonl
New:       HANDOFF_PHASE2_1.md
           src/state.ts  src/orb/topology.ts  src/orb/OrbCanvas.tsx  src/orb/Orb.tsx  src/orb/Branch.tsx
           src/pages/Home.tsx  src/pages/Mission.tsx  src/pages/AgentInspector.tsx  src/pages/records.ts
           tests/unit/topology.test.ts  tests/e2e/orb.spec.ts
           evidence/phase2.1-measurements.json  evidence/logs/025…038
           evidence/screenshots/phase2.1/ (49 PNGs + 4 in progress/)
Untouched: everything under server/, shared/schemas.ts, package.json, the Phase 1 and Phase 2 screenshots
```

## Final git status
Branch `main` at `a4faa57`, nothing staged, nothing committed. `git status --short` lists 21 modified tracked files and 46 untracked entries (Phase 2 and Phase 2.1 together, including each new evidence log and the two screenshot folders). Local ref `refs/checkpoints/phase2-baseline` → `9c60a48`. `data/` is ignored by Git and holds the live database and its backup.

## Addendum: red, black and gold glass theme (2026-12-03, after the handoff above)
- At the user's request the navy and pale-yellow theme was replaced with red, black and gold, and every menu surface was restyled as translucent, blurred glass: a floating capsule menu bar, a floating tab-bar capsule on phones, rounded glass panels with a bright top edge, and pill-shaped controls. Gold marks the primary action and the user's own items; red marks the current place, recommendations and warnings.
- Styling only: `src/styles.css`, six neutral tint values in `src/orb/OrbCanvas.tsx`, and an optional `SHOT_DIR` output folder in `tests/e2e/screenshots.spec.ts`. No behaviour, markup, server or test expectation changed.
- **The orb is red, black and gold too** (second request, same day). The six field colours in `src/orb/topology.ts` changed from the brief's palette (gold, violet, cyan, emerald, silver-blue, rose) to gold, crimson, amber, champagne, bronze and scarlet. This departs from the colour table in the Phase 2.1 brief, by the user's instruction. Agent dots, branch views, labels and legend all take their colour from the same six values, so they changed with it.
- **Trade-off:** the six fields are closer in colour than before, especially scarlet next to crimson and amber next to gold. Function is still carried by each field's glyph, label and position, never by colour alone.
- Verification: run 39 `npx playwright test`, exit 0, 68 passed, 31 skipped by design; run 40 desktop captures after a CSS-only follow-up, exit 0, 42 passed; run 41 `npx playwright test` after the orb recolour, exit 0, 68 passed, 31 skipped by design. Typecheck clean. Unit and restart checks were not re-run because no code they cover changed.
- Screenshots: `evidence/screenshots/red-gold-glass/` (49 captures, all retaken in run 41 with the red, black and gold orb). The `phase2.1/` set still shows the earlier navy theme and original field colours.
