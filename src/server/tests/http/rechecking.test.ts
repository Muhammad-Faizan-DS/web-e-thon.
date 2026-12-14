import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { answers, attemptQuestions, attempts, enrollments, examQuestions, examSections, exams, questions, users } from "../../../../db/schema";
import { settings } from "@/lib/contracts/core";
import { connectDatabase } from "@/server/database";
import { databaseUrl, expectCode, identities, login, request, serverLogs } from "./helpers";

const QUESTION = "What does photosynthesis do?";
const FULL = "Photosynthesis turns light energy into chemical energy stored as glucose in the chloroplast.";
const SAME = "In the chloroplast, photosynthesis turns light energy into chemical energy, stored as glucose.";
const OTHER = "Plants breathe out oxygen at night and absorb carbon dioxide through their roots.";

type Pair = { questionNumber: number; wording: string; gap: number; higher: { attemptId: string; candidate: string; awarded: number }; lower: { attemptId: string; candidate: string; awarded: number } };

/** Its own exam (window closed, not published): one written question, four graded answers, one still being written. */
async function fixture() {
  const { db, pool } = connectDatabase(databaseUrl);
  try {
    return await db.transaction(async (tx) => {
      const config = settings.parse({ sequentialReveal: false, openLimit: null });
      const now = Date.now();
      const [written] = await tx.insert(questions).values({ ownerId: identities.examiner2, topic: "Biology", difficulty: 1, type: "written",
        text: QUESTION, options: [], marks: 4, course: "BIO-101", tags: [] }).returning();
      const [exam] = await tx.insert(exams).values({ examinerId: identities.examiner2, title: `Recheck fixture ${randomUUID().slice(0, 8)}`, instructions: "",
        examType: "assignment", course: "BIO-101", startsAt: new Date(now - 7_200_000), endsAt: new Date(now - 3_600_000), durationMin: 30, totalMarks: 4,
        status: "published", settings: config }).returning();
      const [section] = await tx.insert(examSections).values({ examId: exam.id, title: "All", position: 1, blueprint: [] }).returning();
      await tx.insert(examQuestions).values({ examId: exam.id, questionId: written.id, sectionId: section.id, position: 1,
        snapshot: { type: "written", text: QUESTION, topic: "Biology", difficulty: 1, marks: 4, options: [] } });
      const people = await tx.insert(users).values(["Full", "Same", "Other", "Writing"].map((name) => ({ role: "candidate" as const, name: `Recheck ${name}`,
        email: `recheck-${randomUUID().slice(0, 8)}@example.test`, passwordHash: "x" }))).returning({ id: users.id });
      const start = new Date(now - 6_000_000);
      const end = new Date(start.getTime() + 20 * 60_000);
      const sit = async (candidateId: string, text: string, cents: number | null, status: "graded" | "in_progress" = "graded") => {
        const [enrollment] = await tx.insert(enrollments).values({ examId: exam.id, candidateId }).returning();
        const [attempt] = await tx.insert(attempts).values({ enrollmentId: enrollment.id, examId: exam.id, candidateId, status,
          startedAt: start, deadlineAt: new Date(start.getTime() + 30 * 60_000), submittedAt: status === "graded" ? end : null, lastHeartbeatAt: end,
          activeSessionId: randomUUID(), settings: config, scoreCents: cents }).returning();
        await tx.insert(attemptQuestions).values({ attemptId: attempt.id, questionId: written.id, sectionId: section.id, position: 1, type: "written",
          text: QUESTION, options: [], answerKey: [], marks: 4, seenAt: start });
        await tx.insert(answers).values({ attemptId: attempt.id, questionId: written.id, response: text, seq: 1, savedAt: end, awardedCents: cents,
          feedback: cents === null ? null : "Marked" });
        return attempt.id;
      };
      const full = await sit(people[0].id, FULL, 400);
      const same = await sit(people[1].id, SAME, 100);
      await sit(people[2].id, OTHER, 100);
      await sit(people[3].id, FULL, null, "in_progress");
      return { examId: exam.id, qid: written.id, full, same };
    });
  } finally { await pool.end(); }
}

describe("Smart rechecking", () => {
  it("suggests near-identical answers with clearly different marks, only to the owner, and never changes a mark itself", async ({ onTestFailed }) => {
    onTestFailed(() => { console.error(serverLogs()); });
    const { examId, qid, full, same } = await fixture();
    const [owner, other, candidate] = await Promise.all(["examiner2", "examiner", "candidate"].map(login));
    const api = `/api/exams/${examId}/analytics/recheck`;
    expectCode(await request(api, { cookie: other }), 403, "FORBIDDEN");
    expectCode(await request(api, { cookie: candidate }), 403, "FORBIDDEN");

    const result = await request(api, { cookie: owner });
    expect(result).toMatchObject({ status: 200, data: { published: false, writtenQuestions: 1, gradedAnswers: 3, more: 0 } });
    const pairs = result.data.pairs as Pair[];
    expect(pairs).toHaveLength(1);
    expect(pairs[0]).toMatchObject({ questionNumber: 1, wording: "same", gap: 3,
      higher: { attemptId: full, candidate: "Recheck Full", awarded: 4 }, lower: { attemptId: same, candidate: "Recheck Same", awarded: 1 } });

    // Reading the suggestions changed nothing.
    const again = await request(api, { cookie: owner });
    expect((again.data.pairs as Pair[])[0].lower.awarded).toBe(1);

    // The examiner decides through the usual grade path; the pair then goes away.
    expect(await request(`/api/answers/${same}/${qid}/grade`, { cookie: owner, method: "PATCH", data: { marks: 4, feedback: "Rechecked" } }))
      .toMatchObject({ status: 200, data: { marks: 4, score: 4 } });
    expect(await request(api, { cookie: owner })).toMatchObject({ status: 200, data: { pairs: [] } });
  });
});
