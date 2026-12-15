import { route, input } from "@/server/http";
import { id } from "@/lib/contracts/core";
import { verifyResults } from "@/server/result-verification";

/** Result verification: missing marks, calculation errors, paper totals and unusual mark changes. Reads only. */
export const GET = route(["examiner"], (_request, params, actor) => verifyResults(actor.id, input(id, params.id)));
