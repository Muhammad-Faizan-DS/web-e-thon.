import { and, asc, desc, eq, inArray } from "drizzle-orm";
import type { z } from "zod";
import { answers, attempts, attemptQuestions, disputes, gradeNotices, questionCorrections, users } from "../../db/schema";
import type { correctionApply, correctionPreview } from "@/lib/contracts/corrections";
import type { AnswerResponse } from "@/lib/contracts/core";
import { audit } from "./admin";
import { database, type Tx } from "./database";
import { ApiError, fail } from "./errors";
import { ownedExam } from "./exam-lookup";
import { examSubmissions, groupPapers, mark, marksFor, objectiveMarksCents, paperRows, type Attempt, type GradeRow } from "./grading";
import { notify } from "./notifications";

/**
 * One appeal fixes everyone's marks. When an appeal shows an objective question was marked against the wrong key, the
 * examiner records the correction once; Fairmark works out what every candidate who sat the question would get under it.
 * Nothing changes until the examiner approves the list. Each approved change is a regrade like any other: the answer's
 * mark, a notice on the candidate's result, a notification and an audit entry with the reason. A correction that would
 * lower someone's mark is shown, but left for the examiner to tick on purpose.
 */
type Preview = z.infer<typeof correctionPreview>;
type Apply = z.infer<typeof correctionApply>;
type Kind = Preview["kind"];

const kindLabel: Record<Kind, string> = {
  accept_also: "another answer also accepted", replace_key: "answer key corrected", full_marks: "full marks for everyone",
};

function missingTable(error: unknown) {
  const value = error as { code?: string; cause?: { code?: string } } | null;
  return ["42P01", "42703"].includes(value?.code ?? "") || ["42P01", "42703"].includes(value?.cause?.code ?? "");
}

function choices(response: AnswerResponse) {
  return Array.isArray(response) ? response : typeof response === "string" && response ? [response] : [];
}

/** The mark this answer would get under the correction, in cents. Pure, so it is unit-tested on its own. */
export function correctedCents(row: Pick<GradeRow, "type" | "marks" | "key" | "response">, kind: Kind, options: string[],
  rule: Attempt["settings"]["multiSelectRule"]) {
  const full = row.marks * 100;
  if (kind === "full_marks") return full;
  const picked = choices(row.response);
  if (kind === "accept_also") {
    const accepted = new Set([...row.key, ...options]);
    return picked.length === 1 && accepted.has(picked[0]) ? full : objectiveMarksCents(row.key, row.response, row.marks, "all_or_nothing");
  }
  return objectiveMarksCents(options, row.response, row.marks, row.type === "single" ? "all_or_nothing" : rule);
}

/** Every objective question on the exam's submitted papers, once each, with its options and key as the papers hold them. */
async function objectiveQuestions(db: Tx, examId: string) {
  const rows = await db.select({ qid: attemptQuestions.questionId, position: attemptQuestions.position, text: attemptQuestions.text,
    type: attemptQuestions.type, marks: attemptQuestions.marks, options: attemptQuestions.options, key: attemptQuestions.answerKey })
    .from(attemptQuestions).innerJoin(attempts, eq(attempts.id, attemptQuestions.attemptId))
    .where(and(eq(attempts.examId, examId), eq(attempts.isSandbox, false), inArray(attempts.status, ["submitted", "auto_submitted", "graded"]),
      inArray(attemptQuestions.type, ["single", "multi"])))
    .orderBy(asc(attemptQuestions.position));
  const byId = new Map<string, (typeof rows)[number]>();
  for (const row of rows) if (!byId.has(row.qid)) byId.set(row.qid, row);
  return [...byId.values()].map((row) => ({ ...row, options: [...row.options].sort((a, b) => a.id.localeCompare(b.id)) }));
}

function validate(question: Awaited<ReturnType<typeof objectiveQuestions>>[number] | undefined, input: Preview) {
  if (!question) fail(404, "QUESTION_NOT_FOUND", "Choose a multiple-choice question that candidates answered in this exam.");
  const ids = new Set(question.options.map(({ id }) => id));
  if (input.options.some((option) => !ids.has(option))) fail(400, "UNKNOWN_OPTION", "Choose options from this question.");
  const options = [...new Set(input.options)];
  if (input.kind === "full_marks" && options.length) fail(400, "INVALID_CORRECTION", "Full marks for everyone takes no options.");
  if (input.kind === "accept_also") {
    if (question.type !== "single") fail(400, "INVALID_CORRECTION", "For a question with several right answers, correct the key instead.");
    if (!options.length || options.some((option) => question.key.includes(option))) fail(400, "INVALID_CORRECTION", "Choose an option that is not already right.");
  }
  if (input.kind === "replace_key") {
    if (!options.length || (question.type === "single" && options.length !== 1)) fail(400, "INVALID_CORRECTION", question.type === "single" ? "Choose the one right option." : "Choose the right options.");
    if ([...options].sort().join() === [...question.key].sort().join()) fail(400, "INVALID_CORRECTION", "That is already the key.");
  }
  return options;
}

