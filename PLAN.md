# Fairmark — local-first implementation plan

**Status:** Overnight autonomous build **complete** on `cursor/overnight-plan` (15 Dec 2026). Local only — owner reviews/pushes when awake. See `COUNCIL.md`.  
**Product story:** “Fair marking where the teacher stays in charge.”  
**Working agreement:** local only until the owner reviews; never push, open PRs, force-push, touch production Neon/Vercel, run production migrations, or commit `.env*`.

---

## Overnight progress (15 Dec 2026)

Branch: `cursor/overnight-plan` (from `main` @ `7932290`). Tip: `e836656`. Final suite: **62 files / 268 tests** green (`pnpm lint` 0 errors / 1 known warning; `pnpm typecheck` pass).

| # | Item | Status | Notes / timestamp |
|---|---|---|---|
| 0a | Clock/key before rules (§17.5) | done | `71c402b` — `awaitingRules` + `POST …/begin` |
| 0b | Forged `camera_ready` / client-trusted camera | done | `7218c68` — JPEG gate attestation; frames required for `camera_return` |
| 0c | Notify on regrade/void/re-attempt/dispute | done | `7218c68` — void/regrade/request/unblock; disputes already notified |
| 0d | Expired attempts showing Resume | done | `7218c68` — finalize-on-list + status rewrite |
| 0e | Extending closed exam after results published | done | `7218c68` — `RESULTS_PUBLISHED` |
| 0f | SecureExam → Fairmark user-facing copy | done | `7218c68` — PDF, workspace, client, seed, schema default |
| 0g | `/api/health` stale migration expectation | N/A local | Local expected = journal length (correct); prod 18/19 is owner migrate |
| 0h | Import preview / GIFT key bugs | cut | No clear overnight repro; GIFT unit tests already green |
| 0i | Focus/keyboard exam issues | cut | Deferred (no safe repro overnight) |
| 0j | `docs/QA-FINDINGS.md` pointer | done | `7218c68` |
| 1a | Cross-question leakage (#11) | done | `3b7924a` |
| 1b | question-quality / syllabus / time-sim polish | done (no-op) | No regression gaps found; left as-is |
| 2a | Examiner consistency / vertical grading UX | done | `e836656` — consistency API + grade-by-question panel |
| 2b | Result verification / release validation gaps | done (verify) | Already on main; left intact |
| 2c | Appeal path + notify on decisions | done | Covered by 0c + existing disputes notifies |
| 3a | Command centre / live monitor polish | done | `e836656` — grouped alerts, awaiting-rules, recovery copy |
| F | Final suite green + `COUNCIL.md` | done | 268 tests; `COUNCIL.md` |

**Agreed scope:** ~100% of overnight hybrid plan (cuts documented above).  
**Cuts / holds:** JWT session-version revoke; import/GIFT deep dive; focus/keyboard polish; full accommodation passport; discipline IDE; AI examiner theater; #17 dropout; LMS fluff.

---

## 1. Sources of truth & conflict rules

| Priority | Source | Role |
|---|---|---|
| 1 | Official problem statement | Overrides everything |
| 2 | `PRD.md` (esp. §4, §8, §23 out-of-scope, §24 amendments) | Product law |
| 3 | Engineering Handbook (owner paste + `docs/AI-HANDOFF.md`) | How to extend so it looks house-written |
| 4 | `DESIGN.md` | Visual system |
| 5 | `AGENTS.md` | Short hard-rules card |
| 6 | This `PLAN.md` | Agreed hybrid order for *this* cycle |

**Conflict rules**

- Habits vs handbook → handbook wins.
- Handbook vs `PRD.md` → `PRD.md` wins.
- Earlier GitHub review of `web-e-thon` / `integrate/main` / `web-e-thon-three` is **partly stale**. Re-verify against `web-e-thon.` `main` and live `fairmark-app` (done in Stage 0).
- Master Spec IDs that are not in the handbook inventory / #1–29 list are out of this cycle unless the owner maps them.
- Dual-marker (#26), dropout (#17), LMS fluff, paid APIs, SEB / WebSockets / Redis / LTI → out (PRD §23 + owner pick).

**Agreed hybrid (owner-approved)**

- **Engineering law** = handbook (apprentice contract, five layers, workspaces + portal CSS, pnpm 11, PGlite, AI via `ai-provider`, test bar, §23).
- **Build order** = Stage 0 → close fairness/exam gaps still open → prevent bad paper (#11 etc.) → fair grade path polish → trimmed resilient sitting / command-centre polish.
- Hold **new** AI examiner / simulator *theater* work; those features are already on `main` — do not rebuild them. Skip #17.

---

## 2. Verify-before-code results (Stage 0 — actual findings)

### Clone source discovery

| Candidate | Result |
|---|---|
| `Muhammad-Faizan-DS/web-e-thon` default / `main` | Docs-only / wrong tip; **not** handbook main |
| `…/web-e-thon` `integrate/main` @ `ef5211c` | Older SecureExam (migrations through 0005); matches earlier review only |
| `…/web-e-thon.` (**trailing dot**) `main` @ **`7932290`** | **Canonical.** Matches live `https://fairmark-app.vercel.app` `/api/health` `deployment.commit` |
| Package name | `fairmark` |
| Package manager | `pnpm@11.25.0`, Node ≥ 22.20 (local Node `v24.16.0`) |
| Lockfile | `pnpm-lock.yaml` present; install used `--frozen-lockfile` |

**Local tree:** `C:\Users\muham\Downloads\fairmark` now is a clean clone of `https://github.com/Muhammad-Faizan-DS/web-e-thon.` on `main` @ `7932290314b2a1ab4232db084841d77182a0b29d` (`feat(courses): personal AI examiner for candidates (#30)`).  
An older nested `web-e-thon` clone was removed from this folder (workspace path was locked for rename).

### Handbook / UI / DB markers on this SHA

| Marker | Present? |
|---|---|
| `docs/AI-HANDOFF.md` (Engineering Handbook companion) | Yes (header still says `main at 5160098` — slightly stale vs HEAD) |
| Owner-pasted fuller handbook (§15–§19 inventory / QA list) | Authoritative for process; not yet a separate root file in repo |
| `AGENTS.md`, `PRD.md`, `DESIGN.md`, `DEMO.md`, `README.md` | Yes |
| `docs/QA-FINDINGS.md` | **Missing** (handbook §17 points here; backlog lives only in handbook §17 until filed) |
| `src/components/workspaces/**` | Yes (full portal UI) |
| `src/app/(app)/portal-base.css`, `portal-skin.css` | Yes |
| `src/server/ai-provider.ts` | Yes |
| Migrations `0000`…`0018` (19 journal entries, incl. `0017_question_links`, `0018_ai_examiner`) | Yes |
| `.env.example` names | Match handbook/README (`DATABASE_URL`, `AUTH_SECRET`, `CRON_SECRET`, `SEED_PASSWORD`, optional Groq) |

### Live production probe (read-only)

`GET https://fairmark-app.vercel.app/api/health` → **degraded**: `migrations.applied=18`, `expected=19`, DB ok, `commit=7932290`.  
Interpretation: production DB is one migration behind this `main` tip (almost certainly `0018_ai_examiner`). **Do not** run production migrations from this agent; owner decides.

`web-e-thon-three.vercel.app` health still reports the older integrate stack (6/6) — leave that Neon alone.

### Local tooling checks

| Step | Result |
|---|---|
| `pnpm install --frozen-lockfile` | Pass |
| `.env.local` created (gitignored), `AUTH_SECRET`/`CRON_SECRET` generated locally, `SEED_PASSWORD=Hackathon123s`, PGlite URL `postgresql://test:test@127.0.0.1:54329/postgres` | Done (never commit) |
| `pnpm db:dev` | Pass — PGlite listening `127.0.0.1:54329` |
| `pnpm db:migrate` | Pass |
| `pnpm db:seed` | Pass (after writing `.env.local` as UTF-8 **without BOM**; PowerShell UTF-8 BOM broke `tsx --env-file`) |
| `pnpm lint` | Pass — 0 errors, 1 known warning (`candidate.tsx` `<img>`, handbook-noted) |
| `pnpm typecheck` | Pass |
| `pnpm test` | Pass — **57 files, 257 tests**, ~188s (no Next `dev` server running) |
| `pnpm vision:setup` / `public/vision` | **Not run yet** — camera/MediaPipe assets absent; needed before camera-enabled local demos |
| Production migrate / Vercel / Neon fairmark-db | **Not touched** (correct) |

### Feature inventory vs earlier “waiting branches” narrative

On current `main` @ `7932290`, these handbook files **already exist** (fairness / AI path largely landed):

- Fairness: `corrections.ts`, `rechecking.ts`, `follow-through.ts`, `syllabus-check.ts` (+ `sameRoot`), `marking-bias.ts` / `writing-style.tsx`, `result-verification.ts`, `question-quality.ts`
- Sitting / paper helpers: `time-simulator.ts`, integrity/camera/monitor stack
- AI (already merged — do not rebuild): `handwritten.ts`, `mock-exam.ts`, `ai-examiner.ts`, `grading-copilot.ts`, `ai-provider.ts`

Remote still listed historical `claude/*` feature branches on `web-e-thon.` (from earlier `ls-remote`); this local clone is `--single-branch` on `main` only. Treat merge status by **file presence on `main`**, not by old branch names.

### Handbook §17 notes observed (not all fixed)

- Health expected count: local health derives `expected` from journal length (19) — correct locally; **prod** still 18/19.
- “SecureExam” still appears in user-facing paths (`reports.tsx` PDF titles, `workspace.tsx` notice, `client.ts` error text, seed org name, schema default).
- Camera trust / JWT revoke / import keys / clock-before-rules / silent notifications: not audited in depth this turn; remain Stage 1 QA targets.
- `docs/QA-FINDINGS.md` absent — filing it from §17 is a cheap Stage 0 leftover / first docs PR.

---

## 3. Stage 0 foundation — done / remaining

### Done

- [x] Discovered canonical remote (`web-e-thon.` trailing dot)
- [x] Cloned `main` @ `7932290` into `C:\Users\muham\Downloads\fairmark`
- [x] Confirmed workspaces + portal CSS + migrations through 0018 + `ai-provider`
- [x] `pnpm` 11.25.0 available locally; frozen install
- [x] Local `.env.local` (ignored)
- [x] PGlite migrate + seed
- [x] lint / typecheck / test green

### Remaining (before or beside first feature branch)

- [ ] `pnpm vision:setup` when camera demos are needed
- [ ] Optional: add root or `docs/` copy of the fuller Engineering Handbook paste if owner wants it versioned beside `AI-HANDOFF.md`
- [ ] Create `docs/QA-FINDINGS.md` from handbook §17 (repro stubs) so agents stop losing the backlog
- [ ] Owner: decide whether to apply the missing production migration (`0018`) via the handbook workflow — **not** this agent
- [ ] Owner: Neon preview branch hygiene if Vercel previews fail (free branch limit)
- [ ] Optional local: `pnpm db:seed:scenarios` / admin “Create test exams” for richer demos
- [ ] Stop/start discipline: do not run `pnpm test` while `pnpm dev` is up; PGlite `db:dev` is separate

---

## 4. Stage 1–3 feature order (hybrid × Section 15)

Cite real siblings from handbook §15 / tree. One feature per short-lived branch off up-to-date `main`, prefix `cursor/<topic>`.

### Stage 1 — Close fairness / exam gaps + demo-hurting QA

Much of the fairness spine is **already on main**. This stage is **gaps and QA**, not rebuilds.

| Order | Topic | Why | Primary files (siblings) |
|---|---|---|---|
| 1a | File `docs/QA-FINDINGS.md` from §17 | Unblocks every later PR | `docs/` |
| 1b | Demo QA: clock/key before rules (§17.5) | Judges feel unfairness immediately | `start.ts`, `attempts.ts`, `workspace.tsx` / `exam/*` |
| 1c | Demo QA: SecureExam → Fairmark in user-facing copy (§17.15) | Brand rule | `reports.tsx`, `workspace.tsx`, `client.ts` (keep internal codenames if needed) |
| 1d | Security QA: camera trust (§17.1) | Client-trusted `cameraReady` / forged `camera_return` | `integrity.ts`, `camera.tsx`, `exam/use-camera-monitor.ts` |
| 1e | Security QA: session revoke (§17.2) | JWT not invalidated | `auth.ts` session callback |
| 1f | Import/key QA (§17.3–4) | Wrong keys / preview mismatch | `imports.ts`, `exam-questions.tsx`, accounts import UI |
| 1g | Notify on mark-affecting decisions (§17.10) | Silent regrade/void/dispute | `notifications.ts` + call sites in grading/requests/disputes |
| 1h | Polish already-shipped fairness UX | Recheck groups, syllabus word forms — verify on `main`, only fix regressions | `rechecking.tsx`, `syllabus-check.tsx` |

### Stage 2 — Prevent a bad paper

| Order | Topic | Ref | Primary files |
|---|---|---|---|
| 2a | **#11 Cross-question answer leakage** | Hybrid “prevent bad paper” | New `src/server/answer-leakage.ts` (name TBD to match house style), contract, route under `/api/exams/:id/…`, UI next to `syllabus-check.tsx` / `question-quality.tsx` on Questions tab; reuse `similarity.ts` patterns |
| 2b | Harden `question-quality.ts` gaps if QA finds misses | §24.6 | `question-quality.ts` / `.tsx` |
| 2c | Time simulator UX only if needed | Already on main | `time-simulator.ts` / `.tsx` |

### Stage 3 — Fair grade path + trimmed resilient sitting

| Order | Topic | Notes | Files |
|---|---|---|---|
| 3a | Fair grade path polish | Teacher-in-charge: corrections, rechecking, follow-through, bias, result verification, copilot approval UX | `corrections.*`, `rechecking.*`, `follow-through.*`, `writing-style.*`, `result-verification.*`, `grading-copilot.*` |
| 3b | Handwritten / copilot suggestion flows | Already on main; polish + tests; live Groq path optional | `handwritten.*`, `ai-provider.ts` |
| 3c | Trimmed resilient sitting / command centre | Monitor polish, announcements, time credit; **no** full LMS | `monitor.ts`, `live-monitor.tsx` |
| 3d | Later handbook queue (only if fairness path solid) | #10 teaching effectiveness, #15 examiner consistency, #28 reuse warnings — still suggestion/read-only | See §15 / AI-HANDOFF §11 |

**Hold / do not start this cycle**

- New AI examiner or mock-exam *theater* features (#6 / #9 style expansions) — already merged; no showcase rebuilds until fairness path is solid.
- #17 dropout warning.
- #12 GPA simulator, #13 retention, #20 finance, #21 scheduling, #22–24 accreditation packs, #25 approval workflow — later unless owner reprioritises.
- #26 independent double marking — explicitly out of scope.
- Paid APIs, SEB, WebSockets, Redis, LTI.

---

## 5. Explicitly out this cycle

- Push / PR / merge / force-push without owner review  
- Production Neon `fairmark-db` writes or migrations from the agent  
- Touching separate `web-e-thon` Neon / `web-e-thon-three` as if it were Fairmark  
- Committing `.env*`  
- Dual-marker, numeric cheating scores, auto deductions  
- Dropout #17, early LMS fluff, paid AI  
- Weakening or skipping tests to get green  
- Tailwind / shadcn inside `workspaces/**`; `fetch` in components; inventing new state libraries  

---

## 6. Per-feature recipe & definition of done

**Recipe (handbook §6):** contract (Zod `.strict()`) → service (ownership first, audit, notify) → thin `route()` → `workspaces` UI (`useResource` / `useAction` / `request`) → unit + HTTP tests → `pnpm lint && pnpm typecheck && pnpm test`.

**DoD (handbook §18) — every PR**

- [ ] PRD / BR / T ids named; new owner decisions → `PRD.md` §24.x  
- [ ] Five layers complete; no answer keys to candidates; marks only via `gradeAnswerIn`  
- [ ] No client-trusted time / marks / roles / flags  
- [ ] AI (if any): through `ai-provider`, validated, suggestion-only, labelled, rate-limited  
- [ ] Portal CSS class vocabulary + `common.tsx`; Fairmark copy; no emoji  
- [ ] Loading / error / empty / success; irreversible actions confirmed  
- [ ] a11y: keyboard, labels, not colour-only, ~390px, dark, reduced motion  
- [ ] Tests cover 401/403/400/happy/(idempotent); suite green  
- [ ] Migration only if needed; note prod migrate plan; never apply prod from agent  
- [ ] Docs: service header, Section 15 row, honest “not verified” notes  
- [ ] Minimal diff; no drive-by refactors; no new deps without approval  

---

## 7. Judge demo narrative (5 beats)

1. **Trust the clock** — Candidate starts; server owns time; rules/consent before the paper bites (after Stage 1b).  
2. **Prevent a bad paper** — Examiner Questions tab: syllabus check + leakage (#11) + quality warnings before publish.  
3. **Sit resiliently** — Desktop attempt, autosave / offline queue, integrity *signals* (not scores), monitor sees live state.  
4. **Fair marks, teacher decides** — Written grading + copilot/handwritten *suggestions*; corrections / rechecking / follow-through; nothing lands without examiner approval.  
5. **Transparent results** — Publish → candidate receipt / verify QR → result verification panel shows the maths checks out.

Story line: **Fair marking where the teacher stays in charge.**

---

## 8. Open risks (QA §17 prioritized)

| Pri | Item | Risk if ignored |
|---|---|---|
| P0 | Prod migrations 18/19 | New AI examiner tables missing in prod; health degraded |
| P0 | Camera client trust (§17.1) | Integrity story collapses under scrutiny |
| P0 | Clock/key before rules (§17.5) | Unfair start; demo own-goal |
| P1 | JWT session revoke (§17.2) | Deactivated users keep sessions |
| P1 | Import answer-key bugs (§17.4) | Silent wrong papers |
| P1 | Silent decisions (§17.10) | Teachers miss regrade/void/dispute outcomes |
| P2 | SecureExam strings (§17.15) | Brand inconsistency for judges |
| P2 | Missing `docs/QA-FINDINGS.md` | Agents re-discover bugs forever |
| P2 | Vision assets not installed locally | Camera path untestable on this machine |
| P2 | Coach demo replay on real exams (§17.9) | Trust damage if shown live |
| P3 | Extending closed exams (§17.7), insights position labels (§17.8), keyboard/focus (§17.13) | Polish / edge fairness |

---

## 9. Working agreement

- **Local only** until the owner reviews this plan and any later branch.  
- Branch naming: `cursor/<topic>` off fresh `origin/main`. No stacking.  
- Owner merges / pushes / runs production migrations.  
- Agent reports what was **not** verified (e.g. live Groq without key, camera without `vision:setup`).  
- Prefer stop after plan + green Stage 0 (this turn) over starting large features.

---

## 10. First recommended coding branch

**Recommend:** `cursor/qa-clock-before-rules`

- Highest demo fairness ROI among open §17 items that are still clearly unfinished product behaviour (unlike already-merged #6/#9).  
- Local-safe; no production migrate; fits hybrid “close fairness/exam gaps” before #11.  
- Alternative if owner prefers paper quality first: `cursor/answer-leakage-11` (Stage 2a).  
- Tiny docs alternative: `cursor/docs-qa-findings` to add `docs/QA-FINDINGS.md` only.

**Do not start those in this turn** — stop for owner review of this plan + local status.

---

## 11. Owner actions needed

1. Review this `PLAN.md` and confirm first branch (`qa-clock-before-rules` vs `#11` vs docs-only).  
2. Optionally apply production migration so `fairmark-app` health is 19/19 (handbook workflow) — agent will not.  
3. Optional: provide `GROQ_API_KEY` in local `.env.local` when testing live AI paths.  
4. Optional: install GitHub CLI (`gh`) on PATH if you want PR automation later (not required for local work).  
5. Note: canonical GitHub remote is **`web-e-thon.`** (trailing period), not `web-e-thon`.
