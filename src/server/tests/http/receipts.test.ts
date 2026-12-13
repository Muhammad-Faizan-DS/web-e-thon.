import { describe, expect, it } from "vitest";
import { activate, createDraft, db, expectCode, login, request, serverLogs } from "./helpers";

type Receipt = { code: string; answered: number; total: number; submittedBy: string; fingerprint: string;
  questions: Array<{ number: number; answered: boolean; revision: number }>; check: { intact: boolean; signed: boolean } };

describe("Submission receipts: exactly what counted, signed at submission", () => {
  it("issues on submit, is private to the candidate and the exam's staff, and shows any later change", async ({ onTestFailed }) => {
    onTestFailed(() => { console.error(serverLogs()); });
    const [examiner, other, candidate, otherCandidate, admin] = await Promise.all(["examiner", "examiner2", "candidate2", "candidate", "admin"].map(login));
    const draft = await createDraft(examiner, { title: "Receipt exam", totalMarks: 4, settings: { integrityMode: "standard", sequentialReveal: false, openLimit: null } });
    const add = async (data: object) => expect((await request(draft.questions, { cookie: examiner, method: "POST", data: { topic: "Receipts", difficulty: 1, ...data } })).status).toBe(201);
    await add({ type: "single", text: "Single", marks: 1, options: [{ id: "a", text: "yes", isCorrect: true }, { id: "b", text: "no", isCorrect: false }] });
    await add({ type: "written", text: "Written", marks: 2, options: [] });
    await add({ type: "single", text: "Skipped", marks: 1, options: [{ id: "a", text: "yes", isCorrect: true }, { id: "b", text: "no", isCorrect: false }] });
    const exam = await activate(examiner, draft);
    const started = await exam.start(candidate);
    expect(started.status, JSON.stringify(started)).toBe(201);
    const attemptId: string = started.data.id;
    const sessionId: string = started.data.sessionId;
    const a = "/api/attempts/" + attemptId;
    const receiptUrl = a + "/receipt";
    const shown = await Promise.all([1, 2, 3].map((n) => request(`${a}/questions/${n}`, { cookie: candidate, headers: { "x-exam-session-id": sessionId } })));
    const qid = (text: string) => shown.find(({ data }) => data.text === text)!.data.id as string;
    const save = (answers: object[]) => request(a + "/answers", { cookie: candidate, method: "PUT", data: { sessionId, answers } });
    expect((await save([{ qid: qid("Single"), seq: 1, response: "b" }, { qid: qid("Written"), seq: 1, response: "First draft" }])).status).toBe(200);
    expect((await save([{ qid: qid("Single"), seq: 2, response: "a" }, { qid: qid("Written"), seq: 2, response: "Final words" }])).status).toBe(200);

    // Not before the exam closes.
    expectCode(await request(receiptUrl, { cookie: candidate }), 409, "RECEIPT_NOT_READY");
    expect((await request(a + "/submit", { cookie: candidate, method: "POST", data: { sessionId } })).status).toBe(200);
    const issued = await db.query<{ code: string; issued_at: Date }>("select code, issued_at from receipts where attempt_id = $1", [attemptId]);
    expect(issued.rows).toHaveLength(1); // issued in the submit itself, not on first view

    const first = await request(receiptUrl, { cookie: candidate });
    expect(first).toMatchObject({ status: 200, data: { code: issued.rows[0].code, answered: 2, total: 3, submittedBy: "candidate", check: { intact: true, signed: true } } });
    const receipt = first.data as Receipt;
    expect(receipt.code).toMatch(/^FM-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/);
    expect(receipt.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(receipt.questions.map(({ answered, revision }) => [answered, revision]).sort()).toEqual([[false, 0], [true, 2], [true, 2]]);
    // It lists what counted, never the answer key or the answers' marks.
    expect(JSON.stringify(receipt)).not.toMatch(/isCorrect|answerKey|awarded|score/i);

    // The candidate who sat it, the exam's examiner and an admin can open it; nobody else.
    expectCode(await request(receiptUrl, { cookie: otherCandidate }), 403, "FORBIDDEN");
    expectCode(await request(receiptUrl, { cookie: other }), 403, "FORBIDDEN");
    for (const cookie of [examiner, admin]) expect((await request(receiptUrl, { cookie })).data).toMatchObject({ code: receipt.code, check: { intact: true } });

    // Grading adds marks beside the answers (and a row for a blank question when it is zeroed): still intact.
    await db.query("update answers set awarded_cents = 100, feedback = 'Good' where attempt_id = $1", [attemptId]);
    await db.query("insert into answers (attempt_id, question_id, zeroed) values ($1, $2, true) on conflict do nothing", [attemptId, qid("Skipped")]);
    expect((await request(receiptUrl, { cookie: candidate })).data).toMatchObject({ code: receipt.code, check: { intact: true } });

    // A changed answer after submission shows at once, and the receipt itself does not move.
    await db.query(`update answers set response = '"Somebody else''s words"' where attempt_id = $1 and question_id = $2`, [attemptId, qid("Written")]);
    expect((await request(receiptUrl, { cookie: candidate })).data).toMatchObject({ code: receipt.code, fingerprint: receipt.fingerprint, check: { intact: false, signed: true } });
    await db.query(`update answers set response = '"Final words"' where attempt_id = $1 and question_id = $2`, [attemptId, qid("Written")]);
    expect((await request(receiptUrl, { cookie: candidate })).data.check.intact).toBe(true);
    // A receipt edited in the database fails its signature check.
    await db.query("update receipts set digest = repeat('0', 64) where attempt_id = $1", [attemptId]);
    expect((await request(receiptUrl, { cookie: candidate })).data.check).toMatchObject({ intact: false, signed: false });
  });

  it("gives an attempt that closed on its own a receipt the first time it is asked for", async ({ onTestFailed }) => {
    onTestFailed(() => { console.error(serverLogs()); });
    const [examiner, candidate] = await Promise.all(["examiner", "candidate2"].map(login));
    const draft = await createDraft(examiner, { title: "Receipt timeout", totalMarks: 1, settings: { integrityMode: "standard", sequentialReveal: false, openLimit: null } });
    expect((await request(draft.questions, { cookie: examiner, method: "POST", data: { topic: "Receipts", difficulty: 1, type: "written", text: "Only", marks: 1, options: [] } })).status).toBe(201);
    const started = await (await activate(examiner, draft)).start(candidate);
    const attemptId: string = started.data.id;
    await db.query("update attempts set status = 'auto_submitted', submitted_at = deadline_at where id = $1", [attemptId]);
    expect((await db.query("select 1 from receipts where attempt_id = $1", [attemptId])).rowCount).toBe(0);
    const receipt = await request(`/api/attempts/${attemptId}/receipt`, { cookie: candidate });
    expect(receipt).toMatchObject({ status: 200, data: { answered: 0, total: 1, submittedBy: "time_limit", check: { intact: true } } });
    expect((await request(`/api/attempts/${attemptId}/receipt`, { cookie: candidate })).data.code).toBe(receipt.data.code);
  });
});
