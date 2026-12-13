import { route, input } from "@/server/http";
import { id } from "@/lib/contracts/core";
import { copilotAgreement } from "@/server/copilot-agreement";

/** How the examiner's decisions compare with the copilot's suggestions on this exam (counts with denominators). */
export const GET = route(["examiner"], (_request, params, actor) => copilotAgreement(actor.id, input(id, params.id)));
