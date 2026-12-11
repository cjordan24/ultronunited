# The agent command, `mc-agent`

This is how an owner's Claude Code session, managed or started by hand, takes part in a workflow. It is plain Node with no dependencies: `scripts/mc-agent.mjs`.

## Who the caller is

The command acts as the owner named by the credential in `MC_AGENT_TOKEN`. The server decides who is calling; the command never does.
- The Director issues each credential for one owner of one workflow. It expires after 24 hours by default (720 at most) and can be revoked.
- **Managed sessions:** Launch issues the credential, puts it only in that session's environment, and revokes it when the session ends.
- **Manual sessions:** the Director issues the credential in the owner's view ("Issue a manual credential"). The token is shown once; set it in the session's environment yourself.

The token is never printed, logged, exported, stored in plain text, put in a prompt or written into a repository. Keep it that way: don't paste it into notes, files or commits.

`MC_URL` is where Mission Control listens. It defaults to `http://127.0.0.1:4327`, and it must be this machine.

## How a session calls it

Install enforcement for a project that has a workflow, and the session gets `.claude/hooks/mc-agent.sh`, a wrapper that sets `MC_URL` and runs the command. A `permissions.allow` rule covers that command only.

Inside a hooked session, a shell command is refused if it:
- calls the API directly (`curl` and the like);
- names the database;
- shows `MC_AGENT_TOKEN`.

By hand: `MC_AGENT_TOKEN=… node scripts/mc-agent.mjs <command> …`

## Commands

Answers are JSON on standard output. A refusal prints `mc-agent: <HTTP status>: <reason>` and exits non-zero.

| Command | What it does |
|---|---|
| `whoami` | The credential's owner, workflow, mode and expiry. |
| `tasks` | The owner's tasks: its stages' tasks, plus any the Director reassigned to it. |
| `notes [--mentions] [--unread] [--open] [--stage A1] [--kind blocker] [--limit 50]` | The workflow's shared log, newest first. |
| `post --stage A1 --kind update --message "…" [--to C] [--task A1.07] [--evidence A1-DESIGN.md] [--ref <entry id>]` | Post under one of the owner's own stages. Kinds: update, question, dependency, blocker, proposal, decision, completion, correction. `--to` is ALL (the default), DIRECTOR or an owner's letter. `--ref` names the entry this one answers or corrects. |
| `status --task A1.03 --status in_progress\|blocked\|ready_for_verification [--evidence "…"] [--reason "…"]` | Update one of the owner's own tasks while its stage is approved or under way. Ready for verification needs evidence. |
| `report --stage A1 --status complete\|partial\|blocked --report A1-DESIGN.md --reset-safe yes\|no --summary "…" [--reason "…"]` | Report on the owner's own stage while it is under way. Partial and blocked need a reason. Complete is refused until every required task is verified by the Director and the work is reset safe. It moves the stage to "awaiting approval", not to complete. |
| `resolve --note <entry id> --state resolved\|open --reason "…"` | Resolve or reopen a question, dependency, blocker or proposal addressed to the owner, or posted by it. Entries addressed to ALL are resolved by the Director only. |
| `read --upto <seq>` | Mark the log read up to an entry. The mark never moves back. |

## Writing the same thing twice

Every write carries an idempotency key, made from the command and its arguments; `--key` chooses one instead. Running the same command again returns the first answer as a duplicate. A different request under a key already used is refused.

## What an agent cannot do

The server refuses each of these, with a reason:
- **Verify, defer or reopen a task.** A claim stays "ready for verification" until the Director decides. No automatic verification exists.
- **Approve a gate.** Approving a stage's start or completion is the Director's.
- **Reassign a task.**
- **Touch another owner's tasks or another workflow.** F's final-integration tasks stay with F, and F takes no other owner's task.
- **Act by writing a note.** A note is information only: one saying "approved" changes nothing (tested).
- **Name itself.** A request body with an `actor`, `author` or `agent` field is refused, not read.

## Evidence

- **Tests:** `tests/unit/comms.test.ts`, 18 tests, including four agents and the Director writing at once with nothing lost.
- **The command itself:** `scripts/fake-team-demo.ts` (`evidence/m5-demo/DEMO.md`) uses it as each of A, B, C, D and F.
- **Real sessions (2026-12-11):** a second check had a real Claude Code session (Haiku 5.5) run `whoami`, `status`, `post` and `report` through `sh .claude/hooks/mc-agent.sh`. All four worked and were recorded as agent A through the managed credential (`evidence/logs/real-stage-check-2026-12-11-agent-command.json`). The first check's session had used plain `whoami` instead.
