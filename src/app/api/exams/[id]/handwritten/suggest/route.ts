import { body, input, route } from "@/server/http";
import { id } from "@/lib/contracts/core";
import { handwrittenSuggest } from "@/lib/contracts/handwritten";
import { suggestFromSheet } from "@/server/handwritten";

export const maxDuration = 60;

/** Marks the examiner's checked transcript with the grading copilot; the draft is approved like any other suggestion. */
export const POST = route(["examiner"], async (request, params, actor) => {
  const { attemptId, qid, transcript } = await body(request, handwrittenSuggest);
  return suggestFromSheet(actor.id, input(id, params.id), attemptId, qid, transcript);
}, 201);
