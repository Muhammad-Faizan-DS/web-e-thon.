import { hash } from "bcryptjs";
import { and, asc, eq, inArray, notExists, sql } from "drizzle-orm";
import { activationKeys, attempts, enrollments, exams, users } from "../../db/schema";
import { type enrollmentInput } from "@/lib/contracts/core";
import { type z } from "zod";
import { accountOrigin, readOrgSettings, temporaryPassword } from "./accounts";
import { audit, knownEmails } from "./admin";
import { activeAdminIds, notify } from "./notifications";
import { database } from "./database";
import { fail } from "./errors";
import { ownedExam } from "./exam-lookup";
import { createKeys } from "./keys";

/** Inviting candidates to an exam (by account, email or class section) and removing them. */
/** Most candidates one invite can add (a few whole sections). */
export const INVITE_LIMIT = 500;

/**
 * Pre-registered candidates an examiner can invite to their exam: every active candidate account with its class
 * section and whether it is already invited, plus a per-section count for "invite the whole section".
 */
export function listRoster(examinerId: string, examId: string) {
  return database().transaction(async (tx) => {
    await ownedExam(tx, examinerId, examId);
    const rows = await tx.select({ id: users.id, name: users.name, email: users.email, section: users.classSection,
      isExternal: users.isExternal, enrollmentStatus: enrollments.status }).from(users)
      .leftJoin(enrollments, and(eq(enrollments.candidateId, users.id), eq(enrollments.examId, examId)))
      .where(and(eq(users.role, "candidate"), eq(users.active, true)))
      .orderBy(sql`${users.classSection} asc nulls last`, asc(users.name)).limit(2_000);
    const sections = new Map<string, { name: string; total: number; invited: number }>();
    for (const row of rows) {
      if (!row.section) continue;
      const entry = sections.get(row.section) ?? { name: row.section, total: 0, invited: 0 };
      entry.total += 1;
      if (row.enrollmentStatus) entry.invited += 1;
      sections.set(row.section, entry);
    }
    return { sections: [...sections.values()], people: rows.map((row) => ({ ...row, invited: row.enrollmentStatus !== null })) };
  });
}

/**
 * Invites (enrols) candidates by id, by email (PRD §24.2) or by whole class section. An unknown email creates a candidate
 * account (external only when explicitly invited) and returns its one-time temporary password; nothing is emailed.
 * A section adds every active candidate in it who is not invited yet, so re-inviting a section only adds newcomers
 * and never resets anyone's accommodations. Invited candidates get an in-app notification and a personal key.
 */
