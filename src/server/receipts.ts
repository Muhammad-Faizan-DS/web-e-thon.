/**
 * Submission receipts: "exactly what counted". When an attempt closes, the server fingerprints what was submitted
 * (every question, its final answer and the saved revision it came from) with SHA-256, signs the fingerprint with
 * its own key, and keeps both. Opening the receipt later recomputes the fingerprint from the stored answers, so the
 * candidate (and their examiner) can see that nothing has changed since submission. Marks are not part of it:
 * grading adds marks and feedback beside the answers, and never changes what was submitted.
 */
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { answers, attemptQuestions, attempts, exams, gaps, receipts, users } from "../../db/schema";
import type { Actor } from "./auth";
import { database, type Tx } from "./database";
import { fail } from "./errors";
import { answered } from "./grading";

type Db = Tx | ReturnType<typeof database>;
const closed = ["submitted", "auto_submitted", "graded"];
const VERSION = 1;

function key() {
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error("AUTH_SECRET is required.");
  return secret;
}
const sign = (attemptId: string, digest: string) => createHmac("sha256", key()).update(`fairmark:receipt:v${VERSION}:${attemptId}:${digest}`).digest("hex");

const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
/** FM- and 12 Crockford base-32 characters (60 bits of the fingerprint), grouped in fours. */
export function receiptCode(digest: string) {
  let bits = BigInt("0x" + digest.slice(0, 15));
  let out = "";
  for (let i = 0; i < 12; i++) { out = CROCKFORD[Number(bits & 31n)] + out; bits >>= 5n; }
  return `FM-${out.slice(0, 4)}-${out.slice(4, 8)}-${out.slice(8)}`;
}

type Row = Awaited<ReturnType<typeof submittedRows>>[number];

/**
 * The canonical form of what was submitted, and its SHA-256. A blank answer counts as blank whatever revision cleared
 * it, so a later row created only to hold a mark (for an unanswered question) does not change the fingerprint.
 */
export function fingerprint(attemptId: string, submittedAt: Date | null, rows: Row[]) {
  const items = [...rows].sort((a, b) => a.position - b.position).map((row) => {
    const given = row.response !== null && row.response !== undefined && answered(row.response);
    return { qid: row.qid, position: row.position, type: row.type, answered: given, revision: given ? row.seq ?? 0 : 0,
      savedAt: given && row.savedAt ? row.savedAt.toISOString() : null, response: given ? row.response : null };
  });
  const canonical = JSON.stringify({ v: VERSION, attemptId, submittedAt: submittedAt?.toISOString() ?? null,
    items: items.map(({ qid, position, response, revision, savedAt }) => [qid, position, response, revision, savedAt]) });
  return { digest: createHash("sha256").update(canonical).digest("hex"), items, answered: items.filter((item) => item.answered).length, total: items.length };
}

/** Each question on the paper with the answer row the candidate's saves produced (none for an untouched question). */
async function submittedRows(db: Db, attemptId: string) {
  return db.select({ qid: attemptQuestions.questionId, position: attemptQuestions.position, type: attemptQuestions.type,
    response: answers.response, seq: answers.seq, savedAt: answers.savedAt }).from(attemptQuestions)
    .leftJoin(answers, and(eq(answers.attemptId, attemptQuestions.attemptId), eq(answers.questionId, attemptQuestions.questionId)))
    .where(eq(attemptQuestions.attemptId, attemptId)).orderBy(asc(attemptQuestions.position));
}

/** Issues the receipt for a closed, real attempt; safe to call again (the first receipt stands). */
export async function issueReceipt(db: Db, attemptId: string) {
  const [attempt] = await db.select().from(attempts).where(eq(attempts.id, attemptId));
  if (!attempt || attempt.isSandbox || !closed.includes(attempt.status)) return null;
  const print = fingerprint(attempt.id, attempt.submittedAt, await submittedRows(db, attempt.id));
  await db.insert(receipts).values({ attemptId: attempt.id, code: receiptCode(print.digest), digest: print.digest,
    signature: sign(attempt.id, print.digest), answered: print.answered, total: print.total }).onConflictDoNothing({ target: receipts.attemptId });
  const [row] = await db.select().from(receipts).where(eq(receipts.attemptId, attempt.id));
  return row;
}

/** The receipt as its candidate, the exam's examiner or an administrator sees it, with a fresh check. */
export async function attemptReceipt(actor: Actor, attemptId: string) {
  const db = database();
  const [row] = await db.select({ attempt: attempts, exam: exams.title, examinerId: exams.examinerId, candidate: users.name })
    .from(attempts).innerJoin(exams, eq(exams.id, attempts.examId)).innerJoin(users, eq(users.id, attempts.candidateId))
    .where(eq(attempts.id, attemptId));
  const allowed = row && (actor.role === "admin" || (actor.role === "candidate" && row.attempt.candidateId === actor.id)
    || (actor.role === "examiner" && row.examinerId === actor.id));
  if (!row || !allowed || row.attempt.isSandbox) fail(403, "FORBIDDEN", "This receipt is unavailable.");
  const { attempt } = row;
  if (attempt.status === "voided") fail(409, "ATTEMPT_VOIDED", "This attempt was closed for review, so it has no submission receipt.");
  if (!closed.includes(attempt.status)) fail(409, "RECEIPT_NOT_READY", "The receipt is issued when the exam is submitted.");
  // Attempts that closed on their own (time limit, sweep) get theirs the first time it is asked for.
  const receipt = (await issueReceipt(db, attempt.id))!;
  const now = fingerprint(attempt.id, attempt.submittedAt, await submittedRows(db, attempt.id));
  const signed = /^[0-9a-f]{64}$/.test(receipt.signature)
    && timingSafeEqual(Buffer.from(receipt.signature, "hex"), Buffer.from(sign(attempt.id, receipt.digest), "hex"));
  const [offline] = await db.select({ seconds: sql<number>`coalesce(sum(floor(extract(epoch from ${gaps.endedAt} - ${gaps.startedAt}))), 0)::int` })
    .from(gaps).where(eq(gaps.attemptId, attempt.id));
  const automatic = attempt.status === "auto_submitted" || attempt.submittedAt?.getTime() === attempt.deadlineAt.getTime();
  return {
    code: receipt.code, exam: row.exam, candidate: row.candidate, issuedAt: receipt.issuedAt,
    startedAt: attempt.startedAt, deadlineAt: attempt.deadlineAt, submittedAt: attempt.submittedAt,
    submittedBy: automatic ? "time_limit" as const : "candidate" as const,
    timeCreditSec: attempt.timeCreditSec, offlineSec: offline?.seconds ?? 0,
    answered: receipt.answered, total: receipt.total,
    questions: now.items.map((item) => ({ number: item.position, type: item.type, answered: item.answered, revision: item.revision, savedAt: item.savedAt })),
    fingerprint: receipt.digest,
    check: { intact: signed && now.digest === receipt.digest, signed, checkedAt: new Date() },
  };
}

/** Receipt codes for a set of attempts (for the examiner's grading screen). */
export async function receiptCodes(db: Db, attemptIds: string[]) {
  if (!attemptIds.length) return new Map<string, string>();
  const rows = await db.select({ attemptId: receipts.attemptId, code: receipts.code }).from(receipts).where(inArray(receipts.attemptId, attemptIds));
  return new Map(rows.map(({ attemptId, code }) => [attemptId, code]));
}
