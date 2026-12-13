/**
 * Fictional demo data for the examiner tools (PRD §24.15): a closed, graded exam taken by a small labelled sample cohort.
 * Its answers carry two counted misconceptions (precision taken for recall, accuracy trusted on imbalanced data) for
 * Class insights, and the first candidate's attempt has a logged integrity episode (focus lost during a connection gap,
 * a blocked paste and the candidate's own explanation) for the Integrity briefing. Without an AI key, both replay the
 * recorded drafts below, labelled "Demo replay". Nothing here is real.
 */
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { answers, attemptQuestions, attempts, enrollments, examQuestions, examSections, exams, gaps, gradeSuggestions, incidents,
  integrityEvents, questions, rubrics } from "../../db/schema";
import { settings } from "@/lib/contracts/core";
import type { BriefingReply, RecapReply } from "@/lib/contracts/insights";
import { copilotTablesReady } from "./copilot-demo";
import type { Tx } from "./database";

export const INSIGHTS_DEMO_TITLE = "Test — Class insights (sample cohort, fictional)";
/** Same marker as the other test exams, so the admin's "Delete test exams" removes this one too. */
const instructions = "Test scenario. Examiner tools demo: a graded sample cohort for Class insights, and one attempt with logged events for the Integrity briefing.";

const normal = (text: string) => text.toLowerCase().replace(/\s+/g, " ").trim();

export const RECALL_QUESTION = "A fraud model flags 20 transactions. 15 of them are fraud, and it misses 10 other fraud cases. What is the model's recall?";
const recallOptions = [
  { id: "a", text: "15 / 25 = 0.6", isCorrect: true },
  { id: "b", text: "15 / 20 = 0.75", isCorrect: false },
  { id: "c", text: "10 / 25 = 0.4", isCorrect: false },
  { id: "d", text: "5 / 20 = 0.25", isCorrect: false },
];
export const METRIC_QUESTION = "Missing a sick patient is far more costly than a false alarm. Which metric should the screening test maximise?";
const metricOptions = [
  { id: "a", text: "Recall", isCorrect: true },
  { id: "b", text: "Precision", isCorrect: false },
  { id: "c", text: "Accuracy", isCorrect: false },
  { id: "d", text: "Specificity", isCorrect: false },
];
export const IMBALANCE_QUESTION = "A spam filter labels every email \"not spam\" and scores 95% accuracy on 100 emails, 5 of which are spam. Explain why this accuracy is misleading.";
export const IMBALANCE_RUBRIC = [
  { id: "c1", label: "Points out that 95 of the 100 emails are not spam", points: 1,
    guidance: "Any statement of the class imbalance (95 vs 5, or a majority class) earns the point." },
  { id: "c2", label: "Explains that the filter catches no spam at all", points: 1,
    guidance: "Award only when the answer says the filter misses every spam email (recall 0), so the 95% hides a useless model." },
];
const IMBALANCE_MODEL_ANSWER = "Only 5 of the 100 emails are spam, so always predicting \"not spam\" is right 95 times. It never catches one spam email: recall is 0, so the 95% hides a useless filter.";

type Written = { answer: string; c1: number; c2: number; feedback: string };
const writtenAnswers: Record<"full" | "majority" | "vague" | "imbalance", Written> = {
  full: { answer: "Only 5 of the 100 emails are spam, so predicting \"not spam\" every time is right 95 times. It never catches a single spam email, so the 95% hides a useless filter.",
    c1: 1, c2: 1, feedback: "Clear: you named the imbalance and what the filter misses." },
  majority: { answer: "95 of the emails are not spam, so the model gets 95% just by guessing the majority class.",
    c1: 1, c2: 0, feedback: "Right about the majority class. Say what that means for the spam: the filter catches none of it." },
  vague: { answer: "Accuracy is high so the model is good, but more data would probably help it.",
    c1: 0, c2: 0, feedback: "Look at how many emails are spam, and how many of them this filter catches." },
  imbalance: { answer: "The classes are imbalanced: 95 normal emails and 5 spam. So the accuracy number looks good.",
    c1: 1, c2: 0, feedback: "Good on the imbalance. The second mark needs you to say the filter misses every spam email." },
};
/** Seat-by-seat answers: 7 of 12 take precision for recall, 4 of 12 pick accuracy, 8 of 12 miss "catches no spam". */
const recallPattern = ["b", "a", "b", "b", "a", "b", "c", "b", "a", "b", "a", "b"];
const metricPattern = ["a", "c", "a", "c", "a", "a", "c", "a", "a", "c", "a", "a"];
const writtenPattern: Array<keyof typeof writtenAnswers> = ["majority", "full", "majority", "vague", "full", "imbalance", "majority", "full", "imbalance", "majority", "full", "vague"];
export const INSIGHTS_COHORT_MAX = recallPattern.length;

