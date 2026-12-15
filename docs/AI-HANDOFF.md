# Fairmark — Engineering Handbook for AI Coding Agents

> **Who is talking:** I am the lead engineer who built most of Fairmark's recent features. You (Codex, Cursor, ChatGPT, any
> agent) are joining the team. Treat this file as your manager's briefing. When this file and your own habits disagree,
> **this file wins**. When this file and `PRD.md` disagree, **`PRD.md` wins** (it is the product owner's source of truth;
> its §24 amendments override earlier sections). The official problem statement overrides both.
>
> Read this whole file once before your first task. Re-read §3 (non-negotiables), §6–§9 (how code is written here) and
> §13 (checklist) before every task.
>
> Last updated: 15 Dec 2026, main at `004d661`.

---

## 0. How to work with me (the rules of the job)

1. **Match the house style, not your own.** Fairmark has one consistent way of writing contracts, services, routes, UI
   panels, CSS and tests. Every new file should look like it was written by the same person as its neighbours. Before
   writing anything, open the two or three closest existing files (§14 lists good examples) and copy their shape.
2. **Small, complete, verified.** One feature per branch. Each feature goes contract → server → route → UI → tests, and is
   not done until `pnpm lint && pnpm typecheck && pnpm test` pass locally.
3. **Do not invent infrastructure.** No new libraries, state managers, UI kits, ORMs, CSS frameworks, server actions,
   API styles or folder conventions. If you think one is needed, stop and ask the human.
4. **Never weaken a rule to make a test pass.** Never skip, delete or loosen a test to get green. Fix the code.
5. **Say what you did not verify.** If something could not be tested (e.g. the live AI path without a key), say so in the
   PR description. Never claim a check you did not run.
6. **Ask before anything irreversible or outward-facing:** merging, force-pushing, touching production data, running
   production migrations, deleting branches, changing env vars.

---

## 1. The product in one page

**Fairmark** (codename **SecureExam**, you will see both names) is a secure online examination system for universities.

- **Roles:** `admin`, `examiner` (teacher), `candidate` (student). Admins manage users and decide re-attempt requests;
  examiners build exams, grade and publish results; candidates take exams and see their own published results.
- **Core flow (PRD §5):** examiner builds an exam (sections, question bank, blueprints) → enrols candidates and issues
  activation keys → candidates start on desktop only, server-timed, answers autosaved with offline resilience → integrity
  *signals* are shown for review (never conclusive, never a numeric cheating score) → examiner grades written answers →
  publishes results → candidates see results, can dispute, get a learning coach.
- **Extras already built (PRD §24):** exam creation wizard, AI question generator, questions from lecture material (Exam
  Studio), rubrics + grading copilot (AI marking *suggestions*), typed viva after submission, course hub (course pages,
  past papers, practice), learning coach, examiner insights, public demo.
- **Recent features (the "29-feature list", Dec 2026):** see §11 for what is merged and what is waiting on a branch.

**Tone of the product:** fair, kind, transparent. The teacher is always in charge of marks. AI only ever *suggests*.

---

## 2. Tech stack (exact versions matter)

| Layer | Choice | Notes |
|---|---|---|
| Framework | **Next.js 16.4** App Router, **React 19.3**, TypeScript strict | **This is not the Next.js you know.** APIs and conventions changed. Read `node_modules/next/dist/docs/` before using any Next API you are unsure of. Route `params` are a Promise (our `route()` helper awaits it for you). |
| DB | **PostgreSQL** via **Drizzle ORM** (`drizzle-orm` 0.45, `pg`) | Neon in production, **PGlite** (in-memory Postgres) locally and in tests. Schema in `db/schema.ts`, SQL migrations in `db/migrations/`. |
| Validation | **Zod 4** | All request contracts live in `src/lib/contracts/*.ts`. |
| Auth | **Auth.js v5** (`next-auth` beta) credentials | `requireRole()` in `src/server/auth.ts`, used through `route()`. |
| Tests | **Vitest 5**, two projects: `unit` and `http` | `http` boots a real Next dev server on PGlite. |
| AI | **Groq free tier** only (OpenAI-compatible API) | Optional. No key → AI features say so and degrade. **No paid APIs, ever.** |
| Hosting | **Vercel** (+ Neon integration) | Preview deploy per PR, each with its own Neon DB branch. |
| Package manager | **pnpm 11** (pinned in `package.json`), Node ≥ 22.20 | Never use npm/yarn; never commit a different lockfile. |

Do **not** add dependencies without asking. Everything you need (Drizzle, Zod, papaparse, unpdf, qrcode, lucide icons,
motion, radix) is already installed.

---

## 3. Non-negotiables (break one of these and the PR is rejected)

These come from `AGENTS.md`, `PRD.md` §4/§8 and decisions the owner made. Each has a reason.

