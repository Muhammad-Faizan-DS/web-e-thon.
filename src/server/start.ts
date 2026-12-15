import { and, asc, desc, eq, gte, sql } from "drizzle-orm";
import { activationKeys, attempts, attemptQuestions, auditLog, courses, enrollments, exams, reattemptRequests } from "../../db/schema";
import { type beginInput, type ExamSettings, type startInput } from "@/lib/contracts/core";
import { CAMERA_GATE_TTL_MS, type cameraGateInput } from "@/lib/contracts/operations";
import { type z } from "zod";
import { audit } from "./admin";
import { type Actor } from "./auth";
import { database, type Tx } from "./database";
import { fail } from "./errors";
import { examPool, paperSections } from "./exam-lookup";
import { checkPaper, drawPaper, hashKey, keyMatches, newSessionId, paperSeed, reattemptIssues } from "./paper";
import { reattemptKey, recentAttemptCondition } from "./requests";
import { assertJpegFrame, expiredBy } from "./integrity";

/** Attempt settings may carry start-gate fields until the rules screen is acknowledged (no migration). */
export type AttemptSettings = ExamSettings & { awaitingRules?: boolean; activationKeyId?: string };

export function requireDesktop(deviceCheck: boolean, headers: Headers) {
  if (!deviceCheck || headers.get("sec-ch-ua-mobile") === "?1" ||
      /android|mobile|iphone|ipad|ipod|windows phone/i.test(headers.get("user-agent") ?? "")) {
    fail(403, "DESKTOP_REQUIRED", "Use a desktop or laptop computer to take this exam.");
  }
}

export function deadline(startedAt: Date, endsAt: Date, durationMin: number, multiplier: number) {
  return new Date(Math.min(endsAt.getTime(), startedAt.getTime() + Math.round(durationMin * multiplier * 60_000)));
}

/** True while the candidate still has the rules screen open: clock and activation key have not started. */
export function rulesPending(settings: ExamSettings) {
  return Boolean((settings as AttemptSettings).awaitingRules);
}

/** SQL fragment: attempt settings still mark the rules screen as open. */
export const awaitingRulesSql = sql`coalesce((${attempts.settings}->>'awaitingRules')::boolean, false)`;

/**
 * Hold deadline sweeps only for practice sittings still on the rules screen.
 * Real exams use the exam window end as the placeholder deadline, so leaving the rules tab
 * must not block publish forever once that window ends.
 */
export const holdRulesAwaitingExpirySql = sql`(${awaitingRulesSql}) and exists (
  select 1 from exams where exams.id = ${attempts.examId} and exams.exam_type = 'practice'
)`;

