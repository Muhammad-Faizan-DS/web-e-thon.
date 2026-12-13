import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { activationKeys, attempts, enrollments, users } from "../../db/schema";
import { audit } from "./admin";
import type { Actor } from "./auth";
import { database, type Tx } from "./database";
import { fail } from "./errors";
import { randomUUID } from "node:crypto";
import { activationKeyFor, displayKey, hashKey } from "./paper";
import { reattemptKey } from "./requests";
import { managedExam } from "./exam-lookup";

/** Activation keys: one personal key per enrolled candidate, re-displayable because only the hash is stored. */
/** Revokes any active key and issues a fresh per-candidate key. Returns display keys. */
export async function createKeys(tx: Tx, enrollmentIds: string[]) {
  if (!enrollmentIds.length) return [];
  await tx.update(activationKeys).set({ status: "revoked" })
    .where(and(inArray(activationKeys.enrollmentId, enrollmentIds), eq(activationKeys.status, "active")));
  const keys = enrollmentIds.map((enrollmentId) => {
    const id = randomUUID();
    return { id, enrollmentId, key: activationKeyFor(id) };
  });
  await tx.insert(activationKeys).values(keys.map(({ id, enrollmentId, key }) => ({ id, enrollmentId, hint: key.slice(-2), keyHash: hashKey(key) })));
  return keys.map(({ enrollmentId, key }) => ({ enrollmentId, key: displayKey(key) }));
}

/**
 * Every enrolled candidate's key, for the owning examiner or an administrator.
 * Re-displayable because keys are derived from the row id and AUTH_SECRET; only hashes are stored.
 */
export function listKeys(actor: Actor, examId: string) {
  return database().transaction(async (tx) => {
    await managedExam(tx, actor, examId);
    const rows = await tx.select({
      enrollmentId: enrollments.id, candidateId: users.id, name: users.name, email: users.email, isExternal: users.isExternal,
      section: users.classSection, enrollmentStatus: enrollments.status, keyId: activationKeys.id, keyHash: activationKeys.keyHash, status: activationKeys.status,
      hint: activationKeys.hint, failedTries: activationKeys.failedTries, issuedAt: activationKeys.issuedAt, usedAt: activationKeys.usedAt,
    }).from(enrollments).innerJoin(users, eq(users.id, enrollments.candidateId))
      .leftJoin(activationKeys, eq(activationKeys.enrollmentId, enrollments.id))
      .where(eq(enrollments.examId, examId)).orderBy(asc(users.name), sql`${activationKeys.issuedAt} desc nulls last`);
    const latest = new Map<string, (typeof rows)[number]>();
    for (const row of rows) if (!latest.has(row.enrollmentId)) latest.set(row.enrollmentId, row);
    return [...latest.values()].map(({ keyId, keyHash, ...row }) => {
      const plain = keyId && row.status === "active" ? [activationKeyFor(keyId), reattemptKey(keyId)].find((key) => hashKey(key) === keyHash) : undefined;
      return { ...row, status: row.status ?? "none", key: plain ? displayKey(plain) : null };
    });
  });
}

/** Revokes and reissues keys for the given enrollments (owning examiner or administrator). */
export function issueKeys(actor: Actor, examId: string, ids: string[]) {
  return database().transaction(async (tx) => {
    const exam = await managedExam(tx, actor, examId);
    if (exam.status !== "published") fail(409, "EXAM_NOT_PUBLISHED", "Publish the exam before issuing keys.");
    const eligible = await tx.select({ id: enrollments.id }).from(enrollments)
      .innerJoin(users, eq(enrollments.candidateId, users.id))
      .where(and(eq(enrollments.examId, examId), inArray(enrollments.id, ids), eq(enrollments.status, "active"),
        isNull(enrollments.cooldownUntil), eq(users.active, true)));
    if (eligible.length !== ids.length) fail(400, "INVALID_ENROLLMENT", "Select active enrollments for this exam.");
    const [started] = await tx.select({ id: attempts.id }).from(attempts).where(inArray(attempts.enrollmentId, ids)).limit(1);
    if (started) fail(409, "ATTEMPT_EXISTS", "A selected enrollment already has an attempt.");
    const keys = await createKeys(tx, ids);
    await audit(tx, actor.id, "keys_regenerated", "exam", examId, { after: { count: keys.length } });
    return keys;
  });
}
