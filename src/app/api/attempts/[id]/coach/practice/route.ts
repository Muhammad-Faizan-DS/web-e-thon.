import { route, input, body } from "@/server/http";
import { id } from "@/lib/contracts/core";
import { coachTarget } from "@/lib/contracts/coach";
import { newPractice } from "@/server/coach";

export const maxDuration = 60;
/** "Try another question": the open practice question, or a new one. The right option stays on the server until answered. */
export const POST = route(["candidate"], async (request, params, actor) => {
  const target = await body(request, coachTarget);
  return newPractice(actor.id, input(id, params.id), target.position, target.criterion);
});
