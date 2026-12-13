import { route, input } from "@/server/http";
import { id } from "@/lib/contracts/core";
import { candidateInquiry } from "@/server/viva";

/** A question the examiner asked from an integrity incident, for the candidate who owns the attempt. */
export const GET = route(["candidate"], async (_request, params, actor) => candidateInquiry(actor.id, input(id, params.sid)));