export async function candidateExams(candidateId: string) {
  const now = new Date();
  const db = database();
  // Close this candidate's expired sittings before listing so "Resume" never appears for a dead clock.
  await db.update(attempts).set({ status: "auto_submitted", submittedAt: attempts.deadlineAt }).where(and(
    eq(attempts.candidateId, candidateId), eq(attempts.status, "in_progress"), eq(attempts.isSandbox, false),
    sql`not (${holdRulesAwaitingExpirySql})`, expiredBy(now),
  ));
  const rows = await db.select({
    id: exams.id, title: exams.title, examType: exams.examType, instructions: exams.instructions, startsAt: exams.startsAt, endsAt: exams.endsAt,
    durationMin: exams.durationMin, timeMultiplier: enrollments.timeMultiplier, accessStatus: enrollments.status,
    allowPaste: enrollments.allowPaste, cameraCheck: exams.settings,
    cameraException: enrollments.cameraException,
    attemptId: attempts.id, attemptStatus: attempts.status, attemptDeadline: attempts.deadlineAt, awaitingRules: attempts.settings,
    cooldownUntil: enrollments.cooldownUntil, courseId: courses.id,
    requestStatus: reattemptRequests.status, requestReason: reattemptRequests.adminReason,
    replacementId: activationKeys.id, replacementHash: activationKeys.keyHash,
  }).from(enrollments).innerJoin(exams, eq(exams.id, enrollments.examId))
    .leftJoin(attempts, and(eq(attempts.enrollmentId, enrollments.id), recentAttemptCondition))
    .leftJoin(reattemptRequests, eq(reattemptRequests.attemptId, attempts.id))
    .leftJoin(activationKeys, and(eq(activationKeys.enrollmentId, enrollments.id), eq(activationKeys.status, "active")))
    // The exam's course page, if its examiner made one for this course code (one per examiner and code).
    .leftJoin(courses, and(eq(courses.ownerId, exams.examinerId), sql`${courses.code} = upper(regexp_replace(trim(${exams.course}), '\\s+', ' ', 'g'))`))
    .where(and(eq(enrollments.candidateId, candidateId), eq(exams.status, "published"))).orderBy(asc(exams.startsAt));
  const buckets = { available: [] as unknown[], upcoming: [] as unknown[], completed: [] as unknown[] };
  for (const { cameraCheck, cameraException, replacementId, replacementHash, attemptDeadline, awaitingRules, ...row } of rows) {
    const rulesOpen = Boolean(row.attemptStatus === "in_progress" && (awaitingRules as AttemptSettings | null)?.awaitingRules);
    // Past the deadline: finished, unless this is a practice sitting still on the rules screen (placeholder clock held).
    const holdRules = rulesOpen && row.examType === "practice";
    const timedOut = Boolean(row.attemptStatus === "in_progress" && attemptDeadline && attemptDeadline <= now && !holdRules);
    const attemptStatus = timedOut ? "auto_submitted" : row.attemptStatus;
    const replacementReady = Boolean(row.cooldownUntil && row.cooldownUntil <= now && attemptStatus === "voided" &&
      (row.accessStatus === "cooldown" || row.accessStatus === "active"));
    const replacement = replacementReady && replacementId ? reattemptKey(replacementId) : null;
    const bucket = row.startsAt > now ? "upcoming" :
      row.endsAt <= now || (attemptStatus && attemptStatus !== "in_progress" && attemptStatus !== "voided") ? "completed" : "available";
    buckets[bucket].push({
      ...row,
      attemptStatus,
      accessStatus: replacementReady ? "active" : row.accessStatus,
      reattemptKey: replacement && replacementHash && hashKey(replacement) === replacementHash ? replacement : null,
      cameraCheck: cameraCheck.cameraCheck && !cameraException,
      integrityMode: cameraCheck.integrityMode,
      keyRequired: row.examType !== "practice",
      awaitingRules: rulesOpen,
      availableSeconds: bucket === "available" ? Math.max(0, Math.floor(
        (deadline(now, row.endsAt, row.durationMin, row.timeMultiplier).getTime() - now.getTime()) / 1_000,
      )) : 0,
    });
  }
  return buckets;
}

/** True when a recent server-side camera gate attestation exists for this enrollment (never trust client `cameraReady`). */
export async function hasCameraGate(tx: Tx, actorId: string, enrollmentId: string, now = new Date()) {
  const [row] = await tx.select({ id: auditLog.id }).from(auditLog).where(and(
    eq(auditLog.actorId, actorId), eq(auditLog.action, "camera_gate_passed"), eq(auditLog.entity, "enrollment"),
    eq(auditLog.entityId, enrollmentId), gte(auditLog.at, new Date(now.getTime() - CAMERA_GATE_TTL_MS)),
  )).orderBy(desc(auditLog.at)).limit(1);
  return Boolean(row);
}

/**
 * Records that the candidate completed the camera check with a still JPEG. The client boolean is ignored at start;
 * only this attestation (within CAMERA_GATE_TTL_MS) unlocks camera-checked exams.
 */
