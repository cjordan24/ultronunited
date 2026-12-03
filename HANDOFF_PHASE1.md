# Handoff: Phase 1 (Foundation and Project Registry)

- Date: 2026-12-03
- Repository: https://github.com/cjordan24/ultronunited (branch `main`), checked out at `~/Desktop/ultronunited`. Not deployed.
- Moved on 2026-12-03 from the original local folder `~/Desktop/codestar-mission-control`; recorded evidence in `evidence/` still shows that earlier path.
- Code commit tested: `eab1816`. Screenshots and final test runs were taken from that commit.
- Environment: macOS (Darwin 24.6, x86_64), Node 22.12.0 at `~/.local/node/bin`, Claude Code 2.1.334

## Original objectives
The ten Phase 1 items in section 18 of the master prompt: repository and app foundation, local server and frontend, SQLite database, project registry, six navigation areas, standing policy library, permanent agent library, prompt input with structured assignment export, handoff template, and a Phase 2 roadmap.

## Completed work, against the acceptance criteria

| Criterion | Result | Evidence |
| --- | --- | --- |
| Application launches | Met | Runs 6 and 9 start the real server process |
| Project can be registered and reopened | Met | e2e "register a project, edit it, and reopen it after a reload" |
| Project data persists after restart | Met | Run 6 (two separate processes, same data directory); unit "persists projects and edited policies across a restart" |
| Global and project policies viewable and editable | Met | e2e "view and edit global and project-specific policies" |
| Permanent agents inspectable and exportable | Met | e2e "inspect and export permanent agents" (Markdown file and JSON manifest downloaded and parsed) |
| Prompt entry and structured assignment export | Met | e2e "enter a prompt, structure it, and export…" (Markdown and JSON) |
| Original prompts preserved | Met | Byte-for-byte assertions in unit and e2e; SQLite trigger rejects any update |
| Implemented vs. planned is distinguished | Met | `shared/features.ts` ledger rendered in every module; e2e checks Mission Monitor shows nothing implemented |
| Relevant tests executed and recorded | Met | `evidence/test-runs.jsonl`, 9 runs, logs in `evidence/logs/` |
| Desktop and mobile screenshots from the running app | Met | 12 files in `evidence/screenshots/phase1/` |
| Known failures and incomplete functionality documented | Met | Sections below |
| Phase 2 handoff generated | Met | This file and `docs/PHASE2_ROADMAP.md` |

## Test results (all runs, in order)

| Run | What | Exit | Notes |
| --- | --- | --- | --- |
| 1 | `tsc --noEmit` | 0 | Server and shared code only (UI not yet written) |
| 2 | `vitest run` | 0 | 19 passed |
| 3 | `playwright test` | 1 | 3 passed, 1 failed, 15 not run. **Cause: app defect.** Field hints sat inside `<label>`, so the accessible name of "Rule" included its hint. Fixed in `src/ui.tsx` (label `for` + `aria-describedby`) |
| 4 | `playwright test` | 1 | 5 passed, 1 failed, 13 not run. **Cause: test defect.** A non-waiting read on a locator that matched both the entry textarea and the saved prompt. Test now waits for the saved prompt; the byte-for-byte assertion is unchanged |
| 5 | `playwright test` | 0 | 19 passed |
| 6 | `node tests/restart-check.mjs` | 0 | Real-process restart persistence |
| 7 | `tsc --noEmit` | 0 | Final, whole project |
| 8 | `vitest run` | 0 | Final, 19 passed |
| 9 | `playwright test` | 0 | Final, 19 passed (7 acceptance, 12 screenshot captures) |

Runs 7–9 followed one more code change (branch detection for repositories with no commits). Retries 4 and 5 each carried a recorded reason. No test was skipped, deleted, or weakened. There is no wider regression suite to run: these are all the tests in the repository.

## Screenshots
`evidence/screenshots/phase1/{desktop,mobile}-{projects,prompt-lab,agent-hq,mission-monitor,history,policies}.png`

- Desktop: 1440×900, dark theme. Mobile: Pixel 7 profile, light theme. Full-page captures from the running app using data created by the acceptance flow.
- Each capture also asserts there is no horizontal overflow.
- Known artefact: in mobile full-page images the fixed bottom tab bar is drawn at the first screen's bottom edge, part-way down the image. On a device it stays at the bottom of the screen.

