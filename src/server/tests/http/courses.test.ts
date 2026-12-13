import { describe, expect, it } from "vitest";
import { activate, base, createDraft, db, expectCode, identities, login, request, serverLogs } from "./helpers";

describe("Course hub: course pages and past papers", () => {
  it("keeps pages to their owner, releases papers only after results, and shows answers only when released", async ({ onTestFailed }) => {
    onTestFailed(() => { console.error(serverLogs()); });
    const examiner = await login("examiner");
    const other = await login("examiner2");
    const member = await login("candidate2");
    const outsider = await login("candidate");
    const code = `HUB ${Date.now().toString(36).toUpperCase()}`;

    const draft = await createDraft(examiner, { title: "Course hub midterm", course: `  ${code.toLowerCase()} `, totalMarks: 3, settings: { integrityMode: "standard" } });
    const single = await request(draft.questions, { cookie: examiner, method: "POST", data: { type: "single", text: "2 + 2", topic: "Arithmetic", difficulty: 1, marks: 1,
      options: [{ id: "a", text: "4", isCorrect: true }, { id: "b", text: "5", isCorrect: false }] } });
    expect(single.status, JSON.stringify(single)).toBe(201);
    const written = await request(draft.questions, { cookie: examiner, method: "POST", data: { type: "written", text: "Explain why 2 + 2 = 4.", topic: "Arithmetic", difficulty: 1, marks: 2, options: [] } });
    expect(written.status, JSON.stringify(written)).toBe(201);
    const writtenId = written.data.id as string;
    expect((await request(`${draft.exam}/copilot/rubrics/${writtenId}`, { cookie: examiner, method: "PUT", data: {
      criteria: [{ label: "Counts on", points: 1 }, { label: "Explains", points: 1 }], modelAnswer: "Two and two more make four." } })).status).toBe(200);
    expect((await request(draft.exam + "/publish", { cookie: examiner, method: "POST" })).status).toBe(200);
    expect((await request(draft.exam + "/enrollments", { cookie: examiner, method: "POST", data: { candidates: [{ candidateId: identities.candidate2 }] } })).status).toBe(200);

    // Pages: examiners only, one per code per examiner, owner only.
    const page = { code, title: "Course hub statistics", term: "Fall", outcomes: [{ id: "CLO1", text: "Add numbers." }], weeks: [{ week: 1, topic: "Adding", outcomes: ["CLO1"] }] };
    expectCode(await request("/api/courses", { cookie: member, method: "POST", data: page }), 403, "FORBIDDEN");
    const created = await request("/api/courses", { cookie: examiner, method: "POST", data: page });
    expect(created, JSON.stringify(created)).toMatchObject({ status: 201, data: { code } });
    const courseId = created.data.id as string;
    expectCode(await request("/api/courses", { cookie: examiner, method: "POST", data: { ...page, code: code.toLowerCase() } }), 409, "COURSE_EXISTS");
    expectCode(await request(`/api/courses/${courseId}`, { cookie: other }), 403, "FORBIDDEN");
    expectCode(await request(`/api/courses/${courseId}`, { cookie: other, method: "PUT", data: page }), 403, "FORBIDDEN");
    // Materials: links per week, stored with the page; script links are refused.
    const materials = [{ title: "Week 1 slides", url: "https://example.org/w1.pdf", kind: "slides", note: "Read first." }];
    expectCode(await request(`/api/courses/${courseId}`, { cookie: examiner, method: "PUT", data: { ...page,
      weeks: [{ ...page.weeks[0], materials: [{ title: "Bad", url: "javascript:alert(1)" }] }] } }), 400, "VALIDATION_ERROR");
    expect((await request(`/api/courses/${courseId}`, { cookie: examiner, method: "PUT", data: { ...page, weeks: [{ ...page.weeks[0], materials }] } })).status).toBe(200);
    const view = await request(`/api/courses/${courseId}`, { cookie: examiner });
    expect(view).toMatchObject({ status: 200, data: { students: 1, exams: [expect.objectContaining({ id: draft.examId, paper: null, resultsPublished: false })] } });

    // The member sees the course page (the exam's course code matched, trimmed and upper-cased); the outsider does not.
    expect((await request("/api/candidate/courses", { cookie: member })).data).toEqual(expect.arrayContaining([expect.objectContaining({ id: courseId, papers: 0 })]));
    expect((await request("/api/candidate/courses", { cookie: outsider })).data).not.toEqual(expect.arrayContaining([expect.objectContaining({ id: courseId })]));
    expectCode(await request(`/api/candidate/courses/${courseId}`, { cookie: outsider }), 404, "COURSE_NOT_FOUND");

    // Releasing: only after results, only by the owner.
    const release = (cookie: string, data: object = {}) => request(`/api/courses/${courseId}/papers`, { cookie, method: "POST", data: { examId: draft.examId, ...data } });
    expectCode(await release(examiner), 409, "RESULTS_NOT_PUBLISHED");
    await db.query("update exams set results_published = true, ends_at = now() - interval '1 second' where id = $1", [draft.examId]);
    expectCode(await release(other), 403, "FORBIDDEN");

    // A question still used in an exam whose results are not out needs an explicit acknowledgement.
    const upcoming = await createDraft(examiner, { title: "Course hub final", course: code, totalMarks: 1, settings: { integrityMode: "standard" } });
    await db.query(`insert into exam_questions (exam_id, question_id, section_id, position, snapshot)
      select $1, question_id, $2, 0, snapshot from exam_questions where exam_id = $3 and question_id <> $4`, [upcoming.examId, upcoming.sectionId, draft.examId, writtenId]);
    const leak = await release(examiner);
    expectCode(leak, 409, "PAPER_QUESTIONS_IN_USE");
    expect(JSON.stringify(leak)).toContain("Course hub final");
    const released = await release(examiner, { acknowledge: true, note: "Good luck." });
    expect(released.status, JSON.stringify(released)).toBe(200);
    const paperId = released.data.id as string;

    // Questions only: no answers or criteria reach the candidate (BR-05).
    const course = await request(`/api/candidate/courses/${courseId}`, { cookie: member });
    expect(course).toMatchObject({ status: 200, data: { course: { outcomes: [{ id: "CLO1" }], weeks: [{ week: 1, materials: [expect.objectContaining({ title: "Week 1 slides", kind: "slides" })] }] }, papers: [expect.objectContaining({ id: paperId, sat: true, includeAnswers: false })] } });
    const paper = await request(`/api/candidate/papers/${paperId}`, { cookie: member });
    expect(paper).toMatchObject({ status: 200, data: { paper: { note: "Good luck.", includeAnswers: false, hasCriteria: false }, questions: [expect.anything(), expect.anything()] } });
    expect(JSON.stringify(paper.data)).not.toMatch(/isCorrect|answerKey|criteria|modelAnswer/);
    expectCode(await request(`/api/candidate/papers/${paperId}`, { cookie: outsider }), 404, "PAPER_NOT_FOUND");
    // Practice only uses papers released with answers: none yet.
    const practice = (cookie: string) => request(`/api/candidate/courses/${courseId}/practice`, { cookie });
    expect(await practice(member)).toMatchObject({ status: 200, data: { questions: [], papers: [] } });
    expectCode(await practice(outsider), 404, "COURSE_NOT_FOUND");
    expectCode(await practice(examiner), 403, "FORBIDDEN");
    expectCode(await request(`/api/candidate/papers/${paperId}`, { cookie: examiner }), 403, "FORBIDDEN");

    // Re-released with answers and criteria: now they show.
    expect((await release(examiner, { acknowledge: true, includeAnswers: true, includeRubrics: true })).status).toBe(200);
    const full = await request(`/api/candidate/papers/${paperId}`, { cookie: member });
    expect(full.data.paper).toMatchObject({ includeRubrics: true, hasCriteria: true });
    expect((await request(`/api/candidate/courses/${courseId}`, { cookie: member })).data.papers[0]).toMatchObject({ hasCriteria: true });
    const byType = (type: string) => full.data.questions.find((question: { type: string }) => question.type === type);
    expect(byType("single").options).toEqual([{ id: "a", text: "4", isCorrect: true }, { id: "b", text: "5", isCorrect: false }]);
    const drill = await practice(member);
    expect(drill.data).toMatchObject({ papers: [{ id: paperId, questions: 2 }], topics: [{ name: "Arithmetic", count: 2 }] });
    expect(drill.data.questions.map((question: { type: string }) => question.type).sort()).toEqual(["single", "written"]);
    expect(byType("written").rubric).toMatchObject({ criteria: [{ label: "Counts on", points: 1 }, { label: "Explains", points: 1 }], modelAnswer: "Two and two more make four." });

    // Withdrawn papers disappear; the audit log has each step.
    expectCode(await request(`/api/courses/${courseId}/papers/${draft.examId}`, { cookie: other, method: "DELETE" }), 403, "FORBIDDEN");
    expect((await request(`/api/courses/${courseId}/papers/${draft.examId}`, { cookie: examiner, method: "DELETE" })).status).toBe(200);
    expectCode(await request(`/api/candidate/papers/${paperId}`, { cookie: member }), 404, "PAPER_NOT_FOUND");
    expect((await practice(member)).data.questions).toEqual([]);
    const actions = (await db.query<{ action: string }>("select action from audit_log where actor_id = $1 and action like 'past_paper_%' and entity_id = $2",
      [identities.examiner, draft.examId])).rows.map((row) => row.action);
    expect(actions.sort()).toEqual(["past_paper_released", "past_paper_released", "past_paper_withdrawn"]);
  });
});