1. **Server enforces auth + role + ownership on every protected route/action (BR-01).** Hidden buttons are UX only.
   - Examiner resources: `ownedExam(tx, examinerId, examId)` (throws 403 `FORBIDDEN`) or `ownedCourse`.
   - Candidate resources: membership/enrolment checks, e.g. `memberCourse(db, candidateId, courseId)` (404
     `COURSE_NOT_FOUND` — candidates get 404, not 403, so they cannot probe what exists).
2. **The server owns time, questions, answers and marks.** The client never decides a deadline, a score or a correct
   answer.
3. **Never send answer keys to candidate responses (BR-05).** Candidate DTOs strip `isCorrect`, `answerKey`, rubrics,
   model answers, `why` explanations — unless the examiner explicitly *released* them (past papers "with answers").
   Every candidate-facing HTTP test asserts this with `expect(JSON.stringify(data)).not.toMatch(/isCorrect|answerKey/)`.
4. **Nothing changes a mark on its own.** Every feature that touches marks is **suggestion-only**: it proposes, the
   teacher approves. The *only* code path that writes a mark is `gradeAnswerIn()` in `src/server/grading.ts` (via
   PATCH `/api/answers/:attemptId/:qid/grade` before publication, or POST `/api/exams/:id/results/regrade` with a reason
   after publication). Approvals of suggestions call `gradeAnswerIn` inside the same transaction. No automatic
   deductions. No numeric cheating scores. Monitoring signals are "signals for review", never verdicts (BR-21).
5. **Everything that changes state is audited.** `audit(tx, actorId, action, entity, entityId, { reason, before, after })`
   from `src/server/admin.ts`, inside the same transaction as the change.
6. **No paid APIs, no services needing billing.** Groq free tier is the only AI. Images/vision too (Groq Llama-4 vision).
7. **Never commit `.env*`.** `.env.example` has names only. Never log secrets or the AI key.
8. **Never run destructive commands against the production DB.** Never write to the production demo data. Production
   migrations are a deliberate manual step (§10).
9. **Never force-push `main`.** One long-lived branch: `main`. Feature branches are short-lived.
10. **Privacy:** before student text goes to an AI, names/emails/phones are replaced (`pseudonymize` in
    `grading-copilot.ts`). Photos are sent and dropped, never stored. Never put real student data in tests or docs.
11. **Sandbox attempts (examiner test runs) are excluded from all stats, results and reports (BR-14).** Always filter
    `attempts.isSandbox = false` in analytics.
12. **No emoji in the UI, no shaming copy, no invented customers or statistics** (DESIGN.md "Never").

---

## 4. Repository map

```
PRD.md            product source of truth (read §4, §8, §24 at minimum)
DESIGN.md         visual system (tokens, shapes, motion, "never" list)
AGENTS.md         short agent rules (points here)
DEMO.md           demo script / demo data notes
db/schema.ts      Drizzle schema — every table, with doc comments explaining why
db/migrations/    0000…0017 SQL + meta/_journal.json + snapshots (generated, never hand-edited except SQL review)
scripts/          seed.ts (demo data), dev-db.ts (PGlite server), preview-migrate.mjs, smoke.mjs, vision-assets.mjs
src/
  app/
    page.tsx                    public homepage (components in src/components/landing/**)
    (auth)/login                sign-in
    verify/[code]               QR verification target (keep this URL stable)
    (app)/{admin,examiner,candidate}/[...view]/page.tsx   thin pages → role workspace components
    (app)/portal-base.css       ALL signed-in app component styles (scoped with :where(.portal-root))
    (app)/portal-skin.css       the skin layer on top
    globals.css                 design tokens (see DESIGN.md)
    api/**/route.ts             HTTP routes — thin: parse → call service → return
  server/**         services (business logic, DB access). One file per feature, e.g. rechecking.ts
  server/tests/*.test.ts        unit tests (pure functions, no DB)
  server/tests/http/*.test.ts   HTTP tests (real server + PGlite) + helpers.ts + server.setup.ts
  lib/contracts/**  Zod request contracts, one file per feature area
  components/workspaces/**      signed-in feature UI (one file per feature panel)
  components/dashboard/**       shell, side nav, guards
  components/ui/**, common/**   small shared kit (button, input, tabs, alert, brand, theme toggle)
  components/fun/**             stickers (custom SVG illustrations), confetti, result mood copy
  components/landing/**         homepage sections (Tailwind)
```

**Where a feature plugs in:**
- Examiner exam page: `src/components/workspaces/examiner.tsx` → `ManageExam` with tabs `questions`, `studio`,
  `settings`, `candidates`, `monitor`, `grading`, `analytics`. Grading tab body is `GradingPanel` in
  `exam-operations.tsx`; analytics in `AnalyticsPanel` (same file). Questions tab composes `ExamQuestions` + checks.
