import { route, input } from "@/server/http";
import { id } from "@/lib/contracts/core";
import { copilotState } from "@/server/grading-copilot";

export const GET = route(["examiner"], (_request, params, actor) => copilotState(actor.id, input(id, params.id)));
