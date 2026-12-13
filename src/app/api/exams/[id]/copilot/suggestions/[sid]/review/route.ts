import { route, body, input } from "@/server/http";
import { id } from "@/lib/contracts/core";
import { reviewInput } from "@/lib/contracts/copilot";
import { flagSuggestion } from "@/server/grading-copilot";

export const POST = route(["examiner"], async (request, params, actor) =>
  flagSuggestion(actor.id, input(id, params.id), input(id, params.sid), (await body(request, reviewInput)).note));
