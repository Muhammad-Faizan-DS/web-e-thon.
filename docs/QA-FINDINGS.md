# QA findings backlog

Pointer for agents: the living list of known demo/security/fairness issues lives in the Engineering Handbook §17 (owner paste) and is tracked for *this* cycle in [`PLAN.md`](../PLAN.md) (Overnight progress + §8 risks).

File bugs here when fixing or confirming them so the backlog does not only live in chat.

| Id | Topic | Status (overnight 15 Dec 2026) |
|---|---|---|
| §17.1 | Client-trusted `cameraReady` / bare `camera_return` | Fixed on `cursor/overnight-plan` — server gate attestation + frames required for return |
| §17.2 | JWT session-version revoke | Skipped overnight (invasive) |
| §17.3–4 | Import / GIFT key bugs | Deferred unless a clear repro appears |
| §17.5 | Clock/key before rules | Fixed — `begin` starts clock and consumes key |
| §17.7 | Extending closed exam after results published | Fixed — `RESULTS_PUBLISHED` on frozen+published |
| §17.10 | Silent regrade/void/re-attempt/dispute decisions | Fixed — notify on void, regrade, request decide, unblock (disputes already notified) |
| §17.15 | SecureExam in user-facing PDF/copy | Fixed — Fairmark in reports, workspace, client, seed, schema default |
| Expired Resume | In-progress past deadline still shows Resume | Fixed — finalize-on-list + status rewrite |
| Health | Prod migrations 18/19 | Owner action (do not migrate prod from agent); local expected = journal length |

See also `PLAN.md` Overnight progress and `COUNCIL.md` when the overnight run finishes.
