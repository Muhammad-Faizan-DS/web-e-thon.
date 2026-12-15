import { beginInput, idInput } from "@/lib/contracts/core";
import { body, input, route } from "@/server/http";
import { beginAttempt } from "@/server/start";

/** Candidate (or sandbox examiner) acknowledges the rules screen: starts the clock and consumes the key. */
export const POST = route(["candidate", "examiner"], async (request, params, actor) =>
  beginAttempt(actor, input(idInput, params).id, await body(request, beginInput), request.headers), 200, true);
