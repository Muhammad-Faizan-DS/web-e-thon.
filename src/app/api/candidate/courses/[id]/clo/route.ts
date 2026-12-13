import { input, route } from "@/server/http";
import { id } from "@/lib/contracts/core";
import { candidateClo } from "@/server/clo-report";

/** The candidate's own attainment per learning outcome, from published results only. */
export const GET = route(["candidate"], (_request, params, actor) => candidateClo(actor.id, input(id, params.id)));
