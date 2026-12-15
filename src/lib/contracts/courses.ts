import { z } from "zod";
import { id } from "./core";

/**
 * Course hub contracts (PRD §24.13): a course page (syllabus, learning outcomes, weekly plan) owned by one examiner, and
 * past papers the examiner releases after results are published.
 */
/** "ds-101 " and "DS-101" are one course: trimmed, single-spaced, upper-case. */
export const courseCode = z.string().trim().min(2).max(40).regex(/^[A-Za-z0-9][A-Za-z0-9 ._\-/]*$/, "Use letters, digits, spaces, dots, dashes or slashes.")
  .transform((value) => value.replace(/\s+/g, " ").toUpperCase());
export const outcome = z.object({
  id: z.string().trim().regex(/^[A-Za-z0-9-]{1,12}$/, "Use a short id such as CLO1."),
  text: z.string().trim().min(3).max(500),
  /** Question topics assessed by this outcome (CLO report). A question also counts when tagged with the outcome id. */
  topics: z.array(z.string().trim().min(1).max(100)).max(30).default([]),
}).strict();
/** Course materials are links (slides, readings, videos), never uploads: only http(s) addresses, shown with rel="noopener". */
export const materialKind = z.enum(["slides", "reading", "video", "notes", "link"]);
export const material = z.object({
  title: z.string().trim().min(2).max(200),
  url: z.string().trim().max(2_000).refine((value) => {
    try { const url = new URL(value); return (url.protocol === "https:" || url.protocol === "http:") && Boolean(url.hostname); } catch { return false; }
  }, "Use a full web address starting with https://"),
  kind: materialKind.default("link"),
  note: z.string().trim().max(500).default(""),
}).strict();
export const week = z.object({
  week: z.number().int().min(1).max(30),
  topic: z.string().trim().min(2).max(200),
  notes: z.string().trim().max(1_000).default(""),
  outcomes: z.array(z.string().trim().max(12)).max(12).default([]),
  materials: z.array(material).max(15).default([]),
}).strict();

export const courseInput = z.object({
  code: courseCode,
  title: z.string().trim().min(3).max(200),
  description: z.string().trim().max(4_000).default(""),
  term: z.string().trim().max(60).default(""),
  outcomes: z.array(outcome).max(20).default([]),
  weeks: z.array(week).max(30).default([]),
}).strict().superRefine((value, ctx) => {
  const ids = value.outcomes.map((item) => item.id.toUpperCase());
  if (new Set(ids).size !== ids.length) ctx.addIssue({ code: "custom", path: ["outcomes"], message: "Use each outcome id once." });
  const weeks = value.weeks.map((item) => item.week);
  if (new Set(weeks).size !== weeks.length) ctx.addIssue({ code: "custom", path: ["weeks"], message: "Use each week number once." });
  value.weeks.forEach((item, index) => {
    const links = item.materials.map((material) => material.url);
    if (new Set(links).size !== links.length) ctx.addIssue({ code: "custom", path: ["weeks", index, "materials"], message: `Week ${item.week} lists the same link twice.` });
  });
  value.weeks.forEach((item, index) => item.outcomes.forEach((ref) => {
    if (!ids.includes(ref.toUpperCase())) ctx.addIssue({ code: "custom", path: ["weeks", index, "outcomes"], message: `Week ${item.week} refers to ${ref}, which is not an outcome of this course.` });
  }));
});
export type CourseInput = z.infer<typeof courseInput>;

export const releaseInput = z.object({
  examId: id,
  includeAnswers: z.boolean().default(false),
  includeRubrics: z.boolean().default(false),
  note: z.string().trim().max(1_000).default(""),
  /** Required when some of the paper's questions are still used in an exam whose results are not out. */
  acknowledge: z.boolean().default(false),
}).strict();

/** A practice pack: a titled set of objective questions from the course owner's bank (study hub). */
export const practicePackInput = z.object({
  title: z.string().trim().min(2).max(120),
  note: z.string().trim().max(500).default(""),
  questionIds: z.array(id).min(1).max(100).refine((ids) => new Set(ids).size === ids.length, "Use each question once."),
}).strict();
export type PracticePackInput = z.infer<typeof practicePackInput>;