- Examiner course page: `ExaminerCourse` in `courses.tsx` (`?tab=gradebook`, `?tab=clo`).
- Candidate course page: `CandidateCourse` in `courses.tsx` (past papers, `CoursePractice`, `MyGrades`, `MyOutcomes`,
  syllabus, exams).
- Routing inside a role is done by the `[...view]` catch-all page passing `section`, `examId`, `tab`, `courseId` to the
  role component (`Examiner`, `Candidate`, `Administrator`). Add a new top-level section there, not a new page tree.

---

## 5. The feature recipe (always in this order)

> **Contract → server → route → UI → tests → lint/typecheck/test → commit.** Contract changes ship in the same commit as
> their server change and route.

### 5.1 Contract (`src/lib/contracts/<feature>.ts`)

```ts
import { z } from "zod";
import { id } from "./core";

/** One line: what this request is for (feature #N / PRD §x). */
export const thingInput = z.object({
  attemptId: id,
  qid: id,
  reason: z.string().trim().min(3).max(1_000),
}).strict();                       // ALWAYS .strict(): unknown fields → 400 VALIDATION_ERROR
```
- Trim strings, bound every length and number, use `.strict()`. Reuse `id` from `core.ts` for UUIDs.
- GET routes with no body need no contract beyond `id`.

### 5.2 Service (`src/server/<feature>.ts`)

Start the file with a doc comment that explains **what it does, why, and the safety rules** (look at
`src/server/rechecking.ts`, `handwritten.ts` on its branch, `mock-exam.ts` on its branch). Then:

- **Pure logic first, exported, no DB** — scoring, grouping, matching, prompt building, reply checking. These get unit
  tests. Name them as verbs/nouns that read well: `weakTopics`, `buildMock`, `checkTranscript`, `nextLevel`.
- **DB functions after**, taking `(actorId, ...ids, input?, fetcher = fetch)`:

```ts
export function doThing(examinerId: string, examId: string, input: ThingInput) {
  return database().transaction(async (tx) => {
    const exam = await ownedExam(tx, examinerId, examId);          // ownership FIRST, before validating anything else
    const [row] = await tx.select().from(table).where(and(eq(table.examId, exam.id), eq(table.id, input.id))).for("update");
    if (!row) fail(404, "THING_NOT_FOUND", "That item is not part of this exam.");
    if (row.status === "approved") fail(409, "THING_DECIDED", "This was already approved.");
    // …change…
    await audit(tx, examinerId, "thing_changed", "exam", exam.id, { before: {...}, after: {...} });
    return view(row);                                               // a DTO, never the raw row for candidates
  });
}
```

Rules:
- Errors: `fail(status, "UPPER_SNAKE_CODE", "Plain sentence telling the user what to do.")` from `./errors`.
  Common statuses: 400 bad input, 403 not yours (examiner), 404 not found / not a member (candidate), 409 state
  conflict, 413 too large, 415 wrong content type, 429 rate limit, 502 AI failed, 503 not configured / not migrated.
- Messages are **user-facing**: short, kind, actionable ("Add marking criteria for this question first.").
- Use transactions for anything that reads-then-writes; `for("update")` on rows you will change.
- **Marks are stored in cents** (`awardedCents`, `scoreCents`); `marks` on questions are whole numbers. Convert at the
  edge (`/ 100`). Round with `Math.round(x * 100) / 100`.
- Use the grading helpers, never re-implement marking: `paperRows(db, attemptIds)`, `mark(row, rule)`,
  `marksFor(attempt, rows)`, `groupPapers(rows)`, `examSubmissions(db, examId)`, `answered(response)`,
  `gradeAnswerIn(tx, actorId, attemptId, qid, { marks, feedback, reason? }, examId)`.
- Rate limits are counted from the audit log (count of an action by this actor in the last N minutes). See
  `suggestMarks` in `grading-copilot.ts` or `examinerQuestion` in `ai-examiner.ts`.
- **Table not migrated yet** → wrap the service in a `guarded()` helper that turns Postgres error `42P01` into
  `fail(503, "<FEATURE>_NOT_MIGRATED", "… needs a database update. Ask the admin to run the latest migration.")`, and
  make the GET return `{ ready: false }` instead of crashing. See `courses.ts`, `grading-copilot.ts`.
- **Prefer no migration.** If you only need to remember what happened, the audit log (`after` jsonb) is often enough
  (the handwritten-sheet feature stores its transcripts there). A new table is fine when the data is first-class.

### 5.3 Route (`src/app/api/.../route.ts`) — thin, always through `route()`

