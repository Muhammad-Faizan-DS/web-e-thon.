import { describe, expect, it } from "vitest";
import { createDraft, expectCode, identities, login, request, serverLogs } from "./helpers";

type Option = { id: string; text: string; isCorrect?: boolean; why?: string };
type Round = { id: string; topic: string; level: number; source: string; choice: string | null; correct: boolean | null; options: Option[]; nextLevel?: number };

describe("Personal AI examiner", () => {
  it("keeps practice to course members, adapts the level and hides answers until the candidate answers", async ({ onTestFailed }) => {
    onTestFailed(() => { console.error(serverLogs()); });
    const examiner = await login("examiner");
    const member = await login("candidate2");
    const outsider = await login("candidate");
    const code = `AIX ${Date.now().toString(36).toUpperCase()}`;

    const draft = await createDraft(examiner, { title: "AI examiner quiz", course: code, totalMarks: 1, settings: { integrityMode: "standard" } });
    expect((await request(draft.questions, { cookie: examiner, method: "POST", data: { type: "single", text: "Solve 2x = 6", topic: "Linear equations", difficulty: 1, marks: 1,
      options: [{ id: "a", text: "3", isCorrect: true }, { id: "b", text: "4", isCorrect: false }] } })).status).toBe(201);
    expect((await request(draft.exam + "/publish", { cookie: examiner, method: "POST" })).status).toBe(200);
    expect((await request(draft.exam + "/enrollments", { cookie: examiner, method: "POST", data: { candidates: [{ candidateId: identities.candidate2 }] } })).status).toBe(200);
    const created = await request("/api/courses", { cookie: examiner, method: "POST", data: { code, title: "AI examiner course", term: "Fall", outcomes: [],
      weeks: [{ week: 1, topic: "Linear equations", notes: "Solving ax + b = c." }, { week: 2, topic: "Photosynthesis", notes: "Light reactions." }] } });
    expect(created.status, JSON.stringify(created)).toBe(201);
    const path = `/api/candidate/courses/${created.data.id}/examiner`;

    // Members only, candidates only.
    expectCode(await request(path, { cookie: outsider }), 404, "COURSE_NOT_FOUND");
    expectCode(await request(path, { cookie: outsider, method: "POST", data: { topic: "Linear equations" } }), 404, "COURSE_NOT_FOUND");
    expectCode(await request(path, { cookie: examiner }), 403, "FORBIDDEN");
    const overview = await request(path, { cookie: member });
    expect(overview, JSON.stringify(overview)).toMatchObject({ status: 200, data: { startLevel: 2, topics: [
      { topic: "Linear equations", available: true, answered: 0, level: 2, open: null }, { topic: "Photosynthesis", answered: 0 }] } });
    expectCode(await request(path, { cookie: member, method: "POST", data: { topic: "Astronomy" } }), 404, "TOPIC_NOT_FOUND");
    expectCode(await request(path, { cookie: member, method: "POST", data: { topic: "Linear equations", extra: 1 } }), 400, "VALIDATION_ERROR");
    if (!overview.data.ai) expectCode(await request(path, { cookie: member, method: "POST", data: { topic: "Photosynthesis" } }), 503, "EXAMINER_NO_AI");

    // First question: level 2, no answers shown; asking again returns the same open question.
    const ask = () => request(path, { cookie: member, method: "POST", data: { topic: "Linear equations" } });
    const first = await ask();
    expect(first.status, JSON.stringify(first)).toBe(200);
    const round = first.data as Round;
    expect(round).toMatchObject({ topic: "Linear equations", level: 2, choice: null, correct: null });
    expect(round.options).toHaveLength(4);
    expect(JSON.stringify(round.options)).not.toMatch(/isCorrect|why/);
    expect((await ask()).data.id).toBe(round.id);

    // Answers: another candidate cannot answer it; a bad option is refused; the answer reveals why.
    const answer = (cookie: string, id: string, choice: string) => request(`${path}/${id}`, { cookie, method: "POST", data: { choice } });
    expectCode(await answer(outsider, round.id, "a"), 404, "COURSE_NOT_FOUND");
    expectCode(await answer(member, round.id, "z"), 400, "INVALID_CHOICE");
    const right = await answer(member, round.id, round.options[0].id);
    expect(right.status, JSON.stringify(right)).toBe(200);
    const correctId = (right.data as Round).options.find((option) => option.isCorrect)!.id;
    expect((right.data as Round).options.every((option) => typeof option.why === "string")).toBe(true);
    if (correctId !== round.options[0].id) {
      // The first guess was wrong: level goes down. The rest of the test then checks going up from level 1.
      expect(right.data).toMatchObject({ correct: false, nextLevel: 1 });
    } else expect(right.data).toMatchObject({ correct: true, nextLevel: 3 });
    expectCode(await answer(member, round.id, round.options.find((option) => option.id !== round.options[0].id)!.id), 409, "ROUND_ANSWERED");
    expect((await answer(member, round.id, round.options[0].id)).status).toBe(200);

    // Next question at the level the answer earned; a wrong answer then steps down.
    const level = (right.data as Round).nextLevel!;
    const second = (await ask()).data as Round;
    expect(second.id).not.toBe(round.id);
    expect(second.level).toBe(level);
    const revealed = (await request(path, { cookie: member })).data.topics[0].open as Round;
    expect(revealed.id).toBe(second.id);
    const probe = await answer(member, second.id, second.options[0].id);
    expect(probe.data.nextLevel).toBe(probe.data.correct ? Math.min(5, level + 1) : Math.max(1, level - 1));
    const summary = (await request(path, { cookie: member })).data.topics[0];
    expect(summary).toMatchObject({ answered: 2, open: null, level: probe.data.nextLevel });
  });
});
