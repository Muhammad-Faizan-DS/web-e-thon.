# QA findings: December 2026 round (14 testers)

Run on a local copy (production build + throwaway PGlite database). The real site and database were never touched.
Each tester's full report (repro steps, screenshots) stayed in the QA session's scratch space; this is the merged, deduplicated list.
Status as of 15 Dec 2026. Strike items through (or delete them) in the PR that fixes them.

**Totals (raw, before merging duplicates):** 0 Blocker · 69 Major · 136 Minor · 61 Polish.
The two T01 Majors (open redirect after sign-in, no return to the requested page) are **already fixed** (merged in PR #11).

What held up everywhere: role and ownership checks on every route probed (a second examiner was refused across all builder, publish, keys and insights routes), no answer keys in any candidate response, keys single-use with a 5-try lock, a phone refused by the server, double-click / two-tab start makes one attempt, autosave incl. offline, timer matches server deadline, import hardening (ZIP bombs, XXE, billion laughs, path traversal), CSV formula-injection guard, verify with tampered codes, multi-select marking under all three rules, AI-off fallbacks clean.

---

## Tier 1: fix first (integrity, wrong marks, lost work)

| # | Finding | Seen by | Recommended fix |
|---|---|---|---|
| 1 | **Forged `camera_return` resets the 10-min no-face clock** with no frames and no log entry; a script keeps a camera exam alive forever. Server also trusts a client `cameraReady: true`. | T09 | Require evidence for camera_return (a fresh face-check result tied to the attempt), log every return, never reset the clock on the client's word; derive camera readiness server-side. |
| 2 | **Sessions are never revoked**: sign-out, password reset and deactivation leave existing JWTs valid; reactivation revives old sessions. | T12, T02 | Add a per-user `sessionVersion` (or `passwordChangedAt`) column, embed it in the JWT, check it in the session callback; bump it on sign-out-everywhere, reset, deactivate. |
| 3 | **CSV user import commits the textarea, not the preview**: twice an Administrator account was created without being previewed. | T02 | Preview returns a signed token / hash of the parsed rows; "Import" sends that token and the server refuses if the text changed. Disable Import on edit. |
| 4 | **GIFT and Moodle XML imports save wrong answer keys or corrupt text and still mark rows valid**: short-answer/matching become multi-choice with every option correct; inline `<b>` imports as "[object Object]"; entities not decoded; `<…>` text deleted; escapes break options. Preview shows no choices/answers, so none of this is catchable. | T05 | Fix the parsers (flatten inline HTML to text, decode entities, honour GIFT escapes, refuse unsupported types with a clear reason instead of coercing); show choices + correct answers + topic/difficulty in the preview table (PRD 4.4). |
| 5 | **Exam clock starts and the key is burned on "Start exam", before the rules screen**; "Back" silently wastes the attempt, which later auto-submits blank. | T07 | Create the attempt (and consume the key) only when the candidate confirms on the rules screen; or warn and keep "Back" from abandoning. |
| 6 | **Locking an answer is one click, permanent, unconfirmed, even when blank**; navigator shows locked-blank like locked-answered; "Review and submit" doesn't flag never-opened questions or say submitting is final. | T08 | Confirm dialog on lock (stronger wording when blank); distinct navigator state; review screen lists unanswered + never-opened questions by number and states submission is final. |
| 7 | **Extending a closed exam's end date reopens it, even after results are published**; a never-started candidate could then sit it. No cap, no warning, no notice. | T06 | Refuse window changes after results are published (or require an explicit "reopen" action with a reason, audited and notified). Cap extensions. |
| 8 | **Class insights point at the wrong question** on shuffled/blueprint papers (numbered from the first student's paper); questions absent from that paper are never analysed. | T11 | Key insights by question id and label with the question's stem/bank number, not a paper position; aggregate across all papers. |
| 9 | **Learning coach tells students "You chose X" when they left it blank**: it matches cached demo explanations by question text across exams. | T14 | Scope cached explanations to (exam, question, attempt answer); never replay a demo explanation on a real exam. |
| 10 | **Regrades and decisions are silent**: regrading a published result (even downward) never notifies the candidate or shows the reason (PRD §5.37); no notices on strict void / re-attempt approve / reject. | T11, T03 | Notify on regrade with old/new mark and reason; notify examiner on void, candidate on approve/reject. |
| 11 | **Dispute outcomes can be silently overwritten** (examiner reversed the admin's "Resolved"); only the last reply is kept. | T03, T11 | Make a resolved dispute final for lower roles; store replies as a thread with history. |
| 12 | **Exam Studio critic says "No notes" when it never ran** (no AI key), so a question with two correct options can be approved unacknowledged. | T14 | Say "Checker only: critic not run" and require acknowledgement before approve. |
| 13 | **Public demo releases a stale mark** after the answer or transcription is edited. | T14 | Invalidate the prepared mark and quotes on any edit; re-mark before the examiner step. |

## Tier 2: strict-mode and integrity flow

- **"Cleared" on a strict-mode void does nothing**: success message, but the attempt stays voided and the request pending (T09). Either make clearing restore/forward the attempt, or disable Clear on void incidents with an explanation.
- **Permanently blocked candidate is told a re-attempt request is on its way** and sees an old cooldown time (T09); dashboard keeps showing "Voided" after approval, no cooldown/new key on the card (T03). Separate copy for "blocked" vs "awaiting decision"; refresh the card from the request state.
- **Standard-mode graded exams are called "a practice exam: no activation key"** right above the required key field (T04, T06, T09). Drive the copy from exam type/practice flag, not integrity mode.
- **Strict mode can't be published without a blueprint in every section** and the checklist doesn't say so; BR-11 says warn, not block (T04).
- **Camera denied/unavailable shows the raw browser error** with no advice or exception route (T07, T09).
- Monitor has **no "away" state**; **"Offline" is only a red dot** (not colour-blind/screen-reader safe) (T10).
- Void incident only "review" priority, summary just "fullscreen exit"; strict candidates can't explain; paste-accommodation candidates still logged for drop; copy/right-click only blocked inside the question panel; review pause eats exam time (T09).

## Tier 3: reliability and data safety

- **Database hiccups are reported as "Sign in…" (401) or 500**, incl. the grading page and concurrent candidate requests; also once "email and password don't match" (T03, T04, T07, T10, T11). Partly the local PGlite under 7-tester load, so confirm on Neon, but the bug is real: catch DB errors in the session callback and return 503 "try again", not 401.
- **Expired attempts show "Resume / In progress" for hours** until opened (T07, T08). Finalise on read in the dashboard query (or a cron sweep).
- **"Create test exams" on a shared server**: empty email falls back to candidate@example.test and revokes its keys; one run moves every enrolled candidate's windows (T03, T07). Require an explicit email; scope windows per candidate.
- **"Delete test exams"** (code review): fails once an attempt has an incident inquiry (deletes incidents before the sessions referencing them); wipes disputes, leaves dangling notifications, removes in-progress attempts with no counts (T03).
- **100-account CSV import ≈ 30 s in one request**: will time out on serverless and leave a partial import (T02). Batch in a transaction or chunked job with progress.
- Builder: exam type silently overwrites edited duration/delivery; duration longer than window accepted (Final preset by default); exam with window wholly in the past publishable; closing before opening accepted; no unsaved-changes warning anywhere (T04).
- A candidate can hold several in-progress attempts across exams (BR-03) (T11).
- `/api/health` leaks internals and reports a stale migration count (17 applied vs 15 expected → 503) (T11, T12). Compute expected from the journal; trim public output.
- NUL byte in JSON → 500; XFF-trusting IP throttle outside Vercel; CSP has no script-src (T12).

## Tier 4: candidate exam UX and accessibility (WCAG / DESIGN.md)

- **Keyboard shortcuts never fire**: handler ignores keys when focus is on radios/buttons, which is always (`src/components/workspaces/workspace.tsx:229-237`) (T08, T13).
- **Focus dropped to `<body>`** after Next/Previous, save, publish, open workspace, review, wrong key (T08, T13, T07, T04).
- **Question text loses line breaks and indentation** (code questions become wrong); markdown/imported HTML shown raw (T04, T05). Render with `white-space: pre-wrap` or a safe markdown renderer.
- Dark theme makes every radio look selected; font-size setting doesn't change question text; "List view" identical; answered counter/navigator stale until 15 s refresh (T08).
- **A long unbroken announcement pushes "Got it" thousands of px off-screen** and blanks the exam (T10); same class of bug: a 150-char name breaks the Users table (T02). Add `overflow-wrap: anywhere` on user text.
- Phone layouts: Users role select shrinks to a chevron; Live monitor scrolls sideways; viva card overflows at 375 px; admin stat labels cut (T13, T07, T10).
- Pause dialog doesn't trap focus; timer not in a live region; login field errors not announced; tap targets < 24 px (T13, T08, T01).
- Missed / starts-tomorrow / locked / submitted all say "There is no active exam entry"; missed exam shown under Completed as "Closed · Active"; practice re-open says "when your examiner publishes it" with confetti; late start and extra time never explained (T07, T06, T08).

## Tier 5: admin / examiner tooling gaps

- Audit log: no target identity, filters or paging (T02). Exam oversight: flat list, no filters/dates/examiner/counts (T03).
- Examiner can't see or edit accommodations after inviting (T06). One bad email fails a whole invite batch with "Check the request fields." (T06).
- Monitor gaps vs PRD §2.5: time credit has no reason and candidate isn't told; read receipts don't list who hasn't read; no sort/search/help/locked/time-ended filters; no unlock/lift-pause/camera-exception actions; admin can't review incidents (T10).
- Printed key sheet doesn't name the exam; "Copy keys" ignores selection; select-all regenerate fails once anyone started; deactivated candidates show an "Active" key (T03, T06).
- Question editor: one vague error for every wrong-choices case; checklist shows blockers one at a time and hides the marks mismatch (T04). Generic "Check the request fields." / raw Zod text across forms (T02, T04, T05).
- Grading screen shows bare option ids and never the correct choices; published result shows no answers; admin can't open result PDFs (PRD §4) (T11).

## Polish (themes)

"SecureExam" codename in PDF title/filename and some messages; every signed-in tab titled "Fairmark"; four date formats and no time zone; "Published" (admin) vs "Closed" (examiner); unbranded 404 and HTML 404s under `/api`; `/verify` rejects upper-case codes; "1 incidents"; Moodle CSV lacks a UTF-8 BOM; 30-day cookie with no idle timeout.

## Open owner decision (carried over)
Whether criterion labels and points are shown to candidates in the coach (PRD §24.9).
