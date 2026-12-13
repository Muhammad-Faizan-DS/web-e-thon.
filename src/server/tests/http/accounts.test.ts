import { describe, expect, it } from "vitest";
import { hash } from "bcryptjs";
import { cookies, login, request, expectCode, createDraft, db, serverLogs, identities, password, base } from "./helpers";

describe("Accounts and administration: sign-in lockout, institution-controlled accounts, imports and the admin dashboard", () => {
  it("locks sign-in after repeated failures, lifts it on admin reset, and sends security headers", async ({ onTestFailed }) => {
    onTestFailed(() => console.error(serverLogs()));
    await db.query("insert into users (name, email, password_hash, role) values ($1, $2, $3, 'candidate')",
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
    const [{ id }] = (await db.query<{ id: string }>("select id from users where email = 'locked@example.test'")).rows;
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
  it("keeps accounts institution-controlled: external invites, enrol-by-email and audited role changes (PRD §24.2)", async ({ onTestFailed }) => {
    onTestFailed(() => { console.error(serverLogs()); });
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
  it("guards admins against self-lockout, pages users, routes disputes, notifies people and removes candidates only with a reason", async ({ onTestFailed }) => {
    onTestFailed(() => { console.error(serverLogs()); });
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
    await db.query("update users set password_hash = (select password_hash from users where id = $1) where id = $2", [identities.candidate, identities.candidate2]);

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
  it("invites a whole class section or a few picked people, and a re-invite only adds newcomers", async ({ onTestFailed }) => {
    onTestFailed(() => { console.error(serverLogs()); });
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

    const notices = await db.query<{ title: string; body: string }>("select title, body from notifications where user_id = $1", [late.id]);
    expect(notices.rows).toEqual([expect.objectContaining({ title: "You're invited to Section invites", body: expect.stringContaining("activation key") })]);
    const log = await request("/api/audit", { cookie: admin });
    expect(log.data).toEqual(expect.arrayContaining([expect.objectContaining({ action: "candidates_enrolled", entityId: draft.examId,
      after: expect.objectContaining({ enrollments: 1, sections: ["TEST 7A"] }) })]));
    expect((await request("/api/admin/users", { cookie: admin, method: "PATCH", data: { id: zara.id, section: "" } })).data).toMatchObject({ section: null });
  });
  it("imports user accounts from CSV: preview first, then commit, with per-row errors (admin only)", async ({ onTestFailed }) => {
    onTestFailed(() => { console.error(serverLogs()); });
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
    const users = async () => (await db.query<{ email: string }>("select email from users where email like '%import%' or email like '%khan%' or email like '%ahmed%'")).rows;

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
  it("admin dashboard: only admins manage accounts; create, edit, deactivate, search, page, reset and audit", async ({ onTestFailed }) => {
    onTestFailed(() => { console.error(serverLogs()); });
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
});
