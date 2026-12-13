/**
 * Demo course pages (PRD §24.13) for the demo examiner: MATH-101 (the demo question bank's course) and DS-101 (the
 * grading copilot and Exam Studio demos). Idempotent: an existing page with the same code is left as the examiner edited it.
 * Skipped when the course tables are missing (migration 0011 not applied).
 */
import { and, eq } from "drizzle-orm";
import { courses, exams, pastPapers } from "../../db/schema";
import type { Tx } from "./database";
import { copilotTablesReady } from "./copilot-demo";

const PAGES = [{
  code: "MATH-101", title: "Foundations of Mathematics", term: "Fall 2026",
  description: "Number sense, algebraic reasoning and checking your own work. Weekly quizzes, a midterm and a final; past papers are released here after results are published.",
  outcomes: [
    { id: "CLO1", text: "Carry out arithmetic with whole numbers, fractions and percentages accurately.", topics: ["Arithmetic"] },
    { id: "CLO2", text: "Solve linear equations and explain each step.", topics: ["Algebra"] },
    { id: "CLO3", text: "Check an answer by estimating or by a second method.", topics: ["Logic", "Data literacy"] },
  ],
  weeks: [
    { week: 1, topic: "Numbers and operations", notes: "Order of operations; mental arithmetic.", outcomes: ["CLO1"],
      materials: [{ title: "Order of operations", url: "https://en.wikipedia.org/wiki/Order_of_operations", kind: "reading" as const, note: "Read before the first lab." }] },
    { week: 2, topic: "Fractions and percentages", notes: "Quiz 1 at the end of the week.", outcomes: ["CLO1"] },
    { week: 3, topic: "Linear equations", notes: "Worked examples in the lab.", outcomes: ["CLO2"],
      materials: [{ title: "Linear equation", url: "https://en.wikipedia.org/wiki/Linear_equation", kind: "reading" as const, note: "Sections 1 and 2." }] },
    { week: 4, topic: "Checking your work", notes: "Estimation and inverse operations.", outcomes: ["CLO3"] },
    { week: 5, topic: "Midterm review", notes: "Past papers below are a good place to start.", outcomes: ["CLO1", "CLO2", "CLO3"] },
  ],
}, {
  code: "DS-101", title: "Data Science Fundamentals", term: "Fall 2026",
  description: "From data to decisions: cleaning data, simple models, and judging whether a model is any good.",
  outcomes: [
    { id: "CLO1", text: "Prepare a tabular dataset for analysis." },
    { id: "CLO2", text: "Train and explain a simple classifier." },
    { id: "CLO3", text: "Evaluate a classifier with a confusion matrix, precision and recall, and choose the right metric." },
  ],
  weeks: [
    { week: 1, topic: "Data and its problems", notes: "Missing values, outliers, leakage.", outcomes: ["CLO1"] },
    { week: 2, topic: "Classifiers", notes: "Logistic regression and decision trees.", outcomes: ["CLO2"] },
    { week: 3, topic: "Evaluating classifiers", notes: "Lecture 3 slides; confusion matrix exercise.", outcomes: ["CLO3"],
      materials: [
        { title: "Confusion matrix", url: "https://en.wikipedia.org/wiki/Confusion_matrix", kind: "reading" as const, note: "" },
        { title: "Precision and recall", url: "https://en.wikipedia.org/wiki/Precision_and_recall", kind: "reading" as const, note: "Focus on when each one matters." },
      ] },
  ],
}];

/** Creates the demo course pages; with `releaseExamId`, releases that exam's paper (questions and answers) on MATH-101. */
export async function seedCourseDemo(tx: Tx, examinerId: string, releaseExamId?: string) {
  if (!await copilotTablesReady(tx, "past_papers")) return;
  for (const page of PAGES) await tx.insert(courses).values({ ownerId: examinerId, ...page }).onConflictDoNothing();
  if (!releaseExamId) return;
  const [course] = await tx.select({ id: courses.id }).from(courses).where(and(eq(courses.ownerId, examinerId), eq(courses.code, "MATH-101")));
  const [exam] = await tx.select({ resultsPublished: exams.resultsPublished }).from(exams).where(eq(exams.id, releaseExamId));
  if (!course || !exam?.resultsPublished) return;
  await tx.insert(pastPapers).values({ examId: releaseExamId, courseId: course.id, includeAnswers: true, includeRubrics: false,
    note: "Released with answers for midterm revision.", releasedBy: examinerId }).onConflictDoNothing();
}
