/**
 * Marking by writing style (the "bias detector"). Candidates answer in English, in simple English, or in Roman Urdu
 * (Urdu in Latin letters). For each written question this compares the marks each writing style received, and lists
 * answers in a less-rewarded style that use the same subject terms as a better-marked answer in another style, for the
 * examiner to read again. It is a check on the marking, never on the candidates: no score for anyone, and no mark
 * changes here. If the examiner decides a mark was wrong, they set it through the usual grade or regrade path.
 *
 * Deterministic, no external service:
 * - Roman Urdu: a large share of the words are common Roman Urdu words (hai, ka, mein, aur, nahi, ...).
 * - Simple English: short sentences and few long words. Everything else is English.
 * - "Same subject terms": the words left after common English and Roman Urdu words are removed overlap strongly.
 */
import { and, eq, inArray } from "drizzle-orm";
import { attempts, users } from "../../db/schema";
import { database } from "./database";
import { ownedExam } from "./exam-lookup";
import { mark, paperRows } from "./grading";
import { contentWords, CLEAR_GAP } from "./rechecking";
import { tokenize } from "./similarity";

export type WritingStyle = "english" | "simple_english" | "roman_urdu";

/** Common Roman Urdu words, leaving out ones that are also ordinary English words (is, in, to, me, ...). */
const ROMAN_URDU = new Set(("hai hain hota hoti hotay hote tha thi thay ka ki ke ko se mein aur ya nahi " +
  "nahin kya kyun kyunke kyunki yeh ye woh wo voh jab toh bhi sirf lekin magar agar phir " +
  "kar karna karta karti karte kiya kiye ki gaya gayi gaye jata jati jate wala wali wale apna " +
  "apni apne hum tum aap mujhe hamein unhein isko usko isme usme liye sakta sakti sakte chahiye raha " +
  "rahi rahe hua hui hue banta banti bante deta deti dete leta leti lete kuch bohat bahut zyada " +
  "baad pehle andar bahar dono").split(" "));

const ROMAN_SHARE = 0.25;
/** Simple English: at most this many words per sentence on average, and few words of three or more syllables. */
const SIMPLE_SENTENCE = 12;
const SIMPLE_LONG_WORDS = 0.12;
/** Subject terms two answers must share (of all the subject terms either uses) to count as saying the same thing. */
export const SAME_TERMS = 0.6;
const MIN_TERMS = 3;
/** A style's average this many percentage points below another style's, with at least MIN_GROUP answers each, is noted. */
export const STYLE_GAP = 20;
const MIN_GROUP = 3;
const MAX_MATCHES = 60;

const syllables = (word: string) => Math.max(1, (word.match(/[aeiouy]+/g) ?? []).length - (/[^aeiou]e$/.test(word) ? 1 : 0));

export function writingStyle(text: string): WritingStyle {
  const words = tokenize(text).map(({ word }) => word).filter((word) => !/^\d/.test(word));
  if (!words.length) return "english";
  const roman = words.filter((word) => ROMAN_URDU.has(word)).length;
  if (words.length >= 3 && roman / words.length >= ROMAN_SHARE) return "roman_urdu";
  const sentences = Math.max(1, text.split(/[.!?]+/).filter((part) => part.trim()).length);
  const long = words.filter((word) => syllables(word) >= 3).length;
  return words.length / sentences <= SIMPLE_SENTENCE && long / words.length < SIMPLE_LONG_WORDS ? "simple_english" : "english";
}

/** The subject words of an answer: content words that are neither common English nor common Roman Urdu. */
export function subjectTerms(text: string) {
  return new Set([...contentWords(text)].filter((word) => !ROMAN_URDU.has(word) && word.length > 2));
}

export function sameTerms(left: Set<string>, right: Set<string>) {
  if (left.size < MIN_TERMS || right.size < MIN_TERMS) return false;
  const shared = [...left].filter((term) => right.has(term)).length;
  return shared / (left.size + right.size - shared) >= SAME_TERMS;
}

export type Styled = { id: string; text: string; cents: number; style: WritingStyle };

/**
 * For each answer, the best-marked answer in another writing style that uses the same subject terms, when its own mark
 * is at least a quarter of the question lower. One entry per lower-marked answer, widest gap first.
 */