export async function enrollCandidates(examinerId: string, examId: string, { candidates: picks, sections }: z.infer<typeof enrollmentInput>,
  actorId = examinerId) {
  const settings = await readOrgSettings();
  const emails = picks.flatMap((pick) => "email" in pick ? [pick.email] : []);
  const known = await knownEmails(emails);
  const prepared = new Map(await Promise.all(emails.filter((email) => !known.has(email)).map(async (email) => {
    const password = temporaryPassword();
    return [email, { password, passwordHash: await hash(password, 10) }] as const;
  })));
  return database().transaction(async (tx) => {
    const exam = await ownedExam(tx, examinerId, examId);
    if (exam.status !== "published") fail(409, "EXAM_NOT_PUBLISHED", "Publish the exam before enrolling candidates.");
    const created = new Map<string, string>();
    const resolved = [];
    for (const pick of picks) {
      if (!("email" in pick)) { resolved.push(pick); continue; }
      const { email, name, external, ...rest } = pick;
      let [user] = await tx.select({ id: users.id }).from(users).where(sql`lower(${users.email}) = ${email}`);
      if (!user) {
        const fresh = prepared.get(email);
        if (!fresh) fail(409, "ACCOUNT_CHANGED", "An account was created for this email meanwhile. Try again.");
        const { isExternal } = accountOrigin(email, external, settings);
        [user] = await tx.insert(users).values({ email, name: name ?? email.split("@")[0], role: "candidate", isExternal,
          passwordHash: fresh.passwordHash }).returning({ id: users.id });
        await audit(tx, actorId, isExternal ? "external_user_invited" : "candidate_account_created", "user", user.id,
          { after: { role: "candidate", isExternal, examId } });
        created.set(user.id, fresh.password);
      }
      resolved.push({ candidateId: user.id, ...rest });
    }
    if (new Set(resolved.map(({ candidateId }) => candidateId)).size !== resolved.length) fail(400, "DUPLICATE_CANDIDATE", "Use each candidate once.");
    if (sections.length) {
      const names = sections.map(({ section }) => section);
      const inSection = and(inArray(users.classSection, names), eq(users.role, "candidate"), eq(users.active, true));
      const sizes = await tx.select({ section: users.classSection, total: sql<number>`count(*)::int` }).from(users).where(inSection).groupBy(users.classSection);
      const missing = names.find((name) => !sizes.some((size) => size.section === name));
      if (missing) fail(400, "UNKNOWN_SECTION", `No active candidates are in section ${missing}.`);
      const members = await tx.select({ id: users.id, section: users.classSection }).from(users).where(and(inSection,
        notExists(tx.select({ id: enrollments.id }).from(enrollments).where(and(eq(enrollments.examId, examId), eq(enrollments.candidateId, users.id))))));
      const picked = new Set(resolved.map(({ candidateId }) => candidateId));
      for (const member of members) {
        if (picked.has(member.id)) continue;
        const { timeMultiplier, allowPaste } = sections.find(({ section }) => section === member.section)!;
        resolved.push({ candidateId: member.id, timeMultiplier, allowPaste });
        picked.add(member.id);
      }
      if (!resolved.length) fail(409, "ALREADY_INVITED", "Everyone in the selected sections is already invited.");
    }
    if (resolved.length > INVITE_LIMIT) fail(400, "INVITE_LIMIT", `Invite up to ${INVITE_LIMIT} candidates at a time.`);
    const candidates = await tx.select({ id: users.id, email: users.email, isExternal: users.isExternal }).from(users)
      .where(and(inArray(users.id, resolved.map((pick) => pick.candidateId)), eq(users.role, "candidate"), eq(users.active, true)));
    if (candidates.length !== resolved.length) fail(400, "INVALID_CANDIDATE", "Select active candidate accounts.");
    const current = await tx.select({ candidateId: enrollments.candidateId }).from(attempts)
      .innerJoin(enrollments, eq(attempts.enrollmentId, enrollments.id)).where(eq(enrollments.examId, examId));
    const started = new Set(current.map(({ candidateId }) => candidateId));
    if (resolved.some(({ candidateId }) => started.has(candidateId))) fail(409, "ATTEMPT_EXISTS", "A selected candidate has already started.");
    const rows = await tx.insert(enrollments).values(resolved.map((pick) => ({ ...pick, examId }))).onConflictDoUpdate({
      target: [enrollments.examId, enrollments.candidateId],
      set: { timeMultiplier: sql`excluded.time_multiplier`, allowPaste: sql`excluded.allow_paste` },
    }).returning();
    // Every enrolled candidate gets their own key automatically; it also seeds their paper (paperSeed).
    const keyed = await tx.select({ enrollmentId: activationKeys.enrollmentId }).from(activationKeys)
      .where(and(inArray(activationKeys.enrollmentId, rows.map(({ id }) => id)), eq(activationKeys.status, "active")));
    const needKey = rows.filter((row) => row.status === "active" && !row.cooldownUntil && !keyed.some((item) => item.enrollmentId === row.id))
      .map(({ id }) => id);
    const issued = new Map((await createKeys(tx, needKey)).map(({ enrollmentId, key }) => [enrollmentId, key]));
    await audit(tx, actorId, "candidates_enrolled", "exam", examId, { after: { enrollments: rows.length, keysIssued: issued.size,
      ...(sections.length ? { sections: sections.map(({ section }) => section) } : {}) } });
    const opens = `Opens ${exam.startsAt.toISOString().slice(0, 16).replace("T", " ")} UTC.`;
    await notify(tx, rows.map(({ candidateId }) => candidateId), { kind: "enrolment", title: `You're invited to ${exam.title}`,
      body: exam.examType === "practice" ? `${opens} It's a practice exam, so no key is needed.` : `${opens} Your examiner will give you your personal activation key.`,
      link: "/candidate" });
    return rows.map((row) => {
      const person = candidates.find(({ id }) => id === row.candidateId)!;
      return { ...row, email: person.email, isExternal: person.isExternal, temporaryPassword: created.get(row.candidateId) ?? null,
        key: issued.get(row.id) ?? null };
    });
  });
}

/**
 * Removes a candidate from an exam with a recorded reason (examiner of the exam, or an administrator).
 * Not allowed once the candidate has an attempt: evidence and answers are kept, so use integrity review instead.
 */
export function removeEnrollment(actor: { id: string; role: string }, examId: string, enrollmentId: string, reason: string) {
  return database().transaction(async (tx) => {
    const [exam] = await tx.select().from(exams).where(eq(exams.id, examId)).for("update");
    if (!exam || (actor.role === "examiner" && exam.examinerId !== actor.id)) fail(403, "FORBIDDEN", "This exam is unavailable.");
    const [row] = await tx.select({ id: enrollments.id, candidateId: enrollments.candidateId, name: users.name }).from(enrollments)
      .innerJoin(users, eq(users.id, enrollments.candidateId)).where(and(eq(enrollments.id, enrollmentId), eq(enrollments.examId, examId))).for("update", { of: enrollments });
    if (!row) fail(404, "ENROLLMENT_NOT_FOUND", "This candidate is not enrolled in the exam.");
    const [started] = await tx.select({ id: attempts.id }).from(attempts).where(eq(attempts.enrollmentId, enrollmentId)).limit(1);
    if (started) fail(409, "ATTEMPT_EXISTS", "This candidate has already started. Keep the record and use integrity review instead.");
    await tx.delete(activationKeys).where(eq(activationKeys.enrollmentId, enrollmentId));
    await tx.delete(enrollments).where(eq(enrollments.id, enrollmentId));
    await audit(tx, actor.id, "candidate_removed", "exam", examId, { reason, before: { enrollmentId, candidateId: row.candidateId, name: row.name } });
    await notify(tx, [row.candidateId], { kind: "enrolment", title: `You were removed from ${exam.title}`, body: reason, link: "/candidate" });
    if (actor.role === "examiner") await notify(tx, await activeAdminIds(tx), { kind: "enrolment",
      title: `Examiner removed ${row.name} from ${exam.title}`, body: reason, link: "/admin/audit" });
    return { removed: enrollmentId };
  });
}