export async function attestCameraReady(actor: Actor, examId: string, input: z.infer<typeof cameraGateInput>) {
  if (actor.role !== "candidate") fail(403, "FORBIDDEN", "Only a candidate can complete the camera check.");
  assertJpegFrame(input.frame);
  return database().transaction(async (tx) => {
    const [exam] = await tx.select({ id: exams.id, settings: exams.settings }).from(exams).where(eq(exams.id, examId));
    if (!exam) fail(404, "EXAM_NOT_FOUND", "Exam not found.");
    if (!exam.settings.cameraCheck) fail(409, "CAMERA_CHECK_OFF", "This exam does not require a camera check.");
    const [enrollment] = await tx.select().from(enrollments)
      .where(and(eq(enrollments.examId, examId), eq(enrollments.candidateId, actor.id))).for("update");
    if (!enrollment) fail(403, "FORBIDDEN", "This exam is unavailable.");
    if (enrollment.cameraException) {
      return { ready: true, excused: true as const };
    }
    await audit(tx, actor.id, "camera_gate_passed", "enrollment", enrollment.id, {
      after: { at: new Date().toISOString() },
    });
    return { ready: true, excused: false as const };
  });
}

/**
 * Creates the attempt and draws the paper after key/camera checks, but does **not** start the server clock or
 * consume the activation key. Those happen in `beginAttempt` when the candidate acknowledges the rules screen
 * (PRD §5 steps 10–12 / BR-02, BR-17).
 */
