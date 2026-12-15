/**
 * Course hub (PRD §24.13): course pages and past papers.
 *
 * - A course page (syllabus, learning outcomes, weekly plan) belongs to one examiner. Its exams are that examiner's exams
 *   with the same course code (compared trimmed and upper-case). Its students are the candidates enrolled in any of them.
 * - A past paper is an exam's question pool, released by its examiner only after the exam's results are published.
 *   Right answers and marking criteria are included only when the examiner ticks them. Releasing warns when some of the
 *   questions are still used in another exam whose results are not out, and needs an explicit acknowledgement then.
 * - Candidates only ever read; every route checks ownership or course membership on the server.
 */
import { and, asc, desc, eq, inArray, ne, sql } from "drizzle-orm";
import type { CourseInput } from "@/lib/contracts/courses";
import { courses, enrollments, examQuestions, examSections, exams, pastPapers, rubrics, users } from "../../db/schema";
import { audit } from "./admin";
import { database, type Tx } from "./database";
import { ApiError, fail } from "./errors";
import { ownedExam } from "./exam-lookup";
import { memberPacks } from "./practice-packs";

type Course = typeof courses.$inferSelect;
type Db = Tx | ReturnType<typeof database>;

export const normalCode = (code: string) => code.trim().replace(/\s+/g, " ").toUpperCase();
/** The exam's course code in the same form as courses.code. */
const examCode = sql<string>`upper(regexp_replace(trim(${exams.course}), '\\s+', ' ', 'g'))`;

function missingTable(error: unknown) {
  const value = error as { code?: string; cause?: { code?: string } } | null;
  return value?.code === "42P01" || value?.cause?.code === "42P01";
}
function uniqueViolation(error: unknown) {
  const value = error as { code?: string; cause?: { code?: string } } | null;
  return value?.code === "23505" || value?.cause?.code === "23505";
}
export async function guarded<T>(work: () => Promise<T>): Promise<T> {
  try { return await work(); } catch (error) {
    if (error instanceof ApiError) throw error;
    if (missingTable(error)) fail(503, "COURSES_NOT_MIGRATED", "Course pages need a database update. Ask the admin to run the latest migration.");
    if (uniqueViolation(error)) fail(409, "COURSE_EXISTS", "You already have a course page with this code.");
    throw error;
  }
}

export async function ownedCourse(tx: Tx, examinerId: string, courseId: string) {
  const [course] = await tx.select().from(courses).where(eq(courses.id, courseId)).for("update");
  if (!course) fail(404, "COURSE_NOT_FOUND", "This course page does not exist.");
  if (course.ownerId !== examinerId) fail(403, "FORBIDDEN", "This course page belongs to another examiner.");
  return course;
}

export const courseExams = (db: Db, course: Pick<Course, "ownerId" | "code">) => db.select({ id: exams.id, title: exams.title, status: exams.status,
  examType: exams.examType, startsAt: exams.startsAt, endsAt: exams.endsAt, resultsPublished: exams.resultsPublished, totalMarks: exams.totalMarks })
  .from(exams).where(and(eq(exams.examinerId, course.ownerId), sql`${examCode} = ${course.code}`)).orderBy(desc(exams.startsAt));

/**
 * Questions of `examId` that are still used in another of the examiner's exams whose results are not published: releasing
 * them would show upcoming questions (and maybe their answers) early.
 */
export async function questionsInUse(db: Db, examinerId: string, examId: string) {
  const mine = db.select({ id: examQuestions.questionId }).from(examQuestions).where(eq(examQuestions.examId, examId));
  const rows = await db.selectDistinct({ id: exams.id, title: exams.title, status: exams.status }).from(examQuestions)
    .innerJoin(exams, eq(exams.id, examQuestions.examId))
    .where(and(eq(exams.examinerId, examinerId), ne(exams.id, examId), eq(exams.resultsPublished, false), inArray(examQuestions.questionId, mine)));
  return rows;
}

