import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { hash } from "bcryptjs";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { connectDatabase } from "../database";
import { users } from "../../../db/schema";

const require = createRequire(import.meta.url);
const password = randomBytes(20).toString("hex");
const cronSecret = randomBytes(32).toString("hex");
let engine: PGlite | undefined;
let socket: PGLiteSocketServer | undefined;
let app: ChildProcess | undefined;
let base: string;
let logs = "";
let identities: Record<string, string>;

async function freePort() {
  const server = createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No local test port.");
  const { port } = address;
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  return port;
}

beforeAll(async () => {
  engine = await PGlite.create();
  socket = new PGLiteSocketServer({ db: engine, port: 0, host: "127.0.0.1", maxConnections: 5 });
  await socket.start();
  const databaseUrl = `postgresql://test:test@${socket.getServerConn()}/postgres`;
  const { db, pool } = connectDatabase(databaseUrl);
  try {
    await migrate(db, { migrationsFolder: "db/migrations" });
    const passwordHash = await hash(password, 4);
    const accounts = await db.insert(users).values([
      { role: "admin", name: "Administrator", email: "admin@example.test", passwordHash },
      { role: "examiner", name: "Examiner", email: "examiner@example.test", passwordHash },
      { role: "examiner", name: "Other examiner", email: "examiner2@example.test", passwordHash },
      { role: "candidate", name: "Candidate", email: "candidate@example.test", passwordHash },
      { role: "candidate", name: "Other candidate", email: "candidate2@example.test", passwordHash },
    ]).returning({ email: users.email, id: users.id });
    identities = Object.fromEntries(accounts.map(({ email, id }) => [email.split("@")[0], id]));
  } finally {
    await pool.end();
  }

  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  app = spawn(process.execPath, [require.resolve("next/dist/bin/next"), "dev", "--hostname", "127.0.0.1", "--port", String(port)], {
    env: { ...process.env, NODE_ENV: "development", SECUREEXAM_ISOLATED_BUILD: "1", NEXT_TELEMETRY_DISABLED: "1", DATABASE_URL: databaseUrl,
      AUTH_SECRET: randomBytes(32).toString("hex"), AUTH_URL: base, CRON_SECRET: cronSecret },
    windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
  });
  app.stdout?.on("data", (data) => { logs = (logs + String(data)).slice(-8_000); });
  app.stderr?.on("data", (data) => { logs = (logs + String(data)).slice(-8_000); });
  for (let i = 0; i < 100; i++) {
    if (app.exitCode !== null) break;
    const response = await fetch(`${base}/api/auth/csrf`).catch(() => null);
    if (response?.ok) return;
    await delay(150);
  }
  throw new Error(`Next.js test server did not start.\n${logs}`);
}, 60_000);

afterAll(async () => {
  if (app && app.exitCode === null) {
    const exited = once(app, "exit");
    app.kill();
    await exited;
  }
  await socket?.stop();
  await engine?.close();
});

function cookies(response: Response) {
  return response.headers.getSetCookie().map((cookie) => cookie.split(";")[0]).join("; ");
}

