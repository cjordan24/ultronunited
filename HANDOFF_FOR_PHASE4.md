# Handoff for Phase 4 (Historian and Visual Documentation)

- Written: 2026-12-03, after Phase 3 and its follow-up fixes. **Phase 4 has not been started and needs your approval.**
- Repository: https://github.com/cjordan24/ultronunited (branch `main`), checked out at `~/Desktop/ultron united/ultronunited`. Not deployed.
- This file is the starting brief for whoever builds Phase 4. What Phase 3 delivered, with evidence, is in `HANDOFF_PHASE3.md`.

## Where the project stands
| Phase | State |
| --- | --- |
| 1 Foundation and Project Registry | Done |
| 2 Prompt Intelligence and Agent Factory | Done; real model analysis verified on 2026-12-03 |
| 2.1 Orb interface | Done |
| 3 Scope and Regression Enforcement | Done, including the gap fixes listed in `HANDOFF_PHASE3.md` |
| 4 Historian and Visual Documentation | **Not started** |
| 5 Live Claude Code Supervision | Not started |
| 6 Advanced Multi-Agent Orchestration | Not started |

## What Phase 4 is
The capability ledger (`shared/features.ts`) lists four Phase 4 items, all currently marked planned:

1. **Projects:** feature inventory, and detection of duplicate or obsolete implementations.
2. **History:** reading Git history; comparing commits and releases.
3. **History:** architectural decision records, known bugs, failed approaches.
4. **History:** screenshot baselines, before-and-after comparison, visual diffing, galleries.

No fuller brief for Phase 4 exists in the repository. The proposals below are mine, drawn from those four lines, the two agent definitions that depend on them (Project Historian, Visual Documentation Agent) and the rules in `CLAUDE.md`. Treat them as a draft for you to correct.

## Decisions needed before work starts
Each has my recommendation first.

1. **How screenshots get into Mission Control.**
   - *Recommended:* Mission Control only collects image files that a session or agent has already produced in a folder you name per project. It never launches the project's application.
   - *Alternative:* Mission Control starts the project's documented command and drives a browser itself. This breaks the standing rule that nothing from a managed project is executed, and belongs with Phase 5 supervision.
2. **Where screenshot baselines are kept.**
   - *Recommended:* copied into Mission Control's own `data/` folder, keyed by project and commit, with a size limit. The managed repository is not written to.
   - *Alternative:* left in the managed repository and referenced by path. Cheaper, but a baseline disappears if the file is moved or deleted.
3. **A pixel-comparison library.** Visual diffing needs one; the project has none at run time. *Recommended:* add `pixelmatch` and `pngjs` (small, no native code). This is a new dependency, so it needs your approval under the repository's rules.
4. **How much Git history is stored.**
   - *Recommended:* read on demand with read-only Git commands, storing only commit identifiers, dates, authors' names as Git reports them, subject lines and changed-file lists, up to a limit per project (for example the latest 500 commits). Diffs are read when viewed and not stored.
   - *Alternative:* store full diffs for search. Larger, and commit content can include secrets.
5. **Who writes decision records, known bugs and failed approaches.**
   - *Recommended:* you enter them, with a deterministic import that offers candidates from existing handoff files. Any model summarising is a separate, explicit, capped action like today's "Analyse with model".
   - *Alternative:* the Project Historian drafts them automatically from history. That is a paid model call per project and needs a budget.
6. **How duplicates and obsolete code are detected.**
   - *Recommended:* deterministic signals only (same exported name in two files, files with no remaining importers, near-identical file names), always shown as "candidates", never as findings.
   - *Alternative:* a model pass over the file list. More reach, more cost, more false confidence.
7. **Whether final handoffs should be pre-filled now.** The ledger assigns "final handoffs populated from recorded execution evidence" to Phase 5. Phase 3 already stores test runs and blocked actions, so the test-results and unresolved-failures sections could be pre-filled in Phase 4. *Recommended:* yes, as a small addition, labelled with where each line came from.

