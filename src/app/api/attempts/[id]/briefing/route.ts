import { route, input, body } from "@/server/http";
import { id } from "@/lib/contracts/core";
import { briefingEdit } from "@/lib/contracts/insights";
import { attemptBriefing, draftBriefing, reviewBriefing } from "@/server/integrity-briefing";

export const maxDuration = 60;
/** The attempt's logged events and its integrity briefing, if prepared (exam owner or admin; PRD §24.14). */
export const GET = route(["examiner", "admin"], (_request, params, actor) => attemptBriefing(actor, input(id, params.id)));
/** Prepares the briefing; the same log again returns the stored one. */
export const POST = route(["examiner"], (_request, params, actor) => draftBriefing(actor, input(id, params.id)));
/** The examiner rewords claims (citations stay) and adds a note. No ruling is recorded here. */
export const PUT = route(["examiner"], async (request, params, actor) => {
  const { texts, note } = await body(request, briefingEdit);
  return reviewBriefing(actor, input(id, params.id), texts, note);
});
