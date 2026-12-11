# Final shared handoff — Integration & release

**Exclusive editor:** Final integration session (fresh Opus) | **Branch:** `united/integration`

Read `README.md`, standing instructions, all stage reports and the ownership manifest. Read agent checklists without modifying them. Check tasks only after verification and append evidence. No production deployment or infrastructure cutover without explicit Director approval.

## F1 — Integration readiness and merge

- [ ] F1.01 Confirm Director approval to start final integration.
- [ ] F1.02 Verify all eight stage reports, N1 status and four implementation SHAs; review unresolved blockers and approved deferrals.
- [ ] F1.03 Verify common United baseline, preserved original repositories and integration branch state.
- [ ] F1.04 Integrate `united/infrastructure`.
- [ ] F1.05 Integrate `united/design`.
- [ ] F1.06 Integrate `united/frontend`.
- [ ] F1.07 Integrate `united/qa`.
- [ ] F1.08 Resolve conflicts using ownership boundaries and agreed contracts; record final candidate SHA.

## F2 — Integrated validation and preview

- [ ] F2.01 Verify original CodeStar is unchanged relative to recorded state.
- [ ] F2.02 Verify original Ultron United local launcher and essential local capabilities.
- [ ] F2.03 Run integrated feature-parity tests against D1 baseline, including navigation, authentication, API behavior and permissions.
- [ ] F2.04 Verify data isolation and approved service dependencies.
- [ ] F2.05 Verify public United branding, protected identifiers and original brand assets.
- [ ] F2.06 Verify both themes, persistence, contrast, desktop/mobile layouts and representative browser flows.
- [ ] F2.07 Run production build, lint and applicable tests; resolve release-blocking failures.
- [ ] F2.08 Check for secrets and unintended legacy infrastructure connections.
- [ ] F2.09 Deploy isolated preview and verify candidate SHA; record URL and smoke test results.
- [ ] F2.10 Present preview, remaining issues, infrastructure changes and rollback plan to Director.

### Release approval gate — mandatory

- [ ] F2.11 Receive explicit Director approval of the exact production candidate SHA and infrastructure changes. Record approval reference below. Do not infer approval from silence or an earlier integration authorization.

- Approved candidate SHA:
- Preview URL:
- Approval reference:
- Remaining risks / accepted deferrals:

**STOP here until F2.11 is verified.**

## F3 — Production cutover and closeout

- [ ] F3.01 Confirm pre-cutover deployment, configuration and rollback state are preserved and candidate SHA still matches approval.
- [ ] F3.02 Reconfigure existing Ultron United Vercel project to deploy the approved United repository; preserve intended domains/project identity.
- [ ] F3.03 Apply verified United environment configuration and approved external service changes.
- [ ] F3.04 Deploy approved candidate and verify production URL and deployed commit.
- [ ] F3.05 Run production smoke tests; record rollback decision and outcome. If critical failure occurs, execute documented rollback and report partial/blocked release rather than marking success.
- [ ] F3.06 Reconfirm local Ultron United operation after cutover and verify original CodeStar remains intact.
- [ ] F3.07 Save `UNITED-RELEASE.md` with repository/branch/commit, URLs, changes, evidence, local Ultron instructions, dependencies, recovery and limitations.
- [ ] F3.08 Preserve implementation history, originals, backups and essential handoffs; report final status and notify Director.

### Final stage record
- Status: NOT STARTED
- Integration SHA:
- Production SHA / URL:
- Release report path:
- Rollback outcome (not required / executed / blocked):
- Blockers / deferred items: None recorded
- Work preserved / reset safe: No
- Notification status: Not sent

**STOP. Do not delete original projects or backups.**
