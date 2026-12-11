# Project United — Checklist index

Place this entire directory in the persistent shared `United-Handoffs/` directory, outside disposable Git worktrees. Give each session the absolute path to its assigned checklist and its existing stage handoff. These checklists supplement the handoffs; they do not replace their technical requirements.

| Owner | Checklist | Scope |
| --- | --- | --- |
| Agent A — Fable (Opus fallback) | `AGENT-A-DESIGN.md` | Research, design system |
| Agent B — Opus | `AGENT-B-INFRASTRUCTURE.md` | Preservation, fork, infrastructure, notifications |
| Agent C — Sonnet | `AGENT-C-FRONTEND.md` | Frontend audit and implementation |
| Agent D — Haiku | `AGENT-D-QA.md` | Branding inventory, cleanup, QA |
| Final integrator — Opus, fresh session | `FINAL-INTEGRATION.md` | Integration, release gates and verification |

## Standing checklist protocol

1. Agents read other agents' reports/checklists if needed but **edit only their assigned checklist**. Only the Director authorizes a reassignment. Agent B must not update other agents' boxes even when coordinating their work. The final integrator updates only the final checklist.
2. Mark `[x]` only after a task is verified. Append a short evidence pointer to that task (file, commit SHA, test result, or approval reference). Leave unfinished, blocked or deferred tasks `[ ]`; record blockers in the stage record. Do not check off a task merely because it was attempted or planned.
3. Update the checklist on disk as work is completed; do not just reproduce it in chat. Keep IDs stable. Do not remove tasks, renumber, or mark a task complete on behalf of another agent. Proposed scope changes require Director approval.
4. Stage status is `NOT STARTED`, `IN PROGRESS`, `COMPLETE`, `PARTIAL`, or `BLOCKED`. A stage is COMPLETE only when all its mandatory tasks are verified and the report is saved. Optional/not-applicable items may be resolved only by documenting why and obtaining Director approval; never represent an unperformed task as tested.
5. Before resetting context, preserve work and report, update the stage status and signal completion through the configured notification mechanism. If notifications are unavailable, explicitly tell the Director; do not claim delivery. Each stage record states whether reset is safe, independent of whether the stage succeeded.
6. Stage 1 may run in parallel; A/C/D inspect the same confirmed CodeStar source snapshot read-only. If the source identity is uncertain, wait for B's source confirmation before source-dependent tasks. B can prepare notification support immediately. Use a manual session completion message until N1 is operational.
7. Stage 2 starts only after B confirms the shared baseline SHA, worktrees, design contract and ownership manifest, and the Director authorizes continuation. Do not automatically start a new stage after a context reset. Final integration starts only when all required branch commits/reports exist and unresolved blockers are explicitly accepted by the Director.
8. Do not commit secrets or sensitive configuration in these files, evidence logs or reports. Commit implementation work in the assigned worktree; keep checklist/report updates in the persistent shared directory. Maintain a backup of the handoff directory.

## Copy/paste starter for each Claude session

> Read the existing project handoff for your assigned stage and your own checklist at the absolute path I provide. Edit that checklist in place as you verify each task. Do not edit any other agent's checklist. Preserve task IDs and attach concise evidence to checked tasks. Stop at the stage boundary, save the required report and work, record stage status and notify me. Do not proceed to the next stage without my instruction.

## Director-only gates

- Checkpoint 1: approve the Stage 2 start after B's readiness report and the four Stage 1 reports.
- Checkpoint 2: approve integration after all implementation reports and commits are available.
- Release: approve the exact production candidate and infrastructure changes after reviewing the preview and rollback plan.

No notification hooks or external services are installed by this package. Agent B implements and tests them during N1. Markdown checkboxes are plain text, so agents can edit them in Claude Code without requiring a special application.

## Shared coordination addendum

Read `../AGENT-COORDINATION.md`; all agents may contribute to `../SHARED-AGENT-LOG.md` through `../shared-log.mjs`. Keep each original checklist exclusively owned. The interim writer serializes notes but does not enforce identity; it is not a stage approval or notification mechanism. Once the new manager is accepted, use its scoped updates and export these Markdown records rather than editing parallel copies.
