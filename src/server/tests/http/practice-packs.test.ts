import { describe, expect, it } from "vitest";
import { createDraft, db, expectCode, identities, login, request, serverLogs } from "./helpers";

describe("Study hub: practice packs from the course bank", () => {
  it("keeps packs to the course owner, holds back questions in exams whose results are not out, and shows answers in practice", async ({ onTestFailed }) => {
    onTestFailed(() => { console.error(serverLogs()); });
    const examiner = await login("examiner");
    const other = await login("examiner2");
    const member = await login("candidate2");
    const outsider = await login("candidate");
    const code = `PACK ${Date.now().toString(36).toUpperCase()}`;

    // A graded quiz in the course: its questions form the course bank.
    const draft = await createDraft(examiner, { title: "Pack source quiz", course: code.toLowerCase(), totalMarks: 4, settings: { integrityMode: "standard" } });
    const add = async (data: object) => {
      const made = await request(draft.questions, { cookie: examiner, method: "POST", data });
      expect(made.status, JSON.stringify(made)).toBe(201);
      return made.data.id as string;
    };
    const single = await add({ type: "single", text: "3 + 4", topic: "Arithmetic", difficulty: 1, marks: 1,
      options: [{ id: "a", text: "7", isCorrect: true }, { id: "b", text: "8", isCorrect: false }] });
    const multi = await add({ type: "multi", text: "Pick the even numbers", topic: "Number sense", difficulty: 1, marks: 1,
      options: [{ id: "a", text: "2", isCorrect: true }, { id: "b", text: "3", isCorrect: false }, { id: "c", text: "4", isCorrect: true }] });
    const written = await add({ type: "written", text: "Explain addition.", topic: "Arithmetic", difficulty: 1, marks: 2, options: [] });
    expect((await request(draft.exam + "/publish", { cookie: examiner, method: "POST" })).status).toBe(200);
    expect((await request(draft.exam + "/enrollments", { cookie: examiner, method: "POST", data: { candidates: [{ candidateId: identities.candidate2 }] } })).status).toBe(200);
    const created = await request("/api/courses", { cookie: examiner, method: "POST", data: { code, title: "Practice pack course" } });
    expect(created.status, JSON.stringify(created)).toBe(201);
    const courseId = created.data.id as string;
    const packs = `/api/courses/${courseId}/packs`;

    // The bank: the owner's multiple-choice questions with this course code; the quiz's results are not out, so they are held.
    const bank = await request(packs, { cookie: examiner });
    expect(bank).toMatchObject({ status: 200, data: { packs: [] } });
    expect(bank.data.bank.map((row: { id: string }) => row.id).sort()).toEqual([single, multi].sort());
    expect(bank.data.bank.every((row: { held: boolean }) => row.held)).toBe(true);

    // Owner only; validated input; only bank questions.
    expectCode(await request(packs, { cookie: other }), 403, "FORBIDDEN");
    expectCode(await request(packs, { cookie: member }), 403, "FORBIDDEN");
    expectCode(await request(`/api/courses/${crypto.randomUUID()}/packs`, { cookie: examiner }), 404, "COURSE_NOT_FOUND");
    const pack = { title: "Warm-up", note: "Try these first.", questionIds: [single, multi] };
    expectCode(await request(packs, { cookie: examiner, method: "POST", data: { ...pack, questionIds: [] } }), 400, "VALIDATION_ERROR");
    expectCode(await request(packs, { cookie: examiner, method: "POST", data: { ...pack, questionIds: [single, written] } }), 400, "PACK_QUESTION_INVALID");
    expectCode(await request(packs, { cookie: other, method: "POST", data: pack }), 403, "FORBIDDEN");
    const made = await request(packs, { cookie: examiner, method: "POST", data: pack });
    expect(made.status, JSON.stringify(made)).toBe(201);
    const packId = made.data.id as string;
    expect(await request(packs, { cookie: examiner })).toMatchObject({ status: 200, data: { packs: [{ id: packId, visible: 0, held: 2 }] } });

    // Held back: the student sees no pack and no answers while the quiz's results are not out (BR-05).
    const practice = (cookie: string) => request(`/api/candidate/courses/${courseId}/practice`, { cookie });
    const page = (cookie: string) => request(`/api/candidate/courses/${courseId}`, { cookie });
    expect(await page(member)).toMatchObject({ status: 200, data: { packs: [] } });
    const early = await practice(member);
    expect(early).toMatchObject({ status: 200, data: { questions: [] } });
    expect(JSON.stringify(early.data)).not.toContain("3 + 4");

    // The quiz is listed under its course page for the student.
    const dashboard = await request("/api/candidate/exams", { cookie: member });
    expect([...dashboard.data.available, ...dashboard.data.upcoming, ...dashboard.data.completed])
      .toEqual(expect.arrayContaining([expect.objectContaining({ id: draft.examId, courseId })]));

    // Results out: the pack appears with answers for members only.
    await db.query("update exams set results_published = true, ends_at = now() - interval '1 second' where id = $1", [draft.examId]);
    expect(await page(member)).toMatchObject({ status: 200, data: { packs: [{ id: packId, title: "Warm-up", note: "Try these first.", questions: 2 }] } });
    const open = await practice(member);
    expect(open).toMatchObject({ status: 200, data: { papers: [{ id: packId, title: "Warm-up", questions: 2 }] } });
    const drilled = open.data.questions.find((question: { id: string }) => question.id === single);
    expect(drilled).toMatchObject({ paperId: packId, topic: "Arithmetic", options: expect.arrayContaining([{ id: "a", text: "7", isCorrect: true }]) });
    expectCode(await practice(outsider), 404, "COURSE_NOT_FOUND");

    // Edit and delete: owner only; the pack follows the edit.
    expectCode(await request(`${packs}/${packId}`, { cookie: other, method: "PUT", data: pack }), 403, "FORBIDDEN");
    expect((await request(`${packs}/${packId}`, { cookie: examiner, method: "PUT", data: { title: "Warm-up 2", questionIds: [multi] } })).status).toBe(200);
    expect(await page(member)).toMatchObject({ data: { packs: [{ id: packId, title: "Warm-up 2", note: "", questions: 1 }] } });
    expectCode(await request(`${packs}/${crypto.randomUUID()}`, { cookie: examiner, method: "DELETE" }), 404, "PACK_NOT_FOUND");
    expectCode(await request(`${packs}/${packId}`, { cookie: other, method: "DELETE" }), 403, "FORBIDDEN");
    expect((await request(`${packs}/${packId}`, { cookie: examiner, method: "DELETE" })).status).toBe(200);
    expect(await page(member)).toMatchObject({ data: { packs: [] } });
  }, 90_000);
});
