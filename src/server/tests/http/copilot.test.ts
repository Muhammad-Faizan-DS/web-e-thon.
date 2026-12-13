import { describe, expect, it } from "vitest";
import { connectDatabase } from "@/server/database";
import { seedCopilotDemo } from "@/server/copilot-demo";
import { databaseUrl, db, expectCode, identities, login, request, serverLogs } from "./helpers";

type Row = { criterionId: string; points: number; evidence: Array<{ text: string }>; reason: string };

describe("Grading copilot: criteria, suggestions and the examiner's decision (PRD §24.9)", () => {
  it("replays a demo suggestion, checks ownership and bounds, approves through grading and keeps the audit trail", async ({ onTestFailed }) => {
    onTestFailed(() => { console.error(serverLogs()); });
    const seeded = connectDatabase(databaseUrl);
    const exam = await seeded.db.transaction((tx) => seedCopilotDemo(tx, identities.examiner, [identities.candidate, identities.candidate2]));
    await seeded.pool.end();
    const examiner = await login("examiner");
    const other = await login("examiner2");
    const candidate = await login("candidate");
    const admin = await login("admin");
    const api = `/api/exams/${exam.id}/copilot`;

    const state = await request(api, { cookie: examiner });
    expect(state).toMatchObject({ status: 200, data: { ready: true, enabled: false, liveAvailable: false, suggestions: [] } });
    const [qid] = Object.keys(state.data.rubrics);
    expect(state.data.rubrics[qid]).toMatchObject({ version: 1, total: 2 });
    expectCode(await request(api, { cookie: other }), 403, "FORBIDDEN");
    expectCode(await request(api, { cookie: candidate }), 403, "FORBIDDEN");

    const queue = await request(`/api/exams/${exam.id}/grading`, { cookie: examiner });
    const attemptOf = (name: string) => queue.data.attempts.find((item: { candidate: string }) => item.candidate === name).id as string;
    const [partial, correct] = [attemptOf("Candidate"), attemptOf("Other candidate")];
    const suggest = (cookie: string, attemptId: string) => request(api + "/suggestions", { cookie, method: "POST", data: { attemptId, qid } });
    expectCode(await suggest(other, partial), 403, "FORBIDDEN");
    expectCode(await suggest(candidate, partial), 403, "FORBIDDEN");

    // Demo replay: the first criterion quotes the percentage, the second explains the denominator error.
    const first = await suggest(examiner, partial);
    expect(first, JSON.stringify(first)).toMatchObject({ status: 201, data: { source: "demo_replay", status: "draft", total: 1, stale: false } });
    const [c1, c2] = first.data.criteria as Row[];
    expect(c1).toMatchObject({ criterionId: "c1", points: 1, evidence: [{ text: "8/10 = 80%" }] });
    expect(c2).toMatchObject({ criterionId: "c2", points: 0, reason: expect.stringMatching(/denominator/i) });
    const approve = (id: string, criteria: object[], extra: object = {}) => request(`${api}/suggestions/${id}/approve`, { cookie: examiner, method: "POST",
      data: { criteria, feedback: "Right number; that sentence describes recall.", ...extra } });
    expectCode(await approve(first.data.id, [{ criterionId: "c1", points: 1 }, { criterionId: "c2", points: 1.5 }]), 400, "MARKS_OUT_OF_RANGE");
    expectCode(await approve(first.data.id, [{ criterionId: "c1", points: 1 }]), 400, "CRITERIA_MISMATCH");
    expectCode(await request(`${api}/suggestions/${first.data.id}/approve`, { cookie: other, method: "POST",
      data: { criteria: [{ criterionId: "c1", points: 1 }, { criterionId: "c2", points: 0 }] } }), 403, "FORBIDDEN");
    // Edit, then approve: the mark goes through the normal grading action.
    expect(await approve(first.data.id, [{ criterionId: "c1", points: 1 }, { criterionId: "c2", points: 0.25 }]))
      .toMatchObject({ status: 200, data: { marks: 1.25, score: 1.25, edited: true } });
    expectCode(await approve(first.data.id, [{ criterionId: "c1", points: 1 }, { criterionId: "c2", points: 0 }]), 409, "SUGGESTION_DECIDED");
    const graded = await request(`/api/exams/${exam.id}/grading`, { cookie: examiner });
    expect(graded.data.attempts.find((item: { id: string }) => item.id === partial)).toMatchObject({ score: 1.25,
      questions: [expect.objectContaining({ awarded: 1.25, feedback: "Right number; that sentence describes recall." })] });
    const after = await request(api, { cookie: examiner });
    expect(after.data.suggestions.find((item: { attemptId: string }) => item.attemptId === partial))
      .toMatchObject({ status: "approved", decider: "Examiner", final: [{ criterionId: "c1", points: 1 }, { criterionId: "c2", points: 0.25 }] });
    const log = (await request("/api/audit", { cookie: admin })).data as Array<{ action: string; entityId: string; after: { edited?: boolean; source?: string } }>;
    expect(log).toEqual(expect.arrayContaining([
      expect.objectContaining({ action: "grade_suggested", entityId: partial, after: expect.objectContaining({ source: "demo_replay" }) }),
      expect.objectContaining({ action: "answer_graded", entityId: partial }),
      expect.objectContaining({ action: "grade_suggestion_approved", entityId: partial, after: expect.objectContaining({ edited: true, total: 1.25 }) }),
    ]));

    // Changing the criteria makes older suggestions stale: they cannot be approved.
    const second = await suggest(examiner, correct);
    expect(second).toMatchObject({ status: 201, data: { total: 2 } });
    const rubric = (criteria: object[]) => request(`${api}/rubrics/${qid}`, { cookie: examiner, method: "PUT", data: { criteria } });
    expectCode(await rubric([{ label: "Calculates precision", points: 1 }]), 400, "RUBRIC_TOTAL");
    expectCode(await request(`${api}/rubrics/${qid}`, { cookie: other, method: "PUT", data: { criteria: [{ label: "Mine now", points: 2 }] } }), 403, "FORBIDDEN");
    expect(await rubric([{ id: "c1", label: "Calculates precision: 8 / 10", points: 1 }, { id: "c2", label: "Explains precision in words", points: 1 }]))
      .toMatchObject({ status: 200, data: { version: 2 } });
    expect((await request(api, { cookie: examiner })).data.suggestions.find((item: { id: string }) => item.id === second.data.id)).toMatchObject({ stale: true });
    expectCode(await approve(second.data.id, [{ criterionId: "c1", points: 1 }, { criterionId: "c2", points: 1 }]), 409, "SUGGESTION_STALE");

    // "Needs review" parks a fresh suggestion with a note; no mark changes.
    const third = await suggest(examiner, correct);
    expect(await request(`${api}/suggestions/${third.data.id}/review`, { cookie: examiner, method: "POST", data: { note: "Check the wording." } }))
      .toMatchObject({ status: 200, data: { status: "needs_review" } });
    expect((await request(`/api/exams/${exam.id}/grading`, { cookie: examiner })).data.attempts.find((item: { id: string }) => item.id === correct))
      .toMatchObject({ score: null });

    // Live AI needs the exam's opt-in and a server key; answers that are not the demo's are never replayed.
    await db.query("update answers set response = to_jsonb($1::text) where attempt_id = $2", ["A different answer about precision.", correct]);
    expectCode(await suggest(examiner, correct), 409, "COPILOT_OFF");
    expectCode(await request(api + "/settings", { cookie: other, method: "PUT", data: { gradingEnabled: true } }), 403, "FORBIDDEN");
    expect(await request(api + "/settings", { cookie: examiner, method: "PUT", data: { gradingEnabled: true } })).toMatchObject({ status: 200, data: { enabled: true } });
    expectCode(await suggest(examiner, correct), 503, "COPILOT_NO_KEY");
    // Agreement: the one approval was edited upwards; the other answer was sent to Needs review. Demo replays stay apart from live AI.
    const agreement = await request(api + "/agreement", { cookie: examiner });
    expect(agreement).toMatchObject({ status: 200, data: { ready: true, live: { answers: 0, decided: 0 },
      demo: { answers: 2, decided: 1, unchanged: 0, edited: 1, raised: 1, meanAbsoluteDifference: 0.25, referrals: 1, pending: 0,
        rows: [expect.objectContaining({ suggested: 1, final: 1.25, difference: 0.25, changedCriteria: ["c2"] })] } } });
    expectCode(await request(api + "/agreement", { cookie: other }), 403, "FORBIDDEN");
    expectCode(await request(api + "/agreement", { cookie: candidate }), 403, "FORBIDDEN");
    // Candidates never see suggestions or criteria.
    expect(JSON.stringify(await request("/api/candidate/results", { cookie: candidate }))).not.toMatch(/criteri|suggest/i);
  });
});
