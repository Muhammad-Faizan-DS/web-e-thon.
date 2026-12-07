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