/** The candidate's own explanation in the demo integrity episode (fictional). */
export const DEMO_EXPLANATION = "My Wi-Fi dropped and I switched to my phone hotspot, so the exam page went to the background for about a minute. The paste was my own notes from a draft I had typed in another tab; I typed the answer again instead.";
/** Demo events in time order: [type, seconds after the start, question position, chars]. */
const demoEvents: Array<[string, number, number, number | undefined]> = [
  ["window_blur", 362, 2, undefined],
  ["visibility_hidden", 364, 2, undefined],
  ["return", 432, 2, undefined],
  ["paste_blocked", 660, 3, 240],
  ["candidate_explanation", 840, 3, undefined],
];
const demoSignature = demoEvents.map(([type]) => type).join(",");
export const isDemoEpisode = (types: string[]) => types.join(",") === demoSignature;

/** Recorded briefing for the demo episode; E1… are the events in time order. */
export const DEMO_BRIEFING: BriefingReply = {
  observations: [
    { text: "On question 2, about six minutes in, the exam window lost focus and the page was then hidden, two seconds apart.", refs: ["E1", "E2"] },
    { text: "The candidate came back to the exam about 70 seconds later. The server recorded a connection gap over the same minute.", refs: ["E3"] },
    { text: "On question 3, a paste of 240 characters was blocked, so no text was inserted.", refs: ["E4"] },
    { text: "The candidate wrote that their Wi-Fi dropped and that the blocked paste was their own draft notes.", refs: ["E5"] },
  ],
  possibilities: [
    { text: "The connection may have dropped while the candidate switched networks, which would fit the gap the server measured at the same time.", refs: ["E1", "E2", "E3"] },
    { text: "The candidate may have looked at another tab or app while away; the log cannot show what was on screen.", refs: ["E1", "E2"] },
    { text: "The blocked paste could have been the candidate's own draft, as they say; the log records only its length.", refs: ["E4", "E5"] },
  ],
};

const recaps: Record<string, RecapReply> = {
  [`${normal(RECALL_QUESTION)}|15 / 20 = 0.75`]: {
    recap: "Start from the confusion matrix of this exact case on the board: 15 true positives, 5 false alarms, 10 missed fraud cases. Ask the class which cases each metric divides by. Precision divides by everything the model flagged (15 + 5 = 20); recall divides by every real fraud case (15 + 10 = 25). The popular wrong answer used the flagged total, which is precision. Close with a one-line rule students can say aloud: precision asks \"of what I flagged\", recall asks \"of what was really there\".",
    exercise: { question: "A plagiarism checker flags 12 essays. 9 really are copied, and it misses 6 other copied essays. Work out its precision and its recall, and say which denominator each one uses.",
      answer: "Precision = 9 / 12 = 0.75 (divides by the 12 flagged essays). Recall = 9 / 15 = 0.6 (divides by all 15 copied essays: 9 caught + 6 missed)." },
  },
  [`${normal(METRIC_QUESTION)}|Accuracy`]: {
    recap: "Ask the class what a screening test that says \"healthy\" to everyone would score when only a few patients are sick: very high accuracy, while it misses every sick patient. Accuracy rewards the large healthy group. When a missed case is the costly mistake, the metric to push up is the share of real cases caught: recall. Finish by pairing each costly mistake with its metric: costly misses mean recall, costly false alarms mean precision.",
    exercise: { question: "A smoke detector that never goes off is 99% accurate in a building where fires are rare. Which metric exposes it, and what is that metric's value?",
      answer: "Recall: it catches 0 of the real fires, so recall is 0, even though accuracy is 99%." },
  },
  [`${normal(IMBALANCE_QUESTION)}|Explains that the filter catches no spam at all`]: {
    recap: "Most of the class spotted the imbalance but stopped there. Model the missing step: after naming the 95 / 5 split, ask \"so how many spam emails does this filter catch?\" The answer is none, so its recall is 0 and the 95% says nothing useful. Show two filters with the same accuracy but different recall to make the point, and ask students to finish every accuracy claim on imbalanced data with what happens to the small class.",
    exercise: { question: "A fraud model labels every transaction \"genuine\" and is 98% accurate on 1,000 transactions, 20 of which are fraud. In two sentences, say why the 98% is misleading.",
      answer: "980 of the 1,000 transactions are genuine, so labelling everything genuine is right 98% of the time. It catches none of the 20 fraud cases (recall 0), so the model is useless for finding fraud." },
  },
};

