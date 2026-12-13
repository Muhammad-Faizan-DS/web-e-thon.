import { body, input, route } from "@/server/http";
import { id } from "@/lib/contracts/core";
import { studioItem } from "@/lib/contracts/studio";
import { editDraft } from "@/server/exam-studio";

export const maxDuration = 60;
/** The examiner's edit; the checker and the critic run again. */
export const PUT = route(["examiner"], async (request, params, actor) =>
  editDraft(actor.id, input(id, params.id), input(id, params.did), await body(request, studioItem)));
