/**
 * CLO report (PRD §24.13): how well each course learning outcome was attained, from graded answers. No new tables.
 * - A question assesses an outcome (its current topic and tags, so labels added after the exam count) when its topic is one of the outcome's topics, or when it is tagged with the outcome id
 *   (both case-insensitive). A question can assess several outcomes; it then counts fully towards each.
 * - Answers come from each candidate's latest non-sandbox attempt per exam: graded or submitted for the examiner, graded and
 *   published for the student. A written answer still waiting for a mark is left out (counted as pending), never taken as zero.
 * - Attainment = marks earned ÷ marks available on those answers. A student "meets" an outcome at or above the threshold.
 * - The examiner sees every graded exam of the course (published or not); a student sees only their own, from published results.
 */
import Papa from "papaparse";
import { and, desc, eq, inArray } from "drizzle-orm";
import { attempts, examQuestions, questions, users } from "../../db/schema";
import type { CourseOutcome } from "../../db/schema";
import { database } from "./database";
import { fail } from "./errors";
import { courseExams, guarded, memberCourse, ownedCourse } from "./courses";
import { mark, paperRows } from "./grading";

export type CloQuestion = { examId: string; questionId: string; topic: string; tags: string[] };
export type CloAnswer = { candidateId: string; examId: string; questionId: string; earnedCents: number | null; maxCents: number };

const fold = (value: string) => value.trim().toLowerCase();
const pct = (earned: number, max: number) => max ? Math.round(earned / max * 1000) / 10 : null;

/** The outcome ids a question assesses. */
export function outcomesFor(question: Pick<CloQuestion, "topic" | "tags">, outcomes: CourseOutcome[]) {
  const tags = new Set(question.tags.map(fold));
  return outcomes.filter((outcome) => tags.has(fold(outcome.id)) || (outcome.topics ?? []).some((topic) => fold(topic) === fold(question.topic)))
    .map((outcome) => outcome.id);
}

/** Pure attainment maths over mapped questions and graded answers. */
export function attainment(outcomes: CourseOutcome[], questions: CloQuestion[], answers: CloAnswer[], threshold: number) {
  const key = (examId: string, questionId: string) => `${examId}:${questionId}`;
  const mapped = new Map(questions.map((question) => [key(question.examId, question.questionId), outcomesFor(question, outcomes)]));
  const rows = outcomes.map((outcome) => {
    const assessed = questions.filter((question) => mapped.get(key(question.examId, question.questionId))?.includes(outcome.id));
    const relevant = answers.filter((answer) => mapped.get(key(answer.examId, answer.questionId))?.includes(outcome.id));
    const marked = relevant.filter((answer) => answer.earnedCents !== null);
    const earned = marked.reduce((sum, answer) => sum + answer.earnedCents!, 0);
    const max = marked.reduce((sum, answer) => sum + answer.maxCents, 0);
    const perStudent = new Map<string, { earned: number; max: number }>();
    for (const answer of marked) {
      const entry = perStudent.get(answer.candidateId) ?? { earned: 0, max: 0 };
      entry.earned += answer.earnedCents!; entry.max += answer.maxCents;
      perStudent.set(answer.candidateId, entry);
    }
    const students = [...perStudent].map(([candidateId, value]) => ({ candidateId, percent: pct(value.earned, value.max) }));
    const meeting = students.filter((student) => (student.percent ?? 0) >= threshold).length;
    const examIds = [...new Set(assessed.map((question) => question.examId))];
    return {
      id: outcome.id, text: outcome.text, topics: outcome.topics ?? [], questions: assessed.length, exams: examIds,
      percent: pct(earned, max), earned: earned / 100, max: max / 100, pending: relevant.length - marked.length,
      students: students.length, meeting, meetingPercent: students.length ? Math.round(meeting / students.length * 1000) / 10 : null,
      byExam: examIds.map((examId) => {
        const part = marked.filter((answer) => answer.examId === examId);
        return { examId, percent: pct(part.reduce((sum, answer) => sum + answer.earnedCents!, 0), part.reduce((sum, answer) => sum + answer.maxCents, 0)), answers: part.length };
      }),
      perStudent: Object.fromEntries(students.map((student) => [student.candidateId, student.percent])),
    };
  });
  const unmapped = questions.filter((question) => !mapped.get(key(question.examId, question.questionId))?.length);
  return { outcomes: rows, unmapped };
}