describe("Course gradebook", () => {
  it("shows the examiner every mark and the student only their published ones", async ({ onTestFailed }) => {
    onTestFailed(() => { console.error(serverLogs()); });
    const examiner = await login("examiner");
    const other = await login("examiner2");
    const member = await login("candidate2");
    const outsider = await login("candidate");
    const code = `BOOK ${Date.now().toString(36).toUpperCase()}`;
    const draft = await createDraft(examiner, { title: "Gradebook quiz", course: code, totalMarks: 4, settings: { integrityMode: "standard" } });
    expect((await request(draft.questions, { cookie: examiner, method: "POST", data: { type: "written", text: "Explain addition.", topic: "Arithmetic", difficulty: 1, marks: 4, options: [] } })).status).toBe(201);
    expect((await request(draft.exam + "/publish", { cookie: examiner, method: "POST" })).status).toBe(200);
    expect((await request(draft.exam + "/enrollments", { cookie: examiner, method: "POST", data: { candidates: [{ candidateId: identities.candidate2 }] } })).status).toBe(200);
    const created = await request("/api/courses", { cookie: examiner, method: "POST", data: { code, title: "Gradebook course" } });
    const courseId = created.data.id as string;
    const book = () => request(`/api/courses/${courseId}/gradebook`, { cookie: examiner });
    const mine = () => request(`/api/candidate/courses/${courseId}/grades`, { cookie: member });

    expect((await book()).data.rows).toEqual([expect.objectContaining({ candidateId: identities.candidate2, total: { score: 0, max: 0, percent: null, graded: 0 },
      cells: { [draft.examId]: expect.objectContaining({ state: "not_yet_taken" }) } })]);
    expectCode(await request(`/api/courses/${courseId}/gradebook`, { cookie: other }), 403, "FORBIDDEN");
    expectCode(await request(`/api/courses/${courseId}/gradebook`, { cookie: member }), 403, "FORBIDDEN");
    expectCode(await request(`/api/candidate/courses/${courseId}/grades`, { cookie: outsider }), 404, "COURSE_NOT_FOUND");

    // A graded attempt (3 of 4), results not yet published: the examiner sees the mark, the student does not.
    await db.query(`insert into attempts (enrollment_id, exam_id, candidate_id, status, started_at, deadline_at, submitted_at, active_session_id, settings, score_cents)
      select e.id, x.id, $2, 'graded', now() - interval '20 minutes', now() - interval '15 minutes', now() - interval '16 minutes', gen_random_uuid(), x.settings, 300
      from exams x join enrollments e on e.exam_id = x.id and e.candidate_id = $2 where x.id = $1`,
    [draft.examId, identities.candidate2]);
    const graded = await book();
    expect(graded.data.rows[0]).toMatchObject({ cells: { [draft.examId]: { state: "graded", score: 3, published: false } }, total: { score: 3, max: 4, percent: 75, graded: 1 } });
    expect(graded.data.exams[0]).toMatchObject({ graded: 1, enrolled: 1, meanPercent: 75, resultsPublished: false });
    const hidden = await mine();
    expect(hidden.data).toMatchObject({ exams: [{ id: draft.examId, state: "results_pending", score: null, percent: null }], total: { graded: 0 } });
    expect(JSON.stringify(hidden.data)).not.toContain('"score":3');

    await db.query("update exams set results_published = true where id = $1", [draft.examId]);
    expect((await mine()).data).toMatchObject({ exams: [{ state: "graded", score: 3, percent: 75 }], total: { score: 3, max: 4, percent: 75, graded: 1 } });

    const csv = await fetch(`${base}/api/courses/${courseId}/gradebook/csv`, { headers: { cookie: examiner } });
    expect(csv.status).toBe(200);
    const text = await csv.text();
    expect(text.split("\n")[0]).toContain("Gradebook quiz (/4)");
    expect(text).toMatch(/,3,3,4,75/);
  });
});

