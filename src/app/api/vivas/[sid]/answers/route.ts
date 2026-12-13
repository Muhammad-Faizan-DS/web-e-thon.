import { route, body, input } from "@/server/http";
import { id } from "@/lib/contracts/core";
import { vivaAnswerInput } from "@/lib/contracts/viva";
import { answerInquiry } from "@/server/viva";

export const maxDuration = 60;
export const POST = route(["candidate"], async (request, params, actor) => {
  const { turn, answer } = await body(request, vivaAnswerInput);
  return answerInquiry(actor.id, input(id, params.sid), turn, answer);
});
