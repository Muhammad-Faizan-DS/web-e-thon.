<div align="center">

# Fairmark

### Online exams where the server owns the clock, the questions and the marks.

A dropped connection costs no one a mark, every randomized paper is equally difficult,<br/>and every integrity flag is reviewed by a person — never by a machine.

[![Next.js](https://img.shields.io/badge/Next.js-16-000000?logo=nextdotjs&logoColor=white)](https://nextjs.org/)
[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-Drizzle-4169E1?logo=postgresql&logoColor=white)](https://orm.drizzle.team/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-4-06B6D4?logo=tailwindcss&logoColor=white)](https://tailwindcss.com/)
[![Vitest](https://img.shields.io/badge/tested_with-Vitest-6E9F18?logo=vitest&logoColor=white)](https://vitest.dev/)
[![Deploy on Vercel](https://img.shields.io/badge/deploy-Vercel-000000?logo=vercel&logoColor=white)](#-deployment)

<br/>

<img src="docs/screenshots/homepage.png" alt="Fairmark homepage" width="900"/>

<br/>

**[Features](#-features)** · **[Screenshots](#-screenshots)** · **[Quick start](#-quick-start)** · **[Architecture](#-architecture)** · **[Demo guide](DEMO.md)** · **[Product spec](PRD.md)** · **[Design system](DESIGN.md)**

</div>

---

> [!NOTE]
> Fairmark (codename **SecureExam**) was built for **Technoverse 5.0 · Web-e-Thon** at COMSATS Lahore. [PRD.md](PRD.md) is the single source of truth for requirements, business rules (`BR-xx`) and test cases (`Txx`).

## 📑 Table of contents

- [Why Fairmark](#-why-fairmark)
- [Features](#-features)
- [Screenshots](#-screenshots)
- [Innovation challenges](#-innovation-challenges)
- [Tech stack](#-tech-stack)
- [Architecture](#-architecture)
- [Quick start](#-quick-start)
- [Environment variables](#-environment-variables)
- [Demo accounts and seed data](#-demo-accounts-and-seed-data)
- [Project structure](#-project-structure)
- [Scripts](#-scripts)
- [Testing](#-testing)
- [Deployment](#-deployment)
- [API overview](#-api-overview)
- [Requirement ambiguities we resolved](#-requirement-ambiguities-we-resolved)
- [Known limitations](#-known-limitations)
- [Contributing](#-contributing)
- [Documentation](#-documentation)

## 💡 Why Fairmark

Most online exam tools trust the browser: the timer, the question order and often the answer key live on the candidate's machine. Fairmark flips that.

| Principle | What it means in practice |
| --- | --- |
| **The server is the source of truth** | Time, questions, answers, marks and permissions are decided in `src/server/**`. The browser is a display and a sensor. Answer keys never reach a candidate. |
| **Resilient by default** | Answers queue in IndexedDB and sync when the connection returns. Refreshing, switching desktops or losing Wi-Fi never loses work or time. |
| **Fair randomization** | Every candidate gets a different paper, drawn from a blueprint so each paper has the same difficulty. |
| **Humans decide integrity** | Browser signals become correlated incidents for an examiner to review. No cheating scores, no automatic deductions. |
| **Privacy first** | Optional camera checks run on the candidate's device. No video leaves the browser and there is no face recognition. |

## ✨ Features

<table>
<tr>
<td width="33%" valign="top">

### 🛡️ Administrator
- Institution-controlled accounts (no public sign-up)
- Roles, deactivation and class sections
- Oversight of every exam
- Activation keys for any exam: copy, print or regenerate (no email needed)
- Demo mode: one-click test exams for every candidate scenario
- Public 3-minute demo at `/demo` (no account): one fictional exam through candidate, viva, examiner and student views, plus **Compare two answers** (`/demo/compare`), English and Roman Urdu answers marked independently; every result labelled Auto-marked, Demo replay or Live AI
- Approve or reject re-attempt requests
- Disputes inbox
- Full audit log

</td>
<td width="33%" valign="top">

### 📝 Examiner
- Exam wizard with type presets (Practice, Quiz, Assignment, Midterm, Final)
- Sections, blueprints and per-exam question authoring
- Question checker: shows when an AI-written bank gives answers away (longest option, echoed words, repeated templates)
- Generate with AI (optional, free Groq API): from a topic or from your slides, PDFs and Word notes; each question shows the slide or page it came from, and you keep only the ones you tick
- Bulk import: CSV, JSON, Moodle XML, GIFT, plain text or ZIP, with row-level preview
- Invite candidates by class section or individually; personal activation keys
- Live monitor with command panel, announcements and read receipts
- Grading, regrading, item analytics and collusion hints
- Grading copilot: marking criteria per written question, and AI marking suggestions with quoted evidence that you edit and approve (opt-in per exam, names removed first; a demo replay works without a key), with an agreement dashboard in Analytics (approved unchanged vs edited, average difference, referrals)
- Course hub: a page per course with its syllabus, learning outcomes and weekly plan with linked materials, and past papers released after results are published (answers and marking criteria only when the examiner includes them), and self-paced practice from the papers released with answers, and a course gradebook (examiner: every student and exam, CSV; student: their own published marks), and a CLO report (attainment per course learning outcome, by topic or tag)
- Typed viva: after submitting, candidates answer one or two short follow-up questions about their own written answer; you read the transcript beside the answer and keep a viva note apart from the mark (opt-in per exam; prepared questions work without a key)
- Exam Studio: upload a lecture, get page-cited drafts with marking criteria, a checker and a separate AI critic, a coverage gap, then edit and approve each into the exam (a sample lecture replays without a key)
- Learning coach: on a published result, candidates press Explain this mark for a lost mark or criterion (from their marks, your approved feedback and the lecture passage, never the key) and Try another question for fresh practice with targeted feedback (opt-in per exam; works from the marked result without a key)
- Integrity briefing and class insights: a neutral, event-cited summary of an attempt's log (possibilities clearly labelled; no ruling), and counted class misconceptions with anonymous examples and a drafted ten-minute recap and exercise (each works without a key)

</td>
<td width="33%" valign="top">

### 🎓 Candidate
- Dashboard of available, upcoming and completed exams
- Full-screen exam workspace with a server-driven timer
- "Saved ✓ / Offline · n queued" connection chip
- Lock answers, ask the examiner for help, scratchpad
- Custom workspace: font size, theme, layout
- Results with PDF download and QR verification

</td>
</tr>
</table>

**Also included**

- 📶 **Network-aware UI** — save status chip, offline queue and a clear banner if saving fails for more than 30 s.
- 📄 **Verifiable PDF reports** — signed with an HMAC; the QR code opens the public `/verify/[code]` page.
- 🧪 **Sandbox mode** — examiners try their own exam without the attempt being recorded or counted in analytics.
- 📊 **Question analytics** — facility and discrimination per item, with flags for suspicious answer keys.
- 🔔 **Notifications** — in-app bell for invites, results, requests and announcements.
- 🎨 **A joyful, accessible design** — warm paper theme, emerald brand, light and dark modes, WCAG AA contrast and reduced-motion support.

## 📸 Screenshots

<table>
<tr>
<td width="50%"><img src="docs/screenshots/live-monitor.png" alt="Examiner live monitor"/><p align="center"><b>Live monitor</b> — every candidate's progress, time left and alerts on one screen</p></td>
<td width="50%"><img src="docs/screenshots/exam-workspace.png" alt="Candidate exam workspace"/><p align="center"><b>Exam workspace</b> — server timer, save status, watermark and question navigator</p></td>
</tr>
<tr>
<td><img src="docs/screenshots/analytics.png" alt="Exam analytics"/><p align="center"><b>Analytics</b> — score distribution and item analysis</p></td>
<td><img src="docs/screenshots/results.png" alt="Candidate results"/><p align="center"><b>Results</b> — friendly feedback, PDF report and QR verification</p></td>
</tr>
<tr>
<td><img src="docs/screenshots/examiner-dashboard.png" alt="Examiner dashboard"/><p align="center"><b>Examiner dashboard</b></p></td>
<td><img src="docs/screenshots/candidate-dashboard.png" alt="Candidate dashboard"/><p align="center"><b>Candidate dashboard</b></p></td>
</tr>
<tr>
<td><img src="docs/screenshots/exam-builder.png" alt="Exam builder questions tab"/><p align="center"><b>Exam builder</b> — sections and questions</p></td>
<td><img src="docs/screenshots/admin-dashboard.png" alt="Administrator dashboard"/><p align="center"><b>Administrator dashboard</b></p></td>
</tr>
<tr>
<td colspan="2" align="center"><img src="docs/screenshots/sign-in.png" alt="Sign-in page" width="70%"/><p align="center"><b>Sign-in</b></p></td>
</tr>
</table>

<sub>Screenshots use the fictional seed data from <code>pnpm db:seed</code>.</sub>

## 🏆 Innovation challenges

| Challenge | How Fairmark answers it |
| --- | --- |
| **5.3 Failure-resilient** *(primary)* | Server-owned deadline, IndexedDB pending-save queue with per-question sequence numbers, heartbeat every 15 s, server-measured gaps, examiner-granted capped time credit, session takeover on another desktop, lazy finalization and idempotent submit. A candidate can never grant themselves time. |
| **5.2 Fairness of randomized papers** *(secondary)* | Exams define a blueprint (count per topic × difficulty). Each paper draws randomly *within* each cell, seeded by the candidate's activation key: same key, same paper; different keys, different but equally difficult papers. |
| **5.1 Integrity in the AI era** | An explainable integrity engine: fullscreen, visibility, focus, paste and optional camera signals are correlated (with developer tools, print, side-panel, large-insert and second-screen signals) into incidents with a priority and the question they happened on. An examiner marks each one *Cleared* or *Confirmed*. |

## 🧰 Tech stack

| Layer | Choice | Why |
| --- | --- | --- |
| Framework | **Next.js 16** (App Router) + **React 19** + **TypeScript** | One deployable for UI and API; server code keeps answer keys off the client; types shared end to end |
| Database | **PostgreSQL** (Neon in production, PGlite locally) | Foreign keys, unique constraints, transactions and row locks are exactly what exam state needs |
| ORM | **Drizzle ORM** + drizzle-kit | Close to SQL, fully typed, plain SQL migrations |
| Auth | **Auth.js** credentials + bcrypt | No paid identity provider; httpOnly session cookies; role re-read on every request |
| Validation | **Zod** contracts in `src/lib/contracts` | The same rules validate forms and API requests |
| UI | **Tailwind CSS 4**, Radix primitives, lucide icons, Motion | Accessible building blocks with a custom design system |
| Offline queue | **idb-keyval** (IndexedDB) | Durable pending saves across refreshes and outages |
| PDF and QR | **@react-pdf/renderer**, **qrcode** | Server-side reports, no paid service |
| AI questions and marking | **Groq** free API (optional), **unpdf**, **yauzl** | Topic or slide/PDF/Word text to draft questions; rubric-based marking suggestions; off without a key |
| Imports | **papaparse**, **fast-xml-parser** + custom GIFT parser | CSV, JSON, Moodle XML and GIFT |
| Camera *(optional)* | **@mediapipe/tasks-vision** BlazeFace, self-hosted | Runs on the device; no video upload |
| Tests | **Vitest** | Unit tests and an HTTP integration suite against in-memory PostgreSQL |
| Hosting | **Vercel** + **Neon** | Free tiers, preview deploys per pull request |

Deliberately **not** used: a separate backend service, Redis, WebSockets (polling works on serverless), Safe Exam Browser, screen sharing, audio monitoring, biometrics or paid AI APIs.

## 🏗️ Architecture

```mermaid
flowchart LR
  subgraph Client["Browser — untrusted display and sensor"]
    UI[Homepage, sign-in and role workspaces]
    WS[Exam workspace]
    DET[Integrity detectors<br/>fullscreen · visibility · focus · paste · camera]
    Q[(IndexedDB<br/>pending-save queue)]
  end
  subgraph Server["Next.js server — source of truth"]
    AUTH[Auth.js + role and ownership checks]
    API[API route handlers]
    ENG[Attempt engine<br/>timer · state machine · reveal · open limit]
    GR[Grading]
    INT[Integrity engine<br/>event correlation · incidents]
    AN[Analytics<br/>item stats · fairness · collusion]
    PDF[PDF + QR signer]
  end
  DB[(PostgreSQL)]
  UI --> AUTH --> API
  WS --> Q --> API
  DET --> API
  API --> ENG & GR & INT & AN & PDF
  ENG & GR & INT & AN & PDF --> DB
```

**Trust rule:** every client signal is untrusted evidence. Every rule that matters — time, eligibility, ownership, locks, limits, submissions and grading — is enforced on the server. Hidden buttons are only a convenience.

<details>
<summary><b>Attempt lifecycle</b></summary>

```mermaid
stateDiagram-v2
  [*] --> NotStarted
  NotStarted --> InProgress: valid key, inside window
  InProgress --> InProgress: save · heartbeat · takeover
  InProgress --> Submitted: candidate submits
  InProgress --> Submitted: deadline passes (lazy finalize)
  InProgress --> Voided: strict-mode violation
  Voided --> [*]: re-attempt request → examiner → admin
  Submitted --> Graded
  Graded --> Published
  Published --> [*]
```

The deadline is `min(start + duration, window end)`, computed and stored on the server. See [PRD §6](PRD.md#6-state-machines) for every state machine.

</details>

<details>
<summary><b>Roles and permissions</b></summary>

| Capability | Admin | Examiner | Candidate |
| --- | :-: | :-: | :-: |
| Manage users and roles | ✅ | ❌ | ❌ |
| Create, configure and publish exams | view all | ✅ own | ❌ |
| Invite candidates | ❌ | ✅ own | ❌ |
| Show, copy, print, regenerate activation keys | ✅ any exam | ✅ own | ❌ |
| Live monitoring, announcements, time credit | view | ✅ own | ❌ |
| Review incidents | ✅ | ✅ | ❌ |
| Re-attempt requests | **approve / reject** | note and forward | created automatically |
| Grade and publish results | ❌ | ✅ own | ❌ |
| Take exams | ❌ | sandbox only | ✅ when invited |
| View results | all | own exams | own, once published |
| Audit log | ✅ | own exams | ❌ |

</details>

## 🚀 Quick start

**Prerequisites:** Node.js **22.20+** and pnpm **11.25** (pinned in [package.json](package.json); `npx pnpm@11.25.0` works without a global install).

```bash
git clone https://github.com/Muhammad-Faizan-DS/web-e-thon. fairmark
cd fairmark
pnpm install --frozen-lockfile
```

**1. Start a development database.** For a throwaway one, run this in its own terminal. It starts PGlite (Postgres compiled to WebAssembly) on `127.0.0.1:54329`, and Ctrl+C stops it:

```bash
pnpm db:dev
```

The data is kept in memory and lost when it stops. To keep it between runs, add `--data-dir .pglite` (that folder is git-ignored). `--port` and `--host` change where it listens.

A local PostgreSQL server or a dedicated Neon database works too.

**2. Configure the environment.** Copy [.env.example](.env.example) to `.env.local` and fill it in (see [Environment variables](#-environment-variables)). For the PGlite database above:

```bash
DATABASE_URL=postgresql://test:test@127.0.0.1:54329/postgres
```

Generate each secret with:

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

**3. Migrate, seed and run.**

```bash
pnpm db:migrate
```

```bash
pnpm db:seed
```

```bash
pnpm dev
```

Open <http://localhost:3000> and sign in with one of the [demo accounts](#-demo-accounts-and-seed-data). The seed prints a one-time activation key for the candidate's live exam.

> [!TIP]
> Camera-checked exams only: run `pnpm vision:setup` before building or serving. It copies the MediaPipe WebAssembly files and downloads the pinned BlazeFace model so detection runs on the device. `pnpm build` does this for you.

## 🔐 Environment variables

| Variable | Required | Description |
| --- | :-: | --- |
| `DATABASE_URL` | ✅ | PostgreSQL connection string (Neon pooled URL in production). |
| `AUTH_SECRET` | ✅ | Signs sessions, activation keys and report verification codes. Keep it identical everywhere the app and seed run. |
| `CRON_SECRET` | ✅ | Authorizes the optional expiry sweeper `/api/cron/finalize`. |
| `AUTH_URL` | | Pins one public origin for report links; otherwise the request host is used. |
| `SEED_PASSWORD` | seed only | Password given to every demo account (12–72 characters). |
| `SHOW_DEMO_ACCOUNTS` | | `1` turns on demo mode on a deployment (always on in development): demo shortcuts on `/login` and the admin's **Create test exams** and **Delete test exams** buttons. |
| `GROQ_API_KEY` | | Turns on **Generate with AI** and live AI marking suggestions (each exam opts in) for examiners. A free key from console.groq.com; no billing needed. Leave unset to hide the feature. |
| `GROQ_MODEL` | | Overrides the Groq model (default `openai/gpt-oss-120b`). If Groq retires the model, the server switches to another available one and logs it. |
| `DEMO_PASSWORD` | | When set, the shortcuts also fill this password. Public demos only — leave unset for a real institution. |

> [!WARNING]
> Never commit `.env*` files. `.env.example` holds names only.

## 👥 Demo accounts and seed data

| Role | Email | Password |
| --- | --- | --- |
| Administrator | `admin@example.test` | your `SEED_PASSWORD` |
| Examiner | `examiner@example.test` | your `SEED_PASSWORD` |
| Candidate | `candidate@example.test` | your `SEED_PASSWORD` |

`pnpm db:seed` creates an administrator, two examiners, 40 fictional candidates, 60 questions, and completed, live, upcoming and practice exams — including a question with a deliberately wrong answer key and a colluding pair so the analytics have something to find. It refuses to run with `NODE_ENV=production`.

**Test every scenario.** To try each candidate path as `candidate@example.test`, add one exam per scenario with a key for each. The easy way: sign in as the admin, open **Activation keys** and press **Create test exams** (shown in demo mode: always in development, and on a deployment with `SHOW_DEMO_ACCOUNTS=1`). The table lists every exam, its key and what to try. **Delete test exams** (same page) removes them again with their attempts, keys and incidents; exams made by hand are never touched. From a terminal, creating them is:

```bash
pnpm db:seed:scenarios
```

| Scenario | What to try |
| --- | --- |
| Practice (instant result) | No key; submit and see your score at once |
| Standard / Review / Strict mode | Leave fullscreen: only logged / explanation pause / attempt voided |
| Free navigation · Lock each answer (limit 1) | All questions open at once · must lock before moving on |
| Multi-select ×3 | All-or-nothing, partial credit, and wrong picks cancelling correct ones |
| Written answers · Two sections | Hand-graded answers · section headers for MCQ + written |
| 3-minute timer · Closing soon | Auto-submit at zero · a late start gets less time |
| Extra time (1.5×) · Paste allowed | Candidate accommodations |
| Starts tomorrow · Missed | The Upcoming and Completed buckets |
| Camera: Quiz, Midterm (strict), Final, Practice, Exception granted | Camera warnings, strict camera exam, no-key camera, and a candidate excused from the camera |

Run it against the same database and with the same `AUTH_SECRET` as the app (for a deployment, put both in `.env.local`). Each run revokes the previous keys and prints new ones; an exam you have already started gets a fresh copy, such as "Test — Review mode (2)". Add `--camera` to create only the camera exams.

**Need a key later?** Sign in as the admin and open **Activation keys** (`/admin/keys`): pick the exam to see, copy, print or regenerate every candidate's key. No email set-up, no script and no local `AUTH_SECRET` needed.

For a guided 15-minute walkthrough of every role, see **[DEMO.md](DEMO.md)**.

## 🗂️ Project structure

```text
.
├── db/
│   ├── schema.ts                 # Drizzle schema: every table in one file
│   └── migrations/               # SQL migrations (generated by drizzle-kit)
├── scripts/
│   ├── dev-db.ts                 # pnpm db:dev: throwaway local Postgres (PGlite)
│   ├── seed.ts                   # demo accounts, exams and live data
│   ├── seed-scenarios.ts         # CLI for the admin's "Create test exams" (src/server/test-exams.ts)
│   ├── smoke.mjs                 # post-deploy smoke test
│   ├── vision-assets.mjs         # camera model setup (run by the build)
│   └── preview-migrate.mjs, …    # deployment helpers (see Deployment)
├── src/
│   ├── app/
│   │   ├── page.tsx              # homepage
│   │   ├── (auth)/login/         # sign-in
│   │   ├── (app)/                # signed-in area: admin, examiner, candidate
│   │   ├── api/                  # HTTP routes: thin wrappers around src/server
│   │   └── verify/[code]/        # public QR target (keep this URL stable)
│   ├── server/                   # all business rules (see the table below)
│   │   ├── dev/                  # local-dev only: the PGlite socket-server fix shared by db:dev and the tests
│   │   └── tests/                # unit tests; tests/http/ runs the whole API against one test server
│   ├── lib/contracts/            # Zod contracts shared by routes and UI
│   ├── components/
│   │   ├── landing/              # homepage sections
│   │   ├── dashboard/            # app shell, navigation, role guard
│   │   ├── workspaces/           # the signed-in screens for each role
│   │   │   └── exam/             # the exam screen's parts: clock, answer sync, integrity watch, camera, start/finish screens
│   │   └── ui/, common/, fun/    # shared UI kit, theme, stickers
│   └── hooks/exam-offline.ts     # offline answer queue (IndexedDB)
├── PRD.md                        # product requirements (source of truth)
├── DESIGN.md                     # visual system
└── DEMO.md                       # judge / demo walkthrough
```

**Where does it live?** Every API route is a few lines: `route(roles, handler)` from `src/server/http.ts` checks the session and role, parses the body with a contract, calls one server function and returns `{ data }` or `{ error: { code, message } }`. The rules are in these files:

| Area | Server | Screen |
| --- | --- | --- |
| Sign-in, sessions, roles, brute-force lock | `auth.ts`, `login-throttle.ts` | `app/(auth)/login` |
| Accounts, CSV import, audit log | `admin.ts`, `accounts.ts` | `workspaces/administrator.tsx` |
| Exams: create, edit, find | `exams.ts`, `exam-lookup.ts` | `workspaces/examiner.tsx` |
| Privacy and Terms pages | (static) | `app/privacy`, `app/terms`, `components/legal/legal-page.tsx` |
| Publishing and its checklist | `publishing.ts` | `workspaces/examiner.tsx` |
| Question checker (answer giveaways, look-alikes) | `question-quality.ts` | `workspaces/question-quality.tsx` |
| AI question generator (topic or file to questions) | `question-generator.ts`, `source-material.ts` (PDF, PPTX, DOCX, TXT text), `ai-provider.ts` (Groq) | `workspaces/question-generator.tsx` |
| Rubrics and grading copilot (AI marking suggestions) | `grading-copilot.ts`, `copilot-demo.ts` (fictional demo) | `workspaces/grading-copilot.tsx` |
| Exam Studio (lecture to reviewed questions) | `exam-studio.ts`, `studio-demo.ts` (sample lecture) | `workspaces/exam-studio.tsx` |
| Typed viva (follow-up questions after submission) | `viva.ts` | `workspaces/viva.tsx`, `app/(app)/candidate/[...view]` (`/candidate/viva/:attemptId`) |
| Learning coach (explain a mark, practise) | `coach.ts`, `coach-demo.ts` | `workspaces/coach.tsx` (`/candidate/coach/:attemptId`) |
| Integrity briefing and class insights | `integrity-briefing.ts`, `class-insights.ts`, `insights-demo.ts` | `workspaces/examiner-insights.tsx` (live monitor, analytics) |
| Inviting candidates | `enrollments.ts` | `workspaces/examiner.tsx` |
| Activation keys | `keys.ts`, `paper.ts` (key maths, paper drawing) | `keys-panel.tsx` |
| Demo test exams (one per scenario) | `test-exams.ts` | `administrator.tsx` → Activation keys |
| Sections, question bank, imports | `sections.ts`, `imports.ts`, `question-archive.ts` | `exam-questions.tsx`, `question-entry.tsx` |
| Starting an attempt (key, window, deadline) | `start.ts` | `workspaces/candidate.tsx` |
| Sitting the exam: questions, saves, locks, submit | `attempts.ts` | `workspaces/workspace.tsx`, `exam/use-answer-sync.ts`, `hooks/exam-offline.ts` |
| Integrity signals, review / strict modes, camera | `integrity.ts` | `exam/use-integrity-watch.ts`, `exam/use-camera-monitor.ts`, `camera.tsx` |
| Live monitor, announcements, time credit | `monitor.ts` | `live-monitor.tsx` |
| Re-attempt requests and cooldowns | `requests.ts` | `administrator.tsx` |
| Grading, results, regrade | `grading.ts` | `exam-operations.tsx` |
| Analytics, fairness, collusion, Moodle CSV | `analytics.ts` | `exam-operations.tsx` |
| Result PDFs and QR verification | `reports.tsx` | `app/verify/[code]` |
| Disputes, notifications | `disputes.ts`, `notifications.ts` | `disputes.tsx`, `dashboard/notification-bell.tsx` |

| URL | What it is |
| --- | --- |
| `/` | Homepage |
| `/login` | Sign-in |
| `/admin/…` | Accounts, exam oversight, activation keys, re-attempt decisions, disputes, audit log |
| `/examiner/…` | Exam builder, questions and imports, candidates and keys, live monitor, grading, analytics |
| `/candidate/…` | Exams, the exam workspace, results with PDF and QR verification, settings |
| `/verify/[code]` | Public QR target printed on result PDFs |
| `/api/…` | JSON API (see [PRD §12](PRD.md#12-api-contract-dev-a-owns-dev-b-consumes)) |

Old `/portal/…` links redirect to the same page without the prefix.

## 📜 Scripts

| Command | What it does |
| --- | --- |
| `pnpm dev` | Start the development server |
| `pnpm build` | Prepare camera assets and build for production |
| `pnpm start` | Serve the production build |
| `pnpm lint` | ESLint |
| `pnpm typecheck` | TypeScript, no emit |
| `pnpm test` | Unit and HTTP integration tests (Vitest) |
| `pnpm db:dev` | Throwaway local Postgres (PGlite) on `127.0.0.1:54329`; `--data-dir .pglite` keeps the data |
| `pnpm db:generate` | Generate a migration from `db/schema.ts` |
| `pnpm db:migrate` | Apply migrations |
| `pnpm db:seed` | Load demo data (never in production) |
| `pnpm db:seed:scenarios` | Same as the admin's **Create test exams** button: one exam per scenario for `candidate@example.test`, keys printed |
| `pnpm vision:setup` | Copy MediaPipe files and download the face model |
| `pnpm smoke <url>` | Smoke-test a running deployment |

## 🧪 Testing

```bash
pnpm lint && pnpm typecheck && pnpm test
```

`pnpm test` runs the unit tests and an HTTP integration suite (`src/server/tests/http/`, one file per area: accounts, authoring, attempts, integrity, monitor, results). The suite starts one Next.js server against an in-memory PostgreSQL for all files, so no external database is needed. Run one area with `pnpm test http/integrity`.

<details>
<summary><b>Try to break it — the edge cases we handle</b></summary>

| ID | Scenario | Expected |
| --- | --- | --- |
| T01 | Candidate opens another candidate's result URL or API | 403, logged |
| T02 | Examiner opens another examiner's exam | 403 |
| T03 | Start before or after the window | Blocked with a message |
| T04 | Not invited / wrong key five times | Blocked / key locked and alert |
| T06 | Change the OS clock | No effect on the timer |
| T07 | Refresh mid-exam | Same answers, time and position |
| T08 | Close the browser, return after the deadline | Already submitted |
| T09 | Double-click submit | Exactly one submission |
| T10 | Go offline in DevTools | Queue chip, syncs on reconnect |
| T11 | Open a second tab | Takeover; the old tab becomes read-only |
| T13 | Lock, then change an answer | 409, UI shows locked |
| T16 | Look for the answer key in network payloads | Absent |
| T20 | Press Esc in strict mode | Void → request → examiner forwards → admin approves → fresh paper |
| T23 | Publish with ungraded answers or unreviewed incidents | Blocked, with counts |
| T27 | Tamper with a verification code | "Not valid" |
| T29 | Deactivate a user mid-session | Next request is 401 |

The full matrix (T01–T30) is in [PRD §14](PRD.md#14-edge-case-test-matrix-judges-will-try-these).

</details>

## ☁️ Deployment

Fairmark deploys as **one Vercel project** with a **Neon** database.

1. **Database** — create a Neon project and copy the pooled connection string. From your machine:
   ```bash
   DATABASE_URL=<neon url> pnpm db:migrate
   ```
   ```bash
   DATABASE_URL=<neon url> SEED_PASSWORD=<demo password> AUTH_SECRET=<same secret as Vercel> pnpm db:seed
   ```
2. **Environment** — in Vercel, set `DATABASE_URL`, `AUTH_SECRET` and `CRON_SECRET`; optionally `AUTH_URL`, `SHOW_DEMO_ACCOUNTS=1`, `DEMO_PASSWORD` and `GROQ_API_KEY` (for Generate with AI and AI marking suggestions).
3. **Preview databases** — previews never use the production database. The Neon integration (Storage → your database → Projects → *Update Project Connection*) has *Create Database Branch For Deployment: Preview* on, so every preview deployment gets its own copy of the database. During a preview build, `scripts/preview-migrate.mjs` applies `db/migrations` to that copy. If `PRODUCTION_DB_ENDPOINT` (the production Neon endpoint id, set for Preview only) matches the preview's database, the build fails instead. When a PR is closed or merged, the **Delete preview database branch** workflow deletes its `preview/<git branch>` copy so Neon's free branch limit never fills up. That needs the repository secret `NEON_API_KEY`, and the production branch is never deleted. **Production is never migrated automatically.** Before merging a PR that adds a migration, run it from the browser: **Actions → Run production migrations → Run workflow**, type `migrate`, then Run. The run lists pending migrations, applies them and checks the database is up to date. It needs the repository secret `PRODUCTION_DATABASE_URL`, which is the `DATABASE_URL_UNPOOLED` value for the production (`main`) Neon branch. Locally, `DATABASE_URL=<url> pnpm db:migrate` does the same.
4. **Deploy** from `main`. `vercel.json` schedules `/api/cron/finalize` daily; attempts are also finalized on every read, so nothing depends on it.
5. **Health check** — `/api/health` returns `200 {"status":"ok"}` only when the database answers, all migrations are applied and the required settings exist.
6. **Smoke test** — checks health, sign-in, role isolation, the live monitor, the publish checklist, keys, analytics and a tampered verification code, and exits non-zero on any failure:
   ```bash
   SMOKE_PASSWORD=<demo password> SMOKE_EXAMINER=examiner@example.test SMOKE_CANDIDATE=candidate@example.test pnpm smoke https://<your-app>.vercel.app
   ```
   For a protected preview deployment, also set `VERCEL_BYPASS`.

## 🔌 API overview

- **Responses** — protected JSON endpoints return `{ data }` or `{ error: { code, message, fieldErrors? } }`. Attempt endpoints also return an ISO UTC `serverNow`.
- **Auth** — `POST /api/auth/login` (JSON email and password) sets the session cookie; `GET /api/auth/me` returns the signed-in user. Role and account status are re-read on every protected request.
- **Exam sessions** — question reads require `x-exam-session-id`; mutations carry the current `sessionId`. Heartbeat accepts `{ takeover: true, deviceCheck }` to resume on another desktop, which invalidates the previous writer.
- **Answers** — saves take `{ sessionId, answers: [{ qid, response, seq }] }` with increasing per-question sequence numbers, so retries and reordering are safe.
- **Imports** — CSV (`type,topic,difficulty,text,marks,options` or `question,option_a,option_b,answer,topic,difficulty,marks`), JSON, Moodle XML, GIFT, numbered plain text, or a ZIP of those. The preview validates every row before anything is saved.
- **Contracts** — [core](src/lib/contracts/core.ts), [operations](src/lib/contracts/operations.ts), [sections](src/lib/contracts/sections.ts). [PRD §12](PRD.md#12-api-contract-dev-a-owns-dev-b-consumes) has the full route inventory and role rules.

## 🧭 Requirement ambiguities we resolved

| # | Ambiguity | Resolution |
| --- | --- | --- |
| 1 | Multi-select marking unspecified | Three configurable rules: all-or-nothing, partial, partial with negatives |
| 2 | Who sets an exam "ongoing"? | Derived from time, never set by hand |
| 3 | Window vs. duration | Deadline = `min(start + duration, window end)`, shown before starting |
| 4 | Randomization vs. fairness | Blueprint sampling per topic × difficulty |
| 5 | Monitoring is "not conclusive" | Incidents are reviewed by people; no automatic deductions |
| 6 | A browser can't be locked down | Layered prevention, detection and evidence — stated openly |
| 7 | Re-attempts unspecified | Strict-mode policy: examiner forwards, admin approves, fresh paper |
| 8 | Editing an exam after it starts | Frozen, except extending the end time |
| 9 | Offline at the deadline | Server-measured gap rule with examiner-granted, capped credit |

## ⚠️ Known limitations

We prefer to say these out loud:

- **Browser integrity signals are hints, not proof.** They can't establish identity or enforce OS-level lockdown; they inform a human reviewer.
- **Camera checks rely on the client.** A modified client that stops sending camera signals can't be detected that way.
- **Desktop only for exams.** Chrome and Edge (latest) are supported; phones and "desktop site" mode are blocked from the exam workspace.
- **Polling, not push.** The live monitor refreshes every few seconds because serverless hosting can't hold WebSockets.
- **Out of scope by design:** Safe Exam Browser, screen sharing, audio monitoring, face recognition, numeric cheating scores and LTI.

## 🤝 Contributing

1. Read [PRD.md](PRD.md) and find the section and `BR` / `T` ids for your change.
2. Branch off `main` with a short-lived feature branch.
3. Work in this order: **contract (Zod) → server logic → route → UI → test**. Contract changes ship with their server change and route in the same commit.
4. Enforce auth, role and ownership on the server for every protected route.
5. Follow [DESIGN.md](DESIGN.md) for any UI change.
6. Run `pnpm lint && pnpm typecheck && pnpm test`, then open a pull request using the [template](.github/pull_request_template.md). Use [Conventional Commits](https://www.conventionalcommits.org/).

## 📚 Documentation

| Document | Contents |
| --- | --- |
| [PRD.md](PRD.md) | Requirements, user flow, state machines, data model, business rules, API contract, test matrix |
| [DESIGN.md](DESIGN.md) | Design tokens, palette, stickers, motion and accessibility rules |
| [DEMO.md](DEMO.md) | A 15-minute guided walkthrough for each role |
| [AGENTS.md](AGENTS.md) / [CLAUDE.md](CLAUDE.md) | Instructions for AI coding agents working in this repository |

---

<div align="center">

Built for **Technoverse 5.0 · Web-e-Thon** · COMSATS Lahore

</div>
