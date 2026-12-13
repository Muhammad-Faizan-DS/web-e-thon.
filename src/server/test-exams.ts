/**
 * Demo tool: one test exam per candidate scenario, so every path can be tried by hand: camera and no camera,
 * each integrity mode, open limits, multi-select marking, written answers, sections, timers running out, late
 * starts, extra time, paste allowed and the dashboard buckets. Used by the admin's "Create test exams" button
 * (demo mode only) and by `pnpm db:seed:scenarios`.
 *
 * The exams belong to the demo examiner and draw on their MATH-101 question bank, so `pnpm db:seed` must have run.
 * Safe to repeat: every run revokes the candidate's previous keys and issues new ones. An exam the candidate has
 * not started is reused and its window reset; once they have an attempt on it, the next run adds a fresh copy such
 * as "Test — Practice (2)", because each exam allows one attempt.
 */
import { randomUUID } from "node:crypto";
import { and, eq, inArray, like, or } from "drizzle-orm";
import {
  activationKeys, announcementReads, announcements, answers, attemptQuestions, attempts, disputes, enrollments, examQuestions, examSections, exams,
  examAiSettings, gaps, gradeNotices, gradeSuggestions, incidents, integrityEvents, questions, reattemptRequests, reports, rubrics, snapshots, users, vivaSessions, vivaSettings, vivaTurns, studioDrafts, studioSources, pastPapers, coachExplanations, coachPractice, coachSettings, integrityBriefings, insightRecaps,
} from "../../db/schema";
import { settings, type BlueprintCell, type ExamSettings, type ExamType } from "@/lib/contracts/core";
import { audit } from "./admin";
import { database } from "./database";
import { copilotTablesReady, seedCopilotDemo } from "./copilot-demo";
import { seedStudioDemo } from "./studio-demo";
import { seedCoachDemo } from "./coach-demo";
import { INSIGHTS_COHORT_MAX, seedInsightsDemo } from "./insights-demo";
import { seedCourseDemo } from "./course-demo";
import { fail } from "./errors";
import { activationKeyFor, displayKey, hashKey } from "./paper";

export const demoExaminerEmail = "examiner@example.test";
export const demoCandidateEmail = "candidate@example.test";
const course = "MATH-101";
const minute = 60_000;
const day = 1_440 * minute;

