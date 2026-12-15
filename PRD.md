# PRD — SecureExam: Secure Examination Management System
**Technoverse 5.0 · Web-e-Thon · COMSATS Lahore · 27 Nov 2026 (build 10:00–20:00) · Evaluation 28 Nov 16:00–19:00**
**Team:** Dev A (Burhan) — Backend · Dev B — Frontend · **Status:** FINAL — this file is the single source of truth. If any other doc disagrees, this wins. Official problem statement wins over this PRD.

---

## 0. TL;DR for the coding agent
- Build a **full-stack Next.js web app** for creating, delivering, monitoring and grading online exams with **3 roles**: Admin, Examiner, Candidate.
- **The server is the only source of truth** for time, questions, answers, marks and permissions. The client is a display + signal sensor.
- Integrity is **browser-only, privacy-first, human-reviewed**: detect → warn → log → examiner decides. Nothing is penalised automatically except the declared Strict-mode rule (which still goes through human approval for re-attempts).
- **Deadline 19:40 final push. No commits/pushes/deploys after 20:00 = disqualification.**

**One-line identity (first sentence of the demo):**
> "SecureExam is an exam platform where the server owns time, questions and marks — a dropped connection costs no one a mark, every randomized paper is equally difficult, and every integrity flag is reviewed by a human, not a machine."

---

## 1. Scoring we optimise for

```mermaid
pie showData title Official rubric (100 marks)
    "Core functionality" : 30
    "Technical quality & reliability" : 20
    "UI/UX & product design" : 20
    "Secondary features (all 8)" : 15
    "Open innovation" : 15
```

Rulebook also scores: requirement analysis (ambiguities resolved), validations FE+BE, backend architecture, OO/DB design, **technology selection reasons**, **mapping design → code**. Generic AI-looking UI is explicitly penalised. Placeholders get no full credit.

**Innovation challenges chosen:** **5.3 Failure-Resilient** (primary), **5.2 Fairness of Randomized Papers** (secondary), **5.1 Integrity in the AI Era** (explainable integrity engine). Depth over breadth.

---

## 2. Tech stack & reasons (judges ask "why")

| Layer | Choice | Why |
|---|---|---|
| Framework | **Next.js 15 App Router + TypeScript** | One deployable for UI + API; server components keep answer keys off the client; type safety across FE/BE |
| DB | **PostgreSQL (Neon free tier)** | Relational integrity (FKs, unique constraints, transactions, `FOR UPDATE`) is exactly what exam state needs |
| ORM | **Drizzle ORM** + drizzle-kit | SQL-close, typed, fast migrations; raw SQL when needed |
| Auth | **Auth.js (credentials)** or Better Auth, argon2/bcrypt | No paid identity provider; httpOnly session cookies |
| Validation | **Zod** shared schemas | Same rules on frontend and backend (rubric: FE+BE validation) |
| UI | **Tailwind + shadcn/ui + lucide + sonner** | Accessible primitives (Radix), fast to compose, not template-looking if themed |
| Charts | **Recharts** | Simple, SSR-safe |
| Offline queue | **Dexie (IndexedDB)** | Durable pending-save queue across refresh/outage |
| PDF / QR | **@react-pdf/renderer**, **qrcode** | Server-side PDF, no paid service |
| Import | **papaparse** + custom Moodle XML/GIFT parsers | CSV/JSON/Moodle formats |
| Camera (P2) | **@mediapipe/tasks-vision** FaceDetector (self-hosted model) | Runs on candidate device, free, no video upload |
| Realtime | **Polling 5 s** (TanStack Query refetchInterval) | Vercel serverless can't hold WebSockets; polling is reliable in a demo |
| Deploy | **Vercel + Neon** | Free, preview deploy per PR |

