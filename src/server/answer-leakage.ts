/**
 * Cross-question answer leakage (#11): finds when one question's correct option text or model-answer key terms
 * appear in another question's stem or options. Read-only warning for the examiner — never blocks publish or
 * changes a question. Deterministic text matching; no AI.
 */
import { and, asc, desc, eq } from "drizzle-orm";
import { examQuestions, examSections, questions, rubrics } from "../../db/schema";
import { database } from "./database";
import { ownedExam } from "./exam-lookup";
import { contentWords } from "./rechecking";

export type LeakQuestion = {
  id: string;
  number: number;
  text: string;
  type: string;
  options: Array<{ text: string; isCorrect: boolean }>;
  modelAnswer: string;
};

export type LeakPair = {
  sourceId: string;
  sourceNumber: number;
  sourceText: string;
  targetId: string;
  targetNumber: number;
  targetText: string;
  leaked: string;
  kind: "option" | "model_terms";
};

export type LeakageReport = { pairs: LeakPair[]; questions: number };

const normalize = (text: string) => text.toLowerCase().replace(/\s+/g, " ").trim();

/** True when `needle` appears as its own stretch inside `haystack` (word-ish boundaries). */
export function containsPhrase(haystack: string, needle: string) {
  const hay = normalize(haystack);
  const key = normalize(needle);
  if (key.length < 4 || hay.length < key.length) return false;
  if (hay === key) return true;
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?:^|[^a-z0-9])${escaped}(?:[^a-z0-9]|$)`).test(hay);
}

/** Content words from a model answer that are distinctive enough to count as a giveaway. */
export function modelKeyTerms(modelAnswer: string) {
  return [...contentWords(modelAnswer)].filter((word) => word.length >= 5).slice(0, 24);
}

function exposedText(question: LeakQuestion) {
  return [question.text, ...question.options.map(({ text }) => text)].join("\n");
}

/**
 * Pairs where the source question's answer material shows up in the target's prompt/options.
 * Source = the question whose answer leaked; target = the question that gives it away.
 */
export function findAnswerLeakage(items: LeakQuestion[]): LeakPair[] {
  const pairs: LeakPair[] = [];
  for (const source of items) {
    const secrets = source.options.filter(({ isCorrect }) => isCorrect).map(({ text }) => text.trim()).filter((text) => text.length >= 4);
    const terms = modelKeyTerms(source.modelAnswer);
    for (const target of items) {
      if (target.id === source.id) continue;
      const exposed = exposedText(target);
      for (const secret of secrets) {
        if (containsPhrase(exposed, secret) && !containsPhrase(source.text, secret)) {
          pairs.push({
            sourceId: source.id, sourceNumber: source.number, sourceText: source.text,
            targetId: target.id, targetNumber: target.number, targetText: target.text,
            leaked: secret, kind: "option",
          });
        }
      }
      if (terms.length >= 2) {
        const found = terms.filter((term) => containsPhrase(exposed, term));
        if (found.length >= 2 && found.length >= Math.ceil(terms.length * 0.4)) {
          pairs.push({
            sourceId: source.id, sourceNumber: source.number, sourceText: source.text,
            targetId: target.id, targetNumber: target.number, targetText: target.text,
            leaked: found.slice(0, 6).join(", "), kind: "model_terms",
          });
        }
      }
    }
  }
  // Prefer option leaks; keep a stable, short list for the panel.
  return pairs
    .sort((a, b) => a.sourceNumber - b.sourceNumber || a.targetNumber - b.targetNumber || a.kind.localeCompare(b.kind))
    .slice(0, 40);
}

/** Examiner-owned exam: load linked questions + newest model answers, then run the pure checker. */
export async function answerLeakage(examinerId: string, examId: string): Promise<LeakageReport> {
  return database().transaction(async (tx) => {
    await ownedExam(tx, examinerId, examId);
    const rows = await tx.select({
      id: examQuestions.questionId, snapshot: examQuestions.snapshot, question: questions, position: examQuestions.position,
      sectionPosition: examSections.position,
    }).from(examQuestions)
      .innerJoin(examSections, eq(examSections.id, examQuestions.sectionId))
      .innerJoin(questions, eq(questions.id, examQuestions.questionId))
      .where(eq(examQuestions.examId, examId))
      .orderBy(asc(examSections.position), asc(examQuestions.position));

    const models = new Map<string, string>();
    for (const row of await tx.select({ qid: rubrics.questionId, modelAnswer: rubrics.modelAnswer }).from(rubrics)
      .where(and(eq(rubrics.examId, examId))).orderBy(desc(rubrics.version))) {
      if (!models.has(row.qid)) models.set(row.qid, row.modelAnswer);
    }

    const items: LeakQuestion[] = rows.map((row, index) => {
      const source = row.snapshot ?? row.question;
      return {
        id: row.id, number: index + 1, text: source.text, type: source.type,
        options: source.options.map((option) => ({ text: option.text, isCorrect: Boolean(option.isCorrect) })),
        modelAnswer: models.get(row.id) ?? "",
      };
    });
    return { pairs: findAnswerLeakage(items), questions: items.length };
  });
}
