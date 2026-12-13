import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { answers, attemptQuestions, attempts, enrollments, examQuestions, examSections, exams, incidents, integrityEvents, questions, vivaSettings } from "../../../../db/schema";
import { settings } from "@/lib/contracts/core";
import { connectDatabase } from "@/server/database";
import { databaseUrl, expectCode, identities, login, request, serverLogs } from "./helpers";

type Turn = { turn: number; question: string; source: string; answer: string | null };
type Incident = { id: string; attemptId: string; inquiry: null | { sessionId: string; status: string; questionNumber: number; turns: Turn[] };
  askable: Array<{ qid: string; questionNumber: number; flagged: boolean }> };

const QUESTION = "Explain why a hash table lookup is O(1) on average but O(n) in the worst case.";

/** A submitted exam of its own (one written question, one MCQ, two candidates), with incidents to ask about. */
async function fixture() {
  const { db, pool } = connectDatabase(databaseUrl);
  try {
    return await db.transaction(async (tx) => {
      const config = settings.parse({ sequentialReveal: false, openLimit: null });
      const now = Date.now();
      const [written] = await tx.insert(questions).values({ ownerId: identities.examiner2, topic: "Hashing", difficulty: 2, type: "written",
        text: QUESTION, options: [], marks: 4, course: "CS-201", tags: [] }).returning();
      const options = [{ id: "a", text: "Hash table", isCorrect: true }, { id: "b", text: "Linked list", isCorrect: false }];
      const [choice] = await tx.insert(questions).values({ ownerId: identities.examiner2, topic: "Hashing", difficulty: 1, type: "single",
        text: "Which structure gives O(1) average lookup?", options, marks: 1, course: "CS-201", tags: [] }).returning();
      const [exam] = await tx.insert(exams).values({ examinerId: identities.examiner2, title: `Inquiry fixture ${randomUUID().slice(0, 8)}`, instructions: "",
        examType: "assignment", course: "CS-201", startsAt: new Date(now - 7_200_000), endsAt: new Date(now - 3_600_000), durationMin: 30, totalMarks: 5,
        status: "published", settings: config }).returning();
      const [section] = await tx.insert(examSections).values({ examId: exam.id, title: "All", position: 1, blueprint: [] }).returning();
      await tx.insert(examQuestions).values([
        { examId: exam.id, questionId: choice.id, sectionId: section.id, position: 1, snapshot: { type: "single", text: choice.text, topic: "Hashing", difficulty: 1, marks: 1, options } },
        { examId: exam.id, questionId: written.id, sectionId: section.id, position: 2, snapshot: { type: "written", text: QUESTION, topic: "Hashing", difficulty: 2, marks: 4, options: [] } },
      ]);
      // The exam-wide viva is on too: an incident question must not take its place.
      await tx.insert(vivaSettings).values({ examId: exam.id, enabled: true, questionId: written.id, updatedBy: identities.examiner2 });
      const start = new Date(now - 6_000_000);
      const end = new Date(start.getTime() + 20 * 60_000);
      const seats: Record<string, string> = {};
      for (const [candidateId, reply] of [[identities.candidate, "Hashing spreads keys over buckets so each holds few items; if all keys collide one bucket holds n."],
        [identities.candidate2, "Average is constant because the load factor stays bounded; worst case every key lands in the same chain."]] as const) {
        const [enrollment] = await tx.insert(enrollments).values({ examId: exam.id, candidateId }).returning();
        const [attempt] = await tx.insert(attempts).values({ enrollmentId: enrollment.id, examId: exam.id, candidateId, status: "submitted",
          startedAt: start, deadlineAt: new Date(start.getTime() + 30 * 60_000), submittedAt: end, lastHeartbeatAt: end,
          activeSessionId: randomUUID(), settings: config }).returning();
        await tx.insert(attemptQuestions).values([
          { attemptId: attempt.id, questionId: choice.id, sectionId: section.id, position: 1, type: "single", text: choice.text,
            options: options.map(({ id, text }) => ({ id, text })), answerKey: ["a"], marks: 1, seenAt: start },
          { attemptId: attempt.id, questionId: written.id, sectionId: section.id, position: 2, type: "written", text: QUESTION, options: [], answerKey: [], marks: 4, seenAt: start },
        ]);
        await tx.insert(answers).values([{ attemptId: attempt.id, questionId: choice.id, response: ["a"], seq: 1, savedAt: end },
          { attemptId: attempt.id, questionId: written.id, response: reply, seq: 2, savedAt: end }]);
        seats[candidateId] = attempt.id;
      }
      const incident = async (attemptId: string, questionId: string | null, summary: string) => {
        const at = new Date(start.getTime() + 5 * 60_000);
        const [row] = await tx.insert(incidents).values({ attemptId, startedAt: at, endedAt: at, summary, priority: "review" }).returning();
        await tx.insert(integrityEvents).values({ attemptId, type: "paste", questionId, at, incidentId: row.id, meta: { chars: 412 } });
        return row.id;
      };
      return {
        examId: exam.id, written: written.id, choice: choice.id, mine: seats[identities.candidate], theirs: seats[identities.candidate2],
        pasted: await incident(seats[identities.candidate], written.id, "Large paste into question 2"),
        blurred: await incident(seats[identities.candidate2], null, "Left the exam tab"),
        late: await incident(seats[identities.candidate], null, "Left the exam tab"),
      };
    });
  } finally { await pool.end(); }
}