type Snapshot = NonNullable<typeof examQuestions.$inferSelect["snapshot"]>;
/** The paper as students see it: the exam's question pool, with answers and criteria only when released with them. */
export async function paperContent(db: Db, examId: string, include: { answers: boolean; rubrics: boolean }) {
  const rows = await db.select({ questionId: examQuestions.questionId, position: examQuestions.position, snapshot: examQuestions.snapshot,
    section: examSections.title, sectionPosition: examSections.position }).from(examQuestions)
    .innerJoin(examSections, eq(examSections.id, examQuestions.sectionId)).where(eq(examQuestions.examId, examId))
    .orderBy(asc(examSections.position), asc(examQuestions.position));
  const latest = new Map<string, typeof rubrics.$inferSelect>();
  if (include.rubrics && rows.length) {
    for (const rubric of await db.select().from(rubrics).where(eq(rubrics.examId, examId)).orderBy(asc(rubrics.version))) latest.set(rubric.questionId, rubric);
  }
  return rows.filter((row): row is typeof row & { snapshot: Snapshot } => Boolean(row.snapshot)).map((row, index) => {
    const question = row.snapshot;
    const rubric = latest.get(row.questionId);
    return {
      id: row.questionId, number: index + 1, section: row.section, type: question.type, text: question.text, marks: question.marks, topic: question.topic,
      options: question.options.map((option) => include.answers ? { id: option.id, text: option.text, isCorrect: option.isCorrect } : { id: option.id, text: option.text }),
      ...include.rubrics && question.type === "written" && rubric ? { rubric: { criteria: rubric.criteria.map(({ label, points, guidance }) => ({ label, points, guidance })),
        modelAnswer: rubric.modelAnswer } } : {},
    };
  });
}

/** Exams (of `examIds`) with marking criteria saved for at least one question: "with marking criteria" is only said of those. */
async function examsWithCriteria(db: Db, examIds: string[]) {
  if (!examIds.length) return new Set<string>();
  return new Set((await db.selectDistinct({ examId: rubrics.examId }).from(rubrics).where(inArray(rubrics.examId, examIds))).map((row) => row.examId));
}

// ── Examiner ─────────────────────────────────────────────────────────────────────────────────────────────────────────

export async function examinerCourses(examinerId: string) {
  try {
    const db = database();
    const own = await db.select().from(courses).where(eq(courses.ownerId, examinerId)).orderBy(asc(courses.code));
    const codes = await db.selectDistinct({ code: examCode }).from(exams).where(and(eq(exams.examinerId, examinerId), sql`trim(${exams.course}) <> ''`));
    const counts = new Map((await db.select({ code: examCode, total: sql<number>`count(*)::int` }).from(exams)
      .where(eq(exams.examinerId, examinerId)).groupBy(examCode)).map((row) => [row.code, row.total]));
    const papers = new Map((await db.select({ courseId: pastPapers.courseId, total: sql<number>`count(*)::int` }).from(pastPapers)
      .innerJoin(courses, eq(courses.id, pastPapers.courseId)).where(eq(courses.ownerId, examinerId)).groupBy(pastPapers.courseId)).map((row) => [row.courseId, row.total]));
    return {
      ready: true,
      courses: own.map((course) => ({ id: course.id, code: course.code, title: course.title, term: course.term, outcomes: course.outcomes.length,
        weeks: course.weeks.length, exams: counts.get(course.code) ?? 0, papers: papers.get(course.id) ?? 0 })),
      /** Course codes used on exams that have no page yet. */
      suggested: codes.map((row) => row.code).filter((code) => !own.some((course) => course.code === code)).sort(),
    };
  } catch (error) {
    if (!(error instanceof ApiError) && missingTable(error)) return { ready: false, courses: [], suggested: [] };
    throw error;
  }
}

export function createCourse(examinerId: string, input: CourseInput) {
  return guarded(() => database().transaction(async (tx) => {
    const [course] = await tx.insert(courses).values({ ownerId: examinerId, ...input, code: normalCode(input.code) }).returning();
    await audit(tx, examinerId, "course_created", "course", course.id, { after: { code: course.code, title: course.title } });
    return { id: course.id, code: course.code };
  }));
}

export function updateCourse(examinerId: string, courseId: string, input: CourseInput) {
  return guarded(() => database().transaction(async (tx) => {
    const before = await ownedCourse(tx, examinerId, courseId);
    const [course] = await tx.update(courses).set({ ...input, code: normalCode(input.code), updatedAt: new Date() }).where(eq(courses.id, courseId)).returning();
    await audit(tx, examinerId, "course_updated", "course", course.id, { before: { code: before.code, title: before.title },
      after: { code: course.code, title: course.title, outcomes: course.outcomes.length, weeks: course.weeks.length } });
    return { id: course.id, code: course.code };
  }));
}

