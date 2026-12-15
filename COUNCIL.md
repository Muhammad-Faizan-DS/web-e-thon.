# Fairmark overnight council — 15 Dec 2026

Local-only branch: **`cursor/overnight-plan`** (based on `main` @ `7932290`).  
Nothing was pushed. Owner reviews and pushes when awake.

---

## What shipped overnight

| SHA | Commit |
|---|---|
| `71c402b` | **fix(attempts):** start clock and consume key only after rules ack |
| `7218c68` | **fix(integrity):** server camera gate + silent decision notifications + Fairmark copy + QA pointer + expired Resume + no extend after publish |
| `3b7924a` | **feat(exams):** cross-question answer leakage check (#11) |
| `e836656` | **feat(grading):** vertical marking + early/late consistency signals + monitor polish |

### Feature detail

- **Clock before rules:** `startAttempt` creates the sitting with `awaitingRules`; `POST /api/attempts/:id/begin` starts the server clock and consumes the activation key.
- **Camera trust:** `POST /api/exams/:id/camera-ready` stores a short-lived audit attestation (JPEG). `startAttempt` ignores client `cameraReady`. `camera_return` requires three JPEG frames.
- **Notifications:** candidates notified on void (integrity), regrade, re-attempt approve/reject, and unblock. Dispute decisions were already notifying.
- **Expired Resume:** candidate exam list finalizes expired attempts and stops offering Resume past the deadline.
- **Extend after publish:** frozen exams with `resultsPublished` refuse window extension (`RESULTS_PUBLISHED`).
- **Brand:** user-facing PDF titles, workspace notice, client error text, seed org/live exam name, schema default → Fairmark.
- **#11 Answer leakage:** read-only Questions-tab panel; option / model-term giveaways across questions.
- **Vertical grading:** “Grade by question” panel over existing grading data.
- **#15 Consistency:** early vs late mean drift on written questions (`GET …/analytics/consistency`).
- **Monitor:** grouped alerts, awaiting-rules badge/status, offline recovery clarity, no hand emoji.

---

## Test final status

```
pnpm lint       → 0 errors, 1 known warning (candidate.tsx <img>)
pnpm typecheck  → pass
pnpm test       → 62 files, 268 tests passed (~181s)
```

No `pnpm dev` was running during the suite.

---

## Remaining known risks / not done

| Item | Why left |
|---|---|
| Production migrations 18/19 (esp. `0018_ai_examiner`) | Owner-only; agent must not touch Neon prod |
| JWT session-version revoke (§17.2) | Invasive overnight; skipped by plan |
| Import / GIFT deep bugs (§17.3–4) | No clear overnight repro; existing unit coverage green |
| Focus / keyboard exam polish (§17.13) | No safe repro; deferred |
| `pnpm vision:setup` / MediaPipe assets | Needed for real camera demos locally |
| Live Groq paths | Need `GROQ_API_KEY` in `.env.local`; product works without it |
| Accommodation passport / discipline IDE | Explicitly out unless light schema; skipped |
| Teaching dashboards / GPA / retention / LMS fluff | Explicitly later |

---

## Council — further improvements & easier UX

### Examiner (highest leverage)

1. **One “Prepare paper” strip** on Questions: quality + syllabus + leakage + time simulator in a single progressive checklist with “looks ready / needs a look” counts — reduce panel sprawl.
2. **Grade-by-question as default for written papers** — vertical view first; per-candidate accordion second.
3. **Consistency + recheck + style** as one “Fair marking” drawer with shared “save mark” affordance (already shared grade API).
4. **Publish blockers as a sticky bar** (ungraded / unreviewed / in progress / requests) with deep links into each queue.

### Candidate

1. **Rules screen copy** that states clearly: “Your time and key start when you continue.”
2. **Status language:** “Reading rules” / “Submitted” / “Awaiting results” instead of raw enum pills where possible.
3. **Camera gate UX:** one button that both checks locally and attests to the server (done) — add a clear failure path when vision assets are missing (“Install camera models” / examiner exception).

### Admin

1. **Requests inbox** already exists — surface unread notification count in nav more prominently after overnight notifies.
2. **Health strip** in admin: migration expected vs applied (read-only), so prod 18/19 is visible without digging.

### Product gaps vs competitors (still Fairmark-shaped)

- Stronger **paper prep** story (leakage now lands; keep suggestion-only).
- **Human-in-charge integrity** is a differentiator — never add numeric cheating scores.
- Skip LMS theater; deepen the five demo beats in `PLAN.md` §7 instead.

### Tech debt

- Handbook header SHA still stale vs `7932290` — refresh in a docs PR.
- `secureexam:` sessionStorage key prefix in candidate start — rename carefully with migration of open tabs, or leave as internal.
- Consider consolidating multiple grading `<details>` panels under one accordion later (UI only).

### Demo script beats (updated)

1. Trust the clock — start, rules, then clock/key.
2. Prevent a bad paper — Questions: syllabus + **answer leakage** + quality.
3. Sit resiliently — monitor shows reading-rules / offline recovery / grouped alerts.
4. Fair marks — grade-by-question + consistency + recheck; teacher decides.
5. Transparent results — publish → verify QR; result verification panel.

---

## Exact steps for the owner when awake

1. Open local branch: `git checkout cursor/overnight-plan` in `C:\Users\muham\Downloads\fairmark`.
2. Skim this file + `PLAN.md` Overnight progress.
3. Optional smoke: `pnpm db:dev`, `pnpm db:migrate`, `pnpm db:seed`, `pnpm vision:setup` if demoing camera, set `GROQ_API_KEY` only if testing live AI.
4. Re-run `pnpm lint && pnpm typecheck && pnpm test` if you want a fresh green check.
5. Push when ready (example):  
   `git push -u origin cursor/overnight-plan`  
   then open a PR into `main` on **`Muhammad-Faizan-DS/web-e-thon.`** (trailing dot).
6. **Before/after merge to production:** apply missing Neon migration(s) so health is 19/19 (handbook workflow). Do **not** let the agent run prod migrate.
7. Do **not** commit `.env*`.

---

## Assumption notes (safer handbook defaults)

- No automatic mark deductions anywhere.
- Camera gate proves a JPEG was posted by an authenticated enrolled candidate within 15 minutes — not biometric identity.
- Extending an exam after results publish is refused (fairness).
- Import/GIFT and JWT revoke deferred without weakening existing tests.