## Architectural decisions
1. **`better-sqlite3`, not `node:sqlite`.** The installed Node 22.12 does not ship the built-in module.
2. **`node:http` with a route table, no web framework.** About 25 routes; a framework added nothing measurable.
3. **One package, `shared/` imported by both sides.** Zod schemas are the single definition of every shape.
4. **Permanent agents are constants in code** (`server/agents.ts`). Phase 1 only inspects and exports them. Phase 2 moves them to a table so they can be edited.
5. **Constitution seeding is insert-only**, so user edits survive restarts and upgrades.
6. **`original_prompt` immutability is enforced in the database** (trigger), not only in the API.
7. **Provenance on every assignment item** (`user` / `mission-control`). In Phase 1 the only pre-filled items are approval rules copied from enabled policies.
8. **Loopback bind plus `Host`/`Origin` checks** to block DNS rebinding and cross-site requests.
9. **Playwright pinned to 1.65.1** to reuse the browsers already cached on this machine.
10. **Test evidence is file-based** (`scripts/record-test.mjs` → JSONL + logs). The recorder refuses to re-run a failing command without a `--note`. Phase 3 moves this into the database.

## Agent assignments
One research agent verified subagent, `--agents`, SDK, and hook-event formats against the official docs. Everything else was done in the main session. No agents were generated or launched by Mission Control itself; it cannot do that yet.

## Incomplete work and known limitations
- **Prompt analysis is manual.** Mission Control does not analyse prompts; the user fills in the sections. (Phase 2)
- **No Dynamic Agent Factory, no Subagent Deployment Instructions export, no scope-change requests.** (Phase 2)
- **Rules are not enforced.** They are stored and exported only. (Phase 3)
- **Mission Monitor is an empty, clearly labelled placeholder.** No sessions, events, or usage. (Phase 5)
- **History holds handoffs only.** No Git history reading, decision records, feature inventory, or in-app screenshot gallery. (Phase 4)
- **Resource profiles are advisory defaults**, not measurements and not enforced.
- **Agents holding `Bash` are not truly read-only.** They lack `Edit`/`Write`, but agent frontmatter cannot restrict individual shell commands. The UI says so. Real restriction needs hooks. (Phase 3)
- **The exported agent files have not been loaded into Claude Code.** Their format follows the docs and is checked by tests, but no session was started with them.
- **Project scan covers npm scripts** and a few marker files (pytest.ini, Cargo.toml, go.mod). Other ecosystems show no commands.
- **No audit log yet.** (Planned for Phase 2)
- **The client bundle includes Zod** (344 kB, 105 kB gzipped) because schemas are shared. Irrelevant locally; noted for completeness.
- **`node` is not on the default PATH on this machine.** Use `export PATH=~/.local/node/bin:$PATH`.

## Unresolved failures
None. Both failures above were diagnosed and fixed.

## Resource usage
Not measured. Mission Control does not track usage yet, and no figures were recorded for this build session beyond test durations in `evidence/test-runs.jsonl`.

## Deviations from the plan
- Added `tests/restart-check.mjs` and `scripts/record-test.mjs`. Neither was listed, but both exist to produce evidence the acceptance criteria ask for.
- Relevant-file verification in Prompt Lab was not explicitly listed for Phase 1; it is a deterministic check that the spec's "relevant source files, when verified" needs, and costs about ten lines.
- Nothing from Phases 2–6 was implemented.

## Recommended next steps
1. Open the app (`npm start`) and try the flow with a real project.
2. Answer the three decisions at the top of `docs/PHASE2_ROADMAP.md` (LLM authentication and billing, whether Phase 2 may write into managed repositories, default models).
3. Approve Phase 2 before any of it is started.

## Changed files
All files are new (first commit).

```
.gitignore  CLAUDE.md  HANDOFF_PHASE1.md  README.md  index.html
package.json  package-lock.json  playwright.config.ts  tsconfig.json  vite.config.ts
docs/PHASE2_ROADMAP.md
shared/features.ts  shared/schemas.ts
server/agents.ts  server/app.ts  server/constitution.ts  server/db.ts  server/http.ts
server/index.ts  server/render.ts  server/scan.ts  server/store.ts
src/App.tsx  src/api.ts  src/main.tsx  src/styles.css  src/ui.tsx
src/pages/AgentHQ.tsx  src/pages/History.tsx  src/pages/MissionMonitor.tsx
src/pages/Policies.tsx  src/pages/Projects.tsx  src/pages/PromptLab.tsx
scripts/record-test.mjs
tests/restart-check.mjs  tests/unit/api.test.ts  tests/e2e/flow.spec.ts  tests/e2e/screenshots.spec.ts
evidence/test-runs.jsonl  evidence/logs/001…009  evidence/screenshots/phase1/ (12 PNGs)
```