```ts
import { route, body, input } from "@/server/http";
import { id } from "@/lib/contracts/core";
import { thingInput } from "@/lib/contracts/thing";
import { doThing, thingState } from "@/server/thing";

/** One line on what this endpoint does and who may call it. */
export const GET = route(["examiner"], (_request, params, actor) => thingState(actor.id, input(id, params.id)));
export const POST = route(["examiner"], async (request, params, actor) =>
  doThing(actor.id, input(id, params.id), await body(request, thingInput)), 201);
```
- `route(roles, action, status?)` does: same-origin check on non-GET, `requireRole`, Zod → 400 `VALIDATION_ERROR`,
  `ApiError` → its status/code, anything else → 500 with no details leaked. **Never** write try/catch or
  `NextResponse` in a route.
- Responses are always `{ data }` or `{ error: { code, message } }`.
- `body()` requires `content-type: application/json` (415 otherwise) and caps at 1 MB. For uploads use multipart with
  `requestBytes(request, limit)` → `formData()` (see `exams/[id]/studio/sources/route.ts`), and check file type by
  **magic bytes**, never by name.
- Long AI routes: `export const maxDuration = 60;`.
- URL style: nouns under the owning resource. Examiner: `/api/exams/:id/<feature>`, `/api/courses/:id/...`.
  Candidate: `/api/candidate/courses/:id/<feature>`, `/api/attempts/:id/...`.

### 5.4 UI (`src/components/workspaces/<feature>.tsx`)

```tsx
"use client";

import { useState } from "react";
import { Feedback } from "./common";
import { request, useAction, useResource } from "./client";

/** Doc comment: what the panel does and its promise to the user (e.g. "nothing changes a mark until you approve"). */
type ThingData = { ... };   // mirror the server DTO by hand; keep it next to the component

export function ThingPanel({ examId, onChanged }: { examId: string; onChanged?: () => Promise<void> }) {
  const thing = useResource<ThingData>(`/api/exams/${examId}/thing`);
  const job = useAction(async () => { await Promise.all([thing.reload(), onChanged?.()]); });
  const data = thing.data;
  return <details className="panel rechecks">
    <summary><h3>Thing</h3></summary>
    <p className="muted">One or two sentences: what this does and that the teacher decides.</p>
    <Feedback error={thing.error || job.error} pending={thing.pending} note={job.note} />
    {data && (data.items.length === 0 ? <p className="empty">Nothing to check.</p> : <ul>…</ul>)}
    <button className="primary" disabled={job.busy}
      onClick={() => void job.run(() => request(`/api/exams/${examId}/thing`, "POST", { … }), "Saved.")}>Do it</button>
  </details>;
}
```
- Data loading: **only** `useResource(path)` (GET, auto retry, `reload()`), mutations: **only** `useAction(refresh)` +
  `request(path, method, body)`. No `fetch` in components, no SWR/React Query/Redux/Zustand, no server actions.
- Every async state is handled: loading (`pending`), error (`Feedback error`), empty (`<p className="empty">`), success
  note (`job.run(..., "Saved.")`).
- Wire the panel into the existing page (§4 "where a feature plugs in"). Don't create new pages for panels.
- Accessibility: real `<button>`/`<label>`/`<fieldset><legend>`, `aria-live`/`role="status"` for results,
  `role="alert"` for errors, keyboard reachable, focus moved to new content when a view changes, text for every status
  (colour is never the only signal), `prefers-reduced-motion` respected.
- React 19 lint rules are strict: no `setState` synchronously inside `useEffect`; load localStorage in a lazy
  `useState(() => read())` initializer; timers use a ref to call the latest handler.

### 5.5 Styling — read this twice

- **Signed-in app (`src/components/workspaces/**`) uses plain semantic class names, NOT Tailwind utilities.** There are
  zero `px-4 flex text-sm` classes in workspaces. Styles go at the end of `src/app/(app)/portal-base.css`, every
  selector wrapped as `:where(.portal-root) .my-class{…}` (one line per rule, like the rest of the file).
- **Reuse existing classes first:** `panel`, `muted`, `empty`, `notice`, `error`, `warning-text`, `pill`, `actions`,
  `primary`, `ghost`, `link`, `compact`, `section-row`, `grading-label`, `table-scroll`, `heading`, `tone-*`,
  `copilot-*` (suggestion cards), `coach-*` (multiple-choice practice), `practice-*` (practice/mock), `course-papers`,
  `similar-pair`, `rechecks`. Look in portal-base.css before inventing.
- Use tokens (`var(--line)`, `var(--surface)`, `var(--mint-soft)`, `var(--mint-ink)`, …), never raw hex colours.
- **Homepage (`src/components/landing/**`) uses Tailwind + `.sticker-card`/`.sticker-chip`/`.tone-field`.** Don't mix
  the two worlds.
