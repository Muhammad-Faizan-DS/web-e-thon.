import { route, body, input } from "@/server/http";
import { id } from "@/lib/contracts/core";
import { correctionApply } from "@/lib/contracts/corrections";
import { applyCorrection, correctionOverview } from "@/server/corrections";

/** One appeal fixes everyone's marks: the exam's objective questions, open appeals and past corrections (owner only). */
export const GET = route(["examiner"], (_request, params, actor) => correctionOverview(actor.id, input(id, params.id)));

/** Applies an approved correction to exactly the candidates the examiner ticked. */
export const POST = route(["examiner"], async (request, params, actor) =>
  applyCorrection(actor.id, input(id, params.id), await body(request, correctionApply)));