/** The course page for its examiner: syllabus, the course's exams, and each exam's past-paper state. */
export function examinerCourse(examinerId: string, courseId: string) {
  return guarded(() => database().transaction(async (tx) => {
    const course = await ownedCourse(tx, examinerId, courseId);
    const list = await courseExams(tx, course);
    const released = list.length ? await tx.select().from(pastPapers).where(inArray(pastPapers.examId, list.map((exam) => exam.id))) : [];
    const [students] = list.length ? await tx.select({ total: sql<number>`count(distinct ${enrollments.candidateId})::int` }).from(enrollments)
      .where(inArray(enrollments.examId, list.map((exam) => exam.id))) : [{ total: 0 }];
    const criteria = await examsWithCriteria(tx, released.map((row) => row.examId));
    const exams = [];
    for (const exam of list) {
      const paper = released.find((row) => row.examId === exam.id);
      exams.push({ ...exam, paper: paper ? { id: paper.id, includeAnswers: paper.includeAnswers, includeRubrics: paper.includeRubrics,
        hasCriteria: paper.includeRubrics && criteria.has(exam.id), note: paper.note, releasedAt: paper.releasedAt, otherCourse: paper.courseId !== course.id } : null,
        inUse: exam.resultsPublished ? await questionsInUse(tx, examinerId, exam.id) : [] });
    }
    return { course, exams, students: students.total };
  }));
}

/** Releases (or re-releases with new options) an exam's paper on the course page. Only after results are published. */
export function releasePaper(examinerId: string, courseId: string, input: { examId: string; includeAnswers: boolean; includeRubrics: boolean; note: string; acknowledge: boolean }) {
  return guarded(() => database().transaction(async (tx) => {
    const course = await ownedCourse(tx, examinerId, courseId);
    const exam = await ownedExam(tx, examinerId, input.examId);
    if (normalCode(exam.course) !== course.code) fail(400, "EXAM_NOT_IN_COURSE", `This exam's course code is "${exam.course || "none"}", not ${course.code}.`);
    if (!exam.resultsPublished) fail(409, "RESULTS_NOT_PUBLISHED", "Publish this exam's results before releasing its paper.");
    const inUse = await questionsInUse(tx, examinerId, exam.id);
    if (inUse.length && !input.acknowledge) {
      fail(409, "PAPER_QUESTIONS_IN_USE", `Some of these questions are also in ${inUse.map((row) => `"${row.title}"`).join(", ")}, whose results are not out. Releasing shows them early.`);
    }
    const values = { courseId: course.id, includeAnswers: input.includeAnswers, includeRubrics: input.includeRubrics, note: input.note,
      releasedBy: examinerId, releasedAt: new Date() };
    const [paper] = await tx.insert(pastPapers).values({ examId: exam.id, ...values }).onConflictDoUpdate({ target: pastPapers.examId, set: values }).returning();
    await audit(tx, examinerId, "past_paper_released", "exam", exam.id, { after: { courseId: course.id, includeAnswers: input.includeAnswers,
      includeRubrics: input.includeRubrics, questionsInUse: inUse.map((row) => row.id) } });
    return { id: paper.id, examId: exam.id };
  }));
}

export function withdrawPaper(examinerId: string, courseId: string, examId: string) {
  return guarded(() => database().transaction(async (tx) => {
    const course = await ownedCourse(tx, examinerId, courseId);
    const [paper] = await tx.delete(pastPapers).where(and(eq(pastPapers.examId, examId), eq(pastPapers.courseId, course.id))).returning();
    if (!paper) fail(404, "PAPER_NOT_FOUND", "This paper is not released on the course page.");
    await audit(tx, examinerId, "past_paper_withdrawn", "exam", examId, { after: { courseId: course.id } });
    return { examId };
  }));
}

/** What students would see, for the examiner to check before or after releasing. */
export function previewPaper(examinerId: string, courseId: string, examId: string, include: { answers: boolean; rubrics: boolean }) {
  return guarded(() => database().transaction(async (tx) => {
    await ownedCourse(tx, examinerId, courseId);
    const exam = await ownedExam(tx, examinerId, examId);
    return { title: exam.title, questions: await paperContent(tx, exam.id, include) };
  }));
}

