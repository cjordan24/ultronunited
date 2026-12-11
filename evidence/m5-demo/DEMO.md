# M5 demonstration: a throwaway mission with fake agents

Made by `scripts/fake-team-demo.ts` on 2026-12-11. A fresh server and database in a temporary folder (removed afterwards), an empty throwaway Git repository, the United fixture, the stand-in for Claude Code and the real agent command used as each owner. No real session, no model call, nothing spent. The exports beside this file are what the server produced.

| # | Step | Result |
|---|---|---|
| 1 | Director previews the import | 111 tasks, 1 log entry, 0 conflicts; nothing stored yet |
| 2 | Director confirms exactly that preview | workflow with 12 stages and 5 owners |
| 3 | Agent A: whoami and its checklist | credential of A; 18 tasks of its own |
| 4 | Agent B: whoami and its checklist | credential of B; 33 tasks of its own |
| 5 | Agent C: whoami and its checklist | credential of C; 18 tasks of its own |
| 6 | Agent D: whoami and its checklist | credential of D; 15 tasks of its own |
| 7 | Agent F: whoami and its checklist | credential of F; 27 tasks of its own |
| 8 | Director approves the start of B1 | ready |
| 9 | Agent B claims B1.02 with evidence | claimed: ready for verification |
| 10 | Agent B posts the snapshot to ALL | posted |
| 11 | Director verifies B1.02 | verified |
| 12 | Launch plan for A1 | problems: 0; read-only, files A1-DESIGN.md; model claude-haiku-5-5 (unverified) |
| 13 | Launch without the Director's confirmation | refused (400) |
| 14 | The A1 unit (stand-in) ends | unit Completed; 1 commit on mc/91764690/stage-a1; stage partial (from the agent's own report, not from the session ending) |
| 15 | Agent A claims every A1 task with evidence | 8 of 8 claimed; verified so far: 0 |
| 16 | Agent A tries to verify its own task | refused: mc-agent: 403: Only the Director verifies a task. Mark it ready for verification with your evidence; no automatic verification rule is configured. |
| 17 | Agent D tries to change an A task | refused: mc-agent: 403: A1.02 is A's task. An agent changes only its own tasks. |
| 18 | Agent A reports complete before the Director verified | refused: mc-agent: 409: Not ready for the Director's completion approval: 8 required tasks are not verified: A1.01, A1.02, A1.03, A1.04, A1.05, A1.06, A1.07, A1.08. |
| 19 | Agent C asks A a question | posted, addressed to A |
| 20 | Agent A sees it among its unread mentions | 1 unread for A |
| 21 | Agent A answers, referring to the question | posted |
| 22 | Agent A resolves the question | resolved |
| 23 | A note claiming an approval changes nothing | C2 still pending |
| 24 | Director verifies the A1 tasks | 8 of 8 |
| 25 | Agent A reports A1 complete, reset safe | reported |
| 26 | A1 after the report | awaiting_approval; reset safe true |
| 27 | Director approves the completion of A1 | complete |
| 28 | Notifications the Director received | stage_completion, permission, session_finished, stage_partial |
| 29 | Reset-safe handoff for A2 (the next session) | 45 lines; contains a credential: false |
| 30 | Export final-handoff.md | 200; 157 lines; contains a credential: false |
| 31 | Export shared-log.md | 200; 58 lines; contains a credential: false |
| 32 | Export checklist-A.md | 200; 51 lines; contains a credential: false |
| 33 | Export checklist-B.md | 200; 81 lines; contains a credential: false |
| 34 | Export checklist-C.md | 200; 51 lines; contains a credential: false |
| 35 | Export checklist-D.md | 200; 48 lines; contains a credential: false |
| 36 | Export checklist-F.md | 200; 64 lines; contains a credential: false |
| 37 | The final handoff counts only verified work | A1 listed as complete: true; says nothing is merged: true |
| 38 | The throwaway repository's checkout | main still at the snapshot: true; working tree clean: true |

Every step behaved as expected.
