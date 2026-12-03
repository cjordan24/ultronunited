# Handoff for Phase 6 (Advanced Multi-Agent Orchestration)

- Written: 2026-12-03, after Phase 5. **Phase 6 has not been started and needs your approval.**
- Repository: https://github.com/cjordan24/ultronunited (branch `main`), checked out at `~/Desktop/ultron united/ultronunited`. Not deployed: you chose to skip deployment on 2026-12-03.
- This file is the starting brief for whoever builds Phase 6. What Phase 5 delivered, with evidence, is in `HANDOFF_PHASE5.md`.

## Where the project stands
| Phase | State |
| --- | --- |
| 1 Foundation and Project Registry | Done |
| 2 Prompt Intelligence and Agent Factory, 2.1 Orb interface | Done |
| 3 Scope and Regression Enforcement | Done |
| 4 Historian and Visual Documentation | Done |
| 5 Live Claude Code Supervision | Done; three small real sessions run on 2026-12-03 |
| 6 Advanced Multi-Agent Orchestration | **Not started** |

## What Phase 6 is
The capability ledger (`shared/features.ts`) has one Phase 6 line, marked planned: **"Worktree-isolated multi-agent orchestration"** (Mission Monitor).

No fuller brief exists. The proposals below are mine, drawn from that line, from what Phase 5 can and cannot do, and from the rules in `CLAUDE.md`. Treat them as a draft for you to correct.

What Phase 5 leaves open, and Phase 6 would close:
- One session per project, working directly in your checkout. Two agents cannot work at once without touching each other's files.
- The whole mission goes to one session, which decides for itself whether to use the team.
- A session's changes land in your working folder as it makes them. There is no point at which you accept or reject them as a whole.

## Decisions needed before work starts
Each has my recommendation first.

1. **Where an orchestrated agent works.**
   - *Recommended:* each agent session gets its own Git worktree on its own new branch, created by Mission Control with `git worktree add`, in a folder under Mission Control's `data/`, outside your checkout. Your working folder and current branch are not touched while agents run.
   - *Alternative:* let Claude Code make the worktree (`claude --worktree`). Less code, but Mission Control would not choose the location or the branch name, and I have not seen how it cleans up.
   - Either way this is **a new kind of write into a managed repository**: `git worktree add` and a new branch change `.git`. Today the only writer is the installer, under `.claude/`. It needs your approval as a change to that rule.
2. **How the work is divided.**
   - *Recommended:* by the team the mission already has. Each implementing agent (a specialist, or a permanent agent that may edit) becomes one unit of work, with the tasks and files the factory already assigned to it. Deterministic: no model call decides the split. You see the plan and can remove a unit before starting.
   - *Alternative:* a model plans the split. More flexible, costs a call, and its plan would need your acceptance like any other recommendation.
3. **How many run at once.**
   - *Recommended:* up to the resource profile's agent limit (1, 3 or 5), with units whose files overlap run one after another, not together.
   - *Alternative:* strictly one at a time. Safer and slower; isolation then only protects your checkout.
4. **How hooks reach a worktree.**
   - *Recommended:* the mission's enforcement is installed into each worktree's own `.claude/` when the worktree is made, narrowed to that unit's files, and removed with the worktree. The reversible installer already does this for one folder; it would be extended to take a folder.
   - *Alternative:* rely on the main checkout's install. It does not apply: a worktree is a different folder and `.claude/settings.local.json` is not shared.
5. **How results come back.**
   - *Recommended:* Mission Control never merges. When a unit ends, it shows the branch, the commits and the changed files against the starting commit, and whether a trial merge into your branch would conflict (computed with `git merge-tree`, which writes nothing). You merge yourself, or press **Remove** to delete the worktree and branch.
   - *Alternative:* a **Merge** button that merges a finished branch into your current branch when the trial is clean. Convenient, but it changes your branch, and a merge that passes Git can still be wrong.
6. **Who commits inside a worktree.**
   - *Recommended:* the agent session, as it works, which hooks already allow for agents that may edit. Uncommitted changes left at the end are shown as such and kept until you remove the worktree.
   - *Alternative:* Mission Control commits whatever is left. That would put commits in your repository under its name.
7. **Verification by supervisors.**
   - *Recommended:* after an implementing unit ends, the Regression Controller runs as a read-only session (Plan only mode) in that unit's worktree, if it is on the team, and its closing report is stored beside the unit. This is what the unused state "Verifying" would mean.
   - *Alternative:* leave verification out of Phase 6. Smaller, and "Verifying" stays unused.
