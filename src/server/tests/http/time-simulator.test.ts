import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { answers, attemptQuestions, attempts, enrollments, examQuestions, examSections, exams, questions, users } from "../../../../db/schema";
import { settings } from "@/lib/contracts/core";
import { connectDatabase } from "@/server/database";
import { databaseUrl, expectCode, identities, login, request, serverLogs } from "./helpers";

/** A past practice exam with one 5-mark written question and six timed attempts; a draft exam reuses that question. */
async function fixture(minutes: number[], allowed: number) {
  const { db, pool } = connectDatabase(databaseUrl);
  try {
    return await db.transaction(async (tx) => {
      const config = settings.parse({ sequentialReveal: false, openLimit: null });
      const now = Date.now();
      const [question] = await tx.insert(questions).values({ ownerId: identities.examiner2, topic: "Essays", difficulty: 2 as const, type: "written" as const,
        text: "Discuss the causes of inflation.", options: [], marks: 5, course: "ECO-101", tags: [] }).returning();
      const make = async (title: string, examType: "practice" | "quiz", status: "published" | "draft", duration: number) => {
        const [exam] = await tx.insert(exams).values({ examinerId: identities.examiner2, title: `${title} ${randomUUID().slice(0, 6)}`, instructions: "",
          examType, course: "ECO-101", startsAt: new Date(now - 86_400_000), endsAt: new Date(now + 86_400_000), durationMin: duration, totalMarks: 5,
          status, settings: config }).returning();
        const [section] = await tx.insert(examSections).values({ examId: exam.id, title: "All", position: 1, blueprint: [] }).returning();
        await tx.insert(examQuestions).values({ examId: exam.id, questionId: question.id, sectionId: section.id, position: 1,
          snapshot: { type: "written", text: question.text, topic: "Essays", difficulty: 2, marks: 5, options: [] } });
        return { exam, section };
      };
      const past = await make("Practice", "practice", "published", 30);
      const draft = await make("Draft", "quiz", "draft", allowed);
      const people = await tx.insert(users).values(minutes.map((_, i) => ({ role: "candidate" as const, name: `Timer ${i + 1}`,
        email: `timer-${randomUUID().slice(0, 8)}@example.test`, passwordHash: "x" }))).returning({ id: users.id });
      for (const [i, used] of minutes.entries()) {
        const start = new Date(now - 7_200_000 + i * 60_000);
        const end = new Date(start.getTime() + used * 60_000);
        const [enrollment] = await tx.insert(enrollments).values({ examId: past.exam.id, candidateId: people[i].id }).returning();
        const [attempt] = await tx.insert(attempts).values({ enrollmentId: enrollment.id, examId: past.exam.id, candidateId: people[i].id,
          status: used >= 30 ? "auto_submitted" : "submitted", startedAt: start, deadlineAt: new Date(start.getTime() + 30 * 60_000), submittedAt: end,
          lastHeartbeatAt: end, activeSessionId: randomUUID(), settings: config }).returning();
        await tx.insert(attemptQuestions).values({ attemptId: attempt.id, questionId: question.id, sectionId: past.section.id, position: 1, type: "written",
          text: question.text, options: [], answerKey: [], marks: 5, seenAt: start });
        await tx.insert(answers).values({ attemptId: attempt.id, questionId: question.id, response: "Demand pull and cost push.", seq: 1,
          savedAt: new Date(end.getTime() - 60_000) });
      }
      return { examId: draft.exam.id };
    });
  } finally { await pool.end(); }
}

describe("Exam time simulator", () => {
  it("projects the pace of earlier attempts on the same questions, only for the owner", async ({ onTestFailed }) => {
    onTestFailed(() => { console.error(serverLogs()); });
    const { examId } = await fixture([10, 12, 15, 15, 20, 30], 18);
    const [owner, other, candidate] = await Promise.all(["examiner2", "examiner", "candidate"].map(login));
    const api = `/api/exams/${examId}/time-estimate`;
    expectCode(await request(api, { cookie: other }), 403, "FORBIDDEN");
    expectCode(await request(api, { cookie: candidate }), 403, "FORBIDDEN");
    const result = await request(api, { cookie: owner });
    expect(result).toMatchObject({ status: 200, data: { allowed: 18, totalMarks: 5, questions: 1, basis: "attempts", attempts: 6, practiceAttempts: 6,
      ranOutOfTime: 1, typical: 15, slow: 20, verdict: "tight" } });
    expect(result.data.slowest).toEqual([expect.objectContaining({ number: 1, minutes: 14, answers: 6 })]);
  });

  it("uses the rule of thumb when there are too few attempts", async () => {
    const { examId } = await fixture([10, 12], 8);
    const result = await request(`/api/exams/${examId}/time-estimate`, { cookie: await login("examiner2") });
    expect(result).toMatchObject({ status: 200, data: { basis: "rule_of_thumb", attempts: 2, typical: 10, slow: 15, verdict: "too_long" } });
  });
});
