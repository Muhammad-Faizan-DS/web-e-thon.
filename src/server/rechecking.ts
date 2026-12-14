/**
 * Smart rechecking: written answers that say nearly the same thing but were given clearly different marks. Each pair is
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
const MAX_PAIRS = 60;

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
export type Recheck = { left: Graded; right: Graded; wording: "same" | "nearly"; gapCents: number };

/** Pairs of graded answers to one question that say nearly the same thing but differ clearly in marks; widest gap first. */
export function inconsistentMarks(answers: Graded[], marks: number): Recheck[] {
  const parsed = answers.map((answer) => ({ answer, words: contentWords(answer.text) })).filter(({ words }) => words.size > 0);
  const threshold = Math.max(1, Math.round(marks * 100 * CLEAR_GAP));
  const pairs: Recheck[] = [];
  for (let a = 0; a < parsed.length; a++) for (let b = a + 1; b < parsed.length; b++) {
    const gapCents = Math.abs(parsed[a].answer.cents - parsed[b].answer.cents);
    if (gapCents < threshold) continue;
    const wording = sameMeaning(parsed[a].words, parsed[b].words);
    if (!wording) continue;
    const [left, right] = parsed[a].answer.cents >= parsed[b].answer.cents ? [parsed[a].answer, parsed[b].answer] : [parsed[b].answer, parsed[a].answer];
    pairs.push({ left, right, wording, gapCents });
  }
  return pairs.sort((x, y) => y.gapCents - x.gapCents || (x.wording === "same" ? -1 : 1));
}

/** Every written question's pairs worth rechecking, for the examiner who owns the exam. Submitted, non-sandbox attempts only. */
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
    const pairs = [...questions.values()].sort((a, b) => a.position - b.position).flatMap((question) =>
      inconsistentMarks(question.answers, question.marks).map((pair) => ({
        questionId: question.qid, questionNumber: question.position, question: question.text, marks: question.marks,
        wording: pair.wording, gap: pair.gapCents / 100, higher: side(question, pair.left), lower: side(question, pair.right),
      })));
    return {
      published: exam.resultsPublished, writtenQuestions: questions.size, gradedAnswers: graded,
      pairs: pairs.slice(0, MAX_PAIRS), more: Math.max(0, pairs.length - MAX_PAIRS),
    };
  });
}
