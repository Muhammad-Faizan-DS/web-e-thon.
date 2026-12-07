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

**[Features](#-features)** · **[Quick start](#-quick-start)** · **[Architecture](#-architecture)** · **[Demo guide](DEMO.md)** · **[Product spec](PRD.md)** · **[Design system](DESIGN.md)**

</div>

---

> [!NOTE]
> Fairmark (codename **SecureExam**) was built for **Technoverse 5.0 · Web-e-Thon** at COMSATS Lahore. [PRD.md](PRD.md) is the single source of truth for requirements, business rules (`BR-xx`) and test cases (`Txx`).

## 📑 Table of contents

- [Why Fairmark](#-why-fairmark)
- [Features](#-features)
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
- Approve or reject re-attempt requests
- Disputes inbox
- Full audit log

</td>
<td width="33%" valign="top">

### 📝 Examiner
- Exam wizard with type presets (Practice, Quiz, Assignment, Midterm, Final)
- Sections, blueprints and per-exam question authoring
- Bulk import: CSV, JSON, Moodle XML, GIFT, plain text or ZIP, with row-level preview
- Invite candidates by class section or individually; personal activation keys
- Live monitor with command panel, announcements and read receipts
- Grading, regrading, item analytics and collusion hints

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

## 🏆 Innovation challenges

| Challenge | How Fairmark answers it |
| --- | --- |
| **5.3 Failure-resilient** *(primary)* | Server-owned deadline, IndexedDB pending-save queue with per-question sequence numbers, heartbeat every 15 s, server-measured gaps, examiner-granted capped time credit, session takeover on another desktop, lazy finalization and idempotent submit. A candidate can never grant themselves time. |
| **5.2 Fairness of randomized papers** *(secondary)* | Exams define a blueprint (count per topic × difficulty). Each paper draws randomly *within* each cell, seeded by the candidate's activation key: same key, same paper; different keys, different but equally difficult papers. |
| **5.1 Integrity in the AI era** | An explainable integrity engine: fullscreen, visibility, focus, paste and optional camera signals are correlated into incidents with a priority and the question they happened on. An examiner marks each one *Cleared* or *Confirmed*. |
