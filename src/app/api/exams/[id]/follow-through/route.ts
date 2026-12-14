import { route, body, input } from "@/server/http";
import { id } from "@/lib/contracts/core";
import { questionLink, questionUnlink } from "@/lib/contracts/follow-through";
import { followThrough, linkQuestions, unlinkQuestions } from "@/server/follow-through";

/** Mistakes carried forward: linked follow-on questions and the cases worth considering for method marks. */
export const GET = route(["examiner"], (_request, params, actor) => followThrough(actor.id, input(id, params.id)));
export const POST = route(["examiner"], async (request, params, actor) => linkQuestions(actor.id, input(id, params.id), await body(request, questionLink)), 201);
export const DELETE = route(["examiner"], async (request, params, actor) =>
  unlinkQuestions(actor.id, input(id, params.id), (await body(request, questionUnlink)).linkId));