**Explicitly NOT used:** separate FastAPI backend, Redis, WebSockets, Safe Exam Browser, screen sharing, audio monitoring, face recognition/biometrics, paid AI APIs (the optional question generator in §24.7 uses Groq's free tier and is off without a key), encrypted offline hand-in files.

**Supported browsers:** Chrome / Edge desktop (latest). Others: banner "Best on Chrome or Edge".


### 2.5 Additions from the exam-portal guide (proctor screen)

Source: the owner's reference case study, "Designing a complete Online Examination Portal from scratch" (D. Saxena). Its proctor screen asks for many actions with **no navigation and minimal popups**. Only free ideas that fit §1's philosophy are taken. The frontend for all of them is built on the mock API (`src/lib/client/proctor.ts`, `src/mocks/server.ts`). **Dev A** builds the endpoints in §12 rows 50–59 and moves the shapes into `src/contracts` via a `contract` PR.

| Guide idea | Our version | Owner |
|---|---|---|
| Act on one student without leaving the live screen | Monitor **command panel**: a side sheet with status, time left, contact, incidents, private messages, reminders and **extend time** (minutes + required reason, audited, the candidate is told) | B (done on mocks) + A |
| Filtered views (disconnected, paused, warned, submitted, on break, ended) | Monitor filters: Asking for help, Offline, Locked, Submitted, Time ended (plus the existing ones) | B (done) |
| Raise hand, chat, break request | Workspace **Ask for help** (question / technical / break + message). The examiner replies privately. A break never pauses the clock; only an audited extension adds time | B (done on mocks) + A |
| Message all students with acknowledgment status | Announcement **read receipts**: the candidate taps "Got it", and the monitor shows "n of m acknowledged" and who hasn't | B (done on mocks) + A |
| Extend exam end time, end exam | **Add time for everyone** (audited, announced) and **Close exam now** (existing §12 #19, with a reason) | B (done on mocks) + A |
| Proctor dashboard: connectivity test, instructions for proctor and student, report issue | Exam page **Before you start**: connectivity test (5 round trips to `/api/ping`), examiner-only notes beside the candidate instructions, **Report an issue** (also on the dashboard) | B (done on mocks) + A |
| Live webcam streams, AI alerts, photo ID verification | **Not built**: §21 forbids it, images would leave the device, and streaming needs paid infrastructure | — |
| Pause / resume the whole exam | **Not built**: conflicts with the fixed server deadline (BR-05). "Add time for everyone" covers the need | — |
| Role switching | **Not built**: one role per account (§2.1) | — |

Rules: messages, reminders and extensions are written to the audit log. Wording stays neutral (rule 8). An extension moves `attempts.deadline` only through an examiner action with a reason; nothing automatic ever adds time.

---

## 3. System architecture

```mermaid
flowchart LR
  subgraph Client["Browser (untrusted sensor + display)"]
    UI[React UI / shadcn]
    WS[Exam Workspace]
    DET[Integrity detectors<br/>fullscreen · visibility · blur · paste · camera]
    Q[(IndexedDB<br/>pending-save queue)]
  end
  subgraph Server["Next.js server (source of truth)"]
    MW[Auth + RBAC middleware]
    API[Route Handlers / Server Actions]
    ENG[Attempt Engine<br/>timer · state machine · reveal · open-limit]
    GR[Grading Engine]
    INT[Integrity Engine<br/>event correlation · incidents]
    AN[Analytics<br/>item stats · fairness · collusion]
    PDF[PDF + QR signer]
  end
  DB[(PostgreSQL / Neon)]
  UI --> MW --> API
  WS --> Q --> API
  DET --> API
  API --> ENG & GR & INT & AN & PDF
  ENG & GR & INT & AN & PDF --> DB
```

**Trust rule:** every client signal is *untrusted evidence*. Every rule that matters (time, eligibility, ownership, locks, limits, submissions, grading) is enforced in `src/server/**`.

---

## 4. Roles & permissions

| Capability | Admin | Examiner | Candidate |
|---|:-:|:-:|:-:|
| Manage users & roles, deactivate | ✅ | ❌ | ❌ |
| Question bank (own) | view all | ✅ | ❌ |
| Create/configure/publish exams (own) | view all | ✅ | ❌ |
| Enroll candidates | ❌ | ✅ (own exams) | ❌ |
| Show, copy, print and regenerate activation keys | ✅ (any exam, no email needed) | ✅ (own exams) | ❌ |
| Live monitoring, announcements, time credit | view | ✅ | ❌ |
| Review incidents (Cleared/Confirmed) | ✅ | ✅ | ❌ |
| Re-attempt requests | **approve/reject** | add note + forward (**cannot approve**) | auto-created |
| Unblock permanently blocked candidate | ✅ | ❌ | ❌ |
| Grade, regrade, publish results | ❌ | ✅ | ❌ |
| Take exams | ❌ | sandbox only | ✅ (enrolled) |
| View results | all | own exams | **own, published only** |
| Audit log | ✅ | own exams | ❌ |

Enforced on the backend via `requireRole()` + ownership checks (`exam.examiner_id = user.id`, `enrollment exists`). Hidden buttons are UX only.

---

## 5. End-to-end user flow (source of truth, 43 steps)

```mermaid
flowchart TD
  A0[Admin creates users / CSV import] --> E1[Examiner builds question bank<br/>manual · CSV · JSON · Moodle XML · GIFT]
  E1 --> E2[Create exam + settings + blueprint]
  E2 --> E3{Publish checklist passes?}
  E3 -- no --> E2
  E3 -- yes --> E4[Sandbox preview] --> E5[Publish → enroll → extra time → generate activation keys]
  E5 --> C1[Candidate logs in → dashboard]
  C1 --> C2{Desktop device?}
  C2 -- no --> C2x[Portal only: 'Desktop or laptop required']
  C2 -- yes --> C3[Enter activation key] --> C4{Camera check on?}
  C4 -- yes --> C5[Consent + face check] --> C6
  C4 -- no --> C6[Start screen: real time available] --> C7[Start → 3-2-1 → fullscreen]
  C7 --> X[Exam workspace]
  X --> S1[Submit summary → confirm] --> S2[Submitted once + incident report]
  S2 --> R1[Examiner: auto-grade + grade written + review incidents]
  R1 --> R2{All graded AND all incidents reviewed?}
  R2 -- no --> R1
  R2 -- yes --> R3[Publish] --> C9[Candidate sees own result → PDF → QR verify]
  R3 --> AN[Analytics: summary · item stats · fairness · collusion · Moodle CSV]
```

### Phase 0 — Setup (Admin)
1. Admin creates examiner and candidate accounts (or CSV import).
2. Admin can deactivate a user → existing sessions invalid immediately (check `users.active` on every request).

### Phase 1 — Build the exam (Examiner)
3. Question bank: single MCQ, multi-select, written; topic, difficulty (1–3), marks. Import CSV/JSON/Moodle XML/GIFT with per-row error preview; import valid rows or fix and retry.
4. Create exam: title, instructions, window `starts_at–ends_at`, duration, total marks, multi-select rule (`all_or_nothing | partial | partial_negative`), blueprint (count per topic × difficulty), `open_limit` (default 5, any number, or unlimited), `sequential_reveal` (on/off), `integrity_mode` (`standard | review | strict`, default `review`), `camera_check` (off by default).
5. Publish checklist (blocks publish): marks sum = total marks; each blueprint cell has enough questions (warn: "needs 5 hard Algebra, bank has 3"); ends_at > starts_at; duration > 0; ≥1 question.
6. Sandbox: examiner takes the exam as a candidate; `is_sandbox=true`; excluded from every stat/report/result.
7. Publish → enroll candidates → optional per-candidate extra time (multiplier 1.0–2.0) and `allow_paste` accommodation → **Generate activation keys** → print/CSV export.

### Phase 2 — Entering (Candidate)
8. Dashboard: Available / Upcoming / Completed with instructions and access status.
9. Phone/tablet: portal usable (dashboard, results, PDFs). Exam page shows **"This exam can only be taken on a desktop or laptop computer."** No Start button. "Desktop site" mode does not bypass.
10. Enter activation key (bound to this candidate, single-use; 5 wrong → locked + examiner alert).
11. If camera check on: consent screen → camera permission → face visible. Denied → cannot start (examiner may grant exception).
12. Start screen: rules + "You have **N** minutes" (= min(duration × multiplier + credit, window end − now)) → Start → 3-2-1 → fullscreen.

### Phase 3 — Taking the exam
13. Workspace: server timer, question palette, watermark (name + ID), connection chip, announcements, scratchpad, preferences (font size, theme, layout), keyboard shortcuts.
14. Per-candidate shuffled questions (within blueprint cells) and options. If `sequential_reveal`: server releases only the current question; unseen questions never reach the client.
15. Answers autosave (debounced 800 ms) and are editable. Candidate may revisit **seen** questions, never jump ahead.
16. Optional **Lock** = final (server 409 on change). **Flag** for review. Skipped can be "locked blank".
17. **Open limit:** open = seen but not locked. When open ≥ limit → next question not released → "You have 5 open questions. Lock at least one to continue." Examiner can raise the limit live (all or one candidate).
18. No paste, right-click, copy, cut, drag-drop, text selection on stems. Each blocked action logged with question number (not a violation). Exception: `allow_paste` accommodation.
19. Timer warnings at 5 min and 1 min (toast + aria-live).

### Phase 4 — Disruptions
20. Refresh / browser crash → resume with answers + server time. No key again. Re-enter fullscreen gate.
21. Internet drop → "Offline · 3 changes queued", timer keeps running server-side. On reconnect → "Synced ✓". Server records heartbeat gap; examiner sees "lost 4m12s (server-measured)" and may grant credit ≤ gap (audit-logged).
22. Device dies → log in on another **desktop**, resume.
23. Second tab/device opens the same attempt → new session takes over; old session's saves rejected (409 `SESSION_SUPERSEDED`), old tab shows "Exam continued in another window".
24. Leaves fullscreen / tab hidden / window blur → overlay "Return to the exam in 3…2…1":
    - **Standard:** log only.
    - **Review (default):** type explanation (≥10 chars) + 30 s wait → continue; examiner notified.
    - **Strict:** attempt **voided** (answers kept read-only, not scored) → re-attempt request → examiner adds note + forwards → **admin** approves/rejects with reason → if approved: 15-min cooldown → new key → new attempt with full fresh time (capped by window) and **50 % new questions** from same blueprint cells → **2nd violation = permanent block** (admin-only unblock).
25. Camera signal (no face > 5 s, ≥2 faces, face out of frame) → **warning only, exam continues** → 3-frame snapshot burst saved with question number + description.

### Phase 5 — Submit
26. Submit → summary "3 unanswered · 2 open · 1 flagged" with jump links → confirm.
27. Submitted exactly once (idempotent); at expiry auto-submit with saved answers.
28. Submission carries incident report ("Submitted · 2 incidents for review").
29. Confirmation: "Results will appear when published."

### Phase 6 — Monitoring & review (Examiner)
30. Live monitor: attempts, progress, open count, connection gaps, incidents; send announcements; handle requests; raise open limit; grant time credit.
31. Incident cards = correlated events (≤60 s window) e.g. "Left fullscreen → returned after 45 s → blocked paste 348 chars · Q7 · camera: 2 faces".
32. Review each: **Cleared** / **Confirmed** + note.
33. Confirmed outcome: `warning_only | zero_question | escalate_void` (→ admin). Never automatic deductions.

### Phase 7 — Grading & results
34. Auto-grade MCQ and multi-select per rule.
35. Manual grading of written answers (0 ≤ marks ≤ max, FE+BE), with feedback; grader sees edit timeline (char-count over time + blocked pastes).
36. **Publish blocked** until all written answers graded AND all incidents reviewed.
37. Publish. Regrade after publish requires reason → audit log → candidate notified ("Q7 regraded").
38. Candidate sees **only own published** result → PDF → QR → public verify page (masked name, exam, score, date, valid/invalid).

### Phase 8 — Analytics (Examiner)
39. Exam summary: mean, median, min, max, pass rate, distribution histogram.
40. Item stats: facility p, corrected discrimination, skipped %, most-chosen wrong option. Flags: disc < 0 **"Check answer key"** (red), disc < 0.15 low, p < 0.2 very hard, p > 0.92 too easy.
41. Fairness chart: paper difficulty spread, 500 simulated papers, naive random vs blueprint.
42. Collusion check: pairs with unusually many identical **wrong** answers → "Possible answer sharing — review". Moodle-compatible grade CSV export.

### Phase 9 — Admin oversight
43. Approve/reject re-attempts, unblock, full audit log.

---

## 6. State machines

### 6.1 Exam lifecycle
```mermaid
stateDiagram-v2
  [*] --> draft
  draft --> published: publish checklist passes
  published --> draft: unpublish (only if no attempts)
  published --> ongoing: now ≥ starts_at (DERIVED, not stored)
  ongoing --> completed: now ≥ ends_at (DERIVED)
  completed --> results_published: all graded + incidents reviewed
```
`ongoing/completed` are **derived from time** (document as a resolved ambiguity). Stored: `draft | published`, plus `results_published` boolean. After first attempt starts: questions, duration, blueprint frozen; only `ends_at` extension + announcements allowed.

### 6.2 Attempt
```mermaid
stateDiagram-v2
  [*] --> in_progress: start (key ok, eligible, desktop)
  in_progress --> submitted: candidate submits
  in_progress --> auto_submitted: deadline passed (lazy finalize / sweeper)
  in_progress --> voided: strict-mode violation
  submitted --> graded
  auto_submitted --> graded
  voided --> [*]: kept read-only, not scored
  graded --> [*]
```
All transitions inside a transaction with `SELECT … FROM attempts WHERE id=$1 FOR UPDATE`.

### 6.3 Enrollment (strict mode)
```mermaid
stateDiagram-v2
  [*] --> active
  active --> pending_review: strict violation (attempt voided)
  pending_review --> cooldown: admin approves (cooldown_until = +15m)
  pending_review --> rejected: admin rejects
  cooldown --> active: cooldown elapsed (new key issued)
  active --> blocked: 2nd strict violation
  blocked --> active: admin unblock (reason)
```

### 6.4 Re-attempt approval sequence
```mermaid
sequenceDiagram
  participant C as Candidate
  participant S as Server
  participant E as Examiner
  participant A as Admin
  C->>S: violation (fullscreen exit, grace expired)
  S->>S: attempt → voided, enrollment → pending_review, request(pending_examiner)
  S-->>C: "Attempt voided — request sent for review"
  E->>S: view evidence, add note, forward
  S->>S: request → pending_admin (examiner approve = 403)
  A->>S: approve(reason) / reject(reason)
  S->>S: approve → revoke old key, issue new key, cooldown_until=+15m, audit
  S-->>C: "Approved — available in 14:32" / "Rejected: reason"
  C->>S: start attempt #2 after cooldown with new key
  S->>S: build paper: keep 50% of attempt-1 Qs, replace 50% from same cells
```

### 6.5 Answer save path (failure-resilient)
```mermaid
sequenceDiagram
  participant W as Workspace
  participant Q as IndexedDB queue
  participant S as Server
  W->>Q: enqueue {qid, response, seq, client_ts}
  Q->>S: POST /answers (batch)
  alt online & attempt in_progress & now ≤ deadline+5s & session current
    S-->>Q: 200 {saved seq}
    Q->>Q: drop acked items (only if seq unchanged)
  else offline
    Q->>Q: keep, chip "Offline · n queued", retry backoff
  else after deadline
    S-->>Q: 409 DEADLINE_PASSED (accepted only if server logged a heartbeat gap covering the deadline AND arrival ≤ deadline+120s; flagged as incident)
  end
```

---

## 7. Data model

```mermaid
erDiagram
  users ||--o{ exams : creates
  users ||--o{ questions : owns
  users ||--o{ enrollments : "enrolled as candidate"
  exams ||--o{ exam_questions : includes
  questions ||--o{ exam_questions : "used in"
  exams ||--o{ enrollments : has
  enrollments ||--o{ activation_keys : gets
  enrollments ||--o{ attempts : makes
  attempts ||--o{ attempt_questions : "frozen paper"
  attempts ||--o{ answers : has
  attempts ||--o{ events : emits
  events ||--o{ snapshots : "camera burst"
  attempts ||--o{ incidents : "correlated into"
  attempts ||--o| reports : issues
  attempts ||--o{ reattempt_requests : triggers
  exams ||--o{ announcements : has
  users ||--o{ audit_log : acts
```

| Table | Key columns |
|---|---|
| users | id, name, email (unique lower), password_hash, role `admin|examiner|candidate`, active, created_at |
| user_prefs | user_id PK, prefs jsonb (font_size, theme, layout) |
| questions | id, owner_id, topic, difficulty 1–3, type `single|multi|written`, text, options jsonb `[{id,text,is_correct}]`, marks, archived, created_at |
| exams | id, examiner_id, title, instructions, starts_at, ends_at, duration_min, total_marks, status `draft|published`, results_published, settings jsonb `{multi_select_rule, blueprint:[{topic,difficulty,count}], open_limit, sequential_reveal, integrity_mode, camera_check, grace_sec:3, cooldown_min:15, shuffle_options:true}`, frozen_at |
| exam_questions | exam_id, question_id, PK(exam_id, question_id) |
| enrollments | id, exam_id, candidate_id, status `active|pending_review|cooldown|rejected|blocked`, strikes, cooldown_until, time_multiplier (1.0–2.0), allow_paste, camera_exception, open_limit_override, UNIQUE(exam_id, candidate_id) |
| activation_keys | id, enrollment_id, key_hash, hint (last 2), status `active|used|revoked|locked`, failed_tries, issued_at, used_at |
| attempts | id, enrollment_id, exam_id, candidate_id, attempt_no, is_sandbox, status `in_progress|submitted|auto_submitted|voided|graded`, started_at, deadline_at, submitted_at, active_session_id, current_index, time_credit_sec, last_heartbeat_at, score, paper_difficulty. Partial UNIQUE (enrollment_id) WHERE status='in_progress' |
| attempt_questions | attempt_id, question_id, position, option_order jsonb, marks, answer_key jsonb (server only), seen_at, locked_at — snapshot |
| answers | attempt_id, question_id, response jsonb, seq, locked, flagged, saved_at, awarded_marks, grader_id, feedback, edit_timeline jsonb. PK(attempt_id, question_id) |
| events | id, attempt_id, type, question_id, at (server), client_at, duration_ms, meta jsonb, incident_id |
| incidents | id, attempt_id, started_at, ended_at, duration_sec, priority `low|review|priority`, summary, review_status `unreviewed|cleared|confirmed`, outcome `warning_only|zero_question|escalate_void`, reviewer_id, note |
| snapshots | id, event_id, attempt_id, seq 1–3, image bytea, taken_at (max 20 bursts/attempt) |
| reattempt_requests | id, attempt_id, enrollment_id, status `pending_examiner|pending_admin|approved|rejected`, examiner_note, admin_id, admin_reason, created_at, decided_at |
| announcements | id, exam_id, target_candidate_id null, message, created_at |
| reports | id, attempt_id unique, verify_code unique, hmac, issued_at |
| audit_log | id, actor_id, action, entity, entity_id, before jsonb, after jsonb, reason, at |

Indexes on every FK column. Timestamps `timestamptz` UTC.

---

## 8. Core business rules (BR) — enforced server-side

| ID | Rule |
|---|---|
| BR-01 | Every route: `requireUser()` (active) + `requireRole()` + ownership/enrollment check. |
| BR-02 | `deadline_at = min(started_at + duration×time_multiplier + time_credit, exam.ends_at)`. Client timer = `deadline_at − server_now` (server sends `server_now` every response). |
| BR-03 | Start requires: published, now ∈ window, enrolled, enrollment `active`, not cooldown, valid key, desktop check, no other in_progress attempt. |
| BR-04 | Paper snapshot on start: blueprint draw (seeded crypto-random) → attempt_questions with option order + marks + key. Bank edits never affect active attempts. |
| BR-05 | Answer keys never serialised to candidate responses (dedicated DTOs). |
| BR-06 | Save accepted only if attempt `in_progress`, session current, not locked, now ≤ deadline + 5 s (see 6.5 exception). Higher `seq` wins. |
| BR-07 | Sequential reveal: next question released only if `open_count < open_limit` (override if set). |
| BR-08 | Submit: `UPDATE attempts SET status='submitted' … WHERE id=$1 AND status='in_progress'` in `FOR UPDATE` tx → idempotent. |
| BR-09 | Lazy finalize: any read/write of an expired in_progress attempt auto-submits first; plus `/api/cron/finalize` sweeper. |
| BR-10 | Strict violation → void + request; examiner cannot approve (403); admin decides; 2nd violation → blocked. |
| BR-11 | Re-attempt paper: keep 50 % of prior questions, replace 50 % from same topic×difficulty cell; warn at publish if cells too small. |
| BR-12 | Results publish blocked until every written answer graded and every incident reviewed. |
| BR-13 | Candidate results: `candidate_id = me AND results_published`. |
| BR-14 | Sandbox excluded from all stats, results, reports, collusion. |
| BR-15 | Multi-select: all_or_nothing = full if exact set; partial = marks × correct_chosen/total_correct, 0 if any wrong; partial_negative = marks × (correct − wrong)/total_correct, floored at 0. |
| BR-16 | Manual marks: 0 ≤ marks ≤ question marks, 2 decimals; regrade after publish requires reason. |
| BR-17 | Activation key: hash stored, bound to enrollment, single-use, 5 failed → locked + event. |
| BR-18 | Desktop-only start/resume: client deviceCheck true AND `Sec-CH-UA-Mobile` ≠ `?1` AND UA not mobile → else 403 `DESKTOP_REQUIRED`. |
| BR-19 | Time credit ≤ server-measured heartbeat gap, ≤ 25 % of duration, examiner only, audit-logged. |
| BR-20 | Questions used in any attempt cannot be deleted → archived. Exam settings frozen after first attempt (only ends_at extension). |
| BR-21 | Monitoring signals are never conclusive; UI wording "signals for review". |

---

## 9. Integrity engine (5.1)

```mermaid
flowchart LR
  E1[fullscreen_exit] --> COR
  E2[visibility_hidden] --> COR
  E3[window_blur] --> COR
  E4[paste_blocked / copy_blocked / context_menu] --> COR
  E5[camera: no_face / multi_face / out_of_frame] --> COR
  E7[devtools / print / side panel / large insert / extra screen] --> COR
  E6[heartbeat_gap / offline / reconnect] --> COR
  COR{Correlate per attempt<br/>events within 60 s} --> INC[Incident card<br/>duration · question · events]
  INC --> PRI{Priority rules}
  PRI -->|"< 10 s, single event"| L[low]
  PRI -->|"> 10 s away OR camera signal"| R[review]
  PRI -->|"away > 10 s then blocked paste, OR ≥3 incidents / 10 min"| P[priority]
  L & R & P --> HUM[Examiner: Cleared / Confirmed → outcome]
```

- **Prevention (client):** fullscreen required, questions hidden outside fullscreen, block contextmenu/copy/cut/paste/drop/`beforeinput insertFromPaste|insertFromDrop`, `user-select:none` on stems, `beforeunload` warning, watermark.
- **Detection:** events above + `navigator.sendBeacon` on `pagehide`; every event stores `question_id`.
- **Browser tools (13 Dec):** developer-tools shortcuts (F12, Ctrl+Shift+I/J/C, Cmd+Option+I/J/C, view source) and print (Ctrl+P, `beforeprint`) are blocked with a warning and logged as `devtools_blocked` / `print_blocked`; printing leaves the questions off the page. A panel docked beside the page (developer tools, or an AI side panel such as Gemini in Chrome) is noticed when the page loses 160+ px of width while the window does not (zoom factored out) and logged as `side_panel_open`. A written answer that grows by 40+ characters in one change while paste is blocked (autofill, an extension, a typing tool) is logged as `text_inserted` with its length only, and shows in the grading view next to blocked pastes. A desktop spanning several displays (`screen.isExtended`, Chrome/Edge) is logged as `extra_screen` at start. All are low-priority review signals, never automatic actions. Stated limit: a browser cannot see an AI panel's contents, an undocked developer-tools window or a second device.
- **Mitigation:** per-candidate shuffle, sequential reveal, open limit, watermark, blueprint equivalence.
- **Evidence:** correlated incidents, snapshots, edit timeline, collusion pairs, audit log.
- **No numeric "cheating score". No auto deductions.**
- Camera (P2): MediaPipe every 1.5 s; debounce one event per signal per 20 s; 3 frames 320×240 JPEG q0.5; stop tracks on submit.
- Phones in "desktop mode" detection: `matchMedia('(pointer: coarse)')`, `screen.width < 1024`, iPadOS (`maxTouchPoints > 1` + Macintosh UA), `navigator.userAgentData?.mobile`.

**Honest limits (say in demo):** a web app cannot see other apps, second devices or OS overlays (e.g. Cluely); client blocks can be bypassed with DevTools. Server rules + human-reviewed evidence are the real enforcement; full OS lockdown would need Safe Exam Browser (future work).

**Frontend API table (from the frontend branch; the implemented backend routes are in §12 and the README):**

| # | Method and path | Auth | Purpose | BR |
|---|---|---|---|---|
| 1 | `POST /api/auth/login` | P | email + password → session cookie | 21 |
| 2 | `POST /api/auth/logout` | any | delete session | |
| 3 | `GET /api/auth/me` | any | current user + role + preferences | 02 |
| 4 | `GET /api/admin/users` | A | list/filter users | 01 |
| 5 | `POST /api/admin/users` | A | create user with temp password | 20 |
| 6 | `PATCH /api/admin/users/{id}` | A | name, role, is_active, reset password | 02 |
| 7 | `GET /api/admin/audit` | A | audit log, paginated | 21 |
| 8 | `GET /api/questions` | E | own bank, filter topic/difficulty/type/search | 01 |
| 9 | `POST /api/questions` | E | create question | 06 |
| 10 | `PATCH /api/questions/{id}` | E | edit, or archive with `{archived:true}` | 06 |
| 11 | `POST /api/questions/import?dryRun=` | E | CSV/JSON import | 20 |
| 12 | `GET /api/exams` | E A | own exams (admin: all) with phase + counts | 03 |
| 13 | `POST /api/exams` | E | create draft | 03 |
| 14 | `GET /api/exams/{id}` | E A | detail + checklist | 03 |
| 15 | `PATCH /api/exams/{id}` | E | edit draft settings | 03 |
| 16 | `PUT /api/exams/{id}/questions` | E | set assigned questions, order, marks | 03 |
| 17 | `POST /api/exams/{id}/publish` | E | validate checklist and publish | 03 |
| 18 | `POST /api/exams/{id}/unpublish` | E | back to draft if no attempts | 03 |
| 19 | `POST /api/exams/{id}/close` | E | close early with a reason, finalize all live attempts (`examiner_close`), announce | 10 |
| 20 | `GET /api/exams/{id}/enrollments` | E | list with attempt status | 01 |
| 21 | `POST /api/exams/{id}/enrollments?dryRun=` | E | enroll by ids/emails, or CSV import | 20 |
| 22 | `DELETE /api/enrollments/{id}` | E | remove if no attempt | |
| 23 | `GET /api/me/exams` | C | available / upcoming / completed (sweeps) | 04 11 |
| 24 | `GET /api/me/exams/{examId}` | C | entry info: instructions, policy, access status | 04 |
| 25 | `GET /api/me/preferences` · `PUT` | C | workspace preferences | |
| 26 | `POST /api/exams/{id}/attempts` | C E(sandbox) | start or resume → `AttemptState` | 04–07 12 17 |
| 27 | `GET /api/attempts/{id}` | C E(sandbox) | full state for resume (sweeps) | 08 11 |
| 28 | `PUT /api/attempts/{id}/answers/{aqId}` | C | save with revision → `SaveAnswerAck` | 09 |
| 29 | `PUT /api/attempts/{id}/flags/{aqId}` | C | flag/unflag | 09 |
| 30 | `POST /api/attempts/{id}/heartbeat` | C | serverNow, status, announcements | 05 11 |
| 31 | `POST /api/attempts/{id}/events` | C | batch integrity observations | 18 |
| 32 | `POST /api/attempts/{id}/submit` | C | finalize → `SubmissionReceipt` (idempotent) | 10 |
| 33 | `DELETE /api/attempts/{id}` | E | discard sandbox attempt only | 17 |
| 34 | `POST /api/attempts/{id}/requests` | C | request unlock / re-attempt | 13 |
| 35 | `GET /api/exams/{id}/requests` | E | pending + decided requests | 13 |
| 36 | `POST /api/requests/{id}/decision` | E | approve/deny with note | 13 |
| 37 | `GET /api/exams/{id}/monitor` | E | live rows + totals (sweeps) | 11 18 |
| 38 | `POST /api/exams/{id}/announcements` | E | broadcast | |
| 39 | `GET /api/attempts/{id}/incidents` | E | grouped incident timeline | 18 |
| 40 | `PUT /api/attempts/{id}/incidents/{key}/review` | E | dismiss / follow-up + note | 18 |
| 41 | `GET /api/exams/{id}/grading` | E | written-answer queue (sweeps) | 15 |
| 42 | `PUT /api/attempts/{id}/grades/{aqId}` | E | manual score + feedback | 15 |
| 43 | `GET /api/exams/{id}/results` | E | preview table + blockers | 16 |
| 44 | `POST /api/exams/{id}/results/publish` | E | publish + issue reports | 16 19 |
| 45 | `GET /api/me/results/{attemptId}` | C | own published result | 16 |
| 46 | `GET /api/attempts/{id}/report.pdf` | C E A | candidate result PDF | 19 |
| 47 | `GET /api/exams/{id}/report.pdf` | E A | exam summary PDF | 19 |
| 48 | `GET /api/verify/{code}` | P | masked verification result | 19 |
| 49 | `GET /api/exams/{id}/analytics` | E A | exam + question analytics | 17 |
| 50 | `GET /api/exams/{id}/proctor` | E | messages, extensions, announcement acks, examiner notes, candidate instructions (§2.5) | |
| 51 | `POST /api/attempts/{id}/messages` | E | private message or neutral reminder to one candidate; resolves open help requests | |
| 52 | `POST /api/attempts/{id}/extend` | E | add 1–60 min with a reason; audited; candidate notified | 05 |
| 53 | `POST /api/exams/{id}/extend` | E | add 1–60 min for all live attempts with a reason; audited; announced | 05 |
| 54 | `PUT /api/exams/{id}/notes` | E | examiner-only instructions | |
| 55 | `GET /api/attempts/{id}/inbox` | C | own messages + acknowledged announcement ids | |
| 56 | `POST /api/attempts/{id}/help` | C | help request: category (question/technical/break) + message; max 3 open | |
| 57 | `POST /api/attempts/{id}/announcements/{annId}/ack` | C | acknowledge an announcement | |
| 58 | `POST /api/issues` · `GET /api/issues` | E A | report an issue (category + description); admin lists all, examiner own | 21 |
| 59 | `GET /api/ping` | any | `{ serverNow }` for the connectivity test | |

---

## 10. Fairness (5.2) & resilience (5.3)

**Fairness:** exam blueprint = counts per (topic × difficulty). Each paper draws randomly *within* cells → variation preserved, difficulty equal. After attempts exist, use observed facility p instead of authored difficulty. `paper_difficulty` = mean expected facility of drawn items. Fairness chart = histogram/box of paper_difficulty for 500 simulated papers: naive random vs blueprint.

**Resilience:** server-owned deadline; IndexedDB pending queue with seq; heartbeat every 15 s; server-measured gaps; examiner-granted capped credit; session takeover; resume on any desktop; lazy finalize; idempotent submit. No self-granted time is ever possible.

---

## 11. Secondary features checklist (all 8 expected)

| # | Feature | Implementation | Owner |
|---|---|---|---|
| 4.1 | Network-aware UI | connection chip: Saved ✓ / Saving… / Offline · n queued / Synced; red banner if save fails > 30 s | B (A: heartbeat API) |
| 4.2 | PDF reports | `/api/reports/:attemptId/pdf` (candidate own + published; examiner own exam) and exam summary PDF | A (B: buttons) |
| 4.3 | Sandbox | `is_sandbox` attempts, banner "Sandbox — not recorded" | A + B |
| 4.4 | Bulk import | CSV/JSON/Moodle XML/GIFT, preview table with row errors | A parser, B UI |
| 4.5 | Question analytics | item stats + flags | A queries, B charts |
| 4.6 | Verifiable reports | verify_code + HMAC, QR → `/verify/:code` (public, masked) | A + B |
| 4.7 | Custom workspace | font size, theme, layout (list/single/split), persisted in user_prefs | B (A: prefs API) |
| 4.8 | Scratchpad | canvas pen/eraser + text notes per attempt (local + optional save) | B |

---

## 12. API contract (Dev A owns, Dev B consumes)
Contracts live in `src/lib/contracts/*.ts` as Zod schemas + inferred types. **Write these first (Sprint 0).** All responses `{ data } | { error: { code, message, fieldErrors? } }`, plus `serverNow` on attempt endpoints.

| Method & path | Role | Purpose |
|---|---|---|
| POST /api/auth/* | all | Auth.js |
| GET/POST/PATCH /api/admin/users | admin | list/create/update/deactivate |
| POST /api/admin/users/import | admin | CSV |
| GET/POST/PATCH/DELETE /api/questions | examiner | bank CRUD (delete → archive if used) |
| POST /api/questions/import | examiner | csv/json/moodle-xml/gift → {valid[], errors[]} ; ?commit=true |
| GET/POST/PATCH /api/exams | examiner | CRUD + settings |
| GET /api/exams/:id/checklist | examiner | publish checklist |
| POST /api/exams/:id/publish · /unpublish | examiner | |
| POST /api/exams/:id/enrollments | examiner | add/import candidates, extra time, accommodations |
| POST /api/exams/:id/keys | examiner | generate/reissue keys → plaintext once |
| GET /api/candidate/exams | candidate | dashboard buckets |
| POST /api/exams/:id/attempts | candidate/examiner(sandbox) | start {key, deviceCheck} |
| GET /api/attempts/:id | owner | state, deadline, serverNow, palette, open count |
| GET /api/attempts/:id/questions/current · /:position | owner | question DTO (no key); 403 if unseen in sequential mode |
| POST /api/attempts/:id/next | owner | release next (BR-07) |
| PUT /api/attempts/:id/answers | owner | batch save [{qid, response, seq}] |
| POST /api/attempts/:id/answers/:qid/lock · /flag | owner | |
| POST /api/attempts/:id/heartbeat | owner | {sessionId} → serverNow, announcements |
| POST /api/attempts/:id/events | owner | integrity events (beacon-compatible) |
| POST /api/attempts/:id/explanation | owner | review-mode explanation |
| POST /api/attempts/:id/violation | owner | strict-mode → void |
| POST /api/attempts/:id/submit | owner | idempotent |
| GET /api/exams/:id/monitor | examiner | live attempts, incidents, gaps |
| POST /api/exams/:id/announcements | examiner | |
| POST /api/attempts/:id/time-credit · /open-limit | examiner | |
| PATCH /api/incidents/:id | examiner/admin | review + outcome |
| GET/PATCH /api/requests | examiner (note/forward) · admin (decide) | re-attempts |
| POST /api/admin/enrollments/:id/unblock | admin | |
| GET /api/exams/:id/grading · PATCH /api/answers/:attemptId/:qid/grade | examiner | |
| POST /api/exams/:id/results/publish · /regrade | examiner | BR-12, BR-16 |
| GET /api/candidate/results | candidate | own published |
| GET /api/reports/:attemptId/pdf · /api/exams/:id/report/pdf | scoped | |
| GET /api/verify/:code | public | masked |
| GET /api/exams/:id/analytics · /items · /fairness · /collusion · /export/moodle.csv | examiner | |
| GET /api/audit | admin | |
| GET/PUT /api/me/prefs | any | |
| GET /api/cron/finalize | system | sweeper |

---

## 13. Pages (Dev B owns)

| Route | Role | Notes |
|---|---|---|
| /login | all | |
| /admin · /admin/users · /admin/requests · /admin/audit | admin | |
| /examiner · /examiner/questions · /examiner/questions/import | examiner | |
| /examiner/exams/new · /examiner/exams/[id] (tabs: Settings, Questions, Blueprint, Candidates & Keys, Monitor, Grading, Results, Analytics) | examiner | |
| /candidate · /candidate/exams/[id] (start/gates) · /candidate/exams/[id]/attempt · /candidate/results | candidate | |
| /verify/[code] | public | |

**Design rules (20 marks):** one accent colour, one display font (next/font), neutral greys, 8 px spacing grid, no purple gradients/emoji headers. Every async action has loading/success/error. Empty states with next action. Keyboard: 1–4 select option, N/P next/prev, L lock, F flag. Visible focus rings, aria-live for timer + save status, WCAG AA contrast. Split pane (question left, answer right) on desktop. Responsive portal on mobile.

---

## 14. Edge-case test matrix (judges will try these)

| ID | Scenario | Expected | Owner |
|---|---|---|---|
| T01 | Candidate opens another candidate's result URL / API | 403, logged | A |
| T02 | Examiner opens another examiner's exam | 403 | A |
| T03 | Start before window / after window | blocked with message | A |
| T04 | Not enrolled / wrong key ×5 | blocked / key locked + alert | A |
| T05 | Late starter | start screen shows reduced time | A+B |
| T06 | Change OS clock | no effect on timer | A+B |
| T07 | Refresh mid-exam | same answers, time, position | A+B |
| T08 | Close browser, return after deadline | already auto-submitted | A |
| T09 | Double-click submit / refresh during submit | exactly one submission | A |
| T10 | Network offline in DevTools | queue chip, syncs on reconnect | B+A |
| T11 | Second tab | takeover, old tab read-only | A+B |
| T12 | Edit question during active attempt | active attempt unchanged | A |
| T13 | Lock then change answer | 409, UI shows locked | A+B |
| T14 | 5 open questions | next blocked with message; examiner raises limit → continues | A+B |
| T15 | Unseen question requested in sequential mode | 403 | A |
| T16 | Answer key in network payload | absent | A |
| T17 | Paste / right-click / drag | blocked + logged | B |
| T18 | Phone + "Desktop site" | portal OK, exam blocked | B+A |
| T19 | Esc in review mode | explanation + 30 s, continue | B+A |
| T20 | Esc in strict mode | void → request → examiner can't approve → admin approves → cooldown → new key → 50 % new Qs | A+B |
| T21 | 2nd strict violation | permanent block, admin unblock only | A |
| T22 | Camera: cover face / second person | warning only + snapshot burst in incident | B+A |
| T23 | Publish with ungraded written / unreviewed incident | blocked, shows counts | A |
| T24 | Manual mark > max | rejected FE+BE | A+B |
| T25 | Multi-select 3 rules | correct scores | A |
| T26 | CSV with bad rows | row errors, import valid only | A+B |
| T27 | Tampered verify code | "Not valid" | A |
| T28 | Sandbox attempt | excluded from analytics | A |
| T29 | Deactivated user mid-session | next request 401 | A |
| T30 | Blueprint cell too small | publish warning | A |

---

## 15. Seed data (`pnpm db:seed`)
- 1 admin, 2 examiners, 40 candidates (fictional), test credentials in README.
- 60 questions across 4 topics × 3 difficulties × 3 types.
- Exam A "Midterm — completed": 30 graded attempts, results published, **one question seeded with a wrong answer key** (shows red flag), **one colluding pair** (shared wrong answers), varied incidents (cleared + confirmed), one voided attempt + approved request.
- Exam B "Live now": window open now → 2 h, keys generated, strict mode, camera off.
- Exam C "Upcoming": tomorrow.
- Exam D "Practice": standard mode.

---

## 16. Team split, sprints & points

**Dev A (Burhan) — Backend:** `db/**`, `src/server/**`, `src/app/api/**`, `src/lib/contracts/**`, seed, auth/RBAC, engines, analytics, PDF/QR, import parsers, README backend sections.
**Dev B — Frontend:** `src/app/(portal)/**` pages, `src/components/**`, `src/hooks/**`, design system, exam workspace, client detectors, IndexedDB queue, camera module, charts, scratchpad, prefs.
**Shared:** `src/lib/contracts/**` (A owns; B requests changes via PR comment). B builds against **mock fixtures** (`src/mocks/**`) from contracts until A's endpoints land.

```mermaid
gantt
  title Sprint plan (27 Nov)
  dateFormat HH:mm
  axisFormat %H:%M
  section Dev A Backend
  S0 Scaffold, schema, auth, contracts, deploy   :a0, 12:00, 45m
  S1 Exams, bank, enroll, keys, start, save, submit :a1, after a0, 120m
  S2 Grading, publish, results, monitor, events, incidents :a2, after a1, 105m
  S3 Strict flow, requests, analytics, PDF/QR, import :a3, after a2, 105m
  S4 Fix, seed polish, README                     :a4, after a3, 60m
  section Dev B Frontend
  S0 Design system, layout, login, mocks          :b0, 12:00, 45m
  S1 Examiner exam builder + candidate workspace  :b1, after b0, 120m
  S2 Grading UI, results, monitor, detectors, offline chip :b2, after b1, 105m
  S3 Strict/review overlays, analytics charts, scratchpad, prefs, camera :b3, after b2, 105m
  S4 UX polish, a11y, backup video                :b4, after b3, 60m
  section Gates
  Steel thread works end-to-end                   :milestone, m1, 14:45, 0m
  Feature freeze                                  :milestone, m2, 18:15, 0m
  FINAL PUSH                                      :milestone, m3, 19:40, 0m
```

### Sprint backlog with points (1 pt ≈ 15 min)

**S0 · 12:00–12:45 — Foundation (both)**
| Task | Owner | Pts |
|---|---|---|
| Next.js + TS + Tailwind + shadcn init, repo, branch protection, Vercel+Neon connected, empty deploy | A | 1 |
| Drizzle schema (§7) + migration + seed skeleton | A | 1 |
| Auth.js credentials, `requireUser/requireRole`, role redirects | A | 1 |
| Zod contracts for exams, attempts, answers, questions | A | 1 (shared) |
| Theme tokens, font, AppShell (sidebar/topbar per role), login page | B | 2 |
| Mock fixtures from contracts | B | 1 |

**S1 · 12:45–14:45 — Steel thread** (exam → take → submit)
| Task | Owner | Pts |
|---|---|---|
| Question bank CRUD API + archive rule | A | 1 |
| Exam CRUD + settings + blueprint + checklist + publish | A | 2 |
| Enrollment + activation keys | A | 1 |
| Start attempt: BR-02/03/04, paper snapshot, seeded shuffle | A | 2 |
| Attempt GET, current/next question, BR-07 open limit | A | 1 |
| Batch save, lock, flag, submit (BR-06/08), lazy finalize | A | 1 |
| Question bank UI + editor | B | 2 |
| Exam builder (settings, questions, blueprint, candidates & keys) | B | 2 |
| Candidate dashboard + start gates (device, key, start screen, fullscreen) | B | 1 |
| Exam workspace: timer, palette, question view, autosave, lock/flag, open-limit message, submit summary | B | 3 |

**S2 · 14:45–16:30 — Grade, publish, monitor**
| Task | Owner | Pts |
|---|---|---|
| Auto-grade (BR-15) + manual grade API + publish gate (BR-12) + regrade | A | 2 |
| Candidate results API + PDF + verify code + /verify | A | 2 |
| Heartbeat, events (beacon), correlation → incidents, monitor API, announcements, time credit | A | 3 |
| Grading UI, results publish UI, candidate results page | B | 2 |
| Monitor dashboard (attempts, incident cards, announce, credit, raise limit) | B | 2 |
| Client detectors (fullscreen/visibility/blur/paste/contextmenu/drag), IndexedDB queue, connection chip, second-tab handling | B | 3 |

**S3 · 16:30–18:15 — Integrity, analytics, secondary**
| Task | Owner | Pts |
|---|---|---|
| Strict flow: violation → void → requests (examiner forward / admin decide) → cooldown → new key → 50 % new paper → block/unblock | A | 3 |
| Analytics: summary, item stats + flags, fairness simulation, collusion, Moodle CSV | A | 2 |
| Import parsers CSV/JSON/Moodle XML/GIFT + preview | A | 1 |
| Sandbox, prefs API, audit log API, admin users API | A | 1 |
| Review/strict overlays, request status screens, admin requests page | B | 2 |
| Analytics charts (histogram, item table, fairness chart, collusion list) | B | 2 |
| Import UI, scratchpad, workspace prefs, watermark, sandbox banner | B | 2 |
| P2 camera check (only if all above green) | B | 2 |

**S4 · 18:15–19:15 — Harden & polish** — run §14 matrix (both), UX pass, README, test credentials, record 60 s backup video, rehearse demo.
**S5 · 19:15–19:40 — Freeze** — merge last PRs, verify production URL, tag `v1.0`, **final push 19:40**, then set Vercel *Ignored Build Step* to `exit 0` and stop pushing.

---

## 17. Git & pull-request workflow
- `main` = production (Vercel). Protected: PR required, 1 approval (the other dev), no force-push.
- Branches: `be/<topic>` (Dev A), `fe/<topic>` (Dev B), e.g. `be/attempt-engine`, `fe/exam-workspace`.
- **Small PRs every 45–60 min.** Rebase on `main` before opening. Each PR has a Vercel preview — reviewer clicks through it.
- Merge with **"Create a merge commit"** (keep commit history visible to judges — do not squash everything into one).
- Conventional commits: `feat(api): …`, `fix(workspace): …`, `chore(db): …`. Never amend dates, never force-push `main`.
- Contract changes: only Dev A edits `src/lib/contracts/**`; Dev B comments in PR.
- Conflicts: owner of the folder resolves.
- Migrations: only Dev A creates migrations; Dev B never edits `db/**`.

---

## 18. AI-assisted development (encouraged — use agents heavily)
Allowed by the rules. Each dev runs their own coding agent (Claude Code / Cursor / Codex) **scoped to their folders**.

**Setup (each machine, verify commands once):**
```bash
# Skills (Claude Code / any agent that reads .claude/skills)
npx -y skills add anthropics/skills --skill frontend-design --agent claude-code     # Dev B
npx -y skills add anthropics/skills --skill webapp-testing --agent claude-code      # both (Playwright tests)
npx -y skills add jezweb/claude-skills --skill shadcn-ui --agent claude-code         # Dev B
# MCP servers
npx shadcn@latest mcp init --client claude                                          # Dev B
claude mcp add playwright -- npx @playwright/mcp@latest                             # both
claude mcp add context7 -- npx -y @upstash/context7-mcp                             # both (current docs)
```
- Cursor reads `AGENTS.md` and `.cursor/rules/*.mdc`; Claude Code reads `CLAUDE.md`. Both point to this PRD.
- `.cursorignore` keeps secrets, build output and large files out of AI context.
- **Prompt pattern:** "Implement PRD §X (rules BR-..). Only touch <folders>. Write Zod contract first, then route, then a Playwright/Vitest test for T-ids. Do not change other modules."
- Agent must **never** commit `.env*`, never run destructive DB commands on production, never push to `main` directly.
- Ask the agent to run `pnpm lint && pnpm typecheck && pnpm test` before every PR.

---

## 19. README must contain
Setup steps · env vars list (no values) · test credentials per role · architecture diagram (§3) · tech choices (§2) · **requirement ambiguities & resolutions** (§20) · innovation challenges implemented (5.1/5.2/5.3) · "Try to break it" checklist (§14) · honest limitations.

## 20. Requirement ambiguities resolved (rubric: case study analysis)
1. Multi-select marking unspecified → configurable 3 rules (BR-15).
2. "Ongoing" state → derived from time, not manual.
3. Window vs duration → deadline = min(start + duration, window end); shown before start.
4. Randomization vs fairness → blueprint sampling (5.2).
5. Monitoring "not conclusive" → incidents reviewed by humans; no auto deductions.
6. Lock-down impossible in browser → layered prevention + detection + evidence, stated openly.
7. Re-attempts unspecified → Strict mode policy with examiner→admin approval and fresh paper.
8. Editing exams after start → frozen except ends_at extension.
9. Offline at deadline → server-measured gap rule (6.5), examiner-granted capped credit.

## 21. Demo script (15 min)
1. 0:00 One-line identity + who it's for.
2. Examiner: blueprint exam → checklist → sandbox → publish → keys.
3. Candidate: key → start screen → fullscreen → answer, lock, hit open limit → refresh (persists) → DevTools offline → reconnect synced.
4. Press Esc (review mode) → explanation. Switch to strict exam → void → examiner forwards → admin approves → new key.
5. Security: other result URL → 403; network tab shows no keys; double submit → one.
6. Monitor: incident card with timeline (+ camera burst if built) → Cleared.
7. Grade written → publish → PDF → scan QR → verify.
8. Analytics: red "check answer key" item, fairness chart, collusion pair.
9. Limits + "what breaks first at scale" (polling → SSE/queue; Postgres connection pooling).

## 22. Definition of done
Feature works on deployed URL · FE + BE validation · server-side auth check · loading/error/empty states · keyboard accessible · no console errors · covered by a T-id check · merged via PR.

## 24. AMENDMENTS — 27 Nov 14:20 (override earlier sections where they conflict)

### 24.1 Authentication — keep Auth.js credentials; Google sign-in is optional
- Do NOT migrate to a hosted auth provider now (working auth + time risk). Keep Auth.js credentials + dev account buttons.
- P2 optional: Auth.js Google provider (free Google Cloud OAuth client, no billing). Google sign-in only logs in users who already exist or match an allowed domain — it never creates exam access by itself.

### 24.2 Account access model — institution-controlled, no public self-signup
- Single institution per deployment. Table `org_settings` (singleton): `name`, `allowed_domains text[]` (e.g. `umt.edu.pk`), `allow_external_invites bool`.
- **No open sign-up.** Accounts come from: (a) admin create / CSV import, (b) examiner enrolling candidates by email (creates candidate account if missing, sends nothing — shows temp password / key list), (c) Google sign-in auto-creates a CANDIDATE account only if email domain ∈ allowed_domains.
- **External users** (e.g. gmail.com): only by explicit invite — admin or examiner adds the email; `users.is_external = true`; badge "External" in lists. Gmail domain is never auto-allowed.
- Role upgrades (candidate → examiner) only by admin. Audit-logged.
- Pitch: "Self-signup is disabled on purpose — an exam platform must know who its candidates are."

### 24.3 Exam creation wizard + sections + per-exam question upload
**Wizard (Dev B UI, Dev A presets API)** — `/examiner/exams/new` multi-step:
1. **Type:** Quiz · Midterm · Final · Assignment · Practice. Each applies presets (editable later):

| Type | Duration | Integrity | Open limit | Camera | Sequential | Results |
|---|---|---|---|---|---|---|
| Practice | 20 min | standard | unlimited | off | off | instant after submit |
| Quiz | 30 min | review | 10 | off | off | manual publish |
| Assignment | 120 min | review | unlimited | off | off | manual publish |
| Midterm | 90 min | strict | 5 | optional | on | manual publish |
| Final | 180 min | strict | 5 | on | on | manual publish |

2. **Basics:** title, course/subject, instructions, window, total marks.
3. **Sections:** add sections (e.g. "A — MCQs", "B — Written"). Each section: title, instructions, allowed question types, marks per question, shuffle on/off, and a **question source**:
   - **Pick from bank** (filter by course/topic/difficulty/type) → manual selection or blueprint counts per topic×difficulty;
   - **Create new** inline;
   - **Upload file** (CSV/JSON/Moodle XML/GIFT) **into this section** → same preview/error flow; uploaded questions are saved to the bank tagged with the course and linked to this section.
4. **Integrity & delivery settings** (pre-filled by type).
5. **Review & checklist** → Save draft / Publish.
- Questions can be added to a section later (upload or pick) while the exam is draft or published-before-first-attempt (BR-20 still freezes after first attempt).

**Data model changes (Dev A):**
- `exams.exam_type` (`practice|quiz|assignment|midterm|final`), `exams.course`.
- `questions.course` (text), `questions.tags text[]`.
- New `exam_sections(id, exam_id, title, instructions, position, allowed_types text[], shuffle bool, blueprint jsonb, marks_per_question numeric null)`.
- `exam_questions` gets `section_id` (FK) + `position`.
- `attempt_questions` gets `section_id`; shuffle happens **within each section**; sections appear in order.
- Publish checklist: every section has ≥1 question; section marks sum = exam total marks; blueprint cells satisfiable.
- Question bank page: filter by course + tags + "used in exams".

**New/changed API:** `GET /api/exam-presets`, `POST/PATCH/DELETE /api/exams/:id/sections`, `POST /api/exams/:id/sections/:sid/questions` (attach from bank), `POST /api/exams/:id/sections/:sid/import` (upload → preview/commit), `PATCH /api/exams/:id/sections/reorder`.
**Workspace:** palette grouped by section headers; section instructions shown when entering a section.

### 24.4 Exam-owned question authoring

The examiner creates an exam draft, then adds questions inside one of its sections. The four authoring actions are manual entry, pasted text, a question file (CSV, JSON, Moodle XML, GIFT, TXT), and a ZIP containing supported question files. File and paste imports support preview and row-level validation. The ZIP preview identifies both the source file and row.

Question reads and writes are scoped by examiner, exam, and section. New questions belong to one exam. Existing shared records are copied on edit when another exam still uses the original. After the first candidate starts, BR-20 freezes question and section edits. The examiner opens Questions from an exam, and bookmarks for the former standalone question bank lead to Exams.

### 24.5 Camera rules (owner decision, 27 Nov evening)
- **Several people in view** (`camera_multiple_faces`): incident priority is always **priority** (red on the monitor tile and alerts inbox), with the 3-frame burst. Still reviewed by a person.
- **No face for 10 minutes** on a camera-checked exam: the server tracks the absence (`attempts.camera_absent_since`, started by `camera_no_face`, cleared by `camera_return`) and, on the next request after 10 minutes, voids the attempt with a `camera_absence_limit` incident. This uses the strict-mode path: a re-attempt request goes to the examiner, then the administrator (§6.4), so a person makes the final call. A camera that is blocked, unplugged or turned off mid-exam (including after a page refresh) counts as no face: the browser reports `camera_no_face` without frames, tells the candidate how to turn it back on, and retries every 10 s, sending `camera_return` once a face is seen again. Candidates excused from the camera (`enrollments.camera_exception`) have their camera signals refused. A modified client that stops sending camera signals cannot be detected this way (stated limit).

### 24.6 Question checker (owner decision, 13 Dec)
AI-written multiple-choice questions leak their answers: the right option is the longest or most detailed, it repeats the question's words, only wrong options say "always" or "never", the same template returns with new numbers and the same demo names. The exam's Questions tab runs a **question checker** (`src/server/question-quality.ts`, returned as `quality` by the examiner-only `GET /api/exams/:id/checklist`):
- **Tricks a student could use:** the score each simple trick (pick the longest, pick the echo, avoid absolutes, pick "all of the above", pick a middle number) would get on the exam's single-answer questions, next to random guessing. A trick 15+ points above guessing is labelled "Gives answers away".
- **Per-question giveaways:** longest right answer, echo of the question, absolute words only in wrong options, "all of the above" as the answer, a full stop only on the answer, an a/an mismatch, near-duplicate options. Shown in the panel and as a "Check:" note under each question.
- **Look-alike questions** (same template with new numbers, or near-identical wording) and **reused demo names**. Paper drawing (`drawPaper`) places each template's first occurrence before any repeat, so a candidate meets different questions first.
- A copyable prompt for writing better questions with an AI assistant.
Warnings never block publishing and nothing is sent to candidates (BR-05).

### 24.7 AI question generator (owner decision, 13 Dec)
Examiners can give a **topic** (plus optional students' level, notes, count 1–20 and difficulty) and get draft single-answer questions from Groq's free API (`src/server/question-generator.ts`, `POST /api/exams/:id/sections/:sid/generate`).
- **Optional and free:** on only when `GROQ_API_KEY` is set (`GROQ_MODEL` overrides the default `openai/gpt-oss-120b`; when Groq retires a model the server switches to another available chat model and logs it). Without a key the method is hidden and the route answers 503 `GENERATOR_OFF`. No billing account is needed.
- **Same rules as any import:** examiner role, exam ownership and an editable exam are checked on the server before the AI is called. Each examiner gets 10 batches per 10 minutes (429 `GENERATOR_LIMIT`), and each batch is written to the audit log (topic and count only).
- **Only the examiner's own words are sent** (topic, students, notes). No candidate data, no existing questions.
- **The reply is untrusted:** it is parsed, checked against the normal question contract, de-duplicated, and the options are shuffled on the server so the right answer's position never comes from the model. **The right answer is not left the longest option:** the AI writes five wrong answers per question, and the server chooses the three that hide the right answer best by the question checker's own rules (length, echoed words, absolutes, look-alike options). The aim is chance level, not "never": the right answer may be the longest by a hair about one time in four, because if it were never the longest students could rule out the longest option instead; wrong answers far longer than the rest are avoided for the same reason. Questions where the right answer is still clearly the longest (about 10% or more) get one follow-up asking for longer, natural wrong answers, and the server chooses again; the right answer itself is never changed. The question checker (§24.6) runs on the preview, and flagged questions start unticked.
- **Nothing is saved until the examiner reviews it:** the preview shows every option and the right answer; the questions they keep go in through the normal JSON import.

### 24.8 Questions from teaching material (owner decision, 13 Dec)
The same generator also takes a **file**: PDF, PowerPoint (.pptx), Word (.docx) or plain text, up to 4 MB (`src/server/source-material.ts`, the same route as multipart/form-data with `file` and a JSON `options` field; the topic becomes an optional focus).
- **Read on the server, never stored:** slide text and speaker notes, Word paragraphs (split at headings), PDF text per page. Each part is labelled ("Slide 4", "Page 2") so each generated question says where it came from. ZIP-based files are capped at 20 MB unzipped.
- **Plain refusals:** old .ppt/.doc ("save as .pptx, .docx or PDF"), password-protected PDFs, and files with almost no text (scanned PDFs, picture-only slides). Pictures are not read.
- **Fits the free quota:** about 18,000 characters go to the AI per batch. Longer files keep every part's label and an equal share of its text, so questions cover the whole file; the preview says what share was read and suggests uploading one chapter at a time.
- **The file is untrusted:** the prompt marks it as material, not instructions, and asks for questions based only on it. The reply is validated, shuffled and checked exactly as in §24.7. The file is only opened after ownership is confirmed. The audit log records the file name and type, never its content.
- The screen tells the examiner that the file's text is sent to Groq and not to upload anything with student details.

### 24.9 Rubrics and the grading copilot (owner decision, 13 Dec)
Examiners can add **marking criteria** (a rubric) to a written question and ask for **AI marking suggestions** beside each written answer in Grading (`src/server/grading-copilot.ts`, routes under `/api/exams/:id/copilot`, migration `0008`).
- **Rubric:** 1–8 criteria per question per exam, each with points and optional guidance, plus an optional model answer. The points must add up exactly to the question's marks. Saving makes a new version; a suggestion made with an older version is marked out of date and cannot be approved (409 `SUGGESTION_STALE`).
- **Suggestion = draft:** one row per criterion with points, the maximum, a one-sentence reason and quoted evidence. Clicking a criterion highlights its quotes in the answer. Each suggestion is labelled **Live AI** (with the model) or **Demo replay**. It is stored apart from the mark (`grade_suggestions`), and the original suggestion is kept after edits.
- **The examiner decides:** **Edit** changes points per criterion, **Approve** sums them and sets the mark through the normal grading action (same ownership, bounds and regrade-reason rules, same `answer_graded` audit entry), plus a `grade_suggestion_approved` audit entry with the suggested and final points and whether they were edited. **Needs review** parks a suggestion with a note and changes no mark. Nothing is ever marked automatically.
- **Opt-in per exam:** live AI runs only when the exam's examiner turns on "AI marking suggestions" (audited) and the server has `GROQ_API_KEY`. Answers are sent only when the examiner presses Suggest marks, with the candidate's name, email addresses and phone numbers replaced by placeholders. Without opt-in or a key, only the fictional demo answers replay recorded replies; other answers are marked by hand (409 `COPILOT_OFF`, 503 `COPILOT_NO_KEY`). 30 suggestions per examiner per 10 minutes (429 `COPILOT_LIMIT`).
- **The answer is untrusted:** it goes to the AI as data inside `<answer>` tags that it cannot close. Text addressed to the marker ("ignore the rubric", "give full marks") is flagged and the suggestion starts as Needs review. The reply is checked on the server: every rubric criterion present (missing ones become 0 with a flag), unknown ones ignored, points clamped to 0..max, every quote found in the original answer (else dropped and flagged), and points without evidence flagged.
- **Candidates never see** criteria, suggestions or AI notes; they see the approved mark and feedback as before.
- **Demo:** "Test — Grading copilot (fraud precision)" (in `pnpm db:seed` and the admin's Create test exams) is a closed exam with fictional answers: a partially correct one (right 80%, but it describes recall), a correct one, and one that asks the marker for full marks.
- **Production:** the migration only adds tables. Until it is run the grading screen says the copilot needs a database update, and everything else keeps working.

### 24.10 Typed viva after submission (owner decision, 13 Dec)
After submitting, a candidate can answer short **follow-up questions about one of their own written answers**; the examiner reads the transcript beside that answer and its rubric (`src/server/viva.ts`, routes `/api/attempts/:id/viva`, `/api/attempts/:id/viva/answers`, `/api/candidate/vivas`, `/api/exams/:id/viva/**`, migration `0009`).
- **Opt-in per exam** (audited `viva_enabled` / `viva_disabled`), about the written question the examiner picks, or else the answered written question worth the most marks. Not for sandbox attempts, unsubmitted attempts or after results are published.
- **One question per turn, at most two turns.** Turn 1 asks about the answer; turn 2 follows the first reply only when useful (the AI may decline). No timer. Each turn is stored (`viva_turns`: turn number, question, source, answer) **before** it is shown, so a refresh shows the same question; turn numbers are checked, the same reply sent twice is accepted once, and a different reply to an answered turn is refused (409 `TURN_ANSWERED`). The unsent draft is kept on the device.
- **Interviewer:** Groq (when the server has `GROQ_API_KEY`) gets only the exam question, the answer and the replies, with the candidate's name, emails and phone numbers replaced, as untrusted data inside tags; never the rubric, model answer or marks. It asks open questions that refer to the student's own wording and never judges, hints or teaches. Without a key, or when the AI fails or replies badly, **prepared questions** from application code are used. Every turn is labelled "AI-written" or "Prepared".
- **Separate records:** the viva never changes a mark. The examiner can record a viva note (`consistent` with the written answer / `follow_up` in person, plus text; audited `viva_reviewed`), shown apart from the written mark. Candidates never see criteria or notes.
- **Entry points:** the post-submit screen and a "Short viva waiting" panel on the candidate dashboard link to `/candidate/viva/:attemptId`. The fictional demo exam has the viva switched on.
- **Production:** the migration only adds tables. Before it runs, the viva endpoints answer 503 `VIVA_NOT_MIGRATED`, the switch is hidden and the dashboard panel stays empty.

### 24.11 Exam Studio: lecture to reviewed questions (owner decision, 13 Dec)
An **Exam Studio** tab on each exam turns a lecture file into questions the examiner reviews (`src/server/exam-studio.ts`, `studio-demo.ts`, routes under `/api/exams/:id/studio`, migration `0010`).
- **Source:** a PDF, PPTX, DOCX or text lecture (≤ 4 MB, ≤ 60 pages). Its text is kept page by page with the exam (`studio_sources`) so citations can be opened; the file is not kept. Audited `studio_source_added`.
- **Drafts:** single-choice, multiple-answer and written items, each with a **page citation and an exact passage**, a proposed **Bloom level**, and for written items **marking criteria and a model answer**. Draft 3 at a time, or one for a chosen page. Groq (`GROQ_API_KEY`) writes them from the page text; an item that breaks the contract gets **one repair request**, and one that still fails is reported, not saved. 20 AI requests per examiner per 10 minutes (429 `STUDIO_LIMIT`).
- **Checker (deterministic):** structure (one right answer for single choice, at least three options, criteria present and adding up to the marks), the passage really on the cited page, the question checker's give-away rules, and duplicates of other drafts or exam questions. Structure, criteria and citation problems **block** approval.
- **Critic (separate AI prompt):** more than one defensible option, wrong key, weak distractors, claims not on the page, unclear wording. Its notes are advisory: approving with notes open needs an explicit acknowledgement (409 `DRAFT_NEEDS_ACK`). Without a key the label says "Checker only".
- **Coverage gap:** pages with real text that no live or approved draft cites, each with "Draft one for Page N".
- **Citation viewer:** clicking a citation opens the page with the passage highlighted.
- **Edit and approve:** the examiner edits any field; the checker and critic run again; the AI's original wording is kept. "Check and approve" shows the import preview; approval goes through the normal section import (ownership, freeze, section types, paper revalidation) and a written item's criteria become rubric version 1. Audited `studio_drafted`, `studio_draft_edited`, `studio_draft_approved` (with whether it was edited and which notes were acknowledged), `studio_draft_discarded`. A double approval cannot add the question twice.
- **Demo:** the fictional sample lecture "DS-101 Lecture 3 - Evaluating classifiers" (button, or upload `public/samples/ds101-lecture-3-evaluating-classifiers.pdf`, regenerated by `pnpm studio:sample`) replays recorded drafts and critic notes, labelled **Demo replay**. One recorded draft offers "8 of the 10 flagged orders were fraud" as a wrong answer next to "Its precision is 0.8"; the critic flags it until the examiner rewords or re-keys it. "Test — Exam Studio (Data Science Fundamentals)" is an empty draft exam to approve into (in `pnpm db:seed` and the admin's Create test exams).
- **Production:** the migration only adds tables. Before it runs, the tab says it needs a database update and the endpoints answer 503 `STUDIO_NOT_MIGRATED`.

### 24.12 AI marking agreement (owner decision, 13 Dec)
Exam Analytics shows how the examiner's decisions compare with the grading copilot's suggestions (`src/server/copilot-agreement.ts`, `GET /api/exams/:id/copilot/agreement`, no migration).
- Per answer the latest decided suggestion counts. Shown with denominators: approved unchanged, edited (raised / lowered / same total with points moved), average absolute and signed difference, sent to Needs review (and how many the copilot flagged itself), not decided yet, and marks changed after approval.
- Per criterion: decisions, how often its points were changed, average change. Each decision expands to the suggested and approved points per criterion beside the copilot's reason, so the suggestion stays visible after a human edit.
- **Live AI and Demo replay are counted separately**; replays are labelled as showing the workflow, not the model. Fewer than 10 decisions show a small-sample warning. The screen says this is agreement with the examiner, not accuracy.

### 24.13 Course hub: course pages and past papers (owner decision, 13 Dec)
Each examiner can keep a page per course (`courses`, `past_papers`, migration `0011_course_hub`; `src/server/courses.ts`; `/api/courses/**`, `/api/candidate/courses/**`, `/api/candidate/papers/:id`).
- **Course page:** code, title, term, description, course learning outcomes (CLO ids) and a weekly plan whose weeks point at CLOs. The page's exams are the examiner's exams with the same course code (trimmed, single-spaced, upper-case), so no separate enrolment: a candidate belongs to a course when enrolled in any of its exams. One page per code per examiner.
- **Past papers:** an exam's question pool (from its frozen snapshots), released by its examiner on the course page **only after its results are published**. Questions only by default; right answers and the written questions' marking criteria / model answers are included only when ticked. Releasing warns and needs an explicit acknowledgement when any question is still used in another of the examiner's exams whose results are not out. Release, re-release and withdraw are audited (`past_paper_released`, `past_paper_withdrawn`).
- **Practice:** on the course page, students revise from the papers released **with answers** (`GET /api/candidate/courses/:id/practice`): by paper or topic, 5/10/20/all questions, one at a time, checked instantly, with a summary by topic and a "practise the ones you missed" round. Written questions are included only when released with criteria or a model answer, and the student compares their own attempt. Nothing is marked, sent or stored on the server; per-topic progress stays on the device. Complements the learning coach (§24.14), which writes new questions from one's own published result.
- **Gradebook:** the examiner's table of every student across the course's published, non-practice exams (`GET /api/courses/:id/gradebook`, CSV at `/gradebook/csv`, `src/server/gradebook.ts`, no migration). The latest non-sandbox attempt counts. Each cell is the mark or its state (awaiting grading, in progress, voided, missed, not yet taken, not enrolled); "marks so far" adds graded exams and their totals only (not graded ≠ zero); per-exam class average with graded/enrolled counts; search and class-section filter. Students see "Your marks" on the course page: their own marks for exams whose results are published only; anything else shows as pending. Weighting by exam type is not in this version.
- Candidates read only their own courses; answers are stripped on the server unless released with them (BR-05). Missing tables → pages say a database update is needed (503 `COURSES_NOT_MIGRATED`).
- **Materials:** each week of the plan can list up to 15 links (slides, reading, video, notes, link) with a title and an optional note, stored with the page (jsonb, no migration). Only full `http(s)://` addresses are accepted (script, data and relative links are refused on the server and in the form), the same link cannot appear twice in a week, and links open in a new tab with `rel="noopener noreferrer"`. Students can tick materials off; that progress stays on their device.
- **CLO report:** attainment per course learning outcome (`src/server/clo-report.ts`, `GET /api/courses/:id/clo?threshold=`, CSV, `GET /api/candidate/courses/:id/clo`; no migration). A question assesses an outcome when its topic is in the outcome's `topics` (set in the course editor, with one-click chips for topics on the course's exams) or it is tagged with the outcome id; both case-insensitive, from the question's current labels. Attainment = marks earned ÷ available over the latest non-sandbox attempts (graded or submitted for the examiner; written answers awaiting a mark are pending, not zero). Per outcome: attainment, students at or above a chosen threshold (40/50/60/70%, default 50), questions and exams, per-exam split; plus questions not mapped to any outcome and a per-student table. Students see their own attainment per outcome from published results only.
- **Study hub (owner decision, 15 Dec):** My courses is the student's study home. Practice exams of a course with a course page are listed there (**Practise** section) instead of in My exams, which keeps graded exams only and points to My courses. **Practice packs** (`practice_packs`, migration `0020`; `src/server/practice-packs.ts`; `/api/courses/:id/packs[/:packId]`, owner only): the teacher picks up to 100 of their own unarchived multiple-choice questions whose course code matches the page and names the pack. Members drill them in Practice beside past papers, with instant answers; nothing is marked or stored. A question that is also in one of the teacher's non-practice exams whose results are not out is **held back** from students until they are (the teacher sees which), so practice never shows an upcoming answer (BR-05). Create, edit and delete are audited (`practice_pack_created`, `_updated`, `_deleted`). Before the migration runs, students see no packs and the teacher panel says a database update is needed.
- Not in scope here: fees, attendance, timetables or other ERP features (the university already has them), new roles, file uploads/hosting for course material (materials are links to where the files already live).

### 24.14 Learning coach on published results (owner decision, 13 Dec)
On a published result, a candidate can ask **Explain this mark** for a question they lost marks on and **Try another question** to practise the same idea (`src/server/coach.ts`, `coach-demo.ts`, routes under `/api/attempts/:id/coach` and `/api/exams/:id/coach`, migration `0013`).
- **Opt-in and gate:** the examiner turns it on per exam in Grading ("Learning coach on published results", audited `coach_enabled` / `coach_disabled`). The server opens it only for the candidate's **own**, non-sandbox, graded attempt whose results are visible (published, or a practice exam) and only while the switch is on. Otherwise the page data is just a reason (no marks, feedback or questions) and every action answers 409 `COACH_UNAVAILABLE`; someone else's attempt is 403.
- **What it reads:** the question, the candidate's own answer, the awarded marks, the examiner's approved feedback, the lecture passage the question was approved from in Exam Studio (or the demo lecture), and (this changes §24.9 for coach-enabled published results) the **labels and approved points of the marking criteria**, taken from the approved copilot suggestion only while its points still add up to the mark. Never the rubric guidance, model answer, AI reasons, or an objective question's answer key (BR-05): a live explanation that states a right option's text is discarded.
- **Explain this mark:** one per question or missed criterion, stored before it is shown (a repeat or refresh shows the same one). Its progress steps list only what really happened ("Checked your marks: 0 of 1 for …", "Read your examiner's feedback", "Read Page 2 of …"). Sources: **Live AI** (Groq, name removed, answer as tagged data), **Demo replay** (recorded, for the demo exam) or, without a key or when the AI fails, **From your marked result** (marks, feedback and passage only), so the coach still works when the AI quota runs out.
- **Practice:** one open single-choice question at a time, at most 5 per question, written by Groq from the idea and passage (or replayed for the demo exam), validated (one right option, distinct options, an explanation per option), refused if it copies an exam question or an earlier practice question, and shuffled on the server. The right option and the explanations stay on the server until the candidate answers; the reply then shows whether they were right, the targeted explanation of their choice and every option. A different second answer is 409 `PRACTICE_ANSWERED`. Without a key, practice is offered only on the demo exam (503 `COACH_NO_AI` otherwise). Practice never changes a mark.
- **Limits and audit:** 20 AI requests per candidate per 10 minutes (429 `COACH_LIMIT`). Audited `coach_explained`, `coach_practice_created`, `coach_practice_answered`. The examiner sees usage counts only.
- **Demo:** "Test — Learning coach (fraud precision, results published)" (in `pnpm db:seed` and the admin's Create test exams): the first candidate scored 1 / 2 on the fraud question (calculation right, meaning wrong) and chose the recall statement on the precision question. My results shows "Explain this mark" next to each lost mark.
- **Production:** the migration only adds tables. Before it runs, the coach endpoints answer 503 `COACH_NOT_MIGRATED`, the examiner switch is hidden and results show no coach link.

### 24.15 Examiner tools: integrity briefing and class insights (owner decision, 13 Dec)
Two read-and-draft tools for the examiner (`src/server/integrity-briefing.ts`, `class-insights.ts`, `insights-demo.ts`, routes `/api/attempts/:id/briefing` and `/api/exams/:id/insights`, migration `0014`). Neither records a ruling or changes a mark.
- **Integrity briefing** (Live monitor → a candidate → above the Integrity timeline): a neutral summary of what that attempt's log recorded. It reads only the attempt's events, the server-measured connection gaps and the candidate's own written explanation. Every claim cites its events (E1, E2… in time order); clicking a citation opens the incident and focuses that event in the timeline. **Observations** say what was logged; **possibilities** are separate claims labelled "Possibility", phrased with may/might/could, innocent explanations first. No verdict words, no percentages, no scores (§23 still holds). Sources: **Live AI** (Groq; candidate's name removed; their text sent as tagged data; a reply that cites unknown events, uses verdict words or leaves a possibility unhedged is discarded), **Demo replay** (the fictional demo episode) or **From the event log** (written by the server from the events alone, so it works without a key). Stored before it is shown; a repeat returns the same briefing; a newly logged event marks it out of date and "Prepare it again" reads the whole log. The exam's examiner may reword any claim (citations stay, the original wording is kept) and add a note, audited `integrity_briefing_drafted` / `integrity_briefing_reviewed`. Admins can read it. Incidents are still decided one by one in the timeline. 20 briefings per examiner per 10 minutes (429 `BRIEFING_LIMIT`); an attempt with no events answers 409 `NO_EVENTS`.
- **Class insights** (Analytics): the server first counts, over graded non-sandbox attempts, the wrong options many candidates chose and the marking criteria many lost (from approved criterion breakdowns that still add up to the mark; answers without one are left out and the count says so). A finding needs at least 2 candidates and a quarter of those counted, and nothing shows below 3 graded attempts. Each finding opens its question, how the class split, and anonymous examples ("Student 3", names removed from answers). Only then can the examiner **Draft a teaching recap**: a ten-minute recap and one short exercise in a new situation, from **Live AI** (counts given, any count of students it states must be the server's, the exercise must not copy the exam question), **Demo replay**, or an **Outline from the counts** without a key. Stored, editable, marked out of date when the counts change; audited `insight_recap_drafted` / `insight_recap_edited`. 20 drafts per examiner per 10 minutes (429 `RECAP_LIMIT`).
- **Demo:** "Test — Class insights (sample cohort, fictional)" (in `pnpm db:seed` and the admin's Create test exams): up to 12 demo candidates, 7 of 12 taking precision for recall, 4 of 12 choosing accuracy, 8 of 12 missing "catches no spam at all"; the first candidate's attempt has a logged episode (focus lost during a 71 s connection gap, a blocked 240-character paste, and their written explanation).
- **Production:** the migration only adds tables. Before it runs, the briefing and recap buttons are hidden, counted findings still show, and the write endpoints answer 503 `INSIGHTS_NOT_MIGRATED`.

### 24.16 Public demo: the 3-minute tour and Compare two answers (owner decision, 13 Dec)
Two public pages that need no account, on one fictional exam, **Data Science Fundamentals** (2 MCQs 4 marks, typed 6, handwritten 5, coding 5; total 20). Data in `src/lib/demo-exam.ts`; grading in `src/server/public-demo.ts`, route `POST /api/demo/grade` (no sign-in, same-site only, nothing stored, no database). Entry points: **Try the 3-minute demo** and **Compare two answers** beside Sign in on the homepage, and **Demo** in the homepage nav.
- **`/demo` tour**, in five steps that switch role: **Candidate** answers with a sample selector (multiple choice, typed, handwritten, coding) → **Candidate** viva follow-up → **Examiner** reviews criterion-level credit, may change any mark, edits and **approves** the feedback → **Student** opens the released result (shown only after approval; each row says how it was marked) → **Student** tries one practice question. State lives in the visitor's tab (`sessionStorage`); **Reset demo** starts again.
  - Typed (Q3): three prepared samples (strong, mixed-up, Roman Urdu) or the visitor's own words.
  - Handwritten (Q4): a drawn page crop with one digit the reader was unsure of (read "3", 41%); the transcription is editable, the panel corrects it and re-runs the rubric review (4/5 as read, 5/5 corrected).
  - Coding (Q5): two prepared Python submissions of `recall(tp, fn)` against the teacher's three tests (`recall(8, 12) == 0.4`, the zero case `recall(0, 0) == 0.0` stated in the question, `recall(5, 0) == 1.0`); a labelled prepared test report, nothing is executed.
  - MCQs and the viva's number are checked by rule, no AI.
- **`/demo/compare`**: three pairs (correct English / Roman Urdu, partly right English / Roman Urdu, formal / informal English) plus a pair the visitor writes. The panel predicts both marks, then **Reveal** marks each side in its own request, so the paired answer is hidden from the marker, and shows both marks, whether they match, the examiner's reference mark, and the quoted evidence for each side (expandable).
- **Labels:** every result says **Auto-marked** (answer key), **Demo replay** (prepared for that exact sample; spacing and case aside) or **Live AI** (computed now for this text). A fresh answer never receives a prepared result: with no key or no quota it answers 503 `DEMO_AI_OFF` (or the AI error), and the page offers the known samples or, for Q3, **manual review** by the examiner against the rubric. Live AI marks meaning, not language or register; the answer is sent as tagged data; marks are clamped to each criterion; a quote not found in the answer is dropped and the mark flagged for checking by hand. Fresh AI grading is limited to 12 per visitor per 10 minutes and 150 per hour per server instance (429 `DEMO_LIMIT`); prepared and rule-marked results never count.

## 23. Out of scope (do not build)
Safe Exam Browser integration, screen sharing, audio monitoring, face recognition/biometric identity, numeric cheating scores, encrypted offline hand-in files/QR answer transfer, extra roles, webhooks, dual-marker grading, LTI 1.3, Odoo, separate backend service, Redis, WebSockets. Don't quote unverified statistics in the pitch.