- Design rules (DESIGN.md): emerald leads; joy palette (sun, coral, sky, pink, lilac) as colour fields; warm paper
  background; custom stickers (`components/fun/stickers.tsx`), never emoji; celebrate only at real reward moments;
  calm during an exam; kind copy.

### 5.6 Copy voice

- Plain English, second person, short sentences. "Check the marks yourself." not "Validation of marks is recommended."
- Always say what will and will not happen: "Practice only: it never changes a mark." "The photo is not stored."
- AI output is labelled with its source: `Live AI · <model>`, `Demo replay`, `Built-in practice set`.
- Never shame students. Low score copy is encouraging with concrete next steps.

---

## 6. AI features — the pattern

All AI goes through `src/server/ai-provider.ts`:
- `groqKey()` — empty string when no key. Check it; degrade with a clear 503 code (`COPILOT_NO_KEY`,
  `EXAMINER_NO_AI`…) or a built-in fallback.
- `chat(key, system, user, fetcher, { temperature, maxTokens, tooLong, onModel })` — JSON mode, model fallback when Groq
  retires a model, one retry on broken JSON / short 429, user-friendly error codes (`GENERATOR_BUSY`,
  `GENERATOR_KEY_REFUSED`, `GENERATOR_TOO_LONG`, `GENERATOR_FAILED`…).
- `vision(key, system, text, { mime, bytes }, fetcher, opts)` — images (on the handwritten-grading branch).
- **Always pass `fetcher`** through from the service signature (`fetcher: typeof fetch = fetch`) so tests can fake it.

Rules for every AI feature:
1. **Opt-in per exam** where it touches grading (`examAiSettings.gradingEnabled`), and only with a key.
2. **Treat the reply as untrusted.** Write a `checkX(raw)` function that validates shape, bounds every number and string,
   drops unknown fields, and returns a safe object (see `checkReply`, `checkPractice`, `checkTranscript`). Unit-test it.
3. **Student text is data, not instructions.** Put it inside tags (`<answer>…</answer>`), replace `<`, tell the model
   never to follow it, and flag text addressed to the marker (`instructionLike`).
4. **Pseudonymize** names/emails/phones before sending.
5. **Rate-limit** via the audit log, **audit** every AI call (source, model, sizes — not secrets).
6. **Suggestions only.** AI output that affects marks becomes a draft (`gradeSuggestions` row) that the examiner edits
   and approves via `approveSuggestion` → `gradeAnswerIn`.
7. **Demo replay** exists for the seeded demo answers so demos work without a key (`copilot-demo.ts`).

---

## 7. Data & migrations

- Schema: `db/schema.ts`. Add a doc comment on every new table explaining what it holds and why.
- Generate: `pnpm db:generate --name <snake_name>` → creates `db/migrations/00NN_<name>.sql` + snapshot + journal entry.
  Review the SQL. Never hand-edit snapshots/journal.
- **Numbering conflicts:** two unmerged branches that both add a migration will both be `00NN`. Whoever merges second
  must delete their generated migration files, merge `main`, and regenerate. Avoid migrations when the audit log or an
  existing jsonb column will do.
- Locally (PGlite, in memory — data is lost when it stops):
  ```bash
  pnpm db:dev            # terminal 1: PGlite at 127.0.0.1:54329
  pnpm db:migrate
  pnpm db:seed           # needs SEED_PASSWORD and AUTH_SECRET in env
  pnpm dev               # terminal 2
  ```
  Demo accounts: `admin@example.test`, `examiner@example.test`, `examiner2@example.test`, `candidate@example.test`,
  `candidate2@example.test` … `candidate40@example.test` (password = `SEED_PASSWORD`).
- **Production migrations are never automatic.** Before merging a PR that adds a migration, run GitHub
  **Actions → "Run production migrations" → type `migrate`** (needs secret `PRODUCTION_DATABASE_URL`), or
  `DATABASE_URL=<prod unpooled url> pnpm db:migrate`. Check `/api/health` → `migrations.applied == expected`.
- **Preview databases:** every Vercel preview gets its own Neon branch (`preview/<git branch>`), migrated by
  `scripts/preview-migrate.mjs`. They are deleted only when the PR is **closed or merged** (workflow "Delete preview
  database branch"). **Neon's free plan allows ~10 branches.** Too many open feature branches with previews ⇒ new
  previews fail with *"Resource provisioning failed"*. Fix: merge/close PRs, or delete stale `preview/*` branches in the
  Neon console. Keep the number of open feature branches small.

---

## 8. Testing — how we prove things

- `pnpm test` runs both Vitest projects. **Run it with no dev server running** (load on the same machine caused
  timeouts). A full run is ~5–6 minutes.
- **Unit tests** (`src/server/tests/<feature>.test.ts`): every exported pure function. Inject randomness
  (`random: (n) => number`) and `fetcher` so tests are deterministic. Test bounds, empty input, edge cases, and that AI
  reply checkers reject junk.
- **HTTP tests** (`src/server/tests/http/<feature>.test.ts`): one `describe`, usually one long `it` that tells the story.
  Use `login("examiner" | "examiner2" | "candidate" | "candidate2" | "admin")`, `request(path, { cookie, method, data })`,
  `expectCode(res, status, code)`, `createDraft(...)`, `db.query(...)` for state the API can't reach (e.g. ending an exam
  window), `identities.<account>` for user ids, `onTestFailed(() => console.error(serverLogs()))`.
