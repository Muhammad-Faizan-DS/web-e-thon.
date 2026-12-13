import { route, input, body } from "@/server/http";
import { id } from "@/lib/contracts/core";
import { findingInput, recapEdit } from "@/lib/contracts/insights";
import { classInsights, draftRecap, editRecap } from "@/server/class-insights";

export const maxDuration = 60;
/** Counted findings for the exam's graded attempts, each with its items and anonymous examples (owner examiner; PRD §24.15). */
export const GET = route(["examiner"], (_request, params, actor) => classInsights(actor.id, input(id, params.id)));
/** Drafts the teaching recap and exercise for one finding, from its counts. */
export const POST = route(["examiner"], async (request, params, actor) => {
  const { finding } = await body(request, findingInput);
  return draftRecap(actor.id, input(id, params.id), finding);
});
export const PUT = route(["examiner"], async (request, params, actor) => {
  const { finding, recap, exercise } = await body(request, recapEdit);
  return editRecap(actor.id, input(id, params.id), finding, recap, exercise);
});
