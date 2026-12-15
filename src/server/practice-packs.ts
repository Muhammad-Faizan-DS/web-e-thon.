/**
 * Practice packs (PRD §24.13 study hub): a teacher picks objective questions from their course bank into a named pack, and
 * the course's students drill it in Course practice with instant feedback. Nothing is marked or stored per student.
 *
 * - The course bank is the owner's own unarchived single/multi questions whose course code matches the course page.
 * - Practice shows right answers, so a question that is also in one of the owner's graded exams whose results are not
 *   out is held back from students until they are. The teacher sees which questions are held; nothing is deleted.
 * - Only the course owner edits packs; only course members read them (course membership as in courses.ts).
 */
import { and, asc, desc, eq, inArray, ne, sql } from "drizzle-orm";
import type { PracticePackInput } from "@/lib/contracts/courses";
import { courses, examQuestions, exams, practicePacks, questions } from "../../db/schema";
import { audit } from "./admin";
import { database, type Tx } from "./database";
import { ApiError, fail } from "./errors";
import { guarded, ownedCourse } from "./courses";

type Course = typeof courses.$inferSelect;
type Db = Tx | ReturnType<typeof database>;

const OBJECTIVE = ["single", "multi"] as const;
const BANK_LIMIT = 500;
const questionCode = sql<string>`upper(regexp_replace(trim(${questions.course}), '\\s+', ' ', 'g'))`;

function missingTable(error: unknown) {
  const value = error as { code?: string; cause?: { code?: string } } | null;
  return value?.code === "42P01" || value?.cause?.code === "42P01";
}

/** The course bank: questions a pack may use. */
const inBank = (course: Pick<Course, "ownerId" | "code">) => and(eq(questions.ownerId, course.ownerId), sql`${questionCode} = ${course.code}`,
  eq(questions.archived, false), inArray(questions.type, [...OBJECTIVE]));

/** Of `ids`, the questions also in one of the owner's graded exams whose results are not out (their answers stay hidden). */
export async function heldQuestions(db: Db, ownerId: string, ids: string[]) {
  if (!ids.length) return new Set<string>();
  const rows = await db.selectDistinct({ id: examQuestions.questionId }).from(examQuestions).innerJoin(exams, eq(exams.id, examQuestions.examId))
    .where(and(eq(exams.examinerId, ownerId), eq(exams.resultsPublished, false), ne(exams.examType, "practice"), inArray(examQuestions.questionId, ids)));
  return new Set(rows.map((row) => row.id));
}

async function assertBank(tx: Tx, course: Course, ids: string[]) {
  const found = await tx.select({ id: questions.id }).from(questions).where(and(inBank(course), inArray(questions.id, ids)));
  if (found.length !== ids.length) {
    fail(400, "PACK_QUESTION_INVALID", `Choose multiple-choice questions from your ${course.code} question bank.`);
  }
}

async function ownedPack(tx: Tx, course: Course, packId: string) {
  const [pack] = await tx.select().from(practicePacks).where(and(eq(practicePacks.id, packId), eq(practicePacks.courseId, course.id))).for("update");
  if (!pack) fail(404, "PACK_NOT_FOUND", "This practice pack does not exist.");
  return pack;
}

// ── Examiner ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/** The course's packs and its bank, with the questions currently held back from students. */
export function examinerPacks(examinerId: string, courseId: string) {
  return guarded(() => database().transaction(async (tx) => {
    const course = await ownedCourse(tx, examinerId, courseId);
    const bank = await tx.select({ id: questions.id, text: questions.text, topic: questions.topic, type: questions.type, marks: questions.marks })
      .from(questions).where(inBank(course)).orderBy(asc(questions.topic), desc(questions.createdAt)).limit(BANK_LIMIT);
    const packs = await tx.select().from(practicePacks).where(eq(practicePacks.courseId, course.id)).orderBy(asc(practicePacks.title));
    const held = await heldQuestions(tx, course.ownerId, [...new Set([...bank.map((row) => row.id), ...packs.flatMap((pack) => pack.questionIds)])]);
    const usable = new Set(bank.map((row) => row.id));
    return {
      packs: packs.map((pack) => ({ id: pack.id, title: pack.title, note: pack.note, questionIds: pack.questionIds, updatedAt: pack.updatedAt,
        /** Students see this many; the rest are held back or no longer in the bank. */
        visible: pack.questionIds.filter((id) => usable.has(id) && !held.has(id)).length,
        held: pack.questionIds.filter((id) => held.has(id)).length })),
      bank: bank.map((row) => ({ ...row, held: held.has(row.id) })),
    };
  }));
}