describe("CLO report", () => {
  it("measures each outcome from graded answers, and shows students only their published results", async ({ onTestFailed }) => {
    onTestFailed(() => { console.error(serverLogs()); });
    const examiner = await login("examiner");
    const other = await login("examiner2");
    const member = await login("candidate2");
    const outsider = await login("candidate");
    const code = `CLO ${Date.now().toString(36).toUpperCase()}`;
    const draft = await createDraft(examiner, { title: "CLO quiz", course: code, totalMarks: 4, settings: { integrityMode: "standard", sequentialReveal: false } });
    const single = await request(draft.questions, { cookie: examiner, method: "POST", data: { type: "single", text: "2 + 2", topic: "Arithmetic", difficulty: 1, marks: 2,
      options: [{ id: "a", text: "4", isCorrect: true }, { id: "b", text: "5", isCorrect: false }] } });
    const written = await request(draft.questions, { cookie: examiner, method: "POST", data: { type: "written", text: "Explain addition.", topic: "Essays", tags: ["CLO2"],
      difficulty: 1, marks: 2, options: [] } });
    expect([single.status, written.status]).toEqual([201, 201]);
    const fixture = await activate(examiner, draft);
    const started = await fixture.start(member);
    expect(started.status, JSON.stringify(started)).toBe(201);
    const { id: attemptId, sessionId } = started.data;
    const saved = await request(`/api/attempts/${attemptId}/answers`, { cookie: member, method: "PUT", data: { sessionId, answers: [
      { qid: single.data.id, seq: 1, response: "a" }, { qid: written.data.id, seq: 1, response: "Counting on from the first number." }] } });
    expect(saved.status, JSON.stringify(saved)).toBe(200);
    expect((await request(`/api/attempts/${attemptId}/submit`, { cookie: member, method: "POST", data: { sessionId } })).status).toBe(200);
    await db.query("update exams set ends_at = now() - interval '1 second' where id = $1", [draft.examId]);

    const page = { code, title: "CLO course", outcomes: [{ id: "CLO1", text: "Add numbers.", topics: ["arithmetic"] }, { id: "CLO2", text: "Explain methods." },
      { id: "CLO3", text: "Not assessed." }] };
    const courseId = (await request("/api/courses", { cookie: examiner, method: "POST", data: page })).data.id as string;
    const report = (threshold = 60) => request(`/api/courses/${courseId}/clo?threshold=${threshold}`, { cookie: examiner });
    const mine = () => request(`/api/candidate/courses/${courseId}/clo`, { cookie: member });

    // Before grading the written answer: CLO1 is measured, CLO2 is waiting for a mark (not a zero).
    const early = await report();
    expect(early.data.outcomes[0]).toMatchObject({ id: "CLO1", questions: 1, percent: 100, students: 1, meeting: 1 });
    expect(early.data.outcomes[1]).toMatchObject({ id: "CLO2", questions: 1, percent: null, pending: 1, students: 0 });
    expect(early.data.outcomes[2]).toMatchObject({ id: "CLO3", questions: 0 });
    expect(early.data.unmapped).toEqual({ questions: 0, topics: [] });
    expect(early.data.topics).toEqual(expect.arrayContaining([{ name: "Arithmetic", questions: 1, outcomes: ["CLO1"] }]));

    expect((await request(`/api/answers/${attemptId}/${written.data.id}/grade`, { cookie: examiner, method: "PATCH", data: { marks: 1, feedback: "Half way." } })).status).toBe(200);
    const graded = await report();
    expect(graded.data.outcomes[1]).toMatchObject({ id: "CLO2", percent: 50, pending: 0, students: 1, meeting: 0, meetingPercent: 0 });
    expect((await report(50)).data.outcomes[1]).toMatchObject({ meeting: 1, meetingPercent: 100 });
    expect(graded.data.students).toEqual([expect.objectContaining({ id: identities.candidate2, outcomes: { CLO1: 100, CLO2: 50, CLO3: null } })]);
    expectCode(await report(0), 400, "BAD_THRESHOLD");
    expectCode(await request(`/api/courses/${courseId}/clo`, { cookie: other }), 403, "FORBIDDEN");
    expectCode(await request(`/api/courses/${courseId}/clo`, { cookie: member }), 403, "FORBIDDEN");
    const csv = await fetch(`${base}/api/courses/${courseId}/clo/csv`, { headers: { cookie: examiner } });
    expect(csv.status).toBe(200);
    expect(await csv.text()).toMatch(/CLO1 %,CLO2 %,CLO3 %[\s\S]*,100,50,/);

    // The student sees nothing until results are published.
    expect((await mine()).data.outcomes.every((outcome: { max: number }) => outcome.max === 0)).toBe(true);
    expectCode(await request(`/api/candidate/courses/${courseId}/clo`, { cookie: outsider }), 404, "COURSE_NOT_FOUND");
    expect((await request(draft.exam + "/results/publish", { cookie: examiner, method: "POST" })).status).toBe(200);
    expect((await mine()).data.outcomes).toEqual([
      expect.objectContaining({ id: "CLO1", percent: 100 }), expect.objectContaining({ id: "CLO2", percent: 50 }), expect.objectContaining({ id: "CLO3", percent: null, max: 0 })]);
  });
});
