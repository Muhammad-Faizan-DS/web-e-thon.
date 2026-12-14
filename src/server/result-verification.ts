/**
 * Automated result verification: checks an exam's results before (or after) publication and lists anything to look at.
 * It reads marks, papers and the audit log; it changes nothing. Five checks:
 * - Missing marks: answered written questions with no mark, and submitted papers with no total.
 * - Calculation errors: a stored total that differs from the sum of the paper's marks, or a mark outside 0..question marks.
 * - Paper totals: papers whose questions add up to a different total than the exam's stated total marks.
 * - Unusual changes: one mark changed by half the question or more, changed three or more times, or lowered after
 *   results were published.
 * - Not sat: enrolled candidates with no submitted paper after the window closed (for information).
 */
import { and, asc, eq, inArray } from "drizzle-orm";
import { attempts, auditLog, enrollments, users } from "../../db/schema";
import { database } from "./database";
import { ownedExam } from "./exam-lookup";
import { answered, examSubmissions, groupPapers, marksFor, paperRows } from "./grading";

export type CheckId = "missing_marks" | "calculation" | "paper_totals" | "unusual_changes" | "not_sat";
export type Finding = { attemptId: string | null; candidate: string; detail: string };
export type Check = { id: CheckId; label: string; level: "problem" | "warning" | "info"; findings: Finding[] };

/** A recorded mark change on one answer, in cents (null when it had no mark before). */
export type Change = { attemptId: string; questionId: string; at: Date; before: number | null; after: number; action: string };

const BIG_CHANGE = 0.5;
const MANY_CHANGES = 3;

/** Unusual mark changes: big jumps, answers changed many times, and marks lowered after publication. */
export function unusualChanges(changes: Change[], marks: Map<string, number>, publishedAt: Date | null) {
  const byAnswer = new Map<string, Change[]>();
  for (const change of [...changes].sort((a, b) => a.at.getTime() - b.at.getTime())) {
    const key = `${change.attemptId}:${change.questionId}`;
    byAnswer.set(key, [...(byAnswer.get(key) ?? []), change]);
  }
  const found: Array<{ attemptId: string; questionId: string; reason: "big_change" | "many_changes" | "lowered_after_publication"; detail: string }> = [];
  for (const list of byAnswer.values()) {
    const { attemptId, questionId } = list[0];
    const full = (marks.get(questionId) ?? 0) * 100;
    const fmt = (cents: number | null) => cents === null ? "no mark" : String(cents / 100);
    const big = list.find((change) => change.before !== null && full > 0 && Math.abs(change.after - change.before) >= full * BIG_CHANGE);
    if (big) found.push({ attemptId, questionId, reason: "big_change", detail: `changed from ${fmt(big.before)} to ${fmt(big.after)}` });
    const marked = list.filter((change) => change.before !== null);
    if (marked.length >= MANY_CHANGES) found.push({ attemptId, questionId, reason: "many_changes", detail: `changed ${marked.length} times after the first mark` });
    const lowered = publishedAt && list.find((change) => change.at > publishedAt && change.before !== null && change.after < change.before);
    if (lowered) found.push({ attemptId, questionId, reason: "lowered_after_publication",
      detail: `lowered from ${fmt(lowered.before)} to ${fmt(lowered.after)} after results were published` });
  }
  return found;
}

function centsOf(value: unknown) {
  if (!value || typeof value !== "object") return null;
  const record = value as { marks?: unknown; awardedCents?: unknown };
  const cents = record.awardedCents ?? record.marks;
  return typeof cents === "number" ? cents : null;
}

