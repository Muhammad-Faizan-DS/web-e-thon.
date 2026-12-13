import { route, body, input } from "@/server/http";
import { id } from "@/lib/contracts/core";
import { approveInput } from "@/lib/contracts/copilot";
import { approveSuggestion } from "@/server/grading-copilot";

export const POST = route(["examiner"], async (request, params, actor) =>
  approveSuggestion(actor.id, input(id, params.id), input(id, params.sid), await body(request, approveInput)));
