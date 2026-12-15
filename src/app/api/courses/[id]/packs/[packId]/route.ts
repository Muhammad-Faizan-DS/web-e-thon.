import { body, input, route } from "@/server/http";
import { id } from "@/lib/contracts/core";
import { practicePackInput } from "@/lib/contracts/courses";
import { deletePack, updatePack } from "@/server/practice-packs";

export const PUT = route(["examiner"], async (request, params, actor) =>
  updatePack(actor.id, input(id, params.id), input(id, params.packId), await body(request, practicePackInput)));
export const DELETE = route(["examiner"], (_request, params, actor) => deletePack(actor.id, input(id, params.id), input(id, params.packId)));
