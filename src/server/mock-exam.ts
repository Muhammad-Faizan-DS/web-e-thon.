/**
 * Personal exam simulator (feature #9): a mock exam built for one candidate from
 * - the exam pattern the teacher approved: the structure (question types, marks, duration) of the newest past paper the
 *   teacher released with answers,
 * - the course syllabus: only questions on topics in the weekly plan (when the plan names topics),
 * - released past papers: every question comes from a paper released with answers, so nothing in it is new to the
 *   candidate and the answer key may be shown after they finish (BR-05 holds: no unreleased key is ever sent),
 * - the candidate's weak areas: topics where their published marks in this course are below 60%.
 *
 * Practice only: the mock is checked in the browser, never stored, never marked on the server and never touches a mark.
 */
import { randomInt } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { attempts, exams, pastPapers, questions as questionBank } from "../../db/schema";
import { database } from "./database";
import { coursePractice, courseExams, guarded, memberCourse, paperContent } from "./courses";
import { groupPapers, marksFor, paperRows } from "./grading";

export const WEAK_BELOW = 60;
/** At most this share of the mock goes to weak topics, so the paper still covers the pattern. */
export const WEAK_SHARE = 0.6;

type PoolQuestion = Awaited<ReturnType<typeof coursePractice>>["questions"][number];
export type Slot = { type: "single" | "multi" | "written"; marks: number; topic: string };
export type Weak = { topic: string; percent: number; marks: number };
export type MockQuestion = PoolQuestion & { reason: string };

const norm = (value: string) => value.trim().toLowerCase().replace(/\s+/g, " ");
/** A topic is on the syllabus when it matches a weekly topic, either name containing the other. */
export function onSyllabus(topic: string, syllabus: string[]) {
  const name = norm(topic);
  return syllabus.some((entry) => { const week = norm(entry); return Boolean(week) && (week === name || week.includes(name) || name.includes(week)); });
}

/** Topics where the candidate earned under 60% of the marks, weakest first; a topic needs at least 2 marks of evidence. */
export function weakTopics(rows: Array<{ topic: string; earned: number; marks: number }>): Weak[] {
  const totals = new Map<string, { earned: number; marks: number }>();
  for (const row of rows) {
    const topic = row.topic.trim() || "General";
    const total = totals.get(topic) ?? { earned: 0, marks: 0 };
    totals.set(topic, { earned: total.earned + row.earned, marks: total.marks + row.marks });
  }
  return [...totals].filter(([, total]) => total.marks >= 2).map(([topic, total]) => ({ topic, marks: total.marks, percent: Math.round(total.earned / total.marks * 100) }))
    .filter((row) => row.percent < WEAK_BELOW).sort((a, b) => a.percent - b.percent || a.topic.localeCompare(b.topic));
}

/**
 * Fills each slot of the pattern with an unused released question: same type first, then a weak topic (while the weak
 * share lasts), then the same marks (so the mock keeps the pattern's total), then the slot's own topic, then a question
 * from another paper than the pattern.
 * Ties are broken at random, so each mock differs.
 */
export function buildMock(pool: PoolQuestion[], slots: Slot[], weak: Weak[], patternPaperId: string, random: (n: number) => number = randomInt): MockQuestion[] {
  const weakSet = new Set(weak.map((row) => norm(row.topic)));
  const quota = Math.ceil(slots.length * WEAK_SHARE);
  const used = new Set<string>();
  const picks: MockQuestion[] = [];
  let weakUsed = 0;
  for (const [index, slot] of slots.entries()) {
    const left = pool.filter((question) => !used.has(question.id));
    if (!left.length) break;
    const scored = left.map((question) => {
      const isWeak = weakSet.has(norm(question.topic)) && weakUsed < quota;
      const score = (question.type === slot.type ? 8 : 0) + (isWeak ? 4 : 0) + (norm(question.topic) === norm(slot.topic) ? 2 : 0)
        + (question.marks === slot.marks ? 3 : 0) + (question.paperId !== patternPaperId ? 1 : 0);
      return { question, score, isWeak };
    });
    const best = Math.max(...scored.map((row) => row.score));
    const top = scored.filter((row) => row.score === best);
    const chosen = top[random(top.length)];
    used.add(chosen.question.id);
    if (chosen.isWeak) weakUsed++;
    const reason = chosen.isWeak ? `Weak area: ${chosen.question.topic}`
      : norm(chosen.question.topic) === norm(slot.topic) ? `Pattern question ${index + 1}: ${slot.topic}` : `Pattern question ${index + 1}: ${slot.type === "written" ? "written" : "multiple choice"}`;
    picks.push({ ...chosen.question, reason });
  }
  return picks;
}

