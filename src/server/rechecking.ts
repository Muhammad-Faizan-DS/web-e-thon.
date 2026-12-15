/**
 * Smart rechecking: written answers that say nearly the same thing but were given clearly different marks. Each group is
 * a suggestion for the examiner to read again, nothing more. No mark changes here: if the examiner decides one mark was
 * wrong, they set it through the usual grade or regrade path, with a reason once results are published.
 *
 * How (deterministic, no external service):
 * - Each answer becomes its set of content words (case- and punctuation-insensitive, very common words left out).
 * - Two answers "say nearly the same thing" when they have the same content words, or when they share most of them
 *   (at least SAME_WORDS of the words either uses) and each has at least MIN_WORDS content words.
 * - Their marks differ "clearly" when the gap is at least a quarter of the question's marks.
 */
import { and, eq, inArray } from "drizzle-orm";
import { attempts, users } from "../../db/schema";
import { database } from "./database";
import { ownedExam } from "./exam-lookup";
import { mark, paperRows } from "./grading";
import { tokenize } from "./similarity";

/** Share of the two answers' combined content words they must both use. */
export const SAME_WORDS = 0.75;
/** Below this many content words, only answers with exactly the same words are compared. */
export const MIN_WORDS = 4;
/** A gap of at least this share of the question's marks is worth a second look. */
export const CLEAR_GAP = 0.25;
const MAX_GROUPS = 40;

const COMMON = new Set(("a an the and or but if so of to in on at by for with from as is are was were be been being it its this that " +
  "these those there their they them he she his her we our you your i my me do does did not no can could will would should may might " +
  "has have had than then also very just which who what when where why how all any some each into about because").split(" "));

export function contentWords(text: string) {
  return new Set(tokenize(text).map(({ word }) => word).filter((word) => !COMMON.has(word)));
}

/** "same" when both answers use exactly the same content words, "nearly" when they share most of them, else null. */
export function sameMeaning(left: Set<string>, right: Set<string>): "same" | "nearly" | null {
  if (!left.size || !right.size) return null;
  const shared = [...left].filter((word) => right.has(word)).length;
  if (shared === left.size && shared === right.size) return "same";
  if (Math.min(left.size, right.size) < MIN_WORDS) return null;
  return shared / (left.size + right.size - shared) >= SAME_WORDS ? "nearly" : null;
}

export type Graded = { id: string; text: string; cents: number };
export type Recheck = { answers: Graded[]; wording: "same" | "nearly"; spreadCents: number };

/**
 * Groups of graded answers to one question that say the same or nearly the same thing but whose marks are spread at
 * least a quarter of the question apart: each group once (not every pair in it), widest spread first.
 */
export function inconsistentMarks(answers: Graded[], marks: number): Recheck[] {
  const parsed = answers.map((answer) => ({ answer, words: contentWords(answer.text) })).filter(({ words }) => words.size > 0);
  const threshold = Math.max(1, Math.round(marks * 100 * CLEAR_GAP));
  // Each answer joins the first group whose first answer it says the same thing as, so groups cannot drift by chaining.
  const groups: Array<{ seed: Set<string>; members: Graded[]; nearly: boolean }> = [];
  for (const { answer, words } of parsed) {
    let placed = false;
    for (const group of groups) {
      const wording = sameMeaning(group.seed, words);
      if (!wording) continue;
      group.members.push(answer);
      group.nearly ||= wording === "nearly";
      placed = true;
      break;
    }
    if (!placed) groups.push({ seed: words, members: [answer], nearly: false });
  }
  const result: Recheck[] = [];
  for (const { members, nearly } of groups) {
    if (members.length < 2) continue;
    const list = [...members].sort((x, y) => y.cents - x.cents);
    const spreadCents = list[0].cents - list[list.length - 1].cents;
    if (spreadCents < threshold) continue;
    result.push({ answers: list, wording: nearly ? "nearly" : "same", spreadCents });
  }
  return result.sort((x, y) => y.spreadCents - x.spreadCents || y.answers.length - x.answers.length);
}

/** The mark most answers in a group were given (the higher one on a tie). */
export function usualMark(answers: Graded[]) {
  const counts = new Map<number, number>();
  for (const { cents } of answers) counts.set(cents, (counts.get(cents) ?? 0) + 1);
  return [...counts].sort((x, y) => y[1] - x[1] || y[0] - x[0])[0][0];
}

/** Every written question's groups worth rechecking, for the examiner who owns the exam. Submitted, non-sandbox attempts only. */
export async function markRechecks(examinerId: string, examId: string) {
  return database().transaction(async (tx) => {
    const exam = await ownedExam(tx, examinerId, examId);
    const rows = await tx.select({ attempt: attempts, name: users.name }).from(attempts).innerJoin(users, eq(users.id, attempts.candidateId))
      .where(and(eq(attempts.examId, exam.id), eq(attempts.isSandbox, false), inArray(attempts.status, ["submitted", "auto_submitted", "graded"])));
    const byId = new Map(rows.map((row) => [row.attempt.id, row]));
    const papers = (await paperRows(tx, rows.map(({ attempt }) => attempt.id))).filter((row) => row.type === "written");
    const questions = new Map<string, { qid: string; position: number; text: string; marks: number; answers: Graded[]; feedback: Map<string, string | null> }>();
    let graded = 0;
    for (const row of papers) {
      const entry = questions.get(row.qid) ?? { qid: row.qid, position: row.position, text: row.text, marks: row.marks, answers: [] as Graded[], feedback: new Map<string, string | null>() };
      questions.set(row.qid, entry);
      const attempt = byId.get(row.attemptId)?.attempt;
      if (!attempt || row.zeroed || typeof row.response !== "string" || !row.response.trim()) continue;
      const cents = mark(row, attempt.settings.multiSelectRule);
      if (cents === null) continue;
      graded++;
      entry.answers.push({ id: row.attemptId, text: row.response, cents });
      entry.feedback.set(row.attemptId, row.feedback ?? null);
    }
    const side = (question: { feedback: Map<string, string | null> }, answer: Graded) => ({
      attemptId: answer.id, candidate: byId.get(answer.id)?.name ?? "Candidate", answer: answer.text,
      awarded: answer.cents / 100, feedback: question.feedback.get(answer.id) ?? null,
    });
    const groups = [...questions.values()].sort((a, b) => a.position - b.position).flatMap((question) =>
      inconsistentMarks(question.answers, question.marks).map((group) => ({
        questionId: question.qid, questionNumber: question.position, question: question.text, marks: question.marks,
        wording: group.wording, spread: group.spreadCents / 100, usual: usualMark(group.answers) / 100,
        answers: group.answers.map((answer) => side(question, answer)),
      })));
    return {
      published: exam.resultsPublished, writtenQuestions: questions.size, gradedAnswers: graded,
      groups: groups.slice(0, MAX_GROUPS), more: Math.max(0, groups.length - MAX_GROUPS),
    };
  });
}
