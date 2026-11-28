# Fairmark

Fairmark (codename SecureExam) is an online exam platform where the server owns time, questions and marks. A dropped connection costs no one a mark, every randomized paper is equally difficult, and every integrity flag is reviewed by a person.

This repository is the **whole product in one Next.js app on one branch (`main`)**: the public homepage, sign-in, and the real administrator, examiner and candidate workspaces, all on the same backend and in the same design.

| URL | What it is |
| --- | --- |
| `/` | Homepage |
| `/login` | Sign-in (real accounts; demo shortcuts in development or with `SHOW_DEMO_ACCOUNTS=1`) |
| `/admin/…` | Accounts, exam oversight, re-attempt decisions, disputes, audit log |
| `/examiner/…` | Exam builder, questions and imports, candidates and keys, live monitor, grading, analytics |
| `/candidate/…` | Exams, the exam workspace, results with PDF and QR verification, settings |
| `/verify/[code]` | Public QR target printed on result PDFs (keep this URL stable) |
| `/api/…` | JSON API (see PRD §12) |

Old `/portal/…` links (bookmarks, notifications saved before the merge) redirect to the same page without the prefix.

## Code map

```
db/                      schema and migrations (Drizzle, PostgreSQL)
scripts/                 seed, smoke test, camera model setup
src/app/page.tsx         homepage            src/components/landing/    its sections
src/app/(auth)/login     sign-in
src/app/(app)/           signed-in area: admin, examiner, candidate (+ portal-base.css, portal-skin.css)
src/app/api/             HTTP routes         src/server/                services (auth, exams, attempts, grading…)
src/components/dashboard app shell, side navigation, role guard, role views
src/components/backend-preview   role workspaces (exam builder, live monitor, exam workspace…)
src/components/ui, common        shared Tailwind UI kit, logo, theme toggle
src/lib/contracts        Zod contracts shared by routes and UI
```

Design tokens live in `src/app/globals.css` (see [DESIGN.md](DESIGN.md)): calm neutrals, one emerald accent, Poppins, light and dark themes. The signed-in area uses the same tokens through `src/app/(app)/portal-skin.css`, which sits on top of the scoped structural styles in `portal-base.css`. Both are scoped to `.portal-root`, so they never affect the homepage.

## Run locally

1. Node.js 22.20 or newer. Install with the pnpm version pinned in [package.json](package.json): `pnpm install --frozen-lockfile` (or `npx pnpm@11.25.0 install --frozen-lockfile` without a global pnpm).
2. Start a development database. For a throwaway one, run this in its own terminal (fewer connections keep PGlite stable; it can still drop a request now and then under parallel load):
   ```bash
   pnpm exec pglite-server --host 127.0.0.1 --port 54329 --max-connections 20
   ```
   A local PostgreSQL server or a dedicated Neon database also works.
3. Create `.env.local` from [.env.example](.env.example). For the PGlite database above use `DATABASE_URL=postgresql://test:test@127.0.0.1:54329/postgres`. Generate secrets with `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`. Choose a `SEED_PASSWORD` (12–72 characters); set `DEMO_PASSWORD` to the same value if you want the sign-in shortcuts to fill it.
4. `pnpm db:migrate`, `pnpm db:seed`, `pnpm dev`, then open `http://localhost:3000`. Demo accounts: `admin@example.test`, `examiner@example.test`, `candidate@example.test` with your seed password. The seed prints a one-time activation key for the candidate's live exam.
5. Camera-checked exams only: run `pnpm vision:setup` before building or serving. It copies the MediaPipe WebAssembly and downloads the pinned BlazeFace model so detection runs on the device.

The seed creates an administrator, two examiners, 40 fictional candidates, 60 questions, and completed, live, upcoming and practice exams. It refuses to run with `NODE_ENV=production`.

## Deploy (one Vercel project)

1. **Database:** create a Neon project and copy the pooled connection string. From your machine: `DATABASE_URL=<neon url> pnpm db:migrate`, then `DATABASE_URL=<neon url> SEED_PASSWORD=<demo password> AUTH_SECRET=<same secret as Vercel> pnpm db:seed`.
2. **Vercel → Environment Variables:** `DATABASE_URL`, `AUTH_SECRET`, `CRON_SECRET`; optionally `AUTH_URL` (to pin one origin), `SHOW_DEMO_ACCOUNTS=1` (demo shortcuts on the homepage and sign-in) and `DEMO_PASSWORD` (shortcuts also fill the password; only for a public demo).
3. **Deploy** from `main`. `vercel.json` schedules the expiry sweeper `/api/cron/finalize` daily; attempts are also finalized on every read, so nothing depends on it.
4. **Check:** `/api/health` returns `200 {"status":"ok"}` only when the database answers, all migrations are applied and the required settings exist.
5. **Smoke test** from your machine: `SMOKE_PASSWORD=<demo password> SMOKE_EXAMINER=examiner@example.test SMOKE_CANDIDATE=candidate@example.test pnpm smoke https://<your-app>.vercel.app`. It checks health, sign-in, role isolation, the live monitor, checklist, keys, analytics and a tampered verification code, and exits non-zero on any failure. For a protected preview, also set `VERCEL_BYPASS`.

## API notes

- Protected JSON endpoints return `{ data }` or `{ error: { code, message, fieldErrors? } }`. Attempt endpoints also return ISO UTC `serverNow`.
- Sign-in is Auth.js credentials. `POST /api/auth/login` (JSON email + password) sets the session cookie and returns the user; `GET /api/auth/me` returns the signed-in user. The server re-reads the role and account status on every protected request.
- Question reads require `x-exam-session-id`. Exam mutations carry the current `sessionId`. Heartbeat accepts `{ takeover: true, deviceCheck }` to resume on another desktop; a takeover invalidates the previous writer.
- Answer saves take `{ sessionId, answers: [{ qid, response, seq }] }` with increasing per-question sequences.
- Question imports: CSV (`type,topic,difficulty,text,marks,options` or `question,option_a,option_b,answer,topic,difficulty,marks`), JSON, Moodle XML, GIFT, numbered plain text, or a ZIP of those. Preview validates every row before committing.
- Contracts: [core](src/lib/contracts/core.ts), [operations](src/lib/contracts/operations.ts), [sections](src/lib/contracts/sections.ts). The [PRD](PRD.md) has the full route inventory and role rules.

## Checks

`pnpm lint`, `pnpm typecheck`, `pnpm test` (unit tests plus an HTTP integration suite that runs Next.js against an isolated in-memory PostgreSQL) and `pnpm build`.

```mermaid
flowchart LR
  Browser --> Pages[Homepage, sign-in and role workspaces]
  Browser --> Queue[(IndexedDB answer queue)]
  Pages --> Routes[Next.js API routes]
  Routes --> Auth[Auth.js and current account role]
  Routes --> Services[Exam, attempt, review, grading and analytics services]
  Services --> DB[(PostgreSQL with Drizzle)]
  Services --> PDF[PDF and QR verification]
```

Browser integrity signals are hints for human review; they never establish identity or OS-level lockdown, and nothing changes marks automatically. See [DEMO.md](DEMO.md) for a guided walkthrough.