export function demoRecap(questionText: string, detail: string) {
  return recaps[`${normal(questionText)}|${detail}`];
}

/**
 * Creates the demo exam (closed, graded, results published) and gives each listed candidate without an attempt a graded
 * paper following the seat patterns above (at most INSIGHTS_COHORT_MAX). The first seat also gets the integrity episode.
 * Safe to repeat. Needs the copilot's tables (migration 0008) for the written question's criterion points.
 */
export async function seedInsightsDemo(tx: Tx, examinerId: string, candidateIds: string[]) {
  const day = 86_400_000;
  const now = Date.now();
  const config = settings.parse({ sequentialReveal: false, openLimit: null, integrityMode: "review" });
  const question = async (text: string, fields: { type: "written" | "single"; marks: number; options: typeof recallOptions }) => {
    const [found] = await tx.select().from(questions).where(and(eq(questions.ownerId, examinerId), eq(questions.text, text)));
    if (found) return found;
    const [made] = await tx.insert(questions).values({ ownerId: examinerId, topic: "Classification metrics", difficulty: 2, text, course: "DS-101",
      tags: ["demo"], ...fields }).returning();
    return made;
  };
  const paper = [
    { row: await question(RECALL_QUESTION, { type: "single", marks: 1, options: recallOptions }), options: recallOptions, key: ["a"] },
    { row: await question(METRIC_QUESTION, { type: "single", marks: 1, options: metricOptions }), options: metricOptions, key: ["a"] },
    { row: await question(IMBALANCE_QUESTION, { type: "written", marks: 2, options: [] }), options: [], key: [] },
  ];
  let [exam] = await tx.select().from(exams).where(and(eq(exams.examinerId, examinerId), eq(exams.title, INSIGHTS_DEMO_TITLE)));
  let sectionId: string;
  let rubricId: string | null = null;
  const copilot = await copilotTablesReady(tx);
  if (!exam) {
    [exam] = await tx.insert(exams).values({ examinerId, title: INSIGHTS_DEMO_TITLE, instructions, examType: "quiz", course: "DS-101",
      startsAt: new Date(now - 4 * day), endsAt: new Date(now - 3 * day), durationMin: 30, totalMarks: 4, status: "published",
      resultsPublished: true, frozenAt: new Date(now - 4 * day), settings: config }).returning();
    const [section] = await tx.insert(examSections).values({ examId: exam.id, title: "Classification metrics", position: 1, blueprint: [] }).returning();
    sectionId = section.id;
    await tx.insert(examQuestions).values(paper.map(({ row, options }, index) => ({ examId: exam.id, questionId: row.id, sectionId, position: index + 1,
      snapshot: { type: row.type, text: row.text, topic: row.topic, difficulty: 2 as const, marks: row.marks, options } })));
    if (copilot) {
      const [rubric] = await tx.insert(rubrics).values({ examId: exam.id, questionId: paper[2].row.id, version: 1, criteria: IMBALANCE_RUBRIC,
        modelAnswer: IMBALANCE_MODEL_ANSWER, authorId: examinerId }).returning();
      rubricId = rubric.id;
    }
  } else {
    [{ sectionId }] = await tx.select({ sectionId: examQuestions.sectionId }).from(examQuestions).where(eq(examQuestions.examId, exam.id));
    if (copilot) [{ id: rubricId } = { id: null }] = await tx.select({ id: rubrics.id }).from(rubrics).where(eq(rubrics.examId, exam.id));
  }

  const start = new Date(exam.startsAt.getTime() + 3_600_000);
  const end = new Date(start.getTime() + 22 * 60_000);
  let seat = (await tx.select({ id: attempts.id }).from(attempts).where(eq(attempts.examId, exam.id))).length;
  for (const candidateId of candidateIds) {
    if (seat >= INSIGHTS_COHORT_MAX) break;
    let [enrollment] = await tx.select().from(enrollments).where(and(eq(enrollments.examId, exam.id), eq(enrollments.candidateId, candidateId)));
    if (!enrollment) [enrollment] = await tx.insert(enrollments).values({ examId: exam.id, candidateId }).returning();
    const [taken] = await tx.select({ id: attempts.id }).from(attempts).where(eq(attempts.enrollmentId, enrollment.id));
    if (taken) continue;
    const index = seat++;
    const written = writtenAnswers[writtenPattern[index]];
    const choices = [recallPattern[index], metricPattern[index]];
    const writtenCents = (written.c1 + written.c2) * 100;
    const objectiveCents = choices.filter((choice) => choice === "a").length * 100;
    const [attempt] = await tx.insert(attempts).values({ enrollmentId: enrollment.id, examId: exam.id, candidateId, status: "graded",
      startedAt: start, deadlineAt: new Date(start.getTime() + 30 * 60_000), submittedAt: end, lastHeartbeatAt: end,
      scoreCents: writtenCents + objectiveCents, activeSessionId: randomUUID(), settings: config }).returning();
    await tx.insert(attemptQuestions).values(paper.map(({ row, options, key }, position) => ({ attemptId: attempt.id, questionId: row.id, sectionId,
      position: position + 1, type: row.type, text: row.text, options: options.map(({ id, text }) => ({ id, text })), answerKey: key, marks: row.marks, seenAt: start })));
    await tx.insert(answers).values([
      ...choices.map((choice, position) => ({ attemptId: attempt.id, questionId: paper[position].row.id, response: [choice], seq: 1, savedAt: end })),
      { attemptId: attempt.id, questionId: paper[2].row.id, response: written.answer, seq: 1, savedAt: end, awardedCents: writtenCents,
        feedback: written.feedback, graderId: examinerId, editTimeline: [{ at: end.toISOString(), chars: written.answer.length }] },
    ]);
    if (rubricId) {
      const final = [{ criterionId: "c1", points: written.c1 }, { criterionId: "c2", points: written.c2 }];
      await tx.insert(gradeSuggestions).values({ attemptId: attempt.id, questionId: paper[2].row.id, rubricId, source: "demo_replay",
        criteria: IMBALANCE_RUBRIC.map((row, position) => ({ criterionId: row.id, label: row.label, max: 1, points: final[position].points,
          reason: final[position].points ? "Present in the answer." : "Not stated in the answer.", evidence: [] })),
        feedback: written.feedback, status: "approved", requestedBy: examinerId, final, decidedBy: examinerId, decidedAt: end });
    }
    if (index === 0) await seedEpisode(tx, attempt.id, start, paper.map(({ row }) => row.id));
  }
  return exam;
}

/** The first seat's logged integrity episode: one unreviewed incident with five events and the server-measured gap. */
async function seedEpisode(tx: Tx, attemptId: string, start: Date, questionIds: string[]) {
  const at = (seconds: number) => new Date(start.getTime() + seconds * 1_000);
  const [incident] = await tx.insert(incidents).values({ attemptId, startedAt: at(demoEvents[0][1]), endedAt: at(demoEvents.at(-1)![1]),
    priority: "review", summary: "window blur; visibility hidden; return; paste blocked" }).returning();
  await tx.insert(integrityEvents).values(demoEvents.map(([type, seconds, position, chars]) => ({ attemptId, incidentId: incident.id, type, at: at(seconds),
    questionId: questionIds[position - 1], meta: type === "candidate_explanation" ? { detail: DEMO_EXPLANATION } : chars ? { chars } : {} })));
  await tx.insert(gaps).values({ attemptId, startedAt: at(360), endedAt: at(431) });
}
