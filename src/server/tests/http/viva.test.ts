import { describe, expect, it } from "vitest";
import { connectDatabase } from "@/server/database";
import { DEMO_MODEL_ANSWER, DEMO_QUESTION, seedCopilotDemo } from "@/server/copilot-demo";
import { databaseUrl, expectCode, identities, login, request, serverLogs } from "./helpers";

type Turn = { turn: number; question: string; source: string; answer: string | null };

describe("Typed viva: one question at a time after submission (PRD §24.10)", () => {
  it("asks, survives refresh and retries, completes, and stays separate from the written mark", async ({ onTestFailed }) => {
    onTestFailed(() => { console.error(serverLogs()); });
    // Its own copy of the demo exam (owned by the second examiner), so the copilot test's changes do not matter.
    const seeded = connectDatabase(databaseUrl);
    const exam = await seeded.db.transaction((tx) => seedCopilotDemo(tx, identities.examiner2, [identities.candidate, identities.candidate2]));
    await seeded.pool.end();
    const owner = await login("examiner2");
    const other = await login("examiner");
    const candidate = await login("candidate");
    const candidate2 = await login("candidate2");
    const admin = await login("admin");
    const api = `/api/exams/${exam.id}/viva`;

    const state = await request(api, { cookie: owner });
    expect(state).toMatchObject({ status: 200, data: { ready: true, enabled: true, aiQuestions: false, sessions: [] } });
    expect(state.data.writtenQuestions).toHaveLength(1);
    expectCode(await request(api, { cookie: other }), 403, "FORBIDDEN");
    expectCode(await request(api, { cookie: candidate }), 403, "FORBIDDEN");

    const queue = await request(`/api/exams/${exam.id}/grading`, { cookie: owner });
    const attemptOf = (name: string) => queue.data.attempts.find((item: { candidate: string }) => item.candidate === name).id as string;
    const [mine, theirs] = [attemptOf("Candidate"), attemptOf("Other candidate")];
    const viva = `/api/attempts/${mine}/viva`;

    // Only the candidate who sat the attempt can open it.
    expectCode(await request(viva, { cookie: candidate2 }), 403, "FORBIDDEN");
    expectCode(await request(viva, { cookie: owner }), 403, "FORBIDDEN");
    const before = await request(viva, { cookie: candidate });
    expect(before).toMatchObject({ status: 200, data: { available: true, status: "not_started", reason: null, question: DEMO_QUESTION, turns: [] } });
    expect(JSON.stringify(before.data)).not.toContain(DEMO_MODEL_ANSWER);
    expect(JSON.stringify(before.data)).not.toMatch(/answerKey|criteri|rubric/i);
    expect((await request("/api/candidate/vivas", { cookie: candidate })).data).toEqual(expect.arrayContaining([expect.objectContaining({ attemptId: mine, started: false })]));
    expectCode(await request(viva + "/answers", { cookie: candidate, method: "POST", data: { turn: 1, answer: "Too early." } }), 409, "VIVA_NOT_STARTED");

    // Start twice (double click / refresh): one session, one stored first question.
    const started = await request(viva, { cookie: candidate, method: "POST" });
    expect(started).toMatchObject({ status: 200, data: { status: "open", currentTurn: 1, canAnswer: true } });
    const first = started.data.turns[0] as Turn;
    expect(first).toMatchObject({ turn: 1, source: "prepared", answer: null });
    const again = await request(viva, { cookie: candidate, method: "POST" });
    expect(again.data.turns).toEqual([first]);
    expect((await request(viva, { cookie: candidate })).data).toMatchObject({ currentTurn: 1, turns: [first] });

    const answer = (turn: number, text: string, cookie = candidate) => request(viva + "/answers", { cookie, method: "POST", data: { turn, answer: text } });
    expectCode(await answer(2, "Skipping ahead."), 409, "TURN_NOT_ASKED");
    expectCode(await answer(1, "Not mine.", candidate2), 403, "FORBIDDEN");
    expectCode(await request(viva + "/answers", { cookie: candidate, method: "POST", data: { turn: 1, answer: "" } }), 400, "VALIDATION_ERROR");
    const reply = "Those are the ten orders the filter flagged; eight of them really were fraud.";
    const second = await answer(1, reply);
    expect(second).toMatchObject({ status: 200, data: { status: "open", currentTurn: 2 } });
    expect(second.data.turns).toHaveLength(2);
    // The same reply again (a retry) makes no new turn; a different one is refused.
    expect((await answer(1, `  ${reply} `)).data.turns).toHaveLength(2);
    expectCode(await answer(1, "Something else entirely."), 409, "TURN_ANSWERED");
    const done = await answer(2, "Eight of the twenty fraud orders were caught, so 40%; that is recall, not precision.");
    expect(done).toMatchObject({ status: 200, data: { status: "completed", currentTurn: null, canAnswer: false } });
    expect(done.data.turns.map((turn: Turn) => turn.answer)).toEqual([reply, expect.stringMatching(/recall/)]);
    expectCode(await answer(2, "Changing my mind."), 409, "TURN_ANSWERED");
    expect((await request("/api/candidate/vivas", { cookie: candidate })).data.some((row: { attemptId: string }) => row.attemptId === mine)).toBe(false);

    // The examiner reads it next to the answer; the viva note never changes the written mark.
    const transcript = await request(api, { cookie: owner });
    const session = transcript.data.sessions.find((row: { attemptId: string }) => row.attemptId === mine);
    expect(session).toMatchObject({ status: "completed", reviewOutcome: null, turns: [expect.objectContaining({ turn: 1 }), expect.objectContaining({ turn: 2 })] });
    const review = (cookie: string, data: object) => request(`${api}/${session.id}/review`, { cookie, method: "POST", data });
    expectCode(await review(other, { outcome: "consistent" }), 403, "FORBIDDEN");
    expectCode(await review(owner, { outcome: "great" }), 400, "VALIDATION_ERROR");
    expect(await review(owner, { outcome: "consistent", note: "Explains the denominator well." })).toMatchObject({ status: 200, data: { outcome: "consistent" } });
    expect((await request(api, { cookie: owner })).data.sessions.find((row: { id: string }) => row.id === session.id))
      .toMatchObject({ reviewOutcome: "consistent", reviewNote: "Explains the denominator well.", reviewer: "Other examiner" });
    const graded = await request(`/api/exams/${exam.id}/grading`, { cookie: owner });
    expect(graded.data.attempts.find((item: { id: string }) => item.id === mine)).toMatchObject({ score: null, questions: [expect.objectContaining({ awarded: null })] });

    // An open viva cannot be reviewed; switching the viva off stops new ones.
    const theirViva = `/api/attempts/${theirs}/viva`;
    const opened = await request(theirViva, { cookie: candidate2, method: "POST" });
    expect(opened).toMatchObject({ status: 200, data: { status: "open" } });
    const open = (await request(api, { cookie: owner })).data.sessions.find((row: { attemptId: string }) => row.attemptId === theirs);
    expectCode(await request(`${api}/${open.id}/review`, { cookie: owner, method: "POST", data: { outcome: "follow_up" } }), 409, "VIVA_OPEN");
    expectCode(await request(api + "/settings", { cookie: other, method: "PUT", data: { enabled: false } }), 403, "FORBIDDEN");
    expect(await request(api + "/settings", { cookie: owner, method: "PUT", data: { enabled: false } })).toMatchObject({ status: 200, data: { enabled: false } });
    expect((await request(theirViva, { cookie: candidate2 })).data).toMatchObject({ reason: "This exam has no viva.", canAnswer: false });
    expectCode(await request(theirViva + "/answers", { cookie: candidate2, method: "POST", data: { turn: 1, answer: "Still here." } }), 409, "VIVA_CLOSED");

    const log = (await request("/api/audit", { cookie: admin })).data as Array<{ action: string; entityId: string }>;
    for (const action of ["viva_started", "viva_answered", "viva_reviewed", "viva_disabled"]) {
      expect(log.some((row) => row.action === action), action).toBe(true);
    }
  });
});