async function proposals(tx: Tx, examId: string, input: Preview) {
  const question = (await objectiveQuestions(tx, examId)).find(({ qid }) => qid === input.questionId);
  const options = validate(question, input);
  const submissions = await examSubmissions(tx, examId);
  const papers = groupPapers(await paperRows(tx, submissions.map(({ attempt }) => attempt.id)));
  const rows = submissions.flatMap(({ attempt, candidate }) => {
    const row = papers.get(attempt.id)?.find(({ qid }) => qid === input.questionId);
    if (!row) return [];
    const current = mark(row, attempt.settings.multiSelectRule) ?? 0;
    // An answer zeroed by the examiner (e.g. after an integrity finding) is not touched by a marking correction.
    const proposed = row.zeroed ? current : correctedCents(row, input.kind, options, attempt.settings.multiSelectRule);
    const label = new Map(row.options.map(({ id, text }) => [id, text]));
    return [{ attempt, candidate, row, current, proposed, response: choices(row.response).map((id) => label.get(id) ?? id) }];
  });
  return { question: question!, options, rows };
}

/** What the examiner picks from: the exam's objective questions, open grading appeals on it, and corrections made so far. */
export async function correctionOverview(examinerId: string, examId: string) {
  return database().transaction(async (tx) => {
    const exam = await ownedExam(tx, examinerId, examId);
    const questions = await objectiveQuestions(tx, exam.id);
    const appeals = await tx.select({ id: disputes.id, subject: disputes.subject, status: disputes.status, candidate: users.name, createdAt: disputes.createdAt })
      .from(disputes).innerJoin(users, eq(users.id, disputes.candidateId))
      .where(and(eq(disputes.examId, exam.id), eq(disputes.aboutExaminer, false), inArray(disputes.status, ["open", "in_review"])))
      .orderBy(desc(disputes.createdAt));
    let history: Array<{ id: string; questionId: string; kind: Kind; options: string[]; reason: string; applied: number; raised: number; lowered: number; createdAt: Date }> = [];
    try {
      history = await tx.select({ id: questionCorrections.id, questionId: questionCorrections.questionId, kind: questionCorrections.kind,
        options: questionCorrections.options, reason: questionCorrections.reason, applied: questionCorrections.applied,
        raised: questionCorrections.raised, lowered: questionCorrections.lowered, createdAt: questionCorrections.createdAt })
        .from(questionCorrections).where(eq(questionCorrections.examId, exam.id)).orderBy(desc(questionCorrections.createdAt));
    } catch (error) {
      if (!missingTable(error)) throw error;
    }
    return { published: exam.resultsPublished,
      questions: questions.map(({ qid, position, text, type, marks, options, key }) => ({ id: qid, position, text, type, marks,
        options: options.map((option) => ({ ...option, right: key.includes(option.id) })) })),
      appeals, history };
  });
}

/** Who the correction would change, and how. Reads only. */
export async function previewCorrection(examinerId: string, examId: string, input: Preview) {
  return database().transaction(async (tx) => {
    const exam = await ownedExam(tx, examinerId, examId);
    const { question, rows } = await proposals(tx, exam.id, input);
    const candidates = rows.map(({ attempt, candidate, row, current, proposed, response }) => ({
      attemptId: attempt.id, candidate, response, current: current / 100, proposed: proposed / 100,
      change: proposed > current ? "raise" as const : proposed < current ? "lower" as const : "same" as const,
      setByHand: row.awardedCents !== null, zeroed: row.zeroed,
    }));
    return { questionId: question.qid, kind: input.kind, label: kindLabel[input.kind], marks: question.marks, candidates,
      raise: candidates.filter(({ change }) => change === "raise").length, lower: candidates.filter(({ change }) => change === "lower").length,
      same: candidates.filter(({ change }) => change === "same").length };
  });
}

