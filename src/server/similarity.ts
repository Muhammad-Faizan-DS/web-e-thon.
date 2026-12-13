/**
 * Written answers that read alike. For each written question, pairs of candidates whose answers share unusual
 * wording are listed side by side with the shared passages marked, for the examiner to read. It is evidence, not a
 * verdict: there is no score, nothing is deducted, and a pair is only "worth reading", never "copied".
 *
 * How (deterministic, no external service):
 * - Each answer becomes overlapping runs of SHINGLE words ("shingles"), compared case- and punctuation-insensitively.
 * - Wording any candidate could share honestly is ignored: shingles found in the question, in the model answer, or in
 *   more than a quarter of the cohort's answers (and in at least three of them).
 * - A pair is listed when the rare shared wording forms a long identical passage, or covers most of the shorter answer.
 */
import { and, desc, eq, inArray } from "drizzle-orm";
import { attempts, exams, integrityEvents, rubrics, users } from "../../db/schema";
import { database } from "./database";
import { fail } from "./errors";
import { paperRows } from "./grading";

export const SHINGLE = 4;
/** A passage this long (in words) worded identically, beyond the ignored wording, is worth reading. */
export const LONG_PASSAGE = 12;
/** Or: at least this share of the shorter answer's words sit inside rare shared wording. */
export const MOSTLY_SAME = 0.5;
const MIN_WORDS = 12;
const MAX_PAIRS = 60;
const SIGNALS = ["text_inserted", "paste_blocked"];

type Token = { word: string; start: number; end: number };
export type Segment = { text: string; shared: boolean };

