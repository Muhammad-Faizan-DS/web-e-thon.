/**
 * Examiner consistency (#15): signals when marks given early in the grading order look different from marks
 * given later on the same written question. Suggestion only — no mark changes. Reuses audit timestamps.
 */
import { and, asc, eq, inArray } from "drizzle-orm";
import { auditLog } from "../../db/schema";
import { database } from "./database";
import { ownedExam } from "./exam-lookup";
import { examSubmissions, groupPapers, paperRows } from "./grading";

/** A late-vs-early mean gap of at least this share of the question's marks is worth a look. */
export const DRIFT = 0.25;
const MIN_MARKS = 4;

export type GradedMark = { awarded: number; at: number };
export type Drift = { earlyMean: number; lateMean: number; gap: number; earlyCount: number; lateCount: number };

/** Split graded marks by time into early/late halves; report when the means drift. */
export function earlyLateDrift(marks: GradedMark[], questionMarks: number): Drift | null {
  if (marks.length < MIN_MARKS || questionMarks <= 0) return null;
  const ordered = [...marks].sort((a, b) => a.at - b.at);
  const mid = Math.floor(ordered.length / 2);
  const early = ordered.slice(0, mid);
  const late = ordered.slice(mid);
  if (!early.length || !late.length) return null;
  const mean = (rows: GradedMark[]) => rows.reduce((sum, row) => sum + row.awarded, 0) / rows.length;
  const earlyMean = mean(early);
  const lateMean = mean(late);
  const gap = Math.abs(lateMean - earlyMean);
  if (gap < questionMarks * DRIFT) return null;
  return { earlyMean, lateMean, gap, earlyCount: early.length, lateCount: late.length };
}

export type ConsistencyQuestion = {
  questionId: string;
  number: number;
  text: string;
  marks: number;
  drift: Drift;
  sample: Array<{ candidate: string; awarded: number; at: string }>;
};

export type ConsistencyReport = { questions: ConsistencyQuestion[]; gradedAnswers: number };

/** Owner-only: written questions where early marks and late marks diverge clearly. */
export async function gradingConsistency(examinerId: string, examId: string): Promise<ConsistencyReport> {
  return database().transaction(async (tx) => {
    await ownedExam(tx, examinerId, examId);
    const submissions = await examSubmissions(tx, examId);
    const attemptIds = submissions.map(({ attempt }) => attempt.id);
    const papers = groupPapers(await paperRows(tx, attemptIds));
    const name = new Map(submissions.map(({ attempt, candidate }) => [attempt.id, candidate]));

    const audits = attemptIds.length
      ? await tx.select({
        attemptId: auditLog.entityId, at: auditLog.at, after: auditLog.after,
      }).from(auditLog).where(and(
        eq(auditLog.entity, "attempt"),
        inArray(auditLog.entityId, attemptIds),
        inArray(auditLog.action, ["answer_graded", "answer_regraded"]),
      )).orderBy(asc(auditLog.at))
      : [];

    type Cell = { attemptId: string; awarded: number; at: number; candidate: string };
    const byQuestion = new Map<string, { number: number; text: string; marks: number; cells: Cell[] }>();
    for (const { attempt } of submissions) {
      for (const row of papers.get(attempt.id) ?? []) {
        if (row.type !== "written" || row.awardedCents === null) continue;
        const bucket = byQuestion.get(row.qid) ?? { number: row.position, text: row.text, marks: row.marks, cells: [] };
        const graded = audits.filter((entry) => entry.attemptId === attempt.id &&
          entry.after && typeof entry.after === "object" && (entry.after as { questionId?: string }).questionId === row.qid);
        const at = graded.at(-1)?.at.getTime() ?? attempt.submittedAt?.getTime() ?? 0;
        bucket.cells.push({ attemptId: attempt.id, awarded: row.awardedCents / 100, at, candidate: name.get(attempt.id) ?? "Candidate" });
        byQuestion.set(row.qid, bucket);
      }
    }

    const questions: ConsistencyQuestion[] = [];
    let gradedAnswers = 0;
    for (const [questionId, bucket] of byQuestion) {
      gradedAnswers += bucket.cells.length;
      const drift = earlyLateDrift(bucket.cells.map(({ awarded, at }) => ({ awarded, at })), bucket.marks);
      if (!drift) continue;
      const ordered = [...bucket.cells].sort((a, b) => a.at - b.at);
      const ends = [...ordered.slice(0, 2), ...ordered.slice(-2)];
      const seen = new Set<string>();
      const sample = ends.filter((row) => {
        if (seen.has(row.attemptId)) return false;
        seen.add(row.attemptId);
        return true;
      }).map((row) => ({ candidate: row.candidate, awarded: row.awarded, at: new Date(row.at).toISOString() }));
      questions.push({ questionId, number: bucket.number, text: bucket.text, marks: bucket.marks, drift, sample });
    }
    return { questions: questions.sort((a, b) => b.drift.gap - a.drift.gap).slice(0, 20), gradedAnswers };
  });
}
