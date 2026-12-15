import { and, asc, eq, sql } from "drizzle-orm";
import { attempts, enrollments, examQuestions, exams, users } from "../../db/schema";
import { type ExamInput } from "@/lib/contracts/core";
import { database } from "./database";
import { fail } from "./errors";
import { ensureDefaultSection, examSectionRows, ownedExam } from "./exam-lookup";
import { checklist, validateAndSnapshot } from "./publishing";

/** Creating, listing, reading and editing exams (PRD §6). Publishing is in publishing.ts, candidates in enrollments.ts, keys in keys.ts. */
export function listExams(examinerId?: string) {
  return database().select().from(exams).where(examinerId ? eq(exams.examinerId, examinerId) : undefined).orderBy(asc(exams.startsAt));
}

export function getExam(examinerId: string, examId: string) {
  return database().transaction(async (tx) => {
    const exam = await ownedExam(tx, examinerId, examId);
    const linked = await tx.select({ id: examQuestions.questionId, sectionId: examQuestions.sectionId, position: examQuestions.position })
      .from(examQuestions).where(eq(examQuestions.examId, examId)).orderBy(asc(examQuestions.position));
    const sections = (await examSectionRows(tx, examId)).map((section) => ({
      ...section, questionIds: linked.filter((link) => link.sectionId === section.id).map(({ id }) => id),
    }));
    const candidates = await tx.select({
      id: enrollments.id, candidateId: enrollments.candidateId, name: users.name, email: users.email, isExternal: users.isExternal,
      timeMultiplier: enrollments.timeMultiplier, allowPaste: enrollments.allowPaste, status: enrollments.status,
    }).from(enrollments).innerJoin(users, eq(users.id, enrollments.candidateId)).where(eq(enrollments.examId, examId));
    return { ...exam, questionIds: linked.map(({ id }) => id), sections, editable: !exam.frozenAt, enrollments: candidates };
  });
}

export function createExam(examinerId: string, { startsAt, endsAt, ...input }: ExamInput) {
  return database().transaction(async (tx) => {
    const [exam] = await tx.insert(exams).values({ ...input, examinerId, startsAt: new Date(startsAt), endsAt: new Date(endsAt) }).returning();
    await ensureDefaultSection(tx, exam.id);
    return exam;
  });
}

export function updateExam(examinerId: string, examId: string, input: Partial<ExamInput>) {
  return database().transaction(async (tx) => {
    const current = await ownedExam(tx, examinerId, examId);
    const { startsAt, endsAt, ...fields } = input;
    if (current.frozenAt) {
      if (current.resultsPublished) {
        fail(409, "RESULTS_PUBLISHED", "The exam window cannot be extended after results are published.");
      }
      if (!endsAt || new Date(endsAt) <= current.endsAt || Object.keys(input).length !== 1) {
        fail(409, "EXAM_FROZEN", "Only the exam window can be extended after a candidate starts.");
      }
    }
    const patch = { ...fields, ...(startsAt ? { startsAt: new Date(startsAt) } : {}), ...(endsAt ? { endsAt: new Date(endsAt) } : {}) };
    let exam = current;
    if (Object.keys(patch).length > 0) {
      [exam] = await tx.update(exams).set(patch).where(eq(exams.id, examId)).returning();
    }
    if (exam.status === "published" && !current.frozenAt) {
      if (fields.settings) {
        await validateAndSnapshot(tx, { ...exam, status: "draft" });
      } else {
        const { issues } = await checklist(tx, exam);
        if (issues.length) fail(409, "PUBLISH_CHECKLIST_FAILED", issues.join(" "));
      }
    }
    if (exam.endsAt > current.endsAt && current.frozenAt) {
      await tx.update(attempts).set({
        deadlineAt: sql`least(${exam.endsAt.toISOString()}::timestamptz, ${attempts.startedAt} + make_interval(secs => (${exam.durationMin} * 60 * e.time_multiplier + ${attempts.timeCreditSec})))`,
      }).from(sql`${enrollments} e`).where(and(eq(attempts.examId, examId), eq(attempts.status, "in_progress"),
        sql`${attempts.enrollmentId} = e.id and ${attempts.deadlineAt} > clock_timestamp()`));
    }
    const links = await tx.select({ questionId: examQuestions.questionId }).from(examQuestions).where(eq(examQuestions.examId, examId));
    return { ...exam, questionIds: links.map(({ questionId }) => questionId) };
  });
}
