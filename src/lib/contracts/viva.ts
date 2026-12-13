import { z } from "zod";
import { id } from "./core";

/** Typed viva contracts (PRD §24.10). */
export const vivaAnswerInput = z.object({
  turn: z.number().int().min(1).max(3),
  answer: z.string().trim().min(2, "Write a short reply.").max(2_000),
}).strict();

export const vivaSettingsInput = z.object({ enabled: z.boolean(), questionId: id.nullable().default(null) }).strict();

export const vivaReviewInput = z.object({
  outcome: z.enum(["consistent", "follow_up"]),
  note: z.string().trim().max(1_000).default(""),
}).strict();

/**
 * "Ask, don't accuse": instead of deciding an integrity incident on signals alone, the examiner asks the candidate to
 * explain one of their written answers. Leave `question` out to let the server write it (AI when allowed, else prepared).
 */
export const incidentAskInput = z.object({
  qid: id,
  question: z.string().trim().min(10, "Write a full question.").max(320, "Keep the question under 320 characters.")
    .refine((text) => text.includes("?"), "End the question with a question mark.").optional(),
}).strict();
