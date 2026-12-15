import { describe, expect, it } from "vitest";
import { login, request, expectCode, createDraft, activate, beginRules, db, serverLogs, identities, cronSecret } from "./helpers";

describe("Taking an exam: ownership, keys, saving, the heartbeat, deadlines and question release", () => {
  it("enforces ownership, key lockout, deadline, question release, saves and exactly-once submit", async ({ onTestFailed }) => {
    onTestFailed(() => { console.error(serverLogs()); });
    expectCode(await request("/api/exams"), 401, "UNAUTHENTICATED");
    const examiner = await login("examiner");
    const otherExaminer = await login("examiner2");
    const candidate = await login("candidate");
    const otherCandidate = await login("candidate2");
    expectCode(await request("/api/exams", { cookie: candidate }), 403, "FORBIDDEN");

    const question = {
      type: "single", text: "Which number is even?", topic: "Arithmetic", difficulty: 1, marks: 2,
      options: [{ id: "a", text: "2", isCorrect: true }, { id: "b", text: "3", isCorrect: false }],
    };
    const endsAt = new Date(Date.now() + 120_000).toISOString();
    const draft = await createDraft(examiner, { title: "Phase one integration", endsAt,
      durationMin: 30, totalMarks: 4, settings: { openLimit: 1, sequentialReveal: true, blueprint: [{ topic: "Arithmetic", difficulty: 1, count: 2 }] },
    });
    const questionIds = [];
    for (const text of ["Which number is even?", "Select the even number."]) {
      const made = await request(draft.questions, { cookie: examiner, method: "POST", data: { ...question, text } });
      expect(made.status, JSON.stringify(made)).toBe(201);
      questionIds.push(made.data.id);
    }
    const e = draft.exam;
    expectCode(await request(e + "/checklist", { cookie: otherExaminer }), 403, "FORBIDDEN");
    expect(await request(e + "/checklist", { cookie: examiner })).toMatchObject({ status: 200, data: { canPublish: true, issues: [] } });
    expect((await request(e + "/publish", { cookie: examiner, method: "POST" })).status).toBe(200);

    const enrollment = await request(e + "/enrollments", { cookie: examiner, method: "POST", data: {
      candidates: [{ candidateId: identities.candidate }, { candidateId: identities.candidate2 }],
    } });
    expect(enrollment.status).toBe(200);
    const ids: string[] = enrollment.data.map(({ id }: { id: string }) => id);
    expect(await request(`/api/exams?id=${draft.examId}`, { cookie: examiner })).toMatchObject({
      status: 200, data: { questionIds: expect.arrayContaining(questionIds), enrollments: expect.arrayContaining([expect.objectContaining({ id: ids[0] })]) },
    });
    const keys = await request(e + "/keys", { cookie: examiner, method: "POST", data: { enrollmentIds: ids } });
    expect(keys.status, JSON.stringify(keys)).toBe(201);
    const start = (cookie: string, key: string, deviceCheck = true) =>
      request(e + "/attempts", { cookie, method: "POST", data: { deviceCheck, key } });

    expectCode(await start(candidate, keys.data[0].key, false), 403, "DESKTOP_REQUIRED");
    for (let i = 0; i < 5; i++) {
      expectCode(await start(otherCandidate, "incorrect"), 403, i === 4 ? "KEY_LOCKED" : "INVALID_KEY");
    }
    expectCode(await start(otherCandidate, keys.data[1].key), 403, "KEY_UNAVAILABLE");
    const started = await start(candidate, keys.data[0].key);
    expect(started, JSON.stringify(started)).toMatchObject({
      status: 201, data: { deadlineAt: endsAt, totalQuestions: 2, awaitingRules: true },
    });
    expect(started.serverNow).toEqual(expect.any(String));
    expectCode(await start(candidate, keys.data[0].key), 409, "ATTEMPT_EXISTS");
    // Key stays active and answering is blocked until the rules screen is acknowledged.
    expect((await db.query<{ status: string }>(
      "select status from activation_keys where enrollment_id = $1 order by issued_at desc limit 1", [ids[0]],
    )).rows[0].status).toBe("active");

    const a = `/api/attempts/${started.data.id}`;
    expectCode(await request(a + "/next", { cookie: candidate, method: "POST", data: { sessionId: started.data.sessionId } }),
      409, "RULES_REQUIRED");
    const began = await beginRules(candidate, started.data.id);
    expect(began.data.deadlineAt).toBe(endsAt);
    expect((await db.query<{ status: string }>(
      "select status from activation_keys where enrollment_id = $1 order by issued_at desc limit 1", [ids[0]],
    )).rows[0].status).toBe("used");

    let sessionId: string = began.data.sessionId;
    const read = (path: string) => request(a + path, { cookie: candidate, headers: { "x-exam-session-id": sessionId } });
    const post = (path: string) => request(a + path, { cookie: candidate, method: "POST", data: { sessionId } });
    expectCode(await request(a, { cookie: otherCandidate }), 403, "FORBIDDEN");
    expectCode(await read("/questions/2"), 403, "QUESTION_UNAVAILABLE");
    expectCode(await post("/next"), 409, "OPEN_LIMIT_REACHED");

    const update = await request(draft.questions, { cookie: examiner, method: "PATCH",
      data: { id: questionIds[0], question: { ...question, text: "Edited after the attempt started." } } });
    expectCode(update, 409, "EXAM_FROZEN");

    const current = await read("/questions/current");
    expect(current.status).toBe(200);
    expect(current.data.text).not.toContain("Edited after the attempt");
    expect(JSON.stringify(current.data)).not.toMatch(/answerKey|isCorrect/);
    const qid: string = current.data.id;
    const save = (seq: number, response: string, token = sessionId) => request(a + "/answers", {
      cookie: candidate, method: "PUT", data: { sessionId: token, answers: [{ qid, seq, response }] },
    });
    expect((await save(2, "b")).status).toBe(200);
    expect((await save(1, "a")).status).toBe(200);
    expect(await read("/questions/current")).toMatchObject({ data: { seq: 2, response: "b" } });

    const resumed = await request(a + "/heartbeat", { cookie: candidate, method: "POST", data: { takeover: true, deviceCheck: true } });
    expect(resumed).toMatchObject({ status: 200, data: { deadlineAt: endsAt, sessionId: expect.any(String) } });
    const old = sessionId;
    sessionId = resumed.data.sessionId;
    expect(sessionId).not.toBe(old);
    expectCode(await save(3, "a", old), 409, "SESSION_SUPERSEDED");
    expect((await post(`/answers/${qid}/lock`)).status).toBe(200);
    expectCode(await save(3, "a"), 409, "QUESTION_LOCKED");
    expect((await post("/next")).status).toBe(200);
    const second = await read("/questions/2");
    expect(second).toMatchObject({ status: 200, data: { position: 2 } });
    expect(second.data.text).not.toContain("Edited after the attempt");

    const submitted = await post("/submit");
    expect(submitted).toMatchObject({ status: 200, data: { status: "submitted", submittedAt: expect.any(String) } });
    expect(await post("/submit")).toMatchObject({ status: 200, data: { submittedAt: submitted.data.submittedAt } });
    expectCode(await request(e + "/unpublish", { cookie: examiner, method: "POST" }), 409, "EXAM_FROZEN");

    const reissued = await request(e + "/keys", { cookie: examiner, method: "POST", data: { enrollmentIds: [ids[1]] } });
    expect(reissued.status).toBe(201);
    const expiring = await start(otherCandidate, reissued.data[0].key);
    expect(expiring.status).toBe(201);
    await beginRules(otherCandidate, expiring.data.id);
    await db.query("update attempts set deadline_at = now() - interval '1 minute' where id = $1", [expiring.data.id]);
    expectCode(await request("/api/cron/finalize"), 401, "UNAUTHENTICATED");
    // The sweep closes every expired attempt in the database, and the HTTP test files share one: attempts other files left
    // in progress reach their real deadlines while the suite runs. So check exactly what this sweep did, not a fixed count.
    const open = (await db.query<{ id: string }>("select id from attempts where status = 'in_progress'")).rows.map(({ id }) => id);
    expect(open).toContain(expiring.data.id);
    const beforeSweep = (await db.query<{ at: Date }>("select now() as at")).rows[0].at;
    const swept = await request("/api/cron/finalize", { headers: { authorization: `Bearer ${cronSecret}` } });
    expect(swept).toMatchObject({ status: 200, data: { finalized: expect.any(Number) } });
    const after = (await db.query<{ id: string; closed: boolean; due: boolean; overdue: boolean; atDeadline: boolean }>(`select id,
      status = 'auto_submitted' as closed, submitted_at = deadline_at as "atDeadline",
      deadline_at < now() - interval '5 seconds' as due, deadline_at < $2::timestamptz - interval '120 seconds' as overdue
      from attempts where id = any($1)`, [open, beforeSweep])).rows;
    const closed = after.filter((row) => row.closed);
    expect(closed.map(({ id }) => id)).toContain(expiring.data.id);
    expect(swept.data.finalized).toBe(closed.length); // it reports what it closed
    expect(closed.filter(({ due, atDeadline }) => !due || !atDeadline)).toEqual([]); // only attempts past deadline and grace, closed at their deadline
    expect(after.filter(({ closed: done, overdue }) => !done && overdue)).toEqual([]); // and none past the longest grace left open
    expect(await request(`/api/attempts/${expiring.data.id}`, { cookie: otherCandidate })).toMatchObject({ data: { status: "auto_submitted" } });

    await db.query("update users set active = false where id = $1", [identities.candidate]);
    expectCode(await request(a, { cookie: candidate }), 401, "UNAUTHENTICATED");
    await db.query("update users set active = true where id = $1", [identities.candidate]);
  }, 60_000);
  it("keeps the heartbeat on one session, logs connection gaps, caps time credit by them and closes the attempt after the deadline", async ({ onTestFailed }) => {
    onTestFailed(() => { console.error(serverLogs()); });
    const examiner = await login("examiner");
    const otherExaminer = await login("examiner2");
    const candidate = await login("candidate2");
    const stranger = await login("candidate");
    const draft = await createDraft(examiner, { title: "Heartbeat", totalMarks: 1, settings: { integrityMode: "standard" } });
    expect((await request(draft.questions, { cookie: examiner, method: "POST", data: { type: "single", text: "8 / 2", topic: "Arithmetic", difficulty: 1, marks: 1,
      options: [{ id: "a", text: "4", isCorrect: true }, { id: "b", text: "6", isCorrect: false }] } })).status).toBe(201);
    const started = await (await activate(examiner, draft)).start(candidate);
    expect(started.status, JSON.stringify(started)).toBe(201);
    const attemptId: string = started.data.id;
    const a = "/api/attempts/" + attemptId;
    const sessionId: string = started.data.sessionId;
    const beat = (cookie = candidate, token = sessionId) => request(a + "/heartbeat", { cookie, method: "POST", data: { sessionId: token } });
    const tile = async () => (await request(draft.exam + "/monitor", { cookie: examiner })).data;
    const credit = (cookie: string, seconds: number) => request(a + "/time-credit", { cookie, method: "POST", data: { seconds } });
    const deadline = async () => new Date((await db.query<{ at: string }>("select deadline_at as at from attempts where id = $1", [attemptId])).rows[0].at).getTime();

    // Only the owner, and only from the window that holds the session.
    expectCode(await beat(stranger), 403, "FORBIDDEN");
    expectCode(await beat(candidate, crypto.randomUUID()), 409, "SESSION_SUPERSEDED");
    expect(await beat()).toMatchObject({ status: 200, data: { id: attemptId, status: "in_progress", sessionId } });
    expect((await db.query("select 1 from heartbeat_gaps where attempt_id = $1", [attemptId])).rows).toHaveLength(0);

    // Silence past 45 s shows the candidate offline; the next heartbeat logs the gap and brings them back online.
    await db.query("update attempts set last_heartbeat_at = now() - interval '60 seconds' where id = $1", [attemptId]);
    let live = await tile();
    expect(live.candidates[0]).toMatchObject({ connection: "offline", gapSeconds: 0 });
    expect(live.summary).toMatchObject({ offline: 1, needsAttention: 1 });
    expect((await beat()).status).toBe(200);
    live = await tile();
    expect(live.candidates[0].connection).toBe("online");
    expect(live.candidates[0].gapSeconds).toBeGreaterThanOrEqual(59);
    expect(live.gaps).toEqual([expect.objectContaining({ attemptId })]);

    // Time credit is the exam's examiner's call, and never more than the logged gaps.
    expectCode(await credit(otherExaminer, 10), 403, "FORBIDDEN");
    expectCode(await credit(candidate, 10), 403, "FORBIDDEN");
    expectCode(await credit(examiner, 600), 400, "TIME_CREDIT_LIMIT");
    const before = await deadline();
    expect(await credit(examiner, 30)).toMatchObject({ status: 200, data: { timeCreditSec: 30 } });
    expect(await deadline() - before).toBe(30_000);
    expectCode(await credit(examiner, 45), 400, "TIME_CREDIT_LIMIT"); // about 30 s of the gap is left
    expect((await tile()).candidates[0].timeCreditSec).toBe(30);
    const audit = await request("/api/audit", { cookie: await login("admin") });
    expect(audit.data).toEqual(expect.arrayContaining([expect.objectContaining({ action: "time_credit_granted", entityId: attemptId })]));

    // Past the deadline a save grace of 5 s applies; after it the server closes the attempt on its own.
    await db.query("update attempts set deadline_at = now() - interval '2 seconds' where id = $1", [attemptId]);
    expect(await beat()).toMatchObject({ status: 200, data: { status: "in_progress" } });
    await db.query("update attempts set deadline_at = now() - interval '10 seconds' where id = $1", [attemptId]);
    expect(await beat()).toMatchObject({ status: 200, data: { status: "auto_submitted", submittedAt: expect.any(String) } });
    expectCode(await credit(examiner, 5), 409, "ATTEMPT_CLOSED");
    expect((await tile()).summary).toMatchObject({ inProgress: 0, submitted: 1 });
  }, 90_000);
  it("workspace: checks every answer type, saves batches all-or-nothing, tracks flags and progress, and closes everything on submit", async ({ onTestFailed }) => {
    onTestFailed(() => { console.error(serverLogs()); });
    const examiner = await login("examiner");
    const candidate = await login("candidate2");
    const draft = await createDraft(examiner, { title: "Workspace answers", totalMarks: 6, settings: { integrityMode: "standard", sequentialReveal: false, openLimit: null } });
    const add = async (data: object) => expect((await request(draft.questions, { cookie: examiner, method: "POST", data: { topic: "Mixed", difficulty: 1, ...data } })).status).toBe(201);
    await add({ type: "single", text: "Single", marks: 1, options: [{ id: "a", text: "yes", isCorrect: true }, { id: "b", text: "no", isCorrect: false }] });
    await add({ type: "multi", text: "Multi", marks: 2, options: [{ id: "a", text: "one", isCorrect: true }, { id: "b", text: "two", isCorrect: true }, { id: "c", text: "three", isCorrect: false }] });
    await add({ type: "written", text: "Written", marks: 3, options: [] });
    const started = await (await activate(examiner, draft)).start(candidate);
    expect(started.status, JSON.stringify(started)).toBe(201);
    const attemptId: string = started.data.id;
    const a = "/api/attempts/" + attemptId;
    const sessionId: string = started.data.sessionId;
    const read = (position: number | string) => request(`${a}/questions/${position}`, { cookie: candidate, headers: { "x-exam-session-id": sessionId } });
    const post = (path: string, data: object = {}) => request(a + path, { cookie: candidate, method: "POST", data: { sessionId, ...data } });
    const save = (answers: object[]) => request(a + "/answers", { cookie: candidate, method: "PUT", data: { sessionId, answers } });
    const state = async () => (await request(a, { cookie: candidate })).data;

    // With every question released up front the candidate can read them in any order; no answer keys are sent.
    const shown = await Promise.all([1, 2, 3].map(read));
    expect(shown.map(({ status }) => status)).toEqual([200, 200, 200]);
    expect(JSON.stringify(shown.map(({ data }) => data))).not.toMatch(/isCorrect|answerKey|"key"/);
    const byText = Object.fromEntries(shown.map(({ data }) => [data.text, data]));
    const [single, multi, written] = [byText.Single.id, byText.Multi.id, byText.Written.id] as string[];
    const position = (qid: string) => shown.find(({ data }) => data.id === qid)!.data.position as number;
    expectCode(await read(4), 403, "QUESTION_UNAVAILABLE");
    expect((await read(0)).status).toBe(400);
    expect(await state()).toMatchObject({ totalQuestions: 3, openCount: 3, openLimit: null });

    // Each response must fit its question type and listed choices.
    for (const [qid, response] of [[single, "z"], [single, ["a"]], [multi, "a"], [multi, ["a", "a"]], [multi, ["a", "x"]], [written, ["text"]]] as const) {
      expectCode(await save([{ qid, seq: 1, response }]), 400, "INVALID_ANSWER");
    }
    expect((await save([{ qid: single, seq: 1, response: "a" }, { qid: single, seq: 2, response: "b" }])).status).toBe(400); // one entry per question
    // A batch with one bad answer saves nothing.
    expectCode(await save([{ qid: single, seq: 1, response: "a" }, { qid: multi, seq: 1, response: ["zz"] }]), 400, "INVALID_ANSWER");
    expect((await read(position(single))).data).toMatchObject({ response: null, seq: 0 });

    expect(await save([{ qid: single, seq: 1, response: "a" }, { qid: multi, seq: 1, response: ["b", "a"] }, { qid: written, seq: 1, response: "First draft" }]))
      .toMatchObject({ status: 200, data: { saved: [{ qid: single, seq: 1 }, { qid: multi, seq: 1 }, { qid: written, seq: 1 }] } });
    expect((await state()).palette.map(({ answered }: { answered: boolean }) => answered)).toEqual([true, true, true]);
    expect((await read(position(multi))).data).toMatchObject({ response: ["b", "a"], seq: 1 });
    expect((await save([{ qid: written, seq: 2, response: "Second, longer draft" }])).status).toBe(200);
    const timeline = await db.query<{ chars: number[] }>(
      "select array(select (e->>'chars')::int from jsonb_array_elements(edit_timeline) e) as chars from answers where attempt_id = $1 and question_id = $2", [attemptId, written]);
    expect(timeline.rows[0].chars).toEqual([11, 20]); // written answers keep a length timeline for the examiner

    // Clearing an answer (null) marks it unanswered again.
    expect((await save([{ qid: single, seq: 2, response: null }])).status).toBe(200);
    expect((await state()).palette.find(({ position: at }: { position: number }) => at === position(single))).toMatchObject({ answered: false });

    // Flags are the candidate's own reminders and show in the palette and on the question.
    expect(await post(`/answers/${multi}/flag`, { flagged: true })).toMatchObject({ status: 200, data: { qid: multi, flagged: true } });
    expect((await state()).palette.filter(({ flagged }: { flagged: boolean }) => flagged).map(({ position: at }: { position: number }) => at)).toEqual([position(multi)]);
    expect((await read(position(multi))).data).toMatchObject({ flagged: true, response: ["b", "a"] }); // flagging keeps the answer
    expect((await post(`/answers/${multi}/flag`, { flagged: false })).data.flagged).toBe(false);
    expect((await state()).palette.some(({ flagged }: { flagged: boolean }) => flagged)).toBe(false);

    // "Next" walks forward and stops at the last question.
    expect(await post("/next")).toMatchObject({ status: 200, data: { currentIndex: 2 } });
    expect(await post("/next")).toMatchObject({ status: 200, data: { currentIndex: 3 } });
    expectCode(await post("/next"), 409, "NO_NEXT_QUESTION");
    expect((await request(`${a}/questions/current`, { cookie: candidate, headers: { "x-exam-session-id": sessionId } })).data.position).toBe(3);

    // After submit nothing in the workspace can change.
    expect((await post("/submit")).data.status).toBe("submitted");
    expectCode(await save([{ qid: single, seq: 3, response: "a" }]), 409, "ATTEMPT_CLOSED");
    expectCode(await post(`/answers/${single}/flag`, { flagged: true }), 409, "ATTEMPT_CLOSED");
    expectCode(await post(`/answers/${single}/lock`), 409, "ATTEMPT_CLOSED");
    expectCode(await post("/next"), 409, "ATTEMPT_CLOSED");
    expectCode(await read(1), 409, "ATTEMPT_CLOSED");
  }, 90_000);
  it("workspace: reveals questions one at a time within the open limit, and allows late saves only within the grace", async ({ onTestFailed }) => {
    onTestFailed(() => { console.error(serverLogs()); });
    const examiner = await login("examiner");
    const candidate = await login("candidate2");
    const draft = await createDraft(examiner, { title: "Workspace reveal", totalMarks: 4, settings: { integrityMode: "standard", sequentialReveal: true, openLimit: 2 } });
    for (const text of ["R1", "R2", "R3", "R4"]) {
      expect((await request(draft.questions, { cookie: examiner, method: "POST", data: { type: "single", text, topic: "Mixed", difficulty: 1, marks: 1,
        options: [{ id: "a", text: "yes", isCorrect: true }, { id: "b", text: "no", isCorrect: false }] } })).status).toBe(201);
    }
    const started = await (await activate(examiner, draft)).start(candidate);
    expect(started.status, JSON.stringify(started)).toBe(201);
    const attemptId: string = started.data.id;
    const a = "/api/attempts/" + attemptId;
    const sessionId: string = started.data.sessionId;
    const post = (path: string, data: object = {}) => request(a + path, { cookie: candidate, method: "POST", data: { sessionId, ...data } });
    const read = (at: number) => request(`${a}/questions/${at}`, { cookie: candidate, headers: { "x-exam-session-id": sessionId } });
    const paper = (await db.query<{ id: string }>("select question_id as id from attempt_questions where attempt_id = $1 order by position", [attemptId])).rows.map(({ id }) => id);
    let seq = 0;
    const save = (qid: string) => request(a + "/answers", { cookie: candidate, method: "PUT", data: { sessionId, answers: [{ qid, seq: ++seq, response: "a" }] } });

    // Only the first question is out; the rest cannot be read, answered, flagged or locked yet.
    const first = (await request(a, { cookie: candidate })).data;
    expect(first).toMatchObject({ currentIndex: 1, openCount: 1, openLimit: 2 });
    expect(first.palette.map(({ seen }: { seen: boolean }) => seen)).toEqual([true, false, false, false]);
    expectCode(await read(2), 403, "QUESTION_UNAVAILABLE");
    expectCode(await save(paper[1]), 403, "QUESTION_UNAVAILABLE");
    expectCode(await post(`/answers/${paper[1]}/flag`, { flagged: true }), 403, "QUESTION_UNAVAILABLE");
    expectCode(await post(`/answers/${paper[1]}/lock`), 403, "QUESTION_UNAVAILABLE");

    // Two questions may be open at once; locking one makes room for the next.
    expect(await post("/next")).toMatchObject({ status: 200, data: { currentIndex: 2, openCount: 2 } });
    expectCode(await post("/next"), 409, "OPEN_LIMIT_REACHED");
    expect((await save(paper[0])).status).toBe(200);
    expect(await post(`/answers/${paper[0]}/lock`)).toMatchObject({ status: 200, data: { locked: true } });
    expect((await post(`/answers/${paper[0]}/lock`)).status).toBe(200); // locking twice is harmless
    expect(await post("/next")).toMatchObject({ status: 200, data: { currentIndex: 3, openCount: 2 } });
    const now = (await request(a, { cookie: candidate })).data;
    expect(now.palette.map(({ seen, locked }: { seen: boolean; locked: boolean }) => [seen, locked])).toEqual([[true, true], [true, false], [true, false], [false, false]]);
    expect((await read(1)).data).toMatchObject({ locked: true, response: "a" }); // going back to a locked question is allowed, read-only
    expectCode(await save(paper[0]), 409, "QUESTION_LOCKED");

    // At the deadline: a 5-second grace for in-flight saves when the candidate was online.
    const late = async () => (await db.query("select 1 from events where attempt_id = $1 and type = 'late_offline_save'", [attemptId])).rows.length;
    await db.query("update attempts set deadline_at = now() - interval '2 seconds', last_heartbeat_at = now() - interval '3 seconds' where id = $1", [attemptId]);
    expect((await save(paper[1])).status).toBe(200);
    expect(await late()).toBe(0);
    expectCode(await post("/next"), 409, "DEADLINE_PASSED"); // only saves get the grace

    // If the connection dropped before the deadline, saves made after reconnecting are kept for up to 2 minutes, logged for review.
    await db.query("update attempts set deadline_at = now() - interval '60 seconds', last_heartbeat_at = now() - interval '90 seconds' where id = $1", [attemptId]);
    expect((await save(paper[1])).status).toBe(200);
    expect((await save(paper[2])).status).toBe(200);
    expect(await late()).toBe(1); // logged once, not per save
    expect((await db.query("select 1 from heartbeat_gaps where attempt_id = $1", [attemptId])).rows.length).toBeGreaterThan(0);

    // After the grace the attempt is closed at its deadline.
    await db.query("update attempts set deadline_at = now() - interval '130 seconds', last_heartbeat_at = now() - interval '160 seconds' where id = $1", [attemptId]);
    expectCode(await save(paper[2]), 409, "DEADLINE_PASSED");
    const closed = await db.query<{ status: string; same: boolean }>("select status, submitted_at = deadline_at as same from attempts where id = $1", [attemptId]);
    expect(closed.rows[0]).toEqual({ status: "auto_submitted", same: true });
    expect(await post("/submit")).toMatchObject({ status: 200, data: { status: "auto_submitted" } });
  }, 90_000);

  it("does not start the clock or consume the activation key until rules are acknowledged", async ({ onTestFailed }) => {
    onTestFailed(() => { console.error(serverLogs()); });
    const examiner = await login("examiner");
    const candidate = await login("candidate2");
    const stranger = await login("candidate");
    const draft = await createDraft(examiner, {
      title: "Rules before clock", durationMin: 10, totalMarks: 1,
      settings: { integrityMode: "standard", sequentialReveal: false },
    });
    expect((await request(draft.questions, { cookie: examiner, method: "POST", data: {
      type: "single", text: "2 + 2", topic: "Arithmetic", difficulty: 1, marks: 1,
      options: [{ id: "a", text: "4", isCorrect: true }, { id: "b", text: "5", isCorrect: false }],
    } })).status).toBe(201);
    const fixture = await activate(examiner, draft);

    expectCode(await request(`/api/attempts/${crypto.randomUUID()}/begin`, {
      cookie: candidate, method: "POST", data: { takeover: true, deviceCheck: true },
    }), 403, "FORBIDDEN");

    const opened = await fixture.open(candidate);
    expect(opened, JSON.stringify(opened)).toMatchObject({
      status: 201, data: { awaitingRules: true, totalQuestions: 1 },
    });
    const attemptId = opened.data.id as string;
    const before = await db.query<{ status: string; awaiting: boolean; started: Date; deadline: Date }>(
      `select status, coalesce((settings->>'awaitingRules')::boolean, false) as awaiting,
        started_at as started, deadline_at as deadline from attempts where id = $1`, [attemptId]);
    expect(before.rows[0]).toMatchObject({ status: "in_progress", awaiting: true });
    expect((await db.query<{ status: string }>(
      "select status from activation_keys where enrollment_id = $1 and status = 'active'", [fixture.enrollmentId],
    )).rows).toHaveLength(1);

    const state = await request(`/api/attempts/${attemptId}`, { cookie: candidate });
    expect(state.data).toMatchObject({ awaitingRules: true });
    // Projected remaining time stays near the full duration while reading rules (clock has not started).
    const left = Math.ceil((Date.parse(state.data.deadlineAt) - Date.parse(state.serverNow)) / 1_000);
    expect(left).toBeGreaterThan(9 * 60);
    expect(left).toBeLessThanOrEqual(10 * 60);

    expectCode(await request(`/api/attempts/${attemptId}/answers`, {
      cookie: candidate, method: "PUT",
      data: { sessionId: opened.data.sessionId, answers: [{ qid: crypto.randomUUID(), seq: 1, response: "a" }] },
    }), 409, "RULES_REQUIRED");
    expectCode(await request(`/api/attempts/${attemptId}/begin`, {
      cookie: stranger, method: "POST", data: { takeover: true, deviceCheck: true },
    }), 403, "FORBIDDEN");
    expectCode(await request(`/api/attempts/${attemptId}/begin`, {
      cookie: candidate, method: "POST", data: { takeover: true, deviceCheck: false },
    }), 403, "DESKTOP_REQUIRED");

    await new Promise((resolve) => setTimeout(resolve, 1_200));
    const began = await beginRules(candidate, attemptId);
    expect(began.data).toMatchObject({ awaitingRules: false });
    const after = await db.query<{ status: string; awaiting: boolean; started: Date }>(
      `select k.status, coalesce((a.settings->>'awaitingRules')::boolean, false) as awaiting, a.started_at as started
       from attempts a join activation_keys k on k.enrollment_id = a.enrollment_id and k.status = 'used'
       where a.id = $1 order by k.used_at desc nulls last limit 1`, [attemptId]);
    expect(after.rows[0]).toMatchObject({ status: "used", awaiting: false });
    expect(after.rows[0].started.getTime()).toBeGreaterThan(before.rows[0].started.getTime());

    // begin is idempotent once the clock has started.
    const again = await request(`/api/attempts/${attemptId}/begin`, {
      cookie: candidate, method: "POST", data: { sessionId: began.data.sessionId },
    });
    expect(again).toMatchObject({ status: 200, data: { awaitingRules: false, sessionId: began.data.sessionId } });
  }, 60_000);

  it("closes an awaiting-rules real exam when the window ends so publish is not blocked forever", async ({ onTestFailed }) => {
    onTestFailed(() => { console.error(serverLogs()); });
    const examiner = await login("examiner");
    const candidate = await login("candidate2");
    const draft = await createDraft(examiner, {
      title: "Rules abandoned blocks publish", durationMin: 10, totalMarks: 1,
      settings: { integrityMode: "standard", sequentialReveal: false },
    });
    expect((await request(draft.questions, { cookie: examiner, method: "POST", data: {
      type: "single", text: "1 + 1", topic: "Arithmetic", difficulty: 1, marks: 1,
      options: [{ id: "a", text: "2", isCorrect: true }, { id: "b", text: "3", isCorrect: false }],
    } })).status).toBe(201);
    const fixture = await activate(examiner, draft);
    const opened = await fixture.open(candidate);
    expect(opened).toMatchObject({ status: 201, data: { awaitingRules: true } });
    const attemptId = opened.data.id as string;

    // Candidate left on the rules screen; placeholder deadline is the exam window end.
    await db.query(
      "update attempts set deadline_at = now() - interval '2 minutes' where id = $1",
      [attemptId],
    );
    await db.query("update exams set ends_at = now() - interval '1 second' where id = $1", [fixture.examId]);

    const swept = await request("/api/cron/finalize", { headers: { authorization: `Bearer ${cronSecret}` } });
    expect(swept).toMatchObject({ status: 200, data: { finalized: expect.any(Number) } });
    const closed = await db.query<{ status: string; awaiting: boolean }>(
      `select status, coalesce((settings->>'awaitingRules')::boolean, false) as awaiting from attempts where id = $1`,
      [attemptId],
    );
    expect(closed.rows[0]).toMatchObject({ status: "auto_submitted", awaiting: true });

    const publish = await request(fixture.exam + "/results/publish", { cookie: examiner, method: "POST" });
    expect(publish, JSON.stringify(publish)).toMatchObject({ status: 200, data: { published: true } });
  }, 60_000);
});
