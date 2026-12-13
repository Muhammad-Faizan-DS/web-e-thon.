import { input, route } from "@/server/http";
import { id } from "@/lib/contracts/core";
import { discardDraft } from "@/server/exam-studio";

export const POST = route(["examiner"], (_request, params, actor) => discardDraft(actor.id, input(id, params.id), input(id, params.did)));
