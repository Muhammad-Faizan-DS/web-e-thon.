import { hash } from "bcryptjs";
import { describe, expect, it } from "vitest";
import { connectDatabase } from "@/server/database";
import { DEMO_MODEL_ANSWER, DEMO_RUBRIC } from "@/server/copilot-demo";
import { DEMO_PRACTICE, seedCoachDemo } from "@/server/coach-demo";
import { databaseUrl, db, expectCode, identities, login, password, request, serverLogs } from "./helpers";

type Option = { id: string; text: string; isCorrect?: boolean; why?: string };
type Practice = { id: string; question: string; source: string; choice: string | null; correct: boolean | null; feedback: string | null; options: Option[] };
type Question = { position: number; missed: boolean; awarded: number; criteria: Array<{ key: string; points: number; max: number }> | null;
  explanations: Array<{ criterion: string | null; text: string; source: string; steps: Array<{ kind: string; label: string }>; createdAt: string }>; practice: Practice[] };

describe("Learning coach on a published result (PRD §24.14)", () => {
  it("explains a missed criterion, runs practice with targeted feedback, and never opens on an unpublished result", async ({ onTestFailed }) => {
    onTestFailed(() => { console.error(serverLogs()); });
    // Two candidates of its own, so other tests' "My results" lists stay as they expect.
    const passwordHash = await hash(password, 4);
    const made = await db.query(`insert into users (role, name, email, password_hash) values
      ('candidate', 'Coach learner', 'coach-learner@example.test', $1), ('candidate', 'Coach ace', 'coach-ace@example.test', $1) returning id, email`, [passwordHash]);
    const idOf = (email: string) => made.rows.find((row) => row.email === email).id as string;
    const seeded = connectDatabase(databaseUrl);
    const exam = await seeded.db.transaction((tx) => seedCoachDemo(tx, identities.examiner2, [idOf("coach-learner@example.test"), idOf("coach-ace@example.test")]));
    await seeded.pool.end();
    const owner = await login("examiner2");
    const other = await login("examiner");
    const candidate = await login("coach-learner");
    const candidate2 = await login("coach-ace");

    // Examiner switch: owner only.
    const settings = `/api/exams/${exam.id}/coach`;
    expect(await request(settings, { cookie: owner })).toMatchObject({ status: 200, data: { ready: true, enabled: true, published: true } });
    expectCode(await request(settings, { cookie: other }), 403, "FORBIDDEN");
    expectCode(await request(settings, { cookie: candidate }), 403, "FORBIDDEN");
    expectCode(await request(settings, { cookie: owner, method: "PUT", data: { enabled: "yes" } }), 400, "VALIDATION_ERROR");

    // My results flags the coach on this exam.
    const results = await request("/api/candidate/results", { cookie: candidate });
    const result = results.data.find((row: { examId: string }) => row.examId === exam.id);
    expect(result).toMatchObject({ coach: true, score: 1 });
    const mine = result.id as string;
    const coach = `/api/attempts/${mine}/coach`;

    // Only the candidate who sat it.
    expectCode(await request(coach, { cookie: candidate2 }), 403, "FORBIDDEN");
    expectCode(await request(coach, { cookie: owner }), 403, "FORBIDDEN");
    const overview = await request(coach, { cookie: candidate });
    expect(overview).toMatchObject({ status: 200, data: { available: true, reason: null, ai: false } });
    const [written, choice] = overview.data.questions as Question[];
    expect(written).toMatchObject({ position: 1, missed: true, awarded: 1, explanations: [], practice: [],
      criteria: [{ key: "c1", points: 1, max: 1 }, { key: "c2", points: 0, max: 1 }] });
    expect(choice).toMatchObject({ position: 2, missed: true, awarded: 0 });
    // Released data only: no key, no rubric guidance, no model answer (BR-05).
    const wire = JSON.stringify(overview.data);
    expect(wire).not.toContain(DEMO_MODEL_ANSWER);
    for (const criterion of DEMO_RUBRIC) expect(wire).not.toContain(criterion.guidance);
    expect(wire).not.toMatch(/answerKey|isCorrect|Its precision is 0\.8/);

    // Explain this mark: a criterion with full marks is refused; the missed one is explained once.
    const explain = (data: object, cookie = candidate) => request(coach + "/explain", { cookie, method: "POST", data });
    expectCode(await explain({ position: 1, criterion: "c1" }), 409, "NOTHING_MISSED");
    expectCode(await explain({ position: 1, criterion: "c9" }), 404, "CRITERION_NOT_FOUND");
    expectCode(await explain({ position: 9 }), 404, "QUESTION_NOT_FOUND");
    expectCode(await explain({ position: 1, criterion: "c2" }, candidate2), 403, "FORBIDDEN");
    const explained = await explain({ position: 1, criterion: "c2" });
    expect(explained.status).toBe(200);
    const first = (explained.data.questions as Question[])[0].explanations;
    expect(first).toEqual([expect.objectContaining({ criterion: "c2", source: "demo_replay", text: expect.stringMatching(/recall/) })]);
    expect(first[0].steps.map((step) => step.kind)).toEqual(["marks", "feedback", "source", "explanation"]);
    expect(first[0].steps.find((step) => step.kind === "source")?.label).toMatch(/Page 2/);
    const again = await explain({ position: 1, criterion: "c2" });
    expect((again.data.questions as Question[])[0].explanations).toEqual(first);
    const choiceExplained = ((await explain({ position: 2 })).data.questions as Question[])[1].explanations[0];
    expect(choiceExplained).toMatchObject({ criterion: null, source: "demo_replay" });
    expect(choiceExplained.text).not.toContain("Its precision is 0.8");

    // Try another question: right option and explanations stay on the server until answered.
    const practise = (data: object) => request(coach + "/practice", { cookie: candidate, method: "POST", data });
    const opened = await practise({ position: 1, criterion: "c2" });
    const practice = (opened.data.questions as Question[])[0].practice;
    expect(practice).toHaveLength(1);
    const open = practice[0];
    expect(open).toMatchObject({ question: DEMO_PRACTICE[0].question, source: "demo_replay", choice: null, correct: null, feedback: null });
    expect(open.options).toHaveLength(4);
    for (const option of open.options) expect(Object.keys(option).sort()).toEqual(["id", "text"]);
    expect((await practise({ position: 1, criterion: "c2" })).data.questions[0].practice).toEqual(practice);

    const answer = (data: object, cookie = candidate) => request(`${coach}/practice/${open.id}`, { cookie, method: "POST", data });
    expectCode(await answer({ choice: "z" }), 400, "INVALID_CHOICE");
    expectCode(await answer({ choice: "a" }, candidate2), 403, "FORBIDDEN");
    const wrong = open.options.find((option) => option.text === "45 / 60 = 0.75")!;
    const checked = await answer({ choice: wrong.id });
    const done = (checked.data.questions as Question[])[0].practice[0];
    expect(done).toMatchObject({ choice: wrong.id, correct: false, feedback: expect.stringMatching(/recall/) });
    expect(done.options.find((option) => option.isCorrect)?.text).toBe("45 / 50 = 0.9");
    expect(done.options.every((option) => option.why)).toBe(true);
    expect((await answer({ choice: wrong.id })).status).toBe(200);
    expectCode(await answer({ choice: done.options.find((option) => option.isCorrect)!.id }), 409, "PRACTICE_ANSWERED");
    const next = (await practise({ position: 1, criterion: "c2" })).data.questions[0].practice as Practice[];
    expect(next.map((row) => row.question)).toEqual([DEMO_PRACTICE[0].question, DEMO_PRACTICE[1].question]);

    // Practice never changes the mark; every step is audited.
    expect((await request("/api/candidate/results", { cookie: candidate })).data.find((row: { id: string }) => row.id === mine)).toMatchObject({ score: 1 });
    const audited = await db.query("select action, count(*)::int as n from audit_log where entity_id = $1 and action like 'coach_%' group by action", [mine]);
    expect(Object.fromEntries(audited.rows.map((row) => [row.action, row.n]))).toEqual({ coach_explained: 2, coach_practice_created: 2, coach_practice_answered: 1 });

    // A full-marks paper has nothing to explain.
    const full = (await request("/api/candidate/results", { cookie: candidate2 })).data.find((row: { examId: string }) => row.examId === exam.id);
    expectCode(await request(`/api/attempts/${full.id}/coach/explain`, { cookie: candidate2, method: "POST", data: { position: 1 } }), 409, "NOTHING_MISSED");

    // Coach off: the candidate gets a reason and nothing else.
    expect(await request(settings, { cookie: owner, method: "PUT", data: { enabled: false } })).toMatchObject({ status: 200, data: { enabled: false } });
    expect((await request("/api/candidate/results", { cookie: candidate })).data.find((row: { id: string }) => row.id === mine)).toMatchObject({ coach: false });
    expect((await request(coach, { cookie: candidate })).data).toMatchObject({ available: false, questions: [], score: null, reason: expect.stringMatching(/not turned on/) });
    expectCode(await practise({ position: 1 }), 409, "COACH_UNAVAILABLE");
    await request(settings, { cookie: owner, method: "PUT", data: { enabled: true } });

    // Unpublished result: neither the page data nor any action is available.
    await db.query("update exams set results_published = false where id = $1", [exam.id]);
    try {
      const hidden = await request(coach, { cookie: candidate });
      expect(hidden.data).toMatchObject({ available: false, questions: [], score: null, reason: expect.stringMatching(/published/) });
      expect(JSON.stringify(hidden.data)).not.toMatch(/feedback|recall/i);
      expectCode(await explain({ position: 2 }), 409, "COACH_UNAVAILABLE");
      expectCode(await practise({ position: 1, criterion: "c2" }), 409, "COACH_UNAVAILABLE");
      expectCode(await request(`${coach}/practice/${next[1].id}`, { cookie: candidate, method: "POST", data: { choice: "a" } }), 409, "COACH_UNAVAILABLE");
    } finally {
      await db.query("update exams set results_published = true where id = $1", [exam.id]);
    }
  });
});
