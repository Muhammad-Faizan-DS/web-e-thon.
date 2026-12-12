/**
 * Adds one test exam per scenario for candidate@example.test and prints a fresh activation key for each, so every
 * candidate path can be tried by hand: camera and no camera, each integrity mode, open limits, multi-select marking,
 * written answers, sections, timers running out, late starts, extra time, paste allowed and the dashboard buckets.
 *
 * Safe to run more than once: every run revokes the candidate's previous keys and issues new ones. An exam the
 * candidate has not started yet is reused and its window reset; once they have an attempt on it, the next run adds
 * a fresh copy such as "Test — Practice (2)", because each exam allows one attempt.
 * Keys depend on AUTH_SECRET, so run it with the same AUTH_SECRET as the app (README → Demo accounts).
 */
import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { activationKeys, attempts, enrollments, examQuestions, examSections, exams, questions, users } from "../db/schema";
import { settings, type BlueprintCell, type ExamSettings, type ExamType } from "../src/lib/contracts/core";
import { database } from "../src/server/database";
import { activationKeyFor, displayKey, hashKey } from "../src/server/paper";

const candidateEmail = "candidate@example.test";
const examinerEmail = "examiner@example.test";
const course = "MATH-101";
const minute = 60_000;
const day = 1_440 * minute;

type Question = typeof questions.$inferSelect;
type Pick = (question: Question) => boolean;
type Plan = {
  title: string;
  /** Printed next to the key: what to try with this exam. */
  test: string;
  examType: ExamType;
  durationMin: number;
  settings: Partial<ExamSettings>;
  /** Draws a paper per candidate from these cells. Without it, every picked question is on the paper. */
  blueprint?: BlueprintCell[];
  pick?: { filter: Pick; limit: number };
  sections?: Array<{ title: string; instructions: string; filter: Pick; limit: number }>;
  /** Window relative to now. Default: open from a minute ago for 14 days. */
  window?: { start: number; end: number };
  enrollment?: { timeMultiplier?: number; allowPaste?: boolean; cameraException?: boolean };
};

const single = (difficulty: number): Pick => (q) => q.type === "single" && q.difficulty === difficulty;
const of = (type: Question["type"], difficulty?: number): Pick => (q) => q.type === type && (difficulty === undefined || q.difficulty === difficulty);
const mixed: BlueprintCell[] = [{ topic: "Arithmetic", difficulty: 1, count: 2 }, { topic: "Algebra", difficulty: 1, count: 2 }];
const spread: BlueprintCell[] = [{ topic: "Arithmetic", difficulty: 2, count: 1 }, { topic: "Algebra", difficulty: 2, count: 1 },
  { topic: "Data literacy", difficulty: 2, count: 1 }, { topic: "Logic", difficulty: 2, count: 1 }];

