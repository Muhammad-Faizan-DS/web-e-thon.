import { route, body, input } from "@/server/http";
import { id } from "@/lib/contracts/core";
import { suggestInput } from "@/lib/contracts/copilot";
import { suggestMarks } from "@/server/grading-copilot";

export const maxDuration = 60;

export const POST = route(["examiner"], async (request, params, actor) => {
  const { attemptId, qid } = await body(request, suggestInput);
  return suggestMarks(actor.id, input(id, params.id), attemptId, qid);
}, 201);