// ── Candidate ────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Courses the candidate belongs to: an enrolment in any of the course examiner's exams with the course's code. */
async function memberCourses(db: Db, candidateId: string) {
  return db.selectDistinct({ course: courses, teacher: users.name }).from(courses)
    .innerJoin(exams, and(eq(exams.examinerId, courses.ownerId), sql`${examCode} = ${courses.code}`))
    .innerJoin(enrollments, and(eq(enrollments.examId, exams.id), eq(enrollments.candidateId, candidateId)))
    .innerJoin(users, eq(users.id, courses.ownerId)).orderBy(asc(courses.code));
}

export async function candidateCourses(candidateId: string) {
  try {
    const db = database();
    const rows = await memberCourses(db, candidateId);
    const ids = [...new Set(rows.map((row) => row.course.id))];
    const papers = new Map(ids.length ? (await db.select({ courseId: pastPapers.courseId, total: sql<number>`count(*)::int` }).from(pastPapers)
      .where(inArray(pastPapers.courseId, ids)).groupBy(pastPapers.courseId)).map((row) => [row.courseId, row.total]) : []);
    const seen = new Set<string>();
    return rows.filter((row) => !seen.has(row.course.id) && seen.add(row.course.id)).map(({ course, teacher }) => ({
      id: course.id, code: course.code, title: course.title, term: course.term, teacher, papers: papers.get(course.id) ?? 0 }));
  } catch (error) {
    if (!(error instanceof ApiError) && missingTable(error)) return [];
    throw error;
  }
}

export async function memberCourse(db: Db, candidateId: string, courseId: string) {
  const row = (await memberCourses(db, candidateId)).find((entry) => entry.course.id === courseId);
  if (!row) fail(404, "COURSE_NOT_FOUND", "This course is not one of yours.");
  return row;
}

export function candidateCourse(candidateId: string, courseId: string) {
  return guarded(async () => {
    const db = database();
    const { course, teacher } = await memberCourse(db, candidateId, courseId);
    const list = await courseExams(db, course);
    const mine = new Set((await db.select({ examId: enrollments.examId }).from(enrollments)
      .where(and(eq(enrollments.candidateId, candidateId), inArray(enrollments.examId, list.length ? list.map((exam) => exam.id) : [course.id])))).map((row) => row.examId));
    const papers = await db.select({ id: pastPapers.id, examId: pastPapers.examId, includeAnswers: pastPapers.includeAnswers, includeRubrics: pastPapers.includeRubrics,
      note: pastPapers.note, releasedAt: pastPapers.releasedAt }).from(pastPapers).where(eq(pastPapers.courseId, course.id)).orderBy(desc(pastPapers.releasedAt));
    const criteria = await examsWithCriteria(db, papers.filter((paper) => paper.includeRubrics).map((paper) => paper.examId));
    const packs = await memberPacks(db, course);
    return {
      course: { id: course.id, code: course.code, title: course.title, description: course.description, term: course.term, outcomes: course.outcomes,
        weeks: [...course.weeks].sort((a, b) => a.week - b.week), teacher },
      /** Only the candidate's own exams in this course; others are not listed. */
      exams: list.filter((exam) => mine.has(exam.id) && exam.status === "published").map(({ id, title, examType, startsAt, endsAt, resultsPublished }) =>
        ({ id, title, examType, startsAt, endsAt, resultsPublished })),
      papers: papers.map((paper) => {
        const exam = list.find((item) => item.id === paper.examId);
        return { ...paper, hasCriteria: criteria.has(paper.examId), title: exam?.title ?? "Past paper", examType: exam?.examType ?? null, sat: mine.has(paper.examId), totalMarks: exam?.totalMarks ?? null,
          date: exam?.startsAt ?? null };
      }).filter((paper) => list.some((exam) => exam.id === paper.examId)),
      /** Practice packs the teacher made from the course bank (only questions students may see are counted). */
      packs: packs.map(({ id, title, note, questions }) => ({ id, title, note, questions: questions.length })),
    };
  });
}

