# Phase 3 technical roadmap: Scope and Regression Enforcement

> **Status: built on 2026-12-03.** The three decisions were answered (write on explicit install only; block and raise a request; database for new records). Results, limits and evidence are in `HANDOFF_PHASE3.md`. The text below is the plan as it stood before the work.

Phase 3 makes the stored rules and assignments enforceable on a Claude Code session through hooks. It still does **not** launch or supervise sessions (Phase 5). Nothing here is started without the user's approval.

## Decisions needed from the user before work starts
1. **Writing into managed repositories.** Phase 3 is the first phase that must: hook configuration and agent files go into a project's `.claude/` folder. Every install must be reversible and recorded.
2. **What a blocked action does:** stop the session and ask, or log and continue.
3. **Where recorded test evidence lives:** move `evidence/test-runs.jsonl` into the database, or keep the file as the source of truth.

## Carried over from Phase 2
- Verify one real model analysis with an API key (Sonnet 5.5 and Haiku 5.5). Phase 2 tested the model path against a stand-in only.
- Load an exported permanent agent file and an exported specialist file in Claude Code and confirm there are no warnings.
- Refusal handling is report-only. Decide whether a declined analysis should retry on a fallback model.

## Work items, in dependency order
1. **Verify hook formats** (per-event input schemas, hooks frontmatter) against the docs for the installed Claude Code version. Not yet verified.
2. **Reversible installer** for agent files and hook configuration, with a manifest of exactly what was written and an uninstall that restores the previous state.
3. **Policy engine**: a deterministic check of a proposed tool call against the assignment (files, exclusions, protected functionality) and the enabled rules.
4. **`PreToolUse` hook** that calls the policy engine; out-of-scope edits raise a scope-change request instead of proceeding.
5. **Command-level limits for non-editing agents** that hold `Bash`.
6. **Recorded test executions** in the database with failure classification and retry limits.

## Proposed acceptance criteria
- An edit outside the assignment's files is blocked in a real session and appears as a scope-change request.
- Installing and uninstalling leaves the repository byte-identical to its starting state.
- A failing command cannot be re-run past the retry limit without a recorded reason.
