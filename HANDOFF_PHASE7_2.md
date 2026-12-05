# Handoff: Phase 7.2 (Bot Farm visualization)

- Written: 2026-12-04. Request: replace the Bot Farm's text list with a collection of individual red and gold intelligence orbs, and reuse them in the project kit's Agents step. One small UI update.
- **Not committed, not pushed, not deployed.** The changes are in the working tree of `Desktop/Ultron United` on `main` (based on `8b82ede`), waiting for your authorization.
- No backend, API, dependency or `package.json` change. No WebGL: each orb is one SVG with CSS animation.

## What changed
- **Bot Farm:** a grid of nine orbs per page (3 × 3), name under each, in place of the list. The filter (All, Standard, Yours), New agent, Export and Import are unchanged. The central orb and the single inspector stay as they were.
- **Fitting:** the grid measures the room the inspector leaves. Where there is room it is 3 × 3 with the orb up to 92 px; on a short screen it drops to fewer rows and uses the existing pager.
- **Clicking an orb** opens the existing agent inspector, which now has a larger copy of the same orb beside the agent's facts. Copy file, Download, View file, Duplicate, Edit and Delete are the same.
- **Kit, Agents step:** the same orbs as toggle buttons (`aria-pressed`). Available agents are softly lit; selected ones have a ring, a stronger glow and a ✓ mark. The central orb dims everything not on the team, using the 7.1 `highlight` logic, unchanged. Nothing implies an agent is running.
- **Nine structures, one per standard agent:**

| Agent | Structure |
| --- | --- |
| Project Manager | Nucleus with orbiting pathways |
| Scope Controller | Nested hexagons |
| UI/UX Director | Symmetrical petal pattern |
| Software Architect | Square framework with corner nodes |
| Regression Controller | Concentric rings and a scanning sweep |
| Visual Documentation Agent | Iris blades and filaments |
| Resource Controller | Segmented rings |
| Integration and Release Manager | Pathways flowing to a point |
| Project Historian | Layered spirals and memory particles |

- **Custom agents** (`orbKindOf`, `src/orb/topology.ts`): a copy of a standard agent (id starting with its id) keeps its structure. Any other agent takes the structure of the field its own wording weighs most in, with a keyword split inside a field (UI words give the petals, architecture words the framework; screenshot words give the aperture, otherwise the scan; budget words give the segments, otherwise the hexagons). No wording at all gives the nucleus. Fixed rules only; no model call.
- **Motion:** slow rotations, breathing and a flowing dash. `prefers-reduced-motion` stops all of it (checked).

## Screenshots
`evidence/screenshots/phase7_2/`, same seeded data (one custom agent, one kit with three agents) before and after:

| View | Before | After |
| --- | --- | --- |
| Desktop Bot Farm (1440×900) | `before-desktop-bot-farm.png` | `after-desktop-bot-farm.png` |
| Mobile Bot Farm (390×844) | `before-mobile-bot-farm.png` | `after-mobile-bot-farm.png` |
| Agent inspector, desktop | `before-desktop-agent-inspector.png` | `after-desktop-agent-inspector.png` |
| Agent inspector, mobile | `before-mobile-agent-inspector.png` | `after-mobile-agent-inspector.png` |
| Kit Agents step, desktop | `before-desktop-kit-agents.png` | `after-desktop-kit-agents.png` |
| Kit Agents step, mobile | `before-mobile-kit-agents.png` | `after-mobile-kit-agents.png` |

The browser check also wrote its usual views at 1440×900, 390×844 and 844×390 into the same folder (files named `<size>-<view>.png`).

## Tests
Recorded in `evidence/test-runs.jsonl`, runs 117 to 122.