async function login(account: string) {
  const csrf = await fetch(`${base}/api/auth/csrf`);
  const { csrfToken } = await csrf.json();
  const response = await fetch(`${base}/api/auth/callback/credentials`, {
    method: "POST",
    headers: { cookie: cookies(csrf), "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ csrfToken, email: `${account}@example.test`, password }),
    redirect: "manual",
  });
  const cookie = cookies(response);
  expect(cookie).toMatch(/authjs\.session-token=/);
  return cookie;
}

async function request(path: string, options: { cookie?: string; method?: string; data?: object; headers?: Record<string, string> } = {}) {
  const { cookie, method = "GET", data, headers } = options;
  const response = await fetch(base + path, {
    method,
    headers: { ...(cookie ? { cookie } : {}), ...(data === undefined ? {} : { "content-type": "application/json" }), ...headers },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  return { status: response.status, ...(await response.json()) };
}

function expectCode(response: object, status: number, code: string) {
  expect(response).toMatchObject({ status, error: { code } });
}


async function createDraft(examiner: string, fields: object) {
  const now = Date.now();
  const made = await request("/api/exams", { cookie: examiner, method: "POST", data: {
    startsAt: new Date(now - 30_000).toISOString(), endsAt: new Date(now + 600_000).toISOString(), durationMin: 5, ...fields,
  } });
  expect(made.status, JSON.stringify(made)).toBe(201);
  const examId = made.data.id;
  const exam = "/api/exams/" + examId;
  const sections = await request(exam + "/sections", { cookie: examiner });
  expect(sections.status).toBe(200);
  const sectionId = sections.data[0].id as string;
  const section = exam + "/sections/" + sectionId;
  return { exam, examId, sectionId, questions: section + "/questions", imports: section + "/import" };
}

async function activate(examiner: string, { exam, examId }: Awaited<ReturnType<typeof createDraft>>) {
  const published = await request(exam + "/publish", { cookie: examiner, method: "POST" });
  expect(published.status, JSON.stringify(published)).toBe(200);
  const enrolled = await request(exam + "/enrollments", { cookie: examiner, method: "POST", data: { candidates: [{ candidateId: identities.candidate2 }] } });
  expect(enrolled.status).toBe(200);
  const enrollmentId = enrolled.data[0].id;
  const keys = await request(exam + "/keys", { cookie: examiner, method: "POST", data: { enrollmentIds: [enrollmentId] } });
  expect(keys.status).toBe(201);
  return { exam, examId, enrollmentId, key: keys.data[0].key as string, start: (candidate: string, key = keys.data[0].key) => request(exam + "/attempts", {
    cookie: candidate, method: "POST", data: { deviceCheck: true, key },
  }) };
}

describe("SecureExam HTTP API", () => {
  it("locks sign-in after repeated failures, lifts it on admin reset, and sends security headers", async ({ onTestFailed }) => {
    onTestFailed(() => console.error(logs));
    await engine!.query("insert into users (name, email, password_hash, role) values ($1, $2, $3, 'candidate')",
      ["Locked candidate", "locked@example.test", await hash(password, 4)]);
    const signIn = (pass: string) => fetch(`${base}/api/auth/login`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "Locked@Example.test", password: pass }),
    });
    for (let i = 0; i < 10; i++) expect((await signIn("wrong-" + i)).status).toBe(401);
    // Locked now: even the right password is refused, with a wait time.
    const locked = await signIn(password);
    expect(locked.status).toBe(429);
    expect(Number(locked.headers.get("retry-after"))).toBeGreaterThan(0);
    expect((await locked.json()).error.code).toBe("TOO_MANY_ATTEMPTS");
    // The Auth.js callback path is refused too.
    const csrf = await fetch(`${base}/api/auth/csrf`);
    const callback = await fetch(`${base}/api/auth/callback/credentials`, {
      method: "POST", redirect: "manual", headers: { cookie: cookies(csrf), "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ csrfToken: (await csrf.json()).csrfToken, email: "locked@example.test", password }),
    });
    expect(cookies(callback)).not.toMatch(/authjs\.session-token=/);
    // Other accounts are unaffected; an admin reset lifts the lock.
    const admin = await login("admin");
    const [{ id }] = (await engine!.query<{ id: string }>("select id from users where email = 'locked@example.test'")).rows;
    const reset = await request(`/api/admin/users/${id}/reset-password`, { cookie: admin, method: "POST" });
    const fresh = await fetch(`${base}/api/auth/login`, { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "locked@example.test", password: reset.data.temporaryPassword }) });
    expect(fresh.status).toBe(200);

    const page = await fetch(`${base}/login`);
    expect(page.headers.get("x-frame-options")).toBe("DENY");
    expect(page.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    expect(page.headers.get("permissions-policy")).toContain("camera=(self)");
    expect(page.headers.get("x-powered-by")).toBeNull();
  });

  it("enforces ownership, key lockout, deadline, question release, saves and exactly-once submit", async ({ onTestFailed }) => {
    onTestFailed(() => { console.error(logs); });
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
    expect(started, JSON.stringify(started)).toMatchObject({ status: 201, data: { deadlineAt: endsAt, totalQuestions: 2 } });
    expect(started.serverNow).toEqual(expect.any(String));
    expectCode(await start(candidate, keys.data[0].key), 409, "ATTEMPT_EXISTS");

    const a = `/api/attempts/${started.data.id}`;
    let sessionId: string = started.data.sessionId;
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
    await engine!.query("update attempts set deadline_at = now() - interval '1 minute' where id = $1", [expiring.data.id]);
    expectCode(await request("/api/cron/finalize"), 401, "UNAUTHENTICATED");
    expect(await request("/api/cron/finalize", { headers: { authorization: `Bearer ${cronSecret}` } })).toMatchObject({ status: 200, data: { finalized: 1 } });
    expect(await request(`/api/attempts/${expiring.data.id}`, { cookie: otherCandidate })).toMatchObject({ data: { status: "auto_submitted" } });

    await engine!.query("update users set active = false where id = $1", [identities.candidate]);
    expectCode(await request(a, { cookie: candidate }), 401, "UNAUTHENTICATED");
    await engine!.query("update users set active = true where id = $1", [identities.candidate]);
  }, 60_000);

  it("gates publication on written grading and incident review, then signs a candidate PDF", async ({ onTestFailed }) => {
    onTestFailed(() => { console.error(logs); });
    const examiner = await login("examiner");
    const admin = await login("admin");
    const candidate = await login("candidate2");
    const other = await login("candidate");
    const accounts = await request("/api/admin/users", { cookie: admin });
    expect(accounts.status).toBe(200);
    expect(JSON.stringify(accounts.data)).not.toContain("passwordHash");
    expectCode(await request("/api/admin/users", { cookie: examiner }), 403, "FORBIDDEN");
    const draft = await createDraft(examiner, { title: "Physics written assessment", totalMarks: 4, settings: { integrityMode: "standard" } });
    const imported = await request(draft.imports, { cookie: examiner, method: "POST", data: {
      format: "json", content: JSON.stringify([
        { text: "Explain gravity.", topic: "Physics", type: "written", marks: 4, difficulty: 2 },
        { text: "Invalid row", type: "unsupported" },
      ]), commit: true,
    } });
    expect(imported).toMatchObject({ status: 200, data: { imported: 1, errors: [expect.objectContaining({ row: 2 })] } });
    const qid = imported.data.questionIds[0];
    const fixture = await activate(examiner, draft);
    const started = await fixture.start(candidate);
    expect(started.status, JSON.stringify(started)).toBe(201);
    const { id: attemptId, sessionId } = started.data;
    const path = "/api/attempts/" + attemptId;
    const post = (route: string, data: object) => request(path + route, { cookie: candidate, method: "POST", data: { sessionId, ...data } });
    expect((await request(path + "/answers", { cookie: candidate, method: "PUT", data: { sessionId, answers: [{ qid, seq: 1, response: "It attracts objects with mass." }] } })).status).toBe(200);
    expect((await post("/events", { type: "paste_blocked", qid, chars: 31 })).status).toBe(200);
    expect((await post("/submit", {})).status).toBe(200);
    await engine!.query("update exams set ends_at = now() - interval '1 second' where id = $1", [fixture.examId]);
    const publish = () => request(fixture.exam + "/results/publish", { cookie: examiner, method: "POST" });
    expectCode(await publish(), 409, "PUBLICATION_BLOCKED");
    const queue = await request(fixture.exam + "/grading", { cookie: examiner });
    expect(queue).toMatchObject({ status: 200, data: { blockers: { ungraded: 1, unreviewed: 1 } } });
    const grade = (marks: number) => request("/api/answers/" + attemptId + "/" + qid + "/grade", { cookie: examiner, method: "PATCH", data: { marks, feedback: "Correct core idea." } });
    expectCode(await grade(4.25), 400, "MARKS_OUT_OF_RANGE");
    // Only the exam's own examiner can see the queue or grade it.
    const otherExaminer = await login("examiner2");
    expectCode(await request(fixture.exam + "/grading", { cookie: otherExaminer }), 403, "FORBIDDEN");
    expectCode(await request("/api/answers/" + attemptId + "/" + qid + "/grade", { cookie: otherExaminer, method: "PATCH",
      data: { marks: 4, feedback: "Not my exam." } }), 403, "FORBIDDEN");
    expect(await grade(3.75)).toMatchObject({ status: 200, data: { score: 3.75 } });
    const regrade = (cookie: string, data: object) => request(fixture.exam + "/results/regrade", { cookie, method: "POST",
      data: { attemptId, qid, marks: 4, feedback: "Full marks after review.", ...data } });
    expectCode(await regrade(examiner, { reason: "Second look at the answer." }), 409, "REGRADE_REQUIRED"); // not published yet
    const monitor = await request(fixture.exam + "/monitor", { cookie: admin });
    expect(monitor).toMatchObject({ status: 200, data: { incidents: [expect.objectContaining({ reviewStatus: "unreviewed" })] } });
    expect((await request("/api/incidents/" + monitor.data.incidents[0].id, { cookie: examiner, method: "PATCH",
      data: { status: "cleared", note: "Reviewed blocked paste." } })).status).toBe(200);
    expect(await publish()).toMatchObject({ status: 200, data: { published: true } });
    expect(await request("/api/candidate/results", { cookie: candidate })).toMatchObject({ status: 200, data: [expect.objectContaining({ score: 3.75 })] });
    // Once published, a grade can only change through a regrade with a recorded reason.
    expectCode(await grade(4), 409, "REGRADE_REQUIRED");
    expectCode(await regrade(examiner, {}), 400, "VALIDATION_ERROR");
    expectCode(await regrade(otherExaminer, { reason: "Trying someone else's exam." }), 403, "FORBIDDEN");
    expectCode(await regrade(examiner, { marks: 5, reason: "More than the question is worth." }), 400, "MARKS_OUT_OF_RANGE");
    expect(await regrade(examiner, { reason: "Candidate's dispute upheld on review." })).toMatchObject({ status: 200, data: { score: 4 } });
    const regraded = await request("/api/candidate/results", { cookie: candidate });
    expect(regraded.data[0]).toMatchObject({ score: 4, questions: [expect.objectContaining({ awarded: 4, regradedAt: expect.any(String),
      feedback: "Full marks after review." })] });
    expect(JSON.stringify(regraded.data)).not.toMatch(/answerKey|"key"/); // BR-05: no answer keys in candidate results
    expect((await request("/api/audit", { cookie: admin })).data).toEqual(expect.arrayContaining([expect.objectContaining({
      action: "answer_regraded", entityId: attemptId, reason: "Candidate's dispute upheld on review." })]));
    expect((await request("/api/candidate/results", { cookie: other })).data).toEqual([]);
    const pdf = "/api/reports/" + attemptId + "/pdf";
    expectCode(await request(pdf, { cookie: other }), 403, "FORBIDDEN");
    const download = await fetch(base + pdf, { headers: { cookie: candidate } });
    expect(download.status, download.status === 200 ? "" : await download.clone().text()).toBe(200);
    expect(Buffer.from(await download.arrayBuffer()).subarray(0, 4).toString()).toBe("%PDF");
    const report = await engine!.query<{ verify_code: string }>("select verify_code from reports where attempt_id = $1", [attemptId]);
    expect(await request("/api/verify/" + report.rows[0].verify_code)).toMatchObject({ data: { valid: true, score: 4, name: "O*** c***" } }); // reflects the regrade
    expect(await request("/api/verify/" + "0".repeat(40))).toMatchObject({ data: { valid: false } });
    expect(await request(fixture.exam + "/analytics/fairness", { cookie: examiner })).toMatchObject({ data: { simulations: 500 } });
  }, 90_000);

  it("routes disputes to the right people, hides complaints about the examiner from them, and audits answers", async ({ onTestFailed }) => {
    onTestFailed(() => { console.error(logs); });
    const [examiner, otherExaminer, admin, candidate, outsider] = await Promise.all(
      ["examiner", "examiner2", "admin", "candidate2", "candidate"].map((account) => login(account)));
    const draft = await createDraft(examiner, { title: "Dispute routing exam", totalMarks: 2, settings: { integrityMode: "standard" } });
    const imported = await request(draft.imports, { cookie: examiner, method: "POST", data: { format: "json", commit: true,
      content: JSON.stringify([{ text: "Name a noble gas.", topic: "Chemistry", type: "written", marks: 2, difficulty: 1 }]) } });
    expect(imported.status, JSON.stringify(imported)).toBe(200);
    const { examId } = await activate(examiner, draft); // enrolls candidate2 only
    const file = (cookie: string, data: object) => request("/api/disputes", { cookie, method: "POST", data });
    const grading = { examId, category: "grading", subject: "Marking query on Q1", body: "I believe my answer deserved full marks." };
    const conduct = { examId, category: "conduct", subject: "Concern about invigilation", body: "The examiner was dismissive during the exam.", aboutExaminer: true };

    // Filing: candidates only, only for exams they are enrolled in, and the body is validated.
    expectCode(await file(outsider, grading), 403, "FORBIDDEN");
    expectCode(await file(examiner, grading), 403, "FORBIDDEN");
    expectCode(await file(candidate, { ...grading, body: "Too short" }), 400, "VALIDATION_ERROR");
    const gradingDispute = await file(candidate, grading);
    expect(gradingDispute).toMatchObject({ status: 201, data: { status: "open", aboutExaminer: false } });
    const conductDispute = await file(candidate, conduct);
    expect(conductDispute).toMatchObject({ status: 201, data: { aboutExaminer: true } });
    const gradingId = gradingDispute.data.id as string;
    const conductId = conductDispute.data.id as string;

    // Visibility: a complaint about the examiner reaches administrators only.
    const seen = async (cookie: string) => ((await request("/api/disputes", { cookie })).data as Array<{ id: string }>)
      .map(({ id }) => id).filter((id) => id === gradingId || id === conductId).sort();
    expect(await seen(candidate)).toEqual([gradingId, conductId].sort());
    expect(await seen(admin)).toEqual([gradingId, conductId].sort());
    expect(await seen(examiner)).toEqual([gradingId]);
    expect(await seen(otherExaminer)).toEqual([]);
    expect(await seen(outsider)).toEqual([]);

    const titles = async (userId: string, text: string) => (await engine!.query<{ title: string }>(
      "select title from notifications where user_id = $1 and (title like $2 or body like $2) order by created_at", [userId, `%${text}%`])).rows.map(({ title }) => title);
    expect(await titles(identities.examiner, "Marking query on Q1")).toEqual(["New dispute: Marking query on Q1"]);
    expect(await titles(identities.examiner, "Concern about invigilation")).toEqual([]);
    expect(await titles(identities.admin, "Concern about invigilation")).toEqual(["New dispute: Concern about invigilation"]);

    // Answering: the exam's examiner (not about them) or an admin; everyone else gets a 404, not a hint it exists.
    const answer = (cookie: string, id: string, data: object) => request("/api/disputes/" + id, { cookie, method: "PATCH", data });
    const resolve = { status: "resolved", response: "Regraded Q1 after review; your score is updated." };
    expectCode(await answer(examiner, conductId, resolve), 404, "DISPUTE_NOT_FOUND");
    expectCode(await answer(otherExaminer, gradingId, resolve), 404, "DISPUTE_NOT_FOUND");
    expectCode(await answer(candidate, gradingId, resolve), 403, "FORBIDDEN");
    expectCode(await answer(examiner, gradingId, { status: "open", response: "Reopening." }), 400, "VALIDATION_ERROR");
    expect(await answer(examiner, gradingId, resolve)).toMatchObject({ status: 200, data: { status: "resolved", response: resolve.response, handledBy: identities.examiner } });
    expect(await answer(admin, conductId, { status: "rejected", response: "Reviewed the recording; no misconduct found." }))
      .toMatchObject({ status: 200, data: { status: "rejected" } });

    // The candidate hears back, and administrators learn how the examiner handled it.
    expect(await titles(identities.candidate2, "Regraded Q1")).toEqual(["Your dispute is resolved"]);
    expect(await titles(identities.admin, "Marking query on Q1")).toEqual(expect.arrayContaining(["Examiner resolved a dispute"]));
    const mine = (await request("/api/disputes", { cookie: candidate })).data as Array<{ id: string; status: string; response: string }>;
    expect(mine.find(({ id }) => id === gradingId)).toMatchObject({ status: "resolved", response: resolve.response });

    expect((await request("/api/audit", { cookie: admin })).data).toEqual(expect.arrayContaining([
      expect.objectContaining({ action: "dispute_filed", entityId: conductId }),
      expect.objectContaining({ action: "dispute_resolved", entityId: gradingId, reason: resolve.response }),
      expect.objectContaining({ action: "dispute_rejected", entityId: conductId }),
    ]));
  }, 90_000);

  it("enforces strict re-attempt approval and replaces the paper after cooldown", async ({ onTestFailed }) => {
    onTestFailed(() => { console.error(logs); });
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
      await engine!.query("update attempts set pending_integrity_at = now() - interval '15 seconds' where id = $1", [run.id]);
      expect(await request(path + "/violation", options)).toMatchObject({ status: 200, data: { status: "in_progress" } });
      await engine!.query("update attempts set pending_integrity_at = now() - interval '21 seconds' where id = $1", [run.id]);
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
    await engine!.query("update enrollments set cooldown_until = now() - interval '1 second' where id = $1", [fixture.enrollmentId]);
    const available = await request("/api/candidate/exams", { cookie: candidate });
    const replacement = available.data.available.find((row: { id: string }) => row.id === fixture.examId).reattemptKey;
    const second = await fixture.start(candidate, replacement);
    expect(second.status, JSON.stringify(second)).toBe(201);
    const papers = await engine!.query<{ question_id: string }>("select question_id from attempt_questions where attempt_id in ($1, $2)", [first.data.id, second.data.id]);
    expect(new Set(papers.rows.map(({ question_id }) => question_id)).size).toBe(2);
    await violate(second.data);
    const blocked = await request("/api/admin/enrollments", { cookie: admin });
    expect(blocked.data).toEqual(expect.arrayContaining([expect.objectContaining({ id: fixture.enrollmentId, strikes: 2 })]));
  }, 90_000);

  it("authors sectioned exams through manual entry, text, CSV and ZIP with exam isolation", async ({ onTestFailed }) => {
    onTestFailed(() => { console.error(logs); });
    const examiner = await login("examiner");
    const otherExaminer = await login("examiner2");
    const candidate = await login("candidate2");
    const presets = await request("/api/exam-presets", { cookie: examiner });
    expect(presets.data.map(({ type }: { type: string }) => type)).toEqual(["practice", "quiz", "assignment", "midterm", "final"]);
    expectCode(await request("/api/exam-presets", { cookie: candidate }), 403, "FORBIDDEN");

    const mcq = {
      type: "single", topic: "Algebra", difficulty: 2, marks: 1, course: "MATH-101",
      options: [{ id: "a", text: "4", isCorrect: true }, { id: "b", text: "5", isCorrect: false }],
    };
    const now = Date.now();
    const made = await request("/api/exams", { cookie: examiner, method: "POST", data: {
      title: "Sectioned midterm", examType: "midterm", course: "MATH-101", startsAt: new Date(now - 30_000).toISOString(),
      endsAt: new Date(now + 600_000).toISOString(), durationMin: 10, totalMarks: 9, settings: { integrityMode: "standard" } } });
    expect(made, JSON.stringify(made)).toMatchObject({ status: 201, data: { examType: "midterm", course: "MATH-101" } });
    const s = `/api/exams/${made.data.id}/sections`;
    const listed = await request(s, { cookie: examiner });
    expect(listed.data).toHaveLength(1);
    const sectionA = listed.data[0].id;
    expectCode(await request(s, { cookie: otherExaminer }), 403, "FORBIDDEN");
    expect((await request(s, { cookie: examiner, method: "PATCH", data: { id: sectionA, title: "A — MCQs", allowedTypes: ["single"], marksPerQuestion: 2 } })).status).toBe(200);
    const sectionB = (await request(s, { cookie: examiner, method: "POST", data: { title: "B — Written", allowedTypes: ["written"], instructions: "Show your reasoning." } })).data.id;

    const sectionAQuestions = `${s}/${sectionA}/questions`;
    expectCode(await request(sectionAQuestions, { cookie: examiner, method: "POST", data: {
      type: "written", topic: "Algebra", difficulty: 2, marks: 5, text: "Explain why x + 0 = x.", options: [],
    } }), 400, "SECTION_TYPE_CONFLICT");
    const manual = await request(sectionAQuestions, { cookie: examiner, method: "POST", data: { ...mcq, text: "2 + 2 = ?" } });
    expect(manual.status).toBe(201);
    const pasted = await request(`${s}/${sectionA}/import`, { cookie: examiner, method: "POST", data: {
      format: "text", content: "1. 8 / 2 = ?\nA. 4\nB. 5\nAnswer: A\nTopic: Algebra", commit: true,
    } });
    expect(pasted).toMatchObject({ status: 200, data: { imported: 1 } });
    expectCode(await request(sectionAQuestions, { cookie: otherExaminer }), 403, "FORBIDDEN");
    const choices = JSON.stringify([{ id: "a", text: "1", isCorrect: true }, { id: "b", text: "2", isCorrect: false }]).replaceAll('"', '""');
    const csv = ["type,topic,difficulty,text,marks,options", "written,Algebra,2,Prove that 0 + x = x.,5,",
      "written,Algebra,7,Broken row,5,", `single,Algebra,1,Wrong section,1,"${choices}"`].join("\n");
    const preview = await request(`${s}/${sectionB}/import`, { cookie: examiner, method: "POST", data: { format: "csv", content: csv } });
    expect(preview, JSON.stringify(preview)).toMatchObject({ status: 200, data: { imported: 0, valid: [{ row: 1 }], errors: [{ row: 2 }, { row: 3 }] } });
    const committed = await request(`${s}/${sectionB}/import`, { cookie: examiner, method: "POST", data: { format: "csv", content: csv, commit: true, tags: ["proofs"] } });
    expect(committed.data.imported).toBe(1);
    const written = await request(`${s}/${sectionB}/questions`, { cookie: examiner });
    expect(written.data).toEqual([expect.objectContaining({ id: committed.data.questionIds[0], course: "MATH-101", tags: ["proofs"] })]);
    const other = await createDraft(examiner, { title: "Independent exam", totalMarks: 2, settings: { integrityMode: "standard" } });
    expect((await request(other.questions, { cookie: examiner })).data).toEqual([]);
    expectCode(await request(other.questions, { cookie: examiner, method: "PATCH", data: {
      id: manual.data.id, question: { ...mcq, text: "Change outside the exam" },
    } }), 404, "QUESTION_NOT_IN_SECTION");
    const zip = new Uint8Array(Buffer.from("UEsDBBQAAAAIAIR5e10rFYYRQwAAAEoAAAAUAAAAZm9sZGVyL3F1ZXN0aW9ucy5jc3YqLE0tLsnMz9PJLwBR8YkwRpJOYl5xeWqRTm5iUXYxL5djUXJGZlmqQiFMg1tmUXGJTnBqcn5eio6TjhEAAAD//wMAUEsBAhQAFAAAAAgAhHl7XSsVhhFDAAAASgAAABQAAAAAAAAAAAAAAAAAAAAAAGZvbGRlci9xdWVzdGlvbnMuY3N2UEsFBgAAAAABAAEAQgAAAHUAAAAAAA==", "base64"));
    const upload = async (commit: boolean) => {
      const response = await fetch(base + other.imports + (commit ? "?commit=true" : ""), {
        method: "POST", headers: { cookie: examiner, "content-type": "application/zip" }, body: zip,
      });
      return { status: response.status, ...(await response.json()) };
    };
    expect(await upload(false)).toMatchObject({ status: 200, data: { imported: 0, valid: [{ source: "folder/questions.csv", question: { text: "Archive question" } }] } });
    expect((await request(other.questions, { cookie: examiner })).data).toEqual([]);
    expect(await upload(true)).toMatchObject({ status: 200, data: { imported: 1 } });
    expect((await request(other.questions, { cookie: examiner })).data).toEqual([expect.objectContaining({ text: "Archive question" })]);
    expect((await request(sectionAQuestions, { cookie: examiner })).data).toHaveLength(2);
    expect((await fetch(base + "/api/questions", { headers: { cookie: examiner } })).status).toBe(404);

    // A relationship carried over from the old shared bank is copied when an examiner edits it.
    await engine!.query("insert into exam_questions (exam_id, question_id, section_id, position) values ($1, $2, $3, 2)",
      [other.examId, manual.data.id, other.sectionId]);
    const changed = await request(sectionAQuestions, { cookie: examiner, method: "PATCH", data: {
      id: manual.data.id, question: { ...mcq, text: "Updated question in this exam" },
    } });
    expect(changed.status).toBe(200);
    expect(changed.data.id).not.toBe(manual.data.id);
    expect((await request(other.questions, { cookie: examiner })).data).toEqual(expect.arrayContaining([expect.objectContaining({ text: "2 + 2 = ?" })]));

    const checklist = await request(`/api/exams/${made.data.id}/checklist`, { cookie: examiner });
    expect(checklist, JSON.stringify(checklist)).toMatchObject({ data: { canPublish: true } });
    expectCode(await request(`${s}/reorder`, { cookie: examiner, method: "PATCH", data: { sectionIds: [sectionB] } }), 400, "INVALID_SECTION_ORDER");
    const reordered = await request(`${s}/reorder`, { cookie: examiner, method: "PATCH", data: { sectionIds: [sectionB, sectionA] } });
    expect(reordered.data.map(({ id }: { id: string }) => id)).toEqual([sectionB, sectionA]);
    const emptySection = (await request(s, { cookie: examiner, method: "POST", data: { title: "C — Empty" } })).data.id;
    expect((await request(`/api/exams/${made.data.id}/checklist`, { cookie: examiner })).data.issues).toContain("C — Empty has no questions.");
    expect((await request(`${s}?sectionId=${emptySection}`, { cookie: examiner, method: "DELETE" })).status).toBe(200);

    const e = `/api/exams/${made.data.id}`;
    expect((await request(e + "/publish", { cookie: examiner, method: "POST" })).status).toBe(200);
    const enrolled = await request(e + "/enrollments", { cookie: examiner, method: "POST", data: { candidates: [{ candidateId: identities.candidate2 }] } });
    const keys = await request(e + "/keys", { cookie: examiner, method: "POST", data: { enrollmentIds: [enrolled.data[0].id] } });
    const started = await request(e + "/attempts", { cookie: candidate, method: "POST", data: { deviceCheck: true, key: keys.data[0].key } });
    expect(started, JSON.stringify(started)).toMatchObject({ status: 201, data: { totalQuestions: 3 } });
    const state = await request(`/api/attempts/${started.data.id}`, { cookie: candidate });
    expect(state.data.sections).toEqual([
      { id: sectionB, title: "B — Written", instructions: "Show your reasoning.", firstPosition: 1, count: 1 },
      { id: sectionA, title: "A — MCQs", instructions: "", firstPosition: 2, count: 2 },
    ]);
    expect(state.data.palette.map(({ sectionId }: { sectionId: string }) => sectionId)).toEqual([sectionB, sectionA, sectionA]);
    const first = await request(`/api/attempts/${started.data.id}/questions/1`, { cookie: candidate, headers: { "x-exam-session-id": started.data.sessionId } });
    expect(first.data).toMatchObject({ sectionId: sectionB, type: "written", marks: 5 });
    expect(JSON.stringify(first)).not.toContain("isCorrect");
    expectCode(await request(s, { cookie: examiner, method: "PATCH", data: { id: sectionA, title: "Renamed" } }), 409, "EXAM_FROZEN");
  });

  it("keeps accounts institution-controlled: external invites, enrol-by-email and audited role changes (PRD §24.2)", async ({ onTestFailed }) => {
    onTestFailed(() => { console.error(logs); });
    const admin = await login("admin");
    const examiner = await login("examiner");
    const org = { name: "Test Institute", allowedDomains: ["example.test"], allowExternalInvites: true };
    expectCode(await request("/api/admin/org-settings", { cookie: examiner, method: "PUT", data: org }), 403, "FORBIDDEN");
    expect(await request("/api/admin/org-settings", { cookie: admin, method: "PUT", data: org })).toMatchObject({ status: 200, data: org });
    expectCode(await request("/api/admin/org-settings", { cookie: admin, method: "PUT", data: { ...org, allowedDomains: ["not a domain"] } }), 400, "VALIDATION_ERROR");

    const guest = { name: "Guest", email: "guest@gmail.com", password: "guest-password-123", role: "candidate" };
    expectCode(await request("/api/admin/users", { cookie: admin, method: "POST", data: guest }), 400, "EXTERNAL_INVITE_REQUIRED");
    const invited = await request("/api/admin/users", { cookie: admin, method: "POST", data: { ...guest, external: true } });
    expect(invited).toMatchObject({ status: 201, data: { email: "guest@gmail.com", isExternal: true } });
    expect((await request("/api/admin/users", { cookie: admin, method: "POST", data: { ...guest, email: "staff@example.test", role: "examiner" } })).data)
      .toMatchObject({ isExternal: false });

    const draft = await createDraft(examiner, { title: "Enrol by email", totalMarks: 2, settings: { integrityMode: "standard" } });
    expect((await request(draft.questions, { cookie: examiner, method: "POST", data: {
      type: "single", text: "1 + 1 = ?", topic: "Arithmetic", difficulty: 1, marks: 2,
      options: [{ id: "a", text: "2", isCorrect: true }, { id: "b", text: "3", isCorrect: false }],
    } })).status).toBe(201);
    expect((await request(draft.exam + "/publish", { cookie: examiner, method: "POST" })).status).toBe(200);
    const enrol = (candidates: object[]) => request(draft.exam + "/enrollments", { cookie: examiner, method: "POST", data: { candidates } });
    expectCode(await enrol([{ email: "friend@outlook.com" }]), 400, "EXTERNAL_INVITE_REQUIRED");
    const enrolled = await enrol([{ email: "New.Student@example.test", name: "New Student" }, { email: "friend@outlook.com", external: true },
      { candidateId: identities.candidate }]);
    expect(enrolled, JSON.stringify(enrolled)).toMatchObject({ status: 200 });
    const byEmail = Object.fromEntries(enrolled.data.map((row: { email: string }) => [row.email, row]));
    expect(byEmail["new.student@example.test"]).toMatchObject({ isExternal: false, temporaryPassword: expect.any(String) });
    expect(byEmail["friend@outlook.com"]).toMatchObject({ isExternal: true, temporaryPassword: expect.any(String) });
    expect(byEmail["candidate@example.test"]).toMatchObject({ temporaryPassword: null });
    expect((await enrol([{ email: "new.student@example.test" }])).data[0]).toMatchObject({ temporaryPassword: null });

    const csrf = await fetch(`${base}/api/auth/csrf`);
    const signIn = await fetch(`${base}/api/auth/callback/credentials`, { method: "POST", redirect: "manual",
      headers: { cookie: cookies(csrf), "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ csrfToken: (await csrf.json()).csrfToken, email: "new.student@example.test",
        password: byEmail["new.student@example.test"].temporaryPassword }) });
    expect(cookies(signIn)).toMatch(/authjs.session-token=/);

    await request("/api/admin/org-settings", { cookie: admin, method: "PUT", data: { ...org, allowExternalInvites: false } });
    expectCode(await enrol([{ email: "late@outlook.com", external: true }]), 403, "EXTERNAL_INVITES_DISABLED");
    await request("/api/admin/org-settings", { cookie: admin, method: "PUT", data: org });

    const studentId = byEmail["new.student@example.test"].candidateId;
    expectCode(await request("/api/admin/users", { cookie: examiner, method: "PATCH", data: { id: studentId, role: "examiner" } }), 403, "FORBIDDEN");
    expect((await request("/api/admin/users", { cookie: admin, method: "PATCH", data: { id: studentId, role: "examiner", reason: "Joined as a TA." } })).data)
      .toMatchObject({ role: "examiner" });
    const log = await request("/api/audit", { cookie: admin });
    expect(log.data).toEqual(expect.arrayContaining([
      expect.objectContaining({ action: "role_changed", entityId: studentId, reason: "Joined as a TA." }),
      expect.objectContaining({ action: "external_user_invited", entityId: byEmail["friend@outlook.com"].candidateId }),
      expect.objectContaining({ action: "candidate_account_created", entityId: studentId }),
    ]));
  });

  it("issues a key per candidate automatically, seeds papers from it, opens practice without a key and shows instant results", async ({ onTestFailed }) => {
    onTestFailed(() => { console.error(logs); });
    const admin = await login("admin");
    const examiner = await login("examiner");
    const candidate = await login("candidate");
    const otherCandidate = await login("candidate2");
    const single = (text: string) => ({ type: "single", text, topic: "Arithmetic", difficulty: 1, marks: 1,
      options: [{ id: "a", text: "right", isCorrect: true }, { id: "b", text: "wrong", isCorrect: false }] });

    // Quiz: keys are issued on enrolment, listed for the examiner, required to start, and accepted with dashes.
    const quiz = await createDraft(examiner, { title: "Keyed quiz", examType: "quiz", totalMarks: 2,
      settings: { integrityMode: "standard", sequentialReveal: false, blueprint: [{ topic: "Arithmetic", difficulty: 1, count: 2 }] } });
    for (const text of ["1 + 1", "2 + 2", "3 + 3", "4 + 4"]) await request(quiz.questions, { cookie: examiner, method: "POST", data: single(text) });
    const checklist = await request(quiz.exam + "/checklist", { cookie: examiner });
    expect(checklist.data).toMatchObject({ canPublish: true, paper: { questions: 2, marks: 2, totalMarks: 2 },
      sections: [expect.objectContaining({ poolQuestions: 4, paperQuestions: 2, drawsSubset: true })] });
    expect((await request(quiz.exam + "/publish", { cookie: examiner, method: "POST" })).status).toBe(200);
    const enrolled = await request(quiz.exam + "/enrollments", { cookie: examiner, method: "POST", data: {
      candidates: [{ candidateId: identities.candidate }, { candidateId: identities.candidate2 }] } });
    const keys: string[] = enrolled.data.map(({ key }: { key: string }) => key);
    expect(keys).toEqual([expect.stringMatching(/^[0-9A-F]{4}(-[0-9A-F]{4}){3}$/), expect.stringMatching(/^[0-9A-F]{4}(-[0-9A-F]{4}){3}$/)]);
    expect(keys[0]).not.toBe(keys[1]);
    const listed = await request(quiz.exam + "/keys", { cookie: examiner });
    expect(listed.data.map(({ key }: { key: string }) => key).sort()).toEqual([...keys].sort());
    expect(listed.data[0]).toMatchObject({ status: "active", failedTries: 0 });
    expectCode(await request(quiz.exam + "/keys", { cookie: candidate }), 403, "FORBIDDEN");
    const startQuiz = (cookie: string, key?: string) => request(quiz.exam + "/attempts", { cookie, method: "POST", data: { deviceCheck: true, key } });
    expectCode(await startQuiz(candidate), 400, "KEY_REQUIRED");
    const mine = enrolled.data.find(({ candidateId }: { candidateId: string }) => candidateId === identities.candidate).key as string;
    const theirs = enrolled.data.find(({ candidateId }: { candidateId: string }) => candidateId === identities.candidate2).key as string;
    expectCode(await startQuiz(candidate, theirs), 403, "INVALID_KEY");
    // Administrators can show and reissue any exam's keys (no email needed for a demo); other examiners cannot.
    expect((await request(quiz.exam + "/keys", { cookie: admin })).data.map(({ key }: { key: string }) => key).sort()).toEqual([...keys].sort());
    expectCode(await request(quiz.exam + "/keys", { cookie: await login("examiner2") }), 403, "FORBIDDEN");
    const theirEnrollment = enrolled.data.find(({ candidateId }: { candidateId: string }) => candidateId === identities.candidate2).id as string;
    const reissued = await request(quiz.exam + "/keys", { cookie: admin, method: "POST", data: { enrollmentIds: [theirEnrollment] } });
    expect(reissued).toMatchObject({ status: 201, data: [{ enrollmentId: theirEnrollment, key: expect.stringMatching(/^[0-9A-F]{4}(-[0-9A-F]{4}){3}$/) }] });
    expect(reissued.data[0].key).not.toBe(theirs);
    expect((await request(quiz.exam + "/keys", { cookie: examiner })).data.find(({ enrollmentId }: { enrollmentId: string }) => enrollmentId === theirEnrollment))
      .toMatchObject({ status: "active", key: reissued.data[0].key });
    const started = await startQuiz(candidate, mine.toLowerCase());
    expect(started, JSON.stringify(started)).toMatchObject({ status: 201, data: { totalQuestions: 2 } });
    expect((await request(quiz.exam + "/keys", { cookie: examiner })).data.find(({ candidateId }: { candidateId: string }) => candidateId === identities.candidate))
      .toMatchObject({ status: "used", key: null });
    const monitor = await request(quiz.exam + "/monitor", { cookie: examiner });
    expect(monitor, JSON.stringify(monitor)).toMatchObject({ status: 200, data: { attempts: [expect.objectContaining({ id: started.data.id })] } });
    expect((await request(`/api/exams/${quiz.examId}/analytics/collusion`, { cookie: examiner })).status).toBe(200);
    const audit = await request("/api/audit", { cookie: admin });
    expect(audit.data.map(({ action }: { action: string }) => action)).toEqual(expect.arrayContaining(["exam_published", "candidates_enrolled"]));

    // Practice: no key, unlimited open questions, result visible right after submit with verification details.
    const practice = await createDraft(examiner, { title: "Practice set", examType: "practice", totalMarks: 2,
      settings: { integrityMode: "standard", openLimit: null, sequentialReveal: false } });
    for (const text of ["5 + 5", "6 + 6"]) await request(practice.questions, { cookie: examiner, method: "POST", data: single(text) });
    expect((await request(practice.exam + "/publish", { cookie: examiner, method: "POST" })).status).toBe(200);
    await request(practice.exam + "/enrollments", { cookie: examiner, method: "POST", data: { candidates: [{ candidateId: identities.candidate2 }] } });
    const dashboard = await request("/api/candidate/exams", { cookie: otherCandidate });
    expect(dashboard.data.available).toEqual(expect.arrayContaining([expect.objectContaining({ id: practice.examId, keyRequired: false, examType: "practice" })]));
    const run = await request(practice.exam + "/attempts", { cookie: otherCandidate, method: "POST", data: { deviceCheck: true } });
    expect(run, JSON.stringify(run)).toMatchObject({ status: 201 });
    const a = `/api/attempts/${run.data.id}`;
    const session = run.data.sessionId as string;
    const first = await request(a + "/questions/1", { cookie: otherCandidate, headers: { "x-exam-session-id": session } });
    expect((await request(a + "/answers", { cookie: otherCandidate, method: "PUT", data: { sessionId: session, answers: [{ qid: first.data.id, response: "a", seq: 1 }] } })).status).toBe(200);
    const submitted = await request(a + "/submit", { cookie: otherCandidate, method: "POST", data: { sessionId: session } });
    expect(submitted, JSON.stringify(submitted)).toMatchObject({ status: 200, data: { status: "graded", result: { score: 1, totalMarks: 2, percentage: 50 } } });
    const results = await request("/api/candidate/results", { cookie: otherCandidate });
    expect(results.data).toEqual(expect.arrayContaining([expect.objectContaining({
      examId: practice.examId, score: 1, percentage: 50, verifyCode: expect.stringMatching(/^[0-9a-f]{40}$/),
      qrDataUrl: expect.stringMatching(/^data:image\/png;base64,/), questions: expect.arrayContaining([expect.objectContaining({ text: expect.any(String) })]),
    })]));
    const code = results.data.find(({ examId }: { examId: string }) => examId === practice.examId).verifyCode;
    expect((await request(`/api/verify/${code}`)).data).toMatchObject({ valid: true, score: 1 });
  });

  it("runs the live monitor: candidate tiles, raised hands, private replies, read receipts and health", async ({ onTestFailed }) => {
    onTestFailed(() => { console.error(logs); });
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
    const a = `/api/attempts/${started.data.id}`;
    const session = started.data.sessionId as string;

    let live = await request(draft.exam + "/monitor", { cookie: examiner });
    expect(live.data.summary).toMatchObject({ enrolled: 2, notStarted: 1, inProgress: 1, submitted: 0 });
    const tile = () => live.data.candidates.find(({ candidateId }: { candidateId: string }) => candidateId === identities.candidate);
    expect(tile()).toMatchObject({ status: "in_progress", total: 1, connection: "online", handRaisedAt: null, incidents: { unreviewed: 0 } });
    expect(tile().timeLeftSec).toBeGreaterThan(0);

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

  it("guards admins against self-lockout, pages users, routes disputes, notifies people and removes candidates only with a reason", async ({ onTestFailed }) => {
    onTestFailed(() => { console.error(logs); });
    const admin = await login("admin");
    const examiner = await login("examiner");
    const otherExaminer = await login("examiner2");
    const candidate = await login("candidate");

    expectCode(await request("/api/admin/users", { cookie: admin, method: "PATCH", data: { id: identities.admin, role: "candidate" } }), 403, "SELF_ACTION_FORBIDDEN");
    expectCode(await request("/api/admin/users", { cookie: admin, method: "PATCH", data: { id: identities.admin, active: false } }), 403, "SELF_ACTION_FORBIDDEN");
    const examiners = await request("/api/admin/users?role=examiner&page=1", { cookie: admin });
    expect(examiners.data).toMatchObject({ page: 1, pageSize: 20 });
    expect(examiners.data.items.every(({ role }: { role: string }) => role === "examiner")).toBe(true);
    expect((await request("/api/admin/users?q=Other%20cand", { cookie: admin })).data.items.map(({ email }: { email: string }) => email)).toEqual(["candidate2@example.test"]);
    const reset = await request(`/api/admin/users/${identities.candidate2}/reset-password`, { cookie: admin, method: "POST" });
    expect(reset.data.temporaryPassword).toEqual(expect.any(String));
    expectCode(await request(`/api/admin/users/${identities.candidate2}/reset-password`, { cookie: examiner, method: "POST" }), 403, "FORBIDDEN");
    // Put the shared test password back so later tests can still sign in as candidate2.
    await engine!.query("update users set password_hash = (select password_hash from users where id = $1) where id = $2", [identities.candidate, identities.candidate2]);

    const draft = await createDraft(examiner, { title: "Dispute exam", totalMarks: 1, settings: { integrityMode: "standard" } });
    await request(draft.questions, { cookie: examiner, method: "POST", data: { type: "single", text: "2 + 2", topic: "Arithmetic", difficulty: 1, marks: 1,
      options: [{ id: "a", text: "4", isCorrect: true }, { id: "b", text: "5", isCorrect: false }] } });
    expect((await request(draft.exam + "/publish", { cookie: examiner, method: "POST" })).status).toBe(200);
    const enrolled = await request(draft.exam + "/enrollments", { cookie: examiner, method: "POST", data: {
      candidates: [{ candidateId: identities.candidate }, { candidateId: identities.candidate2 }] } });
    const enrollmentOf = (id: string) => enrolled.data.find(({ candidateId }: { candidateId: string }) => candidateId === id).id;
    const inbox = async (cookie: string) => (await request("/api/notifications", { cookie })).data;
    expect((await inbox(candidate)).items).toEqual(expect.arrayContaining([expect.objectContaining({ kind: "enrolment", title: "You're invited to Dispute exam" })]));

    await request(draft.exam + "/announcements", { cookie: examiner, method: "POST", data: { message: "Bring a calculator.", candidateId: identities.candidate } });
    const mine = await inbox(candidate);
    expect(mine.items[0]).toMatchObject({ kind: "message", body: "Bring a calculator.", readAt: null });
    expect((await request("/api/notifications", { cookie: candidate, method: "POST", data: { all: true } })).data.unread).toBe(0);
    const audit = await request("/api/audit", { cookie: admin });
    expect(audit.data.find(({ action }: { action: string }) => action === "private_message_sent")).toMatchObject({ after: expect.objectContaining({ message: "Bring a calculator." }) });

    const general = await request("/api/disputes", { cookie: candidate, method: "POST", data: { examId: draft.examId, category: "grading", subject: "Question 1 marking", body: "I think option A should also be accepted." } });
    const sensitive = await request("/api/disputes", { cookie: candidate, method: "POST", data: { examId: draft.examId, category: "conduct", subject: "Examiner comment", body: "The examiner made an inappropriate remark.", aboutExaminer: true } });
    expect(general.status).toBe(201);
    const seenBy = async (cookie: string) => (await request("/api/disputes", { cookie })).data.map(({ id }: { id: string }) => id);
    expect(await seenBy(examiner)).toContain(general.data.id);
    expect(await seenBy(examiner)).not.toContain(sensitive.data.id);
    expect(await seenBy(otherExaminer)).not.toContain(general.data.id);
    expect(await seenBy(admin)).toEqual(expect.arrayContaining([general.data.id, sensitive.data.id]));
    expect((await inbox(admin)).items.map(({ title }: { title: string }) => title)).toEqual(expect.arrayContaining(["New dispute: Examiner comment", "New dispute: Question 1 marking"]));
    expect((await inbox(examiner)).items.map(({ title }: { title: string }) => title)).not.toContain("New dispute: Examiner comment");
    expectCode(await request(`/api/disputes/${sensitive.data.id}`, { cookie: examiner, method: "PATCH", data: { status: "rejected", response: "No." } }), 404, "DISPUTE_NOT_FOUND");
    expect((await request(`/api/disputes/${general.data.id}`, { cookie: examiner, method: "PATCH", data: { status: "resolved", response: "Accepted; marks updated." } })).data.status).toBe("resolved");
    expect((await inbox(candidate)).items[0]).toMatchObject({ title: "Your dispute is resolved", body: "Accepted; marks updated." });

    const removal = (cookie: string, enrollmentId: string, reason: string) => request(draft.exam + "/enrollments/remove", { cookie, method: "POST", data: { enrollmentId, reason } });
    expectCode(await removal(examiner, enrollmentOf(identities.candidate2), "too short"), 400, "VALIDATION_ERROR");
    expectCode(await removal(otherExaminer, enrollmentOf(identities.candidate2), "Not my exam but trying anyway."), 403, "FORBIDDEN");
    expect((await removal(examiner, enrollmentOf(identities.candidate2), "Enrolled in the wrong section by mistake.")).status).toBe(200);
    expect((await inbox(admin)).items[0]).toMatchObject({ title: "Examiner removed Other candidate from Dispute exam", body: "Enrolled in the wrong section by mistake." });
    const started = await request(draft.exam + "/attempts", { cookie: candidate, method: "POST", data: { deviceCheck: true, key: enrolled.data.find(({ candidateId }: { candidateId: string }) => candidateId === identities.candidate).key } });
    expect(started.status).toBe(201);
    expectCode(await removal(admin, enrollmentOf(identities.candidate), "Administrator removal after start attempt."), 409, "ATTEMPT_EXISTS");
  });

  it("flags several people in camera as priority and voids an attempt for review after 10 minutes without a face", async ({ onTestFailed }) => {
    onTestFailed(() => { console.error(logs); });
    const examiner = await login("examiner");
    const candidate = await login("candidate");
    const draft = await createDraft(examiner, { title: "Camera exam", totalMarks: 1, settings: { integrityMode: "review", cameraCheck: true, sequentialReveal: false } });
    await request(draft.questions, { cookie: examiner, method: "POST", data: { type: "single", text: "3 + 3", topic: "Arithmetic", difficulty: 1, marks: 1,
      options: [{ id: "a", text: "6", isCorrect: true }, { id: "b", text: "7", isCorrect: false }] } });
    expect((await request(draft.exam + "/publish", { cookie: examiner, method: "POST" })).status).toBe(200);
    const enrolled = await request(draft.exam + "/enrollments", { cookie: examiner, method: "POST", data: { candidates: [{ candidateId: identities.candidate }] } });
    const started = await request(draft.exam + "/attempts", { cookie: candidate, method: "POST", data: { deviceCheck: true, cameraReady: true, key: enrolled.data[0].key } });
    expect(started, JSON.stringify(started)).toMatchObject({ status: 201 });
    const a = `/api/attempts/${started.data.id}`;
    const sessionId = started.data.sessionId as string;
    const signal = (type: string) => request(a + "/events", { cookie: candidate, method: "POST", data: { sessionId, type } });
    const absentSince = async () => (await engine!.query<{ since: string | null }>("select camera_absent_since as since from attempts where id = $1", [started.data.id])).rows[0].since;

    expect((await signal("camera_multiple_faces")).status).toBe(200);
    let monitor = await request(draft.exam + "/monitor", { cookie: examiner });
    expect(monitor.data.incidents[0]).toMatchObject({ priority: "priority", summary: expect.stringContaining("camera multiple faces") });
    expect(monitor.data.candidates[0].incidents.priority).toBe(1);

    await signal("camera_no_face");
    expect(await absentSince()).not.toBeNull();
    await signal("camera_return");
    expect(await absentSince()).toBeNull();

    // A candidate excused from the camera is not watched: their camera signals are refused and start no absence clock.
    const excuse = (on: boolean) => engine!.query("update enrollments set camera_exception = $2 where id = (select enrollment_id from attempts where id = $1)", [started.data.id, on]);
    await excuse(true);
    expectCode(await signal("camera_no_face"), 400, "INVALID_SIGNAL");
    expect(await absentSince()).toBeNull();
    await excuse(false);

    await signal("camera_no_face");
    await engine!.query("update attempts set camera_absent_since = now() - interval '11 minutes' where id = $1", [started.data.id]);
    const beat = await request(a + "/heartbeat", { cookie: candidate, method: "POST", data: { sessionId } });
    expect(beat.data.status).toBe("voided");
    monitor = await request(draft.exam + "/monitor", { cookie: examiner });
    expect(monitor.data.candidates[0].status).toBe("voided");
    expect(monitor.data.events.map(({ type }: { type: string }) => type)).toContain("camera_absence_limit");
    const queue = await request("/api/requests", { cookie: examiner });
    expect(queue.data).toEqual(expect.arrayContaining([expect.objectContaining({ attemptId: started.data.id, status: "pending_examiner" })]));
  });

  it("invites a whole class section or a few picked people, and a re-invite only adds newcomers", async ({ onTestFailed }) => {
    onTestFailed(() => { console.error(logs); });
    const admin = await login("admin");
    const examiner = await login("examiner");
    const other = await login("examiner2");
    const make = async (name: string, section?: string) => {
      const made = await request("/api/admin/users", { cookie: admin, method: "POST", data: { name, role: "candidate", password: "section-password-123",
        email: name.toLowerCase().replace(/\s+/g, ".") + "@example.test", ...(section === undefined ? {} : { section }) } });
      expect(made.status, JSON.stringify(made)).toBe(201);
      return made.data as { id: string; section: string | null };
    };
    // Section names are normalised, so " test  7a " and "TEST 7A" are the same class.
    const [ali, sara, omar] = [await make("Ali Seven", " test  7a "), await make("Sara Seven", "TEST 7A"), await make("Omar Seven", "Test 7a")];
    expect([ali.section, sara.section, omar.section]).toEqual(["TEST 7A", "TEST 7A", "TEST 7A"]);
    const zara = await make("Zara Eight", "TEST 8B");
    const late = await make("Late Joiner", "");
    expect(late.section).toBeNull();

    const draft = await createDraft(examiner, { title: "Section invites", examType: "quiz", totalMarks: 1, settings: { integrityMode: "standard" } });
    await request(draft.questions, { cookie: examiner, method: "POST", data: { type: "single", text: "2 + 2", topic: "Arithmetic", difficulty: 1, marks: 1,
      options: [{ id: "a", text: "4", isCorrect: true }, { id: "b", text: "5", isCorrect: false }] } });
    const invite = (data: object, cookie = examiner) => request(draft.exam + "/enrollments", { cookie, method: "POST", data });
    expectCode(await invite({ sections: [{ section: "TEST 7A" }] }), 409, "EXAM_NOT_PUBLISHED");
    expect((await request(draft.exam + "/publish", { cookie: examiner, method: "POST" })).status).toBe(200);

    expectCode(await request(draft.exam + "/roster", { cookie: other }), 403, "FORBIDDEN");
    const roster = await request(draft.exam + "/roster", { cookie: examiner });
    expect(roster.data.sections).toEqual(expect.arrayContaining([{ name: "TEST 7A", total: 3, invited: 0 }, { name: "TEST 8B", total: 1, invited: 0 }]));
    expect(roster.data.people.find(({ id }: { id: string }) => id === late.id)).toMatchObject({ section: null, invited: false });

    expectCode(await invite({}), 400, "VALIDATION_ERROR");
    expectCode(await invite({ sections: [{ section: "NOPE 1" }] }), 400, "UNKNOWN_SECTION");
    expectCode(await invite({ sections: [{ section: "TEST 7A" }] }, other), 403, "FORBIDDEN");

    // A whole section (with extra time) plus one person picked from another section.
    const first = await invite({ sections: [{ section: "test 7a", timeMultiplier: 1.5 }], candidates: [{ candidateId: zara.id }] });
    expect(first.status, JSON.stringify(first)).toBe(200);
    const ids = (rows: Array<{ candidateId: string }>) => rows.map(({ candidateId }) => candidateId).sort();
    expect(ids(first.data)).toEqual([ali.id, sara.id, omar.id, zara.id].sort());
    const row = (rows: Array<{ candidateId: string }>, id: string) => rows.find(({ candidateId }) => candidateId === id);
    expect(row(first.data, ali.id)).toMatchObject({ timeMultiplier: 1.5, key: expect.any(String) });
    expect(row(first.data, zara.id)).toMatchObject({ timeMultiplier: 1, key: expect.any(String) });

    // Everyone in the section is in, so a second invite is refused; a newcomer is the only one added later.
    expectCode(await invite({ sections: [{ section: "TEST 7A" }] }), 409, "ALREADY_INVITED");
    expect((await request("/api/admin/users", { cookie: admin, method: "PATCH", data: { id: late.id, section: "test 7A" } })).data).toMatchObject({ section: "TEST 7A" });
    const second = await invite({ sections: [{ section: "TEST 7A" }] });
    expect(ids(second.data)).toEqual([late.id]);
    const detail = await request("/api/exams?id=" + draft.examId, { cookie: examiner });
    expect(row(detail.data.enrollments, ali.id)).toMatchObject({ timeMultiplier: 1.5 }); // untouched by the re-invite
    const after = await request(draft.exam + "/roster", { cookie: examiner });
    expect(after.data.sections).toEqual(expect.arrayContaining([{ name: "TEST 7A", total: 4, invited: 4 }]));
    expect(row((await request(draft.exam + "/keys", { cookie: examiner })).data, late.id)).toMatchObject({ section: "TEST 7A", status: "active" });

    const notices = await engine!.query<{ title: string; body: string }>("select title, body from notifications where user_id = $1", [late.id]);
    expect(notices.rows).toEqual([expect.objectContaining({ title: "You're invited to Section invites", body: expect.stringContaining("activation key") })]);
    const log = await request("/api/audit", { cookie: admin });
    expect(log.data).toEqual(expect.arrayContaining([expect.objectContaining({ action: "candidates_enrolled", entityId: draft.examId,
      after: expect.objectContaining({ enrollments: 1, sections: ["TEST 7A"] }) })]));
    expect((await request("/api/admin/users", { cookie: admin, method: "PATCH", data: { id: zara.id, section: "" } })).data).toMatchObject({ section: null });
  });

  it("holds a review-mode attempt after 20 s away, takes an explanation after the pause, and checks every signal", async ({ onTestFailed }) => {
    onTestFailed(() => { console.error(logs); });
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
    const row = async () => (await engine!.query<{ pending: string | null; review: string | null }>(
      "select pending_integrity_at as pending, review_until as review from attempts where id = $1", [attemptId])).rows[0];
    const current = await request(a + "/questions/current", { cookie: candidate, headers: { "x-exam-session-id": sessionId } });
    const qid: string = current.data.id;
    let seq = 0;
    const save = () => request(a + "/answers", { cookie: candidate, method: "PUT", data: { sessionId, answers: [{ qid, seq: ++seq, response: "a" }] } });
    const explain = (explanation: string) => request(a + "/explanation", { cookie: candidate, method: "POST", data: { sessionId, explanation } });

    // Signals are checked on the server: no naming a question that is not released yet, no camera signals or frames where they do not belong.
    const hidden = await engine!.query<{ id: string }>("select question_id as id from attempt_questions where attempt_id = $1 and seen_at is null", [attemptId]);
    expect(hidden.rows).toHaveLength(1);
    expectCode(await signal("paste_blocked", { qid: hidden.rows[0].id }), 403, "QUESTION_UNAVAILABLE");
    expectCode(await signal("camera_no_face"), 400, "INVALID_SIGNAL");
    const frame = "data:image/jpeg;base64," + Buffer.from([0xff, 0xd8, 0x00, 0xff, 0xd9]).toString("base64");
    expectCode(await signal("paste_blocked", { frames: [frame, frame, frame] }), 400, "INVALID_SIGNAL");
    expect(await signal("paste_blocked", { qid, chars: 12 })).toMatchObject({ status: 200, data: { accepted: true } });

    // Leaving starts the 20-second grace; coming back inside it clears the pending departure.
    expectCode(await explain("I have nothing to explain yet."), 409, "NO_REVIEW_HOLD");
    expect((await signal("window_blur")).status).toBe(200);
    expect((await row()).pending).not.toBeNull();
    expect((await signal("return")).status).toBe(200);
    expect((await row()).pending).toBeNull();

    // Signals within a minute fold into one incident for the examiner, and a departure raises it to review priority.
    expect((await signal("fullscreen_exit")).status).toBe(200);
    const incidents = await engine!.query<{ summary: string; priority: string }>("select summary, priority from incidents where attempt_id = $1", [attemptId]);
    expect(incidents.rows).toHaveLength(1);
    expect(incidents.rows[0].priority).toBe("review");
    for (const label of ["paste blocked", "window blur", "return", "fullscreen exit"]) expect(incidents.rows[0].summary).toContain(label);

    // Inside the grace nothing changes; after it the attempt pauses for an explanation instead of being voided.
    await engine!.query("update attempts set pending_integrity_at = now() - interval '15 seconds' where id = $1", [attemptId]);
    expect(await request(a + "/violation", { cookie: candidate, method: "POST", data: { sessionId } }))
      .toMatchObject({ status: 200, data: { status: "in_progress", reviewUntil: null } });
    await engine!.query("update attempts set pending_integrity_at = now() - interval '21 seconds' where id = $1", [attemptId]);
    const held = await request(a + "/violation", { cookie: candidate, method: "POST", data: { sessionId } });
    expect(held).toMatchObject({ status: 200, data: { status: "in_progress", integrityMode: "review", reviewUntil: expect.any(String) } });
    expectCode(await save(), 409, "REVIEW_REQUIRED");
    expect((await signal("return")).status).toBe(200);
    expect((await row()).review).not.toBeNull(); // coming back does not lift a hold that has started
    expectCode(await explain("I clicked outside by mistake."), 409, "REVIEW_WAIT");
    expect((await explain("short")).status).toBe(400);

    await engine!.query("update attempts set review_until = now() - interval '1 second' where id = $1", [attemptId]);
    expect(await explain("I clicked outside the window by mistake.")).toMatchObject({ status: 200, data: { id: expect.any(String) } });
    expect(await row()).toEqual({ pending: null, review: null });
    const note = await engine!.query<{ detail: string }>("select meta->>'detail' as detail from events where attempt_id = $1 and type = 'candidate_explanation'", [attemptId]);
    expect(note.rows).toEqual([{ detail: "I clicked outside the window by mistake." }]);
    expect((await save()).status).toBe(200);
    const status = await engine!.query<{ status: string; strikes: number }>(
      "select a.status, e.strikes from attempts a join enrollments e on e.id = a.enrollment_id where a.id = $1", [attemptId]);
    expect(status.rows[0]).toEqual({ status: "in_progress", strikes: 0 }); // review mode never voids or deducts by itself

    // A flood of signals is refused rather than stored.
    await engine!.query("insert into events (attempt_id, type, at) select $1, 'copy_blocked', now() from generate_series(1, 120)", [attemptId]);
    expectCode(await signal("copy_blocked"), 429, "SIGNAL_RATE_LIMIT");
  }, 90_000);

  it("records but never pauses departures in standard mode, and checks camera frames and repeats", async ({ onTestFailed }) => {
    onTestFailed(() => { console.error(logs); });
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
    const after = await engine!.query<{ pending: string | null }>("select pending_integrity_at as pending from attempts where id = $1", [started.data.id]);
    expect(after.rows[0].pending).toBeNull();
    const incident = await engine!.query<{ priority: string }>("select priority from incidents where attempt_id = $1", [started.data.id]);
    expect(incident.rows).toEqual([{ priority: "low" }]);
    expect(await request(a + "/violation", { cookie: candidate, method: "POST", data: { sessionId } })).toMatchObject({ data: { status: "in_progress", reviewUntil: null } });

    const camera = await createDraft(examiner, { title: "Camera frames", totalMarks: 1, settings: { integrityMode: "review", cameraCheck: true } });
    expect((await request(camera.questions, { cookie: examiner, method: "POST", data: { type: "single", text: "6 - 1", topic: "Arithmetic", difficulty: 1, marks: 1,
      options: [{ id: "a", text: "5", isCorrect: true }, { id: "b", text: "7", isCorrect: false }] } })).status).toBe(201);
    const fixture = await activate(examiner, camera);
    const run = await request(camera.exam + "/attempts", { cookie: candidate, method: "POST", data: { deviceCheck: true, cameraReady: true, key: fixture.key } });
    expect(run.status, JSON.stringify(run)).toBe(201);
    const send = (frames: string[]) => request("/api/attempts/" + run.data.id + "/events", { cookie: candidate, method: "POST",
      data: { sessionId: run.data.sessionId, type: "camera_multiple_faces", frames } });
    const notJpeg = "data:image/jpeg;base64," + Buffer.from("not a picture").toString("base64");
    expectCode(await send([notJpeg, notJpeg, notJpeg]), 400, "INVALID_FRAME");
    const jpeg = "data:image/jpeg;base64," + Buffer.from([0xff, 0xd8, 0x01, 0x02, 0xff, 0xd9]).toString("base64");
    expect(await send([jpeg, jpeg, jpeg])).toMatchObject({ status: 200, data: { accepted: true } });
    expect(await send([jpeg, jpeg, jpeg])).toMatchObject({ status: 200, data: { accepted: false } }); // same camera signal within 20 s
    const stored = await engine!.query<{ events: number; frames: number }>(`select count(distinct e.id)::int as events, count(s.*)::int as frames
      from events e left join snapshots s on s.event_id = e.id where e.attempt_id = $1 and e.type = 'camera_multiple_faces'`, [run.data.id]);
    expect(stored.rows[0]).toEqual({ events: 1, frames: 3 });
    const frames = (await request(camera.exam + "/monitor", { cookie: examiner })).data.frames as Array<{ id: string; seq: number }>;
    expect(frames.map(({ seq }) => seq)).toEqual([1, 2, 3]);
    expect(await request("/api/incidents/frames/" + frames[0].id, { cookie: examiner })).toMatchObject({ status: 200, data: jpeg });
    expectCode(await request("/api/incidents/frames/" + frames[0].id, { cookie: await login("examiner2") }), 404, "FRAME_NOT_FOUND");
    expectCode(await request("/api/incidents/frames/" + frames[0].id, { cookie: candidate }), 403, "FORBIDDEN");
  }, 90_000);

  it("imports user accounts from CSV: preview first, then commit, with per-row errors (admin only)", async ({ onTestFailed }) => {
    onTestFailed(() => { console.error(logs); });
    const admin = await login("admin");
    const examiner = await login("examiner");
    expect((await request("/api/admin/org-settings", { cookie: admin, method: "PUT",
      data: { name: "Test Institute", allowedDomains: ["example.test"], allowExternalInvites: true } })).status).toBe(200);
    const csv = [
      "name,email,password,role,external",
      "Ayesha Khan,Ayesha.Khan@example.test,import-password-1,candidate,",
      "Bilal Ahmed,bilal.ahmed@example.test,import-password-2,examiner,no",
      "Already Here,candidate@example.test,import-password-3,candidate,",
      "Outside,someone@gmail.com,import-password-4,candidate,",
      "Invited Guest,guest.import@gmail.com,import-password-5,candidate,yes",
      "Short Password,short.pw@example.test,short,candidate,",
      "Twice,ayesha.khan@example.test,import-password-6,candidate,",
      "No Role,no.role@example.test,import-password-7,,",
    ].join("\n");
    const users = async () => (await engine!.query<{ email: string }>("select email from users where email like '%import%' or email like '%khan%' or email like '%ahmed%'")).rows;

    expectCode(await request("/api/admin/users/import", { cookie: examiner, method: "POST", data: { csv } }), 403, "FORBIDDEN");
    const preview = await request("/api/admin/users/import", { cookie: admin, method: "POST", data: { csv } });
    expect(preview, JSON.stringify(preview)).toMatchObject({ status: 200, data: { imported: 0 } });
    expect(preview.data.valid.map(({ row, email }: { row: number; email: string }) => [row, email])).toEqual([
      [1, "ayesha.khan@example.test"], [2, "bilal.ahmed@example.test"], [5, "guest.import@gmail.com"]]);
    expect(JSON.stringify(preview.data.valid)).not.toContain("import-password");
    expect(preview.data.errors.map(({ row }: { row: number }) => row)).toEqual([3, 4, 6, 7, 8]);
    expect(preview.data.errors[0].message).toBe("Email already used.");
    expect(preview.data.errors[3].message).toBe("Email already used.");
    expect(await users()).toEqual([]); // a preview writes nothing

    const committed = await request("/api/admin/users/import", { cookie: admin, method: "POST", data: { csv, commit: true } });
    expect(committed).toMatchObject({ status: 200, data: { imported: 3 } });
    expect((await users()).map(({ email }) => email).sort()).toEqual(["ayesha.khan@example.test", "bilal.ahmed@example.test", "guest.import@gmail.com"]);
    const again = await request("/api/admin/users/import", { cookie: admin, method: "POST", data: { csv, commit: true } });
    expect(again.data).toMatchObject({ imported: 0, valid: [] }); // re-running the same file creates no duplicates

    const csrf = await fetch(`${base}/api/auth/csrf`);
    const signIn = await fetch(`${base}/api/auth/callback/credentials`, { method: "POST", redirect: "manual",
      headers: { cookie: cookies(csrf), "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ csrfToken: (await csrf.json()).csrfToken, email: "bilal.ahmed@example.test", password: "import-password-2" }) });
    expect(cookies(signIn)).toMatch(/authjs.session-token=/);

    const big = ["name,email,password,role", ...Array.from({ length: 101 }, (_, i) => `User ${i},bulk${i}@example.test,import-password-x,candidate`)].join("\n");
    expectCode(await request("/api/admin/users/import", { cookie: admin, method: "POST", data: { csv: big } }), 400, "IMPORT_LIMIT");
  });

  it("keeps the heartbeat on one session, logs connection gaps, caps time credit by them and closes the attempt after the deadline", async ({ onTestFailed }) => {
    onTestFailed(() => { console.error(logs); });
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
    const deadline = async () => new Date((await engine!.query<{ at: string }>("select deadline_at as at from attempts where id = $1", [attemptId])).rows[0].at).getTime();

    // Only the owner, and only from the window that holds the session.
    expectCode(await beat(stranger), 403, "FORBIDDEN");
    expectCode(await beat(candidate, crypto.randomUUID()), 409, "SESSION_SUPERSEDED");
    expect(await beat()).toMatchObject({ status: 200, data: { id: attemptId, status: "in_progress", sessionId } });
    expect((await engine!.query("select 1 from heartbeat_gaps where attempt_id = $1", [attemptId])).rows).toHaveLength(0);

    // Silence past 45 s shows the candidate offline; the next heartbeat logs the gap and brings them back online.
    await engine!.query("update attempts set last_heartbeat_at = now() - interval '60 seconds' where id = $1", [attemptId]);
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
    await engine!.query("update attempts set deadline_at = now() - interval '2 seconds' where id = $1", [attemptId]);
    expect(await beat()).toMatchObject({ status: 200, data: { status: "in_progress" } });
    await engine!.query("update attempts set deadline_at = now() - interval '10 seconds' where id = $1", [attemptId]);
    expect(await beat()).toMatchObject({ status: 200, data: { status: "auto_submitted", submittedAt: expect.any(String) } });
    expectCode(await credit(examiner, 5), 409, "ATTEMPT_CLOSED");
    expect((await tile()).summary).toMatchObject({ inProgress: 0, submitted: 1 });
  }, 90_000);

  it("shows the monitor only to the exam's examiner or an admin, with review pauses, locked keys, open-limit raises and camera exceptions", async ({ onTestFailed }) => {
    onTestFailed(() => { console.error(logs); });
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
    await engine!.query("update attempts set pending_integrity_at = now() - interval '21 seconds' where id = $1", [started.data.id]);
    expect((await request(a + "/violation", { cookie: candidate, method: "POST", data: { sessionId } })).data.reviewUntil).toEqual(expect.any(String));
    await engine!.query(`update activation_keys set status = 'locked'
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
    const stored = await engine!.query<{ exception: boolean }>("select camera_exception as exception from enrollments where id = $1", [fixture.enrollmentId]);
    expect(stored.rows[0].exception).toBe(true);
    expect((await request("/api/audit", { cookie: admin })).data).toEqual(expect.arrayContaining([
      expect.objectContaining({ action: "camera_exception_updated", entityId: fixture.enrollmentId, reason: "Broken webcam." })]));

    // Opening the monitor also closes attempts whose deadline and save grace have passed, even if the candidate went quiet.
    await engine!.query("update attempts set deadline_at = now() - interval '3 minutes', last_heartbeat_at = now() - interval '3 minutes' where id = $1", [started.data.id]);
    tile = (await monitor()).data;
    expect(tile.candidates[0]).toMatchObject({ status: "auto_submitted", connection: "inactive", timeLeftSec: null });
    expect(tile.summary).toMatchObject({ inProgress: 0, submitted: 1 });
  }, 90_000);

  it("publishes results only after the window closes, then gives exact analytics, item stats, collusion flags and exports to the owner", async ({ onTestFailed }) => {
    onTestFailed(() => { console.error(logs); });
    const admin = await login("admin");
    const examiner = await login("examiner");
    const otherExaminer = await login("examiner2");
    await request("/api/admin/org-settings", { cookie: admin, method: "PUT",
      data: { name: "Test Institute", allowedDomains: ["example.test"], allowExternalInvites: true } });
    // Six candidates; the last name starts with "=" to check spreadsheet formula escaping in the grade export.
    const names = ["Cohort 1", "Cohort 2", "Cohort 3", "Cohort 4", "Cohort 5", "=HYPERLINK(1)"];
    const csv = ["name,email,password,role", ...names.map((name, i) => `${name},cohort${i + 1}@example.test,${password},candidate`)].join("\n");
    expect((await request("/api/admin/users/import", { cookie: admin, method: "POST", data: { csv, commit: true } })).data).toMatchObject({ imported: 6 });
    const people = (await engine!.query<{ id: string; email: string }>("select id, email from users where email like 'cohort%' order by email")).rows;

    const questions = ["Q1", "Q2", "Q3", "Q4", "Q5", "Q6"];
    const draft = await createDraft(examiner, { title: "Cohort results", totalMarks: 6,
      settings: { integrityMode: "standard", sequentialReveal: false, openLimit: null } });
    for (const text of questions) {
      expect((await request(draft.questions, { cookie: examiner, method: "POST", data: { type: "single", text, topic: "Logic", difficulty: 2, marks: 1,
        options: [{ id: "a", text: "right", isCorrect: true }, { id: "b", text: "wrong one", isCorrect: false }, { id: "c", text: "wrong two", isCorrect: false }] } })).status).toBe(201);
    }
    expect((await request(draft.exam + "/publish", { cookie: examiner, method: "POST" })).status).toBe(200);
    const enrolled = await request(draft.exam + "/enrollments", { cookie: examiner, method: "POST", data: { candidates: people.map(({ id }) => ({ candidateId: id })) } });
    expect(enrolled.status).toBe(200);

    // Planned answers per question Q1..Q6 ("" = skipped). Scores: 6, 5, 4, 0, 0, 0.
    // Cohort 4 and 5 share the same wrong answer on every question; Cohort 6 answers nothing.
    const plan = ["aaaaaa", "aaaaab", "aaaabb", "cccccc", "cccccc", ""];
    const cookies: string[] = [];
    for (const [i, person] of people.entries()) {
      const cookie = await login(`cohort${i + 1}`);
      cookies.push(cookie);
      const key = enrolled.data.find(({ candidateId }: { candidateId: string }) => candidateId === person.id).key;
      const run = await request(draft.exam + "/attempts", { cookie, method: "POST", data: { deviceCheck: true, key } });
      expect(run.status, JSON.stringify(run)).toBe(201);
      const a = "/api/attempts/" + run.data.id;
      const sessionId: string = run.data.sessionId;
      const answers = [];
      for (let position = 1; position <= questions.length; position++) {
        const shown = await request(`${a}/questions/${position}`, { cookie, headers: { "x-exam-session-id": sessionId } });
        expect(shown.status).toBe(200);
        const choice = plan[i][questions.indexOf(shown.data.text)];
        if (choice) answers.push({ qid: shown.data.id, seq: 1, response: choice });
      }
      if (answers.length) expect((await request(a + "/answers", { cookie, method: "PUT", data: { sessionId, answers } })).status).toBe(200);
      expect((await request(a + "/submit", { cookie, method: "POST", data: { sessionId } })).status).toBe(200);
    }

    // Nothing is visible or exportable until results are published, and they cannot be published while the window is open.
    const summary = (cookie = examiner) => request(draft.exam + "/analytics", { cookie });
    expect(await summary()).toMatchObject({ status: 200, data: { published: false, count: 0, mean: null, median: null } });
    expectCode(await request(draft.exam + "/analytics/export/moodle.csv", { cookie: examiner }), 409, "RESULTS_UNPUBLISHED");
    expect((await request("/api/candidate/results", { cookie: cookies[0] })).data.map(({ examId }: { examId: string }) => examId)).not.toContain(draft.examId);
    const publish = (cookie = examiner) => request(draft.exam + "/results/publish", { cookie, method: "POST" });
    expectCode(await publish(), 409, "EXAM_WINDOW_OPEN");
    await engine!.query("update exams set ends_at = now() - interval '1 second' where id = $1", [draft.examId]);
    expectCode(await publish(otherExaminer), 403, "FORBIDDEN");
    expect(await publish()).toMatchObject({ status: 200, data: { published: true, graded: 6 } });
    expect(await publish()).toMatchObject({ status: 200, data: { published: true } }); // publishing twice is harmless

    // Summary: scores 6, 5, 4, 0, 0, 0 out of 6.
    const stats = (await summary()).data;
    expect(stats).toMatchObject({ title: "Cohort results", published: true, totalMarks: 6, count: 6,
      mean: 2.5, median: 2, min: 0, max: 6, passMark: 3, passRate: 0.5 });
    expect(stats.distribution.map(({ count }: { count: number }) => count)).toEqual([3, 0, 0, 0, 0, 0, 1, 0, 1, 1]);

    // Item statistics per question.
    const items = (await request(draft.exam + "/analytics/items", { cookie: examiner })).data as Array<{ text: string; observations: number;
      facility: number; discrimination: number; skipped: number; mostChosenWrong: string | null; flags: string[] }>;
    const item = (text: string) => items.find((row) => row.text === text)!;
    expect(items).toHaveLength(6);
    expect(item("Q1")).toMatchObject({ observations: 6, facility: 0.5, skipped: 0.17, mostChosenWrong: "wrong two", flags: [] });
    expect(item("Q1").discrimination).toBeGreaterThan(0.8); // the strong candidates got it right
    expect(item("Q6")).toMatchObject({ facility: 0.17, flags: ["Very hard"] });
    expect(JSON.stringify(items)).not.toMatch(/isCorrect|"key"/);

    // Only the pair with identical wrong answers on every question is flagged, as a prompt for review, never a score.
    const pairs = (await request(draft.exam + "/analytics/collusion", { cookie: examiner })).data;
    expect(pairs).toHaveLength(1);
    expect(pairs[0]).toMatchObject({ matchingWrongAnswers: 6, questionsCompared: 6, label: "Possible answer sharing — review" });
    expect([...pairs[0].candidates].sort()).toEqual(["Cohort 4", "Cohort 5"]);
    expect(await request(draft.exam + "/analytics/fairness", { cookie: examiner })).toMatchObject({ data: { simulations: 500, basis: expect.stringContaining("Observed") } });

    // Candidates see only their own published result, without answer keys, and are told it is ready.
    const mine = (await request("/api/candidate/results", { cookie: cookies[1] })).data.filter(({ examId }: { examId: string }) => examId === draft.examId);
    expect(mine).toEqual([expect.objectContaining({ score: 5, percentage: 83.3, totalMarks: 6 })]);
    expect(mine[0].questions.map(({ awarded }: { awarded: number }) => awarded).sort()).toEqual([0, 1, 1, 1, 1, 1]);
    expect(JSON.stringify(mine)).not.toMatch(/isCorrect|"key"|answerKey/);
    expect((await request("/api/candidate/results", { cookie: cookies[5] })).data.find(({ examId }: { examId: string }) => examId === draft.examId))
      .toMatchObject({ score: 0, percentage: 0 });
    const notices = await engine!.query("select 1 from notifications where user_id = $1 and title = $2", [people[0].id, "Results published · Cohort results"]);
    expect(notices.rows).toHaveLength(1);

    // Exports: a Moodle grade CSV with formulas neutralised, and a summary PDF.
    const exported = await fetch(base + draft.exam + "/analytics/export/moodle.csv", { headers: { cookie: examiner } });
    expect(exported.status).toBe(200);
    const lines = (await exported.text()).trim().split(/\r?\n/);
    expect(lines[0]).toBe("Email,Full name,Grade");
    expect(lines.slice(1).sort()).toEqual(["cohort1@example.test,Cohort 1,6", "cohort2@example.test,Cohort 2,5", "cohort3@example.test,Cohort 3,4",
      "cohort4@example.test,Cohort 4,0", "cohort5@example.test,Cohort 5,0", "cohort6@example.test,\"'=HYPERLINK(1)\",0"]); // the leading ' stops spreadsheets running it as a formula
    const pdf = await fetch(base + draft.exam + "/report/pdf", { headers: { cookie: examiner } });
    expect(pdf.status).toBe(200);
    expect(Buffer.from(await pdf.arrayBuffer()).subarray(0, 4).toString()).toBe("%PDF");

    // Every analytics view and export belongs to the exam's own examiner only.
    for (const path of ["/analytics", "/analytics/items", "/analytics/collusion", "/analytics/fairness", "/analytics/export/moodle.csv", "/report/pdf"]) {
      for (const cookie of [otherExaminer, admin, cookies[0]]) expectCode(await request(draft.exam + path, { cookie }), 403, "FORBIDDEN");
    }
  }, 120_000);

  it("workspace: checks every answer type, saves batches all-or-nothing, tracks flags and progress, and closes everything on submit", async ({ onTestFailed }) => {
    onTestFailed(() => { console.error(logs); });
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
    const timeline = await engine!.query<{ chars: number[] }>(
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
    onTestFailed(() => { console.error(logs); });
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
    const paper = (await engine!.query<{ id: string }>("select question_id as id from attempt_questions where attempt_id = $1 order by position", [attemptId])).rows.map(({ id }) => id);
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
    const late = async () => (await engine!.query("select 1 from events where attempt_id = $1 and type = 'late_offline_save'", [attemptId])).rows.length;
    await engine!.query("update attempts set deadline_at = now() - interval '2 seconds', last_heartbeat_at = now() - interval '3 seconds' where id = $1", [attemptId]);
    expect((await save(paper[1])).status).toBe(200);
    expect(await late()).toBe(0);
    expectCode(await post("/next"), 409, "DEADLINE_PASSED"); // only saves get the grace

    // If the connection dropped before the deadline, saves made after reconnecting are kept for up to 2 minutes, logged for review.
    await engine!.query("update attempts set deadline_at = now() - interval '60 seconds', last_heartbeat_at = now() - interval '90 seconds' where id = $1", [attemptId]);
    expect((await save(paper[1])).status).toBe(200);
    expect((await save(paper[2])).status).toBe(200);
    expect(await late()).toBe(1); // logged once, not per save
    expect((await engine!.query("select 1 from heartbeat_gaps where attempt_id = $1", [attemptId])).rows.length).toBeGreaterThan(0);

    // After the grace the attempt is closed at its deadline.
    await engine!.query("update attempts set deadline_at = now() - interval '130 seconds', last_heartbeat_at = now() - interval '160 seconds' where id = $1", [attemptId]);
    expectCode(await save(paper[2]), 409, "DEADLINE_PASSED");
    const closed = await engine!.query<{ status: string; same: boolean }>("select status, submitted_at = deadline_at as same from attempts where id = $1", [attemptId]);
    expect(closed.rows[0]).toEqual({ status: "auto_submitted", same: true });
    expect(await post("/submit")).toMatchObject({ status: 200, data: { status: "auto_submitted" } });
  }, 90_000);

  it("admin dashboard: only admins manage accounts; create, edit, deactivate, search, page, reset and audit", async ({ onTestFailed }) => {
    onTestFailed(() => { console.error(logs); });
    const admin = await login("admin");
    const examiner = await login("examiner");
    const candidate = await login("candidate");
    const signIn = async (email: string, secret = password) => {
      const csrf = await fetch(`${base}/api/auth/csrf`);
      const response = await fetch(`${base}/api/auth/callback/credentials`, { method: "POST", redirect: "manual",
        headers: { cookie: cookies(csrf), "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ csrfToken: (await csrf.json()).csrfToken, email, password: secret }) });
      return /authjs\.session-token=/.test(cookies(response)) ? cookies(response) : null;
    };

    // Every admin endpoint refuses examiners and candidates, and asks anyone signed out to sign in.
    const id = crypto.randomUUID();
    const guarded: Array<[string, string, object?]> = [
      ["GET", "/api/admin/users"], ["POST", "/api/admin/users", { name: "X", email: "x@example.test", password: "long-enough-password", role: "candidate" }],
      ["PATCH", "/api/admin/users", { id, active: false }], ["POST", "/api/admin/users/import", { csv: "name,email,password,role" }],
      ["POST", `/api/admin/users/${id}/reset-password`], ["GET", "/api/admin/enrollments"],
      ["POST", `/api/admin/enrollments/${id}/unblock`, { reason: "Because." }],
      ["PUT", "/api/admin/org-settings", { name: "X", allowedDomains: [], allowExternalInvites: false }],
    ];
    for (const [method, path, data] of guarded) {
      for (const cookie of [examiner, candidate]) expectCode(await request(path, { cookie, method, data }), 403, "FORBIDDEN");
      expectCode(await request(path, { method, data }), 401, "UNAUTHENTICATED");
    }
    expect((await request("/api/admin/org-settings", { cookie: examiner })).status).toBe(200); // examiners may read it
    expectCode(await request("/api/admin/org-settings", { cookie: candidate }), 403, "FORBIDDEN");
    expect((await request("/api/admin/org-settings", { cookie: admin, method: "PUT",
      data: { name: "Test Institute", allowedDomains: ["example.test"], allowExternalInvites: true } })).status).toBe(200);

    // Creating accounts: one per email (case-insensitive), a strong enough password, no password hash in replies.
    const dana = { name: "Dana Admin Test", email: "dana.admin@example.test", password, role: "examiner" };
    const created = await request("/api/admin/users", { cookie: admin, method: "POST", data: dana });
    expect(created).toMatchObject({ status: 201, data: { email: "dana.admin@example.test", role: "examiner", active: true, isExternal: false } });
    expect(JSON.stringify(created)).not.toMatch(/passwordHash|password_hash/);
    expectCode(await request("/api/admin/users", { cookie: admin, method: "POST", data: { ...dana, email: "DANA.ADMIN@example.test" } }), 409, "EMAIL_EXISTS");
    expectCode(await request("/api/admin/users", { cookie: admin, method: "POST", data: { ...dana, email: "short@example.test", password: "short" } }), 400, "VALIDATION_ERROR");
    const danaId: string = created.data.id;
    const danaSession = await signIn("dana.admin@example.test");
    expect(danaSession).not.toBeNull();

    // Editing: a change is required, the account must exist, and every edit is audited with before and after.
    const patch = (data: object, cookie = admin) => request("/api/admin/users", { cookie, method: "PATCH", data: { id: danaId, ...data } });
    expectCode(await patch({}), 400, "VALIDATION_ERROR");
    expectCode(await request("/api/admin/users", { cookie: admin, method: "PATCH", data: { id: crypto.randomUUID(), name: "Nobody" } }), 404, "USER_NOT_FOUND");
    expect((await patch({ name: "Dana Renamed" })).data).toMatchObject({ name: "Dana Renamed" });

    // Deactivating ends the session at once and blocks new sign-ins until reactivated.
    expect((await patch({ active: false, reason: "Left the department." })).data).toMatchObject({ active: false });
    expectCode(await request("/api/exams", { cookie: danaSession! }), 401, "UNAUTHENTICATED");
    expect(await signIn("dana.admin@example.test")).toBeNull();
    expect((await patch({ active: true })).data).toMatchObject({ active: true });
    expect(await signIn("dana.admin@example.test")).not.toBeNull();

    // A promoted admin still cannot demote themselves; another admin can.
    expect((await patch({ role: "admin", reason: "Covering exams office." })).data).toMatchObject({ role: "admin" });
    const danaAdmin = (await signIn("dana.admin@example.test"))!;
    expectCode(await patch({ role: "examiner" }, danaAdmin), 403, "SELF_ACTION_FORBIDDEN");
    expect((await patch({ role: "examiner", reason: "Cover ended." })).data).toMatchObject({ role: "examiner" });

    // Password reset: a one-time password for an existing account only.
    expectCode(await request(`/api/admin/users/${crypto.randomUUID()}/reset-password`, { cookie: admin, method: "POST" }), 404, "USER_NOT_FOUND");
    const reset = await request(`/api/admin/users/${danaId}/reset-password`, { cookie: admin, method: "POST" });
    expect(reset).toMatchObject({ status: 200, data: { id: danaId, temporaryPassword: expect.any(String) } });
    expect(await signIn("dana.admin@example.test")).toBeNull();
    expect(await signIn("dana.admin@example.test", reset.data.temporaryPassword)).not.toBeNull();

    // Search and paging: 20 per page, by name, email or class section; search text is literal.
    const csv = ["name,email,password,role,section", ...Array.from({ length: 22 }, (_, i) => `Pager ${i},pager${i}@example.test,${password},candidate,PAGE 9Z`)].join("\n");
    expect((await request("/api/admin/users/import", { cookie: admin, method: "POST", data: { csv, commit: true } })).data).toMatchObject({ imported: 22 });
    const search = (query: string) => request("/api/admin/users?" + query, { cookie: admin });
    const first = (await search("q=page%209z")).data;
    expect(first).toMatchObject({ total: 22, page: 1, pages: 2, pageSize: 20 });
    expect(first.items).toHaveLength(20);
    const second = (await search("q=page%209z&page=2")).data;
    expect(second.items).toHaveLength(2);
    expect(new Set([...first.items, ...second.items].map(({ email }: { email: string }) => email)).size).toBe(22);
    expect((await search("q=pager1%40example")).data.items.map(({ email }: { email: string }) => email)).toEqual(["pager1@example.test"]);
    expect((await search("q=%25")).data.total).toBe(0); // "%" is not a wildcard
    expect((await search("q=_")).data.total).toBe(0);
    expectCode(await search("role=boss"), 400, "VALIDATION_ERROR");
    expectCode(await search("page=0"), 400, "VALIDATION_ERROR");

    // The audit log: admins see account changes; examiners only see entries about their own exams.
    const log = (await request("/api/audit", { cookie: admin })).data as Array<{ action: string; entityId: string; reason: string | null; before: { name?: string } | null; after: { name?: string } | null }>;
    const about = log.filter(({ entityId }) => entityId === danaId).map(({ action }) => action);
    expect(about).toEqual(expect.arrayContaining(["user_created", "user_updated", "role_changed", "password_reset"]));
    expect(log.find(({ entityId, before }) => entityId === danaId && before?.name === "Dana Admin Test")).toMatchObject({ action: "user_updated", after: { name: "Dana Renamed" } });
    expect(log.find(({ entityId, reason }) => entityId === danaId && reason === "Left the department.")).toMatchObject({ action: "user_updated" });
    expect(log.map(({ action }) => action)).toContain("org_settings_updated");
    const examinerLog = (await request("/api/audit", { cookie: examiner })).data as Array<{ action: string; entity: string }>;
    expect(examinerLog.filter(({ entity }) => entity === "user" || entity === "org")).toEqual([]);
  }, 90_000);

  it("admin dashboard: re-attempt requests go examiner → admin with reasons, and blocked candidates are unblocked only with a reason", async ({ onTestFailed }) => {
    onTestFailed(() => { console.error(logs); });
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
    await engine!.query("update attempts set pending_integrity_at = now() - interval '21 seconds' where id = $1", [started.data.id]);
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
    const told = await engine!.query("select 1 from notifications where user_id = $1 and title = 'Re-attempt request needs a decision'", [identities.admin]);
    expect(told.rows.length).toBeGreaterThan(0);

    expectCode(await decide(admin, { action: "reject" }), 400, "VALIDATION_ERROR");
    expect(await decide(admin, { action: "reject", reason: "The recording shows a second screen." }))
      .toMatchObject({ status: 200, data: { status: "rejected", adminReason: "The recording shows a second screen.", cooldownUntil: null } });
    expectCode(await decide(admin, { action: "approve", reason: "Changed my mind." }), 409, "REQUEST_CLOSED");
    const enrollment = async () => (await engine!.query<{ status: string; strikes: number }>("select status, strikes from enrollments where id = $1", [fixture.enrollmentId])).rows[0];
    expect(await enrollment()).toEqual({ status: "rejected", strikes: 1 });

    // Blocked candidates: listed for admins only; unblocking needs a reason, resets strikes and issues a fresh key after a cooldown.
    await engine!.query("update enrollments set status = 'blocked', strikes = 2 where id = $1", [fixture.enrollmentId]);
    const blocked = async () => ((await request("/api/admin/enrollments", { cookie: admin })).data as Array<{ id: string }>).map(({ id }) => id);
    expect(await blocked()).toContain(fixture.enrollmentId);
    const unblock = (data: object, enrollmentId = fixture.enrollmentId) => request(`/api/admin/enrollments/${enrollmentId}/unblock`, { cookie: admin, method: "POST", data });
    expectCode(await unblock({}), 400, "VALIDATION_ERROR");
    expectCode(await unblock({ reason: "Unknown enrolment." }, crypto.randomUUID()), 404, "ENROLLMENT_NOT_FOUND");
    const keysBefore = (await engine!.query("select 1 from activation_keys where enrollment_id = $1", [fixture.enrollmentId])).rows.length;
    expect(await unblock({ reason: "Appeal upheld by the exams committee." })).toMatchObject({ status: 200, data: { status: "cooldown", cooldownUntil: expect.any(String) } });
    expect(await enrollment()).toEqual({ status: "cooldown", strikes: 0 });
    const keys = await engine!.query<{ status: string }>("select status from activation_keys where enrollment_id = $1", [fixture.enrollmentId]);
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

  it("examiner dashboard: lists only their exams, guards publishing with the checklist, and only extends the window once candidates start", async ({ onTestFailed }) => {
    onTestFailed(() => { console.error(logs); });
    const examiner = await login("examiner");
    const otherExaminer = await login("examiner2");
    const admin = await login("admin");
    const candidate = await login("candidate2");
    const exam = (data: object, cookie = examiner) => request("/api/exams", { cookie, method: "POST", data });
    const now = Date.now();
    const fields = { title: "Lifecycle exam", startsAt: new Date(now - 30_000).toISOString(), endsAt: new Date(now + 120_000).toISOString(),
      durationMin: 30, totalMarks: 2, settings: { integrityMode: "standard", sequentialReveal: false } };

    // Creating: examiners only, with valid times and positive numbers.
    expectCode(await exam(fields, admin), 403, "FORBIDDEN");
    expectCode(await exam(fields, candidate), 403, "FORBIDDEN");
    expectCode(await exam({ ...fields, endsAt: "tomorrow" }), 400, "VALIDATION_ERROR");
    expectCode(await exam({ ...fields, durationMin: 0 }), 400, "VALIDATION_ERROR");
    expectCode(await exam({ ...fields, title: " " }), 400, "VALIDATION_ERROR");
    const made = await exam(fields);
    expect(made).toMatchObject({ status: 201, data: { status: "draft", examType: "quiz", totalMarks: 2 } });
    const examId: string = made.data.id;
    const e = "/api/exams/" + examId;
    const patch = (data: object, cookie = examiner) => request("/api/exams", { cookie, method: "PATCH", data: { id: examId, ...data } });
    const read = async () => (await request("/api/exams?id=" + examId, { cookie: examiner })).data;

    // The list shows an examiner only their own exams; admins see all of them.
    const ids = async (cookie: string) => ((await request("/api/exams", { cookie })).data as Array<{ id: string }>).map(({ id }) => id);
    expect(await ids(examiner)).toContain(examId);
    expect(await ids(otherExaminer)).not.toContain(examId);
    expect(await ids(admin)).toContain(examId);
    expectCode(await request("/api/exams", { cookie: candidate }), 403, "FORBIDDEN");
    expectCode(await request("/api/exams?id=" + examId, { cookie: otherExaminer }), 403, "FORBIDDEN");
    expectCode(await patch({ title: "Hijacked" }, otherExaminer), 403, "FORBIDDEN");
    expect(await read()).toMatchObject({ id: examId, editable: true, questionIds: [], sections: [expect.objectContaining({ title: "Section A", questionIds: [] })] });

    // The checklist explains what blocks publishing, and publishing refuses until it is clear.
    const checklist = async () => (await request(e + "/checklist", { cookie: examiner })).data;
    expect(await checklist()).toMatchObject({ canPublish: false, issues: ["Select at least one question."] });
    expectCode(await request(e + "/publish", { cookie: examiner, method: "POST" }), 409, "PUBLISH_CHECKLIST_FAILED");
    const sectionId = (await read()).sections[0].id;
    const questions = `${e}/sections/${sectionId}/questions`;
    const add = (marks: number, text: string) => request(questions, { cookie: examiner, method: "POST", data: { type: "single", text, topic: "Logic", difficulty: 1, marks,
      options: [{ id: "a", text: "yes", isCorrect: true }, { id: "b", text: "no", isCorrect: false }] } });
    expect((await add(2, "Is 2 even?")).status).toBe(201);
    expect(await checklist()).toMatchObject({ canPublish: true, issues: [], paper: { questions: 1, marks: 2, totalMarks: 2 } });
    // Drafts may be inconsistent while being edited; the checklist says why.
    // An edit changes only what it sends: type, course and instructions stay as they were.
    expect((await patch({ examType: "midterm", course: "LOG-101", instructions: "Answer every question." })).status).toBe(200);
    expect(await patch({ title: "Lifecycle exam" })).toMatchObject({ data: { examType: "midterm", course: "LOG-101", instructions: "Answer every question." } });
    expect((await patch({ totalMarks: 3 })).status).toBe(200);
    expect((await checklist()).issues).toEqual(["Every possible paper must total 3 marks. The current range is 2–2."]);
    expect((await patch({ totalMarks: 2, endsAt: new Date(now - 60_000).toISOString() })).status).toBe(200);
    expect((await checklist()).issues).toEqual(["The exam must end after it starts."]);
    expect((await patch({ endsAt: fields.endsAt })).status).toBe(200);
    expect(await request(e + "/publish", { cookie: examiner, method: "POST" })).toMatchObject({ status: 200, data: { status: "published" } });

    // Once published (before anyone starts), every change must keep the exam publishable, or nothing changes.
    expectCode(await patch({ totalMarks: 5 }), 409, "PUBLISH_CHECKLIST_FAILED");
    expect((await read()).totalMarks).toBe(2);
    expectCode(await add(1, "Is 3 odd?"), 409, "PUBLISH_CHECKLIST_FAILED");
    expect((await read()).questionIds).toHaveLength(1);
    expect((await patch({ title: "Lifecycle exam (v2)" })).data).toMatchObject({ title: "Lifecycle exam (v2)" });
    expect(await request(e + "/unpublish", { cookie: examiner, method: "POST" })).toMatchObject({ status: 200, data: { status: "draft" } });
    expect((await request(e + "/publish", { cookie: examiner, method: "POST" })).status).toBe(200);
    expectCode(await request(e + "/publish", { cookie: otherExaminer, method: "POST" }), 403, "FORBIDDEN");

    // After the first candidate starts, the exam is frozen: only extending the window is allowed, and it extends live deadlines.
    const enrolled = await request(e + "/enrollments", { cookie: examiner, method: "POST", data: { candidates: [{ candidateId: identities.candidate2 }] } });
    const started = await request(e + "/attempts", { cookie: candidate, method: "POST", data: { deviceCheck: true, key: enrolled.data[0].key } });
    expect(started.status, JSON.stringify(started)).toBe(201);
    expect(new Date(started.data.deadlineAt).getTime()).toBe(new Date(fields.endsAt).getTime()); // the window ends before 30 minutes are up
    expect((await read()).editable).toBe(false);
    const later = new Date(now + 600_000).toISOString();
    expectCode(await patch({ title: "Too late" }), 409, "EXAM_FROZEN");
    expectCode(await patch({ endsAt: new Date(now + 60_000).toISOString() }), 409, "EXAM_FROZEN"); // shortening
    expectCode(await patch({ endsAt: later, totalMarks: 2 }), 409, "EXAM_FROZEN"); // extension plus another change
    expectCode(await add(2, "Is 4 even?"), 409, "EXAM_FROZEN");
    const [{ question_id: onlyQuestion }] = (await engine!.query<{ question_id: string }>("select question_id from exam_questions where exam_id = $1", [examId])).rows;
    expectCode(await request(`${questions}?questionId=${onlyQuestion}`, { cookie: examiner, method: "DELETE" }), 409, "EXAM_FROZEN");
    expectCode(await request(e + "/unpublish", { cookie: examiner, method: "POST" }), 409, "EXAM_FROZEN");
    // The monitor's "extend window" button sends only the new end time.
    expect(await patch({ endsAt: later })).toMatchObject({ status: 200, data: { endsAt: later } });
    const state = await request("/api/attempts/" + started.data.id, { cookie: candidate });
    expect(new Date(state.data.deadlineAt).getTime()).toBe(new Date(later).getTime());

    const log = (await request("/api/audit", { cookie: examiner })).data as Array<{ action: string; entityId: string }>;
    expect(log.filter(({ entityId }) => entityId === examId).map(({ action }) => action)).toEqual(expect.arrayContaining(["exam_published", "exam_unpublished"]));
  }, 90_000);

  it("exam builder: sections and their questions stay owner-only, type-safe, ordered and audited, and freeze once candidates start", async ({ onTestFailed }) => {
    onTestFailed(() => { console.error(logs); });
    const examiner = await login("examiner");
    const otherExaminer = await login("examiner2");
    const admin = await login("admin");
    const candidate = await login("candidate2");
    const draft = await createDraft(examiner, { title: "Builder exam", totalMarks: 6, settings: { integrityMode: "standard", sequentialReveal: false } });
    const s = draft.exam + "/sections";
    const send = (path: string, method: string, data?: object, cookie = examiner) => request(path, { cookie, method, data });
    const list = async () => (await request(s, { cookie: examiner })).data as Array<{ id: string; title: string; position: number; questionIds: string[] }>;
    const mcq = (text: string, marks = 1) => ({ type: "single", text, topic: "Logic", difficulty: 1, marks,
      options: [{ id: "a", text: "yes", isCorrect: true }, { id: "b", text: "no", isCorrect: false }] });
    const written = { type: "written", text: "Explain your answer.", topic: "Logic", difficulty: 1, marks: 2 };

    // Only the exam's examiner reaches its sections.
    for (const cookie of [otherExaminer, admin, candidate]) expect((await request(s, { cookie })).status).toBe(403);
    expectCode(await send(s, "POST", { title: "Intruder" }, otherExaminer), 403, "FORBIDDEN");
    expectCode(await send(s, "POST", { title: " " }), 400, "VALIDATION_ERROR");

    // Sections are numbered in order of creation; a section from another exam is not found here.
    const sectionA = draft.sectionId;
    const sectionB = (await send(s, "POST", { title: "B — Written", allowedTypes: ["written"] })).data.id as string;
    const sectionC = (await send(s, "POST", { title: "C — Spare" })).data.id as string;
    expect((await list()).map(({ id, position }) => [id, position])).toEqual([[sectionA, 1], [sectionB, 2], [sectionC, 3]]);
    const elsewhere = await createDraft(otherExaminer, { title: "Someone else's exam", totalMarks: 1, settings: {} });
    expectCode(await send(s, "PATCH", { id: elsewhere.sectionId, title: "Taken" }), 404, "SECTION_NOT_FOUND");
    expectCode(await request(`${s}/${elsewhere.sectionId}/questions`, { cookie: examiner }), 404, "SECTION_NOT_FOUND");
    expectCode(await send(`${s}?sectionId=${elsewhere.sectionId}`, "DELETE"), 404, "SECTION_NOT_FOUND");
    expectCode(await send(s, "PATCH", { id: sectionA }), 400, "VALIDATION_ERROR"); // nothing to change

    // Questions must fit the section's types and be well formed.
    const questionsA = `${s}/${sectionA}/questions`;
    const questionsB = `${s}/${sectionB}/questions`;
    expectCode(await send(questionsA, "POST", { ...mcq("Broken"), options: [{ id: "a", text: "only", isCorrect: true }] }), 400, "VALIDATION_ERROR");
    expectCode(await send(questionsB, "POST", mcq("Wrong section")), 400, "SECTION_TYPE_CONFLICT");
    const ids: string[] = [];
    for (const text of ["Q1", "Q2", "Q3"]) {
      const made = await send(questionsA, "POST", mcq(text));
      expect(made.status).toBe(201);
      ids.push(made.data.id);
    }
    expect((await send(questionsB, "POST", written)).status).toBe(201);
    expect((await request(questionsA, { cookie: examiner })).data.map(({ text, position, course }: { text: string; position: number; course: string }) => [text, position, course]))
      .toEqual([["Q1", 1, ""], ["Q2", 2, ""], ["Q3", 3, ""]]);

    // Restricting a section's types is refused while other types are in it, and nothing else in that edit is kept.
    expectCode(await send(s, "PATCH", { id: sectionA, title: "A — Written only", allowedTypes: ["written"] }), 409, "SECTION_TYPE_CONFLICT");
    expect((await list())[0].title).toBe("Section A");
    expect((await send(s, "PATCH", { id: sectionA, title: "A — Choices", allowedTypes: ["single", "multi"] })).status).toBe(200);

    // Editing a question used only here changes it in place; a type outside the section is refused.
    const edited = await send(questionsA, "PATCH", { id: ids[0], question: mcq("Q1 (edited)") });
    expect(edited).toMatchObject({ status: 200, data: { id: ids[0] } });
    expectCode(await send(questionsA, "PATCH", { id: ids[0], question: written }), 400, "SECTION_TYPE_CONFLICT");
    expectCode(await send(questionsB, "PATCH", { id: ids[0], question: written }), 404, "QUESTION_NOT_IN_SECTION");

    // Removing a question takes it off this exam only once.
    expect(await send(`${questionsA}?questionId=${ids[2]}`, "DELETE")).toMatchObject({ status: 200, data: { removed: true } });
    expectCode(await send(`${questionsA}?questionId=${ids[2]}`, "DELETE"), 404, "QUESTION_NOT_IN_SECTION");
    expect((await request(questionsA, { cookie: examiner })).data.map(({ text }: { text: string }) => text)).toEqual(["Q1 (edited)", "Q2"]);

    // A pasted import into a typed section lists the questions of the wrong type as errors.
    const pasted = await send(`${s}/${sectionB}/import`, "POST", { format: "text", content: "1. 2 + 2 = ?\nA. 4\nB. 5\nAnswer: A\nTopic: Logic" });
    expect(pasted).toMatchObject({ status: 200, data: { imported: 0, valid: [], errors: [{ message: "B — Written accepts written questions only." }] } });

    // Per-section draws and marks shape the paper the checklist checks: A draws 1 of 2 at 4 marks, B gives its 2 marks.
    const checklist = async () => (await request(draft.exam + "/checklist", { cookie: examiner })).data;
    expect((await checklist()).issues).toContain("C — Spare has no questions.");
    expect((await send(`${s}?sectionId=${sectionC}`, "DELETE")).data).toEqual({ id: sectionC, deleted: true });
    expect((await send(s, "PATCH", { id: sectionA, blueprint: [{ topic: "Logic", difficulty: 1, count: 1 }], marksPerQuestion: 4 })).status).toBe(200);
    expect(await checklist()).toMatchObject({ canPublish: true, issues: [], paper: { questions: 2, marks: 6, totalMarks: 6 } });

    // Deleting a section removes its questions from the exam and renumbers the rest.
    const reordered = await send(s + "/reorder", "PATCH", { sectionIds: [sectionB, sectionA] });
    expect(reordered.data.map(({ id, position }: { id: string; position: number }) => [id, position])).toEqual([[sectionB, 1], [sectionA, 2]]);
    expectCode(await send(s + "/reorder", "PATCH", { sectionIds: [sectionB, sectionA, sectionC] }), 400, "INVALID_SECTION_ORDER");
    const extra = (await send(s, "POST", { title: "D — Draft" })).data.id as string;
    expect((await send(`${s}/${extra}/questions`, "POST", mcq("Temporary"))).status).toBe(201);
    expect((await send(`${s}?sectionId=${sectionB}`, "DELETE")).status).toBe(200);
    expect((await list()).map(({ id, position }) => [id, position])).toEqual([[sectionA, 1], [extra, 2]]);
    expect((await send(`${s}?sectionId=${extra}`, "DELETE")).status).toBe(200);
    expect((await request("/api/exams?id=" + draft.examId, { cookie: examiner })).data.questionIds).toHaveLength(2);
    expect((await send(questionsB, "GET")).status).toBe(404);

    // Once published, a builder change must keep the exam publishable: an empty new section is refused and not kept.
    expect((await checklist()).issues).toEqual(["Every possible paper must total 6 marks. The current range is 4–4."]); // B's 2 marks went with it
    expect((await send("/api/exams", "PATCH", { id: draft.examId, totalMarks: 4 })).status).toBe(200);
    expect((await send(draft.exam + "/publish", "POST")).status).toBe(200);
    expectCode(await send(s, "POST", { title: "E — Empty" }), 409, "PUBLISH_CHECKLIST_FAILED");
    expect(await list()).toHaveLength(1);

    // After a candidate starts, sections and questions are read-only.
    const enrolled = await send(draft.exam + "/enrollments", "POST", { candidates: [{ candidateId: identities.candidate2 }] });
    const started = await send(draft.exam + "/attempts", "POST", { deviceCheck: true, key: enrolled.data[0].key }, candidate);
    expect(started.status, JSON.stringify(started)).toBe(201);
    expectCode(await send(s, "POST", { title: "Late" }), 409, "EXAM_FROZEN");
    expectCode(await send(s, "PATCH", { id: sectionA, shuffle: false }), 409, "EXAM_FROZEN");
    expectCode(await send(s + "/reorder", "PATCH", { sectionIds: [sectionA] }), 409, "EXAM_FROZEN");
    expectCode(await send(`${s}?sectionId=${sectionA}`, "DELETE"), 409, "EXAM_FROZEN");
    expectCode(await send(questionsA, "PATCH", { id: ids[1], question: mcq("Too late") }), 409, "EXAM_FROZEN");
    expectCode(await send(`${s}/${sectionA}/import`, "POST", { format: "text", content: "1. 1 = 1?\nA. yes\nB. no\nAnswer: A\nTopic: Logic", commit: true }), 409, "EXAM_FROZEN");
    expect((await request(questionsA, { cookie: examiner })).data.map(({ text }: { text: string }) => text)).toEqual(["Q1 (edited)", "Q2"]);

    const log = (await request("/api/audit", { cookie: examiner })).data as Array<{ action: string; entityId: string }>;
    const actions = log.filter(({ entityId }) => entityId === draft.examId).map(({ action }) => action);
    for (const action of ["section_created", "section_updated", "section_deleted"]) expect(actions).toContain(action);
  }, 90_000);

  it("admin test exams: admin only, validated, and explains missing demo data instead of creating half an exam set", async ({ onTestFailed }) => {
    onTestFailed(() => console.error(logs));
    const [admin, examiner, candidate] = [await login("admin"), await login("examiner"), await login("candidate")];
    const create = (cookie: string, data: object) => request("/api/admin/test-exams", { cookie, method: "POST", data });
    expectCode(await create(examiner, {}), 403, "FORBIDDEN");
    expectCode(await create(candidate, {}), 403, "FORBIDDEN");
    expectCode(await create(admin, { candidateEmail: "not-an-email" }), 400, "VALIDATION_ERROR");
    expectCode(await create(admin, { candidateEmail: "examiner@example.test" }), 404, "CANDIDATE_NOT_FOUND");
    // This test database has the demo examiner but not the seeded MATH-101 bank: nothing is created.
    expectCode(await create(admin, {}), 409, "DEMO_DATA_MISSING");
    const titles = (await request("/api/exams", { cookie: admin })).data.map(({ title }: { title: string }) => title);
    expect(titles.filter((title: string) => title.startsWith("Test — ") || title.startsWith("Camera check — "))).toEqual([]);

    // Delete: a started test exam goes with its attempt and evidence; an exam made by hand stays.
    const question = { type: "single", text: "2 + 2?", topic: "Arithmetic", difficulty: 1, marks: 2,
      options: [{ id: "a", text: "4", isCorrect: true }, { id: "b", text: "5", isCorrect: false }] };
    const testDraft = await createDraft(examiner, { title: "Test — Delete me", instructions: "Test scenario. Try deleting it.", totalMarks: 2, settings: {} });
    expect((await request(testDraft.questions, { cookie: examiner, method: "POST", data: question })).status).toBe(201);
    const live = await activate(examiner, testDraft);
    const otherCandidate = await login("candidate2");
    const started = await live.start(otherCandidate);
    expect(started.status, JSON.stringify(started)).toBe(201);
    const signal = await request(`/api/attempts/${started.data.id}/events`, { cookie: otherCandidate, method: "POST",
      data: { sessionId: started.data.sessionId, type: "fullscreen_exit" } });
    expect(signal.status, JSON.stringify(signal)).toBe(200);
    const handMade = await createDraft(examiner, { title: "Camera quiz made by hand", instructions: "Real exam.", totalMarks: 2, settings: {} });
    expectCode(await request("/api/admin/test-exams", { cookie: examiner, method: "DELETE" }), 403, "FORBIDDEN");
    expect(await request("/api/admin/test-exams", { cookie: admin, method: "DELETE" })).toMatchObject({ status: 200, data: { deleted: 1 } });
    const left = (await request("/api/exams", { cookie: admin })).data.map(({ id }: { id: string }) => id);
    expect(left).toContain(handMade.examId);
    expect(left).not.toContain(testDraft.examId);
    expectCode(await request(`/api/attempts/${started.data.id}`, { cookie: otherCandidate }), 403, "FORBIDDEN");
    expect(await request("/api/admin/test-exams", { cookie: admin, method: "DELETE" })).toMatchObject({ status: 200, data: { deleted: 0 } });
  }, 90_000);
});