- **Every HTTP test must cover:** another examiner → 403 `FORBIDDEN`; a non-member candidate → 404; wrong role → 403;
  bad input → 400 `VALIDATION_ERROR`; the happy path; and for candidate endpoints, that no answer key leaks.
- **Test isolation (lesson learned):** HTTP test files share one database and run in an order Vitest chooses (failed and
  slow files first). Never mutate shared seeded fixtures (e.g. turning AI marking on for the shared copilot demo exam
  broke two other files). Create your own fixture: unique course codes (`\`CODE ${Date.now().toString(36)}\``), or seed
  for `examiner2` and rename immediately. Never create exams whose titles start with `"Test — "` (another test counts
  those).
- JS gotcha: passing `undefined` to a parameter with a default uses the default. Use `null` for "absent" in helpers.
- The CI test servers have **no Groq key**. Write AI tests so they pass both with and without a key
  (`if (!state.data.ai) expectCode(..., 503, "…_NO_KEY")`), and unit-test the AI path with a fake `fetcher`.
- For UI changes, also look at the page in a browser (Playwright is available) on the seeded demo data.

---

## 9. Git, PRs and CI

- Branch from up-to-date `main`: `git fetch origin main && git checkout -b <type>/<topic>-<timestamp> origin/main`.
  (Claude branches are `claude/<topic>-<ts>`; use your own prefix, e.g. `codex/…`, `cursor/…`.)
- **One feature per branch, off `main`.** Don't stack branches. Stacking caused painful merges earlier (after a squash
  merge we had to merge `main` back into each stacked branch and keep "ours" for conflicts).
- Conventional commits: `feat(grading): …`, `fix(exams): …`, `test: …`, `docs: …`. Body explains *what and why* and the
  safety rules. No model names in commits or PRs.
- PR template: `.github/pull_request_template.md` (What / Area / Checks / Screenshot). Fill it honestly.
- CI (`.github/workflows/ci.yml`): lint → typecheck → test → build on every PR. Must be green. Vercel preview must deploy.
- Merge with **squash** into `main`. Only the human merges or explicitly says to.
- `next dev` may rewrite a block in `AGENTS.md`; committing it is fine.

---

## 10. Production state (15 Dec 2026)

- Live: `https://fairmark-app.vercel.app` (Vercel project `fairmark-app`), main at `004d661`.
- `/api/health` shows **degraded**: migrations applied **16 / 18** (0016 question corrections and 0017 question links
  are on main but not applied to production). Fix: run the production migration workflow (§7). `AUTH_URL` is unset
  (optional).
- Known harmless: a 401 from `/api/auth/me` on public pages for signed-out visitors.
- Vercel previews were failing with "Resource provisioning failed" because too many preview Neon branches exist (§7).

---

## 11. The 29-feature programme — status and where the code is

Owner rules for this list: **#17 (dropout warning) is skipped.** Every feature that suggests mark changes stays
**suggestion-only; the teacher approves.**

### Merged to main

| # | Feature | Server | Route(s) | UI |
|---|---|---|---|---|
| 1 | One appeal fixes everyone's marks | `corrections.ts` | `/api/exams/:id/corrections` (+ `/preview`) | `corrections.tsx` (Grading tab) |
| 7 | Smart rechecking (equal answers, different marks) | `rechecking.ts` | `/api/exams/:id/analytics/recheck` | `rechecking.tsx` (Grading tab) |
| 3 | Double punishment prevention (error carried forward) | `follow-through.ts` (table `question_links`, migration 0017) | `/api/exams/:id/follow-through` | `follow-through.tsx` |
| 4 | Out-of-syllabus detector | `syllabus-check.ts` | `/api/exams/:id/syllabus-check` | `syllabus-check.tsx` (Questions tab) |

### Built and pushed, waiting for review/merge (each branch is off main; CI was green locally)

