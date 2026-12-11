# Agent B — Preservation, infrastructure & coordination

**Exclusive editor:** Agent B | **Model:** Opus | **Branch:** `united/infrastructure` (Stage 2 only)

Read `README.md`, the standing project instructions and the B/N handoffs. Edit only this checklist, including N1. Check tasks only after verification and append evidence. Do not update A/C/D or final checklist boxes.

## B1 — Preserve Ultron United and initialize United

- [ ] B1.01 Identify CodeStar, LoadStar and Ultron United repositories, paths, Git states and Vercel mappings; resolve source identity.
- [x] B1.02 Record and communicate the exact source commit/snapshot for A/C/D read-only audits; account for uncommitted work. — Evidence: snapshot 6c17f9116126
- [ ] B1.03 Back up original Ultron source, Git history, uncommitted changes, local data and required configuration securely.
- [ ] B1.04 Verify backup recoverability without overwriting the original installation.
- [ ] B1.05 Establish independent local Ultron operation and document runtime/service dependencies.
- [ ] B1.06 Implement OS-appropriate desktop launch and clean shutdown shortcuts.
- [ ] B1.07 Test local startup, shutdown and essential local-only capabilities without reliance on the Vercel deployment being repurposed.
- [ ] B1.08 Save `LOCAL-USAGE.md` with startup, shutdown, dependencies, troubleshooting and restoration instructions.
- [ ] B1.09 Create independent United repository from the confirmed CodeStar snapshot; preserve original repository/remote.
- [ ] B1.10 Create persistent shared handoff directory and United `CLAUDE.md`, retaining relevant existing instructions.
- [ ] B1.11 Create integration branch and isolated implementation worktrees/branches for all four agents from one baseline; record paths and SHA.
- [ ] B1.12 Securely inventory environment variables and external services without modifying production.
- [ ] B1.13 Review A1/C1/D1 reports; establish exact file ownership and confirm shared design contract with A/C.
- [ ] B1.14 Complete N1 below or document a Director-approved manual notification fallback.
- [ ] B1.15 Save `B1-INFRASTRUCTURE.md` and `FILE-OWNERSHIP.md`; communicate readiness, baseline and paths; report completion.

### B1 stage record
- Status: NOT STARTED (approved to start)
- CodeStar source SHA/snapshot:
- United baseline SHA:
- Shared directory path:
- Local Ultron usage guide path:
- Report / ownership manifest paths:
- Blockers / deferred items: None recorded
- Work preserved / reset safe: No
- Notification status: Not sent

## N1 — Stage-completion notifications (part of B1)

Begin early during B1. Until operational, agents report stage completion manually.

- [ ] N1.01 Detect host OS and available native notification mechanism.
- [ ] N1.02 Inspect existing Claude hook settings; preserve unrelated hooks and permissions.
- [ ] N1.03 Configure project-scoped hooks and explicit per-agent stage records; avoid external paid services.
- [ ] N1.04 Include project, agent/model, stage ID, status, report path and reset safety in notifications.
- [ ] N1.05 Gate notifications on saved reports and preserved work; distinguish response/permission events from stage completion.
- [ ] N1.06 Prevent duplicate notifications and maintain a local stage-status log without agents overwriting each other's records.
- [ ] N1.07 Test completion, partial/blocked reporting, duplicate prevention and notification failure handling.
- [ ] N1.08 Document setup, usage and troubleshooting; share instructions with all agents before Stage 2.

### N1 stage record
- Status: NOT STARTED
- Configuration / test evidence path:
- Blockers / fallback: None recorded
- Work preserved / reset safe: No
- Notification status: Not sent

**STOP after B1 and N1. Do not begin B2 until the Director authorizes Stage 2.**

## B2 — Infrastructure and Vercel readiness

- [ ] B2.01 Read B1 report and ownership manifest; verify worktree, branch and approved baseline SHA.
- [ ] B2.02 Configure independent United local development and deployment build settings.
- [ ] B2.03 Audit environment variables, auth callbacks, databases, storage, APIs, jobs, webhooks and integrations.
- [ ] B2.04 Establish safe isolation or obtain explicit approval for shared services; prevent unintended writes to original data.
- [ ] B2.05 Inventory current Ultron Vercel deployment ID, Git connection, domains and project/environment settings securely.
- [ ] B2.06 Prepare repository reconnection and environment migration plan; preserve current deployment and rollback options.
- [ ] B2.07 Document rollback for code, configuration and any external service or data changes.
- [ ] B2.08 Verify local operation/build and prepare isolated preview testing without production changes.
- [ ] B2.09 Commit assigned changes to `united/infrastructure`; verify work is preserved.
- [ ] B2.10 Save `B2-COMPLETE.md` with SHA, settings plan, evidence and blockers; report completion.

### B2 stage record
- Status: NOT STARTED
- Baseline SHA:
- Implementation SHA:
- Report path:
- Blockers / deferred items: None recorded
- Work preserved / reset safe: No
- Notification status: Not sent

**STOP. Do not reconnect Vercel, modify production or merge other agents' branches.**
