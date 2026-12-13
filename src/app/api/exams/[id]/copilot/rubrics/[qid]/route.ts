import { route, body, input } from "@/server/http";
import { id } from "@/lib/contracts/core";
import { rubricInput } from "@/lib/contracts/copilot";
import { saveRubric } from "@/server/grading-copilot";

export const PUT = route(["examiner"], async (request, params, actor) =>
  saveRubric(actor.id, input(id, params.id), input(id, params.qid), await body(request, rubricInput)));
