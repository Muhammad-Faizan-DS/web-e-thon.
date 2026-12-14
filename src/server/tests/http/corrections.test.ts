import { hash } from "bcryptjs";
import { describe, expect, it } from "vitest";
import { activate, createDraft, db, expectCode, login, password, request, serverLogs } from "./helpers";

type Row = { attemptId: string; candidate: string; current: number; proposed: number; change: "raise" | "lower" | "same" };

describe("One appeal fixes everyone's marks: a question correction, approved by the examiner", () => {
  it("previews every affected candidate, changes only the approved ones, and resolves the appeal", async ({ onTestFailed }) => {
    onTestFailed(() => { console.error(serverLogs()); });
    // Three candidates of its own, so other tests' result lists stay as they expect.
    const passwordHash = await hash(password, 4);
    const made = await db.query(`insert into users (role, name, email, password_hash) values
      ('candidate', 'Appeal A', 'appeal-a@example.test', $1), ('candidate', 'Appeal B', 'appeal-b@example.test', $1),
      ('candidate', 'Appeal C', 'appeal-c@example.test', $1) returning id, email`, [passwordHash]);
    const idOf = (email: string) => made.rows.find((row) => row.email === email).id as string;
    const [examiner, other, a, b, c] = await Promise.all(["examiner", "examiner2", "appeal-a", "appeal-b", "appeal-c"].map(login));

    const draft = await createDraft(examiner, { title: "Appeal exam", totalMarks: 3, settings: { integrityMode: "standard", sequentialReveal: false, openLimit: null } });
    const add = (data: object) => request(draft.questions, { cookie: examiner, method: "POST", data: { topic: "Appeals", difficulty: 1, ...data } });
    expect((await add({ type: "single", text: "Faulty", marks: 2, options: [{ id: "a", text: "Key", isCorrect: true }, { id: "b", text: "Also right", isCorrect: false }, { id: "c", text: "Wrong", isCorrect: false }] })).status).toBe(201);
    expect((await add({ type: "single", text: "Fine", marks: 1, options: [{ id: "a", text: "Yes", isCorrect: true }, { id: "b", text: "No", isCorrect: false }] })).status).toBe(201);
    const exam = await activate(examiner, draft);
    // activate() enrols candidate2; enrol and key our three as well.
    const enrolled = await request(exam.exam + "/enrollments", { cookie: examiner, method: "POST", data: { candidates: ["appeal-a", "appeal-b", "appeal-c"].map((name) => ({ candidateId: idOf(name + "@example.test") })) } });
    const keys = await request(exam.exam + "/keys", { cookie: examiner, method: "POST", data: { enrollmentIds: enrolled.data.map((row: { id: string }) => row.id) } });
    const sit = async (cookie: string, key: string, faulty: string) => {
      const started = await exam.start(cookie, key);
      expect(started.status, JSON.stringify(started)).toBe(201);
      const attempt = "/api/attempts/" + started.data.id;
      const shown = await Promise.all([1, 2].map((n) => request(`${attempt}/questions/${n}`, { cookie, headers: { "x-exam-session-id": started.data.sessionId } })));
      const qid = (text: string) => shown.find(({ data }) => data.text === text)!.data.id as string;
      expect((await request(attempt + "/answers", { cookie, method: "PUT", data: { sessionId: started.data.sessionId, answers: [
        { qid: qid("Faulty"), seq: 1, response: faulty }, { qid: qid("Fine"), seq: 1, response: "a" }] } })).status).toBe(200);
      expect((await request(attempt + "/submit", { cookie, method: "POST", data: { sessionId: started.data.sessionId } })).status).toBe(200);
      return { attemptId: started.data.id as string, faultyId: qid("Faulty") };
    };
    const keyFor = (email: string) => {
      const enrollment = enrolled.data.find((row: { candidateId: string }) => row.candidateId === idOf(email));
      return keys.data.find((row: { enrollmentId: string }) => row.enrollmentId === enrollment.id).key as string;
    };
    const sa = await sit(a, keyFor("appeal-a@example.test"), "a"); // had the key: 2
    const sb = await sit(b, keyFor("appeal-b@example.test"), "b"); // the other right answer: 0 → 2
    const sc = await sit(c, keyFor("appeal-c@example.test"), "c"); // wrong either way: 0
    const faulty = sa.faultyId;

    // Close the window and publish, as after a real exam.
    await db.query("update exams set ends_at = now() - interval '1 minute' where id = $1", [exam.examId]);
    expect((await request(exam.exam + "/results/publish", { cookie: examiner, method: "POST" })).status).toBe(200);
    const appeal = await request("/api/disputes", { cookie: b, method: "POST", data: { examId: exam.examId, category: "grading",
      subject: "Option b is also right", body: "Both a and b satisfy the question as written." } });
    expect(appeal.status).toBe(201);

    const api = exam.exam + "/corrections";
    // Owner only, server-side.
    expectCode(await request(api, { cookie: other }), 403, "FORBIDDEN");
    expectCode(await request(api, { cookie: b }), 403, "FORBIDDEN");
    const overview = await request(api, { cookie: examiner });
    expect(overview.status).toBe(200);
    expect(overview.data.questions.map((q: { text: string }) => q.text).sort()).toEqual(["Faulty", "Fine"]);
    expect(overview.data.appeals).toEqual([expect.objectContaining({ id: appeal.data.id, candidate: "Appeal B" })]);

    // Bad corrections are refused.
    expectCode(await request(api + "/preview", { cookie: examiner, method: "POST", data: { questionId: faulty, kind: "accept_also", options: ["a"] } }), 400, "INVALID_CORRECTION");
    expectCode(await request(api + "/preview", { cookie: examiner, method: "POST", data: { questionId: faulty, kind: "accept_also", options: ["z"] } }), 400, "UNKNOWN_OPTION");

    // accept_also: only B goes up. Nothing changes yet.
    const accept = await request(api + "/preview", { cookie: examiner, method: "POST", data: { questionId: faulty, kind: "accept_also", options: ["b"] } });
    expect(accept.data).toMatchObject({ raise: 1, lower: 0, same: 2 });
    const rows = accept.data.candidates as Row[];
    expect(rows.find((row) => row.attemptId === sb.attemptId)).toMatchObject({ current: 0, proposed: 2, change: "raise" });
    expect(rows.find((row) => row.attemptId === sa.attemptId)).toMatchObject({ current: 2, proposed: 2, change: "same" });
    expect((await request("/api/candidate/results", { cookie: b })).data.find((r: { id: string }) => r.id === sb.attemptId).score).toBe(1);

    // replace_key would lower A: shown, and applied only to whom the examiner ticks.
    const replace = await request(api + "/preview", { cookie: examiner, method: "POST", data: { questionId: faulty, kind: "replace_key", options: ["b"] } });
    expect(replace.data).toMatchObject({ raise: 1, lower: 1 });
    expectCode(await request(api, { cookie: examiner, method: "POST", data: { questionId: faulty, kind: "accept_also", options: ["b"],
      reason: "Option b is also right as written.", attemptIds: [sa.attemptId] } }), 409, "NOTHING_TO_CHANGE");

    const applied = await request(api, { cookie: examiner, method: "POST", data: { questionId: faulty, kind: "accept_also", options: ["b"],
      reason: "Option b also satisfies the question as written.", attemptIds: [sb.attemptId], disputeId: appeal.data.id } });
    expect(applied).toMatchObject({ status: 200, data: { applied: 1, raised: 1, lowered: 0 } });

    // B's published result moved, with a regrade notice and the reason; A and C are untouched.
    const results = (await request("/api/candidate/results", { cookie: b })).data.find((r: { id: string }) => r.id === sb.attemptId);
    expect(results.score).toBe(3);
    const q = results.questions.find((row: { text: string }) => row.text === "Faulty");
    expect(q).toMatchObject({ awarded: 2, regradedAt: expect.any(String), feedback: expect.stringContaining("Option b also satisfies") });
    expect((await request("/api/candidate/results", { cookie: a })).data.find((r: { id: string }) => r.id === sa.attemptId).score).toBe(3);
    expect((await request("/api/candidate/results", { cookie: c })).data.find((r: { id: string }) => r.id === sc.attemptId).score).toBe(1);

    // The appeal is resolved with what changed; the history and audit log record it.
    const disputes = (await request("/api/disputes", { cookie: b })).data;
    expect(disputes.find((row: { id: string }) => row.id === appeal.data.id)).toMatchObject({ status: "resolved", response: expect.stringContaining("1 candidate's mark was updated") });
    expect((await request(api, { cookie: examiner })).data).toMatchObject({ appeals: [], history: [expect.objectContaining({ kind: "accept_also", applied: 1, raised: 1 })] });
    const logged = await db.query("select action from audit_log where entity_id in ($1, $2) and action in ('answer_corrected', 'question_corrected')", [sb.attemptId, exam.examId]);
    expect(logged.rows.map((row) => row.action).sort()).toEqual(["answer_corrected", "question_corrected"]);
  });
});
