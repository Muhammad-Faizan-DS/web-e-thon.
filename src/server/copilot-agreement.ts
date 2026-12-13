/**
 * AI marking agreement (PRD §24.12): how the examiner's decisions compare with the grading copilot's suggestions on one
 * exam. Counts only, always with their denominator. Live AI and demo replay are kept apart, because a recorded replay
 * says nothing about the model. The suggestion stays visible next to the final award after a human edit.
 *
 * Per answer the latest decided suggestion counts: approved (unchanged or edited) or parked as Needs review (a referral).
 * An answer whose latest suggestion is still a draft is pending. These figures describe agreement with this examiner on
 * this exam, not accuracy: a matched wrong award still counts as agreement.
 */
import { and, desc, eq } from "drizzle-orm";
import { answers, attemptQuestions, attempts, gradeSuggestions, users, type SuggestedCriterion } from "../../db/schema";
import { database } from "./database";
import { ApiError } from "./errors";
import { ownedExam } from "./exam-lookup";

type Source = "live_ai" | "demo_replay";
export type AgreementInput = {
  id: string; attemptId: string; questionId: string; candidate: string; position: number; question: string; source: Source; model: string | null;
  status: "draft" | "needs_review" | "approved"; flags: string[]; criteria: SuggestedCriterion[]; final: Array<{ criterionId: string; points: number }> | null;
  reviewNote: string | null; decider: string | null; createdAt: Date; decidedAt: Date | null; currentCents: number | null;
};

const cents = (value: number) => Math.round(value * 100);
const points = (value: number) => value / 100;
/** Enough decisions to describe a pattern; fewer are shown with a warning. */
export const SMALL_SAMPLE = 10;

export function summarize(rows: AgreementInput[]) {
  // Latest suggestion per answer, preferring a decided one.
  const byAnswer = new Map<string, AgreementInput[]>();
  for (const row of rows) byAnswer.set(`${row.attemptId}:${row.questionId}`, [...byAnswer.get(`${row.attemptId}:${row.questionId}`) ?? [], row]);
  const latest = [...byAnswer.values()].map((list) => {
    const sorted = [...list].sort((a, b) => (b.decidedAt ?? b.createdAt).getTime() - (a.decidedAt ?? a.createdAt).getTime());
    return sorted.find((row) => row.status !== "draft") ?? sorted[0];
  });
  const decided = latest.filter((row) => row.status === "approved" && row.final);
  const criteria = new Map<string, { criterionId: string; label: string; max: number; decisions: number; changed: number; absCents: number }>();
  const answersOut = decided.map((row) => {
    const suggested = row.criteria.reduce((sum, criterion) => sum + cents(criterion.points), 0);
    const final = row.final!.reduce((sum, criterion) => sum + cents(criterion.points), 0);
    const changed: string[] = [];
    for (const criterion of row.criteria) {
      const decision = row.final!.find((item) => item.criterionId === criterion.criterionId);
      const delta = decision ? cents(decision.points) - cents(criterion.points) : 0;
      const entry = criteria.get(criterion.criterionId) ?? { criterionId: criterion.criterionId, label: criterion.label, max: criterion.max, decisions: 0, changed: 0, absCents: 0 };
      entry.decisions++;
      if (delta) { entry.changed++; changed.push(criterion.criterionId); }
      entry.absCents += Math.abs(delta);
      criteria.set(criterion.criterionId, entry);
    }
    return { suggestionId: row.id, attemptId: row.attemptId, questionId: row.questionId, candidate: row.candidate, position: row.position,
      question: row.question, model: row.model, suggested: points(suggested), final: points(final), difference: points(final - suggested),
      changedCriteria: changed, criteria: row.criteria.map((criterion) => ({ criterionId: criterion.criterionId, label: criterion.label, max: criterion.max,
        suggested: criterion.points, final: row.final!.find((item) => item.criterionId === criterion.criterionId)?.points ?? null, reason: criterion.reason })),
      decider: row.decider, decidedAt: row.decidedAt,
      /** The mark now, when it differs from the approved total (changed by hand or regraded later). */
      currentMark: row.currentCents !== null && row.currentCents !== final ? points(row.currentCents) : null };
  });
  const differences = answersOut.map((row) => cents(row.difference));
  // Half a cent rounds away from zero, so +x and -x average to the same size.
  const round = (value: number) => Math.sign(value) * Math.round(Math.abs(value));
  const mean = (values: number[]) => values.length ? round(values.reduce((sum, value) => sum + value, 0) / values.length) / 100 : null;
  const referrals = latest.filter((row) => row.status === "needs_review");
  return {
    answers: latest.length,
    decided: decided.length,
    unchanged: differences.length - answersOut.filter((row) => row.changedCriteria.length).length,
    edited: answersOut.filter((row) => row.changedCriteria.length).length,
    raised: differences.filter((value) => value > 0).length,
    lowered: differences.filter((value) => value < 0).length,
    sameTotalDifferentCriteria: answersOut.filter((row) => row.changedCriteria.length && row.difference === 0).length,
    meanAbsoluteDifference: mean(differences.map(Math.abs)),
    meanSignedDifference: mean(differences),
    referrals: referrals.length,
    referralNotes: referrals.map((row) => ({ candidate: row.candidate, position: row.position, note: row.reviewNote ?? "" })),
    flaggedAtCreation: latest.filter((row) => row.flags.length).length,
    pending: latest.filter((row) => row.status === "draft").length,
    changedLater: answersOut.filter((row) => row.currentMark !== null).length,
    smallSample: decided.length < SMALL_SAMPLE,
    criteria: [...criteria.values()].map(({ absCents, ...entry }) => ({ ...entry, meanAbsoluteDifference: entry.decisions ? Math.round(absCents / entry.decisions) / 100 : null }))
      .sort((a, b) => a.criterionId.localeCompare(b.criterionId, undefined, { numeric: true })),
    rows: answersOut.sort((a, b) => a.position - b.position || a.candidate.localeCompare(b.candidate)),
  };
}

