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
