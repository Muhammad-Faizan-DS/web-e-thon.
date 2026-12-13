/**
 * Fictional demo data for the learning coach (PRD §24.14): a closed exam whose results are published, with the fraud
 * question marked criterion by criterion (calculation right, meaning wrong) and a single-choice question answered with
 * recall instead of precision. Without an AI key, "Explain this mark" and "Try another question" replay the recorded
 * explanations and practice questions below, labelled "Demo replay". Nothing here is real.
 */
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { answers, attemptQuestions, attempts, coachSettings, enrollments, examQuestions, examSections, exams, gradeSuggestions, questions, rubrics } from "../../db/schema";
import { settings } from "@/lib/contracts/core";
import type { PracticeReply } from "@/lib/contracts/coach";
import { DEMO_ANSWERS, DEMO_MODEL_ANSWER, DEMO_QUESTION, DEMO_RUBRIC, copilotTablesReady } from "./copilot-demo";
import type { Tx } from "./database";
import { SAMPLE_LECTURE_NAME, SAMPLE_PAGES } from "./studio-demo";

export const COACH_DEMO_TITLE = "Test — Learning coach (fraud precision, results published)";
/** Same marker as the other test exams, so the admin's "Delete test exams" removes this one too. */
const instructions = "Test scenario. Learning coach demo: results are published; open My results and press Explain this mark.";

export const COACH_DEMO_CHOICE_QUESTION = "A fraud filter flagged 10 orders, and 8 of them were fraud. Which statement describes the filter's precision?";
const choiceOptions = [
  { id: "a", text: "Its precision is 0.8", isCorrect: true },
  { id: "b", text: "It caught 80% of all the fraud", isCorrect: false },
  { id: "c", text: "It raised a false alarm 80% of the time", isCorrect: false },
  { id: "d", text: "Its precision is 0.4", isCorrect: false },
];

const normal = (text: string) => text.toLowerCase().replace(/\s+/g, " ").trim();
const page2 = SAMPLE_PAGES[1];

/** The lecture passage a demo question rests on (the fictional DS-101 sample lecture, page 2). */
export function demoSource(questionText: string) {
  const text = normal(questionText);
  const passage = text === normal(DEMO_QUESTION) ? "Precision = TP / (TP + FP). The denominator is every case the model flagged, not every fraud case."
    : text === normal(COACH_DEMO_CHOICE_QUESTION) ? "In the running example precision is 8 / 10 = 0.8, so 8 of the 10 flagged orders were really fraud." : undefined;
  return passage && page2.text.includes(passage) ? { name: SAMPLE_LECTURE_NAME, label: page2.label, passage } : undefined;
}
export const isCoachDemoQuestion = (questionText: string) => Boolean(demoSource(questionText));

const precisionIdea = "Precision divides by what the model flagged; recall divides by all the real cases.";
/** Recorded explanations, by question and criterion ("" = the whole question). They never state the exam's answer key. */
const explanations: Record<string, { explanation: string; keyIdea: string }> = {
  [`${normal(DEMO_QUESTION)}|c2`]: {
    explanation: "Your calculation, 8 / 10 = 80%, earned its mark. This criterion is about what that number means. Precision only looks at the orders the filter flagged: of those 10, 8 were fraud. Your answer said the filter caught 80% of all the fraudulent orders, but that describes recall, which divides by every fraud order (8 caught + 12 missed = 20). Before you explain a metric, say out loud what its denominator is.",
    keyIdea: precisionIdea,
  },
  [`${normal(DEMO_QUESTION)}|`]: {
    explanation: "You lost one mark on the meaning of precision, not on the arithmetic. Precision answers: when the filter raises an alarm, how often is it right? Its denominator is the 10 flagged orders. \"80% of all the fraud\" answers a different question (recall), whose denominator is all 20 fraud orders. The numbers 8 and 10 were right; the sentence attached them to the wrong question.",
    keyIdea: precisionIdea,
  },
  [`${normal(COACH_DEMO_CHOICE_QUESTION)}|`]: {
    explanation: "You chose \"It caught 80% of all the fraud\". That sentence describes recall: the share of all real fraud that the filter caught. This question asked about precision, which only looks at the orders the filter flagged and asks how many of those were really fraud. When two options use the same numbers, check which group each one divides by.",
    keyIdea: precisionIdea,
  },
};