type Question = typeof questions.$inferSelect;
type Pick = (question: Question) => boolean;
type Plan = {
  title: string;
  /** Shown next to the key: what to try with this exam. */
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

/** Every generated exam's instructions start with this; it is how deleteTestExams recognises them. */
const marker = "Test scenario.";

export type TestExam = { examId: string; title: string; key: string | null; test: string };

/**
 * Creates (or refreshes) the scenario exams for one candidate and returns a fresh key per exam (`null` for practice).
 * `actorId` is the administrator who asked, for the audit log; the CLI seed passes none.
 */
export function createTestExams({ candidateEmail = demoCandidateEmail, cameraOnly = false, actorId }: {
  candidateEmail?: string; cameraOnly?: boolean; actorId?: string;
} = {}): Promise<TestExam[]> {
  const chosen = cameraOnly ? plans.filter((plan) => plan.settings.cameraCheck) : plans;
  return database().transaction(async (tx) => {
    const [examiner] = await tx.select({ id: users.id }).from(users).where(and(eq(users.email, demoExaminerEmail), eq(users.role, "examiner")));
    if (!examiner) fail(409, "DEMO_DATA_MISSING", `The demo examiner (${demoExaminerEmail}) is missing. Run pnpm db:seed first.`);
    const [candidate] = await tx.select({ id: users.id }).from(users)
      .where(and(eq(users.email, candidateEmail.trim().toLowerCase()), eq(users.role, "candidate"), eq(users.active, true)));
    if (!candidate) fail(404, "CANDIDATE_NOT_FOUND", "No active candidate account has that email.");
    const pool = (await tx.select().from(questions).where(and(eq(questions.ownerId, examiner.id), eq(questions.course, course))))
      .sort((a, b) => a.topic.localeCompare(b.topic) || a.difficulty - b.difficulty || a.text.localeCompare(b.text));
    if (!pool.length) fail(409, "DEMO_DATA_MISSING", `The demo ${course} question bank is missing. Run pnpm db:seed first.`);
    const now = Date.now();
    const created: TestExam[] = [];

    for (const plan of chosen) {
      const window = plan.window ?? { start: -minute, end: 14 * day };
      const startsAt = new Date(now + window.start);
      const endsAt = new Date(now + window.end);
      let title = plan.title;
      let [exam] = await tx.select().from(exams).where(and(eq(exams.examinerId, examiner.id), eq(exams.title, title)));
      for (let copy = 2; exam; copy++) {
        const [used] = await tx.select({ id: attempts.id }).from(attempts)
          .where(and(eq(attempts.examId, exam.id), eq(attempts.candidateId, candidate.id), eq(attempts.isSandbox, false))).limit(1);
        if (!used) break;
        title = `${plan.title} (${copy})`;
        [exam] = await tx.select().from(exams).where(and(eq(exams.examinerId, examiner.id), eq(exams.title, title)));
      }

      if (exam) {
        // Unstarted: reset its window so time-based scenarios (closing soon, upcoming, missed) hold on every run.
        await tx.update(exams).set({ startsAt, endsAt }).where(eq(exams.id, exam.id));
      } else {
        const sectionPlan = plan.sections ?? [{ title: "Section A", instructions: "", filter: plan.pick?.filter ?? (() => true), limit: plan.pick?.limit ?? Infinity }];
        const chosenBySection = sectionPlan.map((section) => plan.blueprint
          ? plan.blueprint.flatMap((cell) => {
            const cellPool = pool.filter((q) => q.topic === cell.topic && q.difficulty === cell.difficulty);
            if (cellPool.length < cell.count) fail(409, "DEMO_DATA_MISSING", `Not enough ${cell.topic} questions at difficulty ${cell.difficulty}.`);
            return cellPool;
          })
          : pool.filter(section.filter).slice(0, section.limit));
        for (const [index, picked] of chosenBySection.entries()) {
          if (!picked.length) fail(409, "DEMO_DATA_MISSING", `${plan.title}: no questions match section ${sectionPlan[index].title}.`);
        }
        const totalMarks = plan.blueprint
          ? plan.blueprint.reduce((sum, cell) => sum + cell.count * pool.find((q) => q.topic === cell.topic && q.difficulty === cell.difficulty)!.marks, 0)
          : chosenBySection.flat().reduce((sum, q) => sum + q.marks, 0);
        [exam] = await tx.insert(exams).values({
          title, instructions: `${marker} ${plan.test}`, examType: plan.examType, course, durationMin: plan.durationMin,
          startsAt, endsAt, examinerId: examiner.id, totalMarks, status: "published",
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
      let [enrollment] = await tx.select().from(enrollments).where(and(eq(enrollments.examId, exam.id), eq(enrollments.candidateId, candidate.id)));
      if (!enrollment) [enrollment] = await tx.insert(enrollments).values({ examId: exam.id, candidateId: candidate.id, ...overrides }).returning();
      else await tx.update(enrollments).set(overrides).where(eq(enrollments.id, enrollment.id));

      if (plan.examType === "practice") { created.push({ examId: exam.id, title, key: null, test: plan.test }); continue; }
      await tx.update(activationKeys).set({ status: "revoked" })
        .where(and(eq(activationKeys.enrollmentId, enrollment.id), eq(activationKeys.status, "active")));
      const id = randomUUID();
      const key = activationKeyFor(id);
      await tx.insert(activationKeys).values({ id, enrollmentId: enrollment.id, keyHash: hashKey(key), hint: key.slice(-2) });
      created.push({ examId: exam.id, title, key: displayKey(key), test: plan.test });
    }
    // The grading copilot demo needs the copilot's tables (migration 0008); without them it is skipped.
    if (!cameraOnly && await copilotTablesReady(tx)) {
      const exam = await seedCopilotDemo(tx, examiner.id, [candidate.id]);
      created.push({ examId: exam.id, title: exam.title, key: null, test: "Closed exam with a submitted written answer: open Grading and press Suggest marks." });
    }
    if (!cameraOnly) {
      const exam = await seedStudioDemo(tx, examiner.id);
      created.push({ examId: exam.id, title: exam.title, key: null, test: "Empty draft exam: open Exam Studio, use the sample lecture and approve the drafts you check." });
      await seedCourseDemo(tx, examiner.id);
    }
    // The learning coach demo needs the coach's tables (migration 0013); without them it is skipped.
    if (!cameraOnly && await copilotTablesReady(tx, "coach_settings")) {
      const exam = await seedCoachDemo(tx, examiner.id, [candidate.id]);
      created.push({ examId: exam.id, title: exam.title, key: null, test: "Published result with lost marks: as the candidate open My results and press Explain this mark, then Try another question." });
    }
    // Examiner tools demo (migration 0014): a graded sample cohort of demo candidates, this candidate first.
    if (!cameraOnly && await copilotTablesReady(tx, "insight_recaps")) {
      const others = await tx.select({ id: users.id }).from(users).where(and(eq(users.role, "candidate"), eq(users.active, true),
        like(users.email, "candidate%@example.test"))).orderBy(users.email).limit(INSIGHTS_COHORT_MAX + 1);
      const cohort = [candidate.id, ...others.map(({ id }) => id).filter((id) => id !== candidate.id)];
      const exam = await seedInsightsDemo(tx, examiner.id, cohort);
      created.push({ examId: exam.id, title: exam.title, key: null, test: "Graded sample cohort: open Analytics for Class insights, and the Live monitor (first candidate) for the Integrity briefing." });
    }
    if (actorId) await audit(tx, actorId, "test_exams_created", "user", candidate.id, { after: { exams: created.length, cameraOnly } });
    return created;
  });
}

/**
 * Deletes every test exam with everything recorded on it (attempts, answers, integrity evidence, keys…).
 * A test exam is one owned by the demo examiner whose instructions carry the test marker, or an older
 * "Camera check — …" exam from the retired camera seed. Exams anyone made by hand never match.
 */
export function deleteTestExams(actorId: string) {
  return database().transaction(async (tx) => {
    const [examiner] = await tx.select({ id: users.id }).from(users).where(and(eq(users.email, demoExaminerEmail), eq(users.role, "examiner")));
    if (!examiner) return { deleted: 0 };
    const found = await tx.select({ id: exams.id }).from(exams).where(and(eq(exams.examinerId, examiner.id),
      or(like(exams.instructions, `${marker}%`), like(exams.title, "Camera check — %"))));
    const examIds = found.map(({ id }) => id);
    if (!examIds.length) return { deleted: 0 };
    const attemptIds = (await tx.select({ id: attempts.id }).from(attempts).where(inArray(attempts.examId, examIds))).map(({ id }) => id);
    const copilot = await copilotTablesReady(tx);
    const viva = await copilotTablesReady(tx, "viva_sessions");
    const studio = await copilotTablesReady(tx, "studio_drafts");
    if (await copilotTablesReady(tx, "past_papers")) await tx.delete(pastPapers).where(inArray(pastPapers.examId, examIds));
    const coach = await copilotTablesReady(tx, "coach_settings");
    const insights = await copilotTablesReady(tx, "insight_recaps");
    if (attemptIds.length) {
      const eventIds = (await tx.select({ id: integrityEvents.id }).from(integrityEvents).where(inArray(integrityEvents.attemptId, attemptIds))).map(({ id }) => id);
      if (eventIds.length) await tx.delete(snapshots).where(inArray(snapshots.eventId, eventIds));
      await tx.delete(integrityEvents).where(inArray(integrityEvents.attemptId, attemptIds));
      for (const table of [incidents, answers, gradeNotices, reports, gaps, reattemptRequests]) await tx.delete(table).where(inArray(table.attemptId, attemptIds));
      if (copilot) await tx.delete(gradeSuggestions).where(inArray(gradeSuggestions.attemptId, attemptIds));
      if (viva) {
        const sessionIds = (await tx.select({ id: vivaSessions.id }).from(vivaSessions).where(inArray(vivaSessions.attemptId, attemptIds))).map(({ id }) => id);
        if (sessionIds.length) await tx.delete(vivaTurns).where(inArray(vivaTurns.sessionId, sessionIds));
        await tx.delete(vivaSessions).where(inArray(vivaSessions.attemptId, attemptIds));
      }
      if (insights) await tx.delete(integrityBriefings).where(inArray(integrityBriefings.attemptId, attemptIds));
      if (coach) {
        await tx.delete(coachPractice).where(inArray(coachPractice.attemptId, attemptIds));
        await tx.delete(coachExplanations).where(inArray(coachExplanations.attemptId, attemptIds));
      }
      await tx.delete(attemptQuestions).where(inArray(attemptQuestions.attemptId, attemptIds));
      await tx.delete(attempts).where(inArray(attempts.id, attemptIds));
    }
    const notices = (await tx.select({ id: announcements.id }).from(announcements).where(inArray(announcements.examId, examIds))).map(({ id }) => id);
    if (notices.length) await tx.delete(announcementReads).where(inArray(announcementReads.announcementId, notices));
    await tx.delete(announcements).where(inArray(announcements.examId, examIds));
    await tx.delete(disputes).where(inArray(disputes.examId, examIds));
    const enrollmentIds = (await tx.select({ id: enrollments.id }).from(enrollments).where(inArray(enrollments.examId, examIds))).map(({ id }) => id);
    if (enrollmentIds.length) await tx.delete(activationKeys).where(inArray(activationKeys.enrollmentId, enrollmentIds));
    await tx.delete(enrollments).where(inArray(enrollments.examId, examIds));
    if (viva) await tx.delete(vivaSettings).where(inArray(vivaSettings.examId, examIds));
    if (coach) await tx.delete(coachSettings).where(inArray(coachSettings.examId, examIds));
    if (insights) await tx.delete(insightRecaps).where(inArray(insightRecaps.examId, examIds));
    if (studio) {
      await tx.delete(studioDrafts).where(inArray(studioDrafts.examId, examIds));
      await tx.delete(studioSources).where(inArray(studioSources.examId, examIds));
    }
    if (copilot) {
      await tx.delete(rubrics).where(inArray(rubrics.examId, examIds));
      await tx.delete(examAiSettings).where(inArray(examAiSettings.examId, examIds));
    }
    await tx.delete(examQuestions).where(inArray(examQuestions.examId, examIds));
    await tx.delete(examSections).where(inArray(examSections.examId, examIds));
    await tx.delete(exams).where(inArray(exams.id, examIds));
    await audit(tx, actorId, "test_exams_deleted", "user", examiner.id, { after: { exams: examIds.length, attempts: attemptIds.length } });
    return { deleted: examIds.length };
  });
}
