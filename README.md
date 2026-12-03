# CodeStar Mission Control

A standalone, local-first application for supervising Claude Code projects: registering repositories, turning prompts into scope-bounded assignments, keeping standing rules, defining agents, and writing handoffs.

**Status: Phase 6 of 6 (Advanced Multi-Agent Orchestration).** The app states inside every module what is implemented and what is only planned. It can launch one Claude Code session for a mission under that mission's hooks, or divide the mission among its implementing agents and run each in its own Git worktree and branch (an orchestrated run). It never merges, commits or pushes for you. See `HANDOFF_PHASE6.md`.

## Run

Requires Node 22 or newer.

```sh
git clone https://github.com/cjordan24/ultronunited.git && cd ultronunited
npm install
npm start          # builds the UI, then serves http://127.0.0.1:4317
```

Data lives in `data/mission-control.db` (SQLite). Set `MC_DATA_DIR` or `MC_PORT` to change the location or port. The server listens on loopback only.

## What works today

| Module | Implemented in Phase 1 |
| --- | --- |
| Projects | Register a local Git repository; read-only scan (branch, HEAD, package scripts, test frameworks, Claude Code config); architecture summary, design conventions, known failures, active phase |
| Prompt Lab | Save a prompt verbatim and immutably; structure it by hand across 14 sections with user / Mission Control provenance; verify file paths against the repository; export Markdown and JSON |
| Agent HQ | Inspect nine permanent agent definitions; export each as a Claude Code subagent file, or all as a JSON manifest |
| Mission Monitor | Nothing. Shows the planned execution states and an explicit empty state |
| History | Initial and final handoffs from fixed templates; export Markdown |
| Rules & Policies | 17-rule Standing Project Constitution (edit, enable, disable); project-specific rules; advisory resource profiles |

## Develop

```sh
npm run dev         # API on 4317 with reload, Vite on http://127.0.0.1:5173
npm run typecheck
npm test            # API tests (Vitest)
npx vite build && npm run test:e2e   # acceptance flow and screenshots (Playwright)
```

Record test runs as evidence with `node scripts/record-test.mjs "<label>" -- <command>`. See `CLAUDE.md` for the working rules, `docs/PHASE2_ROADMAP.md` for what comes next, and `HANDOFF_PHASE1.md` for the current state.