export function createPack(examinerId: string, courseId: string, input: PracticePackInput) {
  return guarded(() => database().transaction(async (tx) => {
    const course = await ownedCourse(tx, examinerId, courseId);
    await assertBank(tx, course, input.questionIds);
    const [pack] = await tx.insert(practicePacks).values({ courseId: course.id, ...input, createdBy: examinerId }).returning();
    await audit(tx, examinerId, "practice_pack_created", "course", course.id, { after: { packId: pack.id, title: pack.title, questions: pack.questionIds.length } });
    return { id: pack.id };
  }));
}

export function updatePack(examinerId: string, courseId: string, packId: string, input: PracticePackInput) {
  return guarded(() => database().transaction(async (tx) => {
    const course = await ownedCourse(tx, examinerId, courseId);
    const before = await ownedPack(tx, course, packId);
    await assertBank(tx, course, input.questionIds);
    await tx.update(practicePacks).set({ ...input, updatedAt: new Date() }).where(eq(practicePacks.id, packId));
    await audit(tx, examinerId, "practice_pack_updated", "course", course.id, { before: { packId, title: before.title, questions: before.questionIds.length },
      after: { packId, title: input.title, questions: input.questionIds.length } });
    return { id: packId };
  }));
}

export function deletePack(examinerId: string, courseId: string, packId: string) {
  return guarded(() => database().transaction(async (tx) => {
    const course = await ownedCourse(tx, examinerId, courseId);
    const pack = await ownedPack(tx, course, packId);
    await tx.delete(practicePacks).where(eq(practicePacks.id, packId));
    await audit(tx, examinerId, "practice_pack_deleted", "course", course.id, { before: { packId, title: pack.title } });
    return { id: packId };
  }));
}

// ── Candidate ────────────────────────────────────────────────────────────────────────────────────────────────────────

export type PackQuestion = { id: string; packId: string; pack: string; topic: string; type: "single" | "multi"; text: string; marks: number;
  options: Array<{ id: string; text: string; isCorrect: boolean }> };

/**
 * A member's view of the course's packs: each pack's questions with right answers, minus held-back and no-longer-banked
 * questions. Returns nothing (not an error) before the packs table exists, so course pages keep working.
 */
export async function memberPacks(db: Db, course: Course) {
  try {
    const packs = await db.select().from(practicePacks).where(eq(practicePacks.courseId, course.id)).orderBy(asc(practicePacks.title));
    const ids = [...new Set(packs.flatMap((pack) => pack.questionIds))];
    const rows = ids.length ? await db.select().from(questions).where(and(inBank(course), inArray(questions.id, ids))) : [];
    const held = await heldQuestions(db, course.ownerId, rows.map((row) => row.id));
    const byId = new Map(rows.filter((row) => !held.has(row.id)).map((row) => [row.id, row]));
    return packs.map((pack) => ({
      id: pack.id, title: pack.title, note: pack.note,
      questions: pack.questionIds.flatMap((id): PackQuestion[] => {
        const row = byId.get(id);
        return row ? [{ id: row.id, packId: pack.id, pack: pack.title, topic: row.topic.trim() || "General", type: row.type as PackQuestion["type"],
          text: row.text, marks: row.marks, options: row.options.map((option) => ({ id: option.id, text: option.text, isCorrect: Boolean(option.isCorrect) })) }] : [];
      }),
    })).filter((pack) => pack.questions.length > 0);
  } catch (error) {
    if (!(error instanceof ApiError) && missingTable(error)) return [];
    throw error;
  }
}
