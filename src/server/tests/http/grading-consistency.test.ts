import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { answers, attemptQuestions, attempts, auditLog, enrollments, examQuestions, examSections, exams, questions, users } from "../../../../db/schema";
import { settings } from "@/lib/contracts/core";
import { connectDatabase } from "@/server/database";
import { databaseUrl, expectCode, identities, login, request, serverLogs } from "./helpers";

/** Closed exam: four written answers marked 4,4,1,1 in that grading order. */
async function fixture() {
  const { db, pool } = connectDatabase(databaseUrl);
  try {
    return await db.transaction(async (tx) => {
      const config = settings.parse({ sequentialReveal: false, openLimit: null });
      const now = Date.now();
      const [written] = await tx.insert(questions).values({
        ownerId: identities.examiner2, topic: "Networks", difficulty: 2, type: "written",
        text: "Explain round-trip latency.", options: [], marks: 4, course: "", tags: [],
      }).returning();
      const [exam] = await tx.insert(exams).values({
        examinerId: identities.examiner2, title: `Consistency ${randomUUID().slice(0, 8)}`, instructions: "",
        examType: "assignment", course: "", startsAt: new Date(now - 7_200_000), endsAt: new Date(now - 3_600_000),
        durationMin: 30, totalMarks: 4, status: "published", settings: config,
      }).returning();
      const [section] = await tx.insert(examSections).values({ examId: exam.id, title: "All", position: 1, blueprint: [] }).returning();
      await tx.insert(examQuestions).values({
        examId: exam.id, questionId: written.id, sectionId: section.id, position: 1,
        snapshot: { type: "written", text: written.text, topic: "Networks", difficulty: 2, marks: 4, options: [] },
      });
      const awards = [4, 4, 1, 1];
      const people = await tx.insert(users).values(awards.map((_, i) => ({
        role: "candidate" as const, name: `Consist ${i + 1}`, email: `consist-${randomUUID().slice(0, 8)}@example.test`, passwordHash: "x",
      }))).returning({ id: users.id });
      const start = new Date(now - 6_000_000);
      const end = new Date(start.getTime() + 20 * 60_000);
      for (const [i, cents] of awards.map((marks) => marks * 100).entries()) {
        const [enrollment] = await tx.insert(enrollments).values({ examId: exam.id, candidateId: people[i].id }).returning();
        const [attempt] = await tx.insert(attempts).values({
          enrollmentId: enrollment.id, examId: exam.id, candidateId: people[i].id, status: "graded",
          startedAt: start, deadlineAt: new Date(start.getTime() + 30 * 60_000), submittedAt: end, lastHeartbeatAt: end,
          activeSessionId: randomUUID(), settings: config, scoreCents: cents,
        }).returning();
        await tx.insert(attemptQuestions).values({
          attemptId: attempt.id, questionId: written.id, sectionId: section.id, position: 1, type: "written",
          text: written.text, options: [], answerKey: [], marks: 4, seenAt: start,
        });
        await tx.insert(answers).values({
          attemptId: attempt.id, questionId: written.id, response: `answer ${i}`, seq: 1, savedAt: end, awardedCents: cents,
        });
        await tx.insert(auditLog).values({
          actorId: identities.examiner2, action: "answer_graded", entity: "attempt", entityId: attempt.id,
          at: new Date(now - 80_000 + i * 1_000), after: { questionId: written.id, awardedCents: cents },
        });
      }
      return { examId: exam.id };
    });
  } finally { await pool.end(); }
}

describe("Examiner marking consistency", () => {
  it("reports early/late drift only to the owner", async ({ onTestFailed }) => {
    onTestFailed(() => { console.error(serverLogs()); });
    const { examId } = await fixture();
    const [owner, other, candidate] = await Promise.all(["examiner2", "examiner", "candidate"].map(login));
    const api = `/api/exams/${examId}/analytics/consistency`;
    expectCode(await request(api, { cookie: other }), 403, "FORBIDDEN");
    expectCode(await request(api, { cookie: candidate }), 403, "FORBIDDEN");
    const result = await request(api, { cookie: owner });
    expect(result).toMatchObject({
      status: 200,
      data: {
        gradedAnswers: 4,
        questions: [expect.objectContaining({
          number: 1,
          drift: expect.objectContaining({ earlyMean: 4, lateMean: 1, gap: 3 }),
        })],
      },
    });
  });
});