export async function startAttempt(actor: Actor, examId: string, input: z.infer<typeof startInput>, headers: Headers) {
  requireDesktop(input.deviceCheck, headers);
  const sandbox = input.sandbox;
  if (sandbox ? actor.role !== "examiner" : actor.role !== "candidate") {
    fail(403, "FORBIDDEN", "This role cannot start the requested attempt.");
  }
  const result = await database().transaction(async (tx) => {
    const [exam] = await tx.select().from(exams).where(eq(exams.id, examId)).for("update");
    if (!exam || (sandbox && exam.examinerId !== actor.id)) fail(403, "FORBIDDEN", "This exam is unavailable.");
    const now = new Date();
    let enrollment: typeof enrollments.$inferSelect | undefined;
    let key: typeof activationKeys.$inferSelect | undefined;
    let previous: typeof attempts.$inferSelect | undefined;
    const settings = exam.settings;
    if (!input.sandbox) {
      [enrollment] = await tx.select().from(enrollments)
        .where(and(eq(enrollments.examId, examId), eq(enrollments.candidateId, actor.id))).for("update");
      if (!enrollment) fail(403, "FORBIDDEN", "This exam is unavailable.");
      if (exam.status !== "published" || now < exam.startsAt || now >= exam.endsAt) {
        fail(409, "EXAM_WINDOW_CLOSED", "This exam cannot be started right now.");
      }
      const cooldownDone = enrollment.status === "cooldown" && enrollment.cooldownUntil && enrollment.cooldownUntil <= now;
      if ((!cooldownDone && enrollment.status !== "active") || (enrollment.cooldownUntil && enrollment.cooldownUntil > now)) {
        fail(409, "ENROLLMENT_UNAVAILABLE", "This enrollment is unavailable.");
      }
      [previous] = await tx.select().from(attempts).where(eq(attempts.enrollmentId, enrollment.id)).orderBy(desc(attempts.attemptNo)).limit(1);
      if (previous && (previous.status !== "voided" || !enrollment.cooldownUntil)) {
        fail(409, "ATTEMPT_EXISTS", "Open your existing attempt from the candidate dashboard.");
      }
      if (settings.cameraCheck && !enrollment.cameraException && !(await hasCameraGate(tx, actor.id, enrollment.id, now))) {
        fail(409, "CAMERA_CHECK_REQUIRED", "Complete the camera check before starting.");
      }
      if (cooldownDone) await tx.update(enrollments).set({ status: "active" }).where(eq(enrollments.id, enrollment.id));
      // Practice exams open without a key (PRD §24.3 preset); every other exam needs the candidate's own key.
      if (exam.examType !== "practice") {
        [key] = await tx.select().from(activationKeys)
          .where(and(eq(activationKeys.enrollmentId, enrollment.id), eq(activationKeys.status, "active"))).for("update");
        if (!key) fail(403, "KEY_UNAVAILABLE", "Request an active activation key from your examiner.");
        if (!input.key) fail(400, "KEY_REQUIRED", "Enter your activation key to start this exam.");
        if (!keyMatches(input.key, key.keyHash)) {
          const count = key.failedTries + 1;
          const locked = count >= 5;
          await tx.update(activationKeys).set({ failedTries: count, status: locked ? "locked" : "active" }).where(eq(activationKeys.id, key.id));
          if (locked) await tx.insert(auditLog).values({ actorId: actor.id, action: "activation_key_locked", entity: "enrollment", entityId: enrollment.id });
          return { rejected: locked ? "KEY_LOCKED" : "INVALID_KEY" } as const;
        }
      }
    }

    const pool = await examPool(tx, exam);
    const sections = await paperSections(tx, exam);
    const issues = checkPaper(pool, sections, exam.totalMarks);
    if (previous) issues.push(...reattemptIssues(pool, sections));
    if (issues.length > 0) fail(409, "PUBLISH_CHECKLIST_FAILED", issues.join(" "));
    const startedAt = new Date();
    if (!sandbox && startedAt >= exam.endsAt) fail(409, "EXAM_WINDOW_CLOSED", "This exam cannot be started right now.");
    // Placeholder deadline = window end so duration does not burn while reading rules; beginAttempt sets the real clock.
    const placeholderDeadline = sandbox
      ? new Date(startedAt.getTime() + exam.durationMin * 60_000)
      : exam.endsAt;
    const gate: AttemptSettings = {
      ...settings,
      awaitingRules: true,
      ...(key ? { activationKeyId: key.id } : {}),
    };
    const [attempt] = await tx.insert(attempts).values({
      examId, candidateId: actor.id, enrollmentId: enrollment?.id, isSandbox: sandbox, attemptNo: (previous?.attemptNo ?? 0) + 1,
      startedAt, deadlineAt: placeholderDeadline,
      activeSessionId: newSessionId(), lastHeartbeatAt: startedAt,
      settings: gate,
    }).returning();
    const oldQuestions = previous ? await tx.select({ id: attemptQuestions.questionId }).from(attemptQuestions)
      .where(eq(attemptQuestions.attemptId, previous.id)) : null;
    // The verified activation key seeds this candidate's paper; sandbox and practice papers use a fresh random seed.
    const paper = drawPaper(pool, settings, { sections, previous: oldQuestions ? new Set(oldQuestions.map(({ id }) => id)) : undefined,
      seed: key && !input.sandbox && input.key ? paperSeed(input.key) : undefined });
    await tx.insert(attemptQuestions).values(paper.map((question) => ({
      ...question, attemptId: attempt.id, seenAt: question.position === 1 || !settings.sequentialReveal ? startedAt : null,
    })));
    // Key stays active until beginAttempt; freeze the paper once a real sitting exists.
    if (!sandbox && !exam.frozenAt) await tx.update(exams).set({ frozenAt: startedAt }).where(eq(exams.id, examId));
    const projected = sandbox
      ? placeholderDeadline
      : deadline(startedAt, exam.endsAt, exam.durationMin, enrollment?.timeMultiplier ?? 1);
    return {
      id: attempt.id, examId, status: attempt.status, deadlineAt: projected, startedAt,
      sessionId: attempt.activeSessionId, totalQuestions: paper.length, isSandbox: sandbox, awaitingRules: true,
    };
  });
  if ("rejected" in result && result.rejected) {
    fail(403, result.rejected, result.rejected === "KEY_LOCKED" ? "The activation key is locked." : "The activation key is invalid.");
  }
  return result;
}