const plans: Plan[] = [
  // ── Without camera ──────────────────────────────────────────────────────────────────────────────────────────────
  { title: "Test — Practice (instant result)", examType: "practice", durationMin: 10, test: "No key needed. Submit and see your score at once.",
    settings: { integrityMode: "standard", openLimit: null, sequentialReveal: false }, pick: { filter: single(1), limit: 5 } },
  { title: "Test — Standard mode (signals only)", examType: "quiz", durationMin: 15, test: "No fullscreen needed. Switching tabs is only logged.",
    settings: { integrityMode: "standard" }, blueprint: mixed },
  { title: "Test — Review mode", examType: "quiz", durationMin: 20, test: "Leave fullscreen over 20 s: explanation pause, then continue.",
    settings: { integrityMode: "review" }, blueprint: mixed },
  { title: "Test — Strict mode", examType: "midterm", durationMin: 30, test: "Leave fullscreen over 20 s: attempt voided, re-attempt request.",
    settings: { integrityMode: "strict" }, blueprint: spread },
  { title: "Test — Free navigation", examType: "quiz", durationMin: 20, test: "All questions open at once, no open-question limit.",
    settings: { sequentialReveal: false, openLimit: null }, pick: { filter: single(1), limit: 6 } },
  { title: "Test — Lock each answer (limit 1)", examType: "quiz", durationMin: 20, test: "Must lock a question before the next one opens.",
    settings: { openLimit: 1 }, pick: { filter: single(2), limit: 5 } },
  { title: "Test — Multi-select, all or nothing", examType: "quiz", durationMin: 15, test: "Marks only when every correct choice is picked.",
    settings: { multiSelectRule: "all_or_nothing", sequentialReveal: false, openLimit: null }, pick: { filter: of("multi", 1), limit: 4 } },
  { title: "Test — Multi-select, partial credit", examType: "quiz", durationMin: 15, test: "Part marks per correct pick; any wrong pick scores 0.",
    settings: { multiSelectRule: "partial", sequentialReveal: false, openLimit: null }, pick: { filter: of("multi", 1), limit: 4 } },
  { title: "Test — Multi-select, wrong choices cost marks", examType: "quiz", durationMin: 15, test: "Each wrong pick cancels a correct one (never below 0).",
    settings: { multiSelectRule: "partial_negative", sequentialReveal: false, openLimit: null }, pick: { filter: of("multi", 1), limit: 4 } },
  { title: "Test — Written answers", examType: "assignment", durationMin: 30, test: "Long answers; the examiner grades them by hand.",
    settings: { sequentialReveal: false, openLimit: null }, pick: { filter: of("written"), limit: 3 } },
  { title: "Test — Two sections (MCQ + written)", examType: "final", durationMin: 40, test: "Section headers, then grading of both parts.",
    settings: { sequentialReveal: false, openLimit: null }, sections: [
      { title: "A — Multiple choice", instructions: "Choose one answer for each question.", filter: single(1), limit: 4 },
      { title: "B — Written", instructions: "Explain your reasoning in full sentences.", filter: of("written", 1), limit: 2 },
    ] },
  { title: "Test — 3-minute timer", examType: "quiz", durationMin: 3, test: "Let the clock run out: auto-submits at zero.",
    settings: {}, pick: { filter: single(1), limit: 3 } },
  { title: "Test — Closing soon (late start)", examType: "quiz", durationMin: 45, test: "Window closes in 12 min, so you get less than 45 min.",
    settings: {}, pick: { filter: single(1), limit: 4 }, window: { start: -minute, end: 12 * minute } },
  { title: "Test — Extra time (1.5×)", examType: "quiz", durationMin: 20, test: "Accommodation: the timer starts at 30 min, not 20.",
    settings: {}, pick: { filter: single(1), limit: 4 }, enrollment: { timeMultiplier: 1.5 } },
  { title: "Test — Paste allowed", examType: "assignment", durationMin: 20, test: "Accommodation: paste works in written answers.",
    settings: { sequentialReveal: false, openLimit: null }, pick: { filter: of("written", 1), limit: 2 }, enrollment: { allowPaste: true } },
  { title: "Test — Starts tomorrow", examType: "quiz", durationMin: 20, test: "Shows under Upcoming; cannot start yet.",
    settings: {}, pick: { filter: single(1), limit: 3 }, window: { start: day, end: day + 2 * 60 * minute } },
  { title: "Test — Missed (closed yesterday)", examType: "quiz", durationMin: 20, test: "Window has closed; shows as missed, cannot start.",
    settings: {}, pick: { filter: single(1), limit: 3 }, window: { start: -2 * day, end: -day } },
  // ── With camera ─────────────────────────────────────────────────────────────────────────────────────────────────
  { title: "Camera check — Quiz", examType: "quiz", durationMin: 20, test: "Camera, review mode: no face / two faces / off-centre warnings.",
    settings: { integrityMode: "review", cameraCheck: true, openLimit: 2 }, blueprint: mixed },
  { title: "Camera check — Midterm", examType: "midterm", durationMin: 30, test: "Camera + strict mode: leaving fullscreen voids the attempt.",
    settings: { integrityMode: "strict", cameraCheck: true, openLimit: 2 }, blueprint: spread },
  { title: "Camera check — Final", examType: "final", durationMin: 45, test: "Camera, longer paper across all topics.",
    settings: { integrityMode: "review", cameraCheck: true, openLimit: 2 }, blueprint: [{ topic: "Arithmetic", difficulty: 3, count: 2 },
      { topic: "Algebra", difficulty: 2, count: 2 }, { topic: "Data literacy", difficulty: 1, count: 1 }, { topic: "Logic", difficulty: 3, count: 1 }] },
  { title: "Camera check — Practice", examType: "practice", durationMin: 10, test: "Camera with no key: quickest way to try the camera.",
    settings: { integrityMode: "standard", cameraCheck: true, openLimit: null, sequentialReveal: false }, pick: { filter: single(1), limit: 3 } },
  { title: "Camera check — Exception granted", examType: "quiz", durationMin: 20, test: "Camera exam, but you are excused: no camera step.",
    settings: { integrityMode: "review", cameraCheck: true }, blueprint: mixed, enrollment: { cameraException: true } },
];

const instructions = (plan: Plan) => `Test scenario. ${plan.test}`;

