import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { answers, attemptQuestions, attempts, enrollments, examQuestions, examSections, exams, integrityEvents, questions, rubrics, users } from "../../../../db/schema";
import { settings } from "@/lib/contracts/core";
import { connectDatabase } from "@/server/database";
import { databaseUrl, expectCode, identities, login, request, serverLogs } from "./helpers";

const QUESTION = "Explain why a hash table lookup is O(1) on average but O(n) in the worst case.";
const MODEL = "With a good hash function keys spread evenly so each bucket holds few keys, but if every key collides one bucket holds all n keys.";
const COPIED = "the expected chain length equals the load factor alpha which the implementation bounds by resizing at three quarters full";
const HONEST = [
  "Hashing sends each key to a bucket, and because the load factor is kept small a bucket rarely has more than one or two entries to check.",
  "On average the hash spreads entries out so a lookup only inspects a constant number of slots; an adversary can force collisions though.",
  "The table resizes to keep chains short, so expected work is constant. When many keys hash to the same slot, the chain becomes a list.",
];

type Pair = { questionNumber: number; reason: string; longestPassage: number;
  left: { candidate: string; segments: Array<{ text: string; shared: boolean }>; signals: string[] };
  right: { candidate: string; segments: Array<{ text: string; shared: boolean }>; signals: string[] } };

/** Its own exam: one MCQ and one written question; two answers share a long passage, three are honest. */
async function fixture() {
  const { db, pool } = connectDatabase(databaseUrl);
  try {
    return await db.transaction(async (tx) => {
      const config = settings.parse({ sequentialReveal: false, openLimit: null });
      const now = Date.now();
      const options = [{ id: "a", text: "Hash table", isCorrect: true }, { id: "b", text: "Linked list", isCorrect: false }];
      const [choice] = await tx.insert(questions).values({ ownerId: identities.examiner2, topic: "Hashing", difficulty: 1, type: "single",
        text: "Which structure gives O(1) average lookup?", options, marks: 1, course: "CS-201", tags: [] }).returning();
      const [written] = await tx.insert(questions).values({ ownerId: identities.examiner2, topic: "Hashing", difficulty: 2, type: "written",
        text: QUESTION, options: [], marks: 4, course: "CS-201", tags: [] }).returning();
      const [exam] = await tx.insert(exams).values({ examinerId: identities.examiner2, title: `Similarity fixture ${randomUUID().slice(0, 8)}`, instructions: "",
        examType: "assignment", course: "CS-201", startsAt: new Date(now - 7_200_000), endsAt: new Date(now - 3_600_000), durationMin: 30, totalMarks: 5,
        status: "published", settings: config }).returning();
      const [section] = await tx.insert(examSections).values({ examId: exam.id, title: "All", position: 1, blueprint: [] }).returning();
      await tx.insert(examQuestions).values([
        { examId: exam.id, questionId: choice.id, sectionId: section.id, position: 1, snapshot: { type: "single", text: choice.text, topic: "Hashing", difficulty: 1, marks: 1, options } },
        { examId: exam.id, questionId: written.id, sectionId: section.id, position: 2, snapshot: { type: "written", text: QUESTION, topic: "Hashing", difficulty: 2, marks: 4, options: [] } },
      ]);
      await tx.insert(rubrics).values({ examId: exam.id, questionId: written.id, version: 1, criteria: [], modelAnswer: MODEL, authorId: identities.examiner2 });
      const extra = await tx.insert(users).values([...HONEST, "late"].map((_, i) => ({ role: "candidate" as const, name: `Honest ${i + 1}`,
        email: `honest-${randomUUID().slice(0, 8)}@example.test`, passwordHash: "x" }))).returning({ id: users.id });
      const start = new Date(now - 6_000_000);
      const end = new Date(start.getTime() + 20 * 60_000);
      const sit = async (candidateId: string, text: string, extraFields: Partial<typeof attempts.$inferInsert> = {}) => {
        const [enrollment] = extraFields.isSandbox ? [null] : await tx.insert(enrollments).values({ examId: exam.id, candidateId }).returning();
        const [attempt] = await tx.insert(attempts).values({ enrollmentId: enrollment?.id ?? null, examId: exam.id, candidateId, status: "submitted",
          startedAt: start, deadlineAt: new Date(start.getTime() + 30 * 60_000), submittedAt: end, lastHeartbeatAt: end,
          activeSessionId: randomUUID(), settings: config, ...extraFields }).returning();
        await tx.insert(attemptQuestions).values([
          { attemptId: attempt.id, questionId: choice.id, sectionId: section.id, position: 1, type: "single", text: choice.text,
            options: options.map(({ id, text: label }) => ({ id, text: label })), answerKey: ["a"], marks: 1, seenAt: start },
          { attemptId: attempt.id, questionId: written.id, sectionId: section.id, position: 2, type: "written", text: QUESTION, options: [], answerKey: [], marks: 4, seenAt: start },
        ]);
        await tx.insert(answers).values([{ attemptId: attempt.id, questionId: choice.id, response: ["a"], seq: 1, savedAt: end },
          { attemptId: attempt.id, questionId: written.id, response: text, seq: 2, savedAt: end }]);
        return attempt.id;
      };
      await sit(identities.candidate, `Average case: ${COPIED}. Worst case is linear.`);
      const second = await sit(identities.candidate2, `I think ${COPIED}, so it is constant on average but linear if keys collide.`);
      for (const [i, text] of HONEST.entries()) await sit(extra[i].id, text);
      // Not compared, however close: an attempt still being written, and the examiner's own sandbox preview (BR-14).
      await sit(extra[HONEST.length].id, `Also ${COPIED}.`, { status: "in_progress", submittedAt: null });
      await sit(identities.examiner2, `Preview: ${COPIED}.`, { isSandbox: true });
      await tx.insert(integrityEvents).values({ attemptId: second, type: "text_inserted", questionId: written.id, at: new Date(start.getTime() + 300_000), meta: { chars: 140 } });
      return { examId: exam.id };
    });
  } finally { await pool.end(); }
}

