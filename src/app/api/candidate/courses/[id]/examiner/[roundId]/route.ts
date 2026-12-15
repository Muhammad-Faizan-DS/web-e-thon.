import { route, body, input } from "@/server/http";
import { id } from "@/lib/contracts/core";
import { examinerAnswer } from "@/lib/contracts/ai-examiner";
import { examinerAnswer as answer } from "@/server/ai-examiner";

/** Answers the current practice question; the reply says why each option is right or wrong. */
export const POST = route(["candidate"], async (request, params, actor) =>
  answer(actor.id, input(id, params.id), input(id, params.roundId), (await body(request, examinerAnswer)).choice));
