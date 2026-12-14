import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { answers, attemptQuestions, attempts, enrollments, examQuestions, examSections, exams, questions, rubrics, users } from "../../../../db/schema";
import { settings } from "@/lib/contracts/core";
import { connectDatabase } from "@/server/database";
import { databaseUrl, db, expectCode, identities, login, request, serverLogs } from "./helpers";

const Q1 = "A car travels 120 km in 2 hours. Find its speed.";
const Q2 = "Using your speed, how far does it travel in 3 hours?";

/** Its own exam (window closed): Q1 speed, Q2 builds on it. One candidate slips on Q1 and works on from it. */
async function fixture() {
  const { db: tdb, pool } = connectDatabase(databaseUrl);
  try {
    return await tdb.transaction(async (tx) => {
      const config = settings.parse({ sequentialReveal: false, openLimit: null });
      const now = Date.now();
      const made = await tx.insert(questions).values([Q1, Q2].map((text) => ({ ownerId: identities.examiner2, topic: "Motion", difficulty: 1 as const, type: "written" as const,
        text, options: [], marks: 3, course: "PHY-101", tags: [] }))).returning();
      const [exam] = await tx.insert(exams).values({ examinerId: identities.examiner2, title: `Carried fixture ${randomUUID().slice(0, 8)}`, instructions: "",
        examType: "assignment", course: "PHY-101", startsAt: new Date(now - 7_200_000), endsAt: new Date(now - 3_600_000), durationMin: 30, totalMarks: 6,
        status: "published", settings: config }).returning();
      const [section] = await tx.insert(examSections).values({ examId: exam.id, title: "All", position: 1, blueprint: [] }).returning();
      await tx.insert(examQuestions).values(made.map((question, index) => ({ examId: exam.id, questionId: question.id, sectionId: section.id, position: index + 1,
        snapshot: { type: "written" as const, text: question.text, topic: "Motion", difficulty: 1 as const, marks: 3, options: [] } })));
      await tx.insert(rubrics).values({ examId: exam.id, questionId: made[0].id, version: 1, criteria: [], modelAnswer: "Speed = 120 / 2 = 60 km/h", authorId: identities.examiner2 });
      const people = await tx.insert(users).values(["Slip", "Right", "Unrelated"].map((name) => ({ role: "candidate" as const, name: `Carried ${name}`,
        email: `carried-${randomUUID().slice(0, 8)}@example.test`, passwordHash: "x" }))).returning({ id: users.id });
      const start = new Date(now - 6_000_000);
      const end = new Date(start.getTime() + 20 * 60_000);
      const sit = async (candidateId: string, first: [string, number], second: [string, number]) => {
        const [enrollment] = await tx.insert(enrollments).values({ examId: exam.id, candidateId }).returning();
        const [attempt] = await tx.insert(attempts).values({ enrollmentId: enrollment.id, examId: exam.id, candidateId, status: "graded",
          startedAt: start, deadlineAt: new Date(start.getTime() + 30 * 60_000), submittedAt: end, lastHeartbeatAt: end,
          activeSessionId: randomUUID(), settings: config, scoreCents: first[1] + second[1] }).returning();
        await tx.insert(attemptQuestions).values(made.map((question, index) => ({ attemptId: attempt.id, questionId: question.id, sectionId: section.id,
          position: index + 1, type: "written" as const, text: question.text, options: [], answerKey: [], marks: 3, seenAt: start })));
        await tx.insert(answers).values([first, second].map(([response, cents], index) => ({ attemptId: attempt.id, questionId: made[index].id, response,
          seq: index + 1, savedAt: end, awardedCents: cents })));
        return attempt.id;
      };
      const slip = await sit(people[0].id, ["120 / 2 = 50 km/h", 100], ["50 × 3 = 150 km", 0]);
      await sit(people[1].id, ["120 / 2 = 60 km/h", 300], ["60 × 3 = 180 km", 300]);
      await sit(people[2].id, ["120 / 2 = 50 km/h", 100], ["about 170 km", 0]);
      return { examId: exam.id, q1: made[0].id, q2: made[1].id, slip };
    });
  } finally { await pool.end(); }
}

describe("Mistakes carried forward", () => {
  it("lists a candidate who reused their own earlier slip once the examiner links the questions, and changes no mark itself", async ({ onTestFailed }) => {
    onTestFailed(() => { console.error(serverLogs()); });
    const { examId, q1, q2, slip } = await fixture();
    const [owner, other, candidate] = await Promise.all(["examiner2", "examiner", "candidate"].map(login));
    const api = `/api/exams/${examId}/follow-through`;
    expectCode(await request(api, { cookie: other }), 403, "FORBIDDEN");
    expectCode(await request(api, { cookie: candidate }), 403, "FORBIDDEN");
    expectCode(await request(api, { cookie: other, method: "POST", data: { questionId: q2, dependsOnId: q1 } }), 403, "FORBIDDEN");

    // Not linked yet: the wording is noticed, nothing is listed.
    expect(await request(api, { cookie: owner })).toMatchObject({ status: 200, data: { published: false, links: [], cases: [],
      suggested: [{ questionId: q2, dependsOnId: q1, question: 2, dependsOn: 1 }] } });

    expectCode(await request(api, { cookie: owner, method: "POST", data: { questionId: q1, dependsOnId: q2 } }), 400, "INVALID_LINK");
    expect(await request(api, { cookie: owner, method: "POST", data: { questionId: q2, dependsOnId: q1 } }))
      .toMatchObject({ status: 201, data: { question: 2, dependsOn: 1 } });
    expectCode(await request(api, { cookie: owner, method: "POST", data: { questionId: q2, dependsOnId: q1 } }), 409, "ALREADY_LINKED");

    const linked = await request(api, { cookie: owner });
    expect(linked.data).toMatchObject({ suggested: [], links: [{ question: 2, dependsOn: 1 }] });
    expect(linked.data.cases).toHaveLength(1);
    expect(linked.data.cases[0]).toMatchObject({ attemptId: slip, candidate: "Carried Slip", carried: ["50"],
      earlier: { number: 1, awarded: 1, model: "Speed = 120 / 2 = 60 km/h" }, later: { number: 2, awarded: 0, marks: 3 } });

    // The examiner gives method marks through the usual grade path; the case then goes away.
    expect(await request(`/api/answers/${slip}/${q2}/grade`, { cookie: owner, method: "PATCH", data: { marks: 3, feedback: "Error carried forward from Q1" } }))
      .toMatchObject({ status: 200, data: { marks: 3, score: 4 } });
    expect((await request(api, { cookie: owner })).data.cases).toEqual([]);

    const { rows } = await db.query("select action from audit_log where entity_id = $1 and action like 'questions_%'", [examId]);
    expect(rows.map(({ action }) => action)).toEqual(["questions_linked"]);
    const linkId = linked.data.links[0].id;
    expect(await request(api, { cookie: owner, method: "DELETE", data: { linkId } })).toMatchObject({ status: 200, data: { removed: linkId } });
    expect((await request(api, { cookie: owner })).data.links).toEqual([]);
  });
});
