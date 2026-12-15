import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { examQuestions, examSections, exams, questions, rubrics } from "../../../../db/schema";
import { settings } from "@/lib/contracts/core";
import { connectDatabase } from "@/server/database";
import { databaseUrl, expectCode, identities, login, request, serverLogs } from "./helpers";

async function fixture() {
  const { db, pool } = connectDatabase(databaseUrl);
  const tag = randomUUID().slice(0, 8);
  try {
    return await db.transaction(async (tx) => {
      const config = settings.parse({ sequentialReveal: false, openLimit: null });
      const items = [
        { topic: "Cells", text: "Which organelle releases energy for the cell?", type: "single" as const,
          options: [{ id: "a", text: "Mitochondria", isCorrect: true }, { id: "b", text: "Ribosome", isCorrect: false }] },
        { topic: "Cells", text: "Explain how mitochondria support cellular respiration in eukaryotes.", type: "written" as const, options: [] },
        { topic: "Maths", text: "What is 2 + 2?", type: "single" as const,
          options: [{ id: "a", text: "4", isCorrect: true }, { id: "b", text: "5", isCorrect: false }] },
      ];
      const made = await tx.insert(questions).values(items.map((item) => ({
        ownerId: identities.examiner2, difficulty: 1 as const, marks: 2, course: "", tags: [], ...item,
      }))).returning();
      const now = Date.now();
      const [exam] = await tx.insert(exams).values({
        examinerId: identities.examiner2, title: `Leakage ${tag}`, instructions: "", examType: "assignment", course: "",
        startsAt: new Date(now + 86_400_000), endsAt: new Date(now + 90_000_000), durationMin: 30, totalMarks: 6,
        status: "draft", settings: config,
      }).returning();
      const [section] = await tx.insert(examSections).values({ examId: exam.id, title: "All", position: 1, blueprint: [] }).returning();
      await tx.insert(examQuestions).values(made.map((question, index) => ({
        examId: exam.id, questionId: question.id, sectionId: section.id, position: index + 1,
        snapshot: { type: question.type, text: question.text, topic: question.topic, difficulty: 1 as const, marks: 2, options: question.options },
      })));
      await tx.insert(rubrics).values({
        examId: exam.id, questionId: made[1].id, version: 1, criteria: [],
        modelAnswer: "Mitochondria oxidize fuel to produce ATP for the cell.", authorId: identities.examiner2,
      });
      return { examId: exam.id };
    });
  } finally { await pool.end(); }
}

describe("Cross-question answer leakage", () => {
  it("reports option giveaways only to the exam owner", async ({ onTestFailed }) => {
    onTestFailed(() => { console.error(serverLogs()); });
    const { examId } = await fixture();
    const [owner, other, candidate] = await Promise.all(["examiner2", "examiner", "candidate"].map(login));
    const api = `/api/exams/${examId}/answer-leakage`;
    expectCode(await request(api, { cookie: other }), 403, "FORBIDDEN");
    expectCode(await request(api, { cookie: candidate }), 403, "FORBIDDEN");
    const result = await request(api, { cookie: owner });
    expect(result.status, JSON.stringify(result)).toBe(200);
    expect(result.data.questions).toBe(3);
    expect(result.data.pairs).toEqual(expect.arrayContaining([expect.objectContaining({
      sourceNumber: 1, targetNumber: 2, kind: "option", leaked: "Mitochondria",
    })]));
  });
});
