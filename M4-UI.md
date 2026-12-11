# M4 — The task manager in the one workspace

Successor `ultron-task-manager`, branch `task-manager`, 2026-12-11. Built under `HANDOFF-AGENT-TASK-MANAGER.md` § M4 after the Director approved M3. Code: `src/manager/` (new), plus small changes to `src/App.tsx`, `src/route.ts`, `src/workspace.tsx`, `src/panels/CorePanel.tsx`, `src/styles.css` and `shared/features.ts`. Tests: `tests/e2e/manager.spec.ts`. Screenshots: `evidence/screenshots/m4/`.

## Where it lives

The task manager is a state of the one inspector, with an address. It adds no page, orb, navigation bar or drawer. The header, orb, composer and the one Stop are unchanged, and the old addresses still resolve.

| Address | Inspector (`aria-label`) | What it shows |
|---|---|---|
| `#/workflow` | Task manager inspector | the project's workflows, or the way to import one |
| `#/workflow/new/import`, `#/workflow/<id>/import` | Import inspector | file choice, preview, confirmation |
| `#/workflow/<id>` | Task manager inspector | the board |
| `#/workflow/<id>/stage/<stage>` | Stage inspector | the stage's record, checklist, gates, unit and history |
| `#/workflow/<id>/assign/<stage>` | Stage assignment inspector | the Director's assignment form |
| `#/workflow/<id>/launch/<stage>` | Launch plan inspector | exactly what would run, every refusal, the confirmation |
| `#/workflow/<id>/owner/<key>` | Owner inspector | an owner's stages, preference and credentials |
| `#/workflow/<id>/log` | Shared log inspector | entries, filters, posting and resolution |
| `#/workflow/<id>/decisions` | Decisions inspector | what waits on the Director, notifications, desktop setting |
| `#/workflow/<id>/handoff[/<stage>]` | Handoff inspector | the final handoff, or one stage's handoff, as text |

**Ways in:**
- the header's ☰ link (the decisions view, with the unread-notification count; shown only when the project has a workflow);
- "Task manager" in the "Go to" control and in search;
- the core panel's More menu;
- "Waiting on you" in the core panel, which lists claimed tasks to verify.

The project switcher chooses the project. Nothing in the interface names United: the template comes from the workflow's record.

## What each view shows, from records only

- **Board:**
  - verified tasks of all, with deferrals counted apart;
  - claimed tasks (awaiting verification);
  - blocked tasks;
  - which stages have a running unit.
- **Each stage row:** owner, verified count, claimed and blocked counts, model, branch, "session running" and "reset safe". Stage rows are paged six at a time. The owners are listed below.
- **Model text:** "configured, unverified" until a session reports the model, then "reported by the session", or both models when they differ. A manual stage says "manual session".
- **Stage:**
  - owner, progress and revision, reset safety, dependencies with their status, gates, required and recorded reports;
  - assignment, model, and the latest unit with its branch and a link to its session record;
  - the checklist, paged eight at a time, with each task's status, evidence, dependencies and reassignment;
  - the stage history, with the actor of each change.
- **Shared log:**
  - newest first, five a page;
  - filters for stage, author, recipient and kind;
  - quick filters for open items, unread entries and entries addressed to the Director;
  - each entry shows how it came in (interim file with its author unverified, Director, managed or manual) and its resolution.
- **Decisions:**
  - stages awaiting completion approval;
  - stages whose start can be approved;
  - claimed tasks;
  - open items addressed to the Director or to all;
  - then the notifications, with their checks and desktop delivery state.
- **Owner:**
  - the checklist file, preferred model (labelled a preference) and the checklist's branch;
  - task counts and stages;
  - credentials (mode, expiry, revocation, last use).
- **Handoffs:** the Markdown text as composed when opened, with a download link.

## The Director's actions, and nothing else

Every control is the Director's. Agents act only through their credential (`mc-agent`); the interface has no agent controls.

| Action | Where | Guard |
|---|---|---|
| Approve a start or a completion | stage footer, "Approve start" / "Approve completion" | reason, plus a ticked approval box; refused by the server while prerequisites are incomplete |
| Mark ready, verify, defer, reopen a task | "Decide <task>" on each task | evidence to mark ready or verify (verify only from a claim); a reason to defer or reopen |
| Approve a stage assignment | Assign | mission, execution, access, agent from the factory, model, effort, files (edit only), base, reason, ticked approval; F stages cannot be managed |
| Launch a stage | Launch plan | disabled while any problem is listed; spending and time limits; ticked confirmation that names the worktree, branch and spending |
| Stop | the header's Stop, the only one | shown from every view while a run or session record says Running |
| Post, resolve, reopen, mark read | shared log | reason to resolve or reopen |
| Read, acknowledge a notification; desktop delivery on or off | decisions | acknowledged once; delivery recorded as handed to macOS or failed, never as seen |
| Issue or revoke a manual credential | owner | the token is shown once, in a read-only field, and is gone after "Done" or a reload |
| Import checklists | import | preview first; a ticked confirmation applies exactly the previewed plan |

## Accessibility and layout

- Every view is reachable and usable without the orb. Every control is a real link, button, select or form control with a label.
- Menus are native `<details>`. A menu closes after its action is recorded.
- Escape leaves a field, then closes the inspector, as elsewhere.
- Targets stay at least 44 px.
- The document never scrolls at the seven tested sizes: 1440×900, 1280×720, 1024×768, 390×844, 412×915, 320×568 and 844×390. Only the inspector's body scrolls, for its reader, editor or list.
- Lists are paged.

## Ledger

`shared/features.ts` gains the module **Task manager**, with ten entries. All are implemented and tested, including manual coverage ("Mission Control does not watch, limit or stop it"). The managed-launch entry says it was checked with a stand-in for Claude Code and that a real-session check awaits authorization.

## Limits

- **No real session.** Every managed stage in the tests is `tests/fixtures/fake-claude.mjs`, and desktop notifications go to `tests/fixtures/fake-notify.mjs` (`MC_NOTIFY_BIN`).
- **No reassignment control.** Reassigning a task (`POST /api/tasks/:id/assign`) and revoking a gate remain API-only in M4. Both are rare Director corrections.
- **No live refresh.** The decisions view and the header count are read when opened and after each action. Only a record that says Running is polled.
- **One template.** The import offers one template, United, because it is the only one the server parses.
