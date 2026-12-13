import { z } from "zod";

/** Examiner tools contracts (PRD §24.15): the integrity briefing and class insights. */

const claimReply = z.object({
  text: z.string().trim().min(10).max(320),
  refs: z.array(z.string().trim().regex(/^E\d{1,3}$/)).min(1).max(12),
}).strict();
/** What the AI (or the recorded demo) returns for a briefing: events are cited as E1, E2… in time order. */
export const briefingReply = z.object({
  observations: z.array(claimReply).min(1).max(8),
  possibilities: z.array(claimReply).max(5),
}).strict();
export type BriefingReply = z.infer<typeof briefingReply>;

/** The examiner rewords claims (same order, same citations) and may add a note. */
export const briefingEdit = z.object({
  texts: z.array(z.string().trim().min(3).max(400)).min(1).max(13),
  note: z.string().trim().max(1_000).optional(),
}).strict();

export const findingInput = z.object({ finding: z.string().trim().min(3).max(200) }).strict();

const exercise = z.object({
  question: z.string().trim().min(10).max(600),
  answer: z.string().trim().min(5).max(800),
}).strict();
/** A ten-minute recap and one short exercise for a counted finding. */
export const recapReply = z.object({ recap: z.string().trim().min(40).max(1_200), exercise }).strict();
export type RecapReply = z.infer<typeof recapReply>;
export const recapEdit = findingInput.extend({ recap: z.string().trim().min(20).max(1_500), exercise }).strict();
