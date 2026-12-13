import { z } from "zod";
import { id } from "./core";

/** Grading copilot contracts (PRD §24.9): marking criteria, AI suggestions and the examiner's decision. */
const points = z.number().finite().min(0).max(100).refine((value) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-6, "Use at most two decimals.");

export const rubricCriterion = z.object({
  id: z.string().trim().regex(/^[a-z0-9-]{1,40}$/i).optional(),
  label: z.string().trim().min(3).max(200),
  points: points.refine((value) => value > 0, "Each criterion needs points."),
  guidance: z.string().trim().max(1_000).default(""),
}).strict();

export const rubricInput = z.object({
  criteria: z.array(rubricCriterion).min(1).max(8),
  modelAnswer: z.string().trim().max(4_000).default(""),
}).strict();
export type RubricInput = z.infer<typeof rubricInput>;

export const suggestInput = z.object({ attemptId: id, qid: id }).strict();

export const approveInput = z.object({
  criteria: z.array(z.object({ criterionId: z.string().min(1).max(40), points }).strict()).min(1).max(8),
  feedback: z.string().trim().max(2_000).default(""),
  /** Needed only after results are published (a regrade). */
  reason: z.string().trim().min(3).max(2_000).optional(),
}).strict();

export const reviewInput = z.object({ note: z.string().trim().min(3).max(1_000) }).strict();

export const aiSettingsInput = z.object({ gradingEnabled: z.boolean() }).strict();
