# Brief: Phase 7, Mission Control Cloud

Approved by the user on 2026-12-03, in conversation, through these answers:

- **Purpose:** "a different version that can work in Vercel as more of a project monitor and bot farm, something where I can discover new tools to use with Claude and prepare to start new projects."
- **Where:** it replaces the app at https://lodestar-general.vercel.app (Vercel project `lodestar11/lodestar-general`, already connected to this repository). The codestar repository is not touched. The Lodestar app is hosted in a different Vercel deployment.
- **Bot farm:** design and export agents. It runs nothing and costs nothing.
- **Project monitor:** GitHub repositories, with a read-only token held on the server.
- **Tool discovery:** a curated, cited catalog from official sources, with a weekly check.

## Scope
1. **Monitor** (`#/home`): for each repository in `MC_REPOS`, the last push, recent commits, open pull requests, the latest Actions run, the latest GitHub deployment, and the root `HANDOFF*.md` files with a reader. A "Needs attention" list across all of them.
2. **Discover** (`#/discover`): the catalog in `cloud/src/catalog.ts`. Search, filter, save, copy install commands, and start a project kit from the saved tools.
3. **Bot farm** (`#/agents`): the nine standard Mission Control agents (imported from `server/agents.ts`, exported byte for byte the same) plus your own. Create, duplicate, edit, delete, copy, download, export and import.
4. **New project** (`#/new`): a kit with the brief, tools and agents. It generates `CLAUDE.md`, `BRIEF.md`, `.mcp.json` and `.claude/agents/*.md`, plus one Claude Code setup prompt that creates them and stops for approval.

## Out of scope
Running agents or Claude Code, model calls, writing to GitHub, server-side storage of agents or kits, and anything else in the local Mission Control.