/** The pattern's slots: its questions in order until they reach the paper's total marks (a pool may hold more). */
export function patternSlots(paper: Array<{ type: Slot["type"]; marks: number; topic?: string | null }>, totalMarks: number): Slot[] {
  const slots: Slot[] = [];
  let sum = 0;
  for (const question of paper) {
    if (sum >= totalMarks && slots.length) break;
    slots.push({ type: question.type, marks: question.marks, topic: question.topic?.trim() || "General" });
    sum += question.marks;
  }
  return slots;
}

/** The candidate's mock exam for this course, built fresh on each request. */
export function mockExam(candidateId: string, courseId: string, random?: (n: number) => number) {
  return guarded(async () => {
    const db = database();
    const { course } = await memberCourse(db, candidateId, courseId);
    const practice = await coursePractice(candidateId, courseId);
    const syllabus = course.weeks.map((week) => week.topic).filter((topic) => topic.trim());

    // Weak areas: the candidate's own published marks in this course, per question topic.
    const list = await courseExams(db, course);
    const published = list.filter((exam) => exam.resultsPublished).map((exam) => exam.id);
    const mine = published.length ? await db.select().from(attempts).where(and(eq(attempts.candidateId, candidateId), eq(attempts.isSandbox, false),
      inArray(attempts.examId, published), inArray(attempts.status, ["submitted", "auto_submitted", "graded"]))) : [];
    const rows = await paperRows(db, mine.map((attempt) => attempt.id));
    const topics = new Map(rows.length ? (await db.select({ id: questionBank.id, topic: questionBank.topic }).from(questionBank)
      .where(inArray(questionBank.id, [...new Set(rows.map((row) => row.qid))]))).map((row) => [row.id, row.topic]) : []);
    const evidence = [];
    for (const [attemptId, paper] of groupPapers(rows)) {
      const attempt = mine.find((item) => item.id === attemptId)!;
      const marks = marksFor(attempt, paper);
      for (const [index, row] of paper.entries()) {
        if (marks[index] === null) continue;
        evidence.push({ topic: topics.get(row.qid) ?? "General", earned: marks[index]! / 100, marks: row.marks });
      }
    }
    const weak = weakTopics(evidence);

    const base = { course: { id: course.id, code: course.code, title: course.title }, weak };
    if (!practice.papers.length) return { ...base, ready: false as const, reason: "No past papers released with answers yet. A mock needs at least one." };
    const [patternPaper] = await db.select().from(pastPapers).where(eq(pastPapers.id, practice.papers[0].id));
    const [exam] = await db.select().from(exams).where(eq(exams.id, patternPaper.examId));
    const slots = patternSlots(await paperContent(db, exam.id, { answers: false, rubrics: false }), exam.totalMarks);
    const taught = syllabus.length ? practice.questions.filter((question) => onSyllabus(question.topic, syllabus)) : practice.questions;
    const pool = taught.length ? taught : practice.questions;
    const picks = buildMock(pool, slots, weak, patternPaper.id, random);
    const totalMarks = picks.reduce((sum, question) => sum + question.marks, 0);
    const patternMarks = slots.reduce((sum, slot) => sum + slot.marks, 0) || 1;
    return {
      ...base, ready: true as const,
      pattern: { paperId: patternPaper.id, title: exam.title, questions: slots.length, totalMarks: exam.totalMarks, durationMin: exam.durationMin },
      durationMin: Math.max(5, Math.round(exam.durationMin * totalMarks / patternMarks)),
      totalMarks,
      offSyllabus: practice.questions.length - pool.length,
      questions: picks,
    };
  });
}