export function styleMismatches(answers: Styled[], marks: number) {
  const threshold = Math.max(1, Math.round(marks * 100 * CLEAR_GAP));
  const parsed = answers.map((answer) => ({ answer, terms: subjectTerms(answer.text) }));
  const result: Array<{ lower: Styled; higher: Styled; gapCents: number }> = [];
  for (const low of parsed) {
    let best: (typeof parsed)[number] | null = null;
    for (const high of parsed) {
      if (high.answer.style === low.answer.style || high.answer.cents - low.answer.cents < threshold) continue;
      if (!sameTerms(low.terms, high.terms)) continue;
      if (!best || high.answer.cents > best.answer.cents) best = high;
    }
    if (best) result.push({ lower: low.answer, higher: best.answer, gapCents: best.answer.cents - low.answer.cents });
  }
  return result.sort((x, y) => y.gapCents - x.gapCents);
}

/** Answers and average mark (as a share of the question) per writing style, and whether one style trails another. */
export function styleSummary(answers: Styled[], marks: number) {
  const styles: WritingStyle[] = ["english", "simple_english", "roman_urdu"];
  const rows = styles.map((style) => {
    const list = answers.filter((answer) => answer.style === style);
    return { style, answers: list.length,
      average: list.length ? Math.round(list.reduce((sum, { cents }) => sum + cents, 0) / list.length / marks) : null };
  });
  const sized = rows.filter((row) => row.answers >= MIN_GROUP && row.average !== null);
  const top = Math.max(...sized.map((row) => row.average!), -Infinity);
  const trailing = sized.filter((row) => top - row.average! >= STYLE_GAP).map((row) => row.style);
  return { rows, trailing };
}

export async function writingStyleCheck(examinerId: string, examId: string) {
  return database().transaction(async (tx) => {
    const exam = await ownedExam(tx, examinerId, examId);
    const rows = await tx.select({ attempt: attempts, name: users.name }).from(attempts).innerJoin(users, eq(users.id, attempts.candidateId))
      .where(and(eq(attempts.examId, exam.id), eq(attempts.isSandbox, false), inArray(attempts.status, ["submitted", "auto_submitted", "graded"])));
    const byId = new Map(rows.map((row) => [row.attempt.id, row]));
    const papers = (await paperRows(tx, rows.map(({ attempt }) => attempt.id))).filter((row) => row.type === "written");
    const questions = new Map<string, { qid: string; position: number; text: string; marks: number; answers: Styled[]; feedback: Map<string, string | null> }>();
    for (const row of papers) {
      const entry = questions.get(row.qid) ?? { qid: row.qid, position: row.position, text: row.text, marks: row.marks, answers: [] as Styled[], feedback: new Map<string, string | null>() };
      questions.set(row.qid, entry);
      const attempt = byId.get(row.attemptId)?.attempt;
      if (!attempt || row.zeroed || typeof row.response !== "string" || !row.response.trim()) continue;
      const cents = mark(row, attempt.settings.multiSelectRule);
      if (cents === null) continue;
      entry.answers.push({ id: row.attemptId, text: row.response, cents, style: writingStyle(row.response) });
      entry.feedback.set(row.attemptId, row.feedback ?? null);
    }
    const side = (question: { feedback: Map<string, string | null> }, answer: Styled) => ({ attemptId: answer.id,
      candidate: byId.get(answer.id)?.name ?? "Candidate", answer: answer.text, style: answer.style, awarded: answer.cents / 100,
      feedback: question.feedback.get(answer.id) ?? null });
    const list = [...questions.values()].sort((a, b) => a.position - b.position);
    const matches = list.flatMap((question) => styleMismatches(question.answers, question.marks).map((match) => ({
      questionId: question.qid, questionNumber: question.position, question: question.text, marks: question.marks,
      gap: match.gapCents / 100, lower: side(question, match.lower), higher: side(question, match.higher) })));
    return {
      published: exam.resultsPublished,
      questions: list.map((question) => ({ questionId: question.qid, number: question.position, text: question.text, marks: question.marks,
        ...styleSummary(question.answers, question.marks) })),
      matches: matches.slice(0, MAX_MATCHES), more: Math.max(0, matches.length - MAX_MATCHES),
    };
  });
}