| Run | What | Result |
| --- | --- | --- |
| 117 | Cloud browser checks | Failed: a selector in my new check matched two buttons (the central orb's node and the grid tile). A check bug. |
| 118 | Cloud browser checks | Failed: the agent inspector overflowed by 17 px at 320×568. A real fault, shown to be the facts beside the orb, not the orb. |
| 119 | Cloud browser checks | All passed, after a smaller type size for the facts on small screens. |
| 120 | Root typecheck | Passed |
| 121 | `tests/unit/topology.test.ts` (touched file) | 6 passed |
| 122 | Cloud unit tests | 30 passed (23 before, 7 new in `cloud/tests/agentorb.test.ts`) |

Also, not in the ledger: `npm --prefix cloud run build` (typecheck and build) passed, including from a clean copy with no root `node_modules`, as Vercel builds it. One earlier run was stopped by hand after it hung: the script crashed but left its servers running; it now stops them on exit. No unrelated orchestration or e2e regressions were run.

**New checks (`cloud/scripts/browser-check.mjs`, section K), at all 7 sizes unless noted:**
- The Bot Farm and the kit Agents step: 1 to 9 tiles per page, every tile at least 44 px, none outside the inspector, no inspector or document overflow, one canvas. 3 × 3 at 1440×900 and 390×844.
- The agent inspector's orb is at least 64 px and does not overflow.
- At 1440×900 and 390×844: all nine standard agents plus the custom one are reachable through the pages; the Standard filter shows 9; a tile opens its inspector with the right structure; the custom agent gets the scanning rings; More still offers View file, Duplicate, Edit and Delete; Copy file, Download, New agent, Export and Import are present; toggling a kit agent updates the marks and the saved kit; the kit export still has the files and the prompt button.
- Reduced motion leaves every orb animation at `none`; with motion on, they run.
- Existing checks still pass: 11 views × 7 sizes with no document scroll, the four stations, duplicate and rename, save a tool and make a kit, the handoff reader, the old addresses and the passcode flow. One existing check changed its selector (`.rows li` to `.bots li`, for the Yours filter), not its meaning. `EVIDENCE_PHASE` now sets where the check writes, so a rerun doesn't overwrite the Phase 7.1 files.

Grid size per screen (`evidence/phase7_2-measurements.json`):

| Screen | Tiles per page | Orb |
| --- | --- | --- |
| 1440×900, 412×915 | 9 | 92 px |
| 1024×768 | 9 | 91 px |
| 390×844 | 9 | 84 px |
| 1280×720 | 9 | 80 px |
| 844×390 (phone landscape) | 3 | 64 px |
| 320×568 | 3 | 48 px |

## Not verified
- Real phones, an on-screen keyboard, screen readers and 200% zoom.
- The live site. Nothing is deployed, so https://lodestar-general.vercel.app still shows the 7.1 list.
- How the orbs look to someone with a motion or contrast need beyond reduced motion (the structures differ in shape as well as colour, but this was not tested with a user).

## Known limits
- At 320×568 and in phone landscape the spheres are small (48 and 64 px) and the grid shows three at a time; the rest are one page away.
- The kit step labels run together on narrow screens ("1 2 3 AGENTS 3 4"), and at 1440 the last label is clipped ("4 EXPOR"). Both were already so in 7.1; I did not change them.
- Names are cut to two lines under an orb, with the full name in the tooltip. A very long custom name is cut.
- The orb structure for a custom agent follows its wording, so rewording an agent can change its orb. That is by design.
- `CLAUDE.md` does not mention the agent orbs yet; I left it unchanged.

## Changed files
```
New:      cloud/src/AgentOrb.tsx  cloud/tests/agentorb.test.ts  cloud/scripts/screenshots-7-2.mjs
          HANDOFF_PHASE7_2.md  evidence/phase7_2-measurements.json  evidence/screenshots/phase7_2/
          evidence/logs/117–122
Changed:  cloud/src/panels/Agents.tsx  cloud/src/panels/Kits.tsx  cloud/src/cloud.css
          src/orb/topology.ts (orbKindOf, ORB_LOOK, OrbKind: additions only)
          cloud/scripts/browser-check.mjs  evidence/test-runs.jsonl
```

## How to verify
```sh
npm --prefix cloud ci && npm ci
npm --prefix cloud test                                   # 30 pass
npm --prefix cloud run build
EVIDENCE_PHASE=phase7_2 node cloud/scripts/browser-check.mjs   # "all checks passed"
node cloud/scripts/screenshots-7-2.mjs after              # the six screenshots
```

## Open decisions for you
- Commit, push and deploy: not done. Say the word and I will commit and push; Vercel builds from `main`.
- Whether to keep the extra browser-check screenshots in `evidence/screenshots/phase7_2/` or only the six before and after pairs.
