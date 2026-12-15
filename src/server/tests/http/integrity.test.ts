import { describe, expect, it } from "vitest";
import { login, request, expectCode, createDraft, activate, beginRules, passCameraGate, testJpeg, db, serverLogs, identities } from "./helpers";

describe("Integrity: review and strict modes, re-attempt requests and the camera", () => {
  it("enforces strict re-attempt approval and replaces the paper after cooldown", async ({ onTestFailed }) => {
    onTestFailed(() => { console.error(serverLogs()); });
    const examiner = await login("examiner");
    const admin = await login("admin");
    const candidate = await login("candidate2");
    const draft = await createDraft(examiner, { title: "Strict arithmetic", totalMarks: 2,
      settings: { integrityMode: "strict", blueprint: [{ topic: "Arithmetic", difficulty: 1, count: 1 }] } });
    for (const text of ["2 + 2", "3 + 1"]) {
      const added = await request(draft.questions, { cookie: examiner, method: "POST", data: {
        type: "single", text, topic: "Arithmetic", difficulty: 1, marks: 2,
        options: [{ id: "a", text: "4", isCorrect: true }, { id: "b", text: "5", isCorrect: false }],
      } });
      expect(added.status).toBe(201);
    }
    const fixture = await activate(examiner, draft);
    const first = await fixture.start(candidate);
    expect(first.status).toBe(201);
    async function violate(run: { id: string; sessionId: string }) {
      const path = "/api/attempts/" + run.id;
      const options = { cookie: candidate, method: "POST", data: { sessionId: run.sessionId } };
      expect((await request(path + "/events", { ...options, data: { ...options.data, type: "tab_shortcut_blocked" } })).status).toBe(200);
      expect((await request(path + "/events", { ...options, data: { ...options.data, type: "fullscreen_exit" } })).status).toBe(200);
      // Inside the 20-second grace the attempt keeps going; after it, strict mode voids it.
      await db.query("update attempts set pending_integrity_at = now() - interval '15 seconds' where id = $1", [run.id]);
      expect(await request(path + "/violation", options)).toMatchObject({ status: 200, data: { status: "in_progress" } });
      await db.query("update attempts set pending_integrity_at = now() - interval '21 seconds' where id = $1", [run.id]);
      expect(await request(path + "/violation", options)).toMatchObject({ status: 200, data: { status: "voided" } });
    }
    await violate(first.data);
    const requests = await request("/api/requests", { cookie: examiner });
    const id = requests.data.find((row: { attemptId: string }) => row.attemptId === first.data.id).id;
    const decide = (cookie: string, data: Record<string, string>) => request("/api/requests", { cookie, method: "PATCH", data: { id, ...data } });
    expectCode(await decide(examiner, { action: "approve", reason: "Wrong role." }), 403, "FORBIDDEN");
    expect((await decide(examiner, { action: "forward", note: "Reviewed and forwarded." })).status).toBe(200);
    expect(await decide(admin, { action: "approve", reason: "Approved after review." })).toMatchObject({ status: 200, data: { status: "approved" } });
    expectCode(await fixture.start(candidate, "unused"), 409, "ENROLLMENT_UNAVAILABLE");
    await db.query("update enrollments set cooldown_until = now() - interval '1 second' where id = $1", [fixture.enrollmentId]);
    const available = await request("/api/candidate/exams", { cookie: candidate });
    const replacement = available.data.available.find((row: { id: string }) => row.id === fixture.examId).reattemptKey;
    const second = await fixture.start(candidate, replacement);
    expect(second.status, JSON.stringify(second)).toBe(201);
    const papers = await db.query<{ question_id: string }>("select question_id from attempt_questions where attempt_id in ($1, $2)", [first.data.id, second.data.id]);
    expect(new Set(papers.rows.map(({ question_id }) => question_id)).size).toBe(2);
    await violate(second.data);
    const blocked = await request("/api/admin/enrollments", { cookie: admin });
    expect(blocked.data).toEqual(expect.arrayContaining([expect.objectContaining({ id: fixture.enrollmentId, strikes: 2 })]));
  }, 90_000);
  it("flags several people in camera as priority and voids an attempt for review after 10 minutes without a face", async ({ onTestFailed }) => {
    onTestFailed(() => { console.error(serverLogs()); });
    const examiner = await login("examiner");
    const candidate = await login("candidate");
    const draft = await createDraft(examiner, { title: "Camera exam", totalMarks: 1, settings: { integrityMode: "review", cameraCheck: true, sequentialReveal: false } });
    await request(draft.questions, { cookie: examiner, method: "POST", data: { type: "single", text: "3 + 3", topic: "Arithmetic", difficulty: 1, marks: 1,
      options: [{ id: "a", text: "6", isCorrect: true }, { id: "b", text: "7", isCorrect: false }] } });
    expect((await request(draft.exam + "/publish", { cookie: examiner, method: "POST" })).status).toBe(200);
    const enrolled = await request(draft.exam + "/enrollments", { cookie: examiner, method: "POST", data: { candidates: [{ candidateId: identities.candidate }] } });
    // Client `cameraReady: true` alone is not enough — server requires a gate attestation with a JPEG.
    expectCode(await request(draft.exam + "/attempts", { cookie: candidate, method: "POST",
      data: { deviceCheck: true, cameraReady: true, key: enrolled.data[0].key } }), 409, "CAMERA_CHECK_REQUIRED");
    await passCameraGate(candidate, draft.exam);
    const started = await request(draft.exam + "/attempts", { cookie: candidate, method: "POST", data: { deviceCheck: true, key: enrolled.data[0].key } });
    expect(started, JSON.stringify(started)).toMatchObject({ status: 201 });
    const began = await beginRules(candidate, started.data.id);
    const a = `/api/attempts/${started.data.id}`;
    const sessionId = began.data.sessionId as string;
    const frames = [testJpeg, testJpeg, testJpeg];
    const signal = (type: string, extra: object = {}) => request(a + "/events", { cookie: candidate, method: "POST", data: { sessionId, type, ...extra } });
    const absentSince = async () => (await db.query<{ since: string | null }>("select camera_absent_since as since from attempts where id = $1", [started.data.id])).rows[0].since;

    expect((await signal("camera_multiple_faces")).status).toBe(200);
    let monitor = await request(draft.exam + "/monitor", { cookie: examiner });
    expect(monitor.data.incidents[0]).toMatchObject({ priority: "priority", summary: expect.stringContaining("camera multiple faces") });
    expect(monitor.data.candidates[0].incidents.priority).toBe(1);

    await signal("camera_no_face");
    expect(await absentSince()).not.toBeNull();
    expectCode(await signal("camera_return"), 400, "INVALID_SIGNAL"); // bare return rejected
    await signal("camera_return", { frames: [testJpeg] }); // one still is enough to clear absence
    expect(await absentSince()).toBeNull();
    await signal("camera_no_face");
    expect(await absentSince()).not.toBeNull();
    await signal("camera_return", { frames }); // three frames still accepted
    expect(await absentSince()).toBeNull();

    // A candidate excused from the camera is not watched: their camera signals are refused and start no absence clock.
    const excuse = (on: boolean) => db.query("update enrollments set camera_exception = $2 where id = (select enrollment_id from attempts where id = $1)", [started.data.id, on]);
    await excuse(true);
    expectCode(await signal("camera_no_face"), 400, "INVALID_SIGNAL");
    expect(await absentSince()).toBeNull();
    await excuse(false);

    await signal("camera_no_face");
    await db.query("update attempts set camera_absent_since = now() - interval '11 minutes' where id = $1", [started.data.id]);
    const beat = await request(a + "/heartbeat", { cookie: candidate, method: "POST", data: { sessionId } });
    expect(beat.data.status).toBe("voided");
    monitor = await request(draft.exam + "/monitor", { cookie: examiner });
    expect(monitor.data.candidates[0].status).toBe("voided");
    expect(monitor.data.events.map(({ type }: { type: string }) => type)).toContain("camera_absence_limit");
    const queue = await request("/api/requests", { cookie: examiner });
    expect(queue.data).toEqual(expect.arrayContaining([expect.objectContaining({ attemptId: started.data.id, status: "pending_examiner" })]));
  });
  it("holds a review-mode attempt after 20 s away, takes an explanation after the pause, and checks every signal", async ({ onTestFailed }) => {
    onTestFailed(() => { console.error(serverLogs()); });
    const examiner = await login("examiner");
    const candidate = await login("candidate2");
    const draft = await createDraft(examiner, { title: "Review mode", totalMarks: 2, settings: { integrityMode: "review" } });
    for (const text of ["1 + 1", "2 + 1"]) {
      expect((await request(draft.questions, { cookie: examiner, method: "POST", data: { type: "single", text, topic: "Arithmetic", difficulty: 1, marks: 1,
        options: [{ id: "a", text: "2", isCorrect: true }, { id: "b", text: "3", isCorrect: false }] } })).status).toBe(201);
    }
    const started = await (await activate(examiner, draft)).start(candidate);
    expect(started.status, JSON.stringify(started)).toBe(201);
    const attemptId: string = started.data.id;
    const a = "/api/attempts/" + attemptId;
    const sessionId: string = started.data.sessionId;
    const signal = (type: string, extra: object = {}) => request(a + "/events", { cookie: candidate, method: "POST", data: { sessionId, type, ...extra } });
    const row = async () => (await db.query<{ pending: string | null; review: string | null }>(
      "select pending_integrity_at as pending, review_until as review from attempts where id = $1", [attemptId])).rows[0];
    const current = await request(a + "/questions/current", { cookie: candidate, headers: { "x-exam-session-id": sessionId } });
    const qid: string = current.data.id;
    let seq = 0;
    const save = () => request(a + "/answers", { cookie: candidate, method: "PUT", data: { sessionId, answers: [{ qid, seq: ++seq, response: "a" }] } });
    const explain = (explanation: string) => request(a + "/explanation", { cookie: candidate, method: "POST", data: { sessionId, explanation } });

    // Signals are checked on the server: no naming a question that is not released yet, no camera signals or frames where they do not belong.
    const hidden = await db.query<{ id: string }>("select question_id as id from attempt_questions where attempt_id = $1 and seen_at is null", [attemptId]);
    expect(hidden.rows).toHaveLength(1);
    expectCode(await signal("paste_blocked", { qid: hidden.rows[0].id }), 403, "QUESTION_UNAVAILABLE");
    expectCode(await signal("camera_no_face"), 400, "INVALID_SIGNAL");
    const frame = "data:image/jpeg;base64," + Buffer.from([0xff, 0xd8, 0x00, 0xff, 0xd9]).toString("base64");
    expectCode(await signal("paste_blocked", { frames: [frame, frame, frame] }), 400, "INVALID_SIGNAL");
    expect(await signal("paste_blocked", { qid, chars: 12 })).toMatchObject({ status: 200, data: { accepted: true } });
    // Developer tools, printing, a side panel, a large insert and a second screen are noted for review, never acted on.
    for (const type of ["devtools_blocked", "print_blocked", "side_panel_open", "extra_screen"]) {
      expect(await signal(type), type).toMatchObject({ status: 200, data: { accepted: true } });
    }
    expect(await signal("text_inserted", { qid, chars: 180 })).toMatchObject({ status: 200, data: { accepted: true } });
    expect((await row()).pending).toBeNull();

    // Leaving starts the 20-second grace; coming back inside it clears the pending departure.
    expectCode(await explain("I have nothing to explain yet."), 409, "NO_REVIEW_HOLD");
    expect((await signal("window_blur")).status).toBe(200);
    expect((await row()).pending).not.toBeNull();
    expect((await signal("return")).status).toBe(200);
    expect((await row()).pending).toBeNull();

    // Signals within a minute fold into one incident for the examiner, and a departure raises it to review priority.
    expect((await signal("fullscreen_exit")).status).toBe(200);
    const incidents = await db.query<{ summary: string; priority: string }>("select summary, priority from incidents where attempt_id = $1", [attemptId]);
    expect(incidents.rows).toHaveLength(1);
    expect(incidents.rows[0].priority).toBe("review");
    for (const label of ["paste blocked", "window blur", "return", "fullscreen exit"]) expect(incidents.rows[0].summary).toContain(label);

    // Inside the grace nothing changes; after it the attempt pauses for an explanation instead of being voided.
    await db.query("update attempts set pending_integrity_at = now() - interval '15 seconds' where id = $1", [attemptId]);
    expect(await request(a + "/violation", { cookie: candidate, method: "POST", data: { sessionId } }))
      .toMatchObject({ status: 200, data: { status: "in_progress", reviewUntil: null } });
    await db.query("update attempts set pending_integrity_at = now() - interval '21 seconds' where id = $1", [attemptId]);
    const held = await request(a + "/violation", { cookie: candidate, method: "POST", data: { sessionId } });
    expect(held).toMatchObject({ status: 200, data: { status: "in_progress", integrityMode: "review", reviewUntil: expect.any(String) } });
    expectCode(await save(), 409, "REVIEW_REQUIRED");
    expect((await signal("return")).status).toBe(200);
    expect((await row()).review).not.toBeNull(); // coming back does not lift a hold that has started
    expectCode(await explain("I clicked outside by mistake."), 409, "REVIEW_WAIT");
    expect((await explain("short")).status).toBe(400);

    await db.query("update attempts set review_until = now() - interval '1 second' where id = $1", [attemptId]);
    expect(await explain("I clicked outside the window by mistake.")).toMatchObject({ status: 200, data: { id: expect.any(String) } });
    expect(await row()).toEqual({ pending: null, review: null });
    const note = await db.query<{ detail: string }>("select meta->>'detail' as detail from events where attempt_id = $1 and type = 'candidate_explanation'", [attemptId]);
    expect(note.rows).toEqual([{ detail: "I clicked outside the window by mistake." }]);
    expect((await save()).status).toBe(200);
    const status = await db.query<{ status: string; strikes: number }>(
      "select a.status, e.strikes from attempts a join enrollments e on e.id = a.enrollment_id where a.id = $1", [attemptId]);
    expect(status.rows[0]).toEqual({ status: "in_progress", strikes: 0 }); // review mode never voids or deducts by itself

    // A flood of signals is refused rather than stored.
    await db.query("insert into events (attempt_id, type, at) select $1, 'copy_blocked', now() from generate_series(1, 120)", [attemptId]);
    expectCode(await signal("copy_blocked"), 429, "SIGNAL_RATE_LIMIT");
  }, 90_000);
  it("records but never pauses departures in standard mode, and checks camera frames and repeats", async ({ onTestFailed }) => {
    onTestFailed(() => { console.error(serverLogs()); });
    const examiner = await login("examiner");
    const candidate = await login("candidate2");
    const standard = await createDraft(examiner, { title: "Standard mode", totalMarks: 1, settings: { integrityMode: "standard" } });
    expect((await request(standard.questions, { cookie: examiner, method: "POST", data: { type: "single", text: "5 - 1", topic: "Arithmetic", difficulty: 1, marks: 1,
      options: [{ id: "a", text: "4", isCorrect: true }, { id: "b", text: "6", isCorrect: false }] } })).status).toBe(201);
    const started = await (await activate(examiner, standard)).start(candidate);
    expect(started.status, JSON.stringify(started)).toBe(201);
    const a = "/api/attempts/" + started.data.id;
    const sessionId: string = started.data.sessionId;
    expect((await request(a + "/events", { cookie: candidate, method: "POST", data: { sessionId, type: "visibility_hidden" } })).status).toBe(200);
    const after = await db.query<{ pending: string | null }>("select pending_integrity_at as pending from attempts where id = $1", [started.data.id]);
    expect(after.rows[0].pending).toBeNull();
    const incident = await db.query<{ priority: string }>("select priority from incidents where attempt_id = $1", [started.data.id]);
    expect(incident.rows).toEqual([{ priority: "low" }]);
    expect(await request(a + "/violation", { cookie: candidate, method: "POST", data: { sessionId } })).toMatchObject({ data: { status: "in_progress", reviewUntil: null } });

    const camera = await createDraft(examiner, { title: "Camera frames", totalMarks: 1, settings: { integrityMode: "review", cameraCheck: true } });
    expect((await request(camera.questions, { cookie: examiner, method: "POST", data: { type: "single", text: "6 - 1", topic: "Arithmetic", difficulty: 1, marks: 1,
      options: [{ id: "a", text: "5", isCorrect: true }, { id: "b", text: "7", isCorrect: false }] } })).status).toBe(201);
    const fixture = await activate(examiner, camera);
    await passCameraGate(candidate, camera.exam);
    const run = await request(camera.exam + "/attempts", { cookie: candidate, method: "POST", data: { deviceCheck: true, key: fixture.key } });
    expect(run.status, JSON.stringify(run)).toBe(201);
    const began = await beginRules(candidate, run.data.id);
    const send = (frames: string[]) => request("/api/attempts/" + run.data.id + "/events", { cookie: candidate, method: "POST",
      data: { sessionId: began.data.sessionId, type: "camera_multiple_faces", frames } });
    const notJpeg = "data:image/jpeg;base64," + Buffer.from("not a picture").toString("base64");
    expectCode(await send([notJpeg, notJpeg, notJpeg]), 400, "INVALID_FRAME");
    const jpeg = "data:image/jpeg;base64," + Buffer.from([0xff, 0xd8, 0x01, 0x02, 0xff, 0xd9]).toString("base64");
    expect(await send([jpeg, jpeg, jpeg])).toMatchObject({ status: 200, data: { accepted: true } });
    expect(await send([jpeg, jpeg, jpeg])).toMatchObject({ status: 200, data: { accepted: false } }); // same camera signal within 20 s
    const stored = await db.query<{ events: number; frames: number }>(`select count(distinct e.id)::int as events, count(s.*)::int as frames
      from events e left join snapshots s on s.event_id = e.id where e.attempt_id = $1 and e.type = 'camera_multiple_faces'`, [run.data.id]);
    expect(stored.rows[0]).toEqual({ events: 1, frames: 3 });
    const frames = (await request(camera.exam + "/monitor", { cookie: examiner })).data.frames as Array<{ id: string; seq: number }>;
    expect(frames.map(({ seq }) => seq)).toEqual([1, 2, 3]);
    expect(await request("/api/incidents/frames/" + frames[0].id, { cookie: examiner })).toMatchObject({ status: 200, data: jpeg });
    expectCode(await request("/api/incidents/frames/" + frames[0].id, { cookie: await login("examiner2") }), 404, "FRAME_NOT_FOUND");
    expectCode(await request("/api/incidents/frames/" + frames[0].id, { cookie: candidate }), 403, "FORBIDDEN");
  }, 90_000);
  it("admin dashboard: re-attempt requests go examiner → admin with reasons, and blocked candidates are unblocked only with a reason", async ({ onTestFailed }) => {
    onTestFailed(() => { console.error(serverLogs()); });
    const admin = await login("admin");
    const examiner = await login("examiner");
    const otherExaminer = await login("examiner2");
    const candidate = await login("candidate2");
    // Strict mode needs spare questions so a re-attempt can get a different paper.
    const draft = await createDraft(examiner, { title: "Strict requests", totalMarks: 1,
      settings: { integrityMode: "strict", blueprint: [{ topic: "Arithmetic", difficulty: 1, count: 1 }] } });
    for (const text of ["9 - 3", "8 - 2"]) {
      expect((await request(draft.questions, { cookie: examiner, method: "POST", data: { type: "single", text, topic: "Arithmetic", difficulty: 1, marks: 1,
        options: [{ id: "a", text: "6", isCorrect: true }, { id: "b", text: "5", isCorrect: false }] } })).status).toBe(201);
    }
    const fixture = await activate(examiner, draft);
    const started = await fixture.start(candidate);
    expect(started.status, JSON.stringify(started)).toBe(201);
    const a = "/api/attempts/" + started.data.id;
    const sessionId: string = started.data.sessionId;
    await request(a + "/events", { cookie: candidate, method: "POST", data: { sessionId, type: "fullscreen_exit" } });
    await db.query("update attempts set pending_integrity_at = now() - interval '21 seconds' where id = $1", [started.data.id]);
    expect((await request(a + "/violation", { cookie: candidate, method: "POST", data: { sessionId } })).data.status).toBe("voided");

    const mine = async (cookie: string) => ((await request("/api/requests", { cookie })).data as Array<{ id: string; attemptId: string; status: string }>)
      .filter(({ attemptId }) => attemptId === started.data.id);
    expect(await mine(otherExaminer)).toEqual([]);
    const [pending] = await mine(examiner);
    expect(pending).toMatchObject({ status: "pending_examiner" });
    expect(await mine(admin)).toHaveLength(1);
    expectCode(await request("/api/requests", { cookie: candidate }), 403, "FORBIDDEN");
    const decide = (cookie: string, data: object) => request("/api/requests", { cookie, method: "PATCH", data: { id: pending.id, ...data } });

    // The examiner reviews and forwards; only the admin decides.
    expectCode(await decide(otherExaminer, { action: "forward", note: "Not my exam." }), 403, "FORBIDDEN");
    expectCode(await decide(admin, { action: "forward", note: "Admins do not forward." }), 403, "FORBIDDEN");
    expectCode(await decide(examiner, { action: "reject", reason: "Examiners do not decide." }), 403, "FORBIDDEN");
    expectCode(await decide(admin, { action: "reject", reason: "Too early to decide." }), 409, "REQUEST_CLOSED");
    expectCode(await decide(examiner, { action: "forward", note: "x" }), 400, "VALIDATION_ERROR");
    expect(await decide(examiner, { action: "forward", note: "Fullscreen exit during a fire drill." })).toMatchObject({ status: 200, data: { status: "pending_admin" } });
    expectCode(await decide(examiner, { action: "forward", note: "Forwarding again." }), 409, "REQUEST_CLOSED");
    const told = await db.query("select 1 from notifications where user_id = $1 and title = 'Re-attempt request needs a decision'", [identities.admin]);
    expect(told.rows.length).toBeGreaterThan(0);

    expectCode(await decide(admin, { action: "reject" }), 400, "VALIDATION_ERROR");
    expect(await decide(admin, { action: "reject", reason: "The recording shows a second screen." }))
      .toMatchObject({ status: 200, data: { status: "rejected", adminReason: "The recording shows a second screen.", cooldownUntil: null } });
    expectCode(await decide(admin, { action: "approve", reason: "Changed my mind." }), 409, "REQUEST_CLOSED");
    const enrollment = async () => (await db.query<{ status: string; strikes: number }>("select status, strikes from enrollments where id = $1", [fixture.enrollmentId])).rows[0];
    expect(await enrollment()).toEqual({ status: "rejected", strikes: 1 });

    // Blocked candidates: listed for admins only; unblocking needs a reason, resets strikes and issues a fresh key after a cooldown.
    await db.query("update enrollments set status = 'blocked', strikes = 2 where id = $1", [fixture.enrollmentId]);
    const blocked = async () => ((await request("/api/admin/enrollments", { cookie: admin })).data as Array<{ id: string }>).map(({ id }) => id);
    expect(await blocked()).toContain(fixture.enrollmentId);
    const unblock = (data: object, enrollmentId = fixture.enrollmentId) => request(`/api/admin/enrollments/${enrollmentId}/unblock`, { cookie: admin, method: "POST", data });
    expectCode(await unblock({}), 400, "VALIDATION_ERROR");
    expectCode(await unblock({ reason: "Unknown enrolment." }, crypto.randomUUID()), 404, "ENROLLMENT_NOT_FOUND");
    const keysBefore = (await db.query("select 1 from activation_keys where enrollment_id = $1", [fixture.enrollmentId])).rows.length;
    expect(await unblock({ reason: "Appeal upheld by the exams committee." })).toMatchObject({ status: 200, data: { status: "cooldown", cooldownUntil: expect.any(String) } });
    expect(await enrollment()).toEqual({ status: "cooldown", strikes: 0 });
    const keys = await db.query<{ status: string }>("select status from activation_keys where enrollment_id = $1", [fixture.enrollmentId]);
    expect(keys.rows.length).toBe(keysBefore + 1);
    expect(keys.rows.filter(({ status }) => status === "active")).toHaveLength(1);
    expect(await blocked()).not.toContain(fixture.enrollmentId);
    expectCode(await unblock({ reason: "Again." }), 409, "CANNOT_UNBLOCK");

    const log = (await request("/api/audit", { cookie: admin })).data as Array<{ action: string; reason: string | null }>;
    expect(log).toEqual(expect.arrayContaining([
      expect.objectContaining({ action: "request_forwarded", reason: "Fullscreen exit during a fire drill." }),
      expect.objectContaining({ action: "request_rejected", reason: "The recording shows a second screen." }),
      expect.objectContaining({ action: "enrollment_unblocked", reason: "Appeal upheld by the exams committee." }),
    ]));
  }, 90_000);
});
