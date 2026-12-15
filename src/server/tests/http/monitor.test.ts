import { describe, expect, it } from "vitest";
import { login, request, expectCode, createDraft, activate, beginRules, db, serverLogs, identities } from "./helpers";

describe("The live monitor: candidate tiles, raised hands, announcements and camera exceptions", () => {
  it("runs the live monitor: candidate tiles, raised hands, private replies, read receipts and health", async ({ onTestFailed }) => {
    onTestFailed(() => { console.error(serverLogs()); });
    const examiner = await login("examiner");
    const candidate = await login("candidate");
    const other = await login("candidate2");
    const health = await request("/api/health");
    expect(health, JSON.stringify(health)).toMatchObject({ status: "ok", checks: { database: { ok: true }, migrations: { ok: true } } });
    expect(JSON.stringify(health)).not.toContain("postgresql://"); // names of settings only, never values

    const draft = await createDraft(examiner, { title: "Monitored quiz", examType: "quiz", totalMarks: 1, settings: { integrityMode: "standard", sequentialReveal: false } });
    await request(draft.questions, { cookie: examiner, method: "POST", data: { type: "single", text: "1 + 1", topic: "Arithmetic", difficulty: 1, marks: 1,
      options: [{ id: "a", text: "2", isCorrect: true }, { id: "b", text: "3", isCorrect: false }] } });
    expect((await request(draft.exam + "/publish", { cookie: examiner, method: "POST" })).status).toBe(200);
    const enrolled = await request(draft.exam + "/enrollments", { cookie: examiner, method: "POST", data: {
      candidates: [{ candidateId: identities.candidate }, { candidateId: identities.candidate2 }] } });
    const keyFor = (id: string) => enrolled.data.find(({ candidateId }: { candidateId: string }) => candidateId === id).key;
    const started = await request(draft.exam + "/attempts", { cookie: candidate, method: "POST", data: { deviceCheck: true, key: keyFor(identities.candidate) } });
    expect(started.status).toBe(201);
    expect(started.data.awaitingRules).toBe(true);
    let live = await request(draft.exam + "/monitor", { cookie: examiner });
    expect(live.data.summary).toMatchObject({ enrolled: 2, notStarted: 1, inProgress: 1, submitted: 0 });
    const tile = () => live.data.candidates.find(({ candidateId }: { candidateId: string }) => candidateId === identities.candidate);
    expect(tile()).toMatchObject({ status: "in_progress", total: 1, awaitingRules: true, handRaisedAt: null, incidents: { unreviewed: 0 } });
    expect(tile().timeLeftSec).toBeGreaterThan(0);

    const began = await beginRules(candidate, started.data.id);
    const a = `/api/attempts/${started.data.id}`;
    const session = began.data.sessionId as string;
    live = await request(draft.exam + "/monitor", { cookie: examiner });
    expect(tile()).toMatchObject({ awaitingRules: false, connection: "online" });

    expectCode(await request(a + "/hand", { cookie: other, method: "POST", data: { sessionId: session, raised: true } }), 403, "FORBIDDEN");
    expect((await request(a + "/hand", { cookie: candidate, method: "POST", data: { sessionId: session, raised: true, message: "Q1 looks odd" } })).status).toBe(200);
    live = await request(draft.exam + "/monitor", { cookie: examiner });
    expect(tile()).toMatchObject({ handMessage: "Q1 looks odd", handRaisedAt: expect.any(String) });
    expect(live.data.summary).toMatchObject({ handsRaised: 1, needsAttention: 1 });

    const reply = await request(draft.exam + "/announcements", { cookie: examiner, method: "POST", data: { message: "Q1 is fine as written.", candidateId: identities.candidate } });
    const broadcast = await request(draft.exam + "/announcements", { cookie: examiner, method: "POST", data: { message: "Ten minutes left." } });
    live = await request(draft.exam + "/monitor", { cookie: examiner });
    expect(tile().handRaisedAt).toBeNull();
    const beat = await request(a + "/heartbeat", { cookie: candidate, method: "POST", data: { sessionId: session } });
    expect(beat.data.announcements).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: reply.data.id, private: true, read: false }), expect.objectContaining({ id: broadcast.data.id, private: false, read: false })]));
    const otherBeat = await request("/api/candidate/exams", { cookie: other });
    expect(otherBeat.status).toBe(200);
    expectCode(await request(`/api/announcements/${reply.data.id}/ack`, { cookie: other, method: "POST" }), 404, "ANNOUNCEMENT_NOT_FOUND");
    expect((await request(`/api/announcements/${broadcast.data.id}/ack`, { cookie: candidate, method: "POST" })).status).toBe(200);
    expect((await request(`/api/announcements/${broadcast.data.id}/ack`, { cookie: candidate, method: "POST" })).status).toBe(200);
    live = await request(draft.exam + "/monitor", { cookie: examiner });
    expect(live.data.announcements.find(({ id }: { id: string }) => id === broadcast.data.id)).toMatchObject({ readCount: 1, audience: 2 });
    expect(live.data.announcements.find(({ id }: { id: string }) => id === reply.data.id)).toMatchObject({ readCount: 0, audience: 1, target: "Candidate" });
  });
  it("shows the monitor only to the exam's examiner or an admin, with review pauses, locked keys, open-limit raises and camera exceptions", async ({ onTestFailed }) => {
    onTestFailed(() => { console.error(serverLogs()); });
    const examiner = await login("examiner");
    const otherExaminer = await login("examiner2");
    const admin = await login("admin");
    const candidate = await login("candidate2");
    const draft = await createDraft(examiner, { title: "Monitor rules", totalMarks: 6, settings: { integrityMode: "review", openLimit: 2 } });
    for (let n = 1; n <= 6; n++) {
      expect((await request(draft.questions, { cookie: examiner, method: "POST", data: { type: "single", text: `${n} x 1`, topic: "Arithmetic", difficulty: 1, marks: 1,
        options: [{ id: "a", text: String(n), isCorrect: true }, { id: "b", text: "0", isCorrect: false }] } })).status).toBe(201);
    }
    const fixture = await activate(examiner, draft);
    const started = await fixture.start(candidate);
    expect(started.status, JSON.stringify(started)).toBe(201);
    const a = "/api/attempts/" + started.data.id;
    const sessionId: string = started.data.sessionId;
    const monitor = (cookie = examiner) => request(draft.exam + "/monitor", { cookie });

    expectCode(await monitor(otherExaminer), 403, "FORBIDDEN");
    expectCode(await monitor(candidate), 403, "FORBIDDEN");
    expect(await monitor(admin)).toMatchObject({ status: 200, data: { exam: { id: draft.examId, integrityMode: "review" }, summary: { enrolled: 1, inProgress: 1 } } });
    const live = await monitor();
    expect(live.data.candidates[0]).toMatchObject({ candidateId: identities.candidate2, openLimit: 2, inReviewPause: false, keyLocked: false });
    expect(JSON.stringify(live.data)).not.toMatch(/isCorrect|answerKey|passwordHash/);

    // Raising the open-question limit: only upwards, for one candidate or for everyone, and the candidate sees it.
    const raise = (data: object, cookie = examiner) => request(a + "/open-limit", { cookie, method: "POST", data });
    expectCode(await raise({ openLimit: 4 }, otherExaminer), 403, "FORBIDDEN");
    expectCode(await raise({ openLimit: 2 }), 400, "LIMIT_NOT_RAISED");
    expect(await raise({ openLimit: 4 })).toMatchObject({ status: 200, data: { openLimit: 4 } });
    expect((await request(a, { cookie: candidate })).data.openLimit).toBe(4);
    expect((await monitor()).data.candidates[0].openLimit).toBe(4);
    expect(await raise({ openLimit: null, all: true })).toMatchObject({ status: 200, data: { openLimit: null } });
    expect((await request(a, { cookie: candidate })).data.openLimit).toBeNull();
    expect((await monitor()).data.candidates[0].openLimit).toBeNull();

    // A review pause and a locked key both put the tile in "needs attention".
    await request(a + "/events", { cookie: candidate, method: "POST", data: { sessionId, type: "visibility_hidden" } });
    await db.query("update attempts set pending_integrity_at = now() - interval '21 seconds' where id = $1", [started.data.id]);
    expect((await request(a + "/violation", { cookie: candidate, method: "POST", data: { sessionId } })).data.reviewUntil).toEqual(expect.any(String));
    await db.query(`update activation_keys set status = 'locked'
      where id = (select id from activation_keys where enrollment_id = $1 order by issued_at desc limit 1)`, [fixture.enrollmentId]);
    let tile = (await monitor()).data;
    expect(tile.candidates[0]).toMatchObject({ inReviewPause: true, keyLocked: true, incidents: { review: 1, unreviewed: 1 } });
    expect(tile.keyAlerts).toEqual([expect.objectContaining({ enrollmentId: fixture.enrollmentId })]);
    expect(tile.summary.needsAttention).toBe(1);

    // Camera exceptions need the exam's examiner and a reason, and are audited.
    const exception = (cookie: string, data: object) => request(draft.exam + "/camera-exception", { cookie, method: "POST", data });
    expectCode(await exception(otherExaminer, { enrollmentId: fixture.enrollmentId, enabled: true, reason: "Broken webcam." }), 403, "FORBIDDEN");
    expect((await exception(examiner, { enrollmentId: fixture.enrollmentId, enabled: true, reason: "" })).status).toBe(400);
    expectCode(await exception(examiner, { enrollmentId: crypto.randomUUID(), enabled: true, reason: "Broken webcam." }), 404, "ENROLLMENT_NOT_FOUND");
    expect(await exception(examiner, { enrollmentId: fixture.enrollmentId, enabled: true, reason: "Broken webcam." }))
      .toMatchObject({ status: 200, data: { id: fixture.enrollmentId, enabled: true } });
    const stored = await db.query<{ exception: boolean }>("select camera_exception as exception from enrollments where id = $1", [fixture.enrollmentId]);
    expect(stored.rows[0].exception).toBe(true);
    expect((await request("/api/audit", { cookie: admin })).data).toEqual(expect.arrayContaining([
      expect.objectContaining({ action: "camera_exception_updated", entityId: fixture.enrollmentId, reason: "Broken webcam." })]));

    // Opening the monitor also closes attempts whose deadline and save grace have passed, even if the candidate went quiet.
    await db.query("update attempts set deadline_at = now() - interval '3 minutes', last_heartbeat_at = now() - interval '3 minutes' where id = $1", [started.data.id]);
    tile = (await monitor()).data;
    expect(tile.candidates[0]).toMatchObject({ status: "auto_submitted", connection: "inactive", timeLeftSec: null });
    expect(tile.summary).toMatchObject({ inProgress: 0, submitted: 1 });
  }, 90_000);
});