export function candidatePaper(candidateId: string, paperId: string) {
  return guarded(async () => {
    const db = database();
    const [paper] = await db.select().from(pastPapers).where(eq(pastPapers.id, paperId));
    if (!paper) fail(404, "PAPER_NOT_FOUND", "This past paper is not available.");
    const { course } = await memberCourse(db, candidateId, paper.courseId).catch(() => fail(404, "PAPER_NOT_FOUND", "This past paper is not available."));
    const [exam] = await db.select().from(exams).where(eq(exams.id, paper.examId));
    // The exam must still belong to the course (its code or owner could have changed since release).
    if (!exam || exam.examinerId !== course.ownerId || normalCode(exam.course) !== course.code) fail(404, "PAPER_NOT_FOUND", "This past paper is not available.");
    const questions = await paperContent(db, exam.id, { answers: paper.includeAnswers, rubrics: paper.includeRubrics });
    return {
      course: { id: course.id, code: course.code, title: course.title },
      paper: { hasCriteria: questions.some((question) => "rubric" in question), id: paper.id, title: exam.title, examType: exam.examType, date: exam.startsAt, durationMin: exam.durationMin, totalMarks: exam.totalMarks,
        instructions: exam.instructions, note: paper.note, includeAnswers: paper.includeAnswers, includeRubrics: paper.includeRubrics, releasedAt: paper.releasedAt },
      questions,
    };
  });
}

/**
 * Course practice: the questions of the course's papers released **with answers**, plus the teacher's practice packs, for
 * self-paced revision on the candidate's device. Nothing here is new to the candidate (every answer was already released), nothing is marked and nothing is stored.
 * A question that appears on several papers is listed once, under the most recent paper. Written questions are included
 * only when their paper was released with marking criteria and they have a model answer or criteria to compare with.
 */
export function coursePractice(candidateId: string, courseId: string) {
  return guarded(async () => {
    const db = database();
    const { course } = await memberCourse(db, candidateId, courseId);
    const list = await courseExams(db, course);
    const papers = (await db.select().from(pastPapers).where(and(eq(pastPapers.courseId, course.id), eq(pastPapers.includeAnswers, true)))
      .orderBy(desc(pastPapers.releasedAt))).filter((paper) => list.some((exam) => exam.id === paper.examId));
    const seen = new Set<string>();
    const sources = [];
    const questions: Array<{ id: string; paperId: string; paper: string; topic: string; type: string; text: string; marks: number;
      options: Array<{ id: string; text: string; isCorrect?: boolean }>; rubric?: unknown; alsoIn?: string[] }> = [];
    for (const paper of papers) {
      const title = list.find((exam) => exam.id === paper.examId)!.title;
      let count = 0;
      for (const question of await paperContent(db, paper.examId, { answers: true, rubrics: paper.includeRubrics })) {
        if (seen.has(question.id)) continue;
        if (question.type === "written" ? !question.rubric : !question.options.some((option) => option.isCorrect)) continue;
        seen.add(question.id);
        count++;
        questions.push({ id: question.id, paperId: paper.id, paper: title, topic: question.topic?.trim() || "General", type: question.type, text: question.text,
          marks: question.marks, options: question.options, ...question.rubric ? { rubric: question.rubric } : {} });
      }
      if (count) sources.push({ id: paper.id, title, questions: count });
    }
    // Practice packs from the teacher's course bank. A question already listed (from a paper or another pack) is not
    // repeated: it is tagged with this pack too (`alsoIn`), so practising the pack still gets all of its questions.
    for (const pack of await memberPacks(db, course)) {
      for (const question of pack.questions) {
        const listed = questions.find((item) => item.id === question.id);
        if (listed) listed.alsoIn = [...listed.alsoIn ?? [], pack.id];
        else {
          seen.add(question.id);
          questions.push({ id: question.id, paperId: pack.id, paper: pack.title, topic: question.topic, type: question.type, text: question.text,
            marks: question.marks, options: question.options });
        }
      }
      sources.push({ id: pack.id, title: pack.title, questions: pack.questions.length });
    }
    const topics = [...questions.reduce((map, question) => map.set(question.topic, (map.get(question.topic) ?? 0) + 1), new Map<string, number>())]
      .map(([name, count]) => ({ name, count })).sort((a, b) => a.name.localeCompare(b.name));
    return { course: { id: course.id, code: course.code, title: course.title }, papers: sources, topics, questions };
  });
}