/** Applies the correction to exactly the approved candidates whose mark it changes. Everyone else keeps their mark. */
export async function applyCorrection(examinerId: string, examId: string, input: Apply) {
  try {
    return await database().transaction(async (tx) => {
      const exam = await ownedExam(tx, examinerId, examId);
      const appeal = input.disputeId ? (await tx.select().from(disputes).where(eq(disputes.id, input.disputeId)).for("update"))[0] : undefined;
      if (input.disputeId && (!appeal || appeal.examId !== exam.id || appeal.aboutExaminer)) fail(404, "DISPUTE_NOT_FOUND", "Choose an appeal on this exam.");
      const { question, options, rows } = await proposals(tx, exam.id, input);
      const approved = new Set(input.attemptIds);
      const known = new Set(rows.map(({ attempt }) => attempt.id));
      if (input.attemptIds.some((attemptId) => !known.has(attemptId))) fail(400, "UNKNOWN_ATTEMPT", "Approve candidates from this question's preview.");
      const changes = rows.filter(({ attempt, current, proposed }) => approved.has(attempt.id) && proposed !== current);
      if (!changes.length) fail(409, "NOTHING_TO_CHANGE", "None of the approved candidates' marks would change.");

      const feedback = `Question corrected (${kindLabel[input.kind]}): ${input.reason}`;
      for (const { attempt, row, current, proposed } of changes) {
        await tx.select({ id: attempts.id }).from(attempts).where(eq(attempts.id, attempt.id)).for("update");
        const updated = { awardedCents: proposed, feedback, graderId: examinerId };
        await tx.insert(answers).values({ attemptId: attempt.id, questionId: row.qid, ...updated })
          .onConflictDoUpdate({ target: [answers.attemptId, answers.questionId], set: updated });
        const marks = marksFor(attempt, await paperRows(tx, [attempt.id]));
        if (marks.every((value) => value !== null)) {
          await tx.update(attempts).set({ scoreCents: marks.reduce<number>((sum, value) => sum + (value ?? 0), 0), status: "graded" }).where(eq(attempts.id, attempt.id));
        }
        if (exam.resultsPublished) await tx.insert(gradeNotices).values({ attemptId: attempt.id, questionId: row.qid });
        await audit(tx, examinerId, "answer_corrected", "attempt", attempt.id, { reason: input.reason,
          before: { questionId: row.qid, awardedCents: current }, after: { questionId: row.qid, awardedCents: proposed, kind: input.kind, options } });
      }
      const raised = changes.filter(({ current, proposed }) => proposed > current).length;
      const [correction] = await tx.insert(questionCorrections).values({ examId: exam.id, questionId: question.qid, disputeId: appeal?.id ?? null,
        kind: input.kind, options, reason: input.reason, applied: changes.length, raised, lowered: changes.length - raised, createdBy: examinerId }).returning();
      if (exam.resultsPublished) {
        await notify(tx, changes.map(({ attempt }) => attempt.candidateId), { kind: "results", title: `Mark updated · ${exam.title}`,
          body: `A question was corrected after an appeal (${kindLabel[input.kind]}). ${input.reason}`, link: "/candidate/results" });
      }
      if (appeal && input.resolveDispute) {
        const response = `Thank you. The question was corrected (${kindLabel[input.kind]}) and ${changes.length} candidate${changes.length === 1 ? "'s mark was" : "s' marks were"} updated. ${input.reason}`;
        await tx.update(disputes).set({ status: "resolved", response, handledBy: examinerId, updatedAt: new Date() }).where(eq(disputes.id, appeal.id));
        await notify(tx, [appeal.candidateId], { kind: "dispute", title: "Your dispute is resolved", body: response, link: "/candidate/disputes" });
        await audit(tx, examinerId, "dispute_resolved", "dispute", appeal.id, { reason: response, before: { status: appeal.status }, after: { status: "resolved", correctionId: correction.id } });
      }
      await audit(tx, examinerId, "question_corrected", "exam", exam.id, { reason: input.reason,
        after: { correctionId: correction.id, questionId: question.qid, kind: input.kind, options, applied: changes.length, raised } });
      return { id: correction.id, applied: changes.length, raised, lowered: changes.length - raised, skipped: input.attemptIds.length - changes.length };
    });
  } catch (error) {
    if (!(error instanceof ApiError) && missingTable(error)) fail(503, "CORRECTIONS_NOT_MIGRATED", "Question corrections need a database update. Ask the admin to run the latest migration.");
    throw error;
  }
}
