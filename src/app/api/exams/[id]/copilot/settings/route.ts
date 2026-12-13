import { route, body, input } from "@/server/http";
import { id } from "@/lib/contracts/core";
import { aiSettingsInput } from "@/lib/contracts/copilot";
import { setAiGrading } from "@/server/grading-copilot";

export const PUT = route(["examiner"], async (request, params, actor) =>
  setAiGrading(actor.id, input(id, params.id), (await body(request, aiSettingsInput)).gradingEnabled));
