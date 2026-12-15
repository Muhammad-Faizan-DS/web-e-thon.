import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { answers, attemptQuestions, attempts, enrollments, examQuestions, examSections, exams, questions, users } from "../../../../db/schema";
import { settings } from "@/lib/contracts/core";
import { connectDatabase } from "@/server/database";
import { databaseUrl, expectCode, identities, login, request, serverLogs } from "./helpers";

type Check = { id: string; findings: Array<{ candidate: string; detail: string }> };

/** Window closed, not published. Two written questions (4 + 3 = 7 marks) but the exam says 6. */
async function fixture() {
  const { db, pool } = connectDatabase(databaseUrl);
  try {
    return await db.transaction(async (tx) => {
      const config = settings.parse({ sequentialReveal: false, openLimit: null });
      const now = Date.now();
      const made = await tx.insert(questions).values([["Explain osmosis.", 4], ["Define diffusion.", 3]].map(([text, marks]) => ({ ownerId: identities.examiner2,
        topic: "Biology", difficulty: 1 as const, type: "written" as const, text: String(text), options: [], marks: Number(marks), course: "BIO-101", tags: [] }))).returning();
      const [exam] = await tx.insert(exams).values({ examinerId: identities.examiner2, title: `Verify fixture ${randomUUID().slice(0, 8)}`, instructions: "",
        examType: "assignment", course: "BIO-101", startsAt: new Date(now - 7_200_000), endsAt: new Date(now - 3_600_000), durationMin: 30, totalMarks: 6,
        status: "published", settings: config }).returning();
      const [section] = await tx.insert(examSections).values({ examId: exam.id, title: "All", position: 1, blueprint: [] }).returning();
      await tx.insert(examQuestions).values(made.map((question, index) => ({ examId: exam.id, questionId: question.id, sectionId: section.id, position: index + 1,
        snapshot: { type: "written" as const, text: question.text, topic: "Biology", difficulty: 1 as const, marks: question.marks, options: [] } })));
      const people = await tx.insert(users).values(["Fine", "Unmarked", "Wrong sum", "Changed", "Absent"].map((name) => ({ role: "candidate" as const,
        name: `Verify ${name}`, email: `verify-${randomUUID().slice(0, 8)}@example.test`, passwordHash: "x" }))).returning({ id: users.id });
      const start = new Date(now - 6_000_000);
      const end = new Date(start.getTime() + 20 * 60_000);
      const sit = async (candidateId: string, cents: [number | null, number | null], score: number | null) => {
        const [enrollment] = await tx.insert(enrollments).values({ examId: exam.id, candidateId }).returning();
        const [attempt] = await tx.insert(attempts).values({ enrollmentId: enrollment.id, examId: exam.id, candidateId, status: score === null ? "submitted" : "graded",
          startedAt: start, deadlineAt: new Date(start.getTime() + 30 * 60_000), submittedAt: end, lastHeartbeatAt: end,
          activeSessionId: randomUUID(), settings: config, scoreCents: score }).returning();
        await tx.insert(attemptQuestions).values(made.map((question, index) => ({ attemptId: attempt.id, questionId: question.id, sectionId: section.id,
          position: index + 1, type: "written" as const, text: question.text, options: [], answerKey: [], marks: question.marks, seenAt: start })));
        await tx.insert(answers).values(made.map((question, index) => ({ attemptId: attempt.id, questionId: question.id, response: "An answer.", seq: index + 1,
          savedAt: end, awardedCents: cents[index] })));
        return attempt.id;
      };
      await sit(people[0].id, [300, 200], 500);
      await sit(people[1].id, [300, null], null);
      await sit(people[2].id, [400, 300], 500);
      const changed = await sit(people[3].id, [null, 200], null);
      await tx.insert(enrollments).values({ examId: exam.id, candidateId: people[4].id });
      return { examId: exam.id, changed, q1: made[0].id };
    });
  } finally { await pool.end(); }
}

describe("Result verification", () => {
  it("finds missing marks, wrong totals, paper totals, big changes and absentees, only for the owner, changing nothing", async ({ onTestFailed }) => {
    onTestFailed(() => { console.error(serverLogs()); });
    const { examId, changed, q1 } = await fixture();
    const [owner, other, candidate] = await Promise.all(["examiner2", "examiner", "candidate"].map(login));
    const api = `/api/exams/${examId}/results/verify`;
    expectCode(await request(api, { cookie: other }), 403, "FORBIDDEN");
    expectCode(await request(api, { cookie: candidate }), 403, "FORBIDDEN");

    // The examiner marks Q1 at 4, then changes it to 1: a change of more than half the question.
    for (const marks of [4, 1]) expect((await request(`/api/answers/${changed}/${q1}/grade`, { cookie: owner, method: "PATCH", data: { marks, feedback: "" } })).status).toBe(200);

    const result = await request(api, { cookie: owner });
    expect(result).toMatchObject({ status: 200, data: { published: false, papers: 4, problems: 2, warnings: 5 } });
    const byId = Object.fromEntries((result.data.checks as Check[]).map((check) => [check.id, check.findings.map(({ candidate: who, detail }) => `${who}: ${detail}`)]));
    expect(byId).toEqual({
      missing_marks: ["Verify Unmarked: Q2 not marked yet"],
      calculation: ["Verify Wrong sum: total shows 5 but the marks add up to 7"],
      paper_totals: expect.arrayContaining(["Verify Fine: paper adds up to 7 marks; the exam says 6"]),
      unusual_changes: ["Verify Changed: Q1 changed from 4 to 1"],
      not_sat: ["Verify Absent: did not start"],
    });
    expect(byId.paper_totals).toHaveLength(4);
    // Reading it changed nothing.
    expect((await request(api, { cookie: owner })).data.problems).toBe(2);
  });
});
