import { z } from "zod";
import { id } from "./core";

/**
 * Double punishment prevention: the examiner links a question to the earlier one whose result it uses. Fairmark then
 * lists candidates who lost marks on both and whose own earlier result reappears in the later answer, so the examiner
 * can consider method marks. Suggestions only; marks change through the usual grade or regrade path.
 */
export const questionLink = z.object({ questionId: id, dependsOnId: id }).strict();
export const questionUnlink = z.object({ linkId: id }).strict();
