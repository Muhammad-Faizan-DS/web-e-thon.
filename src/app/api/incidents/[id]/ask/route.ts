import { route, body, input } from "@/server/http";
import { id } from "@/lib/contracts/core";
import { incidentAskInput } from "@/lib/contracts/viva";
import { askAboutIncident } from "@/server/viva";

/** "Ask, don't accuse": ask the candidate to explain a written answer before deciding an incident. */
export const maxDuration = 60;
export const POST = route(["admin", "examiner"], async (request, params, actor) =>
  askAboutIncident(actor, input(id, params.id), await body(request, incidentAskInput)), 201);
