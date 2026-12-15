import { z } from "zod";

/** Personal AI examiner: start (or continue) practice on a course topic, and answer the current question. */
export const examinerStart = z.object({ topic: z.string().trim().min(1).max(120) }).strict();
export const examinerAnswer = z.object({ choice: z.string().trim().min(1).max(2) }).strict();