export function demoExplanation(questionText: string, criterion: string) {
  return explanations[`${normal(questionText)}|${criterion}`];
}

/** Recorded practice questions for the precision idea, served in order; a fresh shuffle of options happens on the server. */
export const DEMO_PRACTICE: PracticeReply[] = [
  { question: "A spam filter flagged 50 emails. 45 of them really were spam, and it missed 15 other spam emails. What is the filter's precision?",
    options: [
      { text: "45 / 50 = 0.9", correct: true, why: "Right: precision divides the true alarms (45) by everything the filter flagged (50)." },
      { text: "45 / 60 = 0.75", correct: false, why: "That divides by all the spam (45 caught + 15 missed): it is the recall, not the precision." },
      { text: "15 / 60 = 0.25", correct: false, why: "That is the share of spam the filter missed (1 minus recall). Precision only looks at flagged emails." },
      { text: "50 / 60 = 0.83", correct: false, why: "That mixes flagged emails with all spam; neither precision nor recall divides this way." },
    ] },
  { question: "A hospital test flags 40 patients as ill, and 30 of those patients really are ill. Which sentence describes the test's precision?",
    options: [
      { text: "When the test flags a patient, it is right 3 times out of 4", correct: true, why: "Right: 30 of the 40 flagged patients are ill, so a flag is right 75% of the time." },
      { text: "The test finds 75% of all ill patients", correct: false, why: "That is recall. To know it you would need every ill patient, including the ones the test missed." },
      { text: "75% of all the patients are ill", correct: false, why: "That is how common the illness is among flagged patients only; it says nothing about all patients." },
      { text: "The test misses 10 ill patients", correct: false, why: "The 10 are flagged patients who are not ill (false alarms), not ill patients the test missed." },
    ] },
  { question: "A fraud model has high precision but low recall. What does that mean for the fraud team?",
    options: [
      { text: "Its alarms are usually right, but a lot of fraud gets through unflagged", correct: true, why: "Right: high precision means few false alarms; low recall means it catches only a small share of the fraud." },
      { text: "It catches almost all fraud but raises many false alarms", correct: false, why: "That is the opposite pair: high recall with low precision." },
      { text: "It is right about almost every order", correct: false, why: "That describes accuracy over all orders, which neither precision nor recall measures on its own." },
      { text: "It flags nearly every order as fraud", correct: false, why: "Flagging everything gives high recall and low precision, the opposite of this model." },
    ] },
];

/**
 * Creates the demo exam (closed, results published, coach on) and gives each listed candidate without an attempt a graded
 * paper: the first gets the partly right written answer (approved criterion by criterion) and the recall option on the
 * single-choice question; later ones get full marks. Safe to repeat. Needs the copilot's tables (migration 0008).
 */
