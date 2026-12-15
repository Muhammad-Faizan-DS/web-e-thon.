/**
 * Exam time simulator: can candidates realistically finish this paper in the time allowed? It looks at real attempts
 * (practice first) that included any of this exam's questions, works out each attempt's pace in minutes per mark, and
 * projects that pace onto this paper's total marks for a typical candidate (median) and a slower one (80th percentile).
 * With fewer than MIN_ATTEMPTS attempts it falls back to a stated rule of thumb per question type. It also lists the
 * questions candidates spent longest on (opened to last saved). Advice for the examiner only; it changes nothing.
 */
import { and, asc, eq, inArray } from "drizzle-orm";
import { answers, attemptQuestions, attempts, examQuestions, exams, questions } from "../../db/schema";
import { database } from "./database";
import { ownedExam } from "./exam-lookup";

export const MIN_ATTEMPTS = 5;
/** Rule of thumb when there is too little history: minutes per question by type, written per mark. */
export const RULE_OF_THUMB = { single: 1, multi: 1.5, writtenPerMark: 2 };
const MAX_QUESTION_MINUTES = 60;

export function percentile(values: number[], share: number) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const index = (sorted.length - 1) * share;
  const low = Math.floor(index), high = Math.ceil(index);
  return sorted[low] + (sorted[high] - sorted[low]) * (index - low);
}

export type Verdict = "fits" | "tight" | "too_long";
/** fits: slower candidates finish; tight: a typical candidate finishes but slower ones may not; too_long: typical ones do not. */
export function timeVerdict(typical: number, slow: number, allowed: number): Verdict {
  if (typical > allowed) return "too_long";
  return slow > allowed ? "tight" : "fits";
}

export function ruleOfThumb(paper: Array<{ type: string; marks: number }>) {
  return paper.reduce((total, question) => total + (question.type === "written" ? question.marks * RULE_OF_THUMB.writtenPerMark
    : question.type === "multi" ? RULE_OF_THUMB.multi : RULE_OF_THUMB.single), 0);
}

const round = (value: number | null) => value === null ? null : Math.round(value);

export async function simulateTime(examinerId: string, examId: string) {
  return database().transaction(async (tx) => {
    const exam = await ownedExam(tx, examinerId, examId);
    const paper = await tx.select({ id: examQuestions.questionId, snapshot: examQuestions.snapshot, text: questions.text, type: questions.type, marks: questions.marks })
      .from(examQuestions).innerJoin(questions, eq(questions.id, examQuestions.questionId)).where(eq(examQuestions.examId, exam.id))
      .orderBy(asc(examQuestions.position));
    const ids = paper.map(({ id }) => id);
    const history = ids.length ? await tx.selectDistinct({ id: attempts.id, startedAt: attempts.startedAt, submittedAt: attempts.submittedAt,
      deadlineAt: attempts.deadlineAt, status: attempts.status, examType: exams.examType })
      .from(attemptQuestions).innerJoin(attempts, eq(attempts.id, attemptQuestions.attemptId)).innerJoin(exams, eq(exams.id, attempts.examId))
      .where(and(inArray(attemptQuestions.questionId, ids), eq(exams.examinerId, examinerId), eq(attempts.isSandbox, false),
        inArray(attempts.status, ["submitted", "auto_submitted", "graded"]))) : [];
    const attemptIds = history.map(({ id }) => id);
    const rows = attemptIds.length ? await tx.select({ attemptId: attemptQuestions.attemptId, qid: attemptQuestions.questionId, marks: attemptQuestions.marks,
      seenAt: attemptQuestions.seenAt, savedAt: answers.savedAt })
      .from(attemptQuestions).leftJoin(answers, and(eq(answers.attemptId, attemptQuestions.attemptId), eq(answers.questionId, attemptQuestions.questionId)))
      .where(inArray(attemptQuestions.attemptId, attemptIds)) : [];
    const paperMarks = new Map<string, number>();
    for (const row of rows) paperMarks.set(row.attemptId, (paperMarks.get(row.attemptId) ?? 0) + row.marks);

    const paces: number[] = [];
    let ranOut = 0, practice = 0;
    for (const attempt of history) {
      if (!attempt.startedAt || !attempt.submittedAt) continue;
      const end = Math.min(attempt.submittedAt.getTime(), attempt.deadlineAt.getTime());
      const minutes = (end - attempt.startedAt.getTime()) / 60_000;
      const marks = paperMarks.get(attempt.id) ?? 0;
      if (minutes <= 0 || !marks) continue;
      paces.push(minutes / marks);
      if (attempt.status === "auto_submitted") ranOut++;
      if (attempt.examType === "practice") practice++;
    }

    const perQuestion = new Map<string, number[]>();
    for (const row of rows) {
      if (!row.seenAt || !row.savedAt || !ids.includes(row.qid)) continue;
      const minutes = (row.savedAt.getTime() - row.seenAt.getTime()) / 60_000;
      if (minutes > 0 && minutes <= MAX_QUESTION_MINUTES) perQuestion.set(row.qid, [...(perQuestion.get(row.qid) ?? []), minutes]);
    }
    const number = new Map(paper.map(({ id }, index) => [id, index + 1]));
    const slowest = [...perQuestion].filter(([, list]) => list.length >= 3)
      .map(([qid, list]) => ({ questionId: qid, number: number.get(qid)!, text: (paper.find(({ id }) => id === qid)?.snapshot?.text ?? paper.find(({ id }) => id === qid)!.text),
        minutes: Math.round(percentile(list, 0.5)! * 10) / 10, answers: list.length }))
      .sort((a, b) => b.minutes - a.minutes).slice(0, 5);

    const enough = paces.length >= MIN_ATTEMPTS;
    const typical = enough ? percentile(paces, 0.5)! * exam.totalMarks : ruleOfThumb(paper.map((row) => ({ type: row.snapshot?.type ?? row.type, marks: row.snapshot?.marks ?? row.marks })));
    const slow = enough ? percentile(paces, 0.8)! * exam.totalMarks : typical * 1.5;
    return {
      allowed: exam.durationMin, totalMarks: exam.totalMarks, questions: paper.length,
      basis: enough ? "attempts" as const : "rule_of_thumb" as const,
      attempts: paces.length, practiceAttempts: practice, ranOutOfTime: ranOut,
      typical: round(typical), slow: round(slow), verdict: paper.length ? timeVerdict(typical, slow, exam.durationMin) : null,
      slowest,
    };
  });
}
