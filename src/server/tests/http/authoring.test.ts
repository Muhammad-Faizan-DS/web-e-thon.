import { describe, expect, it } from "vitest";
import { login, request, expectCode, createDraft, activate, beginRules, db, serverLogs, identities, base } from "./helpers";

describe("Exam authoring: sections, imports, keys, the examiner dashboard, the builder and demo test exams", () => {
  it("authors sectioned exams through manual entry, text, CSV and ZIP with exam isolation", async ({ onTestFailed }) => {
    onTestFailed(() => { console.error(serverLogs()); });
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
    // AI generation is optional (PRD §24.7): off without GROQ_API_KEY, and ownership is checked before that.
    expect(await request(`${s}/${sectionA}/generate`, { cookie: examiner })).toMatchObject({ status: 200, data: { available: false } });
    expectCode(await request(`${s}/${sectionA}/generate`, { cookie: examiner, method: "POST", data: { topic: "Fractions" } }), 503, "GENERATOR_OFF");
    expectCode(await request(`${s}/${sectionA}/generate`, { cookie: otherExaminer, method: "POST", data: { topic: "Fractions" } }), 403, "FORBIDDEN");
    expectCode(await request(`${s}/${sectionA}/generate`, { cookie: candidate, method: "POST", data: { topic: "Fractions" } }), 403, "FORBIDDEN");
    const uploadMaterial = async (cookie: string) => {
      const form = new FormData();
      form.set("file", new Blob(["Fractions are parts of a whole."], { type: "text/plain" }), "notes.txt");
      form.set("options", JSON.stringify({ count: 5 }));
      const response = await fetch(`${base}${s}/${sectionA}/generate`, { method: "POST", headers: { cookie }, body: form });
      return { status: response.status, ...await response.json() };
    };
    expectCode(await uploadMaterial(examiner), 503, "GENERATOR_OFF");
    expectCode(await uploadMaterial(otherExaminer), 403, "FORBIDDEN");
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
    await db.query("insert into exam_questions (exam_id, question_id, section_id, position) values ($1, $2, $3, 2)",
      [other.examId, manual.data.id, other.sectionId]);
    const changed = await request(sectionAQuestions, { cookie: examiner, method: "PATCH", data: {
      id: manual.data.id, question: { ...mcq, text: "Updated question in this exam" },
    } });
    expect(changed.status).toBe(200);
    expect(changed.data.id).not.toBe(manual.data.id);
    expect((await request(other.questions, { cookie: examiner })).data).toEqual(expect.arrayContaining([expect.objectContaining({ text: "2 + 2 = ?" })]));

    const checklist = await request(`/api/exams/${made.data.id}/checklist`, { cookie: examiner });
    expect(checklist, JSON.stringify(checklist)).toMatchObject({ data: { canPublish: true } });
    // The question checker rides along with the checklist as advice only (PRD §6.6).
    expect(checklist.data.quality).toMatchObject({ choiceQuestions: expect.any(Number), guessScore: expect.any(Number),
      strategies: expect.any(Array), flagged: expect.any(Array), lookAlikes: expect.any(Array), reused: expect.any(Array) });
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
    expect(started, JSON.stringify(started)).toMatchObject({ status: 201, data: { totalQuestions: 3, awaitingRules: true } });
    const began = await beginRules(candidate, started.data.id);
    const state = await request(`/api/attempts/${started.data.id}`, { cookie: candidate });
    expect(state.data.sections).toEqual([
      { id: sectionB, title: "B — Written", instructions: "Show your reasoning.", firstPosition: 1, count: 1 },
      { id: sectionA, title: "A — MCQs", instructions: "", firstPosition: 2, count: 2 },
    ]);
    expect(state.data.palette.map(({ sectionId }: { sectionId: string }) => sectionId)).toEqual([sectionB, sectionA, sectionA]);
    const first = await request(`/api/attempts/${started.data.id}/questions/1`, { cookie: candidate, headers: { "x-exam-session-id": began.data.sessionId } });
    expect(first.data).toMatchObject({ sectionId: sectionB, type: "written", marks: 5 });
    expect(JSON.stringify(first)).not.toContain("isCorrect");
    expectCode(await request(s, { cookie: examiner, method: "PATCH", data: { id: sectionA, title: "Renamed" } }), 409, "EXAM_FROZEN");
  });
  it("issues a key per candidate automatically, seeds papers from it, opens practice without a key and shows instant results", async ({ onTestFailed }) => {
    onTestFailed(() => { console.error(serverLogs()); });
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
    expect(started, JSON.stringify(started)).toMatchObject({ status: 201, data: { totalQuestions: 2, awaitingRules: true } });
    // Key stays active on the rules screen; acknowledging rules consumes it.
    expect((await request(quiz.exam + "/keys", { cookie: examiner })).data.find(({ candidateId }: { candidateId: string }) => candidateId === identities.candidate))
      .toMatchObject({ status: "active", key: mine });
    await beginRules(candidate, started.data.id);
    expect((await request(quiz.exam + "/keys", { cookie: examiner })).data.find(({ candidateId }: { candidateId: string }) => candidateId === identities.candidate))
      .toMatchObject({ status: "used", key: null });
    const monitor = await request(quiz.exam + "/monitor", { cookie: examiner });
    expect(monitor, JSON.stringify(monitor)).toMatchObject({ status: 200, data: { attempts: [expect.objectContaining({ id: started.data.id })] } });
    expect((await request(`/api/exams/${quiz.examId}/analytics/collusion`, { cookie: examiner })).status).toBe(200);
    const audit = await request("/api/audit", { cookie: admin });
    expect(audit.data.map(({ action }: { action: string }) => action)).toEqual(expect.arrayContaining(["exam_published", "candidates_enrolled", "attempt_clock_started"]));

    // Practice: no key, unlimited open questions, result visible right after submit with verification details.
    const practice = await createDraft(examiner, { title: "Practice set", examType: "practice", totalMarks: 2,
      settings: { integrityMode: "standard", openLimit: null, sequentialReveal: false } });
    for (const text of ["5 + 5", "6 + 6"]) await request(practice.questions, { cookie: examiner, method: "POST", data: single(text) });
    expect((await request(practice.exam + "/publish", { cookie: examiner, method: "POST" })).status).toBe(200);
    await request(practice.exam + "/enrollments", { cookie: examiner, method: "POST", data: { candidates: [{ candidateId: identities.candidate2 }] } });
    const dashboard = await request("/api/candidate/exams", { cookie: otherCandidate });
    expect(dashboard.data.available).toEqual(expect.arrayContaining([expect.objectContaining({ id: practice.examId, keyRequired: false, examType: "practice" })]));
    const run = await request(practice.exam + "/attempts", { cookie: otherCandidate, method: "POST", data: { deviceCheck: true } });
    expect(run, JSON.stringify(run)).toMatchObject({ status: 201, data: { awaitingRules: true } });
    const beganPractice = await beginRules(otherCandidate, run.data.id);
    const a = `/api/attempts/${run.data.id}`;
    const session = beganPractice.data.sessionId as string;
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
  it("examiner dashboard: lists only their exams, guards publishing with the checklist, and only extends the window once candidates start", async ({ onTestFailed }) => {
    onTestFailed(() => { console.error(serverLogs()); });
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
    const [{ question_id: onlyQuestion }] = (await db.query<{ question_id: string }>("select question_id from exam_questions where exam_id = $1", [examId])).rows;
    expectCode(await request(`${questions}?questionId=${onlyQuestion}`, { cookie: examiner, method: "DELETE" }), 409, "EXAM_FROZEN");
    expectCode(await request(e + "/unpublish", { cookie: examiner, method: "POST" }), 409, "EXAM_FROZEN");
    // The monitor's "extend window" button sends only the new end time.
    expect(await patch({ endsAt: later })).toMatchObject({ status: 200, data: { endsAt: later } });
    const state = await request("/api/attempts/" + started.data.id, { cookie: candidate });
    expect(new Date(state.data.deadlineAt).getTime()).toBe(new Date(later).getTime());
    // After results are published, extending the window is refused (fairness: no silent reopen).
    await db.query("update exams set ends_at = now() - interval '1 minute', results_published = true where id = $1", [examId]);
    expectCode(await patch({ endsAt: new Date(Date.now() + 900_000).toISOString() }), 409, "RESULTS_PUBLISHED");

    const log = (await request("/api/audit", { cookie: examiner })).data as Array<{ action: string; entityId: string }>;
    expect(log.filter(({ entityId }) => entityId === examId).map(({ action }) => action)).toEqual(expect.arrayContaining(["exam_published", "exam_unpublished"]));
  }, 90_000);
  it("exam builder: sections and their questions stay owner-only, type-safe, ordered and audited, and freeze once candidates start", async ({ onTestFailed }) => {
    onTestFailed(() => { console.error(serverLogs()); });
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
    onTestFailed(() => console.error(serverLogs()));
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
