# Handoff: Phase 7 (Mission Control Cloud)

- Written: 2026-12-03. Brief: `BRIEF_PHASE7_CLOUD.md` (your answers in conversation).
- **Live:** https://lodestar-general.vercel.app. It replaced the app that was there. Committed as `eb42621` on `main` and pushed; Vercel built it from that push (deployment `lodestar-general-eeuju4co2`, Ready).
- The codestar repository was not touched. The local Mission Control (`npm start`) is unchanged.
- No model call was made, and nothing writes to GitHub.

## What it is
A separate app in `cloud/` with its own build, tests and four sections:

| Section | Address | What it does |
| --- | --- | --- |
| Monitor | `#/home` | For each repository: last push, recent commits, open PRs, latest Actions run, latest deployment, and root `HANDOFF*.md` files in a reader. "Needs attention" lists open PRs, failed runs and deployments, and unreadable repositories. |
| Discover | `#/discover` | 40 curated tools (Claude Code features, MCP servers, Claude API features, directories), each with its source link and the date the link was checked. Search, filter, save, copy install commands, and start a project kit from what you saved. |
| Bot farm | `#/agents` | The nine standard Mission Control agents plus your own. Create, duplicate, edit, delete, copy or download as `.claude/agents/<name>.md`, export or import the library. Nothing runs. |
| New project | `#/new` | A kit with name, goal, stack, first phase, acceptance criteria, rules, tools and agents. It generates `CLAUDE.md`, `BRIEF.md`, `.mcp.json` and agent files, plus one **Copy Claude Code setup prompt** that creates them in an empty folder and stops for your approval. |
| Settings | `#/settings` | Which server settings are set (never their values) and what this version does not do. |

## One step for you: private repositories
Right now it runs **without a token**, so it shows public repositories only: ultronunited and Cosmatomic. codestar shows as "Unreadable: a private repository needs GITHUB_TOKEN". To include it:

1. Create a fine-grained GitHub token for the three repositories with read-only access to Contents, Metadata, Pull requests, Actions and Deployments.
2. In Vercel → lodestar-general → Settings → Environment Variables, add `GITHUB_TOKEN` (the token) and `MC_PASSCODE` (a long passcode) for Production. Optionally add `MC_REPOS` (comma-separated `owner/name`) to change the list.
3. Redeploy (Deployments → ⋯ → Redeploy), or push any commit.

The token is used only when a passcode is also set. With a passcode set, the monitor asks for it, and the other sections still work without it. Please don't paste the token into this chat.

## Vercel changes I made
On `lodestar11/lodestar-general`, through the Vercel API with your logged-in CLI account:

| Setting | Before | After |
| --- | --- | --- |
| Root Directory | (repository root) | `cloud` |
| Framework | Other | Vite |
| Build / Output / Install | `npm run build` / `dist/web` / `npm ci` | cleared; `cloud/vercel.json` sets `npm run build` / `dist` / `npm ci` |
| Node.js | 26.x | 22.x |

The previous production deployment (`lodestar-general-fxmy424j2-lodestar11.vercel.app`, 14 days old) still exists. To go back: Vercel → Deployments → that deployment → Promote to Production, and restore the settings above.

The project's Git connection was already `cjordan24/ultronunited`, `main`. So **every push to `main` now redeploys the cloud app**. Pushes that only change the local app also redeploy it; the build takes about 30 s.

## Decisions I made that you didn't settle
Correct any of these.
1. **The repo list defaults to** `cjordan24/ultronunited, cjordan24/Cosmatomic, cjordan24/codestar` until `MC_REPOS` is set. The browser can't ask about other repositories.
2. **Agents, kits and saved tools are kept in your browser** (localStorage), with Export and Import to move them. There is no server storage, so they don't sync between devices automatically.
3. **"Weekly refresh" of the catalog is a link check**, not automatic discovery. `.github/workflows/catalog-links.yml` runs every Monday at 09:17 UTC and fails (GitHub emails you) if any source link stops answering. Adding a new tool means adding a cited entry to `cloud/src/catalog.ts`.
4. **The standard agents are imported from `server/agents.ts`**, not copied, and a test checks that their exported files are identical to the local app's.
5. **Header navigation.** The local app's no-navigation-bar rule is for the local workspace. This app uses a plain header with five links, which `CLAUDE.md` now says.
6. **Without a token, GitHub allows about 60 reads an hour** from Vercel's address, and a full refresh uses about 18. Answers are reused for 90 seconds per function instance. The page says this.
7. **A wrong passcode waits 0.8 s** before answering. There is no lockout, because the functions keep no state. Use a long passcode.

## Tests
Recorded in `evidence/test-runs.jsonl`, runs 106 to 111.

| Run | What | Result |
| --- | --- | --- |
| 106 | Cloud unit tests | 1 failed: a real fault. The repository-name check let `../x` through |
| 107 | Same, after tightening the check | 23 passed |
| 108 | Typecheck and build | Passed |
| 109 | Unit tests after fixing "not signed in" being shown as "switched off" | 23 passed |
| 110, 111 | Unit tests, then typecheck and build, after the token-error wording and phone header | 23 passed; build passed |

Unit tests cover sessions (signing, tampering, expiry, passcode change), access rules, cross-site refusal, that no route returns a secret, GitHub reading against a stand-in (GET only, token sent, partial failures named, rate limit, caching), handoff name checks and truncation, catalog integrity, agent export parity, kit files and the setup prompt, and import parsing.

**Browser checks, not recorded as runs:** a script against a local stand-in for Vercel at 1440×900 and 390×844 visited every section, saved tools, built a kit and checked its six files, duplicated and saved an agent, reloaded to confirm it was kept, opened a handoff, and signed in with a wrong and then the right passcode. There were no console errors and no horizontal overflow. On the live site, every section loaded with no console errors and three repository cards. The live API was checked with curl: session, repos, a handoff, and a refused `../x.md`.

Screenshots: `evidence/screenshots/phase7/` (desktop and phone for every section, kit export, saved agent, handoff reader, sign-in, a fake token being rejected, and the live home page).

## Not verified
- **With a real GitHub token.** Token mode was tested only with a stand-in and with a fake token, which GitHub correctly rejected. Private-repository reading has not been seen live.
- **The copied setup prompt in a real Claude Code session.** Its content is tested; nobody has run it.
- **The weekly Action.** It's committed but hasn't run yet. You can start it now from GitHub → Actions → Catalog links → Run workflow.
- Real phones, screen readers and 200% zoom.

## Changed files
```
New:     cloud/ (api/, lib/, src/, tests/, scripts/, package.json, package-lock.json, tsconfig.json, vite.config.ts, vercel.json, index.html)
         .github/workflows/catalog-links.yml  .vercelignore  BRIEF_PHASE7_CLOUD.md  HANDOFF_PHASE7.md
         evidence/screenshots/phase7/  evidence/logs/106–111
Changed: CLAUDE.md (Mission Control Cloud rules)  evidence/test-runs.jsonl
```

## How to verify
```sh
export PATH="$HOME/.local/node/bin:$PATH"
npm --prefix cloud ci
npm --prefix cloud test          # 23 pass
npm --prefix cloud run build
npm --prefix cloud run check-links
```

## Open decisions for you
- Add `GITHUB_TOKEN` and `MC_PASSCODE` in Vercel (above) if you want codestar and other private repositories in the monitor.
- Whether pushes that only touch the local app should keep redeploying the site. An Ignored Build Step on `cloud/` changes would stop that.
- Nothing further is queued.