8. **Spending.**
   - *Recommended:* one spending limit for the whole run, set at launch, divided equally among the units as each one's own limit; and one time limit for the run. A unit that hits its limit ends as Blocked and the others continue.
   - *Alternative:* a limit per unit, set by hand.
9. **Which real checks I may run.** Phase 5's subagent, limit and Plan only paths have still only been seen with the stand-in program. *Recommended:* allow me up to $1 of real Haiku 5.5 sessions in throwaway repositories to check Phase 6 end to end and those Phase 5 paths, reported line by line as before.

## Proposed work, in dependency order
1. **Worktree manager** (`server/worktrees.ts`): create, list and remove a worktree and its branch through `execFile` with fixed arguments, in the style of `server/history.ts`. Refuses a path outside its own folder, a branch name it did not generate, and removal of a worktree with unmerged commits unless you confirm.
2. **Installer takes a folder:** install and uninstall enforcement into a worktree, with a per-unit file scope. The single active install per project becomes one per folder.
3. **Run plan:** from the mission's team, the units, their files, their order, and which may run together. Shown before anything starts. Schema migration 7 (runs, units).
4. **Orchestrator:** starts each unit as a Phase 5 session in its worktree, up to the concurrency limit; enforces the run's limits; stops everything on **Stop run**. The one-session-per-project rule becomes one per folder.
5. **Verification step** (if decision 7 is yes).
6. **Results:** per unit, the branch, commits, changed files and trial-merge result; **Remove** for the worktree and branch.
7. **Interface:** the mission page's Run step offers "One session" (Phase 5) or "Orchestrated run"; Mission Monitor shows a run with its units. The orb still shows no execution state that is not a stored record.
8. **Final handoff:** a run adds its units, branches and outcomes, marked "(from a run record)".
9. **Ledger:** the Phase 6 line flips to implemented only when tested.

## Proposed acceptance criteria
- While a run is in progress and after it ends, your checkout's working files, index and current branch are byte-identical to before, apart from the new branches and worktree entries in `.git`.
- Two units never run at the same time if their accepted files overlap.
- An edit outside a unit's own files is blocked in its worktree, even when the file is in another unit's scope.
- Removing a run's worktrees and branches leaves the repository as it was before the run, and the tests show it by hashing.
- Nothing is merged into your branch by Mission Control (under recommendation 5).
- A run's total reported cost is the sum of its units' reported costs; nothing is estimated.
- Stopping a run stops every unit, and no session is left running.
- All existing tests still pass, and no existing test is weakened. Tests never start the real Claude Code.

## Contracts Phase 6 must not break
- `original_prompt` stays immutable. Recommendations become requirements only through Accept or an approved scope-change request.
- A session is started only on your explicit, confirmed action, only under installed hooks, and never in a mode that skips permission checks.
- Repository contents, session output and hook payloads are untrusted data: never executed, never used to build a command.
- Cost is only what Claude Code reports. File contents and command output are not stored.
- The server stays on loopback.
- Tests must never install enforcement into this repository.

## Risks to weigh
- **Parallel sessions multiply spending and rate-limit use.** Three units is roughly three sessions' cost at once, on your Claude Code account.
- **Worktrees take disk space** and share one `.git`; a crashed run can leave worktrees behind. A clean-up action would list and remove them.
- **Dependencies are not shared:** a worktree has no `node_modules`, so a unit's test commands may fail until it installs them, which costs time in every unit.
- **Merging stays your job** under recommendation 5, including resolving conflicts between units.

## How to verify the starting point
Prefix with `export PATH="$HOME/.local/node/bin:$PATH"`:
`npx tsc --noEmit` · `npx vitest run` · `node tests/restart-check.mjs` · `npx vite build && npx playwright test`

Expected: 94 unit tests pass; 84 browser tests pass and 33 are skipped by design (runs 73 to 75 in `HANDOFF_PHASE5.md`).

## Carried over, not part of Phase 6 unless you say so
- The Phase 5 limitations in `HANDOFF_PHASE5.md`, chiefly the paths not yet seen with the real program.
- Two moderate audit warnings that come in through `@anthropic-ai/sdk`.
- The README's "What works today" table still describes Phase 1.
- The analysis cost estimate undercounts input; the cut-off check against the real API has not been run.
- Your live database is at schema version 2 until the app is next started; it will then move to version 6.
