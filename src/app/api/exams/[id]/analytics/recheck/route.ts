import { route, input } from "@/server/http";
import { id } from "@/lib/contracts/core";
import { markRechecks } from "@/server/rechecking";

/** Written answers that say nearly the same thing but got clearly different marks: suggestions to recheck, never a change. */
export const GET = route(["examiner"], (_request, params, actor) => markRechecks(actor.id, input(id, params.id)));
