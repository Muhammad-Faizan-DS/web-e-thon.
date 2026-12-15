import { describe, expect, it } from "vitest";
import { login, request, expectCode, createDraft, activate, beginRules, db, serverLogs, identities, password, base } from "./helpers";

describe("Results: grading gates, disputes, publishing, analytics and exports", () => {
  it("gates publication on written grading and incident review, then signs a candidate PDF", async ({ onTestFailed }) => {
    onTestFailed(() => { console.error(serverLogs()); });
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
    expect((await post("/events", { type: "text_inserted", qid, chars: 120 })).status).toBe(200);
    expect((await post("/submit", {})).status).toBe(200);
    await db.query("update exams set ends_at = now() - interval '1 second' where id = $1", [fixture.examId]);
    const publish = () => request(fixture.exam + "/results/publish", { cookie: examiner, method: "POST" });
    expectCode(await publish(), 409, "PUBLICATION_BLOCKED");
    const queue = await request(fixture.exam + "/grading", { cookie: examiner });
    expect(queue).toMatchObject({ status: 200, data: { blockers: { ungraded: 1, unreviewed: 1 } } });
    // The written answer's activity shows the blocked paste and the large insert, by length only.
    const activity = queue.data.attempts.flatMap((item: { questions: Array<{ blockedPastes: Array<{ type: string; meta: { chars: number } }> }> }) =>
      item.questions.flatMap((answer) => answer.blockedPastes));
    expect(activity.map(({ type, meta }: { type: string; meta: { chars: number } }) => [type, meta.chars]).sort())
      .toEqual([["paste_blocked", 31], ["text_inserted", 120]]);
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
    // The accounts are shared with other test files, so read only this exam's entry from the candidate's results.
    const resultsFor = async (cookie: string) => {
      const results = await request("/api/candidate/results", { cookie });
      expect(results.status).toBe(200);
      return (results.data as Array<{ examId: string }>).filter(({ examId }) => examId === fixture.examId);
    };
    expect(await resultsFor(candidate)).toEqual([expect.objectContaining({ score: 3.75 })]);
    // Once published, a grade can only change through a regrade with a recorded reason.
    expectCode(await grade(4), 409, "REGRADE_REQUIRED");
    expectCode(await regrade(examiner, {}), 400, "VALIDATION_ERROR");
    expectCode(await regrade(otherExaminer, { reason: "Trying someone else's exam." }), 403, "FORBIDDEN");
    expectCode(await regrade(examiner, { marks: 5, reason: "More than the question is worth." }), 400, "MARKS_OUT_OF_RANGE");
    expect(await regrade(examiner, { reason: "Candidate's dispute upheld on review." })).toMatchObject({ status: 200, data: { score: 4 } });
    expect(await resultsFor(candidate)).toEqual([expect.objectContaining({ score: 4, questions: [expect.objectContaining({ awarded: 4, regradedAt: expect.any(String),
      feedback: "Full marks after review." })] })]);
    const regraded = await request("/api/candidate/results", { cookie: candidate });
    expect(JSON.stringify(regraded.data)).not.toMatch(/answerKey|"key"/); // BR-05: no answer keys in candidate results
    expect((await request("/api/audit", { cookie: admin })).data).toEqual(expect.arrayContaining([expect.objectContaining({
      action: "answer_regraded", entityId: attemptId, reason: "Candidate's dispute upheld on review." })]));
    expect(await resultsFor(other)).toEqual([]);
    const pdf = "/api/reports/" + attemptId + "/pdf";
    expectCode(await request(pdf, { cookie: other }), 403, "FORBIDDEN");
    const download = await fetch(base + pdf, { headers: { cookie: candidate } });
    expect(download.status, download.status === 200 ? "" : await download.clone().text()).toBe(200);
    expect(Buffer.from(await download.arrayBuffer()).subarray(0, 4).toString()).toBe("%PDF");
    const report = await db.query<{ verify_code: string }>("select verify_code from reports where attempt_id = $1", [attemptId]);
    expect(await request("/api/verify/" + report.rows[0].verify_code)).toMatchObject({ data: { valid: true, score: 4, name: "O*** c***" } }); // reflects the regrade
    expect(await request("/api/verify/" + "0".repeat(40))).toMatchObject({ data: { valid: false } });
    expect(await request(fixture.exam + "/analytics/fairness", { cookie: examiner })).toMatchObject({ data: { simulations: 500 } });
  }, 90_000);
  it("routes disputes to the right people, hides complaints about the examiner from them, and audits answers", async ({ onTestFailed }) => {
    onTestFailed(() => { console.error(serverLogs()); });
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

    const titles = async (userId: string, text: string) => (await db.query<{ title: string }>(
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
  it("publishes results only after the window closes, then gives exact analytics, item stats, collusion flags and exports to the owner", async ({ onTestFailed }) => {
    onTestFailed(() => { console.error(serverLogs()); });
    const admin = await login("admin");
    const examiner = await login("examiner");
    const otherExaminer = await login("examiner2");
    await request("/api/admin/org-settings", { cookie: admin, method: "PUT",
      data: { name: "Test Institute", allowedDomains: ["example.test"], allowExternalInvites: true } });
    // Six candidates; the last name starts with "=" to check spreadsheet formula escaping in the grade export.
    const names = ["Cohort 1", "Cohort 2", "Cohort 3", "Cohort 4", "Cohort 5", "=HYPERLINK(1)"];
    const csv = ["name,email,password,role", ...names.map((name, i) => `${name},cohort${i + 1}@example.test,${password},candidate`)].join("\n");
    expect((await request("/api/admin/users/import", { cookie: admin, method: "POST", data: { csv, commit: true } })).data).toMatchObject({ imported: 6 });
    const people = (await db.query<{ id: string; email: string }>("select id, email from users where email like 'cohort%' order by email")).rows;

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
      const began = await beginRules(cookie, run.data.id);
      const a = "/api/attempts/" + run.data.id;
      const sessionId: string = began.data.sessionId;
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
    await db.query("update exams set ends_at = now() - interval '1 second' where id = $1", [draft.examId]);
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
    const notices = await db.query("select 1 from notifications where user_id = $1 and title = $2", [people[0].id, "Results published · Cohort results"]);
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
});
