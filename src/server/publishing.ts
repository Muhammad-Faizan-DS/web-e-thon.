import { and, eq } from "drizzle-orm";
import { examQuestions, exams } from "../../db/schema";
import { audit } from "./admin";
import { database, type Tx } from "./database";
import { fail } from "./errors";
import { checkQuality } from "./question-quality";
import { checkPaper, reattemptIssues, type PaperQuestion } from "./paper";
import { examPool, ownedExam, paperSections, type Exam } from "./exam-lookup";

/** The publish checklist, the question snapshot taken at publish time, and publishing itself. */
export async function checklist(tx: Tx, exam: Exam) {
  const pool = await examPool(tx, exam);
  const sections = await paperSections(tx, exam);
  const issues = checkPaper(pool, sections, exam.totalMarks);
  if (exam.settings.integrityMode === "strict") issues.push(...reattemptIssues(pool, sections));
  if (exam.endsAt <= exam.startsAt) issues.push("The exam must end after it starts.");
  if (exam.durationMin < 1) issues.push("Duration must be positive.");
  // Explains the paper so "total marks" is never a surprise: a blueprint draws a subset of a larger pool.
  const summary = sections.map((section) => {
    const items = section.id === null ? pool : pool.filter((question) => question.sectionId === section.id);
    const marksOf = (question: PaperQuestion) => section.marksPerQuestion ?? question.marks;
    const drawn = section.blueprint
      ? section.blueprint.map((cell) => ({ count: cell.count, marks: items.find((q) => q.topic === cell.topic && q.difficulty === cell.difficulty) }))
      : items.map((question) => ({ count: 1, marks: question }));
    return {
      sectionId: section.id, title: section.title, poolQuestions: items.length,
      paperQuestions: drawn.reduce((sum, cell) => sum + cell.count, 0),
      paperMarks: drawn.reduce((sum, cell) => sum + cell.count * (cell.marks ? marksOf(cell.marks) : 0), 0),
      drawsSubset: Boolean(section.blueprint) && drawn.reduce((sum, cell) => sum + cell.count, 0) < items.length,
    };
  });
  return { canPublish: issues.length === 0, issues, pool, summary,
    paper: { questions: summary.reduce((sum, item) => sum + item.paperQuestions, 0), marks: summary.reduce((sum, item) => sum + item.paperMarks, 0),
      totalMarks: exam.totalMarks } };
}

export function getChecklist(examinerId: string, examId: string) {
  return database().transaction(async (tx) => {
    const { canPublish, issues, summary, paper, pool } = await checklist(tx, await ownedExam(tx, examinerId, examId));
    // Quality warnings never block publishing: a person decides whether a pattern matters for this exam.
    return { canPublish, issues, sections: summary, paper, quality: checkQuality(pool) };
  });
}

export async function validateAndSnapshot(tx: Tx, exam: Exam) {
  const { canPublish, issues, pool } = await checklist(tx, exam);
  if (!canPublish) fail(409, "PUBLISH_CHECKLIST_FAILED", issues.join(" "));
  await tx.update(examQuestions).set({ snapshot: null }).where(eq(examQuestions.examId, exam.id));
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  for (const { id, sectionId, position, ...snapshot } of pool) {
    await tx.update(examQuestions).set({ snapshot })
      .where(and(eq(examQuestions.examId, exam.id), eq(examQuestions.questionId, id)));
  }
}

/** After a content change: a published, not-yet-started exam must still pass the checklist and gets a fresh snapshot. */
export async function revalidate(tx: Tx, exam: Exam) {
  if (exam.frozenAt) fail(409, "EXAM_FROZEN", "Questions and sections are frozen after the first candidate starts.");
  if (exam.status === "published") await validateAndSnapshot(tx, { ...exam, status: "draft" });
}

export function publishExam(examinerId: string, examId: string, publish: boolean) {
  return database().transaction(async (tx) => {
    const exam = await ownedExam(tx, examinerId, examId);
    if (publish && exam.status === "draft") {
      await validateAndSnapshot(tx, exam);
    } else if (!publish && exam.frozenAt) {
      fail(409, "EXAM_FROZEN", "An exam with candidate attempts cannot be unpublished.");
    }
    const [updated] = await tx.update(exams).set({ status: publish ? "published" : "draft" }).where(eq(exams.id, examId)).returning();
    if (exam.status !== updated.status) await audit(tx, examinerId, publish ? "exam_published" : "exam_unpublished", "exam", examId);
    return updated;
  });
}
