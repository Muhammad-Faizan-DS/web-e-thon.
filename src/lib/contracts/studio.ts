import { z } from "zod";
import { difficulty, id, questionType, topic } from "./core";

/**
 * Exam Studio contracts (PRD §24.11): a drafted question with its page citation, Bloom level and (for written items)
 * marking criteria. The same shape comes from the AI, the demo replay and the examiner's edits; it only becomes an exam
 * question through the normal import, where the strict question contract applies.
 */
export const bloomLevel = z.enum(["remember", "understand", "apply", "analyse", "evaluate", "create"]);
const points = z.number().finite().gt(0).max(100).refine((value) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-6, "Use at most two decimals.");

export const studioItem = z.object({
  type: questionType,
  text: z.string().trim().min(1).max(4_000),
  options: z.array(z.object({ id: z.string().trim().min(1).max(8), text: z.string().trim().min(1).max(500), isCorrect: z.boolean() }).strict())
    .max(8).default([]),
  marks: z.number().int().min(1).max(100),
  difficulty,
  topic,
  bloom: bloomLevel,
  criteria: z.array(z.object({ label: z.string().trim().min(3).max(200), points, guidance: z.string().trim().max(1_000).default("") }).strict())
    .max(8).default([]),
  modelAnswer: z.string().trim().max(4_000).default(""),
  citation: z.object({ page: z.number().int().min(1).max(500), quote: z.string().trim().min(8).max(600) }).strict(),
}).strict();
export type StudioItem = z.infer<typeof studioItem>;

/** A note on a draft. Blocking notes (broken structure, criteria not adding up, a citation not in the file) stop approval. */
export type StudioIssue = { code: string; message: string; by: "checker" | "critic"; blocking: boolean };

export const studioDraftInput = z.object({
  sourceId: id,
  count: z.number().int().min(1).max(5).default(3),
  /** Fill a coverage gap: draft from this page only. */
  page: z.number().int().min(1).max(500).optional(),
}).strict();
export const studioApproveInput = z.object({ sectionId: id, acknowledge: z.boolean().default(false) }).strict();
