/**
 * Double punishment prevention ("error carried forward"). When a later question uses the result of an earlier one, a
 * single slip early on can cost marks twice. The examiner links such questions; for each candidate who lost marks on
 * both, Fairmark looks for their own (wrong) number from the earlier answer reappearing in the later answer, which
 * suggests they worked correctly from their earlier result. Each case is a suggestion to consider method marks: the
 * examiner reads the working and sets the mark through the usual grade or regrade path. Nothing changes here.
 */
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { attempts, examQuestions, examSections, questionLinks, questions, rubrics, users } from "../../db/schema";
import { audit } from "./admin";
import { database, type Tx } from "./database";
import { fail } from "./errors";
import { ownedExam } from "./exam-lookup";
import { mark, paperRows } from "./grading";

const MAX_CASES = 100;
const FOLLOW_ON = /\b(hence|therefore|using your|your (?:answer|result)|using (?:the|this) (?:answer|result|value)|from (?:part|question|q)\s*\(?[a-z0-9]|(?:previous|above|earlier) (?:part|question|answer|result))\b/i;

/** The numbers written in a text, normalised (thousands separators dropped, trailing zeros ignored). */
export function numbers(text: string) {
  const found = new Set<string>();
  for (const match of text.replace(/(\d),(?=\d{3}\b)/g, "$1").matchAll(/-?\d+(?:\.\d+)?/g)) {
    const value = Number(match[0]);
    if (Number.isFinite(value)) found.add(String(value));
  }
  return found;
}

/**
 * The candidate's own numbers from the earlier answer (not in its question or model answer) that reappear in the later
 * answer, and not in the later question's own text: evidence the later working used their earlier result.
 */
export function carriedNumbers(earlier: { question: string; model: string; answer: string }, later: { question: string; answer: string }) {
  const given = new Set([...numbers(earlier.question), ...numbers(earlier.model), ...numbers(later.question)]);
  const used = numbers(later.answer);
  return [...numbers(earlier.answer)].filter((value) => !given.has(value) && used.has(value));
}

/** Later questions whose wording says they build on the question just before them. */
export function suggestedLinks(list: Array<{ id: string; number: number; text: string; type: string }>) {
  const written = list.filter(({ type }) => type === "written");
  return written.slice(1).flatMap((question, index) => FOLLOW_ON.test(question.text) ? [{ questionId: question.id, dependsOnId: written[index].id }] : []);
}

async function examQuestionList(tx: Tx, examId: string) {
  const rows = await tx.select({ id: examQuestions.questionId, snapshot: examQuestions.snapshot, text: questions.text, type: questions.type, marks: questions.marks })
    .from(examQuestions).innerJoin(examSections, eq(examSections.id, examQuestions.sectionId)).innerJoin(questions, eq(questions.id, examQuestions.questionId))
    .where(eq(examQuestions.examId, examId)).orderBy(asc(examSections.position), asc(examQuestions.position));
  return rows.map((row, index) => ({ id: row.id, number: index + 1, text: row.snapshot?.text ?? row.text, type: row.snapshot?.type ?? row.type,
    marks: row.snapshot?.marks ?? row.marks }));
}

async function links(tx: Tx, examId: string) {
  try {
    return await tx.select({ id: questionLinks.id, questionId: questionLinks.questionId, dependsOnId: questionLinks.dependsOnId })
      .from(questionLinks).where(eq(questionLinks.examId, examId)).orderBy(asc(questionLinks.createdAt));
  } catch (error) {
    const code = (error as { code?: string; cause?: { code?: string } }).code ?? (error as { cause?: { code?: string } }).cause?.code;
    if (code === "42P01") fail(503, "FOLLOW_THROUGH_NOT_MIGRATED", "Follow-on questions are not available until the database is updated.");
    throw error;
  }
}

/** Linked questions, suggested links, and every case worth considering for method marks. */
export async function followThrough(examinerId: string, examId: string) {
  return database().transaction(async (tx) => {
    const exam = await ownedExam(tx, examinerId, examId);
    const list = await examQuestionList(tx, exam.id);
    const byId = new Map(list.map((question) => [question.id, question]));
    const linked = (await links(tx, exam.id)).filter((link) => byId.has(link.questionId) && byId.has(link.dependsOnId));
    const taken = new Set(linked.map((link) => `${link.questionId}:${link.dependsOnId}`));
    const models = new Map<string, string>();
    for (const row of await tx.select({ qid: rubrics.questionId, modelAnswer: rubrics.modelAnswer }).from(rubrics)
      .where(eq(rubrics.examId, exam.id)).orderBy(desc(rubrics.version))) if (!models.has(row.qid)) models.set(row.qid, row.modelAnswer);

    const sat = linked.length ? await tx.select({ attempt: attempts, name: users.name }).from(attempts).innerJoin(users, eq(users.id, attempts.candidateId))
      .where(and(eq(attempts.examId, exam.id), eq(attempts.isSandbox, false), inArray(attempts.status, ["submitted", "auto_submitted", "graded"]))) : [];
    const rows = await paperRows(tx, sat.map(({ attempt }) => attempt.id));
    const cell = new Map(rows.map((row) => [`${row.attemptId}:${row.qid}`, row]));
    const cases = linked.flatMap((link) => {
      const earlierQ = byId.get(link.dependsOnId)!, laterQ = byId.get(link.questionId)!;
      return sat.flatMap(({ attempt, name }) => {
        const earlier = cell.get(`${attempt.id}:${link.dependsOnId}`), later = cell.get(`${attempt.id}:${link.questionId}`);
        if (!earlier || !later || earlier.zeroed || later.zeroed) return [];
        if (typeof earlier.response !== "string" || typeof later.response !== "string") return [];
        const earlierCents = mark(earlier, attempt.settings.multiSelectRule), laterCents = mark(later, attempt.settings.multiSelectRule);
        if (earlierCents === null || earlierCents >= earlier.marks * 100) return [];
        if (laterCents !== null && laterCents >= later.marks * 100) return [];
        const carried = carriedNumbers({ question: earlier.text, model: models.get(link.dependsOnId) ?? "", answer: earlier.response },
          { question: later.text, answer: later.response });
        if (!carried.length) return [];
        return [{ linkId: link.id, attemptId: attempt.id, candidate: name, carried,
          earlier: { questionId: earlierQ.id, number: earlierQ.number, question: earlier.text, answer: earlier.response, awarded: earlierCents / 100, marks: earlier.marks,
            model: models.get(link.dependsOnId) ?? null },
          later: { questionId: laterQ.id, number: laterQ.number, question: later.text, answer: later.response,
            awarded: laterCents === null ? null : laterCents / 100, marks: later.marks, feedback: later.feedback ?? null } }];
      });
    }).sort((a, b) => a.later.number - b.later.number || a.candidate.localeCompare(b.candidate));
    return {
      published: exam.resultsPublished,
      questions: list.filter(({ type }) => type === "written").map(({ id, number, text, marks }) => ({ id, number, text, marks })),
      links: linked.map((link) => ({ id: link.id, questionId: link.questionId, dependsOnId: link.dependsOnId,
        question: byId.get(link.questionId)!.number, dependsOn: byId.get(link.dependsOnId)!.number })),
      suggested: suggestedLinks(list).filter((link) => !taken.has(`${link.questionId}:${link.dependsOnId}`))
        .map((link) => ({ ...link, question: byId.get(link.questionId)!.number, dependsOn: byId.get(link.dependsOnId)!.number })),
      cases: cases.slice(0, MAX_CASES), more: Math.max(0, cases.length - MAX_CASES),
    };
  });
}

/** Records that one written question uses the result of an earlier written question in the same exam. */
export async function linkQuestions(examinerId: string, examId: string, input: { questionId: string; dependsOnId: string }) {
  return database().transaction(async (tx) => {
    const exam = await ownedExam(tx, examinerId, examId);
    const list = await examQuestionList(tx, exam.id);
    const later = list.find(({ id }) => id === input.questionId), earlier = list.find(({ id }) => id === input.dependsOnId);
    if (!later || !earlier) fail(404, "QUESTION_NOT_FOUND", "Choose two questions from this exam.");
    if (later.type !== "written" || earlier.type !== "written") fail(400, "INVALID_LINK", "Only written questions can be linked.");
    if (earlier.number >= later.number) fail(400, "INVALID_LINK", "A question can only use the result of an earlier question.");
    const existing = await links(tx, exam.id);
    if (existing.some((link) => link.questionId === later.id && link.dependsOnId === earlier.id)) fail(409, "ALREADY_LINKED", "These questions are already linked.");
    const [row] = await tx.insert(questionLinks).values({ examId: exam.id, questionId: later.id, dependsOnId: earlier.id, createdBy: examinerId }).returning();
    await audit(tx, examinerId, "questions_linked", "exam", exam.id, { after: { questionId: later.id, dependsOnId: earlier.id } });
    return { id: row.id, question: later.number, dependsOn: earlier.number };
  });
}

export async function unlinkQuestions(examinerId: string, examId: string, linkId: string) {
  return database().transaction(async (tx) => {
    const exam = await ownedExam(tx, examinerId, examId);
    const link = (await links(tx, exam.id)).find(({ id }) => id === linkId);
    if (!link) fail(404, "LINK_NOT_FOUND", "That link was not found.");
    await tx.delete(questionLinks).where(eq(questionLinks.id, link.id));
    await audit(tx, examinerId, "questions_unlinked", "exam", exam.id, { before: { questionId: link.questionId, dependsOnId: link.dependsOnId } });
    return { removed: link.id };
  });
}