## Proposed work, in dependency order
1. **History reader** (`server/history.ts`): read-only `git log`, `git diff --stat` and `git show` through `execFile` with fixed arguments, a timeout and an output limit, in the style of `server/scan.ts`. Rename detection from Git, not from guesswork.
2. **Commit and release comparison:** pick two commits or tags; show changed files, counts, and which missions' accepted files they touch.
3. **Records:** three new record types per project (decision, known bug, failed approach), each with a date, the commit or handoff it rests on, and who entered it. Schema migration 5.
4. **Feature inventory:** a per-project list you maintain, seeded from candidates found by the scan (routes, pages, exported components, package scripts). Duplicate and obsolete candidates listed beside it.
5. **Screenshot store:** collect from the agreed folder, record the commit and viewport for each image, keep a baseline per screen.
6. **Comparison and gallery:** side-by-side and difference views; a gallery per mission and per commit.
7. **Interface:** the History workspace gains the timeline of commits, the records and the gallery; the Memory field on the orb links to them. The Projects workspace gains the inventory. Ledger entries flip to implemented only as each is tested.
8. **Agents:** update the Project Historian and Visual Documentation definitions only where a new capability changes what they should be told. They remain supervisors.

## Proposed acceptance criteria
- Every history statement shown cites the commit it came from, and reading history leaves the managed repository byte-identical.
- A commit comparison for a repository with a rename reports the rename, not a delete and an add.
- Two screenshots of the same screen that differ are reported as different with the changed region shown; two identical ones are reported as identical. No mock-up or generated image is ever presented as a screenshot.
- A screenshot with no recorded commit is labelled as such rather than assigned one.
- Duplicate and obsolete results are labelled candidates, and each names the evidence.
- No model call happens without an explicit action that shows its estimated cost.
- All existing tests still pass, and no existing test is weakened.

## Contracts Phase 4 must not break
- `original_prompt` stays immutable. Recommendations become requirements only through Accept or an approved scope-change request.
- The only writer into a managed repository is `server/install.ts`, under `.claude/`, on explicit install. Phase 4 as recommended needs no new write.
- Repository contents, commit messages and hook payloads are untrusted data: displayed as text, never executed, never used to build a command.
- The server stays on loopback and keeps refusing foreign `Host` and `Origin` headers.
- Model calls go through `server/llm.ts` only, under the spending cap.
- The orb shows no execution state that is not a stored record.
- Tests must never install enforcement into this repository. The browser tests register it as the "Mission Control" project, and installed hooks block edits whenever the server is down.

## How to verify the starting point
Prefix with `export PATH="$HOME/.local/node/bin:$PATH"`:
`npx tsc --noEmit` · `npx vitest run` · `node tests/restart-check.mjs` · `npx vite build && npx playwright test`

Run tests through `node scripts/record-test.mjs "<label>" -- <command>`. Expected results at this point are in the verification table of `HANDOFF_PHASE3.md`.

## Carried over, not part of Phase 4 unless you say so
- **Cost estimate undercounts input** by about half, because it leaves out the output schema. The cap is unaffected. Not yet corrected.
- **Cut-off reply check against the real API:** a mode for it now exists (`npx tsx scripts/real-analysis-check.ts --cutoff --confirm-spend`, at most $0.02), but it has not been run, because no key is set on the build machine. A declined reply cannot be provoked on demand and remains tested with a stand-in only.
- **Remaining Phase 3 limits:** see the limitations section of `HANDOFF_PHASE3.md`. The main one: a shell command whose text does not name the file it writes is only caught after it has run, and the change is not undone.
- **Agent and model limits in resource profiles** are still advisory (Phase 5).
- **Deployment** has never been requested.

## Machine notes
- Node 22.12.0 is at `~/.local/node/bin` and is not on the default path.
- No `ANTHROPIC_API_KEY` on this Mac. The real analysis was run on your other Mac.
- During the Phase 3 live checks, Claude Code added `**/.claude/settings.local.json` to your global Git ignore file (`~/.config/git/ignore`). That is its normal behaviour when it writes that file; it means installed hook settings no longer show as untracked in your projects.
- Your live database is at schema version 2 until the app is next started; it will then move to version 4 (new tables only; existing rows are unchanged). A copy from before Phase 2.1 is at `data/mission-control.pre-phase2.1.backup.db`.
