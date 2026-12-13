import { and, asc, eq } from "drizzle-orm";
import { examQuestions, examSections, exams, questions } from "../../db/schema";
import type { Actor } from "./auth";
import { database, type Tx } from "./database";
import { fail } from "./errors";
import { type PaperQuestion, type PaperSection } from "./paper";

/**
 * Finding an exam and its parts, shared by every exam service: who may manage it, its question pool and its sections.
 */
export type Exam = typeof exams.$inferSelect;
export type Section = typeof examSections.$inferSelect;

/** The exam an actor may manage: an administrator any exam, an examiner only their own. */
export async function managedExam(tx: Tx, actor: Actor, examId: string) {
  if (actor.role !== "admin") return ownedExam(tx, actor.id, examId);
  const [exam] = await tx.select().from(exams).where(eq(exams.id, examId)).for("update");
  if (!exam) fail(404, "EXAM_NOT_FOUND", "Exam not found.");
  return exam;
}

export async function ownedExam(tx: Tx, examinerId: string, examId: string) {
  const [exam] = await tx.select().from(exams)
    .where(and(eq(exams.id, examId), eq(exams.examinerId, examinerId))).for("update");
  if (!exam) fail(403, "FORBIDDEN", "This exam is unavailable.");
  return exam;
}

export async function examPool(tx: Tx, exam: Exam): Promise<PaperQuestion[]> {
  const rows = await tx.select({ question: questions, snapshot: examQuestions.snapshot, sectionId: examQuestions.sectionId, position: examQuestions.position })
    .from(examQuestions).innerJoin(questions, eq(questions.id, examQuestions.questionId))
    .where(eq(examQuestions.examId, exam.id)).orderBy(asc(questions.id)).for("share", { of: questions });
  return rows.flatMap(({ question, snapshot, sectionId, position }) => {
    if (exam.status === "published") return snapshot ? [{ id: question.id, ...snapshot, sectionId, position }] : [];
    if (question.archived) return [];
    const { id, topic, difficulty, type, text, options, marks } = question;
    return [{ id, topic, difficulty, type, text, options, marks, sectionId, position }];
  });
}

export function examSectionRows(tx: Tx, examId: string) {
  return tx.select().from(examSections).where(eq(examSections.examId, examId)).orderBy(asc(examSections.position), asc(examSections.id));
}

/**
 * Sections as the paper engine uses them. A section without its own blueprint uses every question it holds,
 * except a lone section, which inherits the exam-level blueprint (keeps pre-§24 exams and clients working).
 */
export async function paperSections(tx: Tx, exam: Exam): Promise<PaperSection[]> {
  const rows = await examSectionRows(tx, exam.id);
  return rows.map((section) => ({
    id: section.id, title: section.title, shuffle: section.shuffle, marksPerQuestion: section.marksPerQuestion,
    blueprint: section.blueprint.length ? section.blueprint
      : rows.length === 1 && exam.settings.blueprint.length ? exam.settings.blueprint : null,
  }));
}

export async function ensureDefaultSection(tx: Tx, examId: string) {
  const [first] = await examSectionRows(tx, examId).limit(1);
  if (first) return first;
  const [created] = await tx.insert(examSections).values({ examId, title: "Section A", position: 1 }).returning();
  return created;
}

/** The exam's owning examiner id, for administrator actions that run on the examiner's behalf. */
export async function examOwner(examId: string) {
  const [row] = await database().select({ examinerId: exams.examinerId }).from(exams).where(eq(exams.id, examId));
  if (!row) fail(404, "EXAM_NOT_FOUND", "Exam not found.");
  return row.examinerId;
}
