# Handoff: Phase 2 (Prompt Intelligence and Agent Factory)

- Date: 2026-12-03
- Repository: https://github.com/cjordan24/ultronunited (branch `main`), checked out at `~/Desktop/ultron united/ultronunited`. Not deployed.
- Moved on 2026-12-03 from `~/Desktop/ultronunited` into the new `~/Desktop/ultron united/` folder, together with the other three code projects.
- **Phase 2 work is uncommitted.** It sits in the working tree on top of commit `a4faa57`. Nothing was committed or pushed.
- Environment: macOS (Darwin 24.6, x86_64), Node 22.12.0 at `~/.local/node/bin`, `@anthropic-ai/sdk` 1.16.0 (new dependency).
- No `ANTHROPIC_API_KEY` was available on this machine during the build.

## Decisions the user made before work started
| Decision | Answer |
| --- | --- |
| Phase 2 | Approved |
| Model access | API key in the server's environment (`ANTHROPIC_API_KEY`) |
| Writing into managed repositories | No. Export-only |
| Default model and cap | Sonnet 5.5, $1 per model call |
| Added request | A switch between Sonnet 5.5 and Haiku 5.5 |
| Cost ranges | Approved (about $0.03 to $0.25 per Sonnet analysis; estimates, not measurements) |

## Completed work, against the proposed acceptance criteria

| Criterion | Result | Evidence |
| --- | --- | --- |
| A prompt can be analysed with no key (pre-pass only) | Met | Unit "without an API key"; e2e "analyse a prompt with no API key" |
| A prompt can be analysed with a key (full analysis) | **Partly met** | Tested against a stand-in model that implements the same interface as the real client. No real API call has been made |
| No analysis output becomes a `user` item without Accept | Met | Unit assertions on every analysis path; e2e checks the badge changes only after Accept |
| A scope-change request can be raised, approved, declined; each outcome is in the export | Met | Unit and e2e "scope-change requests" |
| The factory produces a team, justifies each member, and declines a specialist that duplicates a permanent agent | Met | Unit "agent factory" (4 tests); e2e "agent factory builds a justified team" |
| Generated agent files load in Claude Code without warnings | **Not checked** | Format is asserted by tests, but no file was loaded into Claude Code |
| Token usage shown is the figure the API reported, or labelled an estimate | Met for the stand-in | Usage is stored exactly as returned; pre-run figures are labelled estimates in the UI |

## What was built
1. **Deterministic pre-pass** (`server/prepass.ts`). Finds file paths in the prompt and checks each against the repository, finds code identifiers and where they occur (`git grep`), attaches project context, and flags approval-sensitive wording in seven categories (deploy, delete, migrate, force, publish, secrets, dependency).
2. **Model analysis** (`server/llm.ts`, `server/analysis.ts`). One structured-output call that fills the assignment sections. The reply is validated with Zod and rejected whole on any mismatch. A path the model names is kept only if it exists in the repository. Optional improvements go to a separate list and never into tasks.
3. **Sonnet 5.5 / Haiku 5.5 switch.** A default model setting plus a per-analysis selector that shows an estimated cost for each model. Only these two models are accepted.
4. **Hard spending cap.** Input tokens are counted first. A call whose input alone would break the cap is not sent, and the reply length is limited so the worst case stays under the cap.
5. **Scope-change requests.** Raise, approve, decline. Approval appends the work as a user item that points back at the request. A decision is final. The original prompt is never touched.
6. **Dynamic Agent Factory** (`server/factory.ts`). Five specialist templates (frontend, backend, database, tests, documentation). The team is a pure function of the accepted items, so it is repeatable. Work a permanent agent already does gets no specialist. The team is kept within the resource profile by folding tasks into fewer specialists. The model is asked for a specialist only for tasks nothing else covers.
7. **Exports.** Specialist agent files, a team manifest, and a Subagent Deployment Instructions block. All state that nothing has been launched.
8. **Editable permanent agents.** Stored in the database, seeded insert-only, with a restore-to-built-in action. A supervisor cannot be given `Edit` or `Write`.
9. **Audit log.** Every change is recorded as action, record id and time. Request bodies are never logged.

## Test results (runs recorded this session)

| Run | What | Exit | Notes |
| --- | --- | --- | --- |
| 13–16 | typecheck, unit, restart check, e2e | 0 | Phase 1 re-verified after the folder move, before any Phase 2 change |
| 17 | `vitest run` | 1 | 35 passed, 1 failed. **App defect:** a "capture screenshots of the reports page" task went to the frontend specialist instead of the Visual Documentation Agent. Fixed in `server/factory.ts` (permanent-agent coverage is matched first) |
| 18 | `vitest run` | 0 | 36 passed |
| 19 | `playwright test` | 1 | 5 passed, 1 failed, 17 not run. **App defect:** the new scope-request form reused the `.section` class, making a Phase 1 locator ambiguous. Fixed in the app; the Phase 1 test was not changed |
| 20 | `playwright test` | 1 | 9 passed, 1 failed, 13 not run. **Test defect** in a new test: it expected one specialist, but the approved Excel-export task correctly goes to the Backend Implementer. Expectation corrected |
| 21 | `playwright test` | 0 | 23 passed (11 acceptance, 12 screenshot captures) |
| 22 | `tsc --noEmit` | 0 | Final |
| 23 | `vitest run` | 0 | Final, 36 passed (19 Phase 1, 17 Phase 2) |
| 24 | `node tests/restart-check.mjs` | 0 | Final |