describe("Written answers that read alike", () => {
  it("lists only the pair sharing unusual wording, marks the shared passage, and only for the owner", async ({ onTestFailed }) => {
    onTestFailed(() => { console.error(serverLogs()); });
    const { examId } = await fixture();
    const [owner, other, candidate] = await Promise.all(["examiner2", "examiner", "candidate"].map(login));
    const api = `/api/exams/${examId}/analytics/similarity`;
    expectCode(await request(api, { cookie: other }), 403, "FORBIDDEN");
    expectCode(await request(api, { cookie: candidate }), 403, "FORBIDDEN");

    const result = await request(api, { cookie: owner });
    expect(result).toMatchObject({ status: 200, data: { writtenQuestions: 1, answersCompared: 5, more: 0 } });
    const pairs = result.data.pairs as Pair[];
    expect(pairs).toHaveLength(1);
    const [pair] = pairs;
    expect(pair).toMatchObject({ questionNumber: 2, reason: "long_passage" });
    expect(pair.longestPassage).toBeGreaterThanOrEqual(12);
    expect([pair.left.candidate, pair.right.candidate].sort()).toEqual(["Candidate", "Other candidate"]);
    for (const side of [pair.left, pair.right]) {
      expect(side.segments.filter((segment) => segment.shared).map((segment) => segment.text)).toEqual([COPIED]);
    }
    const inserted = pair.left.candidate === "Other candidate" ? pair.left : pair.right;
    expect(inserted.signals).toEqual(["text_inserted"]);
    // Evidence only: no score or percentage in the response.
    expect(JSON.stringify(result.data)).not.toMatch(/score|percent|probab|cheat/i);
  });
});
