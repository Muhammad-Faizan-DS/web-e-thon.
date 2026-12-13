/**
 * Course gradebook (PRD §24.13): every student's marks across a course's exams. No new tables: it reads enrolments and
 * attempts. Rules:
 * - Columns are the course's published, non-practice exams, oldest first. Practice exams are not graded work.
 * - The attempt that counts is the candidate's latest non-sandbox attempt (re-attempts replace earlier ones).
 * - "Marks so far" adds the graded marks and the totals of the graded exams only; an exam not yet graded is not a zero.
 * - Students see only their own marks, and only for exams whose results are published (BR-05 spirit: nothing early).
 */
import Papa from "papaparse";
import { and, desc, eq, inArray } from "drizzle-orm";
import { attempts, enrollments, users } from "../../db/schema";
import { database } from "./database";
import { courseExams, guarded, memberCourse, ownedCourse } from "./courses";

export type CellState = "graded" | "awaiting_grading" | "in_progress" | "voided" | "missed" | "not_yet_taken" | "not_enrolled";
type Exam = Awaited<ReturnType<typeof courseExams>>[number];
type Cell = { state: CellState; score: number | null; published: boolean };
export type GradebookRow = { candidateId: string; name: string; email: string; section: string | null; cells: Record<string, Cell>;
  total: { score: number; max: number; percent: number | null; graded: number } };

const percent = (score: number, max: number) => max ? Math.round(score / max * 1000) / 10 : null;

/** The cell of one candidate in one exam from their latest attempt. Pure, for tests. */
export function cellFor(exam: Pick<Exam, "endsAt" | "resultsPublished">, enrolled: boolean,
  attempt: { status: string; scoreCents: number | null } | undefined, now = new Date()): Cell {
  const published = exam.resultsPublished;
  if (!enrolled && !attempt) return { state: "not_enrolled", score: null, published };
  if (!attempt) return { state: new Date(exam.endsAt) < now ? "missed" : "not_yet_taken", score: null, published };
  if (attempt.status === "graded") return { state: "graded", score: (attempt.scoreCents ?? 0) / 100, published };
  if (attempt.status === "voided") return { state: "voided", score: null, published };
  if (attempt.status === "in_progress") return { state: "in_progress", score: null, published };
  return { state: "awaiting_grading", score: null, published };
}

/** Adds the graded cells: their marks and their exams' totals. */
export function totalOf(exams: Array<Pick<Exam, "id" | "totalMarks">>, cells: Record<string, Cell>) {
  let score = 0, max = 0, graded = 0;
  for (const exam of exams) {
    const cell = cells[exam.id];
    if (cell?.state !== "graded" || cell.score === null) continue;
    score += cell.score; max += exam.totalMarks; graded++;
  }
  score = Math.round(score * 100) / 100;
  return { score, max, percent: percent(score, max), graded };
}

async function gradebookData(db: ReturnType<typeof database>, course: { ownerId: string; code: string }, candidateIds?: string[]) {
  const exams = (await courseExams(db, course)).filter((exam) => exam.status === "published" && exam.examType !== "practice")
    .sort((a, b) => new Date(a.startsAt).getTime() - new Date(b.startsAt).getTime());
  const examIds = exams.map((exam) => exam.id);
  if (!examIds.length) return { exams, rows: [] as GradebookRow[] };
  const enrolled = await db.select({ examId: enrollments.examId, candidateId: enrollments.candidateId, name: users.name, email: users.email, section: users.classSection })
    .from(enrollments).innerJoin(users, eq(users.id, enrollments.candidateId))
    .where(candidateIds ? and(inArray(enrollments.examId, examIds), inArray(enrollments.candidateId, candidateIds)) : inArray(enrollments.examId, examIds));
  const tries = await db.select({ examId: attempts.examId, candidateId: attempts.candidateId, status: attempts.status, scoreCents: attempts.scoreCents })
    .from(attempts).where(and(inArray(attempts.examId, examIds), eq(attempts.isSandbox, false),
      ...candidateIds ? [inArray(attempts.candidateId, candidateIds)] : []))
    .orderBy(desc(attempts.attemptNo), desc(attempts.startedAt));
  const latest = new Map<string, (typeof tries)[number]>();
  for (const attempt of tries) if (!latest.has(`${attempt.candidateId}:${attempt.examId}`)) latest.set(`${attempt.candidateId}:${attempt.examId}`, attempt);
  const people = new Map<string, { name: string; email: string; section: string | null }>();
  for (const row of enrolled) people.set(row.candidateId, { name: row.name, email: row.email, section: row.section });
  const now = new Date();
  const rows = [...people].map(([candidateId, person]): GradebookRow => {
    const cells: Record<string, Cell> = {};
    for (const exam of exams) {
      cells[exam.id] = cellFor(exam, enrolled.some((row) => row.candidateId === candidateId && row.examId === exam.id), latest.get(`${candidateId}:${exam.id}`), now);
    }
    return { candidateId, ...person, cells, total: totalOf(exams, cells) };
  }).sort((a, b) => a.name.localeCompare(b.name));
  return { exams, rows };
}

