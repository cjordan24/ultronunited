# Phase 2 technical roadmap: Prompt Intelligence and Agent Factory

Phase 2 makes Prompt Lab analyse prompts and makes Agent HQ generate temporary specialists. It still does **not** launch or supervise sessions (Phase 5) or enforce rules through hooks (Phase 3).

## Decisions needed from the user before work starts

1. **Authentication and billing for LLM calls.** Analysis needs programmatic model access. Options: an Anthropic API key held in the server's environment, or another officially supported mechanism. A Claude subscription must not be assumed to cover programmatic use.
2. **Whether Phase 2 may write into managed repositories.** Installing agent files into a project's `.claude/agents/` is the first feature that modifies a registered repository. Recommendation: keep Phase 2 export-only and move installation to Phase 3 alongside hook installation, so all reversible-install logic is built once.
3. **Default models** for analysis (recommendation: the lightweight tier) and a per-analysis spending cap.

## Work items, in dependency order

### 2.1 Deterministic pre-pass (no LLM)
- Extract candidate file paths and identifiers from the prompt; verify each with the existing `fileExistsInRepo`.
- Attach project context already in the registry: commands, test frameworks, known failures, design conventions, active rules.
- Flag prompt phrases that match approval-category rules (deploy, delete, migrate, force).
- Output feeds the LLM call and is also shown to the user on its own, so analysis is useful with no key configured.

### 2.2 LLM analysis
- One structured-output call that fills `AssignmentStructure` (already defined in `shared/schemas.ts`). Validate the response with the same Zod schema; reject and report on mismatch instead of repairing silently.
- Every item it produces is tagged `source: 'mission-control'`. The existing Accept action is the only path to `user`. Optional improvements go to a separate "suggestions" list and are never placed in tasks.
- The prompt and repository excerpts are passed as data, with an instruction boundary; the response is treated as untrusted and never executed.
- Record measured token usage per analysis when the SDK reports it; label anything else an estimate.
- **Before coding:** confirm the exact Agent SDK call and option names against the docs for the installed version (`@anthropic-ai/claude-agent-sdk` was 0.3.335 on 2026-12-03). Nothing about the SDK's API is assumed in this document.

### 2.3 Scope-change requests
- New table `scope_requests` (assignment, description, reason, estimated cost, status: open / approved / declined, decided_at).
- An approved request appends to the assignment as `user` items with a reference to the request; the original prompt stays untouched.

### 2.4 Dynamic Agent Factory
- New schema `GeneratedAgent`: unique id, role, objective, project context, task boundaries, tools, files or directories, prohibited work, deliverables, acceptance criteria, model preference, maximum budget, dependencies.
- Selection is deterministic first: map assignment sections (affected areas, file extensions, detected frameworks) to specialist templates; only ask the model when no template fits.
- Reuse check: a specialist is not generated if a permanent agent's responsibilities already cover the task. The smallest team that covers every task wins.
- Export through the existing `agentMarkdown` / `agentManifest` functions, plus a **Subagent Deployment Instructions** block that can be appended to any prompt. Exports continue to state that nothing has been launched.

### 2.5 Editable permanent agents
- Move `PERMANENT_AGENTS` from code into an `agents` table (migration 2), seeded insert-only like the constitution, so edits survive upgrades.
- Enforce at the schema level that supervisor agents cannot be given `Edit` or `Write`.

### 2.6 Audit log
- Table `audit_log` (time, actor, action, target id). No prompt bodies, file contents, or secrets.

## Verified facts to build on (Claude Code 2.1.334, docs read 2026-12-03)
- Subagent files: `.claude/agents/*.md` or `~/.claude/agents/*.md`; YAML frontmatter then the system prompt. Required: `name`, `description`. Optional fields include `tools`, `disallowedTools`, `model`, `permissionMode`, `maxTurns`, `hooks`, `isolation`. Unknown fields are ignored silently, so exports must be validated by Mission Control itself.
- `tools` accepts a comma-separated string or YAML list; omitting it inherits all tools.
- `claude --agents '<json>'` takes `{ "<name>": { "description", "prompt", ...frontmatter fields } }`; the Agent SDK `agents` option has the same shape.
- Frontmatter cannot restrict individual Bash commands. That needs `permissions.deny` rules or a `PreToolUse` hook, which is Phase 3 work.
- Hook events relevant to later phases: `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `PostToolUseFailure` (tool failures), `SubagentStart`, `SubagentStop`, `Stop`, `SessionStart`, `SessionEnd`.
- **Not yet verified:** per-event hook input schemas and the hooks frontmatter format. Verify before Phase 3.

## Phase 2 acceptance criteria (proposed)
- A prompt can be analysed with no key configured (pre-pass only) and with one (full analysis).
- No analysis output appears as a `user` item without an explicit Accept.
- A scope-change request can be raised, approved, and declined, and each outcome is visible in the export.
- For a given assignment the factory produces a team, justifies each member, and declines to create a specialist that duplicates a permanent agent.
- Generated agent files load in Claude Code without warnings (checked manually against the installed version).
- Token usage shown for an analysis is the figure the SDK reported, or is labelled an estimate.