function missingTable(error: unknown) {
  const value = error as { code?: string; cause?: { code?: string } } | null;
  return value?.code === "42P01" || value?.cause?.code === "42P01";
}

export async function copilotAgreement(examinerId: string, examId: string) {
  try {
    return await database().transaction(async (tx) => {
      const exam = await ownedExam(tx, examinerId, examId);
      const decider = users;
      const rows = await tx.select({ suggestion: gradeSuggestions, candidate: users.name, position: attemptQuestions.position, question: attemptQuestions.text,
        currentCents: answers.awardedCents }).from(gradeSuggestions)
        .innerJoin(attempts, eq(attempts.id, gradeSuggestions.attemptId))
        .innerJoin(users, eq(users.id, attempts.candidateId))
        .innerJoin(attemptQuestions, and(eq(attemptQuestions.attemptId, gradeSuggestions.attemptId), eq(attemptQuestions.questionId, gradeSuggestions.questionId)))
        .leftJoin(answers, and(eq(answers.attemptId, gradeSuggestions.attemptId), eq(answers.questionId, gradeSuggestions.questionId)))
        .where(and(eq(attempts.examId, exam.id), eq(attempts.isSandbox, false))).orderBy(desc(gradeSuggestions.createdAt));
      const deciders = new Map((await tx.select({ id: decider.id, name: decider.name }).from(decider)
        .where(eq(decider.id, exam.examinerId))).map((row) => [row.id, row.name]));
      const input = (source: Source): AgreementInput[] => rows.filter((row) => row.suggestion.source === source).map(({ suggestion, ...row }) => ({
        id: suggestion.id, attemptId: suggestion.attemptId, questionId: suggestion.questionId, candidate: row.candidate, position: row.position,
        question: row.question, source: suggestion.source, model: suggestion.model, status: suggestion.status, flags: suggestion.flags,
        criteria: suggestion.criteria, final: suggestion.final, reviewNote: suggestion.reviewNote, createdAt: suggestion.createdAt,
        decidedAt: suggestion.decidedAt, decider: suggestion.decidedBy ? deciders.get(suggestion.decidedBy) ?? "Examiner" : null, currentCents: row.currentCents }));
      return { ready: true, live: summarize(input("live_ai")), demo: summarize(input("demo_replay")) };
    });
  } catch (error) {
    if (!(error instanceof ApiError) && missingTable(error)) return { ready: false, live: summarize([]), demo: summarize([]) };
    throw error;
  }
}
