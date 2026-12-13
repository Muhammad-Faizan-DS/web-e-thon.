import { z } from "zod";

/** Learning coach contracts (PRD §24.12). Questions are named by their position on the candidate's own paper. */
const target = {
  position: z.number().int().min(1).max(1_000),
  /** A rubric criterion of a written question; omitted for the whole question. */
  criterion: z.string().trim().min(1).max(64).optional(),
};
export const coachTarget = z.object(target).strict();
export const coachAnswerInput = z.object({ choice: z.string().trim().min(1).max(8) }).strict();
export const coachSettingsInput = z.object({ enabled: z.boolean() }).strict();

/**
 * A practice question as the AI must write it: one right option, an explanation for every option (shown only after the
 * candidate answers) and the one idea it practises. The server shuffles the options, so their order never comes from the model.
 */
export const practiceReply = z.object({
  question: z.string().trim().min(15).max(600),
  options: z.array(z.object({
    text: z.string().trim().min(1).max(240),
    correct: z.boolean(),
    why: z.string().trim().min(10).max(400),
  })).min(3).max(5),
}).refine((reply) => reply.options.filter((option) => option.correct).length === 1, "Exactly one option must be right.")
  .refine((reply) => new Set(reply.options.map((option) => option.text.toLowerCase())).size === reply.options.length, "Options must differ.");
export type PracticeReply = z.infer<typeof practiceReply>;

export const explanationReply = z.object({
  explanation: z.string().trim().min(40).max(1_200),
  keyIdea: z.string().trim().min(5).max(200),
});
