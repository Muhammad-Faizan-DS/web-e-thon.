import { z } from "zod";
import { id } from "./core";

/**
 * One appeal fixes everyone's marks: when an appeal shows an objective question was marked against the wrong key, the
 * examiner records the correction once and Fairmark proposes the new mark for every candidate who sat it. Nothing
 * changes until the examiner approves the list; each approved change is a recorded regrade with a reason.
 *
 * - accept_also: a single-answer question where another option is also right (e.g. two defensible answers).
 * - replace_key: the key itself was wrong; these options are the right ones.
 * - full_marks: the question was faulty (no right answer, ambiguous, out of scope); everyone gets its full marks.
 */
export const correctionKind = z.enum(["accept_also", "replace_key", "full_marks"]);

export const correctionPreview = z.object({
  questionId: id,
  kind: correctionKind,
  /** Option ids: the extra accepted options (accept_also) or the whole new key (replace_key). Empty for full_marks. */
  options: z.array(z.string().trim().min(1).max(64)).max(26).default([]),
}).strict();

export const correctionApply = correctionPreview.extend({
  /** Why the marks change. Shown to each candidate whose mark changes and kept in the audit log. */
  reason: z.string().trim().min(10).max(1_000),
  /** Exactly the candidates the examiner approved, from the preview. Anyone left out keeps their mark. */
  attemptIds: z.array(id).min(1).max(5_000),
  /** The appeal that led to the correction, if any. */
  disputeId: id.optional(),
  /** Close that appeal as resolved, telling the candidate what changed. */
  resolveDispute: z.boolean().default(true),
}).strict();