async function run() {
  if (process.env.NODE_ENV === "production") throw new Error("Run this from your machine, not inside the deployed app.");
  activationKeyFor(randomUUID()); // fails early with a clear message when AUTH_SECRET is missing
  const cameraOnly = process.argv.includes("--camera");
  const chosen = cameraOnly ? plans.filter((plan) => plan.settings.cameraCheck) : plans;
  const db = database();
  try {
    const printed = await db.transaction(async (tx) => {
      const people = await tx.select({ id: users.id, email: users.email }).from(users).where(inArray(users.email, [candidateEmail, examinerEmail]));
      const candidate = people.find((row) => row.email === candidateEmail)?.id;
      const examiner = people.find((row) => row.email === examinerEmail)?.id;
      if (!candidate || !examiner) throw new Error("Run pnpm db:seed first: the demo candidate and examiner accounts are missing.");
      const pool = (await tx.select().from(questions).where(and(eq(questions.ownerId, examiner), eq(questions.course, course))))
        .sort((a, b) => a.topic.localeCompare(b.topic) || a.difficulty - b.difficulty || a.text.localeCompare(b.text));
      const now = Date.now();
      const rows: { title: string; key: string; test: string }[] = [];

      for (const plan of chosen) {
        const window = plan.window ?? { start: -minute, end: 14 * day };
        const startsAt = new Date(now + window.start);
        const endsAt = new Date(now + window.end);
        let title = plan.title;
        let [exam] = await tx.select().from(exams).where(and(eq(exams.examinerId, examiner), eq(exams.title, title)));
        for (let copy = 2; exam; copy++) {
          const [used] = await tx.select({ id: attempts.id }).from(attempts)
            .where(and(eq(attempts.examId, exam.id), eq(attempts.candidateId, candidate), eq(attempts.isSandbox, false))).limit(1);
          if (!used) break;
          title = `${plan.title} (${copy})`;
          [exam] = await tx.select().from(exams).where(and(eq(exams.examinerId, examiner), eq(exams.title, title)));
        }

        if (exam) {
          // Unstarted: reset its window so time-based scenarios (closing soon, upcoming, missed) stay true on every run.
          await tx.update(exams).set({ startsAt, endsAt }).where(eq(exams.id, exam.id));
        } else {
          const sectionPlan = plan.sections ?? [{ title: "Section A", instructions: "", filter: plan.pick?.filter ?? (() => true), limit: plan.pick?.limit ?? Infinity }];
          const chosenBySection = sectionPlan.map((section) => plan.blueprint
            ? plan.blueprint.flatMap((cell) => {
              const cellPool = pool.filter((q) => q.topic === cell.topic && q.difficulty === cell.difficulty);
              if (cellPool.length < cell.count) throw new Error(`Not enough ${cell.topic} questions at difficulty ${cell.difficulty}.`);
              return cellPool;
            })
            : pool.filter(section.filter).slice(0, section.limit));
          for (const [index, picked] of chosenBySection.entries()) {
            if (!picked.length) throw new Error(`${plan.title}: no questions match section ${sectionPlan[index].title}.`);
          }
          const totalMarks = plan.blueprint
            ? plan.blueprint.reduce((sum, cell) => sum + cell.count * pool.find((q) => q.topic === cell.topic && q.difficulty === cell.difficulty)!.marks, 0)
            : chosenBySection.flat().reduce((sum, q) => sum + q.marks, 0);
          [exam] = await tx.insert(exams).values({
            title, instructions: instructions(plan), examType: plan.examType, course, durationMin: plan.durationMin,
            startsAt, endsAt, examinerId: examiner, totalMarks, status: "published",
            settings: settings.parse({ ...plan.settings, blueprint: plan.blueprint ?? [] }),
          }).returning();
          const sections = await tx.insert(examSections).values(sectionPlan.map((section, index) => ({
            examId: exam.id, title: section.title, instructions: section.instructions, position: index + 1, blueprint: [],
          }))).returning();
          let position = 0;
          await tx.insert(examQuestions).values(chosenBySection.flatMap((picked, index) => picked.map((q) => ({
            examId: exam.id, questionId: q.id, sectionId: sections[index].id, position: ++position,
            snapshot: { type: q.type, text: q.text, topic: q.topic, difficulty: q.difficulty, marks: q.marks, options: q.options },
          }))));
        }

        const overrides = { timeMultiplier: 1, allowPaste: false, cameraException: false, ...plan.enrollment };
        let [enrollment] = await tx.select().from(enrollments).where(and(eq(enrollments.examId, exam.id), eq(enrollments.candidateId, candidate)));
        if (!enrollment) [enrollment] = await tx.insert(enrollments).values({ examId: exam.id, candidateId: candidate, ...overrides }).returning();
        else await tx.update(enrollments).set(overrides).where(eq(enrollments.id, enrollment.id));

        if (plan.examType === "practice") { rows.push({ title, key: "no key needed", test: plan.test }); continue; }
        await tx.update(activationKeys).set({ status: "revoked" })
          .where(and(eq(activationKeys.enrollmentId, enrollment.id), eq(activationKeys.status, "active")));
        const id = randomUUID();
        const key = activationKeyFor(id);
        await tx.insert(activationKeys).values({ id, enrollmentId: enrollment.id, keyHash: hashKey(key), hint: key.slice(-2) });
        rows.push({ title, key: displayKey(key), test: plan.test });
      }
      return rows;
    });

    const width = Math.max(...printed.map((row) => row.title.length));
    console.log(`${cameraOnly ? "Camera-checked" : "Test"} exams for ${candidateEmail}:`);
    for (const { title, key, test } of printed) console.log(`  ${title.padEnd(width)}  ${key.padEnd(19)}  ${test}`);
    console.log("Each run issues new keys and revokes the previous ones.");
  } finally {
    await db.$client.end();
  }
}

run().catch((error) => {
  console.error(error instanceof Error ? error.message : "Test exam seed failed.");
  process.exitCode = 1;
});
