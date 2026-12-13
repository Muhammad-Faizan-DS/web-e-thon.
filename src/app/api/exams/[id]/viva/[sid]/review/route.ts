import { route, body, input } from "@/server/http";
import { id } from "@/lib/contracts/core";
import { vivaReviewInput } from "@/lib/contracts/viva";
import { reviewViva } from "@/server/viva";

export const POST = route(["examiner"], async (request, params, actor) =>
  reviewViva(actor.id, input(id, params.id), input(id, params.sid), await body(request, vivaReviewInput)));