export async function seedCoachDemo(tx: Tx, examinerId: string, candidateIds: string[]) {
  const day = 86_400_000;
  const now = Date.now();
  const config = settings.parse({ sequentialReveal: false, openLimit: null });
  const question = async (text: string, fields: { type: "written" | "single"; marks: number; options: typeof choiceOptions }) => {
    const [found] = await tx.select().from(questions).where(and(eq(questions.ownerId, examinerId), eq(questions.text, text)));
    if (found) return found;
    const [made] = await tx.insert(questions).values({ ownerId: examinerId, topic: "Classification metrics", difficulty: 2, text, course: "DS-101", tags: ["demo"],
      ...fields }).returning();
    return made;
  };
  const written = await question(DEMO_QUESTION, { type: "written", marks: 2, options: [] });
  const choice = await question(COACH_DEMO_CHOICE_QUESTION, { type: "single", marks: 1, options: choiceOptions });
  let [exam] = await tx.select().from(exams).where(and(eq(exams.examinerId, examinerId), eq(exams.title, COACH_DEMO_TITLE)));
  let sectionId: string;
  let rubricId: string;
  if (!exam) {
    [exam] = await tx.insert(exams).values({ examinerId, title: COACH_DEMO_TITLE, instructions, examType: "quiz", course: "DS-101",
      startsAt: new Date(now - 3 * day), endsAt: new Date(now - 2 * day), durationMin: 30, totalMarks: 3, status: "published",
      resultsPublished: true, frozenAt: new Date(now - 3 * day), settings: config }).returning();
    const [section] = await tx.insert(examSections).values({ examId: exam.id, title: "Classification metrics", position: 1, blueprint: [] }).returning();
    sectionId = section.id;
    await tx.insert(examQuestions).values([
      { examId: exam.id, questionId: written.id, sectionId, position: 1, snapshot: { type: "written", text: DEMO_QUESTION, topic: written.topic, difficulty: 2, marks: 2, options: [] } },
      { examId: exam.id, questionId: choice.id, sectionId, position: 2, snapshot: { type: "single", text: COACH_DEMO_CHOICE_QUESTION, topic: choice.topic, difficulty: 2, marks: 1, options: choiceOptions } },
    ]);
    const [rubric] = await tx.insert(rubrics).values({ examId: exam.id, questionId: written.id, version: 1, criteria: DEMO_RUBRIC,
      modelAnswer: DEMO_MODEL_ANSWER, authorId: examinerId }).returning();
    rubricId = rubric.id;
  } else {
    [{ sectionId }] = await tx.select({ sectionId: examQuestions.sectionId }).from(examQuestions).where(eq(examQuestions.examId, exam.id));
    [{ id: rubricId }] = await tx.select({ id: rubrics.id }).from(rubrics).where(eq(rubrics.examId, exam.id));
  }
  await tx.insert(coachSettings).values({ examId: exam.id, enabled: true, updatedBy: examinerId }).onConflictDoNothing();

  const start = new Date(exam.startsAt.getTime() + 3_600_000);
  const end = new Date(start.getTime() + 20 * 60_000);
  let seat = (await tx.select({ id: attempts.id }).from(attempts).where(eq(attempts.examId, exam.id))).length;
  for (const candidateId of candidateIds) {
    let [enrollment] = await tx.select().from(enrollments).where(and(eq(enrollments.examId, exam.id), eq(enrollments.candidateId, candidateId)));
    if (!enrollment) [enrollment] = await tx.insert(enrollments).values({ examId: exam.id, candidateId }).returning();
    const [taken] = await tx.select({ id: attempts.id }).from(attempts).where(eq(attempts.enrollmentId, enrollment.id));
    if (taken) continue;
    const partial = seat++ === 0;
    const sample = DEMO_ANSWERS[partial ? 0 : 1];
    const final = sample.reply.criteria.map(({ id, points }) => ({ criterionId: id, points }));
    const writtenCents = final.reduce((sum, row) => sum + row.points, 0) * 100;
    const choiceCents = partial ? 0 : 100;
    const [attempt] = await tx.insert(attempts).values({ enrollmentId: enrollment.id, examId: exam.id, candidateId, status: "graded",
      startedAt: start, deadlineAt: new Date(start.getTime() + 30 * 60_000), submittedAt: end, lastHeartbeatAt: end, scoreCents: writtenCents + choiceCents,
      activeSessionId: randomUUID(), settings: config }).returning();
    await tx.insert(attemptQuestions).values([
      { attemptId: attempt.id, questionId: written.id, sectionId, position: 1, type: "written", text: DEMO_QUESTION, options: [], answerKey: [], marks: 2, seenAt: start },
      { attemptId: attempt.id, questionId: choice.id, sectionId, position: 2, type: "single", text: COACH_DEMO_CHOICE_QUESTION,
        options: choiceOptions.map(({ id, text }) => ({ id, text })), answerKey: ["a"], marks: 1, seenAt: start },
    ]);
    await tx.insert(answers).values([
      { attemptId: attempt.id, questionId: written.id, response: sample.answer, seq: 1, savedAt: end, awardedCents: writtenCents,
        feedback: sample.reply.feedback, graderId: examinerId, editTimeline: [{ at: end.toISOString(), chars: sample.answer.length }] },
      { attemptId: attempt.id, questionId: choice.id, response: [partial ? "b" : "a"], seq: 1, savedAt: end },
    ]);
    if (await copilotTablesReady(tx)) {
      await tx.insert(gradeSuggestions).values({ attemptId: attempt.id, questionId: written.id, rubricId, source: "demo_replay",
        criteria: sample.reply.criteria.map((row) => ({ criterionId: row.id, label: DEMO_RUBRIC.find((item) => item.id === row.id)!.label, max: 1,
          points: row.points, reason: row.reason, evidence: [] })), feedback: sample.reply.feedback, status: "approved", requestedBy: examinerId,
        final, decidedBy: examinerId, decidedAt: end });
    }
  }
  return exam;
}
