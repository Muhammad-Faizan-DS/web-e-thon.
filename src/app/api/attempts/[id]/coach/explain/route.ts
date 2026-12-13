import { route, input, body } from "@/server/http";
import { id } from "@/lib/contracts/core";
import { coachTarget } from "@/lib/contracts/coach";
import { explainMark } from "@/server/coach";

export const maxDuration = 60;
/** "Explain this mark" for one missed question or criterion; repeating it returns the stored explanation. */
export const POST = route(["candidate"], async (request, params, actor) => {
  const target = await body(request, coachTarget);
  return explainMark(actor.id, input(id, params.id), target.position, target.criterion);
});