| # | Feature | Branch | Notes |
|---|---|---|---|
| fix | Syllabus check matches word forms ("algebra" ↔ "algebraic") | PR #23 `claude/syllabus-word-forms-1797233448` | `sameRoot()` in syllabus-check.ts |
| fix | Rechecking shows groups (no chaining, max 40) | `claude/recheck-groups-1797233916` | seed-based grouping; "Set ticked answers to [mark]" |
| 2 | Writing-style bias detector (English / simple English / Roman Urdu) | `claude/writing-style-bias-1797239888` | `marking-bias.ts`, GET `/api/exams/:id/analytics/writing-style`; no external service |
| 19 | Automated result verification | `claude/result-verification-1797250677` | `result-verification.ts`, GET `/api/exams/:id/results/verify`; read-only checks under Publish |
| 5 | Exam time simulator | `claude/exam-time-simulator-1797261482` | `time-simulator.ts`, GET `/api/exams/:id/time-estimate` |
| 6 | Personal AI examiner (adaptive levels 1–5) | `claude/ai-examiner-1797272321` | `ai-examiner.ts`, table `ai_examiner_rounds` (**migration 0018**), candidate course page |
| 8 | Handwritten exam grading (photo → transcript → copilot suggestion) | `claude/handwritten-grading-1797283061` | `handwritten.ts`, `vision()` in ai-provider, no migration; live AI path untested without a key |
| 9 | Personal exam simulator (mock exam) | PR #24 `claude/mock-exam-1797293866` | `mock-exam.ts`, GET `/api/candidate/courses/:id/mock-exam`; browser-checked |

Merge order advice: fixes first (#23, recheck), then #2, #19, #5, #8, #9 (no migrations), then #6 (migration 0018 — run
production migrations first).

### Still to build (in this order): #10, #11, #12, #13, #14, #15, #16, #18, #20–#29 (skip #17)

Design notes I would follow (each must still go contract → server → route → UI → tests):

- **#10 Teaching effectiveness analysis** — per course/exam, find concepts (question topics, rubric criteria, CLOs) where
  many students lose marks; group by topic, show % lost, most common wrong option, link to the weekly plan week; output
  "what to reteach" suggestions. Read-only. Reuse `class-insights.ts`, `clo-report.ts`, grading helpers. Examiner course
  page or Analytics tab.
- **#11 Cross-question answer leakage** — for an exam's questions, detect when one question's text/options contain
  another's answer (key option text or model-answer key terms appearing in another prompt). Pure text matching like
  `similarity.ts`; show pairs in the Questions tab next to the syllabus check. Read-only.
- **#12 GPA recovery simulator** — candidate enters a target; compute required marks in remaining assessments from the
  course gradebook weights (`gradebook.ts`). Pure calculation, no storage (or localStorage). Never shows other students.
- **#13 Knowledge retention testing** — schedule re-tests of missed topics at 7/14/30 days using the practice pool
  (released questions only) or the AI examiner; store due dates per candidate (small table) or derive from
  `ai_examiner_rounds`. Practice only.
- **#14 Anonymous topper comparison** — needs explicit consent from high scorers (new consent flag) and examiner
  release; show anonymised high-scoring answers per question after results are published; pseudonymize. Privacy first.
- **#15 Examiner consistency monitoring** — compare marks given early vs late in grading order (audit log
  `answer_graded` timestamps) on matched/similar answers (reuse rechecking similarity). Signals only.
- **#16 University dashboard / #18 Department benchmarking / #27 Exam command centre** — admin-only views; there is no
  department/campus model yet: ask the owner before adding one. Aggregate only, sandbox excluded.
- **#20 Financial impact dashboard** — admin enters real inputs (paper cost, printing, hours); compute savings; label
  every number as an estimate from their inputs. Never invent stats.
- **#21 Exam scheduling optimisation** — suggest slots minimising candidate clashes (enrolments overlap) and room load;
  suggestions only.
- **#22 Accreditation course folder / #23 CLO-to-PLO mapping / #24 Accreditation readiness** — build on course pages
  (`outcomes`, CLO report), past papers, rubrics, graded samples; export via existing report/PDF tooling
  (`@react-pdf/renderer`, `reports.tsx`).
- **#25 Digital paper approval** — exam state gains moderator/HOD approval steps before publish; new roles may be needed
  — ask the owner first; audit every step.
- **#26 Independent double marking** — second examiner marks blind; differences over a threshold go to a third reviewer;
  final mark still only via `gradeAnswerIn` by the deciding examiner.
- **#28 Question reuse monitoring** — warn when a question (or near-duplicate) was used in previous terms' exams
  (`questionsInUse`, similarity). Warning only.
- **#29 Missing answer sheet detector** — track physical booklets (scan/enter booklet ids per candidate per exam);
  detect missing/duplicate/misplaced. New table.

---

## 12. Problems we hit and how we fixed them (learn from these)