Every retry carried a recorded reason. No test was skipped, deleted or weakened. Run 21 is the last browser run; the only edits after it were the version string, `CLAUDE.md` and documentation.

Also checked by hand: the live app's Phase 1 database was upgraded in place by restarting on the new code. All four registered projects were kept, nine agents were seeded, and settings read Sonnet 5.5 with a $1 cap.

## Screenshots
`evidence/screenshots/phase2/{desktop,mobile}-{projects,prompt-lab,agent-hq,mission-monitor,history,policies}.png`, captured from the running app after the acceptance flow. Each capture asserts no horizontal overflow. The Phase 1 screenshots are unchanged.

## Architectural decisions
1. **`@anthropic-ai/sdk`, not the Agent SDK.** The roadmap left the choice open. Analysis is a single request and response, so the plain Messages API is the smaller dependency.
2. **Structured outputs, validated twice.** The API constrains the reply to the schema, and Mission Control validates it again with the same Zod schema before using any of it.
3. **The model client is an interface** (`LlmClient`). Tests inject a stand-in, so the suite never makes a network call or spends money.
4. **Cost is computed, not read.** Reported tokens are multiplied by list prices dated 2026-11-03 held in `shared/schemas.ts`. The UI says so.
5. **The team is computed on request, not stored.** Only model-defined specialists are stored, because they cannot be recomputed.
6. **Only accepted items count** towards a team. Unaccepted recommendations are ignored.
7. **Audit entries are derived from the route**, so no handler can forget to log and no body can leak into the log.

## Incomplete work and known limitations
- **No real model call has been made.** Everything about the model path is tested against a stand-in. The first real analysis needs `ANTHROPIC_API_KEY` set when starting the app, and should be watched.
- **Exported agent files have still not been loaded into Claude Code.**
- **A declined or cut-off reply is reported, not retried.** There is no fallback to another model.
- **Template matching is by keywords and file extensions.** It can put a task with the wrong specialist; the task wording decides. Tasks nothing matches are listed as uncovered.
- **Installing agents into a project was moved to Phase 3**, as decided. The feature ledger now lists it there.
- **Budgets and rules are still advisory.** Nothing is enforced on a running session. (Phase 3 and 5)
- **Haiku 5.5 long-prompt pricing** (over 100,000 tokens) is applied from the counted input size; cache pricing is included in the formula but caching is not used.
- **The audit log has no retention limit** and shows the latest 200 entries.
- **`node` is not on the default PATH on this machine.** Use `export PATH=~/.local/node/bin:$PATH`.

## Unresolved failures
None. The three failures above were diagnosed and fixed.

## Resource usage
API spend for this phase: $0. No model call was made. Usage of the build session itself was not measured.

## Deviations from the plan
- Used the Messages API through `@anthropic-ai/sdk` in place of the Agent SDK named in the roadmap.
- Added the Sonnet/Haiku switch and per-model cost estimate at the user's request.
- Added a restore-to-built-in action for edited agents; it was not listed.
- "Editing permanent agents and installing them" was split in the ledger: editing is Phase 2, installing is Phase 3.
- Nothing from Phases 3–6 was implemented.

## Recommended next steps
1. Decide whether to commit and push the Phase 2 working tree.
2. Start the app with a key (`ANTHROPIC_API_KEY=… npm start`) and run one real analysis on Haiku 5.5 first, then Sonnet 5.5, and compare the reported cost with the estimate.
3. Load one exported agent file in Claude Code and confirm it produces no warnings.
4. Answer the three decisions at the top of `docs/PHASE3_ROADMAP.md` and approve Phase 3 before any of it is started.

## Changed files
```
Modified:  CLAUDE.md  package.json  package-lock.json  playwright.config.ts
           server/app.ts  server/db.ts  server/render.ts  server/store.ts
           shared/features.ts  shared/schemas.ts
           src/pages/AgentHQ.tsx  src/pages/History.tsx  src/pages/PromptLab.tsx  src/styles.css
           tests/e2e/flow.spec.ts  tests/e2e/screenshots.spec.ts
           evidence/test-runs.jsonl
New:       HANDOFF_PHASE2.md  docs/PHASE3_ROADMAP.md
           server/analysis.ts  server/factory.ts  server/llm.ts  server/prepass.ts
           src/pages/Analysis.tsx  tests/unit/phase2.test.ts
           evidence/logs/013…024  evidence/screenshots/phase2/ (12 PNGs)
```
