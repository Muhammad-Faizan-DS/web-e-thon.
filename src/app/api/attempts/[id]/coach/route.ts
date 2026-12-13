import { route, input } from "@/server/http";
import { id } from "@/lib/contracts/core";
import { coachOverview } from "@/server/coach";

/** The learning coach for one of the candidate's own results; unpublished results return only a reason (PRD §24.12). */
export const GET = route(["candidate"], (_request, params, actor) => coachOverview(actor.id, input(id, params.id)));