/**
 * Rules acknowledged: start the server clock (BR-02) and mark the activation key used (BR-17).
 * Idempotent if the clock has already started.
 */
export async function beginAttempt(actor: Actor, attemptId: string, input: z.infer<typeof beginInput>, headers: Headers) {
  if ("takeover" in input) requireDesktop(input.deviceCheck, headers);
  return database().transaction(async (tx) => {
    const [stored] = await tx.select().from(attempts).where(and(
      eq(attempts.id, attemptId), eq(attempts.candidateId, actor.id), eq(attempts.isSandbox, actor.role === "examiner"),
    )).for("update");
    if (!stored) fail(403, "FORBIDDEN", "This attempt is unavailable.");
    if (stored.status !== "in_progress") fail(409, "ATTEMPT_CLOSED", "This attempt is closed.");
    const now = new Date();
    const sessionId = "sessionId" in input ? input.sessionId : newSessionId();
    if ("sessionId" in input && stored.activeSessionId !== input.sessionId) {
      fail(409, "SESSION_SUPERSEDED", "This attempt is active in another window.");
    }
    if (!rulesPending(stored.settings)) {
      if (stored.activeSessionId !== sessionId) {
        await tx.update(attempts).set({ activeSessionId: sessionId, lastHeartbeatAt: now }).where(eq(attempts.id, attemptId));
      }
      return {
        id: stored.id, examId: stored.examId, status: stored.status, deadlineAt: stored.deadlineAt, startedAt: stored.startedAt,
        sessionId, totalQuestions: await questionCount(tx, attemptId), isSandbox: stored.isSandbox, awaitingRules: false,
      };
    }

    const [exam] = await tx.select().from(exams).where(eq(exams.id, stored.examId)).for("update");
    if (!exam) fail(403, "FORBIDDEN", "This exam is unavailable.");
    let multiplier = 1;
    if (!stored.isSandbox) {
      if (now >= exam.endsAt) fail(409, "EXAM_WINDOW_CLOSED", "This exam cannot be started right now.");
      const [enrollment] = stored.enrollmentId
        ? await tx.select().from(enrollments).where(eq(enrollments.id, stored.enrollmentId)).for("update")
        : [];
      multiplier = enrollment?.timeMultiplier ?? 1;
      const keyId = (stored.settings as AttemptSettings).activationKeyId;
      if (keyId) {
        const [key] = await tx.select().from(activationKeys).where(eq(activationKeys.id, keyId)).for("update");
        if (!key || key.status !== "active") fail(403, "KEY_UNAVAILABLE", "Request an active activation key from your examiner.");
        await tx.update(activationKeys).set({ status: "used", usedAt: now }).where(eq(activationKeys.id, key.id));
      }
    }

    const startedAt = now;
    const deadlineAt = stored.isSandbox
      ? new Date(startedAt.getTime() + exam.durationMin * 60_000)
      : deadline(startedAt, exam.endsAt, exam.durationMin, multiplier);
    const examSettings = { ...stored.settings } as AttemptSettings;
    delete examSettings.awaitingRules;
    delete examSettings.activationKeyId;
    await tx.update(attempts).set({
      startedAt, deadlineAt, activeSessionId: sessionId, lastHeartbeatAt: now, settings: examSettings,
    }).where(eq(attempts.id, attemptId));
    await audit(tx, actor.id, "attempt_clock_started", "attempt", attemptId, {
      after: { startedAt: startedAt.toISOString(), deadlineAt: deadlineAt.toISOString() },
    });
    return {
      id: stored.id, examId: stored.examId, status: stored.status, deadlineAt, startedAt,
      sessionId, totalQuestions: await questionCount(tx, attemptId), isSandbox: stored.isSandbox, awaitingRules: false,
    };
  });
}

async function questionCount(tx: Tx, attemptId: string) {
  const rows = await tx.select({ id: attemptQuestions.questionId }).from(attemptQuestions).where(eq(attemptQuestions.attemptId, attemptId));
  return rows.length;
}