/** The examiner's gradebook for one of their course pages, with per-exam class figures. */
export function courseGradebook(examinerId: string, courseId: string) {
  return guarded(async () => {
    const db = database();
    const course = await db.transaction((tx) => ownedCourse(tx, examinerId, courseId));
    const { exams, rows } = await gradebookData(db, course);
    return {
      course: { id: course.id, code: course.code, title: course.title },
      exams: exams.map((exam) => {
        const graded = rows.map((row) => row.cells[exam.id]).filter((cell) => cell.state === "graded" && cell.score !== null);
        const mean = graded.length ? graded.reduce((sum, cell) => sum + cell.score!, 0) / graded.length : null;
        return { id: exam.id, title: exam.title, examType: exam.examType, startsAt: exam.startsAt, totalMarks: exam.totalMarks, resultsPublished: exam.resultsPublished,
          enrolled: rows.filter((row) => row.cells[exam.id].state !== "not_enrolled").length, graded: graded.length,
          awaiting: rows.filter((row) => row.cells[exam.id].state === "awaiting_grading").length,
          meanPercent: mean === null ? null : percent(mean, exam.totalMarks) };
      }),
      sections: [...new Set(rows.map((row) => row.section).filter((value): value is string => Boolean(value)))].sort(),
      rows,
    };
  });
}

const stateLabel: Record<CellState, string> = { graded: "", awaiting_grading: "awaiting grading", in_progress: "in progress", voided: "voided",
  missed: "missed", not_yet_taken: "not yet taken", not_enrolled: "" };

export async function gradebookCsv(examinerId: string, courseId: string) {
  const book = await courseGradebook(examinerId, courseId);
  const columns = ["Email", "Full name", "Class section", ...book.exams.map((exam) => `${exam.title} (/${exam.totalMarks})`), "Marks so far", "Out of", "Percent"];
  return Papa.unparse(book.rows.map((row) => Object.fromEntries([
    ["Email", row.email], ["Full name", row.name], ["Class section", row.section ?? ""],
    ...book.exams.map((exam, index) => { const cell = row.cells[exam.id]; return [columns[3 + index], cell.state === "graded" ? cell.score : stateLabel[cell.state]]; }),
    ["Marks so far", row.total.score], ["Out of", row.total.max], ["Percent", row.total.percent ?? ""],
  ])), { columns, escapeFormulae: true });
}

/** The candidate's own marks in a course: published results only; anything else is just its state. */
export function candidateGrades(candidateId: string, courseId: string) {
  return guarded(async () => {
    const db = database();
    const { course } = await memberCourse(db, candidateId, courseId);
    const { exams, rows } = await gradebookData(db, course, [candidateId]);
    const mine = rows[0];
    const visible = exams.filter((exam) => mine && mine.cells[exam.id].state !== "not_enrolled").map((exam) => {
      const cell = mine.cells[exam.id];
      const shown = cell.state === "graded" && exam.resultsPublished;
      return { id: exam.id, title: exam.title, examType: exam.examType, startsAt: exam.startsAt, totalMarks: exam.totalMarks,
        /** A mark the examiner has not published yet is only "results pending" to the student. */
        state: cell.state === "graded" && !exam.resultsPublished ? "results_pending" as const : cell.state,
        score: shown ? cell.score : null, percent: shown && cell.score !== null ? percent(cell.score, exam.totalMarks) : null };
    });
    const cells = Object.fromEntries(visible.map((exam) => [exam.id, { state: exam.score === null ? "awaiting_grading" as const : "graded" as const, score: exam.score, published: true }]));
    return { exams: visible, total: totalOf(visible, cells) };
  });
}
