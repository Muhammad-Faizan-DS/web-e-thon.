import { hash } from "bcryptjs";
import { describe, expect, it } from "vitest";
import { connectDatabase } from "@/server/database";
import { INSIGHTS_DEMO_TITLE, seedInsightsDemo } from "@/server/insights-demo";
import { databaseUrl, db, expectCode, identities, login, password, request, serverLogs } from "./helpers";

type Claim = { kind: string; text: string; originalText: string; eventIds: string[] };
type Finding = { key: string; kind: string; position: number; count: number; total: number; detail: string;
  examples: Array<{ student: string; answer: string | null }>; recap: null | { recap: string; source: string; createdAt: string; editedAt: string | null; stale: boolean } };

describe("Examiner tools: integrity briefing and class insights (PRD §24.14)", () => {
  it("briefs an attempt with cited events, and counts class findings before drafting a recap", async ({ onTestFailed }) => {
    onTestFailed(() => { console.error(serverLogs()); });
    // A cohort of four of its own, so other tests' rosters stay as they expect.
    const passwordHash = await hash(password, 4);
    const names = ["Insight Amna", "Insight Bilal", "Insight Chen", "Insight Dana"];
    const made = await db.query(`insert into users (role, name, email, password_hash) select 'candidate', name, lower(replace(name, ' ', '-')) || '@example.test', $1
      from unnest($2::text[]) as name returning id, name`, [passwordHash, names]);
    const cohort = names.map((name) => made.rows.find((row) => row.name === name).id as string);
    const seeded = connectDatabase(databaseUrl);
    const exam = await seeded.db.transaction((tx) => seedInsightsDemo(tx, identities.examiner2, cohort));
    await seeded.pool.end();
    expect(exam.title).toBe(INSIGHTS_DEMO_TITLE);
    const owner = await login("examiner2");
    const other = await login("examiner");
    const admin = await login("admin");
    const student = await login("insight-amna");

    // ── Class insights: counts first, anonymous, owner only.
    const insights = `/api/exams/${exam.id}/insights`;
    expectCode(await request(insights, { cookie: other }), 403, "FORBIDDEN");
    expectCode(await request(insights, { cookie: student }), 403, "FORBIDDEN");
    const counted = await request(insights, { cookie: owner });
    expect(counted).toMatchObject({ status: 200, data: { ready: true, cohort: 4, minimum: 3 } });
    const findings = counted.data.findings as Finding[];
    expect(findings.map(({ kind, position, count, total }) => ({ kind, position, count, total }))).toEqual([
      { kind: "wrong_option", position: 1, count: 3, total: 4 },
      { kind: "lost_criterion", position: 3, count: 3, total: 4 },
      { kind: "wrong_option", position: 2, count: 2, total: 4 },
    ]);
    expect(findings[0]).toMatchObject({ detail: "15 / 20 = 0.75", recap: null });
    const labels = findings[1].examples.map((example) => example.student);
    expect(new Set(labels).size).toBe(3);
    for (const label of labels) expect(label).toMatch(/^Student [1-4]$/);
    expect(findings[1].examples.every((example) => example.answer && example.answer.length > 10)).toBe(true);
    const wire = JSON.stringify(counted.data);
    for (const name of names) expect(wire).not.toContain(name);
    expect(wire).not.toMatch(/@example\.test/);

    // Drafting the recap: stored, repeat-safe, editable, audited.
    const draft = (finding: string) => request(insights, { cookie: owner, method: "POST", data: { finding } });
    expectCode(await draft("opt:nothing:z"), 404, "FINDING_NOT_FOUND");
    expectCode(await request(insights, { cookie: other, method: "POST", data: { finding: findings[0].key } }), 403, "FORBIDDEN");
    const drafted = (await draft(findings[0].key)).data.findings.find((row: Finding) => row.key === findings[0].key) as Finding;
    expect(drafted.recap).toMatchObject({ source: "demo_replay", stale: false, editedAt: null, recap: expect.stringMatching(/precision/) });
    const again = (await draft(findings[0].key)).data.findings.find((row: Finding) => row.key === findings[0].key) as Finding;
    expect(again.recap!.createdAt).toBe(drafted.recap!.createdAt);
    expectCode(await request(insights, { cookie: owner, method: "PUT", data: { finding: findings[2].key, recap: "A recap that was never drafted.",
      exercise: { question: "What is recall, in one line?", answer: "Caught over all real." } } }), 404, "RECAP_NOT_FOUND");
    const edited = await request(insights, { cookie: owner, method: "PUT", data: { finding: findings[0].key,
      recap: "Board the confusion matrix and compare the two denominators.", exercise: { question: "A filter flags 12 essays; 9 are copied and 6 more are missed. Recall?", answer: "9 / 15 = 0.6" } } });
    expect(edited.data.findings.find((row: Finding) => row.key === findings[0].key).recap).toMatchObject({ recap: expect.stringMatching(/^Board/), editedAt: expect.any(String) });

    // ── Integrity briefing on the first seat's timeline.
    const seat = await db.query("select a.id from attempts a where a.exam_id = $1 and a.candidate_id = $2", [exam.id, cohort[0]]);
    const quiet = await db.query("select a.id from attempts a where a.exam_id = $1 and a.candidate_id = $2", [exam.id, cohort[1]]);
    const brief = `/api/attempts/${seat.rows[0].id}/briefing`;
    expectCode(await request(brief, { cookie: other }), 403, "FORBIDDEN");
    expectCode(await request(brief, { cookie: student }), 403, "FORBIDDEN");
    const before = await request(brief, { cookie: owner });
    expect(before).toMatchObject({ status: 200, data: { ready: true, briefing: null, canEdit: true, context: [expect.stringMatching(/connection gap of 71 s/)] } });
    expect(before.data.events.map((event: { ref: string; type: string }) => `${event.ref}:${event.type}`))
      .toEqual(["E1:window_blur", "E2:visibility_hidden", "E3:return", "E4:paste_blocked", "E5:candidate_explanation"]);
    expect((await request(brief, { cookie: admin })).data).toMatchObject({ canEdit: false });
    expectCode(await request(brief, { cookie: admin, method: "POST" }), 403, "FORBIDDEN");
    expectCode(await request(`/api/attempts/${quiet.rows[0].id}/briefing`, { cookie: owner, method: "POST" }), 409, "NO_EVENTS");

    const prepared = await request(brief, { cookie: owner, method: "POST" });
    expect(prepared).toMatchObject({ status: 200, data: { briefing: { source: "demo_replay", stale: false, note: null } } });
    const claims = prepared.data.briefing.claims as Claim[];
    expect(claims.filter((claim) => claim.kind === "observation")).toHaveLength(4);
    expect(claims.filter((claim) => claim.kind === "possibility").every((claim) => /\b(may|might|could)\b/.test(claim.text))).toBe(true);
    // Every claim opens its events: each cited id is an event on this attempt's monitor timeline.
    const monitor = await request(`/api/exams/${exam.id}/monitor`, { cookie: owner });
    const timeline = new Set(monitor.data.events.map((event: { id: string }) => event.id));
    for (const claim of claims) for (const id of claim.eventIds) expect(timeline.has(id)).toBe(true);
    expect((await request(brief, { cookie: owner, method: "POST" })).data.briefing.createdAt).toBe(prepared.data.briefing.createdAt);

    // The examiner rewords a claim and adds a note; the original wording is kept and no incident is decided.
    const texts = claims.map((claim) => claim.text);
    expectCode(await request(brief, { cookie: owner, method: "PUT", data: { texts: texts.slice(1) } }), 409, "BRIEFING_CHANGED");
    texts[4] = "Possibly a network change: the gap matches the time away.";
    const reviewed = await request(brief, { cookie: owner, method: "PUT", data: { texts, note: "Asked the candidate; matches their account." } });
    expect(reviewed.data.briefing).toMatchObject({ note: "Asked the candidate; matches their account.", reviewer: "Other examiner", reviewedAt: expect.any(String) });
    expect(reviewed.data.briefing.claims[4]).toMatchObject({ text: texts[4], originalText: claims[4].text, eventIds: claims[4].eventIds });
    const incident = monitor.data.incidents.find((row: { attemptId: string }) => row.attemptId === seat.rows[0].id);
    expect((await db.query("select review_status from incidents where id = $1", [incident.id])).rows[0].review_status).toBe("unreviewed");

    // A new event makes the briefing out of date; preparing it again reads the whole log (no AI key here: from the event log).
    await db.query(`insert into events (attempt_id, incident_id, type, at, meta) select $1, $2, 'fullscreen_exit', started_at + interval '20 minutes', '{}'::jsonb
      from attempts where id = $1`, [seat.rows[0].id, incident.id]);
    expect((await request(brief, { cookie: owner })).data.briefing.stale).toBe(true);
    const refreshed = (await request(brief, { cookie: owner, method: "POST" })).data;
    expect(refreshed.briefing).toMatchObject({ source: "event_log", stale: false, note: null, reviewer: null });
    expect(refreshed.briefing.claims.some((claim: Claim) => /left full screen at 20:00/i.test(claim.text))).toBe(true);

    const audited = await db.query(`select action, count(*)::int as n from audit_log where action in ('integrity_briefing_drafted', 'integrity_briefing_reviewed',
      'insight_recap_drafted', 'insight_recap_edited') and actor_id = $1 group by action`, [identities.examiner2]);
    expect(Object.fromEntries(audited.rows.map((row) => [row.action, row.n]))).toEqual({ integrity_briefing_drafted: 2, integrity_briefing_reviewed: 1,
      insight_recap_drafted: 1, insight_recap_edited: 1 });
  });
});
