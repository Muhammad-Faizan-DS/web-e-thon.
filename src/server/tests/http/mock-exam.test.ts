import { describe, expect, it } from "vitest";
import { createDraft, db, expectCode, identities, login, request, serverLogs } from "./helpers";

type Question = { id: string; topic: string; type: string; options: Array<{ isCorrect?: boolean }>; reason: string };

describe("Personal exam simulator", () => {
  it("builds a mock only for course members, from papers released with answers, on syllabus topics", async ({ onTestFailed }) => {
    onTestFailed(() => { console.error(serverLogs()); });
    const examiner = await login("examiner");
    const member = await login("candidate2");
    const outsider = await login("candidate");
    const code = `MOCK ${Date.now().toString(36).toUpperCase()}`;

    const draft = await createDraft(examiner, { title: "Mock pattern midterm", course: code, totalMarks: 4, settings: { integrityMode: "standard" } });
    for (const [text, topic] of [["2x = 4", "Algebra"], ["x + 1 = 3", "Algebra"], ["3 + 4", "Arithmetic"], ["What do leaves make?", "Photosynthesis"]]) {
      const made = await request(draft.questions, { cookie: examiner, method: "POST", data: { type: "single", text, topic, difficulty: 1, marks: 1,
        options: [{ id: "a", text: "Right", isCorrect: true }, { id: "b", text: "Wrong", isCorrect: false }] } });
      expect(made.status, JSON.stringify(made)).toBe(201);
    }
    expect((await request(draft.exam + "/publish", { cookie: examiner, method: "POST" })).status).toBe(200);
    expect((await request(draft.exam + "/enrollments", { cookie: examiner, method: "POST", data: { candidates: [{ candidateId: identities.candidate2 }] } })).status).toBe(200);
    const created = await request("/api/courses", { cookie: examiner, method: "POST", data: { code, title: "Mock course", term: "Fall", outcomes: [],
      weeks: [{ week: 1, topic: "Algebra", outcomes: [] }, { week: 2, topic: "Arithmetic", outcomes: [] }] } });
    expect(created.status, JSON.stringify(created)).toBe(201);
    const path = `/api/candidate/courses/${created.data.id}/mock-exam`;

    expectCode(await request(path, { cookie: outsider }), 404, "COURSE_NOT_FOUND");
    expectCode(await request(path, { cookie: examiner }), 403, "FORBIDDEN");
    // Nothing released yet: no mock.
    expect(await request(path, { cookie: member })).toMatchObject({ status: 200, data: { ready: false, weak: [] } });

    // Released without answers: still nothing to build from (answers are never sent before release, BR-05).
    await db.query("update exams set results_published = true, ends_at = now() - interval '1 second' where id = $1", [draft.examId]);
    const release = (data: object) => request(`/api/courses/${created.data.id}/papers`, { cookie: examiner, method: "POST", data: { examId: draft.examId, acknowledge: true, ...data } });
    expect((await release({})).status).toBe(200);
    expect((await request(path, { cookie: member })).data).toMatchObject({ ready: false });

    // Released with answers: a mock in the paper's pattern, on syllabus topics only.
    expect((await release({ includeAnswers: true })).status).toBe(200);
    const mock = await request(path, { cookie: member });
    expect(mock, JSON.stringify(mock)).toMatchObject({ status: 200, data: { ready: true, offSyllabus: 1, totalMarks: 3,
      pattern: { title: "Mock pattern midterm", questions: 4, totalMarks: 4 } } });
    const questions = mock.data.questions as Question[];
    expect(questions).toHaveLength(3);
    expect(questions.map((item) => item.topic).sort()).toEqual(["Algebra", "Algebra", "Arithmetic"]);
    expect(questions.every((item) => item.options.some((option) => option.isCorrect) && item.reason.startsWith("Pattern question"))).toBe(true);
    expect(mock.data.durationMin).toBeGreaterThanOrEqual(5);
  });
});