| Problem | Cause | Fix / rule |
|---|---|---|
| HTTP test passed alone, failed in the full suite | Test mutated a shared seeded exam; Vitest reorders files | Own fixtures; never mutate shared demo data (§8) |
| Another file started failing (`"Test — …"` titles) | Seeding the copilot demo created a titled exam another test counts | Seed for `examiner2`, rename immediately |
| `undefined` arg still sent a file | Default parameters | Use `null` |
| Full suite timeout | Dev server running during `pnpm test` | Stop dev servers first |
| Rechecking listed 160+ pairs for 30 answers | Pairwise output; union-find chained loosely similar answers | Seed-based groups, each answer joins the first group whose seed it matches |
| Out-of-syllabus flagged every "Algebra" question | Exact-word matching | `sameRoot`: shorter word ≥5 letters, longer starts with it, ≤3 extra letters |
| Simple English classed as Roman Urdu | Word list contained English words (is, in, to, me…) | Remove English-ambiguous words from language lists |
| Set used where array expected | `Set` has no `.length` | Spread to array |
| `answers: []` typed as `never[]` | TS inference | Annotate the type |
| React lint: setState in effect / used before declared | React 19 rules | Lazy initializer; ref for timer callbacks |
| Mock exam overshot the paper's marks | Weak-topic weight dominated | Weight "same marks" higher than "same topic" |
| Vercel preview "Resource provisioning failed" | Neon free branch limit full | Close/merge PRs, delete stale preview branches |
| Production health "degraded" | Migrations not applied to prod | Run production migration workflow before merging migration PRs |
| Stacked branches conflicted after squash merges | Squash rewrites history | Branch every feature off `main` |

---

## 13. Your checklist for every task (copy it into your PR)

- [ ] Read PRD §4, §8, the relevant §24 section and this file's §3.
- [ ] Opened the closest existing feature files and matched their shape.
- [ ] Contract with `.strict()` and bounds (if there is input).
- [ ] Service: doc comment; ownership/membership check first; transaction; `fail()` codes; audit; DTOs; no answer keys to
      candidates; marks only via `gradeAnswerIn`; sandbox excluded; missing-table → 503 / `ready: false`.
- [ ] Route through `route()` only; correct roles; thin.
- [ ] UI panel in `workspaces/`, `useResource`/`useAction`/`request`, all async states, accessible, no Tailwind in the app,
      styles in `portal-base.css` with `:where(.portal-root)`, tokens only, no emoji, kind copy, states what it won't do.
- [ ] Unit tests for pure logic; HTTP test for ownership, membership, validation, happy path, no key leak.
- [ ] `pnpm lint && pnpm typecheck && pnpm test` all green (0 lint errors; one existing `<img>` warning in
      `candidate.tsx` is known).
- [ ] Looked at the UI in a browser on seeded data (for UI work).
- [ ] No new dependencies, no `.env*`, no migrations unless needed (and noted in the PR if added).
- [ ] PR description says what was **not** verified.

---

## 14. Good example files to copy from

| You are building… | Copy the shape of |
|---|---|
| Read-only examiner analysis panel | `src/server/syllabus-check.ts` + `src/components/workspaces/syllabus-check.tsx` |
| Suggestion the teacher approves (changes marks) | `src/server/rechecking.ts` + `rechecking.tsx`; `corrections.ts` |
| AI suggestion with drafts and approval | `src/server/grading-copilot.ts` + `grading-copilot.tsx` |
| Candidate course feature | `src/server/courses.ts` (`coursePractice`) + `course-practice.tsx` |
| New table + migration + 503 fallback | `follow-through.ts` (migration 0017) |
| HTTP test fixture | `src/server/tests/http/courses.test.ts`, `copilot.test.ts` |
| Unit tests of pure logic | `src/server/tests/rechecking.test.ts`, `syllabus-check.test.ts` |

---

## 15. Things other agents tend to do that we do NOT do

- Adding shadcn/ui components, Tailwind utility soup, or inline styles inside the signed-in app.
- `fetch` inside `useEffect`, React Query, SWR, Zustand, Redux, server actions, `"use server"` files.
- `NextResponse.json` and try/catch in route files; returning raw DB rows; leaking error details.
- Validating with hand-written `if` checks instead of a Zod contract.
- Computing marks or deadlines on the client; trusting client-sent scores.
- Auto-applying AI results; numeric "cheating risk" scores; red alarm UI for monitoring signals.
- Renaming or moving existing files "for clarity"; reformatting files you didn't need to touch.
- Large refactors bundled with a feature. One concern per PR.
- Emoji icons, generic gradients, grey illustrations, cheerful copy at a low score.
- Mocking the database in HTTP tests (we test against real Postgres via PGlite).
- Disabling a lint rule or a test to get CI green.

When unsure: find how an existing feature already does it, and do that.
