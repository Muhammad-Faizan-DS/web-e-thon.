import { z } from "zod";
import { id } from "./core";

/** Handwritten answer sheets (feature #8): which written answer a photo belongs to, and the examiner's checked transcript. */
export const handwrittenTarget = z.object({ attemptId: id, qid: id }).strict();
export const handwrittenSuggest = z.object({ attemptId: id, qid: id, transcript: z.string().trim().min(1).max(8_000) }).strict();
