import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { answers, attemptQuestions, attempts, enrollments, examQuestions, examSections, exams, questions, users } from "../../../../db/schema";
import { settings } from "@/lib/contracts/core";
import { connectDatabase } from "@/server/database";
import { databaseUrl, expectCode, identities, login, request, serverLogs } from "./helpers";

const QUESTION = "What does photosynthesis do?";
const ENGLISH = "Photosynthesis converts light energy into chemical energy, which is stored as glucose inside the chloroplast.";
const ROMAN = "Photosynthesis mein light energy chemical energy mein convert hoti hai aur glucose chloroplast ke andar banta hai.";

/** Its own exam (window closed, not published): three English answers marked high, three Roman Urdu answers marked low. */
async function fixture() {
  const { db, pool } = connectDatabase(databaseUrl);
  try {
    return await db.transaction(async (tx) => {
      const config = settings.parse({ sequentialReveal: false, openLimit: null });
      const now = Date.now();
      const [written] = await tx.insert(questions).values({ ownerId: identities.examiner2, topic: "Biology", difficulty: 1 as const, type: "written" as const,
        text: QUESTION, options: [], marks: 4, course: "BIO-101", tags: [] }).returning();
      const [exam] = await tx.insert(exams).values({ examinerId: identities.examiner2, title: `Style fixture ${randomUUID().slice(0, 8)}`, instructions: "",
        examType: "assignment", course: "BIO-101", startsAt: new Date(now - 7_200_000), endsAt: new Date(now - 3_600_000), durationMin: 30, totalMarks: 4,
        status: "published", settings: config }).returning();
      const [section] = await tx.insert(examSections).values({ examId: exam.id, title: "All", position: 1, blueprint: [] }).returning();
      await tx.insert(examQuestions).values({ examId: exam.id, questionId: written.id, sectionId: section.id, position: 1,
        snapshot: { type: "written", text: QUESTION, topic: "Biology", difficulty: 1, marks: 4, options: [] } });
      const sat = [[ENGLISH, 400], [ENGLISH, 400], [ENGLISH, 300], [ROMAN, 100], [ROMAN, 200], [ROMAN, 100]] as const;
      const people = await tx.insert(users).values(sat.map((_, i) => ({ role: "candidate" as const, name: `Style ${i + 1}`,
        email: `style-${randomUUID().slice(0, 8)}@example.test`, passwordHash: "x" }))).returning({ id: users.id });
      const start = new Date(now - 6_000_000);
      const end = new Date(start.getTime() + 20 * 60_000);
      const ids: string[] = [];
      for (const [i, [text, cents]] of sat.entries()) {
        const [enrollment] = await tx.insert(enrollments).values({ examId: exam.id, candidateId: people[i].id }).returning();
        const [attempt] = await tx.insert(attempts).values({ enrollmentId: enrollment.id, examId: exam.id, candidateId: people[i].id, status: "graded",
          startedAt: start, deadlineAt: new Date(start.getTime() + 30 * 60_000), submittedAt: end, lastHeartbeatAt: end,
          activeSessionId: randomUUID(), settings: config, scoreCents: cents }).returning();
        await tx.insert(attemptQuestions).values({ attemptId: attempt.id, questionId: written.id, sectionId: section.id, position: 1, type: "written",
          text: QUESTION, options: [], answerKey: [], marks: 4, seenAt: start });
        await tx.insert(answers).values({ attemptId: attempt.id, questionId: written.id, response: text, seq: 1, savedAt: end, awardedCents: cents });
        ids.push(attempt.id);
      }
      return { examId: exam.id, qid: written.id, ids };
    });
  } finally { await pool.end(); }
}

describe("Marking by writing style", () => {
  it("compares marks across writing styles and lists lower-marked answers with the same content, only for the owner", async ({ onTestFailed }) => {
    onTestFailed(() => { console.error(serverLogs()); });
    const { examId, qid, ids } = await fixture();
    const [owner, other, candidate] = await Promise.all(["examiner2", "examiner", "candidate"].map(login));
    const api = `/api/exams/${examId}/analytics/writing-style`;
    expectCode(await request(api, { cookie: other }), 403, "FORBIDDEN");
    expectCode(await request(api, { cookie: candidate }), 403, "FORBIDDEN");

    const result = await request(api, { cookie: owner });
    expect(result).toMatchObject({ status: 200, data: { published: false, more: 0, questions: [{ number: 1, trailing: ["roman_urdu"], rows: [
      { style: "english", answers: 3, average: 92 }, { style: "simple_english", answers: 0, average: null }, { style: "roman_urdu", answers: 3, average: 33 }] }] } });
    const matches = result.data.matches as Array<{ gap: number; lower: { attemptId: string; style: string }; higher: { style: string; awarded: number } }>;
    expect(matches.map(({ lower, gap }) => [ids.indexOf(lower.attemptId), gap])).toEqual([[3, 3], [5, 3], [4, 2]]);
    expect(matches[0]).toMatchObject({ lower: { style: "roman_urdu" }, higher: { style: "english", awarded: 4 } });
    // A check on the marking: no score about candidates in the response.
    expect(JSON.stringify(result.data)).not.toMatch(/score|probab|cheat|risk/i);

    // The examiner decides through the usual grade path; that answer then leaves the list. The check works both ways: the
    // English answer marked 3 now trails a Roman Urdu answer with the same content marked 4, so it is listed too.
    expect(await request(`/api/answers/${ids[3]}/${qid}/grade`, { cookie: owner, method: "PATCH", data: { marks: 4, feedback: "Same content" } }))
      .toMatchObject({ status: 200, data: { marks: 4 } });
    const after = await request(api, { cookie: owner });
    expect((after.data.matches as Array<{ lower: { attemptId: string } }>).map(({ lower }) => ids.indexOf(lower.attemptId))).toEqual([5, 4, 2]);
  });
});