export function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  for (const match of text.matchAll(/[\p{L}\p{N}]+(?:['’][\p{L}]+)?/gu)) {
    tokens.push({ word: match[0].toLowerCase().replace(/’/g, "'"), start: match.index, end: match.index + match[0].length });
  }
  return tokens;
}

export function shingles(tokens: Token[]) {
  const result: string[] = [];
  for (let i = 0; i + SHINGLE <= tokens.length; i++) result.push(tokens.slice(i, i + SHINGLE).map(({ word }) => word).join(" "));
  return result;
}

/** The answer's text split into shared and own stretches; shared stretches are joined across the spaces between words. */
export function segments(text: string, tokens: Token[], covered: boolean[]): Segment[] {
  const out: Segment[] = [];
  let cursor = 0;
  for (let i = 0; i < tokens.length;) {
    if (!covered[i]) { i++; continue; }
    let j = i;
    while (j + 1 < tokens.length && covered[j + 1]) j++;
    if (tokens[i].start > cursor) out.push({ text: text.slice(cursor, tokens[i].start), shared: false });
    out.push({ text: text.slice(tokens[i].start, tokens[j].end), shared: true });
    cursor = tokens[j].end;
    i = j + 1;
  }
  if (cursor < text.length) out.push({ text: text.slice(cursor), shared: false });
  return out;
}

function longestRun(covered: boolean[]) {
  let best = 0, run = 0;
  for (const value of covered) { run = value ? run + 1 : 0; best = Math.max(best, run); }
  return best;
}

export type Answer = { id: string; text: string };
export type Match = {
  left: string; right: string; longestPassage: number; reason: "long_passage" | "mostly_same";
  leftSegments: Segment[]; rightSegments: Segment[];
};

/** The pairs of answers to one question worth reading side by side, most shared wording first. */
export function similarAnswers(answers: Answer[], ignore: string[] = []): Match[] {
  const ignored = new Set(ignore.flatMap((text) => shingles(tokenize(text))));
  const parsed = answers.map((answer) => {
    const tokens = tokenize(answer.text);
    const own = shingles(tokens);
    return { ...answer, tokens, own, set: new Set(own) };
  }).filter(({ tokens }) => tokens.length >= MIN_WORDS);
  if (parsed.length < 2) return [];
  const frequency = new Map<string, number>();
  for (const answer of parsed) for (const shingle of answer.set) frequency.set(shingle, (frequency.get(shingle) ?? 0) + 1);
  const common = Math.max(3, Math.ceil(parsed.length / 4));
  const rare = (shingle: string) => !ignored.has(shingle) && (frequency.get(shingle) ?? 0) < common;
  // Only pairs that share at least one rare shingle are compared.
  const holders = new Map<string, number[]>();
  parsed.forEach((answer, index) => { for (const shingle of answer.set) if (rare(shingle)) holders.set(shingle, [...(holders.get(shingle) ?? []), index]); });
  const candidates = new Set<string>();
  for (const list of holders.values()) for (let a = 0; a < list.length; a++) for (let b = a + 1; b < list.length; b++) candidates.add(`${list[a]}:${list[b]}`);
  const cover = (answer: (typeof parsed)[number], other: Set<string>) => {
    const covered = new Array<boolean>(answer.tokens.length).fill(false);
    answer.own.forEach((shingle, start) => {
      if (rare(shingle) && other.has(shingle)) for (let k = start; k < start + SHINGLE; k++) covered[k] = true;
    });
    return covered;
  };
  const matches: Array<Match & { weight: number }> = [];
  for (const key of candidates) {
    const [a, b] = key.split(":").map(Number);
    const left = parsed[a], right = parsed[b];
    const leftCovered = cover(left, right.set), rightCovered = cover(right, left.set);
    const passage = Math.min(longestRun(leftCovered), longestRun(rightCovered));
    const shorter = left.tokens.length <= right.tokens.length ? leftCovered : rightCovered;
    const share = shorter.filter(Boolean).length / shorter.length;
    if (passage < LONG_PASSAGE && share < MOSTLY_SAME) continue;
    matches.push({ left: left.id, right: right.id, longestPassage: passage, reason: passage >= LONG_PASSAGE ? "long_passage" : "mostly_same",
      leftSegments: segments(left.text, left.tokens, leftCovered), rightSegments: segments(right.text, right.tokens, rightCovered),
      weight: leftCovered.filter(Boolean).length + rightCovered.filter(Boolean).length });
  }
  matches.sort((x, y) => y.weight - x.weight);
  return matches.map(({ left, right, longestPassage, reason, leftSegments, rightSegments }) => ({ left, right, longestPassage, reason, leftSegments, rightSegments }));
}

/** Every written question's pairs for one exam the examiner owns. Submitted attempts only; sandbox excluded (BR-14). */
export async function writtenSimilarity(examinerId: string, examId: string) {
  const db = database();
  const [exam] = await db.select({ id: exams.id }).from(exams).where(and(eq(exams.id, examId), eq(exams.examinerId, examinerId)));
  if (!exam) fail(403, "FORBIDDEN", "This exam is unavailable.");
  const rows = await db.select({ id: attempts.id, name: users.name }).from(attempts).innerJoin(users, eq(users.id, attempts.candidateId))
    .where(and(eq(attempts.examId, exam.id), eq(attempts.isSandbox, false), inArray(attempts.status, ["submitted", "auto_submitted", "graded"])));
  const names = new Map(rows.map(({ id, name }) => [id, name]));
  const papers = (await paperRows(db, rows.map(({ id }) => id))).filter((row) => row.type === "written");
  const models = new Map<string, string>();
  for (const row of await db.select({ qid: rubrics.questionId, modelAnswer: rubrics.modelAnswer }).from(rubrics)
    .where(eq(rubrics.examId, exam.id)).orderBy(desc(rubrics.version))) if (!models.has(row.qid)) models.set(row.qid, row.modelAnswer);
  const signals = rows.length ? await db.select({ attemptId: integrityEvents.attemptId, qid: integrityEvents.questionId, type: integrityEvents.type })
    .from(integrityEvents).where(and(inArray(integrityEvents.attemptId, rows.map(({ id }) => id)), inArray(integrityEvents.type, SIGNALS))) : [];
  const signalsFor = (attemptId: string, qid: string) => [...new Set(signals.filter((row) => row.attemptId === attemptId && row.qid === qid).map(({ type }) => type))];

  const questions = new Map<string, { qid: string; position: number; text: string; answers: Answer[] }>();
  for (const row of papers) {
    const entry = questions.get(row.qid) ?? { qid: row.qid, position: row.position, text: row.text, answers: [] };
    if (typeof row.response === "string" && row.response.trim()) entry.answers.push({ id: row.attemptId, text: row.response });
    questions.set(row.qid, entry);
  }
  const pairs = [...questions.values()].sort((a, b) => a.position - b.position).flatMap((question) =>
    similarAnswers(question.answers, [question.text, models.get(question.qid) ?? ""]).map((match) => ({
      questionId: question.qid, questionNumber: question.position, question: question.text, reason: match.reason, longestPassage: match.longestPassage,
      left: { attemptId: match.left, candidate: names.get(match.left) ?? "Candidate", segments: match.leftSegments, signals: signalsFor(match.left, question.qid) },
      right: { attemptId: match.right, candidate: names.get(match.right) ?? "Candidate", segments: match.rightSegments, signals: signalsFor(match.right, question.qid) },
    })));
  return {
    writtenQuestions: questions.size, answersCompared: [...questions.values()].reduce((sum, question) => sum + question.answers.length, 0),
    pairs: pairs.slice(0, MAX_PAIRS), more: Math.max(0, pairs.length - MAX_PAIRS),
  };
}