async function cloData(db: ReturnType<typeof database>, course: { ownerId: string; code: string }, options: { candidateId?: string; publishedOnly: boolean }) {
  const exams = (await courseExams(db, course)).filter((exam) => exam.status === "published" && exam.examType !== "practice"
    && (!options.publishedOnly || exam.resultsPublished));
  const examIds = exams.map((exam) => exam.id);
  if (!examIds.length) return { exams, questions: [] as CloQuestion[], answers: [] as CloAnswer[], candidates: [] as string[] };
  // Topic and tags are reporting labels: read from the question itself, so tagging a question after the exam still counts.
  const pool = await db.select({ examId: examQuestions.examId, questionId: examQuestions.questionId, topic: questions.topic, tags: questions.tags })
    .from(examQuestions).innerJoin(questions, eq(questions.id, examQuestions.questionId)).where(inArray(examQuestions.examId, examIds));
  const questionRows = pool.map((row) => ({ examId: row.examId, questionId: row.questionId, topic: row.topic ?? "", tags: row.tags ?? [] }));
  const tries = await db.select({ id: attempts.id, examId: attempts.examId, candidateId: attempts.candidateId, status: attempts.status, settings: attempts.settings })
    .from(attempts).where(and(inArray(attempts.examId, examIds), eq(attempts.isSandbox, false),
      ...options.candidateId ? [eq(attempts.candidateId, options.candidateId)] : []))
    .orderBy(desc(attempts.attemptNo), desc(attempts.startedAt));
  const latest = new Map<string, (typeof tries)[number]>();
  for (const attempt of tries) if (!latest.has(`${attempt.candidateId}:${attempt.examId}`)) latest.set(`${attempt.candidateId}:${attempt.examId}`, attempt);
  // The examiner also sees submitted attempts: their marked answers count, written answers not marked yet are pending.
  const counted = options.publishedOnly ? ["graded"] : ["graded", "submitted", "auto_submitted"];
  const graded = [...latest.values()].filter((attempt) => counted.includes(attempt.status));
  const byId = new Map(graded.map((attempt) => [attempt.id, attempt]));
  const answers: CloAnswer[] = (await paperRows(db, graded.map((attempt) => attempt.id))).map((row) => {
    const attempt = byId.get(row.attemptId)!;
    return { candidateId: attempt.candidateId, examId: attempt.examId, questionId: row.qid, earnedCents: mark(row, attempt.settings.multiSelectRule), maxCents: row.marks * 100 };
  });
  return { exams, questions: questionRows, answers, candidates: [...new Set(graded.map((attempt) => attempt.candidateId))] };
}

export function parseThreshold(value: string | null) {
  if (value === null || value === "") return 50;
  const number = Number(value);
  if (!Number.isFinite(number) || number < 1 || number > 100) fail(400, "BAD_THRESHOLD", "Use a threshold from 1 to 100.");
  return Math.round(number);
}

export function cloReport(examinerId: string, courseId: string, threshold: number) {
  return guarded(async () => {
    const db = database();
    const course = await db.transaction((tx) => ownedCourse(tx, examinerId, courseId));
    const data = await cloData(db, course, { publishedOnly: false });
    const result = attainment(course.outcomes, data.questions, data.answers, threshold);
    const people = data.candidates.length ? await db.select({ id: users.id, name: users.name, email: users.email, section: users.classSection })
      .from(users).where(inArray(users.id, data.candidates)) : [];
    const topics = [...data.questions.reduce((map, question) => {
      const name = question.topic.trim() || "(no topic)";
      return map.set(name, (map.get(name) ?? 0) + 1);
    }, new Map<string, number>())].map(([name, questions]) => ({ name, questions,
      outcomes: course.outcomes.filter((outcome) => (outcome.topics ?? []).some((topic) => fold(topic) === fold(name))).map((outcome) => outcome.id) }))
      .sort((a, b) => a.name.localeCompare(b.name));
    return {
      course: { id: course.id, code: course.code, title: course.title }, threshold,
      exams: data.exams.map((exam) => ({ id: exam.id, title: exam.title, examType: exam.examType, resultsPublished: exam.resultsPublished })),
      outcomes: result.outcomes.map((row) => { const { perStudent, ...rest } = row; void perStudent; return rest; }),
      unmapped: { questions: result.unmapped.length, topics: [...new Set(result.unmapped.map((question) => question.topic.trim() || "(no topic)"))].sort() },
      topics,
      students: people.sort((a, b) => a.name.localeCompare(b.name)).map((person) => ({ ...person,
        outcomes: Object.fromEntries(result.outcomes.map((row) => [row.id, row.perStudent[person.id] ?? null])) })),
    };
  });
}

export async function cloCsv(examinerId: string, courseId: string, threshold: number) {
  const report = await cloReport(examinerId, courseId, threshold);
  const columns = ["Email", "Full name", "Class section", ...report.outcomes.map((outcome) => `${outcome.id} %`)];
  return Papa.unparse(report.students.map((student) => Object.fromEntries([["Email", student.email], ["Full name", student.name], ["Class section", student.section ?? ""],
    ...report.outcomes.map((outcome) => [`${outcome.id} %`, student.outcomes[outcome.id] ?? ""])])), { columns, escapeFormulae: true });
}

/** The candidate's own attainment per outcome, from published results only. */
export function candidateClo(candidateId: string, courseId: string) {
  return guarded(async () => {
    const db = database();
    const { course } = await memberCourse(db, candidateId, courseId);
    const data = await cloData(db, course, { candidateId, publishedOnly: true });
    const result = attainment(course.outcomes, data.questions, data.answers, 50);
    return { outcomes: result.outcomes.map((row) => ({ id: row.id, text: row.text, percent: row.percent, earned: row.earned, max: row.max, pending: row.pending })) };
  });
}
