import { z } from "zod";
import { DEMO_ITEMS } from "@/lib/demo-exam";

/** Public demo grading (PRD §24.16): one fictional item and one answer. No account, so nothing here is stored. */
export const demoGradeInput = z.object({
  item: z.enum(DEMO_ITEMS),
  answer: z.string().trim().min(1, "Write an answer first.").max(1_500, "Keep the answer under 1,500 characters."),
}).strict();

/** What the AI must return for one answer. Untrusted: marks are clamped and quotes are checked against the answer. */
export const demoLiveReply = z.object({
  criteria: z.array(z.object({
    key: z.string().max(8),
    awarded: z.number().int().min(0).max(10),
    evidence: z.string().max(400).nullable(),
    note: z.string().min(1).max(300),
  })).min(1).max(6),
  feedback: z.string().min(1).max(600),
});
