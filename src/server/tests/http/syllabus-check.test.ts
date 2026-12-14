import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { courses, examQuestions, examSections, exams, questions } from "../../../../db/schema";
import { settings } from "@/lib/contracts/core";
import { connectDatabase } from "@/server/database";
import { databaseUrl, expectCode, identities, login, request, serverLogs } from "./helpers";

type Checked = { number: number; topic: string; verdict: string; missing: string[]; foundIn: string[] };

/** A draft exam with three questions; the course page taught two of their topics. */
async function fixture(withCourse: boolean) {
  const { db, pool } = connectDatabase(databaseUrl);
  const code = `SYL-${randomUUID().slice(0, 6).toUpperCase()}`;
  try {
    return await db.transaction(async (tx) => {
      if (withCourse) await tx.insert(courses).values({ ownerId: identities.examiner2, code, title: "Introductory biology",
        outcomes: [{ id: "CLO1", text: "Describe cell structure", topics: ["Cells"] }],
        weeks: [{ week: 1, topic: "Cells", notes: "Nucleus, mitochondria, cell membrane.", outcomes: ["CLO1"] },
          { week: 2, topic: "Photosynthesis", notes: "Light reactions in chloroplasts produce glucose and oxygen.", outcomes: [] }] });
      const config = settings.parse({ sequentialReveal: false, openLimit: null });
      const items = [
        { topic: "Cells", text: "Which organelle releases energy for the cell?", options: [{ id: "a", text: "Mitochondria", isCorrect: true }, { id: "b", text: "Ribosome", isCorrect: false }], type: "single" as const },
        { topic: "Photosynthesis", text: "What do light reactions in chloroplasts produce?", options: [], type: "written" as const },
        { topic: "Genetics", text: "Describe Mendel's law of segregation using a pea plant cross.", options: [], type: "written" as const },
      ];
      const made = await tx.insert(questions).values(items.map((item) => ({ ownerId: identities.examiner2, difficulty: 1 as const, marks: 2, course: code, tags: [], ...item }))).returning();
      const now = Date.now();
      const [exam] = await tx.insert(exams).values({ examinerId: identities.examiner2, title: `Syllabus fixture ${code}`, instructions: "",
        examType: "assignment", course: code, startsAt: new Date(now + 86_400_000), endsAt: new Date(now + 90_000_000), durationMin: 30, totalMarks: 6,
        status: "draft", settings: config }).returning();
      const [section] = await tx.insert(examSections).values({ examId: exam.id, title: "All", position: 1, blueprint: [] }).returning();
      await tx.insert(examQuestions).values(made.map((question, index) => ({ examId: exam.id, questionId: question.id, sectionId: section.id, position: index + 1,
        snapshot: { type: question.type, text: question.text, topic: question.topic, difficulty: 1 as const, marks: 2, options: question.options } })));
      return { examId: exam.id };
    });
  } finally { await pool.end(); }
}

describe("Out-of-syllabus check", () => {
  it("highlights the question not found in what was taught, only for the owner", async ({ onTestFailed }) => {
    onTestFailed(() => { console.error(serverLogs()); });
    const { examId } = await fixture(true);
    const [owner, other, candidate] = await Promise.all(["examiner2", "examiner", "candidate"].map(login));
    const api = `/api/exams/${examId}/syllabus-check`;
    expectCode(await request(api, { cookie: other }), 403, "FORBIDDEN");
    expectCode(await request(api, { cookie: candidate }), 403, "FORBIDDEN");

    const result = await request(api, { cookie: owner });
    expect(result).toMatchObject({ status: 200, data: { notFound: 1, partly: 0, basis: { course: { title: "Introductory biology", weeks: 2 }, lectureFiles: [] } } });
    const checked = result.data.questions as Checked[];
    expect(checked.map(({ number, verdict }) => [number, verdict])).toEqual([[1, "taught"], [2, "taught"], [3, "not_found"]]);
    expect(checked[1].foundIn).toContain("Week 2");
    expect(checked[2].missing).toEqual(expect.arrayContaining(["genetic", "mendel", "segregation"]));
  });

  it("says there is nothing to compare with when no course page or lecture file exists", async () => {
    const { examId } = await fixture(false);
    const result = await request(`/api/exams/${examId}/syllabus-check`, { cookie: await login("examiner2") });
    expect(result).toMatchObject({ status: 200, data: { notFound: 0, basis: { course: null, parts: 0 } } });
  });
});
