import { route, input, body } from "@/server/http";
import { id } from "@/lib/contracts/core";
import { coachAnswerInput } from "@/lib/contracts/coach";
import { answerPractice } from "@/server/coach";

/** Answers a practice question and returns targeted feedback on the chosen option. Never changes a mark. */
export const POST = route(["candidate"], async (request, params, actor) => {
  const { choice } = await body(request, coachAnswerInput);
  return answerPractice(actor.id, input(id, params.id), input(id, params.pid), choice);
});
