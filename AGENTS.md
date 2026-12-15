# AGENTS.md — instructions for AI coding agents (Fairmark, codename SecureExam)

**Read `PRD.md` before any task. It is the single source of truth.** The official problem statement overrides it; nothing else does.

**Then read `docs/HANDBOOK.md` in full.** It is the engineering handbook: how features are built here layer by layer, the house code and UI style, testing, migrations, AI rules, multi-agent git rules, past problems and their fixes, and the definition of done. Check `docs/QA-FINDINGS.md` before changing an area.

## Hard rules
- One repository, one long-lived branch: `main`. Never force-push `main`.
- Every protected route/action enforces auth + role + ownership on the SERVER (PRD §4, BR-01).
- Server owns time, questions, answers, marks. Never send answer keys to candidate responses (BR-05).
- No paid APIs, no services needing billing. No numeric cheating scores. No automatic deductions.
- Never commit `.env*`. Never run destructive commands against production DB.

## Where things live
- **Backend:** `db/**` (schema, migrations), `src/server/**` (services), `src/app/api/**` (HTTP routes), `src/lib/contracts/**` (Zod contracts), `scripts/seed.ts`.
- **Public pages:** `src/app/page.tsx` + `src/components/landing/**` (homepage), `src/app/(auth)/login` (sign-in), `src/app/verify/[code]` (QR target, keep the URL).
- **Signed-in app:** `src/app/(app)/{admin,examiner,candidate}` (role pages), `src/components/dashboard/**` (shell, nav, guard, role views), `src/components/workspaces/**` (role workspaces), `src/hooks/**`.
- **Design:** tokens in `src/app/globals.css` (see DESIGN.md); the signed-in skin is `src/app/(app)/portal-skin.css` on top of the scoped structural `portal-base.css`. The signed-in app uses plain HTML with the portal CSS classes (no Tailwind utilities); the Tailwind UI kit `src/components/ui/**` is for public pages only (handbook §10).
- Contract changes go with their server change and route in the same commit.

## Working pattern
1. Find the PRD section + BR/T ids for the task.
2. Contract (Zod) → server logic → route → UI → test.
3. Run `pnpm lint && pnpm typecheck && pnpm test` before opening a PR.
4. Short-lived feature branches off `main`, conventional commits, merge back into `main`.

## UI rules
Follow DESIGN.md: emerald leads with the joy palette (sun, coral, sky, pink, lilac) as colour fields, warm paper light theme, custom stickers instead of emoji, celebration only at reward moments. Every async state handled, keyboard + aria-live in the exam workspace, WCAG AA contrast, reduced motion respected.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