export async function verifyResults(examinerId: string, examId: string) {
  return database().transaction(async (tx) => {
    const exam = await ownedExam(tx, examinerId, examId);
    const submissions = await examSubmissions(tx, exam.id);
    const papers = groupPapers(await paperRows(tx, submissions.map(({ attempt }) => attempt.id)));
    const name = new Map(submissions.map(({ attempt, candidate }) => [attempt.id, candidate]));
    const missing: Finding[] = [], calculation: Finding[] = [], totals: Finding[] = [];
    const questionMarks = new Map<string, number>();
    const numbers = new Map<string, number>();
    for (const { attempt, candidate } of submissions) {
      const paper = papers.get(attempt.id) ?? [];
      for (const row of paper) { questionMarks.set(row.qid, row.marks); numbers.set(`${attempt.id}:${row.qid}`, row.position); }
      const unmarked = paper.filter((row) => row.type === "written" && answered(row.response) && !row.zeroed && row.awardedCents === null);
      if (unmarked.length) missing.push({ attemptId: attempt.id, candidate, detail: `Q${unmarked.map((row) => row.position).join(", Q")} not marked yet` });
      else if (attempt.scoreCents === null) missing.push({ attemptId: attempt.id, candidate, detail: "every answer is marked but the paper has no total" });
      for (const row of paper) {
        if (row.awardedCents !== null && (row.awardedCents < 0 || row.awardedCents > row.marks * 100)) {
          calculation.push({ attemptId: attempt.id, candidate, detail: `Q${row.position} has ${row.awardedCents / 100} marks of ${row.marks}` });
        }
      }
      const marks = marksFor(attempt, paper);
      if (attempt.scoreCents !== null && marks.every((value) => value !== null)) {
        const sum = marks.reduce<number>((total, value) => total + (value ?? 0), 0);
        if (sum !== attempt.scoreCents) calculation.push({ attemptId: attempt.id, candidate,
          detail: `total shows ${attempt.scoreCents / 100} but the marks add up to ${sum / 100}` });
      }
      const paperTotal = paper.reduce((total, row) => total + row.marks, 0);
      if (paper.length && paperTotal !== exam.totalMarks) totals.push({ attemptId: attempt.id, candidate,
        detail: `paper adds up to ${paperTotal} marks; the exam says ${exam.totalMarks}` });
    }

    const ids = submissions.map(({ attempt }) => attempt.id);
    const log = ids.length ? await tx.select({ attemptId: auditLog.entityId, at: auditLog.at, action: auditLog.action, before: auditLog.before, after: auditLog.after })
      .from(auditLog).where(and(eq(auditLog.entity, "attempt"), inArray(auditLog.entityId, ids),
        inArray(auditLog.action, ["answer_graded", "answer_regraded", "answer_corrected"]))).orderBy(asc(auditLog.at)) : [];
    const changes: Change[] = log.flatMap((entry) => {
      const after = centsOf(entry.after);
      const questionId = (entry.after as { questionId?: string } | null)?.questionId;
      return after === null || !questionId ? [] : [{ attemptId: entry.attemptId, questionId, at: entry.at, before: centsOf(entry.before), after, action: entry.action }];
    });
    const [published] = exam.resultsPublished ? await tx.select({ at: auditLog.at }).from(auditLog)
      .where(and(eq(auditLog.entityId, exam.id), eq(auditLog.action, "results_published"))).orderBy(asc(auditLog.at)).limit(1) : [];
    const unusual = unusualChanges(changes, questionMarks, exam.resultsPublished ? published?.at ?? new Date(0) : null).map((item) => ({
      attemptId: item.attemptId, candidate: name.get(item.attemptId) ?? "Candidate",
      detail: `Q${numbers.get(`${item.attemptId}:${item.questionId}`) ?? "?"} ${item.detail}` }));

    const notSat: Finding[] = [];
    if (exam.endsAt <= new Date()) {
      const sat = new Set(submissions.map(({ attempt }) => attempt.candidateId));
      const others = await tx.select({ attempt: attempts.status, candidateId: enrollments.candidateId, name: users.name }).from(enrollments)
        .innerJoin(users, eq(users.id, enrollments.candidateId))
        .leftJoin(attempts, and(eq(attempts.enrollmentId, enrollments.id), eq(attempts.isSandbox, false)))
        .where(eq(enrollments.examId, exam.id));
      const seen = new Set<string>();
      for (const row of others) {
        if (sat.has(row.candidateId) || seen.has(row.candidateId)) continue;
        seen.add(row.candidateId);
        notSat.push({ attemptId: null, candidate: row.name, detail: row.attempt === "voided" ? "paper voided" : row.attempt ? `paper ${row.attempt.replace("_", " ")}` : "did not start" });
      }
    }

    const checks: Check[] = [
      { id: "missing_marks", label: "Missing marks", level: "problem", findings: missing },
      { id: "calculation", label: "Calculation errors", level: "problem", findings: calculation },
      { id: "paper_totals", label: "Paper totals", level: "warning", findings: totals },
      { id: "unusual_changes", label: "Unusual mark changes", level: "warning", findings: unusual },
      { id: "not_sat", label: "Enrolled but no submitted paper", level: "info", findings: notSat },
    ];
    return { published: exam.resultsPublished, papers: submissions.length, checks,
      problems: missing.length + calculation.length, warnings: totals.length + unusual.length };
  });
}