describe("Ask, don't accuse: the examiner asks the candidate about a flagged answer before deciding", () => {
  it("asks from an incident, lets only the candidate answer, shows the transcript, and closes when the incident is decided", async ({ onTestFailed }) => {
    onTestFailed(() => { console.error(serverLogs()); });
    const f = await fixture();
    const [owner, other, candidate, candidate2, admin] = await Promise.all(["examiner2", "examiner", "candidate", "candidate2", "admin"].map(login));
    const monitor = async () => (await request(`/api/exams/${f.examId}/monitor`, { cookie: owner })).data.incidents as Incident[];
    const find = (list: Incident[], id: string) => list.find((item) => item.id === id)!;
    const ask = (id: string, data: object, cookie = owner) => request(`/api/incidents/${id}/ask`, { cookie, method: "POST", data });

    // Only answered written questions can be asked about; the one the incident flagged comes first.
    const before = find(await monitor(), f.pasted);
    expect(before).toMatchObject({ inquiry: null, askable: [{ qid: f.written, questionNumber: 2, flagged: true }] });
    expect(find(await monitor(), f.blurred).askable).toEqual([{ qid: f.written, questionNumber: 2, flagged: false }]);

    // Server-side checks: role, ownership, the question, and the wording.
    expectCode(await ask(f.pasted, { qid: f.written }, candidate), 403, "FORBIDDEN");
    expectCode(await ask(f.pasted, { qid: f.written }, other), 403, "FORBIDDEN");
    expectCode(await ask(f.pasted, { qid: f.choice }), 400, "WRITTEN_ANSWER_REQUIRED");
    expectCode(await ask(f.pasted, { qid: f.written, question: "Explain this." }), 400, "VALIDATION_ERROR");
    expectCode(await ask(randomUUID(), { qid: f.written }), 404, "INCIDENT_NOT_FOUND");

    const own = "Walk me through what happens when every key lands in the same bucket?";
    const asked = await ask(f.pasted, { qid: f.written, question: own });
    expect(asked).toMatchObject({ status: 201, data: { status: "open", questionNumber: 2, turns: [{ turn: 1, question: own, source: "examiner", answer: null }] } });
    const sid = asked.data.sessionId as string;
    expectCode(await ask(f.pasted, { qid: f.written }), 409, "ALREADY_ASKED");
    expect(find(await monitor(), f.pasted)).toMatchObject({ inquiry: { sessionId: sid, status: "open" }, askable: [] });

    // The candidate is told their examiner has a question, not that they were flagged.
    const inbox = (await request("/api/notifications", { cookie: candidate })).data.items as Array<{ kind: string; title: string; body: string; link: string }>;
    const notice = inbox.find((item) => item.link === `/candidate/questions/${sid}`)!;
    expect(notice).toMatchObject({ kind: "inquiry" });
    expect(`${notice.title} ${notice.body}`).toMatch(/question 2/);
    expect(`${notice.title} ${notice.body}`).not.toMatch(/incident|flag|paste|suspic|cheat|integrity/i);

    // Their dashboard lists the question and, separately, the exam-wide viva.
    const waiting = (await request("/api/candidate/vivas", { cookie: candidate })).data as Array<{ kind: string; attemptId: string; sessionId: string | null; href: string }>;
    expect(waiting).toEqual(expect.arrayContaining([expect.objectContaining({ kind: "inquiry", sessionId: sid, href: `/candidate/questions/${sid}` }),
      expect.objectContaining({ kind: "viva", attemptId: f.mine, sessionId: null })]));

    // Only the candidate who sat the attempt can read or answer it; no answer key leaks.
    const thread = `/api/vivas/${sid}`;
    expectCode(await request(thread, { cookie: candidate2 }), 403, "FORBIDDEN");
    expectCode(await request(thread, { cookie: owner }), 403, "FORBIDDEN");
    const view = await request(thread, { cookie: candidate });
    expect(view).toMatchObject({ status: 200, data: { kind: "inquiry", status: "open", canAnswer: true, currentTurn: 1, question: QUESTION, reason: null } });
    expect(JSON.stringify(view.data)).not.toMatch(/answerKey|rubric|incident/i);

    const reply = (turn: number, text: string, cookie = candidate) => request(thread + "/answers", { cookie, method: "POST", data: { turn, answer: text } });
    expectCode(await reply(1, "Not my attempt.", candidate2), 403, "FORBIDDEN");
    const first = "They all go into one chain, so a lookup walks the whole list: that is the O(n) case.";
    const second = await reply(1, first);
    expect(second).toMatchObject({ status: 200, data: { status: "open", currentTurn: 2 } });
    expect(second.data.turns[1]).toMatchObject({ turn: 2, source: "prepared", answer: null });
    expect((await reply(1, first)).data.turns).toHaveLength(2); // a retry is accepted once
    expect(await reply(2, "I am least sure about the load factor; I would check it by counting keys per bucket.")).toMatchObject({ data: { status: "completed", canAnswer: false } });

    // The transcript sits beside the incident; the exam-wide viva and grading screen are untouched by it.
    expect(find(await monitor(), f.pasted).inquiry).toMatchObject({ status: "completed", turns: [{ answer: first }, { answer: expect.stringMatching(/load factor/) }] });
    const vivas = (await request(`/api/exams/${f.examId}/viva`, { cookie: owner })).data as { sessions: Array<{ id: string }> };
    expect(vivas.sessions.some((row) => row.id === sid)).toBe(false);
    expect(await request(`/api/attempts/${f.mine}/viva`, { cookie: candidate, method: "POST" })).toMatchObject({ status: 200, data: { kind: "viva", status: "open" } });
    expect((await request(`/api/exams/${f.examId}/viva`, { cookie: owner })).data.sessions).toHaveLength(1);

    // Asking decides nothing: the examiner still records the decision, as before.
    expect(await request(`/api/incidents/${f.pasted}`, { cookie: owner, method: "PATCH", data: { status: "cleared", note: "Explained it clearly in their own words." } }))
      .toMatchObject({ status: 200, data: { reviewStatus: "cleared", outcome: null } });
    expect(find(await monitor(), f.pasted)).toMatchObject({ reviewStatus: "cleared", inquiry: { status: "completed" }, askable: [] });

    // A server-written question when the examiner leaves it blank; deciding the incident closes an unanswered one.
    const blank = await ask(f.blurred, { qid: f.written }, admin);
    expect(blank).toMatchObject({ status: 201, data: { turns: [{ turn: 1, source: "prepared" }] } });
    await request(`/api/incidents/${f.blurred}`, { cookie: owner, method: "PATCH", data: { status: "cleared", note: "Brief tab switch." } });
    expect((await request(`/api/vivas/${blank.data.sessionId}`, { cookie: candidate2 })).data).toMatchObject({ canAnswer: false, reason: expect.stringMatching(/finished their review/) });
    expectCode(await request(`/api/vivas/${blank.data.sessionId}/answers`, { cookie: candidate2, method: "POST", data: { turn: 1, answer: "Too late now." } }),
      409, "VIVA_CLOSED");
    expectCode(await ask(f.blurred, { qid: f.written }), 409, "INCIDENT_REVIEWED");

    // Not after results are published.
    const { db, pool } = connectDatabase(databaseUrl);
    await db.update(exams).set({ resultsPublished: true }).where(eq(exams.id, f.examId));
    try {
      expectCode(await ask(f.late, { qid: f.written }), 409, "RESULTS_PUBLISHED");
      expect(find(await monitor(), f.late).askable).toEqual([]);
    } finally {
      await db.update(exams).set({ resultsPublished: false }).where(eq(exams.id, f.examId));
      await pool.end();
    }

    const log = (await request("/api/audit", { cookie: admin })).data as Array<{ action: string; entityId: string }>;
    expect(log.some((row) => row.action === "incident_question_asked" && row.entityId === f.pasted)).toBe(true);
    expect(log.some((row) => row.action === "inquiry_answered")).toBe(true);
  });
});
